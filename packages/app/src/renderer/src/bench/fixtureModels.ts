/**
 * Kits that stand on the table beside the breadboard (not plugged into it), from Omorfo Tech Labs'
 * models (glTF in metres, Y up):
 * - Servo Mini Arm (servo-mini-arm.glb): a rigged arm. Its joints are nodes J0_base_yaw (about y),
 *   J1_shoulder and J2_elbow (about z, ±90°) and J3_gripper_left / J3_gripper_right (about y, ±30°,
 *   the right one mirrors the left). 0° everywhere is the arm standing straight up; each servo is
 *   taken to be at 90° there, as the horns are fitted when the arm is built. Every servo comes as an
 *   SG90 and an MG90S version: the MG90S ones are hidden.
 * - PCA9685 16-channel servo driver (pca9685.glb): 62.5 × 25.4 mm, its pin tips at y = 0. It comes
 *   with a straight and a right-angle input header: only the straight one is shown.
 */
import * as THREE from 'three';
import type { ArmJointName, Fixture } from '@tariro-studio/core';
import armUrl from '../assets/parts/servo-mini-arm.glb?url';
import pcaUrl from '../assets/parts/pca9685.glb?url';
import { loadGlb } from './glb';

export interface FixtureView {
  /** In millimetres, standing on the table at the kit's centre. */
  group: THREE.Group;
  /** The arm: point its servos (0…180° each, 90° straight up). */
  setPose?(pose: Record<ArmJointName, number>): void;
  /** The PCA9685: show or hide the battery pack wired to its V+ terminal. */
  setBattery?(on: boolean): void;
}

/**
 * Where things are on the PCA9685 model (mm, in its frame; the pin tips at y = 0): each channel's
 * header column (x) and its GND, V+ and PWM rows (z), the input header's pins (x, z), and the two
 * screws of the V+ terminal. From the model's `extras.channels` and `extras.input_header`.
 */
export const PCA_GEOMETRY = {
  channelX: [24.6, 22.06, 19.52, 16.98, 10.64, 8.1, 5.56, 3.02, -3.32, -5.86, -8.4, -10.94, -17.28, -19.82, -22.36, -24.9],
  rows: { gnd: -11.2, vplus: -8.66, pwm: -6.12 },
  pinTop: 13,
  input: { x: 29.7, GND: -6.35, OE: -3.81, SCL: -1.27, SDA: 1.27, VCC: 3.81, 'V+': 6.35 },
  terminal: { gnd: { x: 7, z: 12.6 }, vplus: { x: 12, z: 12.6 }, y: 8 },
};

/** A 4 × AA battery holder (6 V) in front of the board, its red and black leads screwed into the V+ terminal. */
function batteryPack(): THREE.Group {
  const g = new THREE.Group();
  const holder = new THREE.MeshStandardMaterial({ color: 0x1b1b1d, roughness: 0.7 });
  const W = 62;
  const D = 58;
  const at = { x: 0, z: 12.7 + 14 + D / 2 };
  const base = new THREE.Mesh(new THREE.BoxGeometry(W, 6, D), holder);
  base.position.set(at.x, 3, at.z);
  g.add(base);
  for (const sx of [-1, 1]) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(2, 14, D), holder);
    wall.position.set(at.x + sx * (W / 2 - 1), 7, at.z);
    g.add(wall);
  }
  for (const sz of [-1, 1]) {
    const end = new THREE.Mesh(new THREE.BoxGeometry(W, 14, 2), holder);
    end.position.set(at.x, 7, at.z + sz * (D / 2 - 1));
    g.add(end);
  }
  // Four AA cells side by side, alternating, in their printed sleeves.
  const sleeve = new THREE.MeshStandardMaterial({ color: 0x1f5fbf, roughness: 0.35, metalness: 0.2 });
  const band = new THREE.MeshStandardMaterial({ color: 0xd4a017, roughness: 0.35, metalness: 0.3 });
  const steel = new THREE.MeshStandardMaterial({ color: 0xc9ccd1, metalness: 1, roughness: 0.3 });
  for (let i = 0; i < 4; i++) {
    const x = at.x - W / 2 + 2 + 7.25 + i * 14.5;
    const cell = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(7, 7, 48, 24), sleeve);
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 1.4, 16), steel);
    tip.position.y = 24.7;
    const stripe = new THREE.Mesh(new THREE.CylinderGeometry(7.05, 7.05, 10, 24), band);
    stripe.position.y = 16;
    cell.add(body, tip, stripe);
    cell.rotation.x = (i % 2 ? -1 : 1) * (Math.PI / 2);
    cell.position.set(x, 13, at.z);
    g.add(cell);
  }
  // Its leads: out of the end facing the board, into the V+ terminal (red +, black −).
  const lead = (colour: number, fromX: number, to: { x: number; z: number }) => {
    const pts = [new THREE.Vector3(fromX, 6, at.z - D / 2), new THREE.Vector3(fromX, 7, at.z - D / 2 - 4), new THREE.Vector3((fromX + to.x) / 2, 12, (at.z - D / 2 + to.z) / 2), new THREE.Vector3(to.x, PCA_GEOMETRY.terminal.y + 3, to.z + 2), new THREE.Vector3(to.x, PCA_GEOMETRY.terminal.y, to.z - 1)];
    const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 32, 0.9, 8), new THREE.MeshStandardMaterial({ color: colour, roughness: 0.5 }));
    tube.castShadow = true;
    g.add(tube);
  };
  lead(0xd32f2f, 18, PCA_GEOMETRY.terminal.vplus);
  lead(0x202020, 24, PCA_GEOMETRY.terminal.gnd);
  g.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true;
  });
  return g;
}

const JOINT_NODES: Record<ArmJointName, string[]> = {
  base: ['J0_base_yaw'],
  shoulder: ['J1_shoulder'],
  elbow: ['J2_elbow'],
  gripper: ['J3_gripper_left', 'J3_gripper_right'],
};

/** The kit's model; `onReady` once it has loaded (the group is drawn empty until then). */
export function buildFixture(kind: Fixture['kind'], onReady: () => void, onError: (e: unknown) => void): FixtureView {
  const group = new THREE.Group();
  const joints = new Map<string, { node: THREE.Object3D; rest: THREE.Quaternion; axis: THREE.Vector3; min: number; max: number; mimic: number }>();
  let pending: Record<ArmJointName, number> | undefined;

  const apply = (pose: Record<ArmJointName, number>) => {
    for (const [name, nodes] of Object.entries(JOINT_NODES) as Array<[ArmJointName, string[]]>) {
      const servo = Math.min(Math.max(pose[name], 0), 180);
      // The gripper's jaws swing ±30° over the servo's whole travel; the other joints turn with the servo.
      const deg = name === 'gripper' ? (servo - 90) / 3 : servo - 90;
      for (const n of nodes) {
        const j = joints.get(n);
        if (!j) continue;
        const a = THREE.MathUtils.degToRad(Math.min(Math.max(deg * j.mimic, j.min), j.max));
        j.node.quaternion.copy(j.rest).multiply(new THREE.Quaternion().setFromAxisAngle(j.axis, a));
      }
    }
  };

  loadGlb(kind === 'servo-arm' ? armUrl : pcaUrl).then(
    (scene) => {
      const copy = scene.clone(true);
      copy.scale.setScalar(1000); // metres to millimetres
      copy.traverse((o) => {
        if (/MG90S$/.test(o.name) || /right_angle/.test(o.name)) o.visible = false;
        const joint = o.userData['joint'] as { axis?: number[]; min_deg?: number; max_deg?: number; mimic?: { multiplier?: number } } | undefined;
        if (joint?.axis) {
          const [x = 0, y = 0, z = 0] = joint.axis;
          joints.set(o.name, { node: o, rest: o.quaternion.clone(), axis: new THREE.Vector3(x, y, z).normalize(), min: joint.min_deg ?? -90, max: joint.max_deg ?? 90, mimic: joint.mimic?.multiplier ?? 1 });
        }
        if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true;
      });
      group.add(copy);
      if (pending) apply(pending);
      onReady();
    },
    (e: unknown) => onError(e),
  );

  const pack = kind === 'pca9685' ? batteryPack() : undefined;
  if (pack) {
    pack.visible = false;
    group.add(pack);
  }

  return {
    group,
    ...(pack
      ? {
          setBattery(on: boolean) {
            pack.visible = on;
          },
        }
      : {}),
    ...(kind === 'servo-arm'
      ? {
          setPose(pose: Record<ArmJointName, number>) {
            pending = pose;
            apply(pose);
          },
        }
      : {}),
  };
}
