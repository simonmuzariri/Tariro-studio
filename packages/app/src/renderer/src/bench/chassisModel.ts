/**
 * The robot car chassis on the workbench, from Omorfo Tech Labs' model (robot-chassis.glb:
 * millimetres inside a 1/1000 root, every part named in `extras.label`): an aluminium deck with side
 * plates, a ball caster at the front, and two TT gear motors underneath with their wheels at the back.
 *
 * Model frame: the deck's top at y = 0, the front (caster, bumper) towards −z, the left motor at
 * x = −38.6 and the right one at +38.6, wheel axles at y = −14.5, z = 40. The lowest point (wheels and
 * caster) is at y = −48.2, so the chassis stands on the table when lifted by `CHASSIS.deckHeight`.
 * The left motor is Motor A and the right one Motor B, as on the Tariro robot.
 */
import * as THREE from 'three';
import { CHASSIS, type CarPart } from '@tariro-studio/core';
import modelUrl from '@workbench-parts/robot-chassis.glb?url';
import model4wdUrl from '@workbench-parts/robot-car-4wd.glb?url';
import { loadGlb } from './glb';

export type Side = 'A' | 'B';

/** Fastest wheel speed (turns a second), as for the loose TT motor: a 1:48 TT motor at 5 V. */
export const WHEEL_TURNS_PER_SECOND = 2.5;
/** The wheels: 65 mm across, their centres 126 mm apart (x = ±63 in the model). */
export const WHEEL_DIAMETER = 65;
export const WHEEL_TRACK = 126;
const MAX_TURNS_PER_SECOND = WHEEL_TURNS_PER_SECOND;
/**
 * The motor terminals in the model frame. Each motor assembly is the TT motor model placed at
 * x = ∓38.6, y = −14.5 with its gearbox pointing to the back; its terminals (red at +7.2, black at
 * −7.2 across the motor, 57.6 along it) therefore come out under the deck towards the front.
 */
const TERMINALS: Record<Side, { red: THREE.Vector3; black: THREE.Vector3 }> = {
  A: { red: new THREE.Vector3(-38.6, -7.3, -17.6), black: new THREE.Vector3(-38.6, -21.7, -17.6) },
  B: { red: new THREE.Vector3(38.6, -7.3, -17.6), black: new THREE.Vector3(38.6, -21.7, -17.6) },
};

export interface ChassisView {
  /** Positioned in bench coordinates. */
  group: THREE.Group;
  /** Where a motor's red (+) and black (−) wires leave it, in bench coordinates. */
  terminals(side: Side): { red: THREE.Vector3; black: THREE.Vector3 };
  /** Show which way a motor pushes the car (green arrow forward, orange backwards, none when stopped). */
  setSpeed(side: Side, speed: number): void;
  /** The speed a motor was last set to, −1…1. */
  speed(side: Side): number;
  /** Turn a wheel: `speed` −1…1 (positive drives the car forward), `dt` in seconds. */
  spin(side: Side, speed: number, dt: number): void;
  /** How far a wheel has turned, in turns (positive = rolling forward); for tests. */
  turns(side: Side): number;
  /** Show only the parts fitted so far (the car being built), or all of them. */
  setFitted(parts: readonly CarPart[]): void;
}

/**
 * Which of the car's parts each piece of a model belongs to: the 2WD model names its pieces in
 * `extras.label` (left and right by which side of the car they are on); the 4WD model in its node names.
 */
function pieceOf2wd(label: string, left: boolean): CarPart | undefined {
  if (/^(Top deck plate|Left side plate|Right side plate|Front bumper|Rear wall)/.test(label)) return 'chassis';
  if (/^(DC motor|Gearbox housing|Motor terminals|Output shaft)/.test(label)) return left ? 'motor-left' : 'motor-right';
  if (/^(Wheel \(|Rubber tire|Wheel rim)/.test(label)) return left ? 'wheel-left' : 'wheel-right';
  if (/^Ball caster/.test(label)) return 'caster';
  return undefined;
}
function pieceOf4wd(name: string): CarPart | undefined {
  const wheel = /^wheel_(F|R)(L|R)_/.exec(name);
  if (wheel) return `wheel-${wheel[1] === 'F' ? 'front' : 'rear'}-${wheel[2] === 'L' ? 'left' : 'right'}` as CarPart;
  if (/^motor_/.test(name)) return 'motors';
  if (/^battery_/.test(name)) return 'battery';
  if (/^(plate_|standoffs|screws|nuts|mount_top_plate)/.test(name)) return 'chassis';
  return undefined;
}
/** Each mesh of a loaded model with the car part it belongs to, so a car being built shows only what is on it. */
function pieces(root: THREE.Object3D, group: THREE.Group, fourWheel: boolean): Array<[THREE.Object3D, CarPart]> {
  const out: Array<[THREE.Object3D, CarPart]> = [];
  root.updateWorldMatrix(true, true);
  root.traverse((o) => {
    if (!(o as THREE.Mesh).isMesh) return;
    let part: CarPart | undefined;
    if (fourWheel) part = pieceOf4wd(o.name) ?? (o.parent ? pieceOf4wd(o.parent.name) : undefined);
    else {
      // The nearest labelled piece it is part of.
      for (let a: THREE.Object3D | null = o; a && !part; a = a.parent) {
        const label = a.userData['label'] as string | undefined;
        if (!label) continue;
        const centre = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());
        part = pieceOf2wd(label, group.worldToLocal(centre).x < 0);
        if (!part) break;
      }
    }
    if (part) out.push([o, part]);
  });
  return out;
}

/**
 * The 4WD kit (robot-car-4wd.glb, from the tariro-workbench-parts skill): metres, Y up, its front
 * towards +x, the origin midway between the four axles (32.5 mm above the ground). Each wheel has an
 * `axle_*` anchor whose extras list the wheel's meshes and its side; the left pair is Motor A.
 * Where its motor wires come out, in the bench's car frame (front −z), before the model is lifted.
 */
const TERMINALS_4WD: Record<Side, { red: THREE.Vector3; black: THREE.Vector3 }> = {
  A: { red: new THREE.Vector3(-30, 6, -40), black: new THREE.Vector3(-30, 0, -40) },
  B: { red: new THREE.Vector3(30, 6, -40), black: new THREE.Vector3(30, 0, -40) },
};

export function buildChassis(onReady: (root: THREE.Object3D) => void, fourWheel = false): ChassisView {
  if (fourWheel) return build4wd(onReady);
  const group = new THREE.Group();
  group.position.set(0, CHASSIS.deckHeight, CHASSIS.z);
  const wheels: Partial<Record<Side, { node: THREE.Object3D; sign: number }>> = {};
  const angle: Record<Side, number> = { A: 0, B: 0 };
  const speeds: Record<Side, number> = { A: 0, B: 0 };
  let parts: Array<[THREE.Object3D, CarPart]> = [];
  let showing: readonly CarPart[] | undefined;
  const show = () => {
    if (showing) for (const [m, part] of parts) m.visible = showing.includes(part);
  };

  // A straight arrow beside each wheel, pointing the way that motor pushes the car.
  const arrows = {} as Record<Side, { group: THREE.Group; mat: THREE.MeshBasicMaterial }>;
  for (const side of ['A', 'B'] as const) {
    const mat = new THREE.MeshBasicMaterial({ color: 0x2e9d4a, transparent: true, opacity: 0.9, depthTest: false });
    const a = new THREE.Group();
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 34, 12), mat);
    shaft.rotation.x = Math.PI / 2; // along z
    const head = new THREE.Mesh(new THREE.ConeGeometry(4, 10, 16), mat);
    head.rotation.x = -Math.PI / 2; // points to −z: forward
    head.position.z = -21;
    for (const m of [shaft, head]) m.renderOrder = 5;
    a.add(shaft, head);
    // Over the wheel (its top is at y = 19), where it is seen from the usual view.
    a.position.set(side === 'A' ? -63 : 63, 30, 40);
    a.visible = false;
    group.add(a);
    arrows[side] = { group: a, mat };
  }

  loadGlb(modelUrl).then(
    (scene) => {
      const copy = scene.clone(true);
      copy.scale.setScalar(1000);
      group.add(copy);
      group.updateWorldMatrix(true, true);
      // The two wheels: the left one (negative x) is Motor A's.
      const found: THREE.Object3D[] = [];
      copy.traverse((o) => {
        if (/^Wheel \(/.test((o.userData['label'] as string | undefined) ?? '')) found.push(o.children[0]!);
      });
      for (const node of found) {
        const centre = node.getWorldPosition(new THREE.Vector3());
        const side: Side = group.worldToLocal(centre.clone()).x < 0 ? 'A' : 'B';
        // Which way a positive turn of this node rolls the wheel: follow the top of the tyre for a moment.
        const top = node.worldToLocal(centre.clone().add(new THREE.Vector3(0, 30, 0)));
        const before = node.localToWorld(top.clone());
        node.rotation.x += 0.01;
        node.updateWorldMatrix(true, false);
        const after = node.localToWorld(top.clone());
        node.rotation.x -= 0.01;
        node.updateWorldMatrix(true, false);
        // Rolling forward, the top of a wheel moves forwards (−z), like the car.
        wheels[side] = { node, sign: after.z - before.z < 0 ? 1 : -1 };
      }
      parts = pieces(copy, group, false);
      show();
      onReady(copy);
    },
    (e: unknown) => console.warn('The chassis model did not load:', e),
  );

  return {
    group,
    terminals(side) {
      // The chassis group sits directly on the bench (its parents are at the origin), and may not be in the scene yet.
      group.updateMatrix();
      const t = TERMINALS[side];
      return { red: t.red.clone().applyMatrix4(group.matrix), black: t.black.clone().applyMatrix4(group.matrix) };
    },
    setSpeed(side, speed) {
      speeds[side] = speed;
      const a = arrows[side];
      a.group.visible = speed !== 0;
      a.mat.color.setHex(speed > 0 ? 0x2e9d4a : 0xef6c00);
      a.group.rotation.y = speed < 0 ? Math.PI : 0;
    },
    spin(side, speed, dt) {
      angle[side] += speed * MAX_TURNS_PER_SECOND * Math.PI * 2 * dt;
      const w = wheels[side];
      if (w) w.node.rotation.x = w.sign * angle[side];
    },
    turns: (side) => angle[side] / (Math.PI * 2),
    speed: (side) => speeds[side],
    setFitted(list) {
      showing = list;
      show();
    },
  };
}

/** The 4WD robot car: all four wheels turn, the left pair with Motor A and the right pair with Motor B. */
function build4wd(onReady: (root: THREE.Object3D) => void): ChassisView {
  const group = new THREE.Group();
  group.position.set(0, CHASSIS.deckHeight, CHASSIS.z);
  // The car's wheels stand on the table: the model's ground is 32.5 mm under its origin.
  const lift = -CHASSIS.deckHeight + 32.5;
  const wheels: Record<Side, Array<{ node: THREE.Object3D; sign: number; base: number }>> = { A: [], B: [] };
  const angle: Record<Side, number> = { A: 0, B: 0 };
  const speeds: Record<Side, number> = { A: 0, B: 0 };
  let parts: Array<[THREE.Object3D, CarPart]> = [];
  let showing: readonly CarPart[] | undefined;
  const show = () => {
    if (showing) for (const [m, part] of parts) m.visible = showing.includes(part);
  };
  loadGlb(model4wdUrl).then(
    (scene) => {
      const copy = scene.clone(true);
      copy.scale.setScalar(1000);
      // Its front (+x) to the bench car's front (−z).
      copy.rotation.y = Math.PI / 2;
      copy.position.y = lift;
      group.add(copy);
      group.updateWorldMatrix(true, true);
      const axles: THREE.Object3D[] = [];
      copy.traverse((o) => {
        if (/^axle_/.test(o.name)) axles.push(o);
      });
      for (const axle of axles) {
        const extras = axle.userData as { side?: string; nodes?: string[] };
        const side: Side = extras.side === 'right' ? 'B' : 'A';
        // A pivot at the axle, turning about it; the wheel's meshes move onto it where they are.
        const pivot = new THREE.Group();
        axle.parent!.add(pivot);
        pivot.position.copy(axle.position);
        pivot.quaternion.copy(axle.quaternion);
        pivot.updateWorldMatrix(true, false);
        for (const name of extras.nodes ?? []) {
          const mesh = copy.getObjectByName(name);
          if (mesh) pivot.attach(mesh);
        }
        // The axle runs across the car (the model's z): find which way a positive turn rolls the wheel forward.
        const centre = pivot.getWorldPosition(new THREE.Vector3());
        const top = pivot.worldToLocal(centre.clone().add(new THREE.Vector3(0, 30, 0)));
        const before = pivot.localToWorld(top.clone());
        pivot.rotation.z += 0.01;
        pivot.updateWorldMatrix(true, false);
        const after = pivot.localToWorld(top.clone());
        pivot.rotation.z -= 0.01;
        pivot.updateWorldMatrix(true, false);
        // Rolling forward, the top of a wheel moves forwards (−z in the car's frame), like the car.
        wheels[side].push({ node: pivot, base: pivot.rotation.z, sign: group.worldToLocal(after.clone()).z - group.worldToLocal(before.clone()).z < 0 ? 1 : -1 });
      }
      parts = pieces(copy, group, true);
      show();
      onReady(copy);
    },
    (e: unknown) => console.warn('The 4WD chassis model did not load:', e),
  );
  return {
    group,
    terminals(side) {
      group.updateMatrix();
      const t = TERMINALS_4WD[side];
      return { red: t.red.clone().applyMatrix4(group.matrix), black: t.black.clone().applyMatrix4(group.matrix) };
    },
    setSpeed(side, speed) {
      speeds[side] = speed;
    },
    spin(side, speed, dt) {
      angle[side] += speed * MAX_TURNS_PER_SECOND * Math.PI * 2 * dt;
      for (const w of wheels[side]) w.node.rotation.z = w.base + w.sign * angle[side];
    },
    turns: (side) => angle[side] / (Math.PI * 2),
    speed: (side) => speeds[side],
    setFitted(list) {
      showing = list;
      show();
    },
  };
}
