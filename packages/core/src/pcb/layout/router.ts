/**
 * The board editor's router.
 *
 * `RouteWorld` holds the obstacles a new track must keep clear of — every pad, track, via and zone
 * fill of another net, the board edge (with its clearance), cutouts and keepout areas — in a grid
 * index per copper layer, and answers "is this shape clear on this layer for this net?".
 *
 * `findRoute` is a walkaround router: an A* search over an 8-direction grid (so tracks run at 0°,
 * 45° and 90°), optionally over several layers with a via between them, from a point to any copper
 * of the target. A grid node is free when a disc of radius √(R² + (s·√2/2)²) is clear, R being half
 * the track width plus the clearance and s the grid step: two free neighbours then guarantee the
 * whole straight or diagonal move between them is clear, so every path it returns keeps the
 * clearance. `tidyRoute` then removes needless corners (string pulling restricted to 45° postures,
 * each candidate checked against the obstacles with exact geometry), and `filletRoute` can round the
 * corners into arcs.
 *
 * `autoroute` routes ratsnest connections one at a time (shortest first), adding each new track to
 * the obstacles, with a second, wider search for the ones that failed. Anything it cannot route is
 * reported, never forced.
 */
import type { BoardView, NewTrack, NewVia } from './board.js';
import type { Connectivity, CopperItem } from './connectivity.js';
import { add, dist, nowMs, GridIndex, inflate, inPoly, pathLength, ptSegDist, shapeBox, shapeDist, sub, type Box, type Pt, type Shape } from './geometry.js';

interface Obstacle {
  net: string;
  shapes: Shape[];
  box: Box;
  key: string;
  kind: CopperItem['kind'] | 'new' | 'edge' | 'keepout';
}

export interface WorldOptions {
  /** Clearance to keep from copper of other nets. */
  clearance: number;
  edgeClearance: number;
  /** Clearance per net (net classes), used for the obstacle's side. */
  netClearance?: (net: string) => number;
  /** Treat zone fills as obstacles (default: no; they are refilled around new tracks). */
  zonesBlock?: boolean;
}

export class RouteWorld {
  readonly layers: string[];
  private idx = new Map<string, GridIndex<Obstacle>>();
  private edges = new GridIndex<Obstacle>(4);
  private holes = new GridIndex<{ at: Pt; r: number; net: string }>(3);
  private outer: Pt[] | null;
  private cutouts: Pt[][];
  private keepTracks = new Map<string, Pt[][]>();
  private keepVias: Pt[][] = [];
  readonly opts: WorldOptions;
  constructor(view: BoardView, conn: Connectivity, opts: WorldOptions) {
    this.opts = opts;
    this.layers = view.copper;
    for (const it of conn.items) {
      if (it.kind === 'zone' && !opts.zonesBlock) continue;
      this.addObstacle({ net: it.net, shapes: it.shapes, box: it.box, key: it.key, kind: it.kind }, it.layers);
    }
    this.outer = view.outline.loops[0] ?? null;
    this.cutouts = view.outline.loops.slice(1);
    for (const loop of [...view.outline.loops, ...view.outline.open])
      for (let i = 0; i + 1 < loop.length + (view.outline.loops.includes(loop) ? 1 : 0); i++) {
        const a = loop[i]!;
        const b = loop[(i + 1) % loop.length]!;
        const s: Shape = { k: 'seg', a, b, r: 0 };
        this.edges.add({ net: '', shapes: [s], box: shapeBox(s), key: 'edge', kind: 'edge' }, shapeBox(s));
      }
    for (const f of view.footprints) for (const p of f.pads) if (p.drill) this.holes.add({ at: p.at, r: Math.max(p.drill.w, p.drill.h) / 2, net: p.net }, inflate({ x0: p.at.x, y0: p.at.y, x1: p.at.x, y1: p.at.y }, Math.max(p.drill.w, p.drill.h) / 2));
    for (const v of view.vias) this.holes.add({ at: v.at, r: v.drill / 2, net: v.net }, inflate({ x0: v.at.x, y0: v.at.y, x1: v.at.x, y1: v.at.y }, v.drill / 2));
    for (const z of view.zones) {
      if (!z.keepout) continue;
      for (const l of z.layers) if (z.keepout.tracks) this.keepTracks.set(l, [...(this.keepTracks.get(l) ?? []), z.outline]);
      if (z.keepout.vias) this.keepVias.push(z.outline);
    }
  }
  private addObstacle(o: Obstacle, layers: string[]) {
    for (const l of layers) {
      let g = this.idx.get(l);
      if (!g) this.idx.set(l, (g = new GridIndex<Obstacle>(2)));
      g.add(o, o.box);
    }
  }
  /** New copper (a routed track or via) becomes an obstacle for other nets. */
  addTrack(layer: string, pts: Pt[], width: number, net: string) {
    for (let i = 0; i + 1 < pts.length; i++) {
      const s: Shape = { k: 'seg', a: pts[i]!, b: pts[i + 1]!, r: width / 2 };
      this.addObstacle({ net, shapes: [s], box: shapeBox(s), key: 'new', kind: 'new' }, [layer]);
    }
  }
  addVia(at: Pt, size: number, drill: number, net: string, layers = this.layers) {
    const s: Shape = { k: 'seg', a: at, b: at, r: size / 2 };
    this.addObstacle({ net, shapes: [s], box: shapeBox(s), key: 'new', kind: 'new' }, layers);
    this.holes.add({ at, r: drill / 2, net }, inflate(shapeBox(s), 0));
  }
  private clearOf(net: string) {
    return this.opts.netClearance ? Math.max(this.opts.clearance, this.opts.netClearance(net)) : this.opts.clearance;
  }
  inside(p: Pt): boolean {
    if (this.outer && !inPoly(p, this.outer)) return false;
    return !this.cutouts.some((c) => inPoly(p, c));
  }
  /** What a shape on a layer, for a net, comes too close to (empty: it is clear). Stops at the first unless `all`. */
  conflicts(layer: string, s: Shape, net: string, clearance: number, all = false): Obstacle[] {
    const out: Obstacle[] = [];
    const box = shapeBox(s);
    const g = this.idx.get(layer);
    if (g)
      for (const o of g.near(inflate(box, clearance + 0.5))) {
        if (net && o.net === net) continue;
        const c = Math.max(clearance, o.net ? this.clearOf(o.net) : clearance);
        let hit = false;
        for (const t of o.shapes) if (shapeDist(s, t) < c - 1e-6) hit = true;
        if (hit) {
          out.push(o);
          if (!all) return out;
        }
      }
    for (const o of this.edges.near(inflate(box, this.opts.edgeClearance))) {
      if (shapeDist(s, o.shapes[0]!) < this.opts.edgeClearance - 1e-6) {
        out.push(o);
        if (!all) return out;
      }
    }
    for (const k of this.keepTracks.get(layer) ?? []) {
      if (shapeDist(s, { k: 'poly', pts: k, r: 0 }) <= 0) {
        out.push({ net: '', shapes: [], box, key: 'keepout', kind: 'keepout' });
        if (!all) return out;
      }
    }
    return out;
  }
  clear(layer: string, s: Shape, net: string, clearance: number): boolean {
    if (s.k === 'seg' && (!this.inside(s.a) || !this.inside(s.b))) return false;
    return this.conflicts(layer, s, net, clearance).length === 0;
  }
  /** Can a through via of this size go here? */
  viaClear(at: Pt, size: number, drill: number, net: string, clearance: number, holeGap = 0.25): boolean {
    if (!this.inside(at)) return false;
    if (this.keepVias.some((k) => inPoly(at, k))) return false;
    const s: Shape = { k: 'seg', a: at, b: at, r: size / 2 };
    for (const l of this.layers) if (this.conflicts(l, s, net, clearance).length) return false;
    for (const h of this.holes.near(inflate({ x0: at.x, y0: at.y, x1: at.x, y1: at.y }, drill / 2 + holeGap + 1))) if (dist(h.at, at) - h.r - drill / 2 < holeGap) return false;
    return true;
  }
  /** Copper of a net on a layer near a point (to end a route on). */
  sameNetAt(layer: string, p: Pt, net: string, r: number): boolean {
    const g = this.idx.get(layer);
    if (!g || !net) return false;
    const disc: Shape = { k: 'seg', a: p, b: p, r };
    return g.near(inflate({ x0: p.x, y0: p.y, x1: p.x, y1: p.y }, r)).some((o) => o.net === net && o.shapes.some((t) => shapeDist(disc, t) <= 1e-6));
  }
}

// ───────────────────────── the search

export interface RouteRequest {
  from: Pt;
  to: Pt;
  /** Layers the route may start on (a through-hole pad: all of them). */
  fromLayers: string[];
  /** Layers it may use; more than one allows vias. */
  layers: string[];
  net: string;
  width: number;
  clearance: number;
  via?: { size: number; drill: number };
  /** A via costs as much as this length of track (mm). */
  viaCost?: number;
  /** Copper the route may finish on (the target island); without it, the route must reach `to`. */
  targets?: CopperItem[];
  /** Search area: the box around from and to, grown by this (mm). */
  margin?: number;
  /** Give up after this many milliseconds. */
  deadlineMs?: number;
  step?: number;
}
export interface RouteResult {
  /** The route's corners, each with its layer; a via wherever the layer changes. */
  pts: Array<{ p: Pt; layer: string }>;
  vias: Pt[];
  length: number;
}

class Heap {
  private k: number[] = [];
  private v: number[] = [];
  get size() {
    return this.k.length;
  }
  push(key: number, val: number) {
    const k = this.k;
    const v = this.v;
    let i = k.length;
    k.push(key);
    v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p]! <= key) break;
      k[i] = k[p]!;
      v[i] = v[p]!;
      i = p;
    }
    k[i] = key;
    v[i] = val;
  }
  pop(): number {
    const k = this.k;
    const v = this.v;
    const top = v[0]!;
    const lk = k.pop()!;
    const lv = v.pop()!;
    if (k.length) {
      let i = 0;
      const n = k.length;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && k[c + 1]! < k[c]!) c++;
        if (k[c]! >= lk) break;
        k[i] = k[c]!;
        v[i] = v[c]!;
        i = c;
      }
      k[i] = lk;
      v[i] = lv;
    }
    return top;
  }
}

const DIRS: Array<[number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

export function findRoute(world: RouteWorld, req: RouteRequest): RouteResult | null {
  const now = () => (nowMs());
  const t0 = now();
  const deadline = t0 + (req.deadlineMs ?? 2000);
  const R = req.width / 2 + req.clearance;
  const s = req.step ?? Math.max(0.05, Math.min(0.4, R / 2));
  const Rn = Math.sqrt(R * R + (s * s) / 2);
  const margin = req.margin ?? 3;
  const layers = req.layers.filter((l) => world.layers.includes(l));
  if (!layers.length) return null;
  const nl = layers.length;
  const box = inflate({ x0: Math.min(req.from.x, req.to.x), y0: Math.min(req.from.y, req.to.y), x1: Math.max(req.from.x, req.to.x), y1: Math.max(req.from.y, req.to.y) }, margin);
  // Grid anchored on the start point, so the route starts exactly there.
  const ox = req.from.x - Math.ceil((req.from.x - box.x0) / s) * s;
  const oy = req.from.y - Math.ceil((req.from.y - box.y0) / s) * s;
  const nx = Math.ceil((box.x1 - ox) / s) + 1;
  const ny = Math.ceil((box.y1 - oy) / s) + 1;
  if (nx * ny * nl > 4_000_000) return null;
  const N = nx * ny * nl;
  const g = new Float64Array(N).fill(Infinity);
  const parent = new Int32Array(N).fill(-1);
  const state = new Uint8Array(N); // 0 unknown, 1 free, 2 blocked, 3 closed
  const viaOk = new Uint8Array(nx * ny); // 0 unknown, 1 ok, 2 no
  const ptOf = (ix: number, iy: number): Pt => ({ x: ox + ix * s, y: oy + iy * s });
  const idOf = (ix: number, iy: number, li: number) => (li * ny + iy) * nx + ix;
  const via = req.via;
  const viaCost = req.viaCost ?? 3;
  const free = (ix: number, iy: number, li: number): boolean => {
    const id = idOf(ix, iy, li);
    const st = state[id]!;
    if (st === 1 || st === 3) return true;
    if (st === 2) return false;
    const p = ptOf(ix, iy);
    const ok = world.inside(p) && world.conflicts(layers[li]!, { k: 'seg', a: p, b: p, r: Rn - req.clearance }, req.net, req.clearance).length === 0;
    state[id] = ok ? 1 : 2;
    return ok;
  };
  const targetsBy = new Map<string, CopperItem[]>();
  for (const t of req.targets ?? []) for (const l of t.layers) targetsBy.set(l, [...(targetsBy.get(l) ?? []), t]);
  const atGoal = (p: Pt, li: number): boolean => {
    if (dist(p, req.to) < s * 0.75) return true;
    const ts = targetsBy.get(layers[li]!);
    if (!ts) return false;
    const disc: Shape = { k: 'seg', a: p, b: p, r: req.width / 2 };
    return ts.some((t) => t.shapes.some((sh) => shapeDist(disc, sh) <= -Math.min(0.05, req.width / 4)));
  };
  const h = (ix: number, iy: number) => {
    const dx = Math.abs(ox + ix * s - req.to.x);
    const dy = Math.abs(oy + iy * s - req.to.y);
    return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
  };
  const open = new Heap();
  const sx = Math.round((req.from.x - ox) / s);
  const sy = Math.round((req.from.y - oy) / s);
  for (const l of req.fromLayers) {
    const li = layers.indexOf(l);
    if (li < 0) continue;
    const id = idOf(sx, sy, li);
    g[id] = 0;
    state[id] = 1; // the start is in its own pad: always allowed
    open.push(h(sx, sy), id);
  }
  let goal = -1;
  let iter = 0;
  while (open.size) {
    const id = open.pop();
    if (state[id] === 3) continue;
    state[id] = 3;
    const li = Math.floor(id / (nx * ny));
    const rem = id - li * nx * ny;
    const iy = Math.floor(rem / nx);
    const ix = rem - iy * nx;
    const p = ptOf(ix, iy);
    if (atGoal(p, li)) {
      goal = id;
      break;
    }
    if ((++iter & 255) === 0 && now() > deadline) return null;
    const gi = g[id]!;
    const par = parent[id]!;
    let pdx = 0;
    let pdy = 0;
    if (par >= 0) {
      const pl = Math.floor(par / (nx * ny));
      const pr = par - pl * nx * ny;
      const py = Math.floor(pr / nx);
      pdx = ix - (pr - py * nx);
      pdy = iy - py;
    }
    for (const [dx, dy] of DIRS) {
      const jx = ix + dx;
      const jy = iy + dy;
      if (jx < 0 || jy < 0 || jx >= nx || jy >= ny) continue;
      const jd = idOf(jx, jy, li);
      if (state[jd] === 3 || !free(jx, jy, li)) continue;
      const step = dx && dy ? s * Math.SQRT2 : s;
      const turn = (pdx || pdy) && (pdx !== dx || pdy !== dy) ? s * 0.3 : 0;
      const ng = gi + step + turn;
      if (ng < g[jd]!) {
        g[jd] = ng;
        parent[jd] = id;
        open.push(ng + h(jx, jy), jd);
      }
    }
    if (via && nl > 1) {
      const cell = iy * nx + ix;
      if (viaOk[cell] === 0) viaOk[cell] = world.viaClear(p, via.size, via.drill, req.net, req.clearance) ? 1 : 2;
      if (viaOk[cell] === 1)
        for (let lj = 0; lj < nl; lj++) {
          if (lj === li) continue;
          const jd = idOf(ix, iy, lj);
          if (state[jd] === 3) continue;
          state[jd] = 1;
          const ng = gi + viaCost;
          if (ng < g[jd]!) {
            g[jd] = ng;
            parent[jd] = id;
            open.push(ng + h(ix, iy), jd);
          }
        }
    }
  }
  if (goal < 0) return null;
  const chain: Array<{ p: Pt; layer: string }> = [];
  for (let id = goal; id >= 0; id = parent[id]!) {
    const li = Math.floor(id / (nx * ny));
    const rem = id - li * nx * ny;
    const iy = Math.floor(rem / nx);
    chain.push({ p: ptOf(rem - iy * nx, iy), layer: layers[li]! });
  }
  chain.reverse();
  chain[0] = { p: req.from, layer: chain[0]!.layer };
  // Finish exactly on the target point when that is clear.
  const last = chain[chain.length - 1]!;
  if (dist(last.p, req.to) > 1e-6 && world.clear(last.layer, { k: 'seg', a: last.p, b: req.to, r: req.width / 2 }, req.net, req.clearance) && reqEndsOn(req, last.layer)) chain.push({ p: req.to, layer: last.layer });
  return finish(chain);
}
function reqEndsOn(req: RouteRequest, layer: string): boolean {
  if (!req.targets?.length) return true;
  return req.targets.some((t) => t.layers.includes(layer) && t.anchors.some((a) => dist(a, req.to) < 1e-6));
}
function finish(chain: Array<{ p: Pt; layer: string }>): RouteResult {
  const pts: Array<{ p: Pt; layer: string }> = [];
  const vias: Pt[] = [];
  for (const c of chain) {
    const prev = pts[pts.length - 1];
    if (prev && prev.layer !== c.layer) vias.push(prev.p);
    if (prev && dist(prev.p, c.p) < 1e-9 && prev.layer === c.layer) continue;
    pts.push(c);
  }
  return { pts: simplify(pts), vias, length: pathLength(pts.map((x) => x.p)) };
}
/** Drop points where the route runs straight on (same layer, same direction). */
function simplify(pts: Array<{ p: Pt; layer: string }>): Array<{ p: Pt; layer: string }> {
  const out: Array<{ p: Pt; layer: string }> = [];
  for (const c of pts) {
    if (out.length >= 2) {
      const a = out[out.length - 2]!;
      const b = out[out.length - 1]!;
      if (a.layer === b.layer && b.layer === c.layer) {
        const cr = (b.p.x - a.p.x) * (c.p.y - b.p.y) - (b.p.y - a.p.y) * (c.p.x - b.p.x);
        const dot = (b.p.x - a.p.x) * (c.p.x - b.p.x) + (b.p.y - a.p.y) * (c.p.y - b.p.y);
        if (Math.abs(cr) < 1e-9 && dot >= 0) {
          out[out.length - 1] = c;
          continue;
        }
      }
    }
    out.push(c);
  }
  return out;
}

/** Split a route into one polyline per layer run. */
export function routeRuns(r: RouteResult): Array<{ layer: string; pts: Pt[] }> {
  const runs: Array<{ layer: string; pts: Pt[] }> = [];
  for (const c of r.pts) {
    const run = runs[runs.length - 1];
    if (run && run.layer === c.layer) run.pts.push(c.p);
    else runs.push({ layer: c.layer, pts: [c.p] });
  }
  return runs.filter((x) => x.pts.length >= 2);
}

// ───────────────────────── postures and tidying

const sgn = (v: number) => (Math.abs(v) < 1e-9 ? 0 : v > 0 ? 1 : -1);
/** A 45° posture from a to b: diagonal then straight (or the other way). */
export function posture45(a: Pt, b: Pt, diagonalFirst: boolean): Pt[] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.min(Math.abs(dx), Math.abs(dy));
  if (d < 1e-9 || Math.abs(Math.abs(dx) - Math.abs(dy)) < 1e-9) return [a, b];
  const diag = { x: sgn(dx) * d, y: sgn(dy) * d };
  return diagonalFirst ? [a, add(a, diag), b] : [a, sub(b, diag), b];
}
/** A 90° posture: horizontal then vertical (or the other way). */
export function posture90(a: Pt, b: Pt, horizontalFirst: boolean): Pt[] {
  if (Math.abs(a.x - b.x) < 1e-9 || Math.abs(a.y - b.y) < 1e-9) return [a, b];
  return horizontalFirst ? [a, { x: b.x, y: a.y }, b] : [a, { x: a.x, y: b.y }, b];
}
const is45 = (a: Pt, b: Pt) => {
  const dx = Math.abs(b.x - a.x);
  const dy = Math.abs(b.y - a.y);
  return dx < 1e-6 || dy < 1e-6 || Math.abs(dx - dy) < 1e-6;
};
export function polylineClear(world: RouteWorld, layer: string, pts: Pt[], net: string, width: number, clearance: number): boolean {
  for (let i = 0; i + 1 < pts.length; i++) if (!world.clear(layer, { k: 'seg', a: pts[i]!, b: pts[i + 1]!, r: width / 2 }, net, clearance)) return false;
  return true;
}
/**
 * Fewer corners: from each corner, jump to the farthest later corner reachable by a straight 0/45/90°
 * line or a two-segment 45° posture that is clear of obstacles (any angle when `anyAngle`).
 */
export function tidyRoute(world: RouteWorld, layer: string, pts: Pt[], net: string, width: number, clearance: number, anyAngle = false): Pt[] {
  if (pts.length <= 2) return pts;
  const out: Pt[] = [pts[0]!];
  let i = 0;
  while (i < pts.length - 1) {
    let best: Pt[] | null = null;
    let bestJ = i + 1;
    for (let j = pts.length - 1; j > i; j--) {
      const a = pts[i]!;
      const b = pts[j]!;
      const options: Pt[][] = anyAngle || is45(a, b) ? [[a, b]] : [];
      if (!anyAngle) options.push(posture45(a, b, true), posture45(a, b, false));
      for (const o of options)
        if (j === i + 1 && o.length === 2 ? true : polylineClear(world, layer, o, net, width, clearance)) {
          best = o;
          break;
        }
      if (best) {
        bestJ = j;
        break;
      }
    }
    if (!best) best = [pts[i]!, pts[i + 1]!];
    out.push(...best.slice(1));
    i = bestJ;
  }
  return simplify(out.map((p) => ({ p, layer }))).map((x) => x.p);
}

/**
 * Round each corner into an arc of the given radius (smaller where the segments are short). Returns
 * the new points and, for each arc, the index of its start point and its mid point. A corner whose
 * arc would not be clear stays sharp.
 */
export function filletRoute(world: RouteWorld | null, layer: string, pts: Pt[], radius: number, net: string, width: number, clearance: number): { pts: Pt[]; arcs: Map<number, Pt> } {
  const out: Pt[] = [pts[0]!];
  const arcs = new Map<number, Pt>();
  for (let i = 1; i + 1 < pts.length; i++) {
    const p0 = out[out.length - 1]!;
    const p = pts[i]!;
    const p2 = pts[i + 1]!;
    const l1 = dist(p0, p);
    const l2 = dist(p, p2);
    const u1 = { x: (p.x - p0.x) / l1, y: (p.y - p0.y) / l1 };
    const u2 = { x: (p2.x - p.x) / l2, y: (p2.y - p.y) / l2 };
    const cosT = u1.x * u2.x + u1.y * u2.y;
    const theta = Math.acos(Math.max(-1, Math.min(1, cosT)));
    if (theta < 1e-3 || theta > Math.PI - 1e-3) {
      out.push(p);
      continue;
    }
    const tanHalf = Math.tan(theta / 2);
    const t = Math.min(radius * tanHalf, l1 / 2, l2 / 2);
    const r = t / tanHalf;
    const A = { x: p.x - u1.x * t, y: p.y - u1.y * t };
    const B = { x: p.x + u2.x * t, y: p.y + u2.y * t };
    let n = { x: -u1.y, y: u1.x };
    if (n.x * u2.x + n.y * u2.y < 0) n = { x: -n.x, y: -n.y };
    const C = { x: A.x + n.x * r, y: A.y + n.y * r };
    const pc = { x: p.x - C.x, y: p.y - C.y };
    const lc = Math.hypot(pc.x, pc.y);
    const M = { x: C.x + (pc.x / lc) * r, y: C.y + (pc.y / lc) * r };
    const arcOk = !world || polylineClear(world, layer, [A, M, B], net, width, clearance);
    if (!arcOk || t < 0.01) {
      out.push(p);
      continue;
    }
    out.push(A);
    arcs.set(out.length - 1, M);
    out.push(B);
  }
  out.push(pts[pts.length - 1]!);
  return { pts: out, arcs };
}

// ───────────────────────── length tuning

/**
 * A serpentine (meander) in place of the straight segment a–b, adding about `extra` mm of length:
 * loops of the given amplitude, spaced `gap` apart, on one side or alternating. Null when no
 * meander that fits is clear of other copper.
 */
export function meander(world: RouteWorld | null, layer: string, a: Pt, b: Pt, extra: number, amplitude: number, gap: number, net: string, width: number, clearance: number): Pt[] | null {
  const L0 = dist(a, b);
  if (L0 < 1e-6 || extra <= 0) return null;
  const u = { x: (b.x - a.x) / L0, y: (b.y - a.y) / L0 };
  const n = { x: -u.y, y: u.x };
  const pitch = gap + width;
  for (const side of [1, -1]) {
    // Each loop goes out and back by `amp`: 2·amp extra per loop.
    let amp = Math.min(amplitude, extra / 2);
    let loops = Math.ceil(extra / (2 * amp));
    amp = extra / (2 * loops);
    const need = loops * 2 * pitch + 2 * pitch;
    if (need > L0) {
      loops = Math.floor((L0 - 2 * pitch) / (2 * pitch));
      if (loops < 1) continue;
      amp = extra / (2 * loops);
      if (amp > amplitude * 3) continue;
    }
    const start = (L0 - loops * 2 * pitch) / 2;
    const at = (t: number, off: number): Pt => ({ x: a.x + u.x * t + n.x * off * side, y: a.y + u.y * t + n.y * off * side });
    const pts: Pt[] = [a];
    for (let k = 0; k < loops; k++) {
      const t = start + k * 2 * pitch;
      pts.push(at(t, 0), at(t, amp), at(t + pitch, amp), at(t + pitch, 0));
      if (k < loops - 1) pts.push(at(t + 2 * pitch, 0));
    }
    pts.push(b);
    const clean = simplify(pts.map((p) => ({ p, layer }))).map((x) => x.p);
    if (!world || polylineClear(world, layer, clean, net, width, clearance)) return clean;
  }
  return null;
}

// ───────────────────────── the autorouter

export interface AutorouteSettings {
  nets?: string[];
  /** Nets left alone (a ground pour). */
  skip?: Set<string>;
  layers: string[];
  width: (net: string) => number;
  clearance: number;
  edgeClearance: number;
  netClearance?: (net: string) => number;
  via: { size: number; drill: number };
  viaCost?: number;
  /** Per connection, first pass (ms). */
  deadlineMs?: number;
  onProgress?: (done: number, total: number, net: string) => void;
  /** Yield to the page between connections. */
  pause?: () => Promise<void>;
  shouldStop?: () => boolean;
}
export interface AutorouteOutcome {
  tracks: NewTrack[];
  vias: NewVia[];
  routed: number;
  failed: Array<{ net: string; a: Pt; b: Pt }>;
  total: number;
  lengthMm: number;
}

/** The copper of the island holding an anchor point of a net. */
function islandAt(conn: Connectivity, p: Pt, net: string): CopperItem[] {
  let island = -1;
  for (const g of conn.index.values()) {
    for (const it of g.near({ x0: p.x - 0.01, y0: p.y - 0.01, x1: p.x + 0.01, y1: p.y + 0.01 })) {
      if (it.net === net && it.anchors.some((a) => dist(a, p) < 1e-6)) {
        island = conn.island[it.id]!;
        break;
      }
    }
    if (island >= 0) break;
  }
  if (island < 0) return [];
  return conn.items.filter((it) => conn.island[it.id] === island && it.kind !== 'zone');
}

export async function autoroute(view: BoardView, conn: Connectivity, set: AutorouteSettings): Promise<AutorouteOutcome> {
  const world = new RouteWorld(view, conn, { clearance: set.clearance, edgeClearance: set.edgeClearance, ...(set.netClearance ? { netClearance: set.netClearance } : {}) });
  const wanted = set.nets?.length ? new Set(set.nets) : null;
  const lines = conn.ratsnest.filter((l) => (!wanted || wanted.has(l.net)) && !set.skip?.has(l.net)).sort((a, b) => dist(a.a, a.b) - dist(b.a, b.b));
  const tracks: NewTrack[] = [];
  const vias: NewVia[] = [];
  const failed: Array<{ net: string; a: Pt; b: Pt; tries: number }> = [];
  let routed = 0;
  let done = 0;
  const attempt = (l: { net: string; a: Pt; b: Pt }, margin: number, deadline: number): boolean => {
    const from = islandAt(conn, l.a, l.net);
    const to = islandAt(conn, l.b, l.net);
    const fromItem = from.find((it) => it.anchors.some((p) => dist(p, l.a) < 1e-6));
    const width = set.width(l.net);
    const clearance = Math.max(set.clearance, set.netClearance?.(l.net) ?? 0);
    const res = findRoute(world, {
      from: l.a,
      to: l.b,
      fromLayers: (fromItem?.layers ?? set.layers).filter((x) => set.layers.includes(x)),
      layers: set.layers,
      net: l.net,
      width,
      clearance,
      via: set.via,
      viaCost: set.viaCost ?? 4,
      targets: to,
      margin,
      deadlineMs: deadline,
    });
    if (!res) return false;
    for (const run of routeRuns(res)) {
      const tidy = tidyRoute(world, run.layer, run.pts, l.net, width, clearance);
      tracks.push({ pts: tidy, width, layer: run.layer, net: l.net });
      world.addTrack(run.layer, tidy, width, l.net);
    }
    for (const v of res.vias) {
      vias.push({ at: v, size: set.via.size, drill: set.via.drill, net: l.net });
      world.addVia(v, set.via.size, set.via.drill, l.net);
    }
    return true;
  };
  for (const l of lines) {
    if (set.shouldStop?.()) break;
    set.onProgress?.(done, lines.length, l.net);
    if (attempt(l, 4, set.deadlineMs ?? 1500)) routed++;
    else failed.push({ ...l, tries: 1 });
    done++;
    if (set.pause) await set.pause();
  }
  // Second pass: a search over the whole board for what failed.
  const still: Array<{ net: string; a: Pt; b: Pt }> = [];
  for (const l of failed) {
    if (set.shouldStop?.()) {
      still.push(l);
      continue;
    }
    set.onProgress?.(done, lines.length, l.net);
    if (attempt(l, 200, (set.deadlineMs ?? 1500) * 4)) routed++;
    else still.push({ net: l.net, a: l.a, b: l.b });
    if (set.pause) await set.pause();
  }
  const lengthMm = tracks.reduce((s, t) => s + pathLength(t.pts), 0);
  return { tracks, vias, routed, failed: still, total: lines.length, lengthMm };
}

/** Distance from p to a polyline. */
export function ptPathDist(p: Pt, pts: Pt[]): number {
  let d = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) d = Math.min(d, ptSegDist(p, pts[i]!, pts[i + 1]!));
  return d;
}
