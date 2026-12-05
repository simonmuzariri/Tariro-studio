/**
 * The PCA9685 16-channel, 12-bit PWM driver (NXP), as the simulator sees it on the I²C bus at 0x40.
 *
 * Registers (datasheet section 7.3): MODE1 at 0x00 (bit 4 SLEEP, bit 5 AI = auto-increment,
 * bit 7 RESTART), MODE2 at 0x01, then four registers per channel from 0x06 (LEDn_ON_L, _ON_H,
 * _OFF_L, _OFF_H; bit 4 of the high bytes is "full on" / "full off"), ALL_LED_* at 0xFA–0xFD and
 * PRE_SCALE at 0xFE, which only takes a value while the chip sleeps. The internal 25 MHz oscillator
 * counts 0–4095 each period: the output frequency is 25 MHz / (4096 × (PRE_SCALE + 1)). After power
 * up the chip sleeps (MODE1 = 0x11), so nothing is driven until the program wakes it.
 *
 * Each transfer starts with the register to write, then the data; with AI set the register moves on
 * after each byte. The blocks, live mode and the C++ all send the bytes made by `pca9685InitBytes`
 * and `pca9685ServoBytes`, so the simulator reads what a real board would write.
 */

export const PCA9685_ADDRESS = 0x40;
export const PCA9685_OSC_HZ = 25_000_000;
/** The usual servo frequency: one pulse every 20 ms. */
export const PCA9685_SERVO_HZ = 50;
/** Servo pulse widths for 0° and 180° (as the Arduino Servo library uses). */
export const SERVO_MIN_US = 544;
export const SERVO_MAX_US = 2400;
/** A servo pulled from its supply below this does not hold or move (SG90 / MG90S: 4.8–6 V). */
export const SERVO_MIN_VOLTS = 4;

const MODE1 = 0x00;
const SLEEP = 0x10;
const AI = 0x20;
const RESTART = 0x80;
const LED0 = 0x06;
const ALL_LED = 0xfa;
const PRE_SCALE = 0xfe;

/** PRE_SCALE for a frequency: round(25 MHz / (4096 × f)) − 1, within the chip's 3–255. */
export function pca9685Prescale(hz: number): number {
  return Math.min(255, Math.max(3, Math.round(PCA9685_OSC_HZ / (4096 * hz)) - 1));
}
/** The frequency the chip really runs at for a requested one. */
export function pca9685Hz(hz: number): number {
  return PCA9685_OSC_HZ / (4096 * (pca9685Prescale(hz) + 1));
}

/** The I²C transfers that set the chip up for servos: sleep, set the frequency, wake with auto-increment. */
export function pca9685InitBytes(hz = PCA9685_SERVO_HZ): number[][] {
  return [
    [MODE1, SLEEP],
    [PRE_SCALE, pca9685Prescale(hz)],
    [MODE1, AI],
  ];
}

/** Counts (of 4096) the pulse for `angle` takes at `hz`. */
export function pca9685ServoCounts(angle: number, hz = PCA9685_SERVO_HZ): number {
  const us = SERVO_MIN_US + (Math.min(Math.max(angle, 0), 180) / 180) * (SERVO_MAX_US - SERVO_MIN_US);
  return Math.round((us * 4096 * pca9685Hz(hz)) / 1e6);
}

/** The I²C transfer that points the servo on `channel` (0–15) at `angle`: the pulse starts at count 0. */
export function pca9685ServoBytes(channel: number, angle: number, hz = PCA9685_SERVO_HZ): number[] {
  const off = pca9685ServoCounts(angle, hz);
  return [LED0 + 4 * (channel & 15), 0, 0, off & 0xff, off >> 8];
}

/** The pulse width (µs) as an angle, or undefined when it is not a servo pulse. */
export function servoAngleOfPulse(us: number): number | undefined {
  if (us < 400 || us > 2700) return undefined;
  return Math.min(180, Math.max(0, ((us - SERVO_MIN_US) / (SERVO_MAX_US - SERVO_MIN_US)) * 180));
}

export class Pca9685 {
  private readonly regs = new Uint8Array(256);
  private pointer = 0;
  /** The next byte written is a register address (a new transfer). */
  private addressing = true;

  constructor() {
    this.reset();
  }

  /** Power-on state: asleep, all outputs off, 200 Hz. */
  reset(): void {
    this.regs.fill(0);
    this.regs[MODE1] = 0x11;
    this.regs[0x01] = 0x04;
    for (let ch = 0; ch < 16; ch++) this.regs[LED0 + 4 * ch + 3] = SLEEP; // full off
    this.regs[PRE_SCALE] = 0x1e;
    this.addressing = true;
  }

  /** A transfer starts (START and the address with W). */
  begin(): void {
    this.addressing = true;
  }

  write(byte: number): void {
    const b = byte & 0xff;
    if (this.addressing) {
      this.pointer = b;
      this.addressing = false;
      return;
    }
    this.store(this.pointer, b);
    if (this.regs[MODE1]! & AI) this.pointer = this.pointer === 0x45 ? LED0 : (this.pointer + 1) & 0xff;
  }

  private store(reg: number, b: number): void {
    if (reg === PRE_SCALE) {
      if (this.regs[MODE1]! & SLEEP) this.regs[PRE_SCALE] = Math.max(3, b);
      return;
    }
    if (reg === MODE1) {
      this.regs[MODE1] = b & ~RESTART;
      return;
    }
    if (reg >= ALL_LED && reg <= ALL_LED + 3) {
      for (let ch = 0; ch < 16; ch++) this.regs[LED0 + 4 * ch + (reg - ALL_LED)] = b;
      return;
    }
    this.regs[reg] = b;
  }

  get sleeping(): boolean {
    return (this.regs[MODE1]! & SLEEP) !== 0;
  }

  /** The output frequency, Hz. */
  get hz(): number {
    return PCA9685_OSC_HZ / (4096 * (this.regs[PRE_SCALE]! + 1));
  }

  /** How long each pulse on `channel` is, µs (0: off, or the chip sleeps). */
  pulseUs(channel: number): number {
    if (this.sleeping) return 0;
    const at = LED0 + 4 * channel;
    const on = this.regs[at]! | (this.regs[at + 1]! << 8);
    const off = this.regs[at + 2]! | (this.regs[at + 3]! << 8);
    if (off & 0x1000) return 0;
    const period = 1e6 / this.hz;
    if (on & 0x1000) return period;
    const counts = ((off & 0xfff) - (on & 0xfff) + 4096) % 4096;
    return (counts / 4096) * period;
  }

  /** Every channel's pulse width, µs. */
  pulses(): number[] {
    return Array.from({ length: 16 }, (_, ch) => Math.round(this.pulseUs(ch)));
  }
}
