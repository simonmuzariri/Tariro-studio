#!/usr/bin/env node
/**
 * Builds the workbench's part catalogue from the models in workbench-parts/catalogue/ (made with the
 * tariro-workbench-parts skill): a picture of each part (workbench-parts/catalogue/thumbs/<file>.png)
 * and packages/app/src/renderer/src/bench/catalogueData.ts, which lists each part's name, group, size
 * and pins (read from the model's `pin_*` anchor nodes).
 *
 * Run after adding or changing a model:  node scripts/workbench-catalogue.mjs
 * Needs the repository's own playwright and three (npm install has them); CHROME=/path/to/chrome uses
 * that browser instead of playwright's own.
 */
import { createServer } from 'node:http';
import { readFileSync, readdirSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'workbench-parts/catalogue');
const THUMBS = join(DIR, 'thumbs');
const OUT = join(ROOT, 'packages/core/src/parts/catalogueData.ts');
const meta = JSON.parse(readFileSync(join(DIR, 'catalogue.json'), 'utf8'));

const HTML = `<!DOCTYPE html><html><body style="margin:0;background:transparent">
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
<script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
const S = 256;
const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
r.setSize(S, S); r.setClearColor(0x000000, 0);
r.toneMapping = THREE.ACESFilmicToneMapping; r.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(r.domElement);
const scene = new THREE.Scene();
scene.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture;
const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(0.5, 1, 0.7); scene.add(sun);
const cam = new THREE.PerspectiveCamera(26, 1, 0.0005, 20);
window.shoot = async (file, leads) => {
  const g = await new GLTFLoader().loadAsync('/parts/' + file);
  scene.add(g.scene);
  g.scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(g.scene);
  const c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const dir = new THREE.Vector3(0.55, 0.75, 1).normalize();
  cam.position.copy(c).addScaledVector(dir, sphere.radius / Math.sin(THREE.MathUtils.degToRad(13)) * 1.02);
  cam.near = sphere.radius / 50; cam.far = sphere.radius * 20; cam.updateProjectionMatrix();
  cam.lookAt(c);
  r.render(scene, cam);
  const png = r.domElement.toDataURL('image/png');
  const pins = [];
  g.scene.traverse((o) => {
    // A part with "leads": true in catalogue.json is wired by its own coloured leads: their ends are its pins.
    const name = o.name.startsWith('pin_') ? o.name.slice(4) : leads && /^wire_[A-Z]+$/.test(o.name) ? o.name.slice(5) : undefined;
    if (!name) return;
    const p = o.getWorldPosition(new THREE.Vector3());
    pins.push({ name, at: [p.x, p.y, p.z], extras: o.userData });
  });
  const extras = g.scene.userData ?? {};
  scene.remove(g.scene);
  return { png, pins, min: box.min.toArray(), max: box.max.toArray(), size: size.toArray(), extras };
};
window.READY = true;
</script></body></html>`;

const TYPES = { '.js': 'text/javascript', '.glb': 'model/gltf-binary', '.html': 'text/html' };
const server = createServer((req, res) => {
  const url = decodeURIComponent((req.url ?? '/').split('?')[0]);
  let file;
  if (url === '/' || url === '/index.html') return res.end(HTML);
  if (url.startsWith('/three/')) file = join(ROOT, 'node_modules/three', url.slice('/three/'.length));
  else if (url.startsWith('/parts/')) file = join(DIR, url.slice('/parts/'.length));
  if (!file || !existsSync(file)) return void res.writeHead(404).end();
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise((ok) => server.listen(0, ok));
const port = server.address().port;

const files = readdirSync(DIR).filter((f) => f.endsWith('.glb')).sort();
const missing = files.filter((f) => !meta[f]);
if (missing.length) throw new Error(`No entry in catalogue.json for: ${missing.join(', ')}`);
mkdirSync(THUMBS, { recursive: true });
const browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}), args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 256, height: 256 } });
page.on('console', (m) => m.type() === 'error' && console.error(m.text()));
await page.goto(`http://localhost:${port}/`);
await page.waitForFunction('window.READY');

/** Pin kinds (the models' anchor `kind`) that go into a breadboard hole, and how deep (mm): a lead 4, a header pin 6. */
const LEG_KINDS = { through_hole: 4, male_header_straight: 6, male_header_straight_down: 6, male_header_down: 6, male_header_right_angle: 6, pcb_pin_bent: 4, pcb_pin_straight: 4 };

const r1 = (n) => Math.round(n * 10) / 10;
const entries = [];
for (const file of files) {
  const m = meta[file];
  const shot = await page.evaluate(([f, leads]) => globalThis.shoot(f, leads), [file, !!m.leads]);
  writeFileSync(join(THUMBS, file.replace(/\.glb$/, '.png')), Buffer.from(shot.png.split(',')[1], 'base64'));
  // The part's frame: millimetres, Y up, the origin in the middle of its footprint on the table.
  const mm = shot.size.map((v) => r1(v * 1000));
  const centre = shot.min.map((v, i) => (v + shot.max[i]) / 2);
  const used = new Set();
  const pins = [];
  const legKinds = new Map();
  for (const p of shot.pins) {
    let id = p.name.replace(/[^A-Za-z0-9_+-]/g, '').slice(0, 12) || 'P';
    for (let n = 2; used.has(id); n++) id = `${id.slice(0, 10)}_${n}`;
    used.add(id);
    const label = String(p.extras.silkscreen ?? p.extras.pin ?? p.name).slice(0, 40);
    pins.push({ id, name: label, role: roleOf(p.name, p.extras), position: [r1((p.at[0] - centre[0]) * 1000), r1((p.at[1] - shot.min[1]) * 1000), r1((p.at[2] - centre[2]) * 1000)] });
    // Pins that push into a breadboard, grouped by kind and the way they point (not up: those take jumper wires).
    const dir = (p.extras.direction ?? []).map((v) => Math.round(v));
    if (LEG_KINDS[p.extras.kind] !== undefined && dir.length === 3 && dir[1] !== 1) {
      const k = `${p.extras.kind} ${dir.join(',')}`;
      if (!legKinds.has(k)) legKinds.set(k, { pins: [], dir, depth: LEG_KINDS[p.extras.kind] });
      legKinds.get(k).pins.push(id);
    }
  }
  // The biggest such group is the part's breadboard legs (catalogueDef checks they make one row on the grid).
  const legs = m.breadboard === false || m.group === 'Boards' ? undefined : [...legKinds.values()].sort((a, b) => b.pins.length - a.pins.length)[0];
  if (pins.length > 32) {
    console.warn(`${file}: ${pins.length} pins, keeping the first 32`);
    pins.length = 32;
  }
  entries.push({ file, key: m.key, name: m.name, group: m.group, keywords: m.keywords ?? [], description: m.description ?? '', size: mm, pins, behaviour: m.behaviour ?? { model: 'none' }, ...(legs ? { legs } : {}), ...(m.hidden ? { hidden: true } : {}) });
  console.log(`${file}: ${mm.join(' × ')} mm, ${pins.length} pins`);
}
await browser.close();
server.close();

/** A pin's role from its name (the simulator's pin roles). */
function roleOf(name, extras) {
  const n = name.toUpperCase();
  if (/^(GND|G|-|NEG|V-|COM_GND)(_\d+)?$/.test(n) || n.startsWith('GND')) return 'ground';
  if (/^(VCC|VDD|5V|3V3|3\.3V|VIN|V\+|\+|12V|VMOT|VM|POS|\+5V|VS|V)(_\d+)?$/.test(n) || /^(VCC|VIN|5V|3V3)/.test(n)) return 'power';
  if (n.startsWith('SDA')) return 'i2c-sda';
  if (n.startsWith('SCL')) return 'i2c-scl';
  if (/^(DO|D0UT|OUT|DOUT)$/.test(n)) return 'digital-out';
  if (/^(AO|AOUT|A0)$/.test(n)) return 'analog-out';
  if (/^(IN\d*|ENA|ENB|EN|STEP|DIR|SIG|S|DATA|TRIG)$/.test(n)) return 'signal';
  return extras.kind === 'rotation_axis' ? 'signal' : 'signal';
}

const groups = [...new Set(entries.map((e) => e.group))];
writeFileSync(
  OUT,
  `/**
 * The workbench's part catalogue: parts made with the tariro-workbench-parts skill, each a model in
 * workbench-parts/catalogue/ with a picture in its thumbs/ folder. Made by scripts/workbench-catalogue.mjs
 * from the models (sizes in millimetres, pins from their \`pin_*\` anchors): do not edit by hand.
 */
import type { PartBehaviour, PartPin } from './customPart.js';

export interface CatalogueEntry {
  /** The model's file name in workbench-parts/catalogue/. */
  file: string;
  key: string;
  name: string;
  group: string;
  keywords: string[];
  description: string;
  /** Width, height and depth (mm). */
  size: [number, number, number];
  pins: PartPin[];
  behaviour: PartBehaviour;
  /**
   * Pins that push into a breadboard (a header row or a part's leads): their ids, the way their tips
   * point in the model (glTF axes), and how far they go into the holes (mm). Missing: wired from the table.
   */
  legs?: { pins: string[]; dir: [number, number, number]; depth: number };
  /** Kept for projects and examples that use it, but not in the parts list (the same part is built in). */
  hidden?: boolean;
}

export const CATALOGUE_GROUPS: string[] = ${JSON.stringify(groups)};

export const CATALOGUE: CatalogueEntry[] = ${JSON.stringify(entries, null, 1)};
`,
);
console.log(`Wrote ${entries.length} parts to ${OUT}`);
