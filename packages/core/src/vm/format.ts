/**
 * The Tariro VM: block programs as compact bytecode, so a phone (which cannot run the Arduino
 * compiler) can put a program on a board. The "Tariro runner" firmware (resources/firmware/
 * tariro-runner) is flashed once; it keeps the program in EEPROM, runs it at power-on, and takes a
 * new one over its serial port (the USB cable, or an HC-05 / HM-10 module on RX and TX) at 9600 baud.
 *
 * A stack machine on 32-bit floats. The opcode numbers here and in the firmware must match
 * (tested by running compiled programs in the firmware on the emulated ATmega328P).
 */

export const VM_BAUD = 9600;
/**
 * The newest program format a runner reads. 2: calls to the learner's own blocks (CALL, RET, SWAP);
 * 3: the PCA9685 servo driver (PCA_INIT, PCA_SERVO). A program is stamped with the lowest format it
 * needs, so a runner that reads format 2 still takes every program without a PCA9685.
 */
export const VM_FORMAT = 3;
/** The format of programs that use nothing newer (what every runner since format 2 reads). */
export const VM_BASE_FORMAT = 2;
/** The ATmega328P's EEPROM: the whole program (header, code and texts) must fit. */
export const VM_MAX_BYTES = 1024;
export const VM_HEADER_BYTES = 10;
export const VM_MAX_VARIABLES = 32;
/** How deep the learner's own blocks may call each other (the runner's return stack). */
export const VM_MAX_CALL_DEPTH = 16;
/** Servos the runner can drive at once (the Servo library on an ATmega328P: 12). */
export const VM_MAX_SERVOS = 12;

export const OP = {
  END: 0x00,
  PUSH: 0x01, // f32
  PUSH_I8: 0x02, // i8
  LOAD: 0x03, // var
  STORE: 0x04, // var
  POP: 0x05,
  JMP: 0x06, // u16 address
  JZ: 0x07, // u16 address: pop; jump if 0
  CALL: 0x08, // u16 address: a learner's own block
  RET: 0x09, // back to after its CALL (the end of the program, outside a call)
  SWAP: 0x0a, // the top two numbers change places
  ADD: 0x10,
  SUB: 0x11,
  MUL: 0x12,
  DIV: 0x13,
  MOD: 0x14,
  POW: 0x15,
  NEG: 0x16,
  ABS: 0x17,
  SQRT: 0x18,
  ROUND: 0x19,
  CEIL: 0x1a,
  FLOOR: 0x1b,
  MIN: 0x1c,
  MAX: 0x1d,
  RANDOM: 0x1e, // pop high, low: a whole number low…high
  MAP: 0x1f, // pop toHigh, toLow, fromHigh, fromLow, x
  EQ: 0x20,
  NE: 0x21,
  LT: 0x22,
  LE: 0x23,
  GT: 0x24,
  GE: 0x25,
  AND: 0x26,
  OR: 0x27,
  NOT: 0x28,
  TRUNC: 0x29,
  WAIT_MS: 0x30, // pop ms
  MILLIS: 0x31,
  DWRITE: 0x40, // pin; pop level
  DREAD: 0x41, // pin, pullup; push 0/1
  AREAD: 0x42, // channel; push 0…1023
  PWM: 0x43, // pin; pop 0…255
  SERVO: 0x44, // pin; pop angle
  TONE: 0x45, // pin; pop duration ms, frequency
  NOTONE: 0x46, // pin
  SONAR: 0x47, // trig, echo; push cm (0 = no echo)
  PRINT: 0x50, // pop number
  PRINT_STR: 0x51, // u16 offset into the texts
  PRINT_NL: 0x52,
  LCD_INIT: 0x58, // address
  LCD_CLEAR: 0x59,
  LCD_CURSOR: 0x5a, // row; pop column (1…16)
  LCD_PRINT: 0x5b, // pop number
  LCD_STR: 0x5c, // u16 offset
  PCA_INIT: 0x60, // address: a PCA9685: sleep, 50 Hz, awake with auto-increment (format 3)
  PCA_SERVO: 0x61, // address, channel; pop angle (format 3)
} as const;
export type Opcode = (typeof OP)[keyof typeof OP];

/** CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF): over the program after its header, and over each frame. */
export function crc16(bytes: Uint8Array | number[], start = 0, end = bytes.length): number {
  let crc = 0xffff;
  for (let i = start; i < end; i++) {
    crc ^= bytes[i]! << 8;
    for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

export interface VmProgram {
  /** The format it needs (VM_BASE_FORMAT when missing). */
  format?: number;
  code: Uint8Array;
  /** NUL-terminated texts, referred to by their offset. */
  texts: Uint8Array;
  variables: number;
}

/** The program as stored in EEPROM: "TV", format, variable count, code length, texts length, CRC, code, texts. */
export function packProgram(p: VmProgram): Uint8Array {
  const total = VM_HEADER_BYTES + p.code.length + p.texts.length;
  if (total > VM_MAX_BYTES) throw new Error(`The program is ${total} bytes; the board keeps up to ${VM_MAX_BYTES}. Make it shorter (fewer blocks or shorter texts).`);
  const out = new Uint8Array(total);
  out.set([0x54, 0x56, p.format ?? VM_BASE_FORMAT, p.variables, p.code.length & 0xff, p.code.length >> 8, p.texts.length & 0xff, p.texts.length >> 8]);
  out.set(p.code, VM_HEADER_BYTES);
  out.set(p.texts, VM_HEADER_BYTES + p.code.length);
  const crc = crc16(out, VM_HEADER_BYTES);
  out[8] = crc & 0xff;
  out[9] = crc >> 8;
  return out;
}

export function unpackProgram(bytes: Uint8Array): VmProgram {
  if (bytes.length < VM_HEADER_BYTES || bytes[0] !== 0x54 || bytes[1] !== 0x56) throw new Error('Not a Tariro VM program.');
  if (bytes[2]! < VM_BASE_FORMAT || bytes[2]! > VM_FORMAT) throw new Error(`Program format ${bytes[2]} is not known (this runner reads formats ${VM_BASE_FORMAT} to ${VM_FORMAT}).`);
  const codeLen = bytes[4]! | (bytes[5]! << 8);
  const textLen = bytes[6]! | (bytes[7]! << 8);
  if (VM_HEADER_BYTES + codeLen + textLen !== bytes.length) throw new Error('The program is cut short.');
  if (crc16(bytes, VM_HEADER_BYTES) !== (bytes[8]! | (bytes[9]! << 8))) throw new Error('The program is damaged (its checksum does not match).');
  return { ...(bytes[2]! > VM_BASE_FORMAT ? { format: bytes[2]! } : {}), variables: bytes[3]!, code: bytes.slice(VM_HEADER_BYTES, VM_HEADER_BYTES + codeLen), texts: bytes.slice(VM_HEADER_BYTES + codeLen) };
}

// ───────────────────────── the serial protocol ─────────────────────────

/**
 * A frame to the runner: 0xA5, command, length (2 bytes), payload, CRC-16 of command…payload. The
 * runner answers each with one line: "@TV OK …" or "@TV ERR …".
 *
 * The board has 2 KB of RAM and EEPROM takes about 3.3 ms a byte to write, so a program goes in
 * chunks: WRITE (offset, up to 32 bytes) for each, then RUN, which checks the whole program's
 * checksum before starting it. STOP halts the program and switches its outputs off.
 */
export const FRAME_START = 0xa5;
export const CMD = { INFO: 0x49, WRITE: 0x57, RUN: 0x52, STOP: 0x53 } as const;
export const VM_CHUNK = 32;

/** The frames that put a program on the runner and start it. */
export function programFrames(program: Uint8Array): Uint8Array[] {
  const frames: Uint8Array[] = [frame(CMD.STOP)];
  for (let at = 0; at < program.length; at += VM_CHUNK) {
    const part = program.slice(at, at + VM_CHUNK);
    frames.push(frame(CMD.WRITE, new Uint8Array([at & 0xff, at >> 8, ...part])));
  }
  frames.push(frame(CMD.RUN));
  return frames;
}
/** The runner's replies are lines starting with this, so they stand apart from what the program prints. */
export const REPLY_PREFIX = '@TV ';

export function frame(cmd: number, payload: Uint8Array = new Uint8Array()): Uint8Array {
  const out = new Uint8Array(6 + payload.length);
  out.set([FRAME_START, cmd, payload.length & 0xff, payload.length >> 8]);
  out.set(payload, 4);
  const crc = crc16(out, 1, 4 + payload.length);
  out[4 + payload.length] = crc & 0xff;
  out[5 + payload.length] = crc >> 8;
  return out;
}

/** A float as the runner stores it (IEEE 754 single, little-endian, as avr-gcc's float). */
export function f32(value: number): number[] {
  const b = new Uint8Array(new Float32Array([value]).buffer);
  return [...b];
}
