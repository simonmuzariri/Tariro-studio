/**
 * A part from the Part Creator as a three.js model, for the Part Creator's preview and for the bench.
 * Millimetres, Y up, the origin in the middle of its footprint (as the bench's other kits).
 *
 * Each shape is a mesh of its own (looked up by its id), so the editor can select and move it, and the
 * bench can make the shape a behaviour names glow (a light), spin (a motor) or turn (a servo).
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { CustomPart, InstrumentSettings, MaterialKind, PartAsset, PartPin, Shape, TextureKind } from '@tariro-studio/core';
import { instrumentActivity } from './instrumentModels';
import { catalogueModelUrl } from './catalogue';
import { loadGlb } from './glb';

/** What the simulator says a part is doing (the fields of its state the model can show). */
export interface PartActivity {
  level?: number | undefined;
  angle?: number | undefined;
  rgb?: [number, number, number] | undefined;
  oled?: Array<{ text: string; x: number; y: number; size: number }> | undefined;
  /** Bench instruments: what the simulator measures (output or between the meter's jacks). */
  volts?: number | undefined;
  milliamps?: number | undefined;
  ohms?: number | undefined;
  cc?: boolean | undefined;
  /** Bench instruments: the plug, power button, knobs or dial, as the learner set them. */
  instrument?: InstrumentSettings | undefined;
  /** A circuit board's own parts: each one's level (an LED's brightness), by its reference. */
  board?: Record<string, number> | undefined;
}

export interface PartObject {
  /** The whole part (its frame). */
  group: THREE.Group;
  /** Each shape's object, by shape id (an imported model is a group that fills in once loaded). */
  shapes: Map<string, THREE.Object3D>;
  /** Pin markers (small gold pads), by pin id. */
  pins: Map<string, THREE.Object3D>;
  /** Attachment point markers, by id (only when asked for). */
  mounts: Map<string, THREE.Object3D>;
  /** Show what the simulator says the part is doing: a light's brightness, a motor's speed, a servo's angle. */
  setActivity(state: PartActivity, dt: number): void;
  /** Resolves once imported models have loaded (at once when there are none). */
  ready: Promise<void>;
  dispose(): void;
}

const MATERIAL: Record<MaterialKind, { roughness: number; metalness: number }> = {
  plastic: { roughness: 0.55, metalness: 0 },
  metal: { roughness: 0.32, metalness: 0.85 },
  rubber: { roughness: 0.95, metalness: 0 },
  pcb: { roughness: 0.6, metalness: 0.05 },
  glass: { roughness: 0.05, metalness: 0 },
  wood: { roughness: 0.82, metalness: 0 },
};

/** The app's own textures: grey patterns on white, tinted by the shape's colour. Made once each. */
const patterns = new Map<TextureKind, THREE.Texture>();
function pattern(kind: Exclude<TextureKind, 'none' | 'image'>): THREE.Texture | undefined {
  const cached = patterns.get(kind);
  if (cached) return cached;
  if (typeof document === 'undefined') return undefined;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  if (!g) return undefined;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 128, 128);
  g.strokeStyle = g.fillStyle = '#9a9a9a';
  if (kind === 'grid') {
    g.lineWidth = 3;
    for (let i = 0; i <= 128; i += 32) {
      g.beginPath();
      g.moveTo(i, 0);
      g.lineTo(i, 128);
      g.moveTo(0, i);
      g.lineTo(128, i);
      g.stroke();
    }
  } else if (kind === 'stripes') {
    for (let i = 0; i < 128; i += 32) g.fillRect(i, 0, 14, 128);
  } else if (kind === 'dots') {
    for (let x = 16; x < 128; x += 32)
      for (let y = 16; y < 128; y += 32) {
        g.beginPath();
        g.arc(x, y, 7, 0, Math.PI * 2);
        g.fill();
      }
  } else if (kind === 'carbon') {
    for (let x = 0; x < 128; x += 16)
      for (let y = 0; y < 128; y += 16) {
        g.fillStyle = (x + y) % 32 === 0 ? '#5c5c5c' : '#8c8c8c';
        g.fillRect(x, y, 16, 16);
      }
  } else {
    // A board's copper: traces between round pads.
    g.fillStyle = '#d9d9d9';
    g.fillRect(0, 0, 128, 128);
    g.strokeStyle = '#ffffff';
    g.lineWidth = 3;
    for (const [x1, y1, x2, y2] of [
      [12, 20, 70, 20],
      [70, 20, 100, 50],
      [100, 50, 100, 110],
      [20, 60, 60, 60],
      [60, 60, 60, 110],
      [12, 100, 40, 100],
    ] as const) {
      g.beginPath();
      g.moveTo(x1, y1);
      g.lineTo(x2, y2);
      g.stroke();
    }
    g.fillStyle = '#ffffff';
    for (const [x, y] of [
      [12, 20],
      [100, 110],
      [20, 60],
      [60, 110],
      [12, 100],
      [40, 100],
    ] as const) {
      g.beginPath();
      g.arc(x, y, 6, 0, Math.PI * 2);
      g.fill();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  patterns.set(kind, t);
  return t;
}

export const assetUrl = (a: PartAsset): string => `data:${a.mime};base64,${a.data}`;

function material(s: Shape, assets: readonly PartAsset[], owned: THREE.Texture[]): THREE.MeshStandardMaterial {
  const m = MATERIAL[s.material];
  const opacity = s.material === 'glass' ? Math.min(s.opacity, 0.55) : s.opacity;
  const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(s.colour), roughness: m.roughness, metalness: m.metalness, transparent: opacity < 1, opacity, depthWrite: opacity >= 1 });
  if (s.texture === 'image') {
    const a = assets.find((x) => x.id === s.textureAsset);
    if (a) {
      const t = new THREE.TextureLoader().load(assetUrl(a));
      t.colorSpace = THREE.SRGBColorSpace;
      owned.push(t);
      mat.map = t;
      mat.color.set(0xffffff);
    }
  } else if (s.texture !== 'none') {
    const t = pattern(s.texture);
    if (t) mat.map = t;
  }
  return mat;
}

/** A shape's geometry at its size (before the shape's own scale). */
export function shapeGeometry(s: Shape): THREE.BufferGeometry {
  const [w, h, d] = s.size;
  let g: THREE.BufferGeometry;
  switch (s.shape) {
    case 'box':
      return new THREE.BoxGeometry(w, h, d);
    case 'cylinder':
      g = new THREE.CylinderGeometry(0.5, 0.5, 1, 40);
      break;
    case 'sphere':
      g = new THREE.SphereGeometry(0.5, 32, 20);
      break;
    case 'cone':
      g = new THREE.ConeGeometry(0.5, 1, 40);
      break;
    case 'torus': {
      // `width` across the outside, a `depth`-thick tube, lying flat.
      const tube = Math.min(d, w / 2) / 2;
      const ring = new THREE.TorusGeometry(Math.max(w / 2 - tube, tube), tube, 16, 48);
      ring.rotateX(Math.PI / 2);
      return ring;
    }
    case 'wedge': {
      const tri = new THREE.Shape([new THREE.Vector2(-0.5, -0.5), new THREE.Vector2(0.5, -0.5), new THREE.Vector2(-0.5, 0.5)]);
      g = new THREE.ExtrudeGeometry(tri, { depth: 1, bevelEnabled: false });
      g.translate(0, 0, -0.5);
      break;
    }
    case 'tube': {
      const ro = w / 2;
      const ri = Math.max(0.2, ro - (s.wall ?? 2));
      const pts = [new THREE.Vector2(ri, -h / 2), new THREE.Vector2(ro, -h / 2), new THREE.Vector2(ro, h / 2), new THREE.Vector2(ri, h / 2), new THREE.Vector2(ri, -h / 2)];
      const lathe = new THREE.LatheGeometry(pts, 48);
      lathe.scale(1, 1, d / w);
      return lathe;
    }
    case 'mesh':
      return new THREE.BoxGeometry(w, h, d);
  }
  g.scale(w, h, d);
  return g;
}

/** An imported model (GLB), scaled to fill the shape's box and centred on it. */
async function loadMesh(a: PartAsset, s: Shape, into: THREE.Group, mat: THREE.Material | undefined): Promise<void> {
  // A catalogue part's model ships with the app (the project names it and carries no copy).
  const shipped = catalogueModelUrl(a);
  let model: THREE.Object3D;
  if (shipped) model = (await loadGlb(shipped)).clone(true);
  else {
    // Parsed from the bytes the part carries: fetching a data: URL is refused by the app's content
    // security policy (connect-src), and there is nothing to fetch anyway.
    const bin = atob(a.data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    model = (await new GLTFLoader().parseAsync(bytes.buffer, '')).scene;
  }
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());
  const k = [s.size[0] / Math.max(size.x, 1e-6), s.size[1] / Math.max(size.y, 1e-6), s.size[2] / Math.max(size.z, 1e-6)] as const;
  model.position.set(-centre.x * k[0], -centre.y * k[1], -centre.z * k[2]);
  model.scale.set(k[0], k[1], k[2]);
  model.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.castShadow = m.receiveShadow = true;
    // A colour other than the import default paints the model.
    if (mat) m.material = mat;
  });
  into.add(model);
}

function place(o: THREE.Object3D, s: Shape): void {
  o.position.set(...s.position);
  o.rotation.set(THREE.MathUtils.degToRad(s.rotation[0]), THREE.MathUtils.degToRad(s.rotation[1]), THREE.MathUtils.degToRad(s.rotation[2]));
  o.scale.set(...s.scale);
}

const PIN_GOLD = new THREE.MeshStandardMaterial({ color: 0xd4a017, roughness: 0.3, metalness: 0.9 });
const MOUNT_MAT = new THREE.MeshBasicMaterial({ color: 0xff7a1a });

/** The marker of a pin: a gold pad a wire's end goes to. */
export function pinMarker(pin: PartPin, radius = 1.1): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 2.4, 14), PIN_GOLD);
  m.position.set(...pin.position);
  m.userData['pinId'] = pin.id;
  return m;
}

export function buildPartObject(def: CustomPart, opts: { mounts?: boolean; pinRadius?: number } = {}): PartObject {
  const group = new THREE.Group();
  group.name = `custom-part:${def.id}`;
  const shapes = new Map<string, THREE.Object3D>();
  const owned: THREE.Texture[] = [];
  const loads: Array<Promise<void>> = [];
  const assets = def.assets ?? [];
  for (const s of def.shapes) {
    let o: THREE.Object3D;
    if (s.shape === 'mesh') {
      const holder = new THREE.Group();
      const a = assets.find((x) => x.id === s.asset);
      // An imported model keeps its own colours unless the learner painted it (a colour other than white).
      const paint = s.colour.toLowerCase() !== '#ffffff' || s.texture !== 'none' || s.opacity < 1 ? material(s, assets, owned) : undefined;
      if (a)
        loads.push(
          loadMesh(a, s, holder, paint).catch(() => {
            holder.add(new THREE.Mesh(shapeGeometry(s), material(s, assets, owned)));
          }),
        );
      o = holder;
    } else {
      const mesh = new THREE.Mesh(shapeGeometry(s), material(s, assets, owned));
      mesh.castShadow = mesh.receiveShadow = true;
      o = mesh;
    }
    place(o, s);
    // Named, so a part of a circuit (a display's segment) lights by its reference, as a board's LEDs do.
    if (s.name && !o.name) o.name = s.name;
    o.userData['shapeId'] = s.id;
    shapes.set(s.id, o);
    group.add(o);
  }
  const pins = new Map<string, THREE.Object3D>();
  for (const p of def.pins) {
    const m = pinMarker(p, opts.pinRadius);
    pins.set(p.id, m);
    group.add(m);
  }
  const mounts = new Map<string, THREE.Object3D>();
  if (opts.mounts)
    for (const m of def.mounts) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.5, 8, 24), MOUNT_MAT);
      ring.position.set(...m.position);
      const n = new THREE.Vector3(...m.normal);
      if (n.lengthSq() > 0) ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n.normalize());
      ring.userData['mountId'] = m.id;
      mounts.set(m.id, ring);
      group.add(ring);
    }

  const b = def.behaviour;
  const target = 'shape' in b && b.shape ? shapes.get(b.shape) : undefined;
  const rest = target ? target.rotation.clone() : undefined;
  let spin = 0;
  const fromModel = modelActivity(def, shapes);
  const setActivity = (state: PartActivity, dt: number) => {
    if (!target || !rest) return fromModel(state, dt);
    if (b.model === 'light') {
      const level = Math.max(0, Math.min(1, state.level ?? 0));
      target.traverse((o) => {
        const mat = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
        if (mat?.isMeshStandardMaterial) {
          mat.emissive.set(LIGHT[b.colour] ?? 0xffffff);
          mat.emissiveIntensity = level * 2.2;
        }
      });
    } else if (b.model === 'motor') {
      // Turns about the shape's own axis (a cylinder's or wheel's), at a visible pace for the speed.
      spin += (state.level ?? 0) * dt * 14;
      target.rotation.set(rest.x, rest.y, rest.z);
      target.rotateY(spin);
    } else if (b.model === 'servo' && state.angle !== undefined) {
      target.rotation.set(rest.x, rest.y + THREE.MathUtils.degToRad(state.angle - 90), rest.z);
    }
  };
  return {
    group,
    shapes,
    pins,
    mounts,
    setActivity,
    ready: Promise.all(loads).then(() => undefined),
    dispose: () => {
      group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.geometry.dispose();
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) if (mat !== PIN_GOLD && mat !== MOUNT_MAT) mat.dispose();
      });
      for (const t of owned) t.dispose();
    },
  };
}

const LIGHT: Record<string, number> = { red: 0xff2a1a, yellow: 0xffc400, green: 0x2fe05a, blue: 0x2a7bff, white: 0xffffff };

/**
 * Parts whose behaviour names no shape (the catalogue's, one imported model each) show what they do
 * on the model's own named parts, as the tariro-workbench-parts skill names them: an LED's `glow` and
 * `die`, an RGB LED's `led_glow`, a relay's `led_ch1`, a motor's `tt_shaft`, the OLED's `oled_active`.
 */
function modelActivity(def: CustomPart, shapes: Map<string, THREE.Object3D>): (state: PartActivity, dt: number) => void {
  const b = def.behaviour;
  if (b.model === 'bench-supply' || b.model === 'meter') return instrumentActivity(b.model, shapes);
  if (b.model === 'circuit') return boardActivity(b.parts, shapes);
  if (!['light', 'rgb', 'relay', 'motor', 'oled'].includes(b.model)) return () => {};
  const found = new Map<string, THREE.Mesh[]>();
  const nodes = (re: RegExp): THREE.Mesh[] => {
    const key = re.source;
    let list = found.get(key);
    if (list?.length) return list;
    list = [];
    for (const root of shapes.values())
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && re.test(o.name)) {
          // Its own material, so lighting one copy of a part does not light the others.
          if (!m.userData['ownMaterial'] && !Array.isArray(m.material)) {
            m.material = (m.material as THREE.Material).clone();
            m.userData['ownMaterial'] = true;
          }
          list!.push(m);
        }
      });
    found.set(key, list);
    return list;
  };
  const glow = (list: THREE.Mesh[], colour: THREE.ColorRepresentation, intensity: number) => {
    for (const m of list) {
      const mat = m.material as THREE.MeshStandardMaterial;
      if (!mat.isMeshStandardMaterial) continue;
      mat.emissive.set(colour);
      mat.emissiveIntensity = intensity;
    }
  };
  let spin = 0;
  let screen: { canvas: HTMLCanvasElement; texture: THREE.CanvasTexture; drawn: string } | undefined;
  return (state, dt) => {
    const level = Math.max(0, Math.min(1, state.level ?? 0));
    if (b.model === 'light') glow(nodes(/^(glow|die)$/), LIGHT[b.colour] ?? 0xffffff, level * 3);
    else if (b.model === 'rgb') {
      const [r, g, bl] = state.rgb ?? [0, 0, 0];
      glow(nodes(/^(led_glow|glow|led_dies)$/), new THREE.Color(r, g, bl), Math.max(r, g, bl) > 0 ? 3 : 0);
    } else if (b.model === 'relay') glow(nodes(/^led_ch1$/), 0xff2a1a, level * 2);
    else if (b.model === 'motor') {
      spin += (state.level ?? 0) * dt * 14;
      for (const m of nodes(/^(tt_shaft|shaft)$/)) m.rotation.z = spin;
    } else if (b.model === 'oled') {
      const list = nodes(/^oled_active$/);
      if (!list.length || typeof document === 'undefined') return;
      const lines = level > 0 ? (state.oled ?? []) : [];
      const key = JSON.stringify(lines);
      if (!screen) {
        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 128;
        const texture = new THREE.CanvasTexture(canvas);
        texture.flipY = false;
        texture.colorSpace = THREE.SRGBColorSpace;
        screen = { canvas, texture, drawn: '' };
        for (const m of list) {
          const mat = m.material as THREE.MeshStandardMaterial;
          mat.emissiveMap = texture;
          mat.emissive.set(0xffffff);
          mat.emissiveIntensity = 1.4;
          mat.needsUpdate = true;
        }
      }
      if (screen.drawn === key) return;
      screen.drawn = key;
      const g = screen.canvas.getContext('2d');
      if (!g) return;
      // 128 × 64 pixels, drawn at twice the size; text in 6 × 8 cells per size step, as the Adafruit library draws it.
      g.fillStyle = '#000000';
      g.fillRect(0, 0, 256, 128);
      g.fillStyle = '#9fd8ff';
      g.textBaseline = 'top';
      for (const l of lines) {
        g.font = `${16 * l.size}px monospace`;
        g.fillText(l.text, l.x * 2, l.y * 2);
      }
      screen.texture.needsUpdate = true;
    }
  };
}

/**
 * A circuit board from the PCB Designer: each LED's 3D model (a node named by its reference, D1…) glows
 * in its colour with the brightness the simulator gives it; leads and other metal stay as they are.
 */
function boardActivity(parts: ReadonlyArray<{ kind: string; ref: string; colour?: string }>, shapes: Map<string, THREE.Object3D>): (state: PartActivity) => void {
  const leds = parts.filter((p) => p.kind === 'led');
  let found: Map<string, THREE.MeshStandardMaterial[]> | undefined;
  const lit = new Map<string, number>();
  return (state) => {
    if (!leds.length) return;
    if (!found) {
      found = new Map();
      for (const led of leds) {
        const mats: THREE.MeshStandardMaterial[] = [];
        for (const root of shapes.values())
          root.traverse((o) => {
            if (o.name !== led.ref) return;
            o.traverse((x) => {
              const m = x as THREE.Mesh;
              if (!m.isMesh || Array.isArray(m.material)) return;
              const mat = m.material as THREE.MeshStandardMaterial;
              if (!mat.isMeshStandardMaterial || mat.metalness > 0.5) return;
              // Its own material, so one lit LED does not light the others (or another copy of the board).
              const own = mat.clone();
              m.material = own;
              mats.push(own);
            });
          });
        found.set(led.ref, mats);
      }
      // Before the model has loaded there is nothing to light: look again next time.
      if (![...found.values()].some((l) => l.length)) found = undefined;
      if (!found) return;
    }
    for (const led of leds) {
      const level = Math.max(0, Math.min(1, state.board?.[led.ref] ?? 0));
      if (lit.get(led.ref) === level) continue;
      lit.set(led.ref, level);
      for (const mat of found.get(led.ref) ?? []) {
        mat.emissive.set(LIGHT[led.colour ?? 'red'] ?? 0xff2a1a);
        // Bright enough to read as lit from across the bench (the whole lens glows, as a diffused LED does).
        mat.emissiveIntensity = level > 0 ? 1.2 + level * 4 : 0;
      }
    }
  };
}
