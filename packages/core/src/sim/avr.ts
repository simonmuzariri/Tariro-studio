/**
 * Typed C++ in the simulator (Phase 7h): the program arduino-cli compiled for an ATmega328P board
 * (Tariro, Malkon One, Uno, Nano) runs instruction by instruction in avr8js (MIT, Wokwi), and its
 * pins drive the same circuit simulator the blocks use. So what runs here is the exact program that
 * would be uploaded.
 *
 * The chip runs in 20 ms slices. In each slice an output pin that stays high or low is set high or
 * low in the circuit; a pin that switches (analogWrite's PWM) is set to the share of the slice it was
 * high. Input pins and the analog inputs read the circuit's voltages between slices. Serial output
 * goes to the Output tab.
 */
import { AVRADC, AVREEPROM, AVRIOPort, AVRTWI, EEPROMMemoryBackend, eepromConfig, AVRTimer, AVRUSART, CPU, PinState, adcConfig, avrInstruction, portBConfig, portCConfig, portDConfig, timer0Config, timer1Config, timer2Config, twiConfig, usart0Config, type TWIEventHandler } from 'avr8js';
import type { LiveBoard } from '../live/firmata.js';

export const AVR_FREQ = 16_000_000;
/** One servo frame: a pulse falls wholly inside a slice, so its width reads steadily. */
const SLICE_MS = 20;

/** Boards whose chip the simulator can run (their programs are compiled for the ATmega328P). */
export const AVR_FQBNS = ['arduino:avr:uno', 'arduino:avr:nano:cpu=atmega328'];
export const runsOnAvrSim = (fqbn: string | undefined): boolean => !!fqbn && AVR_FQBNS.includes(fqbn);

/** Intel HEX (as arduino-cli writes it) → program memory. */
export function parseHex(hex: string): Uint16Array {
  const flash = new Uint8Array(0x8000);
  let base = 0;
  for (const raw of hex.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith(':')) continue;
    const bytes = line
      .slice(1)
      .match(/../g)!
      .map((b) => parseInt(b, 16));
    const [len, hi, lo, type] = bytes as [number, number, number, number];
    const sum = bytes.reduce((s, b) => s + b, 0) & 0xff;
    if (sum !== 0) throw new Error('The compiled program is damaged (a checksum does not match).');
    if (type === 0x00) {
      const at = base + ((hi << 8) | lo);
      if (at + len > flash.length) throw new Error('The compiled program is too big for an ATmega328P.');
      flash.set(bytes.slice(4, 4 + len), at);
    } else if (type === 0x02) base = ((bytes[4]! << 8) | bytes[5]!) << 4;
    else if (type === 0x04) base = ((bytes[4]! << 8) | bytes[5]!) << 16;
    else if (type === 0x01) break;
  }
  return new Uint16Array(flash.buffer);
}

/** Arduino pin number → [port, bit]: D0–D7 on port D, D8–D13 on port B, A0–A5 (D14–D19) on port C. */
const PINS: Array<['B' | 'C' | 'D', number]> = [...Array.from({ length: 8 }, (_, i) => ['D', i] as ['D', number]), ...Array.from({ length: 6 }, (_, i) => ['B', i] as ['B', number]), ...Array.from({ length: 6 }, (_, i) => ['C', i] as ['C', number])];

/**
 * A wheel encoder (7g): a slotted disc on a wheel and a light gate whose output goes to a pin. As the
 * wheel turns, the pin goes high and low once per slot, at the wheel's real speed, between the
 * chip's own instructions (1 ms steps), so interrupt counting works as on the robot.
 */
export interface WheelEncoder {
  pin: number;
  /** The wheel's speed now, −1…1 of full speed (from its motor). */
  speed(): number;
  /** Slots in the disc: pulses per wheel turn. */
  slots: number;
  /** Wheel turns per minute at full speed. */
  rpm: number;
}

/** The circuit side, as the simulator offers it (`CircuitSimulator` is one). */
export type AvrCircuit = Pick<LiveBoard, 'digitalWrite' | 'analogWrite' | 'digitalRead' | 'analogRead'> & {
  /** HC-SR04s wired to two pins, and what each measures now (cm; 0 = no echo). */
  ultrasonics?(): Array<{ trig: number; echo: number }>;
  distanceCm?(trig: number, echo: number): number;
  /** Slot speed sensors wired to a pin: the disc's speed, its slots, and whether something is held in the slot. */
  slotSensors?(): Array<{ pin: number; rpm: number; slots: number; blocked: boolean }>;
  /** I²C devices on the board's SDA and SCL (the LCD's backpack): does one answer at an address, and bytes written to it. */
  i2cStart?(address: number): boolean;
  i2cWrite?(address: number, bytes: number[]): boolean;
  /** TCS3200 colour sensors: OUT's pin, the select pins (S0, S1, S2, S3, OE) and the frequency for their levels. */
  colourSensors?(): Array<{ out: number; select: Array<{ pin: number } | { level: boolean }>; hz(levels: boolean[]): number }>;
};

/**
 * The ATmega328P's TWI (I²C) as the bus sees it: the address byte of each transfer is answered by
 * a device on the circuit or not (NACK, as with nothing there or the wrong address), and the bytes
 * the program writes go to that device. Reads get 0xFF (no device here sends data yet).
 */
class TwiBus implements TWIEventHandler {
  private address: number | undefined;
  constructor(
    private readonly twi: AVRTWI,
    private readonly circuit: AvrCircuit,
  ) {}
  start(): void {
    this.twi.completeStart();
  }
  stop(): void {
    this.address = undefined;
    this.twi.completeStop();
  }
  connectToSlave(addr: number, write: boolean): void {
    const ack = write && !!this.circuit.i2cStart?.(addr);
    this.address = ack ? addr : undefined;
    this.twi.completeConnect(ack);
  }
  writeByte(value: number): void {
    this.twi.completeWrite(this.address !== undefined && !!this.circuit.i2cWrite?.(this.address, [value]));
  }
  readByte(): void {
    this.twi.completeRead(0xff);
  }
}

/**
 * HC-SR04 timing (datasheet): 8 cycles of 40 kHz are sent after TRIG falls (about 0.45 ms before
 * ECHO rises), ECHO lasts as long as the sound takes there and back (the datasheet's "58 µs a
 * centimetre": 2 cm ÷ 343 m/s = 58.3 µs), and 38 ms when no echo comes back.
 */
const ECHO_DELAY_US = 450;
const ECHO_US_PER_CM = 58.3;
const NO_ECHO_US = 38_000;

export class AvrBoard {
  readonly cpu: CPU;
  private readonly ports: Record<'B' | 'C' | 'D', AVRIOPort>;
  private readonly adc: AVRADC;
  /** Per pin: cycles spent high in this slice, and when it last changed. */
  private readonly high = new Float64Array(20);
  private readonly since = new Float64Array(20);
  private readonly level = new Uint8Array(20);
  /** What the circuit was last told for each output pin (−1 = not an output). */
  private readonly told = new Float64Array(20).fill(-1);
  private sliceStart = 0;
  private encoders: WheelEncoder[] = [];
  /** How far each encoder's wheel has turned (turns, either way). */
  private readonly encTurns: number[] = [];
  /** Pins the circuit's modules drive themselves (an ECHO, a slot sensor's OUT): not read from the circuit. */
  private ultrasonics: Array<{ trig: number; echo: number }> = [];
  private slotSensors: Array<{ pin: number; rpm: number; slots: number; blocked: boolean }> = [];
  private readonly slotTurns = new Map<number, number>();
  /** When each TRIG pin went high (cycles). */
  private readonly trigSince = new Map<number, number>();
  /** Bytes waiting to arrive on the serial port (from the phone, a terminal…), one at a time as the line carries them. */
  private readonly rxQueue: number[] = [];
  private usart!: AVRUSART;
  /** The chip's 1 KB EEPROM (kept for as long as this board object lives). */
  readonly eeprom = new EEPROMMemoryBackend(1024);
  /** Colour sensors' OUT pins, which their square wave drives. */
  private colourSensors: NonNullable<ReturnType<NonNullable<AvrCircuit['colourSensors']>>> = [];
  /** OUT pins with a wave already running (its next edge is a clock event). */
  private readonly waving = new Set<number>();

  constructor(
    program: Uint16Array,
    private readonly circuit: AvrCircuit,
    onSerial: (text: string) => void = () => {},
  ) {
    this.cpu = new CPU(program);
    for (const cfg of [timer0Config, timer1Config, timer2Config]) new AVRTimer(this.cpu, cfg);
    this.ports = { B: new AVRIOPort(this.cpu, portBConfig), C: new AVRIOPort(this.cpu, portCConfig), D: new AVRIOPort(this.cpu, portDConfig) };
    this.adc = new AVRADC(this.cpu, adcConfig);
    const twi = new AVRTWI(this.cpu, twiConfig, AVR_FREQ);
    twi.eventHandler = new TwiBus(twi, circuit);
    new AVREEPROM(this.cpu, this.eeprom, eepromConfig);
    const usart = new AVRUSART(this.cpu, usart0Config, AVR_FREQ);
    this.usart = usart;
    usart.onByteTransmit = (b) => onSerial(String.fromCharCode(b));
    // Time each pin spends high, for PWM.
    for (const [name, port] of Object.entries(this.ports) as Array<['B' | 'C' | 'D', AVRIOPort]>)
      port.addListener((value) => {
        const now = this.cpu.cycles;
        PINS.forEach(([p, bit], pin) => {
          if (p !== name) return;
          const v = (value >> bit) & 1;
          if (v === this.level[pin]) return;
          if (this.level[pin]) this.high[pin] = this.high[pin]! + now - this.since[pin]!;
          this.level[pin] = v;
          this.since[pin] = now;
          this.onTrig(pin, v, now);
        });
      });
  }

  /** A TRIG pulse of 10 µs or more that ends starts a measurement: ECHO goes HIGH for the distance's time. */
  private onTrig(pin: number, v: number, now: number): void {
    const sensor = this.ultrasonics.find((u) => u.trig === pin);
    if (!sensor) return;
    if (v) {
      this.trigSince.set(pin, now);
      return;
    }
    const since = this.trigSince.get(pin);
    this.trigSince.delete(pin);
    if (since === undefined || now - since < (8 / 1e6) * AVR_FREQ) return;
    const cm = this.circuit.distanceCm?.(sensor.trig, sensor.echo) ?? 0;
    const width = cm > 0 ? cm * ECHO_US_PER_CM : NO_ECHO_US;
    const [p, bit] = PINS[sensor.echo] ?? [];
    if (p === undefined) return;
    const us = (n: number) => Math.round((n / 1e6) * AVR_FREQ);
    this.cpu.addClockEvent(() => this.ports[p].setPin(bit!, true), us(ECHO_DELAY_US));
    this.cpu.addClockEvent(() => this.ports[p].setPin(bit!, false), us(ECHO_DELAY_US + width));
  }

  /**
   * A colour sensor's square wave: each half period the pin changes, at the frequency the select
   * pins ask for at that moment (the chip's own pins count at once, so a program that switches the
   * filter and then times a pulse sees the new colour). Without a frequency the pin stays LOW.
   */
  private wave(out: number, high: boolean): void {
    const sensor = this.colourSensors.find((c) => c.out === out);
    const [p, bit] = PINS[out] ?? [];
    if (!sensor || p === undefined) {
      this.waving.delete(out);
      return;
    }
    const levels = sensor.select.map((s) => ('pin' in s ? this.level[s.pin] === 1 : s.level));
    const hz = sensor.hz(levels);
    if (hz <= 0) {
      this.ports[p].setPin(bit!, false);
      // Look again in 0.1 ms: the program may switch it on.
      this.cpu.addClockEvent(() => this.wave(out, false), AVR_FREQ / 10_000);
      return;
    }
    this.ports[p].setPin(bit!, high);
    this.cpu.addClockEvent(() => this.wave(out, !high), Math.max(8, Math.round(AVR_FREQ / (2 * hz))));
  }

  /** Slot sensors: OUT HIGH while a slot's dark part is in the light gate (or something is held there). */
  private stepSlotSensors(ms: number): void {
    for (const s of this.slotSensors) {
      const turns = (this.slotTurns.get(s.pin) ?? 0) + (s.rpm * ms) / 60_000;
      this.slotTurns.set(s.pin, turns);
      const [p, bit] = PINS[s.pin] ?? [];
      if (p === undefined) continue;
      this.ports[p].setPin(bit!, s.blocked || (s.rpm > 0 && Math.floor(turns * s.slots * 2) % 2 === 1));
    }
  }

  /** Wheel encoders driving input pins (the robot car's, 7g). */
  setEncoders(encoders: WheelEncoder[]): void {
    this.encoders = encoders;
    this.encTurns.splice(0, this.encTurns.length, ...encoders.map(() => 0));
  }

  private stepEncoders(ms: number): void {
    this.encoders.forEach((enc, i) => {
      this.encTurns[i] = this.encTurns[i]! + (Math.abs(enc.speed()) * enc.rpm * ms) / 60_000;
      const [p, bit] = PINS[enc.pin] ?? [];
      if (p === undefined) return;
      // High for the first half of each slot, low for the second.
      this.ports[p].setPin(bit!, Math.floor(this.encTurns[i]! * enc.slots * 2) % 2 === 0);
    });
  }

  /** Milliseconds of program time so far. */
  get millis(): number {
    return (this.cpu.cycles / AVR_FREQ) * 1000;
  }

  private mode(pin: number): PinState {
    const [p, bit] = PINS[pin]!;
    return this.ports[p].pinState(bit);
  }

  /** Inputs from the circuit: digital levels (with the pull-up as the program set it) and the analog channels. */
  private async readInputs(): Promise<void> {
    for (let pin = 0; pin < PINS.length; pin++) {
      const m = this.mode(pin);
      if (m !== PinState.Input && m !== PinState.InputPullUp) continue;
      if (this.encoders.some((enc) => enc.pin === pin)) continue; // driven by its encoder
      if (this.ultrasonics.some((u) => u.echo === pin) || this.slotSensors.some((s) => s.pin === pin) || this.waving.has(pin)) continue; // driven by its module
      const [p, bit] = PINS[pin]!;
      this.ports[p].setPin(bit, await this.circuit.digitalRead(pin, m === PinState.InputPullUp));
    }
    // Analog inputs: only pins the program has not made outputs (reading one would turn it into an input).
    for (let ch = 0; ch < 6; ch++) {
      const m = this.mode(14 + ch);
      if (m === PinState.Input || m === PinState.InputPullUp) this.adc.channelValues[ch] = ((await this.circuit.analogRead(ch)) / 1023) * 5;
    }
  }

  /** Outputs to the circuit: steady high or low, or the share of the slice the pin was high (PWM). */
  private async writeOutputs(cycles: number): Promise<void> {
    const now = this.cpu.cycles;
    for (let pin = 0; pin < PINS.length; pin++) {
      const m = this.mode(pin);
      const output = m === PinState.High || m === PinState.Low;
      if (this.level[pin]) this.high[pin] = this.high[pin]! + now - this.since[pin]!;
      this.since[pin] = now;
      const duty = cycles ? Math.min(1, this.high[pin]! / cycles) : this.level[pin]!;
      this.high[pin] = 0;
      if (!output) {
        this.told[pin] = -1;
        continue;
      }
      // Within 1/255 of what the circuit already has: nothing to do (the solver is not cheap).
      if (this.told[pin]! >= 0 && Math.abs(this.told[pin]! - duty) < 1 / 255) continue;
      this.told[pin] = duty;
      if (duty <= 0.004) await this.circuit.digitalWrite(pin, false);
      else if (duty >= 0.996) await this.circuit.digitalWrite(pin, true);
      else await this.circuit.analogWrite(pin, Math.round(duty * 255));
    }
  }

  /** Send bytes to the chip's serial port (RX): they arrive at the speed the program set the port to. */
  serialInput(bytes: Iterable<number>): void {
    this.rxQueue.push(...bytes);
  }

  private feedSerial(): void {
    if (this.rxQueue.length && !this.usart.rxBusy && this.usart.writeByte(this.rxQueue[0]!)) this.rxQueue.shift();
  }

  /** Run `ms` of program time. */
  async run(ms: number): Promise<void> {
    const end = this.cpu.cycles + (ms / 1000) * AVR_FREQ;
    const cpu = this.cpu;
    while (cpu.cycles < end) {
      this.ultrasonics = this.circuit.ultrasonics?.() ?? [];
      this.slotSensors = this.circuit.slotSensors?.() ?? [];
      this.colourSensors = this.circuit.colourSensors?.() ?? [];
      for (const c of this.colourSensors)
        if (!this.waving.has(c.out)) {
          this.waving.add(c.out);
          this.wave(c.out, false);
        }
      await this.readInputs();
      this.sliceStart = cpu.cycles;
      const sliceEnd = Math.min(end, cpu.cycles + (SLICE_MS / 1000) * AVR_FREQ);
      while (cpu.cycles < sliceEnd) {
        // 1 ms at a time, so wheel encoders move between instructions.
        const stepEnd = Math.min(sliceEnd, cpu.cycles + AVR_FREQ / 1000);
        while (cpu.cycles < stepEnd) {
          avrInstruction(cpu);
          cpu.tick();
        }
        if (this.rxQueue.length) this.feedSerial();
        if (this.encoders.length) this.stepEncoders(1);
        if (this.slotSensors.length) this.stepSlotSensors(1);
      }
      await this.writeOutputs(cpu.cycles - this.sliceStart);
    }
  }
}
