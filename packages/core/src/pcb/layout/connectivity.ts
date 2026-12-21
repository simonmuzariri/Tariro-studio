/**
 * Board connectivity, worked out from the copper itself: which pads, tracks, vias and zone fills
 * touch on each copper layer (a union–find over shape contacts found through a grid index), the
 * islands of copper this makes, short circuits (copper of two nets touching), and the ratsnest —
 * for each net whose pads are in more than one island, the shortest set of straight lines that would
 * join its islands (a minimum spanning tree between islands, Prim's algorithm).
 */
import type { BoardView, BrdGraphic, BrdPad, BrdTrack, BrdVia, BrdZone } from './board.js';
import { dist, emptyBox, FastPoly, GridIndex, growBox, inflate, shapeBox, shapeDist, unionBox, UnionFind, type Box, type Pt, type Shape } from './geometry.js';

export interface CopperItem {
  id: number;
  kind: 'pad' | 'track' | 'via' | 'zone' | 'shape';
  /** Its id in the board: a track's, via's or zone's uuid, or "<footprint uuid>/<pad index>". */
  key: string;
  net: string;
  layers: string[];
  shapes: Shape[];
  box: Box;
  /** Where a ratsnest line may start or end. */
  anchors: Pt[];
  pad?: BrdPad;
  track?: BrdTrack;
  via?: BrdVia;
  zone?: BrdZone;
  shape?: BrdGraphic;
  /** A zone fill's polygon, indexed. */
  fast?: FastPoly;
  /** Layers where its copper exists only if its own net connects there (unused pad and via layers removed). */
  removable?: Set<string>;
}

/** Nets the schematic gives single unconnected pins ("unconnected-(R1-Pad2)") count as no net. */
export const realNet = (n: string) => (n.startsWith('unconnected-') ? '' : n);

/** Every piece of copper on the board, one item per pad, track, via and zone fill (per layer). */
export function copperItems(view: BoardView): CopperItem[] {
  const out: CopperItem[] = [];
  const push = (it: Omit<CopperItem, 'id' | 'box'>) => {
    const box = it.shapes.reduce((b, s) => unionBox(b, shapeBox(s)), emptyBox());
    out.push({ ...it, id: out.length, box });
  };
  for (const fp of view.footprints)
    for (const p of fp.pads) {
      if (!p.layers.length) continue;
      push({ kind: 'pad', key: `${fp.uuid}/${p.index}`, net: realNet(p.net), layers: p.layers, shapes: p.extra ? [p.copper, ...p.extra] : [p.copper], anchors: [p.at], pad: p, ...(p.removable ? { removable: new Set(p.removable) } : {}) });
    }
  for (const t of view.tracks) {
    const r = t.width / 2;
    const shapes: Shape[] = [];
    for (let i = 0; i + 1 < t.pts.length; i++) shapes.push({ k: 'seg', a: t.pts[i]!, b: t.pts[i + 1]!, r });
    push({ kind: 'track', key: t.uuid, net: realNet(t.net), layers: [t.layer], shapes, anchors: [t.a, t.b], track: t });
  }
  for (const v of view.vias) push({ kind: 'via', key: v.uuid, net: realNet(v.net), layers: v.layers, shapes: [{ k: 'seg', a: v.at, b: v.at, r: v.size / 2 }], anchors: [v.at], via: v, ...(v.removable ? { removable: new Set(v.removable) } : {}) });
  // Drawings on copper layers conduct (a copper rectangle joining pads, a logo in copper).
  for (const g of [...view.graphics, ...view.footprints.flatMap((f) => f.graphics)]) {
    if (!g.layer.endsWith('.Cu') || !view.copper.includes(g.layer) || g.kind === 'text' || g.kind === 'dimension' || g.pts.length < 1) continue;
    const r = g.width / 2;
    const shapes: Shape[] = [];
    if (g.closed && g.filled && g.pts.length >= 3) shapes.push({ k: 'poly', pts: g.pts, r });
    else {
      for (let i = 0; i + 1 < g.pts.length; i++) shapes.push({ k: 'seg', a: g.pts[i]!, b: g.pts[i + 1]!, r });
      if (g.closed && g.pts.length > 2) shapes.push({ k: 'seg', a: g.pts[g.pts.length - 1]!, b: g.pts[0]!, r });
    }
    if (shapes.length) push({ kind: 'shape', key: g.uuid, net: realNet(g.net ?? ''), layers: [g.layer], shapes, anchors: [], shape: g });
  }
  for (const z of view.zones) {
    if (z.keepout) continue;
    for (const f of z.filled) if (f.pts.length >= 3) push({ kind: 'zone', key: z.uuid, net: z.net, layers: [f.layer], shapes: [{ k: 'poly', pts: f.pts, r: 0 }], anchors: [], zone: z, fast: new FastPoly(f.pts) });
  }
  return out;
}

/** A grid index of the copper per layer. */
export function layerIndex(items: CopperItem[], cell = 2): Map<string, GridIndex<CopperItem>> {
  const idx = new Map<string, GridIndex<CopperItem>>();
  for (const it of items)
    for (const l of it.layers) {
      let g = idx.get(l);
      if (!g) idx.set(l, (g = new GridIndex<CopperItem>(cell)));
      g.add(it, it.box);
    }
  return idx;
}

/** Whether a shape touches an item's copper (within `gap`). */
export function touchesItem(it: CopperItem, s: Shape, gap = 1e-3): boolean {
  if (it.fast) return it.fast.touches(s, gap);
  return it.shapes.some((t) => shapeDist(s, t) <= gap);
}

export function itemsDist(a: CopperItem, b: CopperItem): number {
  if (a.fast && !b.fast) return b.shapes.some((s) => a.fast!.touches(s, 0)) ? 0 : Infinity;
  if (b.fast && !a.fast) return a.shapes.some((s) => b.fast!.touches(s, 0)) ? 0 : Infinity;
  let d = Infinity;
  for (const s of a.shapes) for (const t of b.shapes) d = Math.min(d, shapeDist(s, t));
  return d;
}

export interface RatsLine {
  net: string;
  a: Pt;
  b: Pt;
}
export interface Short {
  nets: [string, string];
  at: Pt;
  layer: string;
  keys: [string, string];
}
export interface NetState {
  net: string;
  pads: number;
  islands: number;
  /** Total track length (mm). */
  length: number;
  vias: number;
}
export interface Connectivity {
  items: CopperItem[];
  /** Island (cluster) of each item. */
  island: Int32Array;
  ratsnest: RatsLine[];
  shorts: Short[];
  nets: Map<string, NetState>;
  /** Connections still to route (ratsnest lines). */
  unrouted: number;
  index: Map<string, GridIndex<CopperItem>>;
}

const TOUCH = 1e-3;

export function buildConnectivity(view: BoardView): Connectivity {
  const items = copperItems(view);
  const index = layerIndex(items);
  const uf = new UnionFind(items.length);
  const shorts: Short[] = [];
  const shortSeen = new Set<string>();
  for (const [layer, g] of index) {
    for (const it of g.all()) {
      for (const o of g.near(inflate(it.box, TOUCH))) {
        if (o.id <= it.id) continue;
        // Zone fills of one net that touch (two zones, or overlapping priorities) are joined; fills of
        // different nets are kept apart by the filler, so they are never compared.
        if (it.kind === 'zone' && o.kind === 'zone') {
          if (it.net !== o.net || !it.fast || !o.fast) continue;
          const [small, big] = it.fast.pts.length < o.fast.pts.length ? [it.fast, o.fast] : [o.fast, it.fast];
          if (small.pts.some((p) => big.touches({ k: 'seg', a: p, b: p, r: 0 }, TOUCH))) uf.union(it.id, o.id);
          continue;
        }
        if (it.kind === 'pad' && o.kind === 'pad' && it.pad!.fp === o.pad!.fp && it.net === o.net && !it.net) continue;
        // A pad or via with its unused layers removed has no copper there for another net to touch.
        if (it.net !== o.net && (it.removable?.has(layer) || o.removable?.has(layer))) continue;
        const touching = it.fast ? o.shapes.some((s) => it.fast!.touches(s, TOUCH)) : o.fast ? it.shapes.some((s) => o.fast!.touches(s, TOUCH)) : itemsDist(it, o) <= TOUCH;
        if (!touching) continue;
        uf.union(it.id, o.id);
        if (it.net && o.net && it.net !== o.net) {
          const k = [it.key, o.key].sort().join('|');
          if (shortSeen.has(k)) continue;
          shortSeen.add(k);
          shorts.push({ nets: [it.net, o.net], at: contactPoint(it, o), layer, keys: [it.key, o.key] });
        }
      }
    }
  }
  const island = new Int32Array(items.length);
  for (const it of items) island[it.id] = uf.find(it.id);

  const nets = new Map<string, NetState>();
  const ensure = (n: string) => {
    let s = nets.get(n);
    if (!s) nets.set(n, (s = { net: n, pads: 0, islands: 0, length: 0, vias: 0 }));
    return s;
  };
  for (const n of view.nets) ensure(n);
  for (const t of view.tracks) if (t.net) ensure(t.net).length += t.length;
  for (const v of view.vias) if (v.net) ensure(v.net).vias++;

  // Islands per net: the islands holding that net's pads.
  const byNet = new Map<string, Map<number, Pt[]>>();
  for (const it of items) {
    if (it.kind !== 'pad' || !it.net) continue;
    ensure(it.net).pads++;
    let m = byNet.get(it.net);
    if (!m) byNet.set(it.net, (m = new Map()));
    const isl = island[it.id]!;
    if (!m.has(isl)) m.set(isl, []);
  }
  // Anchors: the net's pads, track ends and vias in each island.
  for (const it of items) {
    if (!it.net || it.kind === 'zone') continue;
    const m = byNet.get(it.net);
    const list = m?.get(island[it.id]!);
    if (list && list.length < 400) list.push(...it.anchors);
  }
  const ratsnest: RatsLine[] = [];
  for (const [net, m] of byNet) {
    const groups = [...m.values()];
    ensure(net).islands = groups.length;
    if (groups.length < 2) continue;
    ratsnest.push(...spanningLines(net, groups));
  }
  return { items, island, ratsnest, shorts, nets, unrouted: ratsnest.length, index };
}

/** Prim's minimum spanning tree between groups of anchor points; the lines join the closest anchors. */
export function spanningLines(net: string, groups: Pt[][]): RatsLine[] {
  const n = groups.length;
  const inTree = new Array<boolean>(n).fill(false);
  const best = new Array<number>(n).fill(Infinity);
  const via = new Array<[Pt, Pt] | null>(n).fill(null);
  const closest = (a: Pt[], b: Pt[]): [number, Pt, Pt] => {
    let d = Infinity;
    let pa = a[0]!;
    let pb = b[0]!;
    for (const p of a)
      for (const q of b) {
        const e = dist(p, q);
        if (e < d) {
          d = e;
          pa = p;
          pb = q;
        }
      }
    return [d, pa, pb];
  };
  const out: RatsLine[] = [];
  inTree[0] = true;
  for (let j = 1; j < n; j++) {
    const [d, a, b] = closest(groups[0]!, groups[j]!);
    best[j] = d;
    via[j] = [a, b];
  }
  for (let k = 1; k < n; k++) {
    let j = -1;
    for (let i = 0; i < n; i++) if (!inTree[i] && (j < 0 || best[i]! < best[j]!)) j = i;
    if (j < 0) break;
    inTree[j] = true;
    out.push({ net, a: via[j]![0], b: via[j]![1] });
    for (let i = 0; i < n; i++) {
      if (inTree[i]) continue;
      const [d, a, b] = closest(groups[j]!, groups[i]!);
      if (d < best[i]!) {
        best[i] = d;
        via[i] = [a, b];
      }
    }
  }
  return out;
}

/** Roughly where two touching items meet (for markers). */
export function contactPoint(a: CopperItem, b: CopperItem): Pt {
  const ba = a.box;
  const bb = b.box;
  const x0 = Math.max(ba.x0, bb.x0);
  const x1 = Math.min(ba.x1, bb.x1);
  const y0 = Math.max(ba.y0, bb.y0);
  const y1 = Math.min(ba.y1, bb.y1);
  if (x0 <= x1 && y0 <= y1) return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  const b0 = growBox(growBox(emptyBox(), { x: ba.x0, y: ba.y0 }), { x: bb.x1, y: bb.y1 });
  return { x: (b0.x0 + b0.x1) / 2, y: (b0.y0 + b0.y1) / 2 };
}
