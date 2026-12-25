/**
 * Turns a CircuitDesign into a real KiCad project: `<name>.kicad_pro`, `<name>.kicad_sch`,
 * `<name>.kicad_pcb`, and the project's own symbol and footprint libraries with their library
 * tables. Everything is standard KiCad (format of KiCad 8, which KiCad 8, 9 and 10 open).
 *
 * The schematic joins pins with short wire stubs ending in net labels (power nets: KiCad power
 * symbols), so every connection is a real, editable KiCad net. The board has the outline, the
 * footprints placed in rows with their nets assigned, optional mounting holes and a ground pour;
 * tracks are left for the user to route in KiCad's PCB editor (the ratsnest shows what to join).
 */
import { L, clone, child, children, head, isAtom, isList, numAt, atomAt, parseSExpr, str, sym, writeSExpr, type SExpr } from './sexpr.js';
import { isPowerNet, resolveDesign, type ResolvedDesign, type ResolvedPart } from './design.js';
import type { CataloguePart, PadSpec } from './catalogue.js';
import { partLook } from './part-look.js';

export const KICAD_SCH_VERSION = 20231120;
export const KICAD_PCB_VERSION = 20240108;
export const KICAD_SYM_VERSION = 20231120;
export const KICAD_FP_VERSION = 20240108;
const GENERATOR = 'tariro_studio';
/** The project's own library (generated parts), referenced through ${KIPRJMOD}. */
export const PROJECT_LIB = 'tariro';

/** Where stock KiCad symbol and footprint definitions come from (the computer's KiCad libraries). */
export interface KicadLibraries {
  /** The `(symbol "Name" ...)` definition from `<lib>.kicad_sym`, with any `extends` already resolved. */
  symbol(lib: string, name: string): SExpr[] | undefined;
  /** The `(footprint "Name" ...)` from `<lib>.pretty/<name>.kicad_mod`. */
  footprint(lib: string, name: string): SExpr[] | undefined;
}
export const NO_LIBRARIES: KicadLibraries = { symbol: () => undefined, footprint: () => undefined };

export interface GeneratedProject {
  /** File name → contents. */
  files: Record<string, string>;
  /** Which parts used generated symbols or footprints (KiCad's library did not have them). */
  generated: Array<{ ref: string; symbol: boolean; footprint: boolean }>;
  board: { width: number; height: number };
}

/** A deterministic UUID (v4 layout) from a seed, so the same design always writes the same files. */
export function uuidFrom(seed: string): string {
  // Four rounds of FNV-1a give 128 bits.
  const words: number[] = [];
  for (let round = 0; round < 4; round++) {
    let h = 0x811c9dc5 ^ round;
    for (let i = 0; i < seed.length; i++) {
      h ^= seed.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    words.push(h >>> 0);
  }
  const hex = words.map((w) => w.toString(16).padStart(8, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${((parseInt(hex[16]!, 16) & 3) | 8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** File base name for a project: letters, digits, - and _. */
export function projectFileBase(name: string): string {
  const s = name.normalize('NFKD').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return s || 'pcb-project';
}

const splitId = (id: string): [string, string] => {
  const i = id.indexOf(':');
  return [id.slice(0, i), id.slice(i + 1)];
};
const font = (size = 1.27) => L('font', L('size', size, size));
const hidden = () => L('hide', sym('yes'));
const yesNo = (b: boolean) => sym(b ? 'yes' : 'no');

// ───────────────────────── symbols ─────────────────────────

interface PinGeom {
  number: string;
  /** The pin's name in the symbol ("~" for none). */
  name: string;
  /** Connection point, symbol coordinates (y up). */
  x: number;
  y: number;
  /** Direction from the connection point into the body (degrees, 0 = +x). */
  angle: number;
}

/** A symbol for a catalogue part with no KiCad library symbol: a box with pins left and right, or a two-pin body. */
export function generatedSymbol(part: CataloguePart, name: string): SExpr[] {
  const props = [
    symProperty('Reference', part.refPrefix, 0, 0, false),
    symProperty('Value', part.value, 0, 0, false),
    symProperty('Footprint', '', 0, 0, true),
    symProperty('Datasheet', part.datasheet ?? '~', 0, 0, true),
    symProperty('Description', part.description, 0, 0, true),
  ];
  const geoms = generatedPinGeometry(part);
  const { w, h } = generatedBodySize(part);
  // Reference above the body, value below.
  props[0] = symProperty('Reference', part.refPrefix, 0, h / 2 + 1.27, false);
  props[1] = symProperty('Value', part.value, 0, -h / 2 - 1.27, false);
  const outline = part.pins.length
    ? L('rectangle', L('start', -w / 2, h / 2), L('end', w / 2, -h / 2), L('stroke', L('width', 0.254), L('type', sym('default'))), L('fill', L('type', sym('background'))))
    : L('circle', L('center', 0, 0), L('radius', 2.54), L('stroke', L('width', 0.254), L('type', sym('default'))), L('fill', L('type', sym('none'))));
  const body = [L('symbol', `${name}_0_1`, outline)];
  const pins: SExpr[] = part.pins.map((p) => {
    const g = geoms.find((x) => x.number === p.number)!;
    return L(
      'pin',
      sym(p.type),
      sym('line'),
      L('at', g.x, g.y, g.angle),
      L('length', 2.54),
      L('name', p.name, L('effects', font())),
      L('number', p.number, L('effects', font())),
    );
  });
  return L(
    'symbol',
    name,
    L('pin_names', L('offset', 1.016)),
    L('exclude_from_sim', sym('no')),
    L('in_bom', yesNo(!part.mechanical)),
    L('on_board', sym('yes')),
    ...props,
    ...body,
    L('symbol', `${name}_1_1`, ...pins),
  );
}

function symProperty(name: string, value: string, x: number, y: number, hide: boolean): SExpr[] {
  return L('property', name, value, L('at', x, y, 0), L('effects', font(), hide && hidden()));
}

function generatedBodySize(part: CataloguePart): { w: number; h: number } {
  if (part.pins.length <= 2) return { w: 5.08, h: 2.54 };
  const perSide = Math.ceil(part.pins.length / 2);
  return { w: 15.24, h: (perSide + 1) * 2.54 };
}

function generatedPinGeometry(part: CataloguePart): PinGeom[] {
  const n = part.pins.length;
  if (n === 0) return [];
  if (n <= 2) return part.pins.map((p, i) => ({ number: p.number, name: p.name, x: i === 0 ? -5.08 : 5.08, y: 0, angle: i === 0 ? 0 : 180 }));
  const { w } = generatedBodySize(part);
  const perSide = Math.ceil(n / 2);
  const top = ((perSide - 1) * 2.54) / 2;
  return part.pins.map((p, i) => {
    const left = i < perSide;
    const row = left ? i : i - perSide;
    return { number: p.number, name: p.name, x: left ? -w / 2 - 2.54 : w / 2 + 2.54, y: snap(top - row * 2.54), angle: left ? 0 : 180 };
  });
}
const snap = (v: number) => Math.round(v / 1.27) * 1.27;

/** Every pin's connection point and direction in a symbol definition (all units, body style 1). */
export function symbolPins(def: SExpr[]): PinGeom[] {
  const out: PinGeom[] = [];
  for (const unit of children(def, 'symbol')) {
    const unitName = atomAt(unit, 1) ?? '';
    // Units are named Name_<unit>_<style>; style 2 is the alternate (De Morgan) drawing.
    if (/_\d+_2$/.test(unitName)) continue;
    for (const pin of children(unit, 'pin')) {
      const at = child(pin, 'at');
      const number = atomAt(child(pin, 'number'), 1);
      if (!at || number === undefined) continue;
      out.push({ number, name: atomAt(child(pin, 'name'), 1) ?? '~', x: numAt(at, 1) ?? 0, y: numAt(at, 2) ?? 0, angle: numAt(at, 3) ?? 0 });
    }
  }
  return out;
}

/** A library symbol renamed for the schematic's lib_symbols (its units are renamed with it). */
function embedSymbol(def: SExpr[], libId: string): SExpr[] {
  // KiCad keeps the units' names ("R_0_1") and only prefixes the symbol's own name with its library.
  const copy = clone(def);
  copy[1] = str(libId);
  return copy;
}

/** A power symbol (GND, +3V3…) or the PWR_FLAG, written in full so no library is needed. */
function powerSymbol(net: string, flag = false): SExpr[] {
  const name = flag ? 'PWR_FLAG' : net;
  const ground = net === 'GND';
  const graphic: SExpr[] = flag
    ? [L('polyline', L('pts', L('xy', 0, 0), L('xy', 0, 1.27), L('xy', -1.016, 1.905), L('xy', 0, 2.54), L('xy', 1.016, 1.905), L('xy', 0, 1.27)), L('stroke', L('width', 0), L('type', sym('default'))), L('fill', L('type', sym('none'))))]
    : ground
      ? [L('polyline', L('pts', L('xy', 0, 0), L('xy', 0, -1.27), L('xy', 1.27, -1.27), L('xy', 0, -2.54), L('xy', -1.27, -1.27), L('xy', 0, -1.27)), L('stroke', L('width', 0), L('type', sym('default'))), L('fill', L('type', sym('none'))))]
      : [
          L('polyline', L('pts', L('xy', -0.762, 1.27), L('xy', 0, 2.54)), L('stroke', L('width', 0), L('type', sym('default'))), L('fill', L('type', sym('none')))),
          L('polyline', L('pts', L('xy', 0, 0), L('xy', 0, 2.54)), L('stroke', L('width', 0), L('type', sym('default'))), L('fill', L('type', sym('none')))),
          L('polyline', L('pts', L('xy', 0, 2.54), L('xy', 0.762, 1.27)), L('stroke', L('width', 0), L('type', sym('default'))), L('fill', L('type', sym('none')))),
        ];
  const unit = L('symbol', `${name}_0_1`, ...graphic);
  const pinUnit = L(
    'symbol',
    `${name}_1_1`,
    L('pin', sym(flag ? 'power_out' : 'power_in'), sym('line'), L('at', 0, 0, ground ? 270 : 90), L('length', 0), L('hide', sym('yes')), L('name', name, L('effects', font())), L('number', '1', L('effects', font()))),
  );
  return L(
    'symbol',
    `power:${name}`,
    L('power'),
    L('pin_numbers', L('hide', sym('yes'))),
    L('pin_names', L('offset', 0), L('hide', sym('yes'))),
    L('exclude_from_sim', sym('no')),
    L('in_bom', sym('no')),
    L('on_board', sym('yes')),
    symProperty('Reference', flag ? '#FLG' : '#PWR', 0, ground ? -6.35 : -3.81, true),
    symProperty('Value', name, 0, ground ? -3.81 : 3.556, false),
    symProperty('Footprint', '', 0, 0, true),
    symProperty('Datasheet', '~', 0, 0, true),
    symProperty('Description', flag ? 'Special symbol for telling ERC where power comes from' : `Power symbol creates a global label with name "${name}"`, 0, 0, true),
    unit,
    pinUnit,
  );
}

// ───────────────────────── footprints ─────────────────────────

/** A footprint for a catalogue part without a KiCad library footprint (or when the library is missing). */
export function generatedFootprint(part: CataloguePart, name: string): SExpr[] {
  const xs = part.pads.flatMap((p) => [p.x - p.w / 2, p.x + p.w / 2]);
  const ys = part.pads.flatMap((p) => [p.y - p.h / 2, p.y + p.h / 2]);
  if (part.body) {
    xs.push(part.body.x, part.body.x + part.body.w);
    ys.push(part.body.y, part.body.y + part.body.h);
  }
  const [x0, x1, y0, y1] = xs.length ? [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)] : [-1, 1, -1, 1];
  const smd = part.pads.length > 0 && part.pads.every((p) => p.drill === undefined);
  const items: SExpr[] = [
    L('version', KICAD_FP_VERSION),
    L('generator', GENERATOR),
    L('layer', 'F.Cu'),
    L('descr', `${part.name} (generated by Tariro Studio: check it against the datasheet before ordering boards)`),
    L('attr', sym(part.mechanical ? 'exclude_from_pos_files' : smd ? 'smd' : 'through_hole'), part.mechanical && sym('exclude_from_bom')),
    fpProperty('Reference', 'REF**', (x0 + x1) / 2, y0 - 1.5, 'F.SilkS'),
    fpProperty('Value', part.value, (x0 + x1) / 2, y1 + 1.5, 'F.Fab'),
    fpProperty('Footprint', '', 0, 0, 'F.Fab', true),
    fpProperty('Datasheet', '', 0, 0, 'F.Fab', true),
    fpProperty('Description', '', 0, 0, 'F.Fab', true),
  ];
  // The body on the fabrication layer; the silkscreen outline goes round the pads, never over them.
  if (part.body) items.push(L('fp_rect', L('start', part.body.x, part.body.y), L('end', part.body.x + part.body.w, part.body.y + part.body.h), L('stroke', L('width', 0.1), L('type', sym('solid'))), L('fill', sym('none')), L('layer', 'F.Fab')));
  if (part.pads.length) items.push(L('fp_rect', L('start', x0 - 0.3, y0 - 0.3), L('end', x1 + 0.3, y1 + 0.3), L('stroke', L('width', 0.12), L('type', sym('solid'))), L('fill', sym('none')), L('layer', 'F.SilkS')));
  items.push(L('fp_rect', L('start', x0 - 0.5, y0 - 0.5), L('end', x1 + 0.5, y1 + 0.5), L('stroke', L('width', 0.05), L('type', sym('solid'))), L('fill', sym('none')), L('layer', 'F.CrtYd')));
  items.push(...part.pads.map(padExpr));
  return L('footprint', name, ...items);
}

function fpProperty(name: string, value: string, x: number, y: number, layer: string, hide = false): SExpr[] {
  return L('property', name, value, L('at', x, y, 0), L('layer', layer), hide && L('hide', sym('yes')), L('effects', L('font', L('size', 1, 1), L('thickness', 0.15))));
}

function padExpr(p: PadSpec): SExpr[] {
  const npth = p.number === '' && p.drill !== undefined;
  const type = npth ? 'np_thru_hole' : p.drill !== undefined ? 'thru_hole' : 'smd';
  const layers = p.drill !== undefined ? L('layers', '*.Cu', '*.Mask') : L('layers', 'F.Cu', 'F.Paste', 'F.Mask');
  return L('pad', p.number, sym(type), sym(p.shape), L('at', p.x, p.y), L('size', p.w, p.h), p.drill !== undefined && L('drill', p.drill), layers, p.shape === 'roundrect' && L('roundrect_rratio', 0.25));
}

/** The pads' extent in a footprint definition (mm, footprint coordinates), from courtyard or pads. */
export function footprintBounds(def: SExpr[]): { x0: number; y0: number; x1: number; y1: number } {
  const xs: number[] = [];
  const ys: number[] = [];
  const add = (x?: number, y?: number) => {
    if (x !== undefined && y !== undefined) {
      xs.push(x);
      ys.push(y);
    }
  };
  for (const e of def) {
    if (!isList(e)) continue;
    const h = head(e);
    const layer = atomAt(child(e, 'layer'), 1) ?? '';
    if ((h === 'fp_line' || h === 'fp_rect') && layer.endsWith('CrtYd')) {
      add(numAt(child(e, 'start'), 1), numAt(child(e, 'start'), 2));
      add(numAt(child(e, 'end'), 1), numAt(child(e, 'end'), 2));
    } else if (h === 'fp_circle' && layer.endsWith('CrtYd')) {
      const cx = numAt(child(e, 'center'), 1) ?? 0;
      const cy = numAt(child(e, 'center'), 2) ?? 0;
      const r = Math.hypot((numAt(child(e, 'end'), 1) ?? cx) - cx, (numAt(child(e, 'end'), 2) ?? cy) - cy);
      add(cx - r, cy - r);
      add(cx + r, cy + r);
    } else if (h === 'fp_poly' && layer.endsWith('CrtYd')) {
      for (const p of children(child(e, 'pts') ?? [], 'xy')) add(numAt(p, 1), numAt(p, 2));
    }
  }
  if (!xs.length) {
    for (const pad of children(def, 'pad')) {
      const x = numAt(child(pad, 'at'), 1) ?? 0;
      const y = numAt(child(pad, 'at'), 2) ?? 0;
      const w = numAt(child(pad, 'size'), 1) ?? 1;
      const hh = numAt(child(pad, 'size'), 2) ?? 1;
      add(x - w / 2 - 0.25, y - hh / 2 - 0.25);
      add(x + w / 2 + 0.25, y + hh / 2 + 0.25);
    }
  }
  if (!xs.length) return { x0: -1, y0: -1, x1: 1, y1: 1 };
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

// ───────────────────────── the project ─────────────────────────

interface PlacedSymbol {
  r: ResolvedPart;
  libId: string;
  def: SExpr[];
  generatedSymbol: boolean;
  fpId: string;
  fpDef: SExpr[];
  generatedFootprint: boolean;
  uuid: string;
}

/**
 * The board's mounting holes as parts of the design (H1-H4, symbol and footprint), so the board
 * and the schematic list the same footprints.
 */
function withMountingHoles(input: unknown): unknown {
  const d = input as { parts?: Array<{ ref: string; part: string }>; board?: { mountingHoles?: boolean } };
  if (!d?.board?.mountingHoles || !Array.isArray(d.parts) || d.parts.some((p) => p.part === 'mounting-hole')) return input;
  const used = new Set(d.parts.map((p) => p.ref));
  const holes: Array<{ ref: string; part: string }> = [];
  for (let n = 1; holes.length < 4; n++) if (!used.has(`H${n}`)) holes.push({ ref: `H${n}`, part: 'mounting-hole' });
  return { ...d, parts: [...d.parts, ...holes] };
}

/** Write a design as a KiCad project. `libs` supplies the computer's KiCad library definitions, when found. */
export function generateKicadProject(input: unknown, libs: KicadLibraries = NO_LIBRARIES): GeneratedProject {
  const rd = resolveDesign(withMountingHoles(input));
  const base = projectFileBase(rd.design.name);
  const seed = `${base}:${JSON.stringify(rd.design)}`;
  const rootUuid = uuidFrom(`${seed}:root`);

  const projectSymbols: SExpr[] = [];
  const projectFootprints: Record<string, string> = {};
  const placed: PlacedSymbol[] = rd.parts.map((r) => {
    const p = r.part;
    let libId: string;
    let def: SExpr[] | undefined;
    let genSym = false;
    if (p.symbol) {
      const [lib, name] = splitId(p.symbol);
      def = libs.symbol(lib, name);
      libId = p.symbol;
    } else libId = `${PROJECT_LIB}:${p.id}`;
    if (!def) {
      genSym = true;
      libId = `${PROJECT_LIB}:${p.id}`;
      def = generatedSymbol(p, p.id);
      if (!projectSymbols.some((s) => atomAt(s as SExpr[], 1) === p.id)) projectSymbols.push(def);
    }
    let fpId: string;
    let fpDef: SExpr[] | undefined;
    let genFp = false;
    if (p.footprint) {
      const [lib, name] = splitId(p.footprint);
      fpDef = libs.footprint(lib, name);
      fpId = p.footprint;
    } else fpId = `${PROJECT_LIB}:${p.id}`;
    if (!fpDef) {
      genFp = true;
      fpId = `${PROJECT_LIB}:${p.id}`;
      fpDef = generatedFootprint(p, p.id);
      projectFootprints[`${PROJECT_LIB}.pretty/${p.id}.kicad_mod`] = `${writeSExpr(fpDef)}\n`;
    }
    return { r, libId, def, generatedSymbol: genSym, fpId, fpDef, generatedFootprint: genFp, uuid: uuidFrom(`${seed}:sym:${r.ref}`) };
  });

  // Check every catalogue pin exists in the symbol and footprint actually used.
  for (const s of placed) {
    const symPins = new Set(symbolPins(s.def).map((p) => p.number));
    const padNums = new Set(children(s.fpDef, 'pad').map((p) => atomAt(p, 1)));
    for (const pin of s.r.part.pins) {
      if (!symPins.has(pin.number)) throw new Error(`${s.r.ref}: the symbol ${s.libId} has no pin ${pin.number}.`);
      if (!padNums.has(pin.number)) throw new Error(`${s.r.ref}: the footprint ${s.fpId} has no pad ${pin.number}.`);
    }
  }

  const schematic = writeSchematic(rd, placed, base, rootUuid, seed);
  const pcb = writePcb(rd, placed, base, seed);

  const files: Record<string, string> = {
    [`${base}.kicad_pro`]: projectJson(base),
    [`${base}.kicad_sch`]: schematic,
    [`${base}.kicad_pcb`]: pcb.text,
    ...projectFootprints,
  };
  if (projectSymbols.length) {
    files[`${PROJECT_LIB}.kicad_sym`] = `${writeSExpr(L('kicad_symbol_lib', L('version', KICAD_SYM_VERSION), L('generator', GENERATOR), ...projectSymbols))}\n`;
    files['sym-lib-table'] = `(sym_lib_table\n\t(version 7)\n\t(lib (name "${PROJECT_LIB}")(type "KiCad")(uri "\${KIPRJMOD}/${PROJECT_LIB}.kicad_sym")(options "")(descr "Parts generated by Tariro Studio"))\n)\n`;
  }
  if (Object.keys(projectFootprints).length) {
    files['fp-lib-table'] = `(fp_lib_table\n\t(version 7)\n\t(lib (name "${PROJECT_LIB}")(type "KiCad")(uri "\${KIPRJMOD}/${PROJECT_LIB}.pretty")(options "")(descr "Footprints generated by Tariro Studio"))\n)\n`;
  }
  return {
    files,
    generated: placed.filter((p) => p.generatedSymbol || p.generatedFootprint).map((p) => ({ ref: p.r.ref, symbol: p.generatedSymbol, footprint: p.generatedFootprint })),
    board: pcb.board,
  };
}

/** A project file (.kicad_pro) with Tariro's starting rules. */
export function projectJson(base: string): string {
  return `${JSON.stringify(
    {
      board: { design_settings: { defaults: {}, rules: { min_clearance: 0.2, min_track_width: 0.2, min_via_diameter: 0.6, min_through_hole_diameter: 0.3 } } },
      meta: { filename: `${base}.kicad_pro`, version: 1 },
      net_settings: {
        classes: [{ name: 'Default', clearance: 0.2, track_width: 0.25, via_diameter: 0.8, via_drill: 0.4, wire_width: 6, bus_width: 12, line_style: 0, schematic_color: 'rgba(0, 0, 0, 0.000)', pcb_color: 'rgba(0, 0, 0, 0.000)', diff_pair_gap: 0.25, diff_pair_width: 0.2, diff_pair_via_gap: 0.25, microvia_diameter: 0.3, microvia_drill: 0.1 }],
        meta: { version: 3 },
      },
      schematic: { legacy_lib_dir: '', legacy_lib_list: [] },
      sheets: [],
      text_variables: {},
    },
    null,
    2,
  )}\n`;
}

// ── schematic ──

function writeSchematic(rd: ResolvedDesign, placed: PlacedSymbol[], base: string, rootUuid: string, seed: string): string {
  const items: SExpr[] = [];
  const libSymbols = new Map<string, SExpr[]>();
  for (const s of placed) if (!libSymbols.has(s.libId)) libSymbols.set(s.libId, embedSymbol(s.def, s.libId));

  const instances = (ref: string, unit = 1) => L('instances', L('project', base, L('path', `/${rootUuid}`, L('reference', ref), L('unit', unit))));
  let pwrCount = 0;
  let flagCount = 0;
  const usedPower = new Set<string>();

  // Place symbols in columns, left to right, wrapping at a page height.
  let col = 30.48;
  let y = 30.48;
  let colWidth = 0;
  const PAGE_BOTTOM = 260;
  for (const s of placed) {
    const pins = symbolPins(s.def);
    const xs = pins.map((p) => p.x);
    const ys = pins.map((p) => p.y);
    const halfH = Math.max(5.08, ...ys.map(Math.abs)) + 7.62;
    const halfW = Math.max(5.08, ...xs.map(Math.abs)) + 15.24;
    if (y + 2 * halfH > PAGE_BOTTOM && y > 30.48) {
      col += colWidth + 10.16;
      y = 30.48;
      colWidth = 0;
    }
    const X = snap(col + halfW);
    const Y = snap(y + halfH);
    y += 2 * halfH;
    colWidth = Math.max(colWidth, 2 * halfW);

    const p = s.r.part;
    items.push(
      L(
        'symbol',
        L('lib_id', s.libId),
        L('at', X, Y, 0),
        L('unit', 1),
        L('exclude_from_sim', sym('no')),
        L('in_bom', yesNo(!p.mechanical)),
        L('on_board', sym('yes')),
        L('dnp', sym('no')),
        L('uuid', s.uuid),
        L('property', 'Reference', s.r.ref, L('at', X, snap(Y - halfH + 5.08), 0), L('effects', font())),
        L('property', 'Value', s.r.value, L('at', X, snap(Y + halfH - 5.08), 0), L('effects', font())),
        L('property', 'Footprint', s.fpId, L('at', X, Y, 0), L('effects', font(), hidden())),
        L('property', 'Datasheet', p.datasheet ?? '~', L('at', X, Y, 0), L('effects', font(), hidden())),
        L('property', 'Description', p.description, L('at', X, Y, 0), L('effects', font(), hidden())),
        ...pins.map((pin) => L('pin', pin.number, L('uuid', uuidFrom(`${seed}:pin:${s.r.ref}:${pin.number}`)))),
        instances(s.r.ref),
      ),
    );

    // Each pin: a stub away from the body, then its net's label or power symbol; unused pins get a no-connect flag.
    const seen = new Set<string>();
    for (const pin of pins) {
      if (seen.has(pin.number)) continue;
      seen.add(pin.number);
      const ex = X + pin.x;
      const ey = Y - pin.y;
      const net = rd.netOf.get(`${s.r.ref}.${pin.number}`);
      if (!net) {
        items.push(L('no_connect', L('at', ex, ey), L('uuid', uuidFrom(`${seed}:nc:${s.r.ref}:${pin.number}`))));
        continue;
      }
      const out = ((pin.angle + 180) % 360) as 0 | 90 | 180 | 270;
      const dx = out === 0 ? 1 : out === 180 ? -1 : 0;
      const dy = out === 90 ? -1 : out === 270 ? 1 : 0; // schematic y grows down
      const sx = snap(ex + dx * 2.54);
      const sy = snap(ey + dy * 2.54);
      items.push(L('wire', L('pts', L('xy', ex, ey), L('xy', sx, sy)), L('stroke', L('width', 0), L('type', sym('default'))), L('uuid', uuidFrom(`${seed}:wire:${s.r.ref}:${pin.number}`))));
      if (isPowerNet(net)) {
        usedPower.add(net);
        const ref = `#PWR0${String(++pwrCount).padStart(2, '0')}`;
        const libId = `power:${net}`;
        const rot = net === 'GND' ? (dy === -1 ? 180 : 0) : dy === 1 ? 180 : 0;
        items.push(powerInstance(libId, net, ref, sx, sy, rot, uuidFrom(`${seed}:pwr:${s.r.ref}:${pin.number}`), instances(ref)));
      } else {
        const angle = dx === 1 ? 0 : dx === -1 ? 180 : dy === -1 ? 90 : 270;
        items.push(L('label', net, L('at', sx, sy, angle), L('fields_autoplaced', sym('yes')), L('effects', font(), L('justify', sym(angle === 180 || angle === 270 ? 'right' : 'left'), sym('bottom'))), L('uuid', uuidFrom(`${seed}:label:${s.r.ref}:${pin.number}`))));
      }
    }
  }

  // Power flags: a net with power inputs but nothing driving it (connector or module supply) gets a
  // PWR_FLAG, which tells KiCad's ERC where the power comes from.
  let flagX = snap(col + colWidth + 30);
  for (const net of rd.nets) {
    const types = net.nodes.map((n) => n.pin.type);
    if (!types.includes('power_in') && !isPowerNet(net.name)) continue;
    if (types.includes('power_out')) continue;
    const fx = flagX;
    const fy = 30.48;
    flagX = snap(flagX + 15.24);
    const fref = `#FLG0${String(++flagCount).padStart(2, '0')}`;
    items.push(powerInstance('power:PWR_FLAG', 'PWR_FLAG', fref, fx, fy, 0, uuidFrom(`${seed}:flag:${net.name}`), instances(fref)));
    items.push(L('wire', L('pts', L('xy', fx, fy), L('xy', fx, snap(fy + 5.08))), L('stroke', L('width', 0), L('type', sym('default'))), L('uuid', uuidFrom(`${seed}:flagwire:${net.name}`))));
    if (isPowerNet(net.name)) {
      const ref = `#PWR0${String(++pwrCount).padStart(2, '0')}`;
      usedPower.add(net.name);
      items.push(powerInstance(`power:${net.name}`, net.name, ref, fx, snap(fy + 5.08), net.name === 'GND' ? 0 : 180, uuidFrom(`${seed}:flagpwr:${net.name}`), instances(ref)));
    } else {
      items.push(L('label', net.name, L('at', fx, snap(fy + 5.08), 270), L('fields_autoplaced', sym('yes')), L('effects', font(), L('justify', sym('right'), sym('bottom'))), L('uuid', uuidFrom(`${seed}:flaglabel:${net.name}`))));
    }
  }
  for (const net of usedPower) libSymbols.set(`power:${net}`, powerSymbol(net));
  if (flagCount) libSymbols.set('power:PWR_FLAG', powerSymbol('PWR_FLAG', true));

  // The design's notes as a text block on the sheet.
  const notes = [`Generated by Tariro Studio from: ${rd.design.description ?? rd.design.name}`, ...(rd.design.notes ?? []), 'Generated designs are a starting point: check them with ERC, DRC and the parts\' datasheets.'];
  items.push(L('text', notes.join('\n'), L('exclude_from_sim', sym('no')), L('at', 20.32, 10.16, 0), L('effects', font(1.27), L('justify', sym('left'), sym('top'))), L('uuid', uuidFrom(`${seed}:notes`))));

  const doc = L(
    'kicad_sch',
    L('version', KICAD_SCH_VERSION),
    L('generator', GENERATOR),
    L('generator_version', '1.0'),
    L('uuid', rootUuid),
    L('paper', 'A3'),
    L('title_block', L('title', rd.design.name), L('company', 'Tariro Studio')),
    L('lib_symbols', ...libSymbols.values()),
    ...items,
    L('sheet_instances', L('path', '/', L('page', '1'))),
  );
  return `${writeSExpr(doc)}\n`;
}

function powerInstance(libId: string, value: string, ref: string, x: number, y: number, rot: number, uuid: string, inst: SExpr[]): SExpr[] {
  return L(
    'symbol',
    L('lib_id', libId),
    L('at', x, y, rot),
    L('unit', 1),
    L('exclude_from_sim', sym('no')),
    L('in_bom', sym('no')),
    L('on_board', sym('yes')),
    L('dnp', sym('no')),
    L('uuid', uuid),
    L('property', 'Reference', ref, L('at', x, y, 0), L('effects', font(), hidden())),
    L('property', 'Value', value, L('at', x, snap(y + (value === 'GND' ? 3.81 : -3.81)), 0), L('effects', font())),
    L('property', 'Footprint', '', L('at', x, y, 0), L('effects', font(), hidden())),
    L('property', 'Datasheet', '~', L('at', x, y, 0), L('effects', font(), hidden())),
    L('pin', '1', L('uuid', uuidFrom(`${uuid}:1`))),
    inst,
  );
}

// ── board ──

const LAYERS_2 = [
  [0, 'F.Cu', 'signal'],
  [31, 'B.Cu', 'signal'],
] as const;
const LAYERS_4_INNER = [
  [1, 'In1.Cu', 'signal'],
  [2, 'In2.Cu', 'signal'],
] as const;
const USER_LAYERS: Array<[number, string, string, string?]> = [
  [32, 'B.Adhes', 'user', 'B.Adhesive'],
  [33, 'F.Adhes', 'user', 'F.Adhesive'],
  [34, 'B.Paste', 'user'],
  [35, 'F.Paste', 'user'],
  [36, 'B.SilkS', 'user', 'B.Silkscreen'],
  [37, 'F.SilkS', 'user', 'F.Silkscreen'],
  [38, 'B.Mask', 'user'],
  [39, 'F.Mask', 'user'],
  [40, 'Dwgs.User', 'user', 'User.Drawings'],
  [41, 'Cmts.User', 'user', 'User.Comments'],
  [42, 'Eco1.User', 'user', 'User.Eco1'],
  [43, 'Eco2.User', 'user', 'User.Eco2'],
  [44, 'Edge.Cuts', 'user'],
  [45, 'Margin', 'user'],
  [46, 'B.CrtYd', 'user', 'B.Courtyard'],
  [47, 'F.CrtYd', 'user', 'F.Courtyard'],
  [48, 'B.Fab', 'user'],
  [49, 'F.Fab', 'user'],
];

function writePcb(rd: ResolvedDesign, placed: PlacedSymbol[], base: string, seed: string): { text: string; board: { width: number; height: number } } {
  const b = rd.design.board;
  // Nets named by local labels belong to the root sheet: KiCad calls them "/NAME" on the board.
  const netNames = ['', ...rd.nets.map((n) => boardNet(n.name))];
  // Pins on no net get KiCad's own "unconnected-(REF-PIN-PadN)" nets, as "Update PCB from Schematic" makes.
  const padNet = new Map<string, string>();
  for (const r of rd.nets) for (const node of r.nodes) padNet.set(`${node.ref}.${node.pin.number}`, boardNet(r.name));
  for (const s of placed) {
    const seen = new Set<string>();
    for (const pin of symbolPins(s.def)) {
      const key = `${s.r.ref}.${pin.number}`;
      if (padNet.has(key) || seen.has(pin.number)) continue;
      seen.add(pin.number);
      const name = pin.name && pin.name !== '~' ? `unconnected-(${s.r.ref}-${pin.name}-Pad${pin.number})` : `unconnected-(${s.r.ref}-Pad${pin.number})`;
      padNet.set(key, name);
      netNames.push(name);
    }
  }
  const netIndex = new Map(netNames.map((n, i) => [n, i]));

  // Shelf packing: biggest parts first, rows left to right.
  const margin = b.mountingHoles ? 8 : 4;
  const gap = 3;
  const items = placed
    .filter((s) => !s.r.part.mechanical)
    .map((s) => ({ s, bounds: roomFor(s) }))
    .sort((a, c) => (c.bounds.y1 - c.bounds.y0) * (c.bounds.x1 - c.bounds.x0) - (a.bounds.y1 - a.bounds.y0) * (a.bounds.x1 - a.bounds.x0));
  const totalArea = items.reduce((t, i) => t + (i.bounds.x1 - i.bounds.x0 + gap) * (i.bounds.y1 - i.bounds.y0 + gap), 0);
  const widest = Math.max(10, ...items.map((i) => i.bounds.x1 - i.bounds.x0));
  const rowWidth = b.width ? b.width - 2 * margin : Math.max(widest, Math.sqrt(totalArea) * 1.4);
  const positions = new Map<string, { x: number; y: number }>();
  let cx = margin;
  let cy = margin;
  let rowH = 0;
  let maxX = 0;
  for (const it of items) {
    const w = it.bounds.x1 - it.bounds.x0;
    const h = it.bounds.y1 - it.bounds.y0;
    if (cx > margin && cx + w > margin + rowWidth) {
      cx = margin;
      cy += rowH + gap;
      rowH = 0;
    }
    positions.set(it.s.r.ref, { x: round2(cx - it.bounds.x0), y: round2(cy - it.bounds.y0) });
    cx += w + gap;
    rowH = Math.max(rowH, h);
    maxX = Math.max(maxX, cx - gap);
  }
  const width = round2(b.width ?? Math.ceil(maxX + margin));
  const height = round2(b.height ?? Math.ceil(cy + rowH + margin));

  const footprints: SExpr[] = [];
  for (const s of placed) {
    let at = positions.get(s.r.ref);
    if (!at) {
      // Mechanical parts (mounting holes): the corners, in order.
      const corners = [
        { x: 4, y: 4 },
        { x: width - 4, y: 4 },
        { x: 4, y: height - 4 },
        { x: width - 4, y: height - 4 },
      ];
      const k = placed.filter((p) => p.r.part.mechanical).indexOf(s);
      at = corners[k % 4]!;
    }
    footprints.push(placeFootprint(s, at, padNet, netIndex, seed, `${projectFileBase(rd.design.name)}.kicad_sch`));
  }

  const copper = b.layers === 4 ? [LAYERS_2[0], ...LAYERS_4_INNER, LAYERS_2[1]] : [...LAYERS_2];
  const layers = L('layers', ...copper.map(([n, name, type]) => [sym(n), str(name), sym(type)] as SExpr[]), ...USER_LAYERS.map(([n, name, type, user]) => [sym(n), str(name), sym(type), ...(user ? [str(user)] : [])] as SExpr[]));
  const zones: SExpr[] = [];
  const gnd = netIndex.get(boardNet('GND'));
  if (b.groundPlane && gnd !== undefined) {
    const zoneLayers = b.layers === 4 ? ['In1.Cu'] : ['B.Cu'];
    for (const layer of zoneLayers) {
      zones.push(
        L(
          'zone',
          L('net', gnd),
          L('net_name', 'GND'),
          L('layer', layer),
          L('uuid', uuidFrom(`${seed}:zone:${layer}`)),
          L('hatch', sym('edge'), 0.5),
          L('connect_pads', L('clearance', 0.3)),
          L('min_thickness', 0.25),
          L('filled_areas_thickness', sym('no')),
          L('fill', L('thermal_gap', 0.5), L('thermal_bridge_width', 0.5)),
          L('polygon', L('pts', L('xy', 0.5, 0.5), L('xy', width - 0.5, 0.5), L('xy', width - 0.5, height - 0.5), L('xy', 0.5, height - 0.5))),
        ),
      );
    }
  }
  const doc = L(
    'kicad_pcb',
    L('version', KICAD_PCB_VERSION),
    L('generator', GENERATOR),
    L('generator_version', '1.0'),
    L('general', L('thickness', 1.6), L('legacy_teardrops', sym('no'))),
    L('paper', 'A4'),
    L('title_block', L('title', rd.design.name), L('company', 'Tariro Studio')),
    layers,
    L('setup', L('pad_to_mask_clearance', 0), L('allow_soldermask_bridges_in_footprints', sym('no'))),
    ...netNames.map((n, i) => L('net', i, n)),
    ...footprints,
    L('gr_rect', L('start', 0, 0), L('end', width, height), L('stroke', L('width', 0.1), L('type', sym('default'))), L('fill', sym('none')), L('layer', 'Edge.Cuts'), L('uuid', uuidFrom(`${seed}:outline`))),
    ...zones,
  );
  void base;
  return { text: `${writeSExpr(doc)}\n`, board: { width, height } };
}
const round2 = (v: number) => Math.round(v * 100) / 100;
/** A design net's name on the board. */
const boardNet = (n: string) => (isPowerNet(n) ? n : `/${n}`);

/** The room a part takes: its footprint, and the whole of a module that plugs into a plain header. */
function roomFor(s: PlacedSymbol) {
  const bounds = footprintBounds(s.fpDef);
  const look = partLook(s.fpId, { value: s.r.value });
  if (look?.kind !== 'oled' && look?.kind !== 'breakout') return bounds;
  const b = look.body;
  return { x0: Math.min(bounds.x0, b.x0), y0: Math.min(bounds.y0, b.y0), x1: Math.max(bounds.x1, b.x1), y1: Math.max(bounds.y1, b.y1) };
}

function placeFootprint(s: PlacedSymbol, at: { x: number; y: number }, padNet: Map<string, string>, netIndex: Map<string, number>, seed: string, sheetFile: string): SExpr[] {
  const pinNames = new Map(symbolPins(s.def).map((p) => [p.number, p.name]));
  const fp = clone(s.fpDef);
  fp[1] = str(s.fpId);
  const out: SExpr[] = [fp[0]!, fp[1]!];
  let uuidN = 0;
  const nextUuid = () => uuidFrom(`${seed}:fp:${s.r.ref}:${uuidN++}`);
  for (const e of fp.slice(2)) {
    const h = head(e);
    if (h === 'version' || h === 'generator' || h === 'generator_version' || h === 'tedit' || h === 'uuid' || h === 'at') continue;
    if (!isList(e)) continue;
    if (h === 'property') {
      const name = atomAt(e, 1);
      if (name === 'Reference') e[2] = str(s.r.ref);
      else if (name === 'Value') e[2] = str(s.r.value);
      else if (name === 'Footprint') e[2] = str(s.fpId);
      else if (name === 'Description') e[2] = str(s.r.part.description);
      else if (name === 'Datasheet') e[2] = str(s.r.part.datasheet ?? '~');
    }
    if (h === 'fp_text') {
      const kind = atomAt(e, 1);
      if (kind === 'reference') e[2] = str(s.r.ref);
      if (kind === 'value') e[2] = str(s.r.value);
    }
    if (h === 'pad') {
      const n = atomAt(e, 1) ?? '';
      const net = padNet.get(`${s.r.ref}.${n}`);
      // Drop any net the library copy carried, then set ours.
      for (let i = e.length - 1; i >= 0; i--) if (['net', 'uuid', 'pinfunction', 'pintype'].includes(head(e[i]) ?? '')) e.splice(i, 1);
      if (net !== undefined) e.push(L('net', netIndex.get(net)!, net));
      const pin = s.r.part.pins.find((p) => p.number === n);
      if (pin && net !== undefined) e.push(L('pinfunction', pinNames.get(n) ?? pin.name), L('pintype', net.startsWith('unconnected-') ? `${pin.type}+no_connect` : pin.type));
    }
    if (['property', 'fp_text', 'fp_line', 'fp_rect', 'fp_circle', 'fp_arc', 'fp_poly', 'pad', 'zone', 'group'].includes(h ?? '')) {
      for (let i = e.length - 1; i >= 0; i--) if (head(e[i]) === 'uuid') e.splice(i, 1);
      e.push(L('uuid', nextUuid()));
    }
    out.push(e);
  }
  // The footprint's Description matches its symbol's (KiCad's schematic-parity check compares them).
  if (!out.some((e) => head(e) === 'property' && atomAt(e as SExpr[], 1) === 'Description')) {
    out.push(L('property', 'Description', s.r.part.description, L('at', 0, 0, 0), L('layer', 'F.Fab'), L('hide', sym('yes')), L('uuid', nextUuid()), L('effects', L('font', L('size', 1.27, 1.27), L('thickness', 0.15)))));
  }
  if (s.r.part.mechanical) {
    const ref = out.find((e) => head(e) === 'property' && atomAt(e as SExpr[], 1) === 'Reference') as SExpr[] | undefined;
    if (ref && !child(ref, 'hide')) ref.splice(ref.findIndex((x) => head(x) === 'layer') + 1, 0, L('hide', sym('yes')));
  }
  // KiCad wants layer, uuid and position right after the name.
  const layerIdx = out.findIndex((e) => head(e) === 'layer');
  const layer = layerIdx >= 0 ? out.splice(layerIdx, 1)[0]! : L('layer', 'F.Cu');
  out.splice(2, 0, layer, L('uuid', uuidFrom(`${seed}:fpuuid:${s.r.ref}`)), L('at', at.x, at.y));
  // Link to the schematic symbol, as "Update PCB from schematic" does.
  const propsEnd = out.reduce((last, e, i) => (head(e) === 'property' ? i : last), 4);
  out.splice(propsEnd + 1, 0, L('path', `/${s.uuid}`), L('sheetname', 'Root'), L('sheetfile', sheetFile));
  return out;
}

// ───────────────────────── reading libraries ─────────────────────────

/**
 * Find a symbol in a `.kicad_sym` file's text and return it ready to embed: a derived symbol
 * (`extends`) is flattened onto its parent's drawing, as KiCad does when it places one.
 */
export function symbolFromLibrary(libText: string, name: string): SExpr[] | undefined {
  const [root] = parseSExpr(libText);
  if (!isList(root) || head(root) !== 'kicad_symbol_lib') return undefined;
  const all = children(root, 'symbol');
  const find = (n: string) => all.find((s) => atomAt(s, 1) === n);
  const own = find(name);
  if (!own) return undefined;
  const parentName = atomAt(child(own, 'extends'), 1);
  if (!parentName) return clone(own);
  const parent = find(parentName);
  if (!parent) return undefined;
  const flat = clone(parent);
  flat[1] = str(name);
  // The child's own properties replace the parent's; the drawing units are renamed.
  const ownProps = children(own, 'property');
  const keep = flat.filter((e) => head(e) !== 'property' && head(e) !== 'extends');
  const units = keep.filter((e) => head(e) === 'symbol') as SExpr[][];
  for (const u of units) {
    const n = atomAt(u, 1) ?? '';
    if (n.startsWith(`${parentName}_`)) u[1] = str(`${name}_${n.slice(parentName.length + 1)}`);
  }
  const before = keep.filter((e) => isAtom(e) || (head(e) !== 'symbol' && head(e) !== 'embedded_fonts'));
  const after = keep.filter((e) => isList(e) && (head(e) === 'symbol' || head(e) === 'embedded_fonts'));
  return [...before, ...ownProps.map((p) => clone(p)), ...after] as SExpr[];
}

/** A `.kicad_mod` file's footprint. */
export function footprintFromFile(text: string): SExpr[] | undefined {
  const [root] = parseSExpr(text);
  if (!isList(root) || (head(root) !== 'footprint' && head(root) !== 'module')) return undefined;
  if (head(root) === 'module') root[0] = sym('footprint');
  return root;
}
