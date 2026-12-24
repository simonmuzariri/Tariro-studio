/**
 * The 16×2 character LCD on an I²C backpack, as the real module works: a PCF8574T I/O expander
 * whose eight outputs drive the HD44780 controller's pins in 4-bit mode. The program writes bytes
 * to the expander over I²C; each byte sets RS, RW, E, the backlight and the four data lines at
 * once, and the controller takes a nibble on each falling edge of E.
 *
 * So the display shows exactly what the bytes ask for: a program that never initialises the LCD
 * sees the row of dark boxes a real one shows at power-on, and the wrong I²C address shows nothing.
 *
 * Backpack wiring (the usual PCF8574T board, as LiquidCrystal_I2C expects it):
 * P0 RS · P1 RW · P2 E · P3 backlight · P4–P7 D4–D7.
 */

/** The backpack's I²C address: a PCF8574T with its A0–A2 pads open (0x27). PCF8574AT boards are 0x3F. */
export const LCD_ADDRESS = 0x27;

const RS = 0x01;
const E = 0x04;
const BACKLIGHT = 0x08;

/**
 * The HD44780's character ROM (A00, the usual one) for the codes a program prints: ASCII from
 * 0x20 to 0x7D, except 0x5C (a yen sign), 0x7E (→) and 0x7F (←). Codes 0–7 are the eight
 * characters a program can draw itself; they are shown as a box here.
 */
export function lcdGlyph(code: number): string {
  if (code < 8) return '▮';
  if (code === 0x5c) return '¥';
  if (code === 0x7e) return '→';
  if (code === 0x7f) return '←';
  if (code >= 0x20 && code < 0x7e) return String.fromCharCode(code);
  if (code === 0xdf) return '°';
  return ' ';
}

export interface LcdView {
  /** The two lines as shown (16 characters each). */
  lines: [string, string];
  /** The backlight is on. */
  backlight: boolean;
  /** The controller has been set up (before that, a real one shows a row of dark boxes). */
  ready: boolean;
  /** The display is switched on (the "display on" command). */
  displayOn: boolean;
}

/** One HD44780 behind a PCF8574T. Feed it the bytes written to the expander. */
export class LcdController {
  /** Display data RAM: 80 bytes, line 1 at 0x00–0x27 and line 2 at 0x40–0x67. */
  private readonly ddram = new Uint8Array(0x68).fill(0x20);
  private address = 0;
  private increment = true;
  private shiftDisplay = false;
  private shift = 0;
  private displayOn = false;
  /** 8-bit mode until a "function set" asks for 4 bits (the controller powers up in 8-bit mode). */
  private eightBit = true;
  private high: number | undefined;
  private initialised = false;
  private lastPort = 0;
  private backlight = false;

  /** A byte written to the expander: its outputs change, and E falling latches the data lines. */
  write(port: number): void {
    this.backlight = (port & BACKLIGHT) !== 0;
    const fell = (this.lastPort & E) !== 0 && (port & E) === 0;
    // The data lines are read while E is high and taken as it falls.
    if (fell) this.nibble((this.lastPort >> 4) & 0x0f, (this.lastPort & RS) !== 0);
    this.lastPort = port;
  }

  private nibble(n: number, data: boolean): void {
    if (this.eightBit) {
      // In 8-bit mode only D4–D7 are wired, so D0–D3 read 0: this is how the 4-bit set-up starts.
      this.execute(n << 4, data);
      return;
    }
    if (this.high === undefined) this.high = n;
    else {
      const byte = (this.high << 4) | n;
      this.high = undefined;
      this.execute(byte, data);
    }
  }

  private execute(byte: number, data: boolean): void {
    if (data) {
      this.ddram[this.address] = byte;
      this.step();
      if (this.shiftDisplay) this.shift += this.increment ? 1 : -1;
      return;
    }
    if (byte & 0x80) this.address = this.wrap(byte & 0x7f);
    else if (byte & 0x40) {
      /* set CGRAM address: the program's own characters, not drawn here */
    } else if (byte & 0x20) {
      this.eightBit = (byte & 0x10) !== 0;
      this.high = undefined;
      this.initialised = true;
    } else if (byte & 0x10) {
      // Cursor or display shift.
      if (byte & 0x08) this.shift += byte & 0x04 ? -1 : 1;
      else this.step(byte & 0x04 ? 1 : -1);
    } else if (byte & 0x08) this.displayOn = (byte & 0x04) !== 0;
    else if (byte & 0x04) {
      this.increment = (byte & 0x02) !== 0;
      this.shiftDisplay = (byte & 0x01) !== 0;
    } else if (byte & 0x02) {
      this.address = 0;
      this.shift = 0;
    } else if (byte & 0x01) {
      this.ddram.fill(0x20);
      this.address = 0;
      this.shift = 0;
      this.increment = true;
    }
  }

  /** Addresses run 0x00–0x27 and 0x40–0x67; past the end of one line is the start of the other. */
  private wrap(a: number): number {
    if (a >= 0x28 && a < 0x40) return 0x40;
    if (a >= 0x68) return 0;
    return a;
  }

  private step(by = this.increment ? 1 : -1): void {
    let a = this.address + by;
    if (by > 0) a = this.wrap(a);
    else if (a < 0) a = 0x67;
    else if (a === 0x3f) a = 0x27;
    this.address = a;
  }

  view(): LcdView {
    const line = (base: number) => {
      let s = '';
      for (let i = 0; i < 16; i++) s += lcdGlyph(this.ddram[base + ((((i + this.shift) % 40) + 40) % 40)]!);
      return s;
    };
    return { lines: [line(0), line(0x40)], backlight: this.backlight, ready: this.initialised, displayOn: this.displayOn };
  }
}

/**
 * The bytes LiquidCrystal_I2C writes to the expander for one controller byte: the high nibble
 * then the low one, each with E pulsed (backlight kept on). The block runner uses this to talk to
 * the simulated LCD exactly as the uploaded program would.
 */
export function lcdBytes(byte: number, data: boolean, backlight = true): number[] {
  const flags = (data ? RS : 0) | (backlight ? BACKLIGHT : 0);
  const out: number[] = [];
  for (const n of [byte >> 4, byte & 0x0f]) {
    const v = ((n & 0x0f) << 4) | flags;
    out.push(v | E, v);
  }
  return out;
}

/** LiquidCrystal_I2C's init(): three "8-bit" nibbles, the switch to 4 bits, then two lines, display on, clear, left to right. */
export function lcdInitBytes(): number[] {
  const nib = (n: number) => [(n << 4) | BACKLIGHT | E, (n << 4) | BACKLIGHT];
  return [BACKLIGHT, ...nib(3), ...nib(3), ...nib(3), ...nib(2), ...lcdBytes(0x28, false), ...lcdBytes(0x0c, false), ...lcdBytes(0x01, false), ...lcdBytes(0x06, false)];
}

/** setCursor(col, row) on a 16×2. */
export const lcdCursorBytes = (col: number, row: number): number[] => lcdBytes(0x80 | ((row ? 0x40 : 0) + Math.min(Math.max(Math.trunc(col), 0), 39)), false);
/** print(text), as the HD44780 takes it (one byte per character). */
export const lcdTextBytes = (text: string): number[] => [...text].flatMap((c) => lcdBytes(c.charCodeAt(0) & 0xff, true));
