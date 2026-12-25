/**
 * What is made on each layer of a board: the pads, strokes and areas of its copper, solder mask, paste,
 * silkscreen and outline. The Gerber files (gerber.ts) and the 3D board's surfaces are both drawn from
 * this, so the picture and the files cannot disagree.
 */
import { child, children, isAtom, numAt, type SExpr } from '../sexpr.js';
import { textStrokes } from '../stroke-font.js';
import { boardText, buildBoardView, padShape, parseBoard, type BoardView, type BrdFootprint, type BrdPad } from './board.js';
import { circlePoints, emptyBox, growBox, r4, type Box, type Pt, type Shape } from './geometry.js';

export type PlotItem =
  | { k: 'pad'; shapes: Shape[]; at: Pt; net: string; use: 'tht' | 'smd' | 'via' | 'open'; ref?: string; pad?: string }
  | { k: 'path'; pts: Pt[]; width: number; net?: string; use: 'track' | 'drawing' | 'profile' }
  | { k: 'area'; pts: Pt[]; net?: string };

export interface Hole {
  at: Pt;
  /** The two ends of a slot; the same point for a round hole. */
  a: Pt;
  b: Pt;
  /** The tool (mm). */
  d: number;
  plated: boolean;
  via: boolean;
  /** Copper layers it goes through, first and last. */
  span: [string, string];
}

/** The layers a manufacturer needs, in the order they are stacked. */
export function boardLayers(view: BoardView): string[] {
  return [...view.copper, 'F.Paste', 'B.Paste', 'F.SilkS', 'B.SilkS', 'F.Mask', 'B.Mask', 'Edge.Cuts'];
}

/** A pad's shape made larger (or smaller) all round. */
function grown(p: BrdPad, el: SExpr[] | undefined, m: number, my = m): Shape[] {
  const shapes = [p.copper, ...(p.extra ?? [])];
  if (Math.abs(m) < 1e-6 && Math.abs(my) < 1e-6) return shapes;
  const [w, h] = [p.size[0] + 2 * m, p.size[1] + 2 * my];
  if (w <= 0 || h <= 0) return [];
  if (p.extra?.length || p.shape === 'custom' || p.shape === 'trapezoid' || p.shape === 'chamfered_rect' || child(el ?? [], 'chamfer')) return shapes.map((s) => ({ ...s, r: Math.max(0, s.r + Math.min(m, my)) }));
  const c = centreOf(p.copper);
  const least = Math.min(p.size[0], p.size[1]);
  const ratio = p.shape === 'roundrect' ? Math.max(0, least * (numAt(child(el ?? [], 'roundrect_rratio'), 1) ?? 0.25) + Math.min(m, my)) / Math.min(w, h) : 0;
  return [padShape(c, p.angle, p.shape, w, h, ratio)];
}
/** The middle of a pad's copper (its hole may be off it). */
function centreOf(s: Shape): Pt {
  const pts = s.k === 'seg' ? [s.a, s.b] : s.pts;
  return { x: pts.reduce((n, p) => n + p.x, 0) / pts.length, y: pts.reduce((n, p) => n + p.y, 0) / pts.length };
}

export function layerPlot(view: BoardView, root: SExpr[], layer: string): PlotItem[] {
  const out: PlotItem[] = [];
  const copper = layer.endsWith('.Cu');
  const side = layer.startsWith('F.') ? 0 : 1;
  const setup = child(root, 'setup') ?? [];
  const boardMask = numAt(child(setup, 'pad_to_mask_clearance'), 1) ?? 0;
  const boardPaste = numAt(child(setup, 'pad_to_paste_clearance'), 1) ?? 0;
  const boardPasteRatio = numAt(child(setup, 'pad_to_paste_clearance_ratio'), 1) ?? 0;

  for (const z of view.zones) {
    if (z.keepout) continue;
    for (const f of z.filled) if (f.layer === layer) out.push({ k: 'area', pts: f.pts, net: z.net });
    if (!copper && z.layers.includes(layer) && !z.filled.some((f) => f.layer === layer)) out.push({ k: 'area', pts: z.outline });
  }
  const pads = (fp: BrdFootprint) => {
    const els = children(fp.el, 'pad');
    for (const p of fp.pads) {
      const el = els[p.index];
      const say = (shapes: Shape[], use: 'tht' | 'smd' | 'open') => {
        if (shapes.length) out.push({ k: 'pad', shapes, at: p.at, net: copper ? p.net : '', use, ref: fp.ref, pad: p.number });
      };
      if (copper) {
        if (p.layers.includes(layer) && p.kind !== 'np_thru_hole') say([p.copper, ...(p.extra ?? [])], p.kind === 'thru_hole' ? 'tht' : 'smd');
      } else if (layer.endsWith('.Mask')) {
        const m = numAt(child(el ?? [], 'solder_mask_margin'), 1) ?? numAt(child(fp.el, 'solder_mask_margin'), 1) ?? boardMask;
        if (p.mask[side]) say(grown(p, el, m), 'open');
      } else if (layer.endsWith('.Paste') && p.paste[side]) {
        const m = numAt(child(el ?? [], 'solder_paste_margin'), 1) ?? numAt(child(fp.el, 'solder_paste_margin'), 1) ?? boardPaste;
        const ratio = numAt(child(el ?? [], 'solder_paste_margin_ratio'), 1) ?? numAt(child(fp.el, 'solder_paste_ratio'), 1) ?? numAt(child(fp.el, 'solder_paste_margin_ratio'), 1) ?? boardPasteRatio;
        say(grown(p, el, m + ratio * p.size[0], m + ratio * p.size[1]), 'open');
      }
    }
  };
  for (const fp of view.footprints) pads(fp);
  if (copper) {
    for (const t of view.tracks) if (t.layer === layer) out.push({ k: 'path', pts: t.pts, width: t.width, net: t.net, use: 'track' });
    for (const v of view.vias) if (v.layers.includes(layer)) out.push({ k: 'pad', shapes: [{ k: 'seg', a: v.at, b: v.at, r: v.size / 2 }], at: v.at, net: v.net, use: 'via' });
  } else if (layer.endsWith('.Mask')) {
    // Vias are under the mask (tented) unless the board says one is left open.
    for (const v of view.vias) if (v.layers.includes(side ? 'B.Cu' : 'F.Cu') && leftOpen(v.el, side ? 'back' : 'front')) out.push({ k: 'pad', shapes: [{ k: 'seg', a: v.at, b: v.at, r: v.size / 2 + boardMask }], at: v.at, net: '', use: 'open' });
  }
  for (const g of [...view.graphics, ...view.footprints.flatMap((f) => f.graphics)]) {
    if (g.layer !== layer) continue;
    const net = copper ? { net: g.net ?? '' } : {};
    const use = layer === 'Edge.Cuts' ? 'profile' : 'drawing';
    if (g.kind === 'text') {
      for (const pts of textStrokes(g)) out.push({ k: 'path', pts, width: g.width, ...net, use });
      continue;
    }
    if (g.kind === 'dimension') {
      out.push({ k: 'path', pts: g.pts, width: g.width, use });
      const [a, b] = [g.pts[0], g.pts[1]];
      if (a && b && g.text) for (const pts of textStrokes({ text: g.text, pts: [{ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - 1.2 }], textSize: g.textSize ?? 1 })) out.push({ k: 'path', pts, width: g.width, use });
      continue;
    }
    if (g.closed && g.filled) out.push({ k: 'area', pts: g.pts, ...net });
    if (g.width > 0 || !g.filled) out.push({ k: 'path', pts: g.closed ? [...g.pts, g.pts[0]!] : g.pts, width: Math.max(g.width, 0.01), ...net, use });
  }
  return out;
}
function leftOpen(el: SExpr[], side: 'front' | 'back'): boolean {
  const t = child(el, 'tenting');
  if (!t) return false;
  const words = t.slice(1).filter(isAtom).map((a) => a.atom);
  if (words.length) return !words.includes(side);
  const s = child(t, side)?.[1];
  return isAtom(s) && s.atom === 'no';
}

/** Every hole of the board. */
export function boardHoles(view: BoardView): Hole[] {
  const ends: [string, string] = [view.copper[0]!, view.copper[view.copper.length - 1]!];
  const out: Hole[] = [];
  for (const fp of view.footprints)
    for (const p of fp.pads) {
      if (!p.drill) continue;
      const { w, h } = p.drill;
      const half = Math.abs(w - h) / 2;
      const a = (p.angle * Math.PI) / 180;
      const dir = w > h ? { x: Math.cos(a), y: -Math.sin(a) } : { x: Math.sin(a), y: Math.cos(a) };
      out.push({ at: p.at, a: { x: p.at.x - dir.x * half, y: p.at.y - dir.y * half }, b: { x: p.at.x + dir.x * half, y: p.at.y + dir.y * half }, d: Math.min(w, h), plated: p.kind !== 'np_thru_hole', via: false, span: ends });
    }
  for (const v of view.vias) out.push({ at: v.at, a: v.at, b: v.at, d: v.drill, plated: true, via: true, span: v.layers.length ? [v.layers[0]!, v.layers[v.layers.length - 1]!] : ends });
  return out;
}

/** The board's outline as a box, or everything on it when it has none. */
export function boardBox(view: BoardView): Box {
  const b = emptyBox();
  for (const l of view.outline.loops) for (const p of l) growBox(b, p);
  return Number.isFinite(b.x0) ? b : Number.isFinite(view.box.x0) ? view.box : { x0: 0, y0: 0, x1: 10, y1: 10 };
}

/** One layer as a drawing (SVG, 1 unit = 1 mm, black on nothing), covering `box`. */
export function layerSvg(items: PlotItem[], box: Box): string {
  const xy = (p: Pt) => `${r4(p.x)} ${r4(p.y)}`;
  const poly = (pts: Pt[]) => `M${pts.map(xy).join('L')}Z`;
  const areas: string[] = [];
  const strokes = new Map<number, string[]>();
  const stroke = (width: number, d: string) => {
    const w = r4(width);
    const have = strokes.get(w);
    if (have) have.push(d);
    else strokes.set(w, [d]);
  };
  for (const it of items) {
    if (it.k === 'area') areas.push(poly(it.pts));
    else if (it.k === 'path') stroke(it.width, it.pts.length === 1 ? `M${xy(it.pts[0]!)}h0` : `M${it.pts.map(xy).join('L')}`);
    else
      for (const s of it.shapes) {
        if (s.k === 'seg') {
          if (s.a.x === s.b.x && s.a.y === s.b.y) areas.push(poly(circlePoints(s.a, s.r)));
          else stroke(2 * s.r, `M${xy(s.a)}L${xy(s.b)}`);
        } else {
          areas.push(poly(s.pts));
          if (s.r > 0) stroke(2 * s.r, poly(s.pts));
        }
      }
  }
  // Each area is its own path: areas that overlap must not cut each other out.
  const w = r4(box.x1 - box.x0);
  const h = r4(box.y1 - box.y0);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" viewBox="0 0 ${w} ${h}"><g transform="translate(${r4(-box.x0)} ${r4(-box.y0)})">${areas.map((d) => `<path d="${d}"/>`).join('')}<g fill="none" stroke="#000" stroke-linecap="round" stroke-linejoin="round">${[...strokes].map(([sw, d]) => `<path stroke-width="${sw}" d="${d.join('')}"/>`).join('')}</g></g></svg>`;
}

/** The layers seen on a finished board. */
const SEEN = ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask', 'F.SilkS', 'B.SilkS'];
/** What a 3D board is made from when there is no engine: its file, and a drawing of each layer that is seen. */
export function boardDrawings(board: SExpr[] | string): { layers: Record<string, string>; board: string } {
  const root = typeof board === 'string' ? parseBoard(board) : board;
  const view = buildBoardView(root);
  const box = boardBox(view);
  return { layers: Object.fromEntries(SEEN.map((l) => [l, layerSvg(layerPlot(view, root, l), box)])), board: typeof board === 'string' ? board : boardText(root) };
}
