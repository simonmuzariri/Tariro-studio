/**
 * An example for every part on the workbench: each one has the part on the bench, wired to the board,
 * and a program that makes it do what it is for. They are checked in the simulator by
 * test/parts-examples.test.ts (every part on the bench is in at least one of them, and each one runs).
 *
 * Parts from the catalogue stand on the table and are wired with jumper wires (`fx:<id>:<pin>`);
 * resistors and LEDs go in the breadboard. Pins avoid 0 and 1 (the USB serial port).
 */
import { catalogueDef, catalogueEntry, type BlockJson, type CircuitLayout, type CustomPart, type Fixture, type InstrumentSettings, type PlacedPart, type Wire } from '@tariro-studio/core';
import type { ExampleProject } from './examples.js';
import { block, forever, n, program, set, t, v, wait, workspace } from './build.js';

// ───────────────────────────── blocks

type B = BlockJson;
const println = (value: B) => block('serial_print', { fields: { MODE: 'println' }, inputs: { VALUE: value } });
const ms = (x: number) => block('tariro_wait_ms', { inputs: { MS: n(x) } });
const led = (pin: string, on: boolean) => block('basic_led', { fields: { PIN: pin, STATE: on ? 'ON' : 'OFF' } });
const write = (pin: string, high: boolean) => block('io_digital_write', { fields: { PIN: pin, STATE: high ? 'HIGH' : 'LOW' } });
const pwm = (pin: string, value: B) => block('io_pwm_write', { fields: { PIN: pin }, inputs: { VALUE: value } });
const analog = (pin: string) => block('io_analog_read', { fields: { PIN: pin } });
const level = (sensor: string, pin: string) => block('sensor_analog_level', { fields: { SENSOR: sensor, PIN: pin } });
const detect = (sensor: string, pin: string) => block('sensor_detect', { fields: { SENSOR: sensor, PIN: pin } });
const pressed = (pin: string) => block('sensor_button_pressed', { fields: { PIN: pin } });
const cmp = (op: string, a: B, b: B) => block('logic_compare', { fields: { OP: op }, inputs: { A: a, B: b } });
const arith = (op: string, a: B, b: B) => block('math_arithmetic', { fields: { OP: op }, inputs: { A: a, B: b } });
const join = (...parts: B[]) => block('text_join', { extraState: { itemCount: parts.length }, inputs: Object.fromEntries(parts.map((p, i) => [`ADD${i}`, p])) });
const ifThen = (cond: B, then: B[], otherwise?: B[]) =>
  block('controls_if', { ...(otherwise ? { extraState: { hasElse: true } } : {}), inputs: { IF0: cond }, do: otherwise ? { DO0: then, ELSE: otherwise } : { DO0: then } });
const repeat = (times: number, ...body: B[]) => block('controls_repeat_ext', { inputs: { TIMES: n(times) }, do: { DO: body } });
const relay = (pin: string, on: boolean, active: 'HIGH' | 'LOW') => block('act_relay', { fields: { PIN: pin, STATE: on ? 'ON' : 'OFF', ACTIVE: active } });
const rgb = (r: string, g: string, b: string, rv: number, gv: number, bv: number) => block('act_rgb_led', { fields: { R: r, G: g, B: b }, inputs: { RV: n(rv), GV: n(gv), BV: n(bv) } });

// ───────────────────────────── the bench

const RED = '#e53935';
const BLACK = '#212121';
const BLUE = '#1e88e5';
const GREEN = '#43a047';
const YELLOW = '#fdd835';
const ORANGE = '#fb8c00';
const PURPLE = '#8e24aa';

/** Builds a workbench layout: parts in the breadboard, catalogue parts on the table, and the wires between them. */
class Bench {
  private readonly parts: PlacedPart[] = [];
  private readonly wires: Wire[] = [];
  private readonly fixtures: Fixture[] = [];
  private readonly customParts: CustomPart[] = [];
  private grounded = false;

  constructor(private readonly opts: { breadboard?: 'half' | 'full' | false; logic?: '5V' | '3V3' } = {}) {}

  wire(from: string, to: string, colour = BLUE): this {
    this.wires.push({ id: `w-${this.wires.length + 1}`, from, to, colour });
    return this;
  }
  part(p: PlacedPart): this {
    this.parts.push(p);
    return this;
  }
  /** A catalogue part on the table at x, z (mm, the breadboard's middle at 0, 0; the learner's side +z). Returns its pins. */
  cat(key: string, id: string, x: number, z: number, turn = 0, instrument?: InstrumentSettings): (pin: string) => string {
    const def = catalogueDef(catalogueEntry(key));
    if (!this.customParts.some((d) => d.id === def.id)) this.customParts.push(def);
    this.fixtures.push({ id, kind: 'custom', part: def.id, x, z, turn, ...(instrument ? { instrument } : {}) });
    return (pin) => `fx:${id}:${pin}`;
  }
  /**
   * A catalogue part with breadboard legs pushed into the breadboard, its first leg in `first` ("bb:a3"),
   * the rest along the row. Returns the hole each of its pins is in (wire to the free holes of that column).
   */
  plugged(key: string, id: string, first: string): (pin: string) => string {
    const def = catalogueDef(catalogueEntry(key));
    if (!def.plug) throw new Error(`${key} has no breadboard legs`);
    if (!this.customParts.some((d) => d.id === def.id)) this.customParts.push(def);
    const m = /^bb:([a-j])(\d+)$/.exec(first)!;
    const holes = def.plug.pins.map((_, i) => `bb:${m[1]}${Number(m[2]) + i}`);
    this.fixtures.push({ id, kind: 'custom', part: def.id, x: 0, z: 0, turn: 0, holes });
    return (pin) => holes[def.plug!.pins.indexOf(pin)]!;
  }
  kit(f: Fixture): this {
    this.fixtures.push(f);
    return this;
  }
  /** The breadboard's top − rail to the board's GND (once). */
  ground(): string {
    if (!this.grounded) this.wire('pin:GND', 'bb:top-1', BLACK);
    this.grounded = true;
    return 'bb:top-1';
  }
  /**
   * An LED with its 220 Ω resistor in the breadboard's top half, from column `col` (six columns):
   * the pin to the resistor, the resistor to the LED's long leg, its short leg to GND. Returns the hole
   * the resistor starts in (where the pin's wire goes).
   */
  led(col: number, colour: 'red' | 'yellow' | 'green' | 'blue' | 'white', id = `led-${col}`, from?: string): string {
    this.part({ id: `r-${col}`, kind: 'resistor', row: 0, col, rotation: 0, ohms: 220 });
    this.part({ id, kind: 'led', row: 1, col: col + 4, rotation: 0, colour });
    this.ground();
    this.wire(`bb:d${col + 5}`, `bb:top-${col + 5}`, BLACK);
    if (from) this.wire(from, `bb:d${col}`, colourOfPin(from));
    return `bb:d${col}`;
  }
  /** A resistor from column `col` to `col + 4` in the top half: returns the holes at its two ends (free rows below it). */
  resistor(col: number, ohms: number, id = `r-${col}`): [string, string] {
    this.part({ id, kind: 'resistor', row: 0, col, rotation: 0, ohms });
    return [`bb:d${col}`, `bb:d${col + 4}`];
  }
  layout(): CircuitLayout {
    const bb = this.opts.breadboard ?? 'half';
    return {
      version: 1,
      board: true,
      breadboard: bb !== false,
      ...(bb === 'full' ? { breadboardSize: 'full' as const } : {}),
      parts: this.parts,
      wires: this.wires,
      ...(this.fixtures.length ? { fixtures: this.fixtures } : {}),
      ...(this.customParts.length ? { customParts: this.customParts } : {}),
    };
  }
}
/** A wire's colour from what it carries. */
function colourOfPin(conn: string): string {
  if (/GND|-$/.test(conn)) return BLACK;
  if (/5V|3V3|VCC|\+$/.test(conn)) return RED;
  return BLUE;
}

const UNO = ['malkon-one', 'arduino-uno'];
/** An example in the Parts group, its variables declared (so it loads into Blockly as it is). */
const ex = (e: Omit<ExampleProject, 'kit'>): ExampleProject => {
  const ids = new Set<string>();
  const visit = (x: unknown): void => {
    if (!x || typeof x !== 'object') return;
    const var_ = (x as { fields?: { VAR?: { id?: string } } }).fields?.VAR;
    if (var_?.id) ids.add(var_.id);
    for (const v of Object.values(x)) if (v && typeof v === 'object') visit(v);
  };
  visit(e.workspace.blocks);
  const declared = e.workspace.variables ?? [];
  const variables = [...declared, ...[...ids].filter((id) => !declared.some((d) => d.id === id)).map((id) => ({ id, name: id }))];
  return { kit: 'Parts', ...e, workspace: { ...e.workspace, ...(variables.length ? { variables } : {}) } };
};

// ───────────────────────────── built-in parts

const slideSwitch = (() => {
  const b = new Bench();
  // The switch's middle leg in c3, its side leg in c5: pin 2 to the middle, the side leg to GND.
  b.part({ id: 'switch', kind: 'switch', row: 2, col: 3, rotation: 0 });
  b.ground();
  b.wire('pin:2', 'bb:a3', BLUE);
  b.wire('bb:a5', 'bb:top-5', BLACK);
  b.led(10, 'yellow', 'led', 'pin:13');
  return ex({
    name: 'part-slide-switch',
    title: 'Slide switch lamp',
    description: 'A slide switch on pin 2 turns the LED on pin 13 on and off. Slide it on the bench to try.',
    boards: UNO,
    extensions: ['basic'],
    layout: b.layout(),
    workspace: workspace([
      program(
        forever(
          ifThen(block('basic_switch', { fields: { PIN: '2', STATE: 'CLOSED' } }), [led('13', true)], [led('13', false)]),
          ms(50),
        ),
      ),
    ]),
  });
})();

const potDimmer = (() => {
  const b = new Bench();
  // The potentiometer's legs in c3, c4, c5: its ends to GND and 5V, the middle (wiper) to A0.
  b.part({ id: 'pot', kind: 'potentiometer', row: 2, col: 3, rotation: 0 });
  b.ground();
  b.wire('pin:5V', 'bb:top+1', RED);
  b.wire('bb:a3', 'bb:top-3', BLACK);
  b.wire('bb:a5', 'bb:top+5', RED);
  b.wire('bb:a4', 'pin:A0', GREEN);
  b.led(10, 'red', 'led', 'pin:9');
  return ex({
    name: 'part-potentiometer',
    title: 'Potentiometer dimmer',
    description: 'Turn the potentiometer on A0 and the LED on pin 9 gets brighter or dimmer.',
    boards: UNO,
    extensions: ['sensors'],
    layout: b.layout(),
    workspace: workspace([
      program(forever(set('level', level('POT', 'A0')), pwm('9', arith('DIVIDE', arith('MULTIPLY', v('level'), n(255)), n(100))), ms(50))),
    ]),
  });
})();

const rgbMixer = (() => {
  const b = new Bench();
  // The RGB LED's legs in b10–b13 (red, common, green, blue); a 220 Ω resistor from each colour pin.
  b.part({ id: 'rgb', kind: 'rgb-led', row: 1, col: 10, rotation: 0 });
  b.ground();
  b.wire('bb:a11', 'bb:top-11', BLACK);
  for (const [pin, col, hole, colour] of [['9', 2, 10, RED], ['10', 16, 12, GREEN], ['11', 22, 13, BLUE]] as const) {
    b.part({ id: `r-${pin}`, kind: 'resistor', row: 6, col, rotation: 0, ohms: 220 });
    b.wire(`pin:${pin}`, `bb:j${col}`, colour);
    b.wire(`bb:j${col + 4}`, `bb:e${hole}`, colour);
  }
  return ex({
    name: 'part-rgb-led',
    title: 'RGB colour mixer',
    description: 'An RGB LED on pins 9, 10 and 11 shows red, green, blue, then mixes them into yellow, purple and white.',
    boards: UNO,
    extensions: ['actuators'],
    layout: b.layout(),
    workspace: workspace([
      program(
        forever(
          rgb('9', '10', '11', 255, 0, 0),
          wait(0.5),
          rgb('9', '10', '11', 0, 255, 0),
          wait(0.5),
          rgb('9', '10', '11', 0, 0, 255),
          wait(0.5),
          rgb('9', '10', '11', 255, 180, 0),
          wait(0.5),
          rgb('9', '10', '11', 200, 0, 255),
          wait(0.5),
          rgb('9', '10', '11', 255, 255, 255),
          wait(0.5),
        ),
      ),
    ]),
  });
})();

const servoSweep = (() => {
  const b = new Bench({ breadboard: false });
  // The servo stands on the table; jumper wires from its plug: signal to pin 9, V to 5V, G to GND.
  b.kit({ id: 'servo', kind: 'servo', x: 0, z: 70, turn: 0, angle: 90 });
  b.wire('fx:servo:S', 'pin:9', ORANGE);
  b.wire('fx:servo:V', 'pin:5V', RED);
  b.wire('fx:servo:G', 'pin:GND', BLACK);
  return ex({
    name: 'part-servo',
    title: 'Servo sweep',
    description: 'A servo on pin 9 turns to 0°, 90° and 180° and back, a step every half second.',
    boards: UNO,
    extensions: ['actuators'],
    layout: b.layout(),
    workspace: workspace([
      program(
        forever(
          block('act_servo', { fields: { PIN: '9' }, inputs: { ANGLE: n(0) } }),
          wait(0.5),
          block('act_servo', { fields: { PIN: '9' }, inputs: { ANGLE: n(90) } }),
          wait(0.5),
          block('act_servo', { fields: { PIN: '9' }, inputs: { ANGLE: n(180) } }),
          wait(0.5),
          block('act_servo', { fields: { PIN: '9' }, inputs: { ANGLE: n(90) } }),
          wait(0.5),
        ),
      ),
    ]),
  });
})();

const ldrLamp = (() => {
  const b = new Bench();
  // The light sensor (LDR) from 5V to A0, with a 10 kΩ resistor from A0 to GND: brighter light, higher reading.
  b.part({ id: 'ldr', kind: 'ldr', row: 2, col: 3, rotation: 0 });
  b.ground();
  b.wire('pin:5V', 'bb:top+1', RED);
  b.wire('bb:a3', 'bb:top+3', RED);
  b.part({ id: 'r-ldr', kind: 'resistor', row: 6, col: 5, rotation: 0, ohms: 10_000 });
  b.wire('bb:a5', 'bb:j5', GREEN);
  b.wire('bb:j9', 'bb:bot-9', BLACK);
  b.wire('bb:bot-1', 'pin:GND', BLACK);
  b.wire('bb:b5', 'pin:A0', GREEN);
  b.led(14, 'white', 'led', 'pin:13');
  return ex({
    name: 'part-light-sensor',
    title: 'Dark-room lamp',
    description: 'A light sensor (LDR) on A0: when the room gets dark, the LED on pin 13 comes on. Turn the room light down on the bench to try.',
    boards: UNO,
    extensions: ['sensors'],
    layout: b.layout(),
    workspace: workspace([
      program(forever(set('light', level('LDR', 'A0')), println(join(t('light: '), v('light'))), ifThen(cmp('LT', v('light'), n(40)), [led('13', true)], [led('13', false)]), wait(0.2))),
    ]),
  });
})();

const distance = (() => {
  const b = new Bench();
  // The HC-SR04 in c20–c23: VCC, TRIG, ECHO, GND.
  b.part({ id: 'sonar', kind: 'ultrasonic', row: 2, col: 20, rotation: 0 });
  b.ground();
  b.wire('bb:a20', 'pin:5V', RED);
  b.wire('bb:a21', 'pin:12', ORANGE);
  b.wire('bb:a22', 'pin:11', YELLOW);
  b.wire('bb:a23', 'bb:top-23', BLACK);
  b.led(3, 'red', 'led', 'pin:13');
  return ex({
    name: 'part-ultrasonic',
    title: 'Distance meter',
    description: 'The ultrasonic sensor (TRIG 12, ECHO 11) measures how far away something is. Closer than 20 cm, the LED lights.',
    boards: UNO,
    extensions: ['sensors'],
    layout: b.layout(),
    workspace: workspace([
      program(
        forever(
          set('cm', block('sensor_ultrasonic_cm', { fields: { TRIG: '12', ECHO: '11' } })),
          println(join(t('distance: '), v('cm'), t(' cm'))),
          ifThen(block('logic_operation', { fields: { OP: 'AND' }, inputs: { A: cmp('GT', v('cm'), n(0)), B: cmp('LT', v('cm'), n(20)) } }), [led('13', true)], [led('13', false)]),
          wait(0.2),
        ),
      ),
    ]),
  });
})();

const slotCounter = (() => {
  const b = new Bench();
  // The slot sensor in c20–c22: VCC, GND, OUT. Its encoder disc and a wheel lie beside it.
  b.part({ id: 'slot', kind: 'speed-sensor', row: 2, col: 20, rotation: 0, slots: 20 });
  b.ground();
  b.wire('bb:a20', 'pin:5V', RED);
  b.wire('bb:a21', 'bb:top-21', BLACK);
  b.wire('bb:a22', 'pin:2', GREEN);
  b.led(3, 'green', 'led', 'pin:13');
  b.cat('encoder-disc', 'disc', 110, 70);
  b.cat('wheel-65', 'wheel', 190, 70);
  return ex({
    name: 'part-slot-sensor',
    title: 'Slot counter',
    description: 'The slot speed sensor on pin 2 counts each time something passes through its slot (an encoder disc turning, a finger). The LED shows the slot is blocked.',
    boards: UNO,
    extensions: ['basic'],
    layout: b.layout(),
    workspace: workspace([
      program(
        set('count', n(0)),
        set('was', n(0)),
        forever(
          set('now', block('io_digital_read', { fields: { PIN: '2', PULL: 'INPUT' } })),
          ifThen(v('now'), [led('13', true)], [led('13', false)]),
          ifThen(block('logic_operation', { fields: { OP: 'AND' }, inputs: { A: v('now'), B: block('logic_negate', { inputs: { BOOL: v('was') } }) } }), [
            block('math_change', { fields: { VAR: { id: 'count' } }, inputs: { DELTA: n(1) } }),
            println(join(t('count: '), v('count'))),
          ]),
          set('was', v('now')),
          ms(10),
        ),
      ),
    ]),
  });
})();

const colourDetector = (() => {
  const b = new Bench({ breadboard: 'full' });
  // The TCS3200 in c30–c37: S0, S1, OE, GND, S3, S2, OUT, VCC.
  b.part({ id: 'colour', kind: 'colour-sensor', row: 2, col: 30, rotation: 0 });
  b.ground();
  b.wire('bb:a30', 'pin:8', ORANGE);
  b.wire('bb:a31', 'pin:9', YELLOW);
  b.wire('bb:a32', 'bb:top-32', BLACK);
  b.wire('bb:a33', 'bb:top-33', BLACK);
  b.wire('bb:a34', 'pin:11', PURPLE);
  b.wire('bb:a35', 'pin:10', BLUE);
  b.wire('bb:a36', 'pin:12', GREEN);
  b.wire('bb:a37', 'pin:5V', RED);
  b.led(3, 'red', 'led-red', 'pin:5');
  b.led(10, 'green', 'led-green', 'pin:6');
  b.led(17, 'blue', 'led-blue', 'pin:7');
  const read = (c: string) => block('sensor_colour_read', { fields: { COLOUR: c } });
  return ex({
    name: 'part-colour-sensor',
    title: 'Colour detector',
    description: 'The TCS3200 colour sensor reads red, green and blue, and the LED of the strongest colour lights. Choose what is in front of it on the bench.',
    boards: UNO,
    extensions: ['sensors'],
    layout: b.layout(),
    workspace: workspace([
      program(
        block('sensor_colour_setup', { fields: { S0: '8', S1: '9', S2: '10', S3: '11', OUT: '12' } }),
        forever(
          set('r', read('RED')),
          set('g', read('GREEN')),
          set('b', read('BLUE')),
          println(join(t('R '), v('r'), t(' G '), v('g'), t(' B '), v('b'))),
          led('5', false),
          led('6', false),
          led('7', false),
          ifThen(block('logic_operation', { fields: { OP: 'AND' }, inputs: { A: cmp('GT', v('r'), v('g')), B: cmp('GT', v('r'), v('b')) } }), [led('5', true)]),
          ifThen(block('logic_operation', { fields: { OP: 'AND' }, inputs: { A: cmp('GT', v('g'), v('r')), B: cmp('GT', v('g'), v('b')) } }), [led('6', true)]),
          ifThen(block('logic_operation', { fields: { OP: 'AND' }, inputs: { A: cmp('GT', v('b'), v('r')), B: cmp('GT', v('b'), v('g')) } }), [led('7', true)]),
          wait(0.3),
        ),
      ),
    ]),
  });
})();

const fourWheel = ex({
  name: 'part-4wd-car',
  title: '4WD robot car: drive a square',
  description: 'The 4WD robot car on the Tariro board: all four wheels drive. It goes forward, turns right, and does it four times.',
  boards: ['tariro'],
  layout: {
    version: 1,
    board: true,
    breadboard: false,
    parts: [
      { id: 'car', kind: 'chassis', row: 0, col: 1, rotation: 0, fourWheel: true },
      { id: 'motor-a', kind: 'dc-motor', row: 0, col: 1, rotation: 0, terminal: 'A' },
      { id: 'motor-b', kind: 'dc-motor', row: 0, col: 1, rotation: 0, terminal: 'B' },
    ],
    wires: [],
  },
  workspace: workspace([
    program(
      repeat(
        4,
        block('tariro_drive', { fields: { MOVE: 'FORWARD' }, inputs: { SPEED: n(70) } }),
        wait(1.5),
        block('tariro_drive', { fields: { MOVE: 'SPIN_RIGHT' }, inputs: { SPEED: n(60) } }),
        wait(0.6),
      ),
      block('tariro_motor_stop', { fields: { MOTOR: 'BOTH' } }),
    ),
  ]),
});

// ───────────────────────────── catalogue: sensors

/** A three-pin detector module on the table: VCC, GND and its output to `pin`. */
function detectorExample(o: { name: string; key: string; title: string; description: string; sensor: string; pin: string; vcc: string; gnd: string; out: string; then: B[]; otherwise: B[]; extraLed?: boolean }): ExampleProject {
  const b = new Bench();
  const s = b.cat(o.key, 'sensor', 0, 75);
  b.wire(s(o.vcc), 'pin:5V', RED);
  b.wire(s(o.gnd), 'pin:GND', BLACK);
  b.wire(s(o.out), `pin:${o.pin}`, GREEN);
  b.led(3, 'red', 'led', 'pin:13');
  b.part({ id: 'buzzer', kind: 'buzzer', row: 2, col: 12, rotation: 0 });
  b.wire('pin:8', 'bb:a12', ORANGE);
  b.wire('bb:a15', 'bb:top-15', BLACK);
  return ex({
    name: o.name,
    title: o.title,
    description: o.description,
    boards: UNO,
    extensions: ['sensors'],
    layout: b.layout(),
    workspace: workspace([program(forever(ifThen(detect(o.sensor, o.pin), o.then, o.otherwise), ms(50)))]),
  });
}
const alarmOn = (msg: string) => [led('13', true), block('basic_buzzer', { fields: { PIN: '8', STATE: 'ON' } }), println(t(msg)), ms(150)];
const alarmOff = [led('13', false), block('basic_buzzer', { fields: { PIN: '8', STATE: 'OFF' } })];

const flame = detectorExample({ name: 'part-flame-sensor', key: 'flame', title: 'Flame alarm', description: 'The flame sensor (DO to pin 7) sees the infrared light of a flame: the LED lights and the buzzer sounds. Hold a flame near it on the bench.', sensor: 'IR', pin: '7', vcc: 'VCC', gnd: 'GND', out: 'DO', then: alarmOn('Flame!'), otherwise: alarmOff });
const pir = detectorExample({ name: 'part-pir-sensor', key: 'pir', title: 'Motion alarm', description: 'The PIR sensor (OUT to pin 7) notices a warm body moving: the LED lights and the buzzer sounds.', sensor: 'PIR', pin: '7', vcc: 'VCC', gnd: 'GND', out: 'OUT', then: alarmOn('Someone moved'), otherwise: alarmOff });
const touch = detectorExample({ name: 'part-touch-sensor', key: 'touch', title: 'Touch bell', description: 'Touch the TTP223 pad (IO to pin 7): the LED lights and the buzzer rings while it is touched.', sensor: 'TOUCH', pin: '7', vcc: 'VCC', gnd: 'GND', out: 'IO', then: alarmOn('Touched'), otherwise: alarmOff });
const sound = detectorExample({ name: 'part-sound-sensor', key: 'sound', title: 'Clap light', description: 'The sound sensor (OUT to pin 7) hears a clap: the LED lights for a moment.', sensor: 'SOUND', pin: '7', vcc: 'VCC', gnd: 'GND', out: 'OUT', then: [led('13', true), println(t('Clap!')), wait(0.5)], otherwise: [led('13', false)] });

/** An analog module on the table: VCC, GND and its analog output to A0, reported over Serial with a threshold LED. */
function analogExample(o: { name: string; key: string; title: string; description: string; sensor: string; out: string; extra?: (b: Bench) => void; below?: boolean }): ExampleProject {
  const b = new Bench();
  const s = b.cat(o.key, 'sensor', 0, 75);
  b.wire(s('VCC'), 'pin:5V', RED);
  b.wire(s('GND'), 'pin:GND', BLACK);
  b.wire(s(o.out), 'pin:A0', GREEN);
  b.led(3, 'blue', 'led', 'pin:13');
  o.extra?.(b);
  return ex({
    name: o.name,
    title: o.title,
    description: o.description,
    boards: UNO,
    extensions: ['sensors'],
    layout: b.layout(),
    workspace: workspace([
      program(forever(set('level', level(o.sensor, 'A0')), println(join(t('level: '), v('level'), t(' %'))), ifThen(cmp(o.below ? 'LT' : 'GT', v('level'), n(50)), [led('13', true)], [led('13', false)]), wait(0.3))),
    ]),
  });
}
const waterLevel = analogExample({ name: 'part-water-level', key: 'water-level', title: 'Water level gauge', description: 'The water level sensor (S to A0) reads how deep it is in water, 0 to 100 %. Above half, the LED lights.', sensor: 'WATER', out: 'S' });
const ldrModule = analogExample({ name: 'part-light-module', key: 'ldr-module', title: 'Light meter', description: 'The light sensor module (AO to A0) reads the room light, 0 to 100 %. In the dark the LED lights.', sensor: 'LDR', out: 'AO', below: true });
const rain = analogExample({
  name: 'part-rain-sensor',
  key: 'rain-board',
  title: 'Rain detector',
  description: 'The rain plate (YL-83) is wired to its board (YL-38), whose AO goes to A0. Wetter plate, higher reading: above half, the LED lights.',
  sensor: 'RAIN',
  out: 'AO',
  extra: (b) => {
    const plate = b.cat('rain-plate', 'plate', 110, 80);
    b.wire(plate('P1'), 'fx:sensor:IN1', YELLOW);
    b.wire(plate('P2'), 'fx:sensor:IN2', YELLOW);
  },
});

const photoresistor = (() => {
  const b = new Bench();
  // The bare GL5528 on the table: leg 1 to 5V, leg 2 to A0, with a 10 kΩ resistor from A0 to GND.
  const ldr = b.cat('ldr-bare', 'ldr', 0, 70);
  const [a, z] = b.resistor(3, 10_000);
  b.ground();
  b.wire(ldr('1'), 'pin:5V', RED);
  b.wire(ldr('2'), a, GREEN);
  b.wire(a.replace('d', 'c'), 'pin:A0', GREEN);
  b.wire(z, 'bb:top-7', BLACK);
  return ex({
    name: 'part-photoresistor',
    title: 'Photoresistor reading',
    description: 'A bare GL5528 photoresistor and a 10 kΩ resistor make a voltage divider on A0. The Serial Monitor shows the reading as the light changes.',
    boards: UNO,
    extensions: ['basic'],
    layout: b.layout(),
    workspace: workspace([program(forever(println(join(t('A0 = '), analog('A0'))), wait(0.3)))]),
  });
})();

const dhtBare = (() => {
  const b = new Bench();
  const s = b.cat('dht11', 'dht', 0, 70);
  b.wire(s('VCC'), 'pin:5V', RED);
  b.wire(s('GND'), 'pin:GND', BLACK);
  b.wire(s('DATA'), 'pin:2', GREEN);
  return ex({
    name: 'part-dht11',
    title: 'Thermometer (DHT11)',
    description: 'A DHT11 on pin 2 measures the temperature and the humidity; the Serial Monitor shows them every 2 seconds.',
    boards: UNO,
    extensions: ['sensors'],
    layout: b.layout(),
    workspace: workspace([
      program(
        forever(
          println(join(t('temperature: '), block('sensor_dht', { fields: { MODEL: 'DHT11', READING: 'TEMP', PIN: '2' } }), t(' C'))),
          println(join(t('humidity: '), block('sensor_dht', { fields: { MODEL: 'DHT11', READING: 'HUM', PIN: '2' } }), t(' %'))),
          wait(2),
        ),
      ),
    ]),
  });
})();

const weatherStation = (() => {
  const b = new Bench();
  const s = b.cat('ky015', 'dht', -60, 75);
  b.wire(s('VCC'), 'pin:5V', RED);
  b.wire(s('GND'), 'pin:GND', BLACK);
  b.wire(s('DATA'), 'pin:2', GREEN);
  const o = b.cat('oled', 'oled', 40, 75);
  b.wire(o('VCC'), 'pin:5V', RED);
  b.wire(o('GND'), 'pin:GND', BLACK);
  b.wire(o('SDA'), 'pin:A4', BLUE);
  b.wire(o('SCL'), 'pin:A5', YELLOW);
  const reading = (r: string) => block('sensor_dht', { fields: { MODEL: 'DHT11', READING: r, PIN: '2' } });
  const write = (text: B, y: number, size: string) => block('oled_print', { fields: { SIZE: size }, inputs: { TEXT: text, X: n(0), Y: n(y) } });
  return ex({
    name: 'part-weather-oled',
    title: 'Weather station (DHT11 module and OLED)',
    description: 'The DHT11 module on pin 2 measures the temperature and humidity; the 0.96" OLED on SDA/SCL shows them.',
    boards: UNO,
    extensions: ['sensors', 'displays'],
    layout: b.layout(),
    workspace: workspace([
      program(
        block('oled_setup', { fields: { ADDR: '0x3C' } }),
        forever(
          block('oled_clear'),
          write(t('Weather'), 0, '1'),
          write(join(reading('TEMP'), t(' C')), 16, '2'),
          write(join(reading('HUM'), t(' %')), 40, '2'),
          wait(2),
        ),
      ),
    ]),
  });
})();

// ───────────────────────────── catalogue: switching

const relay1 = (() => {
  const b = new Bench();
  // The relay switches the COB lamp on the bench supply (5 V): + to COM, NO through a 100 Ω resistor to the lamp, the lamp back to −.
  const r = b.cat('relay-1', 'relay', -40, 85);
  b.wire(r('VCC'), 'pin:5V', RED);
  b.wire(r('GND'), 'pin:GND', BLACK);
  b.wire(r('S'), 'pin:7', GREEN);
  // The bench supply plugged in, switched on, set to 5.00 V with a 0.500 A current limit.
  const psu = b.cat('bench-psu', 'psu', -200, 40, 0, { plugged: true, on: true, volts: 5, amps: 0.5 });
  const lamp = b.cat('led-cob', 'lamp', 70, 85);
  const [from, to] = b.resistor(3, 100);
  b.wire(psu('POS'), r('K1_COM'), RED);
  b.wire(r('K1_NO'), from, RED);
  b.wire(to, lamp('A'), RED);
  b.wire(lamp('K'), psu('NEG'), BLACK);
  return ex({
    name: 'part-relay-1',
    title: 'Relay lamp',
    description: 'Pin 7 switches the 1-channel relay; its contacts switch a COB lamp on the bench power supply (5 V, through a 100 Ω resistor): 2 seconds on, 2 seconds off.',
    boards: UNO,
    extensions: ['actuators'],
    layout: b.layout(),
    workspace: workspace([program(forever(relay('7', true, 'HIGH'), println(t('lamp on')), wait(2), relay('7', false, 'HIGH'), println(t('lamp off')), wait(2)))]),
  });
})();

/** A relay board with `count` channels: each one switches an LED (5V through COM, NO to the LED with its resistor). */
function relayChaser(key: string, count: number, name: string, title: string): ExampleProject {
  const b = new Bench({ breadboard: 'full' });
  const r = b.cat(key, 'relay', 0, 95);
  b.wire(r('VCC'), 'pin:5V', RED);
  b.wire(r('GND'), 'pin:GND', BLACK);
  b.wire('pin:5V', 'bb:top+2', RED);
  const pins = ['4', '5', '6', '7'].slice(0, count);
  const colours = ['red', 'yellow', 'green', 'blue'] as const;
  pins.forEach((pin, i) => {
    b.wire(r(`IN${i + 1}`), `pin:${pin}`, GREEN);
    b.wire(r(`K${i + 1}_COM`), `bb:top+${3 + i}`, RED);
    const hole = b.led(3 + i * 7, colours[i]!, `led-${i + 1}`);
    b.wire(r(`K${i + 1}_NO`), hole, ORANGE);
  });
  const step = (i: number) => [...pins.map((p, k) => relay(p, k === i, 'LOW')), wait(0.5)];
  return ex({
    name,
    title,
    description: `Each of the ${count} relays switches an LED through its COM and NO contacts. Pins ${pins.join(', ')} switch them in turn (these opto-isolated boards switch on LOW).`,
    boards: UNO,
    extensions: ['actuators'],
    layout: b.layout(),
    workspace: workspace([program(forever(...pins.flatMap((_, i) => step(i))))]),
  });
}
const relay2 = relayChaser('relay-2', 2, 'part-relay-2', 'Two relays take turns');
const relay4 = relayChaser('relay-4', 4, 'part-relay-4', 'Four-relay light chaser');

// ───────────────────────────── catalogue: motion

const l298n = (() => {
  const b = new Bench({ breadboard: false });
  const d = b.cat('l298n', 'driver', 0, 80);
  const bat = b.cat('battery-4aa', 'battery', -150, 80);
  const left = b.cat('tt-motor', 'motor-1', 140, 40);
  const right = b.cat('tt-motor', 'motor-2', 140, 120);
  b.wire(bat('BAT+'), d('VIN'), RED);
  b.wire(bat('BAT-'), d('GND'), BLACK);
  b.wire(d('GND'), 'pin:GND', BLACK);
  b.wire(d('IN1'), 'pin:7', ORANGE);
  b.wire(d('IN2'), 'pin:8', YELLOW);
  b.wire(d('ENA'), 'pin:9', PURPLE);
  b.wire(d('IN3'), 'pin:4', ORANGE);
  b.wire(d('IN4'), 'pin:2', YELLOW);
  b.wire(d('ENB'), 'pin:10', PURPLE);
  b.wire(d('OUT1'), left('M1'), RED);
  b.wire(d('OUT2'), left('M2'), BLACK);
  b.wire(d('OUT3'), right('M1'), RED);
  b.wire(d('OUT4'), right('M2'), BLACK);
  const setup = (m: string, in1: string, in2: string, en: string) => block('act_dc_setup', { fields: { MOTOR: m, DRIVER: 'L298N', IN1: in1, IN2: in2, EN: en } });
  const run = (m: string, dir: string, speed: number) => block('act_dc_run', { fields: { MOTOR: m, DIRECTION: dir }, inputs: { SPEED: n(speed) } });
  return ex({
    name: 'part-l298n',
    title: 'Two motors on an L298N',
    description: 'An L298N driver, powered by 4 × AA batteries, runs two TT gear motors: forward, backward, then stop. M1 uses IN1 7, IN2 8, ENA 9; M2 uses IN3 4, IN4 2, ENB 10.',
    boards: UNO,
    extensions: ['actuators'],
    layout: b.layout(),
    workspace: workspace([
      program(
        setup('0', '7', '8', '9'),
        setup('1', '4', '2', '10'),
        forever(
          run('0', 'FORWARD', 80),
          run('1', 'FORWARD', 80),
          wait(1),
          run('0', 'BACKWARD', 60),
          run('1', 'BACKWARD', 60),
          wait(1),
          block('act_dc_stop', { fields: { MOTOR: 'ALL', HOW: 'BRAKE' } }),
          wait(1),
        ),
      ),
    ]),
  });
})();

const uln2003 = (() => {
  const b = new Bench({ breadboard: false });
  const d = b.cat('uln2003', 'driver', 0, 80);
  const m = b.cat('stepper-28byj48', 'stepper', 90, 80);
  b.cat('jst-xh5', 'plug', 20, 135); // the plug on the motor's leads, shown by itself
  // The motor's own leads, in its plug's order: a coil on each output, the red common on the 5 V end.
  b.wire(d('M1'), m('BLUE'), BLUE);
  b.wire(d('M2'), m('PINK'), '#ec407a');
  b.wire(d('M3'), m('YELLOW'), YELLOW);
  b.wire(d('M4'), m('ORANGE'), ORANGE);
  b.wire(d('M5'), m('RED'), RED);
  b.wire(d('VCC'), 'pin:5V', RED);
  b.wire(d('GND'), 'pin:GND', BLACK);
  ['8', '9', '10', '11'].forEach((pin, i) => b.wire(d(`IN${i + 1}`), `pin:${pin}`, [BLUE, PURPLE, YELLOW, ORANGE][i]!));
  // Half-steps: IN1, IN1+IN2, IN2, IN2+IN3, IN3, IN3+IN4, IN4, IN4+IN1.
  const SEQ = [[1, 0, 0, 0], [1, 1, 0, 0], [0, 1, 0, 0], [0, 1, 1, 0], [0, 0, 1, 0], [0, 0, 1, 1], [0, 0, 0, 1], [1, 0, 0, 1]];
  const stepTo = (s: number[]) => [...s.map((on, i) => write(String(8 + i), on === 1)), ms(2)];
  return ex({
    name: 'part-uln2003-stepper',
    title: 'Stepper motor on a ULN2003',
    description: 'The 28BYJ-48 stepper plugs into the ULN2003 board (its JST plug). Pins 8–11 switch its coils in order, a half-step at a time: 4096 half-steps make one turn of its shaft.',
    boards: UNO,
    extensions: ['basic'],
    layout: b.layout(),
    workspace: workspace([program(forever(repeat(64, ...SEQ.flatMap(stepTo)), println(t('another 512 half-steps')), wait(0.5)))]),
  });
})();

const a4988 = (() => {
  const b = new Bench({ breadboard: false });
  const d = b.cat('a4988', 'driver', 0, 80);
  const m = b.cat('nema17', 'motor', 90, 80);
  // Coil A (black, green) on 1A and 1B, coil B (red, blue) on 2A and 2B.
  b.wire(d('1A'), m('BLACK'), BLACK);
  b.wire(d('1B'), m('GREEN'), GREEN);
  b.wire(d('2A'), m('RED'), RED);
  b.wire(d('2B'), m('BLUE'), BLUE);
  const bat = b.cat('bench-psu', 'psu', -170, 60, 0, { plugged: true, on: true, volts: 12, amps: 1.5 });
  b.wire(d('VDD'), 'pin:5V', RED);
  b.wire(d('GND'), 'pin:GND', BLACK);
  b.wire(d('STEP'), 'pin:3', ORANGE);
  b.wire(d('DIR'), 'pin:4', YELLOW);
  b.wire(d('RST'), d('SLP'), PURPLE);
  b.wire(bat('POS'), d('VMOT'), RED);
  b.wire(bat('NEG'), d('GND2'), BLACK);
  const pulse = [write('3', true), ms(2), write('3', false), ms(2)];
  return ex({
    name: 'part-a4988-nema17',
    title: 'NEMA 17 stepper on an A4988',
    description: 'The A4988 driver turns the NEMA 17 one step for each pulse on STEP (pin 3); DIR (pin 4) sets the way. 200 steps is one turn: a turn one way, then back. (The bench supply is set to 12 V with a 1.5 A limit, as a real NEMA 17 needs.)',
    boards: UNO,
    extensions: ['basic'],
    layout: b.layout(),
    workspace: workspace([program(forever(write('4', true), repeat(200, ...pulse), wait(0.5), write('4', false), repeat(200, ...pulse), wait(0.5)))]),
  });
})();

// ───────────────────────────── catalogue: basics

const buttons = (() => {
  const b = new Bench();
  // Six 12 mm buttons on the table: one side to a pin (with its pull-up on), the other to GND.
  const COLOURS = ['red', 'yellow', 'green', 'blue', 'white', 'black'];
  COLOURS.forEach((c, i) => {
    const s = b.cat(`tactile-${c}`, `button-${c}`, -125 + i * 50, 80);
    b.wire(s('1A'), `pin:${2 + i}`, BLUE);
    b.wire(s('2A'), 'pin:GND', BLACK);
  });
  return ex({
    name: 'part-tactile-buttons',
    title: 'Six coloured buttons',
    description: 'Six 12 mm tactile buttons on pins 2 to 7. Press one on the bench and the Serial Monitor says which colour it is; the board LED on pin 13 lights while any is pressed.',
    boards: UNO,
    extensions: ['sensors'],
    layout: b.layout(),
    workspace: workspace([
      program(
        forever(
          led('13', false),
          ...COLOURS.map((c, i) => ifThen(pressed(String(2 + i)), [println(t(`${c} button`)), led('13', true)])),
          ms(100),
        ),
      ),
    ]),
  });
})();

const ledParade = (() => {
  const b = new Bench({ breadboard: 'full' });
  // Ten LEDs on the table, each from a pin through a 220 Ω resistor in the breadboard.
  const KEYS = ['led-red', 'led-yellow', 'led-green', 'led-blue', 'led-white', 'led-warm', 'led-bicolour', 'led-uv', 'led-ir', 'led-2835'];
  b.ground();
  KEYS.forEach((key, i) => {
    const s = b.cat(key, key, -225 + i * 50, 85);
    const [from, to] = b.resistor(2 + i * 6, 220);
    b.wire(`pin:${2 + i}`, from, BLUE);
    b.wire(to, s('A'), ORANGE);
    b.wire(s('K'), 'pin:GND', BLACK);
  });
  return ex({
    name: 'part-led-parade',
    title: 'LED parade',
    description: 'Ten kinds of LED (red, yellow, green, blue, white, warm white, red/green, UV, infrared and an SMD 2835), each on its own pin from 2 to 11 with a 220 Ω resistor, light one after another. The infrared one does not glow to the eye: a phone camera sees it.',
    boards: UNO,
    extensions: ['basic'],
    layout: b.layout(),
    workspace: workspace([program(forever(...KEYS.flatMap((_, i) => [led(String(2 + i), true), ms(200), led(String(2 + i), false)])))]),
  });
})();

const rgbModule = (() => {
  const b = new Bench({ breadboard: false });
  const m = b.cat('rgb-module', 'rgb', 0, 75);
  b.wire(m('R'), 'pin:9', RED);
  b.wire(m('G'), 'pin:10', GREEN);
  b.wire(m('B'), 'pin:11', BLUE);
  b.wire(m('GND'), 'pin:GND', BLACK);
  return ex({
    name: 'part-rgb-module',
    title: 'RGB LED module rainbow',
    description: 'The 5 mm RGB LED module has its own resistors, so its R, G and B pins go straight to pins 9, 10 and 11. It fades through the rainbow.',
    boards: UNO,
    extensions: ['actuators'],
    layout: b.layout(),
    workspace: workspace([
      program(
        forever(
          rgb('9', '10', '11', 255, 0, 0),
          wait(0.4),
          rgb('9', '10', '11', 255, 120, 0),
          wait(0.4),
          rgb('9', '10', '11', 255, 255, 0),
          wait(0.4),
          rgb('9', '10', '11', 0, 255, 0),
          wait(0.4),
          rgb('9', '10', '11', 0, 0, 255),
          wait(0.4),
          rgb('9', '10', '11', 140, 0, 255),
          wait(0.4),
        ),
      ),
    ]),
  });
})();

const rgbBare = (() => {
  const b = new Bench();
  // The 4-leg RGB LED and the 5050 module have no resistors: a 220 Ω resistor from each pin feeds both.
  const bare = b.cat('rgb-bare', 'rgb-bare', -40, 75);
  const smd = b.cat('rgb-5050', 'rgb-5050', 50, 75);
  b.ground();
  (['R', 'G', 'B'] as const).forEach((c, i) => {
    const [from, to] = b.resistor(3 + i * 8, 220);
    b.wire(`pin:${['9', '10', '11'][i]}`, from, [RED, GREEN, BLUE][i]!);
    b.wire(to, bare(c), [RED, GREEN, BLUE][i]!);
    b.wire(to.replace('d', 'c'), smd(c), [RED, GREEN, BLUE][i]!);
  });
  b.wire(bare('GND'), 'pin:GND', BLACK);
  b.wire(smd('GND'), 'pin:GND', BLACK);
  return ex({
    name: 'part-rgb-resistors',
    title: 'RGB LEDs with their resistors',
    description: 'A 4-leg RGB LED and an SMD 5050 RGB module have no resistors of their own: each colour pin (9, 10, 11) goes through a 220 Ω resistor. Both show cyan, magenta and yellow.',
    boards: UNO,
    extensions: ['actuators'],
    layout: b.layout(),
    workspace: workspace([program(forever(rgb('9', '10', '11', 0, 255, 255), wait(0.5), rgb('9', '10', '11', 255, 0, 255), wait(0.5), rgb('9', '10', '11', 255, 255, 0), wait(0.5)))]),
  });
})();

const multimeter = (() => {
  const b = new Bench();
  b.led(3, 'green', 'led', 'pin:13');
  const meter = b.cat('multimeter', 'meter', 110, 70, 0, { dial: 'dcv' });
  // Its probes on the LED's legs: V/Ω on the long leg, COM on GND.
  b.wire(meter('VOHM'), 'bb:a7', RED);
  b.wire(meter('COM'), 'bb:top-8', BLACK);
  return ex({
    name: 'part-multimeter',
    title: 'Measure an LED with the multimeter',
    description: 'The LED on pin 13 turns on and off every 2 seconds. The multimeter is on DC volts with its leads on the LED’s long leg and GND: its screen reads about 2 V while the LED is lit, 0 V while it is off. Turn its dial to try the other ranges.',
    boards: UNO,
    extensions: ['basic'],
    layout: b.layout(),
    workspace: workspace([program(forever(led('13', true), println(t('LED on: measure it now')), wait(2), led('13', false), wait(2)))]),
  });
})();

// ───────────────────────────── the ESP boards

/** Blink an LED (with its resistor) on an ESP board, from its 3.3 V pin `pin`, and say so on Serial. */
function boardBlink(o: { name: string; board: string; title: string; description: string; pin: string; builtin?: boolean; extra?: (b: Bench) => void }): ExampleProject {
  const b = new Bench({ breadboard: 'half' });
  b.led(3, 'green', 'led', `pin:${o.pin}`);
  o.extra?.(b);
  return ex({
    name: o.name,
    title: o.title,
    description: o.description,
    boards: [o.board],
    extensions: ['basic'],
    layout: { ...b.layout(), wires: b.layout().wires.map((w) => (w.from === 'pin:5V' ? { ...w, from: 'pin:3V3' } : w)) },
    workspace: workspace([program(println(t('Hello from the board')), forever(led(o.pin, true), wait(0.5), led(o.pin, false), wait(0.5)))]),
  });
}
const devkitV1 = boardBlink({ name: 'board-esp32-devkit-v1', board: 'esp32-devkit-v1', title: 'Blink on the ESP32 DevKit V1', description: 'An LED with a 220 Ω resistor on D23 (GPIO23) blinks every half second.', pin: '23' });
const nodemcu = boardBlink({ name: 'board-esp8266-nodemcu', board: 'esp8266-nodemcu', title: 'Blink on the NodeMCU (ESP8266)', description: 'An LED with a 220 Ω resistor on D5 (GPIO14) blinks every half second.', pin: '14' });
const s3mini = boardBlink({ name: 'board-esp32-s3-supermini', board: 'esp32-s3-supermini', title: 'Blink on the ESP32-S3 Super Mini', description: 'An LED with a 220 Ω resistor on GPIO4 blinks every half second.', pin: '4' });
const xiao = boardBlink({ name: 'board-xiao-esp32c3', board: 'xiao-esp32c3', title: 'Blink on the XIAO ESP32-C3', description: 'The XIAO has no LED of its own: an LED with a 220 Ω resistor on D2 (GPIO4) blinks every half second.', pin: '4' });
const cam = boardBlink({
  name: 'board-esp32-cam',
  board: 'esp32-cam',
  title: 'Blink on the ESP32-CAM',
  description: 'An LED with a 220 Ω resistor on IO13 blinks. To upload, the ESP32-CAM sits on its ESP32-CAM-MB board (beside it on the bench), which plugs into the computer.',
  pin: '13',
  extra: (b) => void b.cat('esp32-cam-mb', 'mb', 120, 70),
});

/** The catalogue's boards also stand on the table as parts: this one is wired as a second board would be, its GND to the first's. */
const catalogueBoards = (() => {
  const b = new Bench({ breadboard: false });
  const keys = ['esp32-devkit', 'nodemcu', 'esp32-s3-mini', 'xiao-c3', 'esp32-cam'];
  keys.forEach((k, i) => {
    const s = b.cat(k, k, -200 + i * 100, 90);
    b.wire(s(k === 'esp32-cam' ? 'GND_1' : k === 'esp32-devkit' || k === 'nodemcu' ? 'GND_1' : 'GND'), 'pin:GND', BLACK);
  });
  return ex({
    name: 'part-esp-boards',
    title: 'The ESP boards side by side',
    description: 'The ESP32 DevKit V1, NodeMCU, ESP32-S3 Super Mini, XIAO ESP32-C3 and ESP32-CAM on the table, their GNDs joined to the Malkon One, which blinks its LED. To program one of them, choose it as the board (Board, in the parts list).',
    boards: UNO,
    extensions: ['basic'],
    layout: b.layout(),
    workspace: workspace([program(forever(led('13', true), wait(0.5), led('13', false), wait(0.5)))]),
  });
})();

const beepers = (() => {
  const b = new Bench();
  // The buzzer module stands in the breadboard on its pins (GND, +, S in a3, a4, a5); the two alarms lie on the table.
  const m = b.plugged('buzzer-module', 'module', 'bb:a3');
  b.ground();
  b.wire('pin:5V', 'bb:top+1', RED);
  b.wire(`bb:e${m('GND').slice(4)}`, `bb:top-${m('GND').slice(4)}`, BLACK);
  b.wire(`bb:e${m('VCC').slice(4)}`, `bb:top+${m('VCC').slice(4)}`, RED);
  b.wire(`bb:e${m('S').slice(4)}`, 'pin:8', BLUE);
  const big = b.cat('piezo-30', 'alarm-30', -60, 80);
  b.wire(big('POS'), 'pin:9', RED);
  b.wire(big('NEG'), 'pin:GND', BLACK);
  const small = b.cat('piezo-23', 'alarm-23', 60, 80);
  b.wire(small('POS'), 'pin:10', RED);
  b.wire(small('NEG'), 'pin:GND', BLACK);
  const beep = (pin: string, msg: string) => [println(t(msg)), write(pin, true), wait(0.3), write(pin, false), wait(0.3)];
  return ex({
    name: 'part-beepers',
    title: 'Three beepers',
    description: 'The buzzer module in the breadboard (S to pin 8), the 30 mm alarm (pin 9) and the 23 mm alarm (pin 10) beep in turn.',
    boards: UNO,
    extensions: ['actuators'],
    layout: b.layout(),
    workspace: workspace([program(forever(...beep('8', 'module'), ...beep('9', '30 mm alarm'), ...beep('10', '23 mm alarm')))]),
  });
})();

const knobs = (() => {
  const b = new Bench();
  // The 12 mm pot stands in the breadboard (pins 1, 2, 3 in a3, a4, a5); the 16 mm and the panel pot are wired from the table.
  const p12 = b.plugged('pot-12', 'pot-12', 'bb:a3');
  b.ground();
  b.wire('pin:5V', 'bb:top+1', RED);
  b.wire(`bb:e${p12('1').slice(4)}`, `bb:top+${p12('1').slice(4)}`, RED);
  b.wire(`bb:e${p12('3').slice(4)}`, `bb:top-${p12('3').slice(4)}`, BLACK);
  b.wire(`bb:e${p12('2').slice(4)}`, 'pin:A0', GREEN);
  for (const [key, id, x, pin] of [['pot-16', 'pot-16', -70, 'A1'], ['pot-24', 'pot-24', 70, 'A2']] as const) {
    const p = b.cat(key, id, x, 85);
    b.wire(p('1'), 'pin:5V', RED);
    b.wire(p('3'), 'pin:GND', BLACK);
    b.wire(p('2'), `pin:${pin}`, GREEN);
  }
  return ex({
    name: 'part-knobs',
    title: 'Three knobs',
    description: 'Three potentiometers: the 12 mm one in the breadboard (A0), the 16 mm B10K (A1) and the 24 mm panel pot (A2). Turn them and watch the Serial Monitor.',
    boards: UNO,
    extensions: ['sensors'],
    layout: b.layout(),
    workspace: workspace([
      program(forever(println(join(t('A0: '), level('POT', 'A0'), t(' %  A1: '), level('POT', 'A1'), t(' %  A2: '), level('POT', 'A2'), t(' %'))), wait(0.3))),
    ]),
  });
})();

const sonarPan = (() => {
  const b = new Bench({ breadboard: false });
  // The holder stands on the table; jumper wires from the servo's plug: signal to pin 9, + to 5V, − to GND.
  const s = b.cat('sonar-pan', 'pan', 0, 80);
  b.wire(s('SV_SIG'), 'pin:9', ORANGE);
  b.wire(s('SV_VCC'), 'pin:5V', RED);
  b.wire(s('SV_GND'), 'pin:GND', BLACK);
  const turn = (deg: number) => [block('act_servo', { fields: { PIN: '9' }, inputs: { ANGLE: n(deg) } }), wait(0.4)];
  return ex({
    name: 'part-sonar-pan',
    title: 'Ultrasonic sensor sweep',
    description: 'The 9 g servo under the holder (signal to pin 9) sweeps the HC-SR04 from side to side, as a radar scans.',
    boards: UNO,
    extensions: ['actuators'],
    layout: b.layout(),
    workspace: workspace([program(forever(...turn(30), ...turn(90), ...turn(150), ...turn(90)))]),
  });
})();

export const PARTS_EXAMPLES: ExampleProject[] = [
  slideSwitch,
  potDimmer,
  rgbMixer,
  servoSweep,
  ldrLamp,
  distance,
  slotCounter,
  colourDetector,
  fourWheel,
  flame,
  pir,
  touch,
  sound,
  waterLevel,
  ldrModule,
  rain,
  photoresistor,
  dhtBare,
  weatherStation,
  relay1,
  relay2,
  relay4,
  l298n,
  uln2003,
  a4988,
  buttons,
  ledParade,
  rgbModule,
  rgbBare,
  multimeter,
  catalogueBoards,
  devkitV1,
  nodemcu,
  s3mini,
  xiao,
  cam,
  beepers,
  knobs,
  sonarPan,
];
