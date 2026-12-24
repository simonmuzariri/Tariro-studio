/**
 * The sensor modules and the 9 V battery on the workbench, from Omorfo Tech Labs' models (glTF in
 * metres; parts named). Each module is placed by the tip of its first pin, so whatever way the
 * model was drawn, its pins land in the breadboard holes the part's legs are in.
 *
 * Measured in the models (millimetres):
 * - FC-51: a right-angle header off one end (+x), pins at z −2.54 (VCC), 0 (GND), +2.54 (OUT),
 *   tips at x 22.5, y 2.85. It stands on its pins, components towards the learner, eyes up.
 * - HC-SR04: pins in the board's plane along +z (tips at z 19.28), x −3.81 (VCC) … 3.81 (GND).
 *   It stands on them, the transducers towards the learner.
 * - Slot sensor: the same, tips at z 19.58, x −4.54 (VCC), −2.0 (GND), 0.54 (OUT); its slot is
 *   between x −2.45 and 2.45 under y 11.
 * - Battery: upright, terminals on top (y 47.75), + at x 6.35; the snap clips on upside down.
 * - Traffic light: a right-angle header along +z (tips at z 34.94, y 2.87), x −3.81 (G) … 3.81 (GND);
 *   it stands on it, LEDs towards the learner.
 * - Soil sensor's comparator board: a right-angle header off one end (−x, tips at x −55.5, y 2.87),
 *   z 18.19 (VCC) … 25.81 (AO); it stands on it like the IR sensor. Its probe (model z −52 … 23,
 *   prongs at +z) is drawn on its own, in a pot of soil.
 */
import * as THREE from 'three';
import fc51Url from '@workbench-parts/fc51-ir-sensor.glb?url';
import sonarUrl from '@workbench-parts/hc-sr04.glb?url';
import slotUrl from '@workbench-parts/slot-speed-sensor.glb?url';
import batteryUrl from '@workbench-parts/battery-9v.glb?url';
import snapUrl from '@workbench-parts/battery-snap.glb?url';
import trafficUrl from '@workbench-parts/traffic-light.glb?url';
import soilUrl from '@workbench-parts/soil-moisture.glb?url';
import { loadGlb } from './glb';

/** How deep a pin goes into a breadboard hole. */
const INSERT = 6;

type Basis = [THREE.Vector3, THREE.Vector3, THREE.Vector3];
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

interface Spec {
  url: string;
  /** Where the model's x, y and z axes point on the bench. */
  basis: Basis;
  /** The first leg's pin tip, model millimetres. */
  tip: THREE.Vector3;
}

export const MODULES = {
  // Model x (the pins) down, y (component side) towards the learner, z (pin row) to the left.
  'ir-obstacle': { url: fc51Url, basis: [v(0, -1, 0), v(0, 0, 1), v(-1, 0, 0)], tip: v(22.5, 2.85, 2.54) },
  // Model z (the pins) down, y (transducers) towards the learner, x along the pin row.
  ultrasonic: { url: sonarUrl, basis: [v(1, 0, 0), v(0, 0, 1), v(0, -1, 0)], tip: v(-3.81, 0.93, 19.28) },
  'speed-sensor': { url: slotUrl, basis: [v(1, 0, 0), v(0, 0, 1), v(0, -1, 0)], tip: v(-4.54, 0.93, 19.58) },
  'traffic-light': { url: trafficUrl, basis: [v(1, 0, 0), v(0, 0, 1), v(0, -1, 0)], tip: v(-3.81, 2.87, 34.94) },
  // Model −x (the pins) down, y towards the learner, z (pin row) to the right.
  'soil-moisture': { url: soilUrl, basis: [v(0, 1, 0), v(0, 0, 1), v(1, 0, 0)], tip: v(-55.5, 2.87, 18.19) },
} satisfies Record<string, Spec>;
export type ModuleKind = keyof typeof MODULES;

const named = (root: THREE.Object3D, name: RegExp): THREE.Object3D[] => {
  const out: THREE.Object3D[] = [];
  root.traverse((o) => {
    const label = (o.userData['label'] as string | undefined) ?? o.name;
    if (name.test(label)) out.push(o);
  });
  return out;
};

/** Give these parts of a clone their own glowing material (clones share materials otherwise). */
function glowing(root: THREE.Object3D, name: RegExp, colour: number): (on: number) => void {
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
  return (on) => mats.forEach((m) => (m.emissiveIntensity = on * 2.2));
}

export interface ModuleView {
  group: THREE.Group;
  /** Light the module's LEDs: `power` while it has power, `signal` its output LED. */
  setLeds(power: boolean, signal: boolean): void;
  /** The slot sensor's slot centre, on the bench (for the disc that turns in it). */
  slotCentre?: THREE.Vector3;
  /** The traffic light's LEDs, 0…1 each (red, yellow, green). */
  setLights?(lights: [number, number, number]): void;
  /** A point given in the model's millimetres, in the group's frame. */
  toGroup(p: THREE.Vector3): THREE.Vector3;
}

/**
 * A module whose first pin tip goes to (0, `holeTop` − INSERT, 0), the other pins along +x as its
 * legs are. `onReady` gets the loaded model (to tag it with the part id).
 */
export function buildModule(kind: ModuleKind, holeTop: number, onReady: (root: THREE.Object3D) => void, onError: (e: unknown) => void): ModuleView {
  const spec: Spec = MODULES[kind];
  const group = new THREE.Group();
  const wrapper = new THREE.Group();
  const m = new THREE.Matrix4().makeBasis(...spec.basis);
  wrapper.quaternion.setFromRotationMatrix(m);
  const tip = spec.tip.clone().applyMatrix4(m);
  wrapper.position.set(-tip.x, holeTop - INSERT - tip.y, -tip.z);
  group.add(wrapper);
  let leds: (power: boolean, signal: boolean) => void = () => {};
  let lights: (l: [number, number, number]) => void = () => {};
  loadGlb(spec.url).then(
    (scene) => {
      const copy = scene.clone(true);
      copy.scale.setScalar(1000); // metres → millimetres
      wrapper.add(copy);
      if (kind === 'ir-obstacle') {
        const power = glowing(copy, /^Power LED$/, 0xff2020);
        const obstacle = glowing(copy, /^Obstacle LED$/, 0x30ff40);
        leds = (p, s) => {
          power(p ? 1 : 0);
          obstacle(s ? 1 : 0);
        };
      } else if (kind === 'soil-moisture') {
        // The probe and its jumper wires are drawn apart (the probe stands in its pot).
        for (const o of named(copy, /^(Fork probe|Jumper wires)/)) o.visible = false;
        const power = glowing(copy, /^Power LED/, 0xff2020);
        const wet = glowing(copy, /^DO LED/, 0x30ff40);
        leds = (p, s) => {
          power(p ? 1 : 0);
          wet(s ? 1 : 0);
        };
      } else if (kind === 'traffic-light') {
        const lamps = [glowing(copy, /^Red LED/, 0xff2a1a), glowing(copy, /^Yellow LED/, 0xffb300), glowing(copy, /^Green LED/, 0x20ff50)];
        lights = (l) => lamps.forEach((f, i) => f(l[i] ?? 0));
      } else if (kind === 'speed-sensor') {
        // Its power and output LEDs are one part in the model: they light while it has power.
        const red = glowing(copy, /^LED_red_lenses$/, 0xff2020);
        leds = (p) => red(p ? 1 : 0);
      }
      onReady(copy);
    },
    (e: unknown) => onError(e),
  );
  const view: ModuleView = { group, setLeds: (p, s) => leds(p, s), setLights: (l) => lights(l), toGroup: (p) => p.clone().applyMatrix4(m).add(wrapper.position) };
  if (kind === 'speed-sensor') view.slotCentre = v(0, 8, 0).applyMatrix4(m).add(wrapper.position);
  return view;
}

/** A 20-slot (or `slots`) encoder disc, turning in the slot sensor's slot about the bench x axis. */
export function encoderDisc(slots: number): THREE.Group {
  const disc = new THREE.Group();
  const radius = 12.5;
  const mat = new THREE.MeshStandardMaterial({ color: 0x202020, roughness: 0.6, side: THREE.DoubleSide });
  // The rim with its slots: dark spokes, one per slot, around a hub.
  const spokeAngle = (Math.PI / slots) * 0.9;
  for (let i = 0; i < slots; i++) {
    const a = (i / slots) * Math.PI * 2;
    const spoke = new THREE.Mesh(new THREE.RingGeometry(radius - 4, radius, 4, 1, a, spokeAngle), mat);
    disc.add(spoke);
  }
  const hub = new THREE.Mesh(new THREE.RingGeometry(1.5, radius - 4, 24), mat);
  disc.add(hub);
  disc.rotation.y = Math.PI / 2; // its face along x: it turns in the slot
  const turning = new THREE.Group();
  turning.add(disc);
  return turning;
}

export interface BatteryView {
  group: THREE.Group;
  /** Where the snap's two leads leave its boot (bench millimetres, in the group's frame). */
  leadStart: THREE.Vector3;
}

/** The PP3 battery standing at (`x`, `z`) with its snap on top; the snap's own long leads are hidden (the bench draws them). */
export function buildBattery(x: number, z: number, onReady: (root: THREE.Object3D) => void, onError: (e: unknown) => void): BatteryView {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  // The snap upside down on the terminals (its socket on the battery's + stud), boot towards −x.
  const snap = new THREE.Group();
  snap.rotation.z = Math.PI;
  snap.position.y = 47.75 + 5.5 - 0.6;
  group.add(snap);
  Promise.all([loadGlb(batteryUrl), loadGlb(snapUrl)]).then(
    ([b, s]) => {
      const battery = b.clone(true);
      battery.scale.setScalar(1000);
      group.add(battery);
      const cap = s.clone(true);
      cap.scale.setScalar(1000);
      for (const o of named(cap, /^Wire_/)) o.visible = false;
      snap.add(cap);
      onReady(group);
    },
    (e: unknown) => onError(e),
  );
  // The boot is at model x −21.5…−15, y 0.4…2.95: flipped, at bench x +18, just above the cap.
  return { group, leadStart: v(x + 18.5, 47.75 + 5.5 - 0.6 - 1.7, z) };
}

/**
 * The robot car's battery: the same 9 V PP3 and snap, lying on the deck behind the board (strapped
 * down), its terminals towards the left. In the chassis frame (the deck's top at y = 0, the board's
 * centre at z −10). With `to`, its snap's red and black leads run to those two points (the board's
 * battery input); without, they are tucked beside it.
 */
export function buildCarBattery(onReady: (root: THREE.Object3D) => void, onError: (e: unknown) => void, to?: [THREE.Vector3, THREE.Vector3]): THREE.Group {
  const holder = new THREE.Group();
  // Upright battery → lying on its broad face: its terminals (+y) to −x, its broad face (z) up.
  const m = new THREE.Matrix4().makeBasis(v(0, 0, -1), v(-1, 0, 0), v(0, 1, 0));
  const lying = new THREE.Group();
  lying.quaternion.setFromRotationMatrix(m);
  lying.position.set(24, 8.75, 45);
  holder.add(lying);
  const bat = buildBattery(0, 0, onReady, onError);
  lying.add(bat.group);
  // A hook-and-loop strap round its middle, holding it to the deck.
  const strap = new THREE.Mesh(new THREE.BoxGeometry(8, 18.6, 27.6), new THREE.MeshStandardMaterial({ color: 0x1d1f24, roughness: 0.95 }));
  strap.position.set(0, 9.3, 45);
  holder.add(strap);
  lying.updateMatrix();
  const boot = bat.leadStart.clone().applyMatrix4(lying.matrix);
  const lead = (dz: number, end: THREE.Vector3 | undefined, colour: number) => {
    const from = boot.clone().add(v(0, 0, dz));
    const pts = end
      ? [from, v(from.x - 6, from.y + 2, from.z), v((from.x + end.x) / 2, Math.max(from.y, end.y) + 8, (from.z + end.z) / 2 + 6), v(end.x, end.y + 1, end.z + 6), end]
      : [from, v(from.x - 8, 3, from.z + 4), v(from.x - 4, 1.2, from.z + 14), v(from.x + 10, 1.2, from.z + 16)];
    const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'centripetal'), 32, 0.6, 8, false), new THREE.MeshStandardMaterial({ color: colour, roughness: 0.45 }));
    tube.castShadow = true;
    holder.add(tube);
  };
  lead(-1.2, to?.[0], 0xd32f2f);
  lead(1.2, to?.[1], 0x222222);
  return holder;
}
