import { describe, expect, it } from 'vitest';
import { drillFiles, fabricationFiles, fillRulesOf, generateKicadProject, manufacturingPackage, pcbLayout as B, readDrill, readGerber, templateDesign, textStrokes, type GerberLayer } from '../src/index.js';

const project = (t: Parameters<typeof templateDesign>[0]) => {
  const { files } = generateKicadProject(templateDesign(t, 'Test board'));
  const of = (ext: string) => files[Object.keys(files).find((f) => f.endsWith(ext))!]!;
  return { board: of('.kicad_pcb'), pro: of('.kicad_pro') };
};
const RULES = { edgeClearance: 0.5, clearance: 0.2 };
const O = { name: 'b', date: '2026-01-01T00:00:00Z' };
/** Whether a Gerber layer has copper (ink, an opening) at a point. */
const on = (g: GerberLayer, p: B.Pt) => g.shapes.reduce((was, s) => (B.ptShapeDist(p, s.shape) <= 0 ? s.dark : was), false);
const bare = (inside: string) => B.parseBoard(`(kicad_pcb (version 20241229) (generator "test") (general (thickness 1.6)) (layers (0 "F.Cu" signal) (2 "B.Cu" signal) (25 "Edge.Cuts" user))
  (net 0 "") (net 1 "GND") (net 2 "SIG")
  (gr_rect (start 0 0) (end 20 20) (stroke (width 0.1) (type solid)) (fill no) (layer "Edge.Cuts") (uuid "e"))
  ${inside})`);
const zone = (extra = '', min = 0.25) => `(zone (net 1) (net_name "GND") (layer "F.Cu") (uuid "z") (hatch edge 0.5) (connect_pads (clearance 0.3)) (min_thickness ${min}) (fill (thermal_gap 0.4) (thermal_bridge_width 0.5)${extra}) (polygon (pts (xy 0 0) (xy 20 0) (xy 20 20) (xy 0 20))))`;
const pad = (net: number, x: number, y: number, ref = 'R1') => `(footprint "x:${ref}" (layer "F.Cu") (uuid "${ref}") (at ${x} ${y}) (property "Reference" "${ref}" (at 0 0) (layer "F.SilkS")) (pad "1" smd rect (at 0 0) (size 2 2) (layers "F.Cu" "F.Mask" "F.Paste") (net ${net} "${net === 1 ? 'GND' : 'SIG'}")))`;
const copper = (root: ReturnType<typeof B.parseBoard>) => B.buildBoardView(root).zones[0]!.filled.map((f) => new B.FastPoly(f.pts));

describe('filling zones in the page', () => {
  it('keeps the clearance from other nets, the edge and other holes, on the real templates', () => {
    for (const t of ['led-indicator', 'esp32-starter', 'mosfet-driver'] as const) {
      const r = B.fillZones(B.parseBoard(project(t).board), RULES);
      expect(r.filled).toBeGreaterThan(0);
      const v = B.buildBoardView(r.root);
      for (const z of v.zones)
        for (const f of z.filled) {
          const poly = new B.FastPoly(f.pts);
          const gap = Math.max(z.clearance, RULES.clearance) - 0.002;
          for (const fp of v.footprints) for (const p of fp.pads) if (p.net !== z.net && p.layers.includes(f.layer)) expect(poly.touches(p.copper, gap)).toBe(false);
          for (const tr of v.tracks) if (tr.net !== z.net && tr.layer === f.layer) for (let i = 0; i + 1 < tr.pts.length; i++) expect(poly.touches({ k: 'seg', a: tr.pts[i]!, b: tr.pts[i + 1]!, r: tr.width / 2 }, gap)).toBe(false);
          for (const l of v.outline.loops) for (const p of f.pts) expect(B.ptPolyEdgeDist(p, l)).toBeGreaterThan(RULES.edgeClearance - 0.002);
        }
      expect(B.buildConnectivity(v).shorts).toEqual([]);
    }
  });
  it('joins its own pads with thermal spokes, and keeps the gap between them', () => {
    const c = copper(B.fillZones(bare(`${pad(1, 10, 10)} ${zone()}`), RULES).root);
    const at = (x: number, y: number) => c.some((p) => p.contains({ x, y }));
    expect(at(11.2, 10)).toBe(true);
    expect(at(10, 8.8)).toBe(true);
    expect(at(11.2, 10.6)).toBe(false);
    expect(at(11.6, 10.6)).toBe(true);
  });
  it('takes away copper that reaches nothing of its net, and says when a zone is empty', () => {
    const r = B.fillZones(bare(`${pad(2, 10, 10)} ${zone()}`), RULES);
    expect(r.filled).toBe(0);
    expect(r.empty).toEqual(['GND']);
    expect(copper(B.fillZones(bare(`${pad(2, 10, 10)} ${zone(' (island_removal_mode 1)')}`), RULES).root)).toHaveLength(1);
  });
  it('leaves no copper thinner than the zone allows', () => {
    // Two pads 1 mm apart: 0.4 mm is left between their clearances.
    const two = (min: number) => copper(B.fillZones(bare(`${pad(2, 8.5, 10)} ${pad(2, 11.5, 10, 'R2')} ${pad(1, 3, 3, 'R3')} ${zone('', min)}`), RULES).root).some((p) => p.contains({ x: 10, y: 10 }));
    expect(two(0.25)).toBe(true);
    expect(two(0.6)).toBe(false);
  });
  it('stays out of keepout areas', () => {
    const keep = '(zone (net 0) (net_name "") (layer "F.Cu") (uuid "k") (hatch edge 0.5) (keepout (tracks allowed) (vias allowed) (pads allowed) (copperpour not_allowed) (footprints allowed)) (polygon (pts (xy 12 12) (xy 18 12) (xy 18 18) (xy 12 18))))';
    const r = B.fillZones(bare(`${pad(1, 4, 4)} ${zone()} ${keep}`), RULES).root;
    const c = B.buildBoardView(r).zones.flatMap((z) => z.filled.map((f) => new B.FastPoly(f.pts)));
    expect(c.some((p) => p.contains({ x: 15, y: 15 }))).toBe(false);
    expect(c.some((p) => p.contains({ x: 11.5, y: 15 }))).toBe(true);
  });
  it('takes the widest clearance any net class asks for', () => {
    const pro = JSON.parse(project('led-indicator').pro) as { net_settings: { classes: unknown[] } };
    pro.net_settings.classes.push({ name: 'Mains', clearance: 3 });
    expect(fillRulesOf(JSON.stringify(pro)).clearance).toBe(3);
  });
});

describe('Gerber and drill files', () => {
  const root = B.fillZones(B.parseBoard(project('esp32-starter').board), RULES).root;
  const view = B.buildBoardView(root);
  const files = fabricationFiles(root, O);
  it('writes every layer a manufacturer needs, each saying what it is', () => {
    for (const [f, is] of [['F_Cu', 'Copper,L1,Top'], ['B_Cu', 'Copper,L2,Bot'], ['F_Mask', 'Soldermask,Top'], ['B_Mask', 'Soldermask,Bot'], ['F_Silkscreen', 'Legend,Top'], ['Edge_Cuts', 'Profile,NP']] as const) {
      const g = readGerber(files[`b-${f}.gbr`]!);
      expect(g.fileFunction).toBe(is);
      expect(g.problems).toEqual([]);
    }
    expect(files['b-PTH.drl']).toBeDefined();
    expect(JSON.parse(files['b-job.gbrjob']!)).toMatchObject({ GeneralSpecs: { LayerNumber: 2 } });
  });
  it('reads back as the same copper: every pad and track where the board has it', () => {
    const top = readGerber(files['b-F_Cu.gbr']!);
    const bottom = readGerber(files['b-B_Cu.gbr']!);
    for (const fp of view.footprints) for (const p of fp.pads) if (p.kind === 'thru_hole') expect(on(top, p.at) && on(bottom, p.at)).toBe(true);
    for (const t of view.tracks) expect(on(t.layer === 'F.Cu' ? top : bottom, { x: (t.pts[0]!.x + t.pts[1]!.x) / 2, y: (t.pts[0]!.y + t.pts[1]!.y) / 2 })).toBe(true);
  });
  it('drills every hole once, in the right place and size', () => {
    const want = view.footprints.flatMap((f) => f.pads.filter((p) => p.drill)).length + view.vias.length;
    const hits = Object.entries(files).filter(([n]) => n.endsWith('.drl')).flatMap(([, t]) => readDrill(t).hits);
    expect(hits).toHaveLength(want);
    for (const v of view.vias) expect(hits.some((h) => Math.hypot(h.a.x - v.at.x, h.a.y - v.at.y) < 1e-3 && Math.abs(h.d - v.drill) < 1e-3)).toBe(true);
  });
  it('writes slots, and keeps holes with no copper apart', () => {
    const v = B.buildBoardView(bare('(footprint "x:J" (layer "F.Cu") (uuid "j") (at 10 10 90) (property "Reference" "J1" (at 0 0) (layer "F.SilkS")) (pad "1" thru_hole oval (at 0 0 90) (size 2 3) (drill oval 1 2) (layers "*.Cu" "*.Mask") (net 2 "SIG")) (pad "" np_thru_hole circle (at 4 0 90) (size 3 3) (drill 3) (layers "*.Cu" "*.Mask")))'));
    const d = drillFiles(v, O);
    const slot = readDrill(d['b-PTH.drl']!).hits[0]!;
    expect(slot.d).toBeCloseTo(1, 6);
    // Turned a quarter: the slot lies along x.
    expect(Math.abs(slot.a.x - slot.b.x)).toBeCloseTo(1, 4);
    const npth = readDrill(d['b-NPTH.drl']!);
    expect(npth.plated).toBe(false);
    expect(npth.hits[0]).toMatchObject({ d: 3 });
    expect(npth.hits[0]!.a.y).toBeCloseTo(6, 4);
  });
  it('draws any pad shape as it is', () => {
    const r = bare('(footprint "x:U" (layer "F.Cu") (uuid "u") (at 10 10 30) (property "Reference" "U1" (at 0 0) (layer "F.SilkS")) (pad "1" smd roundrect (at 0 0 30) (size 4 2) (layers "F.Cu" "F.Mask") (roundrect_rratio 0.25) (net 2 "SIG")))');
    const v = B.buildBoardView(r);
    const g = readGerber(fabricationFiles(r, O)['b-F_Cu.gbr']!);
    for (let x = 7; x <= 13; x += 0.17) for (let y = 7; y <= 13; y += 0.17) {
      const d = B.ptShapeDist({ x, y }, v.footprints[0]!.pads[0]!.copper);
      if (Math.abs(d) > 0.01) expect(on(g, { x, y })).toBe(d < 0);
    }
  });
});

describe('text as strokes', () => {
  const box = (s: B.Pt[][]) => ({ x0: Math.min(...s.flat().map((p) => p.x)), x1: Math.max(...s.flat().map((p) => p.x)), y0: Math.min(...s.flat().map((p) => p.y)), y1: Math.max(...s.flat().map((p) => p.y)) });
  it('is as tall as asked and sits where it is told to', () => {
    const mid = box(textStrokes({ text: 'H', pts: [{ x: 5, y: 5 }], textSize: 2 }));
    expect(mid.y1 - mid.y0).toBeCloseTo(2, 6);
    expect((mid.x0 + mid.x1) / 2).toBeCloseTo(5, 6);
    expect(box(textStrokes({ text: 'H', pts: [{ x: 5, y: 5 }], textSize: 2, justify: ['left', 'bottom'] }))).toMatchObject({ x0: 5, y1: 5 });
  });
  it('mirrors for the back, and has a drawing for every printable character', () => {
    const L = textStrokes({ text: 'L', pts: [{ x: 0, y: 0 }], textSize: 1, mirror: true })[0]!;
    expect(L[0]!.x).toBeGreaterThan(L[2]!.x);
    const unknown = JSON.stringify(textStrokes({ text: '漢', pts: [{ x: 0, y: 0 }] }));
    for (let c = 33; c < 127; c++) {
      const s = textStrokes({ text: String.fromCharCode(c), pts: [{ x: 0, y: 0 }] });
      expect(s.length).toBeGreaterThan(0);
      expect(JSON.stringify(s)).not.toBe(unknown);
    }
  });
});

describe('the manufacturing package made in the page', () => {
  it('has every file, and is not ready while something is wrong', async () => {
    const p = project('led-indicator');
    const r = await manufacturingPackage({ base: 'led', board: p.board, project: p.pro, design: null, netlist: { error: 'none' }, capabilities: null, now: O.date });
    expect(r.report.checks.find((c) => c.id === 'outputs')?.status).toBe('pass');
    expect(r.report.checks.find((c) => c.id === 'outline')?.status).toBe('pass');
    expect(r.report.files).toEqual(expect.arrayContaining(['led-F_Cu.gbr', 'led-PTH.drl', 'led-positions.csv', 'READINESS-REPORT.txt']));
    const none = await manufacturingPackage({ base: 'led', board: B.boardText(bare('')).replace(/\(gr_rect[\s\S]*?\(uuid "e"\)\s*\)/, ''), project: p.pro, design: null, netlist: { error: 'none' }, capabilities: null, now: O.date });
    expect(none.report.ready).toBe(false);
  });
});
