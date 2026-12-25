import { describe, expect, it } from 'vitest';
import { busMembers, schematicNetlist } from '../src/index.js';

// A two-pin part, "1" on the left at x-5.08 and "2" on the right at x+5.08.
const R = `(symbol "L:R" (property "Reference" "R" (at 0 0 0)) (symbol "R_1_1" (pin passive line (at -5.08 0 0) (length 2.54) (name "~") (number "1")) (pin passive line (at 5.08 0 180) (length 2.54) (name "~") (number "2"))))`;
const GND = `(symbol "L:GND" (power) (property "Reference" "#PWR" (at 0 0 0)) (symbol "GND_1_1" (pin power_in line (at 0 0 270) (length 0) (name "GND") (number "1"))))`;
let n = 0;
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const part = (ref: string, x: number, y: number) =>
  `(symbol (lib_id "L:R") (at ${x} ${y} 0) (unit 1) (in_bom yes) (on_board yes) (uuid "${id()}") (property "Reference" "${ref}" (at ${x} ${y} 0)) (property "Value" "10k" (at ${x} ${y} 0)) (property "Footprint" "Lib:0805" (at ${x} ${y} 0)))`;
const gnd = (x: number, y: number) => `(symbol (lib_id "L:GND") (at ${x} ${y} 0) (unit 1) (uuid "${id()}") (property "Reference" "#PWR01" (at 0 0 0)) (property "Value" "GND" (at 0 0 0)))`;
const wire = (...p: number[]) => `(wire (pts (xy ${p[0]} ${p[1]}) (xy ${p[2]} ${p[3]})) (uuid "${id()}"))`;
const bus = (...p: number[]) => wire(...p).replace('(wire', '(bus');
const label = (kind: string, text: string, x: number, y: number) => `(${kind} "${text}" (at ${x} ${y} 0) (uuid "${id()}"))`;
const sheet = (name: string, file: string, uuid: string, ...pins: Array<[string, number, number]>) =>
  `(sheet (at 100 100) (size 20 20) (uuid "${uuid}") (property "Sheetname" "${name}" (at 0 0 0)) (property "Sheetfile" "${file}" (at 0 0 0)) ${pins.map(([t, x, y]) => `(pin "${t}" input (at ${x} ${y} 0) (uuid "${id()}"))`).join(' ')})`;
const sch = (...items: string[]) => `(kicad_sch (version 20250114) (uuid "${id()}") (paper "A4") (lib_symbols ${R} ${GND}) ${items.join('\n')} )`;
const read = (files: Record<string, string>) => async (f: string) => files[f];
const nets = async (files: Record<string, string>) => Object.fromEntries((await schematicNetlist('a.kicad_sch', 'a', read(files))).nets.map((x) => [x.fullName, x.nodes.map((p) => `${p.ref}.${p.pin}`).join(' ')]));

describe('reading a schematic’s connections', () => {
  it('names nets as the engine does: power, labels, then a pin', async () => {
    expect(
      await nets({
        'a.kicad_sch': sch(part('R1', 50.8, 50.8), part('R2', 76.2, 50.8), part('R3', 101.6, 50.8), wire(55.88, 50.8, 71.12, 50.8), wire(81.28, 50.8, 96.52, 50.8), label('label', 'MID/A', 88.9, 50.8), gnd(45.72, 50.8)),
      }),
    ).toEqual({ GND: 'R1.1', 'Net-(R1-Pad2)': 'R1.2 R2.1', '/MID{slash}A': 'R2.2 R3.1', 'unconnected-(R3-Pad2)': 'R3.2' });
  });

  it('joins sheets through pins, ground and buses, and gives parts their path', async () => {
    const one = '11111111-0000-4000-8000-000000000000';
    const files = {
      'a.kicad_sch': sch(part('R1', 50.8, 50.8), wire(55.88, 50.8, 60.96, 50.8), gnd(45.72, 50.8), sheet('Sub', 'sub/b.kicad_sch', one, ['OUT', 60.96, 50.8], ['D[0..1]', 100, 110]), bus(90, 110, 100, 110), label('label', 'D[0..1]', 90, 110), part('R4', 50.8, 76.2), label('label', 'D1', 55.88, 76.2)),
      'sub/b.kicad_sch': sch(part('R2', 50.8, 50.8), label('hierarchical_label', 'OUT', 45.72, 50.8), gnd(55.88, 50.8), part('R3', 50.8, 76.2), label('label', 'D1', 45.72, 76.2), bus(20, 20, 30, 20), label('hierarchical_label', 'D[0..1]', 20, 20)),
    };
    const got = await nets(files);
    expect(got['GND']).toBe('R1.1 R2.2');
    expect(got['/D1']).toBe('R3.1 R4.2');
    expect(Object.values(got)).toContain('R1.2 R2.1');
    const { components } = await schematicNetlist('a.kicad_sch', 'a', read(files));
    expect(components.find((c) => c.ref === 'R2')).toMatchObject({ sheetname: 'Sub', sheetfile: 'sub/b.kicad_sch', footprint: 'Lib:0805' });
    expect(components.find((c) => c.ref === 'R2')!.path).toMatch(new RegExp(`^/${one}/`));
  });

  it('says plainly what stops it', async () => {
    await expect(nets({ 'a.kicad_sch': sch(part('R?', 50.8, 50.8)) })).rejects.toThrow(/press Number parts/);
    await expect(nets({ 'a.kicad_sch': sch(part('R1', 50.8, 50.8), part('R1', 90, 50.8)) })).rejects.toThrow(/share the same reference: R1/);
    await expect(nets({ 'a.kicad_sch': sch(sheet('S', 'gone.kicad_sch', id())) })).rejects.toThrow(/gone\.kicad_sch" is missing/);
    // A sheet inside itself must stop, not run for ever.
    await expect(nets({ 'a.kicad_sch': sch(sheet('S', 'a.kicad_sch', id())) })).rejects.toThrow(/too many sheets/);
  });

  it('reads bus names', () => {
    expect(busMembers('D[2..0]')).toEqual(['D0', 'D1', 'D2']);
    expect(busMembers('USB{DP, DM}')).toEqual(['USB.DP', 'USB.DM']);
    expect(busMembers('X{~{RST} D[0..1]}')).toEqual(['X.~{RST}', 'X.D0', 'X.D1']);
    expect(busMembers('{I2C}', new Map([['I2C', ['SCL', 'SDA']]]))).toEqual(['SCL', 'SDA']);
    for (const plain of ['~{RESET}', 'V_{DD}', 'D0']) expect(busMembers(plain)).toBeUndefined();
  });
});
