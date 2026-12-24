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
import { LCD_ADDRESS, LcdController, type LcdView } from './lcd.js';
import { PCA9685_ADDRESS, Pca9685, SERVO_MIN_VOLTS, servoAngleOfPulse } from './pca9685.js';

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
  // The ESP8266: a 3.3 V chip with one 10-bit ADC (the NodeMCU's A0 reads 0–3.3 V through a divider).
  if (board.family === 'esp8266') return { volts: 3.3, adcMax: 1023, pinOhms: 40, pullupOhms: 45_000, high: 0.75 * 3.3, maxVolts: 3.6, pinMaxVolts: 3.6 };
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
/** A common through-hole resistor is rated a quarter of a watt. */
const RESISTOR_MAX_W = 0.25;
/** A current as people say it: "25 mA", "1.4 A", or past 10 A a short circuit (the solver's number means nothing there). */
const currentText = (mA: number): string => (mA > 10_000 ? 'a short-circuit current' : mA >= 1000 ? `${(mA / 1000).toFixed(1)} A` : `${Math.round(mA)} mA`);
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
  | (Base & { kind: 'ir-obstacle'; vcc: string; gnd: string; out: string; rangeCm: number; /** OUT HIGH while it detects (a learner's active-high sensor); the FC-51 is active-low. */ activeHigh?: boolean })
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
  /** A 9 V (PP3) battery on its snap: red lead +, black lead −. Or another pack: its open-circuit `volts` and inside `ohms`. */
  | (Base & { kind: 'battery'; pos: string; neg: string; volts?: number; ohms?: number })
  /** Traffic light module: red, yellow and green LEDs, each with its own resistor on the module, cathodes joined to GND. */
  | (Base & { kind: 'traffic-light'; r: string; y: string; g: string; gnd: string })
  /**
   * 16×2 character LCD on an I²C backpack (PCF8574T at 0x27): 4.7 kΩ pull-ups from SDA and SCL to
   * VCC on the backpack; the program talks to it over the board's I²C pins.
   */
  | (Base & { kind: 'lcd'; gnd: string; vcc: string; sda: string; scl: string })
  /**
   * Resistive soil moisture sensor: a fork probe and an LM393 comparator board. The probe and a
   * 10 kΩ resistor divide VCC, so AO falls as the soil gets wetter; DO goes LOW (its LED lights)
   * when AO falls below the voltage set on the trimmer.
   */
  | (Base & { kind: 'soil-moisture'; vcc: string; gnd: string; dout: string; aout: string })
  /** Mini submersible water pump (3–5 V DC): a small DC motor and impeller; red wire +, black −. */
  | (Base & { kind: 'water-pump'; pos: string; neg: string })
  /**
   * TCS3200 colour sensor: S0/S1 set the output scaling (L L off, L H 2 %, H L 20 %, H H 100 %),
   * S2/S3 the filter (L L red, L H blue, H L clear, H H green); OUT is a square wave whose frequency
   * rises with the light of that colour; OE LOW enables OUT. Four white LEDs light the object.
   */
  | (Base & { kind: 'colour-sensor'; s0: string; s1: string; oe: string; gnd: string; s3: string; s2: string; out: string; vcc: string })
  /**
   * PCA9685 16-channel PWM servo driver board at 0x40: its logic (VCC, GND, SDA, SCL, with 10 kΩ
   * pull-ups on the board) wherever the learner wired them; the servos on its channels take their
   * power from V+ (`vplus`: the V+ pin and screw terminal, with whatever is wired there).
   */
  | (Base & { kind: 'pca9685'; vcc: string; gnd: string; sda: string; scl: string; vplus: string; address?: number })
  /**
   * One channel of a relay module: its coil is energised while IN is HIGH (`activeHigh`, the 1-channel
   * transistor boards) or LOW (the opto-isolated 2- and 4-channel boards, whose IN is pulled up). Energised,
   * COM joins NO; otherwise COM joins NC. VCC and GND power the module (about 70 mA a coil).
   */
  | (Base & { kind: 'relay'; input: string; vcc: string; gnd: string; com: string; no: string; nc: string; activeHigh: boolean })
  /**
   * One channel of a two-input H-bridge (the L298N): OUT1 follows IN1 and OUT2 follows IN2 (HIGH = the
   * supply on VCC less about 1.4 V, LOW = GND) while EN is HIGH or PWM; with EN LOW both outputs are off.
   * EN left unwired is the board's jumper: always on.
   */
  | (Base & { kind: 'driver-channel'; in1: string; in2: string; en?: string; out1: string; out2: string; vcc: string; gnd: string })
  /** A ULN2003 board driving a 28BYJ-48: the motor takes a half-step each time the pattern on IN1–IN4 moves round one place. */
  | (Base & { kind: 'stepper-driver'; ins: [string, string, string, string]; vcc: string; gnd: string; stepsPerTurn: number })
  /** A STEP/DIR stepper driver (A4988) with its motor: one step for each rising edge on STEP, the way DIR says; EN HIGH turns it off. */
  | (Base & { kind: 'step-dir'; step: string; dir: string; en?: string; vcc: string; gnd: string; stepsPerTurn: number })
  /** A DHT11 temperature and humidity sensor: DATA (with its pull-up) answers the program's reads. */
  | (Base & { kind: 'dht'; vcc: string; data: string; gnd: string })
  /** A 0.96" SSD1306 OLED on I²C (0x3C): shows what the program writes. */
  | (Base & { kind: 'oled'; vcc: string; gnd: string; sda: string; scl: string })
  /**
   * A bench power supply (CV/CC): while `on`, + is `volts` above − until the load draws `amps`, then it
   * holds `amps` and the voltage falls (CC). + and − float; GND is the case's earth.
   */
  | (Base & { kind: 'bench-supply'; pos: string; neg: string; gnd: string; volts: number; amps: number; on: boolean })
  /** A multimeter on the bench: what its dial is set to decides what it does between its jacks. */
  | (Base & { kind: 'meter'; a: string; com: string; vohm: string; dial: MeterDial });

/** A multimeter's dial positions (as on the bench's meter, from OFF clockwise). */
export const METER_DIALS = ['off', 'acv', 'dcv', 'mv', 'ohm', 'cont', 'diode', 'aca', 'dca'] as const;
export type MeterDial = (typeof METER_DIALS)[number];
/** A bench supply's output resistance (its leads and sense), ohms. */
const SUPPLY_OHMS = 0.02;
/** A meter on a volts range: 10 MΩ between V/Ω and COM. On an amps range: its 50 mΩ shunt between A and COM. */
const METER_V_OHMS = 10e6;
const METER_SHUNT_OHMS = 0.05;

export interface Circuit {
  parts: Part[];
}

/** The node of a PCA9685's V+ terminal (the servos' power), and of one of its channels' PWM pins. */
export const pcaPower = (pcaId: string): string => `${pcaId}:V+`;
export const pcaChannel = (pcaId: string, channel: number): string => `${pcaId}:ch${channel}`;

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
  /** Distance sensors: how far the nearest thing is, cm. Speed sensor: the disc's speed, RPM. Pump: litres an hour. Colour sensor: OUT's frequency, Hz. */
  amount?: number;
  /** LCD: what it shows. */
  lcd?: LcdView;
  /** OLED: the text on it, each with where it starts (pixels) and its size. */
  oled?: Array<{ text: string; x: number; y: number; size: number }>;
  /** Relay: energised (COM to NO). Stepper: how far it has turned, in steps. */
  on?: boolean;
  steps?: number;
  /** Traffic light: the red, yellow and green LEDs' brightness, 0…1. */
  lights?: [number, number, number];
  /** PCA9685: each channel's pulse width, µs (0 when off). */
  channels?: number[];
  /** With Safety mode off: the part was pushed past its limit and burnt out. It stays broken until it is replaced. */
  burnt?: boolean;
  /** With Safety mode off: a battery short-circuited, getting hot. */
  hot?: boolean;
  /** Bench supply: holding its current limit (CC) instead of its voltage (CV). */
  cc?: boolean;
  /** Multimeter on Ω, continuity or diode: what it measures between its jacks, ohms (Infinity: open, "OL"). */
  ohms?: number;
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
/** The simulator pin an analog channel reads: its own pin after the digital ones, or its GPIO on a board whose A0… are GPIOs. */
export function analogPinNumber(board: BoardDefinition, channel: number): number {
  const gpio = board.pins.analogShared ? board.pins.analogGpio?.[`A${channel}`] : undefined;
  return gpio ?? analogBase(board) + channel;
}
/** "13" or "A0" (as stored in pin fields) → node name. */
export function nodeOfPinField(board: BoardDefinition, value: string): string | undefined {
  const analog = /^A(\d+)$/.exec(value);
  if (analog) return pinNode(analogPinNumber(board, Number(analog[1])));
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? pinNode(n) : undefined;
}
/** Node name → the label printed on the board ("13", "A0"). */
export function pinLabel(board: BoardDefinition, node: string): string {
  const n = Number(node.slice(1));
  const base = analogBase(board);
  if (n >= base) return `A${n - base}`;
  const shared = board.pins.analogShared ? Object.entries(board.pins.analogGpio ?? {}).find(([, g]) => g === n)?.[0] : undefined;
  if (shared && !board.pins.labels?.[String(n)]) return `${shared} (GPIO${n})`;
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
    case 'lcd':
    case 'soil-moisture':
    case 'colour-sensor':
    case 'pca9685':
      return [p.vcc, p.gnd];
    case 'water-pump':
      return [p.pos, p.neg];
    case 'traffic-light':
      return [p.r, p.gnd];
    default:
      return undefined;
  }
}

/** Sensor modules (datasheet figures): what they draw, and the voltage they need to work. */
const MODULE = {
  'ir-obstacle': { ohms: 250, minVolts: 3.0 }, // about 20 mA at 5 V (IR LED, comparator, two LEDs)
  ultrasonic: { ohms: 333, minVolts: 4.5 }, // about 15 mA; the HC-SR04 is a 5 V part
  'speed-sensor': { ohms: 330, minVolts: 3.0 }, // about 15 mA
  // The LCD: about 20 mA of backlight and a little logic. Its contrast is set for 5 V: below about 4 V the characters fade out.
  lcd: { ohms: 220, minVolts: 4.0 },
  // The PCA9685's logic and its power LED: about 10 mA; it works from 2.3 V.
  pca9685: { ohms: 500, minVolts: 2.3 },
  'soil-moisture': { ohms: 1000, minVolts: 3.0 }, // the power LED and the comparator, about 5 mA
  'colour-sensor': { ohms: 170, minVolts: 2.7 }, // about 30 mA, mostly its four white LEDs; the TCS3200 works from 2.7 V
  relay: { ohms: 2000, minVolts: 3.5 }, // its LEDs and driver; each coil adds about 70 mA while energised
  'driver-channel': { ohms: 1000, minVolts: 4.5 }, // the L298N's logic; it needs at least about 4.5 V on its supply
  'stepper-driver': { ohms: 1000, minVolts: 4.0 }, // the ULN2003 board's LEDs
  'step-dir': { ohms: 1000, minVolts: 3.0 }, // the A4988's logic (VDD 3–5.5 V)
  dht: { ohms: 2000, minVolts: 3.0 }, // about 2.5 mA; the DHT11 works from 3 V
  oled: { ohms: 500, minVolts: 3.0 }, // about 10 mA with half the pixels lit
} as const;
/** The traffic light module's resistor on each LED (a typical value for these modules). */
const TRAFFIC_OHMS = 220;
/** The backpack's pull-ups on SDA and SCL. */
const I2C_PULLUP_OHMS = 4700;
/** The PCF8574T answers on I²C from about 2.5 V. */
const PCF8574_MIN_VOLTS = 2.5;
/** A mini submersible pump: about 180 mA at 5 V, 80–120 litres an hour; it starts at about 2 V. */
const PUMP_OHMS = 28;
const PUMP_START_VOLTS = 2.0;
export const PUMP_LITRES_PER_HOUR = 100;
/**
 * The soil probe's resistance: very high in dry air (AO reads near the top), about 50 kΩ in dry soil,
 * about 4 kΩ in water (AO reads about a third of VCC), from the moisture the learner sets (0…1).
 */
export const soilProbeOhms = (moisture: number): number => 10 ** (6.3 - 2.7 * Math.min(Math.max(moisture, 0), 1));
const SOIL_DIVIDER_OHMS = 10_000;
/** The TCS3200's select pins are CMOS inputs: HIGH above 2 V (they read LOW when left unconnected, through the module). */
const COLOUR_HIGH_VOLTS = 2.0;
/** One colour channel's frequency for a white card at 100 % scaling (about 16 kHz at 20 %, as Arduino sketches measure), Hz. */
const COLOUR_FULL_HZ = 80_000;
/** How far each sensor's slider reaches: the FC-51 sees up to about 60 cm of open space, the HC-SR04 measures 2–400 cm, a disc turns at up to 600 RPM. */
export const SENSOR_SPAN = { 'ir-obstacle': 60, ultrasonic: 400, 'speed-sensor': 600 } as const;
/** A fresh alkaline 9 V battery: about 9.4 V with no load, and about 1.7 Ω inside (it sags as it delivers current). */
export const BATTERY_VOLTS = 9.4;
const BATTERY_OHMS = 1.7;
type ModuleKind = keyof typeof MODULE;
/** An object's colour as the sensor sees it: red, green and blue reflectance, 0…1. */
export type Rgb = [number, number, number];
/** Colours to hold in front of the colour sensor. */
export const SAMPLE_COLOURS: Record<string, Rgb> = { white: [1, 1, 1], red: [0.9, 0.08, 0.08], green: [0.1, 0.75, 0.15], blue: [0.08, 0.2, 0.9], yellow: [0.95, 0.85, 0.1], black: [0.03, 0.03, 0.03] };
/**
 * The TCS3200's OUT frequency for the select pins' levels and the object in front (Hz; 0 when S0
 * and S1 are both LOW, which powers it down). Each filter also lets a little of the other colours
 * through, as real ones do.
 */
export function colourFrequency(rgb: Rgb, s0: boolean, s1: boolean, s2: boolean, s3: boolean): number {
  const scale = s0 ? (s1 ? 1 : 0.2) : s1 ? 0.02 : 0;
  if (!scale) return 0;
  const [r, g, b] = rgb;
  const seen = (own: number, a: number, c: number) => 0.04 + 0.96 * (0.85 * own + 0.075 * (a + c));
  const channel = !s2 && !s3 ? seen(r, g, b) : !s2 && s3 ? seen(b, r, g) : s2 && !s3 ? 1.8 * (0.04 + 0.96 * ((r + g + b) / 3)) : seen(g, r, b);
  return scale * (COLOUR_FULL_HZ * channel + 10);
}
const isModule = (p: Part): p is Extract<Part, { kind: ModuleKind }> => p.kind in MODULE;

/** Share of a 20 ms servo frame a pulse for `angle` takes (the Servo library's 544–2400 µs). */
const servoDuty = (angle: number) => (0.544 + (angle / 180) * (2.4 - 0.544)) / 20;
/** A light sensor's resistance: about 1 MΩ in the dark, 10 kΩ in a room, 200 Ω in bright light. */
export const ldrOhms = (light: number): number => 10 ** (6 - 3.7 * Math.min(Math.max(light, 0), 1));
/** A DHT11's readings from its slider (0…1): 0–50 °C (whole degrees), and humidity that falls as it warms, 20–90 %. */
export const dhtTemperature = (input: number): number => Math.round(Math.min(Math.max(input, 0), 1) * 50);
export const dhtHumidity = (input: number): number => Math.round(90 - Math.min(Math.max(input, 0), 1) * 70);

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
  /** Node voltages of the last solve (the colour sensor reads its select pins from them). */
  private lastVolts: Record<string, number> = {};
  /** Each LCD's controller (what it has been sent). */
  private readonly lcds = new Map<string, LcdController>();
  private readonly pcas = new Map<string, Pca9685>();
  /** PCA9685 boards the program tried to reach that did not answer (miswired). */
  private readonly pcaUnanswered = new Set<string>();
  /** PCA9685 addresses the program used that no board on the bench has (said once each). */
  private readonly pcaMissing = new Set<number>();
  /** The address an I²C transfer from the chip (i2cStart) is open to; its bytes then come one by one. */
  private i2cOpen: number | undefined;
  /** What is in front of each colour sensor. */
  private readonly colours = new Map<string, Rgb>();
  /** Steppers: where each has turned to (steps), and what was on its inputs last (to see the next step). */
  private readonly stepperAt = new Map<string, { steps: number; last: number | undefined }>();
  /** Each OLED's text (it keeps it until cleared or powered off). */
  /** A bench supply in CC: the voltage it gives to hold its current limit (missing: its set voltage). */
  private readonly supplyOut = new Map<string, number>();
  private readonly oleds = new Map<string, Array<{ text: string; x: number; y: number; size: number }>>();
  /** Milliseconds, for things that change with time (a slotted disc turning). The simulation sets it to its own clock. */
  clock: () => number = () => Date.now();
  /**
   * Safety mode (on by default): too much current is a warning and nothing breaks. Off: an LED or a
   * resistor pushed past its limit burns out, as the real part would, and stays broken (no current,
   * no light) until it is replaced with replaceBurnt(); a shorted battery gets hot.
   */
  private safety = true;
  private readonly burnt = new Map<string, string>();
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
    // A pump starts in its cup of water; soil starts fairly dry; a white card is in front of a colour sensor.
    for (const p of circuit.parts) if (p.kind === 'water-pump') this.inputs.set(p.id, 1);
    for (const p of circuit.parts) if (p.kind === 'soil-moisture') this.inputs.set(p.id, 0.3);
    for (const p of circuit.parts) if (p.kind === 'colour-sensor') this.colours.set(p.id, SAMPLE_COLOURS['white']!);
    this.logic = boardLogic(board);
    this.state = this.compute();
  }

  /**
   * Turn a bench supply's knobs, press its power button or pull its plug, or turn a meter's dial, while
   * the circuit runs (the circuit is not rebuilt, so a running program carries on).
   */
  setInstrument(partId: string, settings: { volts?: number; amps?: number; on?: boolean; dial?: MeterDial }): void {
    const p = this.circuit.parts.find((q) => q.id === partId);
    if (!p || (p.kind !== 'bench-supply' && p.kind !== 'meter')) return;
    const before = JSON.stringify(p);
    if (p.kind === 'bench-supply') Object.assign(p, { volts: settings.volts ?? p.volts, amps: settings.amps ?? p.amps, on: settings.on ?? p.on });
    else if (settings.dial) p.dial = settings.dial;
    if (JSON.stringify(p) !== before) this.update();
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
    if (p.kind === 'ir-obstacle') return (input * SENSOR_SPAN['ir-obstacle'] > p.rangeCm) !== !!p.activeHigh;
    if (this.slotBlocked.has(p.id)) return true;
    const rpm = input * SENSOR_SPAN['speed-sensor'];
    if (rpm <= 0) return false;
    // Half a slot period light, half dark: `slots` pulses a turn.
    const halfPeriods = Math.floor((this.clock() / 1000) * (rpm / 60) * p.slots * 2);
    return halfPeriods % 2 === 1;
  }

  /** Is a slotted disc turning in a slot sensor, or a colour sensor sending its square wave (so an output changes with time)? */
  discTurning(): boolean {
    return this.circuit.parts.some((p) => (p.kind === 'speed-sensor' && (this.inputs.get(p.id) ?? 0) > 0) || (p.kind === 'colour-sensor' && this.moduleOn.get(p.id)));
  }

  /** Hold an object of this colour in front of a colour sensor. */
  setColour(partId: string, rgb: Rgb): void {
    this.colours.set(partId, rgb);
    this.update();
  }

  /** A select pin's level at the colour sensor, from a solve's node voltages. */
  private colourLevels(p: Extract<Part, { kind: 'colour-sensor' }>, volts: (node: string) => number): { s: [boolean, boolean, boolean, boolean]; enabled: boolean } {
    const high = (node: string) => volts(node) - volts(p.gnd) > COLOUR_HIGH_VOLTS;
    return { s: [high(p.s0), high(p.s1), high(p.s2), high(p.s3)], enabled: !high(p.oe) };
  }

  /** The colour sensor's OUT frequency now, Hz (0 when it is off, powered down or OE is HIGH). */
  private colourHz(p: Extract<Part, { kind: 'colour-sensor' }>, volts: (node: string) => number): number {
    if (!this.moduleOn.get(p.id) || p.fault) return 0;
    const { s, enabled } = this.colourLevels(p, volts);
    return enabled ? colourFrequency(this.colours.get(p.id) ?? SAMPLE_COLOURS['white']!, ...s) : 0;
  }

  /**
   * Colour sensors with OUT on a board pin, for the chip emulator, which makes the square wave
   * itself: each select pin is a board pin (the chip's own level counts at once) or a fixed level
   * (wired to a supply or GND).
   */
  colourSensors(): Array<{ out: number; select: Array<{ pin: number } | { level: boolean }>; hz(levels: boolean[]): number }> {
    const v = (node: string) => this.state.nodes[node] ?? 0;
    return this.circuit.parts.flatMap((p) => {
      if (p.kind !== 'colour-sensor' || !/^D\d+$/.test(p.out) || !this.moduleOn.get(p.id) || p.fault) return [];
      const rgb = this.colours.get(p.id) ?? SAMPLE_COLOURS['white']!;
      const select = [p.s0, p.s1, p.s2, p.s3, p.oe].map((node) => (/^D\d+$/.test(node) && this.drives.has(node) ? { pin: Number(node.slice(1)) } : { level: v(node) - v(p.gnd) > COLOUR_HIGH_VOLTS }));
      return [{ out: Number(p.out.slice(1)), select, hz: (l: boolean[]) => (l[4] ? 0 : colourFrequency(rgb, !!l[0], !!l[1], !!l[2], !!l[3])) }];
    });
  }

  /**
   * How long OUT stays LOW in one period (µs) on the colour sensor whose OUT is on `pin`, as
   * pulseIn(pin, LOW) measures it; 0 when no working sensor is there or no pulse comes within 50 ms.
   */
  colourPulseUs(pin: number): number {
    const p = this.circuit.parts.find((q): q is Extract<Part, { kind: 'colour-sensor' }> => q.kind === 'colour-sensor' && q.out === pinNode(pin));
    if (!p) return 0;
    const hz = this.colourHz(p, (n) => this.state.nodes[n] ?? 0);
    return hz > 10 ? 1e6 / (2 * hz) : 0;
  }

  /** The LCDs that answer at `address` on the board's I²C pins (powered, SDA and SCL on the right pins). */
  private i2cDevices(address: number): Array<Extract<Part, { kind: 'lcd' }>> {
    const bus = this.board.pins.i2c;
    if (!bus || address !== LCD_ADDRESS) return [];
    const sda = nodeOfPinField(this.board, String(bus.sda));
    const scl = nodeOfPinField(this.board, String(bus.scl));
    const v = (node: string) => this.state.nodes[node] ?? 0;
    return this.circuit.parts.filter((p): p is Extract<Part, { kind: 'lcd' }> => p.kind === 'lcd' && !p.fault && p.sda === sda && p.scl === scl && v(p.vcc) - v(p.gnd) >= PCF8574_MIN_VOLTS);
  }

  /** The PCA9685 boards that answer at `address` (logic powered, SDA and SCL on the board's I²C pins). */
  private i2cPcas(address: number): Array<Extract<Part, { kind: 'pca9685' }>> {
    const bus = this.board.pins.i2c;
    if (!bus) return [];
    const sda = nodeOfPinField(this.board, String(bus.sda));
    const scl = nodeOfPinField(this.board, String(bus.scl));
    const v = (node: string) => this.state.nodes[node] ?? 0;
    // Each board answers at its own address (0x40 plus its closed jumpers).
    return this.circuit.parts.filter((p): p is Extract<Part, { kind: 'pca9685' }> => p.kind === 'pca9685' && (p.address ?? PCA9685_ADDRESS) === address && !p.fault && p.sda === sda && p.scl === scl && v(p.vcc) - v(p.gnd) >= MODULE.pca9685.minVolts);
  }

  private pcaOf(id: string): Pca9685 {
    let chip = this.pcas.get(id);
    if (!chip) this.pcas.set(id, (chip = new Pca9685()));
    return chip;
  }

  /** A PCA9685's state: its channels' pulses, and whether its servos have power to follow them. */
  private pcaState(p: Extract<Part, { kind: 'pca9685' }>, across: number, milliamps: number, servoVolts = (this.state.nodes[p.vplus] ?? 0) - (this.state.nodes[p.gnd] ?? 0)): PartState {
    const chip = this.pcas.get(p.id);
    const powered = across >= MODULE.pca9685.minVolts;
    const s: PartState = { volts: across, milliamps, level: powered ? 1 : 0, amount: Math.round(servoVolts * 10) / 10, channels: powered && chip ? chip.pulses() : Array<number>(16).fill(0) };
    if (this.pcaUnanswered.has(p.id)) s.problem = this.pcaWiringProblem(p, across);
    else if (powered && chip && !chip.sleeping && servoVolts < SERVO_MIN_VOLTS)
      s.problem = `${p.label}: the servos on it have no power. Wire a battery pack (4 × AA) to its V+ screw terminal: red + to V+, black − to GND.`;
    return s;
  }

  /** Why the program cannot reach a PCA9685: what is not wired as the I²C bus needs. */
  private pcaWiringProblem(p: Extract<Part, { kind: 'pca9685' }>, across: number): string {
    const bus = this.board.pins.i2c;
    const name = (node: string | undefined) => (node ? pinLabel(this.board, node) : '?');
    const sda = bus ? nodeOfPinField(this.board, String(bus.sda)) : undefined;
    const scl = bus ? nodeOfPinField(this.board, String(bus.scl)) : undefined;
    const missing: string[] = [];
    if (across < MODULE.pca9685.minVolts) missing.push(`VCC to ${logicRail(this.board) === SUPPLY_3V3 ? '3V3' : '5V'} and GND to GND`);
    if (p.sda !== sda) missing.push(`SDA to pin ${name(sda)}`);
    if (p.scl !== scl) missing.push(`SCL to pin ${name(scl)}`);
    return `${p.label}: the program talks to it at address 0x${(p.address ?? PCA9685_ADDRESS).toString(16)} but it does not answer. Wire ${missing.length ? missing.join(', ') : 'its SDA and SCL to the board’s SDA and SCL'}.`;
  }

  /** The program addressed the PCA9685: if none answered, say why on each board on the bench (once). */
  private notePcaReach(address: number, answered: boolean): void {
    const boards = this.circuit.parts.filter((q): q is Extract<Part, { kind: 'pca9685' }> => q.kind === 'pca9685' && (q.address ?? PCA9685_ADDRESS) === address);
    if (!boards.length) {
      // A PCA9685 address no board on the bench has: its address jumpers are probably not set to match.
      const any = this.circuit.parts.some((q) => q.kind === 'pca9685');
      if (any && address >= 0x40 && address <= 0x7f && !this.pcaMissing.has(address)) {
        this.pcaMissing.add(address);
        const message = `The program talks to a PCA9685 at 0x${address.toString(16)}, but no board on the bench has that address. Close its address jumpers to match: 0x40, plus A0 = 1, A1 = 2, A2 = 4, A3 = 8, A4 = 16, A5 = 32.`;
        this.state = { ...this.state, problems: [...this.state.problems, message] };
        this.listener?.(this.state);
      }
      return;
    }
    const change = boards.filter((q) => this.pcaUnanswered.has(q.id) === answered);
    if (!change.length) return;
    for (const q of change) {
      if (answered) this.pcaUnanswered.delete(q.id);
      else this.pcaUnanswered.add(q.id);
    }
    const parts = { ...this.state.parts };
    const v = (node: string) => this.state.nodes[node] ?? 0;
    for (const q of boards) if (parts[q.id]) parts[q.id] = this.pcaState(q, v(q.vcc) - v(q.gnd), parts[q.id]!.milliamps);
    const before = new Set(Object.values(this.state.parts).flatMap((x) => (x.problem ? [x.problem] : [])));
    const problems = [...this.state.problems.filter((m) => !before.has(m)), ...Object.values(parts).flatMap((x) => (x.problem ? [x.problem] : []))];
    this.state = { ...this.state, parts, problems: [...new Set(problems)] };
    this.listener?.(this.state);
  }

  /** A servo's signal from a PCA9685 channel (its node is "<pca id>:ch<n>"). */
  private pcaChannelOf(signal: string): { pca: Extract<Part, { kind: 'pca9685' }>; channel: number } | undefined {
    const m = /^(.+):ch(\d{1,2})$/.exec(signal);
    if (!m) return undefined;
    const pca = this.circuit.parts.find((q): q is Extract<Part, { kind: 'pca9685' }> => q.kind === 'pca9685' && q.id === m[1]);
    return pca ? { pca, channel: Number(m[2]) } : undefined;
  }

  /** A servo on a PCA9685 channel: it follows that channel's pulses while V+ has power. */
  private pcaServoState(p: Extract<Part, { kind: 'servo' }>, pca: Extract<Part, { kind: 'pca9685' }>, channel: number, volts: number, milliamps: number): PartState {
    const us = this.pcas.get(pca.id)?.pulseUs(channel) ?? 0;
    const asked = servoAngleOfPulse(us);
    const powered = volts >= SERVO_MIN_VOLTS;
    const angle = powered && asked !== undefined ? asked : (this.servoAngles.get(p.id) ?? 90);
    this.servoAngles.set(p.id, angle);
    // No power on V+: the PCA9685 says so, once for all its servos.
    return { volts, milliamps, level: angle / 180, angle };
  }

  /** An I²C transfer starts: does a device answer (ACK) at `address`? */
  i2cStart(address: number): boolean {
    const pcas = this.i2cPcas(address);
    this.notePcaReach(address, pcas.length > 0);
    for (const p of pcas) this.pcaOf(p.id).begin();
    this.i2cOpen = pcas.length ? address : undefined;
    return pcas.length > 0 || this.i2cDevices(address).length > 0;
  }

  /** Bytes written to `address` over I²C (a whole transfer, or the next bytes of one i2cStart began); false when nothing answered. */
  i2cWrite(address: number, bytes: number[]): boolean {
    const pcas = this.i2cPcas(address);
    this.notePcaReach(address, pcas.length > 0);
    if (pcas.length) {
      for (const p of pcas) {
        const chip = this.pcaOf(p.id);
        if (this.i2cOpen !== address) chip.begin();
        for (const b of bytes) chip.write(b);
      }
      const parts = { ...this.state.parts };
      const v = (node: string) => this.state.nodes[node] ?? 0;
      for (const p of pcas) if (parts[p.id]) parts[p.id] = this.pcaState(p, v(p.vcc) - v(p.gnd), parts[p.id]!.milliamps);
      // The servos on their channels turn at once.
      for (const q of this.circuit.parts) {
        if (q.kind !== 'servo' || !parts[q.id]) continue;
        const from = this.pcaChannelOf(q.signal);
        if (from && pcas.includes(from.pca)) parts[q.id] = this.pcaServoState(q, from.pca, from.channel, parts[q.id]!.volts, parts[q.id]!.milliamps);
      }
      // Their problems (no power on V+) change with what the program asks: the list follows.
      const before = new Set(Object.values(this.state.parts).flatMap((x) => (x.problem ? [x.problem] : [])));
      const problems = [...this.state.problems.filter((m) => !before.has(m)), ...Object.values(parts).flatMap((x) => (x.problem ? [x.problem] : []))];
      this.state = { ...this.state, parts, problems: [...new Set(problems)] };
      this.listener?.(this.state);
      return true;
    }
    const devices = this.i2cDevices(address);
    if (!devices.length) return false;
    for (const p of devices) {
      const lcd = this.lcdOf(p.id);
      for (const b of bytes) lcd.write(b & 0xff);
    }
    // What a display shows changes nothing electrical: no new solve, only the new text.
    const parts = { ...this.state.parts };
    for (const p of devices)
      if (parts[p.id]) {
        const lcd = this.lcdView(p);
        parts[p.id] = { ...parts[p.id]!, lcd, level: this.moduleOn.get(p.id) && lcd.backlight ? 1 : 0 };
      }
    this.state = { ...this.state, parts };
    this.listener?.(this.state);
    return true;
  }

  private lcdOf(id: string): LcdController {
    let lcd = this.lcds.get(id);
    if (!lcd) this.lcds.set(id, (lcd = new LcdController()));
    return lcd;
  }

  /** What an LCD shows: nothing without enough voltage for its contrast; a row of boxes before it is set up. */
  private lcdView(p: Extract<Part, { kind: 'lcd' }>): LcdView {
    const view = this.lcdOf(p.id).view();
    if (!this.moduleOn.get(p.id)) return { ...view, lines: [' '.repeat(16), ' '.repeat(16)], displayOn: false };
    return view;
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

  /** Safety mode on (warnings only) or off (parts burn out). Turning it on does not mend burnt parts. */
  setSafety(on: boolean): void {
    if (this.safety === on) return;
    this.safety = on;
    this.update();
  }
  getSafety(): boolean {
    return this.safety;
  }
  /** The parts that burnt out, with why. */
  burntParts(): Array<{ id: string; why: string }> {
    return [...this.burnt].map(([id, why]) => ({ id, why }));
  }
  /** Put new parts in for the burnt ones. */
  replaceBurnt(): void {
    if (!this.burnt.size) return;
    this.burnt.clear();
    this.update();
  }

  /** Back to power-on: every pin unused, buttons released. Switch and potentiometer positions stay. */
  reset(): void {
    this.drives.clear();
    for (const p of this.circuit.parts) if (p.kind === 'button') this.inputs.delete(p.id);
    this.update();
  }

  private update(): void {
    this.advanceSteppers();
    this.state = this.compute();
    this.listener?.(this.state);
  }

  /**
   * The circuit's parts as solver elements. `powered: false` leaves out everything that makes
   * its own voltage (sensor modules), as an ohmmeter needs.
   */
  private partElements(powered: boolean): Element[] {
    const els: Element[] = [];
    // The board's motor driver runs from a battery in its battery terminal (VIN), else from USB's 5 V.
    const jack = this.circuit.parts.find((q): q is Extract<Part, { kind: 'battery' }> => q.kind === 'battery' && q.pos === 'VIN' && q.neg === GROUND && !q.fault);
    const driverVolts = jack ? (jack.volts ?? BATTERY_VOLTS) : SUPPLY_VOLTS;
    for (const p of this.circuit.parts) {
      const input = this.inputs.get(p.id) ?? 0;
      // Practice faults (7f): a broken part passes no current; a shorted one joins its first two legs.
      // A part that burnt out (Safety mode off) is open too.
      if (p.fault === 'open' || this.burnt.has(p.id)) continue;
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
              els.push({ type: 'V', id: `${p.id}:${i + 1}:drive`, pos: `${p.id}:${i + 1}:src`, neg: GROUND, volts: level * driverVolts });
              els.push({ type: 'R', id: `${p.id}:${i + 1}`, a: `${p.id}:${i + 1}:src`, b: node, ohms: BRIDGE_OHMS });
            });
          break;
        }
        case 'logic-load':
          els.push({ type: 'R', id: p.id, a: p.input, b: GROUND, ohms: 10_000 });
          break;
        case 'relay': {
          els.push({ type: 'R', id: p.id, a: p.vcc, b: p.gnd, ohms: MODULE.relay.ohms });
          // IN: pulled down on the transistor boards, pulled up to VCC (through the opto's LED) on the others.
          els.push(p.activeHigh ? { type: 'R', id: `${p.id}:in`, a: p.input, b: p.gnd, ohms: 10_000 } : { type: 'R', id: `${p.id}:in`, a: p.vcc, b: p.input, ohms: 10_000 });
          const on = powered && !!this.moduleOn.get(p.id) && this.relayEnergised(p);
          if (on) els.push({ type: 'R', id: `${p.id}:coil`, a: p.vcc, b: p.gnd, ohms: 70 });
          els.push({ type: 'R', id: `${p.id}:contact`, a: p.com, b: on ? p.no : p.nc, ohms: 0.05 });
          break;
        }
        case 'driver-channel': {
          els.push({ type: 'R', id: p.id, a: p.vcc, b: p.gnd, ohms: MODULE['driver-channel'].ohms });
          for (const [k, node] of [['in1', p.in1], ['in2', p.in2], ...(p.en ? [['en', p.en]] : [])] as const) els.push({ type: 'R', id: `${p.id}:${k}`, a: node, b: p.gnd, ohms: 100_000 });
          if (!powered || !this.moduleOn.get(p.id)) break;
          const { a, b, duty } = this.channelLevels(p);
          if (duty <= 0) break;
          // Each output: HIGH is the supply less the driver's drop (about 1.4 V for the L298N), times the duty on EN.
          const supply = Math.max((this.lastVolts[p.vcc] ?? 0) - (this.lastVolts[p.gnd] ?? 0) - 1.4, 0);
          ([[p.out1, a], [p.out2, b]] as const).forEach(([node, high], i) => {
            els.push({ type: 'V', id: `${p.id}:${i + 1}:drive`, pos: `${p.id}:${i + 1}:src`, neg: p.gnd, volts: high ? supply * duty : 0 });
            els.push({ type: 'R', id: `${p.id}:${i + 1}`, a: `${p.id}:${i + 1}:src`, b: node, ohms: 1 });
          });
          break;
        }
        case 'stepper-driver':
          els.push({ type: 'R', id: p.id, a: p.vcc, b: p.gnd, ohms: MODULE['stepper-driver'].ohms });
          p.ins.forEach((node, i) => els.push({ type: 'R', id: `${p.id}:in${i + 1}`, a: node, b: p.gnd, ohms: 100_000 }));
          break;
        case 'step-dir':
          els.push({ type: 'R', id: p.id, a: p.vcc, b: p.gnd, ohms: MODULE['step-dir'].ohms });
          for (const [k, node] of [['step', p.step], ['dir', p.dir], ...(p.en ? [['en', p.en]] : [])] as const) els.push({ type: 'R', id: `${p.id}:${k}`, a: node, b: p.gnd, ohms: 100_000 });
          break;
        case 'dht':
          els.push({ type: 'R', id: p.id, a: p.vcc, b: p.gnd, ohms: MODULE.dht.ohms });
          els.push({ type: 'R', id: `${p.id}:pullup`, a: p.vcc, b: p.data, ohms: 10_000 });
          break;
        case 'oled':
          els.push({ type: 'R', id: p.id, a: p.vcc, b: p.gnd, ohms: MODULE.oled.ohms });
          break;
        case 'bench-supply':
          // Its output floats, as a real bench supply's does: only what is wired to it sees it.
          els.push({ type: 'R', id: `${p.id}:float`, a: p.neg, b: GROUND, ohms: 100e6 });
          els.push({ type: 'R', id: `${p.id}:earth`, a: p.gnd, b: GROUND, ohms: 100e6 });
          if (!powered || !p.on) break;
          els.push({ type: 'V', id: `${p.id}:cell`, pos: `${p.id}:src`, neg: p.neg, volts: this.supplyOut.get(p.id) ?? p.volts });
          els.push({ type: 'R', id: p.id, a: `${p.id}:src`, b: p.pos, ohms: SUPPLY_OHMS });
          break;
        case 'meter':
          if (p.dial === 'dcv' || p.dial === 'acv' || p.dial === 'mv') els.push({ type: 'R', id: p.id, a: p.vohm, b: p.com, ohms: METER_V_OHMS });
          else if (p.dial === 'dca' || p.dial === 'aca') els.push({ type: 'R', id: p.id, a: p.a, b: p.com, ohms: METER_SHUNT_OHMS });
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
        case 'traffic-light':
          for (const [c, node] of [['r', p.r], ['y', p.y], ['g', p.g]] as const) {
            els.push({ type: 'R', id: `${p.id}:${c}:r`, a: node, b: `${p.id}:${c}:mid`, ohms: TRAFFIC_OHMS });
            els.push({ type: 'D', id: `${p.id}:${c}`, anode: `${p.id}:${c}:mid`, cathode: p.gnd, ...ledModel(LED_VF[c === 'r' ? 'red' : c === 'y' ? 'yellow' : 'green']) });
          }
          break;
        case 'pca9685':
          els.push({ type: 'R', id: p.id, a: p.vcc, b: p.gnd, ohms: MODULE.pca9685.ohms });
          els.push({ type: 'R', id: `${p.id}:sda`, a: p.vcc, b: p.sda, ohms: 10_000 });
          els.push({ type: 'R', id: `${p.id}:scl`, a: p.vcc, b: p.scl, ohms: 10_000 });
          break;
        case 'lcd':
          els.push({ type: 'R', id: p.id, a: p.vcc, b: p.gnd, ohms: MODULE.lcd.ohms });
          els.push({ type: 'R', id: `${p.id}:sda`, a: p.vcc, b: p.sda, ohms: I2C_PULLUP_OHMS });
          els.push({ type: 'R', id: `${p.id}:scl`, a: p.vcc, b: p.scl, ohms: I2C_PULLUP_OHMS });
          break;
        case 'soil-moisture': {
          els.push({ type: 'R', id: p.id, a: p.vcc, b: p.gnd, ohms: MODULE['soil-moisture'].ohms });
          // The probe and the 10 kΩ resistor: AO between them.
          els.push({ type: 'R', id: `${p.id}:divider`, a: p.vcc, b: p.aout, ohms: SOIL_DIVIDER_OHMS });
          const probe = soilProbeOhms(input);
          els.push({ type: 'R', id: `${p.id}:probe`, a: p.aout, b: p.gnd, ohms: probe });
          // DO: pulled up to VCC; the comparator pulls it LOW while AO is below the trimmer's voltage (half of VCC as it ships).
          els.push({ type: 'R', id: `${p.id}:pullup`, a: p.vcc, b: p.dout, ohms: 10_000 });
          if (powered && this.moduleOn.get(p.id) && probe / (probe + SOIL_DIVIDER_OHMS) < 0.5) els.push({ type: 'R', id: `${p.id}:sink`, a: p.dout, b: p.gnd, ohms: 30 });
          break;
        }
        case 'water-pump':
          els.push({ type: 'R', id: p.id, a: p.pos, b: p.neg, ohms: input >= 0.5 ? PUMP_OHMS : PUMP_OHMS * 1.6 }); // running dry it has less to push
          break;
        case 'colour-sensor': {
          els.push({ type: 'R', id: p.id, a: p.vcc, b: p.gnd, ohms: MODULE['colour-sensor'].ohms });
          // The select inputs draw next to nothing; through the module they read LOW when left unconnected.
          for (const node of [p.s0, p.s1, p.s2, p.s3, p.oe]) els.push({ type: 'R', id: `${p.id}:in:${node}`, a: node, b: p.gnd, ohms: 1_000_000 });
          // OUT: the square wave at this moment (not driven at all while powered down or with OE HIGH).
          const hz = powered ? this.colourHz(p, (n) => this.lastVolts[n] ?? 0) : 0;
          if (hz > 0) {
            const high = Math.floor((this.clock() / 1000) * hz * 2) % 2 === 1;
            const supply = (this.lastVolts[p.vcc] ?? 0) - (this.lastVolts[p.gnd] ?? 0);
            els.push({ type: 'V', id: `${p.id}:src`, pos: `${p.id}:out`, neg: p.gnd, volts: high ? supply : 0 });
            els.push({ type: 'R', id: `${p.id}:drive`, a: `${p.id}:out`, b: p.out, ohms: 100 });
          }
          break;
        }
        case 'battery':
          if (!powered) break;
          els.push({ type: 'V', id: `${p.id}:cell`, pos: `${p.id}:src`, neg: p.neg, volts: p.volts ?? BATTERY_VOLTS });
          els.push({ type: 'R', id: p.id, a: `${p.id}:src`, b: p.pos, ohms: p.ohms ?? BATTERY_OHMS });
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

  /** Is a pin HIGH as the program drives it (an output or PWM at half or more), or undefined when the program does not drive it. */
  private drivenHigh(node: string): boolean | undefined {
    const d = this.drives.get(node);
    return d && (d.mode === 'output' || d.mode === 'pwm') ? d.level >= 0.5 : undefined;
  }

  private relayEnergised(p: Extract<Part, { kind: 'relay' }>): boolean {
    // Undriven, IN rests where its pull resistor holds it: the coil is off.
    const high = this.drivenHigh(p.input);
    return high === undefined ? false : high === p.activeHigh;
  }

  /** An H-bridge channel's inputs: IN1 and IN2 HIGH or not, and the duty on EN (1 when EN is not wired: the jumper). */
  private channelLevels(p: Extract<Part, { kind: 'driver-channel' }>): { a: boolean; b: boolean; duty: number } {
    const en = p.en ? this.drives.get(p.en) : undefined;
    const duty = !p.en ? 1 : en && (en.mode === 'output' || en.mode === 'pwm') ? en.level : 0;
    return { a: !!this.drivenHigh(p.in1), b: !!this.drivenHigh(p.in2), duty };
  }

  /** Steppers move when the program changes their inputs: a new pattern on IN1–IN4, or a rising edge on STEP. */
  private advanceSteppers(): void {
    for (const p of this.circuit.parts) {
      if ((p.kind !== 'stepper-driver' && p.kind !== 'step-dir') || p.fault || !this.moduleOn.get(p.id)) continue;
      const at = this.stepperAt.get(p.id) ?? { steps: 0, last: undefined };
      if (p.kind === 'step-dir') {
        const step = this.drivenHigh(p.step) ? 1 : 0;
        const enabled = !(p.en && this.drivenHigh(p.en));
        if (at.last === 0 && step === 1 && enabled) at.steps += this.drivenHigh(p.dir) ? 1 : -1;
        at.last = step;
      } else {
        // The coils' pattern as a direction: each energised coil pulls towards its own quarter of a turn.
        let x = 0;
        let y = 0;
        p.ins.forEach((node, i) => {
          if (this.drivenHigh(node)) {
            x += Math.cos((i * Math.PI) / 2);
            y += Math.sin((i * Math.PI) / 2);
          }
        });
        if (Math.hypot(x, y) > 0.5) {
          const angle = Math.atan2(y, x);
          if (at.last !== undefined) {
            let d = angle - at.last;
            while (d > Math.PI) d -= 2 * Math.PI;
            while (d < -Math.PI) d += 2 * Math.PI;
            // One half-step is an eighth of the pattern's turn.
            at.steps += Math.round(d / (Math.PI / 4));
          }
          at.last = angle;
        }
      }
      this.stepperAt.set(p.id, at);
    }
  }

  /** A DHT11 on `pin`: temperature (°C) or humidity (%), or undefined when none answers there. */
  dhtRead(pin: number, reading: 'TEMP' | 'HUM'): number | undefined {
    const p = this.circuit.parts.find((q): q is Extract<Part, { kind: 'dht' }> => q.kind === 'dht' && q.data === pinNode(pin));
    if (!p || p.fault || !this.moduleOn.get(p.id)) return undefined;
    const input = this.inputs.get(p.id) ?? 0.5;
    return reading === 'TEMP' ? dhtTemperature(input) : dhtHumidity(input);
  }

  /** The OLED at `address` (0x3C): clear it, or write text at x, y (pixels) in size 1–3. False when none answers. */
  display(address: number, op: { kind: 'clear' } | { kind: 'text'; text: string; x: number; y: number; size: number }): boolean {
    if (address !== 0x3c && address !== 0x3d) return false;
    const bus = this.board.pins.i2c;
    const sda = bus ? nodeOfPinField(this.board, String(bus.sda)) : undefined;
    const scl = bus ? nodeOfPinField(this.board, String(bus.scl)) : undefined;
    const screens = this.circuit.parts.filter((q): q is Extract<Part, { kind: 'oled' }> => q.kind === 'oled' && !q.fault && !!this.moduleOn.get(q.id) && q.sda === sda && q.scl === scl);
    for (const q of screens) {
      const lines = this.oleds.get(q.id) ?? [];
      if (op.kind === 'clear') lines.length = 0;
      else {
        // Text written over the same place replaces what was there.
        const keep = lines.filter((l) => !(l.y === op.y && l.x >= op.x));
        keep.push({ text: op.text.slice(0, 64), x: op.x, y: op.y, size: op.size });
        lines.splice(0, lines.length, ...keep);
      }
      this.oleds.set(q.id, lines);
    }
    if (screens.length) this.update();
    return screens.length > 0;
  }

  /**
   * Ohmmeter: resistance between two nodes with the power off, the way a real meter must be
   * used. A small test voltage (0.3 V) is applied, so LEDs read as open, as they do on most
   * meters. Infinity means no path ("OL" on a meter).
   */
  /**
   * A meter's diode test: the voltage across a and b while it pushes about 1 mA from a to b (a 3 V
   * source behind 2.2 kΩ), with the power off. An LED or diode the right way reads its forward
   * voltage; open reads about 3 V ("OL" on a meter).
   */
  measureDiode(a: string, b: string): number {
    if (a === b) return 0;
    const sol = solve([...this.partElements(false), { type: 'V', id: 'diode-test', pos: 'diode-test:src', neg: b, volts: 3 }, { type: 'R', id: 'diode-test:r', a: 'diode-test:src', b: a, ohms: 2200 }], b);
    return (sol.volts[a] ?? 0) - (sol.volts[b] ?? 0);
  }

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
    this.lastVolts = sol.volts;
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
      this.lastVolts = sol.volts;
    }
    // A bench supply whose load draws more than its current limit holds the limit (CC): its voltage falls
    // to what the load takes at that current. Each solve starts from the set voltage (CV).
    const supplies = this.circuit.parts.filter((q): q is Extract<Part, { kind: 'bench-supply' }> => q.kind === 'bench-supply' && q.on && !q.fault);
    this.supplyOut.clear();
    for (let round = 0; round < 6 && supplies.length; round++) {
      let changed = false;
      for (const q of supplies) {
        const amps = Math.abs(sol.amps[q.id] ?? 0);
        if (amps <= q.amps * 1.002) continue;
        const out = (sol.volts[q.pos] ?? 0) - (sol.volts[q.neg] ?? 0);
        const load = Math.max(out / amps, 0);
        const now = this.supplyOut.get(q.id) ?? q.volts;
        const next = Math.min(Math.max(q.amps * (load + SUPPLY_OHMS), 0), q.volts);
        if (Math.abs(next - now) < 1e-4) continue;
        this.supplyOut.set(q.id, next);
        changed = true;
      }
      if (!changed) break;
      sol = solve([...els, ...this.partElements(true)]);
      this.lastVolts = sol.volts;
    }
    if (!sol.converged) problems.push('The simulator could not settle this circuit; the values shown may be wrong.');
    const v = (node: string) => sol.volts[node] ?? 0;
    const mA = (id: string) => (sol.amps[id] ?? 0) * 1000;

    const parts: Record<string, PartState> = {};
    /** Parts that burn out in this solve (Safety mode off); the circuit is solved again without them. */
    const burnNow: Array<[string, string]> = [];
    for (const p of this.circuit.parts) {
      const input = this.inputs.get(p.id) ?? 0;
      let s: PartState;
      switch (p.kind) {
        case 'resistor': {
          s = { volts: v(p.a) - v(p.b), milliamps: mA(p.id), level: 0 };
          // A common resistor is rated ¼ W: more turns it hot, then open.
          const watts = Math.abs(s.volts * s.milliamps) / 1000;
          if (watts > RESISTOR_MAX_W && !this.safety && !this.burnt.has(p.id)) burnNow.push([p.id, `${p.label} burnt out: ${watts.toFixed(2)} W is more than a ${RESISTOR_MAX_W} W resistor takes.`]);
          else if (watts > RESISTOR_MAX_W) s.problem = `${p.label}: ${watts.toFixed(2)} W is more than a ${RESISTOR_MAX_W} W resistor takes. It would get hot and burn out. Use a bigger resistance.`;
          break;
        }
        case 'led': {
          const i = mA(p.id);
          // The eye is far from linear; a square root makes 2 mA look clearly lit, as it does in real life.
          s = { volts: v(p.anode) - v(p.cathode), milliamps: i, level: Math.min(Math.sqrt(Math.max(i, 0) / 20), 1) };
          if (i > LED_MAX_MA && !this.safety && !this.burnt.has(p.id)) burnNow.push([p.id, `${p.label} burnt out: ${currentText(i)} went through it with no resistor to limit the current. Put a resistor (220 Ω) in series, then replace it.`]);
          else if (i > LED_MAX_MA) s.problem = `${p.label}: ${currentText(i)} is too much and would damage it. It needs a resistor in series.`;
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
          if (i.some((x) => x > LED_MAX_MA) && !this.safety && !this.burnt.has(p.id)) burnNow.push([p.id, `${p.label} burnt out: ${currentText(Math.max(...i))} through one colour. Each colour leg needs its own resistor; then replace it.`]);
          else if (i.some((x) => x > LED_MAX_MA)) s.problem = `${p.label}: ${currentText(Math.max(...i))} is too much for one colour and would damage it. Each colour leg needs its own resistor.`;
          break;
        }
        case 'servo': {
          const fromPca = this.pcaChannelOf(p.signal);
          if (fromPca) {
            s = this.pcaServoState(p, fromPca.pca, fromPca.channel, v(p.pos) - v(p.neg), mA(p.id));
            break;
          }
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
          const level = !on ? 0 : p.kind === 'ultrasonic' ? 1 : p.kind === 'ir-obstacle' ? Number(this.outHigh(p, input) === !!p.activeHigh) : Number(this.outHigh(p, input));
          s = { volts: across, milliamps: mA(p.id), level, input, amount };
          if (across < -0.5) s.problem = `${p.label}: VCC and GND are swapped. That can damage the module: VCC goes to 5V, GND to GND.`;
          else if (!on && across > 0.5) s.problem = `${p.label}: only ${across.toFixed(1)} V across it. It needs ${p.kind === 'ultrasonic' ? '5 V' : 'at least 3.3 V'} on VCC.`;
          else if (on && p.kind === 'ultrasonic' && logic.maxVolts !== undefined && /^D\d+$/.test(p.echo))
            s.problem = `${p.label}: its ECHO pulse is ${across.toFixed(1)} V, more than ${this.board.name}'s pins take (3.3 V). Put a voltage divider on ECHO (for example 1 kΩ from ECHO, 2 kΩ to GND).`;
          break;
        }
        case 'traffic-light': {
          const i = (['r', 'y', 'g'] as const).map((c) => mA(`${p.id}:${c}`));
          const lights = i.map((x) => Math.min(Math.sqrt(Math.max(x, 0) / 20), 1)) as [number, number, number];
          s = { volts: Math.max(v(p.r), v(p.y), v(p.g)) - v(p.gnd), milliamps: i.reduce((a, b) => a + Math.max(b, 0), 0), level: Math.max(...lights), lights };
          break;
        }
        case 'pca9685': {
          const across = v(p.vcc) - v(p.gnd);
          // Without logic power the chip forgets its set-up; it starts asleep again when power returns.
          if (across < MODULE.pca9685.minVolts) this.pcas.delete(p.id);
          s = this.pcaState(p, across, mA(p.id), v(p.vplus) - v(p.gnd));
          break;
        }
        case 'lcd': {
          const across = v(p.vcc) - v(p.gnd);
          // Without power the controller forgets everything; it starts again when power returns.
          if (across < PCF8574_MIN_VOLTS) this.lcds.delete(p.id);
          const lcd = this.lcdView(p);
          s = { volts: across, milliamps: mA(p.id), level: this.moduleOn.get(p.id) && lcd.backlight ? 1 : 0, lcd };
          const bus = this.board.pins.i2c;
          if (across < -0.5) s.problem = `${p.label}: VCC and GND are swapped. That can damage the module: VCC goes to 5V, GND to GND.`;
          else if (across > PCF8574_MIN_VOLTS && !this.moduleOn.get(p.id)) s.problem = `${p.label}: only ${across.toFixed(1)} V across it. Its characters need 5 V on VCC to show (its contrast is set for 5 V).`;
          else if (bus && across > PCF8574_MIN_VOLTS) {
            const sda = nodeOfPinField(this.board, String(bus.sda));
            const scl = nodeOfPinField(this.board, String(bus.scl));
            if (p.sda !== sda || p.scl !== scl)
              s.problem = `${p.label}: SDA goes to ${this.board.name}'s SDA pin (${pinLabel(this.board, sda ?? '')}) and SCL to SCL (${pinLabel(this.board, scl ?? '')}); the program can only talk to it there.`;
          }
          break;
        }
        case 'soil-moisture': {
          const across = v(p.vcc) - v(p.gnd);
          const on = !!this.moduleOn.get(p.id);
          // Level 1 while DO is LOW (wetter than the trimmer is set for): its DO LED lights.
          s = { volts: across, milliamps: mA(p.id) + mA(`${p.id}:divider`), level: on && v(p.dout) - v(p.gnd) < across / 2 ? 1 : 0, input, amount: Math.round(input * 100) };
          if (across < -0.5) s.problem = `${p.label}: VCC and GND are swapped. That can damage the module: VCC goes to ${logicRail(this.board) === SUPPLY_3V3 ? '3V3' : '5V'}, GND to GND.`;
          break;
        }
        case 'water-pump': {
          const across = v(p.pos) - v(p.neg);
          const speed = Math.min(Math.max((Math.abs(across) - PUMP_START_VOLTS) / (SUPPLY_VOLTS - PUMP_START_VOLTS), 0), 1);
          const wet = input >= 0.5;
          // Turned round it still spins (backwards), but an impeller pump pushes almost no water that way.
          const flow = across > 0 && wet ? speed * PUMP_LITRES_PER_HOUR : 0;
          s = { volts: across, milliamps: mA(p.id), level: Math.sign(across) * speed, input, amount: Math.round(flow) };
          if ([p.pos, p.neg].some((n) => this.drives.has(n)) && Math.abs(s.milliamps) > PIN_MAX_MA)
            s.problem = `${p.label}: a pin cannot power a pump (it needs about ${Math.round(Math.abs(s.milliamps))} mA). Switch it with a transistor, a relay module or a motor driver.`;
          else if (speed > 0 && !wet) s.problem = `${p.label}: it is running dry. A submersible pump must be under water: running dry for long wears it out.`;
          else if (across > 6) s.problem = `${p.label}: ${across.toFixed(1)} V is more than this 3–5 V pump is made for; it runs hot and wears out quickly.`;
          break;
        }
        case 'colour-sensor': {
          const across = v(p.vcc) - v(p.gnd);
          const on = !!this.moduleOn.get(p.id);
          const hz = this.colourHz(p, v);
          s = { volts: across, milliamps: mA(p.id), level: on ? 1 : 0, amount: Math.round(hz), rgb: this.colours.get(p.id) ?? SAMPLE_COLOURS['white']! };
          if (across < -0.5) s.problem = `${p.label}: VCC and GND are swapped. That can damage the module: VCC goes to 5V (or 3V3), GND to GND.`;
          else if (!on && across > 0.5) s.problem = `${p.label}: only ${across.toFixed(1)} V across it. It needs at least 2.7 V on VCC.`;
          break;
        }
        case 'relay': {
          const on = !!this.moduleOn.get(p.id) && this.relayEnergised(p);
          s = { volts: v(p.vcc) - v(p.gnd), milliamps: mA(p.id) + mA(`${p.id}:coil`), level: on ? 1 : 0, on };
          if (v(p.vcc) - v(p.gnd) < -0.5) s.problem = `${p.label}: VCC and GND are swapped. VCC goes to 5V, GND to GND.`;
          break;
        }
        case 'driver-channel': {
          const { a, b, duty } = this.channelLevels(p);
          const on = !!this.moduleOn.get(p.id);
          const dir = a === b ? 0 : a ? 1 : -1;
          s = { volts: v(p.out1) - v(p.out2), milliamps: Math.abs(mA(`${p.id}:1`)), level: on ? dir * duty : 0 };
          if (!on && dir && duty) s.problem = `${p.label}: the program is driving it, but its supply (12V/VIN and GND) has no power. Wire a battery to it (and its GND to the board's GND).`;
          break;
        }
        case 'stepper-driver':
        case 'step-dir': {
          const at = this.stepperAt.get(p.id) ?? { steps: 0, last: undefined };
          s = { volts: v(p.vcc) - v(p.gnd), milliamps: mA(p.id), level: this.moduleOn.get(p.id) ? 1 : 0, steps: at.steps, angle: (((at.steps * 360) / p.stepsPerTurn) % 360 + 360) % 360 };
          break;
        }
        case 'dht':
          s = { volts: v(p.vcc) - v(p.gnd), milliamps: mA(p.id), level: this.moduleOn.get(p.id) ? 1 : 0, input: this.inputs.get(p.id) ?? 0.5, amount: dhtTemperature(this.inputs.get(p.id) ?? 0.5) };
          break;
        case 'bench-supply': {
          const amps = mA(p.id);
          s = { volts: p.on ? v(p.pos) - v(p.neg) : 0, milliamps: p.on ? amps : 0, level: p.on ? 1 : 0, cc: p.on && this.supplyOut.has(p.id) };
          break;
        }
        case 'meter': {
          s = { volts: v(p.vohm) - v(p.com), milliamps: 0, level: p.dial === 'off' ? 0 : 1 };
          if (p.dial === 'acv' || p.dial === 'aca') s.volts = 0;
          if (p.dial === 'dca' || p.dial === 'aca') {
            s.milliamps = p.dial === 'dca' ? mA(p.id) : 0;
            s.volts = 0;
            // On an amps range the meter is a wire: across a supply it shorts it and its fuse blows.
            if (Math.abs(mA(p.id)) > 10_000) s.problem = `${p.label}: on A the meter is almost a wire (50 mΩ). Across a supply it shorts it and blows its fuse. To measure current, put the meter in the circuit's path (in series), with the red lead in A.`;
          }
          if (p.dial === 'ohm' || p.dial === 'cont') s.ohms = this.measureResistance(p.vohm, p.com);
          if (p.dial === 'diode') s.volts = this.measureDiode(p.vohm, p.com);
          // Ohms with the circuit powered read wrongly on a real meter (and can harm it).
          if ((p.dial === 'ohm' || p.dial === 'cont' || p.dial === 'diode') && Math.abs(v(p.vohm) - v(p.com)) > 0.05)
            s.problem = `${p.label}: there is a voltage between its leads. Measure resistance with the power off: a real meter reads wrongly, and can be damaged.`;
          break;
        }
        case 'oled': {
          const across = v(p.vcc) - v(p.gnd);
          if (!this.moduleOn.get(p.id)) this.oleds.delete(p.id);
          s = { volts: across, milliamps: mA(p.id), level: this.moduleOn.get(p.id) ? 1 : 0, oled: [...(this.oleds.get(p.id) ?? [])] };
          const bus = this.board.pins.i2c;
          if (across < -0.5) s.problem = `${p.label}: VCC and GND are swapped. VCC goes to ${logicRail(this.board) === SUPPLY_3V3 ? '3V3' : '5V'}, GND to GND.`;
          else if (bus && this.moduleOn.get(p.id)) {
            const sda = nodeOfPinField(this.board, String(bus.sda));
            const scl = nodeOfPinField(this.board, String(bus.scl));
            if (p.sda !== sda || p.scl !== scl) s.problem = `${p.label}: SDA goes to ${this.board.name}'s SDA pin (${pinLabel(this.board, sda ?? '')}) and SCL to SCL (${pinLabel(this.board, scl ?? '')}); the program can only talk to it there.`;
          }
          break;
        }
        case 'battery': {
          // A battery in the board's battery input also feeds its motor driver: count what the motors draw.
          const driven = p.pos === 'VIN' ? this.circuit.parts.filter((q) => q.kind === 'h-bridge').reduce((sum, q) => sum + Math.max(Math.abs(mA(`${q.id}:1`)), Math.abs(mA(`${q.id}:2`))), 0) : 0;
          const amps = mA(p.id) + driven;
          s = { volts: v(p.pos) - v(p.neg), milliamps: amps, level: 1 };
          // A pack of AA cells gives far more current than a 9 V battery before it is in trouble.
          const pack = p.volts !== undefined;
          if (amps > (pack ? 4000 : 1000)) {
            s.problem = `${p.label}: ${(amps / 1000).toFixed(1)} A flows: its + and − are joined (a short circuit). The battery gets hot and runs flat in minutes.`;
            if (!this.safety) s.hot = true;
          }
          else if (!pack && amps > 300) s.problem = `${p.label}: ${Math.round(amps)} mA is more than a 9 V battery gives for long; it sags and runs flat quickly.`;
          break;
        }
      }
      const burntWhy = this.burnt.get(p.id);
      if (burntWhy) s = { volts: s.volts, milliamps: 0, level: 0, burnt: true, problem: burntWhy, ...(s.rgb ? { rgb: [0, 0, 0] as [number, number, number] } : {}) };
      if (s.problem) problems.push(s.problem);
      // A faulty part (7f) does not light, sound or turn, whatever current a short carries through it.
      if (p.fault) s = { ...s, level: 0, ...(s.rgb ? { rgb: [0, 0, 0] as [number, number, number] } : {}) };
      parts[p.id] = s;
    }

    if (burnNow.length) {
      for (const [id, why] of burnNow) this.burnt.set(id, why);
      return this.compute();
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
    const pin = analogPinNumber(this.board, channel);
    const node = pinNode(pin);
    if (this.drives.get(node)?.mode !== 'input') this.drive(pin, 'input', 0);
    const { volts: full, adcMax } = this.logic;
    const volts = Math.min(Math.max(this.state.pins[node]?.volts ?? 0, 0), full);
    return Math.round((volts / full) * adcMax);
  }

  async analogPin(channel: number): Promise<number | undefined> {
    return this.board.pins.analog.includes(`A${channel}`) ? analogPinNumber(this.board, channel) : undefined;
  }
}
