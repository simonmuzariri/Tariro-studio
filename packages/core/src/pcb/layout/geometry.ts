/**
 * Plane geometry for the board editor: the shapes copper is made of, exact distances between them,
 * and a grid index for finding what is near a point quickly.
 *
 * Every piece of copper is one of two shapes:
 *  - a capsule: the set of points within `r` of the segment a–b (a round-ended track, a via or round
 *    pad when a = b, an oval pad);
 *  - a rounded polygon: the set of points within `r` of a polygon (a rectangular pad when r = 0, a
 *    rounded-rectangle pad, a zone's filled area).
 *
 * Distances are edge to edge: 0 or less means the shapes touch or overlap. Units are millimetres in
 * the board's coordinates (x right, y down).
 */

export interface Pt {
  x: number;
  y: number;
}
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export type Shape = { k: 'seg'; a: Pt; b: Pt; r: number } | { k: 'poly'; pts: Pt[]; r: number };

export const EPS = 1e-6;
/** Milliseconds, for time limits (the page's clock where there is one). */
export const nowMs = (): number => (globalThis as { performance?: { now(): number } }).performance?.now() ?? Date.now();
export const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
export const add = (a: Pt, b: Pt): Pt => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
export const r4 = (v: number) => Math.round(v * 10_000) / 10_000;
export const rpt = (p: Pt): Pt => ({ x: r4(p.x), y: r4(p.y) });

/** KiCad's rotation: degrees, counter-clockwise as seen on screen (y grows down). */
export function rot(p: Pt, deg: number): Pt {
  if (!deg) return { x: p.x, y: p.y };
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return { x: p.x * c + p.y * s, y: -p.x * s + p.y * c };
}
export const rotAbout = (p: Pt, c: Pt, deg: number): Pt => add(c, rot(sub(p, c), deg));
export const normDeg = (d: number) => {
  let a = ((d % 360) + 360) % 360;
  if (a > 180) a -= 360;
  return r4(a === -180 ? 180 : a);
};

// ───────────────────────── boxes

export const emptyBox = (): Box => ({ x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
export function growBox(b: Box, p: Pt, pad = 0): Box {
  b.x0 = Math.min(b.x0, p.x - pad);
  b.y0 = Math.min(b.y0, p.y - pad);
  b.x1 = Math.max(b.x1, p.x + pad);
  b.y1 = Math.max(b.y1, p.y + pad);
  return b;
}
export const unionBox = (a: Box, b: Box): Box => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });
export const boxesTouch = (a: Box, b: Box, m = 0) => a.x0 - m <= b.x1 && b.x0 - m <= a.x1 && a.y0 - m <= b.y1 && b.y0 - m <= a.y1;
export const inflate = (b: Box, m: number): Box => ({ x0: b.x0 - m, y0: b.y0 - m, x1: b.x1 + m, y1: b.y1 + m });
export const boxOk = (b: Box) => Number.isFinite(b.x0) && Number.isFinite(b.y1);

export function shapeBox(s: Shape): Box {
  const b = emptyBox();
  if (s.k === 'seg') {
    growBox(b, s.a, s.r);
    growBox(b, s.b, s.r);
  } else for (const p of s.pts) growBox(b, p, s.r);
  return b;
}

// ───────────────────────── distances

/** Distance from p to the segment a–b. */
export function ptSegDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 < 1e-18 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
/** The closest point to p on a–b. */
export function closestOnSeg(p: Pt, a: Pt, b: Pt): Pt {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 < 1e-18 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return { x: a.x + t * dx, y: a.y + t * dy };
}
const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
/** Whether segments a–b and c–d cross or touch. */
export function segsIntersect(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  const on = (p: Pt, q: Pt, r: Pt) => Math.min(p.x, q.x) - 1e-12 <= r.x && r.x <= Math.max(p.x, q.x) + 1e-12 && Math.min(p.y, q.y) - 1e-12 <= r.y && r.y <= Math.max(p.y, q.y) + 1e-12;
  if (Math.abs(d1) < 1e-12 && on(c, d, a)) return true;
  if (Math.abs(d2) < 1e-12 && on(c, d, b)) return true;
  if (Math.abs(d3) < 1e-12 && on(a, b, c)) return true;
  if (Math.abs(d4) < 1e-12 && on(a, b, d)) return true;
  return false;
}
/** Distance between segments a–b and c–d (0 when they cross). */
export function segSegDist(a: Pt, b: Pt, c: Pt, d: Pt): number {
  if (segsIntersect(a, b, c, d)) return 0;
  return Math.min(ptSegDist(a, c, d), ptSegDist(b, c, d), ptSegDist(c, a, b), ptSegDist(d, a, b));
}
/** Even–odd point in polygon (also right for KiCad's "fractured" polygons, whose holes join the outline by a slit). */
export function inPoly(p: Pt, pts: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i]!;
    const b = pts[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
/** Distance from p to a polygon's outline. */
export function ptPolyEdgeDist(p: Pt, pts: Pt[]): number {
  let d = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) d = Math.min(d, ptSegDist(p, pts[j]!, pts[i]!));
  return d;
}
function segPolyDist(a: Pt, b: Pt, pts: Pt[]): number {
  if (pts.length && (inPoly(a, pts) || inPoly(b, pts))) return 0;
  let d = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    d = Math.min(d, segSegDist(a, b, pts[j]!, pts[i]!));
    if (d === 0) return 0;
  }
  return d;
}
function polyPolyDist(p: Pt[], q: Pt[]): number {
  if (p.length && q.length && (inPoly(p[0]!, q) || inPoly(q[0]!, p))) return 0;
  let d = Infinity;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    d = Math.min(d, segPolyEdgeOnly(p[j]!, p[i]!, q));
    if (d === 0) return 0;
  }
  return d;
}
function segPolyEdgeOnly(a: Pt, b: Pt, pts: Pt[]): number {
  let d = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) d = Math.min(d, segSegDist(a, b, pts[j]!, pts[i]!));
  return d;
}

/** Edge-to-edge distance between two shapes (≤ 0: touching or overlapping). */
export function shapeDist(s: Shape, t: Shape): number {
  if (s.k === 'seg' && t.k === 'seg') return segSegDist(s.a, s.b, t.a, t.b) - s.r - t.r;
  if (s.k === 'seg' && t.k === 'poly') return segPolyDist(s.a, s.b, t.pts) - s.r - t.r;
  if (s.k === 'poly' && t.k === 'seg') return segPolyDist(t.a, t.b, s.pts) - s.r - t.r;
  return polyPolyDist((s as { pts: Pt[] }).pts, (t as { pts: Pt[] }).pts) - s.r - t.r;
}
/** Distance from a point to a shape's edge (≤ 0 inside). */
export function ptShapeDist(p: Pt, s: Shape): number {
  if (s.k === 'seg') return ptSegDist(p, s.a, s.b) - s.r;
  if (inPoly(p, s.pts)) return -s.r;
  return ptPolyEdgeDist(p, s.pts) - s.r;
}

export function polyArea(pts: Pt[]): number {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j]!.x + pts[i]!.x) * (pts[j]!.y - pts[i]!.y);
  return a / 2;
}

// ───────────────────────── arcs and circles

/** The circle through three points, or undefined when they are in a line. */
export function circleThrough(a: Pt, b: Pt, c: Pt): { c: Pt; r: number } | undefined {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-12) return undefined;
  const a2 = a.x * a.x + a.y * a.y;
  const b2 = b.x * b.x + b.y * b.y;
  const c2 = c.x * c.x + c.y * c.y;
  const cx = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d;
  const cy = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
  return { c: { x: cx, y: cy }, r: Math.hypot(a.x - cx, a.y - cy) };
}
/** Points along the arc start → mid → end, no more than `maxErr` from the true curve. */
export function arcPoints(start: Pt, mid: Pt, end: Pt, maxErr = 0.005): Pt[] {
  const circ = circleThrough(start, mid, end);
  if (!circ) return [start, end];
  const { c, r } = circ;
  const ang = (p: Pt) => Math.atan2(p.y - c.y, p.x - c.x);
  const a0 = ang(start);
  const am = ang(mid);
  const ae = ang(end);
  // Which way round: the way that passes the mid point.
  const norm = (v: number) => ((v % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const ccw = norm(am - a0) < norm(ae - a0);
  let sweep = ccw ? norm(ae - a0) : -norm(a0 - ae);
  if (Math.abs(sweep) < 1e-9) sweep = 2 * Math.PI;
  const a1 = a0;
  const step = r > maxErr ? 2 * Math.acos(Math.max(-1, 1 - maxErr / r)) : Math.PI / 4;
  const n = Math.max(2, Math.min(256, Math.ceil(Math.abs(sweep) / Math.max(step, 1e-3))));
  const out: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const t = a1 + (sweep * i) / n;
    out.push({ x: c.x + r * Math.cos(t), y: c.y + r * Math.sin(t) });
  }
  out[0] = start;
  out[out.length - 1] = end;
  return out;
}
export function circlePoints(c: Pt, r: number, maxErr = 0.005): Pt[] {
  const step = r > maxErr ? 2 * Math.acos(Math.max(-1, 1 - maxErr / r)) : Math.PI / 4;
  const n = Math.max(8, Math.min(256, Math.ceil((2 * Math.PI) / step)));
  return Array.from({ length: n }, (_, i) => ({ x: c.x + r * Math.cos((2 * Math.PI * i) / n), y: c.y + r * Math.sin((2 * Math.PI * i) / n) }));
}
/** Length of a polyline. */
export const pathLength = (pts: Pt[]) => pts.reduce((s, p, i) => (i ? s + dist(pts[i - 1]!, p) : 0), 0);

// ───────────────────────── a grid index

/**
 * Items bucketed by the grid cells their boxes cover. `near(box)` returns every item whose box
 * touches the box (each once), in insertion order.
 */
export class GridIndex<T> {
  private cells = new Map<number, number[]>();
  private items: Array<{ v: T; b: Box }> = [];
  private stamp: Uint32Array = new Uint32Array(64);
  private tick = 0;
  constructor(private readonly cell = 2) {}
  private key(ix: number, iy: number) {
    return (ix + 32768) * 65536 + (iy + 32768);
  }
  get size() {
    return this.items.length;
  }
  add(v: T, b: Box): void {
    if (!boxOk(b)) return;
    const id = this.items.length;
    this.items.push({ v, b });
    if (this.stamp.length <= id) {
      const s = new Uint32Array(this.stamp.length * 2);
      s.set(this.stamp);
      this.stamp = s;
    }
    const c = this.cell;
    const x0 = Math.floor(b.x0 / c);
    const x1 = Math.floor(b.x1 / c);
    const y0 = Math.floor(b.y0 / c);
    const y1 = Math.floor(b.y1 / c);
    // Very large items (a board-sized zone) go into every cell they cover; cap the fan-out.
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 40_000) {
      this.big.push(id);
      return;
    }
    for (let ix = x0; ix <= x1; ix++)
      for (let iy = y0; iy <= y1; iy++) {
        const k = this.key(ix, iy);
        let list = this.cells.get(k);
        if (!list) this.cells.set(k, (list = []));
        list.push(id);
      }
  }
  private big: number[] = [];
  near(b: Box): T[] {
    const out: T[] = [];
    this.tick++;
    if (this.tick === 0xffffffff) {
      this.stamp.fill(0);
      this.tick = 1;
    }
    const c = this.cell;
    const x0 = Math.floor(b.x0 / c);
    const x1 = Math.floor(b.x1 / c);
    const y0 = Math.floor(b.y0 / c);
    const y1 = Math.floor(b.y1 / c);
    const visit = (id: number) => {
      if (this.stamp[id] === this.tick) return;
      this.stamp[id] = this.tick;
      const it = this.items[id]!;
      if (boxesTouch(it.b, b)) out.push(it.v);
    };
    for (const id of this.big) visit(id);
    for (let ix = x0; ix <= x1; ix++)
      for (let iy = y0; iy <= y1; iy++) {
        const list = this.cells.get(this.key(ix, iy));
        if (list) for (const id of list) visit(id);
      }
    return out;
  }
  all(): T[] {
    return this.items.map((i) => i.v);
  }
}

/** Union–find over 0..n-1. */
export class UnionFind {
  private p: Int32Array;
  constructor(n: number) {
    this.p = new Int32Array(n);
    for (let i = 0; i < n; i++) this.p[i] = i;
  }
  find(i: number): number {
    while (this.p[i] !== i) {
      this.p[i] = this.p[this.p[i]!]!;
      i = this.p[i]!;
    }
    return i;
  }
  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.p[ra] = rb;
  }
}

/**
 * A large polygon (a zone fill: thousands of points) with its edges indexed, so "does this shape
 * touch it" and "is this point inside" look only at the edges nearby.
 */
export class FastPoly {
  readonly box: Box;
  private readonly bucketH: number;
  private readonly buckets: number[][];
  private readonly edges = new GridIndex<number>(1);
  constructor(readonly pts: Pt[]) {
    const b = emptyBox();
    for (const p of pts) growBox(b, p);
    this.box = b;
    const h = Math.max(1e-6, b.y1 - b.y0);
    const n = Math.max(1, Math.min(4096, Math.ceil(h / 0.25)));
    this.bucketH = h / n;
    this.buckets = Array.from({ length: n }, () => []);
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[j]!;
      const c = pts[i]!;
      const y0 = Math.min(a.y, c.y);
      const y1 = Math.max(a.y, c.y);
      const k0 = Math.max(0, Math.floor((y0 - b.y0) / this.bucketH));
      const k1 = Math.min(n - 1, Math.floor((y1 - b.y0) / this.bucketH));
      for (let k = k0; k <= k1; k++) this.buckets[k]!.push(i);
      this.edges.add(i, { x0: Math.min(a.x, c.x), y0, x1: Math.max(a.x, c.x), y1 });
    }
  }
  contains(p: Pt): boolean {
    const b = this.box;
    if (p.x < b.x0 || p.x > b.x1 || p.y < b.y0 || p.y > b.y1) return false;
    const k = Math.min(this.buckets.length - 1, Math.max(0, Math.floor((p.y - b.y0) / this.bucketH)));
    let inside = false;
    const pts = this.pts;
    for (const i of this.buckets[k]!) {
      const a = pts[i]!;
      const c = pts[i === 0 ? pts.length - 1 : i - 1]!;
      if (a.y > p.y !== c.y > p.y && p.x < ((c.x - a.x) * (p.y - a.y)) / (c.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  }
  /** Whether a shape overlaps or comes within `gap` of the polygon. */
  touches(s: Shape, gap = 0): boolean {
    const sb = inflate(shapeBox(s), gap);
    if (!boxesTouch(sb, this.box)) return false;
    const pts = this.pts;
    for (const i of this.edges.near(sb)) {
      const e: Shape = { k: 'seg', a: pts[i === 0 ? pts.length - 1 : i - 1]!, b: pts[i]!, r: 0 };
      if (shapeDist(s, e) <= gap) return true;
    }
    return this.contains(s.k === 'seg' ? s.a : s.pts[0]!);
  }
}
