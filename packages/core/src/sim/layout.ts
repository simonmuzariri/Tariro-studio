/**
 * The workbench: parts placed on a breadboard and wires between breadboard holes and board pins.
 * This module owns the geometry (shared with the 3D view) and the electrical rules that turn a
 * layout into a circuit the simulator can solve.
 *
 * Breadboard (half size, 30 columns): rows a–e of one column are connected, and so are rows
 * f–j; the centre gap separates them. Four power rails run the length of the board: the top
 * pair (+ and −) and the bottom pair, each a single connection along its whole length.
 * Board pins are connection points of their own.
 *
 * Connection ids:
 *   bb:c12      breadboard hole, row c, column 12
 *   bb:top+5    top + rail, column 5   (also top-, bot+, bot-)
 *   pin:13      board pin 13; pin:A0, pin:5V, pin:GND
 *   pin:GNDx2   another pin of the same signal on a board with several (another GND, or A4 also
 *               brought out as SDA): the same pin electrically
 */
import { z } from 'zod';
import type { BoardDefinition } from '../types.js';
import { logicRail, nodeOfPinField, pcaChannel, type Circuit, type LedColour, type Part } from './circuit.js';
import { MALKON_ONE_PINS } from './malkon-one.js';
import { MALKON_ESP32_OUTLINE, MALKON_ESP32_PINS } from './malkon-esp32.js';
import { CATALOGUE_BOARD_MODELS, DEVBOARD_OUTLINES, DEVKITC_PINS, ESP32_CAM_PINS, ESP32_DEVKIT_V1_PINS, NODEMCU_PINS, PICO_PINS, S3_SUPERMINI_PINS, XIAO_C3_PINS, type CatalogueBoardModel } from './devboards.js';
import { SMRS_PINS, type BenchPin } from './smrs.js';
import { BOARD_OUTLINES, MEGA_PINS, NANO_PINS, UNO_PINS } from './arduino-boards.js';
import { CustomPartSchema, InstrumentSchema, customCircuitParts, footprint, type CustomPart } from '../parts/customPart.js';

export const PITCH = 2.54; // mm between holes
/** Columns of a half-size breadboard (400 holes), the default. */
export const COLUMNS = 30;
/** Columns of a full-size breadboard (830 holes). Holes keep their place; the full size carries on to the right. */
export const FULL_COLUMNS = 63;
export type BreadboardSize = 'half' | 'full';
export const ROWS = 'abcdefghij';
export const RAILS = ['top+', 'top-', 'bot+', 'bot-'] as const;
export type Rail = (typeof RAILS)[number];

export const PLACEABLE = ['led', 'resistor', 'button', 'switch', 'potentiometer', 'buzzer', 'dc-motor', 'chassis', 'rgb-led', 'servo', 'ldr', 'ir-obstacle', 'ultrasonic', 'speed-sensor', 'battery', 'traffic-light', 'lcd', 'soil-moisture', 'water-pump', 'colour-sensor'] as const;
export type PlaceableKind = (typeof PLACEABLE)[number];

/** A connection: a breadboard hole or rail hole, a board pin, or a pin of a kit on the table ("fx:pca-1:SDA"). */
const ConnId = z.string().regex(/^(bb:[a-j]([1-9]|[1-5]\d|6[0-3])|bb:(top|bot)[+-]([1-9]|[1-5]\d|6[0-3])|pin:[A-Za-z0-9]{1,6}|fx:[a-z0-9-]{1,40}:[A-Za-z0-9_+-]{1,12})$/);
/**
 * The robot car's parts, fitted one by one as on a real kit. The 2WD car: its chassis (deck, side plates,
 * bumper), a TT motor on each side, a wheel on each motor, the ball caster under the front, its battery. The 4WD car:
 * its two plates with their standoffs, the four motors in their brackets, the four wheels, the battery
 * holder.
 */
export const CAR_PARTS = ['chassis', 'motor-left', 'motor-right', 'wheel-left', 'wheel-right', 'caster', 'motors', 'wheel-front-left', 'wheel-front-right', 'wheel-rear-left', 'wheel-rear-right', 'battery'] as const;
export type CarPart = (typeof CAR_PARTS)[number];
const CAR_STEPS_2WD: readonly CarPart[] = ['chassis', 'motor-left', 'motor-right', 'wheel-left', 'wheel-right', 'caster', 'battery'];
const CAR_STEPS_4WD: readonly CarPart[] = ['chassis', 'motors', 'wheel-front-left', 'wheel-front-right', 'wheel-rear-left', 'wheel-rear-right', 'battery'];
/** The building order of a robot car (2WD or 4WD). */
export const carSteps = (fourWheel: boolean | undefined): readonly CarPart[] => (fourWheel ? CAR_STEPS_4WD : CAR_STEPS_2WD);
/** The parts on a robot car: what has been fitted, or all of them (a car put on the bench built). */
export const carFitted = (car: { fitted?: readonly CarPart[] | undefined; fourWheel?: boolean | undefined }): readonly CarPart[] => car.fitted ?? carSteps(car.fourWheel);
/** What a car still needs before it can drive: its motors and wheels (a 2WD car its caster too). */
export function carMissing(car: { fitted?: readonly CarPart[] | undefined; fourWheel?: boolean | undefined }): CarPart[] {
  const have = carFitted(car);
  return carSteps(car.fourWheel).filter((s) => s !== 'battery' && !have.includes(s));
}
/** What a car part is fitted onto (a wheel its motor, everything else the chassis); nothing for the chassis. */
export function carPartNeeds(x: CarPart): CarPart | undefined {
  if (x === 'chassis') return undefined;
  if (x === 'wheel-left') return 'motor-left';
  if (x === 'wheel-right') return 'motor-right';
  return x.startsWith('wheel-') ? 'motors' : 'chassis';
}
/** Where a motor goes on a car: the left side (Motor A) or the right side (Motor B), and the building step it is. */
export interface CarMotorSlot {
  side: 'A' | 'B';
  part: CarPart;
  name: string;
}
export const carMotorSlots = (fourWheel: boolean | undefined): CarMotorSlot[] =>
  fourWheel
    ? [
        { side: 'A', part: 'motors', name: 'Left pair (Motor A)' },
        { side: 'B', part: 'motors', name: 'Right pair (Motor B)' },
      ]
    : [
        { side: 'A', part: 'motor-left', name: 'Left motor (Motor A)' },
        { side: 'B', part: 'motor-right', name: 'Right motor (Motor B)' },
      ];
/** The wheels of a car, in building order. */
export const carWheelSlots = (fourWheel: boolean | undefined): CarPart[] =>
  fourWheel ? ['wheel-front-left', 'wheel-front-right', 'wheel-rear-left', 'wheel-rear-right'] : ['wheel-left', 'wheel-right'];
/** The car's motor on a side: a motor fitted there, or (on a car put down built) the motor in that terminal. */
export function carMotorOn(layout: Pick<CircuitLayout, 'parts'>, side: 'A' | 'B'): PlacedPart | undefined {
  const car = layout.parts.find((p) => p.kind === 'chassis');
  if (!car) return undefined;
  return (
    layout.parts.find((p) => p.kind === 'dc-motor' && p.onCar === side) ??
    (car.fitted ? undefined : layout.parts.find((p) => p.kind === 'dc-motor' && !p.onCar && p.terminal === side))
  );
}
/** Which side of the car a motor drives, if it is one of the car's motors. */
export function carSideOf(layout: Pick<CircuitLayout, 'parts'>, p: PlacedPart): 'A' | 'B' | undefined {
  if (p.kind !== 'dc-motor') return undefined;
  if (p.onCar) return p.onCar;
  const car = layout.parts.find((q) => q.kind === 'chassis');
  return car && !car.fitted && p.terminal && carMotorOn(layout, p.terminal)?.id === p.id ? p.terminal : undefined;
}
/**
 * The motors a robot car still needs in the motor terminals of a board put on it. A car built by hand gets
 * them for the sides whose motor is fitted, as its own motors; one put down built has both.
 */
export function carMotorsFor(layout: Pick<CircuitLayout, 'parts'>, terminals: ReadonlyArray<'A' | 'B'>): Array<Omit<PlacedPart, 'id'>> {
  const car = layout.parts.find((p) => p.kind === 'chassis');
  if (!car) return [];
  const fits = (side: 'A' | 'B') => !car.fitted || carMotorSlots(car.fourWheel).some((m) => m.side === side && car.fitted!.includes(m.part));
  return terminals
    .filter((side) => fits(side) && !carMotorOn(layout, side) && !layout.parts.some((p) => p.terminal === side))
    .map((side) => ({ kind: 'dc-motor', row: 0, col: 1, rotation: 0, terminal: side, ...(car.fitted ? { onCar: side } : {}) }));
}
export const CAR_PART_NAMES: Record<CarPart, string> = {
  chassis: 'Chassis',
  'motor-left': 'Left motor',
  'motor-right': 'Right motor',
  'wheel-left': 'Left wheel',
  'wheel-right': 'Right wheel',
  caster: 'Ball caster',
  motors: 'Four motors',
  'wheel-front-left': 'Front left wheel',
  'wheel-front-right': 'Front right wheel',
  'wheel-rear-left': 'Rear left wheel',
  'wheel-rear-right': 'Rear right wheel',
  battery: 'Battery',
};
/** How each part goes on, as an assembly sheet says it. */
export const CAR_PART_HOW: Record<CarPart, string> = {
  chassis: 'Lay the chassis on the table: the deck with its side plates and bumper.',
  'motor-left': 'Screw the left TT motor to the left side plate, its shaft out and its wires to the front. It is Motor A.',
  'motor-right': 'Screw the right TT motor to the right side plate. It is Motor B.',
  'wheel-left': 'Push the left wheel onto the left motor’s shaft (the flats line up).',
  'wheel-right': 'Push the right wheel onto the right motor’s shaft.',
  caster: 'Screw the ball caster under the front of the deck: the car rests on it and its two wheels.',
  motors: 'Strap the four TT motors into their brackets under the bottom plate: the left pair is Motor A, the right pair Motor B.',
  'wheel-front-left': 'Push the front left wheel onto its motor’s shaft.',
  'wheel-front-right': 'Push the front right wheel onto its motor’s shaft.',
  'wheel-rear-left': 'Push the rear left wheel onto its motor’s shaft.',
  'wheel-rear-right': 'Push the rear right wheel onto its motor’s shaft.',
  battery: 'Put the battery on the car: the 9 V battery on the 2WD deck (its leads to the board’s battery input), the 4 × AA holder between the 4WD’s plates.',
};

export const PlacedPartSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  kind: z.enum(PLACEABLE),
  /** Row index of the first leg (0 = a … 9 = j). */
  row: z.number().int().min(0).max(9),
  /** Column of the first leg, 1…30. */
  col: z.number().int().min(1).max(FULL_COLUMNS),
  /**
   * Which way the legs go from the first leg: 0 along the row (higher columns), 90 down the column
   * (later rows), 180 back along the row, 270 up the column. The robot car: which way it faces.
   */
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
  colour: z.enum(['red', 'yellow', 'green', 'blue', 'white']).optional(),
  ohms: z.number().positive().max(10_000_000).optional(),
  /** A motor whose wires go into the board's motor screw terminal A or B instead of the breadboard. */
  terminal: z.enum(['A', 'B']).optional(),
  /**
   * A DC motor fitted to the robot car: its left side (A, the left motor or the 4WD's left pair) or its right
   * side (B). Its wires still go where `terminal` (or its holes) says: the board's motor terminal or the breadboard.
   */
  onCar: z.enum(['A', 'B']).optional(),
  /** A battery whose leads go straight into the board's battery screw terminal (+ and GND) instead of the breadboard. */
  inTerminal: z.boolean().optional(),
  /** A fault set for practice (7f): broken inside (no current flows) or shorted (its legs joined). */
  fault: z.enum(['open', 'short']).optional(),
  /** The robot car's wheel encoders (7g): the board pins their outputs go to, and the slots in each disc. */
  encoders: z
    .object({
      left: z.string().max(4),
      right: z.string().max(4),
      slots: z.number().int().min(1).max(200),
    })
    .optional(),
  /** The robot car's ultrasonic sensor (HC-SR04) on its front bumper: the board pins its TRIG and ECHO go to (5V and GND from the board). */
  sonar: z.object({ trig: z.string().max(4), echo: z.string().max(4) }).optional(),
  /**
   * The robot car's two IR distance sensors (Sharp GP2Y0A21 type) on the front corners of its bumper,
   * looking ahead-left and ahead-right: the analog pins their outputs go to (5V and GND from the board).
   * Their voltage rises as a wall comes closer.
   */
  irPair: z.object({ left: z.string().max(4), right: z.string().max(4) }).optional(),
  /** The robot car with four driven wheels (the 4WD kit): the left pair is Motor A, the right pair Motor B. */
  fourWheel: z.boolean().optional(),
  /** The robot car's parts fitted so far, in building order (see carSteps). Missing: the whole car, built. */
  fitted: z.array(z.enum(CAR_PARTS)).max(CAR_PARTS.length).optional(),
  /** The board taken off the robot car (it stands on the table). Missing: on the car's deck. */
  boardOff: z.boolean().optional(),
  /** Where the robot car stands on the table before it drives, millimetres from its usual place. */
  home: z.object({ x: z.number().min(-900).max(900), z: z.number().min(-900).max(900) }).optional(),
  /** FC-51 IR sensor: the range set on its trimmer, cm. */
  rangeCm: z.number().min(2).max(30).optional(),
  /** Slot speed sensor: slots in the disc turning in it. */
  slots: z.number().int().min(1).max(200).optional(),
});
/** A point on the table, millimetres. */
const TablePoint = z.object({
  x: z.number().min(-600).max(600),
  z: z.number().min(-600).max(600),
});
export const WireSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  from: ConnId,
  to: ConnId,
  colour: z.string().regex(/^#[0-9a-f]{6}$/),
  /** Bends the learner pulled into the wire, in order from `from` to `to`. */
  via: z.array(TablePoint).max(16).optional(),
  /** A fault set for practice (7f): the wire looks plugged in but does not connect. */
  fault: z.literal('loose').optional(),
});
/** Something on the table a robot car can meet: a wall, a box or a cone. Its centre (mm) and how far it is turned (degrees). */
export const ObstacleSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  kind: z.enum(['wall', 'box', 'cone', 'can', 'barrier']),
  x: z.number().min(-1500).max(1500),
  z: z.number().min(-1500).max(1500),
  turn: z.number().min(-360).max(360),
});
export type Obstacle = z.infer<typeof ObstacleSchema>;
/** Each obstacle's footprint (mm, before it is turned) and height. */
export const OBSTACLE_SIZE: Record<Obstacle['kind'], { w: number; d: number; h: number }> = {
  wall: { w: 360, d: 18, h: 140 },
  box: { w: 120, d: 120, h: 120 },
  cone: { w: 80, d: 80, h: 130 },
  can: { w: 66, d: 66, h: 122 },
  barrier: { w: 240, d: 40, h: 70 },
};

/**
 * The Servo Mini Arm's parts, in the order of its assembly sheet: (1) the base and shoulder servos
 * screwed into the turntable ("base_attach"), (2) a servo horn on the base plate, (3) the turntable
 * onto the base, (4–5) the lower arm ("first_arm") on the shoulder servo's horn, (6) the elbow and
 * gripper servos into the upper arm ("second_arm"), (7) the gripper's two geared jaws, (8) the upper
 * arm onto the lower arm.
 */
export const ARM_PARTS = ['base-attach', 'base-servo', 'shoulder-servo', 'base', 'first-arm', 'second-arm', 'elbow-servo', 'gripper-servo', 'gripper'] as const;
export type ArmPart = (typeof ARM_PARTS)[number];
export const ARM_PART_NAMES: Record<ArmPart, string> = {
  base: 'Base plate',
  'base-servo': 'Base servo',
  'base-attach': 'Turntable',
  'shoulder-servo': 'Shoulder servo',
  'first-arm': 'Lower arm',
  'elbow-servo': 'Elbow servo',
  'second-arm': 'Upper arm',
  'gripper-servo': 'Gripper servo',
  gripper: 'Gripper jaws',
};
/** What each part is fitted to: it can go on once those are there (and come off once nothing needs it). */
export const ARM_PART_NEEDS: Record<ArmPart, ArmPart[]> = {
  'base-attach': [],
  'base-servo': ['base-attach'],
  'shoulder-servo': ['base-attach'],
  base: [],
  'first-arm': ['shoulder-servo'],
  'second-arm': ['first-arm'],
  'elbow-servo': ['second-arm'],
  'gripper-servo': ['second-arm'],
  gripper: ['gripper-servo'],
};
/** The assembly sheet's step for each part, and what to do. */
export const ARM_PART_STEPS: Record<ArmPart, { step: number; how: string }> = {
  'base-attach': { step: 1, how: 'The turntable holds the base and shoulder servos.' },
  'base-servo': { step: 1, how: 'Screw the base servo into the turntable with servo screws, its shaft pointing down.' },
  'shoulder-servo': { step: 1, how: 'Screw the shoulder servo into the turntable with servo screws, its shaft to the side.' },
  base: { step: 2, how: 'Screw a servo horn to the middle of the base plate; the base servo’s shaft goes into it (step 3).' },
  'first-arm': { step: 5, how: 'Screw the horns to both ends of the lower arm (step 4), then push it onto the shoulder servo.' },
  'second-arm': { step: 8, how: 'The upper arm goes onto the top of the lower arm.' },
  'elbow-servo': { step: 6, how: 'Screw the elbow servo into the upper arm with servo screws.' },
  'gripper-servo': { step: 6, how: 'Screw the gripper servo into the upper arm’s bracket for the gripper.' },
  gripper: { step: 7, how: 'Fit the arm gear on the left and the servo gear on the right, so their teeth mesh.' },
};
/** The servo that turns each joint. */
export const JOINT_SERVO: Record<'base' | 'shoulder' | 'elbow' | 'gripper', ArmPart> = { base: 'base-servo', shoulder: 'shoulder-servo', elbow: 'elbow-servo', gripper: 'gripper-servo' };

/** A servo arm joint's lead: a board pin ("9"), a PCA9685 channel ("ch0"–"ch15") or nothing (""); and its angle when the program is not driving it. */
const ArmJoint = z.object({ pin: z.string().regex(/^(A?\d{1,2}|ch(\d|1[0-5])(@[a-z0-9-]{1,40})?)?$/), angle: z.number().min(0).max(180) });
/**
 * A kit that stands on the table and is not plugged into the breadboard: the Servo Mini Arm (its four
 * servos follow the board pins the arm blocks drive) or a PCA9685 16-channel servo driver board.
 * Its centre (mm) and how far it is turned (degrees).
 */
export const FixtureSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  kind: z.enum(['servo-arm', 'pca9685', 'battery-pack', 'servo', 'block', 'custom']),
  /** A part the learner made (Part Creator): its id in the layout's `customParts`. */
  part: z.string().regex(/^[a-z0-9-]{1,40}$/).optional(),
  x: z.number().min(-1500).max(1500),
  z: z.number().min(-1500).max(1500),
  turn: z.number().min(-360).max(360),
  joints: z.object({ base: ArmJoint, shoulder: ArmJoint, elbow: ArmJoint, gripper: ArmJoint }).optional(),
  /** Servo (on its own): its plug on a PCA9685 channel ("ch3"), or "" / missing: not plugged in (jumper wires may go to its plug). */
  lead: z.string().regex(/^(ch(\d|1[0-5])(@[a-z0-9-]{1,40})?)?$/).optional(),
  /** PCA9685: its I²C address, 0x40 plus the solder jumpers A0–A5 that are closed (0x40 when missing). */
  address: z.number().int().min(0x40).max(0x7f).optional(),
  /** A bench instrument (a supply, a multimeter): its plug, power button, knobs or dial, as the learner set them. */
  instrument: InstrumentSchema.optional(),
  /** Servo (on its own): where its horn points while no program drives it, 0–180°. */
  angle: z.number().min(0).max(180).optional(),
  /** Servo arm: the parts fitted so far, in building order. Missing: the whole arm, built. */
  parts: z.array(z.enum(ARM_PARTS)).max(ARM_PARTS.length).optional(),
  /**
   * A learner's part with breadboard legs, pushed into the breadboard: the hole each leg is in, in the
   * order of its definition's `plug.pins` (one row, neighbouring columns). Missing: it stands on the table.
   */
  holes: z.array(z.string().regex(/^bb:[a-j]([1-9]|[1-5]\d|6[0-3])$/)).max(30).optional(),
  /**
   * A learner's part fastened to another one by their attachment points: it sits where its own point
   * `own` meets the other part's point `mount`, and moves with it. Missing: it stands where it was put.
   */
  attachedTo: z.object({ fixture: z.string().regex(/^[a-z0-9-]{1,40}$/), mount: z.string().regex(/^[a-z0-9-]{1,40}$/), own: z.string().regex(/^[a-z0-9-]{1,40}$/) }).optional(),
});
export type Fixture = z.infer<typeof FixtureSchema>;
export type ArmJointName = 'base' | 'shoulder' | 'elbow' | 'gripper';
/** The arm's fitted parts (all of them when it was put on the bench whole). */
export const armParts = (f: Fixture): ArmPart[] => f.parts ?? [...ARM_PARTS];
/** Can this part go on the arm now (not there yet, and what it is fitted to is)? */
export const canFitArmPart = (f: Fixture, part: ArmPart): boolean => !armParts(f).includes(part) && ARM_PART_NEEDS[part].every((p) => armParts(f).includes(p));
/** Can this part come off (nothing fitted needs it)? */
export const canRemoveArmPart = (f: Fixture, part: ArmPart): boolean => armParts(f).includes(part) && !armParts(f).some((p) => ARM_PART_NEEDS[p].includes(part));
/** The arm's joints as the "robotic arm" example wires them (base 3, shoulder 5, elbow 6, gripper 10), all at 90°. */
export const DEFAULT_ARM_JOINTS: NonNullable<Fixture['joints']> = {
  base: { pin: '3', angle: 90 },
  shoulder: { pin: '5', angle: 90 },
  elbow: { pin: '6', angle: 90 },
  gripper: { pin: '10', angle: 90 },
};
/** The arm's joints plugged into a PCA9685's channels 0–3 (base, shoulder, elbow, gripper). */
export const PCA_ARM_JOINTS: NonNullable<Fixture['joints']> = {
  base: { pin: 'ch0', angle: 90 },
  shoulder: { pin: 'ch1', angle: 90 },
  elbow: { pin: 'ch2', angle: 90 },
  gripper: { pin: 'ch3', angle: 90 },
};
/** A 4 × AA pack of alkaline cells: 6 V. */
export const BATTERY_PACK_VOLTS = 6;
/** Each kit's footprint on the table (mm, before it is turned). */
export const FIXTURE_SIZE: Record<Fixture['kind'], { w: number; d: number }> = {
  'servo-arm': { w: 210, d: 210 },
  pca9685: { w: 63, d: 26 },
  'battery-pack': { w: 62, d: 58 },
  /** A 20 mm cube for the arm to pick up. */
  block: { w: 20, d: 20 },
  servo: { w: 33, d: 13 },
  /** A learner's part: its own size (`fixtureFootprint`); this when its definition is missing. */
  custom: { w: 40, d: 40 },
};

/**
 * The pins of a kit that jumper wires go to: the PCA9685's input header (GND, OE, SCL, SDA, VCC,
 * V+) and its two-way V+ screw terminal (GND and V+, joined on the board to the header's GND and
 * V+); the battery pack's red + and black − leads.
 */
export const FIXTURE_PINS: Record<Fixture['kind'], string[]> = {
  pca9685: ['GND', 'OE', 'SCL', 'SDA', 'VCC', 'VP', 'TG', 'TV'],
  'battery-pack': ['P', 'N'],
  block: [],
  // The arm: the three sockets of each servo's plug (B base, H shoulder, E elbow, R gripper), for jumper wires while it is not on a PCA9685.
  'servo-arm': ['BG', 'BV', 'BS', 'HG', 'HV', 'HS', 'EG', 'EV', 'ES', 'RG', 'RV', 'RS'],
  // A servo on its own: the three sockets of its plug, for jumper wires while it is not on a PCA9685.
  servo: ['G', 'V', 'S'],
  // A learner's part: its own pins (`fixturePins`).
  custom: [],
};
/** The definition of a learner's part on the bench, from the project's copy of it. */
export const customPartOf = (layout: Pick<CircuitLayout, 'customParts'>, f: Fixture): CustomPart | undefined => (f.kind === 'custom' ? layout.customParts?.find((p) => p.id === f.part) : undefined);
/** A kit's pins (a learner's part: the pins it was made with). */
export const fixturePins = (layout: Pick<CircuitLayout, 'customParts'>, f: Fixture): string[] => (f.kind === 'custom' ? (customPartOf(layout, f)?.pins.map((p) => p.id) ?? []) : FIXTURE_PINS[f.kind]);
/** A kit pin's name, as the learner reads it. */
export function fixturePinName(layout: Pick<CircuitLayout, 'customParts'>, f: Fixture | undefined, pin: string): string {
  if (f?.kind === 'custom') return customPartOf(layout, f)?.pins.find((p) => p.id === pin)?.name ?? pin;
  return FIXTURE_PIN_NAMES[pin] ?? pin;
}
/** A kit's footprint on the table (mm, before it is turned). */
export function fixtureFootprint(layout: Pick<CircuitLayout, 'customParts'>, f: Fixture): { w: number; d: number } {
  const def = customPartOf(layout, f);
  return def ? footprint(def) : FIXTURE_SIZE[f.kind];
}
export const FIXTURE_PIN_NAMES: Record<string, string> = {
  GND: 'GND',
  OE: 'OE',
  SCL: 'SCL',
  SDA: 'SDA',
  VCC: 'VCC',
  VP: 'V+',
  TG: 'GND screw terminal',
  TV: 'V+ screw terminal',
  P: '+ (red lead)',
  N: '− (black lead)',
  G: 'GND (brown)',
  V: 'V+ (red)',
  S: 'signal (orange)',
  ...Object.fromEntries(
    (
      [
        ['B', 'base'],
        ['H', 'shoulder'],
        ['E', 'elbow'],
        ['R', 'gripper'],
      ] as const
    ).flatMap(([j, name]) => [
      [`${j}G`, `${name} servo GND (brown)`],
      [`${j}V`, `${name} servo V+ (red)`],
      [`${j}S`, `${name} servo signal (orange)`],
    ]),
  ),
};
/** The letter of each arm servo's plug sockets ("B" base: BG, BV, BS). */
export const ARM_PLUG_LETTER: Record<ArmJointName, string> = { base: 'B', shoulder: 'H', elbow: 'E', gripper: 'R' };
/**
 * A servo plug on a PCA9685 channel: "ch3" (on the first PCA9685 on the bench, as projects before
 * several boards had it) or "ch3@pca-2" (on that one).
 */
export function parseChannelPlug(pin: string): { channel: number; pcaId?: string } | undefined {
  const m = /^ch(\d{1,2})(?:@([a-z0-9-]{1,40}))?$/.exec(pin);
  return m ? { channel: Number(m[1]), ...(m[2] ? { pcaId: m[2] } : {}) } : undefined;
}
export const channelPlug = (channel: number, pcaId?: string): string => (pcaId ? `ch${channel}@${pcaId}` : `ch${channel}`);
/** The PCA9685 a plug is on (the first one for a plain "ch3"), if it is on the bench. */
export function plugBoard<T extends { id: string; kind: string }>(pin: string, kits: readonly T[]): T | undefined {
  const plug = parseChannelPlug(pin);
  if (!plug) return undefined;
  const boards = kits.filter((f) => f.kind === 'pca9685');
  return plug.pcaId ? boards.find((f) => f.id === plug.pcaId) : boards[0];
}
/** A servo lead: one of the arm's four servos, or a servo on its own ("servo"). */
export type LeadName = ArmJointName | 'servo';
/** Where a servo lead is plugged in ("ch3", a board pin for an arm's servo, or "" for nowhere). */
export function leadPin(f: Fixture, lead: LeadName): string {
  if (lead === 'servo') return f.lead ?? '';
  return (f.joints ?? DEFAULT_ARM_JOINTS)[lead].pin;
}
/** The kit with that lead plugged in elsewhere (or "" to unplug it). */
export function withLeadPin(f: Fixture, lead: LeadName, pin: string): Fixture {
  if (lead === 'servo') return { ...f, lead: parseChannelPlug(pin) ? pin : '' };
  const joints = { ...(f.joints ?? DEFAULT_ARM_JOINTS) };
  joints[lead] = { ...joints[lead], pin };
  return { ...f, joints };
}
/** Every servo lead of a kit: an arm's fitted servos, or a servo's one. */
export function kitLeads(f: Fixture): LeadName[] {
  if (f.kind === 'servo') return ['servo'];
  if (f.kind !== 'servo-arm') return [];
  return (['base', 'shoulder', 'elbow', 'gripper'] as const).filter((j) => armParts(f).includes(JOINT_SERVO[j]));
}
/** The connection id of a kit's pin. */
export const fixtureConn = (fixtureId: string, pin: string): string => `fx:${fixtureId}:${pin}`;
/** A kit pin's connection id, split: the kit and the pin. */
export function parseFixtureConn(id: string): { fixtureId: string; pin: string } | undefined {
  const m = /^fx:([a-z0-9-]{1,40}):([A-Za-z0-9_+-]{1,12})$/.exec(id);
  return m ? { fixtureId: m[1]!, pin: m[2]! } : undefined;
}
/** Four fresh alkaline AA cells in a holder: about 6.4 V with no load, about 0.6 Ω inside. */
export const BATTERY_PACK_OPEN_VOLTS = 6.4;
const BATTERY_PACK_OHMS = 0.6;

export const BenchNoteSchema = z.object({
  id: z.string().regex(/^note\d{1,6}$/),
  x: z.number().min(-3000).max(3000),
  z: z.number().min(-3000).max(3000),
  /** Height above the table, mm: a note on a part sits on top of it. */
  y: z.number().min(0).max(1000).optional(),
  text: z.string().min(1).max(200),
});
export const CircuitLayoutSchema = z.object({
  version: z.literal(1),
  /**
   * The bench starts empty: the learner puts the board and the breadboard on it. True when they did,
   * false when they put it away. Missing (projects from before): shown when something is plugged into it.
   */
  breadboard: z.boolean().optional(),
  board: z.boolean().optional(),
  /** Where the learner moved the board to (its centre, mm) and how far it is turned (quarter turns). Missing: its usual place. */
  boardAt: TablePoint.extend({ turn: z.number().int().min(0).max(3) }).optional(),
  /** Where the learner moved the breadboard to (offset, mm) and its turn (quarter turns). Missing: its usual place. */
  breadboardAt: TablePoint.extend({ turn: z.number().int().min(0).max(3).optional() }).optional(),
  /** Half size (400 holes, 30 columns; the default) or full size (830 holes, 63 columns). */
  breadboardSize: z.enum(['half', 'full']).optional(),
  /** A board with pins underneath (Nano, Pico, DevKitC) plugged into the breadboard: the column its first pin is in. */
  boardInBreadboard: z.object({ col: z.number().int().min(1).max(FULL_COLUMNS) }).optional(),
  parts: z.array(PlacedPartSchema).max(200),
  wires: z.array(WireSchema).max(400),
  /** Obstacles on the table for robot cars. Missing: a car with an ultrasonic sensor gets a wall 50 cm in front of it. */
  obstacles: z.array(ObstacleSchema).max(20).optional(),
  /** Kits standing on the table: the Servo Mini Arm, PCA9685 servo driver boards, and the learner's own parts. */
  fixtures: z.array(FixtureSchema).max(24).optional(),
  /**
   * The learner's own parts this project uses (Part Creator), copied in whole so the project opens on
   * any computer, with or without the learner's library.
   */
  customParts: z.array(CustomPartSchema).max(16).optional(),
  /** Notes pinned to the bench (a teacher's "GND goes here"), at a point on the table, mm. */
  notes: z.array(BenchNoteSchema).max(40).optional(),
  /**
   * The room the bench is in: how bright it is (0 dark … 1 full sun) and how wet the soil in the pot is
   * (0 … 1). Every light sensor and soil sensor on the bench reads it. Missing: each sensor's own slider.
   */
  room: z.object({ light: z.number().min(0).max(1), soil: z.number().min(0).max(1) }).optional(),
  /** Safety mode off: parts pushed past their limits burn out (see CircuitSimulator.setSafety). Missing: on. */
  safety: z.boolean().optional(),
});
export type BenchNote = z.infer<typeof BenchNoteSchema>;
export type PlacedPart = z.infer<typeof PlacedPartSchema>;
export type Wire = z.infer<typeof WireSchema>;
export type CircuitLayout = z.infer<typeof CircuitLayoutSchema>;

export const emptyLayout = (): CircuitLayout => ({ version: 1, parts: [], wires: [] });

/** Each kind: its legs (name, offset in holes from the first leg), and a learner-facing name. */
export const PART_KINDS: Record<PlaceableKind, { name: string; legs: Array<{ name: string; offset: number }> }> = {
  led: { name: 'LED', legs: [{ name: 'long leg (+)', offset: 0 }, { name: 'short leg (−)', offset: 1 }] },
  resistor: { name: 'Resistor', legs: [{ name: 'end 1', offset: 0 }, { name: 'end 2', offset: 4 }] },
  button: { name: 'Push button', legs: [{ name: 'leg 1', offset: 0 }, { name: 'leg 2', offset: 2 }] },
  switch: { name: 'Slide switch', legs: [{ name: 'middle leg', offset: 0 }, { name: 'side leg', offset: 2 }] },
  potentiometer: { name: 'Potentiometer', legs: [{ name: 'end 1', offset: 0 }, { name: 'middle (wiper)', offset: 1 }, { name: 'end 2', offset: 2 }] },
  buzzer: { name: 'Buzzer', legs: [{ name: '+ leg', offset: 0 }, { name: '− leg', offset: 3 }] },
  // The motor stands in front of the breadboard; its two wires plug into neighbouring holes.
  'dc-motor': { name: 'DC motor', legs: [{ name: 'red wire (+)', offset: 0 }, { name: 'black wire (−)', offset: 1 }] },
  // The robot car: no legs of its own. It stands behind the breadboard and carries the board.
  chassis: { name: 'Robot car chassis', legs: [] },
  // Common cathode: the long leg is second.
  'rgb-led': { name: 'RGB LED', legs: [{ name: 'red leg', offset: 0 }, { name: 'common leg (−)', offset: 1 }, { name: 'green leg', offset: 2 }, { name: 'blue leg', offset: 3 }] },
  // Its three wires end in a 3-pin plug on the breadboard (orange, red, brown).
  servo: { name: 'Servo', legs: [{ name: 'signal (orange)', offset: 0 }, { name: '+5V (red)', offset: 1 }, { name: 'GND (brown)', offset: 2 }] },
  ldr: { name: 'Light sensor (LDR)', legs: [{ name: 'leg 1', offset: 0 }, { name: 'leg 2', offset: 2 }] },
  // Modules plug into three or four neighbouring holes, in the order printed on their pins.
  // The FC-51 stands on its right-angle pins, its components towards the learner: OUT, GND, VCC from the left.
  'ir-obstacle': { name: 'IR obstacle sensor (FC-51)', legs: [{ name: 'OUT', offset: 0 }, { name: 'GND', offset: 1 }, { name: 'VCC', offset: 2 }] },
  ultrasonic: { name: 'Ultrasonic sensor (HC-SR04)', legs: [{ name: 'VCC', offset: 0 }, { name: 'TRIG', offset: 1 }, { name: 'ECHO', offset: 2 }, { name: 'GND', offset: 3 }] },
  'speed-sensor': { name: 'Slot speed sensor', legs: [{ name: 'VCC', offset: 0 }, { name: 'GND', offset: 1 }, { name: 'OUT', offset: 2 }] },
  // The battery stands on the table; its snap's leads plug into two neighbouring holes.
  battery: { name: '9 V battery', legs: [{ name: 'red lead (+)', offset: 0 }, { name: 'black lead (−)', offset: 1 }] },
  // Stands on its right-angle pins, LEDs towards the learner: G, Y, R, GND from the left, as printed.
  'traffic-light': { name: 'Traffic light module', legs: [{ name: 'G', offset: 0 }, { name: 'Y', offset: 1 }, { name: 'R', offset: 2 }, { name: 'GND', offset: 3 }] },
  // These lie on the table in front of the breadboard; jumper wires from their headers go to neighbouring holes.
  lcd: { name: 'LCD 16×2 (I²C)', legs: [{ name: 'GND', offset: 0 }, { name: 'VCC', offset: 1 }, { name: 'SDA', offset: 2 }, { name: 'SCL', offset: 3 }] },
  // The comparator board stands on its right-angle pins like the IR sensor; its probe is in a pot of soil in front.
  'soil-moisture': { name: 'Soil moisture sensor', legs: [{ name: 'VCC', offset: 0 }, { name: 'GND', offset: 1 }, { name: 'DO', offset: 2 }, { name: 'AO', offset: 3 }] },
  'water-pump': { name: 'Mini water pump', legs: [{ name: 'red wire (+)', offset: 0 }, { name: 'black wire (−)', offset: 1 }] },
  'colour-sensor': {
    name: 'Colour sensor (TCS3200)',
    legs: ['S0', 'S1', 'OE', 'GND', 'S3', 'S2', 'OUT', 'VCC'].map((name, offset) => ({ name, offset })),
  },
};
/** Default settings of the new modules (the FC-51's trimmer as it usually ships; a 20-slot encoder disc). */
export const DEFAULT_RANGE_CM = 15;
export const DEFAULT_SLOTS = 20;

export const WIRE_COLOURS = ['#e53935', '#212121', '#1e88e5', '#43a047', '#fdd835', '#fb8c00', '#8e24aa', '#f5f5f5'] as const;

/** The holes a part's legs sit in, or undefined if a leg would fall off the breadboard. A motor on a screw terminal: the terminal's two connections. */
/** The robot car's encoder pins, if it has encoders (7g). */
export function carEncoderPins(layout: CircuitLayout): string[] {
  const enc = layout.parts.find((p) => p.kind === 'chassis')?.encoders;
  return enc ? [enc.left, enc.right].filter(Boolean) : [];
}

/** The robot car's ultrasonic sensor pins, if it has one. */
export function carSonarPins(layout: CircuitLayout): string[] {
  const s = layout.parts.find((p) => p.kind === 'chassis')?.sonar;
  return s ? [s.trig, s.echo].filter(Boolean) : [];
}
/** The robot car's IR distance sensor pins (left, right), if it has them. */
export function carIrPins(layout: CircuitLayout): string[] {
  const s = layout.parts.find((p) => p.kind === 'chassis')?.irPair;
  return s ? [s.left, s.right].filter(Boolean) : [];
}
/** The simulated part id of the robot car's IR distance sensor on its `side`. */
export const carIrId = (carId: string, side: 'left' | 'right'): string => `${carId}-ir-${side}`;
/** The simulated part id of the ultrasonic sensor on the robot car `carId`. */
export const carSonarId = (carId: string): string => `${carId}-sonar`;

/** A part's turn, in degrees. */
export type PartTurn = 0 | 90 | 180 | 270;
/** The step from one leg to the next for each turn: [rows, columns]. */
const TURN_STEP: Record<PartTurn, readonly [number, number]> = {
  0: [0, 1],
  90: [1, 0],
  180: [0, -1],
  270: [-1, 0],
};
/** The next quarter turn. */
export const nextTurn = (t: PartTurn): PartTurn => (((t + 90) % 360) as PartTurn);

/**
 * Where a part's first leg goes when it is turned to `rotation` about its own middle (so a part
 * turned end for end stays in the same holes, its legs swapped).
 */
export function turnAboutMiddle(p: Pick<PlacedPart, 'kind' | 'row' | 'col' | 'rotation'>, rotation: PartTurn): { row: number; col: number } {
  const legs = PART_KINDS[p.kind].legs;
  const span = legs.length ? Math.max(...legs.map((l) => l.offset)) : 0;
  const [r0, c0] = TURN_STEP[p.rotation];
  const [r1, c1] = TURN_STEP[rotation];
  const mid = { row: p.row + (r0 * span) / 2, col: p.col + (c0 * span) / 2 };
  // Odd spans have a half-hole middle: round the same way every time, so turning round comes back.
  return { row: Math.round(mid.row - (r1 * span) / 2 + 1e-9), col: Math.round(mid.col - (c1 * span) / 2 + 1e-9) };
}

/** Columns of the layout's breadboard. */
export const columnsOf = (layout: Pick<CircuitLayout, 'breadboardSize'>): number => (layout.breadboardSize === 'full' ? FULL_COLUMNS : COLUMNS);

/** The holes a part's legs sit in (within a full-size breadboard; `canPlace` and the analysis check the layout's own size). */
export function legHoles(p: Pick<PlacedPart, 'kind' | 'row' | 'col' | 'rotation'> & { terminal?: 'A' | 'B' | undefined; inTerminal?: boolean | undefined }, cols = FULL_COLUMNS): string[] | undefined {
  if (p.kind === 'dc-motor' && p.terminal) return [`pin:M${p.terminal}1`, `pin:M${p.terminal}2`];
  if (p.kind === 'battery' && p.inTerminal) return ['pin:VIN', 'pin:GNDx90'];
  const holes: string[] = [];
  for (const leg of PART_KINDS[p.kind].legs) {
    const [dr, dc] = TURN_STEP[p.rotation];
    const row = p.row + dr * leg.offset;
    const col = p.col + dc * leg.offset;
    if (row < 0 || row > 9 || col < 1 || col > cols) return undefined;
    holes.push(`bb:${ROWS[row]}${col}`);
  }
  return holes;
}

/** Which 3D model the workbench draws for a board: a real board's model, or a generic board. */
export function benchModel(board: BoardDefinition): 'smrs' | 'malkon-one' | 'malkon-esp32' | 'pico' | 'devkitc' | CatalogueBoardModel | 'uno' | 'nano' | 'mega' | 'generic' {
  switch (board.id) {
    case 'esp32-devkit-v1':
      return 'esp32-devkit-v1';
    case 'esp8266-nodemcu':
      return 'nodemcu';
    case 'esp32-s3-supermini':
      return 's3-supermini';
    case 'xiao-esp32c3':
      return 'xiao-c3';
    case 'esp32-cam':
      return 'esp32-cam';
    case 'tariro':
      return 'smrs';
    case 'malkon-one':
      return 'malkon-one';
    case 'malkon-esp32s3':
      return 'malkon-esp32';
    case 'pico':
      return 'pico';
    case 'esp32-s3-devkitc':
      return 'devkitc';
    case 'arduino-uno':
      return 'uno';
    case 'arduino-nano':
      return 'nano';
    case 'arduino-mega':
      return 'mega';
    default:
      // No real layout yet (the Malkon ESP32-S3's header positions are not confirmed): a generic board with its pins.
      return 'generic';
  }
}

/** The pins of a board drawn as its real model (bench orientation, mm from its centre). */
export function benchPins(board: BoardDefinition): readonly BenchPin[] | undefined {
  const model = benchModel(board);
  return {
    smrs: SMRS_PINS,
    'malkon-one': MALKON_ONE_PINS,
    'malkon-esp32': MALKON_ESP32_PINS,
    pico: PICO_PINS,
    devkitc: DEVKITC_PINS,
    'esp32-devkit-v1': ESP32_DEVKIT_V1_PINS,
    nodemcu: NODEMCU_PINS,
    's3-supermini': S3_SUPERMINI_PINS,
    'xiao-c3': XIAO_C3_PINS,
    'esp32-cam': ESP32_CAM_PINS,
    uno: UNO_PINS,
    nano: NANO_PINS,
    mega: MEGA_PINS,
    generic: undefined,
  }[model];
}

/** A motor screw terminal of an onboard driver ('MA1' = A01 … 'MB2' = B02). */
export const isMotorTerminal = (pin: string): boolean => /^M[AB][12]$/.test(pin);
/** 'MA1' → 'Motor A terminal (A01)', as printed on the board. */
export const motorTerminalName = (pin: string): string => `Motor ${pin[1]} terminal (${pin[1]}0${pin[2]})`;
/** The motor terminals a board has on the workbench ('A', 'B'), if any. */
export const motorTerminals = (board: BoardDefinition): Array<'A' | 'B'> => (['A', 'B'] as const).filter((m) => benchConnectors(board).includes(`M${m}1`));

/** The simulator node of a board connection: '5V', 'GND', a terminal ('MA1') or a pin node ('D13'). */
function nodeOfBoardPin(board: BoardDefinition, pin: string): string | undefined {
  return pin === '5V' || pin === 'GND' || pin === 'VIN' || (pin === '3V3' && logicRail(board) === '3V3') || isMotorTerminal(pin) ? pin : nodeOfPinField(board, pin);
}

/** The pin a connection name is electrically: another GND pin ('GNDx2') is GND. */
export function canonicalPin(name: string): string {
  return name.replace(/x\d+$/, '');
}

/**
 * Board pins a learner can wire to, in order: digital pins, then the analog pins, then power.
 * On a board drawn as its real model these are the pins on its headers (the Malkon SMRS motor
 * driver uses D4–D7 on the board).
 */
export function boardPins(board: BoardDefinition): { digital: string[]; analog: string[]; power: string[] } {
  const real = benchPins(board);
  if (real) {
    const on = new Set(real.map((p) => p.pin));
    const gpio = board.pins.analogShared ? board.pins.analogGpio : undefined;
    return {
      digital: board.pins.digital.map(String).filter((p) => on.has(p)),
      analog: board.pins.analog.filter((p) => on.has(p) || (gpio?.[p] !== undefined && on.has(String(gpio[p])))),
      power: powerPins(board),
    };
  }
  return { digital: board.pins.digital.map(String), analog: [...board.pins.analog], power: powerPins(board) };
}
/** The supply pins: 5V and GND, and 3V3 on a 3.3 V board. */
function powerPins(board: BoardDefinition): string[] {
  return logicRail(board) === '3V3' ? ['5V', '3V3', 'GND'] : ['5V', 'GND'];
}

/** Every physical pin on the workbench, extra 5V and GND pins included ('GND2'…). */
export function benchConnectors(board: BoardDefinition): string[] {
  return benchPins(board)?.map((p) => p.id) ?? boardPinOrder(board);
}

// ───────────────────────── geometry (millimetres, y up, shared with the 3D view) ─────────────────────────

/** Breadboard hole centre on the table (x along the columns, z towards the learner). */
export function holePosition(id: string): { x: number; z: number } | undefined {
  const term = /^bb:([a-j])(\d+)$/.exec(id);
  const x = (col: number) => (col - (COLUMNS + 1) / 2) * PITCH;
  if (term) {
    const r = ROWS.indexOf(term[1]!);
    // Rows a–e above the centre gap (negative z), f–j below; the gap is 3 pitches wide.
    const z = r < 5 ? (r - 5) * PITCH - PITCH / 2 : (r - 4) * PITCH + PITCH / 2;
    return { x: x(Number(term[2])), z };
  }
  const rail = /^bb:(top|bot)([+-])(\d+)$/.exec(id);
  if (rail) {
    const top = rail[1] === 'top';
    // Outer rail is +, inner rail is −, as printed on most boards.
    const offset = rail[2] === '+' ? 9.5 : 8.5;
    return { x: x(Number(rail[3])), z: (top ? -1 : 1) * offset * PITCH };
  }
  return undefined;
}

/** Board pins sit in one header row along the edge of the board nearest the breadboard. */
export const BOARD_Z = -62;

/** Where the board is on the bench: its centre, how high it is lifted off the table, and its turn (quarter turns, anticlockwise from above). */
export interface BoardPlacement {
  x: number;
  z: number;
  lift: number;
  turn: number;
}
export const ON_TABLE: BoardPlacement = { x: 0, z: BOARD_Z, lift: 0, turn: 0 };
/**
 * The robot car chassis (millimetres): it stands behind the breadboard, its front away from the
 * learner, and its deck is this high off the table. The board sits on the deck, a little forward
 * of the centre; the left motor is Motor A and the right one Motor B, as on the Tariro robot.
 */
export const CHASSIS = { z: -105, deckHeight: 48.2, boardZ: -115 } as const;
export const ON_CHASSIS: BoardPlacement = { x: 0, z: CHASSIS.boardZ, lift: CHASSIS.deckHeight, turn: 0 };
/**
 * The 4WD car (robot-car-4wd.glb): its top plate, where the board goes, is 32.2 mm above the 2WD deck
 * (65 mm wheels, two acrylic plates on standoffs with the motors and the battery holder between them).
 */
export const CHASSIS_4WD = { topPlate: CHASSIS.deckHeight + 32.2 } as const;
export const ON_CHASSIS_4WD: BoardPlacement = { ...ON_CHASSIS, lift: CHASSIS_4WD.topPlate };
/**
 * Boards with their pins underneath, as on a real breadboard: which rows their two pin rows go in,
 * so they straddle the centre gap (rows e and f are 0.3" apart). The Nano's rows are 0.6" apart
 * (d and h), the Pico's 0.7" (d and i), the DevKitC's 0.9" (b and i: one free hole on one side,
 * as on a real breadboard).
 */
export const BREADBOARD_ROWS: Partial<Record<ReturnType<typeof benchModel>, { top: number; bottom: number }>> = {
  nano: { top: 3, bottom: 7 },
  pico: { top: 3, bottom: 8 },
  devkitc: { top: 1, bottom: 8 },
  // The catalogue ESP boards: rows 0.6" (Super Mini), 0.7" (XIAO), 0.9" (NodeMCU, ESP32-CAM) and 1.0" apart.
  // The 30-pin DevKit V1 fills the breadboard's width, leaving no free hole on one side (as a real one does).
  's3-supermini': { top: 3, bottom: 7 },
  'xiao-c3': { top: 3, bottom: 8 },
  nodemcu: { top: 1, bottom: 8 },
  'esp32-cam': { top: 1, bottom: 8 },
  'esp32-devkit-v1': { top: 1, bottom: 9 },
};

/** Can this board be plugged into the breadboard? */
export const plugsIntoBreadboard = (board: BoardDefinition): boolean => BREADBOARD_ROWS[benchModel(board)] !== undefined;

/** The board's pins in the breadboard: pin id → hole (the pins are 2.54 mm apart, a column each). */
export function boardHoles(layout: CircuitLayout, board: BoardDefinition): Map<string, string> | undefined {
  const rows = BREADBOARD_ROWS[benchModel(board)];
  const pins = benchPins(board);
  if (!layout.boardInBreadboard || !rows || !pins) return undefined;
  const minX = Math.min(...pins.map((p) => p.x));
  const out = new Map<string, string>();
  for (const p of pins) out.set(p.id, `bb:${ROWS[p.z < 0 ? rows.top : rows.bottom]}${layout.boardInBreadboard.col + Math.round((p.x - minX) / PITCH)}`);
  return out;
}

/**
 * Every hole a plugged-in board's pins fill: both rows, every column it spans (these boards have a
 * pin in each; pins with nothing wireable, such as VIN or RUN, fill their holes too).
 */
export function boardFilledHoles(layout: CircuitLayout, board: BoardDefinition): string[] {
  const rows = BREADBOARD_ROWS[benchModel(board)];
  if (!layout.boardInBreadboard || !rows) return [];
  const out: string[] = [];
  for (let i = 0; i < boardSpan(board); i++) for (const r of [rows.top, rows.bottom]) out.push(`bb:${ROWS[r]}${layout.boardInBreadboard.col + i}`);
  return out;
}

/** Columns a plugged-in board's pins take. */
export function boardSpan(board: BoardDefinition): number {
  const pins = benchPins(board) ?? [];
  const xs = pins.map((p) => p.x);
  return xs.length ? Math.round((Math.max(...xs) - Math.min(...xs)) / PITCH) + 1 : 0;
}

/** Holes a board in the breadboard at `col` would take, if none of them is used by a part or a wire (and it fits); else undefined. */
function boardFitsAt(layout: CircuitLayout, board: BoardDefinition, col: number): boolean {
  const holes = boardFilledHoles({ ...layout, boardInBreadboard: { col } }, board);
  if (!holes.length || col < 1 || col + boardSpan(board) - 1 > columnsOf(layout)) return false;
  const busy = occupiedHoles(layout);
  for (const w of layout.wires) for (const end of [w.from, w.to]) busy.add(end);
  return holes.every((h) => !busy.has(h));
}

/**
 * Where to plug the board in when it is put on the breadboard: the free columns nearest the right
 * end (as you would leave the rest of the breadboard for the circuit), or undefined if no place fits.
 */
export function freeBoardColumn(layout: CircuitLayout, board: BoardDefinition): number | undefined {
  if (!plugsIntoBreadboard(board)) return undefined;
  for (let col = columnsOf(layout) - boardSpan(board) + 1; col >= 1; col--) if (boardFitsAt(layout, board, col)) return col;
  return undefined;
}

/** The free columns whose position is nearest to where the board was dropped (bench millimetres), if any fit. */
export function nearestBoardColumn(layout: CircuitLayout, board: BoardDefinition, at: { x: number; z: number }): number | undefined {
  let best: number | undefined;
  let bestD = Infinity;
  const others = { ...layout, boardInBreadboard: undefined };
  for (let col = 1; col <= columnsOf(layout) - boardSpan(board) + 1; col++) {
    if (!boardFitsAt(others, board, col)) continue;
    const p = boardPlacement({ ...layout, boardInBreadboard: { col } }, board);
    const d = Math.hypot(p.x - at.x, p.z - at.z);
    if (d < bestD) [best, bestD] = [col, d];
  }
  return best;
}

/** Is the board on the robot car's deck (there is a car, and the board has not been taken off it)? */
export function boardOnCar(layout: CircuitLayout): boolean {
  const car = layout.parts.find((p) => p.kind === 'chassis');
  return !!car && !car.boardOff;
}

/** Where the board is for this layout: on the table, on the robot car's deck, or plugged into the breadboard. */
export function boardPlacement(layout: CircuitLayout, board?: BoardDefinition): BoardPlacement {
  const car = layout.parts.find((p) => p.kind === 'chassis');
  if (car && !car.boardOff) return car.fourWheel ? ON_CHASSIS_4WD : ON_CHASSIS;
  const holes = board ? boardHoles(layout, board) : undefined;
  if (board && holes) {
    // Its pins' middle over the middle of the holes they are in, turned with the breadboard.
    const pins = benchPins(board)!;
    const bb = breadboardPlacement(layout);
    const at = (h: string) => placeOnBreadboard(bb, holePosition(h)!.x, holePosition(h)!.z);
    const hs = [...holes.values()].map(at);
    const mid = { x: (Math.min(...hs.map((h) => h.x)) + Math.max(...hs.map((h) => h.x))) / 2, z: (Math.min(...hs.map((h) => h.z)) + Math.max(...hs.map((h) => h.z))) / 2 };
    const xs = pins.map((p) => p.x);
    const zs = pins.map((p) => p.z);
    const local = placeOnBoard({ x: 0, z: 0, lift: 0, turn: bb.turn }, (Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2);
    return { x: mid.x - local.x, z: mid.z - local.z, lift: 0, turn: bb.turn };
  }
  const at = layout.boardAt;
  return at ? { x: at.x, z: at.z, lift: 0, turn: at.turn } : ON_TABLE;
}

/** A point given relative to the board's centre, turned and moved to where the board is (the same turn the 3D view applies). */
export function placeOnBoard(place: BoardPlacement, lx: number, lz: number): { x: number; z: number } {
  const a = (place.turn * Math.PI) / 2;
  const [c, s] = [Math.round(Math.cos(a)), Math.round(Math.sin(a))];
  return { x: place.x + lx * c + lz * s, z: place.z - lx * s + lz * c };
}

/**
 * Where a board connection is on the bench (for the board where `place` puts it); `y`, when given,
 * is its height above the PCB's top (a screw terminal's wire entry).
 */
export function pinPosition(board: BoardDefinition, id: string, place: BoardPlacement = ON_TABLE): { x: number; z: number; y?: number } | undefined {
  const m = /^pin:(.+)$/.exec(id);
  if (!m) return undefined;
  const real = benchPins(board);
  if (real) {
    const p = real.find((q) => q.id === m[1]);
    return p ? { ...placeOnBoard(place, p.x, p.z), ...(p.y !== undefined ? { y: p.y } : {}) } : undefined;
  }
  const all = boardPinOrder(board);
  const i = all.indexOf(m[1]!);
  if (i < 0) return undefined;
  const gapBefore = i >= boardPins(board).digital.length ? 1 : 0;
  const gapPower = i >= boardPins(board).digital.length + boardPins(board).analog.length ? 1 : 0;
  return placeOnBoard(place, (i + (gapBefore + gapPower) * 1.5 - (all.length + 3) / 2) * PITCH, 16);
}
export function boardPinOrder(board: BoardDefinition): string[] {
  const p = boardPins(board);
  return [...p.digital, ...p.analog, ...p.power];
}
/** Where the breadboard is: moved by (x, z), turned (quarter turns about its own centre), and how many columns it has. */
export interface BreadboardPlacement {
  x: number;
  z: number;
  turn: number;
  cols: number;
}
export const BREADBOARD_HOME: BreadboardPlacement = { x: 0, z: 0, turn: 0, cols: COLUMNS };
export function breadboardPlacement(layout: CircuitLayout): BreadboardPlacement {
  const at = layout.breadboardAt;
  return { x: at?.x ?? 0, z: at?.z ?? 0, turn: at?.turn ?? 0, cols: columnsOf(layout) };
}
/** The breadboard's own centre in hole coordinates (a full-size board reaches further right). */
export const breadboardCentreX = (cols: number): number => ((cols - COLUMNS) / 2) * PITCH;

/** A point in hole coordinates (as `holePosition` gives) to the table, where the breadboard is now. */
export function placeOnBreadboard(bb: Pick<BreadboardPlacement, 'x' | 'z' | 'turn' | 'cols'>, x: number, z: number): { x: number; z: number } {
  const cx = breadboardCentreX(bb.cols);
  const a = (bb.turn * Math.PI) / 2;
  const [c, s] = [Math.round(Math.cos(a)), Math.round(Math.sin(a))];
  const [lx, lz] = [x - cx, z];
  return { x: bb.x + cx + lx * c + lz * s, z: bb.z - lx * s + lz * c };
}
/** The reverse: a point on the table to hole coordinates. */
export function fromBreadboard(bb: Pick<BreadboardPlacement, 'x' | 'z' | 'turn' | 'cols'>, x: number, z: number): { x: number; z: number } {
  const cx = breadboardCentreX(bb.cols);
  const a = (bb.turn * Math.PI) / 2;
  const [c, s] = [Math.round(Math.cos(a)), Math.round(Math.sin(a))];
  const [dx, dz] = [x - bb.x - cx, z - bb.z];
  return { x: cx + dx * c - dz * s, z: dx * s + dz * c };
}

export function connectionPosition(board: BoardDefinition, id: string, place: BoardPlacement = ON_TABLE, bb: Partial<BreadboardPlacement> & { x: number; z: number } = BREADBOARD_HOME): { x: number; z: number; y?: number } | undefined {
  if (id.startsWith('pin:')) return pinPosition(board, id, place);
  const h = holePosition(id);
  return h && placeOnBreadboard({ turn: 0, cols: COLUMNS, ...bb }, h.x, h.z);
}

/** Is anything plugged into the breadboard (a part's legs or a wire end)? Then it cannot be put away. */
export function breadboardInUse(layout: CircuitLayout): boolean {
  return layout.parts.some((p) => (legHoles(p) ?? []).some((h) => h.startsWith('bb:'))) || layout.wires.some((w) => w.from.startsWith('bb:') || w.to.startsWith('bb:')) || (layout.fixtures ?? []).some((f) => !!f.holes?.length);
}

/** Is anything connected to the board (a wire to a pin, a motor on its terminals)? Then it cannot be taken off. */
export function boardInUse(layout: CircuitLayout): boolean {
  return layout.parts.some((p) => !!p.terminal || !!p.inTerminal) || layout.wires.some((w) => w.from.startsWith('pin:') || w.to.startsWith('pin:'));
}
/** Is the breadboard on the bench? */
export const showsBreadboard = (layout: CircuitLayout): boolean => layout.breadboard ?? breadboardInUse(layout);
/** Is the board on the bench? */
export const showsBoard = (layout: CircuitLayout): boolean => layout.board ?? boardInUse(layout);

/** Every breadboard connection id (terminal holes and rails). */
export function allHoles(cols = COLUMNS): string[] {
  const out: string[] = [];
  for (let c = 1; c <= cols; c++) {
    for (const r of ROWS) out.push(`bb:${r}${c}`);
    for (const rail of RAILS) out.push(`bb:${rail}${c}`);
  }
  return out;
}

// ───────────────────────── electrical connectivity ─────────────────────────

/** The breadboard strip a hole belongs to: a column half or a whole rail. */
function stripOf(id: string): string {
  const term = /^bb:([a-j])(\d+)$/.exec(id);
  if (term) return `strip:${ROWS.indexOf(term[1]!) < 5 ? 'top' : 'bot'}:${term[2]}`;
  const rail = /^bb:((top|bot)[+-])\d+$/.exec(id);
  if (rail) return `rail:${rail[1]}`;
  return id; // a board pin is its own point
}

class UnionFind {
  private readonly parent = new Map<string, string>();
  find(x: string): string {
    let p = this.parent.get(x) ?? x;
    if (p !== x) {
      p = this.find(p);
      this.parent.set(x, p);
    }
    return p;
  }
  union(a: string, b: string): void {
    const [ra, rb] = [this.find(a), this.find(b)];
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

export interface LayoutProblem {
  /** The part or wire concerned, if any. */
  id?: string;
  message: string;
  /** Errors stop the simulation; warnings do not. */
  severity: 'error' | 'warning';
}

export interface LayoutAnalysis {
  circuit: Circuit;
  /** Simulator node of every connection point in use. */
  nodeOf: Map<string, string>;
  /** Node of any connection point, used or not (a hole is joined to its strip). Undefined if nothing is connected there. */
  nodeAt(id: string): string | undefined;
  /** How many legs and wire ends share this node (1 = the leg alone in its strip). */
  linksOn(node: string): number;
  problems: LayoutProblem[];
}

const partLabel = (p: PlacedPart, n: number) =>
  p.kind === 'led' ? `${(p.colour ?? 'red').replace(/^./, (c) => c.toUpperCase())} LED ${n}` : p.kind === 'resistor' ? `${formatOhms(p.ohms ?? 220)} resistor ${n}` : `${PART_KINDS[p.kind].name} ${n}`;

export function formatOhms(ohms: number): string {
  return ohms >= 1e6 ? `${+(ohms / 1e6).toFixed(2)} MΩ` : ohms >= 1e3 ? `${+(ohms / 1e3).toFixed(2)} kΩ` : `${+ohms.toFixed(1)} Ω`;
}

/**
 * Turn a layout into a circuit: which holes are joined (strips, rails, wires), which board pin
 * each group reaches, and so which simulator node each leg is on.
 */
export function analyseLayout(layout: CircuitLayout, board: BoardDefinition): LayoutAnalysis {
  const uf = new UnionFind();
  const problems: LayoutProblem[] = [];
  const used = new Set<string>();
  const placed: Array<{ part: PlacedPart; holes: string[] }> = [];
  const holeOwner = new Map<string, string>();

  const cols = columnsOf(layout);
  for (const part of layout.parts) {
    const holes = legHoles(part, cols);
    if (!holes) {
      problems.push({ id: part.id, message: `${PART_KINDS[part.kind].name} hangs off the edge of the breadboard.`, severity: 'error' });
      continue;
    }
    for (const h of holes) {
      const other = holeOwner.get(h);
      if (other)
        problems.push({
          id: part.id,
          message: h.startsWith('pin:') ? `Two motors are on the same motor terminal (${h.slice(5, 6)}).` : `Two parts are pushed into the same hole (${h.slice(3)}).`,
          severity: 'error',
        });
      holeOwner.set(h, part.id);
      used.add(h);
      uf.union(h, stripOf(h));
    }
    placed.push({ part, holes });
  }
  if (layout.parts.filter((p) => p.kind === 'chassis').length > 1) problems.push({ message: 'There are two robot car chassis on the bench; one is enough.', severity: 'error' });
  // A board plugged into the breadboard: each pin joins the strip it is in.
  const inBreadboard = boardHoles(layout, board);
  if (inBreadboard) {
    const offEdge = [...inBreadboard.values()].some((h) => Number(/\d+$/.exec(h)![0]) > cols);
    if (offEdge) problems.push({ message: `${board.name} hangs off the end of the breadboard. Move it along, or use the full-size breadboard.`, severity: 'error' });
    else {
      // Every hole it fills (pins with nothing wireable too): a leg cannot go in there as well.
      for (const h of boardFilledHoles(layout, board)) {
        const other = holeOwner.get(h);
        if (other) problems.push({ id: other, message: `A leg is pushed into the hole ${h.slice(3)}, where a pin of ${board.name} already is.`, severity: 'error' });
        holeOwner.set(h, 'board');
      }
      for (const [pin, h] of inBreadboard) {
        used.add(h);
        used.add(`pin:${pin}`);
        uf.union(h, stripOf(h));
        uf.union(`pin:${pin}`, h);
      }
    }
  }
  // A learner's part pushed into the breadboard: each leg in its hole, joined to that hole's strip.
  for (const f of layout.fixtures ?? []) {
    if (f.kind !== 'custom' || !f.holes?.length) continue;
    const def = customPartOf(layout, f);
    const legs = def?.plug?.pins ?? [];
    if (!def || legs.length !== f.holes.length) {
      problems.push({ id: f.id, message: `${def?.name ?? 'A part'} is in the breadboard with ${f.holes.length} legs, but it has ${legs.length} now. Unplug it and push it in again.`, severity: 'warning' });
      continue;
    }
    for (const [i, h] of f.holes.entries()) {
      if (Number(h.slice(4)) > cols) {
        problems.push({ id: f.id, message: `${def.name} hangs off the edge of the breadboard.`, severity: 'error' });
        break;
      }
      const other = holeOwner.get(h);
      if (other) problems.push({ id: f.id, message: `Two parts are pushed into the same hole (${h.slice(3)}).`, severity: 'error' });
      holeOwner.set(h, f.id);
      const pin = fixtureConn(f.id, legs[i]!);
      used.add(h);
      used.add(pin);
      uf.union(h, stripOf(h));
      uf.union(pin, h);
    }
  }
  const validPins = new Set(benchConnectors(board).map((p) => `pin:${p}`));
  for (const w of layout.wires) {
    for (const end of [w.from, w.to]) {
      if (end.startsWith('pin:') && !validPins.has(end)) problems.push({ id: w.id, message: `${board.name} has no pin ${end.slice(4)}.`, severity: 'error' });
      used.add(end);
      uf.union(end, stripOf(end));
    }
    // A loose wire (a practice fault) sits in its holes but joins nothing.
    if (w.fault !== 'loose') uf.union(w.from, w.to);
  }

  // Kits on the table: each pin is a point wires go to; on the PCA9685 the header's GND and V+ are
  // the same copper as its screw terminal's. A wire to a kit that is not on the bench joins nothing.
  const kitIds = new Set((layout.fixtures ?? []).map((f) => f.id));
  for (const f of layout.fixtures ?? []) {
    for (const pin of fixturePins(layout, f)) used.add(fixtureConn(f.id, pin));
    if (f.kind === 'pca9685') {
      uf.union(fixtureConn(f.id, 'GND'), fixtureConn(f.id, 'TG'));
      uf.union(fixtureConn(f.id, 'VP'), fixtureConn(f.id, 'TV'));
    }
  }
  for (const w of layout.wires)
    for (const end of [w.from, w.to]) {
      const kit = parseFixtureConn(end);
      if (kit && !kitIds.has(kit.fixtureId)) problems.push({ id: w.id, message: 'A wire goes to a kit that is no longer on the bench. Remove it.', severity: 'warning' });
    }
  // Name each group after the board pin it reaches. Two different pins in one group is a short.
  const groupNode = new Map<string, string>();
  const groupPins = new Map<string, string[]>();
  for (const id of used) if (id.startsWith('pin:')) groupPins.set(uf.find(id), [...(groupPins.get(uf.find(id)) ?? []), canonicalPin(id.slice(4))]);
  for (const [root, pins] of groupPins) {
    const unique = [...new Set(pins)];
    const nodes = unique.map((p) => nodeOfBoardPin(board, p)!);
    const supplies = ['5V', '3V3', 'GND'].filter((s) => nodes.includes(s));
    if (supplies.length > 1) problems.push({ message: `Short circuit: ${supplies[0]} is wired straight to ${supplies[1]}. Remove that wire before running.`, severity: 'error' });
    else if (unique.length > 1)
      problems.push({ message: `Pins ${unique.join(' and ')} are wired together. If the program drives them differently, the pins fight each other.`, severity: 'warning' });
    groupNode.set(root, nodes.includes('GND') ? 'GND' : nodes.includes('5V') ? '5V' : nodes.includes('3V3') ? '3V3' : nodes[0]!);
  }
  const nodeOf = new Map<string, string>();
  for (const id of used) {
    const root = uf.find(id);
    nodeOf.set(id, groupNode.get(root) ?? `net:${root}`);
  }

  const counts: Record<string, number> = {};
  const parts: Part[] = [];
  for (const { part, holes } of placed) {
    counts[part.kind] = (counts[part.kind] ?? 0) + 1;
    const label = partLabel(part, counts[part.kind]!);
    const n = holes.map((h) => nodeOf.get(h)!);
    if (n.length >= 2 && new Set(n).size === 1)
      problems.push({ id: part.id, message: `${label}: all its legs are in one connected strip, so it is shorted out. Turn it to cross different columns.`, severity: 'warning' });
    switch (part.kind) {
      case 'led':
        parts.push({ ...(part.fault ? { fault: part.fault } : {}), kind: 'led', id: part.id, label, anode: n[0]!, cathode: n[1]!, colour: (part.colour ?? 'red') as LedColour });
        break;
      case 'resistor':
        parts.push({ ...(part.fault ? { fault: part.fault } : {}), kind: 'resistor', id: part.id, label, a: n[0]!, b: n[1]!, ohms: part.ohms ?? 220 });
        break;
      case 'button':
        parts.push({ ...(part.fault ? { fault: part.fault } : {}), kind: 'button', id: part.id, label, a: n[0]!, b: n[1]! });
        break;
      case 'switch':
        parts.push({ ...(part.fault ? { fault: part.fault } : {}), kind: 'switch', id: part.id, label, a: n[0]!, b: n[1]! });
        break;
      case 'potentiometer':
        parts.push({ ...(part.fault ? { fault: part.fault } : {}), kind: 'potentiometer', id: part.id, label, high: n[2]!, wiper: n[1]!, low: n[0]!, ohms: part.ohms ?? 10_000 });
        break;
      case 'buzzer':
        parts.push({ ...(part.fault ? { fault: part.fault } : {}), kind: 'buzzer', id: part.id, label, pos: n[0]!, neg: n[1]! });
        break;
      case 'dc-motor':
        parts.push({ ...(part.fault ? { fault: part.fault } : {}), kind: 'dc-motor', id: part.id, label, pos: n[0]!, neg: n[1]! });
        break;
      case 'rgb-led':
        parts.push({ ...(part.fault ? { fault: part.fault } : {}), kind: 'rgb-led', id: part.id, label, r: n[0]!, cathode: n[1]!, g: n[2]!, b: n[3]! });
        break;
      case 'servo':
        parts.push({ ...(part.fault ? { fault: part.fault } : {}), kind: 'servo', id: part.id, label, signal: n[0]!, pos: n[1]!, neg: n[2]! });
        break;
      case 'ldr':
        parts.push({ ...(part.fault ? { fault: part.fault } : {}), kind: 'ldr', id: part.id, label, a: n[0]!, b: n[1]! });
        break;
      case 'ir-obstacle':
        parts.push({ ...(part.fault ? { fault: part.fault } : {}), kind: 'ir-obstacle', id: part.id, label, out: n[0]!, gnd: n[1]!, vcc: n[2]!, rangeCm: part.rangeCm ?? DEFAULT_RANGE_CM });
        break;
      case 'ultrasonic':
        parts.push({ ...(part.fault ? { fault: part.fault } : {}), kind: 'ultrasonic', id: part.id, label, vcc: n[0]!, trig: n[1]!, echo: n[2]!, gnd: n[3]! });
        break;
      case 'speed-sensor':
        parts.push({ ...(part.fault ? { fault: part.fault } : {}), kind: 'speed-sensor', id: part.id, label, vcc: n[0]!, gnd: n[1]!, out: n[2]!, slots: part.slots ?? DEFAULT_SLOTS });
        break;
      case 'battery':
        parts.push({ ...(part.fault ? { fault: part.fault } : {}), kind: 'battery', id: part.id, label, pos: n[0]!, neg: n[1]! });
        break;
      case 'traffic-light':
        parts.push({ ...(part.fault ? { fault: part.fault } : {}), kind: 'traffic-light', id: part.id, label, g: n[0]!, y: n[1]!, r: n[2]!, gnd: n[3]! });
        break;
      case 'lcd':
        parts.push({ ...(part.fault ? { fault: part.fault } : {}), kind: 'lcd', id: part.id, label, gnd: n[0]!, vcc: n[1]!, sda: n[2]!, scl: n[3]! });
        break;
      case 'soil-moisture':
        parts.push({ ...(part.fault ? { fault: part.fault } : {}), kind: 'soil-moisture', id: part.id, label, vcc: n[0]!, gnd: n[1]!, dout: n[2]!, aout: n[3]! });
        break;
      case 'water-pump':
        parts.push({ ...(part.fault ? { fault: part.fault } : {}), kind: 'water-pump', id: part.id, label, pos: n[0]!, neg: n[1]! });
        break;
      case 'colour-sensor':
        parts.push({ ...(part.fault ? { fault: part.fault } : {}), kind: 'colour-sensor', id: part.id, label, s0: n[0]!, s1: n[1]!, oe: n[2]!, gnd: n[3]!, s3: n[4]!, s2: n[5]!, out: n[6]!, vcc: n[7]! });
        break;
    }
  }
  // The ultrasonic sensor on the robot car's bumper: wired inside the car to 5V, GND and its two pins.
  const car = layout.parts.find((p) => p.kind === 'chassis');
  if (car?.sonar?.trig && car.sonar.echo) {
    const trig = nodeOfPinField(board, car.sonar.trig);
    const echo = nodeOfPinField(board, car.sonar.echo);
    if (trig && echo)
      parts.push({
        kind: 'ultrasonic',
        id: carSonarId(car.id),
        label: 'Ultrasonic sensor on the car',
        vcc: '5V',
        trig,
        echo,
        gnd: 'GND',
      });
  }
  // The IR distance sensors on the car's bumper: an analog output between GND and 5V (a divider whose
  // position the workbench sets from how far the wall is), wired inside the car.
  for (const side of ['left', 'right'] as const) {
    const pin = car?.irPair?.[side];
    const node = pin ? nodeOfPinField(board, pin) : undefined;
    if (car && node)
      parts.push({ kind: 'potentiometer', id: carIrId(car.id, side), label: `IR distance sensor (${side}) on the car`, high: '5V', wiper: node, low: 'GND', ohms: 10000 });
  }
  // Kits on the table, on the nets their pins are wired into (a pin wired to nothing is its own net).
  const kitNode = (id: string) => nodeOf.get(id) ?? id;
  const pcas = (layout.fixtures ?? []).filter((f) => f.kind === 'pca9685');
  const byAddress = new Map<number, number>();
  for (const f of pcas) byAddress.set(f.address ?? 0x40, (byAddress.get(f.address ?? 0x40) ?? 0) + 1);
  for (const [address, n] of byAddress)
    if (n > 1) problems.push({ message: `${n} PCA9685 boards answer at I²C address 0x${address.toString(16)}: they would fight. Close a different address jumper (A0–A5) on each.`, severity: 'warning' });
  for (const f of pcas)
    parts.push({
      kind: 'pca9685',
      id: f.id,
      label: pcas.length > 1 ? `PCA9685 at 0x${(f.address ?? 0x40).toString(16)}` : 'PCA9685 servo driver',
      address: f.address ?? 0x40,
      vcc: kitNode(fixtureConn(f.id, 'VCC')),
      gnd: kitNode(fixtureConn(f.id, 'GND')),
      sda: kitNode(fixtureConn(f.id, 'SDA')),
      scl: kitNode(fixtureConn(f.id, 'SCL')),
      vplus: kitNode(fixtureConn(f.id, 'VP')),
    });
  for (const f of layout.fixtures ?? [])
    if (f.kind === 'battery-pack')
      parts.push({ kind: 'battery', id: f.id, label: 'Battery pack (4 × AA)', pos: kitNode(fixtureConn(f.id, 'P')), neg: kitNode(fixtureConn(f.id, 'N')), volts: BATTERY_PACK_OPEN_VOLTS, ohms: BATTERY_PACK_OHMS });
  // Servos on their own: their plug on a PCA9685 channel (power from its V+), or jumper wires to their plug's sockets.
  for (const f of layout.fixtures ?? []) {
    if (f.kind !== 'servo') continue;
    const plug = parseChannelPlug(f.lead ?? '');
    const pca = plug ? plugBoard(f.lead ?? '', pcas) : undefined;
    parts.push({
      kind: 'servo',
      id: f.id,
      label: pca ? `Servo (PCA9685 channel ${plug!.channel})` : 'Servo',
      signal: pca ? pcaChannel(pca.id, plug!.channel) : kitNode(fixtureConn(f.id, 'S')),
      pos: pca ? kitNode(fixtureConn(pca.id, 'VP')) : kitNode(fixtureConn(f.id, 'V')),
      neg: pca ? kitNode(fixtureConn(pca.id, 'GND')) : kitNode(fixtureConn(f.id, 'G')),
    });
  }
  // The learner's own parts: each behaves as the simulator's part its behaviour names, on its own pins' nets.
  const customCounts = new Map<string, number>();
  for (const f of layout.fixtures ?? []) {
    if (f.kind !== 'custom') continue;
    const def = customPartOf(layout, f);
    if (!def) {
      problems.push({ id: f.id, message: 'A part on the bench was made in the Part Creator, but this project does not have it any more. Remove it, or insert it again from your library.', severity: 'warning' });
      continue;
    }
    const n = (customCounts.get(def.id) ?? 0) + 1;
    customCounts.set(def.id, n);
    parts.push(...customCircuitParts(def, f.id, n > 1 ? `${def.name} ${n}` : def.name, (pin) => kitNode(fixtureConn(f.id, pin)), f.instrument));
  }
  // The servo arms: each servo's lead in a board pin or a channel of the first PCA9685 (its power then from V+).
  for (const f of layout.fixtures ?? []) {
    if (f.kind !== 'servo-arm') continue;
    const fitted = armParts(f);
    for (const [joint, j] of Object.entries(f.joints ?? DEFAULT_ARM_JOINTS)) {
      // A servo not fitted yet has nothing to turn, and no lead plugged in.
      if (!fitted.includes(JOINT_SERVO[joint as ArmJointName])) continue;
      const plug = parseChannelPlug(j.pin);
      const onBoard = plug ? plugBoard(j.pin, pcas) : undefined;
      const ch = plug && onBoard ? [j.pin, String(plug.channel)] : null;
      const socket = (s: string) => kitNode(fixtureConn(f.id, `${ARM_PLUG_LETTER[joint as ArmJointName]}${s}`));
      // On a PCA9685 channel; on a board pin (projects from before plugs); or through jumper wires to its plug's sockets.
      const signal = plug ? (onBoard ? pcaChannel(onBoard.id, plug.channel) : undefined) : j.pin ? (showsBoard(layout) ? nodeOfPinField(board, j.pin) : undefined) : socket('S');
      if (!signal) continue;
      parts.push({
        kind: 'servo',
        id: `${f.id}:${joint}`,
        label: `Arm ${joint} servo${ch ? ` (PCA9685 channel ${ch[1]})` : j.pin ? ` (pin ${j.pin})` : ''}`,
        signal,
        // On a PCA9685 channel its red and brown wires are on the board's V+ and GND rows.
        pos: ch ? kitNode(fixtureConn(onBoard!.id, 'VP')) : j.pin ? '5V' : socket('V'),
        neg: ch ? kitNode(fixtureConn(onBoard!.id, 'GND')) : j.pin ? 'GND' : socket('G'),
      });
    }
  }
  // The board's motor driver, for each motor terminal in use: direction and speed come from its pins.
  const driver = board.onboard?.find((o) => o.kind === 'dual-motor-driver')?.pins;
  if (driver)
    for (const m of ['A', 'B'] as const) {
      if (![...used].some((u) => u === `pin:M${m}1` || u === `pin:M${m}2`) || driver[`IN${m}`] === undefined || driver[`EN${m}`] === undefined) continue;
      parts.push({
        kind: 'h-bridge',
        id: `driver-${m.toLowerCase()}`,
        label: `Motor driver ${m} (pins ${driver[`IN${m}`]} and ${driver[`EN${m}`]})`,
        direction: `D${driver[`IN${m}`]}`,
        speed: `D${driver[`EN${m}`]}`,
        out1: nodeOf.get(`pin:M${m}1`) ?? `M${m}1`,
        out2: nodeOf.get(`pin:M${m}2`) ?? `M${m}2`,
      });
    }
  const nodeAt = (id: string): string | undefined => {
    if (nodeOf.has(id)) return nodeOf.get(id);
    if (id.startsWith('pin:')) {
      // A board pin is its own node even with nothing plugged in.
      return nodeOfBoardPin(board, canonicalPin(id.slice(4)));
    }
    const root = uf.find(stripOf(id));
    return groupNode.get(root) ?? ([...used].some((u) => uf.find(u) === root) ? `net:${root}` : undefined);
  };
  const links = new Map<string, number>();
  for (const node of nodeOf.values()) links.set(node, (links.get(node) ?? 0) + 1);
  return { circuit: { parts }, nodeOf, nodeAt, linksOn: (node) => links.get(node) ?? 0, problems };
}

// ───────────────────────── editing helpers ─────────────────────────

export function occupiedHoles(layout: CircuitLayout, except?: string): Set<string> {
  const out = new Set<string>();
  for (const p of layout.parts) if (p.id !== except) for (const h of legHoles(p) ?? []) out.add(h);
  // A learner's part pushed into the breadboard by its legs.
  for (const f of layout.fixtures ?? []) if (f.id !== except) for (const h of f.holes ?? []) out.add(h);
  return out;
}

/**
 * The holes a learner's part's legs go into with its first leg in `first` (the rest along the row), or
 * undefined when a leg would hang off the breadboard.
 */
export function plugHoles(def: Pick<CustomPart, 'plug'>, first: string, cols: number): string[] | undefined {
  const m = /^bb:([a-j])(\d+)$/.exec(first);
  const n = def.plug?.pins.length ?? 0;
  if (!m || !n) return undefined;
  const col = Number(m[2]);
  // Across the centre channel: the first half in row e from `first`'s column, the rest back along row f.
  if (def.plug?.straddle) {
    const half = n / 2;
    if (n % 2 || col < 1 || col + half - 1 > cols) return undefined;
    return Array.from({ length: n }, (_, i) => (i < half ? `bb:e${col + i}` : `bb:f${col + (n - 1 - i)}`));
  }
  if (col < 1 || col + n - 1 > cols) return undefined;
  return Array.from({ length: n }, (_, i) => `bb:${m[1]}${col + i}`);
}

/**
 * A free place for a learner's part's legs on the breadboard, as a new part is put in: the first row
 * (from the edges inwards) and column (from the left) where every leg has an empty hole, with an empty
 * column either side so it does not stand against its neighbour. Undefined when none is free.
 */
export function freePlugHoles(layout: CircuitLayout, def: Pick<CustomPart, 'plug'>, board: BoardDefinition): string[] | undefined {
  if (!def.plug) return undefined;
  const cols = columnsOf(layout);
  const busy = occupiedHoles(layout);
  for (const w of layout.wires) for (const end of [w.from, w.to]) busy.add(end);
  for (const h of boardFilledHoles(layout, board)) busy.add(h);
  const rows = def.plug.straddle ? ['e'] : ['a', 'j', 'b', 'i', 'c', 'h', 'd', 'g', 'e', 'f'];
  for (const row of rows)
    for (let col = 1; col <= cols; col++) {
      const holes = plugHoles(def, `bb:${row}${col}`, cols);
      if (!holes) break;
      const around = holes.flatMap((h) => {
        const c = Number(h.slice(4));
        return [`bb:${h[3]}${c - 1}`, `bb:${h[3]}${c + 1}`];
      });
      if (!holes.some((h) => busy.has(h)) && !around.some((h) => busy.has(h))) return holes;
    }
  return undefined;
}

/**
 * Where the learner's parts fasten to the robot car (in the car's own frame, mm: its centre on the
 * table, the front towards −z, the deck's top at CHASSIS.deckHeight), as a part's attachment points.
 */
export const CAR_MOUNTS: ReadonlyArray<{ id: string; name: string; position: [number, number, number]; normal: [number, number, number] }> = [
  { id: 'deck-front', name: 'Deck, front', position: [0, CHASSIS.deckHeight, -55], normal: [0, 1, 0] },
  { id: 'deck-rear', name: 'Deck, back', position: [0, CHASSIS.deckHeight, 60], normal: [0, 1, 0] },
  { id: 'bumper', name: 'Front bumper', position: [0, 30, -100], normal: [0, 0, -1] },
  { id: 'left', name: 'Left side', position: [-72, 38, 20], normal: [-1, 0, 0] },
  { id: 'right', name: 'Right side', position: [72, 38, 20], normal: [1, 0, 0] },
];

/** Can a part go here without hanging off the board or sharing a hole? */
export function canPlace(layout: CircuitLayout, p: Pick<PlacedPart, 'kind' | 'row' | 'col' | 'rotation'>, except?: string): boolean {
  const holes = legHoles(p, columnsOf(layout));
  if (!holes) return false;
  const busy = occupiedHoles(layout, except);
  return holes.every((h) => !busy.has(h));
}

/** The first free place for a new part, scanning row a, then e, f, j, then the rest, left to right. */
export function firstFreeSpot(layout: CircuitLayout, kind: PlaceableKind): Pick<PlacedPart, 'row' | 'col' | 'rotation'> | undefined {
  for (const row of [0, 4, 5, 9, 1, 2, 3, 6, 7, 8])
    for (let col = 1; col <= columnsOf(layout); col++) {
      const spot = { row, col, rotation: 0 as const };
      // Never share a column strip with a part already there: that would join them by accident.
      if (canPlace(layout, { kind, ...spot }) && !occupiedStripsTouch(layout, kind, spot)) return spot;
    }
  return undefined;
}

/** True if a part at `spot` would share a column strip with a part already there. */
function occupiedStripsTouch(layout: CircuitLayout, kind: PlaceableKind, spot: Pick<PlacedPart, 'row' | 'col' | 'rotation'>): boolean {
  const mine = new Set((legHoles({ kind, ...spot }) ?? []).map(stripOf));
  for (const h of occupiedHoles(layout)) if (mine.has(stripOf(h))) return true;
  return false;
}

/** A free hole in the same connected strip as `hole` (to plug a wire end into). */
export function freeHoleInStrip(layout: CircuitLayout, hole: string): string | undefined {
  const busy = occupiedHoles(layout);
  for (const w of layout.wires) busy.add(w.from).add(w.to);
  const strip = stripOf(hole);
  return allHoles(columnsOf(layout)).find((h) => stripOf(h) === strip && !busy.has(h));
}

/** The nearest breadboard connection to a point on the table, within `maxMm`. */
export function nearestHole(x: number, z: number, maxMm = PITCH * 0.75, cols = COLUMNS): string | undefined {
  let best: string | undefined;
  let bestD = maxMm;
  for (const id of allHoles(cols)) {
    const p = holePosition(id)!;
    const d = Math.hypot(p.x - x, p.z - z);
    if (d < bestD) {
      bestD = d;
      best = id;
    }
  }
  return best;
}

/** Terminal hole → [row index, column]. */
export function parseHole(id: string): { row: number; col: number } | undefined {
  const m = /^bb:([a-j])(\d+)$/.exec(id);
  return m ? { row: ROWS.indexOf(m[1]!), col: Number(m[2]) } : undefined;
}

// ───────────────────────── from blocks to a breadboard ─────────────────────────

export interface BuiltLayout {
  layout: CircuitLayout;
  /** Parts the workbench cannot hold yet (modules, motors). */
  skipped: string[];
}

/**
 * Lay out a circuit worked out from the blocks (see `deriveCircuit`) on the breadboard, with
 * the wires to the board, so a learner can move from the auto circuit to building it by hand.
 */
export function layoutFromCircuit(circuit: Circuit, board: BoardDefinition): BuiltLayout {
  const layout = emptyLayout();
  const skipped: string[] = [];
  const kitParts: Part[] = [];
  let col = 1;
  let n = 0;
  const id = (k: string) => `${k}-${++n}`;
  // A board with its pins underneath goes into the breadboard, as on a real bench: a full-size one,
  // the board at the right end and the circuit to its left.
  const plugged = plugsIntoBreadboard(board);
  if (plugged) {
    layout.breadboardSize = 'full';
    layout.boardInBreadboard = { col: FULL_COLUMNS - boardSpan(board) + 1 };
  }
  const lastCol = plugged ? FULL_COLUMNS - boardSpan(board) - 1 : COLUMNS;
  const pinOf = (node: string) => {
    if (node === '5V' || node === 'GND' || node === '3V3') return node;
    const d = Number(node.slice(1));
    const base = Math.max(...board.pins.digital) + 1;
    return d >= base ? `A${d - base}` : String(d);
  };
  const wire = (from: string, to: string, colour: string) => layout.wires.push({ id: id('w'), from, to, colour });
  let gndRail = false;
  let vccRail = false;
  const toGnd = (hole: string) => {
    if (!gndRail) {
      wire('pin:GND', 'bb:top-30', WIRE_COLOURS[1]);
      gndRail = true;
    }
    wire(hole, `bb:top-${parseHole(hole)!.col}`, WIRE_COLOURS[1]);
  };
  const toVcc = (hole: string) => {
    if (!vccRail) {
      // Buttons and sensors take the board's logic supply: 3V3 on a 3.3 V board.
      wire(`pin:${logicRail(board)}`, 'bb:top+29', WIRE_COLOURS[0]);
      vccRail = true;
    }
    wire(hole, `bb:top+${parseHole(hole)!.col}`, WIRE_COLOURS[0]);
  };
  const fits = (width: number) => col + width - 1 <= lastCol;
  const onBoard = new Set(boardPinOrder(board));
  /** A part on a pin this board has no header pin for cannot be wired on the bench. */
  const offBoard = (...nodes: string[]) => nodes.some((nd) => !onBoard.has(pinOf(nd)));
  // The resistor that belongs to an LED is placed with it.
  const resistorFor = new Map(circuit.parts.filter((p): p is Extract<Part, { kind: 'resistor' }> => p.kind === 'resistor').map((r) => [r.b, r]));

  for (const p of circuit.parts) {
    if (p.kind === 'resistor') continue;
    if (p.kind === 'led') {
      const r = resistorFor.get(p.anode);
      if (!fits(7) || offBoard(r?.a ?? p.anode)) {
        skipped.push(p.label);
        continue;
      }
      // pin → a{c}; resistor from b{c} to b{c+4}; the LED's long leg in the resistor's far strip.
      wire(`pin:${pinOf(r?.a ?? p.anode)}`, `bb:a${col}`, WIRE_COLOURS[(n % 4) + 2]!);
      if (r) layout.parts.push({ id: id('resistor'), kind: 'resistor', row: 1, col, rotation: 0, ohms: r.ohms });
      const ledCol = r ? col + 4 : col;
      layout.parts.push({ id: id('led'), kind: 'led', row: 2, col: ledCol, rotation: 0, colour: p.colour });
      toGnd(`bb:d${ledCol + 1}`);
      col = ledCol + 3;
    } else if (p.kind === 'button' || p.kind === 'switch') {
      const signal = p.a === '5V' || p.a === '3V3' || p.a === 'GND' ? p.b : p.a;
      if (!fits(4) || offBoard(signal)) {
        skipped.push(p.label);
        continue;
      }
      layout.parts.push({ id: id(p.kind), kind: p.kind, row: 2, col, rotation: 0 });
      const other = signal === p.a ? p.b : p.a;
      wire(`pin:${pinOf(signal)}`, `bb:a${col}`, WIRE_COLOURS[2]!);
      if (other === 'GND') toGnd(`bb:d${col + 2}`);
      else toVcc(`bb:d${col + 2}`);
      col += 4;
    } else if (p.kind === 'potentiometer') {
      if (!fits(4) || offBoard(p.wiper)) {
        skipped.push(p.label);
        continue;
      }
      layout.parts.push({ id: id('potentiometer'), kind: 'potentiometer', row: 2, col, rotation: 0, ohms: p.ohms });
      toGnd(`bb:d${col}`);
      wire(`pin:${pinOf(p.wiper)}`, `bb:a${col + 1}`, WIRE_COLOURS[4]!);
      toVcc(`bb:d${col + 2}`);
      col += 4;
    } else if (p.kind === 'buzzer') {
      if (!fits(5) || offBoard(p.pos)) {
        skipped.push(p.label);
        continue;
      }
      layout.parts.push({ id: id('buzzer'), kind: 'buzzer', row: 2, col, rotation: 0 });
      wire(`pin:${pinOf(p.pos)}`, `bb:a${col}`, WIRE_COLOURS[5]!);
      toGnd(`bb:d${col + 3}`);
      col += 5;
    } else if (p.kind === 'motor' && /^motor:[AB]$/.test(p.id) && benchConnectors(board).includes(`M${p.id.slice(6)}1`)) {
      // A motor the board's own driver runs (Motor A or B): straight into that screw terminal.
      layout.parts.push({ id: id('dc-motor'), kind: 'dc-motor', row: 0, col: 1, rotation: 0, terminal: p.id.slice(6) as 'A' | 'B' });
    } else if (p.kind === 'servo' || p.kind === 'pca9685' || (p.kind === 'battery' && p.id.endsWith(':battery'))) {
      kitParts.push(p); // laid out below, as kits on the table
    } else skipped.push(p.label);
  }
  // Servos, the Servo Mini Arm and the PCA9685 with its battery pack, as kits on the table, wired as
  // a learner would: jumper wires to the board, servo plugs on their channels or jumpered to pins.
  const fixtures: Fixture[] = [];
  const kitWire = (from: string, to: string, colour: string) => layout.wires.push({ id: id('w'), from, to, colour });
  const rail = logicRail(board) === '3V3' ? '3V3' : '5V';
  // One PCA9685 (with its address jumpers set) and battery pack for each address the blocks use.
  const pcaParts = kitParts.filter((p): p is Extract<Part, { kind: 'pca9685' }> => p.kind === 'pca9685');
  const boardOfPart = new Map<string, string>();
  pcaParts.forEach((p, i) => {
    const [board1, pack] = [`pca-${i + 1}`, `bat-${i + 1}`];
    boardOfPart.set(p.id, board1);
    fixtures.push({ id: board1, kind: 'pca9685', x: 150 + i * 90, z: 130, turn: 0, ...((p.address ?? 0x40) !== 0x40 ? { address: p.address } : {}) }, { id: pack, kind: 'battery-pack', x: 150 + i * 90, z: 230, turn: 0 });
    kitWire(`fx:${board1}:GND`, 'pin:GND', '#212121');
    kitWire(`fx:${board1}:VCC`, `pin:${rail}`, '#e53935');
    kitWire(`fx:${board1}:SDA`, `pin:${pinOf(p.sda)}`, '#1e88e5');
    kitWire(`fx:${board1}:SCL`, `pin:${pinOf(p.scl)}`, '#fdd835');
    kitWire(`fx:${pack}:P`, `fx:${board1}:TV`, '#e53935');
    kitWire(`fx:${pack}:N`, `fx:${board1}:TG`, '#212121');
  });
  const pca = pcaParts[0];
  /** A servo signal from a PCA9685 channel ("pca:ch3"): the plug for it on the bench ("ch3", or "ch3@pca-2"). */
  const channelOf = (signal: string): string | undefined => {
    const m = /^(.+):ch(\d+)$/.exec(signal);
    const board1 = m && boardOfPart.get(m[1]!);
    return m && board1 ? channelPlug(Number(m[2]), pcaParts.length > 1 ? board1 : undefined) : undefined;
  };
  const ARM_JOINT_OF: Record<string, ArmJointName> = { '0': 'base', '1': 'shoulder', '2': 'elbow', '4': 'gripper' };
  const servos = kitParts.filter((p): p is Extract<Part, { kind: 'servo' }> => p.kind === 'servo');
  const armServos = servos.filter((p) => p.id.startsWith('arm:'));
  if (armServos.length) {
    const joints: NonNullable<Fixture['joints']> = { base: { pin: '', angle: 90 }, shoulder: { pin: '', angle: 90 }, elbow: { pin: '', angle: 90 }, gripper: { pin: '', angle: 90 } };
    for (const p of armServos) {
      const joint = ARM_JOINT_OF[p.id.slice(4)];
      if (!joint) {
        skipped.push(`${p.label} (the Servo Mini Arm has no wrist servo)`);
        continue;
      }
      const ch = channelOf(p.signal);
      if (ch !== undefined) joints[joint] = { pin: ch, angle: 90 };
      else {
        const l = ARM_PLUG_LETTER[joint];
        kitWire(`fx:arm-1:${l}G`, 'pin:GND', '#6d4c41');
        kitWire(`fx:arm-1:${l}V`, `pin:${pinOf(p.pos)}`, '#e53935');
        kitWire(`fx:arm-1:${l}S`, `pin:${pinOf(p.signal)}`, '#fb8c00');
      }
    }
    fixtures.push({ id: 'arm-1', kind: 'servo-arm', x: 260, z: -40, turn: 0, joints });
  }
  servos
    .filter((p) => !p.id.startsWith('arm:'))
    .forEach((p, i) => {
      const kit = `servo-${i + 1}`;
      const ch = channelOf(p.signal);
      fixtures.push({ id: kit, kind: 'servo', x: 40 + i * 45, z: pca ? 120 : 110, turn: 0, lead: ch ?? '', angle: 90 });
      if (ch === undefined) {
        kitWire(`fx:${kit}:G`, 'pin:GND', '#6d4c41');
        kitWire(`fx:${kit}:V`, `pin:${pinOf(p.pos)}`, '#e53935');
        kitWire(`fx:${kit}:S`, `pin:${pinOf(p.signal)}`, '#fb8c00');
      }
    });
  if (fixtures.length) layout.fixtures = fixtures;
  // Building from the blocks puts the board on the bench, and the breadboard when a part needs it.
  layout.board = true;
  if (breadboardInUse(layout)) layout.breadboard = true;
  if (plugged) {
    layout.breadboard = true;
    // Wires to the board start in a free hole of the pin's strip, as you would wire it.
    const holes = boardHoles(layout, board)!;
    const taken = new Set<string>();
    const freeHole = (pin: string): string | undefined => {
      const h = holes.get(pin);
      if (!h) return undefined;
      const [row, c] = [ROWS.indexOf(h[3]!), h.slice(4)];
      const side = row < 5 ? [0, 1, 2, 3, 4] : [9, 8, 7, 6, 5];
      for (const r of side) {
        const hole = `bb:${ROWS[r]}${c}`;
        if (r !== row && !taken.has(hole)) {
          taken.add(hole);
          return hole;
        }
      }
      return undefined;
    };
    for (const w of layout.wires)
      for (const end of ['from', 'to'] as const)
        if (w[end].startsWith('pin:')) {
          const hole = freeHole(w[end].slice(4));
          if (hole) w[end] = hole;
        }
  }
  return { layout, skipped };
}

// ───────────────────────── keeping the board off the breadboard ─────────────────────────

/** A rectangle on the table: centre and size (mm). */
interface Rect {
  x: number;
  z: number;
  w: number;
  d: number;
}

/** The board's outline on the table, from its own model (centre relative to the board's centre, then placed). */
export function boardFootprint(board: BoardDefinition, place: BoardPlacement): Rect {
  const model = benchModel(board);
  let local: Rect;
  if (model === 'smrs') local = { x: -1.4, z: 0.4, w: 106, d: 70.6 };
  else if (model === 'malkon-esp32') local = { x: 0, z: 0, ...MALKON_ESP32_OUTLINE };
  else if (model === 'pico' || model === 'devkitc' || (CATALOGUE_BOARD_MODELS as readonly string[]).includes(model)) {
    const o = DEVBOARD_OUTLINES[model as keyof typeof DEVBOARD_OUTLINES];
    local = { x: o.x, z: 0, w: o.w, d: o.d };
  }
  else if (model === 'uno' || model === 'nano' || model === 'mega') {
    const o = BOARD_OUTLINES[model];
    local = { x: 0, z: 0, w: o.width, d: o.depth };
  } else {
    // From where its pins are, with the PCB round them.
    const pins = (benchPins(board) ?? []).map((p) => ({ x: p.x, z: p.z }));
    const all = pins.length ? pins : boardPinOrder(board).map((p) => pinPosition(board, `pin:${p}`, { x: 0, z: 0, lift: 0, turn: 0 })!);
    const xs = all.map((p) => p.x);
    const zs = all.map((p) => p.z);
    const w = Math.max(68.6, Math.max(...xs) - Math.min(...xs) + 16);
    const d = Math.max(53.3, Math.max(...zs) - Math.min(...zs) + 16);
    local = { x: (Math.max(...xs) + Math.min(...xs)) / 2, z: pins.length ? (Math.max(...zs) + Math.min(...zs)) / 2 : 0, w, d };
  }
  const c = placeOnBoard(place, local.x, local.z);
  return place.turn % 2 ? { x: c.x, z: c.z, w: local.d, d: local.w } : { x: c.x, z: c.z, w: local.w, d: local.d };
}

/** The breadboard's outline on the table. */
export function breadboardFootprint(bb: BreadboardPlacement): Rect {
  const [w, d] = [bb.cols * PITCH + 8, 55];
  const c = placeOnBreadboard(bb, breadboardCentreX(bb.cols), 0);
  return bb.turn % 2 ? { x: c.x, z: c.z, w: d, d: w } : { x: c.x, z: c.z, w, d };
}

const overlaps = (a: Rect, b: Rect, gap = 0) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 + gap && Math.abs(a.z - b.z) < (a.d + b.d) / 2 + gap;

/** Where the things on the table stand in front of (or beside) the breadboard: a part's own table piece, and the kits. */
export interface TableThing extends Rect {
  id: string;
}
/** What each breadboard part puts on the table, from the middle of its legs and the breadboard's front edge (mm). */
const TABLE_PIECE: Partial<Record<PlaceableKind, Rect>> = {
  lcd: { x: 44, z: 28, w: 82, d: 38 },
  'water-pump': { x: 40, z: 44, w: 66, d: 66 },
  'colour-sensor': { x: 0, z: 30, w: 40, d: 40 },
  'soil-moisture': { x: 0, z: 30, w: 52, d: 52 },
  battery: { x: -23, z: 40, w: 52, d: 28 },
  servo: { x: 0, z: 13, w: 33, d: 14 },
  'dc-motor': { x: 0, z: 32, w: 70, d: 40 },
};
export function tableThings(layout: CircuitLayout): TableThing[] {
  const bb = breadboardPlacement(layout);
  const front = 27.5;
  const out: TableThing[] = [];
  for (const p of layout.parts) {
    const piece = TABLE_PIECE[p.kind];
    if (!piece || p.terminal || p.inTerminal) continue;
    const legs = PART_KINDS[p.kind].legs;
    const mid = (p.col - (COLUMNS + 1) / 2 + legs[legs.length - 1]!.offset / 2) * PITCH;
    // The pot of soil stands 72 mm in front of the sensor's own legs, whatever row they are in.
    const z = p.kind === 'soil-moisture' ? (holePosition(`bb:${ROWS[p.row]}1`)?.z ?? 0) + 72 : front + piece.z;
    const at = placeOnBreadboard(bb, mid + piece.x, z);
    const turned = bb.turn % 2 === 1;
    out.push({ id: p.id, ...at, w: turned ? piece.d : piece.w, d: turned ? piece.w : piece.d });
  }
  for (const f of layout.fixtures ?? []) {
    if (f.holes?.length || f.attachedTo) continue;
    const size = fixtureFootprint(layout, f);
    const t = (f.turn * Math.PI) / 180;
    out.push({ id: f.id, x: f.x, z: f.z, w: Math.abs(size.w * Math.cos(t)) + Math.abs(size.d * Math.sin(t)), d: Math.abs(size.w * Math.sin(t)) + Math.abs(size.d * Math.cos(t)) });
  }
  return out;
}

/** Do the board and the breadboard, both on the bench, overlap? (On the robot car the board is lifted above it.) */
export function benchOverlap(layout: CircuitLayout, board: BoardDefinition): boolean {
  if (!showsBoard(layout) || !showsBreadboard(layout) || layout.parts.some((p) => p.kind === 'chassis')) return false;
  // Plugged into the breadboard, it is meant to be on it.
  if (boardHoles(layout, board)) return false;
  // Edges touching is fine (the outlines are a millimetre or two generous): only a real overlap counts.
  return overlaps(boardFootprint(board, boardPlacement(layout)), breadboardFootprint(breadboardPlacement(layout)), -2);
}

/**
 * The same layout with the board moved the shortest way off the breadboard, if they overlap (a turn,
 * a bigger breadboard or another board can make them); unchanged (the same object) otherwise.
 */
export function separateBoard(layout: CircuitLayout, board: BoardDefinition): CircuitLayout {
  if (!benchOverlap(layout, board)) return layout;
  const place = boardPlacement(layout);
  const a = boardFootprint(board, place);
  const b = breadboardFootprint(breadboardPlacement(layout));
  const gap = 4;
  const sx = (b.w + a.w) / 2 + gap;
  const sz = (b.d + a.d) / 2 + gap;
  // Behind the breadboard first (where the board usually is), then in front, left and right.
  const moves = [
    { dx: 0, dz: b.z - sz - a.z },
    { dx: 0, dz: b.z + sz - a.z },
    { dx: b.x - sx - a.x, dz: 0 },
    { dx: b.x + sx - a.x, dz: 0 },
  ];
  const best = moves.reduce((m, n) => (Math.hypot(n.dx, n.dz) < Math.hypot(m.dx, m.dz) - 0.01 ? n : m));
  const round = (v: number) => Math.round(v * 2) / 2;
  return { ...layout, boardAt: { x: round(place.x + best.dx), z: round(place.z + best.dz), turn: place.turn } };
}
