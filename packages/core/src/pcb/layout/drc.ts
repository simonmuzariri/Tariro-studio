/**
 * The board editor's own design rule check. It measures the board's real geometry — every pad,
 * track, via, zone fill, hole, courtyard, silkscreen line and the board outline — against the
 * project's rules, and uses the copper connectivity for shorts, unrouted connections, dangling
 * tracks and isolated copper. It is fast enough to run after every edit (the "live" check).
 *
 * It does not replace the PCB engine's full check (Checks tab), which also knows net-class
 * assignments by pattern, custom rule files, teardrops and solder-mask bridging.
 */
import type { DesignRules } from '../manufacturing.js';
import type { BoardView } from './board.js';
import { buildConnectivity, itemsDist, touchesItem, type Connectivity, type CopperItem } from './connectivity.js';
import { dist, EPS, nowMs, GridIndex, inflate, inPoly, ptPolyEdgeDist, ptSegDist, shapeDist, type Pt, type Shape } from './geometry.js';

export type DrcSeverity = 'error' | 'warning' | 'ignore';
export interface DrcViolation {
  code: string;
  severity: 'error' | 'warning';
  message: string;
  at: Pt;
  layer?: string;
  /** Items involved: uuids, or "<footprint uuid>/<pad index>" for pads. */
  keys: string[];
}
export interface LengthGroup {
  name: string;
  nets: string[];
  /** Largest allowed difference between the longest and shortest (mm). */
  tolerance: number;
}
export interface DrcOptions {
  rules: DesignRules;
  /** Clearance for a net (net classes); default: the Default class. */
  netClearance?: (net: string) => number;
  severities?: Record<string, DrcSeverity>;
  lengthGroups?: LengthGroup[];
  /** Differential pairs (positive and negative nets) and the largest allowed skew (mm). */
  diffPairs?: Array<{ p: string; n: string; maxSkew: number }>;
  /** Connectivity already worked out for this view. */
  conn?: Connectivity;
}
export interface DrcReport {
  violations: DrcViolation[];
  errors: number;
  warnings: number;
  unrouted: number;
  conn: Connectivity;
  ms: number;
}

export const DRC_TITLES: Record<string, string> = {
  clearance: 'Copper too close',
  shorting_items: 'Short circuit',
  track_width: 'Track too thin',
  via_diameter: 'Via too small',
  annular_width: 'Ring around a hole too thin',
  drill_out_of_range: 'Hole too small',
  hole_to_hole: 'Holes too close',
  copper_edge_clearance: 'Copper too close to the board edge',
  unconnected_items: 'Connection not routed',
  courtyards_overlap: 'Parts overlap',
  missing_courtyard: 'Part has no courtyard',
  invalid_outline: 'Board outline not closed',
  silk_over_copper: 'Silkscreen on a pad',
  track_dangling: 'Track end not connected',
  via_dangling: 'Via not connected',
  isolated_copper: 'Isolated copper',
  zone_unfilled: 'Zone not filled',
  length_out_of_range: 'Lengths do not match',
  diff_pair_skew: 'Differential pair skew',
};

const fmt = (v: number) => `${(Math.round(v * 1000) / 1000).toString()} mm`;

/** Whether two polygons' areas overlap (touching edges do not count). */
export function polysOverlap(p: Pt[], q: Pt[]): boolean {
  for (let i = 0, j = p.length - 1; i < p.length; j = i++)
    for (let k = 0, l = q.length - 1; k < q.length; l = k++) {
      const a = p[j]!;
      const b = p[i]!;
      const c = q[l]!;
      const d = q[k]!;
      const c1 = (d.x - c.x) * (a.y - c.y) - (d.y - c.y) * (a.x - c.x);
      const c2 = (d.x - c.x) * (b.y - c.y) - (d.y - c.y) * (b.x - c.x);
      const c3 = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
      const c4 = (b.x - a.x) * (d.y - a.y) - (b.y - a.y) * (d.x - a.x);
      if (c1 * c2 < -1e-12 && c3 * c4 < -1e-12) return true;
    }
  const inside = (pt: Pt, poly: Pt[]) => inPoly(pt, poly) && ptPolyEdgeDist(pt, poly) > 1e-4;
  return p.some((pt) => inside(pt, q)) || q.some((pt) => inside(pt, p));
}

export function runDrc(view: BoardView, opts: DrcOptions): DrcReport {
  const t0 = nowMs();
  const r = opts.rules;
  const conn = opts.conn ?? buildConnectivity(view);
  const out: DrcViolation[] = [];
  const v = (code: string, severity: 'error' | 'warning', message: string, at: Pt, keys: string[], layer?: string) => out.push({ code, severity, message, at, keys, ...(layer ? { layer } : {}) });
  const baseClear = Math.max(r.minClearanceMm, r.netclass.clearanceMm);
  const clearOf = (net: string) => Math.max(r.minClearanceMm, opts.netClearance?.(net) ?? baseClear);
  const name = (it: CopperItem) => (it.kind === 'pad' ? `pad ${it.pad!.ref}-${it.pad!.number}` : it.kind === 'shape' ? 'copper drawing' : it.kind) + (it.net ? ` (${it.net})` : '');

  // ── copper to copper
  for (const s of conn.shorts) v('shorting_items', 'error', `${s.nets[0]} and ${s.nets[1]} touch on ${s.layer}`, s.at, s.keys, s.layer);
  const pairSeen = new Set<string>();
  for (const [layer, g] of conn.index) {
    for (const it of g.all()) {
      if (it.kind === 'zone') continue;
      const c0 = clearOf(it.net);
      for (const o of g.near(inflate(it.box, c0 + 1))) {
        if (o.id <= it.id || o.kind === 'zone') continue;
        if (it.net && it.net === o.net) continue;
        if (it.removable?.has(layer) || o.removable?.has(layer)) continue;
        const c = Math.max(c0, clearOf(o.net));
        const d = itemsDist(it, o);
        // Touching copper of two nets is a short (reported above); touching copper without a net is too close.
        if ((d <= 1e-3 && it.net && o.net) || d >= c - 1e-4) continue;
        if (d <= 1e-3 && it.kind === 'pad' && o.kind === 'pad' && it.pad!.fp === o.pad!.fp) continue;
        const k = `${it.id}|${o.id}`;
        if (pairSeen.has(k)) continue;
        pairSeen.add(k);
        v('clearance', 'error', `${name(it)} and ${name(o)}: ${fmt(d)} apart, ${fmt(c)} needed`, midOf(it, o), [it.key, o.key], layer);
      }
    }
  }

  // ── sizes
  for (const t of view.tracks) if (t.width < r.minTrackMm - EPS) v('track_width', 'error', `Track ${fmt(t.width)} wide, ${fmt(r.minTrackMm)} at least`, t.pts[Math.floor(t.pts.length / 2)]!, [t.uuid], t.layer);
  for (const via of view.vias) {
    if (via.size < r.minViaDiameterMm - EPS) v('via_diameter', 'error', `Via ${fmt(via.size)} across, ${fmt(r.minViaDiameterMm)} at least`, via.at, [via.uuid]);
    if ((via.size - via.drill) / 2 < r.minViaAnnularMm - EPS) v('annular_width', 'error', `Via ring ${fmt((via.size - via.drill) / 2)}, ${fmt(r.minViaAnnularMm)} at least`, via.at, [via.uuid]);
  }
  interface Hole {
    at: Pt;
    d: number;
    key: string;
  }
  const holes: Hole[] = view.vias.map((x) => ({ at: x.at, d: x.drill, key: x.uuid }));
  for (const fp of view.footprints)
    for (const p of fp.pads) {
      if (!p.drill) continue;
      const d = Math.min(p.drill.w, p.drill.h);
      holes.push({ at: p.at, d, key: `${fp.uuid}/${p.index}` });
      if (p.kind === 'thru_hole' && (Math.min(...p.size) - d) / 2 < r.minViaAnnularMm - EPS) v('annular_width', 'error', `Pad ${p.ref}-${p.number} ring ${fmt((Math.min(...p.size) - d) / 2)}, ${fmt(r.minViaAnnularMm)} at least`, p.at, [`${fp.uuid}/${p.index}`]);
    }
  for (const h of holes) if (h.d < r.minHoleMm - EPS) v('drill_out_of_range', 'error', `Hole ${fmt(h.d)}, ${fmt(r.minHoleMm)} at least`, h.at, [h.key]);
  const hidx = new GridIndex<Hole>(3);
  holes.forEach((h) => hidx.add(h, { x0: h.at.x - h.d / 2, y0: h.at.y - h.d / 2, x1: h.at.x + h.d / 2, y1: h.at.y + h.d / 2 }));
  const holeSeen = new Set<string>();
  for (const h of holes)
    for (const o of hidx.near({ x0: h.at.x - h.d / 2 - r.minHoleToHoleMm, y0: h.at.y - h.d / 2 - r.minHoleToHoleMm, x1: h.at.x + h.d / 2 + r.minHoleToHoleMm, y1: h.at.y + h.d / 2 + r.minHoleToHoleMm })) {
      if (o === h || holeSeen.has(`${o.key}|${h.key}`)) continue;
      holeSeen.add(`${h.key}|${o.key}`);
      const gap = dist(h.at, o.at) - h.d / 2 - o.d / 2;
      if (gap < r.minHoleToHoleMm - EPS) v('hole_to_hole', 'error', `Holes ${fmt(Math.max(0, gap))} apart, ${fmt(r.minHoleToHoleMm)} needed`, { x: (h.at.x + o.at.x) / 2, y: (h.at.y + o.at.y) / 2 }, [h.key, o.key]);
    }

  // ── the board outline and copper near it
  const loops = view.outline.loops;
  if (!loops.length) v('invalid_outline', 'error', 'The board has no closed outline on Edge.Cuts', { x: 0, y: 0 }, []);
  for (const o of view.outline.open) v('invalid_outline', 'error', 'An outline line does not join up with the rest', o[0]!, []);
  const edges = new GridIndex<[Pt, Pt]>(4);
  for (const loop of [...loops, ...view.outline.open])
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i]!;
      const b = loop[(i + 1) % loop.length]!;
      if (i === loop.length - 1 && !loops.includes(loop)) break;
      edges.add([a, b], { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) });
    }
  const outer = loops[0];
  if (edges.size) {
    const seen = new Set<string>();
    for (const it of conn.items) {
      if (it.kind === 'zone') continue;
      let worst = Infinity;
      for (const [a, b] of edges.near(inflate(it.box, r.edgeClearanceMm))) for (const s of it.shapes) worst = Math.min(worst, shapeDist(s, { k: 'seg', a, b, r: 0 }));
      const anchor = it.anchors[0] ?? { x: it.box.x0, y: it.box.y0 };
      const outside = outer && !inPoly(anchor, outer);
      if ((worst < r.edgeClearanceMm - 1e-4 || outside) && !seen.has(it.key)) {
        seen.add(it.key);
        v('copper_edge_clearance', 'error', outside && worst > 0 ? `${name(it)} is outside the board` : `${name(it)} ${fmt(Math.max(0, worst))} from the edge, ${fmt(r.edgeClearanceMm)} needed`, anchor, [it.key], it.layers[0]);
      }
    }
  }

  // ── connections
  for (const l of conn.ratsnest) v('unconnected_items', 'error', `${l.net}: not routed (${fmt(dist(l.a, l.b))} straight)`, { x: (l.a.x + l.b.x) / 2, y: (l.a.y + l.b.y) / 2 }, []);
  for (const [layer, g] of conn.index) {
    for (const it of g.all()) {
      if (it.kind !== 'track') continue;
      const t = it.track!;
      for (const end of [t.a, t.b]) {
        const disc: Shape = { k: 'seg', a: end, b: end, r: t.width / 2 };
        const box = { x0: end.x - t.width, y0: end.y - t.width, x1: end.x + t.width, y1: end.y + t.width };
        const touched = g.near(box).some((o) => o.id !== it.id && touchesItem(o, disc));
        if (!touched) v('track_dangling', 'warning', `Track end on ${layer} is not connected${t.net ? ` (${t.net})` : ''}`, end, [t.uuid], layer);
      }
    }
  }
  for (const via of view.vias) {
    const disc: Shape = { k: 'seg', a: via.at, b: via.at, r: via.size / 2 };
    let layersTouched = 0;
    for (const l of via.layers) {
      const g = conn.index.get(l);
      if (g?.near({ x0: via.at.x - via.size, y0: via.at.y - via.size, x1: via.at.x + via.size, y1: via.at.y + via.size }).some((o) => o.key !== via.uuid && touchesItem(o, disc))) layersTouched++;
    }
    if (layersTouched < 2) v('via_dangling', 'warning', `Via${via.net ? ` (${via.net})` : ''} connects ${layersTouched ? 'only one layer' : 'nothing'}`, via.at, [via.uuid]);
  }
  // Zone fill islands that reach no pad of their net (when the zone keeps islands).
  const padIslands = new Set<number>();
  for (const it of conn.items) if (it.kind === 'pad') padIslands.add(conn.island[it.id]!);
  for (const it of conn.items) if (it.kind === 'zone' && !padIslands.has(conn.island[it.id]!)) v('isolated_copper', 'warning', `A piece of the ${it.net || 'unconnected'} zone on ${it.layers[0]} reaches no pad`, it.shapes[0]!.k === 'poly' ? it.shapes[0]!.pts[0]! : { x: it.box.x0, y: it.box.y0 }, [it.key], it.layers[0]);
  for (const z of view.zones) if (!z.keepout && !z.filled.length) v('zone_unfilled', 'warning', `The ${z.net || 'unconnected'} zone on ${z.layers.join(', ')} is not filled (Fill zones)`, z.outline[0] ?? { x: 0, y: 0 }, [z.uuid], z.layers[0]);

  // ── parts
  const parts = view.footprints.filter((f) => f.pads.length && !f.attrs.includes('board_only'));
  for (const f of parts) if (!f.courtyard && !/MountingHole|Fiducial|TestPoint/i.test(f.lib)) v('missing_courtyard', 'warning', `${f.ref} has no courtyard`, f.at, [f.uuid]);
  for (let i = 0; i < parts.length; i++)
    for (let j = i + 1; j < parts.length; j++) {
      const a = parts[i]!;
      const b = parts[j]!;
      if (a.side !== b.side || !a.courtyard || !b.courtyard) continue;
      if (a.box.x1 < b.box.x0 || b.box.x1 < a.box.x0 || a.box.y1 < b.box.y0 || b.box.y1 < a.box.y0) continue;
      if (polysOverlap(a.courtyard, b.courtyard)) v('courtyards_overlap', 'error', `${a.ref} and ${b.ref} overlap (${a.side})`, { x: (a.at.x + b.at.x) / 2, y: (a.at.y + b.at.y) / 2 }, [a.uuid, b.uuid]);
    }
  // Silkscreen lines over exposed pads.
  const silk = [...view.graphics, ...view.footprints.flatMap((f) => f.graphics)].filter((g) => (g.layer === 'F.SilkS' || g.layer === 'B.SilkS') && g.kind !== 'text' && g.kind !== 'dimension');
  if (silk.length) {
    const pads = new GridIndex<{ shape: Shape; key: string; front: boolean; back: boolean; ref: string }>(2);
    for (const f of view.footprints)
      for (const p of f.pads) {
        const s = p.copper;
        const b = s.k === 'seg' ? { x0: Math.min(s.a.x, s.b.x) - s.r, y0: Math.min(s.a.y, s.b.y) - s.r, x1: Math.max(s.a.x, s.b.x) + s.r, y1: Math.max(s.a.y, s.b.y) + s.r } : s.pts.reduce((bb, q) => ({ x0: Math.min(bb.x0, q.x - s.r), y0: Math.min(bb.y0, q.y - s.r), x1: Math.max(bb.x1, q.x + s.r), y1: Math.max(bb.y1, q.y + s.r) }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
        pads.add({ shape: s, key: `${f.uuid}/${p.index}`, front: p.mask[0], back: p.mask[1], ref: `${p.ref}-${p.number}` }, b);
      }
    const seen = new Set<string>();
    for (const g of silk) {
      const front = g.layer === 'F.SilkS';
      const segs: Array<Extract<Shape, { k: 'seg' }>> = [];
      for (let i = 0; i + 1 < g.pts.length; i++) segs.push({ k: 'seg', a: g.pts[i]!, b: g.pts[i + 1]!, r: g.width / 2 });
      if (g.closed && g.pts.length > 2) segs.push({ k: 'seg', a: g.pts[g.pts.length - 1]!, b: g.pts[0]!, r: g.width / 2 });
      for (const s of segs) {
        const b = { x0: Math.min(s.a.x, s.b.x) - 1, y0: Math.min(s.a.y, s.b.y) - 1, x1: Math.max(s.a.x, s.b.x) + 1, y1: Math.max(s.a.y, s.b.y) + 1 };
        for (const p of pads.near(b)) {
          if (!(front ? p.front : p.back)) continue;
          const k = `${g.uuid || g.fp}|${p.key}`;
          if (seen.has(k)) continue;
          const d = shapeDist(s, p.shape);
          if (d < r.silkClearanceMm - 1e-4) {
            seen.add(k);
            v('silk_over_copper', 'warning', `Silkscreen ${d < 0 ? 'over' : `${fmt(d)} from`} pad ${p.ref}`, s.a, [p.key], g.layer);
          }
        }
      }
    }
  }

  // ── lengths
  const lengthOf = (net: string) => conn.nets.get(net)?.length ?? 0;
  for (const g of opts.lengthGroups ?? []) {
    const ls = g.nets.map((n) => ({ n, l: lengthOf(n) }));
    if (ls.length < 2) continue;
    const max = ls.reduce((a, b) => (b.l > a.l ? b : a));
    const min = ls.reduce((a, b) => (b.l < a.l ? b : a));
    if (max.l - min.l > g.tolerance + EPS) v('length_out_of_range', 'warning', `${g.name}: ${min.n} ${fmt(min.l)} and ${max.n} ${fmt(max.l)} differ by ${fmt(max.l - min.l)} (${fmt(g.tolerance)} allowed)`, view.tracks.find((t) => t.net === min.n)?.a ?? { x: 0, y: 0 }, []);
  }
  for (const dp of opts.diffPairs ?? []) {
    const skew = Math.abs(lengthOf(dp.p) - lengthOf(dp.n));
    if (skew > dp.maxSkew + EPS) v('diff_pair_skew', 'warning', `${dp.p} / ${dp.n}: ${fmt(skew)} skew (${fmt(dp.maxSkew)} allowed)`, view.tracks.find((t) => t.net === dp.p)?.a ?? { x: 0, y: 0 }, []);
  }

  // ── severities
  const sev = opts.severities ?? {};
  const violations = out.filter((x) => sev[x.code] !== 'ignore').map((x) => (sev[x.code] && sev[x.code] !== x.severity ? { ...x, severity: sev[x.code] as 'error' | 'warning' } : x));
  const t1 = nowMs();
  return { violations, errors: violations.filter((x) => x.severity === 'error').length, warnings: violations.filter((x) => x.severity === 'warning').length, unrouted: conn.unrouted, conn, ms: t1 - t0 };
}

function midOf(a: CopperItem, b: CopperItem): Pt {
  // The closest pair of anchor-ish points: good enough to put a marker between them.
  const pa = a.shapes[0]!;
  const pb = b.shapes[0]!;
  const ca = pa.k === 'seg' ? closestPair(pa, pb) : centroid(pa.pts);
  const cb = pb.k === 'seg' ? closestPair(pb, pa) : centroid(pb.pts);
  return { x: (ca.x + cb.x) / 2, y: (ca.y + cb.y) / 2 };
}
function centroid(pts: Pt[]): Pt {
  return { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
}
function closestPair(s: { a: Pt; b: Pt }, other: Shape): Pt {
  const target = other.k === 'seg' ? { x: (other.a.x + other.b.x) / 2, y: (other.a.y + other.b.y) / 2 } : centroid(other.pts);
  return ptSegDist(target, s.a, s.b) === dist(target, s.a) ? s.a : ptSegDist(target, s.a, s.b) === dist(target, s.b) ? s.b : { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
}
