/**
 * The bench instruments' models doing what the real ones do, on the parts the tariro-workbench-parts
 * skill names in them:
 * - the bench supply (bench-psu-30v5a.glb): its four knobs turn with the volts and current limit set
 *   (about `knob_*_axis`), the power button sits in while it is on, the screen (`psu_display`) shows the
 *   output volts, amps and watts and the set values while it is on, and a mains lead runs from its inlet
 *   (`iec_inlet`) while it is plugged in;
 * - the multimeter (multimeter-tm117.glb): its tilt stand is open (`stand_hinge`), the dial turns to the
 *   function chosen (`rotary_axis`, with the positions the model lists), and the LCD (`dmm_lcd`) shows
 *   the reading.
 */
import * as THREE from 'three';
import { supplySettings, type MeterDial } from '@tariro-studio/core';
import type { PartActivity } from './customPartModel';

/** The dial's positions on the model, degrees clockwise from straight up; it is built at OFF. */
const DIAL_DEG: Record<MeterDial, number> = { off: -11, acv: 25, dcv: 47, mv: 65, ohm: 88, cont: 110, diode: 135, aca: 158, dca: 183 };
const DIAL_BUILT = -11;
/** How far the tilt stand opens, degrees. */
const STAND_OPEN = 60;

/** A part of the model that turns about one of its axis markers (an empty with a `direction`). */
interface Turner {
  meshes: Array<{ m: THREE.Object3D; pos: THREE.Vector3; quat: THREE.Quaternion }>;
  pivot: THREE.Vector3;
  axis: THREE.Vector3;
  angle: number;
}

function finder(shapes: Map<string, THREE.Object3D>) {
  return (name: string): THREE.Object3D | undefined => {
    for (const root of shapes.values()) {
      const o = root.getObjectByName(name);
      if (o) return o;
    }
    return undefined;
  };
}

function turner(find: (n: string) => THREE.Object3D | undefined, axisName: string, names: string[]): Turner | undefined {
  const ax = find(axisName);
  const meshes = names.map(find).filter((m): m is THREE.Object3D => !!m);
  if (!ax || !meshes.length) return undefined;
  const dir = (ax.userData['direction'] as number[] | undefined) ?? [0, 0, 1];
  return {
    meshes: meshes.map((m) => ({ m, pos: m.position.clone(), quat: m.quaternion.clone() })),
    pivot: ax.position.clone(),
    axis: new THREE.Vector3(dir[0], dir[1], dir[2]).normalize(),
    angle: 0,
  };
}

const q = new THREE.Quaternion();
const v = new THREE.Vector3();
function turn(t: Turner | undefined, deg: number): void {
  if (!t || Math.abs(t.angle - deg) < 0.01) return;
  t.angle = deg;
  q.setFromAxisAngle(t.axis, THREE.MathUtils.degToRad(deg));
  for (const { m, pos, quat } of t.meshes) {
    v.copy(pos).sub(t.pivot).applyQuaternion(q).add(t.pivot);
    m.position.copy(v);
    m.quaternion.copy(q).multiply(quat);
  }
}

/** A canvas shown on a screen mesh (lit from inside, as a backlit display is). */
function screenOn(mesh: THREE.Mesh | undefined, w: number, h: number) {
  if (!mesh || typeof document === 'undefined') return undefined;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  // The skill's screens are mapped with v down the glass, as glTF's own textures are.
  texture.flipY = false;
  const mat = new THREE.MeshStandardMaterial({ map: texture, emissiveMap: texture, emissive: 0xffffff, emissiveIntensity: 0.9, roughness: 0.35, metalness: 0 });
  mesh.material = mat;
  return { canvas, texture, g: canvas.getContext('2d'), drawn: '' };
}

const fixed = (n: number, whole: number, places: number) => {
  const s = Math.abs(n).toFixed(places);
  const [a, b] = s.split('.');
  return `${n < 0 ? '-' : ''}${a!.padStart(whole, '0')}${b !== undefined ? `.${b}` : ''}`;
};

export function instrumentActivity(model: 'bench-supply' | 'meter', shapes: Map<string, THREE.Object3D>): (state: PartActivity, dt: number) => void {
  let ready = false;
  let tick = 0;
  return model === 'bench-supply' ? supply() : meter();

  function supply() {
    let knobs: Record<'vc' | 'vf' | 'ic' | 'if', Turner | undefined> | undefined;
    let button: { m: THREE.Object3D; z: number } | undefined;
    let screen: ReturnType<typeof screenOn>;
    let lead: THREE.Mesh | undefined;
    return (state: PartActivity) => {
      const find = finder(shapes);
      if (!ready) {
        const display = find('psu_display') as THREE.Mesh | undefined;
        if (!display) return; // The model is still loading.
        ready = true;
        knobs = {
          vc: turner(find, 'knob_v_coarse_axis', ['knob_v_coarse']),
          vf: turner(find, 'knob_v_fine_axis', ['knob_v_fine']),
          ic: turner(find, 'knob_i_coarse_axis', ['knob_i_coarse']),
          if: turner(find, 'knob_i_fine_axis', ['knob_i_fine']),
        };
        const b = find('power_button');
        if (b) button = { m: b, z: b.position.z };
        screen = screenOn(display, 320, 506);
        // The mains lead: out of the inlet at the back, down off the back of the table.
        const inlet = find('iec_inlet') as THREE.Mesh | undefined;
        if (inlet) {
          // The skill's meshes sit at the model's origin, so the geometry's own box is where it is in the model.
          inlet.geometry.computeBoundingBox();
          const c = inlet.geometry.boundingBox!.getCenter(new THREE.Vector3()).applyMatrix4(inlet.matrix);
          const curve = new THREE.CatmullRomCurve3([c, c.clone().add(new THREE.Vector3(0, 0, -0.04)), c.clone().add(new THREE.Vector3(0.02, -0.025, -0.11)), c.clone().add(new THREE.Vector3(0.05, -0.03, -0.3))]);
          lead = new THREE.Mesh(new THREE.TubeGeometry(curve, 40, 0.0035, 10), new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.6 }));
          lead.name = 'mains_lead';
          lead.castShadow = true;
          inlet.parent?.add(lead);
        }
      }
      const set = supplySettings(state.instrument);
      const on = set.plugged && set.on;
      // Coarse knobs: a turn for every 3 V or 0.5 A; fine knobs: a turn for every 0.1 V or 0.01 A (clockwise = more).
      turn(knobs?.vc, -(Math.floor(set.volts) / 30) * 300);
      turn(knobs?.vf, -((set.volts * 10) % 10) * 32);
      turn(knobs?.ic, -(Math.floor(set.amps * 10) / 50) * 300);
      turn(knobs?.if, -((set.amps * 100) % 10) * 32);
      if (button) button.m.position.z = button.z - (set.on ? 0.0022 : 0);
      if (lead) lead.visible = set.plugged;
      if (!screen?.g) return;
      const volts = on ? Math.max(state.volts ?? set.volts, 0) : 0;
      const amps = on ? Math.max((state.milliamps ?? 0) / 1000, 0) : 0;
      const key = on ? `${volts.toFixed(2)}|${amps.toFixed(3)}|${set.volts}|${set.amps}|${state.cc}` : 'off';
      if (key === screen.drawn) return;
      screen.drawn = key;
      const g = screen.g;
      const { width: W, height: H } = screen.canvas;
      g.fillStyle = '#05070a';
      g.fillRect(0, 0, W, H);
      if (on) {
        g.textBaseline = 'alphabetic';
        const big = (text: string, unit: string, y: number, colour: string) => {
          g.fillStyle = colour;
          g.font = 'bold 74px "JetBrains Mono", monospace';
          g.fillText(text, 18, y);
          g.font = 'bold 34px "JetBrains Mono", monospace';
          g.fillText(unit, W - 44, y);
        };
        big(fixed(volts, 2, 2), 'V', 100, '#ffd84a');
        big(fixed(amps, 1, 3), 'A', 210, '#4ee6ff');
        big(fixed(volts * amps, 2, 2), 'W', 320, '#f2f2f2');
        // CV or CC: which one it is holding.
        g.font = 'bold 28px "JetBrains Mono", monospace';
        g.fillStyle = state.cc ? '#ff5a4a' : '#3ddc84';
        g.fillText(state.cc ? 'CC' : 'CV', 18, 372);
        g.fillStyle = '#8a96a3';
        g.font = '26px "JetBrains Mono", monospace';
        g.fillText(`Vset ${fixed(set.volts, 2, 2)} V`, 18, 430);
        g.fillText(`Iset ${fixed(set.amps, 1, 3)} A`, 18, 476);
      }
      screen.texture.needsUpdate = true;
    };
  }

  function meter() {
    let dial: Turner | undefined;
    let stand: Turner | undefined;
    let screen: ReturnType<typeof screenOn>;
    return (state: PartActivity, dt: number) => {
      const find = finder(shapes);
      if (!ready) {
        const lcd = find('dmm_lcd') as THREE.Mesh | undefined;
        if (!lcd) return;
        ready = true;
        dial = turner(find, 'rotary_axis', ['rotary_dial', 'rotary_dot']);
        stand = turner(find, 'stand_hinge', ['tilt_stand']);
        turn(stand, STAND_OPEN);
        screen = screenOn(lcd, 512, 305);
      }
      const at = state.instrument?.dial ?? 'off';
      // Clockwise seen from the front (its face is +Y).
      turn(dial, -(DIAL_DEG[at] - DIAL_BUILT));
      if (!screen?.g) return;
      tick += dt;
      const [main, unit, mode] = meterText(at, state);
      // A reading that changes is redrawn a few times a second, as a real meter updates.
      const key = `${at}|${main}|${unit}`;
      if (key === screen.drawn || (tick < 0.25 && screen.drawn.startsWith(`${at}|`))) return;
      tick = 0;
      screen.drawn = key;
      const g = screen.g;
      const { width: W, height: H } = screen.canvas;
      // A grey-green reflective LCD: dark segments, no backlight.
      g.fillStyle = at === 'off' ? '#5d6a5a' : '#b8c4ae';
      g.fillRect(0, 0, W, H);
      if (at !== 'off') {
        g.fillStyle = '#1c231b';
        g.textBaseline = 'alphabetic';
        g.textAlign = 'right';
        g.font = 'bold 118px "JetBrains Mono", monospace';
        g.fillText(main, W - 96, 200);
        g.font = 'bold 54px "JetBrains Mono", monospace';
        g.fillText(unit, W - 18, 200);
        g.textAlign = 'left';
        g.font = 'bold 40px "JetBrains Mono", monospace';
        g.fillText(mode, 24, 64);
        g.fillText('AUTO', 24, 280);
      }
      screen.texture.needsUpdate = true;
    };
  }
}

/** What the meter's LCD says: the number, its unit and the function. */
export function meterText(dial: MeterDial, s: PartActivity): [string, string, string] {
  const num = (x: number) => {
    // 6000 counts: four digits, the point where the range puts it.
    const a = Math.abs(x);
    const t = a >= 1000 ? x.toFixed(0) : a >= 100 ? x.toFixed(1) : a >= 10 ? x.toFixed(2) : x.toFixed(3);
    return t;
  };
  const volts = s.volts ?? 0;
  switch (dial) {
    case 'off':
      return ['', '', ''];
    case 'dcv':
      return Math.abs(volts) > 600 ? ['OL', 'V', 'DC'] : [num(volts), 'V', 'DC'];
    case 'acv':
      return ['0.000', 'V', 'AC'];
    case 'mv':
      return Math.abs(volts) > 0.6 ? ['OL', 'mV', 'DC'] : [num(volts * 1000), 'mV', 'DC'];
    case 'ohm':
    case 'cont': {
      const r = s.ohms ?? Infinity;
      const mode = dial === 'cont' ? '·)))' : 'Ω';
      if (!Number.isFinite(r) || r > 40e6) return ['OL', 'MΩ', mode];
      if (dial === 'cont' && r > 600) return ['OL', 'Ω', mode];
      return r >= 1e6 ? [num(r / 1e6), 'MΩ', mode] : r >= 1000 ? [num(r / 1000), 'kΩ', mode] : [num(r), 'Ω', mode];
    }
    case 'diode':
      return volts > 2.0 ? ['OL', 'V', '→|'] : [num(volts), 'V', '→|'];
    case 'aca':
      return ['0.000', 'A', 'AC'];
    case 'dca': {
      const a = (s.milliamps ?? 0) / 1000;
      return Math.abs(a) > 10 ? ['OL', 'A', 'DC'] : [num(a), 'A', 'DC'];
    }
  }
}
