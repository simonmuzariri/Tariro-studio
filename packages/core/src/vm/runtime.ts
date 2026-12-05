/**
 * The Tariro VM in TypeScript: the same machine as the runner firmware, for tests and for checking
 * a program before it is sent. It drives a `LiveBoard` (the circuit simulator) the way the firmware
 * drives the pins. Numbers are 32-bit floats, as on the board.
 */
import type { LiveBoard } from '../live/firmata.js';
import { OP, VM_MAX_CALL_DEPTH, type VmProgram } from './format.js';
import { pca9685InitBytes, pca9685ServoBytes } from '../sim/pca9685.js';

export interface VmHost {
  io: LiveBoard;
  sleep(ms: number): Promise<void>;
  now(): number;
  print(text: string): void;
  /** The LCD (when the program uses one): set-up, clear, cursor and text, as the firmware's LiquidCrystal_I2C. */
  lcd?: { init(address: number): void; clear(): void; cursor(col: number, row: number): void; print(text: string): void };
}

const f = Math.fround;
/** Numbers printed as the C++ does: whole numbers without decimals, others with two. */
export const vmText = (v: number): string => (Number.isInteger(v) && Math.abs(v) < 2e9 ? String(v) : v.toFixed(2));

export class VmRun {
  private stopped = false;
  constructor(
    private readonly program: VmProgram,
    private readonly host: VmHost,
  ) {}

  stop(): void {
    this.stopped = true;
  }

  /** Runs until the program ends, `stop()`, or `maxSteps` instructions (a guard for tests). */
  async run(maxSteps = Infinity): Promise<void> {
    const { code, texts } = this.program;
    const vars = new Float32Array(Math.max(this.program.variables, 1));
    const stack: number[] = [];
    const pop = () => stack.pop() ?? 0;
    const u8 = () => code[pc++]!;
    const u16 = () => {
      const v = code[pc]! | (code[pc + 1]! << 8);
      pc += 2;
      return v;
    };
    const text = (at: number) => {
      let s = '';
      for (let i = at; i < texts.length && texts[i] !== 0; i++) s += String.fromCharCode(texts[i]!);
      return s;
    };
    let pc = 0;
    const returns: number[] = [];
    for (let steps = 0; !this.stopped && steps < maxSteps && pc < code.length; steps++) {
      const op = code[pc++]!;
      switch (op) {
        case OP.END:
          return;
        case OP.PUSH: {
          stack.push(new Float32Array(code.slice(pc, pc + 4).buffer)[0]!);
          pc += 4;
          break;
        }
        case OP.PUSH_I8:
          stack.push(((u8() << 24) >> 24) | 0);
          break;
        case OP.LOAD:
          stack.push(vars[u8()]!);
          break;
        case OP.STORE:
          vars[u8()] = pop();
          break;
        case OP.POP:
          pop();
          break;
        case OP.JMP:
          pc = u16();
          break;
        case OP.JZ: {
          const to = u16();
          if (pop() === 0) pc = to;
          break;
        }
        case OP.CALL: {
          const to = u16();
          if (returns.length >= VM_MAX_CALL_DEPTH) throw new Error('Your blocks call each other too deeply (more than 16 at once).');
          returns.push(pc);
          pc = to;
          break;
        }
        case OP.RET:
          if (!returns.length) return;
          pc = returns.pop()!;
          break;
        case OP.SWAP: {
          const b = pop();
          const a = pop();
          stack.push(b, a);
          break;
        }
        case OP.ADD:
        case OP.SUB:
        case OP.MUL:
        case OP.DIV:
        case OP.MOD:
        case OP.POW:
        case OP.MIN:
        case OP.MAX:
        case OP.EQ:
        case OP.NE:
        case OP.LT:
        case OP.LE:
        case OP.GT:
        case OP.GE:
        case OP.AND:
        case OP.OR:
        case OP.RANDOM: {
          const b = pop();
          const a = pop();
          const r =
            op === OP.ADD ? a + b
            : op === OP.SUB ? a - b
            : op === OP.MUL ? a * b
            : op === OP.DIV ? (b === 0 ? 0 : a / b)
            : op === OP.MOD ? (b === 0 ? 0 : a % b)
            : op === OP.POW ? a ** b
            : op === OP.MIN ? Math.min(a, b)
            : op === OP.MAX ? Math.max(a, b)
            : op === OP.EQ ? Number(a === b)
            : op === OP.NE ? Number(a !== b)
            : op === OP.LT ? Number(a < b)
            : op === OP.LE ? Number(a <= b)
            : op === OP.GT ? Number(a > b)
            : op === OP.GE ? Number(a >= b)
            : op === OP.AND ? Number(a !== 0 && b !== 0)
            : op === OP.OR ? Number(a !== 0 || b !== 0)
            : Math.floor(Math.min(a, b) + Math.random() * (Math.abs(b - a) + 1));
          stack.push(f(r));
          break;
        }
        case OP.NEG:
          stack.push(-pop());
          break;
        case OP.ABS:
          stack.push(Math.abs(pop()));
          break;
        case OP.SQRT:
          stack.push(f(Math.sqrt(pop())));
          break;
        case OP.ROUND:
          stack.push(Math.round(pop()));
          break;
        case OP.CEIL:
          stack.push(Math.ceil(pop()));
          break;
        case OP.FLOOR:
          stack.push(Math.floor(pop()));
          break;
        case OP.TRUNC:
          stack.push(Math.trunc(pop()));
          break;
        case OP.NOT:
          stack.push(Number(pop() === 0));
          break;
        case OP.MAP: {
          const [toHigh, toLow, fromHigh, fromLow, x] = [pop(), pop(), pop(), pop(), pop()];
          stack.push(fromHigh === fromLow ? toLow : f(((x - fromLow) * (toHigh - toLow)) / (fromHigh - fromLow) + toLow));
          break;
        }
        case OP.WAIT_MS:
          await this.host.sleep(Math.max(0, pop()));
          break;
        case OP.MILLIS:
          stack.push(Math.floor(this.host.now()));
          break;
        case OP.DWRITE:
          await this.host.io.digitalWrite(u8(), pop() !== 0);
          break;
        case OP.DREAD: {
          const pin = u8();
          stack.push(Number(await this.host.io.digitalRead(pin, u8() !== 0)));
          break;
        }
        case OP.AREAD:
          stack.push(await this.host.io.analogRead(u8()));
          break;
        case OP.PWM:
          await this.host.io.analogWrite(u8(), Math.min(Math.max(Math.trunc(pop()), 0), 255));
          break;
        case OP.SERVO:
          await this.host.io.servoWrite(u8(), Math.min(Math.max(pop(), 0), 180));
          break;
        case OP.TONE: {
          // Like Arduino's tone(pin, frequency, duration): it starts the note and carries on.
          const pin = u8();
          pop();
          pop();
          await this.host.io.digitalWrite(pin, true);
          break;
        }
        case OP.NOTONE:
          await this.host.io.digitalWrite(u8(), false);
          break;
        case OP.SONAR: {
          const trig = u8();
          const echo = u8();
          stack.push(this.host.io.distanceCm?.(trig, echo) ?? 0);
          break;
        }
        case OP.PRINT:
          this.host.print(vmText(pop()));
          break;
        case OP.PRINT_STR:
          this.host.print(text(u16()));
          break;
        case OP.PRINT_NL:
          this.host.print('\n');
          break;
        case OP.LCD_INIT:
          this.host.lcd?.init(u8());
          break;
        case OP.LCD_CLEAR:
          this.host.lcd?.clear();
          break;
        case OP.LCD_CURSOR: {
          const row = u8();
          this.host.lcd?.cursor(Math.min(Math.max(Math.trunc(pop()) - 1, 0), 15), row);
          break;
        }
        case OP.LCD_PRINT:
          this.host.lcd?.print(vmText(pop()));
          break;
        case OP.LCD_STR:
          this.host.lcd?.print(text(u16()));
          break;
        case OP.PCA_INIT: {
          const address = u8();
          for (const t of pca9685InitBytes()) this.host.io.i2cWrite?.(address, t);
          break;
        }
        case OP.PCA_SERVO: {
          const address = u8();
          this.host.io.i2cWrite?.(address, pca9685ServoBytes(u8() & 15, Math.min(Math.max(pop(), 0), 180)));
          break;
        }
        default:
          throw new Error(`Unknown instruction 0x${op.toString(16)} at ${pc - 1}.`);
      }
    }
  }
}
