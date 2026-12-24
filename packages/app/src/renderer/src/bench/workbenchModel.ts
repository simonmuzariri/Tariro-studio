/**
 * The workbench the circuit is built on: a beech butcher-block top on four legs with a shelf under
 * it, a green self-healing cutting mat where the breadboard sits, a pegboard wall behind with a few
 * hand tools, and the workshop floor. Everything is in millimetres; the top surface is at y = 0, so
 * the parts, the board and the robot car stand on it as before.
 *
 * The top is wide (2.8 m × 2.4 m) because a robot car drives up to a metre from where it starts.
 */
import * as THREE from 'three';

export const BENCH_TOP = 0;
const W = 2800;
const D = 2400;
const T = 45;
const BACK = -1250;
const FLOOR = -900;
/** The cutting mat, centred under the breadboard. */
const MAT = { w: 620, d: 440, x: 0, z: -40 };

/** A random number in [0, 1) from a seed: the grain looks the same every time. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function texture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeat?: [number, number]): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(...repeat);
  }
  return t;
}

/** Beech strips glued side by side, each its own shade, with fine grain running along it. */
function butcherBlock(): THREE.CanvasTexture {
  const r = rng(7);
  return texture(
    1024,
    1024,
    (g) => {
      const strips = 12;
      const sw = 1024 / strips;
      for (let i = 0; i < strips; i++) {
        const tone = 0.86 + r() * 0.16;
        const [cr, cg, cb] = [196 * tone, 150 * tone, 104 * tone];
        g.fillStyle = `rgb(${cr | 0},${cg | 0},${cb | 0})`;
        g.fillRect(0, i * sw, 1024, sw);
        // Grain: long, slightly wavy darker lines along the strip.
        for (let k = 0; k < 26; k++) {
          const y0 = i * sw + r() * sw;
          g.strokeStyle = `rgba(${(cr * 0.72) | 0},${(cg * 0.68) | 0},${(cb * 0.62) | 0},${0.12 + r() * 0.2})`;
          g.lineWidth = 0.6 + r() * 1.4;
          g.beginPath();
          g.moveTo(0, y0);
          const amp = 0.6 + r() * 2;
          const f = 0.004 + r() * 0.01;
          const ph = r() * 6;
          for (let x = 0; x <= 1024; x += 16) g.lineTo(x, Math.min(Math.max(y0 + Math.sin(x * f + ph) * amp, i * sw + 1), (i + 1) * sw - 1));
          g.stroke();
        }
        // The odd small knot.
        if (r() < 0.25) {
          const kx = r() * 1024;
          const ky = i * sw + sw / 2;
          for (let k = 5; k > 0; k--) {
            g.strokeStyle = `rgba(110,70,38,${0.08 * k})`;
            g.beginPath();
            g.ellipse(kx, ky, 4 + k * 4, 1.5 + k * 1.2, 0, 0, Math.PI * 2);
            g.stroke();
          }
        }
        // The glue line between strips.
        g.fillStyle = 'rgba(90,60,35,0.35)';
        g.fillRect(0, i * sw, 1024, 1.2);
      }
      // Wear: faint scratches and a few ink marks from years of use.
      for (let k = 0; k < 60; k++) {
        g.strokeStyle = `rgba(255,240,220,${0.04 + r() * 0.05})`;
        g.lineWidth = 0.5;
        const x = r() * 1024;
        const y = r() * 1024;
        const a = r() * Math.PI;
        const l = 10 + r() * 60;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
        g.stroke();
      }
    },
    [2, 2],
  );
}

/** A green self-healing cutting mat: a 10 mm grid, every 50 mm stronger, and a ruler along two edges. */
function cuttingMat(): THREE.CanvasTexture {
  const px = 2; // pixels per mm
  return texture(MAT.w * px, MAT.d * px, (g) => {
    g.fillStyle = '#2f6b4f';
    g.fillRect(0, 0, MAT.w * px, MAT.d * px);
    for (let mm = 0; mm <= Math.max(MAT.w, MAT.d); mm += 10) {
      const major = mm % 50 === 0;
      g.strokeStyle = major ? 'rgba(220,240,225,0.55)' : 'rgba(220,240,225,0.22)';
      g.lineWidth = major ? 1.4 : 0.8;
      if (mm <= MAT.w) {
        g.beginPath();
        g.moveTo(mm * px, 0);
        g.lineTo(mm * px, MAT.d * px);
        g.stroke();
      }
      if (mm <= MAT.d) {
        g.beginPath();
        g.moveTo(0, mm * px);
        g.lineTo(MAT.w * px, mm * px);
        g.stroke();
      }
    }
    g.fillStyle = 'rgba(230,245,235,0.75)';
    g.font = `${7 * px}px sans-serif`;
    for (let mm = 50; mm < MAT.w; mm += 50) g.fillText(String(mm / 10), mm * px + 2, MAT.d * px - 6);
    for (let mm = 50; mm < MAT.d; mm += 50) g.fillText(String(mm / 10), 4, mm * px - 3);
  });
}

/** Masonite pegboard: holes on a 25 mm grid. */
function pegboard(dark: boolean): THREE.CanvasTexture {
  return texture(
    256,
    256,
    (g) => {
      g.fillStyle = dark ? '#6b5640' : '#b8976e';
      g.fillRect(0, 0, 256, 256);
      g.fillStyle = dark ? '#2a2119' : '#4b3a28';
      for (let y = 16; y < 256; y += 32) for (let x = 16; x < 256; x += 32) {
        g.beginPath();
        g.arc(x, y, 4.2, 0, Math.PI * 2);
        g.fill();
      }
    },
    [W / 200, 1200 / 200],
  );
}

/** Concrete workshop floor. */
function concrete(): THREE.CanvasTexture {
  const r = rng(3);
  return texture(
    256,
    256,
    (g) => {
      g.fillStyle = '#8d8d8a';
      g.fillRect(0, 0, 256, 256);
      for (let k = 0; k < 1800; k++) {
        const v = 110 + r() * 60;
        g.fillStyle = `rgba(${v | 0},${v | 0},${(v - 4) | 0},0.35)`;
        g.fillRect(r() * 256, r() * 256, 1 + r() * 2, 1 + r() * 2);
      }
    },
    [12, 12],
  );
}

const box = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, shadows = true): THREE.Mesh => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = shadows;
  m.receiveShadow = true;
  return m;
};

/** Simple hand tools hanging on the pegboard: pliers, a screwdriver, a ruler, a reel of solder. */
function tools(): THREE.Group {
  const g = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: 0xb8bcc2, metalness: 0.9, roughness: 0.35 });
  const red = new THREE.MeshStandardMaterial({ color: 0xc62828, roughness: 0.6 });
  const yellow = new THREE.MeshStandardMaterial({ color: 0xf2b705, roughness: 0.55 });
  const blue = new THREE.MeshStandardMaterial({ color: 0x1e5aa8, roughness: 0.55 });
  const hook = (x: number, y: number) => {
    const h = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.5, 40, 8), steel);
    h.rotation.x = Math.PI / 2;
    h.position.set(x, y, 20);
    g.add(h);
  };
  // Pliers: two handles and a steel nose.
  const pliers = new THREE.Group();
  for (const s of [-1, 1]) {
    const handle = new THREE.Mesh(new THREE.CapsuleGeometry(8, 110, 4, 12), red);
    handle.position.set(s * 14, -70, 0);
    handle.rotation.z = s * 0.14;
    pliers.add(handle);
  }
  const nose = new THREE.Mesh(new THREE.ConeGeometry(14, 70, 12), steel);
  nose.position.y = 30;
  pliers.add(nose);
  pliers.position.set(-420, 0, 22);
  hook(-420, 70);
  // Screwdrivers of two sizes.
  const driver = (x: number, mat: THREE.Material, len: number) => {
    const d = new THREE.Group();
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(13, 15, 95, 16), mat);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, len, 10), steel);
    shaft.position.y = -95 / 2 - len / 2;
    d.add(handle, shaft);
    d.position.set(x, 10, 26);
    hook(x, 66);
    g.add(d);
  };
  driver(-260, yellow, 120);
  driver(-200, blue, 90);
  // A steel ruler.
  const ruler = box(30, 300, 1.5, steel, 300, -40, 4, false);
  hook(300, 120);
  // A reel of solder.
  const reel = new THREE.Mesh(new THREE.CylinderGeometry(40, 40, 30, 24), new THREE.MeshStandardMaterial({ color: 0x9aa0a6, metalness: 0.8, roughness: 0.3 }));
  reel.rotation.x = Math.PI / 2;
  reel.position.set(470, 20, 30);
  hook(470, 20);
  g.add(pliers, ruler, reel);
  g.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) o.castShadow = true;
  });
  return g;
}

export interface WorkbenchModel {
  group: THREE.Group;
  setTheme(theme: 'dark' | 'light'): void;
}

export function buildWorkbench(theme: 'dark' | 'light'): WorkbenchModel {
  const group = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ map: butcherBlock(), roughness: 0.78, envMapIntensity: 0.25 });
  const endGrain = new THREE.MeshStandardMaterial({ color: 0xa87c52, roughness: 0.85 });
  const frame = new THREE.MeshStandardMaterial({ color: 0x3b3f45, metalness: 0.4, roughness: 0.6 });

  // The top: its upper face at y = 0, the plank edges showing on the front and the sides.
  const top = new THREE.Mesh(new THREE.BoxGeometry(W, T, D), [endGrain, endGrain, wood, endGrain, endGrain, endGrain]);
  top.position.set(0, BENCH_TOP - T / 2, BACK + D / 2);
  top.receiveShadow = true;
  group.add(top);

  // The cutting mat under the breadboard (thin, so the parts on it stay at table height).
  // Its surface just above the wood (no depth offset: that would hide cables lying on it).
  const mat = new THREE.Mesh(new THREE.PlaneGeometry(MAT.w, MAT.d), new THREE.MeshStandardMaterial({ map: cuttingMat(), roughness: 0.95, envMapIntensity: 0.1 }));
  mat.rotation.x = -Math.PI / 2;
  mat.position.set(MAT.x, BENCH_TOP + 0.6, MAT.z);
  mat.receiveShadow = true;
  group.add(mat);

  // Steel legs, rails and a lower shelf.
  const legY = (BENCH_TOP - T + FLOOR) / 2;
  const legH = BENCH_TOP - T - FLOOR;
  for (const x of [-W / 2 + 80, W / 2 - 80]) for (const z of [BACK + 80, BACK + D - 80]) group.add(box(70, legH, 70, frame, x, legY, z));
  group.add(box(W - 160, 60, 40, frame, 0, BENCH_TOP - T - 30, BACK + D - 80));
  group.add(box(W - 160, 30, D - 200, new THREE.MeshStandardMaterial({ color: 0x8a6a48, roughness: 0.85 }), 0, FLOOR + 160, BACK + D / 2));

  // The workshop floor and the pegboard wall behind the bench.
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000), new THREE.MeshStandardMaterial({ map: concrete(), roughness: 0.95, envMapIntensity: 0.1 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = FLOOR;
  floor.receiveShadow = true;
  group.add(floor);
  const boardMat = new THREE.MeshStandardMaterial({ map: pegboard(theme === 'dark'), roughness: 0.9, envMapIntensity: 0.15 });
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(W, 1200), boardMat);
  wall.position.set(0, 600, BACK - 5);
  wall.receiveShadow = true;
  group.add(wall);
  const rack = tools();
  rack.position.set(0, 560, BACK);
  group.add(rack);

  return {
    group,
    setTheme(t) {
      boardMat.map?.dispose();
      boardMat.map = pegboard(t === 'dark');
      boardMat.needsUpdate = true;
      wood.color.setScalar(t === 'dark' ? 0.72 : 1);
    },
  };
}
