/**
 * What a program needs on the bench: each part it uses and the board pins it is on. Worked out from the
 * blocks here, and from typed code in `code.ts`; `build.ts` lays either of them out with its wires.
 */
import { isDisabled, walk, type BlockJson, type BoardDefinition, type DataModel, type LedColour, type Stage, type WorkspaceJson } from '@tariro-studio/core';

export type AnalogWhat = 'pot' | 'light' | 'soil' | 'water' | 'rain';
export type DetectorWhat = 'IR' | 'PIR' | 'SOUND' | 'RAIN' | 'TOUCH' | 'LINE' | 'FLAME' | 'SLOT';
export type ArmJointIndex = 0 | 1 | 2 | 3 | 4;

/** A pin is the value a block's pin field holds: '13', 'A0'. */
export type Need =
  | { kind: 'led'; pin: string; colour?: LedColour }
  | { kind: 'traffic-light'; red: string; yellow: string; green: string }
  | { kind: 'rgb'; r: string; g: string; b: string }
  | { kind: 'seven-segment'; pins: string[]; anode: boolean }
  /** `pull` 'up': to GND (the pin's own pull-up is on); 'down': to the supply, with a 10 kΩ resistor to GND. */
  | { kind: 'button'; pin: string; pull: 'up' | 'down' }
  | { kind: 'switch'; pin: string }
  | { kind: 'analog'; pin: string; what: AnalogWhat }
  | { kind: 'buzzer'; pin: string }
  | { kind: 'servo'; pin: string }
  | { kind: 'arm'; joint: ArmJointIndex; pin: string }
  | { kind: 'gripper'; pin: string }
  | { kind: 'detector'; pin: string; what: DetectorWhat }
  | { kind: 'ultrasonic'; trig: string; echo: string }
  | { kind: 'dht'; pin: string; model: 'DHT11' | 'DHT22' }
  | { kind: 'lcd' }
  | { kind: 'oled' }
  | { kind: 'mpu6050' }
  | { kind: 'as5600' }
  | { kind: 'colour'; s0?: string; s1?: string; s2: string; s3: string; out: string }
  | { kind: 'relay'; pin: string; activeHigh: boolean; load?: 'pump' | 'lamp' }
  /** The board's own motor driver. */
  | { kind: 'motor'; side: 'A' | 'B'; load?: 'pump' | 'motor' }
  | { kind: 'driver'; index: number; in1: string; in2: string; en?: string; type: string }
  | { kind: 'step-dir'; step: string; dir: string; en?: string; type: string }
  | { kind: 'stepper-4'; pins: [string, string, string, string] }
  | { kind: 'encoder'; which: string; a: string; b?: string }
  | { kind: 'ir-pair'; left: string; right: string }
  | { kind: 'bluetooth'; rx: string; tx: string }
  | { kind: 'pca'; address: number }
  | { kind: 'pca-servo'; address: number; channel: number }
  | { kind: 'pca-arm'; address: number; channel: number; joint: ArmJointIndex };

export interface Program {
  needs: Need[];
  /** The program drives a two-wheeled robot (its moves are the car's), so its motors belong on a car. */
  car: boolean;
  /** What the program uses that has no part on the bench, each said in a few words. */
  missing: string[];
}

/** What an example knows about its own circuit that its blocks do not say. */
export interface BenchHints {
  ledColours?: Record<string, LedColour>;
  analog?: Record<string, AnalogWhat>;
  /** A slot disc on the car's wheels, a wall in front of it. */
  car?: boolean;
}

export const ANALOG_NAMES: Record<AnalogWhat, string> = { pot: 'potentiometer', light: 'light sensor', soil: 'soil moisture sensor', water: 'water level sensor', rain: 'rain sensor' };
const ANALOG_OF: Record<string, AnalogWhat> = { POT: 'pot', LDR: 'light', SOIL: 'soil', WATER: 'water', RAIN: 'rain' };

/** What a name ("soilPin", "light level") says is on an analog pin. */
export function analogFromName(name: string): AnalogWhat | undefined {
  const s = name.toLowerCase();
  if (/soil|moist|hygro|dryness|dirt/.test(s)) return 'soil';
  if (/ldr|light|photo|bright|dark|lux|sun/.test(s)) return 'light';
  if (/rain/.test(s)) return 'rain';
  if (/water|level.?sensor|depth/.test(s)) return 'water';
  if (/pot|knob|dial|slider|trim/.test(s)) return 'pot';
  return undefined;
}

/** Keeps one part for each job on each pin, in the order the program first uses them. */
export class NeedList {
  readonly list: Need[] = [];
  readonly missing: string[] = [];
  private readonly seen = new Set<string>();

  add(need: Need): void {
    const key = keyOf(need);
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.list.push(need);
  }
  cannot(what: string): void {
    if (!this.missing.includes(what)) this.missing.push(what);
  }
}

function keyOf(n: Need): string {
  switch (n.kind) {
    case 'lcd':
    case 'oled':
    case 'mpu6050':
    case 'as5600':
    case 'bluetooth':
    case 'colour':
    case 'seven-segment':
    case 'ir-pair':
      return n.kind;
    case 'traffic-light':
      return `light:${n.red}:${n.yellow}:${n.green}`;
    case 'rgb':
      return `rgb:${n.r}:${n.g}:${n.b}`;
    case 'ultrasonic':
      return `sonar:${n.trig}:${n.echo}`;
    case 'motor':
      return `motor:${n.side}`;
    case 'driver':
      return `driver:${n.index}`;
    case 'step-dir':
      return `step:${n.step}`;
    case 'stepper-4':
      return `step4:${n.pins.join()}`;
    case 'encoder':
      return `encoder:${n.which}`;
    case 'pca':
      return `pca:${n.address}`;
    case 'pca-servo':
      return `pca:${n.address}:${n.channel}`;
    case 'pca-arm':
      return `pca-arm:${n.joint}`;
    case 'arm':
      return `arm:${n.joint}`;
    default:
      return `pin:${n.pin}`;
  }
}

const MOVES = /^(tariro_drive|robot_(setup|move|turn|go|stop)|auto_|act_dc_drive|cv_steer$|ai_colour_follow$)/;

/** The board's pins in a row, from `first` on ("2" → 2, 3, 4…). */
const pinsFrom = (first: string, n: number): string[] => Array.from({ length: n }, (_, i) => String(Number(first) + i));

/** What the blocks need: the board's program, and the Stage scripts that drive the board. */
export function needsFromBlocks(workspace: WorkspaceJson | undefined, board: BoardDefinition, extra: { stage?: Stage | undefined; dataModels?: readonly DataModel[] | undefined; hints?: BenchHints | undefined } = {}): Program {
  const out = new NeedList();
  const hints = extra.hints ?? {};
  const tops = [workspace, ...(extra.stage?.sprites ?? []).map((s) => s.workspace as WorkspaceJson | undefined), (extra.stage as { workspace?: WorkspaceJson } | undefined)?.workspace].flatMap((w) => (w?.blocks?.blocks ?? []).filter((b) => !isDisabled(b)));
  const names = new Map((workspace?.variables ?? []).map((v) => [v.id, v.name]));
  // A plain "read pin" says nothing of what is on the pin; the variable it is put in often does.
  const named = new Map<BlockJson, string>();
  for (const b of walk(tops)) {
    if (b.type !== 'variables_set') continue;
    const id = (b.fields?.['VAR'] as { id?: string } | undefined)?.id ?? '';
    const v = b.inputs?.['VALUE'];
    for (const inner of walk([v?.block ?? v?.shadow].filter((x): x is BlockJson => !!x))) if (!named.has(inner)) named.set(inner, `${names.get(id) ?? id}`);
  }
  const field = (b: BlockJson, name: string) => String(b.fields?.[name] ?? '');
  const pin = (b: BlockJson, name = 'PIN') => field(b, name);
  const driverPins = board.onboard?.find((o) => o.kind === 'dual-motor-driver')?.pins;
  const motor = (side: 'A' | 'B') => (driverPins ? out.add({ kind: 'motor', side }) : out.cannot(`the Tariro motors (${board.name} has no motor driver)`));

  let moves = false;
  let stops = false;
  const blocks = [...walk(tops)].filter((b) => !isDisabled(b));
  for (const b of blocks) {
    if (MOVES.test(b.type)) moves = true;
    switch (b.type) {
      case 'basic_led':
      case 'basic_led_brightness':
      case 'io_digital_write':
      case 'io_pwm_write':
        out.add({ kind: 'led', pin: pin(b), ...(hints.ledColours?.[pin(b)] ? { colour: hints.ledColours[pin(b)]! } : {}) });
        break;
      case 'act_traffic_light':
        out.add({ kind: 'traffic-light', red: pin(b, 'RED'), yellow: pin(b, 'YELLOW'), green: pin(b, 'GREEN') });
        break;
      case 'act_rgb_led':
        out.add({ kind: 'rgb', r: pin(b, 'R'), g: pin(b, 'G'), b: pin(b, 'B') });
        break;
      case 'act_seven_segment_setup':
        out.add({ kind: 'seven-segment', pins: pinsFrom(field(b, 'FIRST') || '2', 7), anode: field(b, 'KIND') === 'CA' });
        break;
      case 'act_seven_segment_show':
        if (!blocks.some((x) => x.type === 'act_seven_segment_setup')) out.add({ kind: 'seven-segment', pins: pinsFrom('2', 7), anode: false });
        break;
      case 'basic_buzzer':
      case 'io_tone':
      case 'io_no_tone':
        out.add({ kind: 'buzzer', pin: pin(b) });
        break;
      case 'act_servo':
      case 'act_servo_move':
      case 'act_servo_sweep':
        out.add({ kind: 'servo', pin: pin(b) });
        break;
      case 'robot_gripper':
        out.add({ kind: 'gripper', pin: pin(b) });
        break;
      case 'arm_joint_setup':
        out.add({ kind: 'arm', joint: (Number(field(b, 'JOINT')) || 0) as ArmJointIndex, pin: pin(b) });
        break;
      case 'sensor_button_pressed':
        out.add({ kind: 'button', pin: pin(b), pull: 'up' });
        break;
      case 'basic_switch':
        out.add({ kind: 'switch', pin: pin(b) });
        break;
      case 'io_digital_read':
        out.add({ kind: 'button', pin: pin(b), pull: field(b, 'PULL') === 'INPUT_PULLUP' ? 'up' : 'down' });
        break;
      case 'sensor_analog_level':
        out.add({ kind: 'analog', pin: pin(b), what: hints.analog?.[pin(b)] ?? ANALOG_OF[field(b, 'SENSOR')] ?? 'pot' });
        break;
      case 'io_analog_read':
        out.add({ kind: 'analog', pin: pin(b), what: hints.analog?.[pin(b)] ?? analogFromName(named.get(b) ?? '') ?? 'pot' });
        break;
      case 'enc_absolute_analog':
        out.add({ kind: 'analog', pin: pin(b), what: 'pot' });
        break;
      case 'sensor_detect':
        out.add({ kind: 'detector', pin: pin(b), what: (field(b, 'SENSOR') || 'IR') as DetectorWhat });
        break;
      case 'sensor_ultrasonic_cm':
      case 'auto_until_obstacle':
        out.add({ kind: 'ultrasonic', trig: pin(b, 'TRIG'), echo: pin(b, 'ECHO') });
        break;
      case 'sensor_dht':
        out.add({ kind: 'dht', pin: pin(b), model: field(b, 'MODEL') === 'DHT22' ? 'DHT22' : 'DHT11' });
        break;
      case 'sensor_mpu6050':
        out.add({ kind: 'mpu6050' });
        break;
      case 'enc_as5600':
        out.add({ kind: 'as5600' });
        break;
      case 'sensor_colour_setup':
        out.add({ kind: 'colour', s0: pin(b, 'S0'), s1: pin(b, 'S1'), s2: pin(b, 'S2'), s3: pin(b, 'S3'), out: pin(b, 'OUT') });
        break;
      case 'sensor_colour_read':
        // Without its set-up block the program uses S2 on 10, S3 on 11 and OUT on 12.
        if (!blocks.some((x) => x.type === 'sensor_colour_setup')) out.add({ kind: 'colour', s2: '10', s3: '11', out: '12' });
        break;
      case 'act_relay':
        out.add({ kind: 'relay', pin: pin(b), activeHigh: field(b, 'ACTIVE') === 'HIGH' });
        break;
      case 'lcd_setup':
      case 'lcd_print':
      case 'lcd_clear':
        out.add({ kind: 'lcd' });
        break;
      case 'oled_setup':
      case 'oled_print':
      case 'oled_clear':
        out.add({ kind: 'oled' });
        break;
      case 'ble_setup':
        out.add({ kind: 'bluetooth', rx: pin(b, 'RX'), tx: pin(b, 'TX') });
        break;
      case 'tariro_motor_run':
        motor(field(b, 'MOTOR') === 'B' ? 'B' : 'A');
        break;
      case 'tariro_motor_stop':
        stops = true;
        break;
      case 'auto_follow_line':
        out.add({ kind: 'detector', pin: pin(b, 'LEFT'), what: 'LINE' });
        out.add({ kind: 'detector', pin: pin(b, 'RIGHT'), what: 'LINE' });
        break;
      case 'robot_setup':
        if (field(b, 'HAS') !== 'NO' && field(b, 'LEFT') && field(b, 'RIGHT')) {
          out.add({ kind: 'encoder', which: 'LEFT', a: pin(b, 'LEFT') });
          out.add({ kind: 'encoder', which: 'RIGHT', a: pin(b, 'RIGHT') });
        }
        break;
      case 'enc_setup':
        out.add({ kind: 'encoder', which: field(b, 'ENCODER'), a: pin(b, 'PIN_A'), ...(field(b, 'KIND') === 'QUAD' ? { b: pin(b, 'PIN_B') } : {}) });
        break;
      case 'act_dc_setup':
        out.add({ kind: 'driver', index: Number(field(b, 'MOTOR')) || 0, in1: pin(b, 'IN1'), in2: pin(b, 'IN2'), en: pin(b, 'EN'), type: field(b, 'DRIVER') || 'L298N' });
        break;
      case 'act_stepper_setup':
        out.add({ kind: 'step-dir', step: pin(b, 'STEP'), dir: pin(b, 'DIR'), en: pin(b, 'EN'), type: field(b, 'DRIVER') || 'A4988' });
        break;
      case 'pca_setup':
      case 'pca_servo':
      case 'arm_joint_setup_pca': {
        const a = Number(field(b, 'ADDR'));
        const address = Number.isInteger(a) && a >= 0x40 && a <= 0x7f ? a : 0x40;
        const channel = Math.min(15, Math.max(0, Math.trunc(Number(field(b, 'CHANNEL')) || 0)));
        out.add({ kind: 'pca', address });
        if (b.type === 'pca_servo') out.add({ kind: 'pca-servo', address, channel });
        if (b.type === 'arm_joint_setup_pca') out.add({ kind: 'pca-arm', address, channel, joint: (Number(field(b, 'JOINT')) || 0) as ArmJointIndex });
        break;
      }
    }
  }
  // The robot's moves drive both of the board's motors (unless the program set up its own driver).
  if (moves && !out.list.some((n) => n.kind === 'driver')) {
    motor('A');
    motor('B');
  }
  if (stops && driverPins && !out.list.some((n) => n.kind === 'motor')) {
    motor('A');
    motor('B');
  }
  // The sensors a machine learning model reads, by the names the learner gave them.
  const ml = blocks.some((b) => b.type.startsWith('ml_'));
  if (ml)
    for (const m of extra.dataModels ?? []) {
      const [left, right] = [m.inputs.find((i) => /left/i.test(i.name)), m.inputs.find((i) => /right/i.test(i.name))];
      if (moves && left && right && /^A/.test(left.pin) && /^A/.test(right.pin)) {
        out.add({ kind: 'ir-pair', left: left.pin, right: right.pin });
        continue;
      }
      for (const i of m.inputs) out.add(/^A/.test(i.pin) ? { kind: 'analog', pin: i.pin, what: hints.analog?.[i.pin] ?? analogFromName(i.name) ?? 'pot' } : { kind: 'button', pin: i.pin, pull: 'down' });
    }
  return finish(out, moves || !!hints.car);
}

/** What follows from the parts together: a pump for a watering program, a car for one that drives. */
export function finish(out: NeedList, moves: boolean): Program {
  const motors = out.list.filter((n): n is Extract<Need, { kind: 'motor' }> => n.kind === 'motor');
  const relays = out.list.filter((n): n is Extract<Need, { kind: 'relay' }> => n.kind === 'relay');
  const soil = out.list.some((n) => n.kind === 'analog' && n.what === 'soil');
  // Soil moisture and one motor (or one relay): the motor is the pump that waters the plant.
  if (soil && motors.length === 1 && !moves && !motors[0]!.load) motors[0]!.load = 'pump';
  if (soil && relays.length === 1 && motors.length === 0 && !relays[0]!.load) relays[0]!.load = 'pump';
  // Encoders on the left and right wheel, or both of the board's motors: that is the two-wheeled robot.
  const wheels = out.list.some((n) => n.kind === 'encoder' && (n.which === 'LEFT' || n.which === 'RIGHT'));
  if (wheels && motors.length === 1 && !motors[0]!.load) out.add({ kind: 'motor', side: motors[0]!.side === 'A' ? 'B' : 'A' });
  const both = out.list.filter((n) => n.kind === 'motor' && !n.load).length === 2;
  const drives = (both && !soil) || out.list.filter((n) => n.kind === 'driver').length === 2;
  return { needs: out.list, car: moves || drives, missing: out.missing };
}

const DETECTOR_NAMES: Record<DetectorWhat, string> = { IR: 'IR obstacle sensor', PIR: 'Motion sensor (PIR)', SOUND: 'Sound sensor', RAIN: 'Rain sensor', TOUCH: 'Touch sensor', LINE: 'Line sensor', FLAME: 'Flame sensor', SLOT: 'Slot sensor' };

/** What is on each pin, a line each ("pin 7: Motion sensor (PIR)"): what code alone would not say. */
export function pinNotes(program: Program): string[] {
  const out: string[] = [];
  const note = (pin: string | undefined, what: string) => pin !== undefined && out.push(`pin ${pin}: ${what}`);
  for (const n of program.needs)
    switch (n.kind) {
      case 'led':
        note(n.pin, n.colour ? `${n.colour[0]!.toUpperCase()}${n.colour.slice(1)} LED` : 'LED');
        break;
      case 'traffic-light':
        note(n.red, 'Traffic light, red');
        note(n.yellow, 'Traffic light, yellow');
        note(n.green, 'Traffic light, green');
        break;
      case 'rgb':
        note(n.r, 'RGB LED, red');
        note(n.g, 'RGB LED, green');
        note(n.b, 'RGB LED, blue');
        break;
      case 'button':
        note(n.pin, 'Button');
        break;
      case 'switch':
        note(n.pin, 'Switch');
        break;
      case 'analog':
        note(n.pin, `${ANALOG_NAMES[n.what][0]!.toUpperCase()}${ANALOG_NAMES[n.what].slice(1)}`);
        break;
      case 'buzzer':
        note(n.pin, 'Buzzer');
        break;
      case 'servo':
        note(n.pin, 'Servo');
        break;
      case 'gripper':
        note(n.pin, 'Gripper servo');
        break;
      case 'detector':
        note(n.pin, DETECTOR_NAMES[n.what]);
        break;
      case 'relay':
        note(n.pin, n.load === 'pump' ? 'Relay for the water pump' : 'Relay');
        break;
      case 'ultrasonic':
        note(n.trig, 'Ultrasonic sensor, TRIG');
        note(n.echo, 'Ultrasonic sensor, ECHO');
        break;
      case 'dht':
        note(n.pin, `${n.model} sensor`);
        break;
      case 'ir-pair':
        note(n.left, 'IR wall sensor, left');
        note(n.right, 'IR wall sensor, right');
        break;
    }
  return out;
}
