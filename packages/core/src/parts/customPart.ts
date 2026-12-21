/**
 * Parts the learner makes in the Part Creator: a 3D model built from simple shapes (or an imported
 * one), and, kept apart from it but pointing into it, what the part is to the simulator: its name,
 * category and size, its pins and where they are, where other parts fasten to it, and how it behaves
 * in a circuit.
 *
 * A part is plain JSON (`.tpart`), so it can be kept in the learner's library, saved inside a project
 * that uses it (the project then opens anywhere), exported, imported, and later published to a shared
 * library: it carries its own id, a semantic version and a publishing state for that.
 *
 * Units: millimetres and degrees. The part's frame is Y up, its origin in the middle of its footprint
 * on the table (as the bench's other kits).
 */
import { z } from 'zod';
import { METER_DIALS, type LedColour, type Part } from '../sim/circuit.js';

export const PART_FORMAT = 'tariro-part';
/** The version of this file format. A part saved by a newer app is refused with a clear message. */
export const PART_SCHEMA_VERSION = 1;

export const PART_CATEGORIES = ['sensor', 'actuator', 'motor-mount', 'chassis', 'wheel', 'arm', 'enclosure', 'board-housing', 'bracket', 'pcb', 'other'] as const;
export type PartCategory = (typeof PART_CATEGORIES)[number];
export const PART_CATEGORY_NAMES: Record<PartCategory, string> = {
  sensor: 'Sensor housing',
  actuator: 'Actuator',
  'motor-mount': 'Motor mount',
  chassis: 'Chassis',
  wheel: 'Wheel',
  arm: 'Robotic arm part',
  enclosure: 'Electronics enclosure',
  'board-housing': 'Circuit board housing',
  bracket: 'Bracket',
  pcb: 'Circuit board (PCB Designer)',
  other: 'Other',
};

export const SHAPE_KINDS = ['box', 'cylinder', 'sphere', 'cone', 'torus', 'wedge', 'tube', 'mesh'] as const;
export type ShapeKind = (typeof SHAPE_KINDS)[number];
export const SHAPE_NAMES: Record<ShapeKind, string> = { box: 'Box', cylinder: 'Cylinder', sphere: 'Sphere', cone: 'Cone', torus: 'Ring', wedge: 'Wedge', tube: 'Tube', mesh: 'Imported model' };

export const MATERIALS = ['plastic', 'metal', 'rubber', 'pcb', 'glass', 'wood'] as const;
export type MaterialKind = (typeof MATERIALS)[number];
/** Textures drawn by the app (no image files to carry around), or one the learner imported. */
export const TEXTURES = ['none', 'grid', 'stripes', 'dots', 'carbon', 'pcb-traces', 'image'] as const;
export type TextureKind = (typeof TEXTURES)[number];

const Id = z.string().regex(/^[a-z0-9-]{1,40}$/);
const Num = z.number().finite();
const Vec3 = z.tuple([Num, Num, Num]);
const Colour = z.string().regex(/^#[0-9a-f]{6}$/i);
/** Bigger than any bench (a 2 m part would not fit on the table). */
const MAX_MM = 2000;

export const ShapeSchema = z.object({
  id: Id,
  name: z.string().max(60),
  shape: z.enum(SHAPE_KINDS),
  /**
   * Its size before scaling (mm): width (x), height (y) and depth (z) of its bounding box. A cylinder,
   * cone or tube is `width` across and `height` tall; a ring is `width` across with a `depth`-thick tube.
   */
  size: z.tuple([z.number().positive().max(MAX_MM), z.number().positive().max(MAX_MM), z.number().positive().max(MAX_MM)]),
  /** A tube's wall (mm). */
  wall: z.number().positive().max(MAX_MM).optional(),
  position: Vec3,
  rotation: Vec3,
  scale: z.tuple([z.number().positive().max(100), z.number().positive().max(100), z.number().positive().max(100)]),
  colour: Colour,
  material: z.enum(MATERIALS),
  opacity: z.number().min(0.05).max(1),
  texture: z.enum(TEXTURES),
  /** The imported image for `texture: 'image'` (an id in `assets`). */
  textureAsset: Id.optional(),
  /** The imported model for `shape: 'mesh'` (an id in `assets`). */
  asset: Id.optional(),
  /** The group it belongs to: a group moves, turns, copies and deletes as one. */
  group: Id.optional(),
});
export type Shape = z.infer<typeof ShapeSchema>;

/** A group of shapes (and of other groups: `parent` nests it in one). */
export const GroupSchema = z.object({ id: Id, name: z.string().max(60), parent: Id.optional() });
/** How deep groups may nest. */
export const MAX_GROUP_DEPTH = 8;
export type ShapeGroup = z.infer<typeof GroupSchema>;

/** Files a part carries: an imported model (GLB, base64) or a texture image (PNG/JPEG data). */
export const AssetSchema = z.object({
  id: Id,
  name: z.string().max(120),
  mime: z.enum(['model/gltf-binary', 'image/png', 'image/jpeg']),
  /** Base64, no data: prefix. About 3 MB at most once decoded. */
  data: z.string().max(4_200_000),
});
export type PartAsset = z.infer<typeof AssetSchema>;

export const PIN_ROLES = ['power', 'ground', 'digital-out', 'digital-in', 'analog-out', 'pwm-in', 'i2c-sda', 'i2c-scl', 'signal'] as const;
export type PinRole = (typeof PIN_ROLES)[number];
export const PIN_ROLE_NAMES: Record<PinRole, string> = {
  power: 'Power (+)',
  ground: 'Ground (−)',
  'digital-out': 'Digital output',
  'digital-in': 'Digital input',
  'analog-out': 'Analog output',
  'pwm-in': 'PWM input',
  'i2c-sda': 'I²C SDA',
  'i2c-scl': 'I²C SCL',
  signal: 'Signal',
};

/** An electrical terminal: a jumper wire's end goes to `position` (mm, in the part's frame). */
export const PinSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_+-]{1,12}$/),
  name: z.string().min(1).max(40),
  role: z.enum(PIN_ROLES),
  position: Vec3,
});
export type PartPin = z.infer<typeof PinSchema>;

export const MOUNT_KINDS = ['screw-m2', 'screw-m3', 'snap', 'shaft', 'hub', 'magnet'] as const;
export const MOUNT_NAMES: Record<(typeof MOUNT_KINDS)[number], string> = { 'screw-m2': 'M2 screw hole', 'screw-m3': 'M3 screw hole', snap: 'Snap fit', shaft: 'Motor shaft', hub: 'Wheel hub', magnet: 'Magnet' };
/** A mechanical attachment point: where a screw, shaft or another part fastens, facing `normal`. */
export const MountSchema = z.object({
  id: Id,
  name: z.string().max(40),
  kind: z.enum(MOUNT_KINDS),
  position: Vec3,
  normal: Vec3,
});
export type PartMount = z.infer<typeof MountSchema>;

const PinRef = z.string().regex(/^[A-Za-z0-9_+-]{1,12}$/);
/** A terminal of a circuit board's own part: one of the part's pins, or a net inside the board ("~3"). */
const NodeRef = z.string().regex(/^(~\d{1,4}|[A-Za-z0-9_+-]{1,12})$/);
const PartRef = z.string().min(1).max(12);
/**
 * A part on a circuit board made in the PCB Designer, as the simulator models it (the reference is the
 * one printed on the board, R1, D2…; the 3D model names the part by it too).
 */
export const CircuitElementSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('resistor'), ref: PartRef, a: NodeRef, b: NodeRef, ohms: z.number().min(0.01).max(1e9) }),
  z.object({ kind: z.literal('led'), ref: PartRef, anode: NodeRef, cathode: NodeRef, colour: z.enum(['red', 'yellow', 'green', 'blue', 'white']) }),
  z.object({ kind: z.literal('button'), ref: PartRef, a: NodeRef, b: NodeRef }),
  z.object({ kind: z.literal('switch'), ref: PartRef, a: NodeRef, b: NodeRef }),
  z.object({ kind: z.literal('potentiometer'), ref: PartRef, high: NodeRef, wiper: NodeRef, low: NodeRef, ohms: z.number().min(1).max(1e8) }),
  z.object({ kind: z.literal('buzzer'), ref: PartRef, pos: NodeRef, neg: NodeRef }),
  z.object({ kind: z.literal('ldr'), ref: PartRef, a: NodeRef, b: NodeRef }),
  z.object({ kind: z.literal('battery'), ref: PartRef, pos: NodeRef, neg: NodeRef, volts: z.number().min(0.5).max(30) }),
  z.object({ kind: z.literal('motor'), ref: PartRef, pos: NodeRef, neg: NodeRef }),
]);
export type CircuitElement = z.infer<typeof CircuitElementSchema>;
/** The terminals of a board part, by what each one is. */
export function elementNodes(e: CircuitElement): string[] {
  switch (e.kind) {
    case 'resistor':
    case 'button':
    case 'switch':
    case 'ldr':
      return [e.a, e.b];
    case 'led':
      return [e.anode, e.cathode];
    case 'potentiometer':
      return [e.high, e.wiper, e.low];
    case 'buzzer':
    case 'battery':
    case 'motor':
      return [e.pos, e.neg];
  }
}
/**
 * How the part behaves in a circuit. Each one is a part the simulator already models, wired to the
 * custom part's own pins, so a custom sensor reads, lights and loads the circuit as the real one would.
 * `shape` points into the geometry: the shape that lights up, or turns.
 */
export const BehaviourSchema = z.discriminatedUnion('model', [
  z.object({ model: z.literal('none') }),
  /** Closes between `a` and `b` while pressed (a button, a limit switch, a bumper). */
  z.object({ model: z.literal('switch'), a: PinRef, b: PinRef, latching: z.boolean().optional() }),
  /** A module with a digital output: OUT goes LOW while it detects (as most sensor boards do). Needs VCC and GND. */
  z.object({ model: z.literal('digital-sensor'), vcc: PinRef, gnd: PinRef, out: PinRef, what: z.string().max(40).optional(), activeHigh: z.boolean().optional() }),
  /** A module with an analog output between GND and VCC (a light, gas or pressure sensor, a slider). */
  z.object({ model: z.literal('analog-sensor'), vcc: PinRef, gnd: PinRef, out: PinRef, ohms: z.number().min(100).max(1_000_000).optional(), what: z.string().max(40).optional() }),
  /** Lights between anode (+) and cathode (−), as an LED; `shape` glows with it. */
  z.object({ model: z.literal('light'), anode: PinRef, cathode: PinRef, colour: z.enum(['red', 'yellow', 'green', 'blue', 'white']), shape: Id.optional() }),
  /** Sounds while powered, as a buzzer. */
  z.object({ model: z.literal('sound'), pos: PinRef, neg: PinRef }),
  /** Turns while powered, as a DC motor; `shape` (a wheel, a fan) spins with it. */
  z.object({ model: z.literal('motor'), pos: PinRef, neg: PinRef, shape: Id.optional() }),
  /** Points where its signal says, as a hobby servo; `shape` turns about the part's up axis. */
  z.object({ model: z.literal('servo'), signal: PinRef, vcc: PinRef, gnd: PinRef, shape: Id.optional() }),
  /** An RGB LED (common cathode): R, G and B light with the current through them; `ohms` = the board's resistor on each colour. */
  z.object({ model: z.literal('rgb'), r: PinRef, g: PinRef, b: PinRef, common: PinRef, ohms: z.number().min(0).max(100_000).optional() }),
  /** A battery or a supply: `volts` between + and −. */
  z.object({ model: z.literal('battery'), pos: PinRef, neg: PinRef, volts: z.number().min(0.5).max(30) }),
  /** A light-dependent resistor between its two legs (its resistance falls as the light rises). */
  z.object({ model: z.literal('ldr'), a: PinRef, b: PinRef }),
  /**
   * A relay module: IN switches the relay (HIGH on `activeHigh` boards, else LOW), which joins COM to NO
   * (else COM to NC). `more` = the other channels of a 2- or 4-channel board.
   */
  z.object({
    model: z.literal('relay'),
    in: PinRef,
    vcc: PinRef,
    gnd: PinRef,
    com: PinRef,
    no: PinRef,
    nc: PinRef,
    activeHigh: z.boolean().optional(),
    more: z.array(z.object({ in: PinRef, com: PinRef, no: PinRef, nc: PinRef })).max(7).optional(),
  }),
  /** A dual H-bridge (L298N): IN1/IN2 (and EN) drive OUT1/OUT2; IN3/IN4 (and ENB) drive OUT3/OUT4. VCC is the motor supply. */
  z.object({
    model: z.literal('motor-driver'),
    in1: PinRef,
    in2: PinRef,
    out1: PinRef,
    out2: PinRef,
    vcc: PinRef,
    gnd: PinRef,
    ena: PinRef.optional(),
    in3: PinRef.optional(),
    in4: PinRef.optional(),
    enb: PinRef.optional(),
    out3: PinRef.optional(),
    out4: PinRef.optional(),
  }),
  /** A ULN2003 board with a 28BYJ-48: IN1–IN4 in sequence turn the motor (4096 half-steps a turn). */
  z.object({ model: z.literal('stepper-4'), in1: PinRef, in2: PinRef, in3: PinRef, in4: PinRef, vcc: PinRef, gnd: PinRef }),
  /** A STEP/DIR driver (A4988) with its motor: one step for each pulse on STEP (200 a turn). */
  z.object({ model: z.literal('step-dir'), step: PinRef, dir: PinRef, vcc: PinRef, gnd: PinRef, en: PinRef.optional() }),
  /** A DHT11 temperature and humidity sensor. */
  z.object({ model: z.literal('dht'), vcc: PinRef, data: PinRef, gnd: PinRef }),
  /** An SSD1306 OLED on I²C. */
  z.object({ model: z.literal('oled'), vcc: PinRef, gnd: PinRef, sda: PinRef, scl: PinRef }),
  /**
   * A bench power supply: + and − float (GND is mains earth). It gives the voltage its knobs set until the
   * load draws the current limit its knobs set, then holds that current (CV, then CC). Only while it is
   * plugged in and switched on (the fixture's `instrument`).
   */
  z.object({ model: z.literal('bench-supply'), pos: PinRef, neg: PinRef, gnd: PinRef }),
  /** A multimeter: the dial (the fixture's `instrument`) says what it measures between its jacks. */
  z.object({ model: z.literal('meter'), a: PinRef, com: PinRef, vohm: PinRef }),
  /**
   * A circuit board from the PCB Designer: its own parts, each between the board's pins (its connectors)
   * and nets inside it, so the board works on the bench as it would for real. `joins` are pins the
   * board's copper joins (one net on two connector pins). `board` names the PCB project it came from.
   */
  z.object({ model: z.literal('circuit'), parts: z.array(CircuitElementSchema).max(60), joins: z.array(z.tuple([PinRef, PinRef])).max(32), board: z.string().max(120).optional() }),
]);
export type PartBehaviour = z.infer<typeof BehaviourSchema>;
export type BehaviourModel = PartBehaviour['model'];
export const BEHAVIOUR_NAMES: Record<BehaviourModel, string> = {
  none: 'No electronics (a mechanical part)',
  switch: 'Switch or button',
  'digital-sensor': 'Digital sensor (OUT changes when it detects)',
  'analog-sensor': 'Analog sensor (a voltage on OUT)',
  light: 'Light (LED)',
  sound: 'Buzzer',
  motor: 'DC motor',
  servo: 'Servo',
  rgb: 'RGB LED',
  battery: 'Battery or supply',
  ldr: 'Light-dependent resistor',
  relay: 'Relay module',
  'motor-driver': 'Motor driver (H-bridge)',
  'stepper-4': 'Stepper on a ULN2003 driver',
  'step-dir': 'Stepper on a STEP/DIR driver',
  dht: 'Temperature and humidity sensor (DHT11)',
  oled: 'OLED display (I²C)',
  'bench-supply': 'Bench power supply',
  meter: 'Multimeter',
  circuit: 'Circuit board (its own parts)',
};
/** The pins each behaviour is wired through, with what each one is for. */
export const BEHAVIOUR_PINS: Record<BehaviourModel, Array<{ key: string; label: string; role: PinRole }>> = {
  none: [],
  switch: [
    { key: 'a', label: 'Contact 1', role: 'signal' },
    { key: 'b', label: 'Contact 2', role: 'signal' },
  ],
  'digital-sensor': [
    { key: 'vcc', label: 'VCC', role: 'power' },
    { key: 'gnd', label: 'GND', role: 'ground' },
    { key: 'out', label: 'OUT', role: 'digital-out' },
  ],
  'analog-sensor': [
    { key: 'vcc', label: 'VCC', role: 'power' },
    { key: 'gnd', label: 'GND', role: 'ground' },
    { key: 'out', label: 'OUT', role: 'analog-out' },
  ],
  light: [
    { key: 'anode', label: 'Anode (+)', role: 'power' },
    { key: 'cathode', label: 'Cathode (−)', role: 'ground' },
  ],
  sound: [
    { key: 'pos', label: '+', role: 'power' },
    { key: 'neg', label: '−', role: 'ground' },
  ],
  motor: [
    { key: 'pos', label: '+', role: 'power' },
    { key: 'neg', label: '−', role: 'ground' },
  ],
  servo: [
    { key: 'signal', label: 'Signal', role: 'pwm-in' },
    { key: 'vcc', label: 'V+', role: 'power' },
    { key: 'gnd', label: 'GND', role: 'ground' },
  ],
  rgb: [
    { key: 'r', label: 'Red', role: 'signal' },
    { key: 'g', label: 'Green', role: 'signal' },
    { key: 'b', label: 'Blue', role: 'signal' },
    { key: 'common', label: 'Common (−)', role: 'ground' },
  ],
  battery: [
    { key: 'pos', label: '+', role: 'power' },
    { key: 'neg', label: '−', role: 'ground' },
  ],
  ldr: [
    { key: 'a', label: 'Leg 1', role: 'signal' },
    { key: 'b', label: 'Leg 2', role: 'signal' },
  ],
  relay: [
    { key: 'in', label: 'IN', role: 'signal' },
    { key: 'vcc', label: 'VCC', role: 'power' },
    { key: 'gnd', label: 'GND', role: 'ground' },
    { key: 'com', label: 'COM', role: 'signal' },
    { key: 'no', label: 'NO', role: 'signal' },
    { key: 'nc', label: 'NC', role: 'signal' },
  ],
  'motor-driver': [
    { key: 'in1', label: 'IN1', role: 'signal' },
    { key: 'in2', label: 'IN2', role: 'signal' },
    { key: 'out1', label: 'OUT1', role: 'signal' },
    { key: 'out2', label: 'OUT2', role: 'signal' },
    { key: 'vcc', label: 'Motor supply', role: 'power' },
    { key: 'gnd', label: 'GND', role: 'ground' },
  ],
  'stepper-4': [
    { key: 'in1', label: 'IN1', role: 'signal' },
    { key: 'in2', label: 'IN2', role: 'signal' },
    { key: 'in3', label: 'IN3', role: 'signal' },
    { key: 'in4', label: 'IN4', role: 'signal' },
    { key: 'vcc', label: 'VCC', role: 'power' },
    { key: 'gnd', label: 'GND', role: 'ground' },
  ],
  'step-dir': [
    { key: 'step', label: 'STEP', role: 'signal' },
    { key: 'dir', label: 'DIR', role: 'signal' },
    { key: 'vcc', label: 'VDD', role: 'power' },
    { key: 'gnd', label: 'GND', role: 'ground' },
  ],
  dht: [
    { key: 'vcc', label: 'VCC', role: 'power' },
    { key: 'data', label: 'DATA', role: 'signal' },
    { key: 'gnd', label: 'GND', role: 'ground' },
  ],
  oled: [
    { key: 'vcc', label: 'VCC', role: 'power' },
    { key: 'gnd', label: 'GND', role: 'ground' },
    { key: 'sda', label: 'SDA', role: 'i2c-sda' },
    { key: 'scl', label: 'SCL', role: 'i2c-scl' },
  ],
  'bench-supply': [
    { key: 'pos', label: '+ output', role: 'power' },
    { key: 'neg', label: '− output', role: 'ground' },
    { key: 'gnd', label: 'GND (earth)', role: 'ground' },
  ],
  meter: [
    { key: 'vohm', label: 'V/Ω jack (red lead)', role: 'signal' },
    { key: 'com', label: 'COM jack (black lead)', role: 'ground' },
    { key: 'a', label: 'A jack (red lead, for current)', role: 'signal' },
  ],
  circuit: [],
};

/** Publishing to a shared library (later): a part's review state. A new version starts private again. */
export const PUBLISH_STATES = ['private', 'submitted', 'approved', 'rejected'] as const;
export type PublishState = (typeof PUBLISH_STATES)[number];
export const PublishSchema = z.object({
  state: z.enum(PUBLISH_STATES),
  /** The version that was sent for review (later edits make a new version). */
  version: z.string().optional(),
  submittedAt: z.string().optional(),
  reviewedAt: z.string().optional(),
  reviewer: z.string().max(80).optional(),
  notes: z.string().max(2000).optional(),
  /** A part copied from the shared library: the id and version it came from. */
  forkedFrom: z.object({ id: z.string(), version: z.string() }).optional(),
});

const SemVer = z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/);
const PropValue = z.union([z.number().finite(), z.string().max(200), z.boolean()]);

export const CustomPartSchema = z.object({
  format: z.literal(PART_FORMAT),
  schemaVersion: z.number().int().min(1),
  id: Id,
  name: z.string().min(1).max(60),
  category: z.enum(PART_CATEGORIES),
  version: SemVer,
  description: z.string().max(2000).optional(),
  author: z.string().max(80).optional(),
  license: z.string().max(40).optional(),
  tags: z.array(z.string().max(30)).max(12).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** The real part's size (mm): width, height and depth. Measured from the model, or typed in. */
  dimensions: z.tuple([z.number().positive().max(MAX_MM), z.number().positive().max(MAX_MM), z.number().positive().max(MAX_MM)]),
  /** Grams (for a robot's weight). */
  massGrams: z.number().positive().max(100_000).optional(),
  shapes: z.array(ShapeSchema).min(1).max(200),
  groups: z.array(GroupSchema).max(50).optional(),
  assets: z.array(AssetSchema).max(8).optional(),
  pins: z.array(PinSchema).max(32),
  /**
   * Legs that push into a breadboard: these pins, in this order, in one row 2.54 mm apart (as a module's
   * header). Missing: the part stands on the table and takes jumper wires.
   */
  plug: z
    .object({
      pins: z.array(PinRef).min(1).max(30),
      /**
       * Across the breadboard's centre channel, as a chip: the first half of the pins along row e (left
       * to right), the second half along row f (right to left, as a DIP chip numbers them).
       */
      straddle: z.boolean().optional(),
      /** How far the legs go into the holes (mm): the part sits that much lower in the breadboard. Missing: 0. */
      depth: z.number().min(0).max(20).optional(),
    })
    .optional(),
  mounts: z.array(MountSchema).max(32),
  behaviour: BehaviourSchema,
  /** The learner's own properties (supply voltage, range, gear ratio…), shown on the bench. */
  properties: z.record(z.string().max(40), PropValue).optional(),
  publish: PublishSchema.optional(),
});
export type CustomPart = z.infer<typeof CustomPartSchema>;

/** A file of several parts (a library export). */
export const PartLibraryFileSchema = z.object({ format: z.literal('tariro-part-library'), schemaVersion: z.number().int().min(1), parts: z.array(z.unknown()).max(500) });

// ───────────────────────────── making and reading parts

const now = () => new Date().toISOString();
export const slug = (s: string): string =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24) || 'part';
/** A fresh id: the name, and a random tail so two parts with one name never clash. */
export function newPartId(name: string, random: () => number = Math.random): string {
  return `${slug(name)}-${Math.floor(random() * 36 ** 6)
    .toString(36)
    .padStart(6, '0')}`;
}

export function newShape(kind: ShapeKind, id: string, at: Partial<Pick<Shape, 'position' | 'size' | 'colour' | 'material'>> = {}): Shape {
  const size: Shape['size'] = at.size ?? (kind === 'box' ? [40, 20, 30] : kind === 'torus' ? [40, 8, 8] : kind === 'wedge' ? [30, 20, 30] : [30, 30, 30]);
  return {
    id,
    name: SHAPE_NAMES[kind],
    shape: kind,
    size,
    ...(kind === 'tube' ? { wall: 3 } : {}),
    position: at.position ?? [0, size[1] / 2, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    colour: at.colour ?? '#3a7bd5',
    material: at.material ?? 'plastic',
    opacity: 1,
    texture: 'none',
  };
}

export function newCustomPart(name: string, category: PartCategory, shapes?: Shape[], random?: () => number): CustomPart {
  const t = now();
  const s = shapes ?? [newShape('box', 'shape-1')];
  const part: CustomPart = {
    format: PART_FORMAT,
    schemaVersion: PART_SCHEMA_VERSION,
    id: newPartId(name, random),
    name,
    category,
    version: '1.0.0',
    createdAt: t,
    updatedAt: t,
    dimensions: [1, 1, 1],
    shapes: s,
    pins: [],
    mounts: [],
    behaviour: { model: 'none' },
    publish: { state: 'private' },
  };
  part.dimensions = measure(part);
  return part;
}

/**
 * Read a part from JSON (a file, the library, a project). Parts from an older format are brought up to
 * date; a part from a newer app is refused, with a message that says so.
 */
export function parseCustomPart(input: unknown): { ok: true; part: CustomPart } | { ok: false; message: string } {
  let raw: unknown = input;
  if (typeof input === 'string') {
    try {
      raw = JSON.parse(input);
    } catch {
      return { ok: false, message: 'This file is not a Tariro part (it is not JSON).' };
    }
  }
  if (!raw || typeof raw !== 'object' || (raw as { format?: unknown }).format !== PART_FORMAT) return { ok: false, message: 'This file is not a Tariro part.' };
  const version = (raw as { schemaVersion?: unknown }).schemaVersion;
  if (typeof version === 'number' && version > PART_SCHEMA_VERSION) return { ok: false, message: 'This part was made with a newer Tariro Studio. Update the app to open it.' };
  const r = CustomPartSchema.safeParse(migrate(raw as Record<string, unknown>));
  if (!r.success) {
    const issue = r.error.issues[0];
    return { ok: false, message: `This part could not be read${issue ? ` (${issue.path.join('.') || 'part'}: ${issue.message})` : ''}.` };
  }
  const problems = partProblems(r.data).filter((p) => p.severity === 'error');
  if (problems.length) return { ok: false, message: problems[0]!.message };
  return { ok: true, part: r.data };
}

/** Older formats → this one (there is only version 1 so far: this is where upgrades go). */
function migrate(raw: Record<string, unknown>): Record<string, unknown> {
  return { schemaVersion: PART_SCHEMA_VERSION, ...raw };
}

/** Parts from a file: one part, or a library file of several. Bad entries are reported, not fatal. */
export function readPartsFile(text: string): { parts: CustomPart[]; problems: string[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { parts: [], problems: ['This file is not a Tariro part (it is not JSON).'] };
  }
  const lib = PartLibraryFileSchema.safeParse(raw);
  const entries = lib.success ? lib.data.parts : [raw];
  const parts: CustomPart[] = [];
  const problems: string[] = [];
  for (const e of entries) {
    const r = parseCustomPart(e);
    if (r.ok) parts.push(r.part);
    else problems.push(r.message);
  }
  return { parts, problems };
}

export function libraryFile(parts: readonly CustomPart[]): string {
  return JSON.stringify({ format: 'tariro-part-library', schemaVersion: PART_SCHEMA_VERSION, parts }, null, 1);
}

// ───────────────────────────── checking a part

export interface PartProblem {
  message: string;
  severity: 'error' | 'warning';
}

/** What is wrong with a part: errors stop it being saved, warnings are shown. */
export function partProblems(p: CustomPart): PartProblem[] {
  const out: PartProblem[] = [];
  const dup = <T extends { id: string }>(list: readonly T[], what: string) => {
    const seen = new Set<string>();
    for (const x of list) {
      if (seen.has(x.id)) out.push({ message: `Two ${what} have the id "${x.id}".`, severity: 'error' });
      seen.add(x.id);
    }
  };
  dup(p.shapes, 'shapes');
  dup(p.pins, 'pins');
  dup(p.mounts, 'attachment points');
  dup(p.groups ?? [], 'groups');
  const pinIds = new Set(p.pins.map((x) => x.id));
  const shapeIds = new Set(p.shapes.map((x) => x.id));
  const assetIds = new Set((p.assets ?? []).map((a) => a.id));
  const groupIds = new Set((p.groups ?? []).map((g) => g.id));
  for (const s of p.shapes) {
    if (s.shape === 'mesh' && (!s.asset || !assetIds.has(s.asset))) out.push({ message: `${s.name}: its imported model is missing.`, severity: 'error' });
    if (s.texture === 'image' && (!s.textureAsset || !assetIds.has(s.textureAsset))) out.push({ message: `${s.name}: its texture image is missing.`, severity: 'error' });
    if (s.group && !groupIds.has(s.group)) out.push({ message: `${s.name} is in a group that does not exist.`, severity: 'error' });
    if (s.shape === 'tube' && s.wall !== undefined && s.wall * 2 >= s.size[0]) out.push({ message: `${s.name}: its wall is too thick for its width (the tube would be solid).`, severity: 'warning' });
  }
  for (const g of p.groups ?? []) {
    if (g.parent && !groupIds.has(g.parent)) out.push({ message: `${g.name} is inside a group that does not exist.`, severity: 'error' });
    const path = groupPath(p, g.id);
    if (path.length === 0) out.push({ message: `${g.name} is inside itself (its groups go round in a circle).`, severity: 'error' });
    else if (path.length > MAX_GROUP_DEPTH) out.push({ message: `${g.name} is nested ${path.length} groups deep; ${MAX_GROUP_DEPTH} is the most.`, severity: 'error' });
  }
  if (p.plug) {
    const missing = p.plug.pins.filter((id) => !pinIds.has(id));
    if (missing.length) out.push({ message: `The breadboard legs name pins the part does not have (${missing.join(', ')}).`, severity: 'error' });
    if (new Set(p.plug.pins).size !== p.plug.pins.length) out.push({ message: 'A pin is a breadboard leg twice.', severity: 'error' });
    if (p.plug.straddle && (p.plug.pins.length < 2 || p.plug.pins.length % 2)) out.push({ message: 'A part across the centre channel has the same number of legs on each side: give it an even number.', severity: 'error' });
  }
  const b = p.behaviour;
  if (b.model !== 'none') {
    for (const { key, label } of BEHAVIOUR_PINS[b.model]) {
      const pin = (b as Record<string, unknown>)[key] as string | undefined;
      if (!pin || !pinIds.has(pin)) out.push({ message: `The ${BEHAVIOUR_NAMES[b.model].toLowerCase()} needs its ${label} pin: choose one of the part's pins.`, severity: 'error' });
    }
    const used = BEHAVIOUR_PINS[b.model].map(({ key }) => (b as Record<string, unknown>)[key]);
    if (new Set(used).size !== used.length) out.push({ message: 'One pin is used for two jobs in the behaviour. Give each job its own pin.', severity: 'error' });
    if ('shape' in b && b.shape && !shapeIds.has(b.shape)) out.push({ message: 'The behaviour points at a shape that is no longer in the model.', severity: 'error' });
    if (b.model === 'circuit') {
      const missing = [...b.parts.flatMap(elementNodes), ...b.joins.flat()].filter((x) => !x.startsWith('~') && !pinIds.has(x));
      if (missing.length) out.push({ message: `The board's parts are wired to pins it does not have (${[...new Set(missing)].join(', ')}).`, severity: 'error' });
    }
  }
  const assetBytes = (p.assets ?? []).reduce((n, a) => n + a.data.length, 0);
  if (assetBytes > MAX_PART_ASSET_CHARS) out.push({ message: `The imported models and images in this part come to ${(assetBytes * 0.75 / 1e6).toFixed(1)} MB; a part can carry ${(MAX_PART_ASSET_CHARS * 0.75 / 1e6).toFixed(1)} MB. Remove one, or import a simpler model.`, severity: 'error' });
  if (!p.pins.length && b.model === 'none' && (p.category === 'sensor' || p.category === 'actuator')) out.push({ message: 'This part has no pins yet: add them on the Pins tab to wire it on the bench.', severity: 'warning' });
  return out;
}

/**
 * How much imported data (base64 characters) one part may carry, and all the parts in one project: a
 * project file is refused above 20 MB when it is opened, so the parts stay well under that.
 */
export const MAX_PART_ASSET_CHARS = 6_000_000;
export const MAX_PROJECT_PARTS_CHARS = 12_000_000;
/** The size the parts add to a project file (characters of JSON). */
export const partsSize = (parts: readonly CustomPart[]): number => parts.reduce((n, p) => n + JSON.stringify(p).length, 0);

// ───────────────────────────── groups (they nest)

/** A group and the groups it is in, outermost first; empty when its parents go round in a circle. */
export function groupPath(p: Pick<CustomPart, 'groups'>, groupId: string): string[] {
  const byId = new Map((p.groups ?? []).map((g) => [g.id, g]));
  const path: string[] = [];
  for (let id: string | undefined = groupId; id; id = byId.get(id)?.parent) {
    if (path.includes(id)) return [];
    path.unshift(id);
  }
  return path;
}
/** The outermost group a shape is in (what a click on the shape picks), or undefined. */
export function topGroupOf(p: Pick<CustomPart, 'groups' | 'shapes'>, shapeId: string): string | undefined {
  const g = p.shapes.find((s) => s.id === shapeId)?.group;
  return g ? groupPath(p, g)[0] : undefined;
}
/** Every shape in a group, in its groups too. */
export function groupShapeIds(p: Pick<CustomPart, 'groups' | 'shapes'>, groupId: string): string[] {
  return p.shapes.filter((s) => s.group && groupPath(p, s.group).includes(groupId)).map((s) => s.id);
}
/** The groups directly inside a group (or the outermost ones, for undefined). */
export const childGroups = (p: Pick<CustomPart, 'groups'>, parent: string | undefined) => (p.groups ?? []).filter((g) => g.parent === parent);

/**
 * Group the chosen shapes as one new group. A whole group among them (all its shapes chosen) goes into
 * the new group as it is, so groups nest; a shape on its own, or chosen out of a group, joins it directly.
 */
export function makeGroup<T extends Pick<CustomPart, 'groups' | 'shapes'>>(p: T, shapeIds: readonly string[], id: string, name: string): T {
  const chosen = new Set(shapeIds);
  const groups = (p.groups ?? []).map((g) => ({ ...g }));
  // The outermost groups that are wholly chosen.
  const whole = new Set<string>();
  for (const sid of shapeIds) {
    const path = groupPath(p, p.shapes.find((s) => s.id === sid)?.group ?? '');
    const outer = path.find((g) => groupShapeIds(p, g).every((x) => chosen.has(x)));
    if (outer) whole.add(outer);
  }
  // The group the new one goes in: the innermost group holding every chosen shape, if any.
  const paths = shapeIds.map((sid) => groupPath(p, p.shapes.find((s) => s.id === sid)?.group ?? ''));
  const common = paths[0]?.filter((g) => paths.every((q) => q.includes(g)) && !whole.has(g)).at(-1);
  for (const g of groups) if (whole.has(g.id)) g.parent = id;
  const shapes = p.shapes.map((s) => {
    if (!chosen.has(s.id)) return s;
    const inWhole = s.group && groupPath(p, s.group).some((g) => whole.has(g));
    return inWhole ? s : { ...s, group: id };
  });
  return { ...p, shapes, groups: [...groups, { id, name, ...(common ? { parent: common } : {}) }] };
}

/** Undo one level of grouping: the group's shapes and groups move up into the group it was in. */
export function dissolveGroup<T extends Pick<CustomPart, 'groups' | 'shapes'>>(p: T, groupId: string): T {
  const g = (p.groups ?? []).find((x) => x.id === groupId);
  if (!g) return p;
  const up = g.parent;
  const move = <X extends { group?: string | undefined } | { parent?: string | undefined }>(x: X, key: 'group' | 'parent'): X => {
    const rest = { ...x } as Record<string, unknown>;
    delete rest[key];
    return (up ? { ...rest, [key]: up } : rest) as X;
  };
  return {
    ...p,
    shapes: p.shapes.map((s) => (s.group === groupId ? move(s, 'group') : s)),
    groups: (p.groups ?? []).filter((x) => x.id !== groupId).map((x) => (x.parent === groupId ? move(x, 'parent') : x)),
  };
}

// ───────────────────────────── breadboard legs

/** Rows e and f, either side of the breadboard's centre channel, are 0.3" (7.62 mm) apart. */
export const CHANNEL_MM = 7.62;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
/**
 * Where a part's legs go when it plugs into a breadboard, at its base, centred: a row along x, 2.54 mm
 * apart; or, across the centre channel, half along x at −z (row e) and half back along +z (row f).
 */
export function legPositions(n: number, straddle = false): Array<[number, number, number]> {
  if (!straddle) return Array.from({ length: n }, (_, i) => [r3((i - (n - 1) / 2) * 2.54), 0, 0]);
  const half = n / 2;
  return Array.from({ length: n }, (_, i) => (i < half ? [r3((i - (half - 1) / 2) * 2.54), 0, -CHANNEL_MM / 2] : [r3((n - 1 - i - (half - 1) / 2) * 2.54), 0, CHANNEL_MM / 2]));
}

// ───────────────────────────── size

const rad = (d: number) => (d * Math.PI) / 180;
/** The part's size (mm) from its shapes: the box around every shape, turned and scaled as it is. */
export function measure(p: Pick<CustomPart, 'shapes'>): [number, number, number] {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const s of p.shapes) {
    const half = [0, 1, 2].map((i) => (s.size[i]! * s.scale[i]!) / 2);
    const [rx, ry, rz] = s.rotation.map(rad) as [number, number, number];
    // Three.js's default order (XYZ): R = Rx·Ry·Rz applied to the corner.
    for (const sx of [-1, 1])
      for (const sy of [-1, 1])
        for (const sz of [-1, 1]) {
          let [x, y, z] = [sx * half[0]!, sy * half[1]!, sz * half[2]!];
          [x, y] = [x * Math.cos(rz) - y * Math.sin(rz), x * Math.sin(rz) + y * Math.cos(rz)];
          [x, z] = [x * Math.cos(ry) + z * Math.sin(ry), -x * Math.sin(ry) + z * Math.cos(ry)];
          [y, z] = [y * Math.cos(rx) - z * Math.sin(rx), y * Math.sin(rx) + z * Math.cos(rx)];
          const c = [x + s.position[0], y + s.position[1], z + s.position[2]];
          for (let i = 0; i < 3; i++) {
            lo[i] = Math.min(lo[i]!, c[i]!);
            hi[i] = Math.max(hi[i]!, c[i]!);
          }
        }
  }
  return [0, 1, 2].map((i) => Math.max(0.1, Math.round((hi[i]! - lo[i]!) * 10) / 10)) as [number, number, number];
}

/** Its footprint on the table (mm), for spacing parts on the bench. */
export const footprint = (p: CustomPart): { w: number; d: number } => ({ w: p.dimensions[0], d: p.dimensions[2] });

// ───────────────────────────── versions and publishing

export function bumpVersion(v: string, step: 'major' | 'minor' | 'patch'): string {
  const [a, b, c] = v.split('.').map(Number) as [number, number, number];
  return step === 'major' ? `${a + 1}.0.0` : step === 'minor' ? `${a}.${b + 1}.0` : `${a}.${b}.${c + 1}`;
}
/** −1, 0 or 1, as `a` is older than, the same as or newer than `b`. */
export function compareVersions(a: string, b: string): number {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (x[i] ?? 0) < (y[i] ?? 0) ? -1 : 1;
  return 0;
}

export type PublishAction = 'submit' | 'withdraw' | 'approve' | 'reject';
const PUBLISH_FLOW: Record<PublishState, Partial<Record<PublishAction, PublishState>>> = {
  private: { submit: 'submitted' },
  submitted: { withdraw: 'private', approve: 'approved', reject: 'rejected' },
  approved: {},
  rejected: { submit: 'submitted', withdraw: 'private' },
};
/**
 * The review workflow for a shared library: a learner submits a version, a reviewer approves or rejects
 * it, a rejected part can be fixed and sent again. Approving is the reviewer's (`approve`/`reject` are
 * refused for the author's own app; a library service calls them).
 */
export function publishStep(p: CustomPart, action: PublishAction, by: { reviewer?: string; notes?: string; at?: string } = {}): CustomPart {
  const from = p.publish?.state ?? 'private';
  const to = PUBLISH_FLOW[from][action];
  if (!to) throw new Error(`A part that is ${from} cannot be ${action === 'submit' ? 'submitted' : `${action}d`}.`);
  if (action === 'submit' && partProblems(p).some((x) => x.severity === 'error')) throw new Error('Fix the part’s problems before sending it for review.');
  if ((action === 'approve' || action === 'reject') && !by.reviewer) throw new Error('Only a reviewer can approve or reject a part.');
  const at = by.at ?? now();
  return {
    ...p,
    publish: {
      ...(p.publish?.forkedFrom ? { forkedFrom: p.publish.forkedFrom } : {}),
      state: to,
      version: p.version,
      ...(action === 'submit' ? { submittedAt: at } : p.publish?.submittedAt ? { submittedAt: p.publish.submittedAt } : {}),
      ...(action === 'approve' || action === 'reject' ? { reviewedAt: at, reviewer: by.reviewer! } : {}),
      ...(by.notes ? { notes: by.notes } : {}),
    },
  };
}

/** A part changed and saved: the next version, and private again if a version of it had been published. */
export function nextVersion(p: CustomPart, step: 'major' | 'minor' | 'patch' = 'minor'): CustomPart {
  return {
    ...p,
    version: bumpVersion(p.version, step),
    updatedAt: now(),
    publish: { state: 'private', ...(p.publish?.forkedFrom ? { forkedFrom: p.publish.forkedFrom } : {}) },
  };
}

/** What a shared library would list for the part (its manifest): no geometry, a checksum of the whole. */
export function publishManifest(p: CustomPart): { id: string; version: string; name: string; category: PartCategory; author?: string; license?: string; tags: string[]; pins: number; behaviour: BehaviourModel; bytes: number; checksum: string } {
  const text = JSON.stringify(p);
  return {
    id: p.id,
    version: p.version,
    name: p.name,
    category: p.category,
    ...(p.author ? { author: p.author } : {}),
    ...(p.license ? { license: p.license } : {}),
    tags: p.tags ?? [],
    pins: p.pins.length,
    behaviour: p.behaviour.model,
    bytes: text.length,
    checksum: fnv1a(text),
  };
}
function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

// ───────────────────────────── in the simulator

/**
 * The circuit parts a custom part on the bench becomes: its behaviour's model, wired to the nets its
 * pins are on (`nodeOf(pinId)`). A part with no electronics adds nothing.
 */
export function customCircuitParts(def: CustomPart, id: string, label: string, nodeOf: (pin: string) => string, inst: InstrumentSettings = {}): Part[] {
  const b = def.behaviour;
  const n = (pin: string) => nodeOf(pin);
  switch (b.model) {
    case 'none':
      return [];
    case 'switch':
      return [{ kind: b.latching ? 'switch' : 'button', id, label, a: n(b.a), b: n(b.b) }];
    case 'digital-sensor':
      // Modelled as the IR obstacle module: OUT LOW while something is detected (its input below the range),
      // or HIGH while it detects for an active-high module.
      return [{ kind: 'ir-obstacle', id, label, vcc: n(b.vcc), gnd: n(b.gnd), out: n(b.out), rangeCm: 30, ...(b.activeHigh ? { activeHigh: true } : {}) }];
    case 'analog-sensor':
      // A divider between VCC and GND whose middle is the reading.
      return [{ kind: 'potentiometer', id, label, high: n(b.vcc), wiper: n(b.out), low: n(b.gnd), ohms: b.ohms ?? 10_000 }];
    case 'light':
      return [{ kind: 'led', id, label, anode: n(b.anode), cathode: n(b.cathode), colour: b.colour as LedColour }];
    case 'sound':
      return [{ kind: 'buzzer', id, label, pos: n(b.pos), neg: n(b.neg) }];
    case 'motor':
      return [{ kind: 'dc-motor', id, label, pos: n(b.pos), neg: n(b.neg) }];
    case 'servo':
      return [{ kind: 'servo', id, label, signal: n(b.signal), pos: n(b.vcc), neg: n(b.gnd) }];
    case 'rgb': {
      // A module's resistors sit between each colour pin and its LED.
      if (!b.ohms) return [{ kind: 'rgb-led', id, label, r: n(b.r), g: n(b.g), b: n(b.b), cathode: n(b.common) }];
      const mid = (c: string) => `${id}:${c}:led`;
      return [
        { kind: 'resistor', id: `${id}-rr`, label: `${label} red resistor`, a: n(b.r), b: mid('r'), ohms: b.ohms },
        { kind: 'resistor', id: `${id}-rg`, label: `${label} green resistor`, a: n(b.g), b: mid('g'), ohms: b.ohms },
        { kind: 'resistor', id: `${id}-rb`, label: `${label} blue resistor`, a: n(b.b), b: mid('b'), ohms: b.ohms },
        { kind: 'rgb-led', id, label, r: mid('r'), g: mid('g'), b: mid('b'), cathode: n(b.common) },
      ];
    }
    case 'battery':
      return [{ kind: 'battery', id, label, pos: n(b.pos), neg: n(b.neg), volts: b.volts }];
    case 'ldr':
      return [{ kind: 'ldr', id, label, a: n(b.a), b: n(b.b) }];
    case 'relay':
      return [{ in: b.in, com: b.com, no: b.no, nc: b.nc }, ...(b.more ?? [])].map((ch, i) => ({
        kind: 'relay' as const,
        id: i ? `${id}-k${i + 1}` : id,
        label: i || b.more?.length ? `${label} (K${i + 1})` : label,
        input: n(ch.in),
        vcc: n(b.vcc),
        gnd: n(b.gnd),
        com: n(ch.com),
        no: n(ch.no),
        nc: n(ch.nc),
        activeHigh: !!b.activeHigh,
      }));
    case 'motor-driver': {
      const out: Part[] = [{ kind: 'driver-channel', id, label: b.in3 ? `${label} (A)` : label, in1: n(b.in1), in2: n(b.in2), ...(b.ena ? { en: n(b.ena) } : {}), out1: n(b.out1), out2: n(b.out2), vcc: n(b.vcc), gnd: n(b.gnd) }];
      if (b.in3 && b.in4 && b.out3 && b.out4)
        out.push({ kind: 'driver-channel', id: `${id}-b`, label: `${label} (B)`, in1: n(b.in3), in2: n(b.in4), ...(b.enb ? { en: n(b.enb) } : {}), out1: n(b.out3), out2: n(b.out4), vcc: n(b.vcc), gnd: n(b.gnd) });
      return out;
    }
    case 'stepper-4':
      return [{ kind: 'stepper-driver', id, label, ins: [n(b.in1), n(b.in2), n(b.in3), n(b.in4)], vcc: n(b.vcc), gnd: n(b.gnd), stepsPerTurn: 4096 }];
    case 'step-dir':
      return [{ kind: 'step-dir', id, label, step: n(b.step), dir: n(b.dir), ...(b.en ? { en: n(b.en) } : {}), vcc: n(b.vcc), gnd: n(b.gnd), stepsPerTurn: 200 }];
    case 'dht':
      return [{ kind: 'dht', id, label, vcc: n(b.vcc), data: n(b.data), gnd: n(b.gnd) }];
    case 'oled':
      return [{ kind: 'oled', id, label, vcc: n(b.vcc), gnd: n(b.gnd), sda: n(b.sda), scl: n(b.scl) }];
    case 'bench-supply': {
      const set = supplySettings(inst);
      return [{ kind: 'bench-supply', id, label, pos: n(b.pos), neg: n(b.neg), gnd: n(b.gnd), volts: set.volts, amps: set.amps, on: set.plugged && set.on }];
    }
    case 'meter':
      return [{ kind: 'meter', id, label, a: n(b.a), com: n(b.com), vohm: n(b.vohm), dial: inst.dial ?? 'off' }];
    case 'circuit':
      return boardCircuitParts(b.parts, b.joins, id, label, n);
  }
}

/** The simulator's id for one part on a learner's circuit board (`fixture/R1`). */
export const boardPartId = (fixture: string, ref: string) => `${fixture}/${ref}`;

/**
 * A circuit board's own parts as the simulator's parts: a net inside the board is its own node
 * (`fixture:~3`); pins on one net are joined by the board's copper (a few milliohms).
 */
function boardCircuitParts(parts: readonly CircuitElement[], joins: ReadonlyArray<readonly [string, string]>, id: string, label: string, n: (pin: string) => string): Part[] {
  const node = (r: string) => (r.startsWith('~') ? `${id}:${r}` : n(r));
  const out: Part[] = parts.map((e): Part => {
    const base = { id: boardPartId(id, e.ref), label: `${label} ${e.ref}` };
    switch (e.kind) {
      case 'resistor':
        return { ...base, kind: 'resistor', a: node(e.a), b: node(e.b), ohms: e.ohms };
      case 'led':
        return { ...base, kind: 'led', anode: node(e.anode), cathode: node(e.cathode), colour: e.colour };
      case 'button':
        return { ...base, kind: 'button', a: node(e.a), b: node(e.b) };
      case 'switch':
        return { ...base, kind: 'switch', a: node(e.a), b: node(e.b) };
      case 'potentiometer':
        return { ...base, kind: 'potentiometer', high: node(e.high), wiper: node(e.wiper), low: node(e.low), ohms: e.ohms };
      case 'buzzer':
        return { ...base, kind: 'buzzer', pos: node(e.pos), neg: node(e.neg) };
      case 'ldr':
        return { ...base, kind: 'ldr', a: node(e.a), b: node(e.b) };
      case 'battery':
        return { ...base, kind: 'battery', pos: node(e.pos), neg: node(e.neg), volts: e.volts };
      case 'motor':
        return { ...base, kind: 'dc-motor', pos: node(e.pos), neg: node(e.neg) };
    }
  });
  joins.forEach(([a, b], i) => out.push({ kind: 'resistor', id: `${id}/copper-${i + 1}`, label: `${label} copper (${a}–${b})`, a: node(a), b: node(b), ohms: 0.05 }));
  return out;
}

/**
 * What the learner has set on a bench instrument (a fixture's `instrument`): a supply's mains plug,
 * power button and knobs; a multimeter's dial.
 */
export const InstrumentSchema = z.object({
  plugged: z.boolean().optional(),
  on: z.boolean().optional(),
  volts: z.number().min(0).max(30).optional(),
  amps: z.number().min(0).max(5).optional(),
  dial: z.enum(METER_DIALS).optional(),
});
export type InstrumentSettings = z.infer<typeof InstrumentSchema>;
/** A bench supply's settings with its defaults: unplugged, off, 5.00 V, 1.000 A (as a new one is set). */
export const supplySettings = (inst: InstrumentSettings = {}) => ({ plugged: inst.plugged ?? false, on: inst.on ?? false, volts: inst.volts ?? 5, amps: inst.amps ?? 1 });

/** What the learner operates on the bench for this part (as for the built-in parts). */
export function customControl(def: CustomPart): 'press' | 'toggle' | 'detect' | 'level' | undefined {
  const b = def.behaviour;
  return b.model === 'switch' ? (b.latching ? 'toggle' : 'press') : b.model === 'digital-sensor' ? 'detect' : b.model === 'analog-sensor' || b.model === 'ldr' || b.model === 'dht' ? 'level' : undefined;
}

// ───────────────────────────── starting points

type Spec = Omit<Shape, 'id' | 'name' | 'rotation' | 'scale' | 'opacity' | 'texture' | 'material' | 'colour'> & Partial<Pick<Shape, 'name' | 'rotation' | 'material' | 'colour' | 'opacity' | 'texture'>>;
const shapes = (list: Spec[]): Shape[] =>
  list.map((s, i) => ({
    id: `shape-${i + 1}`,
    name: s.name ?? SHAPE_NAMES[s.shape],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    material: 'plastic',
    colour: '#3a7bd5',
    opacity: 1,
    texture: 'none',
    ...s,
  }));

/** Templates to start from: each one a real kind of robotics part, ready to change. */
export const PART_TEMPLATES: Record<string, { name: string; category: PartCategory; make(): Pick<CustomPart, 'shapes' | 'pins' | 'mounts' | 'behaviour'> & { properties?: CustomPart['properties']; groups?: CustomPart['groups'] } }> = {
  blank: { name: 'Blank part', category: 'other', make: () => ({ shapes: shapes([{ shape: 'box', size: [30, 10, 30], position: [0, 5, 0], name: 'Base' }]), pins: [], mounts: [], behaviour: { model: 'none' } }) },
  'sensor-housing': {
    name: 'Sensor with a housing',
    category: 'sensor',
    make: () => ({
      shapes: shapes([
        { shape: 'box', name: 'Housing', size: [32, 14, 22], position: [0, 7, 0], colour: '#263238' },
        { shape: 'cylinder', name: 'Sensor window', size: [10, 3, 10], position: [0, 15.5, 0], colour: '#90caf9', material: 'glass', opacity: 0.7 },
        { shape: 'box', name: 'Board', size: [30, 1.6, 20], position: [0, 0.8, 0], colour: '#1b5e20', material: 'pcb', texture: 'pcb-traces' },
      ]),
      pins: [
        { id: 'VCC', name: 'VCC', role: 'power', position: [-2.54, 1.6, 11] },
        { id: 'GND', name: 'GND', role: 'ground', position: [0, 1.6, 11] },
        { id: 'OUT', name: 'OUT', role: 'digital-out', position: [2.54, 1.6, 11] },
      ],
      mounts: [
        { id: 'hole-1', name: 'Left hole', kind: 'screw-m3', position: [-13, 0, 0], normal: [0, -1, 0] },
        { id: 'hole-2', name: 'Right hole', kind: 'screw-m3', position: [13, 0, 0], normal: [0, -1, 0] },
      ],
      behaviour: { model: 'digital-sensor', vcc: 'VCC', gnd: 'GND', out: 'OUT', what: 'Something in front' },
      properties: { 'Supply (V)': 5, 'Range (cm)': 30 },
    }),
  },
  'motor-mount': {
    name: 'Motor mount',
    category: 'motor-mount',
    make: () => ({
      shapes: shapes([
        { shape: 'box', name: 'Base plate', size: [40, 3, 30], position: [0, 1.5, 0], colour: '#eceff1' },
        { shape: 'box', name: 'Upright', size: [40, 30, 3], position: [0, 18, -13.5], colour: '#eceff1' },
        { shape: 'tube', name: 'Motor collar', size: [26, 6, 26], wall: 2, position: [0, 18, -9], rotation: [90, 0, 0], colour: '#eceff1' },
      ]),
      pins: [],
      mounts: [
        { id: 'base-1', name: 'Base screw 1', kind: 'screw-m3', position: [-15, 0, 5], normal: [0, -1, 0] },
        { id: 'base-2', name: 'Base screw 2', kind: 'screw-m3', position: [15, 0, 5], normal: [0, -1, 0] },
        { id: 'shaft', name: 'Motor shaft', kind: 'shaft', position: [0, 18, -15], normal: [0, 0, -1] },
      ],
      behaviour: { model: 'none' },
    }),
  },
  wheel: {
    name: 'Wheel with a motor',
    category: 'wheel',
    make: () => ({
      shapes: shapes([
        { shape: 'cylinder', name: 'Tyre', size: [65, 26, 65], position: [0, 32.5, 0], rotation: [0, 0, 90], colour: '#212121', material: 'rubber', texture: 'stripes' },
        { shape: 'cylinder', name: 'Hub', size: [30, 28, 30], position: [0, 32.5, 0], rotation: [0, 0, 90], colour: '#fdd835' },
      ]),
      pins: [
        { id: 'P', name: 'Motor +', role: 'power', position: [16, 32.5, 0] },
        { id: 'N', name: 'Motor −', role: 'ground', position: [16, 28, 0] },
      ],
      mounts: [{ id: 'hub', name: 'Hub', kind: 'hub', position: [14, 32.5, 0], normal: [1, 0, 0] }],
      behaviour: { model: 'motor', pos: 'P', neg: 'N', shape: 'shape-1' },
      properties: { 'Diameter (mm)': 65 },
    }),
  },
  chassis: {
    name: 'Chassis plate',
    category: 'chassis',
    make: () => ({
      shapes: shapes([
        { shape: 'box', name: 'Plate', size: [140, 4, 100], position: [0, 22, 0], colour: '#fafafa', material: 'plastic', texture: 'grid' },
        { shape: 'cylinder', name: 'Front castor', size: [16, 20, 16], position: [0, 10, -38], colour: '#9e9e9e', material: 'metal' },
        { shape: 'box', name: 'Battery bay', size: [60, 14, 30], position: [0, 31, 25], colour: '#37474f' },
      ]),
      pins: [],
      mounts: [
        { id: 'motor-l', name: 'Left motor', kind: 'screw-m3', position: [-60, 20, 20], normal: [-1, 0, 0] },
        { id: 'motor-r', name: 'Right motor', kind: 'screw-m3', position: [60, 20, 20], normal: [1, 0, 0] },
        { id: 'board', name: 'Board holes', kind: 'screw-m3', position: [0, 24, -10], normal: [0, 1, 0] },
      ],
      behaviour: { model: 'none' },
    }),
  },
  'arm-link': {
    name: 'Arm link with a servo',
    category: 'arm',
    make: () => ({
      shapes: shapes([
        { shape: 'box', name: 'Servo body', size: [23, 22, 12], position: [0, 11, 0], colour: '#1565c0' },
        { shape: 'cylinder', name: 'Horn', size: [8, 4, 8], position: [5.5, 24, 0], colour: '#ffffff' },
        { shape: 'box', name: 'Link', size: [60, 4, 10], position: [30, 28, 0], colour: '#ff7043' },
      ]),
      pins: [
        { id: 'S', name: 'Signal', role: 'pwm-in', position: [-11.5, 4, 2.54] },
        { id: 'V', name: 'V+', role: 'power', position: [-11.5, 4, 0] },
        { id: 'G', name: 'GND', role: 'ground', position: [-11.5, 4, -2.54] },
      ],
      mounts: [{ id: 'link-end', name: 'Link end', kind: 'screw-m2', position: [58, 30, 0], normal: [0, 1, 0] }],
      behaviour: { model: 'servo', signal: 'S', vcc: 'V', gnd: 'G', shape: 'shape-3' },
      groups: [],
    }),
  },
  enclosure: {
    name: 'Electronics enclosure',
    category: 'enclosure',
    make: () => ({
      shapes: shapes([
        { shape: 'box', name: 'Box', size: [80, 30, 55], position: [0, 15, 0], colour: '#eeeeee', opacity: 0.6 },
        { shape: 'box', name: 'Lid', size: [82, 3, 57], position: [0, 31.5, 0], colour: '#e53935' },
        { shape: 'cylinder', name: 'Status light', size: [5, 3, 5], position: [30, 34.5, 20], colour: '#43a047', material: 'glass' },
      ]),
      pins: [
        { id: 'A', name: 'LED +', role: 'power', position: [-40, 5, 0] },
        { id: 'K', name: 'LED −', role: 'ground', position: [-40, 5, 2.54] },
      ],
      mounts: [{ id: 'lid', name: 'Lid screws', kind: 'screw-m2', position: [0, 33, 0], normal: [0, 1, 0] }],
      behaviour: { model: 'light', anode: 'A', cathode: 'K', colour: 'green', shape: 'shape-3' },
    }),
  },
  'board-housing': {
    name: 'Circuit board housing',
    category: 'board-housing',
    make: () => ({
      shapes: shapes([
        { shape: 'box', name: 'Tray', size: [75, 6, 58], position: [0, 3, 0], colour: '#455a64' },
        { shape: 'box', name: 'Board', size: [68.6, 1.6, 53.3], position: [0, 7, 0], colour: '#00838f', material: 'pcb', texture: 'pcb-traces' },
      ]),
      pins: [],
      mounts: ['-31,-24', '31,-24', '-31,24', '31,24'].map((xy, i) => {
        const [x, z] = xy.split(',').map(Number) as [number, number];
        return { id: `post-${i + 1}`, name: `Post ${i + 1}`, kind: 'screw-m3' as const, position: [x, 6, z] as [number, number, number], normal: [0, 1, 0] as [number, number, number] };
      }),
      behaviour: { model: 'none' },
    }),
  },
  bracket: {
    name: 'L bracket',
    category: 'bracket',
    make: () => ({
      shapes: shapes([
        { shape: 'box', name: 'Foot', size: [30, 3, 20], position: [0, 1.5, 0], colour: '#b0bec5', material: 'metal' },
        { shape: 'box', name: 'Upright', size: [30, 25, 3], position: [0, 12.5, -8.5], colour: '#b0bec5', material: 'metal' },
        { shape: 'wedge', name: 'Gusset', size: [3, 12, 12], position: [0, 9, -1], colour: '#b0bec5', material: 'metal' },
      ]),
      pins: [],
      mounts: [
        { id: 'foot', name: 'Foot hole', kind: 'screw-m3', position: [0, 0, 3], normal: [0, -1, 0] },
        { id: 'upright', name: 'Upright hole', kind: 'screw-m3', position: [0, 16, -10], normal: [0, 0, -1] },
      ],
      behaviour: { model: 'none' },
    }),
  },
};

/** A new part from a template. */
export function partFromTemplate(template: keyof typeof PART_TEMPLATES | string, random?: () => number): CustomPart {
  const t = PART_TEMPLATES[template] ?? PART_TEMPLATES['blank']!;
  const made = t.make();
  const p = newCustomPart(t.name, t.category, made.shapes, random);
  const out: CustomPart = { ...p, pins: made.pins, mounts: made.mounts, behaviour: made.behaviour, ...(made.properties ? { properties: made.properties } : {}), ...(made.groups?.length ? { groups: made.groups } : {}) };
  out.dimensions = measure(out);
  return out;
}
