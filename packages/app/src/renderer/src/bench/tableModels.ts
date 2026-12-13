/**
 * Modules that do not plug into the breadboard: they sit on the table in front of it, and jumper
 * wires join their pins to the breadboard holes (the workbench draws the wires). From Omorfo Tech
 * Labs' models (glTF in metres; parts labelled), measured in millimetres:
 * - LCD 16×2 with its I²C backpack: the panel's top at y 7.7 over x ±32.45, z ±8.4; the backpack
 *   underneath down to y −14.57; its I²C header's pins point −x, tips at x −41.8, y about −9.1,
 *   z −11.30 (GND), −8.76 (VCC), −6.22 (SDA), −3.68 (SCL). Its own loose jumper wires are hidden.
 * - Mini pump: body x −46…4.5, y 0…24, z −10…33; outlet nozzle on top at about (−6.3, 30.7, 3.5).
 *   Its own long cable is hidden; it is recoloured black, as the pumps sold are.
 * - TCS3200: PCB y 0…1.6, x ±16.5, z ±12; pins point down to y −8.5 at x −14.75 (S0, S1, OE, GND)
 *   and x 14.75 (S3, S2, OUT, VCC), z −3.11, −0.57, 1.97, 4.51; white LEDs up to y 12.9.
 * - Soil probe: prongs towards +z (to z 23.2), its two-pin header at the −z end; the jumper ends
 *   on its pins at about (3.3, 2.87, −51.9) and (5.7, 2.87, −51.9).
 */
import * as THREE from 'three';
import type { LcdView, PartState } from '@tariro-studio/core';
import lcdUrl from '@workbench-parts/lcd1602-i2c.glb?url';
import pumpUrl from '@workbench-parts/mini-water-pump.glb?url';
import colourUrl from '@workbench-parts/tcs3200.glb?url';
import soilUrl from '@workbench-parts/soil-moisture.glb?url';
import { loadGlb } from './glb';

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export interface TableModule {
  group: THREE.Group;
  /** Where each jumper wire leaves the module, in leg order, in the group's frame; with a point it passes first. */
  leads: Array<{ from: THREE.Vector3; via?: THREE.Vector3 }>;
  update(s: PartState | undefined): void;
  /** Animation (water flowing); true while something moves. */
  tick?(dt: number): boolean;
}

const named = (root: THREE.Object3D, name: RegExp): THREE.Object3D[] => {
  const out: THREE.Object3D[] = [];
  root.traverse((o) => {
    if (name.test((o.userData['label'] as string | undefined) ?? o.name)) out.push(o);
  });
  return out;
};

/** Load a model, scaled to millimetres, into `holder`; hide the parts named `hide`. */
function place(url: string, holder: THREE.Object3D, hide: RegExp | undefined, onReady: (root: THREE.Object3D) => void, onError: (e: unknown) => void, then?: (copy: THREE.Object3D) => void): void {
  loadGlb(url).then(
    (scene) => {
      const copy = scene.clone(true);
      copy.scale.setScalar(1000);
      if (hide) for (const o of named(copy, hide)) o.visible = false;
      holder.add(copy);
      then?.(copy);
      onReady(copy);
    },
    (e: unknown) => onError(e),
  );
}

/** Own glowing materials for the named parts (clones share materials otherwise). */
function glow(root: THREE.Object3D, name: RegExp, colour: number): (on: number) => void {
  const mats: THREE.MeshStandardMaterial[] = [];
  for (const o of named(root, name))
    o.traverse((m) => {
      const mesh = m as THREE.Mesh;
      if (!mesh.isMesh) return;
      const own = (mesh.material as THREE.MeshStandardMaterial).clone();
      own.emissive = new THREE.Color(colour);
      own.emissiveIntensity = 0;
      mesh.material = own;
      mats.push(own);
    });
  return (on) => mats.forEach((m) => (m.emissiveIntensity = on * 2));
}

// ───────── LCD ─────────

/** The panel's characters, drawn as the 5 × 8 dot cells of an HD44780 display. */
function lcdTexture(): { texture: THREE.CanvasTexture; draw(view: LcdView | undefined, lit: boolean, powered: boolean): void } {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  // One character's dots, from the browser's monospace font sampled onto a 5 × 8 grid.
  const glyphs = new Map<string, boolean[]>();
  const sample = document.createElement('canvas');
  sample.width = 50;
  sample.height = 80;
  const sctx = sample.getContext('2d', { willReadFrequently: true })!;
  const dots = (ch: string): boolean[] => {
    let g = glyphs.get(ch);
    if (g) return g;
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.clearRect(0, 0, 50, 80);
    sctx.fillStyle = '#fff';
    // Stretched to the HD44780's 5 × 7 proportions: capitals fill the top seven rows, the baseline on the seventh.
    sctx.setTransform(1, 0, 0, 1.35, 0, 0);
    sctx.font = 'bold 70px "DejaVu Sans Mono", monospace';
    sctx.textBaseline = 'alphabetic';
    sctx.textAlign = 'center';
    sctx.fillText(ch, 25, 70 / 1.35);
    const px = sctx.getImageData(0, 0, 50, 80).data;
    g = [];
    for (let r = 0; r < 8; r++)
      for (let c = 0; c < 5; c++) {
        let sum = 0;
        for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) sum += px[((r * 10 + y) * 50 + c * 10 + x) * 4 + 3]!;
        g.push(sum / 100 > 95);
      }
    glyphs.set(ch, g);
    return g;
  };
  const draw = (view: LcdView | undefined, lit: boolean, powered: boolean) => {
    ctx.fillStyle = lit ? '#2b63cc' : powered ? '#173d7a' : '#11264a';
    ctx.fillRect(0, 0, 1024, 256);
    const cellW = 1024 / 16;
    const cellH = 256 / 2;
    const dot = Math.min((cellW - 12) / 5, (cellH - 24) / 8);
    const boxes = powered && !!view && !view.ready;
    for (let row = 0; row < 2; row++)
      for (let col = 0; col < 16; col++) {
        const ch = boxes ? (row === 0 ? '█' : ' ') : view?.displayOn ? (view.lines[row]?.[col] ?? ' ') : ' ';
        const on = ch === '█' ? new Array<boolean>(40).fill(true) : dots(ch);
        const x0 = col * cellW + (cellW - dot * 5) / 2;
        const y0 = row * cellH + (cellH - dot * 8) / 2;
        for (let i = 0; i < 40; i++) {
          ctx.fillStyle = on[i] ? (lit ? '#f4f8ff' : '#9bb3da') : lit ? 'rgba(255,255,255,0.07)' : 'rgba(255,255,255,0.03)';
          ctx.fillRect(x0 + (i % 5) * dot + 0.6, y0 + Math.floor(i / 5) * dot + 0.6, dot - 1.2, dot - 1.2);
        }
      }
    texture.needsUpdate = true;
  };
  draw(undefined, false, false);
  return { texture, draw };
}

/** The LCD lying on the table, screen up, its I²C header on the left. */
export function buildLcd(at: THREE.Vector3, onReady: (root: THREE.Object3D) => void, onError: (e: unknown) => void): TableModule {
  const group = new THREE.Group();
  const body = new THREE.Group();
  body.position.copy(at).add(v(0, 14.6, 0)); // resting on its backpack
  group.add(body);
  place(lcdUrl, body, /^Jumper wires/, onReady, onError);
  const screen = lcdTexture();
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(62, 15.5), new THREE.MeshBasicMaterial({ map: screen.texture, toneMapped: false }));
  glass.rotation.x = -Math.PI / 2; // the text's top towards the pins of the LCD (away from the learner)
  glass.position.set(0, 7.78, 0);
  body.add(glass);
  const leads = [-11.3, -8.76, -6.22, -3.68].map((z) => ({ from: v(-41.8, -9.1, z).add(body.position) }));
  let last = '';
  return {
    group,
    leads,
    update: (s) => {
      const lit = (s?.level ?? 0) > 0;
      const powered = (s?.volts ?? 0) >= 4;
      const key = JSON.stringify([s?.lcd, lit, powered]);
      if (key !== last) screen.draw(s?.lcd, lit, powered);
      last = key;
    },
  };
}

// ───────── water pump ─────────

/** A pump module that can lead its hose to where the water should go (a plant pot), in the module's frame. */
export interface PumpModule extends TableModule {
  /** Run the hose to above this point and pour onto it (the soil's centre); without it the hose loops back into the tank. */
  aimAt(target: THREE.Vector3): void;
}

/** A soft streaky texture for falling water, scrolled along the stream while it flows. */
function waterTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgba(190, 225, 255, 0.55)';
  g.fillRect(0, 0, 32, 128);
  for (let i = 0; i < 26; i++) {
    const x = (i * 37) % 32;
    const y = (i * 53) % 128;
    g.fillStyle = i % 3 ? 'rgba(255, 255, 255, 0.85)' : 'rgba(120, 180, 235, 0.7)';
    g.fillRect(x, y, 2 + (i % 3), 10 + ((i * 7) % 18));
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * The mini submersible pump (black, as sold) at the bottom of a tank of water. Its black silicone
 * hose comes up out of the water and, once aimed, runs over to the plant pot and pours a stream onto
 * the soil while the pump runs: the water falls in an arc, splashes and darkens the soil, bubbles
 * rise round the pump, the pump hums (shakes a little) and the tank's water level drops slowly.
 */
export function buildPump(at: THREE.Vector3, onReady: (root: THREE.Object3D) => void, onError: (e: unknown) => void): PumpModule {
  const group = new THREE.Group();
  const glass = new THREE.Group();
  glass.position.copy(at);
  group.add(glass);
  const R = 34;
  const H = 50;
  const cup = new THREE.Mesh(
    new THREE.CylinderGeometry(R, R - 3, H, 48, 1, true),
    new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false }),
  );
  cup.position.y = H / 2;
  glass.add(cup);
  const rimRing = new THREE.Mesh(new THREE.TorusGeometry(R, 0.8, 8, 48), new THREE.MeshStandardMaterial({ color: 0xdfe9f2, roughness: 0.1, transparent: true, opacity: 0.5 }));
  rimRing.rotation.x = Math.PI / 2;
  rimRing.position.y = H;
  glass.add(rimRing);
  const WATER_H = 36;
  const water = new THREE.Mesh(new THREE.CylinderGeometry(R - 1.2, R - 3.4, WATER_H, 48), new THREE.MeshStandardMaterial({ color: 0x4f9fe0, roughness: 0.1, transparent: true, opacity: 0.3, depthWrite: false }));
  water.position.y = WATER_H / 2 + 0.5;
  water.renderOrder = 2;
  glass.add(water);
  const pump = new THREE.Group();
  const PUMP_AT = v(21, 0.5, -8); // its body centred in the tank
  pump.position.copy(PUMP_AT);
  glass.add(pump);
  // The model is drawn white; real mini pumps are black plastic.
  place(pumpUrl, pump, /^Cable/, onReady, onError, (copy) =>
    copy.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const m = (mesh.material as THREE.MeshStandardMaterial).clone();
      m.color = new THREE.Color(0x161616);
      m.roughness = 0.55;
      m.metalness = 0.05;
      if (m.map) m.map = null;
      mesh.material = m;
    }),
  );
  const outlet = v(-6.3, 30.7, 3.5).add(PUMP_AT);
  const hoseMat = new THREE.MeshStandardMaterial({ color: 0x121212, roughness: 0.45 });
  const hose = new THREE.Mesh(new THREE.BufferGeometry(), hoseMat);
  glass.add(hose);
  const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(3.1, 3.1, 3, 16), hoseMat);
  glass.add(nozzle);

  // Falling water: a translucent streaky stream, drops along it and splashes where it lands.
  const tex = waterTexture();
  const streamMat = new THREE.MeshStandardMaterial({ color: 0xcfe8ff, map: tex, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.85, depthWrite: false, emissive: 0x2a6fb0, emissiveIntensity: 0.25 });
  const stream = new THREE.Mesh(new THREE.BufferGeometry(), streamMat);
  stream.renderOrder = 3;
  glass.add(stream);
  const dropMat = new THREE.MeshStandardMaterial({ color: 0xd8efff, roughness: 0.05, transparent: true, opacity: 0.9, emissive: 0x3a80c0, emissiveIntensity: 0.3 });
  const dropGeo = new THREE.SphereGeometry(1, 10, 8);
  const drops = Array.from({ length: 22 }, () => {
    const d = new THREE.Mesh(dropGeo, dropMat);
    d.renderOrder = 3;
    glass.add(d);
    return d;
  });
  const splashes = Array.from({ length: 12 }, () => {
    const d = new THREE.Mesh(dropGeo, dropMat);
    d.renderOrder = 3;
    glass.add(d);
    return d;
  });
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xe6f4ff, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false });
  const rings = [0, 1].map(() => {
    const r = new THREE.Mesh(new THREE.RingGeometry(2.2, 3.4, 32), ringMat.clone());
    r.rotation.x = -Math.PI / 2;
    glass.add(r);
    return r;
  });
  const wetMat = new THREE.MeshStandardMaterial({ color: 0x2c1d12, roughness: 0.35, transparent: true, opacity: 0, depthWrite: false });
  const wet = new THREE.Mesh(new THREE.CircleGeometry(1, 32), wetMat);
  wet.rotation.x = -Math.PI / 2;
  glass.add(wet);
  const bubbleMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0, transparent: true, opacity: 0.55, depthWrite: false });
  const bubbles = Array.from({ length: 10 }, () => {
    const b = new THREE.Mesh(dropGeo, bubbleMat);
    glass.add(b);
    return b;
  });

  // The stream's arc: from the nozzle, its direction, and where it lands (all in the tank's frame).
  let arc = { from: v(0, 0, 0), vel: v(0, 0, 0), g: 900, land: 0, time: 0.3 };
  const arcAt = (t: number) => arc.from.clone().addScaledVector(arc.vel, t).add(v(0, -0.5 * arc.g * t * t, 0));
  const layHose = (pts: THREE.Vector3[]) => {
    hose.geometry.dispose();
    const path = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    hose.geometry = new THREE.TubeGeometry(path, 80, 2.4, 12, false);
    const end = path.getPoint(1);
    const dir = path.getTangent(1).normalize();
    nozzle.position.copy(end);
    nozzle.quaternion.setFromUnitVectors(v(0, 1, 0), dir);
    return { end: end.clone().addScaledVector(dir, 1.5), dir };
  };
  const setStream = (end: THREE.Vector3, dir: THREE.Vector3, landY: number) => {
    const speed = 105; // mm/s at the nozzle: a gentle garden-hose pour
    const vel = dir.clone().multiplyScalar(speed);
    const g = 900;
    // Solve from.y + vel.y t − g t²/2 = landY.
    const a = 0.5 * g;
    const b = -vel.y;
    const c = landY - end.y;
    const time = (-b + Math.sqrt(Math.max(b * b - 4 * a * c, 0))) / (2 * a);
    arc = { from: end, vel, g, land: landY, time };
    const pts = Array.from({ length: 24 }, (_, i) => arcAt((i / 23) * time));
    stream.geometry.dispose();
    const geo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 48, 2.1, 12, false);
    // Narrower where it falls fastest, as a real stream thins out.
    const pos = geo.attributes['position']!;
    const centre = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      const p = v(pos.getX(i), pos.getY(i), pos.getZ(i));
      const k = Math.min(Math.max((end.y - p.y) / Math.max(end.y - landY, 1), 0), 1);
      centre.copy(arcAt(k * time));
      p.sub(centre).multiplyScalar(1 - 0.45 * k).add(centre);
      pos.setXYZ(i, p.x, p.y, p.z);
    }
    geo.computeVertexNormals();
    stream.geometry = geo;
    const hit = arcAt(time);
    rings.forEach((r) => r.position.set(hit.x, landY + 0.3, hit.z));
    wet.position.set(hit.x, landY + 0.15, hit.z);
  };
  // Not aimed: up out of the water, over the rim and back into the tank.
  {
    const { end, dir } = layHose([outlet, v(outlet.x, 58, outlet.z), v(8, 70, -10), v(18, 60, -16), v(18, 47, -16)]);
    setStream(end, dir, WATER_H + 0.5);
  }

  // Its two wires come out of the top of the body, up over the rim.
  const top = v(-30, 24, 11).add(PUMP_AT).add(glass.position);
  const leads = [-1.2, 1.2].map((dz) => ({ from: top.clone().add(v(0, 0, dz)), via: v(top.x - 6, H + 8, glass.position.z - R + 6 + dz) }));
  let litres = 0;
  let clock = 0;
  let poured = 0; // seconds of pouring, for the wet patch and the falling water level
  const show = (on: boolean) => {
    stream.visible = on;
    for (const d of [...drops, ...splashes, ...bubbles]) d.visible = on;
    rings.forEach((r) => (r.visible = on));
  };
  show(false);
  return {
    group,
    leads,
    aimAt: (target) => {
      // The target in the tank's frame; the hose leaves the tank on the side facing it.
      const t = target.clone().sub(glass.position);
      const side = v(t.x, 0, t.z).normalize();
      const rim = v(side.x * (R - 6), H + 10, side.z * (R - 6));
      const over = v(side.x * (R + 6), H + 16, side.z * (R + 6));
      // The nozzle hangs just inside the pot's rim, pointing in and slightly down at the soil.
      const back = side.clone().multiplyScalar(-1); // from the soil back towards the tank
      const tip = t.clone().addScaledVector(back, 19).add(v(0, 32, 0));
      const mid = over.clone().lerp(tip, 0.5).add(v(0, 22, 0));
      const pre = tip.clone().addScaledVector(back, 9).add(v(0, 1.5, 0));
      const { end, dir } = layHose([outlet, v(outlet.x, 52, outlet.z), rim, over, mid, pre, tip]);
      setStream(end, dir, t.y);
    },
    update: (s) => {
      litres = s?.amount ?? 0;
      show(litres > 0);
    },
    tick: (dt) => {
      if (litres <= 0) {
        pump.position.copy(PUMP_AT);
        // The wet patch soaks in once the water stops.
        wetMat.opacity = Math.max(0, wetMat.opacity - dt * 0.15);
        return wetMat.opacity > 0;
      }
      clock += dt;
      poured += dt;
      const flow = Math.min(litres / 100, 1);
      // The pump hums: a fine shake.
      pump.position.set(PUMP_AT.x + Math.sin(clock * 97) * 0.12, PUMP_AT.y + Math.sin(clock * 131) * 0.08, PUMP_AT.z + Math.cos(clock * 89) * 0.12);
      tex.offset.y = (tex.offset.y - dt * 2.4) % 1;
      streamMat.opacity = 0.55 + 0.35 * flow;
      drops.forEach((d, i) => {
        const k = (clock * 1.7 + i / drops.length) % 1;
        const p = arcAt(k * arc.time);
        const wob = Math.sin(i * 12.9 + clock * 9) * 0.9;
        d.position.set(p.x + wob, p.y, p.z + Math.cos(i * 7.3) * 0.9);
        d.scale.setScalar(0.55 + 0.35 * ((i * 0.618) % 1));
      });
      const hit = arcAt(arc.time);
      splashes.forEach((d, i) => {
        const k = (clock * 2.6 + i / splashes.length) % 1;
        const ang = i * 2.39996;
        const r = 9 * k;
        d.position.set(hit.x + Math.cos(ang) * r, arc.land + 0.5 + 9 * k * (1 - k) * 2.2, hit.z + Math.sin(ang) * r);
        d.scale.setScalar(0.5 * (1 - k) + 0.15);
      });
      rings.forEach((ring, i) => {
        const k = (clock * 1.3 + i * 0.5) % 1;
        ring.scale.setScalar(0.8 + k * 2.4);
        (ring.material as THREE.MeshBasicMaterial).opacity = 0.35 * (1 - k);
      });
      const spread = Math.min(4 + poured * 4, 17);
      wet.scale.setScalar(spread);
      wetMat.opacity = Math.min(0.75, 0.2 + poured * 0.2);
      bubbles.forEach((b, i) => {
        const k = (clock * 0.9 + i / bubbles.length) % 1;
        const level = water.position.y + (WATER_H * water.scale.y) / 2;
        b.position.set(PUMP_AT.x - 18 + Math.sin(i * 4.1) * 10 + Math.sin(clock * 3 + i) * 1.2, 12 + k * (level - 12), PUMP_AT.z + Math.cos(i * 2.7) * 10);
        b.scale.setScalar(0.5 + 0.4 * ((i * 0.37) % 1));
      });
      // The tank slowly empties (to a quarter lower at most).
      const drop = Math.min(poured * 0.006, 0.25);
      water.scale.y = 1 - drop;
      water.position.y = (WATER_H * water.scale.y) / 2 + 0.5;
      return true;
    },
  };
}

// ───────── TCS3200 ─────────

/** The colour sensor standing on its pins on the table, LEDs up, with the card it is reading held above it. */
export function buildColourSensor(at: THREE.Vector3, onReady: (root: THREE.Object3D) => void, onError: (e: unknown) => void): TableModule {
  const group = new THREE.Group();
  const body = new THREE.Group();
  body.position.copy(at).add(v(0, 8.5, 0));
  group.add(body);
  let leds: (on: number) => void = () => {};
  place(colourUrl, body, undefined, onReady, onError, (copy) => (leds = glow(copy, /^White LED/, 0xfff6e0)));
  const cardMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, transparent: true, opacity: 0.8 });
  const card = new THREE.Mesh(new THREE.BoxGeometry(40, 1, 30), cardMat);
  card.position.set(0, 12.9 + 14, 0);
  body.add(card);
  const zs = [-3.11, -0.57, 1.97, 4.51];
  // Leg order: S0, S1, OE, GND (left header), then S3, S2, OUT, VCC (right header).
  const leads = [...zs.map((z) => v(-14.75, -8.4, z)), ...zs.map((z) => v(14.75, -8.4, z))].map((p) => ({ from: p.add(body.position) }));
  return {
    group,
    leads,
    update: (s) => {
      const rgb = s?.rgb ?? [1, 1, 1];
      cardMat.color.setRGB(rgb[0], rgb[1], rgb[2], THREE.SRGBColorSpace);
      leds((s?.volts ?? 0) >= 2.7 ? 1 : 0);
    },
  };
}

// ───────── soil probe ─────────

/** The soil probe pushed into a pot of soil; the soil darkens as it gets wetter. Returns where its two wires start. */
export function buildSoilPot(at: THREE.Vector3, onReady: (root: THREE.Object3D) => void, onError: (e: unknown) => void): { group: THREE.Group; pins: [THREE.Vector3, THREE.Vector3]; setMoisture(m: number): void } {
  const group = new THREE.Group();
  group.position.copy(at);
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(26, 20, 40, 40, 1, true), new THREE.MeshStandardMaterial({ color: 0xb4532a, roughness: 0.85, side: THREE.DoubleSide }));
  pot.position.y = 20;
  group.add(pot);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(26, 1.8, 10, 40), pot.material);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 40;
  group.add(rim);
  const soilMat = new THREE.MeshStandardMaterial({ color: 0x8a6a4a, roughness: 1 });
  const soil = new THREE.Mesh(new THREE.CircleGeometry(25, 40), soilMat);
  soil.rotation.x = -Math.PI / 2;
  soil.position.y = 36;
  group.add(soil);
  // The probe upright, prongs down into the soil (model +z → down), its face towards the learner.
  const probe = new THREE.Group();
  probe.rotation.x = Math.PI / 2;
  probe.position.set(-20, 36 - 16 + 23.2, -1.5);
  group.add(probe);
  place(soilUrl, probe, /^(Comparator board|Jumper wires)/, onReady, onError);
  probe.updateMatrix();
  const pins = [v(3.3, 2.87, -51.9), v(5.7, 2.87, -51.9)].map((p) => p.applyMatrix4(probe.matrix).add(group.position)) as [THREE.Vector3, THREE.Vector3];
  const dry = new THREE.Color(0x8f7151);
  const wet = new THREE.Color(0x3a281b);
  return { group, pins, setMoisture: (m) => soilMat.color.copy(dry).lerp(wet, Math.min(Math.max(m, 0), 1)) };
}
