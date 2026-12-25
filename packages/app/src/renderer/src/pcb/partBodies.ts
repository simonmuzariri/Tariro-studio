/**
 * The bodies of PCB parts in 3D, for the pictures in the part list and on the board (partPictures.ts).
 * Where the workbench has a model that fits the footprint (LED, resistor, button, buzzer, light sensor,
 * OLED) it is that very model; every other package is built here in the same materials: moulded epoxy,
 * tinned legs, gold pins, aluminium cans, solder mask.
 *
 * Millimetres, in the footprint's own frame: x to the right, z where the footprint's y grows, y up,
 * the board's surface at y = 0.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { resistorBandColours, threeFigureCode, type LookBox, type LookPad, type PartLook } from '@tariro-studio/core';
import { loadGlb } from '../bench/glb';
import { BASIC_MODELS } from '../bench/basicModels';
import oledUrl from '@workbench-parts/catalogue/oled-096-ssd1306.glb?url';

/** A canvas to paint labels on: the pictures are made in a worker, which has no page to make one from. */
const canvasOf = () => (typeof document === 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas')) as HTMLCanvasElement;

// ── materials (shared; nothing here is changed after it is made) ──

const std = (color: string, roughness: number, metalness = 0, more: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...more });
const M = {
  epoxy: std('#25272b', 0.62),
  epoxyDark: std('#141518', 0.7),
  tin: std('#c9ccd1', 0.28, 1),
  steel: std('#b9bdc4', 0.34, 1),
  aluminium: std('#d3d6da', 0.4, 0.9),
  gold: std('#dcb04c', 0.26, 1),
  brass: std('#c79a45', 0.32, 1),
  copper: std('#b9703f', 0.35, 1),
  black: std('#1b1c1f', 0.5),
  hole: std('#08090a', 0.9),
  ivory: std('#ece4d2', 0.5),
  white: std('#f1f1ee', 0.45),
  ceramic: std('#e9e6df', 0.55),
  tan: std('#b98d5c', 0.5),
  green: std('#2f9155', 0.42),
  blue: std('#2f62b8', 0.42),
  mask: std('#0f5a34', 0.38),
  maskBlack: std('#17191d', 0.42),
  maskPurple: std('#4b2a78', 0.4),
  grey: std('#8d9198', 0.5),
};
const TONES: Record<string, string> = { orange: '#c8782c', tan: '#c39a63', blue: '#2b5fae', red: '#b3282b' };

// ── small shapes ──

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  return m;
}
const slab = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, r = 0.15) => mesh(r > 0 ? new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.1, h / 2.1, d / 2.1)) : new THREE.BoxGeometry(w, h, d), mat, x, y, z);
const tube = (r: number, h: number, mat: THREE.Material, x: number, y: number, z: number, seg = 28) => mesh(new THREE.CylinderGeometry(r, r, h, seg), mat, x, y, z);

/** A moulded package: walls that lean in to the top and bottom from the parting line half way up. */
function moulded(b: LookBox, y0: number, h: number, mat: THREE.Material, lean = 0.12): THREE.Mesh {
  const w = b.x1 - b.x0;
  const d = b.y1 - b.y0;
  const e = Math.min(h * lean, w / 6, d / 6);
  const s = new THREE.Shape([new THREE.Vector2(-w / 2 + e, -d / 2 + e), new THREE.Vector2(w / 2 - e, -d / 2 + e), new THREE.Vector2(w / 2 - e, d / 2 - e), new THREE.Vector2(-w / 2 + e, d / 2 - e)]);
  const line = h * 0.06;
  const g = new THREE.ExtrudeGeometry(s, { depth: line, bevelEnabled: true, bevelThickness: (h - line) / 2, bevelSize: e, bevelSegments: 1, steps: 1 });
  g.rotateX(-Math.PI / 2);
  return mesh(g, mat, (b.x0 + b.x1) / 2, y0 + (h - line) / 2, (b.y0 + b.y1) / 2);
}

/** A strip of metal bent along a path (x outward, y up), `width` wide, starting at the origin of a group. */
function bent(path: Array<[number, number]>, thick: number, width: number, mat: THREE.Material): THREE.Mesh {
  const up: THREE.Vector2[] = [];
  const down: THREE.Vector2[] = [];
  path.forEach(([x, y], i) => {
    const a = path[Math.max(0, i - 1)]!;
    const b = path[Math.min(path.length - 1, i + 1)]!;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const n: [number, number] = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
    up.push(new THREE.Vector2(x + (n[0] * thick) / 2, y + (n[1] * thick) / 2));
    down.push(new THREE.Vector2(x - (n[0] * thick) / 2, y - (n[1] * thick) / 2));
  });
  const g = new THREE.ExtrudeGeometry(new THREE.Shape([...up, ...down.reverse()]), { depth: width, bevelEnabled: false });
  g.translate(0, 0, -width / 2);
  return mesh(g, mat);
}

/** Words painted on a flat face lying on top of a part. */
function print(text: string, w: number, d: number, x: number, y: number, z: number, opts: { colour?: string; turn?: boolean; lines?: number; stand?: boolean } = {}): THREE.Object3D | null {
  const words = text.trim();
  if (!words || w <= 0.2 || d <= 0.2) return null;
  const lines = opts.lines && words.length > 9 && words.includes(' ') ? words.split(' ').slice(0, opts.lines) : [words.slice(0, 18)];
  const long = opts.turn ? d : w;
  const short = opts.turn ? w : d;
  const c = canvasOf();
  c.width = 512;
  c.height = Math.max(32, Math.min(512, Math.round((512 * short) / long)));
  const g = c.getContext('2d')!;
  let size = (c.height / lines.length) * 0.8;
  g.font = `600 ${size}px Arial, sans-serif`;
  const widest = Math.max(...lines.map((l) => g.measureText(l).width));
  if (widest > 480) size *= 480 / widest;
  g.font = `600 ${size}px Arial, sans-serif`;
  g.fillStyle = opts.colour ?? '#c4c7cc';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  lines.forEach((l, i) => g.fillText(l, 256, c.height / 2 + (i - (lines.length - 1) / 2) * size * 1.15));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(long, short), new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.6, depthWrite: false }));
  m.userData.own = true;
  const holder = new THREE.Group();
  if (!opts.stand) m.rotation.x = -Math.PI / 2;
  holder.add(m);
  if (opts.turn) holder.rotation.y = Math.PI / 2;
  holder.position.set(x, y, z);
  return holder;
}

// ── the parts ──

const mid = (b: LookBox) => ({ x: (b.x0 + b.x1) / 2, z: (b.y0 + b.y1) / 2, w: b.x1 - b.x0, d: b.y1 - b.y0 });
/** Straight round legs from the body down through the holes. */
function legs(g: THREE.Group, pads: LookPad[], from: number, r = 0.27, mat: THREE.Material = M.tin) {
  for (const p of pads) if (p.hole) g.add(tube(r, from + 3.2, mat, p.x, (from - 3.2) / 2, p.y, 12));
}
/** Two pads the long way round: where the middle is, how far apart, and the turn that lays x along them. */
function along(pads: LookPad[]) {
  const a = pads[0] ?? { x: 0, y: 0 };
  const b = pads[1] ?? { x: a.x + 5, y: a.y };
  return { x: (a.x + b.x) / 2, z: (a.y + b.y) / 2, span: Math.hypot(b.x - a.x, b.y - a.y), turn: -Math.atan2(b.y - a.y, b.x - a.x) };
}

/** A workbench model, its first pin at the origin and its pins along x, laid onto the footprint. */
async function benchModel(url: string, pads: LookPad[], pinSpan: number, opts: { flip?: boolean; scale?: number } = {}): Promise<{ holder: THREE.Group; root: THREE.Object3D }> {
  const src = await loadGlb(url);
  const root = src.clone(true);
  root.scale.setScalar(1000 * (opts.scale ?? 1));
  root.position.x = (-pinSpan / 2) * (opts.scale ?? 1);
  const at = along(pads);
  const holder = new THREE.Group();
  holder.add(root);
  holder.position.set(at.x, 0, at.z);
  holder.rotation.y = at.turn + (opts.flip ? Math.PI : 0);
  return { holder, root };
}
function repaint(root: THREE.Object3D, name: string, change: (m: THREE.MeshStandardMaterial) => void) {
  const m = root.getObjectByName(name) as THREE.Mesh | undefined;
  if (!m?.isMesh || Array.isArray(m.material)) return;
  const own = (m.material as THREE.MeshStandardMaterial).clone();
  change(own);
  m.material = own;
  m.userData.ownMaterial = true;
}

/** A body turned on a lathe, lying along x between two wires that bend down into the holes. */
function axial(look: PartLook): THREE.Group {
  const g = new THREE.Group();
  const at = along(look.pads);
  const l = Math.min(look.body.x1 - look.body.x0, at.span - 1.4);
  const r = (look.body.y1 - look.body.y0) / 2;
  const y = r + 0.25;
  const diode = look.kind === 'diode';
  const glass = look.tone === 'glass';
  const c = canvasOf();
  c.width = 512;
  c.height = 32;
  const p = c.getContext('2d')!;
  p.fillStyle = glass ? '#b4532a' : diode ? '#1d1e21' : look.kind === 'inductor' ? '#5f8f6b' : '#d6bd8b';
  p.fillRect(0, 0, 512, 32);
  if (diode) {
    p.fillStyle = glass ? '#17181a' : '#d7d9dc';
    p.fillRect(60, 0, 58, 32);
  } else resistorBandColours(look.marking).forEach((col, i) => ((p.fillStyle = col), p.fillRect([110, 185, 260, 375][i]!, 0, 42, 32)));
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  // Along the body the picture runs the way v does on a lathe.
  tex.center.set(0.5, 0.5);
  tex.rotation = Math.PI / 2;
  const dog = diode ? [[0, r * 0.96], [0.06, r], [0.94, r], [1, r * 0.96]] : [[0, r * 0.7], [0.03, r * 0.95], [0.12, r], [0.24, r * 0.95], [0.3, r * 0.84], [0.7, r * 0.84], [0.76, r * 0.95], [0.88, r], [0.97, r * 0.95], [1, r * 0.7]];
  const profile = [new THREE.Vector2(0, -l / 2), ...dog.map(([t, rr]) => new THREE.Vector2(rr, -l / 2 + t! * l)), new THREE.Vector2(0, l / 2)];
  const geo = new THREE.LatheGeometry(profile, 32);
  const pos = geo.attributes.position!;
  const uv = geo.attributes.uv!;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, uv.getX(i), pos.getY(i) / l + 0.5);
  const body = mesh(geo, new THREE.MeshPhysicalMaterial({ map: tex, roughness: glass ? 0.12 : 0.42, clearcoat: diode && !glass ? 0 : 0.5, clearcoatRoughness: 0.3 }), 0, y, 0);
  body.userData.own = true;
  body.rotation.z = -Math.PI / 2;
  g.add(body);
  const wire = diode && !glass ? 0.38 : 0.27;
  for (const s of [-1, 1]) {
    const x = (s * at.span) / 2;
    const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(s * l * 0.48, y, 0), new THREE.Vector3(x - s * 0.55, y, 0), new THREE.Vector3(x - s * 0.12, y - 0.14, 0), new THREE.Vector3(x, y - 0.6, 0), new THREE.Vector3(x, -3.2, 0)], false, 'catmullrom', 0.15);
    g.add(mesh(new THREE.TubeGeometry(curve, 26, wire, 10), M.tin));
  }
  g.position.set(at.x, 0, at.z);
  g.rotation.y = at.turn;
  return g;
}

function can(look: PartLook): THREE.Group {
  const g = new THREE.Group();
  const b = mid(look.body);
  const r = b.w / 2;
  const h = look.height;
  const smd = look.kind === 'smd-can';
  const coil = look.tone === 'coil';
  const y0 = smd ? 1.2 : 0.4;
  const c = canvasOf();
  c.width = 1024;
  c.height = 256;
  const p = c.getContext('2d')!;
  p.fillStyle = smd ? '#c9ccd0' : coil ? '#202226' : '#1c2440';
  p.fillRect(0, 0, 1024, 256);
  if (!smd && !coil) {
    // The stripe down the minus side, and the value on the other.
    p.fillStyle = '#b9bfce';
    p.fillRect(430, 0, 164, 256);
    p.fillStyle = '#1c2440';
    for (let i = 0; i < 4; i++) p.fillRect(474, 26 + i * 62, 76, 16);
    p.fillStyle = '#e3e6ee';
    // Written up the can, as it is on the real one.
    p.font = '600 74px Arial, sans-serif';
    p.textAlign = 'center';
    p.textBaseline = 'middle';
    const words = look.marking.replace(/^(\d+(?:\.\d+)?)u$/, '$1 µF').slice(0, 9);
    for (const x of [120, 300, 720, 900]) {
      p.save();
      p.translate(x, 128);
      p.scale((r * 2 * Math.PI * 256) / (h * 1024) > 0 ? (h * 1024) / (r * 2 * Math.PI * 256) : 1, 1);
      p.rotate(-Math.PI / 2);
      p.scale(0.62, 0.62);
      p.fillText(words, 0, 0);
      p.restore();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  const e = Math.min(0.55, r * 0.18);
  const profile = [[r * 0.9, 0], [r, e * 0.6], [r, h * 0.08], [r * 0.95, h * 0.12], [r, h * 0.17], [r, h - e], [r * 0.985, h - e * 0.35], [r - e * 0.7, h]].map(([x, y]) => new THREE.Vector2(x, y));
  const geo = new THREE.LatheGeometry(profile, 56);
  const pos = geo.attributes.position!;
  const uv = geo.attributes.uv!;
  for (let i = 0; i < pos.count; i++) uv.setY(i, pos.getY(i) / h);
  const sleeve = mesh(geo, new THREE.MeshStandardMaterial({ map: tex, roughness: smd ? 0.32 : 0.38, metalness: smd ? 0.85 : 0 }), 0, y0, 0);
  sleeve.userData.own = true;
  g.add(sleeve);
  g.add(tube(r - e * 0.7, 0.06, coil ? M.black : M.aluminium, 0, y0 + h - 0.06, 0, 48));
  if (smd) {
    // The black mark over the minus side.
    const cap = mesh(new THREE.CylinderGeometry(r - e * 0.75, r - e * 0.75, 0.04, 40, 1, false, Math.PI, Math.PI * 0.62), M.black, 0, y0 + h, 0);
    cap.rotation.y = -Math.PI * 0.31 + Math.PI;
    g.add(cap, slab(b.w * 1.03, 1.2, b.w * 1.03, M.black, 0, 0.62, 0, 0.3));
    for (const s of [-1, 1]) g.add(slab(b.w * 0.28, 0.16, 0.9, M.tin, s * b.w * 0.58, 0.1, 0, 0));
  } else if (!coil) {
    for (const a of [0, Math.PI / 2]) {
      const cut = slab(r * 1.25, 0.05, 0.16, M.grey, 0, y0 + h - 0.02, 0, 0);
      cut.rotation.y = a + Math.PI / 4;
      g.add(cut);
    }
  } else g.add(tube(r * 0.45, 0.1, M.grey, 0, y0 + h, 0));
  const at = look.pads.length > 1 && !smd ? along(look.pads) : { x: b.x, z: b.z, turn: look.pads.length > 1 ? along(look.pads).turn : 0 };
  g.position.set(at.x, 0, at.z);
  g.rotation.y = at.turn;
  const all = new THREE.Group();
  all.add(g);
  legs(all, look.pads, 1);
  return all;
}

/** Gull-wing legs from the body's nearest wall out to each pad. */
function gullwing(look: PartLook): THREE.Group {
  const g = new THREE.Group();
  const b = look.body;
  const m = mid(b);
  const h = look.height;
  const tab = look.tone === 'tab';
  const y0 = 0.12;
  g.add(moulded(b, y0, h, M.epoxy));
  const smallest = Math.min(...look.pads.map((p) => Math.min(p.w, p.h)), 3);
  for (const p of look.pads) {
    const inside = p.x > b.x0 + 0.4 && p.x < b.x1 - 0.4 && p.y > b.y0 + 0.4 && p.y < b.y1 - 0.4;
    if (inside && !(tab && p.w > 4)) continue;
    if (tab && p.w > 4) {
      g.add(slab(p.w * 0.9, 0.5, p.h * 0.92, M.tin, p.x + p.w * 0.06, 0.26, p.y, 0.1));
      continue;
    }
    const ox = Math.max(b.x0 - p.x, 0, p.x - b.x1);
    const oy = Math.max(b.y0 - p.y, 0, p.y - b.y1);
    const sideways = ox >= oy;
    const wall = sideways ? (p.x < m.x ? b.x0 : b.x1) : p.y < m.z ? b.y0 : b.y1;
    const reach = Math.max(0.35, Math.abs((sideways ? p.x : p.y) - wall) + (sideways ? p.w : p.h) * 0.22);
    const width = Math.min((sideways ? p.h : p.w) * 0.72, look.pads.length > 8 ? smallest * 0.8 : 3);
    const t = Math.min(0.2, h * 0.16);
    const top = y0 + h * (tab ? 0.35 : 0.5);
    const foot = Math.min(reach * 0.45, 0.8);
    const leg = bent([[-0.15, top], [reach - foot - Math.min(0.28, reach * 0.25), top], [reach - foot, t], [reach, t * 0.6]], t, width, M.tin);
    const holder = new THREE.Group();
    holder.add(leg);
    holder.rotation.y = sideways ? (p.x < m.x ? Math.PI : 0) : p.y < m.z ? Math.PI / 2 : -Math.PI / 2;
    holder.position.set(sideways ? wall : p.x, 0, sideways ? p.y : wall);
    g.add(holder);
  }
  const y = y0 + h + 0.012;
  if (look.tone === 'band') g.add(slab(m.w * 0.14, 0.02, m.d * 0.82, M.ceramic, b.x0 + m.w * 0.22, y - 0.005, m.z, 0));
  else if (look.pads.length > 3) dot(g, b, look.pads, y, Math.min(m.w, m.d) * 0.055);
  const turn = m.d > m.w * 1.15;
  const w = m.w * (turn ? 0.5 : 0.74);
  add(g, print(look.marking, w, m.d * (turn ? 0.74 : 0.42), m.x, y, m.z, { turn }));
  return g;
}
/** The dimple by pin 1. */
function dot(g: THREE.Group, b: LookBox, pads: LookPad[], y: number, r: number) {
  const one = pads.find((p) => /^A?1$/.test(p.number)) ?? pads[0];
  if (!one) return;
  const inset = r * 3.4;
  const x = Math.min(b.x1 - inset, Math.max(b.x0 + inset, one.x));
  const z = Math.min(b.y1 - inset, Math.max(b.y0 + inset, one.y));
  g.add(tube(r, 0.02, M.grey, x, y - 0.006, z));
}
const add = (g: THREE.Group, o: THREE.Object3D | null) => void (o && g.add(o));

function dip(look: PartLook): THREE.Group {
  const g = new THREE.Group();
  const b = look.body;
  const m = mid(b);
  const y0 = 0.55;
  const h = 3.5;
  g.add(moulded(b, y0, h, M.epoxy, 0.1));
  // The notch at the pin 1 end.
  const one = look.pads.find((p) => p.number === '1') ?? { x: b.x0, y: b.y0 };
  const upright = m.d >= m.w || look.pads.length <= 8;
  const end = upright ? (one.y < m.z ? b.y0 : b.y1) : one.x < m.x ? b.x0 : b.x1;
  const inward = upright ? (one.y < m.z ? 1 : -1) : one.x < m.x ? 1 : -1;
  const notch = tube(0.8, 0.05, M.epoxyDark, upright ? m.x : end + inward * 1.25, y0 + h - 0.01, upright ? end + inward * 1.25 : m.z);
  g.add(notch);
  dot(g, b, look.pads, y0 + h + 0.012, 0.42);
  for (const p of look.pads) {
    const left = p.x < m.x;
    const wall = left ? b.x0 : b.x1;
    const reach = Math.abs(p.x - wall);
    const leg = bent([[-0.2, 2.1], [reach - 0.25, 2.1], [reach, 1.8], [reach, 0]], 0.27, 1.45, M.tin);
    const thin = bent([[reach, 0.4], [reach, -3.2]], 0.27, 0.5, M.tin);
    const holder = new THREE.Group();
    holder.add(leg, thin);
    holder.rotation.y = left ? Math.PI : 0;
    holder.position.set(wall, 0, p.y);
    g.add(holder);
  }
  add(g, print(look.marking, m.w * (upright ? 0.42 : 0.7), m.d * (upright ? 0.66 : 0.4), m.x, y0 + h + 0.014, m.z + (upright ? inward * 0.5 : 0), { turn: upright }));
  return g;
}

function to92(look: PartLook): THREE.Group {
  const g = new THREE.Group();
  const xs = look.pads.map((p) => p.x);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cz = look.pads[Math.floor(look.pads.length / 2)]?.y ?? 0;
  const r = 2.35;
  const flat = 1.35;
  const s = new THREE.Shape();
  const a = Math.asin(flat / r);
  s.absarc(0, 0, r, -a, Math.PI + a, false);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: 4.3, bevelEnabled: true, bevelThickness: 0.15, bevelSize: 0.15, bevelSegments: 2, curveSegments: 36 });
  geo.rotateX(-Math.PI / 2);
  g.add(mesh(geo, M.epoxy, cx, 1.8, cz));
  add(g, print(look.marking, 3.4, 1.7, cx, 4.3, cz + flat + 0.17, { stand: true }));
  for (const p of look.pads) g.add(slab(0.42, 5.2, 0.42, M.tin, p.x, -0.6, p.y, 0));
  return g;
}

function to220(look: PartLook): THREE.Group {
  const g = new THREE.Group();
  const xs = look.pads.map((p) => p.x);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const up = new THREE.Group();
  // Built standing: plastic in front (+z), the metal tab behind it.
  up.add(moulded({ x0: -5, x1: 5, y0: -1.35, y1: 1.9 }, 3.6, 9, M.epoxy, 0.05));
  const t = new THREE.Shape([new THREE.Vector2(-5, 0), new THREE.Vector2(5, 0), new THREE.Vector2(5, 5.2), new THREE.Vector2(4.2, 6.4), new THREE.Vector2(-4.2, 6.4), new THREE.Vector2(-5, 5.2)]);
  const hole = new THREE.Path();
  hole.absarc(0, 3.4, 1.85, 0, Math.PI * 2, true);
  t.holes.push(hole);
  const tab = mesh(new THREE.ExtrudeGeometry(t, { depth: 1.2, bevelEnabled: false, curveSegments: 24 }), M.steel, 0, 12.4, -2.45);
  up.add(tab, slab(10, 9, 1, M.steel, 0, 8.1, -1.95, 0));
  add(up, print(look.marking, 7.4, 2.2, 0, 9.6, 1.93, { stand: true }));
  const flat = look.tone === 'flat';
  for (const p of look.pads) {
    up.add(slab(1.25, 1.8, 0.5, M.tin, p.x - cx, 2.9, 0, 0));
    up.add(slab(0.75, flat ? 3.4 : 5.6, 0.5, M.tin, p.x - cx, flat ? 1.2 : -0.4, 0, 0));
    if (flat) g.add(slab(0.75, 5.4, 0.5, M.tin, p.x, -0.5, p.y, 0));
  }
  if (flat) {
    up.rotation.x = -Math.PI / 2;
    up.position.set(cx, 2.6, look.pads[0]?.y ?? 0);
  } else up.position.set(cx, 0, look.pads[0]?.y ?? 0);
  g.add(up);
  return g;
}

function chip(look: PartLook): THREE.Group {
  const g = new THREE.Group();
  const m = mid(look.body);
  const h = look.height;
  const at = along(look.pads);
  const l = m.w;
  const w = m.d;
  const end = l * 0.19;
  const role = look.tone;
  const inner = role === 'r' ? M.ceramic : role === 'c' ? M.tan : role === 'l' ? M.epoxyDark : role === 'led' ? M.white : role === 'fuse' ? M.green : M.epoxy;
  g.add(slab(l - end * 1.4, h * 0.94, w * 0.97, inner, 0, h / 2, 0, 0.03));
  for (const s of [-1, 1]) g.add(slab(end, h, w, M.tin, s * (l - end) / 2, h / 2, 0, Math.min(0.06, h * 0.12)));
  if (role === 'r') {
    g.add(slab(l - end * 2.1, 0.03, w * 0.9, M.epoxyDark, 0, h * 0.97 + 0.01, 0, 0));
    add(g, print(threeFigureCode(look.marking, 'r'), l * 0.52, w * 0.6, 0, h + 0.03, 0, { colour: '#e9e9e6' }));
  }
  if (role === 'led') {
    const lens = mesh(new THREE.SphereGeometry(w * 0.4, 24, 14, 0, Math.PI * 2, 0, Math.PI / 2), std('#f3d668', 0.2, 0, { transparent: true, opacity: 0.88 }), 0, h * 0.9, 0);
    lens.scale.y = 0.55;
    g.add(lens);
  }
  g.position.set(at.x, 0, at.z);
  g.rotation.y = at.turn;
  return g;
}

function pinRow(g: THREE.Group, pads: LookPad[], y0: number, y1: number, mat = M.gold, s = 0.64) {
  for (const p of pads) {
    const post = mesh(new THREE.CylinderGeometry(s * 0.32, s * 0.7071, 0.5, 4), mat, p.x, y1 - 0.25, p.y);
    post.rotation.y = Math.PI / 4;
    g.add(slab(s, y1 - 0.5 - y0, s, mat, p.x, (y1 - 0.5 + y0) / 2, p.y, 0), post);
  }
}
function header(look: PartLook): THREE.Group {
  const g = new THREE.Group();
  const socket = look.kind === 'socket';
  const h = socket ? 8.5 : 2.5;
  const s = 2.54;
  for (const p of look.pads) {
    const c = 0.42;
    const e = s / 2 - 0.02;
    if (socket) {
      const m = slab(s, h, s, M.black, p.x, h / 2, p.y, 0);
      g.add(m, slab(1.5, 0.05, 1.5, M.steel, p.x, h, p.y, 0), slab(0.85, 0.06, 0.85, M.hole, p.x, h + 0.01, p.y, 0));
      continue;
    }
    // One cell of the strip, its corners cut as they are where the strip snaps.
    const shape = new THREE.Shape([[-e + c, -e], [e - c, -e], [e, -e + c], [e, e - c], [e - c, e], [-e + c, e], [-e, e - c], [-e, -e + c]].map(([x, y]) => new THREE.Vector2(x, y)));
    const geo = new THREE.ExtrudeGeometry(shape, { depth: h - 0.3, bevelEnabled: true, bevelThickness: 0.15, bevelSize: 0.12, bevelOffset: -0.12, bevelSegments: 1 });
    geo.rotateX(-Math.PI / 2);
    g.add(mesh(geo, M.black, p.x, 0.15, p.y));
  }
  if (!socket) pinRow(g, look.pads, -3, 8.6);
  else legs(g, look.pads, 0.4, 0.3, M.gold);
  return g;
}
function boxHeader(look: PartLook): THREE.Group {
  const g = new THREE.Group();
  const m = mid(look.body);
  g.add(slab(m.w, 2, m.d, M.black, m.x, 1, m.z, 0.2));
  for (const s of [-1, 1]) {
    g.add(slab(1.1, 9, m.d, M.black, m.x + (s * (m.w - 1.1)) / 2, 4.5, m.z, 0.2));
    g.add(slab(m.w, 9, 1.1, M.black, m.x, 4.5, m.z + (s * (m.d - 1.1)) / 2, 0.2));
  }
  g.add(slab(1.3, 6.6, 4.2, M.hole, look.body.x0 + 0.5, 6, m.z, 0));
  pinRow(g, look.pads.filter((p) => p.hole), -3, 7.6);
  return g;
}

function terminal(look: PartLook): THREE.Group {
  const g = new THREE.Group();
  const m = mid(look.body);
  const mat = look.tone === 'blue' ? M.blue : M.green;
  const wide = m.w >= m.d * 0.9 || look.pads.length > 1;
  const h = 10;
  g.add(slab(m.w, h * 0.62, m.d, mat, m.x, h * 0.31, m.z, 0.25));
  g.add(slab(m.w, h * 0.42, m.d * 0.74, mat, m.x, h * 0.79, m.z, 0.35));
  const ways = look.pads.filter((p) => p.hole);
  const pitch = ways.length > 1 ? along(ways).span : 5.08;
  for (const p of ways) {
    const r = Math.min(1.9, pitch * 0.36);
    const z = wide ? m.z : p.y;
    g.add(tube(r + 0.35, 0.08, M.hole, p.x, h + 0.01, z), tube(r, 0.5, M.steel, p.x, h - 0.12, z));
    const slot = slab(r * 1.75, 0.12, 0.45, M.hole, p.x, h + 0.11, z, 0);
    slot.rotation.y = 0.5 + p.x * 0.4;
    g.add(slot);
    // Where the wire goes in.
    g.add(slab(pitch * 0.62, 3.4, 0.4, M.hole, p.x, 3.2, look.body.y1 - 0.12, 0.2), slab(pitch * 0.5, 0.9, 0.3, M.steel, p.x, 2, look.body.y1 + 0.02, 0.1));
  }
  legs(g, ways, 0.5, 0.45);
  return g;
}

function shrouded(look: PartLook): THREE.Group {
  const g = new THREE.Group();
  const m = mid(look.body);
  const mat = M.ivory;
  g.add(slab(m.w, 1.8, m.d, mat, m.x, 0.9, m.z, 0.15));
  for (const s of [-1, 1]) {
    g.add(slab(0.8, look.height, m.d, mat, m.x + (s * (m.w - 0.8)) / 2, look.height / 2, m.z, 0.15));
    g.add(slab(m.w, look.height * (s > 0 ? 1 : 0.86), 0.8, mat, m.x, (look.height * (s > 0 ? 1 : 0.86)) / 2, m.z + (s * (m.d - 0.8)) / 2, 0.15));
  }
  pinRow(g, look.pads, -2.5, look.height - 0.8, M.tin);
  return g;
}

/** A circuit board standing on its header pins: mask, silkscreen edge, plated holes. */
function pcb(g: THREE.Group, b: LookBox, y: number, mat: THREE.Material, corners = 1) {
  const m = mid(b);
  const s = new THREE.Shape();
  const [w, d, r] = [m.w / 2, m.d / 2, corners];
  s.moveTo(-w + r, -d);
  s.lineTo(w - r, -d).absarc(w - r, -d + r, r, -Math.PI / 2, 0, false);
  s.lineTo(w, d - r).absarc(w - r, d - r, r, 0, Math.PI / 2, false);
  s.lineTo(-w + r, d).absarc(-w + r, d - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(-w, -d + r).absarc(-w + r, -d + r, r, Math.PI, Math.PI * 1.5, false);
  const geo = new THREE.ExtrudeGeometry(s, { depth: 1.5, bevelEnabled: false, curveSegments: 10 });
  geo.rotateX(-Math.PI / 2);
  g.add(mesh(geo, mat, m.x, y, m.z));
}
const ring = (g: THREE.Group, x: number, y: number, z: number) => void g.add(tube(0.95, 0.04, M.gold, x, y, z), slab(0.64, 0.5, 0.64, M.tin, x, y + 0.2, z, 0.1));

/** A Wi-Fi module: its little board, the metal can and the antenna at the far end. */
function rfModule(look: PartLook, y = 0, body = look.body, pads = look.pads): THREE.Group {
  const g = new THREE.Group();
  const m = mid(body);
  pcb(g, body, y, M.maskBlack, 0.3);
  const top = y + 1.5;
  const antenna = Math.min(6.2, m.d * 0.25);
  g.add(slab(m.w - 1.8, 1.6, m.d - antenna - 1.6, M.steel, m.x, top + 0.8, body.y0 + antenna + (m.d - antenna) / 2, 0.3));
  add(g, print(look.marking, m.w * 0.7, 3, m.x, top + 1.62, m.z - m.d * 0.02, { colour: '#4c5057' }));
  // The antenna's folded track.
  const n = 5;
  const step = (m.w - 4) / n;
  for (let i = 0; i <= n; i++) {
    const x = body.x0 + 2 + i * step;
    g.add(slab(0.5, 0.04, antenna - 2.2, M.gold, x, top + 0.02, body.y0 + antenna / 2, 0));
    if (i < n) g.add(slab(step, 0.04, 0.5, M.gold, x + step / 2, top + 0.02, body.y0 + (i % 2 ? 1.35 : antenna - 1.35), 0));
  }
  for (const p of pads) if (Math.abs(p.x - m.x) > m.w * 0.4 && !p.hole) g.add(slab(1.1, 0.05, Math.min(1, p.h * 0.7 + 0.2), M.gold, p.x + (p.x < m.x ? 0.2 : -0.2), top + 0.015, p.y, 0));
  return g;
}

function devboard(look: PartLook): THREE.Group {
  const g = new THREE.Group();
  const b = look.body;
  const m = mid(b);
  const y = 8.5 + 1;
  const holes = look.pads.filter((p) => p.hole);
  pcb(g, b, y, look.tone === 'Pico' ? M.mask : look.tone === 'Nano' ? M.blue : M.maskBlack, 1.2);
  const top = y + 1.5;
  for (const p of holes) {
    ring(g, p.x, top + 0.02, p.y);
    g.add(slab(2.5, 8.5, 2.52, M.black, p.x, 4.25, p.y, 0));
  }
  for (const x of [...new Set(holes.map((p) => p.x))]) {
    const zs = holes.filter((p) => p.x === x).map((p) => p.y);
    g.add(slab(2.5, 1, Math.max(...zs) - Math.min(...zs) + 2.5, M.black, x, y - 0.5, (Math.max(...zs) + Math.min(...zs)) / 2, 0));
  }
  const usbZ = b.y1 - 3.2;
  g.add(slab(look.tone === 'ESP32' ? 7.6 : 7.4, 2.7, 5.8, M.steel, m.x, top + 1.35, usbZ + 0.6, 0.5), slab(6, 1.5, 0.2, M.hole, m.x, top + 1.35, b.y1 + 0.32, 0.1));
  if (look.tone === 'ESP32') {
    const w = 18;
    const mod = rfModule({ ...look, marking: 'ESP32-WROOM-32' }, top, { x0: m.x - w / 2, x1: m.x + w / 2, y0: b.y0 + 0.2, y1: b.y0 + 25.7 }, Array.from({ length: 28 }, (_, i) => ({ number: '', x: m.x + (i < 14 ? -w / 2 + 0.25 : w / 2 - 0.25), y: b.y0 + 7.8 + (i % 14) * 1.27, w: 1.8, h: 0.76, hole: false })));
    g.add(mod);
    for (const s of [-1, 1]) g.add(slab(4, 1.6, 3, M.steel, m.x + s * 7, top + 0.8, b.y1 - 4, 0.2), tube(0.85, 0.7, M.black, m.x + s * 7, top + 1.8, b.y1 - 4));
    g.add(moulded({ x0: m.x - 7, x1: m.x - 2, y0: b.y1 - 17, y1: b.y1 - 12 }, top, 0.9, M.epoxy), moulded({ x0: m.x + 1.5, x1: m.x + 7.8, y0: b.y1 - 17, y1: b.y1 - 13.4 }, top, 1.6, M.epoxy));
    for (let i = 0; i < 6; i++) g.add(slab(1.6, 0.5, 0.8, i % 2 ? M.tan : M.epoxyDark, m.x - 6 + i * 2.4, top + 0.25, b.y1 - 9.4, 0.08));
  } else {
    const chip = 7;
    const c = moulded({ x0: -chip / 2, x1: chip / 2, y0: -chip / 2, y1: chip / 2 }, 0, 1.2, M.epoxy);
    const holder = new THREE.Group();
    holder.add(c);
    holder.position.set(m.x, top, m.z - 2);
    holder.rotation.y = look.tone === 'Nano' ? Math.PI / 4 : 0;
    g.add(holder, slab(4.4, 1.5, 3.2, M.steel, m.x, top + 0.75, m.z + 9, 0.2), tube(0.9, 0.6, M.white, m.x, top + 1.6, m.z + 9));
    for (let i = 0; i < 5; i++) g.add(slab(1.5, 0.5, 0.8, i % 2 ? M.tan : M.epoxyDark, m.x - 4 + i * 2, top + 0.25, m.z + 4.6, 0.08));
  }
  add(g, print(look.tone === 'ESP32' ? 'ESP32 DevKit' : look.tone === 'Nano' ? 'Arduino Nano' : 'Raspberry Pi Pico', 11, 1.7, m.x, top + 0.02, b.y1 - (look.tone === 'ESP32' ? 20 : 12), { colour: '#eef0f2' }));
  legs(g, holes, 0.5, 0.3, M.gold);
  return g;
}

function breakout(look: PartLook): THREE.Group {
  const g = new THREE.Group();
  const holes = look.pads.filter((p) => p.hole);
  g.add(...header({ ...look, kind: 'header', pads: holes }).children);
  const b = look.body;
  const y = 2.6;
  pcb(g, b, y, M.maskPurple, 0.8);
  const m = mid(b);
  const top = y + 1.5;
  for (const p of holes) ring(g, p.x, top + 0.02, p.y);
  g.add(slab(2.5, 0.95, 2.5, M.steel, m.x + 2.6, top + 0.48, m.z, 0.15), tube(0.2, 0.05, M.hole, m.x + 3.2, top + 0.96, m.z - 0.6));
  for (let i = 0; i < 4; i++) g.add(slab(1.6, 0.5, 0.8, i % 2 ? M.tan : M.epoxyDark, m.x - 1.4, top + 0.25, m.z - 3.6 + i * 2.4, 0.08));
  add(g, print(/BMP/i.test(look.marking) ? 'BMP280' : 'BME280', 6, 1.5, m.x + 2, top + 0.02, b.y1 - 1.6, { colour: '#eef0f2' }));
  return g;
}

function button(look: PartLook): THREE.Group {
  const g = new THREE.Group();
  const m = mid(look.body);
  const s = Math.min(m.w, m.d);
  g.add(slab(s, s * 0.5, s, M.black, m.x, s * 0.27, m.z, 0.3), slab(s * 0.96, 0.3, s * 0.96, M.steel, m.x, s * 0.53, m.z, 0.12));
  for (const x of [-1, 1]) for (const z of [-1, 1]) g.add(tube(s * 0.075, 0.25, M.black, m.x + x * s * 0.37, s * 0.555, m.z + z * s * 0.37));
  const cap = mesh(new THREE.CylinderGeometry(s * 0.28, s * 0.29, s * 0.3, 40), M.black, m.x, s * 0.7, m.z);
  g.add(cap, tube(s * 0.24, 0.05, std('#2a2c30', 0.42), m.x, s * 0.85, m.z, 40));
  for (const p of look.pads) {
    const left = p.x < m.x;
    const reach = Math.max(0.15, Math.abs(p.x - m.x) - s / 2);
    const leg = bent([[-0.1, 1.5], [reach, 1.3], [reach + 0.12, 0.3], [reach, -2.6]], 0.3, 0.7, M.tin);
    const holder = new THREE.Group();
    holder.add(leg);
    holder.rotation.y = left ? Math.PI : 0;
    holder.position.set(m.x + (left ? -s / 2 : s / 2), 0, p.y);
    if (p.hole) g.add(holder);
  }
  return g;
}

/** A USB socket's folded metal shell: square for the big plugs, rounded for the small ones. */
function shell(look: PartLook, m: ReturnType<typeof mid>, h: number): THREE.Mesh {
  if (look.tone === 'a') return slab(m.w, h, m.d, M.steel, m.x, h / 2 + 0.05, m.z, 0.3);
  const r = h / 2;
  const s = new THREE.Shape();
  s.absarc(m.w / 2 - r, 0, r, -Math.PI / 2, Math.PI / 2, false);
  s.absarc(-m.w / 2 + r, 0, r, Math.PI / 2, Math.PI * 1.5, false);
  s.closePath();
  return mesh(new THREE.ExtrudeGeometry(s, { depth: m.d, bevelEnabled: false, curveSegments: 20 }), M.steel, m.x, h / 2 + 0.05, m.z - m.d / 2);
}

function boxed(look: PartLook): THREE.Group {
  const g = new THREE.Group();
  const b = look.body;
  const m = mid(b);
  const h = look.height;
  const holes = look.pads.filter((p) => p.hole);
  switch (look.kind) {
    case 'film':
      g.add(slab(m.w, h, m.d, std(TONES.red!, 0.35), m.x, h / 2 + 0.3, m.z, 0.25));
      add(g, print(look.marking, m.w * 0.8, h * 0.5, m.x, h * 0.55, b.y1 + 0.02, { stand: true, colour: '#f4e9e4' }));
      break;
    case 'slide-switch': {
      const long = m.w >= m.d;
      g.add(slab(m.w, 3.3, m.d, M.steel, m.x, 1.9, m.z, 0.15), slab(m.w * (long ? 0.62 : 0.5), 0.06, m.d * (long ? 0.5 : 0.62), M.hole, m.x, 3.56, m.z, 0));
      g.add(slab(long ? m.w * 0.24 : m.w * 0.44, 3, long ? m.d * 0.44 : m.d * 0.24, M.black, m.x - (long ? m.w * 0.16 : 0), 5, m.z - (long ? 0 : m.d * 0.16), 0.15));
      break;
    }
    case 'dip-switch': {
      g.add(slab(m.w, 4.2, m.d, std('#b7302f', 0.42), m.x, 2.4, m.z, 0.2));
      const rows = [...new Set(holes.map((p) => Math.round(p.y * 100) / 100))].sort((a, c) => a - c);
      rows.forEach((z, i) => {
        g.add(slab(4.4, 0.06, 1.35, M.hole, m.x, 4.52, z, 0), slab(1.7, 0.75, 1.1, M.white, m.x + (i % 2 ? 1.1 : -1.1), 4.75, z, 0.1));
        add(g, print(String(i + 1), 1.2, 1.2, b.x0 + 1, 4.53, z, { colour: '#ffffff' }));
      });
      break;
    }
    case 'relay':
      g.add(slab(m.w, h, m.d, M.blue, m.x, h / 2 + 0.3, m.z, 0.5));
      add(g, print(look.marking || 'RELAY', m.w * 0.72, 2.6, m.x, h + 0.32, m.z - 1.2, { colour: '#f1f4fa' }));
      add(g, print('10A 250VAC', m.w * 0.5, 1.7, m.x, h + 0.32, m.z + 2, { colour: '#dfe6f4' }));
      break;
    case 'digits': {
      g.add(slab(m.w, h, m.d, std('#d9dadc', 0.5), m.x, h / 2 + 0.2, m.z, 0.2), slab(m.w * 0.96, 0.1, m.d * 0.96, M.black, m.x, h + 0.2, m.z, 0));
      const on = std('#ff3a2c', 0.4, 0, { emissive: new THREE.Color('#e0200f'), emissiveIntensity: 0.55 });
      const s = m.d * 0.3;
      const t = m.w * 0.1;
      const y = h + 0.27;
      for (const z of [-1, 0, 1]) g.add(slab(s, 0.05, t, on, m.x, y, m.z + z * (s + t * 0.5), 0));
      for (const x of [-1, 1]) for (const z of [-0.5, 0.5]) g.add(slab(t, 0.05, s * 0.92, on, m.x + x * (s / 2 + t * 0.6), y, m.z + z * (s + t * 0.5) * 1, 0));
      g.add(tube(t * 0.55, 0.05, on, m.x + s / 2 + t * 1.7, y, m.z + s + t * 0.5));
      break;
    }
    case 'dht': {
      const long = m.d >= m.w;
      g.add(slab(m.w, 15.5, m.d, std('#4a9bd0', 0.48), m.x, 8.2, m.z, 0.3));
      const f = long ? b.x1 + 0.02 : b.y1 + 0.02;
      for (let i = 0; i < 5; i++) for (let k = 0; k < 3; k++) {
        const across = (k - 1) * (long ? m.d : m.w) * 0.27;
        g.add(long ? slab(0.1, 1.1, m.d * 0.2, M.hole, f, 4 + i * 2.2, m.z + across, 0) : slab(m.w * 0.2, 1.1, 0.1, M.hole, m.x + across, 4 + i * 2.2, f, 0));
      }
      break;
    }
    case 'trimpot': {
      g.add(slab(m.w, h, m.d, M.blue, m.x, h / 2 + 0.3, m.z, 0.25));
      g.add(tube(1.1, 0.9, M.brass, b.x1 - 1.6, h + 0.5, m.z - m.d * 0.18), slab(1.9, 0.1, 0.35, M.hole, b.x1 - 1.6, h + 0.96, m.z - m.d * 0.18, 0));
      add(g, print(threeFigureCode(look.marking, 'r') || look.marking, m.w * 0.6, 3, m.x - 1, h * 0.55, b.y1 + 0.02, { stand: true, colour: '#eef3fb' }));
      break;
    }
    case 'pot': {
      g.add(slab(m.w * 0.94, 6.6, m.d, M.steel, m.x, 3.5, m.z, 0.3), slab(m.w * 0.94, 1.2, m.d * 0.98, M.black, m.x, 0.7, m.z, 0.1));
      g.add(tube(3.4, 4, M.steel, m.x, 8.6, m.z), tube(3, 9, M.black, m.x, 14, m.z, 18), slab(0.5, 0.05, 2.6, M.white, m.x, 18.53, m.z + 1.4, 0));
      break;
    }
    case 'barrel-jack': {
      // The plug goes in at the end furthest from pin 1.
      const one = look.pads[0] ?? { x: b.x1, y: m.z };
      const flip = one.x < m.x ? -1 : 1;
      const long = m.w >= m.d;
      const e = new THREE.Group();
      const [l, w] = long ? [m.w, m.d] : [m.d, m.w];
      e.add(slab(l, 6.4, w, M.black, 0, 3.4, 0, 0.3), slab(3.4, 10.8, w, M.black, -l / 2 + 1.7, 5.6, 0, 0.3));
      const barrel = tube(w * 0.44, l - 1, M.black, 0.4, 6.2, 0, 40);
      barrel.rotation.z = Math.PI / 2;
      const mouth = tube(3.1, 0.1, M.hole, -l / 2 - 0.02, 6.2, 0, 36);
      mouth.rotation.z = Math.PI / 2;
      const tip = tube(1, 1, M.tin, -l / 2 + 0.4, 6.2, 0, 20);
      tip.rotation.z = Math.PI / 2;
      e.add(barrel, mouth, tip);
      e.rotation.y = long ? (flip > 0 ? 0 : Math.PI) : one.y < m.z ? Math.PI / 2 : -Math.PI / 2;
      e.position.set(m.x, 0, m.z);
      g.add(e);
      break;
    }
    case 'usb': {
      // Open at the end away from the small contacts.
      const small = look.pads.filter((p) => !p.hole && p.number);
      const back = small.length ? small.reduce((a, p) => a + p.y, 0) / small.length < m.z : true;
      g.add(shell(look, m, h));
      const z = back ? b.y1 : b.y0;
      if (look.tone === 'a') g.add(slab(m.w * 0.9, h * 0.78, 0.16, M.hole, m.x, h / 2 + 0.05, z, 0.05), slab(m.w * 0.76, h * 0.26, 0.4, M.white, m.x, h * 0.66, z, 0.05));
      else {
        // The oval mouth, and the tongue inside it.
        const r = h * 0.36;
        const half = m.w / 2 - h * 0.5;
        const oval = new THREE.Shape();
        oval.absarc(half, 0, r, -Math.PI / 2, Math.PI / 2, false);
        oval.absarc(-half, 0, r, Math.PI / 2, Math.PI * 1.5, false);
        oval.closePath();
        const out = back ? 1 : -1;
        const mouth = mesh(new THREE.ExtrudeGeometry(oval, { depth: 0.06, bevelEnabled: false, curveSegments: 16 }), M.hole, m.x, h / 2 + 0.05, z + (out > 0 ? -0.03 : -0.03));
        g.add(mouth, slab(half * 1.7, h * 0.18, 0.12, M.grey, m.x, h / 2 + 0.05, z + out * 0.03, 0.04));
      }
      for (const p of small) g.add(slab(Math.min(p.w, 0.8) * 0.75, 0.15, 0.9, M.tin, p.x, 0.09, p.y, 0));
      break;
    }
    case 'fuse': {
      const at = along(look.pads);
      const e = new THREE.Group();
      const l = Math.max(at.span - 2, 10);
      const glass = mesh(new THREE.CylinderGeometry(2.5, 2.5, l - 9, 30, 1, true), new THREE.MeshPhysicalMaterial({ color: '#dfeef0', roughness: 0.05, transparent: true, opacity: 0.35, depthWrite: false }), 0, 4.4, 0);
      glass.userData.own = true;
      glass.rotation.z = Math.PI / 2;
      const wire = tube(0.09, l - 8, M.copper, 0, 4.4, 0, 6);
      wire.rotation.z = Math.PI / 2;
      e.add(slab(l + 2, 1.6, 7, M.black, 0, 0.8, 0, 0.2), glass, wire);
      for (const s of [-1, 1]) {
        const cap = tube(2.62, 5, M.steel, s * (l / 2 - 3), 4.4, 0, 30);
        cap.rotation.z = Math.PI / 2;
        e.add(cap, slab(3.4, 4.2, 0.4, M.tin, s * (l / 2 - 3), 3.6, 2.8, 0.1), slab(3.4, 4.2, 0.4, M.tin, s * (l / 2 - 3), 3.6, -2.8, 0.1));
      }
      e.position.set(at.x, 0, at.z);
      e.rotation.y = at.turn;
      g.add(e);
      break;
    }
    default: {
      // A package nobody has described: a plain moulded body the size of its outline.
      g.add(moulded(b, 0.1, Math.min(h, Math.min(m.w, m.d) * 0.6 + 0.4), M.epoxy));
      const y = 0.11 + Math.min(h, Math.min(m.w, m.d) * 0.6 + 0.4);
      const turn = m.d > m.w * 1.2;
      add(g, print(look.marking, m.w * (turn ? 0.4 : 0.76), m.d * (turn ? 0.76 : 0.4), m.x, y + 0.012, m.z, { turn }));
    }
  }
  legs(g, holes, 0.6, 0.35);
  return g;
}

function nolead(look: PartLook): THREE.Group {
  const g = new THREE.Group();
  const b = look.body;
  const m = mid(b);
  const h = look.height;
  if (look.tone === 'metal') g.add(slab(m.w, h, m.d, M.steel, m.x, h / 2, m.z, 0.2));
  else if (look.tone === 'led') {
    g.add(slab(m.w, h, m.d, M.white, m.x, h / 2, m.z, 0.15), tube(m.w * 0.38, 0.06, std('#e9dfb4', 0.15), m.x, h, m.z, 40));
    for (const [x, z, c] of [[-0.5, -0.5, '#c0392b'], [0.5, -0.5, '#2e8b57'], [0, 0.5, '#2f62b8']] as const) g.add(slab(0.4, 0.05, 0.4, std(c, 0.4), m.x + x, h + 0.04, m.z + z, 0));
    g.add(slab(1.3, 0.05, 1.3, M.epoxyDark, m.x - 0.1, h + 0.03, m.z - 1.1, 0));
  } else {
    g.add(slab(m.w, h, m.d, M.epoxy, m.x, h / 2 + 0.03, m.z, 0.06));
    dot(g, b, look.pads, h + 0.045, Math.min(m.w, m.d) * 0.05);
  }
  for (const p of look.pads) if (!(p.x > b.x0 + 0.6 && p.x < b.x1 - 0.6 && p.y > b.y0 + 0.6 && p.y < b.y1 - 0.6)) g.add(slab(Math.min(p.w, 1.2), h * 0.3, Math.min(p.h, 1.2), M.tin, p.x, h * 0.15, p.y, 0));
  if (look.tone !== 'led') add(g, print(look.marking, m.w * 0.72, m.d * 0.34, m.x, h + 0.045, m.z, { colour: look.tone === 'metal' ? '#3d4148' : '#c4c7cc' }));
  return g;
}

function crystal(look: PartLook): THREE.Group {
  const g = new THREE.Group();
  const at = along(look.pads);
  const [l, w, h] = [11, 4.65, look.height];
  const stadium = (dl: number) => {
    const s = new THREE.Shape();
    const r = w / 2 - dl;
    const x = (l - w) / 2;
    s.absarc(x, 0, r, -Math.PI / 2, Math.PI / 2, false);
    s.absarc(-x, 0, r, Math.PI / 2, Math.PI * 1.5, false);
    s.closePath();
    return s;
  };
  const make = (dl: number, depth: number, bevel: number) => {
    const e = new THREE.ExtrudeGeometry(stadium(dl), { depth: depth - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 4, curveSegments: 24 });
    e.rotateX(-Math.PI / 2);
    e.translate(0, bevel, 0);
    return e;
  };
  const e = new THREE.Group();
  e.add(mesh(make(0, 0.6, 0.08), M.steel, 0, 0.3, 0), mesh(make(0.45, h, 0.45), M.steel, 0, 0.4, 0));
  add(e, print(look.marking, 7, 2, 0, h + 0.42, 0, { colour: '#4b4f56' }));
  e.position.set(at.x, 0, at.z);
  e.rotation.y = at.turn;
  g.add(e);
  legs(g, look.pads, 0.5, 0.22);
  return g;
}

function disc(look: PartLook): THREE.Group {
  const g = new THREE.Group();
  const at = along(look.pads);
  const w = look.body.x1 - look.body.x0;
  const t = look.body.y1 - look.body.y0;
  const e = new THREE.Group();
  const m = mesh(new THREE.SphereGeometry(w / 2, 40, 28), new THREE.MeshPhysicalMaterial({ color: TONES[look.tone] ?? TONES.orange!, roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.35 }), 0, w / 2 + 1.4, 0);
  m.userData.own = true;
  m.scale.z = Math.min(1, (t / w) * 0.92);
  e.add(m);
  add(e, print(threeFigureCode(look.marking, 'c') || (look.marking.includes(' ') ? '' : look.marking.slice(0, 5)), w * 0.55, w * 0.28, 0, w / 2 + 1.5, (t / 2) * 0.93, { stand: true, colour: '#3a2410' }));
  for (const s of [-1, 1]) {
    const x = (s * at.span) / 2;
    const top = Math.min(Math.abs(x), w * 0.36) * s;
    const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(top, w * 0.3 + 1.4, 0), new THREE.Vector3(x, 1, 0), new THREE.Vector3(x, 0, 0), new THREE.Vector3(x, -3.2, 0)], false, 'catmullrom', 0.3);
    e.add(mesh(new THREE.TubeGeometry(curve, 18, 0.25, 8), M.tin));
  }
  e.position.set(at.x, 0, at.z);
  e.rotation.y = at.turn;
  g.add(e);
  return g;
}

/** The part as it looks, on its footprint. Rejects only when a workbench model could not be fetched. */
export async function buildBody(look: PartLook): Promise<THREE.Group> {
  const g = new THREE.Group();
  const two = look.pads.length === 2 ? along(look.pads).span : 0;
  switch (look.kind) {
    case 'resistor':
      if (Math.abs(two - 10.16) < 0.1) {
        const { holder, root } = await benchModel(BASIC_MODELS.resistor, look.pads, 10.16);
        const { resistorBandTexture } = await import('../bench/basicModels');
        repaint(root, 'resistor_body', (m) => ((m.map = resistorBandTexture(resistorBandColours(look.marking).map((c) => parseInt(c.slice(1), 16)))), m.color.set('#ffffff')));
        g.add(holder);
        return g;
      }
      return axial(look);
    case 'diode':
    case 'inductor':
      return axial(look);
    case 'fuse':
      return look.tone === 'holder' ? boxed(look) : axial(look);
    case 'led': {
      const tone = look.tone in BASIC_MODELS.led ? look.tone : look.tone === 'orange' || look.tone === 'amber' ? 'yellow' : /ir|uv/.test(look.tone) ? 'blue' : 'red';
      // The footprint's pin 1 is the minus side; the bench's first leg is the plus.
      const { holder } = await benchModel(BASIC_MODELS.led[tone]!, look.pads, 2.54, { flip: true, scale: Math.min(1.6, (look.body.x1 - look.body.x0) / 5) });
      g.add(holder);
      return g;
    }
    case 'rgb-led': {
      const { holder } = await benchModel(BASIC_MODELS['rgb-led'], look.pads.length > 1 ? [look.pads[0]!, look.pads[look.pads.length - 1]!] : look.pads, 7.62);
      g.add(holder);
      return g;
    }
    case 'ldr': {
      const { holder } = await benchModel(BASIC_MODELS.ldr, look.pads, 5.08, { scale: Math.min(2.2, (look.body.x1 - look.body.x0) / 4.6) });
      g.add(holder);
      return g;
    }
    case 'buzzer':
      if (two) {
        const { holder } = await benchModel(BASIC_MODELS.buzzer, look.pads, 7.62, { scale: (look.body.x1 - look.body.x0) / 12 });
        g.add(holder);
        return g;
      }
      return can({ ...look, tone: 'coil' });
    case 'oled': {
      const root = (await loadGlb(oledUrl)).clone(true);
      root.scale.setScalar(1000);
      // The model's four pins run along x near one edge; the header's run down the footprint.
      const holder = new THREE.Group();
      root.position.set(0, 10.1 - 0.2, 11.9);
      holder.add(root);
      const pads = look.pads;
      const a = pads[0] ?? { x: 0, y: 0 };
      const z = pads[pads.length - 1] ?? { x: 0, y: 7.62 };
      holder.position.set((a.x + z.x) / 2, 0, (a.y + z.y) / 2);
      holder.rotation.y = -Math.atan2(z.y - a.y, z.x - a.x);
      g.add(holder);
      return g;
    }
    case 'disc':
      return disc(look);
    case 'can':
    case 'smd-can':
      return can(look);
    case 'chip':
      return chip(look);
    case 'to92':
      return to92(look);
    case 'to220':
      return to220(look);
    case 'gullwing':
      return gullwing(look);
    case 'nolead':
      return nolead(look);
    case 'dip':
      return dip(look);
    case 'header':
    case 'socket':
      return header(look);
    case 'box-header':
      return boxHeader(look);
    case 'terminal':
      return terminal(look);
    case 'jst':
      return shrouded(look);
    case 'button':
      return button(look);
    case 'crystal':
      return crystal(look);
    case 'rf-module':
      return rfModule(look);
    case 'devboard':
      return devboard(look);
    case 'breakout':
      return breakout(look);
    default:
      return boxed(look);
  }
}

const shared = new Set<THREE.Material>(Object.values(M));
/** Let go of what one body made for itself (the workbench's models and the shared materials stay). */
export function disposeBody(g: THREE.Object3D) {
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mat = m.material as THREE.MeshStandardMaterial;
    if (m.userData.own) mat.map?.dispose();
    if ((m.userData.own || m.userData.ownMaterial) && !shared.has(mat)) mat.dispose();
  });
}
