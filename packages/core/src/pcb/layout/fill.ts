/**
 * Filling copper zones, in the page: no engine needed.
 *
 * Each zone and layer gets a grid of signed distances: how far a point is inside the zone, the board
 * and the clearances of everything it must keep away from. Where that is at least half the minimum
 * width there may be copper; growing that back by half the width gives the fill, with nothing thinner
 * than the minimum. The distances are exact at the grid's points and the outline is read between them,
 * so straight edges come out exact and curves within a few micrometres. `margin` covers those, so the
 * clearance is always kept in full.
 *
 * Pads of the zone's own net are joined by thermal spokes (or solidly, or not at all, as the zone and
 * the pad say). Pieces that touch nothing of their net are taken away, unless the zone keeps them.
 */
import { atomAt, child, children, isAtom, isList, head, L, numAt, sym, type SExpr } from '../sexpr.js';
import { buildBoardView, replaceEls, type BoardView, type BrdPad, type BrdZone } from './board.js';
import { realNet } from './connectivity.js';
import { add, emptyBox, FastPoly, growBox, inflate, polyArea, ptSegDist, ptShapeDist, r4, rot, shapeBox, sub, boxesTouch, type Box, type Pt, type Shape } from './geometry.js';
import { textStrokes } from '../stroke-font.js';

export interface FillRules {
  /** Copper to the board's edge (mm). */
  edgeClearance: number;
  /** The net class's clearance (mm): a zone keeps at least this. */
  clearance: number;
  /** Copper to a hole with no copper of its own (mm). */
  holeClearance?: number;
}
export interface FillResult {
  root: SExpr[];
  /** Zones that got copper, and the names of those that did not. */
  filled: number;
  empty: string[];
}

/** The most points one zone's grid may have. */
const MOST = 4_000_000;

class Field {
  readonly v: Float32Array;
  constructor(
    readonly x0: number,
    readonly y0: number,
    /** Points across and down. */
    readonly w: number,
    readonly h: number,
    readonly step: number,
    start: number,
  ) {
    this.v = new Float32Array(w * h).fill(start);
  }
  /** Go over the points in a box. */
  each(b: Box, fn: (i: number, p: Pt) => void): void {
    const i0 = Math.max(0, Math.ceil((b.x0 - this.x0) / this.step));
    const i1 = Math.min(this.w - 1, Math.floor((b.x1 - this.x0) / this.step));
    const j0 = Math.max(0, Math.ceil((b.y0 - this.y0) / this.step));
    const j1 = Math.min(this.h - 1, Math.floor((b.y1 - this.y0) / this.step));
    const p = { x: 0, y: 0 };
    for (let j = j0; j <= j1; j++) {
      p.y = this.y0 + j * this.step;
      for (let i = i0; i <= i1; i++) {
        p.x = this.x0 + i * this.step;
        fn(j * this.w + i, p);
      }
    }
  }
  at(p: Pt): number {
    const fx = (p.x - this.x0) / this.step;
    const fy = (p.y - this.y0) / this.step;
    const i = Math.floor(fx);
    const j = Math.floor(fy);
    if (i < 0 || j < 0 || i >= this.w - 1 || j >= this.h - 1) return -1;
    const [u, t] = [fx - i, fy - j];
    const k = j * this.w + i;
    return (this.v[k]! * (1 - u) + this.v[k + 1]! * u) * (1 - t) + (this.v[k + this.w]! * (1 - u) + this.v[k + this.w + 1]! * u) * t;
  }
  /** Keep to one side of closed loops (even-odd): `side` 1 is inside, -1 outside; `gap` further in, exact within `band`. */
  loops(loops: Pt[][], side: 1 | -1, gap: number, band: number): void {
    const { step, v } = this;
    // Staying outside only concerns the points near the loops.
    let [i0, j0, i1, j1] = [0, 0, this.w - 1, this.h - 1];
    if (side < 0) {
      const b = emptyBox();
      for (const l of loops) for (const p of l) growBox(b, p, gap + band);
      i0 = Math.max(0, Math.floor((b.x0 - this.x0) / step));
      j0 = Math.max(0, Math.floor((b.y0 - this.y0) / step));
      i1 = Math.min(i1, Math.ceil((b.x1 - this.x0) / step));
      j1 = Math.min(j1, Math.ceil((b.y1 - this.y0) / step));
      if (i0 > i1 || j0 > j1) return;
    }
    const x0 = this.x0 + i0 * step;
    const y0 = this.y0 + j0 * step;
    const [w, h] = [i1 - i0 + 1, j1 - j0 + 1];
    const d = new Field(x0, y0, w, h, step, band + gap);
    for (const pts of loops)
      for (let k = 0; k < pts.length; k++) {
        const a = pts[k]!;
        const b = pts[(k + 1) % pts.length]!;
        d.each(growBox(growBox(emptyBox(), a, band + gap), b, band + gap), (i, p) => {
          const q = ptSegDist(p, a, b);
          if (q < d.v[i]!) d.v[i] = q;
        });
      }
    const cross: number[] = [];
    for (let j = 0; j < h; j++) {
      const y = y0 + j * step;
      cross.length = 0;
      for (const pts of loops)
        for (let k = 0, m = pts.length - 1; k < pts.length; m = k++) {
          const a = pts[m]!;
          const b = pts[k]!;
          if (a.y > y !== b.y > y) cross.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x));
        }
      cross.sort((a, b) => a - b);
      let c = 0;
      for (let i = 0; i < w; i++) {
        const x = x0 + i * step;
        while (c < cross.length && cross[c]! <= x) c++;
        const inside = c % 2 === 1;
        const near = d.v[j * w + i]!;
        const s = (inside === (side === 1) ? near : -near) - gap;
        const k = (j + j0) * this.w + i + i0;
        if (s < v[k]!) v[k] = s;
      }
    }
  }
  /** Keep `gap` away from a shape. */
  avoid(s: Shape, gap: number, band: number): void {
    const { v } = this;
    this.each(inflate(shapeBox(s), gap + band), (i, p) => {
      const d = ptShapeDist(p, s) - gap;
      if (d < v[i]!) v[i] = d;
    });
  }

  /** The closed outlines of the area at or over `level`: areas one way round, holes the other. */
  contours(level: number): Pt[][] {
    const { w, h, v, step, x0, y0 } = this;
    const n = w * h;
    // Crossings by grid edge: the one to the right of point i is i, the one below it n + i.
    const next = new Int32Array(n * 2).fill(-1);
    for (let j = 0; j < h - 1; j++)
      for (let i = 0; i < w - 1; i++) {
        const k = j * w + i;
        const a = v[k]! >= level;
        const b = v[k + 1]! >= level;
        const c = v[k + w + 1]! >= level;
        const d = v[k + w]! >= level;
        const code = (a ? 1 : 0) | (b ? 2 : 0) | (c ? 4 : 0) | (d ? 8 : 0);
        if (code === 0 || code === 15) continue;
        const [T, R, B, l] = [k, n + k + 1, k + w, n + k];
        // From, to: copper always on the same hand.
        const go = (from: number, to: number) => (next[from] = to);
        switch (code) {
          case 1: go(T, l); break;
          case 2: go(R, T); break;
          case 3: go(R, l); break;
          case 4: go(B, R); break;
          case 6: go(B, T); break;
          case 7: go(B, l); break;
          case 8: go(l, B); break;
          case 9: go(T, B); break;
          case 11: go(R, B); break;
          case 12: go(l, R); break;
          case 13: go(T, R); break;
          case 14: go(l, T); break;
          default: {
            const joined = (v[k]! + v[k + 1]! + v[k + w]! + v[k + w + 1]!) / 4 >= level;
            if (code === 5) {
              if (joined) { go(T, R); go(B, l); } else { go(T, l); go(B, R); }
            } else if (joined) { go(R, B); go(l, T); } else { go(R, T); go(l, B); }
          }
        }
      }
    const point = (e: number): Pt => {
      const down = e >= n;
      const k = down ? e - n : e;
      const m = down ? k + w : k + 1;
      const t = (level - v[k]!) / (v[m]! - v[k]!);
      const x = x0 + (k % w) * step;
      const y = y0 + Math.floor(k / w) * step;
      return down ? { x, y: y + t * step } : { x: x + t * step, y };
    };
    const out: Pt[][] = [];
    for (let s = 0; s < next.length; s++) {
      if (next[s]! < 0) continue;
      const pts: Pt[] = [];
      let e = s;
      while (next[e]! >= 0) {
        pts.push(point(e));
        const to = next[e]!;
        next[e] = -1;
        e = to;
      }
      if (pts.length > 2) out.push(pts);
    }
    return out;
  }
}

/** Fewer points on a closed outline, never further than `tol` from it. */
export function simplifyLoop(pts: Pt[], tol: number): Pt[] {
  if (pts.length < 5) return pts;
  // Start at a point that surely stays: the one furthest from the first.
  let far = 0;
  let best = -1;
  pts.forEach((p, i) => {
    const d = Math.hypot(p.x - pts[0]!.x, p.y - pts[0]!.y);
    if (d > best) [best, far] = [d, i];
  });
  const ring = [...pts.slice(far), ...pts.slice(0, far), pts[far]!];
  const keep = new Uint8Array(ring.length);
  const half = (pts.length - far) % pts.length || Math.floor(pts.length / 2);
  keep[0] = keep[half] = keep[ring.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, half], [half, ring.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let worst = tol;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const d = ptSegDist(ring[i]!, ring[a]!, ring[b]!);
      if (d > worst) [worst, at] = [d, i];
    }
    if (at < 0) continue;
    keep[at] = 1;
    stack.push([a, at], [at, b]);
  }
  return ring.slice(0, -1).filter((_, i) => keep[i]);
}

/** One outline that goes round the area and, by cuts of no width, round each of its holes. */
export function joinHoles(outer: Pt[], holes: Pt[][]): Pt[] {
  const left = holes
    .map((h) => {
      let m = 0;
      h.forEach((p, i) => p.x < h[m]!.x && (m = i));
      return { h, m, x: h[m]!.x };
    })
    .sort((a, b) => a.x - b.x);
  const out = [...outer];
  for (const { h, m } of left) {
    const p = h[m]!;
    let at = -1;
    let x = -Infinity;
    for (let i = 0; i < out.length; i++) {
      const a = out[i]!;
      const b = out[(i + 1) % out.length]!;
      if (a.y > p.y === b.y > p.y) continue;
      const cx = a.x + ((p.y - a.y) / (b.y - a.y)) * (b.x - a.x);
      if (cx <= p.x && cx > x) [x, at] = [cx, i];
    }
    if (at < 0) continue;
    const cut = { x, y: p.y };
    out.splice(at + 1, 0, cut, ...h.slice(m), ...h.slice(0, m + 1), { ...cut });
  }
  return out;
}

type Join = 'thermal' | 'solid' | 'none';
/** How a pad of the zone's net joins it: the pad's own setting, its part's, then the zone's. */
function joinOf(z: BrdZone, pad: BrdPad, el: SExpr[] | undefined, fpEl: SExpr[]): Join {
  const own = numAt(child(el ?? [], 'zone_connect'), 1) ?? numAt(child(fpEl, 'zone_connect'), 1);
  if (own === 0) return 'none';
  if (own === 1) return 'thermal';
  if (own === 2) return 'solid';
  if (own === 3 || z.connect === 'thru_hole_only') return pad.kind === 'thru_hole' ? 'thermal' : 'solid';
  return z.connect;
}

const drillShape = (p: BrdPad): Shape => {
  const { w, h } = p.drill!;
  const half = Math.abs(w - h) / 2;
  const d = rot(w > h ? { x: half, y: 0 } : { x: 0, y: half }, p.angle);
  return { k: 'seg', a: sub(p.at, d), b: add(p.at, d), r: Math.min(w, h) / 2 };
};

function fillLayer(view: BoardView, z: BrdZone, layer: string, rules: FillRules, done: Array<{ z: BrdZone; layer: string; pts: Pt[] }>): Pt[][] {
  const box = emptyBox();
  z.outline.forEach((p) => growBox(box, p));
  if (view.outline.loops[0]) {
    const b = emptyBox();
    view.outline.loops[0].forEach((p) => growBox(b, p));
    box.x0 = Math.max(box.x0, b.x0);
    box.y0 = Math.max(box.y0, b.y0);
    box.x1 = Math.min(box.x1, b.x1);
    box.y1 = Math.min(box.y1, b.y1);
  }
  const [bw, bh] = [box.x1 - box.x0, box.y1 - box.y0];
  if (!(bw > 0 && bh > 0) || z.outline.length < 3) return [];
  const width = Math.max(0.05, z.minThickness);
  const half = width / 2;
  const step = Math.max(Math.min(0.1, width / 2, Math.max(0.05, Math.sqrt((bw * bh) / 1_000_000))), Math.sqrt((bw * bh) / MOST));
  // What reading an arc between grid points, and dropping points that hardly matter, may cost.
  const margin = 0.004 + (step * step) / 1.6;
  const band = half + 2.5 * step;
  const pad = 3 * step;
  const f = new Field(box.x0 - pad, box.y0 - pad, Math.ceil((bw + 2 * pad) / step) + 1, Math.ceil((bh + 2 * pad) / step) + 1, step, band);
  const area: Box = { x0: f.x0, y0: f.y0, x1: f.x0 + f.w * step, y1: f.y0 + f.h * step };

  f.loops([z.outline], 1, 0, band);
  if (view.outline.loops.length) f.loops(view.outline.loops, 1, rules.edgeClearance + margin, band);

  const net = realNet(z.net);
  const gapTo = Math.max(z.clearance, rules.clearance) + margin;
  const holeGap = Math.max(rules.holeClearance ?? 0.25, z.clearance) + margin;
  const avoid = (s: Shape, gap: number) => {
    if (boxesTouch(shapeBox(s), area, gap)) f.avoid(s, gap, band);
  };
  const same = (n: string) => !!net && realNet(n) === net;

  const thermals: Array<{ pad: BrdPad; shapes: Shape[]; angle: number; width: number; gap: number }> = [];
  for (const fp of view.footprints) {
    const els = children(fp.el, 'pad');
    for (const p of fp.pads) {
      const shapes = [p.copper, ...(p.extra ?? [])];
      if (p.kind === 'np_thru_hole') {
        if (p.drill) avoid(drillShape(p), holeGap);
        continue;
      }
      if (!p.layers.includes(layer)) continue;
      const el = els[p.index];
      if (!same(p.net)) {
        // A pad, or its part, may ask for more room than the rules give.
        const own = numAt(child(el ?? [], 'clearance'), 1) ?? numAt(child(fp.el, 'clearance'), 1) ?? 0;
        for (const s of shapes) avoid(s, Math.max(gapTo, own + margin));
        continue;
      }
      const join = joinOf(z, p, el, fp.el);
      const tw = numAt(child(el ?? [], 'thermal_bridge_width'), 1) ?? z.thermalWidth;
      const tg = numAt(child(el ?? [], 'thermal_gap'), 1) ?? z.thermalGap;
      if (join === 'none') for (const s of shapes) avoid(s, gapTo);
      else if (join === 'thermal') thermals.push({ pad: p, shapes, gap: tg + margin, width: Math.max(tw, width + 2 * step), angle: p.angle + (numAt(child(el ?? [], 'thermal_bridge_angle'), 1) ?? (p.shape === 'circle' ? 45 : 90)) });
    }
    for (const g of fp.graphics) if (g.layer === layer && !same(g.net ?? '')) for (const s of drawingShapes(g)) avoid(s, gapTo);
  }
  for (const t of view.tracks) if (t.layer === layer && !same(t.net)) for (let i = 0; i + 1 < t.pts.length; i++) avoid({ k: 'seg', a: t.pts[i]!, b: t.pts[i + 1]!, r: t.width / 2 }, gapTo);
  for (const v of view.vias) if (v.layers.includes(layer) && !same(v.net)) avoid({ k: 'seg', a: v.at, b: v.at, r: v.size / 2 }, gapTo);
  for (const g of view.graphics) if (g.layer === layer && !same(g.net ?? '')) for (const s of drawingShapes(g)) avoid(s, gapTo);
  for (const k of view.zones) if (k.keepout?.pour && k.layers.includes(layer) && k.outline.length > 2) f.loops([k.outline], -1, 0, band);
  for (const o of done) if (o.layer === layer && !same(o.z.net)) f.loops([o.pts], -1, Math.max(gapTo, o.z.clearance + margin), band);

  // Thermal spokes, each kept only if it leads to copper.
  const before = thermals.length ? { at: (p: Pt) => f.at(p) } : null;
  const plans = thermals.map((t) => {
    const reach = (dir: Pt) => {
      let far = 0;
      for (const s of t.shapes) for (const q of s.k === 'seg' ? [s.a, s.b] : s.pts) far = Math.max(far, (q.x - t.pad.at.x) * dir.x + (q.y - t.pad.at.y) * dir.y + s.r);
      return far + t.gap + half + step;
    };
    const spokes = [0, 90, 180, 270].flatMap((a) => {
      const dir = rot({ x: 1, y: 0 }, t.angle + a);
      const len = reach(dir);
      const end = { x: t.pad.at.x + dir.x * len, y: t.pad.at.y + dir.y * len };
      return before!.at(end) >= half ? [{ dir, len }] : [];
    });
    return { ...t, spokes };
  });
  for (const t of plans) {
    const b = t.shapes.map(shapeBox).reduce((m, s) => ({ x0: Math.min(m.x0, s.x0), y0: Math.min(m.y0, s.y0), x1: Math.max(m.x1, s.x1), y1: Math.max(m.y1, s.y1) }));
    f.each(inflate(b, t.gap + band), (i, p) => {
      let d = Math.min(...t.shapes.map((s) => ptShapeDist(p, s))) - t.gap;
      for (const s of t.spokes) {
        const [rx, ry] = [p.x - t.pad.at.x, p.y - t.pad.at.y];
        const along = rx * s.dir.x + ry * s.dir.y;
        const off = Math.abs(rx * s.dir.y - ry * s.dir.x);
        d = Math.max(d, Math.min(t.width / 2 - off, along + t.width / 2));
      }
      if (d < f.v[i]!) f.v[i] = d;
    });
  }

  // Nothing thinner than the minimum: where a disc of that width fits, and all that disc covers.
  const cores = f.contours(half);
  if (!cores.length) return [];
  const g = new Field(f.x0, f.y0, f.w, f.h, step, -1);
  for (let i = 0; i < g.v.length; i++) if (f.v[i]! >= half) g.v[i] = f.v[i]!;
  for (const pts of cores)
    for (let k = 0; k < pts.length; k++) {
      const a = pts[k]!;
      const b = pts[(k + 1) % pts.length]!;
      g.each(growBox(growBox(emptyBox(), a, half + 1.5 * step), b, half + 1.5 * step), (i, p) => {
        if (f.v[i]! >= half) return;
        const d = half - ptSegDist(p, a, b);
        if (d > g.v[i]!) g.v[i] = d;
      });
    }
  for (let i = 0; i < g.v.length; i++) if (f.v[i]! < g.v[i]!) g.v[i] = f.v[i]!;

  const loops = g.contours(0).map((l) => simplifyLoop(l, 0.002)).filter((l) => l.length > 2 && Math.abs(polyArea(l)) > 1e-4);
  if (!loops.length) return [];
  // Which way round is copper: the largest outline is never a hole.
  const areas = loops.map(polyArea);
  const sign = Math.sign(areas.reduce((m, a) => (Math.abs(a) > Math.abs(m) ? a : m), 0));
  const outers = loops.flatMap((pts, i) => (Math.sign(areas[i]!) === sign ? [{ pts, area: Math.abs(areas[i]!), poly: new FastPoly(pts), holes: [] as Array<{ pts: Pt[]; poly: FastPoly }> }] : [])).sort((a, b) => a.area - b.area);
  loops.forEach((pts, i) => {
    if (Math.sign(areas[i]!) === sign) return;
    outers.find((o) => o.area > Math.abs(areas[i]!) && o.poly.contains(pts[0]!))?.holes.push({ pts, poly: new FastPoly(pts) });
  });

  const fillEl = child(z.el, 'fill') ?? [];
  const mode = numAt(child(fillEl, 'island_removal_mode'), 1) ?? 0;
  const least = numAt(child(fillEl, 'island_area_min'), 1) ?? 10;
  const anchors: Pt[] = net
    ? [
        ...view.footprints.flatMap((fp) => fp.pads.filter((p) => same(p.net) && p.layers.includes(layer)).map((p) => p.at)),
        ...view.vias.filter((v) => same(v.net) && v.layers.includes(layer)).map((v) => v.at),
        ...view.tracks.filter((t) => same(t.net) && t.layer === layer).flatMap((t) => t.pts),
      ]
    : [];
  return outers
    .filter((o) => {
      if (!net || mode === 1) return true;
      if (mode === 2 && o.area - o.holes.reduce((s, h) => s + Math.abs(polyArea(h.pts)), 0) >= least) return true;
      return anchors.some((p) => o.poly.contains(p) && !o.holes.some((h) => h.poly.contains(p)));
    })
    .map((o) => joinHoles(o.pts, o.holes.map((h) => h.pts)));
}

/** A copper drawing as shapes. */
export function drawingShapes(g: { kind: string; pts: Pt[]; closed: boolean; width: number; filled: boolean; text?: string; textSize?: number; angle?: number; mirror?: boolean; justify?: string[] }): Shape[] {
  if (g.kind === 'text') return textStrokes(g).flatMap((s) => segments(s, g.width / 2));
  if (g.closed && g.filled) return [{ k: 'poly', pts: g.pts, r: g.width / 2 }];
  return segments(g.closed ? [...g.pts, g.pts[0]!] : g.pts, g.width / 2);
}
const segments = (pts: Pt[], r: number): Shape[] => (pts.length === 1 ? [{ k: 'seg', a: pts[0]!, b: pts[0]!, r }] : pts.slice(1).map((b, i) => ({ k: 'seg', a: pts[i]!, b, r })));

/** Pour every zone: a new board with their copper in it. */
export function fillZones(root: SExpr[], rules: FillRules, view: BoardView = buildBoardView(root)): FillResult {
  const zones = view.zones.filter((z) => !z.keepout);
  const order = zones.map((z, i) => ({ z, i })).sort((a, b) => b.z.priority - a.z.priority || a.i - b.i);
  const done: Array<{ z: BrdZone; layer: string; pts: Pt[] }> = [];
  const changes = new Map<SExpr[], SExpr[] | null>();
  const empty: string[] = [];
  let filled = 0;
  for (const { z } of order) {
    const mine: Array<{ layer: string; pts: Pt[] }> = [];
    for (const layer of z.layers) if (layer.endsWith('.Cu')) for (const pts of fillLayer(view, z, layer, rules, done)) mine.push({ layer, pts });
    for (const m of mine) done.push({ z, ...m });
    if (mine.length) filled++;
    else empty.push(z.name || z.net || 'a zone with no net');
    const el = z.el
      .filter((e) => !(isList(e) && head(e) === 'filled_polygon'))
      .map((e) => (isList(e) && head(e) === 'fill' ? [e[0]!, sym('yes'), ...e.slice(1).filter((x) => !(isAtom(x) && ['yes', 'no'].includes(x.atom)))] : e));
    changes.set(z.el, [...el, ...mine.map((m) => L('filled_polygon', L('layer', m.layer), L('pts', ...m.pts.map((p) => L('xy', r4(p.x), r4(p.y))))))]);
  }
  return { root: replaceEls(root, changes), filled, empty };
}

/** Whether a zone has been poured (atoms of its file). */
export const zoneIsFilled = (z: BrdZone) => z.filled.length > 0 || atomAt(child(z.el, 'fill'), 1) === 'yes';
