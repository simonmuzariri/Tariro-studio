import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { generateKicadProject, parseSExpr, pcbLayout as B, templateDesign, writeSExpr, type DesignRules } from '../src/index.js';

const RULES: DesignRules = {
  minTrackMm: 0.2,
  minClearanceMm: 0.2,
  minViaDiameterMm: 0.5,
  minViaAnnularMm: 0.1,
  minHoleMm: 0.3,
  minHoleToHoleMm: 0.25,
  edgeClearanceMm: 0.5,
  silkClearanceMm: 0,
  netclass: { trackMm: 0.25, clearanceMm: 0.2, viaDiameterMm: 0.6, viaDrillMm: 0.3, diffPairWidthMm: 0.2, diffPairGapMm: 0.25 },
};

function boardOf(template: Parameters<typeof templateDesign>[0]): string {
  const g = generateKicadProject(templateDesign(template, 'Test board'));
  return g.files[Object.keys(g.files).find((f) => f.endsWith('.kicad_pcb'))!]!;
}
const ledRoot = () => B.parseBoard(boardOf('led-indicator'));
const pad = (v: B.BoardView, ref: string, n: string) => v.footprints.find((f) => f.ref === ref)!.pads.find((p) => p.number === n)!;
/** Independent check: every segment of a route keeps the clearance from other nets' pads and tracks. */
function routeKeepsClear(v: B.BoardView, layer: string, pts: B.Pt[], net: string, width: number, clearance: number): boolean {
  const others: B.Shape[] = [];
  for (const f of v.footprints) for (const p of f.pads) if (p.layers.includes(layer) && p.net !== net) others.push(p.copper);
  for (const t of v.tracks) if (t.layer === layer && t.net !== net) others.push({ k: 'seg', a: t.a, b: t.b, r: t.width / 2 });
  for (let i = 0; i + 1 < pts.length; i++) {
    const s: B.Shape = { k: 'seg', a: pts[i]!, b: pts[i + 1]!, r: width / 2 };
    for (const o of others) if (B.shapeDist(s, o) < clearance - 1e-6) return false;
  }
  return true;
}

describe('geometry', () => {
  it('measures edge-to-edge distances between capsules and polygons', () => {
    const a: B.Shape = { k: 'seg', a: { x: 0, y: 0 }, b: { x: 10, y: 0 }, r: 0.5 };
    const b: B.Shape = { k: 'seg', a: { x: 0, y: 2 }, b: { x: 10, y: 2 }, r: 0.5 };
    expect(B.shapeDist(a, b)).toBeCloseTo(1, 9);
    const sq: B.Shape = { k: 'poly', pts: [{ x: 4, y: 3 }, { x: 6, y: 3 }, { x: 6, y: 5 }, { x: 4, y: 5 }], r: 0 };
    expect(B.shapeDist(b, sq)).toBeCloseTo(0.5, 9);
    expect(B.shapeDist({ k: 'seg', a: { x: 5, y: 4 }, b: { x: 5, y: 4 }, r: 0.1 }, sq)).toBeLessThanOrEqual(0);
    const rounded: B.Shape = { k: 'poly', pts: sq.pts, r: 0.25 };
    expect(B.shapeDist(b, rounded)).toBeCloseTo(0.25, 9);
    // Crossing segments touch.
    expect(B.segSegDist({ x: 0, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 2 }, { x: 2, y: 0 })).toBe(0);
  });
  it('draws arcs through their three points and indexes items by area', () => {
    const pts = B.arcPoints({ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }, 0.001);
    expect(pts[0]).toEqual({ x: 1, y: 0 });
    expect(pts[pts.length - 1]).toEqual({ x: -1, y: 0 });
    for (const p of pts) expect(Math.hypot(p.x, p.y)).toBeCloseTo(1, 6);
    expect(pts.every((p) => p.y >= -1e-9)).toBe(true);
    const g = new B.GridIndex<string>(2);
    g.add('a', { x0: 0, y0: 0, x1: 1, y1: 1 });
    g.add('b', { x0: 10, y0: 10, x1: 11, y1: 11 });
    g.add('big', { x0: -1000, y0: -1000, x1: 1000, y1: 1000 });
    expect(g.near({ x0: 0.5, y0: 0.5, x1: 0.6, y1: 0.6 }).sort()).toEqual(['a', 'big']);
  });
  it('chains outline pieces into closed loops', () => {
    const { loops, open } = B.chainLoops([
      [{ x: 0, y: 0 }, { x: 10, y: 0 }],
      [{ x: 10, y: 10 }, { x: 10, y: 0 }],
      [{ x: 0, y: 10 }, { x: 10, y: 10 }],
      [{ x: 0, y: 0 }, { x: 0, y: 10 }],
      [{ x: 20, y: 0 }, { x: 25, y: 0 }],
    ]);
    expect(loops).toHaveLength(1);
    expect(Math.abs(B.polyArea(loops[0]!))).toBeCloseTo(100, 6);
    expect(open).toHaveLength(1);
  });
});

describe('the board model', () => {
  it('reads a generated board: parts, pads in board coordinates, nets, outline', () => {
    const v = B.buildBoardView(ledRoot());
    expect(v.footprints.map((f) => f.ref)).toEqual(expect.arrayContaining(['J1', 'R1', 'D1']));
    expect(v.copper).toEqual(['F.Cu', 'B.Cu']);
    expect(v.netFormat).toBe('number');
    expect(v.nets).toEqual(expect.arrayContaining(['+5V', 'GND']));
    const j1 = v.footprints.find((f) => f.ref === 'J1')!;
    // A 1×2 header: pad 2 is 2.54 mm from pad 1.
    expect(B.dist(j1.pads[0]!.at, j1.pads[1]!.at)).toBeCloseTo(2.54, 6);
    expect(j1.pads[0]!.layers).toEqual(['F.Cu', 'B.Cu']);
    expect(j1.courtyard).not.toBeNull();
    expect(v.outline.loops).toHaveLength(1);
    expect(v.outline.open).toHaveLength(0);
  });
  it('turns a footprint about its position, and flips it to the back as a mirror image', () => {
    const root = ledRoot();
    const v = B.buildBoardView(root);
    const r1 = v.footprints.find((f) => f.ref === 'R1')!;
    const turned = B.buildBoardView(B.rotateItems(root, v, [r1.uuid], r1.at, 90));
    const r1t = turned.footprints.find((f) => f.ref === 'R1')!;
    expect(r1t.angle).toBe(r1.angle + 90);
    for (const [i, p] of r1.pads.entries()) {
      const want = B.rotAbout(p.at, r1.at, 90);
      expect(r1t.pads[i]!.at.x).toBeCloseTo(want.x, 4);
      expect(r1t.pads[i]!.at.y).toBeCloseTo(want.y, 4);
    }
    const flipped = B.buildBoardView(B.flipItems(root, v, [r1.uuid]));
    const r1f = flipped.footprints.find((f) => f.ref === 'R1')!;
    expect(r1f.side).toBe('bottom');
    expect(r1f.angle).toBe(B.normDeg(180 - r1.angle));
    for (const [i, p] of r1.pads.entries()) {
      expect(r1f.pads[i]!.at.x).toBeCloseTo(2 * r1.at.x - p.at.x, 4);
      expect(r1f.pads[i]!.at.y).toBeCloseTo(p.at.y, 4);
    }
    expect(r1f.graphics.some((g) => g.layer === 'B.SilkS')).toBe(true);
    expect(r1f.graphics.some((g) => g.layer === 'F.SilkS')).toBe(false);
    // Flipping back gives the same pads.
    const once = B.flipItems(root, v, [r1.uuid]);
    const back = B.buildBoardView(B.flipItems(once, B.buildBoardView(once), [r1.uuid]));
    const r1b = back.footprints.find((f) => f.ref === 'R1')!;
    expect(r1b.side).toBe('top');
    for (const [i, p] of r1.pads.entries()) expect(B.dist(r1b.pads[i]!.at, p.at)).toBeLessThan(1e-4);
  });
  it('adds tracks, vias, zones and drawings in the file’s own net style, and moves and deletes them', () => {
    let root = ledRoot();
    let v = B.buildBoardView(root);
    const a = pad(v, 'R1', '1');
    const b = pad(v, 'J1', '1');
    const added = B.addCopper(root, v, [{ pts: [a.at, { x: a.at.x, y: b.at.y }, b.at], width: 0.3, layer: 'F.Cu', net: a.net }], [{ at: { x: 5, y: 5 }, size: 0.6, drill: 0.3, net: 'NEWNET' }]);
    root = added.root;
    v = B.buildBoardView(root);
    expect(v.tracks.filter((t) => added.ids.includes(t.uuid))).toHaveLength(2);
    expect(v.vias[0]!.net).toBe('NEWNET');
    expect(v.netCodes.has('NEWNET')).toBe(true);
    // A KiCad 10 board writes nets by name.
    expect(writeSExpr(root)).toMatch(/\(net \d+ "NEWNET"\)/);
    const moved = B.buildBoardView(B.moveItems(root, v, [v.vias[0]!.uuid], { x: 1, y: 2 }));
    expect(moved.vias[0]!.at).toEqual({ x: 6, y: 7 });
    const del = B.buildBoardView(B.deleteItems(root, v, added.ids));
    expect(del.tracks).toHaveLength(0);
    const z = B.addZone(root, v, { net: 'GND', layers: ['F.Cu'], outline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], connect: 'solid', priority: 2 });
    const zv = B.buildBoardView(z.root).byUuid.get(z.id)!.item as B.BrdZone;
    expect(zv).toMatchObject({ net: 'GND', layers: ['F.Cu'], connect: 'solid', priority: 2 });
    for (const kind of ['line', 'rect', 'circle', 'arc', 'poly', 'text', 'dimension'] as const) {
      const g = B.addGraphic(root, { kind, layer: 'F.SilkS', pts: [{ x: 0, y: 0 }, { x: 5, y: 1 }, { x: 10, y: 0 }], text: 'Hi' });
      expect(B.buildBoardView(g.root).byUuid.get(g.id)?.kind).toBe('graphic');
    }
    const locked = B.buildBoardView(B.setLockedItems(root, v, [v.tracks[0]!.uuid], true));
    expect(locked.byUuid.get(v.tracks[0]!.uuid)!.item).toMatchObject({ locked: true });
  });
  it('sets a four-layer stackup and refuses to remove a layer that is in use', () => {
    const root = ledRoot();
    const v = B.buildBoardView(root);
    const four = B.setStackup(root, v, { copperLayers: 4, dielectric: [{ thickness: 0.2 }, { thickness: 1.065 }, { thickness: 0.2 }] });
    const v4 = B.buildBoardView(four);
    expect(v4.copper).toEqual(['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']);
    expect(v4.stackup.filter((l) => l.type === 'copper')).toHaveLength(4);
    expect(v4.thickness).toBeCloseTo(0.02 + 4 * 0.035 + 1.465, 6);
    const withInner = B.addCopper(four, v4, [{ pts: [{ x: 1, y: 1 }, { x: 2, y: 1 }], width: 0.2, layer: 'In1.Cu', net: 'GND' }]).root;
    expect(() => B.setStackup(withInner, B.buildBoardView(withInner), { copperLayers: 2 })).toThrow(/In1\.Cu/);
    expect(B.buildBoardView(B.setStackup(four, v4, { copperLayers: 2 })).copper).toEqual(['F.Cu', 'B.Cu']);
    // A via from the top to an inner layer is written as blind, and passes only those layers.
    const blind = B.buildBoardView(B.addCopper(four, v4, [], [{ at: { x: 3, y: 3 }, size: 0.5, drill: 0.25, net: 'GND', span: ['F.Cu', 'In1.Cu'] }]).root).vias[0]!;
    expect(blind.type).toBe('blind');
    expect(blind.layers).toEqual(['F.Cu', 'In1.Cu']);
  });
});

describe('connectivity and the ratsnest', () => {
  it('finds the unrouted connections, and fewer once a track joins two pads', () => {
    const root = ledRoot();
    const v = B.buildBoardView(root);
    const c = B.buildConnectivity(v);
    const multi = [...c.nets.values()].filter((n) => n.pads >= 2).length;
    expect(c.unrouted).toBe(multi);
    expect(c.shorts).toHaveLength(0);
    const a = pad(v, 'R1', '1');
    const b = v.footprints.flatMap((f) => f.pads).find((p) => p.net === a.net && p !== a)!;
    const routed = B.addCopper(root, v, [{ pts: [a.at, b.at], width: 0.25, layer: 'F.Cu', net: a.net }]).root;
    const c2 = B.buildConnectivity(B.buildBoardView(routed));
    expect(c2.unrouted).toBe(multi - 1);
    expect(c2.nets.get(a.net)!.islands).toBe(1);
  });
  it('reports a short when copper of two nets touches', () => {
    const root = ledRoot();
    const v = B.buildBoardView(root);
    const p5 = v.footprints.flatMap((f) => f.pads).find((p) => p.net === '+5V')!;
    const gnd = v.footprints.flatMap((f) => f.pads).find((p) => p.net === 'GND' && p.layers.includes('F.Cu'))!;
    const bad = B.addCopper(root, v, [{ pts: [p5.at, gnd.at], width: 0.25, layer: 'F.Cu', net: '+5V' }]).root;
    const c = B.buildConnectivity(B.buildBoardView(bad));
    expect(c.shorts.some((s) => s.nets.includes('+5V') && s.nets.includes('GND'))).toBe(true);
  });
  it('spans islands with the shortest lines', () => {
    const lines = B.spanningLines('N', [[{ x: 0, y: 0 }], [{ x: 10, y: 0 }], [{ x: 1, y: 0 }, { x: 50, y: 50 }]]);
    expect(lines).toHaveLength(2);
    expect(lines.reduce((s, l) => s + B.dist(l.a, l.b), 0)).toBeCloseTo(10, 6);
  });
});

describe('design rule check', () => {
  it('finds thin tracks, close copper, holes, the edge and unrouted connections', () => {
    let root = ledRoot();
    let v = B.buildBoardView(root);
    const clean = B.runDrc(v, { rules: RULES });
    expect(clean.violations.filter((x) => x.code === 'clearance' || x.code === 'shorting_items')).toHaveLength(0);
    expect(clean.violations.filter((x) => x.code === 'unconnected_items')).toHaveLength(clean.unrouted);
    const p = v.footprints.flatMap((f) => f.pads).find((q) => q.net === '+5V')!;
    const loop = v.outline.loops[0]!;
    const x0 = Math.min(...loop.map((q) => q.x));
    root = B.addCopper(root, v, [
      { pts: [{ x: p.at.x + 0.2, y: p.at.y + 1.0 + 0.15 }, { x: p.at.x + 5, y: p.at.y + 1.0 + 0.15 }], width: 0.1, layer: 'F.Cu', net: 'OTHER' },
      { pts: [{ x: x0 + 0.1, y: p.at.y + 6 }, { x: x0 + 3, y: p.at.y + 6 }], width: 0.25, layer: 'B.Cu', net: 'EDGE' },
    ], [
      { at: { x: x0 + 8, y: p.at.y + 8 }, size: 0.3, drill: 0.2, net: 'V' },
      { at: { x: x0 + 8.4, y: p.at.y + 8 }, size: 0.3, drill: 0.2, net: 'W' },
    ]).root;
    v = B.buildBoardView(root);
    const r = B.runDrc(v, { rules: RULES });
    const codes = new Set(r.violations.map((x) => x.code));
    for (const c of ['track_width', 'clearance', 'copper_edge_clearance', 'via_diameter', 'drill_out_of_range', 'hole_to_hole', 'unconnected_items', 'track_dangling']) expect(codes, c).toContain(c);
    // A severity setting turns a check off.
    const quiet = B.runDrc(v, { rules: RULES, severities: { track_dangling: 'ignore' } });
    expect(quiet.violations.some((x) => x.code === 'track_dangling')).toBe(false);
  });
  it('finds overlapping parts', () => {
    const root = ledRoot();
    const v = B.buildBoardView(root);
    const r1 = v.footprints.find((f) => f.ref === 'R1')!;
    const d1 = v.footprints.find((f) => f.ref === 'D1')!;
    const moved = B.moveItems(root, v, [r1.uuid], { x: d1.at.x - r1.at.x + 0.3, y: d1.at.y - r1.at.y });
    expect(B.runDrc(B.buildBoardView(moved), { rules: RULES }).violations.some((x) => x.code === 'courtyards_overlap')).toBe(true);
  });
});

describe('routing', () => {
  it('walks around a part in the way, keeping the clearance, at 0/45/90°', () => {
    const root = ledRoot();
    const v = B.buildBoardView(root);
    const c = B.buildConnectivity(v);
    const world = new B.RouteWorld(v, c, { clearance: 0.2, edgeClearance: 0.5 });
    const line = c.ratsnest.find((l) => l.net !== 'GND')!;
    const res = B.findRoute(world, { from: line.a, to: line.b, fromLayers: ['F.Cu'], layers: ['F.Cu'], net: line.net, width: 0.25, clearance: 0.2, deadlineMs: 5000 });
    expect(res).not.toBeNull();
    const pts = res!.pts.map((x) => x.p);
    expect(routeKeepsClear(v, 'F.Cu', pts, line.net, 0.25, 0.2)).toBe(true);
    const tidy = B.tidyRoute(world, 'F.Cu', pts, line.net, 0.25, 0.2);
    expect(routeKeepsClear(v, 'F.Cu', tidy, line.net, 0.25, 0.2)).toBe(true);
    for (let i = 1; i + 2 < tidy.length; i++) {
      const dx = Math.abs(tidy[i + 1]!.x - tidy[i]!.x);
      const dy = Math.abs(tidy[i + 1]!.y - tidy[i]!.y);
      expect(dx < 1e-6 || dy < 1e-6 || Math.abs(dx - dy) < 1e-6).toBe(true);
    }
  });
  it('goes around a wall, or under it with a via when it may change layer', () => {
    const root = ledRoot();
    const v = B.buildBoardView(root);
    const loop = v.outline.loops[0]!;
    const x0 = Math.min(...loop.map((q) => q.x));
    const x1 = Math.max(...loop.map((q) => q.x));
    const y0 = Math.min(...loop.map((q) => q.y));
    const y1 = Math.max(...loop.map((q) => q.y));
    const midY = (y0 + y1) / 2;
    // A wall of another net across the whole board on the top layer.
    const walled = B.addCopper(root, v, [{ pts: [{ x: x0 + 0.6, y: midY }, { x: x1 - 0.6, y: midY }], width: 1, layer: 'F.Cu', net: 'WALL' }]).root;
    const wv = B.buildBoardView(walled);
    const wc = B.buildConnectivity(wv);
    const world = new B.RouteWorld(wv, wc, { clearance: 0.2, edgeClearance: 0.5 });
    const from = { x: (x0 + x1) / 2, y: midY - 3 };
    const to = { x: (x0 + x1) / 2, y: midY + 3 };
    const topOnly = B.findRoute(world, { from, to, fromLayers: ['F.Cu'], layers: ['F.Cu'], net: 'SIG', width: 0.25, clearance: 0.2, margin: 100, deadlineMs: 5000 });
    expect(topOnly).toBeNull();
    const withVia = B.findRoute(world, { from, to, fromLayers: ['F.Cu'], layers: ['F.Cu', 'B.Cu'], net: 'SIG', width: 0.25, clearance: 0.2, via: { size: 0.6, drill: 0.3 }, margin: 6, deadlineMs: 5000 });
    expect(withVia).not.toBeNull();
    expect(withVia!.vias.length).toBeGreaterThanOrEqual(1);
  });
  it('autoroutes a board: every connection routed, no shorts and nothing too close', async () => {
    const root = ledRoot();
    const v = B.buildBoardView(root);
    const c = B.buildConnectivity(v);
    const out = await B.autoroute(v, c, { layers: v.copper, width: () => 0.25, clearance: 0.2, edgeClearance: 0.5, via: { size: 0.6, drill: 0.3 } });
    expect(out.failed).toHaveLength(0);
    expect(out.routed).toBe(c.unrouted);
    const after = B.addCopper(root, v, out.tracks, out.vias).root;
    const av = B.buildBoardView(after);
    const r = B.runDrc(av, { rules: RULES });
    expect(r.unrouted).toBe(0);
    expect(r.violations.filter((x) => x.severity === 'error')).toEqual([]);
  });
  it('makes meanders that add the length asked for, and rounds corners', () => {
    const m = B.meander(null, 'F.Cu', { x: 0, y: 0 }, { x: 20, y: 0 }, 6, 1.5, 0.3, 'N', 0.2, 0.2)!;
    expect(B.pathLength(m) - 20).toBeCloseTo(6, 6);
    const f = B.filletRoute(null, 'F.Cu', [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], 2, 'N', 0.2, 0.2);
    expect(f.arcs.size).toBe(1);
    const [i, mid] = [...f.arcs][0]!;
    expect(B.dist(f.pts[i]!, { x: 8, y: 0 })).toBeLessThan(1e-9);
    expect(B.dist(mid, { x: 8, y: 2 })).toBeCloseTo(2, 9);
  });
});

describe('updating the board from the schematic', () => {
  it('adds, changes and removes parts and pad nets', () => {
    const root = ledRoot();
    const v = B.buildBoardView(root);
    const r1 = v.footprints.find((f) => f.ref === 'R1')!;
    const nets = new Map<string, Array<{ ref: string; pin: string }>>();
    for (const f of v.footprints) for (const p of f.pads) if (p.net) nets.set(p.net, [...(nets.get(p.net) ?? []), { ref: f.ref, pin: p.number }]);
    // The schematic: R1's value changed, R2 added on the LED net and +5V, D1's anode moved to a new net, J1 removed.
    const led = pad(v, 'D1', '2').net;
    const nl: B.SyncNetlist = {
      components: [
        { ref: 'R1', value: '470', footprint: r1.lib },
        { ref: 'R2', value: '1k', footprint: r1.lib, path: '/abc' },
        { ref: 'D1', value: 'LED', footprint: v.footprints.find((f) => f.ref === 'D1')!.lib },
      ],
      nets: [...nets].map(([name, nodes]) => ({ name, nodes: nodes.filter((n) => n.ref !== 'J1' && !(n.ref === 'D1' && n.pin === '2')) })),
    };
    nl.nets.push({ name: '/NEW', nodes: [{ ref: 'D1', pin: '2' }, { ref: 'R2', pin: '1' }] });
    nl.nets.find((n) => n.name === led)?.nodes.push({ ref: 'R2', pin: '2' });
    const plan = B.planBoardUpdate(v, nl);
    expect(plan.add.map((c) => c.ref)).toEqual(['R2']);
    expect(plan.remove.map((f) => f.ref)).toEqual(['J1']);
    expect(plan.values).toEqual([{ fp: r1, to: '470' }]);
    expect(plan.padChanges).toContainEqual({ ref: 'D1', pad: '2', from: led, to: '/NEW' });
    const defs = new Map([[r1.lib, r1.el]]);
    const res = B.applyBoardUpdate(root, plan, nl, defs, { removeExtra: true });
    const after = B.buildBoardView(res.root);
    expect(after.footprints.map((f) => f.ref).sort()).toEqual(['D1', 'R1', 'R2', ...v.footprints.filter((f) => B.boardOnlyFootprint(f)).map((f) => f.ref)].sort());
    expect(after.footprints.find((f) => f.ref === 'R1')!.value).toBe('470');
    const r2 = after.footprints.find((f) => f.ref === 'R2')!;
    expect(r2.path).toBe('/abc');
    expect(r2.pads.find((p) => p.number === '1')!.net).toBe('/NEW');
    expect(pad(after, 'D1', '2').net).toBe('/NEW');
    // Placed below the board, not on it.
    expect(r2.box.y0).toBeGreaterThan(Math.max(...v.outline.loops[0]!.map((p) => p.y)));
    expect(B.planIsEmpty(B.planBoardUpdate(after, nl))).toBe(true);
  });
  it('arranges parts inside an area without overlaps', () => {
    const v = B.buildBoardView(ledRoot());
    const ids = v.footprints.filter((f) => !B.boardOnlyFootprint(f)).map((f) => f.uuid);
    const moves = B.arrangeFootprints(v, ids, { x0: 100, y0: 100, x1: 130, y1: 130 }, 1);
    expect(moves.size).toBe(ids.length);
    const boxes = ids.map((id) => {
      const f = v.byUuid.get(id)!.item as B.BrdFootprint;
      const d = moves.get(id)!;
      return { x0: f.box.x0 + d.x, y0: f.box.y0 + d.y, x1: f.box.x1 + d.x, y1: f.box.y1 + d.y };
    });
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(B.boxesTouch(boxes[i]!, boxes[j]!, 0.99)).toBe(false);
  });
});

// KiCad's own demo boards, when the PCB engine is installed here: they read, write back unchanged,
// and the connectivity of the routed ones agrees with what KiCad drew (no shorts, nothing unrouted).
const DEMOS = (() => {
  const base = join(homedir(), '.local/share/flatpak/app/org.kicad.KiCad/x86_64/stable');
  if (!existsSync(base)) return [];
  for (const d of readdirSync(base)) {
    const demos = join(base, d, 'files/share/kicad/demos');
    if (existsSync(demos)) return readdirSync(demos).flatMap((p) => (existsSync(join(demos, p)) && !p.includes('.') ? readdirSync(join(demos, p)).filter((f) => f.endsWith('.kicad_pcb')).map((f) => join(demos, p, f)) : []));
  }
  return [];
})();
describe.skipIf(!DEMOS.length)("KiCad's demo boards", () => {
  it('read and write back unchanged', () => {
    for (const f of DEMOS) {
      const text = readFileSync(f, 'utf8');
      if (text.length > 20_000_000) continue;
      const root = B.parseBoard(text);
      const v = B.buildBoardView(root);
      expect(v.footprints.length + v.tracks.length, f).toBeGreaterThan(0);
      expect(parseSExpr(B.boardText(root))[0], f).toEqual(root);
    }
  }, 180_000);
  it('routed demos: the same shorts and unrouted connections as the PCB engine finds (checked with its Python)', () => {
    // What KiCad 10's connectivity reports for these boards: none, except one unrouted shell pad on tinytapeout.
    const expected: Record<string, number> = { 'ecc83-pp.kicad_pcb': 0, 'pic_programmer.kicad_pcb': 0, 'video.kicad_pcb': 0, 'One-Air-Max.kicad_pcb': 0, 'RoyalBlue54L-Feather.kicad_pcb': 0, 'CM5_MINIMA_3.kicad_pcb': 0, 'tinytapeout-demo.kicad_pcb': 1 };
    for (const [name, unrouted] of Object.entries(expected)) {
      const f = DEMOS.find((d) => d.endsWith(`/${name}`));
      if (!f) continue;
      const v = B.buildBoardView(B.parseBoard(readFileSync(f, 'utf8')));
      const c = B.buildConnectivity(v);
      expect(c.shorts, name).toEqual([]);
      expect(c.unrouted, name).toBe(unrouted);
    }
  }, 120_000);
});
