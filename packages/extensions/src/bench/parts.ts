/**
 * Parts the bench builder needs that are not in the catalogue: a 7-segment display on its carrier
 * board, the GY-521 (MPU6050), the HM-10 Bluetooth module, the AS5600, a line sensor and the servos a
 * robot car carries (a gripper, the turret its distance sensor looks round with), and a gear motor with
 * an encoder. Each one is made of simple shapes, as a part from the Part Creator is.
 */
import { measure, newShape, PART_FORMAT, PART_SCHEMA_VERSION, type CustomPart, type LedColour, type PartPin, type PinRole, type Shape } from '@tariro-studio/core';

const PITCH = 2.54;
const MADE = '2026-12-26T00:00:00.000Z';

const box = (id: string, size: Shape['size'], position: Shape['position'], colour: string, material: Shape['material'] = 'plastic', name?: string): Shape => ({ ...newShape('box', id, { size, position, colour, material }), ...(name ? { name } : {}) });
const cyl = (id: string, across: number, tall: number, position: Shape['position'], colour: string, rotation: Shape['rotation'] = [0, 0, 0], material: Shape['material'] = 'plastic'): Shape => ({
  ...newShape('cylinder', id, { size: [across, tall, across], position, colour, material }),
  rotation,
});

/** A row of header pins along x, their tips at the part's base: the first pin at the left. */
const row = (pins: ReadonlyArray<readonly [string, string, PinRole]>): PartPin[] => pins.map(([id, name, role], i) => ({ id, name, role, position: [Math.round((i - (pins.length - 1) / 2) * PITCH * 100) / 100, 0, 0] }));
/** The header's black plastic and its gold legs, under a board that stands on them. */
const header = (n: number): Shape[] => [
  box('header', [n * PITCH, 2.5, 2.5], [0, 1.25, 0], '#15161a', 'plastic', 'Pin header'),
];

type Spec = Pick<CustomPart, 'name' | 'category' | 'description' | 'shapes' | 'pins' | 'behaviour'> & Partial<Pick<CustomPart, 'mounts' | 'plug' | 'properties'>>;
function make(id: string, spec: Spec): CustomPart {
  const part: CustomPart = {
    format: PART_FORMAT,
    schemaVersion: PART_SCHEMA_VERSION,
    id: `tariro-${id}`,
    version: '1.0.0',
    author: 'Tariro Studio',
    createdAt: MADE,
    updatedAt: MADE,
    dimensions: [1, 1, 1],
    mounts: [],
    ...spec,
  };
  part.dimensions = measure(part);
  return part;
}

// ───────────────────────────── 7-segment display

/** The segments of a digit 10 × 17 mm, its middle at (0, 0): name → [width, height, x, y]. */
const SEGMENTS: Record<string, [number, number, number, number]> = {
  A: [7, 1.6, 0, 7.6],
  B: [1.6, 6.2, 4, 3.9],
  C: [1.6, 6.2, 4, -3.9],
  D: [7, 1.6, 0, -7.6],
  E: [1.6, 6.2, -4, -3.9],
  F: [1.6, 6.2, -4, 3.9],
  G: [7, 1.6, 0, 0],
};
/** One digit on a carrier board with a resistor for each segment: pins A to G, then the common pin. */
export function sevenSegment(anode: boolean): CustomPart {
  const Y = 19;
  const names = Object.keys(SEGMENTS);
  return make(anode ? 'seven-segment-ca' : 'seven-segment', {
    name: `7-segment display (common ${anode ? 'anode' : 'cathode'})`,
    category: 'other',
    description: `One digit on a small board with a 220 Ω resistor for each segment. Pins A to G light the seven segments; ${anode ? 'VCC goes to 5V' : 'GND goes to GND'}.`,
    shapes: [
      ...header(8),
      box('pcb', [24, 32, 1.6], [0, 18.5, -1], '#14532d', 'pcb', 'Circuit board'),
      box('housing', [14, 21, 7], [0, Y, 3.3], '#d7d9dd', 'plastic', 'Digit housing'),
      box('face', [13, 20, 0.6], [0, Y, 6.9], '#17181b', 'plastic', 'Digit face'),
      // Each segment is named as its LED in the circuit, so it lights with it.
      ...names.map((s) => {
        const [w, h, x, y] = SEGMENTS[s]!;
        return box(`seg-${s.toLowerCase()}`, [w, h, 0.8], [x, Y + y, 7.4], '#5a1a1a', 'plastic', `D${s}`);
      }),
      { ...cyl('dot', 1.8, 0.8, [6, Y - 8, 7.3], '#5a1a1a', [90, 0, 0]), name: 'Decimal point' },
    ],
    pins: row([...names.map((s) => [s, `Segment ${s.toLowerCase()}`, 'signal'] as const), anode ? (['VCC', 'Common (+)', 'power'] as const) : (['GND', 'Common (−)', 'ground'] as const)]),
    plug: { pins: [...names, anode ? 'VCC' : 'GND'] },
    behaviour: {
      model: 'circuit',
      parts: names.flatMap((s, i) => [
        { kind: 'resistor' as const, ref: `R${s}`, a: s, b: `~${i + 1}`, ohms: 220 },
        { kind: 'led' as const, ref: `D${s}`, colour: 'red' as LedColour, ...(anode ? { anode: 'VCC', cathode: `~${i + 1}` } : { anode: `~${i + 1}`, cathode: 'GND' }) },
      ]),
      joins: [],
      board: '7-segment display',
    },
  });
}

// ───────────────────────────── boards on a header

/** A small sensor board standing on its header, its components towards the learner. */
function smallBoard(o: { id: string; name: string; description: string; w: number; h: number; colour: string; pins: ReadonlyArray<readonly [string, string, PinRole]>; extra: Shape[]; category?: CustomPart['category'] }): CustomPart {
  return make(o.id, {
    name: o.name,
    category: o.category ?? 'sensor',
    description: o.description,
    shapes: [...header(o.pins.length), box('pcb', [o.w, o.h, 1.6], [0, 2 + o.h / 2, -1], o.colour, 'pcb', 'Circuit board'), ...o.extra],
    pins: row(o.pins),
    plug: { pins: o.pins.map(([id]) => id) },
    behaviour: { model: 'none' },
  });
}

export const mpu6050 = (): CustomPart =>
  smallBoard({
    id: 'mpu6050',
    name: 'Tilt sensor (MPU6050, GY-521)',
    description: 'Measures tilt and turning on three axes over I²C (address 0x68).',
    w: 21,
    h: 16,
    colour: '#123a7a',
    pins: [
      ['VCC', 'VCC', 'power'],
      ['GND', 'GND', 'ground'],
      ['SCL', 'SCL', 'i2c-scl'],
      ['SDA', 'SDA', 'i2c-sda'],
      ['XDA', 'XDA', 'signal'],
      ['XCL', 'XCL', 'signal'],
      ['AD0', 'AD0', 'digital-in'],
      ['INT', 'INT', 'digital-out'],
    ],
    extra: [box('chip', [4, 4, 1], [0, 10, 0.3], '#15161a', 'plastic', 'MPU6050 chip'), box('regulator', [3, 1.6, 1], [-6.5, 7, 0.3], '#22242a'), box('led', [1.6, 0.8, 0.7], [7, 13.5, 0.2], '#e8f3e8')],
  });

export const hm10 = (): CustomPart =>
  smallBoard({
    id: 'hm10',
    name: 'Bluetooth module (HM-10)',
    description: 'Bluetooth Low Energy serial module: what a phone sends comes out of TXD, what the board sends goes into RXD.',
    category: 'other',
    w: 15.2,
    h: 34,
    colour: '#1b4d8f',
    pins: [
      ['STATE', 'STATE', 'digital-out'],
      ['VCC', 'VCC', 'power'],
      ['GND', 'GND', 'ground'],
      ['TXD', 'TXD', 'digital-out'],
      ['RXD', 'RXD', 'digital-in'],
      ['BRK', 'BRK', 'digital-in'],
    ],
    extra: [box('module', [13, 24, 2], [0, 22, 0.8], '#0f5132', 'pcb', 'HM-10 module'), box('chip', [6, 6, 1], [0, 18, 2.2], '#15161a', 'plastic', 'CC2541 chip'), box('antenna', [11, 5, 0.3], [0, 31, 1.9], '#c9a45c', 'metal', 'Antenna')],
  });

export const as5600 = (): CustomPart =>
  smallBoard({
    id: 'as5600',
    name: 'Magnetic encoder (AS5600)',
    description: 'Reads the angle of a magnet turning in front of its chip, over I²C (address 0x36).',
    w: 23,
    h: 23,
    colour: '#22242a',
    pins: [
      ['VCC', 'VCC', 'power'],
      ['OUT', 'OUT', 'analog-out'],
      ['GND', 'GND', 'ground'],
      ['DIR', 'DIR', 'digital-in'],
      ['SCL', 'SCL', 'i2c-scl'],
      ['SDA', 'SDA', 'i2c-sda'],
    ],
    extra: [box('chip', [5, 4, 1.4], [0, 13.5, 0.5], '#0e0f12', 'plastic', 'AS5600 chip'), cyl('magnet', 6, 2.5, [0, 13.5, 4.5], '#b9bec6', [90, 0, 0], 'metal')],
  });

// ───────────────────────────── on the robot car

/** Fastened to the car's front bumper (30 mm up), this part's middle `x` mm to the side. */
const BUMPER = { own: 'bumper', at: 'bumper' } as const;
export const CAR_BUMPER = BUMPER;
export const CAR_DECK = { own: 'deck', at: 'deck-front' } as const;

/** A TCRT5000 line sensor under the car's front, left or right of the line: OUT goes HIGH over black. */
export function lineSensor(side: 'left' | 'right'): CustomPart {
  const x = side === 'left' ? -14 : 14;
  return make(`line-${side}`, {
    name: `Line sensor, ${side}`,
    category: 'sensor',
    description: 'A TCRT5000 line sensor: it shines infrared light at the floor. OUT is HIGH over a black line, LOW over a light floor.',
    shapes: [
      box('pcb', [11, 1.6, 32], [0, 9, 0], '#15306b', 'pcb', 'Circuit board'),
      box('eye', [6, 6, 10], [0, 5, -9], '#101114', 'plastic', 'TCRT5000 eye'),
      box('chip', [5, 1.5, 4], [0, 10.5, 2], '#15161a'),
      box('trimmer', [4, 3, 4], [0, 11.3, 8], '#2b63d9'),
      box('bracket', [4, 22, 2], [0, 19, 13], '#c9ced6', 'metal', 'Bracket'),
    ],
    pins: [
      { id: 'VCC', name: 'VCC', role: 'power', position: [-2.54, 10, 15] },
      { id: 'GND', name: 'GND', role: 'ground', position: [0, 10, 15] },
      { id: 'OUT', name: 'OUT', role: 'digital-out', position: [2.54, 10, 15] },
    ],
    mounts: [{ id: BUMPER.own, name: 'Bracket hole', kind: 'screw-m3', position: [-x, 27, 14], normal: [0, 0, 1] }],
    behaviour: { model: 'digital-sensor', vcc: 'VCC', gnd: 'GND', out: 'OUT', what: 'a black line', activeHigh: true },
  });
}

const servoPins = (y: number, z: number): PartPin[] => [
  { id: 'SIG', name: 'Signal (orange)', role: 'pwm-in', position: [-2.54, y, z] },
  { id: 'VCC', name: '+5V (red)', role: 'power', position: [0, y, z] },
  { id: 'GND', name: 'GND (brown)', role: 'ground', position: [2.54, y, z] },
];

/** A two-jaw gripper on the car's front bumper, worked by one servo. */
export const carGripper = (): CustomPart =>
  make('car-gripper', {
    name: 'Car gripper (servo)',
    category: 'actuator',
    description: 'A servo closes the moving jaw against the fixed one, to pick a block up.',
    shapes: [
      box('servo', [12, 22, 23], [0, 13, 6], '#1f5fbf', 'plastic', 'SG90 servo'),
      box('plate', [44, 3, 14], [0, 25.5, 2], '#d9a441', 'plastic', 'Gripper plate'),
      box('jaw-fixed', [5, 8, 42], [15, 25, -22], '#d9a441', 'plastic', 'Fixed jaw'),
      // Closed (along the fixed jaw) at 20°, swung out at 90°.
      { ...box('jaw-moving', [5, 8, 74], [-12, 25, 0], '#e8b860', 'plastic', 'Moving jaw'), rotation: [0, 70, 0] as [number, number, number] },
      cyl('hub', 9, 4, [-12, 31, 0], '#f2f2f2'),
    ],
    pins: servoPins(8, 18),
    mounts: [{ id: BUMPER.own, name: 'Mounting holes', kind: 'screw-m3', position: [0, 16, 18], normal: [0, 0, 1] }],
    behaviour: { model: 'servo', signal: 'SIG', vcc: 'VCC', gnd: 'GND', shape: 'jaw-moving' },
  });

/** The servo on the car's deck that turns its distance sensor to look left and right. */
export const carTurret = (): CustomPart =>
  make('car-turret', {
    name: 'Look-around servo',
    category: 'actuator',
    description: 'Turns the distance sensor on the front of the car to look left and right.',
    shapes: [
      box('servo', [23, 22, 12], [0, 11, 0], '#1f5fbf', 'plastic', 'SG90 servo'),
      box('ears', [32, 2.4, 12], [0, 17, 0], '#1f5fbf'),
      cyl('gear', 11, 4, [6, 24, 0], '#1f5fbf'),
      cyl('shaft', 4, 4, [6, 27, 0], '#f2f2f2'),
      box('horn', [34, 2, 6], [6, 29.5, 0], '#f2f2f2', 'plastic', 'Servo horn'),
    ],
    pins: servoPins(6, 6),
    mounts: [{ id: CAR_DECK.own, name: 'Servo screws', kind: 'screw-m2', position: [0, 0, 0], normal: [0, -1, 0] }],
    behaviour: { model: 'servo', signal: 'SIG', vcc: 'VCC', gnd: 'GND', shape: 'horn' },
  });

/** A gear motor with a two-channel encoder on its shaft (JGA25 type). */
export const encoderMotor = (): CustomPart =>
  make('encoder-motor', {
    name: 'Gear motor with encoder',
    category: 'actuator',
    description: 'A DC gear motor with a wheel, and a two-channel encoder: A and B pulse as the shaft turns.',
    shapes: [
      cyl('motor', 25, 32, [0, 34, 0], '#b8bdc6', [0, 0, 90], 'metal'),
      cyl('gearbox', 25, 21, [26, 34, 0], '#c9a45c', [0, 0, 90], 'metal'),
      cyl('encoder', 24, 8, [-20, 34, 0], '#1b4d2b', [0, 0, 90], 'pcb'),
      { ...cyl('wheel', 65, 12, [48, 34, 0], '#202226', [0, 0, 90], 'rubber'), name: 'Wheel' },
      { ...box('mark', [12.6, 24, 6], [48, 34, 0], '#fbc02d', 'plastic', 'Wheel hub') },
      box('foot', [40, 21, 18], [4, 10.5, 0], '#3a3f47', 'metal', 'Motor bracket'),
    ],
    pins: (['M1', 'M2', 'VCC', 'GND', 'A', 'B'] as const).map((id, i) => ({
      id,
      name: { M1: 'Motor +', M2: 'Motor −', VCC: 'Encoder VCC', GND: 'Encoder GND', A: 'Encoder channel A', B: 'Encoder channel B' }[id],
      role: ({ M1: 'signal', M2: 'signal', VCC: 'power', GND: 'ground', A: 'digital-out', B: 'digital-out' } as const)[id],
      position: [-25, 34, Math.round((i - 2.5) * PITCH * 100) / 100],
    })),
    behaviour: { model: 'motor', pos: 'M1', neg: 'M2', shape: 'mark' },
  });
