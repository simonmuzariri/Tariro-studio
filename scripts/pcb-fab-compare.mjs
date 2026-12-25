#!/usr/bin/env node
/* global performance */
/**
 * Compares the zone fills, Gerber and drill files Tariro makes by itself with the PCB engine's for the
 * same boards. Needs the engine (the Flathub build) and a built core (npx tsc -b).
 *
 *   node scripts/pcb-fab-compare.mjs <work folder> [board.kicad_pcb …]
 *
 * DRC=1 also runs the engine's check on our fill (minutes on a slow computer).
 * With no boards named it makes the starter templates. Every layer of both sets is read back
 * (gerber-read.ts) and compared at random points: both on, or both off. Text is drawn in another font,
 * so silkscreen, and copper with writing on it, may differ there.
 */
import { spawnSync } from 'node:child_process';
import { basename, join, resolve } from 'node:path';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fabricationFiles, generateKicadProject, pcbLayout as B, PCB_TEMPLATES, readDrill, readGerber, templateDesign } from '../packages/core/dist/index.js';

const WORK = resolve(process.argv[2] ?? 'fab-compare');
const cli = (...a) => spawnSync('flatpak', ['run', `--filesystem=${WORK}`, '--command=kicad-cli', 'org.kicad.KiCad', ...a], { encoding: 'utf8', timeout: 110_000 });
mkdirSync(WORK, { recursive: true });
let boards = process.argv.slice(3).map((f) => ({ name: basename(f, '.kicad_pcb'), text: readFileSync(f, 'utf8') }));
if (!boards.length)
  boards = PCB_TEMPLATES.map((t) => t.id ?? t)
    .filter((id) => id !== 'blank')
    .map((id) => {
      const { files } = generateKicadProject(templateDesign(id, id));
      return { name: id, text: files[Object.keys(files).find((f) => f.endsWith('.kicad_pcb'))] };
    });

const index = (layer) => {
  const g = new B.GridIndex(1);
  layer.shapes.forEach((s, i) => g.add({ ...s, i }, B.shapeBox(s.shape)));
  return (p) => {
    let on = false;
    for (const s of g.near({ x0: p.x, y0: p.y, x1: p.x, y1: p.y }).sort((a, b) => a.i - b.i)) if (B.ptShapeDist(p, s.shape) <= 0) on = s.dark;
    return on;
  };
};
let bad = 0;
for (const b of boards) {
  const dir = join(WORK, b.name);
  rmSync(join(dir, 'engine'), { recursive: true, force: true });
  mkdirSync(join(dir, 'engine'), { recursive: true });
  let root = B.parseBoard(b.text);
  const t0 = performance.now();
  // KEEP=1: keep the fill the board came with.
  const filled = process.env.KEEP ? { root, filled: 0, empty: [] } : B.fillZones(root, { edgeClearance: 0.5, clearance: 0.2 });
  root = filled.root;
  const t1 = performance.now();
  const files = fabricationFiles(root, { name: b.name, date: '2026-01-01T00:00:00Z' });
  const t2 = performance.now();
  mkdirSync(join(dir, 'ours'), { recursive: true });
  for (const [n, t] of Object.entries(files)) writeFileSync(join(dir, 'ours', n), t);
  // The engine plots the board with the zones we filled: its files should show the same copper.
  const pcb = join(dir, `${b.name}.kicad_pcb`);
  writeFileSync(pcb, B.boardText(root));
  const view = B.buildBoardView(root);
  const layers = B.boardLayers(view);
  const g = cli('pcb', 'export', 'gerbers', '--output', join(dir, 'engine'), '--layers', layers.join(','), pcb);
  const d = cli('pcb', 'export', 'drill', '--output', `${join(dir, 'engine')}/`, '--excellon-separate-th', pcb);
  const drc = process.env.DRC && cli('pcb', 'drc', '--format', 'json', '--severity-all', '--output', join(dir, 'drc.json'), pcb);
  if (g.status || d.status) console.log(b.name, 'ENGINE', g.stderr.slice(-300), d.stderr.slice(-300));
  const theirs = readdirSync(join(dir, 'engine'));
  const box = B.inflate(B.boardBox(view), 1);
  console.log(`\n${b.name}: ${view.zones.length} zones, ${filled.filled} filled${filled.empty.length ? `, empty: ${filled.empty}` : ''} in ${Math.round(t1 - t0)} ms; files in ${Math.round(t2 - t1)} ms`);
  for (const l of layers) {
    const mine = Object.keys(files).find((n) => n.startsWith(`${b.name}-${l.replace('.', '_').replace('SilkS', 'Silkscreen')}`));
// By what the file says it is: a board may give its layers names of its own.
    const does = readGerber(files[mine] ?? '').fileFunction.toLowerCase();
    const their = theirs.find((n) => /\.g/.test(n) && !n.endsWith('job') && readGerber(readFileSync(join(dir, 'engine', n), 'utf8').slice(0, 2000)).fileFunction.toLowerCase() === does);
    if (!mine || !their) { console.log(`  ${l}: missing (${mine}, ${their})`); bad++; continue; }
    const A = readGerber(files[mine]);
    const E = readGerber(readFileSync(join(dir, 'engine', their), 'utf8'));
    const [a, e] = [index(A), index(E)];
    let [on, differ, both] = [0, 0, 0];
    const at = [];
    let seed = 7;
    const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
    for (let i = 0; i < 15000; i++) {
      const p = { x: box.x0 + rnd() * (box.x1 - box.x0), y: box.y0 + rnd() * (box.y1 - box.y0) };
      const [x, y] = [a(p), e(p)];
      if (x || y) on++;
      if (x && y) both++;
      if (x !== y) { differ++; if (at.length < 3) at.push(`${p.x.toFixed(2)},${p.y.toFixed(2)}${x ? '+' : '-'}`); }
    }
    const share = on ? differ / on : 0;
    const wrong = !l.includes('Silk') && share > 0.01 && differ > 12;
    if (wrong) bad++;
    console.log(`  ${wrong ? 'BAD ' : 'ok  '}${l}: ${both} points on in both, ${differ} differ (${(share * 100).toFixed(2)}%) ${at.join(' ')} ${A.problems.concat(E.problems).join(' ')}`);
  }
  const holes = (names, read) => names.filter((n) => n.endsWith('.drl')).flatMap((n) => readDrill(read(n)).hits);
  const near = (p, q) => Math.hypot(p.x - q.x, p.y - q.y) < 0.002;
  const alike = (g, h) => Math.abs(g.d - h.d) < 0.002 && ((near(g.a, h.a) && near(g.b, h.b)) || (near(g.a, h.b) && near(g.b, h.a)));
  const [mh, eh] = [holes(Object.keys(files), (n) => files[n]), holes(theirs, (n) => readFileSync(join(dir, 'engine', n), 'utf8'))];
  const lone = (a, b) => a.filter((g) => !b.some((h) => alike(g, h)));
  const same = mh.length === eh.length && !lone(mh, eh).length && !lone(eh, mh).length;
  if (!same) bad++;
  console.log(`  ${same ? 'ok  ' : 'BAD '}holes: ${mh.length} and ${eh.length}${same ? '' : ` ${JSON.stringify([lone(mh, eh).slice(0, 2), lone(eh, mh).slice(0, 2)])}`}`);
  if (process.env.DRC) try {
    const r = JSON.parse(readFileSync(join(dir, 'drc.json'), 'utf8'));
    const types = {};
    for (const v of r.violations) if (v.severity === 'error') types[v.type] = (types[v.type] ?? 0) + 1;
    console.log(`  engine's check of our fill: ${JSON.stringify(types)}, ${r.unconnected_items.length} unrouted`);
  } catch { console.log('  no check report', drc?.stderr?.slice(-200)); }
}
console.log(bad ? `\n${bad} differ` : '\nall the same');
process.exit(bad ? 1 : 0);
