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

  return {
    group,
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
