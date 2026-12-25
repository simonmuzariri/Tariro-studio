/**
 * The schematic editor's model: a KiCad schematic (.kicad_sch) read into what the editor draws,
 * the connections it makes, and the edits it does (wires, buses, labels, power ports, parts,
 * junctions, no-connect flags, text, moves, rotations, flips, deletions, annotation).
 *
 * The file's own S-expression tree is the document. An edit returns a new tree that shares every
 * item it did not touch, and never changes an item in place: an undo step is the previous tree,
 * and everything the editor does not understand (newer fields, images, rule areas, instance data)
 * is written back exactly as it was read, so the file still opens unchanged in the full editor.
 *
 * Geometry follows KiCad: sheet coordinates in millimetres with y growing down; symbol library
 * coordinates with y growing up; a placed symbol's orientation is (at x y angle) plus an optional
 * (mirror x|y), applied as rotate first, then mirror.
 */
import { atomAt, child, children, clone, head, isAtom, isList, L, numAt, parseSExpr, str, sym, writeSExpr, type SExpr } from './sexpr.js';

/** KiCad's connection grid: 50 mil. Wires and pins meet on it. */
export const SCH_GRID = 1.27;

export interface Pt {
  x: number;
  y: number;
}
export interface SchBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** What the editor draws: lines, circles, paths and text, each with a class for its colour. */
export type SchShape =
  | { k: 'line'; pts: Pt[]; cls: string; w?: number; fill?: 'none' | 'outline' | 'background'; closed?: boolean; dash?: boolean }
  | { k: 'circle'; c: Pt; r: number; cls: string; w?: number; fill?: 'none' | 'outline' | 'background' }
  | { k: 'path'; d: string; cls: string; w?: number; fill?: 'none' | 'outline' | 'background' }
  | { k: 'text'; at: Pt; text: string; size: number; angle: 0 | 90; hj: 'left' | 'center' | 'right'; vj: 'top' | 'center' | 'bottom'; cls: string; bold?: boolean; italic?: boolean };

export interface SchPin {
  number: string;
  name: string;
  type: string;
  /** Connection point (sheet). */
  at: Pt;
  hidden: boolean;
}

export type ItemKind = 'symbol' | 'wire' | 'bus' | 'bus_entry' | 'junction' | 'no_connect' | 'label' | 'global_label' | 'hierarchical_label' | 'directive_label' | 'text' | 'text_box' | 'polyline' | 'rectangle' | 'circle' | 'arc' | 'bezier' | 'sheet' | 'image';

export interface ItemView {
  uuid: string;
  kind: ItemKind;
  shapes: SchShape[];
  /** Area used for picking and box selection. */
  box: SchBox;
  /** Where things connect to it. */
  points: Pt[];
  // symbols
  libId?: string;
  ref?: string;
  value?: string;
  footprint?: string;
  unit?: number;
  units?: number;
  power?: boolean;
  dnp?: boolean;
  inBom?: boolean;
  onBoard?: boolean;
  pins?: SchPin[];
  fields?: Array<{ name: string; value: string; hidden: boolean }>;
  /** The library symbol is missing from the file's lib_symbols. */
  missing?: boolean;
  // wires, buses, lines
  a?: Pt;
  b?: Pt;
  // labels and text
  text?: string;
  shape?: string;
  at?: Pt;
  angle?: number;
  mirror?: 'x' | 'y' | null;
  // sheets
  sheetName?: string;
  sheetFile?: string;
}

export interface SchView {
  items: ItemView[];
  byUuid: Map<string, ItemView>;
  /** Paper size (mm). */
  paper: { name: string; w: number; h: number };
  title: { title: string; date: string; rev: string; company: string };
  version: number;
}

/** Which sheet instance is being edited: the project name and the sheet path ("/<root uuid>[/<sheet uuid>…]"). */
export interface SheetContext {
  project: string;
  path: string;
}

const EPS = 1e-3;
const r4 = (v: number) => Math.round(v * 10_000) / 10_000;
export const snapTo = (v: number, g = SCH_GRID) => r4(Math.round(v / g) * g);
export const snapPt = (p: Pt, g = SCH_GRID): Pt => ({ x: snapTo(p.x, g), y: snapTo(p.y, g) });
export const samePt = (a: Pt, b: Pt) => Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS;
export const ptKey = (p: Pt) => `${Math.round(p.x * 1000)},${Math.round(p.y * 1000)}`;
const emptyBox = (): SchBox => ({ x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
function grow(b: SchBox, p: Pt, pad = 0) {
  b.x0 = Math.min(b.x0, p.x - pad);
  b.y0 = Math.min(b.y0, p.y - pad);
  b.x1 = Math.max(b.x1, p.x + pad);
  b.y1 = Math.max(b.y1, p.y + pad);
}
const finite = (b: SchBox, at: Pt): SchBox => (Number.isFinite(b.x0) ? b : { x0: at.x - 1, y0: at.y - 1, x1: at.x + 1, y1: at.y + 1 });

/** Distance from p to the segment a–b. */
export function segDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
/** p lies on segment a–b but not at either end. */
export function onInterior(p: Pt, a: Pt, b: Pt): boolean {
  return !samePt(p, a) && !samePt(p, b) && segDist(p, a, b) < EPS;
}

// ───────────────────────── reading ─────────────────────────

export function parseSchematic(text: string): SExpr[] {
  const [root] = parseSExpr(text);
  if (!isList(root) || head(root) !== 'kicad_sch') throw new Error('This is not a schematic file.');
  return root;
}
export const schematicText = (root: SExpr[]) => `${writeSExpr(root)}\n`;

export const uuidOf = (e: SExpr[]): string | undefined => atomAt(child(e, 'uuid'), 1);
const ptOf = (e: SExpr[] | undefined): Pt => ({ x: numAt(e, 1) ?? 0, y: numAt(e, 2) ?? 0 });
const xyList = (e: SExpr[] | undefined): Pt[] => children(child(e ?? [], 'pts') ?? [], 'xy').map(ptOf);
export const fileVersion = (root: SExpr[]) => numAt(child(root, 'version'), 1) ?? 0;

/** The (hide yes) / bare hide forms KiCad uses in effects, properties and pins. */
function hidden(e: SExpr[] | undefined): boolean {
  if (!e) return false;
  const h = child(e, 'hide');
  if (h && atomAt(h, 1) !== 'no') return true;
  if (e.some((x) => isAtom(x) && x.atom === 'hide')) return true;
  const eff = child(e, 'effects');
  if (eff && eff !== e) return hidden(eff);
  return false;
}
function fontSize(e: SExpr[] | undefined, fallback = 1.27): number {
  return numAt(child(child(child(e ?? [], 'effects') ?? [], 'font') ?? [], 'size'), 1) ?? fallback;
}
function justify(e: SExpr[] | undefined): { hj: 'left' | 'center' | 'right'; vj: 'top' | 'center' | 'bottom' } {
  const j = child(child(e ?? [], 'effects') ?? [], 'justify');
  const words = (j ?? []).slice(1).filter(isAtom).map((a) => a.atom);
  return { hj: words.includes('left') ? 'left' : words.includes('right') ? 'right' : 'center', vj: words.includes('top') ? 'top' : words.includes('bottom') ? 'bottom' : 'center' };
}
const isBold = (e: SExpr[] | undefined) => {
  const b = child(child(child(e ?? [], 'effects') ?? [], 'font') ?? [], 'bold');
  return !!b && atomAt(b, 1) !== 'no';
};

const PAPER: Record<string, [number, number]> = { A5: [210, 148], A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594], A0: [1189, 841], A: [279.4, 215.9], B: [431.8, 279.4], C: [558.8, 431.8], D: [863.6, 558.8], E: [1117.6, 863.6], USLetter: [279.4, 215.9], USLegal: [355.6, 215.9], USLedger: [431.8, 279.4] };

// ── symbol orientation ──

/** Lib (y up) to sheet offset: sheet = (m0·x + m1·y, m2·x + m3·y). */
export type Mat = [number, number, number, number];
const NORMAL: Mat = [1, 0, 0, -1];
const mul = (t: Mat, m: Mat): Mat => [t[0] * m[0] + t[1] * m[2], t[0] * m[1] + t[1] * m[3], t[2] * m[0] + t[3] * m[2], t[2] * m[1] + t[3] * m[3]];
/** Rotate 90° counter-clockwise as seen on the sheet. */
const ROT_CCW: Mat = [0, 1, -1, 0];
const ROT_CW: Mat = [0, -1, 1, 0];
/** Flip left–right (KiCad "mirror y"). */
const FLIP_LR: Mat = [-1, 0, 0, 1];
/** Flip top–bottom (KiCad "mirror x"). */
const FLIP_TB: Mat = [1, 0, 0, -1];
export function orientMatrix(angle: number, mirror: 'x' | 'y' | null): Mat {
  let m = NORMAL;
  const turns = (((Math.round(angle / 90) % 4) + 4) % 4) as number;
  for (let i = 0; i < turns; i++) m = mul(ROT_CCW, m);
  if (mirror === 'x') m = mul(FLIP_TB, m);
  if (mirror === 'y') m = mul(FLIP_LR, m);
  return m;
}
function decompose(m: Mat, prefer: 'x' | 'y' | null): { angle: number; mirror: 'x' | 'y' | null } {
  const order: Array<'x' | 'y' | null> = [null, prefer ?? 'y', prefer === 'x' ? 'y' : 'x'];
  for (const mirror of order) for (const angle of [0, 90, 180, 270]) if (orientMatrix(angle, mirror).every((v, i) => v === m[i])) return { angle, mirror };
  return { angle: 0, mirror: null };
}
const apply = (m: Mat, p: Pt): Pt => ({ x: m[0] * p.x + m[1] * p.y, y: m[2] * p.x + m[3] * p.y });
function symbolOrientation(item: SExpr[]): { at: Pt; angle: number; mirror: 'x' | 'y' | null; m: Mat } {
  const at = child(item, 'at');
  const angle = numAt(at, 3) ?? 0;
  const mirrorAtom = atomAt(child(item, 'mirror'), 1);
  const mirror = mirrorAtom === 'x' || mirrorAtom === 'y' ? mirrorAtom : null;
  return { at: ptOf(at), angle, mirror, m: orientMatrix(angle, mirror) };
}

// ── arcs ──

function circleFrom3(a: Pt, m: Pt, b: Pt): { c: Pt; r: number } | null {
  const d = 2 * (a.x * (m.y - b.y) + m.x * (b.y - a.y) + b.x * (a.y - m.y));
  if (Math.abs(d) < 1e-9) return null;
  const a2 = a.x * a.x + a.y * a.y;
  const m2 = m.x * m.x + m.y * m.y;
  const b2 = b.x * b.x + b.y * b.y;
  const c = { x: (a2 * (m.y - b.y) + m2 * (b.y - a.y) + b2 * (a.y - m.y)) / d, y: (a2 * (b.x - m.x) + m2 * (a.x - b.x) + b2 * (m.x - a.x)) / d };
  return { c, r: Math.hypot(a.x - c.x, a.y - c.y) };
}
const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
/** An SVG path for the arc from a through m to b (sheet coordinates). */
export function arcPath(a: Pt, m: Pt, b: Pt): string {
  const circ = circleFrom3(a, m, b);
  if (!circ) return `M${r4(a.x)} ${r4(a.y)}L${r4(b.x)} ${r4(b.y)}`;
  const sweep = cross(a, m, b) > 0 ? 1 : 0;
  const large = Math.sign(cross(a, b, circ.c)) === Math.sign(cross(a, b, m)) && Math.abs(cross(a, b, circ.c)) > 1e-9 ? 1 : 0;
  return `M${r4(a.x)} ${r4(a.y)}A${r4(circ.r)} ${r4(circ.r)} 0 ${large} ${sweep} ${r4(b.x)} ${r4(b.y)}`;
}

// ── library symbols ──

interface LibGraphic {
  e: SExpr[];
  unit: number;
  style: number;
}
interface LibSymbol {
  def: SExpr[];
  graphics: LibGraphic[];
  pins: Array<{ e: SExpr[]; unit: number; style: number }>;
  units: number;
  power: boolean;
  pinNamesHidden: boolean;
  pinNumbersHidden: boolean;
  pinNameOffset: number;
}
const libCache = new WeakMap<SExpr[], LibSymbol>();
function libSymbol(def: SExpr[]): LibSymbol {
  const cached = libCache.get(def);
  if (cached) return cached;
  const graphics: LibGraphic[] = [];
  const pins: LibSymbol['pins'] = [];
  let units = 1;
  for (const u of children(def, 'symbol')) {
    const m = /_(\d+)_(\d+)$/.exec(atomAt(u, 1) ?? '');
    const unit = m ? Number(m[1]) : 0;
    const style = m ? Number(m[2]) : 0;
    units = Math.max(units, unit);
    for (const g of u) {
      if (!isList(g)) continue;
      const h = head(g);
      if (h === 'pin') pins.push({ e: g, unit, style });
      else if (h === 'rectangle' || h === 'polyline' || h === 'circle' || h === 'arc' || h === 'bezier' || h === 'text' || h === 'text_box') graphics.push({ e: g, unit, style });
    }
  }
  const pn = child(def, 'pin_names');
  const pnum = child(def, 'pin_numbers');
  const out: LibSymbol = {
    def,
    graphics,
    pins,
    units,
    power: !!child(def, 'power'),
    pinNamesHidden: hidden(pn),
    pinNumbersHidden: hidden(pnum),
    pinNameOffset: numAt(child(pn ?? [], 'offset'), 1) ?? 0.508,
  };
  libCache.set(def, out);
  return out;
}

const fillOf = (g: SExpr[]): 'none' | 'outline' | 'background' => {
  const t = atomAt(child(child(g, 'fill') ?? [], 'type'), 1);
  return t === 'outline' ? 'outline' : t === 'background' || t === 'color' ? 'background' : 'none';
};
const widthOf = (g: SExpr[]) => numAt(child(child(g, 'stroke') ?? [], 'width'), 1) ?? numAt(child(g, 'width'), 1) ?? 0;
const dashOf = (g: SExpr[]) => {
  const t = atomAt(child(child(g, 'stroke') ?? [], 'type'), 1);
  return !!t && t !== 'default' && t !== 'solid';
};

/** Lib graphics (y up) drawn at `at` with orientation `m`. */
function graphicShapes(g: SExpr[], at: Pt, m: Mat, cls: string): SchShape[] {
  const T = (p: Pt) => {
    const q = apply(m, p);
    return { x: at.x + q.x, y: at.y + q.y };
  };
  const w = widthOf(g);
  const fill = fillOf(g);
  switch (head(g)) {
    case 'rectangle': {
      const s = ptOf(child(g, 'start'));
      const e = ptOf(child(g, 'end'));
      return [{ k: 'line', pts: [T(s), T({ x: e.x, y: s.y }), T(e), T({ x: s.x, y: e.y })], closed: true, cls, w, fill }];
    }
    case 'polyline':
      return [{ k: 'line', pts: xyList(g).map(T), cls, w, fill }];
    case 'circle': {
      const c = T(ptOf(child(g, 'center')));
      return [{ k: 'circle', c, r: numAt(child(g, 'radius'), 1) ?? 1, cls, w, fill }];
    }
    case 'arc': {
      const a = T(ptOf(child(g, 'start')));
      const mid = child(g, 'mid');
      const b = T(ptOf(child(g, 'end')));
      if (!mid) return [{ k: 'line', pts: [a, b], cls, w }];
      return [{ k: 'path', d: arcPath(a, T(ptOf(mid)), b), cls, w, fill }];
    }
    case 'bezier': {
      const p = xyList(g).map(T);
      if (p.length < 4) return [{ k: 'line', pts: p, cls, w }];
      return [{ k: 'path', d: `M${r4(p[0]!.x)} ${r4(p[0]!.y)}C${p.slice(1, 4).map((q) => `${r4(q.x)} ${r4(q.y)}`).join(' ')}`, cls, w, fill }];
    }
    case 'text': {
      const text = atomAt(g, 1) ?? '';
      const atE = child(g, 'at');
      let a = numAt(atE, 3) ?? 0;
      if (Math.abs(a) > 360) a /= 10;
      const vertical = Math.round(a / 90) % 2 !== 0;
      const swapped = m[1] !== 0;
      const { hj, vj } = justify(g);
      return [{ k: 'text', at: T(ptOf(atE)), text, size: fontSize(g), angle: vertical !== swapped ? 90 : 0, hj, vj, cls: 'symtext', bold: isBold(g) }];
    }
    case 'text_box': {
      const s = ptOf(child(g, 'at'));
      const size = ptOf(child(g, 'size'));
      return [{ k: 'line', pts: [T(s), T({ x: s.x + size.x, y: s.y }), T({ x: s.x + size.x, y: s.y - size.y }), T({ x: s.x, y: s.y - size.y })], closed: true, cls, w, fill }];
    }
  }
  return [];
}

/** A pin's line, name and number. */
function pinShapes(lib: LibSymbol, pin: SExpr[], at: Pt, m: Mat, power: boolean): { shapes: SchShape[]; pin: SchPin } {
  const pa = child(pin, 'at');
  const p = ptOf(pa);
  const ang = ((numAt(pa, 3) ?? 0) * Math.PI) / 180;
  const len = numAt(child(pin, 'length'), 1) ?? 2.54;
  const endLib = { x: p.x + Math.cos(ang) * len, y: p.y + Math.sin(ang) * len };
  const T = (q: Pt) => {
    const r = apply(m, q);
    return { x: r4(at.x + r.x), y: r4(at.y + r.y) };
  };
  const a = T(p);
  const b = T(endLib);
  const name = atomAt(child(pin, 'name'), 1) ?? '~';
  const number = atomAt(child(pin, 'number'), 1) ?? '';
  const isHidden = hidden(pin);
  const shapes: SchShape[] = [];
  const info: SchPin = { number, name, type: atomAt(pin, 1) ?? 'passive', at: a, hidden: isHidden };
  if (isHidden || power) return { shapes, pin: info };
  shapes.push({ k: 'line', pts: [a, b], cls: 'pin' });
  const style = atomAt(pin, 2) ?? 'line';
  const d = { x: Math.sign(b.x - a.x), y: Math.sign(b.y - a.y) };
  if (style.includes('inverted')) shapes.push({ k: 'circle', c: { x: b.x - d.x * 0.5, y: b.y - d.y * 0.5 }, r: 0.5, cls: 'pin' });
  if (style.includes('clock')) shapes.push({ k: 'line', pts: [{ x: b.x - d.y * 0.5, y: b.y - d.x * 0.5 }, { x: b.x + d.x * 0.8, y: b.y + d.y * 0.8 }, { x: b.x + d.y * 0.5, y: b.y + d.x * 0.5 }], cls: 'pin' });
  const horizontal = d.x !== 0;
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const nSize = fontSize(child(pin, 'name'));
  const numSize = fontSize(child(pin, 'number'));
  const gap = 0.35;
  const showName = !lib.pinNamesHidden && name !== '~' && name !== '';
  const showNumber = !lib.pinNumbersHidden && number !== '';
  const plain = (s: string) => s.replace(/[_^~]\{([^}]*)\}/g, '$1');
  if (showName) {
    if (lib.pinNameOffset > 0) {
      const q = { x: b.x + d.x * lib.pinNameOffset, y: b.y + d.y * lib.pinNameOffset };
      const forward = horizontal ? d.x > 0 : d.y < 0;
      shapes.push({ k: 'text', at: q, text: plain(name), size: nSize, angle: horizontal ? 0 : 90, hj: forward ? 'left' : 'right', vj: 'center', cls: 'pinname' });
    } else {
      shapes.push({ k: 'text', at: horizontal ? { x: mid.x, y: mid.y - gap } : { x: mid.x - gap, y: mid.y }, text: plain(name), size: nSize, angle: horizontal ? 0 : 90, hj: 'center', vj: 'bottom', cls: 'pinname' });
    }
  }
  if (showNumber) {
    const below = showName && lib.pinNameOffset <= 0;
    const off = below ? gap : -gap;
    shapes.push({ k: 'text', at: horizontal ? { x: mid.x, y: mid.y + off } : { x: mid.x + off, y: mid.y }, text: number, size: numSize, angle: horizontal ? 0 : 90, hj: 'center', vj: below ? 'top' : 'bottom', cls: 'pinnum' });
  }
  return { shapes, pin: info };
}

/** The reference an instance shows on the sheet being edited. */
function instanceRef(item: SExpr[], ctx: SheetContext | undefined): string | undefined {
  const inst = child(item, 'instances');
  if (!inst) return undefined;
  const paths = children(inst, 'project').flatMap((p) => children(p, 'path'));
  const here = ctx ? paths.find((p) => atomAt(p, 1) === ctx.path) : undefined;
  return atomAt(child((here ?? paths[0]) ?? [], 'reference'), 1);
}

function symbolView(item: SExpr[], libs: Map<string, SExpr[]>, ctx: SheetContext | undefined): ItemView {
  const libId = atomAt(child(item, 'lib_id'), 1) ?? '';
  const libName = atomAt(child(item, 'lib_name'), 1);
  const def = libs.get(libName ?? libId) ?? libs.get(libId);
  const { at, angle, mirror, m } = symbolOrientation(item);
  const unit = numAt(child(item, 'unit'), 1) ?? 1;
  const style = numAt(child(item, 'body_style'), 1) ?? numAt(child(item, 'convert'), 1) ?? 1;
  const shapes: SchShape[] = [];
  const pins: SchPin[] = [];
  const box = emptyBox();
  const lib = def ? libSymbol(def) : undefined;
  const power = !!lib?.power;
  if (lib) {
    const inUnit = (u: number, s: number) => (u === 0 || u === unit) && (s === 0 || s === style);
    for (const g of lib.graphics) if (inUnit(g.unit, g.style)) shapes.push(...graphicShapes(g.e, at, m, 'body'));
    const seen = new Set<string>();
    for (const p of lib.pins) {
      if (!inUnit(p.unit, p.style)) continue;
      const r = pinShapes(lib, p.e, at, m, power);
      const k = `${r.pin.number}@${ptKey(r.pin.at)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      shapes.push(...r.shapes);
      pins.push(r.pin);
    }
  } else {
    // Missing definition: a marked box so it can still be selected and deleted.
    shapes.push({ k: 'line', pts: [{ x: at.x - 2.54, y: at.y - 2.54 }, { x: at.x + 2.54, y: at.y - 2.54 }, { x: at.x + 2.54, y: at.y + 2.54 }, { x: at.x - 2.54, y: at.y + 2.54 }], closed: true, cls: 'missing' });
    shapes.push({ k: 'text', at, text: '?', size: 2, angle: 0, hj: 'center', vj: 'center', cls: 'missing' });
  }
  for (const s of shapes) for (const p of shapePoints(s)) grow(box, p);
  for (const p of pins) grow(box, p.at);
  if (power) grow(box, at, 0.8);
  // Fields: absolute positions; text turns with the symbol's quarter turns (as KiCad draws them).
  const ref = instanceRef(item, ctx) ?? propValue(item, 'Reference') ?? '';
  const fields: ItemView['fields'] = [];
  const swapped = m[1] !== 0;
  for (const prop of children(item, 'property')) {
    const name = atomAt(prop, 1) ?? '';
    let value = atomAt(prop, 2) ?? '';
    if (name === 'Reference') value = ref;
    const isHidden = hidden(prop);
    fields.push({ name, value, hidden: isHidden });
    if (isHidden || !value || name.startsWith('ki_')) continue;
    const pa = child(prop, 'at');
    const vertical = Math.round((numAt(pa, 3) ?? 0) / 90) % 2 !== 0;
    const { hj, vj } = justify(prop);
    shapes.push({ k: 'text', at: ptOf(pa), text: value, size: fontSize(prop), angle: vertical !== swapped ? 90 : 0, hj, vj, cls: name === 'Reference' ? 'ref' : name === 'Value' ? 'value' : 'field' });
  }
  return {
    uuid: uuidOf(item) ?? '',
    kind: 'symbol',
    shapes,
    box: finite(box, at),
    points: pins.map((p) => p.at),
    libId,
    ref,
    value: propValue(item, 'Value') ?? '',
    footprint: propValue(item, 'Footprint') ?? '',
    unit,
    units: lib?.units ?? 1,
    power,
    dnp: atomAt(child(item, 'dnp'), 1) === 'yes',
    inBom: atomAt(child(item, 'in_bom'), 1) !== 'no',
    onBoard: atomAt(child(item, 'on_board'), 1) !== 'no',
    pins,
    fields,
    missing: !lib,
    at,
    angle,
    mirror,
  };
}
const propValue = (item: SExpr[], name: string): string | undefined => {
  for (const p of children(item, 'property')) if (atomAt(p, 1) === name) return atomAt(p, 2);
  return undefined;
};

function shapePoints(s: SchShape): Pt[] {
  if (s.k === 'line') return s.pts;
  if (s.k === 'circle') return [{ x: s.c.x - s.r, y: s.c.y - s.r }, { x: s.c.x + s.r, y: s.c.y + s.r }];
  if (s.k === 'path') {
    const nums = s.d.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
    const pts: Pt[] = [];
    // Only the end points (arcs' radii and flags are skipped by taking the move and the last pair).
    if (nums.length >= 2) pts.push({ x: nums[0]!, y: nums[1]! });
    if (nums.length >= 4) pts.push({ x: nums[nums.length - 2]!, y: nums[nums.length - 1]! });
    return pts;
  }
  const w = textWidth(s.text, s.size);
  const h = s.size;
  const x0 = s.hj === 'left' ? 0 : s.hj === 'right' ? -w : -w / 2;
  const y0 = s.vj === 'top' ? 0 : s.vj === 'bottom' ? -h : -h / 2;
  if (s.angle === 90) return [{ x: s.at.x + y0, y: s.at.y - x0 }, { x: s.at.x + y0 + h, y: s.at.y - x0 - w }];
  return [{ x: s.at.x + x0, y: s.at.y + y0 }, { x: s.at.x + x0 + w, y: s.at.y + y0 + h }];
}
/** Text width as the editor draws it (its UI font, about 0.6 of the height per character). */
export const textWidth = (s: string, size: number) => Math.max(1, s.length) * size * 0.62;

// ── labels ──

function labelView(item: SExpr[], kind: 'label' | 'global_label' | 'hierarchical_label' | 'directive_label'): ItemView {
  const text = atomAt(item, 1) ?? '';
  const atE = child(item, 'at');
  const at = ptOf(atE);
  const angle = (((numAt(atE, 3) ?? 0) % 360) + 360) % 360;
  const size = fontSize(item);
  const shape = atomAt(child(item, 'shape'), 1) ?? 'passive';
  const shapes: SchShape[] = [];
  const box = emptyBox();
  // Directions: angle 0 → the label reads to the right of its point, 180 → left, 90 → up, 270 → down.
  const dir = angle === 0 ? { x: 1, y: 0 } : angle === 180 ? { x: -1, y: 0 } : angle === 90 ? { x: 0, y: -1 } : { x: 0, y: 1 };
  const vertical = dir.y !== 0;
  const forward = dir.x > 0 || dir.y < 0;
  const along = (d: number, side = 0): Pt => ({ x: r4(at.x + dir.x * d + (vertical ? side : 0)), y: r4(at.y + dir.y * d + (vertical ? 0 : side)) });
  const w = textWidth(text, size);
  if (kind === 'label') {
    shapes.push({ k: 'text', at: along(0.3, -0.3), text, size, angle: vertical ? 90 : 0, hj: forward ? 'left' : 'right', vj: 'bottom', cls: 'label' });
  } else if (kind === 'global_label' || kind === 'directive_label') {
    const half = size * 0.75;
    const tip = shape === 'input' || shape === 'bidirectional' || shape === 'tri_state' ? half : 0;
    const tail = shape === 'output' || shape === 'bidirectional' || shape === 'tri_state' ? half : 0;
    const len = w + size * 0.9 + tip + tail;
    if (kind === 'directive_label') {
      shapes.push({ k: 'line', pts: [along(0), along(size * 1.5)], cls: 'glabel' });
      shapes.push({ k: 'text', at: along(size * 1.8), text, size, angle: vertical ? 90 : 0, hj: forward ? 'left' : 'right', vj: 'center', cls: 'glabel' });
    } else {
      const pts = [along(0), along(tip, -half), along(len - tail, -half), along(len), along(len - tail, half), along(tip, half)];
      shapes.push({ k: 'line', pts, closed: true, cls: 'glabel' });
      shapes.push({ k: 'text', at: along(tip + size * 0.45), text, size, angle: vertical ? 90 : 0, hj: forward ? 'left' : 'right', vj: 'center', cls: 'glabel' });
    }
  } else {
    const s = size;
    const flag: Pt[] =
      shape === 'input'
        ? [along(0), along(s / 2, -s / 2), along(s, -s / 2), along(s, s / 2), along(s / 2, s / 2)]
        : shape === 'output'
          ? [along(0, -s / 2), along(s / 2, -s / 2), along(s), along(s / 2, s / 2), along(0, s / 2)]
          : shape === 'bidirectional' || shape === 'tri_state'
            ? [along(0), along(s / 2, -s / 2), along(s), along(s / 2, s / 2)]
            : [along(0, -s / 2), along(s, -s / 2), along(s, s / 2), along(0, s / 2)];
    shapes.push({ k: 'line', pts: flag, closed: true, cls: 'hlabel' });
    shapes.push({ k: 'text', at: along(s * 1.4), text, size, angle: vertical ? 90 : 0, hj: forward ? 'left' : 'right', vj: 'center', cls: 'hlabel' });
  }
  for (const s of shapes) for (const p of shapePoints(s)) grow(box, p);
  grow(box, at, 0.4);
  return { uuid: uuidOf(item) ?? '', kind, shapes, box, points: [at], text, shape, at, angle };
}

function textView(item: SExpr[]): ItemView {
  const text = atomAt(item, 1) ?? '';
  const atE = child(item, 'at');
  const at = ptOf(atE);
  const angle = (((numAt(atE, 3) ?? 0) % 360) + 360) % 360;
  const size = fontSize(item);
  let { hj } = justify(item);
  const { vj } = justify(item);
  if (angle === 180 || angle === 270) hj = hj === 'left' ? 'right' : hj === 'right' ? 'left' : 'center';
  const vertical = angle === 90 || angle === 270;
  const shapes: SchShape[] = [];
  const lines = text.split('\n');
  const step = size * 1.5;
  lines.forEach((line, i) => {
    const off = (vj === 'bottom' ? i - (lines.length - 1) : vj === 'center' ? i - (lines.length - 1) / 2 : i) * step;
    shapes.push({ k: 'text', at: vertical ? { x: at.x + off, y: at.y } : { x: at.x, y: at.y + off }, text: line, size, angle: vertical ? 90 : 0, hj, vj, cls: 'text', bold: isBold(item) });
  });
  const box = emptyBox();
  for (const s of shapes) for (const p of shapePoints(s)) grow(box, p);
  return { uuid: uuidOf(item) ?? '', kind: 'text', shapes, box: finite(box, at), points: [], text, at, angle };
}

function sheetView(item: SExpr[]): ItemView {
  const at = ptOf(child(item, 'at'));
  const size = ptOf(child(item, 'size'));
  const shapes: SchShape[] = [{ k: 'line', pts: [at, { x: at.x + size.x, y: at.y }, { x: at.x + size.x, y: at.y + size.y }, { x: at.x, y: at.y + size.y }], closed: true, cls: 'sheet', w: widthOf(item) }];
  const name = propValue(item, 'Sheetname') ?? propValue(item, 'Sheet name') ?? '';
  const file = propValue(item, 'Sheetfile') ?? propValue(item, 'Sheet file') ?? '';
  for (const prop of children(item, 'property')) {
    if (hidden(prop)) continue;
    const pn = atomAt(prop, 1);
    const pa = child(prop, 'at');
    const { hj, vj } = justify(prop);
    const v = atomAt(prop, 2) ?? '';
    shapes.push({ k: 'text', at: ptOf(pa), text: pn === 'Sheetfile' || pn === 'Sheet file' ? `File: ${v}` : v, size: fontSize(prop), angle: Math.round((numAt(pa, 3) ?? 0) / 90) % 2 ? 90 : 0, hj, vj, cls: pn === 'Sheetname' || pn === 'Sheet name' ? 'sheetname' : 'field' });
  }
  const points: Pt[] = [];
  for (const pin of children(item, 'pin')) {
    const pa = child(pin, 'at');
    const p = ptOf(pa);
    points.push(p);
    const a = numAt(pa, 3) ?? 0;
    // Sheet pins sit on the edge; their name reads inwards.
    const inward = a === 180 ? { x: 1, y: 0 } : a === 0 ? { x: -1, y: 0 } : a === 90 ? { x: 0, y: 1 } : { x: 0, y: -1 };
    const s = fontSize(pin);
    shapes.push({ k: 'line', pts: [p, { x: p.x + inward.x * s * 0.5 - inward.y * s * 0.5, y: p.y + inward.y * s * 0.5 - inward.x * s * 0.5 }, { x: p.x + inward.x * s, y: p.y + inward.y * s }, { x: p.x + inward.x * s * 0.5 + inward.y * s * 0.5, y: p.y + inward.y * s * 0.5 + inward.x * s * 0.5 }], closed: true, cls: 'hlabel' });
    shapes.push({ k: 'text', at: { x: p.x + inward.x * s * 1.4, y: p.y + inward.y * s * 1.4 }, text: atomAt(pin, 1) ?? '', size: s, angle: inward.y !== 0 ? 90 : 0, hj: inward.x > 0 || inward.y < 0 ? 'left' : 'right', vj: 'center', cls: 'hlabel' });
  }
  const box = { x0: at.x, y0: at.y, x1: at.x + size.x, y1: at.y + size.y };
  return { uuid: uuidOf(item) ?? '', kind: 'sheet', shapes, box, points, sheetName: name, sheetFile: file, at };
}

const viewCache = new WeakMap<SExpr[], { libs: Map<string, SExpr[]>; ctx: string; view: ItemView }>();

function itemView(item: SExpr[], libs: Map<string, SExpr[]>, ctx: SheetContext | undefined): ItemView | undefined {
  const ctxKey = ctx ? ctx.path : '';
  const hit = viewCache.get(item);
  if (hit && hit.libs === libs && hit.ctx === ctxKey) return hit.view;
  const v = computeItemView(item, libs, ctx);
  if (v) viewCache.set(item, { libs, ctx: ctxKey, view: v });
  return v;
}

function computeItemView(item: SExpr[], libs: Map<string, SExpr[]>, ctx: SheetContext | undefined): ItemView | undefined {
  const uuid = uuidOf(item);
  if (!uuid) return undefined;
  const h = head(item) as string;
  switch (h) {
    case 'symbol':
      return symbolView(item, libs, ctx);
    case 'wire':
    case 'bus': {
      const [a, b] = xyList(item);
      if (!a || !b) return undefined;
      const box = emptyBox();
      grow(box, a, 0.3);
      grow(box, b, 0.3);
      return { uuid, kind: h, shapes: [{ k: 'line', pts: [a, b], cls: h, w: widthOf(item), dash: dashOf(item) }], box, points: [a, b], a, b };
    }
    case 'bus_entry': {
      const a = ptOf(child(item, 'at'));
      const s = ptOf(child(item, 'size'));
      const b = { x: r4(a.x + s.x), y: r4(a.y + s.y) };
      const box = emptyBox();
      grow(box, a, 0.3);
      grow(box, b, 0.3);
      return { uuid, kind: 'bus_entry', shapes: [{ k: 'line', pts: [a, b], cls: 'wire' }], box, points: [a, b], a, b };
    }
    case 'junction': {
      const at = ptOf(child(item, 'at'));
      const d = numAt(child(item, 'diameter'), 1) || 0.9144;
      return { uuid, kind: 'junction', shapes: [{ k: 'circle', c: at, r: d / 2, cls: 'junction', fill: 'outline' }], box: { x0: at.x - 0.6, y0: at.y - 0.6, x1: at.x + 0.6, y1: at.y + 0.6 }, points: [at], at };
    }
    case 'no_connect': {
      const at = ptOf(child(item, 'at'));
      const s = 0.635;
      return {
        uuid,
        kind: 'no_connect',
        shapes: [
          { k: 'line', pts: [{ x: at.x - s, y: at.y - s }, { x: at.x + s, y: at.y + s }], cls: 'nc' },
          { k: 'line', pts: [{ x: at.x + s, y: at.y - s }, { x: at.x - s, y: at.y + s }], cls: 'nc' },
        ],
        box: { x0: at.x - 0.8, y0: at.y - 0.8, x1: at.x + 0.8, y1: at.y + 0.8 },
        points: [at],
        at,
      };
    }
    case 'label':
    case 'global_label':
    case 'hierarchical_label':
    case 'directive_label':
    case 'netclass_flag':
      return labelView(item, h === 'netclass_flag' ? 'directive_label' : h);
    case 'text':
      return textView(item);
    case 'text_box': {
      const at = ptOf(child(item, 'at'));
      const size = ptOf(child(item, 'size'));
      const text = atomAt(item, 1) ?? '';
      const shapes: SchShape[] = [{ k: 'line', pts: [at, { x: at.x + size.x, y: at.y }, { x: at.x + size.x, y: at.y + size.y }, { x: at.x, y: at.y + size.y }], closed: true, cls: 'note', fill: fillOf(item) === 'none' ? 'none' : 'background' }];
      text.split('\n').forEach((line, i) => shapes.push({ k: 'text', at: { x: at.x + 0.6, y: at.y + 0.6 + i * fontSize(item) * 1.5 }, text: line, size: fontSize(item), angle: 0, hj: 'left', vj: 'top', cls: 'text' }));
      return { uuid, kind: 'text_box', shapes, box: { x0: at.x, y0: at.y, x1: at.x + size.x, y1: at.y + size.y }, points: [], text, at };
    }
    case 'polyline':
    case 'rectangle':
    case 'circle':
    case 'arc':
    case 'bezier': {
      const shapes = graphicShapes(item, { x: 0, y: 0 }, [1, 0, 0, 1], 'note');
      for (const s of shapes) if (s.k === 'line') s.dash = dashOf(item);
      const box = emptyBox();
      for (const s of shapes) for (const p of shapePoints(s)) grow(box, p, 0.3);
      const pts = h === 'polyline' ? xyList(item) : [];
      return { uuid, kind: h, shapes, box: finite(box, { x: 0, y: 0 }), points: [], a: pts[0], b: pts[pts.length - 1] };
    }
    case 'sheet':
      return sheetView(item);
    case 'image': {
      const at = ptOf(child(item, 'at'));
      return { uuid, kind: 'image', shapes: [{ k: 'line', pts: [{ x: at.x - 5, y: at.y - 5 }, { x: at.x + 5, y: at.y - 5 }, { x: at.x + 5, y: at.y + 5 }, { x: at.x - 5, y: at.y + 5 }], closed: true, cls: 'note', dash: true }], box: { x0: at.x - 5, y0: at.y - 5, x1: at.x + 5, y1: at.y + 5 }, points: [], at };
    }
  }
  return undefined;
}

/** The library symbols embedded in the file, by name. */
export function embeddedLibs(root: SExpr[]): Map<string, SExpr[]> {
  const libs = new Map<string, SExpr[]>();
  for (const s of children(child(root, 'lib_symbols') ?? [], 'symbol')) libs.set(atomAt(s, 1) ?? '', s);
  return libs;
}
const libsCache = new WeakMap<SExpr[], Map<string, SExpr[]>>();
function libsOf(root: SExpr[]): Map<string, SExpr[]> {
  const ls = child(root, 'lib_symbols') ?? [];
  let m = libsCache.get(ls);
  if (!m) {
    m = embeddedLibs(root);
    libsCache.set(ls, m);
  }
  return m;
}

/** Everything the editor draws and picks, for one sheet. */
export function buildView(root: SExpr[], ctx?: SheetContext): SchView {
  const libs = libsOf(root);
  const items: ItemView[] = [];
  const byUuid = new Map<string, ItemView>();
  for (const e of root) {
    if (!isList(e)) continue;
    const v = itemView(e, libs, ctx);
    if (!v) continue;
    items.push(v);
    byUuid.set(v.uuid, v);
  }
  const paperE = child(root, 'paper');
  const paperName = atomAt(paperE, 1) ?? 'A4';
  let [w, h] = PAPER[paperName] ?? [numAt(paperE, 2) ?? 297, numAt(paperE, 3) ?? 210];
  if (paperE?.some((x) => isAtom(x) && x.atom === 'portrait')) [w, h] = [h, w];
  const tb = child(root, 'title_block') ?? [];
  return {
    items,
    byUuid,
    paper: { name: paperName, w, h },
    title: { title: atomAt(child(tb, 'title'), 1) ?? '', date: atomAt(child(tb, 'date'), 1) ?? '', rev: atomAt(child(tb, 'rev'), 1) ?? '', company: atomAt(child(tb, 'company'), 1) ?? '' },
    version: fileVersion(root),
  };
}

// ───────────────────────── connectivity ─────────────────────────

export interface SchNet {
  name: string;
  /** Named by a label or power port (not just from a pin). */
  named: boolean;
  pins: Array<{ ref: string; number: string; name: string; uuid: string }>;
  /** Point keys on this net (wire ends, pins, labels). */
  keys: Set<string>;
  wires: string[];
}
export interface Connectivity {
  nets: SchNet[];
  /** Net index of a point key. */
  netAt: Map<string, number>;
  /** Pin ends with nothing on them (a circle is drawn there). */
  danglingPins: Pt[];
  /** Wire ends with nothing on them. */
  danglingWires: Pt[];
}

/**
 * Which points are joined. Things at the same point join; labels and junctions also join a wire
 * anywhere along it; labels of one name, and power ports of one value, are one net.
 */
export function connectivity(view: SchView): Connectivity {
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let r = k;
    while (parent.get(r) !== r && parent.has(r)) r = parent.get(r)!;
    let c = k;
    while (parent.get(c) !== r && parent.has(c)) {
      const n = parent.get(c)!;
      parent.set(c, r);
      c = n;
    }
    return r;
  };
  const add = (k: string) => {
    if (!parent.has(k)) parent.set(k, k);
  };
  const union = (a: string, b: string) => {
    add(a);
    add(b);
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  const count = new Map<string, number>();
  const bump = (p: Pt, n = 1) => count.set(ptKey(p), (count.get(ptKey(p)) ?? 0) + n);
  const wires = view.items.filter((i) => i.kind === 'wire' && i.a && i.b);
  const pinOwners: Array<{ p: SchPin; v: ItemView; node: string }> = [];
  const names: Array<{ key: string; name: string; rank: number }> = [];
  for (const v of view.items) {
    if (v.kind === 'wire' && v.a && v.b) {
      union(ptKey(v.a), ptKey(v.b));
      bump(v.a);
      bump(v.b);
    } else if (v.kind === 'bus_entry' && v.a && v.b) {
      add(ptKey(v.a));
      bump(v.a);
      bump(v.b);
    } else if (v.kind === 'symbol') {
      for (const p of v.pins ?? []) {
        const k = ptKey(p.at);
        if (v.power) {
          add(k);
          // A power port's power-input pin makes a global net named by its value; PWR_FLAG
          // (a power output) only marks the net it sits on.
          if (p.type === 'power_in') {
            union(k, `G:${v.value}`);
            names.push({ key: k, name: v.value ?? '', rank: 0 });
          }
          bump(p.at);
          continue;
        }
        const node = `P:${v.ref}:${p.number}`;
        const first = !parent.has(node);
        add(node);
        if (p.hidden && p.type === 'power_in') {
          // A hidden power pin joins the net of its name (KiCad's rule for such symbols).
          // It still joins whatever is drawn to where it sits.
          union(node, `G:${p.name}`);
          union(k, node);
          bump(p.at);
          names.push({ key: node, name: p.name, rank: 0 });
        } else {
          union(k, node);
          bump(p.at);
        }
        if (first) pinOwners.push({ p, v, node });
      }
    } else if (v.kind === 'label' || v.kind === 'global_label' || v.kind === 'hierarchical_label') {
      const k = ptKey(v.at!);
      const tag = v.kind === 'label' ? 'L' : v.kind === 'global_label' ? 'G' : 'H';
      union(k, `${tag}:${v.text}`);
      names.push({ key: k, name: v.text ?? '', rank: v.kind === 'global_label' ? 0 : v.kind === 'label' ? 1 : 2 });
      for (const w of wires) if (onInterior(v.at!, w.a!, w.b!)) union(k, ptKey(w.a!));
      bump(v.at!);
    } else if (v.kind === 'junction') {
      const k = ptKey(v.at!);
      add(k);
      for (const w of wires) if (onInterior(v.at!, w.a!, w.b!)) union(k, ptKey(w.a!));
      bump(v.at!, 2);
    } else if (v.kind === 'no_connect') {
      bump(v.at!, 2);
    } else if (v.kind === 'sheet') {
      for (const p of v.points) {
        add(ptKey(p));
        bump(p);
      }
    }
  }
  // Group into nets.
  const groups = new Map<string, number>();
  const nets: SchNet[] = [];
  const netAt = new Map<string, number>();
  const netOf = (k: string) => {
    const r = find(k);
    let i = groups.get(r);
    if (i === undefined) {
      i = nets.length;
      groups.set(r, i);
      nets.push({ name: '', named: false, pins: [], keys: new Set(), wires: [] });
    }
    return i;
  };
  for (const k of parent.keys()) {
    if (/^[GLHP]:/.test(k)) continue;
    const i = netOf(k);
    nets[i]!.keys.add(k);
    netAt.set(k, i);
  }
  for (const w of wires) nets[netOf(ptKey(w.a!))]!.wires.push(w.uuid);
  for (const { p, v, node } of pinOwners) nets[netOf(node)]!.pins.push({ ref: v.ref ?? '', number: p.number, name: p.name, uuid: v.uuid });
  const best = new Map<number, { name: string; rank: number }>();
  for (const n of names) {
    const i = netOf(n.key);
    const b = best.get(i);
    if (!b || n.rank < b.rank || (n.rank === b.rank && n.name < b.name)) best.set(i, n);
  }
  nets.forEach((n, i) => {
    const b = best.get(i);
    if (b) {
      n.name = b.name;
      n.named = true;
    } else {
      const first = [...n.pins].sort((a, b2) => a.ref.localeCompare(b2.ref, undefined, { numeric: true }) || a.number.localeCompare(b2.number, undefined, { numeric: true }))[0];
      n.name = first ? `Net-(${first.ref}-${first.name && first.name !== '~' ? first.name.replace(/[_^~]\{([^}]*)\}/g, '$1') : `Pad${first.number}`})` : 'unconnected';
    }
  });
  const danglingPins: Pt[] = [];
  for (const { p } of pinOwners) if (!p.hidden && (count.get(ptKey(p.at)) ?? 0) <= 1) danglingPins.push(p.at);
  const danglingWires: Pt[] = [];
  for (const w of wires) {
    for (const e of [w.a!, w.b!]) {
      if ((count.get(ptKey(e)) ?? 0) > 1) continue;
      if (view.items.some((o) => (o.kind === 'label' || o.kind === 'global_label' || o.kind === 'hierarchical_label') && o.at && samePt(o.at, e))) continue;
      danglingWires.push(e);
    }
  }
  return { nets, netAt, danglingPins, danglingWires };
}

// ───────────────────────── picking ─────────────────────────

const PICK_ORDER: Record<ItemKind, number> = { junction: 0, no_connect: 0, label: 1, global_label: 1, hierarchical_label: 1, directive_label: 1, text: 2, bus_entry: 3, wire: 3, bus: 3, polyline: 4, symbol: 5, rectangle: 6, circle: 6, arc: 6, bezier: 6, text_box: 6, image: 7, sheet: 8 };

/** The item under a point (tol: picking distance in mm). */
export function hitTest(view: SchView, p: Pt, tol: number): ItemView | undefined {
  let best: { v: ItemView; order: number; d: number } | undefined;
  for (const v of view.items) {
    let d: number;
    if (v.kind === 'wire' || v.kind === 'bus' || v.kind === 'bus_entry') d = segDist(p, v.a!, v.b!);
    else if (v.kind === 'polyline') {
      const s = v.shapes[0];
      d = s && s.k === 'line' ? Math.min(...s.pts.slice(1).map((q, i) => segDist(p, s.pts[i]!, q))) : Infinity;
    } else if (v.kind === 'sheet' || v.kind === 'rectangle' || v.kind === 'text_box') {
      const b = v.box;
      const inside = p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1;
      d = inside ? 0 : Infinity;
    } else {
      const b = v.box;
      d = Math.max(b.x0 - p.x, 0, p.x - b.x1) + Math.max(b.y0 - p.y, 0, p.y - b.y1);
    }
    if (d > tol) continue;
    const order = PICK_ORDER[v.kind];
    if (!best || order < best.order || (order === best.order && d < best.d)) best = { v, order, d };
  }
  return best?.v;
}

/** Items in a box: wholly inside, or (crossing) touching it. */
export function itemsInBox(view: SchView, box: SchBox, crossing: boolean): ItemView[] {
  const b = { x0: Math.min(box.x0, box.x1), y0: Math.min(box.y0, box.y1), x1: Math.max(box.x0, box.x1), y1: Math.max(box.y0, box.y1) };
  return view.items.filter((v) => {
    const i = v.box;
    if (crossing) return i.x0 <= b.x1 && i.x1 >= b.x0 && i.y0 <= b.y1 && i.y1 >= b.y0;
    return i.x0 >= b.x0 && i.x1 <= b.x1 && i.y0 >= b.y0 && i.y1 <= b.y1;
  });
}

/** The nearest place a wire can connect (pin end, wire end, junction, label), within tol. */
export function nearestConnection(view: SchView, p: Pt, tol: number): { at: Pt; kind: 'pin' | 'end' | 'wire' } | undefined {
  let best: { at: Pt; kind: 'pin' | 'end' | 'wire'; d: number } | undefined;
  for (const v of view.items) {
    for (const q of v.points) {
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d <= tol && (!best || d < best.d)) best = { at: q, kind: v.kind === 'symbol' || v.kind === 'sheet' ? 'pin' : 'end', d };
    }
  }
  if (best) return { at: best.at, kind: best.kind };
  for (const v of view.items) {
    if (v.kind !== 'wire' && v.kind !== 'bus') continue;
    const d = segDist(p, v.a!, v.b!);
    if (d > tol) continue;
    // The grid point on the wire nearest p.
    const horizontal = Math.abs(v.a!.y - v.b!.y) < EPS;
    const vertical = Math.abs(v.a!.x - v.b!.x) < EPS;
    const at = horizontal ? { x: snapTo(p.x), y: v.a!.y } : vertical ? { x: v.a!.x, y: snapTo(p.y) } : snapPt(p);
    if (segDist(at, v.a!, v.b!) < EPS && (!best || d < best.d)) best = { at, kind: 'wire', d };
  }
  return best ? { at: best.at, kind: best.kind } : undefined;
}

// ───────────────────────── editing ─────────────────────────

export const newUuid = (): string => (globalThis as unknown as { crypto: { randomUUID(): string } }).crypto.randomUUID();

const TRAILING = new Set(['sheet_instances', 'symbol_instances', 'embedded_fonts', 'embedded_files']);

/** A new tree: items replaced (null deletes) and new items added before the trailing sections. */
export function replaceItems(root: SExpr[], changes: Map<SExpr[], SExpr[] | null>, add: SExpr[] = []): SExpr[] {
  const out: SExpr[] = [];
  let inserted = false;
  for (const e of root) {
    if (!inserted && isList(e) && TRAILING.has(head(e) ?? '')) {
      out.push(...add);
      inserted = true;
    }
    if (isList(e) && changes.has(e)) {
      const r = changes.get(e);
      if (r) out.push(r);
    } else out.push(e);
  }
  if (!inserted) out.push(...add);
  return out;
}

const itemsByUuid = (root: SExpr[]) => {
  const m = new Map<string, SExpr[]>();
  for (const e of root) if (isList(e)) {
    const u = uuidOf(e);
    if (u) m.set(u, e);
  }
  return m;
};

const POINT_HEADS = new Set(['at', 'xy', 'start', 'end', 'center', 'mid']);
const SKIP_HEADS = new Set(['instances', 'uuid', 'effects', 'stroke', 'fill', 'size', 'lib_id', 'lib_name', 'data']);
/** A copy of an item with every point mapped. */
export function mapPoints(e: SExpr[], f: (p: Pt) => Pt): SExpr[] {
  return e.map((x) => {
    if (!isList(x)) return x;
    const h = head(x) ?? '';
    if (SKIP_HEADS.has(h)) return x;
    if (POINT_HEADS.has(h) && numAt(x, 1) !== undefined && numAt(x, 2) !== undefined) {
      const q = f(ptOf(x));
      return [x[0]!, sym(q.x), sym(q.y), ...x.slice(3)];
    }
    return mapPoints(x, f);
  });
}
const setChild = (e: SExpr[], name: string, value: SExpr[] | null): SExpr[] => {
  const i = e.findIndex((x) => head(x) === name);
  if (i < 0) {
    if (!value) return e;
    // After (at …) for orientation data; otherwise at the end.
    const at = e.findIndex((x) => head(x) === 'at');
    return at >= 0 ? [...e.slice(0, at + 1), value, ...e.slice(at + 1)] : [...e, value];
  }
  return value ? [...e.slice(0, i), value, ...e.slice(i + 1)] : [...e.slice(0, i), ...e.slice(i + 1)];
};
function setAtAngle(e: SExpr[], angle: number): SExpr[] {
  const at = child(e, 'at');
  if (!at) return e;
  return setChild(e, 'at', [at[0]!, at[1]!, at[2]!, sym(((angle % 360) + 360) % 360)]);
}
const labelJustify = (angle: number) => (angle === 0 || angle === 90 ? 'left' : 'right');
function setJustify(e: SExpr[], hj: 'left' | 'right'): SExpr[] {
  const eff = child(e, 'effects');
  if (!eff) return e;
  const j = child(eff, 'justify');
  const rest = (j ?? []).slice(1).filter((x) => isAtom(x) && x.atom !== 'left' && x.atom !== 'right');
  const nj = [sym('justify'), sym(hj), ...rest];
  return setChild(e, 'effects', setChild(eff, 'justify', nj));
}

/** The connection points of the items with these uuids. */
function pointsOf(view: SchView, ids: Iterable<string>): Pt[] {
  const out: Pt[] = [];
  for (const id of ids) {
    const v = view.byUuid.get(id);
    if (!v) continue;
    out.push(...v.points);
    if (v.kind === 'polyline' && v.a && v.b) out.push(v.a, v.b);
  }
  return out;
}

/**
 * Move items by (dx, dy). Wires joined to what moves stretch to stay joined, and junctions and
 * labels sitting on those joints come along.
 */
export function moveItems(root: SExpr[], ids: string[], dx: number, dy: number, ctx?: SheetContext, opts: { tidy?: boolean } = {}): SExpr[] {
  if (!dx && !dy) return root;
  const view = buildView(root, ctx);
  const sel = new Set(ids);
  const moving = new Set(pointsOf(view, sel).map(ptKey));
  const changes = new Map<SExpr[], SExpr[] | null>();
  const T = (p: Pt) => ({ x: r4(p.x + dx), y: r4(p.y + dy) });
  for (const e of root) {
    if (!isList(e)) continue;
    const u = uuidOf(e);
    if (!u) continue;
    if (sel.has(u)) {
      changes.set(e, mapPoints(e, T));
      continue;
    }
    const v = view.byUuid.get(u);
    if (!v) continue;
    if ((v.kind === 'wire' || v.kind === 'bus') && v.a && v.b) {
      const ma = moving.has(ptKey(v.a));
      const mb = moving.has(ptKey(v.b));
      if (ma || mb) changes.set(e, mapPoints(e, (p) => (moving.has(ptKey(p)) ? T(p) : p)));
    } else if ((v.kind === 'junction' || v.kind === 'label' || v.kind === 'global_label' || v.kind === 'hierarchical_label' || v.kind === 'no_connect') && v.at && moving.has(ptKey(v.at))) {
      changes.set(e, mapPoints(e, T));
    } else if (v.kind === 'symbol' && v.power && v.points.length && v.points.every((p) => moving.has(ptKey(p)))) {
      // A power port standing on a moving pin goes with it.
      changes.set(e, mapPoints(e, T));
    }
  }
  const next = replaceItems(root, changes);
  if (opts.tidy === false) return next;
  const touched = [...pointsOf(view, sel).map(T)];
  return tidy(next, touched, ctx);
}

/** The centre to turn a selection about: one symbol or label turns about its own point. */
function selectionCentre(view: SchView, ids: string[]): Pt {
  if (ids.length === 1) {
    const v = view.byUuid.get(ids[0]!);
    if (v?.at && (v.kind === 'symbol' || v.kind.endsWith('label') || v.kind === 'text' || v.kind === 'junction' || v.kind === 'no_connect')) return v.at;
  }
  const b = emptyBox();
  for (const id of ids) {
    const v = view.byUuid.get(id);
    if (v) {
      grow(b, { x: v.box.x0, y: v.box.y0 });
      grow(b, { x: v.box.x1, y: v.box.y1 });
    }
  }
  return Number.isFinite(b.x0) ? snapPt({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 }) : { x: 0, y: 0 };
}

function transformItems(root: SExpr[], ids: string[], ctx: SheetContext | undefined, f: (p: Pt) => Pt, mat: Mat, labelAngle: (a: number) => number): SExpr[] {
  const view = buildView(root, ctx);
  const sel = new Set(ids);
  const changes = new Map<SExpr[], SExpr[] | null>();
  for (const e of root) {
    if (!isList(e)) continue;
    const u = uuidOf(e);
    if (!u || !sel.has(u)) continue;
    const h = head(e);
    if (h === 'sheet' || h === 'image') continue;
    let n = mapPoints(e, f);
    if (h === 'symbol') {
      const o = symbolOrientation(e);
      const d = decompose(mul(mat, o.m), o.mirror);
      n = setAtAngle(n, d.angle);
      n = setChild(n, 'mirror', d.mirror ? L('mirror', sym(d.mirror)) : null);
    } else if (h === 'label' || h === 'global_label' || h === 'hierarchical_label' || h === 'text' || h === 'netclass_flag' || h === 'directive_label') {
      const a = labelAngle(numAt(child(e, 'at'), 3) ?? 0);
      n = setAtAngle(n, a);
      if (h !== 'text') n = setJustify(n, labelJustify(a));
    } else if (h === 'bus_entry') {
      const s = ptOf(child(e, 'size'));
      const t = apply(mat, s);
      n = setChild(n, 'size', L('size', r4(t.x), r4(t.y)));
    } else if (h === 'rectangle') {
      const s = ptOf(child(n, 'start'));
      const en = ptOf(child(n, 'end'));
      n = setChild(setChild(n, 'start', L('start', Math.min(s.x, en.x), Math.min(s.y, en.y))), 'end', L('end', Math.max(s.x, en.x), Math.max(s.y, en.y)));
    }
    changes.set(e, n);
  }
  const next = replaceItems(root, changes);
  const touched = pointsOf(view, sel).map(f);
  return tidy(next, touched, ctx);
}

/** Turn items a quarter turn (counter-clockwise by default). */
export function rotateItems(root: SExpr[], ids: string[], ctx?: SheetContext, clockwise = false): SExpr[] {
  const c = selectionCentre(buildView(root, ctx), ids);
  const f = clockwise ? (p: Pt) => ({ x: r4(c.x - (p.y - c.y)), y: r4(c.y + (p.x - c.x)) }) : (p: Pt) => ({ x: r4(c.x + (p.y - c.y)), y: r4(c.y - (p.x - c.x)) });
  return transformItems(root, ids, ctx, f, clockwise ? ROT_CW : ROT_CCW, (a) => (a + (clockwise ? 270 : 90)) % 360);
}

/** Flip items left–right ('y', about a vertical line) or top–bottom ('x'). */
export function mirrorItems(root: SExpr[], ids: string[], axis: 'x' | 'y', ctx?: SheetContext): SExpr[] {
  const c = selectionCentre(buildView(root, ctx), ids);
  const f = axis === 'y' ? (p: Pt) => ({ x: r4(2 * c.x - p.x), y: p.y }) : (p: Pt) => ({ x: p.x, y: r4(2 * c.y - p.y) });
  const flip = (a: number) => (axis === 'y' ? (a === 0 ? 180 : a === 180 ? 0 : a) : a === 90 ? 270 : a === 270 ? 90 : a);
  return transformItems(root, ids, ctx, f, axis === 'y' ? FLIP_LR : FLIP_TB, flip);
}

export function deleteItems(root: SExpr[], ids: string[], ctx?: SheetContext): SExpr[] {
  const view = buildView(root, ctx);
  const sel = new Set(ids);
  const changes = new Map<SExpr[], SExpr[] | null>();
  for (const e of root) if (isList(e) && sel.has(uuidOf(e) ?? '')) changes.set(e, null);
  return tidy(replaceItems(root, changes), pointsOf(view, sel), ctx);
}

// ── wiring cleanup ──

/**
 * Keep connections as KiCad expects them, at the given points only: a wire end landing on the
 * middle of another wire splits it and gets a junction, a junction marks every point where three
 * or more things meet, junctions with fewer go, two wires meeting in a straight line with nothing
 * else there become one, and zero-length wires disappear.
 */
export function tidy(root: SExpr[], touched: Pt[], ctx?: SheetContext): SExpr[] {
  let cur = root;
  const pts: Pt[] = [];
  const seen = new Set<string>();
  for (const p of touched) {
    const k = ptKey(p);
    if (!seen.has(k)) {
      seen.add(k);
      pts.push(p);
    }
  }
  // Zero-length wires.
  {
    const changes = new Map<SExpr[], SExpr[] | null>();
    for (const e of cur) if (isList(e) && (head(e) === 'wire' || head(e) === 'bus')) {
      const [a, b] = xyList(e);
      if (a && b && samePt(a, b)) changes.set(e, null);
    }
    if (changes.size) cur = replaceItems(cur, changes);
  }
  for (const p of pts) {
    const view = buildView(cur, ctx);
    const wires = view.items.filter((v) => v.kind === 'wire' && v.a && v.b);
    const ends = wires.filter((w) => samePt(w.a!, p) || samePt(w.b!, p));
    const through = wires.filter((w) => onInterior(p, w.a!, w.b!));
    const pinsHere = view.items.reduce((n, v) => n + (v.kind === 'symbol' || v.kind === 'sheet' ? v.points.filter((q) => samePt(q, p)).length : 0), 0);
    const entries = view.items.filter((v) => v.kind === 'bus_entry' && v.points.some((q) => samePt(q, p))).length;
    const junction = view.items.find((v) => v.kind === 'junction' && samePt(v.at!, p));
    const others = view.items.some((v) => (v.kind.endsWith('label') || v.kind === 'no_connect') && v.at && samePt(v.at, p));
    const total = ends.length + 2 * through.length + pinsHere + entries;
    const byId = itemsByUuid(cur);
    const changes = new Map<SExpr[], SExpr[] | null>();
    const add: SExpr[] = [];
    // A wire end, pin or junction in the middle of a wire: split it there when it joins.
    if (through.length && (ends.length + pinsHere + entries > 0 || junction)) {
      for (const w of through) {
        const e = byId.get(w.uuid);
        if (!e) continue;
        changes.set(e, withPts(e, w.a!, p));
        add.push(withPts(e, p, w.b!, newUuid()));
      }
    }
    if (total >= 3 && !junction) add.push(junctionExpr(p));
    if (total < 3 && junction) {
      const e = byId.get(junction.uuid);
      if (e) changes.set(e, null);
    }
    // Two wires in a straight line with nothing else here: one wire.
    if (total === 2 && ends.length === 2 && !through.length && !pinsHere && !entries && !others) {
      const [w1, w2] = ends as [ItemView, ItemView];
      const far1 = samePt(w1.a!, p) ? w1.b! : w1.a!;
      const far2 = samePt(w2.a!, p) ? w2.b! : w2.a!;
      if (Math.abs(cross(far1, p, far2)) < EPS && !samePt(far1, far2)) {
        const e1 = byId.get(w1.uuid);
        const e2 = byId.get(w2.uuid);
        if (e1 && e2) {
          changes.set(e1, withPts(e1, far1, far2));
          changes.set(e2, null);
          if (junction) changes.set(byId.get(junction.uuid)!, null);
        }
      }
    }
    if (changes.size || add.length) cur = replaceItems(cur, changes, add);
  }
  return cur;
}

function withPts(e: SExpr[], a: Pt, b: Pt, uuid?: string): SExpr[] {
  let n = setChild(e, 'pts', L('pts', L('xy', r4(a.x), r4(a.y)), L('xy', r4(b.x), r4(b.y))));
  if (uuid) n = setChild(n, 'uuid', L('uuid', uuid));
  return n;
}
const strokeDefault = () => L('stroke', L('width', 0), L('type', sym('default')));
const junctionExpr = (p: Pt) => L('junction', L('at', r4(p.x), r4(p.y)), L('diameter', 0), L('color', 0, 0, 0, 0), L('uuid', newUuid()));
const font = (size = 1.27) => L('font', L('size', size, size));

/**
 * Add a wire (or bus) along the points. Where a segment runs over a pin or another wire's end it
 * is cut there, so it joins as it does in KiCad; then junctions are added where they belong.
 */
export function addWire(root: SExpr[], pts: Pt[], kind: 'wire' | 'bus' = 'wire', ctx?: SheetContext): { root: SExpr[]; ids: string[] } {
  const view = buildView(root, ctx);
  const stops: Pt[] = [];
  for (const v of view.items) {
    if (v.kind === 'symbol' || v.kind === 'junction' || v.kind === 'sheet') stops.push(...v.points);
    else if ((v.kind === 'wire' || v.kind === 'bus') && v.kind === kind) stops.push(v.a!, v.b!);
  }
  const items: SExpr[] = [];
  const ids: string[] = [];
  const touched: Pt[] = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    if (samePt(a, b)) continue;
    const cuts = stops.filter((s) => onInterior(s, a, b)).sort((p, q) => Math.hypot(p.x - a.x, p.y - a.y) - Math.hypot(q.x - a.x, q.y - a.y));
    const chain = [a, ...cuts, b];
    for (let j = 1; j < chain.length; j++) {
      const id = newUuid();
      ids.push(id);
      items.push(L(kind, L('pts', L('xy', r4(chain[j - 1]!.x), r4(chain[j - 1]!.y)), L('xy', r4(chain[j]!.x), r4(chain[j]!.y))), strokeDefault(), L('uuid', id)));
    }
    touched.push(...chain);
  }
  if (!items.length) return { root, ids: [] };
  const next = tidy(replaceItems(root, new Map(), items), touched, ctx);
  return { root: next, ids: ids.filter((id) => next.some((e) => isList(e) && uuidOf(e) === id)) };
}

export function addJunction(root: SExpr[], p: Pt, ctx?: SheetContext): { root: SExpr[]; id: string } {
  const e = junctionExpr(p);
  const next = replaceItems(root, new Map(), [e]);
  // Splitting wires under it; the junction stays even with fewer than three ends (the user put it there).
  const view = buildView(next, ctx);
  const byId = itemsByUuid(next);
  const changes = new Map<SExpr[], SExpr[] | null>();
  const add: SExpr[] = [];
  for (const w of view.items) {
    if (w.kind !== 'wire' || !onInterior(p, w.a!, w.b!)) continue;
    const we = byId.get(w.uuid)!;
    changes.set(we, withPts(we, w.a!, p));
    add.push(withPts(we, p, w.b!, newUuid()));
  }
  return { root: changes.size ? replaceItems(next, changes, add) : next, id: uuidOf(e)! };
}

export function addNoConnect(root: SExpr[], p: Pt): { root: SExpr[]; id: string } {
  const id = newUuid();
  return { root: replaceItems(root, new Map(), [L('no_connect', L('at', r4(p.x), r4(p.y)), L('uuid', id))]), id };
}

export type LabelKind = 'label' | 'global_label' | 'hierarchical_label';
export const LABEL_SHAPES = ['input', 'output', 'bidirectional', 'tri_state', 'passive'] as const;

export function addLabel(root: SExpr[], kind: LabelKind, text: string, p: Pt, angle: number, shape: string = 'bidirectional'): { root: SExpr[]; id: string } {
  const id = newUuid();
  const a = ((angle % 360) + 360) % 360;
  const effects = L('effects', font(), L('justify', sym(labelJustify(a)), kind === 'label' && sym('bottom')));
  const parts: SExpr[] = [L('at', r4(p.x), r4(p.y), a), L('fields_autoplaced', sym('yes')), effects, L('uuid', id)];
  let e: SExpr[];
  if (kind === 'label') e = L('label', text, ...parts);
  else if (kind === 'global_label') e = L('global_label', text, L('shape', sym(shape)), ...parts, L('property', 'Intersheetrefs', '${INTERSHEET_REFS}', L('at', r4(p.x), r4(p.y), 0), L('effects', font(), L('justify', sym('left')), L('hide', sym('yes')))));
  else e = L('hierarchical_label', text, L('shape', sym(shape)), ...parts);
  return { root: replaceItems(root, new Map(), [e]), id };
}

export function addText(root: SExpr[], text: string, p: Pt): { root: SExpr[]; id: string } {
  const id = newUuid();
  return { root: replaceItems(root, new Map(), [L('text', text, L('exclude_from_sim', sym('no')), L('at', r4(p.x), r4(p.y), 0), L('effects', font(), L('justify', sym('left'), sym('bottom'))), L('uuid', id))]), id };
}

/** A drawing line (not a connection): dashed by default, as KiCad's graphic lines often are. */
export function addLine(root: SExpr[], pts: Pt[], dashed = true): { root: SExpr[]; id: string } {
  const id = newUuid();
  if (pts.length < 2) return { root, id: '' };
  return { root: replaceItems(root, new Map(), [L('polyline', L('pts', ...pts.map((p) => L('xy', r4(p.x), r4(p.y)))), L('stroke', L('width', 0), L('type', sym(dashed ? 'dash' : 'default'))), L('uuid', id))]), id };
}

export function addRectangle(root: SExpr[], a: Pt, b: Pt): { root: SExpr[]; id: string } {
  const id = newUuid();
  return { root: replaceItems(root, new Map(), [L('rectangle', L('start', r4(Math.min(a.x, b.x)), r4(Math.min(a.y, b.y))), L('end', r4(Math.max(a.x, b.x)), r4(Math.max(a.y, b.y))), L('stroke', L('width', 0), L('type', sym('default'))), L('fill', L('type', sym('none'))), L('uuid', id))]), id };
}

/** A bus entry: the short diagonal from a bus to a wire (size 2.54 × 2.54, turned by `dir`). */
export function addBusEntry(root: SExpr[], p: Pt, dir: 0 | 1 | 2 | 3): { root: SExpr[]; id: string } {
  const id = newUuid();
  const s = [
    [2.54, 2.54],
    [2.54, -2.54],
    [-2.54, -2.54],
    [-2.54, 2.54],
  ][dir]!;
  return { root: replaceItems(root, new Map(), [L('bus_entry', L('at', r4(p.x), r4(p.y)), L('size', s[0]!, s[1]!), strokeDefault(), L('uuid', id))]), id };
}

// ── symbols ──

/** The reference prefix of a symbol definition ("R", "U", "#PWR"). */
export function refPrefix(def: SExpr[]): string {
  for (const p of children(def, 'property')) if (atomAt(p, 1) === 'Reference') return (atomAt(p, 2) ?? 'U').replace(/[?\d]+$/, '') || 'U';
  return 'U';
}

/** Every reference used on the schematic for this sheet instance (and the units taken). */
export function usedReferences(root: SExpr[], ctx?: SheetContext): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>();
  for (const e of root) {
    if (!isList(e) || head(e) !== 'symbol') continue;
    const ref = instanceRef(e, ctx) ?? propValue(e, 'Reference') ?? '';
    if (!ref || ref.endsWith('?')) continue;
    const s = out.get(ref) ?? new Set<number>();
    s.add(numAt(child(e, 'unit'), 1) ?? 1);
    out.set(ref, s);
  }
  return out;
}
function splitRef(ref: string): { prefix: string; n: number | null } {
  const m = /^(.*?)(\d+)$/.exec(ref);
  return m ? { prefix: m[1]!, n: Number(m[2]) } : { prefix: ref.replace(/\?+$/, ''), n: null };
}
export function nextReference(prefix: string, used: Map<string, Set<number>>): string {
  let n = 1;
  const taken = new Set<number>();
  for (const r of used.keys()) {
    const s = splitRef(r);
    if (s.prefix === prefix && s.n !== null) taken.add(s.n);
  }
  while (taken.has(n)) n++;
  return prefix.startsWith('#') ? `${prefix}0${String(n).padStart(2, '0')}` : `${prefix}${n}`;
}

function withReference(e: SExpr[], ref: string, ctx: SheetContext): SExpr[] {
  let n = e.map((x) => (isList(x) && head(x) === 'property' && atomAt(x, 1) === 'Reference' ? [x[0]!, x[1]!, str(ref), ...x.slice(3)] : x));
  const unit = numAt(child(n, 'unit'), 1) ?? 1;
  const inst = child(n, 'instances');
  const pathE = L('path', ctx.path, L('reference', ref), L('unit', unit));
  if (!inst) return [...n, L('instances', L('project', ctx.project, pathE))];
  const projects = children(inst, 'project');
  let found = false;
  const newInst = inst.map((p) => {
    if (!isList(p) || head(p) !== 'project') return p;
    return p.map((q) => {
      if (!isList(q) || head(q) !== 'path' || atomAt(q, 1) !== ctx.path) return q;
      found = true;
      return q.map((r) => (isList(r) && head(r) === 'reference' ? L('reference', ref) : r));
    });
  });
  if (!found) {
    const pi = newInst.findIndex((p) => isList(p) && head(p) === 'project' && atomAt(p, 1) === ctx.project);
    if (pi >= 0) (newInst as SExpr[])[pi] = [...(newInst[pi] as SExpr[]), pathE];
    else if (projects.length) (newInst as SExpr[])[newInst.indexOf(projects[0]!)] = [...projects[0]!, pathE];
    else newInst.push(L('project', ctx.project, pathE));
  }
  n = setChild(n, 'instances', newInst);
  return n;
}

/**
 * Place a symbol from a library definition (named "Name" or "Library:Name"). The definition is
 * embedded in lib_symbols as `libId` if the file does not have it yet; the new part gets the next
 * free reference.
 */
/** The tree with these library definitions added to lib_symbols (those it lacks). */
function ensureLibs(root: SExpr[], defs: SExpr[][]): SExpr[] {
  const have = embeddedLibs(root);
  const missing = defs.filter((d) => !have.has(atomAt(d, 1) ?? ''));
  if (!missing.length) return root;
  const ls = child(root, 'lib_symbols');
  if (ls) return root.map((x) => (x === ls ? [...ls, ...missing] : x));
  const i = root.findIndex((x) => isList(x) && !['version', 'generator', 'generator_version', 'uuid', 'paper', 'title_block'].includes(head(x) ?? ''));
  const entry = L('lib_symbols', ...missing);
  return i < 0 ? [...root, entry] : [...root.slice(0, i), entry, ...root.slice(i)];
}

export function placeSymbol(root: SExpr[], def: SExpr[], libId: string, p: Pt, opts: { angle?: number; mirror?: 'x' | 'y' | null; unit?: number; value?: string; footprint?: string; ctx: SheetContext }): { root: SExpr[]; id: string } {
  let embedded = embeddedLibs(root).get(libId);
  let r = root;
  if (!embedded) {
    embedded = clone(def);
    embedded[1] = str(libId);
    r = ensureLibs(root, [embedded]);
  }
  const lib = libSymbol(embedded);
  const angle = opts.angle ?? 0;
  const mirror = opts.mirror ?? null;
  const m = orientMatrix(angle, mirror);
  const unit = Math.min(Math.max(1, opts.unit ?? 1), lib.units);
  const id = newUuid();
  const props: SExpr[] = [];
  for (const prop of children(embedded, 'property')) {
    const name = atomAt(prop, 1) ?? '';
    if (name.startsWith('ki_')) continue;
    let value = atomAt(prop, 2) ?? '';
    if (name === 'Reference') value = `${refPrefix(embedded)}?`;
    if (name === 'Value' && opts.value) value = opts.value;
    if (name === 'Footprint' && opts.footprint !== undefined) value = opts.footprint;
    const pa = child(prop, 'at');
    const off = apply(m, ptOf(pa));
    const rest = prop.slice(3).filter((x) => !(isList(x) && head(x) === 'at'));
    props.push([sym('property'), str(name), str(value), L('at', r4(p.x + off.x), r4(p.y + off.y), numAt(pa, 3) ?? 0), ...rest]);
  }
  if (opts.footprint && !props.some((x) => atomAt(x as SExpr[], 1) === 'Footprint')) props.push(L('property', 'Footprint', opts.footprint, L('at', r4(p.x), r4(p.y), 0), L('effects', font(), L('hide', sym('yes')))));
  const pinNumbers = [...new Set(lib.pins.filter((q) => q.unit === 0 || q.unit === unit).map((q) => atomAt(child(q.e, 'number'), 1) ?? ''))].filter(Boolean);
  const yes = (name: string, dflt: string) => sym(atomAt(child(embedded!, name), 1) ?? dflt);
  let e = L(
    'symbol',
    L('lib_id', libId),
    L('at', r4(p.x), r4(p.y), angle),
    mirror ? L('mirror', sym(mirror)) : undefined,
    L('unit', unit),
    L('exclude_from_sim', yes('exclude_from_sim', 'no')),
    L('in_bom', yes('in_bom', 'yes')),
    L('on_board', yes('on_board', 'yes')),
    L('dnp', sym('no')),
    L('uuid', id),
    ...props,
    ...pinNumbers.map((n) => L('pin', n, L('uuid', newUuid()))),
  );
  const used = usedReferences(r, opts.ctx);
  e = withReference(e, nextReference(refPrefix(embedded), used), opts.ctx);
  if (lib.power && opts.value) {
    // A power port's value is its net.
    e = e.map((x) => (isList(x) && head(x) === 'property' && atomAt(x, 1) === 'Value' ? [x[0]!, x[1]!, str(opts.value!), ...x.slice(3)] : x));
  }
  const next = replaceItems(r, new Map(), [e]);
  const view = buildView(next, opts.ctx);
  return { root: tidy(next, view.byUuid.get(id)?.points ?? [], opts.ctx), id };
}

/** Change a symbol's field (Reference also updates this sheet instance's reference). */
export function setSymbolField(root: SExpr[], id: string, name: string, value: string, ctx: SheetContext): SExpr[] {
  const e = itemsByUuid(root).get(id);
  if (!e || head(e) !== 'symbol') return root;
  let n: SExpr[];
  if (name === 'Reference') n = withReference(e, value, ctx);
  else if (children(e, 'property').some((p) => atomAt(p, 1) === name)) n = e.map((x) => (isList(x) && head(x) === 'property' && atomAt(x, 1) === name ? [x[0]!, x[1]!, str(value), ...x.slice(3)] : x));
  else {
    const at = ptOf(child(e, 'at'));
    const prop = L('property', name, value, L('at', at.x, at.y, 0), L('effects', font(), L('hide', sym('yes'))));
    const last = e.map((x, i) => (isList(x) && head(x) === 'property' ? i : -1)).reduce((a, b) => Math.max(a, b), -1);
    n = last >= 0 ? [...e.slice(0, last + 1), prop, ...e.slice(last + 1)] : [...e, prop];
  }
  return replaceItems(root, new Map([[e, n]]));
}

/** Show or hide a symbol field. */
export function setFieldVisible(root: SExpr[], id: string, name: string, visible: boolean): SExpr[] {
  const e = itemsByUuid(root).get(id);
  if (!e) return root;
  const n = e.map((x) => {
    if (!isList(x) || head(x) !== 'property' || atomAt(x, 1) !== name) return x;
    let p = x.filter((y) => !(isList(y) && head(y) === 'hide'));
    const eff = child(p, 'effects');
    if (eff) {
      const cleaned = eff.filter((y) => !(isList(y) && head(y) === 'hide') && !(isAtom(y) && y.atom === 'hide'));
      p = setChild(p, 'effects', visible ? cleaned : [...cleaned, L('hide', sym('yes'))]);
    } else if (!visible) p = [...p, L('effects', font(), L('hide', sym('yes')))];
    return p;
  });
  return replaceItems(root, new Map([[e, n]]));
}

export function setSymbolFlag(root: SExpr[], id: string, flag: 'dnp' | 'in_bom' | 'on_board' | 'exclude_from_sim', on: boolean): SExpr[] {
  const e = itemsByUuid(root).get(id);
  if (!e) return root;
  return replaceItems(root, new Map([[e, setChild(e, flag, L(flag, sym(on ? 'yes' : 'no')))]]));
}

export function setSymbolUnit(root: SExpr[], id: string, unit: number, ctx: SheetContext): SExpr[] {
  const e = itemsByUuid(root).get(id);
  if (!e) return root;
  let n = setChild(e, 'unit', L('unit', unit));
  n = n.map((x) => (isList(x) && head(x) === 'instances' ? mapDeep(x, (y) => (head(y) === 'path' && atomAt(y, 1) === ctx.path ? y.map((z) => (isList(z) && head(z) === 'unit' ? L('unit', unit) : z)) : y)) : x));
  return replaceItems(root, new Map([[e, n]]));
}
function mapDeep(e: SExpr[], f: (x: SExpr[]) => SExpr[]): SExpr[] {
  return f(e.map((x) => (isList(x) ? mapDeep(x, f) : x)));
}

/** Change a label's or text's words; a label's shape (input, output…). */
export function setItemText(root: SExpr[], id: string, text: string): SExpr[] {
  const e = itemsByUuid(root).get(id);
  if (!e) return root;
  return replaceItems(root, new Map([[e, [e[0]!, str(text), ...e.slice(2)]]]));
}
export function setLabelShape(root: SExpr[], id: string, shape: string): SExpr[] {
  const e = itemsByUuid(root).get(id);
  if (!e) return root;
  return replaceItems(root, new Map([[e, setChild(e, 'shape', L('shape', sym(shape)))]]));
}

/**
 * Number the parts. 'new' gives a number only to parts still showing "?"; 'all' renumbers
 * everything, left to right then top to bottom. Units of one package keep sharing a reference.
 */
export function annotate(root: SExpr[], ctx: SheetContext, mode: 'new' | 'all' = 'new'): { root: SExpr[]; changed: number } {
  const syms = root.filter((e): e is SExpr[] => isList(e) && head(e) === 'symbol');
  const libs = embeddedLibs(root);
  const used = mode === 'all' ? new Map<string, Set<number>>() : usedReferences(root, ctx);
  const todo = syms
    .filter((e) => mode === 'all' || (instanceRef(e, ctx) ?? propValue(e, 'Reference') ?? '?').endsWith('?'))
    .sort((a, b) => {
      const pa = ptOf(child(a, 'at'));
      const pb = ptOf(child(b, 'at'));
      return pa.x - pb.x || pa.y - pb.y;
    });
  // What each reference is (to put further units of a package under the same reference).
  const partOf = new Map<string, string>();
  const partKey = (e: SExpr[]) => `${atomAt(child(e, 'lib_id'), 1)}|${propValue(e, 'Value')}`;
  for (const e of syms) {
    if (mode === 'all') break;
    const r = instanceRef(e, ctx) ?? propValue(e, 'Reference') ?? '';
    if (r && !r.endsWith('?')) partOf.set(r, partKey(e));
  }
  const changes = new Map<SExpr[], SExpr[] | null>();
  for (const e of todo) {
    const old = instanceRef(e, ctx) ?? propValue(e, 'Reference') ?? 'U?';
    const def = libs.get(atomAt(child(e, 'lib_name'), 1) ?? atomAt(child(e, 'lib_id'), 1) ?? '');
    const prefix = def ? refPrefix(def) : splitRef(old).prefix || 'U';
    const unit = numAt(child(e, 'unit'), 1) ?? 1;
    const units = def ? libSymbol(def).units : 1;
    let ref: string | undefined;
    if (units > 1) {
      for (const [r, taken] of used) {
        if (splitRef(r).prefix === prefix && !taken.has(unit) && partOf.get(r) === partKey(e)) {
          ref = r;
          break;
        }
      }
    }
    ref ??= nextReference(prefix, used);
    const s = used.get(ref) ?? new Set<number>();
    s.add(unit);
    used.set(ref, s);
    partOf.set(ref, partKey(e));
    if (ref !== old) changes.set(e, withReference(e, ref, ctx));
  }
  return { root: changes.size ? replaceItems(root, changes) : root, changed: changes.size };
}

// ── copy and paste ──

export interface Clip {
  items: SExpr[][];
  libs: SExpr[][];
  /** Top-left of what was copied, so a paste lands where the pointer is. */
  origin: Pt;
}

export function copyItems(root: SExpr[], ids: string[], ctx?: SheetContext): Clip {
  const view = buildView(root, ctx);
  const sel = new Set(ids);
  const items = root.filter((e): e is SExpr[] => isList(e) && sel.has(uuidOf(e) ?? ''));
  const libs = embeddedLibs(root);
  const needed = new Set(items.filter((e) => head(e) === 'symbol').map((e) => atomAt(child(e, 'lib_name'), 1) ?? atomAt(child(e, 'lib_id'), 1) ?? ''));
  const b = emptyBox();
  for (const id of ids) {
    const v = view.byUuid.get(id);
    if (v) grow(b, { x: v.box.x0, y: v.box.y0 });
  }
  return { items: items.map(clone), libs: [...needed].map((n) => libs.get(n)).filter((x): x is SExpr[] => !!x).map(clone), origin: Number.isFinite(b.x0) ? snapPt({ x: b.x0, y: b.y0 }) : { x: 0, y: 0 } };
}

/** Paste a copy with its top-left at `at`: new ids, and parts whose reference is taken renumbered. */
export function pasteItems(root: SExpr[], clip: Clip, at: Pt, ctx: SheetContext): { root: SExpr[]; ids: string[] } {
  const r = ensureLibs(root, clip.libs.map(clone));
  const dx = r4(at.x - clip.origin.x);
  const dy = r4(at.y - clip.origin.y);
  const used = usedReferences(r, ctx);
  const ids: string[] = [];
  const add = clip.items.map((e) => {
    let n = mapPoints(e, (p) => ({ x: r4(p.x + dx), y: r4(p.y + dy) }));
    n = mapDeep(n, (x) => (head(x) === 'uuid' ? L('uuid', newUuid()) : x));
    ids.push(uuidOf(n)!);
    if (head(n) === 'symbol') {
      const ref = instanceRef(n, ctx) ?? propValue(n, 'Reference') ?? '';
      const unit = numAt(child(n, 'unit'), 1) ?? 1;
      if (!ref || ref.endsWith('?') || used.get(ref)?.has(unit)) {
        const prefix = splitRef(ref).prefix || 'U';
        const fresh = nextReference(prefix, used);
        used.set(fresh, new Set([unit]));
        n = withReference(n, fresh, ctx);
      } else {
        const s = used.get(ref) ?? new Set<number>();
        s.add(unit);
        used.set(ref, s);
      }
    }
    return n;
  });
  const next = replaceItems(r, new Map(), add);
  const view = buildView(next, ctx);
  return { root: tidy(next, pointsOf(view, ids), ctx), ids };
}

// ── new files and sheets ──

/** The project name and root path for instance data, read from the file (or made from its uuid). */
export function sheetContext(root: SExpr[], projectName: string, sheetPath?: string): SheetContext {
  const rootUuid = uuidOf(root) ?? '';
  let project = projectName;
  for (const e of root) {
    if (!isList(e) || head(e) !== 'symbol') continue;
    const p = atomAt(child(child(e, 'instances') ?? [], 'project'), 1);
    if (p) {
      project = p;
      break;
    }
  }
  return { project, path: sheetPath ?? `/${rootUuid}` };
}

/** A power port's definition when the component libraries are not there (KiCad's power symbols drawn the same way). */
export function powerPortSymbol(net: string): SExpr[] {
  const ground = /^(GND|GNDA|GNDD|GNDPWR|VSS|Earth)$/i.test(net);
  const flag = net === 'PWR_FLAG';
  const stroke = L('stroke', L('width', 0), L('type', sym('default')));
  const nofill = L('fill', L('type', sym('none')));
  const graphic: SExpr[] = flag
    ? [L('polyline', L('pts', L('xy', 0, 0), L('xy', 0, 1.27), L('xy', -1.016, 1.905), L('xy', 0, 2.54), L('xy', 1.016, 1.905), L('xy', 0, 1.27)), stroke, nofill)]
    : ground
      ? [L('polyline', L('pts', L('xy', 0, 0), L('xy', 0, -1.27), L('xy', 1.27, -1.27), L('xy', 0, -2.54), L('xy', -1.27, -1.27), L('xy', 0, -1.27)), stroke, nofill)]
      : [L('polyline', L('pts', L('xy', -0.762, 1.27), L('xy', 0, 2.54), L('xy', 0.762, 1.27)), stroke, nofill), L('polyline', L('pts', L('xy', 0, 0), L('xy', 0, 2.54)), stroke, nofill)];
  const hide = () => L('hide', sym('yes'));
  const prop = (name: string, value: string, y: number, hid: boolean) => L('property', name, value, L('at', 0, y, 0), L('effects', font(), hid && hide()));
  return L(
    'symbol',
    flag ? 'PWR_FLAG' : net,
    L('power'),
    L('pin_numbers', hide()),
    L('pin_names', L('offset', 0), hide()),
    L('exclude_from_sim', sym('no')),
    L('in_bom', sym('no')),
    L('on_board', sym('yes')),
    prop('Reference', flag ? '#FLG' : '#PWR', ground ? -6.35 : -3.81, true),
    prop('Value', net, ground ? -3.81 : 3.556, false),
    prop('Footprint', '', 0, true),
    prop('Datasheet', '~', 0, true),
    prop('Description', flag ? 'Special symbol for telling ERC where power comes from' : `Power symbol creates a global label with name "${net}"`, 0, true),
    L('symbol', `${flag ? 'PWR_FLAG' : net}_0_1`, ...graphic),
    L('symbol', `${flag ? 'PWR_FLAG' : net}_1_1`, L('pin', sym(flag ? 'power_out' : 'power_in'), sym('line'), L('at', 0, 0, ground ? 270 : 90), L('length', 0), hide(), L('name', flag ? 'pwr' : net, L('effects', font())), L('number', '1', L('effects', font())))),
  );
}

/** A symbol definition's text, as the IPC sends it. */
export const symbolDefText = (def: SExpr[]) => writeSExpr(def);
export function parseSymbolDef(text: string): SExpr[] {
  const [def] = parseSExpr(text);
  if (!isList(def) || head(def) !== 'symbol') throw new Error('Not a symbol definition.');
  return def;
}
