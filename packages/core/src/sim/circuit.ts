/**
 * The Simulation Lab's circuit model: parts joined at named nodes, a 5 V microcontroller board
 * whose pins drive or sense those nodes, and a simulator that solves the circuit each time a
 * pin or an input changes.
 *
 * The simulator implements `LiveBoard`, the same interface the Firmata connection implements.
 * A block program therefore runs unchanged against the virtual circuit: when it writes a pin,
 * the solver decides what the LED on that pin does. Nothing is animated independently of the
 * program.
 *
 * Scope of this first version: 5 V AVR boards (Uno-type and Mega), DC behaviour only, PWM as an
 * average voltage. See `solver.ts` for what the electrical model leaves out.
 */
import type { BoardDefinition } from '../types.js';
import type { LiveBoard } from '../live/firmata.js';
import { GROUND, ledModel, solve, type Element } from './solver.js';

export const SUPPLY = '5V';
export const SUPPLY_VOLTS = 5;
/** Output resistance of an AVR pin, and its internal pull-up. */
const PIN_OHMS = 25;
const PULLUP_OHMS = 35_000;
/** A pin reads HIGH above this voltage (AVR at 5 V: about 0.6·Vcc). */
const HIGH_THRESHOLD = 3.0;
const LOW_THRESHOLD = 1.5;

/**
 * The board's logic: an AVR's pins work at 5 V and read 0–1023; an ESP32's at 3.3 V and read
 * 0–4095 (its 5V pin still gives 5 V, for modules). Its pins are damaged above about 3.6 V.
 */
export interface Logic {
  volts: number;
  adcMax: number;
  pinOhms: number;
  pullupOhms: number;
  /** A pin reads HIGH above this. */
  high: number;
  /** A 3.3 V board's pins: the most they take (undefined on a 5 V board). */
  maxVolts?: number;
  /** Above this a pin is being damaged, on any board (an AVR at 5 V: 5.5 V). */
  pinMaxVolts: number;
}
export function boardLogic(board: BoardDefinition): Logic {
  // The RP2040 (Raspberry Pi Pico) is a 3.3 V part too: about 50 kΩ pull-ups, HIGH above 2 V.
  if (board.family === 'rp2040') return { volts: 3.3, adcMax: 4095, pinOhms: 40, pullupOhms: 50_000, high: 2.0, maxVolts: 3.6, pinMaxVolts: 3.6 };
  return board.family === 'esp32'
    ? { volts: 3.3, adcMax: 4095, pinOhms: 40, pullupOhms: 45_000, high: 0.75 * 3.3, maxVolts: 3.6, pinMaxVolts: 3.6 }
    : { volts: SUPPLY_VOLTS, adcMax: 1023, pinOhms: PIN_OHMS, pullupOhms: PULLUP_OHMS, high: HIGH_THRESHOLD, pinMaxVolts: 5.5 };
}
/** The 3.3 V supply of a 3.3 V board (its 3V3 pins, and what its pull-ups go to). */
export const SUPPLY_3V3 = '3V3';
/** Where a button or a sensor's + goes on this board: 3V3 on a 3.3 V board, else 5V. */
export const logicRail = (board: BoardDefinition): string => (boardLogic(board).maxVolts !== undefined ? SUPPLY_3V3 : SUPPLY);

export type LedColour = 'red' | 'yellow' | 'green' | 'blue' | 'white';
const LED_VF: Record<LedColour, number> = { red: 1.8, yellow: 2.0, green: 2.1, blue: 3.0, white: 3.0 };
/** Above this an ordinary 5 mm LED is being damaged. */
const LED_MAX_MA = 30;
const PIN_MAX_MA = 40;
/**
 * A small yellow "TT" gear motor (130-size, 3–6 V) as a load: about 150 mA at 5 V while running
 * (the stall current is much higher; back-EMF is not modelled). Below about 0.8 V it does not turn.
 */
const DC_MOTOR_OHMS = 33;
const DC_MOTOR_START_VOLTS = 0.8;
/** On-resistance of one side of an H-bridge driver output (TB6612FNG: about 0.5 Ω). */
const BRIDGE_OHMS = 0.5;

interface Base {
  id: string;
  /** Shown to the learner, e.g. "LED on pin 13". */
  label: string;
  /** A practice fault (7f): broken inside, or its legs shorted together. */
  fault?: 'open' | 'short';
}
export type Part =
  | (Base & { kind: 'resistor'; a: string; b: string; ohms: number })
  | (Base & { kind: 'led'; anode: string; cathode: string; colour: LedColour })
  /** Momentary push button: closed while `pressed`. */
  | (Base & { kind: 'button'; a: string; b: string })
  /** Slide switch: stays where it is put. */
  | (Base & { kind: 'switch'; a: string; b: string })
  /** Three-terminal potentiometer; `position` 0…1 moves the wiper from `low` to `high`. */
  | (Base & { kind: 'potentiometer'; high: string; wiper: string; low: string; ohms: number })
  /** Active buzzer: sounds while enough voltage is across it. */
  | (Base & { kind: 'buzzer'; pos: string; neg: string })
  /** A module with a logic input (relay board, detector output): draws little, switches at the logic threshold. */
  | (Base & { kind: 'logic-load'; input: string; activeHigh: boolean })
  /** One channel of a motor driver: `direction` HIGH = forward, `speed` is the PWM enable input. */
  | (Base & { kind: 'motor'; direction: string; speed: string })
  /**
   * One channel of an H-bridge motor driver on the board (the Malkon SMRS's TB6612FNG): `direction`
   * HIGH drives `out1` positive, LOW drives `out2` positive; the PWM duty on `speed` sets the average
   * voltage. Powered from the 5 V supply; the pins only carry logic signals.
   */
  | (Base & { kind: 'h-bridge'; direction: string; speed: string; out1: string; out2: string })
  /** A DC motor wired straight into the circuit: turns forward when `pos` is above `neg`. */
  | (Base & { kind: 'dc-motor'; pos: string; neg: string })
  /** A module that drives its output pin itself (a detector's signal line), set by the learner. */
  | (Base & { kind: 'signal'; output: string; activeHigh: boolean })
  /** Common-cathode RGB LED: three LEDs (red, green, blue) sharing the − leg. */
  | (Base & { kind: 'rgb-led'; r: string; g: string; b: string; cathode: string })
  /** Hobby servo: the signal sets the angle; it needs 5 V and GND on its other two wires. */
  | (Base & { kind: 'servo'; signal: string; pos: string; neg: string })
  /** Light sensor (LDR): its resistance falls as the light the learner sets rises. */
  | (Base & { kind: 'ldr'; a: string; b: string })
  /**
   * FC-51 IR obstacle sensor: an IR LED and photodiode into an LM393 comparator. OUT is pulled up
   * to VCC (10 kΩ) and pulled LOW while something is nearer than the range set on its trimmer
   * (about 2–30 cm; the learner sets how far the nearest thing is).
   */
  | (Base & { kind: 'ir-obstacle'; vcc: string; gnd: string; out: string; rangeCm: number })
  /**
   * HC-SR04 ultrasonic distance sensor: a 10 µs pulse on TRIG sends 40 kHz sound; ECHO then goes
   * HIGH (to VCC) for 58 µs per centimetre to the nearest thing (2–400 cm). Needs 5 V.
   */
  | (Base & { kind: 'ultrasonic'; vcc: string; trig: string; echo: string; gnd: string })
  /**
   * Slot (fork) optocoupler speed sensor with an LM393: OUT is HIGH while something blocks the slot,
   * LOW while light passes. A slotted disc turning in it gives `slots` pulses a turn.
   */
  | (Base & { kind: 'speed-sensor'; vcc: string; gnd: string; out: string; slots: number })
  /** A 9 V (PP3) battery on its snap: red lead +, black lead −. */
  | (Base & { kind: 'battery'; pos: string; neg: string });

export interface Circuit {
  parts: Part[];
}

/** What a part is doing right now. */
export interface PartState {
  /** Voltage across the part (or at its input), volts. */
  volts: number;
  /** Current through it, milliamps. */
  milliamps: number;
  /** LED brightness 0…1; buzzer and logic loads: 1 when on; motors: speed −1…1 (negative = backwards). */
  level: number;
  /** For parts the learner operates: button/switch closed, signal active (0/1), potentiometer position or light level 0…1. */
  input?: number;
  /** RGB LED: the brightness of red, green and blue, 0…1. */
  rgb?: [number, number, number];
  /** Servo: its angle, 0…180 degrees. */
  angle?: number;
  /** Distance sensors: how far the nearest thing is, cm. Speed sensor: the disc's speed, RPM. */
  amount?: number;
  problem?: string;
}

export interface PinState {
  mode: 'unused' | 'output' | 'pwm' | 'servo' | 'input' | 'input_pullup';
  volts: number;
  /** Current the pin supplies (positive) or sinks (negative), milliamps. */
  milliamps: number;
}

export interface SimState {
  parts: Record<string, PartState>;
  pins: Record<string, PinState>;
  /** Total current drawn from the 5 V supply, milliamps. */
  supplyMilliamps: number;
  /** Voltage of every circuit node (pins, 5V, GND and the nets between parts), volts. */
  nodes: Record<string, number>;
  problems: string[];
}

/** Node name of a board pin: digital pin number, with analog channels numbered after the digital pins. */
export const pinNode = (pin: number): string => `D${pin}`;
export function analogBase(board: BoardDefinition): number {
  return Math.max(...board.pins.digital) + 1;
}
/** "13" or "A0" (as stored in pin fields) → node name. */
export function nodeOfPinField(board: BoardDefinition, value: string): string | undefined {
  const analog = /^A(\d+)$/.exec(value);
  if (analog) return pinNode(analogBase(board) + Number(analog[1]));
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? pinNode(n) : undefined;
}
/** Node name → the label printed on the board ("13", "A0"). */
export function pinLabel(board: BoardDefinition, node: string): string {
  const n = Number(node.slice(1));
  const base = analogBase(board);
  if (n >= base) return `A${n - base}`;
  const printed = board.pins.labels?.[String(n)];
  return printed ? `${printed} (GPIO${n})` : String(n);
}

interface Drive {
  mode: PinState['mode'];
  /** Output level 0…1 (1 = 5 V). PWM uses the duty cycle. */
  level: number;
}

/** The two legs a shorted part joins. */
function faultLegs(p: Part): [string, string] | undefined {
  switch (p.kind) {
    case 'resistor':
    case 'button':
    case 'switch':
    case 'ldr':
      return [p.a, p.b];
    case 'led':
      return [p.anode, p.cathode];
    case 'buzzer':
    case 'dc-motor':
      return [p.pos, p.neg];
    case 'potentiometer':
      return [p.high, p.low];
    case 'rgb-led':
      return [p.r, p.cathode];
    case 'servo':
    case 'battery':
      return [p.pos, p.neg];
    case 'ir-obstacle':
    case 'ultrasonic':
    case 'speed-sensor':
      return [p.vcc, p.gnd];
    default:
      return undefined;
  }
}

/** Sensor modules (datasheet figures): what they draw, and the voltage they need to work. */
const MODULE = {
  'ir-obstacle': { ohms: 250, minVolts: 3.0 }, // about 20 mA at 5 V (IR LED, comparator, two LEDs)
  ultrasonic: { ohms: 333, minVolts: 4.5 }, // about 15 mA; the HC-SR04 is a 5 V part
  'speed-sensor': { ohms: 330, minVolts: 3.0 }, // about 15 mA
} as const;
/** How far each sensor's slider reaches: the FC-51 sees up to about 60 cm of open space, the HC-SR04 measures 2–400 cm, a disc turns at up to 600 RPM. */
export const SENSOR_SPAN = { 'ir-obstacle': 60, ultrasonic: 400, 'speed-sensor': 600 } as const;
/** A fresh alkaline 9 V battery: about 9.4 V with no load, and about 1.7 Ω inside (it sags as it delivers current). */
export const BATTERY_VOLTS = 9.4;
const BATTERY_OHMS = 1.7;
type ModuleKind = keyof typeof MODULE;
const isModule = (p: Part): p is Extract<Part, { kind: ModuleKind }> => p.kind in MODULE;

/** Share of a 20 ms servo frame a pulse for `angle` takes (the Servo library's 544–2400 µs). */
const servoDuty = (angle: number) => (0.544 + (angle / 180) * (2.4 - 0.544)) / 20;
/** A light sensor's resistance: about 1 MΩ in the dark, 10 kΩ in a room, 200 Ω in bright light. */
export const ldrOhms = (light: number): number => 10 ** (6 - 3.7 * Math.min(Math.max(light, 0), 1));

export class CircuitSimulator implements LiveBoard {
  private readonly drives = new Map<string, Drive>();
  /** Learner-operated inputs by part id. */
  private readonly inputs = new Map<string, number>();
  /** Where each servo is pointing (it stays there when the signal stops). */
  private readonly servoAngles = new Map<string, number>();
  /** Sensor modules with enough voltage to work (from the last solve). */
  private readonly moduleOn = new Map<string, boolean>();
  /** Slot sensors with something held in the slot by the learner. */
  private readonly slotBlocked = new Set<string>();
  /** Milliseconds, for things that change with time (a slotted disc turning). The simulation sets it to its own clock. */
  clock: () => number = () => Date.now();
  private state: SimState;
  private listener: ((state: SimState) => void) | undefined;

  readonly logic: Logic;

  constructor(
    readonly circuit: Circuit,
    readonly board: BoardDefinition,
  ) {
    for (const p of circuit.parts) if (p.kind === 'potentiometer' || p.kind === 'ldr') this.inputs.set(p.id, 0.5);
    // Nothing in front of the IR sensor; something 1 m from the ultrasonic one; the disc standing still.
    for (const p of circuit.parts) if (p.kind === 'ir-obstacle') this.inputs.set(p.id, 1);
    for (const p of circuit.parts) if (p.kind === 'ultrasonic') this.inputs.set(p.id, 100 / SENSOR_SPAN.ultrasonic);
    this.logic = boardLogic(board);
    this.state = this.compute();
  }

  /** Called with the new state whenever the circuit changes. */
  onChange(listener: ((state: SimState) => void) | undefined): void {
    this.listener = listener;
  }

  getState(): SimState {
    return this.state;
  }

  /** Operate a part: button or switch (0 open, 1 closed), signal (0/1), potentiometer (0…1). */
  /** Hold something in a slot sensor's slot (true), or take it out. */
  setSlotBlocked(partId: string, blocked: boolean): void {
    if (blocked) this.slotBlocked.add(partId);
    else this.slotBlocked.delete(partId);
    this.update();
  }

  /** Is the slot sensor's or IR sensor's OUT HIGH now? (IR: HIGH = nothing in range; slot: HIGH = slot blocked.) */
  private outHigh(p: Extract<Part, { kind: 'ir-obstacle' | 'speed-sensor' }>, input: number): boolean {
    if (p.kind === 'ir-obstacle') return input * SENSOR_SPAN['ir-obstacle'] > p.rangeCm;
    if (this.slotBlocked.has(p.id)) return true;
    const rpm = input * SENSOR_SPAN['speed-sensor'];
    if (rpm <= 0) return false;
    // Half a slot period light, half dark: `slots` pulses a turn.
    const halfPeriods = Math.floor((this.clock() / 1000) * (rpm / 60) * p.slots * 2);
    return halfPeriods % 2 === 1;
  }

  /** Is a slotted disc turning in a slot sensor (so its output changes with time)? */
  discTurning(): boolean {
    return this.circuit.parts.some((p) => p.kind === 'speed-sensor' && (this.inputs.get(p.id) ?? 0) > 0);
  }

  /** HC-SR04s with TRIG and ECHO on board pins (for the chip emulator, which times the echo itself). */
  ultrasonics(): Array<{ trig: number; echo: number }> {
    return this.circuit.parts.flatMap((p) => (p.kind === 'ultrasonic' && /^D\d+$/.test(p.trig) && /^D\d+$/.test(p.echo) ? [{ trig: Number(p.trig.slice(1)), echo: Number(p.echo.slice(1)) }] : []));
  }

  /** Working slot sensors with OUT on a board pin (for the chip emulator, which pulses the pin itself). */
  slotSensors(): Array<{ pin: number; rpm: number; slots: number; blocked: boolean }> {
    return this.circuit.parts.flatMap((p) =>
      p.kind === 'speed-sensor' && /^D\d+$/.test(p.out) && this.moduleOn.get(p.id) && !p.fault
        ? [{ pin: Number(p.out.slice(1)), rpm: (this.inputs.get(p.id) ?? 0) * SENSOR_SPAN['speed-sensor'], slots: p.slots, blocked: this.slotBlocked.has(p.id) }]
        : [],
    );
  }

  /**
   * What an HC-SR04 measures, in cm, for a program that triggers `trig` and times `echo`; 0 when no
   * working sensor is wired to those pins, or nothing is in its 2–400 cm range (no echo comes back).
   */
  distanceCm(trig: number, echo: number): number {
    const p = this.circuit.parts.find((q) => q.kind === 'ultrasonic' && q.trig === pinNode(trig) && q.echo === pinNode(echo));
    if (!p || !this.moduleOn.get(p.id) || p.fault) return 0;
    const cm = (this.inputs.get(p.id) ?? 0) * SENSOR_SPAN.ultrasonic;
    // Its resolution is about 3 mm; nearer than 2 cm it cannot hear the echo apart from the sound it sent.
    return cm < 2 || cm > 400 ? 0 : Math.round(cm * 3) / 3;
  }

  setInput(partId: string, value: number): void {
    this.inputs.set(partId, Math.min(Math.max(value, 0), 1));
    this.update();
  }

  /** Back to power-on: every pin unused, buttons released. Switch and potentiometer positions stay. */
  reset(): void {
    this.drives.clear();
    for (const p of this.circuit.parts) if (p.kind === 'button') this.inputs.delete(p.id);
    this.update();
  }

  private update(): void {
    this.state = this.compute();
    this.listener?.(this.state);
  }

  /**
   * The circuit's parts as solver elements. `powered: false` leaves out everything that makes
   * its own voltage (sensor modules), as an ohmmeter needs.
   */
  private partElements(powered: boolean): Element[] {
    const els: Element[] = [];
    for (const p of this.circuit.parts) {
      const input = this.inputs.get(p.id) ?? 0;
      // Practice faults (7f): a broken part passes no current; a shorted one joins its first two legs.
      if (p.fault === 'open') continue;
      if (p.fault === 'short') {
        const legs = faultLegs(p);
        if (legs) els.push({ type: 'R', id: p.id, a: legs[0], b: legs[1], ohms: 0.05 });
        continue;
      }
      switch (p.kind) {
        case 'resistor':
          els.push({ type: 'R', id: p.id, a: p.a, b: p.b, ohms: p.ohms });
          break;
        case 'led':
          els.push({ type: 'D', id: p.id, anode: p.anode, cathode: p.cathode, ...ledModel(LED_VF[p.colour]) });
          break;
        case 'button':
        case 'switch':
          if (input >= 0.5) els.push({ type: 'R', id: p.id, a: p.a, b: p.b, ohms: 0.05 });
          break;
        case 'potentiometer': {
          els.push({ type: 'R', id: `${p.id}:top`, a: p.high, b: p.wiper, ohms: Math.max(p.ohms * (1 - input), 1) });
          els.push({ type: 'R', id: `${p.id}:bottom`, a: p.wiper, b: p.low, ohms: Math.max(p.ohms * input, 1) });
          break;
        }
        case 'buzzer':
          els.push({ type: 'R', id: p.id, a: p.pos, b: p.neg, ohms: 250 });
          break;
        case 'dc-motor':
          els.push({ type: 'R', id: p.id, a: p.pos, b: p.neg, ohms: DC_MOTOR_OHMS });
          break;
        case 'h-bridge': {
          els.push({ type: 'R', id: `${p.id}:dir`, a: p.direction, b: GROUND, ohms: 100_000 });
          els.push({ type: 'R', id: `${p.id}:speed`, a: p.speed, b: GROUND, ohms: 100_000 });
          const { forward, duty } = this.bridge(p);
          // Each output is a source behind the driver's on-resistance: the low side is held at 0 V (brake).
          const out = [
            [p.out1, forward ? duty : 0],
            [p.out2, forward ? 0 : duty],
          ] as const;
          // With the power off (an ohmmeter) the outputs are open.
          if (powered)
            out.forEach(([node, level], i) => {
              els.push({ type: 'V', id: `${p.id}:${i + 1}:drive`, pos: `${p.id}:${i + 1}:src`, neg: GROUND, volts: level * SUPPLY_VOLTS });
              els.push({ type: 'R', id: `${p.id}:${i + 1}`, a: `${p.id}:${i + 1}:src`, b: node, ohms: BRIDGE_OHMS });
            });
          break;
        }
        case 'logic-load':
          els.push({ type: 'R', id: p.id, a: p.input, b: GROUND, ohms: 10_000 });
          break;
        case 'motor':
          els.push({ type: 'R', id: `${p.id}:dir`, a: p.direction, b: GROUND, ohms: 100_000 });
          els.push({ type: 'R', id: `${p.id}:speed`, a: p.speed, b: GROUND, ohms: 100_000 });
          break;
        case 'rgb-led':
          for (const [c, node] of [['r', p.r], ['g', p.g], ['b', p.b]] as const) els.push({ type: 'D', id: `${p.id}:${c}`, anode: node, cathode: p.cathode, ...ledModel(LED_VF[c === 'r' ? 'red' : c === 'g' ? 'green' : 'blue']) });
          break;
        case 'servo':
          // The signal is a logic input; the motor at rest draws about 10 mA from its supply.
          els.push({ type: 'R', id: `${p.id}:signal`, a: p.signal, b: p.neg, ohms: 10_000 });
          els.push({ type: 'R', id: p.id, a: p.pos, b: p.neg, ohms: 470 });
          break;
        case 'ldr':
          els.push({ type: 'R', id: p.id, a: p.a, b: p.b, ohms: ldrOhms(input) });
          break;
        case 'ir-obstacle':
        case 'speed-sensor': {
          // Supply draw, and OUT pulled up to VCC; the comparator pulls OUT down when its output is LOW.
          els.push({ type: 'R', id: p.id, a: p.vcc, b: p.gnd, ohms: MODULE[p.kind].ohms });
          els.push({ type: 'R', id: `${p.id}:pullup`, a: p.vcc, b: p.out, ohms: 10_000 });
          if (powered && this.moduleOn.get(p.id) && !this.outHigh(p, input)) els.push({ type: 'R', id: `${p.id}:sink`, a: p.out, b: p.gnd, ohms: 30 });
          break;
        }
        case 'ultrasonic':
          // TRIG is an input; ECHO is driven LOW between measurements (it is HIGH only during one).
          els.push({ type: 'R', id: p.id, a: p.vcc, b: p.gnd, ohms: MODULE.ultrasonic.ohms });
          els.push({ type: 'R', id: `${p.id}:trig`, a: p.trig, b: p.gnd, ohms: 10_000 });
          if (powered && this.moduleOn.get(p.id)) els.push({ type: 'R', id: `${p.id}:echo`, a: p.echo, b: p.gnd, ohms: 100 });
          break;
        case 'battery':
          if (!powered) break;
          els.push({ type: 'V', id: `${p.id}:cell`, pos: `${p.id}:src`, neg: p.neg, volts: BATTERY_VOLTS });
          els.push({ type: 'R', id: p.id, a: `${p.id}:src`, b: p.pos, ohms: BATTERY_OHMS });
          // Not joined to anything else, a battery still has a voltage to GND (keeps the solver defined).
          els.push({ type: 'R', id: `${p.id}:float`, a: p.neg, b: GROUND, ohms: 100e6 });
          break;
        case 'signal': {
          if (!powered) break;
          const high = (input >= 0.5) === p.activeHigh;
          // A module on the board's logic supply: its output swings to 5 V on an AVR, 3.3 V on an ESP32.
          els.push({ type: 'V', id: `${p.id}:src`, pos: `${p.id}:out`, neg: GROUND, volts: high ? this.logic.volts : 0 });
          els.push({ type: 'R', id: p.id, a: `${p.id}:out`, b: p.output, ohms: 1000 });
          break;
        }
      }
    }
    return els;
  }

  /** What the program asks of a driver channel: direction from its pin, speed from the duty on its enable pin. */
  private bridge(p: Extract<Part, { kind: 'h-bridge' }>): { forward: boolean; duty: number } {
    const dir = this.drives.get(p.direction);
    const speed = this.drives.get(p.speed);
    const outputs = (d: Drive | undefined) => d && (d.mode === 'output' || d.mode === 'pwm');
    return { forward: !outputs(dir) || dir!.level >= 0.5, duty: outputs(speed) ? speed!.level : 0 };
  }

  /**
   * Ohmmeter: resistance between two nodes with the power off, the way a real meter must be
   * used. A small test voltage (0.3 V) is applied, so LEDs read as open, as they do on most
   * meters. Infinity means no path ("OL" on a meter).
   */
  measureResistance(a: string, b: string): number {
    if (a === b) return 0;
    const TEST = 0.3;
    const sol = solve([...this.partElements(false), { type: 'V', id: 'ohmmeter', pos: a, neg: b, volts: TEST }], b);
    const amps = sol.amps['ohmmeter'] ?? 0;
    return amps > 1e-10 ? TEST / amps : Infinity;
  }

  private compute(): SimState {
    const { logic } = this;
    const els: Element[] = [{ type: 'V', id: 'supply', pos: SUPPLY, neg: GROUND, volts: SUPPLY_VOLTS }];
    const problems: string[] = [];
    // A 3.3 V board has a 3V3 supply too; its pull-ups go there, not to the 5V pin.
    const pullTo = logicRail(this.board);
    if (pullTo === SUPPLY_3V3) els.push({ type: 'V', id: 'supply3v3', pos: SUPPLY_3V3, neg: GROUND, volts: logic.volts });
    // Pins: an output is a source behind the pin's resistance; a pull-up is a resistor to the logic supply.
    for (const [node, d] of this.drives) {
      if (d.mode === 'output' || d.mode === 'pwm' || d.mode === 'servo') {
        els.push({ type: 'V', id: `drive:${node}`, pos: `${node}:src`, neg: GROUND, volts: (d.mode === 'servo' ? servoDuty(d.level * 180) : d.level) * logic.volts });
        els.push({ type: 'R', id: `pin:${node}`, a: `${node}:src`, b: node, ohms: logic.pinOhms });
      } else if (d.mode === 'input_pullup') els.push({ type: 'R', id: `pin:${node}`, a: pullTo, b: node, ohms: logic.pullupOhms });
    }
    // A sensor module works only with enough voltage across it, which the solve itself decides:
    // solve, see which modules have their voltage, and solve again if that changed what they do.
    let sol = solve([...els, ...this.partElements(true)]);
    for (let round = 0; round < 3; round++) {
      let changed = false;
      for (const p of this.circuit.parts)
        if (isModule(p)) {
          const on = (sol.volts[p.vcc] ?? 0) - (sol.volts[p.gnd] ?? 0) >= MODULE[p.kind].minVolts;
          if (this.moduleOn.get(p.id) !== on) {
            this.moduleOn.set(p.id, on);
            changed = true;
          }
        }
      if (!changed) break;
      sol = solve([...els, ...this.partElements(true)]);
    }
    if (!sol.converged) problems.push('The simulator could not settle this circuit; the values shown may be wrong.');
    const v = (node: string) => sol.volts[node] ?? 0;
    const mA = (id: string) => (sol.amps[id] ?? 0) * 1000;

    const parts: Record<string, PartState> = {};
    for (const p of this.circuit.parts) {
      const input = this.inputs.get(p.id) ?? 0;
      let s: PartState;
      switch (p.kind) {
        case 'resistor':
          s = { volts: v(p.a) - v(p.b), milliamps: mA(p.id), level: 0 };
          break;
        case 'led': {
          const i = mA(p.id);
          // The eye is far from linear; a square root makes 2 mA look clearly lit, as it does in real life.
          s = { volts: v(p.anode) - v(p.cathode), milliamps: i, level: Math.min(Math.sqrt(Math.max(i, 0) / 20), 1) };
          if (i > LED_MAX_MA) s.problem = `${p.label}: ${Math.round(i)} mA is too much and would damage it. It needs a resistor in series.`;
          break;
        }
        case 'button':
        case 'switch':
          s = { volts: v(p.a) - v(p.b), milliamps: mA(p.id), level: 0, input };
          break;
        case 'potentiometer':
          s = { volts: v(p.wiper), milliamps: mA(`${p.id}:top`), level: 0, input };
          break;
        case 'buzzer': {
          const across = v(p.pos) - v(p.neg);
          s = { volts: across, milliamps: mA(p.id), level: across > 2.5 ? 1 : 0 };
          break;
        }
        case 'dc-motor': {
          const across = v(p.pos) - v(p.neg);
          const speed = Math.min(Math.max((Math.abs(across) - DC_MOTOR_START_VOLTS) / (SUPPLY_VOLTS - DC_MOTOR_START_VOLTS), 0), 1);
          s = { volts: across, milliamps: mA(p.id), level: Math.sign(across) * speed };
          if ([p.pos, p.neg].some((n) => this.drives.has(n)) && Math.abs(s.milliamps) > PIN_MAX_MA)
            s.problem = `${p.label}: a pin cannot power a motor (it needs about ${Math.round(Math.abs(s.milliamps))} mA). Use a motor driver or a transistor.`;
          break;
        }
        case 'h-bridge': {
          const { forward, duty } = this.bridge(p);
          s = { volts: v(p.out1) - v(p.out2), milliamps: Math.abs(mA(`${p.id}:1`)), level: forward ? duty : -duty };
          break;
        }
        case 'logic-load': {
          const high = v(p.input) > HIGH_THRESHOLD;
          s = { volts: v(p.input), milliamps: mA(p.id), level: high === p.activeHigh && (high || this.drives.has(p.input)) ? 1 : 0 };
          break;
        }
        case 'motor': {
          const forward = v(p.direction) > (this.logic.high + LOW_THRESHOLD * (this.logic.volts / SUPPLY_VOLTS)) / 2;
          const duty = Math.min(Math.max(v(p.speed) / SUPPLY_VOLTS, 0), 1);
          s = { volts: v(p.speed), milliamps: 0, level: forward ? duty : -duty };
          break;
        }
        case 'signal':
          s = { volts: v(p.output), milliamps: mA(p.id), level: input >= 0.5 ? 1 : 0, input };
          break;
        case 'rgb-led': {
          const i = (['r', 'g', 'b'] as const).map((c) => mA(`${p.id}:${c}`));
          const rgb = i.map((x) => Math.min(Math.sqrt(Math.max(x, 0) / 20), 1)) as [number, number, number];
          s = { volts: Math.max(v(p.r), v(p.g), v(p.b)) - v(p.cathode), milliamps: i.reduce((a, b) => a + Math.max(b, 0), 0), level: Math.max(...rgb), rgb };
          if (i.some((x) => x > LED_MAX_MA)) s.problem = `${p.label}: ${Math.round(Math.max(...i))} mA is too much for one colour and would damage it. Each colour leg needs its own resistor.`;
          break;
        }
        case 'servo': {
          const powered = v(p.pos) - v(p.neg) > 4;
          const drive = this.drives.get(p.signal);
          // From the program: the angle it asked for ("servo" blocks), or the width of the pulses (the Servo library in C++).
          let angle = this.servoAngles.get(p.id) ?? 90;
          if (powered && drive?.mode === 'servo') angle = drive.level * 180;
          else if (powered && drive?.mode === 'pwm') {
            const pulseMs = drive.level * 20;
            if (pulseMs > 0.4 && pulseMs < 2.7) angle = Math.min(180, Math.max(0, ((pulseMs - 0.544) / (2.4 - 0.544)) * 180));
          }
          this.servoAngles.set(p.id, angle);
          s = { volts: v(p.pos) - v(p.neg), milliamps: mA(p.id), level: angle / 180, angle };
          if (!powered && drive) s.problem = `${p.label}: it has no power. Its red wire goes to 5V and its brown wire to GND.`;
          break;
        }
        case 'ldr':
          s = { volts: v(p.a) - v(p.b), milliamps: mA(p.id), level: input, input };
          break;
        case 'ir-obstacle':
        case 'ultrasonic':
        case 'speed-sensor': {
          const across = v(p.vcc) - v(p.gnd);
          const on = !!this.moduleOn.get(p.id);
          const amount = Math.round(input * SENSOR_SPAN[p.kind] * 10) / 10;
          // Level: the IR sensor 1 while it sees something (its LED lights); the slot sensor 1 while OUT is HIGH; the ultrasonic one 1 while working.
          const level = !on ? 0 : p.kind === 'ultrasonic' ? 1 : p.kind === 'ir-obstacle' ? Number(!this.outHigh(p, input)) : Number(this.outHigh(p, input));
          s = { volts: across, milliamps: mA(p.id), level, input, amount };
          if (across < -0.5) s.problem = `${p.label}: VCC and GND are swapped. That can damage the module: VCC goes to 5V, GND to GND.`;
          else if (!on && across > 0.5) s.problem = `${p.label}: only ${across.toFixed(1)} V across it. It needs ${p.kind === 'ultrasonic' ? '5 V' : 'at least 3.3 V'} on VCC.`;
          else if (on && p.kind === 'ultrasonic' && logic.maxVolts !== undefined && /^D\d+$/.test(p.echo))
            s.problem = `${p.label}: its ECHO pulse is ${across.toFixed(1)} V, more than ${this.board.name}'s pins take (3.3 V). Put a voltage divider on ECHO (for example 1 kΩ from ECHO, 2 kΩ to GND).`;
          break;
        }
        case 'battery': {
          const amps = mA(p.id);
          s = { volts: v(p.pos) - v(p.neg), milliamps: amps, level: 1 };
          if (amps > 1000) s.problem = `${p.label}: ${(amps / 1000).toFixed(1)} A flows: its + and − are joined (a short circuit). The battery gets hot and runs flat in minutes.`;
          else if (amps > 300) s.problem = `${p.label}: ${Math.round(amps)} mA is more than a 9 V battery gives for long; it sags and runs flat quickly.`;
          break;
        }
      }
      if (s.problem) problems.push(s.problem);
      // A faulty part (7f) does not light, sound or turn, whatever current a short carries through it.
      if (p.fault) s = { ...s, level: 0, ...(s.rgb ? { rgb: [0, 0, 0] as [number, number, number] } : {}) };
      parts[p.id] = s;
    }

    const pins: Record<string, PinState> = {};
    for (const [node, d] of this.drives) {
      const current = d.mode === 'output' || d.mode === 'pwm' || d.mode === 'servo' ? mA(`drive:${node}`) : 0;
      pins[node] = { mode: d.mode, volts: v(node), milliamps: current };
      if (Math.abs(current) > PIN_MAX_MA) problems.push(`Pin ${pinLabel(this.board, node)} carries ${Math.round(Math.abs(current))} mA. More than ${PIN_MAX_MA} mA can damage the board.`);
    }
    // Too much voltage on a pin: 5 V on a 3.3 V board (a button or a module wired to the 5V pin), or a 9 V battery on any.
    for (const [name, volts] of Object.entries(sol.volts))
      if (/^D\d+$/.test(name) && (volts > logic.pinMaxVolts || volts < -0.5))
        problems.push(
          volts < 0
            ? `Pin ${pinLabel(this.board, name)} gets ${volts.toFixed(1)} V, below GND. That can damage the board: check the battery's + and −.`
            : `Pin ${pinLabel(this.board, name)} gets ${volts.toFixed(1)} V. ${this.board.name} pins take at most ${logic.volts} V: more can damage the board. ${logic.maxVolts !== undefined ? 'Wire it to 3.3 V logic, or through a voltage divider.' : 'A battery goes to the board through VIN or the power jack, never to a pin.'}`,
        );
    // Node voltages, without the solver's internal points (a pin's source behind its resistance).
    const nodes: Record<string, number> = {};
    for (const [name, volts] of Object.entries(sol.volts)) if (!/:(src|out)$/.test(name)) nodes[name] = volts;
    return { parts, pins, supplyMilliamps: mA('supply'), nodes, problems };
  }

  private drive(pin: number, mode: Drive['mode'], level: number): void {
    this.drives.set(pinNode(pin), { mode, level });
    this.update();
  }

  // ───────── LiveBoard: what the block program does to the board ─────────

  async digitalWrite(pin: number, on: boolean): Promise<void> {
    this.drive(pin, 'output', on ? 1 : 0);
  }

  async analogWrite(pin: number, value: number): Promise<void> {
    this.drive(pin, 'pwm', Math.min(Math.max(value, 0), 255) / 255);
  }

  async servoWrite(pin: number, angle: number): Promise<void> {
    this.drive(pin, 'servo', Math.min(Math.max(angle, 0), 180) / 180);
  }

  async digitalRead(pin: number, pullup: boolean): Promise<boolean> {
    const node = pinNode(pin);
    const mode = pullup ? 'input_pullup' : 'input';
    if (this.drives.get(node)?.mode !== mode) this.drive(pin, mode, 0);
    // A turning slotted disc changes the slot sensor's output by itself: look again now.
    else if (this.discTurning()) this.update();
    const volts = this.state.pins[node]?.volts ?? 0;
    // Between the thresholds a real pin is undefined; report LOW, as a floating input usually reads on the bench.
    return volts > this.logic.high;
  }

  async analogRead(channel: number): Promise<number> {
    const pin = analogBase(this.board) + channel;
    const node = pinNode(pin);
    if (this.drives.get(node)?.mode !== 'input') this.drive(pin, 'input', 0);
    const { volts: full, adcMax } = this.logic;
    const volts = Math.min(Math.max(this.state.pins[node]?.volts ?? 0, 0), full);
    return Math.round((volts / full) * adcMax);
  }

  async analogPin(channel: number): Promise<number | undefined> {
    return channel < this.board.pins.analog.length ? analogBase(this.board) + channel : undefined;
  }
}
