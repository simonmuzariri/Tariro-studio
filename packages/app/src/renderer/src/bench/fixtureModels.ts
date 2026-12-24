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
import { ARM_PARTS, type ArmJointName, type ArmPart, type Fixture, type LeadName } from '@tariro-studio/core';
import armUrl from '@workbench-parts/servo-mini-arm.glb?url';
import pcaUrl from '@workbench-parts/pca9685.glb?url';
import armBaseUrl from '@workbench-parts/servo-mini-arm-base.glb?url';
import { loadGlb } from './glb';
import { buildServoModel } from './servoModel';

export interface FixtureView {
  /** In millimetres, standing on the table at the kit's centre. */
  group: THREE.Group;
  /** The arm: point its servos (0…180° each, 90° straight up). */
  setPose?(pose: Record<ArmJointName, number>): void;
  /** The arm: show each servo's own lead and plug while it is not plugged in anywhere. */
  setLooseLeads?(loose: Partial<Record<ArmJointName, boolean>>): void;
  /**
   * The arm: where each servo's lead leaves its case now (world mm), and the way it points, so its
   * cable can be drawn from there. Undefined until the model has loaded.
   */
  leadExits?(): Partial<Record<LeadName, { at: THREE.Vector3; dir: THREE.Vector3; plug: THREE.Vector3 }>> | undefined;
  /** A servo on its own: point its horn (0…180°). */
  setAngle?(angle: number): void;
  /** The arm: show only the parts fitted so far. */
  setParts?(parts: readonly ArmPart[]): void;
  /** The arm: the point between its gripper's jaws (world mm), and whether the gripper is closed. Undefined until loaded. */
  grasp?(): { at: THREE.Vector3; closed: boolean } | undefined;
  /** The arm: while it holds a block, the jaws stop at the block's sides (the servo stalls there). */
  setGripStop?(deg: number | undefined): void;
}

/** The gripper servo angle at which the jaws touch the sides of a held block. */
export const BLOCK_GRIP_DEG = 100;

/** The block the arm picks up: its edge (mm). It stands on the table, its origin at the middle of its underside. */
export const BLOCK_SIZE = 16;

/** The model's nodes for each of the arm's parts (the base plate is loaded on its own). */
const PART_NODES: Record<ArmPart, string[]> = {
  base: ['arm_base_plate'],
  'base-servo': ['servo_base'],
  'base-attach': ['base_attach'],
  'shoulder-servo': ['servo_shoulder'],
  'first-arm': ['first_arm'],
  'elbow-servo': ['servo_elbow'],
  'second-arm': ['second_arm'],
  'gripper-servo': ['servo_gripper'],
  gripper: ['arm_gear', 'arm_servo_gear'],
};
const NODE_PART = new Map(Object.entries(PART_NODES).flatMap(([part, nodes]) => nodes.map((n) => [n, part as ArmPart] as const)));

/** Which of the arm's parts a picked mesh belongs to. */
export function armPartOf(o: THREE.Object3D | null): ArmPart | undefined {
  for (let x = o; x; x = x.parent) {
    const part = NODE_PART.get(x.name);
    if (part) return part;
  }
  return undefined;
}

/**
 * Where each servo's lead leaves its case: the strain-relief tab at the end of the case, in the
 * frame of the joint the servo rides on (mm), and the way the lead points out of it.
 */
const LEAD_EXITS: Record<ArmJointName, { servo: string; at: [number, number, number]; dir: [number, number, number]; plug: [number, number, number] }> = {
  // `plug`: the middle of the lead's own plug, where it hangs while not plugged in.
  base: { servo: 'servo_base', at: [17.3, 31.5, 0], dir: [1, 0, 0], plug: [40.2, -1, 12.2] },
  shoulder: { servo: 'servo_shoulder', at: [17.3, 40, -7.7], dir: [1, 0, 0], plug: [34, -1, -14] },
  elbow: { servo: 'servo_elbow', at: [-17.3, 0, -7.7], dir: [-1, 0, 0], plug: [-30, -29.5, -26.3] },
  gripper: { servo: 'servo_gripper', at: [-59.7, -19.5, 9.2], dir: [1, 0, 0], plug: [-39.9, -35.4, 9.2] },
};

/**
 * The gripper, measured on the model: the gripper servo's spline is the right jaw's pivot, so the servo
 * turns that jaw degree for degree and the left one follows through the gears, mirrored. At 0° the
 * fingertips just meet (turned further in they would cross); each jaw opens up to 30° (the model's
 * joint limit), its fingertips then about 30 mm apart. With the horn fitted with the jaws closed at
 * the servo's middle, 90° is closed and 120° fully open; below 90° the servo only presses the closed
 * jaws together (the bench warns: a real one strains).
 */
export const GRIPPER_CLOSED_DEG = 90;
export const GRIPPER_OPEN_DEG = 120;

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

/**
 * Where each kit's pins are, in the kit's own frame (mm): the end of a jumper wire goes there. The
 * PCA9685's header pin tips, and its V+ terminal's two screws (wires go in from the front); the
 * battery pack's red + and black − leads, where they leave its end.
 */
export const KIT_PINS: Record<string, Record<string, [number, number, number]>> = {
  pca9685: {
    GND: [29.7, 13, -6.35],
    OE: [29.7, 13, -3.81],
    SCL: [29.7, 13, -1.27],
    SDA: [29.7, 13, 1.27],
    VCC: [29.7, 13, 3.81],
    VP: [29.7, 13, 6.35],
    TG: [7, 11, 13],
    TV: [12, 11, 13],
  },
  'battery-pack': {
    P: [14, 9, -30],
    N: [22, 9, -30],
  },
  // A servo on its own: the sockets in the end of its plug, resting on the table in front of it.
  servo: {
    G: [-47.2, 2.6, -2.54],
    V: [-47.2, 2.6, 0],
    S: [-47.2, 2.6, 2.54],
  },
};

/**
 * A servo on its own (MG90S, standing on the table, its lead leaving the case's −x end): where the
 * lead leaves, the way it points, and where its plug rests while not on a PCA9685 (centre, along x).
 */
export const SERVO_KIT = { exit: [-12, 4, 0] as const, dir: [-1, 0, 0] as const, plug: [-40, 2.6, 0] as const };

/** A 4 × AA battery holder (6 V), centred on its place; its leads leave from one end. */
function batteryPack(): THREE.Group {
  const g = new THREE.Group();
  const holder = new THREE.MeshStandardMaterial({ color: 0x1b1b1d, roughness: 0.7 });
  const W = 62;
  const D = 58;
  const at = { x: 0, z: 0 };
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
  // Where its leads leave: a red and a black grommet on the end (the leads are wired by the learner).
  for (const [pin, colour] of [['P', 0xd32f2f], ['N', 0x202020]] as const) {
    const [x, y, z] = KIT_PINS['battery-pack']![pin]!;
    const grommet = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 3, 12), new THREE.MeshStandardMaterial({ color: colour, roughness: 0.5 }));
    grommet.rotation.x = Math.PI / 2;
    grommet.position.set(x, y, z + 1);
    g.add(grommet);
  }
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
  const servos = new Map<string, THREE.Object3D>();
  const partNodes = new Map<string, THREE.Object3D>();
  let fitted: readonly ArmPart[] = ARM_PARTS;
  const showParts = () => {
    for (const [part, nodes] of Object.entries(PART_NODES) as Array<[ArmPart, string[]]>) for (const n of nodes) {
      const node = partNodes.get(n);
      if (node) node.visible = fitted.includes(part);
    }
  };
  let pending: Record<ArmJointName, number> | undefined;
  let gripStop: number | undefined;

  const apply = (pose: Record<ArmJointName, number>) => {
    for (const [name, nodes] of Object.entries(JOINT_NODES) as Array<[ArmJointName, string[]]>) {
      const servo = Math.min(Math.max(name === 'gripper' && gripStop !== undefined ? Math.max(pose[name], gripStop) : pose[name], 0), 180);
      // The jaws open outwards from closed (see GRIPPER_*); the other joints turn with the servo, 90° straight.
      const deg = name === 'gripper' ? -Math.min(Math.max(servo - GRIPPER_CLOSED_DEG, 0), GRIPPER_OPEN_DEG - GRIPPER_CLOSED_DEG) : servo - 90;
      for (const n of nodes) {
        const j = joints.get(n);
        if (!j) continue;
        const a = THREE.MathUtils.degToRad(Math.min(Math.max(deg * j.mimic, j.min), j.max));
        j.node.quaternion.copy(j.rest).multiply(new THREE.Quaternion().setFromAxisAngle(j.axis, a));
      }
    }
  };

  const leads = new Map<string, THREE.Object3D>();
  let loose: Partial<Record<ArmJointName, boolean>> = {};
  const showLeads = () => {
    for (const name of ['base', 'shoulder', 'elbow', 'gripper'] as const) {
      const lead = leads.get(`servo_${name}_lead`);
      if (lead) lead.visible = !!loose[name];
    }
  };
  if (kind === 'block') {
    // A wooden toy block, painted orange, with softened edges (an inset darker frame on each face).
    const s = BLOCK_SIZE;
    const cube = new THREE.Mesh(new THREE.BoxGeometry(s, s, s), new THREE.MeshStandardMaterial({ color: 0xff7a1a, roughness: 0.55 }));
    cube.position.y = s / 2;
    cube.castShadow = cube.receiveShadow = true;
    group.add(cube);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(cube.geometry), new THREE.LineBasicMaterial({ color: 0xa8460a }));
    edges.position.y = s / 2;
    group.add(edges);
    queueMicrotask(onReady);
    return { group };
  }
  if (kind === 'battery-pack') {
    group.add(batteryPack());
    queueMicrotask(onReady);
    return { group };
  }
  if (kind === 'servo') {
    const servo = buildServoModel(() => onReady(), onError);
    group.add(servo.group);
    return {
      group,
      setAngle: (a: number) => servo.setAngle(a),
      leadExits() {
        group.updateWorldMatrix(true, true);
        const at = group.localToWorld(new THREE.Vector3(...SERVO_KIT.exit));
        const dir = group.localToWorld(new THREE.Vector3(...SERVO_KIT.exit).add(new THREE.Vector3(...SERVO_KIT.dir))).sub(at).normalize();
        return { servo: { at, dir, plug: group.localToWorld(new THREE.Vector3(...SERVO_KIT.plug)) } };
      },
    };
  }
  loadGlb(kind === 'servo-arm' ? armUrl : pcaUrl).then(
    (scene) => {
      const copy = scene.clone(true);
      copy.scale.setScalar(1000); // metres to millimetres
      copy.traverse((o) => {
        // One version of each servo (SG90) and of the input header (straight). The arm's own loose
        // leads are hidden: the bench draws each cable to where it is plugged in. The base with the
        // Arduino enclosure and its lid gives way to the plain base plate (below).
        if (/MG90S$/.test(o.name) || /right_angle/.test(o.name) || /^servo_.*_lead$/.test(o.name) || o.name === 'base_updated' || o.name === 'arduino_cover') o.visible = false;
        if (/^servo_(base|shoulder|elbow|gripper)$/.test(o.name)) servos.set(o.name, o);
        if (NODE_PART.has(o.name)) partNodes.set(o.name, o);
        if (/^servo_.*_lead$/.test(o.name)) leads.set(o.name, o);
        const joint = o.userData['joint'] as { axis?: number[]; min_deg?: number; max_deg?: number; mimic?: { multiplier?: number } } | undefined;
        if (joint?.axis) {
          const [x = 0, y = 0, z = 0] = joint.axis;
          joints.set(o.name, { node: o, rest: o.quaternion.clone(), axis: new THREE.Vector3(x, y, z).normalize(), min: joint.min_deg ?? -90, max: joint.max_deg ?? 90, mimic: joint.mimic?.multiplier ?? 1 });
        }
        if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true;
      });
      group.add(copy);
      if (pending) apply(pending);
      showParts();
      showLeads();
      if (kind === 'servo-arm')
        // The plain base plate (5 mm, the same ring and servo mount, no enclosure), where the other base was.
        loadGlb(armBaseUrl).then(
          (plate) => {
            const base = plate.clone(true);
            base.name = 'arm_base_plate';
            base.position.y = -0.001; // the arm's root is lifted 1 mm; the plate's underside on the table
            partNodes.set(base.name, base);
            base.traverse((o) => {
              if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true;
            });
            copy.add(base);
            showParts();
            onReady();
          },
          (e: unknown) => onError(e),
        );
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
          setLooseLeads(next: Partial<Record<ArmJointName, boolean>>) {
            loose = next;
            showLeads();
          },
          setParts(parts: readonly ArmPart[]) {
            fitted = parts;
            showParts();
          },
          setGripStop(deg: number | undefined) {
            if (gripStop === deg) return;
            gripStop = deg;
            if (pending) apply(pending);
          },
          grasp() {
            // Between the jaws: the middle of both jaws' meshes, near their tips.
            const jaws = JOINT_NODES.gripper.map((n) => joints.get(n)?.node).filter((n): n is THREE.Object3D => !!n);
            if (jaws.length < 2) return undefined;
            group.updateWorldMatrix(true, true);
            const box = new THREE.Box3();
            for (const j of jaws) box.expandByObject(j);
            const at = box.getCenter(new THREE.Vector3());
            const closed = (pending?.gripper ?? 120) <= GRIPPER_CLOSED_DEG + 8;
            return { at, closed };
          },
          leadExits() {
            if (servos.size < 4) return undefined;
            group.updateWorldMatrix(true, true);
            const out: Partial<Record<LeadName, { at: THREE.Vector3; dir: THREE.Vector3; plug: THREE.Vector3 }>> = {};
            for (const [name, e] of Object.entries(LEAD_EXITS) as Array<[ArmJointName, (typeof LEAD_EXITS)[ArmJointName]]>) {
              const node = servos.get(e.servo)!;
              // The model is in metres inside the millimetre group.
              const at = node.localToWorld(new THREE.Vector3(...e.at).multiplyScalar(0.001));
              const tip = node.localToWorld(new THREE.Vector3(...e.at).add(new THREE.Vector3(...e.dir)).multiplyScalar(0.001));
              out[name] = { at, dir: tip.sub(at).normalize(), plug: node.localToWorld(new THREE.Vector3(...e.plug).multiplyScalar(0.001)) };
            }
            return out;
          },
        }
      : {}),
  };
}
