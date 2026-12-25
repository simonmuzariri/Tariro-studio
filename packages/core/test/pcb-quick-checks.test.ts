import { describe, expect, it } from 'vitest';
import { bomCsv, emptyBoardText, footprintSvg, generateKicadProject, pcbLayout as B, positionsCsv, quickBoardInfo, quickDrc, quickErc, readDesignRules, readSchematicDesign, schematicNetlist, symbolSvg, templateDesign } from '../src/index.js';

const pinDef = (type: string, n: number, name: string) => `(pin ${type} line (at ${n === 1 ? -5.08 : 5.08} 0 ${n === 1 ? 0 : 180}) (length 2.54) (name "${name}") (number "${n}"))`;
const def = (name: string, a: string, b: string) => `(symbol "L:${name}" (property "Reference" "U" (at 0 0 0)) (symbol "${name}_1_1" ${pinDef(a, 1, 'A')} ${pinDef(b, 2, 'B')}))`;
const power = (name: string, type: string) => `(symbol "L:${name}" (power) (property "Reference" "#PWR" (at 0 0 0)) (symbol "${name}_1_1" (pin ${type} line (at 0 0 270) (length 0) (name "${name}") (number "1"))))`;
const LIBS = [def('OUT', 'output', 'passive'), def('IN', 'input', 'power_in'), def('R', 'passive', 'passive'), power('GND', 'power_in'), power('FLAG', 'power_out')].join(' ');
let n = 0;
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const part = (lib: string, ref: string, x: number, y: number, extra = '') => `(symbol (lib_id "L:${lib}") (at ${x} ${y} 0) (unit 1) (in_bom yes) (on_board yes) ${extra} (uuid "${id()}") (property "Reference" "${ref}" (at 0 0 0)) (property "Value" "${lib}" (at 0 0 0)) (property "Footprint" "Lib:0805" (at 0 0 0)))`;
const wire = (...p: number[]) => `(wire (pts (xy ${p[0]} ${p[1]}) (xy ${p[2]} ${p[3]})) (uuid "${id()}"))`;
const sch = (...items: string[]) => `(kicad_sch (version 20250114) (uuid "${id()}") (paper "A4") (lib_symbols ${LIBS}) ${items.join('\n')} )`;
const design = (...items: string[]) => readSchematicDesign('a.kicad_sch', 'a', async (f) => (f === 'a.kicad_sch' ? sch(...items) : undefined));
const types = async (...items: string[]) => quickErc(await design(...items)).violations.map((v) => `${v.type} ${v.items.map((i) => i.description).join(' + ')}`);

describe('the quick electrical check', () => {
  it('finds what is not connected, and leaves flagged pins alone', async () => {
    expect(await types(part('R', 'R1', 50.8, 50.8), `(no_connect (at 55.88 50.8) (uuid "${id()}"))`)).toEqual(['pin_not_connected R1 pin 1 (A)']);
  });
  it('finds joined outputs and undriven nets', async () => {
    // U1.1 and U2.1 are outputs, one above the other.
    expect(await types(part('OUT', 'U1', 50.8, 50.8), part('OUT', 'U2', 50.8, 76.2), wire(45.72, 50.8, 45.72, 76.2), wire(55.88, 50.8, 55.88, 76.2))).toEqual(['pin_to_pin U1 pin 1 (A) + U2 pin 1 (A)']);
    const inputs = [part('IN', 'U1', 50.8, 50.8), part('IN', 'U2', 50.8, 76.2), wire(45.72, 50.8, 45.72, 76.2), wire(55.88, 50.8, 55.88, 76.2)];
    expect((await types(...inputs)).sort()).toEqual(['pin_not_driven U1 pin 1 (A)', 'power_pin_not_driven U1 pin 2 (B)']);
    // A power flag says where the power comes from.
    expect(await types(...inputs, part('FLAG', '#FLG01', 55.88, 50.8))).toEqual(['pin_not_driven U1 pin 1 (A)']);
  });
  it('asks for numbers, and for each to be used once', async () => {
    const got = await types(part('R', 'R?', 50.8, 50.8), part('R', 'R1', 50.8, 76.2), part('R', 'R1', 50.8, 101.6));
    expect(got.filter((t) => /unannotated|duplicate/.test(t))).toEqual(['unannotated R', 'duplicate_reference R1']);
  });
});

describe('a board checked, measured and listed in the page', () => {
  const made = generateKicadProject(templateDesign('led-indicator', 'Lamp'));
  const file = (end: string) => made.files[Object.keys(made.files).find((f) => f.endsWith(end))!]!;
  const netlist = () => schematicNetlist('a', 'Lamp', async (f) => (f === 'a' ? file('.kicad_sch') : undefined));
  const rules = readDesignRules(file('.kicad_pro'));

  it('compares the board with its schematic', async () => {
    expect(quickDrc(file('.kicad_pcb'), rules, await netlist())).toMatchObject({ kind: 'drc', parity: 0 });
    const without = await netlist();
    const gone = without.components.pop()!.ref;
    without.components.push({ ref: 'R99', value: '1k', footprint: 'Lib:0805', libId: 'L:R', description: '' });
    const r = quickDrc(file('.kicad_pcb'), rules, without);
    expect(r.violations.filter((v) => /footprint$/.test(v.type)).map((v) => v.description)).toEqual(expect.arrayContaining(['R99 is not on the board', `${gone} is not in the schematic`]));
    expect(r.parity).toBeGreaterThanOrEqual(2);
    // When it cannot be compared, it says so instead of reporting a match.
    expect(quickDrc(file('.kicad_pcb'), rules, { error: 'A part has no number yet.' })).toMatchObject({ parity: 1 });
  });
  it('measures the board', () => {
    const info = quickBoardInfo(file('.kicad_pcb'));
    expect(info).toMatchObject({ hasOutline: true, thicknessMm: 1.6, copperLayers: ['F.Cu', 'B.Cu'] });
    expect(info.widthMm).toBeGreaterThan(10);
    expect(info.pads.tht).toBeGreaterThan(3);
  });
  it('lists the parts, and never writes a spreadsheet formula', async () => {
    const d = await design(part('R', 'R10', 50.8, 50.8), part('R', 'R2', 50.8, 76.2), part('OUT', 'U1', 101.6, 50.8, '(dnp yes)'));
    expect(bomCsv(d).trim().split('\n')).toEqual(['"Refs","Value","Footprint","Qty","DNP"', '"R2,R10","R","Lib:0805",2,""', '"U1","OUT","Lib:0805",1,"DNP"']);
    d.parts[0]!.value = '=HYPERLINK("x")';
    expect(bomCsv(d)).toContain(`"'=HYPERLINK(""x"")"`);
    expect(positionsCsv(file('.kicad_pcb')).split('\n')[0]).toBe('"Ref","Val","Package","PosX","PosY","Rot","Side"');
  });
  it('gives a new board an outline with every part inside, apart from each other', () => {
    const fp = (w: number) => B.parseBoard(`(kicad_pcb (footprint "P" (layer "F.Cu") (property "Reference" "R" (at 0 0 0) (layer "F.SilkS")) (property "Value" "V" (at 0 0 0) (layer "F.Fab")) (fp_rect (start -${w} -2) (end ${w} 2) (stroke (width 0.05) (type solid)) (fill none) (layer "F.CrtYd")) (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu"))))`)[1] as never;
    let root = B.parseBoard(emptyBoardText());
    for (let i = 1; i <= 6; i++) root = B.placeFootprint(root, B.buildBoardView(root), fp(i), { libId: 'L:P', at: { x: 0, y: 0 }, ref: `R${i}`, value: 'V' }).root;
    const v = B.buildBoardView(B.firstLayout(root)!);
    const loop = v.outline.loops[0]!;
    const xs = loop.map((p) => p.x);
    const ys = loop.map((p) => p.y);
    for (const f of v.footprints) {
      expect(f.box.x0).toBeGreaterThan(Math.min(...xs));
      expect(f.box.x1).toBeLessThan(Math.max(...xs));
      expect(f.box.y0).toBeGreaterThan(Math.min(...ys));
      expect(f.box.y1).toBeLessThan(Math.max(...ys));
      for (const g of v.footprints) if (g !== f) expect(B.boxesTouch(f.box, g.box)).toBe(false);
    }
  });
  it('draws library parts without letting their names into the picture as markup', () => {
    expect(symbolSvg(def('R', 'passive', 'passive').replace('(name "A")', '(name "<script>")').replace('"L:R"', '"R"'), 'L:R')).toMatch(/^<svg (?!.*<script>).*&lt;script&gt;/s);
    expect(footprintSvg('(footprint "P" (layer "F.Cu") (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu")))', 'L:P')).toMatch(/<svg .*>1<\/text>/);
  });
});
