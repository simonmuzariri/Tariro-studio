/**
 * Modules that do not plug into the breadboard: they sit on the table in front of it, and jumper
 * wires join their pins to the breadboard holes (the workbench draws the wires). From Omorfo Tech
 * Labs' models (glTF in metres; parts labelled), measured in millimetres:
 * - LCD 16×2 with its I²C backpack: the panel's top at y 7.7 over x ±32.45, z ±8.4; the backpack
 *   underneath down to y −14.57; its I²C header's pins point −x, tips at x −41.8, y about −9.1,
 *   z −11.30 (GND), −8.76 (VCC), −6.22 (SDA), −3.68 (SCL). Its own loose jumper wires are hidden.
 * - Mini pump: body x −46…4.5, y 0…24, z −10…33; outlet nozzle on top at about (−6.3, 30.7, 3.5).
 *   Its own long cable is hidden.
 * - TCS3200: PCB y 0…1.6, x ±16.5, z ±12; pins point down to y −8.5 at x −14.75 (S0, S1, OE, GND)
 *   and x 14.75 (S3, S2, OUT, VCC), z −3.11, −0.57, 1.97, 4.51; white LEDs up to y 12.9.
 * - Soil probe: prongs towards +z (to z 23.2), its two-pin header at the −z end; the jumper ends
 *   on its pins at about (3.3, 2.87, −51.9) and (5.7, 2.87, −51.9).
 */
import * as THREE from 'three';
import type { LcdView, PartState } from '@tariro-studio/core';
import lcdUrl from '../assets/parts/lcd1602-i2c.glb?url';
import pumpUrl from '../assets/parts/mini-water-pump.glb?url';
import colourUrl from '../assets/parts/tcs3200.glb?url';
import soilUrl from '../assets/parts/soil-moisture.glb?url';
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

/** The pump at the bottom of a glass of water; a clear silicone tube from its outlet loops back into the glass. */
export function buildPump(at: THREE.Vector3, onReady: (root: THREE.Object3D) => void, onError: (e: unknown) => void): TableModule {
  const group = new THREE.Group();
  const glass = new THREE.Group();
  glass.position.copy(at);
  group.add(glass);
  const R = 34;
  const H = 50;
  const cup = new THREE.Mesh(
    new THREE.CylinderGeometry(R, R - 3, H, 48, 1, true),
    new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false }),
  );
  cup.position.y = H / 2;
  glass.add(cup);
  const water = new THREE.Mesh(new THREE.CylinderGeometry(R - 1.2, R - 3.4, 36, 48), new THREE.MeshStandardMaterial({ color: 0x5aa9e6, roughness: 0.15, transparent: true, opacity: 0.32, depthWrite: false }));
  water.position.y = 18.5;
  water.renderOrder = 2;
  glass.add(water);
  // Rings on the water's surface while the tube pours into it.
  const ripple = new THREE.Mesh(new THREE.RingGeometry(3, 5, 32), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
  ripple.rotation.x = -Math.PI / 2;
  ripple.position.set(18, 36.7, -16);
  glass.add(ripple);
  const pump = new THREE.Group();
  pump.position.set(21, 0.5, -8); // its body centred in the glass
  glass.add(pump);
  place(pumpUrl, pump, /^Cable/, onReady, onError);
  // The outlet tube: up out of the water, over the rim and back down into the glass.
  const outlet = v(-6.3, 30.7, 3.5).add(pump.position);
  const path = new THREE.CatmullRomCurve3([outlet, v(outlet.x, 58, outlet.z), v(8, 70, -10), v(18, 58, -16), v(18, 42, -16)], false, 'centripetal');
  const tube = new THREE.Mesh(new THREE.TubeGeometry(path, 48, 3, 12, false), new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.25, transparent: true, opacity: 0.45, depthWrite: false }));
  glass.add(tube);
  const flowMat = new THREE.MeshBasicMaterial({ color: 0x6fb8ff, transparent: true, opacity: 0, depthWrite: false });
  const flow = new THREE.Mesh(new THREE.TubeGeometry(path, 48, 2.1, 10, false), flowMat);
  glass.add(flow);
  const stream = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.2, 6, 10), flowMat);
  stream.position.set(18, 39.5, -16);
  glass.add(stream);
  // Its two wires come out of the top of the body, up over the rim.
  const top = v(-30, 24, 11).add(pump.position).add(glass.position);
  const leads = [-1.2, 1.2].map((dz) => ({ from: top.clone().add(v(0, 0, dz)), via: v(top.x - 6, H + 8, glass.position.z - R + 6 + dz) }));
  let litres = 0;
  let phase = 0;
  return {
    group,
    leads,
    update: (s) => {
      litres = s?.amount ?? 0;
      flowMat.opacity = litres > 0 ? 0.35 + 0.45 * (litres / 100) : 0;
      stream.visible = litres > 0;
    },
    tick: (dt) => {
      if (litres <= 0) {
        ripple.material.opacity = 0;
        return false;
      }
      phase = (phase + dt * 1.6) % 1;
      ripple.scale.setScalar(1 + phase * 3);
      ripple.material.opacity = 0.5 * (1 - phase);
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
