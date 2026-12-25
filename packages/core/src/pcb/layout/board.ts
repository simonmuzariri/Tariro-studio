/**
 * The board editor's model: a KiCad board (.kicad_pcb) read into what the editor draws, checks and
 * routes — footprints and their pads, tracks (straight and arc), vias, zones, drawings, the board
 * outline, the copper layers and the stackup — and the edits it makes.
 *
 * As with the schematic (schematic.ts), the file's own S-expression tree is the document. An edit
 * returns a new tree that shares everything it did not touch: an undo step is the previous tree, and
 * whatever the editor does not understand is written back exactly as it was read.
 *
 * Coordinates are millimetres with y down. A footprint's children are stored in its own frame:
 * board = footprint position + rot(local, footprint angle). Pads and texts carry their total angle.
 * Nets are written the way the file already writes them: by number with a net table (KiCad 8 and
 * 9), or by name (KiCad 10).
 */
import { atomAt, child, children, clone, head, isAtom, isList, L, numAt, parseSExpr, str, sym, writeSExpr, type SExpr } from '../sexpr.js';
import { add, arcPoints, circlePoints, dist, emptyBox, growBox, normDeg, polyArea, r4, rot, rotAbout, sub, type Box, type Pt, type Shape } from './geometry.js';

export type PadKind = 'thru_hole' | 'smd' | 'connect' | 'np_thru_hole';
export type PadShapeKind = 'circle' | 'rect' | 'oval' | 'roundrect' | 'trapezoid' | 'chamfered_rect' | 'custom';

export interface BrdLayer {
  ord: number;
  name: string;
  type: string;
  user?: string;
}
export interface BrdPad {
  fp: string;
  ref: string;
  /** Position of the pad in its footprint's list (pads may share a number). */
  index: number;
  number: string;
  kind: PadKind;
  shape: PadShapeKind;
  at: Pt;
  angle: number;
  size: [number, number];
  drill: { w: number; h: number } | null;
  /** Copper layers the pad is on. */
  layers: string[];
  /** Mask openings: front, back. */
  mask: [boolean, boolean];
  paste: [boolean, boolean];
  net: string;
  pinfunction?: string;
  pintype?: string;
  copper: Shape;
  /** A custom pad's other copper (its primitives). */
  extra?: Shape[];
  /** Layers where the PCB engine removes the pad's copper unless something of its net connects there. */
  removable?: string[];
}
export type GraphicKind = 'line' | 'rect' | 'circle' | 'arc' | 'poly' | 'text' | 'dimension' | 'curve';
export interface BrdGraphic {
  uuid: string;
  kind: GraphicKind;
  layer: string;
  /** The points it is drawn through (a closed shape repeats nothing; `closed` says so). */
  pts: Pt[];
  closed: boolean;
  width: number;
  filled: boolean;
  text?: string;
  textSize?: number;
  angle?: number;
  mirror?: boolean;
  /** Where the text sits about its point: left, right, top, bottom (the middle otherwise). */
  justify?: string[];
  upright?: boolean;
  /** The footprint it belongs to. */
  fp?: string;
  locked?: boolean;
  /** A drawing on a copper layer is copper: its net ('' none). */
  net?: string;
  el?: SExpr[];
}
export interface BrdFootprint {
  uuid: string;
  lib: string;
  ref: string;
  value: string;
  side: 'top' | 'bottom';
  at: Pt;
  angle: number;
  locked: boolean;
  pads: BrdPad[];
  graphics: BrdGraphic[];
  courtyard: Pt[] | null;
  box: Box;
  path: string;
  attrs: string[];
  fields: Array<{ name: string; value: string }>;
  dnp: boolean;
  el: SExpr[];
}
export interface BrdTrack {
  uuid: string;
  kind: 'segment' | 'arc';
  a: Pt;
  b: Pt;
  mid?: Pt;
  width: number;
  layer: string;
  net: string;
  locked: boolean;
  /** The polyline it follows (two points for a segment). */
  pts: Pt[];
  length: number;
  el: SExpr[];
}
export interface BrdVia {
  uuid: string;
  at: Pt;
  size: number;
  drill: number;
  /** Outer layers it joins. */
  span: [string, string];
  /** Every copper layer it passes. */
  layers: string[];
  type: 'through' | 'blind' | 'micro';
  net: string;
  locked: boolean;
  removable?: string[];
  el: SExpr[];
}
export interface BrdZone {
  uuid: string;
  net: string;
  name: string;
  layers: string[];
  priority: number;
  outline: Pt[];
  filled: Array<{ layer: string; pts: Pt[] }>;
  clearance: number;
  minThickness: number;
  connect: 'thermal' | 'solid' | 'none' | 'thru_hole_only';
  thermalGap: number;
  thermalWidth: number;
  /** A rule area (keepout): what it keeps out. */
  keepout: { tracks: boolean; vias: boolean; pads: boolean; pour: boolean; footprints: boolean } | null;
  locked: boolean;
  el: SExpr[];
}
export interface StackupLayer {
  name: string;
  type: string;
  thickness?: number;
  material?: string;
  epsilonR?: number;
  lossTangent?: number;
  color?: string;
}
export type BrdItem =
  | { kind: 'footprint'; item: BrdFootprint }
  | { kind: 'track'; item: BrdTrack }
  | { kind: 'via'; item: BrdVia }
  | { kind: 'zone'; item: BrdZone }
  | { kind: 'graphic'; item: BrdGraphic };

export interface BoardView {
  version: number;
  netFormat: 'number' | 'name';
  netCodes: Map<string, number>;
  /** Every net name used on the board ('' left out). */
  nets: string[];
  layers: BrdLayer[];
  /** Copper layers, top to bottom. */
  copper: string[];
  footprints: BrdFootprint[];
  tracks: BrdTrack[];
  vias: BrdVia[];
  zones: BrdZone[];
  graphics: BrdGraphic[];
  outline: { loops: Pt[][]; open: Pt[][] };
  stackup: StackupLayer[];
  thickness: number;
  byUuid: Map<string, BrdItem>;
  box: Box;
}

// ───────────────────────── reading

export function parseBoard(text: string): SExpr[] {
  const root = parseSExpr(text).find((e): e is SExpr[] => isList(e) && head(e) === 'kicad_pcb');
  if (!root) throw new Error('This is not a board file.');
  return root;
}
export const boardText = (root: SExpr[]) => `${writeSExpr(root)}\n`;

const uuidOf = (e: SExpr[]) => atomAt(child(e, 'uuid'), 1) ?? atomAt(child(e, 'tstamp'), 1) ?? '';
const ptOf = (e: SExpr[] | undefined): Pt => ({ x: numAt(e, 1) ?? 0, y: numAt(e, 2) ?? 0 });
const yes = (e: SExpr[] | undefined) => !!e && atomAt(e, 1) !== 'no';
const lockedOf = (e: SExpr[]) => e.some((x) => isAtom(x) && x.atom === 'locked') || yes(child(e, 'locked'));
function strokeWidth(e: SExpr[]): number {
  return numAt(child(child(e, 'stroke') ?? [], 'width'), 1) ?? numAt(child(e, 'width'), 1) ?? 0.1;
}
function fillOf(e: SExpr[]): boolean {
  const f = atomAt(child(e, 'fill'), 1);
  return f === 'solid' || f === 'yes';
}
/** The points of a (pts (xy …) (arc …)) list. */
function ptsOf(e: SExpr[] | undefined): Pt[] {
  const out: Pt[] = [];
  for (const p of (e ?? []).slice(1)) {
    if (!isList(p)) continue;
    if (head(p) === 'xy') out.push(ptOf(p));
    else if (head(p) === 'arc') out.push(...arcPoints(ptOf(child(p, 'start')), ptOf(child(p, 'mid')), ptOf(child(p, 'end')), 0.02));
  }
  return out;
}

/** A net reference's name: (net "GND"), (net 3 "GND") or (net 3) with the board's net table. */
function netOf(e: SExpr[], codes: Map<number, string>): string {
  const nn = atomAt(child(e, 'net_name'), 1);
  if (nn !== undefined) return nn;
  const n = child(e, 'net');
  if (!n) return '';
  const atoms = n.slice(1).filter(isAtom);
  if (atoms.length >= 2) return atoms[1]!.atom;
  const a = atoms[0];
  if (!a) return '';
  if (a.quoted) return a.atom;
  return codes.get(Number(a.atom)) ?? '';
}

export function copperOrder(names: string[]): string[] {
  const rank = (n: string) => (n === 'F.Cu' ? -1 : n === 'B.Cu' ? 1e6 : Number(/^In(\d+)\.Cu$/.exec(n)?.[1] ?? 5e5));
  return [...names].sort((a, b) => rank(a) - rank(b));
}
/** The layer on the other side ("F.SilkS" ↔ "B.SilkS"); inner and user layers stay. */
export function flipLayer(l: string): string {
  if (l.startsWith('F.')) return `B.${l.slice(2)}`;
  if (l.startsWith('B.')) return `F.${l.slice(2)}`;
  return l;
}
function expandCopper(names: string[], copper: string[]): string[] {
  const out = new Set<string>();
  for (const n of names) {
    if (n === '*.Cu') copper.forEach((c) => out.add(c));
    else if (n === 'F&B.Cu') ['F.Cu', 'B.Cu'].forEach((c) => copper.includes(c) && out.add(c));
    else if (copper.includes(n)) out.add(n);
  }
  return copper.filter((c) => out.has(c));
}

/** A pad's copper as a shape in board coordinates. */
export function padShape(at: Pt, angle: number, shape: PadShapeKind, w: number, h: number, rratio = 0.25, chamfer?: { ratio: number; corners: string[] }): Shape {
  if (chamfer && chamfer.corners.length && (shape === 'roundrect' || shape === 'chamfered_rect' || shape === 'rect')) {
    const c = Math.min(w, h) * Math.max(0, Math.min(0.5, chamfer.ratio));
    const hw = w / 2;
    const hh = h / 2;
    const has = (k: string) => chamfer.corners.includes(k);
    const local: Pt[] = [];
    const corner = (x: number, y: number, k: string, first: Pt, second: Pt) => (has(k) && c > 0 ? local.push(first, second) : local.push({ x, y }));
    corner(-hw, -hh, 'top_left', { x: -hw, y: -hh + c }, { x: -hw + c, y: -hh });
    corner(hw, -hh, 'top_right', { x: hw - c, y: -hh }, { x: hw, y: -hh + c });
    corner(hw, hh, 'bottom_right', { x: hw, y: hh - c }, { x: hw - c, y: hh });
    corner(-hw, hh, 'bottom_left', { x: -hw + c, y: hh }, { x: -hw, y: hh - c });
    return { k: 'poly', pts: local.map((p) => add(at, rot(p, angle))), r: 0 };
  }
  if (shape === 'circle' || (shape === 'oval' && Math.abs(w - h) < 1e-9)) return { k: 'seg', a: at, b: at, r: w / 2 };
  if (shape === 'oval') {
    const long = w > h;
    const half = Math.abs(w - h) / 2;
    const d = rot(long ? { x: half, y: 0 } : { x: 0, y: half }, angle);
    return { k: 'seg', a: sub(at, d), b: add(at, d), r: Math.min(w, h) / 2 };
  }
  const rr = shape === 'roundrect' ? Math.min(w, h) * Math.max(0, Math.min(0.5, rratio)) : 0;
  const hw = w / 2 - rr;
  const hh = h / 2 - rr;
  const corners = [
    { x: -hw, y: -hh },
    { x: hw, y: -hh },
    { x: hw, y: hh },
    { x: -hw, y: hh },
  ].map((p) => add(at, rot(p, angle)));
  return { k: 'poly', pts: corners, r: rr };
}

function graphicOf(e: SExpr[], layerOverride?: string, tf?: (p: Pt) => Pt, fp?: string, codes?: Map<number, string>): BrdGraphic | undefined {
  const h = head(e) ?? '';
  const kind = h.replace(/^(gr|fp)_/, '');
  const T = tf ?? ((p: Pt) => p);
  const layer = layerOverride ?? atomAt(child(e, 'layer'), 1) ?? '';
  const net = layer.endsWith('.Cu') && codes ? netOf(e, codes) : undefined;
  const base = { uuid: uuidOf(e), layer, width: strokeWidth(e), filled: fillOf(e), ...(fp ? { fp } : {}), locked: lockedOf(e), ...(net !== undefined ? { net } : {}) };
  switch (kind) {
    case 'line':
      return { ...base, kind: 'line', pts: [T(ptOf(child(e, 'start'))), T(ptOf(child(e, 'end')))], closed: false };
    case 'rect': {
      const a = ptOf(child(e, 'start'));
      const b = ptOf(child(e, 'end'));
      return { ...base, kind: 'rect', pts: [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }].map(T), closed: true };
    }
    case 'circle': {
      const c = ptOf(child(e, 'center'));
      const r = dist(c, ptOf(child(e, 'end')));
      return { ...base, kind: 'circle', pts: circlePoints(c, r, 0.01).map(T), closed: true };
    }
    case 'arc': {
      if (!child(e, 'mid')) return undefined;
      return { ...base, kind: 'arc', pts: arcPoints(ptOf(child(e, 'start')), ptOf(child(e, 'mid')), ptOf(child(e, 'end')), 0.01).map(T), closed: false };
    }
    case 'poly':
      return { ...base, kind: 'poly', pts: ptsOf(child(e, 'pts')).map(T), closed: true };
    case 'curve':
      return { ...base, kind: 'curve', pts: ptsOf(child(e, 'pts')).map(T), closed: false };
    default:
      return undefined;
  }
}

function textOf(e: SExpr[], fpAt: Pt | undefined, fpAngle: number, fp?: string, valueOf?: (t: string) => string): BrdGraphic | undefined {
  const h = head(e);
  if (yes(child(e, 'hide')) || e.some((x) => isAtom(x) && x.atom === 'hide')) return undefined;
  const effects = child(e, 'effects');
  if (effects && (yes(child(effects, 'hide')) || effects.some((x) => isAtom(x) && x.atom === 'hide'))) return undefined;
  let text = h === 'property' ? atomAt(e, 2) : h === 'fp_text' ? atomAt(e, 2) : atomAt(e, 1);
  if (text === undefined) return undefined;
  if (valueOf) text = valueOf(text);
  const at = child(e, 'at');
  const local = ptOf(at);
  const p = fpAt ? add(fpAt, rot(local, fpAngle)) : local;
  const font = child(effects ?? [], 'font');
  const size = numAt(child(font ?? [], 'size'), 1) ?? 1;
  const just = (child(effects ?? [], 'justify') ?? []).slice(1).filter(isAtom).map((x) => x.atom);
  const mirror = just.includes('mirror');
  const justify = just.filter((j) => j !== 'mirror');
  // A part's texts stay readable however it is turned, unless the file says not to.
  const upright = !!fpAt && !yes(child(e, 'unlocked'));
  return { uuid: uuidOf(e), kind: 'text', layer: atomAt(child(e, 'layer'), 1) ?? '', pts: [p], closed: false, width: numAt(child(font ?? [], 'thickness'), 1) ?? size * 0.15, filled: false, text, textSize: size, angle: numAt(at, 3) ?? 0, mirror, ...(justify.length ? { justify } : {}), ...(upright ? { upright } : {}), ...(fp ? { fp } : {}) };
}

/** Chain loose outline pieces into closed loops (pieces meet within `tol`). */
export function chainLoops(pieces: Pt[][], tol = 0.01): { loops: Pt[][]; open: Pt[][] } {
  const loops: Pt[][] = [];
  const open: Pt[][] = [];
  const left = pieces.filter((p) => p.length >= 2).map((p) => [...p]);
  const near = (a: Pt, b: Pt) => dist(a, b) <= tol;
  while (left.length) {
    let chain = left.shift()!;
    let grew = true;
    while (grew && !near(chain[0]!, chain[chain.length - 1]!)) {
      grew = false;
      for (let i = 0; i < left.length; i++) {
        const p = left[i]!;
        const end = chain[chain.length - 1]!;
        const start = chain[0]!;
        if (near(end, p[0]!)) chain = [...chain, ...p.slice(1)];
        else if (near(end, p[p.length - 1]!)) chain = [...chain, ...[...p].reverse().slice(1)];
        else if (near(start, p[p.length - 1]!)) chain = [...p.slice(0, -1), ...chain];
        else if (near(start, p[0]!)) chain = [...[...p].reverse().slice(0, -1), ...chain];
        else continue;
        left.splice(i, 1);
        grew = true;
        break;
      }
    }
    if (chain.length > 2 && near(chain[0]!, chain[chain.length - 1]!)) loops.push(chain.slice(0, -1));
    else open.push(chain);
  }
  loops.sort((a, b) => Math.abs(polyArea(b)) - Math.abs(polyArea(a)));
  return { loops, open };
}

export function buildBoardView(root: SExpr[]): BoardView {
  const version = numAt(child(root, 'version'), 1) ?? 0;
  const layers: BrdLayer[] = [];
  for (const l of child(root, 'layers')?.slice(1) ?? []) {
    if (!isList(l)) continue;
    const name = atomAt(l, 1);
    if (name) layers.push({ ord: numAt(l, 0) ?? 0, name, type: atomAt(l, 2) ?? 'user', ...(atomAt(l, 3) ? { user: atomAt(l, 3)! } : {}) });
  }
  const copper = copperOrder(layers.filter((l) => l.name.endsWith('.Cu')).map((l) => l.name));
  if (!copper.length) copper.push('F.Cu', 'B.Cu');
  const netTable = children(root, 'net');
  const codes = new Map<number, string>();
  const netCodes = new Map<string, number>();
  for (const n of netTable) {
    const code = numAt(n, 1);
    const name = atomAt(n, 2);
    if (code !== undefined && name !== undefined) {
      codes.set(code, name);
      netCodes.set(name, code);
    }
  }
  const netFormat: BoardView['netFormat'] = netTable.length ? 'number' : 'name';
  const nets = new Set<string>(netCodes.keys());
  const byUuid = new Map<string, BrdItem>();
  const box = emptyBox();

  const footprints: BrdFootprint[] = [];
  const edgePieces: Pt[][] = [];
  for (const fpEl of [...children(root, 'footprint'), ...children(root, 'module')]) {
    const at = child(fpEl, 'at');
    const fat = ptOf(at);
    const fang = numAt(at, 3) ?? 0;
    const uuid = uuidOf(fpEl) || `fp-${footprints.length}`;
    const tf = (p: Pt) => add(fat, rot(p, fang));
    const props = new Map<string, string>();
    for (const p of children(fpEl, 'property')) props.set(atomAt(p, 1) ?? '', atomAt(p, 2) ?? '');
    for (const t of children(fpEl, 'fp_text')) {
      const k = atomAt(t, 1);
      if (k === 'reference' && !props.has('Reference')) props.set('Reference', atomAt(t, 2) ?? '');
      if (k === 'value' && !props.has('Value')) props.set('Value', atomAt(t, 2) ?? '');
    }
    const ref = props.get('Reference') ?? '';
    const value = props.get('Value') ?? '';
    const pads: BrdPad[] = [];
    children(fpEl, 'pad').forEach((p, index) => {
      const pat = child(p, 'at');
      const local = ptOf(pat);
      const angle = numAt(pat, 3) ?? 0; // a pad's angle is its total; none written means 0
      const centre = tf(local);
      const size = child(p, 'size');
      const w = numAt(size, 1) ?? 1;
      const hgt = numAt(size, 2) ?? w;
      const drillEl = child(p, 'drill');
      let drill: BrdPad['drill'] = null;
      let offset: Pt = { x: 0, y: 0 };
      if (drillEl) {
        const atoms = drillEl.slice(1).filter(isAtom).map((a) => a.atom);
        const oval = atoms[0] === 'oval';
        const nums = atoms.filter((a) => a !== 'oval').map(Number).filter(Number.isFinite);
        if (nums.length) drill = { w: nums[0]!, h: oval ? (nums[1] ?? nums[0]!) : nums[0]! };
        const off = child(drillEl, 'offset');
        if (off) offset = ptOf(off);
      }
      const layerNames = (child(p, 'layers') ?? []).slice(1).filter(isAtom).map((a) => a.atom);
      const kind = (atomAt(p, 2) ?? 'smd') as PadKind;
      const shape = (atomAt(p, 3) ?? 'rect') as PadShapeKind;
      const net = netOf(p, codes);
      if (net) nets.add(net);
      const copperAt = add(centre, rot(offset, angle));
      const pin = atomAt(child(p, 'pinfunction'), 1);
      const ptype = atomAt(child(p, 'pintype'), 1);
      const padLayers = kind === 'np_thru_hole' ? [] : expandCopper(layerNames, copper);
      const removable = yes(child(p, 'remove_unused_layers')) ? padLayers.filter((l) => !(yes(child(p, 'keep_end_layers')) && (l === copper[0] || l === copper[copper.length - 1]))) : [];
      const extra: Shape[] = [];
      for (const prim of (child(p, 'primitives') ?? []).slice(1)) {
        if (!isList(prim)) continue;
        const tfp = (q: Pt) => add(copperAt, rot(q, angle));
        const wdt = strokeWidth(prim);
        const ph = head(prim);
        if (ph === 'gr_poly') extra.push({ k: 'poly', pts: ptsOf(child(prim, 'pts')).map(tfp), r: wdt / 2 });
        else if (ph === 'gr_rect') {
          const a = ptOf(child(prim, 'start'));
          const c = ptOf(child(prim, 'end'));
          extra.push({ k: 'poly', pts: [a, { x: c.x, y: a.y }, c, { x: a.x, y: c.y }].map(tfp), r: wdt / 2 });
        } else if (ph === 'gr_circle') {
          const c = ptOf(child(prim, 'center'));
          const rr = dist(c, ptOf(child(prim, 'end')));
          extra.push({ k: 'seg', a: tfp(c), b: tfp(c), r: fillOf(prim) || wdt === 0 ? rr + wdt / 2 : rr + wdt / 2 });
        } else if (ph === 'gr_line') extra.push({ k: 'seg', a: tfp(ptOf(child(prim, 'start'))), b: tfp(ptOf(child(prim, 'end'))), r: wdt / 2 });
        else if (ph === 'gr_arc' && child(prim, 'mid')) {
          const ap = arcPoints(ptOf(child(prim, 'start')), ptOf(child(prim, 'mid')), ptOf(child(prim, 'end')), 0.02).map(tfp);
          for (let i = 0; i + 1 < ap.length; i++) extra.push({ k: 'seg', a: ap[i]!, b: ap[i + 1]!, r: wdt / 2 });
        }
      }
      const has = (l: string) => layerNames.includes(l) || layerNames.includes(`*.${l.slice(2)}`) || layerNames.includes(`F&B.${l.slice(2)}`);
      pads.push({
        fp: uuid,
        ref,
        index,
        number: atomAt(p, 1) ?? '',
        kind,
        shape,
        at: centre,
        angle,
        size: [w, hgt],
        drill,
        layers: padLayers,
        mask: [has('F.Mask'), has('B.Mask')],
        paste: [has('F.Paste'), has('B.Paste')],
        net,
        ...(pin ? { pinfunction: pin } : {}),
        ...(ptype ? { pintype: ptype } : {}),
        copper: padShape(copperAt, angle, shape, w, hgt, numAt(child(p, 'roundrect_rratio'), 1) ?? 0.25, child(p, 'chamfer') ? { ratio: numAt(child(p, 'chamfer_ratio'), 1) ?? 0.2, corners: (child(p, 'chamfer') ?? []).slice(1).filter(isAtom).map((a) => a.atom) } : undefined),
        ...(extra.length ? { extra } : {}),
        ...(removable.length ? { removable } : {}),
      });
    });
    const graphics: BrdGraphic[] = [];
    for (const g of fpEl) {
      if (!isList(g)) continue;
      const h = head(g);
      if (h && /^fp_(line|rect|circle|arc|poly|curve)$/.test(h)) {
        const gr = graphicOf(g, undefined, tf, uuid, codes);
        if (gr) graphics.push(gr);
      } else if (h === 'fp_text' || (h === 'property' && ['Reference', 'Value'].includes(atomAt(g, 1) ?? '')) || (h === 'fp_text' && atomAt(g, 1) === 'user')) {
        const t = textOf(g, fat, fang, uuid, (s) => s.replace(/\$\{REFERENCE\}/g, ref).replace(/\$\{VALUE\}/g, value));
        if (t) graphics.push(t);
      }
    }
    const side: BrdFootprint['side'] = atomAt(child(fpEl, 'layer'), 1)?.startsWith('B.') ? 'bottom' : 'top';
    const crtLayer = side === 'top' ? 'F.CrtYd' : 'B.CrtYd';
    const crt = graphics.filter((g) => g.layer === crtLayer && g.kind !== 'text');
    let courtyard: Pt[] | null = null;
    if (crt.length) {
      const closed = crt.filter((g) => g.closed).sort((a, b) => Math.abs(polyArea(b.pts)) - Math.abs(polyArea(a.pts)));
      if (closed.length) courtyard = closed[0]!.pts;
      else courtyard = chainLoops(crt.map((g) => g.pts), 0.02).loops[0] ?? null;
      if (!courtyard) {
        const b = emptyBox();
        crt.forEach((g) => g.pts.forEach((p) => growBox(b, p)));
        courtyard = [
          { x: b.x0, y: b.y0 },
          { x: b.x1, y: b.y0 },
          { x: b.x1, y: b.y1 },
          { x: b.x0, y: b.y1 },
        ];
      }
    }
    const fbox = emptyBox();
    growBox(fbox, fat, 0.5);
    for (const p of pads) {
      const r = Math.max(p.size[0], p.size[1]) / 2;
      growBox(fbox, p.at, r);
    }
    for (const g of graphics) if (g.kind !== 'text' && !g.layer.endsWith('.Fab')) g.pts.forEach((p) => growBox(fbox, p, g.width / 2));
    for (const g of graphics) if (g.layer === 'Edge.Cuts') edgePieces.push(g.closed ? [...g.pts, g.pts[0]!] : g.pts);
    const attrs = (child(fpEl, 'attr') ?? []).slice(1).filter(isAtom).map((a) => a.atom);
    const fp: BrdFootprint = {
      uuid,
      lib: atomAt(fpEl, 1) ?? '',
      ref,
      value,
      side,
      at: fat,
      angle: fang,
      locked: lockedOf(fpEl),
      pads,
      graphics,
      courtyard,
      box: fbox,
      path: atomAt(child(fpEl, 'path'), 1) ?? '',
      attrs,
      fields: [...props].map(([name, v]) => ({ name, value: v })),
      dnp: attrs.includes('dnp') || yes(child(fpEl, 'dnp')),
      el: fpEl,
    };
    footprints.push(fp);
    byUuid.set(uuid, { kind: 'footprint', item: fp });
    growBox(box, { x: fbox.x0, y: fbox.y0 });
    growBox(box, { x: fbox.x1, y: fbox.y1 });
  }

  const tracks: BrdTrack[] = [];
  for (const e of root) {
    if (!isList(e)) continue;
    const h = head(e);
    if (h !== 'segment' && h !== 'arc') continue;
    const a = ptOf(child(e, 'start'));
    const b = ptOf(child(e, 'end'));
    const mid = h === 'arc' ? ptOf(child(e, 'mid')) : undefined;
    const pts = mid ? arcPoints(a, mid, b, 0.005) : [a, b];
    const net = netOf(e, codes);
    if (net) nets.add(net);
    const t: BrdTrack = { uuid: uuidOf(e), kind: h, a, b, ...(mid ? { mid } : {}), width: numAt(child(e, 'width'), 1) ?? 0.25, layer: atomAt(child(e, 'layer'), 1) ?? 'F.Cu', net, locked: lockedOf(e), pts, length: pts.reduce((s, p, i) => (i ? s + dist(pts[i - 1]!, p) : 0), 0), el: e };
    tracks.push(t);
    byUuid.set(t.uuid, { kind: 'track', item: t });
    pts.forEach((p) => growBox(box, p, t.width / 2));
  }

  const vias: BrdVia[] = [];
  for (const e of children(root, 'via')) {
    const span = (child(e, 'layers') ?? []).slice(1).filter(isAtom).map((a) => a.atom);
    const from = span[0] ?? 'F.Cu';
    const to = span[1] ?? 'B.Cu';
    const i0 = copper.indexOf(from);
    const i1 = copper.indexOf(to);
    const lo = Math.max(0, Math.min(i0, i1));
    const hi = Math.max(i0, i1) < 0 ? copper.length - 1 : Math.max(i0, i1);
    const typeAtom = e.slice(1).filter(isAtom).map((a) => a.atom).find((a) => a === 'blind' || a === 'micro') ?? atomAt(child(e, 'type'), 1);
    const net = netOf(e, codes);
    if (net) nets.add(net);
    const v: BrdVia = {
      uuid: uuidOf(e),
      at: ptOf(child(e, 'at')),
      size: numAt(child(e, 'size'), 1) ?? 0.6,
      drill: numAt(child(e, 'drill'), 1) ?? 0.3,
      span: [from, to],
      layers: copper.slice(lo, hi + 1),
      type: typeAtom === 'blind' ? 'blind' : typeAtom === 'micro' ? 'micro' : 'through',
      net,
      locked: lockedOf(e),
      ...(yes(child(e, 'remove_unused_layers')) ? { removable: copper.slice(lo, hi + 1).filter((l) => !(yes(child(e, 'keep_end_layers')) && (l === from || l === to))) } : {}),
      el: e,
    };
    vias.push(v);
    byUuid.set(v.uuid, { kind: 'via', item: v });
    growBox(box, v.at, v.size / 2);
  }

  const zones: BrdZone[] = [];
  for (const e of children(root, 'zone')) {
    const layerList = child(e, 'layers');
    const zl = layerList ? expandCopper(layerList.slice(1).filter(isAtom).map((a) => a.atom), copper).concat(layerList.slice(1).filter(isAtom).map((a) => a.atom).filter((n) => !n.endsWith('.Cu'))) : [atomAt(child(e, 'layer'), 1) ?? 'F.Cu'];
    const cp = child(e, 'connect_pads');
    const cpMode = atomAt(cp, 1);
    const fill = child(e, 'fill');
    const ko = child(e, 'keepout');
    const ka = (k: string) => atomAt(child(ko ?? [], k), 1) === 'not_allowed';
    const net = netOf(e, codes);
    if (net) nets.add(net);
    const z: BrdZone = {
      uuid: uuidOf(e),
      net,
      name: atomAt(child(e, 'name'), 1) ?? '',
      layers: zl,
      priority: numAt(child(e, 'priority'), 1) ?? 0,
      outline: ptsOf(child(child(e, 'polygon') ?? [], 'pts')),
      filled: children(e, 'filled_polygon').map((f) => ({ layer: atomAt(child(f, 'layer'), 1) ?? zl[0] ?? '', pts: ptsOf(child(f, 'pts')) })),
      clearance: numAt(child(cp ?? [], 'clearance'), 1) ?? 0.5,
      minThickness: numAt(child(e, 'min_thickness'), 1) ?? 0.25,
      connect: cpMode === 'yes' ? 'solid' : cpMode === 'no' ? 'none' : cpMode === 'thru_hole_only' ? 'thru_hole_only' : 'thermal',
      thermalGap: numAt(child(fill ?? [], 'thermal_gap'), 1) ?? 0.5,
      thermalWidth: numAt(child(fill ?? [], 'thermal_bridge_width'), 1) ?? 0.5,
      keepout: ko ? { tracks: ka('tracks'), vias: ka('vias'), pads: ka('pads'), pour: ka('copperpour'), footprints: ka('footprints') } : null,
      locked: lockedOf(e),
      el: e,
    };
    zones.push(z);
    byUuid.set(z.uuid, { kind: 'zone', item: z });
    z.outline.forEach((p) => growBox(box, p));
  }

  const graphics: BrdGraphic[] = [];
  for (const e of root) {
    if (!isList(e)) continue;
    const h = head(e);
    let g: BrdGraphic | undefined;
    if (h && /^gr_(line|rect|circle|arc|poly|curve)$/.test(h)) {
      g = graphicOf(e, undefined, undefined, undefined, codes);
      if (g?.net) nets.add(g.net);
    }
    else if (h === 'gr_text') g = textOf(e, undefined, 0);
    else if (h === 'dimension') {
      const pts = ptsOf(child(e, 'pts'));
      const t = child(e, 'gr_text');
      g = { uuid: uuidOf(e), kind: 'dimension', layer: atomAt(child(e, 'layer'), 1) ?? 'Dwgs.User', pts, closed: false, width: numAt(child(child(e, 'style') ?? [], 'thickness'), 1) ?? 0.15, filled: false, text: t ? atomAt(t, 1) : `${r4(pts.length >= 2 ? dist(pts[0]!, pts[1]!) : 0)} mm`, angle: 0 };
    }
    if (!g) continue;
    g.el = e;
    graphics.push(g);
    byUuid.set(g.uuid, { kind: 'graphic', item: g });
    if (g.layer === 'Edge.Cuts') edgePieces.push(g.closed ? [...g.pts, g.pts[0]!] : g.pts);
    g.pts.forEach((p) => growBox(box, p));
  }

  const setup = child(root, 'setup');
  const st = setup && child(setup, 'stackup');
  const stackup: StackupLayer[] = (st ? children(st, 'layer') : []).map((l) => ({
    name: atomAt(l, 1) ?? '',
    type: atomAt(child(l, 'type'), 1) ?? '',
    ...(numAt(child(l, 'thickness'), 1) !== undefined ? { thickness: numAt(child(l, 'thickness'), 1)! } : {}),
    ...(atomAt(child(l, 'material'), 1) ? { material: atomAt(child(l, 'material'), 1)! } : {}),
    ...(numAt(child(l, 'epsilon_r'), 1) !== undefined ? { epsilonR: numAt(child(l, 'epsilon_r'), 1)! } : {}),
    ...(numAt(child(l, 'loss_tangent'), 1) !== undefined ? { lossTangent: numAt(child(l, 'loss_tangent'), 1)! } : {}),
    ...(atomAt(child(l, 'color'), 1) ? { color: atomAt(child(l, 'color'), 1)! } : {}),
  }));
  return {
    version,
    netFormat,
    netCodes,
    nets: [...nets].filter(Boolean).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
    layers,
    copper,
    footprints,
    tracks,
    vias,
    zones,
    graphics,
    outline: chainLoops(edgePieces),
    stackup,
    thickness: numAt(child(child(root, 'general') ?? [], 'thickness'), 1) ?? 1.6,
    byUuid,
    box,
  };
}

// ───────────────────────── editing helpers

export const newUuid = (): string => (globalThis as unknown as { crypto: { randomUUID(): string } }).crypto.randomUUID();

/** Replace or remove top-level items, and add new ones (before the zones, as the PCB editor orders them). */
export function replaceEls(root: SExpr[], changes: Map<SExpr[], SExpr[] | null>, addEls: SExpr[] = []): SExpr[] {
  const out: SExpr[] = [];
  for (const e of root) {
    if (isList(e) && changes.has(e)) {
      const r = changes.get(e);
      if (r) out.push(r);
    } else out.push(e);
  }
  if (addEls.length) {
    const at = out.findIndex((e) => ['zone', 'group', 'embedded_fonts'].includes(head(e) ?? ''));
    const kids = addEls.filter((e) => head(e) !== 'zone');
    const zones = addEls.filter((e) => head(e) === 'zone');
    if (at < 0) out.push(...kids);
    else out.splice(at, 0, ...kids);
    const z = out.findIndex((e) => ['group', 'embedded_fonts'].includes(head(e) ?? ''));
    if (z < 0) out.push(...zones);
    else out.splice(z, 0, ...zones);
  }
  return out;
}

/** The (net …) expression for a net, in the file's style. */
function netExpr(view: BoardView, net: string, withName = false): SExpr[] {
  if (view.netFormat === 'name') return L('net', net);
  const code = view.netCodes.get(net) ?? 0;
  return withName ? L('net', code, net) : L('net', code);
}
/** Add any missing nets to the net table (number-style files). Returns the new root and view. */
export function ensureNets(root: SExpr[], view: BoardView, nets: string[]): { root: SExpr[]; view: BoardView } {
  if (view.netFormat === 'name') return { root, view };
  const missing = [...new Set(nets.filter((n) => n && !view.netCodes.has(n)))];
  if (!missing.length) return { root, view };
  let next = Math.max(0, ...view.netCodes.values()) + 1;
  const entries = missing.map((n) => L('net', next++, n));
  const out = [...root];
  let last = -1;
  out.forEach((e, i) => {
    if (head(e) === 'net') last = i;
  });
  if (last < 0) last = out.findIndex((e) => head(e) === 'setup');
  out.splice(last + 1, 0, ...(last < 0 || !out.some((e) => head(e) === 'net') ? [L('net', 0, ''), ...entries] : entries));
  return { root: out, view: buildBoardView(out) };
}

/** Change every point of an item with f (tracks, vias, zones, drawings; not footprints). */
function mapItemPoints(e: SExpr[], f: (p: Pt) => Pt): SExpr[] {
  const walk = (x: SExpr): SExpr => {
    if (!isList(x)) return x;
    const h = head(x);
    if ((h === 'xy' || h === 'start' || h === 'end' || h === 'mid' || h === 'center' || h === 'at') && x.length >= 3 && x.slice(1, 3).every(isAtom)) {
      const p = f(ptOf(x));
      return [x[0]!, sym(r4(p.x)), sym(r4(p.y)), ...x.slice(3)];
    }
    return x.map(walk);
  };
  return walk(e) as SExpr[];
}
function setChild(e: SExpr[], name: string, value: SExpr[] | null): SExpr[] {
  const i = e.findIndex((x) => head(x) === name);
  const out = [...e];
  if (value === null) {
    if (i >= 0) out.splice(i, 1);
    return out;
  }
  if (i >= 0) out[i] = value;
  else out.push(value);
  return out;
}
function setAt(e: SExpr[], p: Pt, angle?: number): SExpr[] {
  const at = child(e, 'at');
  const a = angle ?? numAt(at, 3);
  const v = L('at', r4(p.x), r4(p.y), ...(a !== undefined && a !== 0 ? [normDeg(a)] : []));
  const i = e.findIndex((x) => head(x) === 'at');
  const out = [...e];
  if (i >= 0) out[i] = v;
  else out.splice(2, 0, v);
  return out;
}

/** Move a footprint's children by angle (pads and texts keep their total angles). */
function rotateFpChildren(fp: SExpr[], deg: number): SExpr[] {
  return fp.map((x) => {
    if (!isList(x)) return x;
    const h = head(x);
    if (h === 'pad' || h === 'property' || h === 'fp_text') {
      const at = child(x, 'at');
      if (!at) return x;
      return setAt(x, ptOf(at), (numAt(at, 3) ?? 0) + deg);
    }
    return x;
  });
}

function setLocked(e: SExpr[], on: boolean): SExpr[] {
  const out = e.filter((x) => !(isAtom(x) && x.atom === 'locked') && head(x) !== 'locked');
  if (on) out.splice(head(out) === 'footprint' ? 2 : 1, 0, L('locked', sym('yes')));
  return out;
}

// ───────────────────────── edits

export function moveItems(root: SExpr[], view: BoardView, ids: string[], d: Pt): SExpr[] {
  const ch = new Map<SExpr[], SExpr[] | null>();
  for (const id of ids) {
    const it = view.byUuid.get(id);
    if (!it) continue;
    if (it.kind === 'footprint') ch.set(it.item.el, setAt(it.item.el, add(it.item.at, d)));
    else ch.set(it.item.el!, mapItemPoints(it.item.el!, (p) => add(p, d)));
  }
  return replaceEls(root, ch);
}

/** Turn items about a centre by deg (counter-clockwise on screen). */
export function rotateItems(root: SExpr[], view: BoardView, ids: string[], centre: Pt, deg: number): SExpr[] {
  const ch = new Map<SExpr[], SExpr[] | null>();
  for (const id of ids) {
    const it = view.byUuid.get(id);
    if (!it) continue;
    if (it.kind === 'footprint') {
      const fp = it.item;
      ch.set(fp.el, rotateFpChildren(setAt(fp.el, rotAbout(fp.at, centre, deg), fp.angle + deg), deg));
    } else {
      let e = mapItemPoints(it.item.el!, (p) => rotAbout(p, centre, deg));
      if (it.kind === 'graphic' && it.item.kind === 'text') e = setAt(e, rotAbout(it.item.pts[0]!, centre, deg), (it.item.angle ?? 0) + deg);
      ch.set(it.item.el!, e);
    }
  }
  return replaceEls(root, ch);
}

/**
 * Put footprints on the other side of the board, mirrored left–right about x = cx (as the PCB
 * editor's Flip does): layers swap front and back, the footprint's angle becomes 180° − angle, its
 * children's local y is negated and each pad's total angle becomes 180° − angle. A pad's position
 * on the board is then the mirror image of where it was.
 */
export function flipFootprintEl(fp: SExpr[], cx: number): SExpr[] {
  const at = child(fp, 'at');
  const p = ptOf(at);
  const angle = numAt(at, 3) ?? 0;
  const flipLocal = (x: SExpr): SExpr => {
    if (!isList(x)) return x;
    const h = head(x);
    if (h === 'layer') return [x[0]!, ...x.slice(1).map((a) => (isAtom(a) ? { ...a, atom: flipLayer(a.atom) } : a))];
    if (h === 'layers') return [x[0]!, ...x.slice(1).map((a) => (isAtom(a) ? { ...a, atom: flipLayer(a.atom) } : a))];
    if (h === 'model') return x;
    if ((h === 'xy' || h === 'start' || h === 'end' || h === 'mid' || h === 'center') && x.length >= 3 && x.slice(1, 3).every(isAtom)) {
      return [x[0]!, x[1]!, sym(r4(-(numAt(x, 2) ?? 0))), ...x.slice(3)];
    }
    if (h === 'pad' || h === 'property' || h === 'fp_text') {
      const pat = child(x, 'at');
      let e = x.map((y) => (head(y) === 'at' ? y : flipLocal(y))) as SExpr[];
      if (pat) e = setAt(e, { x: numAt(pat, 1) ?? 0, y: -(numAt(pat, 2) ?? 0) }, 180 - (numAt(pat, 3) ?? 0));
      if (h !== 'pad') e = toggleMirror(e);
      return e;
    }
    return x.map(flipLocal);
  };
  let out = fp.map((x, i) => (i < 2 || head(x) === 'at' ? x : flipLocal(x))) as SExpr[];
  out = setAt(out, { x: 2 * cx - p.x, y: p.y }, 180 - angle);
  return out;
}
function toggleMirror(e: SExpr[]): SExpr[] {
  const eff = child(e, 'effects');
  if (!eff) return e;
  const j = child(eff, 'justify');
  let nj: SExpr[] | null;
  if (!j) nj = L('justify', sym('mirror'));
  else {
    const has = j.some((x) => isAtom(x) && x.atom === 'mirror');
    nj = has ? j.filter((x) => !(isAtom(x) && x.atom === 'mirror')) : [...j, sym('mirror')];
    if (nj.length === 1) nj = null;
  }
  return setChild(e, 'effects', setChild(eff, 'justify', nj));
}

export function flipItems(root: SExpr[], view: BoardView, ids: string[], cx?: number): SExpr[] {
  const fps = ids.map((id) => view.byUuid.get(id)).filter((i): i is { kind: 'footprint'; item: BrdFootprint } => i?.kind === 'footprint');
  if (!fps.length) return root;
  const centre = cx ?? fps.reduce((s, f) => s + f.item.at.x, 0) / fps.length;
  const ch = new Map<SExpr[], SExpr[] | null>();
  for (const f of fps) ch.set(f.item.el, flipFootprintEl(f.item.el, centre));
  return replaceEls(root, ch);
}

export function deleteItems(root: SExpr[], view: BoardView, ids: string[]): SExpr[] {
  const ch = new Map<SExpr[], SExpr[] | null>();
  for (const id of ids) {
    const it = view.byUuid.get(id);
    if (it?.item.el) ch.set(it.item.el, null);
  }
  return replaceEls(root, ch);
}

export function setLockedItems(root: SExpr[], view: BoardView, ids: string[], on: boolean): SExpr[] {
  const ch = new Map<SExpr[], SExpr[] | null>();
  for (const id of ids) {
    const it = view.byUuid.get(id);
    if (it?.item.el) ch.set(it.item.el, setLocked(it.item.el, on));
  }
  return replaceEls(root, ch);
}

export interface NewTrack {
  pts: Pt[];
  width: number;
  layer: string;
  net: string;
  /** Arcs between some points: index i of pts → the mid point of the arc from pts[i] to pts[i+1]. */
  arcs?: Map<number, Pt>;
}
export interface NewVia {
  at: Pt;
  size: number;
  drill: number;
  net: string;
  span?: [string, string];
}
/** Tracks and vias added in one step; returns the new root and the new items' ids. */
export function addCopper(root: SExpr[], view: BoardView, tracks: NewTrack[], vias: NewVia[] = []): { root: SExpr[]; ids: string[] } {
  const e = ensureNets(root, view, [...tracks.map((t) => t.net), ...vias.map((v) => v.net)]);
  const els: SExpr[] = [];
  const ids: string[] = [];
  for (const t of tracks) {
    for (let i = 0; i + 1 < t.pts.length; i++) {
      const a = t.pts[i]!;
      const b = t.pts[i + 1]!;
      if (dist(a, b) < 1e-4) continue;
      const id = newUuid();
      ids.push(id);
      const mid = t.arcs?.get(i);
      els.push(L(mid ? 'arc' : 'segment', L('start', r4(a.x), r4(a.y)), ...(mid ? [L('mid', r4(mid.x), r4(mid.y))] : []), L('end', r4(b.x), r4(b.y)), L('width', r4(t.width)), L('layer', t.layer), netExpr(e.view, t.net), L('uuid', id)));
    }
  }
  for (const v of vias) {
    const id = newUuid();
    ids.push(id);
    const span = v.span ?? [e.view.copper[0]!, e.view.copper[e.view.copper.length - 1]!];
    // A via that does not go from the top to the bottom is blind (or buried); the file says so.
    const through = span.includes(e.view.copper[0]!) && span.includes(e.view.copper[e.view.copper.length - 1]!);
    els.push(L('via', ...(through ? [] : [sym('blind')]), L('at', r4(v.at.x), r4(v.at.y)), L('size', r4(v.size)), L('drill', r4(v.drill)), L('layers', span[0], span[1]), netExpr(e.view, v.net), L('uuid', id)));
  }
  return { root: replaceEls(e.root, new Map(), els), ids };
}

export function setTrackProps(root: SExpr[], view: BoardView, ids: string[], p: { width?: number; layer?: string; net?: string }): SExpr[] {
  const e = p.net !== undefined ? ensureNets(root, view, [p.net]) : { root, view };
  const ch = new Map<SExpr[], SExpr[] | null>();
  for (const id of ids) {
    const it = e.view.byUuid.get(id);
    if (!it) continue;
    let el = it.item.el!;
    if (it.kind === 'track') {
      if (p.width !== undefined) el = setChild(el, 'width', L('width', r4(p.width)));
      if (p.layer !== undefined) el = setChild(el, 'layer', L('layer', p.layer));
    }
    if ((it.kind === 'track' || it.kind === 'via') && p.net !== undefined) el = setChild(el, 'net', netExpr(e.view, p.net));
    ch.set(it.item.el!, el);
  }
  return replaceEls(e.root, ch);
}
export function setViaProps(root: SExpr[], view: BoardView, ids: string[], p: { size?: number; drill?: number; span?: [string, string] }): SExpr[] {
  const ch = new Map<SExpr[], SExpr[] | null>();
  for (const id of ids) {
    const it = view.byUuid.get(id);
    if (it?.kind !== 'via') continue;
    let el = it.item.el;
    if (p.size !== undefined) el = setChild(el, 'size', L('size', r4(p.size)));
    if (p.drill !== undefined) el = setChild(el, 'drill', L('drill', r4(p.drill)));
    if (p.span) {
      el = setChild(el, 'layers', L('layers', p.span[0], p.span[1]));
      const inner = !(p.span.includes(view.copper[0]!) && p.span.includes(view.copper[view.copper.length - 1]!));
      el = el.filter((x) => !(isAtom(x) && (x.atom === 'blind' || x.atom === 'micro')));
      if (inner) el.splice(1, 0, sym('blind'));
    }
    ch.set(it.item.el, el);
  }
  return replaceEls(root, ch);
}

export interface ZoneSpec {
  net: string;
  layers: string[];
  outline: Pt[];
  name?: string;
  priority?: number;
  clearance?: number;
  minThickness?: number;
  connect?: BrdZone['connect'];
  thermalGap?: number;
  thermalWidth?: number;
  removeIslands?: boolean;
  keepout?: BrdZone['keepout'];
}
function zoneEl(view: BoardView, z: ZoneSpec, uuid: string, keepFrom?: SExpr[]): SExpr[] {
  const conn = z.connect ?? 'thermal';
  const cp = L('connect_pads', ...(conn === 'solid' ? [sym('yes')] : conn === 'none' ? [sym('no')] : conn === 'thru_hole_only' ? [sym('thru_hole_only')] : []), L('clearance', r4(z.clearance ?? 0.5)));
  const netParts = z.keepout ? (view.netFormat === 'name' ? [L('net', '')] : [L('net', 0), L('net_name', '')]) : view.netFormat === 'name' ? [L('net', z.net)] : [L('net', view.netCodes.get(z.net) ?? 0), L('net_name', z.net)];
  const ko = z.keepout;
  const na = (b: boolean) => sym(b ? 'not_allowed' : 'allowed');
  const el = L(
    'zone',
    ...netParts,
    z.layers.length === 1 ? L('layer', z.layers[0]!) : L('layers', ...z.layers),
    L('uuid', uuid),
    ...(z.name ? [L('name', z.name)] : []),
    L('hatch', sym('edge'), 0.5),
    ...(z.priority ? [L('priority', z.priority)] : []),
    cp,
    L('min_thickness', r4(z.minThickness ?? 0.25)),
    L('filled_areas_thickness', sym('no')),
    ...(ko ? [L('keepout', L('tracks', na(ko.tracks)), L('vias', na(ko.vias)), L('pads', na(ko.pads)), L('copperpour', na(ko.pour)), L('footprints', na(ko.footprints)))] : []),
    ko ? false : L('fill', L('thermal_gap', r4(z.thermalGap ?? 0.5)), L('thermal_bridge_width', r4(z.thermalWidth ?? 0.5)), ...(z.removeIslands === false ? [L('island_removal_mode', 1)] : [])),
    L('polygon', L('pts', ...z.outline.map((p) => L('xy', r4(p.x), r4(p.y))))),
  );
  // Keep what this editor does not set (teardrop and placement attributes) from the old zone.
  if (keepFrom) for (const x of keepFrom) if (isList(x) && ['attr', 'placement'].includes(head(x) ?? '')) el.push(x);
  return el;
}
export function addZone(root: SExpr[], view: BoardView, z: ZoneSpec): { root: SExpr[]; id: string } {
  const e = ensureNets(root, view, [z.net]);
  const id = newUuid();
  return { root: replaceEls(e.root, new Map(), [zoneEl(e.view, z, id)]), id };
}
/** Change a zone's settings (its fill is dropped: fill the zones again). */
export function setZone(root: SExpr[], view: BoardView, id: string, z: Partial<ZoneSpec>): SExpr[] {
  const it = view.byUuid.get(id);
  if (it?.kind !== 'zone') return root;
  const old = it.item;
  const spec: ZoneSpec = {
    net: z.net ?? old.net,
    layers: z.layers ?? old.layers,
    outline: z.outline ?? old.outline,
    name: z.name ?? old.name,
    priority: z.priority ?? old.priority,
    clearance: z.clearance ?? old.clearance,
    minThickness: z.minThickness ?? old.minThickness,
    connect: z.connect ?? old.connect,
    thermalGap: z.thermalGap ?? old.thermalGap,
    thermalWidth: z.thermalWidth ?? old.thermalWidth,
    keepout: z.keepout !== undefined ? z.keepout : old.keepout,
  };
  const e = ensureNets(root, view, [spec.net]);
  const el = e.view.byUuid.get(id)!.item.el!;
  return replaceEls(e.root, new Map([[el, zoneEl(e.view, spec, id, el)]]));
}

export interface GraphicSpec {
  kind: 'line' | 'rect' | 'circle' | 'arc' | 'poly' | 'text' | 'dimension';
  layer: string;
  pts: Pt[];
  width?: number;
  filled?: boolean;
  text?: string;
  size?: number;
}
/** A drawing on a layer: lines, rectangles, circles (centre, a point on it), arcs (start, mid, end), polygons, text, dimensions. */
export function addGraphic(root: SExpr[], g: GraphicSpec): { root: SExpr[]; id: string } {
  const id = newUuid();
  const xy = (p: Pt) => [sym(r4(p.x)), sym(r4(p.y))];
  const stroke = L('stroke', L('width', r4(g.width ?? 0.1)), L('type', sym('default')));
  const fill = L('fill', sym(g.filled ? 'solid' : 'none'));
  const p = g.pts;
  let el: SExpr[];
  switch (g.kind) {
    case 'line':
      el = L('gr_line', [sym('start'), ...xy(p[0]!)], [sym('end'), ...xy(p[1]!)], stroke, L('layer', g.layer), L('uuid', id));
      break;
    case 'rect':
      el = L('gr_rect', [sym('start'), ...xy(p[0]!)], [sym('end'), ...xy(p[1]!)], stroke, fill, L('layer', g.layer), L('uuid', id));
      break;
    case 'circle':
      el = L('gr_circle', [sym('center'), ...xy(p[0]!)], [sym('end'), ...xy(p[1]!)], stroke, fill, L('layer', g.layer), L('uuid', id));
      break;
    case 'arc':
      el = L('gr_arc', [sym('start'), ...xy(p[0]!)], [sym('mid'), ...xy(p[1]!)], [sym('end'), ...xy(p[2]!)], stroke, L('layer', g.layer), L('uuid', id));
      break;
    case 'poly':
      el = L('gr_poly', L('pts', ...p.map((q) => [sym('xy'), ...xy(q)] as SExpr[])), stroke, fill, L('layer', g.layer), L('uuid', id));
      break;
    case 'text': {
      const size = g.size ?? 1;
      el = L('gr_text', g.text ?? 'Text', [sym('at'), ...xy(p[0]!), sym(0)], L('layer', g.layer), L('uuid', id), L('effects', L('font', L('size', size, size), L('thickness', r4(size * 0.15))), ...(g.layer.startsWith('B.') ? [L('justify', sym('mirror'))] : [])));
      break;
    }
    case 'dimension': {
      const a = p[0]!;
      const b = p[1]!;
      const len = dist(a, b);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const n = len > 0 ? { x: (b.y - a.y) / len, y: -(b.x - a.x) / len } : { x: 0, y: -1 };
      const height = 2;
      const tp = add(mid, { x: n.x * (height + 1), y: n.y * (height + 1) });
      const ang = normDeg((-Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI);
      el = L(
        'dimension',
        L('type', sym('aligned')),
        L('layer', g.layer),
        L('uuid', id),
        L('pts', [sym('xy'), ...xy(a)], [sym('xy'), ...xy(b)]),
        L('height', height),
        L('gr_text', `${len.toFixed(2)} mm`, [sym('at'), ...xy(tp), sym(Math.abs(ang) > 90 ? normDeg(ang + 180) : ang)], L('layer', g.layer), L('uuid', newUuid()), L('effects', L('font', L('size', 1, 1), L('thickness', 0.15)))),
        L('format', L('prefix', ''), L('suffix', ''), L('units', 3), L('units_format', 1), L('precision', 2)),
        L('style', L('thickness', r4(g.width ?? 0.15)), L('arrow_length', 1.27), L('text_position_mode', 0), L('extension_height', 0.58642), L('extension_offset', 0.5), sym('keep_text_aligned')),
      );
      break;
    }
  }
  return { root: replaceEls(root, new Map(), [el]), id };
}
/** Change a drawing's layer or width, or a text's words and size. */
export function setGraphicProps(root: SExpr[], view: BoardView, id: string, p: { layer?: string; width?: number; text?: string; size?: number; filled?: boolean }): SExpr[] {
  const it = view.byUuid.get(id);
  if (it?.kind !== 'graphic' || !it.item.el) return root;
  let el = it.item.el;
  if (p.layer) el = setChild(el, 'layer', L('layer', p.layer));
  if (p.width !== undefined) {
    const s = child(el, 'stroke');
    if (s) el = setChild(el, 'stroke', setChild(s, 'width', L('width', r4(p.width))));
    else if (child(el, 'width')) el = setChild(el, 'width', L('width', r4(p.width)));
  }
  if (p.filled !== undefined && child(el, 'fill')) el = setChild(el, 'fill', L('fill', sym(p.filled ? 'solid' : 'none')));
  if (p.text !== undefined && head(el) === 'gr_text') el = [el[0]!, str(p.text), ...el.slice(2)];
  if (p.size !== undefined && head(el) === 'gr_text') {
    const eff = child(el, 'effects') ?? L('effects');
    const font = child(eff, 'font') ?? L('font');
    el = setChild(el, 'effects', setChild(eff, 'font', setChild(setChild(font, 'size', L('size', p.size, p.size)), 'thickness', L('thickness', r4(p.size * 0.15)))));
  }
  return replaceEls(root, new Map([[it.item.el, el]]));
}

/** Set a footprint's reference, value or another field. */
export function setFootprintField(root: SExpr[], view: BoardView, id: string, name: string, value: string): SExpr[] {
  const it = view.byUuid.get(id);
  if (it?.kind !== 'footprint') return root;
  let found = false;
  const el = it.item.el.map((x) => {
    if (!isList(x)) return x;
    if (head(x) === 'property' && atomAt(x, 1) === name) {
      found = true;
      return [x[0]!, x[1]!, str(value), ...x.slice(3)];
    }
    if (head(x) === 'fp_text' && atomAt(x, 1) === name.toLowerCase() && (name === 'Reference' || name === 'Value')) {
      found = true;
      return [x[0]!, x[1]!, str(value), ...x.slice(3)];
    }
    return x;
  }) as SExpr[];
  if (!found) el.push(L('property', name, value, L('at', 0, 0, 0), L('layer', it.item.side === 'top' ? 'F.Fab' : 'B.Fab'), L('hide', sym('yes')), L('uuid', newUuid()), L('effects', L('font', L('size', 1, 1), L('thickness', 0.15)))));
  return replaceEls(root, new Map([[it.item.el, el]]));
}
/** Place a footprint at an exact position and angle. */
export function setFootprintPlacement(root: SExpr[], view: BoardView, id: string, at: Pt, angle: number, side?: 'top' | 'bottom'): SExpr[] {
  const it = view.byUuid.get(id);
  if (it?.kind !== 'footprint') return root;
  const fp = it.item;
  let el = rotateFpChildren(setAt(fp.el, at, angle), angle - fp.angle);
  if (side && side !== fp.side) el = flipFootprintEl(el, at.x);
  return replaceEls(root, new Map([[fp.el, el]]));
}

/** Set pads' nets: key "<footprint uuid>/<pad index>". */
export function setPadNets(root: SExpr[], view: BoardView, nets: Map<string, string>): SExpr[] {
  const e = ensureNets(root, view, [...nets.values()]);
  const ch = new Map<SExpr[], SExpr[] | null>();
  for (const fp of e.view.footprints) {
    let idx = -1;
    let changed = false;
    const el = fp.el.map((x) => {
      if (head(x) !== 'pad') return x;
      idx++;
      const k = `${fp.uuid}/${idx}`;
      if (!nets.has(k)) return x;
      const net = nets.get(k)!;
      changed = true;
      let p = setChild(x as SExpr[], 'net', net ? netExpr(e.view, net, true) : null);
      if (!net) p = setChild(p, 'pinfunction', null);
      return p;
    }) as SExpr[];
    if (changed) ch.set(fp.el, el);
  }
  return replaceEls(e.root, ch);
}

export interface PlaceFootprintSpec {
  libId: string;
  at: Pt;
  angle?: number;
  side?: 'top' | 'bottom';
  ref: string;
  value: string;
  /** Symbol link ("/<sheet uuids>/<symbol uuid>"), sheet name and file. */
  path?: string;
  sheetname?: string;
  sheetfile?: string;
  /** Pad number → net, and pin names. */
  padNets?: Map<string, string>;
  pinNames?: Map<string, string>;
  fields?: Record<string, string>;
}
/** A footprint from a library, made into a board footprint. */
export function placeFootprint(root: SExpr[], view: BoardView, def: SExpr[], spec: PlaceFootprintSpec): { root: SExpr[]; id: string } {
  const e = ensureNets(root, view, [...(spec.padNets?.values() ?? [])]);
  const fp = clone(def);
  const id = newUuid();
  const out: SExpr[] = [sym('footprint'), str(spec.libId)];
  for (const x of fp.slice(2)) {
    const h = head(x);
    if (!isList(x) || ['version', 'generator', 'generator_version', 'tedit', 'uuid', 'tstamp', 'at', 'layer', 'path', 'sheetname', 'sheetfile'].includes(h ?? '')) continue;
    let y: SExpr[] = x;
    if (h === 'property') {
      const name = atomAt(y, 1);
      if (name === 'Reference') y = [y[0]!, y[1]!, str(spec.ref), ...y.slice(3)];
      else if (name === 'Value') y = [y[0]!, y[1]!, str(spec.value), ...y.slice(3)];
      else if (name === 'Footprint') y = [y[0]!, y[1]!, str(spec.libId), ...y.slice(3)];
      else if (name && spec.fields?.[name] !== undefined) y = [y[0]!, y[1]!, str(spec.fields[name]!), ...y.slice(3)];
    }
    if (h === 'fp_text') {
      if (atomAt(y, 1) === 'reference') y = [y[0]!, y[1]!, str(spec.ref), ...y.slice(3)];
      if (atomAt(y, 1) === 'value') y = [y[0]!, y[1]!, str(spec.value), ...y.slice(3)];
    }
    if (h === 'pad') {
      const n = atomAt(y, 1) ?? '';
      y = y.filter((z) => !['net', 'uuid', 'pinfunction', 'pintype'].includes(head(z) ?? ''));
      const net = spec.padNets?.get(n);
      if (net) y.push(netExpr(e.view, net, true));
      const pin = spec.pinNames?.get(n);
      if (net && pin) y.push(L('pinfunction', pin));
    }
    if (['property', 'fp_text', 'fp_line', 'fp_rect', 'fp_circle', 'fp_arc', 'fp_poly', 'pad', 'zone'].includes(h ?? '')) {
      y = y.filter((z) => head(z) !== 'uuid' && head(z) !== 'tstamp');
      y.push(L('uuid', newUuid()));
    }
    out.push(y);
  }
  for (const [name, v] of Object.entries(spec.fields ?? {})) {
    if (!out.some((x) => head(x) === 'property' && atomAt(x as SExpr[], 1) === name)) out.push(L('property', name, v, L('at', 0, 0, 0), L('layer', 'F.Fab'), L('hide', sym('yes')), L('uuid', newUuid()), L('effects', L('font', L('size', 1, 1), L('thickness', 0.15)))));
  }
  out.splice(2, 0, L('layer', 'F.Cu'), L('uuid', id), L('at', r4(spec.at.x), r4(spec.at.y)));
  if (spec.path) {
    const propsEnd = out.reduce((last, x, i) => (head(x) === 'property' ? i : last), 4);
    out.splice(propsEnd + 1, 0, L('path', spec.path), ...(spec.sheetname ? [L('sheetname', spec.sheetname)] : []), ...(spec.sheetfile ? [L('sheetfile', spec.sheetfile)] : []));
  }
  let el: SExpr[] = out;
  if (spec.angle) el = rotateFpChildren(setAt(el, spec.at, spec.angle), spec.angle);
  if (spec.side === 'bottom') el = flipFootprintEl(el, spec.at.x);
  return { root: replaceEls(e.root, new Map(), [el]), id };
}

// ───────────────────────── stackup

export interface StackupSpec {
  copperLayers: number;
  /** Copper thickness per layer (mm), top to bottom; missing ones are 0.035. */
  copperThickness?: number[];
  /** Dielectric between copper layers (mm), top to bottom (copperLayers − 1 of them). */
  dielectric?: Array<{ thickness: number; material?: string; epsilonR?: number; lossTangent?: number }>;
  maskColour?: string;
  silkColour?: string;
  finish?: string;
}
const innerName = (i: number) => `In${i}.Cu`;
/**
 * Set the board's copper layer count and its stackup. Inner layers are numbered the way the file
 * already numbers them (B.Cu 31: In1 is 1; B.Cu 2: In1 is 4, In2 is 6…). Refused (an Error) when a
 * removed layer still has tracks, vias ending on it or zones.
 */
export function setStackup(root: SExpr[], view: BoardView, s: StackupSpec): SExpr[] {
  const n = Math.max(2, Math.min(32, Math.round(s.copperLayers / 2) * 2));
  const inner = Array.from({ length: n - 2 }, (_, i) => innerName(i + 1));
  const wanted = ['F.Cu', ...inner, 'B.Cu'];
  const removed = view.copper.filter((c) => !wanted.includes(c));
  for (const l of removed) {
    const used = view.tracks.some((t) => t.layer === l) || view.vias.some((v) => v.span.includes(l)) || view.zones.some((z) => z.layers.includes(l));
    if (used) throw new Error(`${l} still has tracks, vias or zones on it. Move or delete them before removing the layer.`);
  }
  const layersEl = child(root, 'layers');
  if (!layersEl) throw new Error('The board has no layer list.');
  const bOrd = view.layers.find((l) => l.name === 'B.Cu')?.ord ?? 31;
  const oldStyle = bOrd === 31;
  const ordOf = (name: string) => (name === 'F.Cu' ? 0 : name === 'B.Cu' ? bOrd : oldStyle ? Number(name.slice(2, -3)) : 2 + 2 * Number(name.slice(2, -3)));
  const existing = new Map(view.layers.map((l) => [l.name, l]));
  const copperEls = wanted.map((name) => {
    const l = existing.get(name);
    return [sym(ordOf(name)), str(name), sym(l?.type ?? 'signal'), ...(l?.user ? [str(l.user)] : [])] as SExpr[];
  });
  const others = layersEl.slice(1).filter((x) => isList(x) && !(atomAt(x, 1) ?? '').endsWith('.Cu'));
  const newLayers: SExpr[] = [sym('layers'), ...copperEls, ...others];
  // Stackup, top to bottom.
  const cu = (i: number) => s.copperThickness?.[i] ?? 0.035;
  const diel = (i: number) => s.dielectric?.[i];
  const defaultDiel = (1.6 - n * 0.035 - 0.02) / (n - 1);
  const st: SExpr[] = [sym('stackup')];
  st.push(L('layer', 'F.SilkS', L('type', 'Top Silk Screen'), ...(s.silkColour ? [L('color', s.silkColour)] : [])));
  st.push(L('layer', 'F.Paste', L('type', 'Top Solder Paste')));
  st.push(L('layer', 'F.Mask', L('type', 'Top Solder Mask'), ...(s.maskColour ? [L('color', s.maskColour)] : []), L('thickness', 0.01)));
  let total = 0.02;
  wanted.forEach((name, i) => {
    st.push(L('layer', name, L('type', 'copper'), L('thickness', r4(cu(i)))));
    total += cu(i);
    if (i < n - 1) {
      const d = diel(i);
      const t = d?.thickness ?? r4(defaultDiel);
      total += t;
      st.push(L('layer', `dielectric ${i + 1}`, L('type', i % 2 === 0 ? 'core' : 'prepreg'), L('thickness', r4(t)), L('material', d?.material ?? 'FR4'), L('epsilon_r', r4(d?.epsilonR ?? 4.5)), L('loss_tangent', r4(d?.lossTangent ?? 0.02))));
    }
  });
  st.push(L('layer', 'B.Mask', L('type', 'Bottom Solder Mask'), ...(s.maskColour ? [L('color', s.maskColour)] : []), L('thickness', 0.01)));
  st.push(L('layer', 'B.Paste', L('type', 'Bottom Solder Paste')));
  st.push(L('layer', 'B.SilkS', L('type', 'Bottom Silk Screen'), ...(s.silkColour ? [L('color', s.silkColour)] : [])));
  st.push(L('copper_finish', s.finish ?? 'None'), L('dielectric_constraints', sym('no')));
  return root.map((x) => {
    if (x === layersEl) return newLayers;
    if (head(x) === 'setup') return setChild(x as SExpr[], 'stackup', st);
    if (head(x) === 'general') return setChild(x as SExpr[], 'thickness', L('thickness', r4(total)));
    return x;
  });
}

// ───────────────────────── dragging, copying, groups

/** Track ends that sit on the pads of moved footprints follow them (the tracks stretch). */
export function stretchTracks(root: SExpr[], view: BoardView, movedFps: string[], d: Pt, skip: Set<string> = new Set()): SExpr[] {
  const pads = view.footprints.filter((f) => movedFps.includes(f.uuid)).flatMap((f) => f.pads);
  if (!pads.length) return root;
  const onPad = (p: Pt, layer: string) => pads.some((q) => q.layers.includes(layer) && (q.copper.k === 'seg' ? Math.min(dist(p, q.copper.a), dist(p, q.copper.b)) <= q.copper.r + 1e-6 || ptSegDistLocal(p, q.copper.a, q.copper.b) <= q.copper.r : insidePoly(p, q.copper.pts)));
  const ch = new Map<SExpr[], SExpr[] | null>();
  for (const t of view.tracks) {
    if (skip.has(t.uuid) || t.kind !== 'segment') continue;
    const s = onPad(t.a, t.layer);
    const e = onPad(t.b, t.layer);
    if (!s && !e) continue;
    let el = t.el;
    if (s) el = setChild(el, 'start', L('start', r4(t.a.x + d.x), r4(t.a.y + d.y)));
    if (e) el = setChild(el, 'end', L('end', r4(t.b.x + d.x), r4(t.b.y + d.y)));
    ch.set(t.el, el);
  }
  return ch.size ? replaceEls(root, ch) : root;
}
function ptSegDistLocal(p: Pt, a: Pt, b: Pt) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
function insidePoly(p: Pt, pts: Pt[]) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i]!;
    const b = pts[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Copies of items' elements, to paste later. */
export function copyEls(view: BoardView, ids: string[]): SExpr[][] {
  return ids.map((id) => view.byUuid.get(id)?.item.el).filter((e): e is SExpr[] => !!e).map((e) => clone(e));
}
/** A reference's letters and the next number free for them ("R" → "R7"). */
export function nextRef(view: BoardView, ref: string, taken: Set<string> = new Set()): string {
  const prefix = /^([A-Za-z_#]*)/.exec(ref)?.[1] || 'U';
  const used = new Set([...view.footprints.map((f) => f.ref), ...taken]);
  for (let n = 1; ; n++) if (!used.has(`${prefix}${n}`)) return `${prefix}${n}`;
}
/** Paste copied elements moved by d: every uuid is new and footprints get free references. */
export function pasteEls(root: SExpr[], view: BoardView, els: SExpr[][], d: Pt): { root: SExpr[]; ids: string[] } {
  const ids: string[] = [];
  const taken = new Set<string>();
  const fresh = (x: SExpr, top: boolean): SExpr => {
    if (!isList(x)) return x;
    if (head(x) === 'uuid' || head(x) === 'tstamp') {
      const id = newUuid();
      if (top) ids.push(id);
      return L('uuid', id);
    }
    return x.map((y) => fresh(y, false));
  };
  const out: SExpr[] = [];
  for (const e of els) {
    let el = (e.map((y) => fresh(y, true)) as SExpr[]);
    if (head(el) === 'footprint') {
      el = setAt(el, add(ptOf(child(el, 'at')), d));
      const ref = children(el, 'property').find((p) => atomAt(p, 1) === 'Reference');
      if (ref) {
        const r = nextRef(view, atomAt(ref, 2) ?? 'U', taken);
        taken.add(r);
        el = el.map((x) => (x === ref ? [x[0]!, x[1]!, str(r), ...(x as SExpr[]).slice(3)] : x)) as SExpr[];
      }
      el = el.filter((x) => head(x) !== 'path');
    } else el = mapItemPoints(el, (p) => add(p, d));
    out.push(el);
  }
  return { root: replaceEls(root, new Map(), out), ids };
}

export interface BrdGroup {
  uuid: string;
  name: string;
  members: string[];
  el: SExpr[];
}
export function boardGroups(root: SExpr[]): BrdGroup[] {
  return children(root, 'group').map((g) => ({ uuid: uuidOf(g), name: atomAt(g, 1) ?? '', members: (child(g, 'members') ?? []).slice(1).filter(isAtom).map((a) => a.atom), el: g }));
}
export function addGroup(root: SExpr[], ids: string[], name = ''): { root: SExpr[]; id: string } {
  const id = newUuid();
  const el = L('group', name, L('uuid', id), L('members', ...ids));
  return { root: [...root, el], id };
}
export function removeGroups(root: SExpr[], groupIds: string[]): SExpr[] {
  return root.filter((e) => !(head(e) === 'group' && groupIds.includes(uuidOf(e as SExpr[]))));
}
