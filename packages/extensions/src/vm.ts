/**
 * Block programs → Tariro VM bytecode, for boards running the Tariro runner (a phone has no Arduino
 * compiler). Each block does what its C++ and live-mode versions do (same pins, same limits, same
 * rounding); blocks the runner cannot do yet are listed so the learner knows what to change.
 */
import {
  chain,
  f32,
  fieldVariableId,
  inputBlock,
  isDisabled,
  nodeOfPinField,
  OP,
  packProgram,
  VM_MAX_SERVOS,
  VM_MAX_VARIABLES,
  type BlockJson,
  type BoardDefinition,
  type VmProgram,
  type WorkspaceJson,
} from '@tariro-studio/core';
import { DETECTOR_ACTIVE, DRIVE_MOVES, TRAFFIC_LIGHTS } from './live.js';

export interface VmProblem {
  blockId?: string;
  message: string;
}
export interface VmCompileResult {
  program?: VmProgram;
  /** The program as stored on the board (header, code, texts). */
  bytes?: Uint8Array;
  problems: VmProblem[];
}

/** Boards the runner is built for: ATmega328P boards (the runner is one firmware for all of them). */
export const runsTariroVm = (board: BoardDefinition): boolean => board.fqbn === 'arduino:avr:uno' || board.fqbn === 'arduino:avr:nano:cpu=atmega328';

class Fail extends Error {
  constructor(
    message: string,
    readonly blockId?: string,
  ) {
    super(message);
  }
}

class Compiler {
  private readonly code: number[] = [];
  private readonly texts: number[] = [];
  private readonly textAt = new Map<string, number>();
  private readonly vars = new Map<string, number>();
  private readonly servos = new Set<number>();
  private loops: Array<{ breaks: number[]; continues: number[] }> = [];
  /** The learner's own blocks ("My Blocks"): their parameters (as variables), and the calls to patch with their address. */
  private readonly procedures = new Map<string, { block: BlockJson; params: number[]; returns: boolean; calls: number[] }>();
  /** Compiling the body of one of the learner's blocks (for "if … return"). */
  private inProcedure: { returns: boolean } | undefined;
  readonly problems: VmProblem[] = [];

  constructor(private readonly board: BoardDefinition) {}

  // ── output ──
  private emit(...bytes: number[]): void {
    this.code.push(...bytes);
  }
  private here(): number {
    return this.code.length;
  }
  /** A jump whose target is filled in later; returns where to patch. */
  private jump(op: number): number {
    this.emit(op, 0, 0);
    return this.here() - 2;
  }
  private patch(at: number, to = this.here()): void {
    this.code[at] = to & 0xff;
    this.code[at + 1] = to >> 8;
  }
  private jumpTo(op: number, to: number): void {
    this.emit(op, to & 0xff, to >> 8);
  }
  private number(v: number): void {
    if (Number.isInteger(v) && v >= -128 && v <= 127) this.emit(OP.PUSH_I8, v & 0xff);
    else this.emit(OP.PUSH, ...f32(v));
  }
  private text(s: string): number {
    let at = this.textAt.get(s);
    if (at === undefined) {
      at = this.texts.length;
      // The runner prints plain ASCII; other characters become '?'.
      for (const ch of s) this.texts.push(ch.charCodeAt(0) < 128 ? ch.charCodeAt(0) : 63);
      this.texts.push(0);
      this.textAt.set(s, at);
    }
    return at;
  }
  private variable(b: BlockJson, field = 'VAR'): number {
    const id = fieldVariableId(b, field) ?? String(b.fields?.[field] ?? '');
    let i = this.vars.get(id);
    if (i === undefined) {
      i = this.vars.size;
      if (i >= VM_MAX_VARIABLES) throw new Fail(`The runner keeps up to ${VM_MAX_VARIABLES} variables.`, b.id);
      this.vars.set(id, i);
    }
    return i;
  }
  /** A hidden variable for the compiler's own use (a loop's end and step). */
  private hidden(): number {
    return this.variable({ type: '', fields: { VAR: `\u0000${this.vars.size}` } } as BlockJson);
  }

  // ── pins ──
  private field(b: BlockJson, name: string): string {
    return String(b.fields?.[name] ?? '');
  }
  private pin(b: BlockJson, name = 'PIN'): number {
    const node = nodeOfPinField(this.board, this.field(b, name));
    if (!node) throw new Fail(`Pin ${this.field(b, name) || '?'} is not a pin of ${this.board.name}.`, b.id);
    return Number(node.slice(1));
  }
  private channel(b: BlockJson, name = 'PIN'): number {
    const m = /^A(\d+)$/.exec(this.field(b, name));
    if (!m) throw new Fail(`Pin ${this.field(b, name)} is not an analog pin.`, b.id);
    return Number(m[1]);
  }

  // ── expressions: leave one number on the stack ──
  expr(b: BlockJson | undefined, fallback = 0): void {
    if (!b || isDisabled(b)) return this.number(fallback);
    const v = (name: string, fb = 0) => this.expr(inputBlock(b, name), fb);
    const binary = (op: number, a: string, c: string, fa = 0, fc = 0) => {
      v(a, fa);
      v(c, fc);
      this.emit(op);
    };
    switch (b.type) {
      case 'math_number':
        return this.number(Number(b.fields?.['NUM'] ?? 0) || 0);
      case 'logic_boolean':
        return this.number(this.field(b, 'BOOL') === 'TRUE' ? 1 : 0);
      case 'variables_get':
        return this.emit(OP.LOAD, this.variable(b));
      case 'math_arithmetic': {
        const op = { ADD: OP.ADD, MINUS: OP.SUB, MULTIPLY: OP.MUL, DIVIDE: OP.DIV, POWER: OP.POW }[this.field(b, 'OP')];
        if (op === undefined) throw new Fail('This maths operation cannot run on the board yet.', b.id);
        return binary(op, 'A', 'B');
      }
      case 'math_single': {
        const op = { ROOT: OP.SQRT, ABS: OP.ABS, NEG: OP.NEG }[this.field(b, 'OP')];
        if (op === undefined) throw new Fail('The runner does square root, absolute and negative; this one cannot run on the board yet.', b.id);
        v('NUM');
        return this.emit(op);
      }
      case 'math_round':
        v('NUM');
        return this.emit({ ROUNDUP: OP.CEIL, ROUNDDOWN: OP.FLOOR }[this.field(b, 'OP')] ?? OP.ROUND);
      case 'math_modulo':
        return binary(OP.MOD, 'DIVIDEND', 'DIVISOR', 0, 1);
      case 'math_constrain':
        v('VALUE');
        v('LOW');
        this.emit(OP.MAX);
        v('HIGH');
        return this.emit(OP.MIN);
      case 'math_random_int':
        v('FROM', 1);
        this.emit(OP.FLOOR);
        v('TO', 100);
        this.emit(OP.FLOOR);
        return this.emit(OP.RANDOM);
      case 'tariro_map':
        for (const n of ['VALUE', 'FROM_LOW', 'FROM_HIGH', 'TO_LOW', 'TO_HIGH']) v(n);
        return this.emit(OP.MAP);
      case 'tariro_millis':
        return this.emit(OP.MILLIS);
      case 'procedures_callreturn':
        return this.call(b, true);
      case 'logic_compare': {
        const op = { EQ: OP.EQ, NEQ: OP.NE, LT: OP.LT, LTE: OP.LE, GT: OP.GT, GTE: OP.GE }[this.field(b, 'OP')] ?? OP.EQ;
        return binary(op, 'A', 'B');
      }
      case 'logic_operation':
        return binary(this.field(b, 'OP') === 'OR' ? OP.OR : OP.AND, 'A', 'B');
      case 'logic_negate':
        v('BOOL');
        return this.emit(OP.NOT);
      case 'logic_ternary': {
        v('IF');
        const toElse = this.jump(OP.JZ);
        v('THEN');
        const toEnd = this.jump(OP.JMP);
        this.patch(toElse);
        v('ELSE');
        return this.patch(toEnd);
      }
      case 'io_digital_read':
        return this.emit(OP.DREAD, this.pin(b), this.field(b, 'PULL') === 'INPUT_PULLUP' ? 1 : 0);
      case 'io_analog_read':
        return this.emit(OP.AREAD, this.channel(b));
      case 'sensor_button_pressed':
        this.emit(OP.DREAD, this.pin(b), 1);
        return this.emit(OP.NOT);
      case 'basic_switch':
        // Wired to GND with the pull-up on: reads HIGH when open.
        this.emit(OP.DREAD, this.pin(b), 1);
        if (this.field(b, 'STATE') !== 'OPEN') this.emit(OP.NOT);
        return;
      case 'sensor_detect':
        this.emit(OP.DREAD, this.pin(b), 0);
        if ((DETECTOR_ACTIVE[this.field(b, 'SENSOR')] ?? 'HIGH') === 'LOW') this.emit(OP.NOT);
        return;
      case 'sensor_analog_level':
        // map(analogRead(pin), 0, 1023, 0, 100) in whole numbers.
        this.emit(OP.AREAD, this.channel(b));
        this.number(100);
        this.emit(OP.MUL);
        this.emit(OP.PUSH, ...f32(1023));
        this.emit(OP.DIV);
        return this.emit(OP.TRUNC);
      case 'sensor_ultrasonic_cm':
        return this.emit(OP.SONAR, this.pin(b, 'TRIG'), this.pin(b, 'ECHO'));
      case 'text':
      case 'text_join':
        throw new Fail('Text can be printed or shown on the LCD, but not used as a number on the board.', b.id);
      default:
        throw new Fail('This block cannot run on the Tariro runner yet. Upload it from a computer instead.', b.id);
    }
  }

  /** Text and numbers to print, part by part (a "join" prints each of its parts). */
  private printParts(b: BlockJson | undefined, str: number, num: number): void {
    if (!b || isDisabled(b)) return;
    if (b.type === 'text') {
      const s = String(b.fields?.['TEXT'] ?? '');
      if (s) this.emit(str, ...u16(this.text(s)));
      return;
    }
    if (b.type === 'text_join') {
      const n = Number((b.extraState as { itemCount?: number } | undefined)?.itemCount ?? 2);
      for (let i = 0; i < n; i++) this.printParts(inputBlock(b, `ADD${i}`), str, num);
      return;
    }
    this.expr(b);
    this.emit(num);
  }

  // ── statements ──
  statements(first: BlockJson | undefined): void {
    for (const b of chain(first)) {
      if (isDisabled(b)) continue;
      try {
        this.statement(b);
      } catch (e) {
        if (!(e instanceof Fail)) throw e;
        this.problems.push({ ...(e.blockId ?? b.id ? { blockId: e.blockId ?? b.id } : {}), message: e.message });
      }
    }
  }

  private statement(b: BlockJson): void {
    const v = (name: string, fb = 0) => this.expr(inputBlock(b, name), fb);
    const body = (name: string) => this.statements(inputBlock(b, name));
    const write = (pin: number, on: boolean) => {
      this.number(on ? 1 : 0);
      this.emit(OP.DWRITE, pin);
    };
    switch (b.type) {
      case 'tariro_forever': {
        const top = this.here();
        this.loops.push({ breaks: [], continues: [] });
        body('DO');
        const loop = this.loops.pop()!;
        for (const c of loop.continues) this.patch(c, top);
        this.jumpTo(OP.JMP, top);
        for (const x of loop.breaks) this.patch(x);
        return;
      }
      case 'controls_repeat_ext': {
        const count = this.hidden();
        v('TIMES', 10);
        this.emit(OP.FLOOR, OP.STORE, count);
        const top = this.here();
        this.emit(OP.LOAD, count);
        this.number(0);
        this.emit(OP.GT);
        const exit = this.jump(OP.JZ);
        this.loops.push({ breaks: [], continues: [] });
        body('DO');
        const loop = this.loops.pop()!;
        for (const c of loop.continues) this.patch(c);
        this.emit(OP.LOAD, count);
        this.number(1);
        this.emit(OP.SUB, OP.STORE, count);
        this.jumpTo(OP.JMP, top);
        this.patch(exit);
        for (const x of loop.breaks) this.patch(x);
        return;
      }
      case 'controls_whileUntil': {
        const top = this.here();
        v('BOOL');
        if (this.field(b, 'MODE') === 'UNTIL') this.emit(OP.NOT);
        const exit = this.jump(OP.JZ);
        this.loops.push({ breaks: [], continues: [] });
        body('DO');
        const loop = this.loops.pop()!;
        for (const c of loop.continues) this.patch(c, top);
        this.jumpTo(OP.JMP, top);
        this.patch(exit);
        for (const x of loop.breaks) this.patch(x);
        return;
      }
      case 'controls_for': {
        // Counts from FROM to TO (inclusive), up or down, in steps of |BY| (1 if 0), as the live mode does.
        const i = this.variable(b);
        const [to, step, up] = [this.hidden(), this.hidden(), this.hidden()];
        v('FROM', 1);
        this.emit(OP.STORE, i);
        v('TO', 10);
        this.emit(OP.STORE, to);
        v('BY', 1);
        this.emit(OP.ABS, OP.STORE, step);
        // A step of 0 counts in ones.
        this.emit(OP.LOAD, step);
        this.number(0);
        this.emit(OP.EQ);
        const keep = this.jump(OP.JZ);
        this.number(1);
        this.emit(OP.STORE, step);
        this.patch(keep);
        this.emit(OP.LOAD, i, OP.LOAD, to, OP.LE, OP.STORE, up);
        const top = this.here();
        // (up and i <= to) or (not up and i >= to)
        this.emit(OP.LOAD, up, OP.LOAD, i, OP.LOAD, to, OP.LE, OP.AND);
        this.emit(OP.LOAD, up, OP.NOT, OP.LOAD, i, OP.LOAD, to, OP.GE, OP.AND, OP.OR);
        const exit = this.jump(OP.JZ);
        this.loops.push({ breaks: [], continues: [] });
        body('DO');
        const loop = this.loops.pop()!;
        for (const c of loop.continues) this.patch(c);
        // i += up ? step : -step
        this.emit(OP.LOAD, i, OP.LOAD, step, OP.LOAD, up);
        this.number(2);
        this.emit(OP.MUL);
        this.number(1);
        this.emit(OP.SUB, OP.MUL, OP.ADD, OP.STORE, i);
        this.jumpTo(OP.JMP, top);
        this.patch(exit);
        for (const x of loop.breaks) this.patch(x);
        return;
      }
      case 'procedures_callnoreturn':
        return this.call(b, false);
      case 'procedures_ifreturn': {
        if (!this.inProcedure) throw new Fail('"if return" can only be used inside one of your own blocks.', b.id);
        v('CONDITION');
        const skip = this.jump(OP.JZ);
        if (this.inProcedure.returns) v('VALUE');
        this.emit(OP.RET);
        return this.patch(skip);
      }
      case 'controls_flow_statements': {
        const loop = this.loops.at(-1);
        if (!loop) throw new Fail('"Break out" and "continue" only work inside a loop.', b.id);
        (this.field(b, 'FLOW') === 'CONTINUE' ? loop.continues : loop.breaks).push(this.jump(OP.JMP));
        return;
      }
      case 'controls_if': {
        const st = (b.extraState as { elseIfCount?: number; hasElse?: boolean } | undefined) ?? {};
        const ends: number[] = [];
        for (let k = 0; k <= (st.elseIfCount ?? 0); k++) {
          v(`IF${k}`);
          const next = this.jump(OP.JZ);
          body(`DO${k}`);
          ends.push(this.jump(OP.JMP));
          this.patch(next);
        }
        if (st.hasElse) body('ELSE');
        for (const e of ends) this.patch(e);
        return;
      }
      case 'tariro_wait_seconds':
        v('SECONDS', 1);
        this.emit(OP.PUSH, ...f32(1000));
        this.emit(OP.MUL, OP.WAIT_MS);
        return;
      case 'tariro_wait_ms':
        v('MS', 0);
        return this.emit(OP.WAIT_MS);
      case 'variables_set':
        v('VALUE');
        return this.emit(OP.STORE, this.variable(b));
      case 'math_change': {
        const i = this.variable(b);
        this.emit(OP.LOAD, i);
        v('DELTA', 1);
        return this.emit(OP.ADD, OP.STORE, i);
      }
      case 'io_digital_write':
        return write(this.pin(b), this.field(b, 'STATE') !== 'LOW');
      case 'basic_led':
      case 'basic_buzzer':
        return write(this.pin(b), this.field(b, 'STATE') !== 'OFF');
      case 'io_pwm_write':
        v('VALUE');
        return this.emit(OP.PWM, this.pin(b));
      case 'basic_led_brightness':
        // 0–100 % → 0–255, whole numbers.
        v('LEVEL', 100);
        this.emit(OP.PUSH, ...f32(255));
        this.emit(OP.MUL);
        this.number(100);
        this.emit(OP.DIV, OP.TRUNC, OP.PWM, this.pin(b));
        return;
      case 'act_traffic_light': {
        const states = TRAFFIC_LIGHTS[this.field(b, 'LIGHT')] ?? TRAFFIC_LIGHTS['OFF']!;
        ['RED', 'YELLOW', 'GREEN'].forEach((f, k) => write(this.pin(b, f), states[k]!));
        return;
      }
      case 'act_rgb_led':
        for (const [f, input] of [['R', 'RV'], ['G', 'GV'], ['B', 'BV']] as const) {
          v(input);
          this.emit(OP.PWM, this.pin(b, f));
        }
        return;
      case 'act_relay': {
        const activeLow = this.field(b, 'ACTIVE') !== 'HIGH';
        return write(this.pin(b), (this.field(b, 'STATE') !== 'OFF') !== activeLow);
      }
      case 'act_servo': {
        const p = this.pin(b);
        this.servos.add(p);
        if (this.servos.size > VM_MAX_SERVOS) throw new Fail(`The runner drives up to ${VM_MAX_SERVOS} servos.`, b.id);
        v('ANGLE', 90);
        return this.emit(OP.SERVO, p);
      }
      case 'io_tone':
        v('FREQUENCY', 440);
        v('DURATION', 500);
        return this.emit(OP.TONE, this.pin(b));
      case 'tariro_motor_run':
      case 'tariro_motor_stop':
      case 'tariro_drive':
        return this.motors(b);
      case 'serial_print':
        this.printParts(inputBlock(b, 'VALUE'), OP.PRINT_STR, OP.PRINT);
        if (this.field(b, 'MODE') !== 'print') this.emit(OP.PRINT_NL);
        return;
      case 'pca_setup':
        this.format = 3;
        return this.emit(OP.PCA_INIT, this.pcaAddress(b));
      case 'pca_servo': {
        // The firmware sets the chip up the first time it is used, as tariroPcaServo does.
        this.format = 3;
        v('ANGLE', 90);
        return this.emit(OP.PCA_SERVO, this.pcaAddress(b), Math.min(Math.max(Math.trunc(Number(this.field(b, 'CHANNEL')) || 0), 0), 15));
      }
      case 'lcd_setup':
        return this.emit(OP.LCD_INIT, this.field(b, 'ADDR') === '0x3F' ? 0x3f : 0x27);
      case 'lcd_clear':
        return this.emit(OP.LCD_CLEAR);
      case 'lcd_print':
        v('COL', 1);
        this.emit(OP.LCD_CURSOR, this.field(b, 'ROW') === '1' ? 1 : 0);
        return this.printParts(inputBlock(b, 'TEXT'), OP.LCD_STR, OP.LCD_PRINT);
      default:
        throw new Fail('This block cannot run on the Tariro runner yet. Upload it from a computer instead.', b.id);
    }
  }

  /** The board's motor driver: one direction pin and one PWM enable per motor (as the live mode drives it). */
  private motors(b: BlockJson): void {
    const pins = this.board.onboard?.find((o) => o.kind === 'dual-motor-driver')?.pins;
    if (!pins || pins['INA'] === undefined) throw new Fail(`${this.board.name} has no onboard motor driver the runner knows.`, b.id);
    const run = (m: 'A' | 'B', forward: boolean | 'field', share: number) => {
      // direction
      if (forward === 'field') this.number(this.field(b, 'DIRECTION') !== 'BACKWARD' ? 1 : 0);
      else this.number(forward ? 1 : 0);
      this.emit(OP.DWRITE, pins[`IN${m}`]!);
      // speed: 0–100 % × share → 0–255
      this.expr(inputBlock(b, 'SPEED'), 50);
      this.emit(OP.PUSH, ...f32((255 * share) / 100));
      this.emit(OP.MUL, OP.TRUNC);
      this.number(0);
      this.emit(OP.MAX);
      this.emit(OP.PUSH, ...f32(255));
      this.emit(OP.MIN, OP.PWM, pins[`EN${m}`]!);
    };
    if (b.type === 'tariro_motor_run') return run(this.field(b, 'MOTOR') === 'B' ? 'B' : 'A', 'field', 1);
    if (b.type === 'tariro_drive') {
      const [lf, lk, rf, rk] = DRIVE_MOVES[this.field(b, 'MOVE')] ?? DRIVE_MOVES['FORWARD']!;
      run('A', lf, lk);
      return run('B', rf, rk);
    }
    const m = this.field(b, 'MOTOR');
    for (const motor of m === 'BOTH' ? (['A', 'B'] as const) : [m === 'B' ? ('B' as const) : ('A' as const)]) {
      this.number(0);
      this.emit(OP.PWM, pins[`EN${motor}`]!);
    }
  }

  /** Note the learner's own blocks before compiling anything, so calls can refer to them. */
  declare(defs: BlockJson[]): void {
    for (const d of defs) {
      const name = String(d.fields?.['NAME'] ?? '');
      const params = ((d.extraState as { params?: Array<{ name: string; id?: string }> } | undefined)?.params ?? []).map((p) => this.variable({ type: '', fields: { VAR: { id: p.id ?? p.name } } } as BlockJson));
      this.procedures.set(name, { block: d, params, returns: d.type === 'procedures_defreturn', calls: [] });
    }
  }

  /**
   * A call to one of the learner's blocks. Its parameters are variables: their values are kept on
   * the stack around the call and put back after it, so a block that calls itself works.
   */
  private call(b: BlockJson, valued: boolean): void {
    const st = (b.extraState as { name?: string } | undefined) ?? {};
    const proc = this.procedures.get(st.name ?? '');
    if (!proc) throw new Fail(`The block "${st.name ?? '?'}" has no definition: make it again in My Blocks.`, b.id);
    for (const p of proc.params) this.emit(OP.LOAD, p);
    proc.params.forEach((_, i) => this.expr(inputBlock(b, `ARG${i}`)));
    for (let i = proc.params.length - 1; i >= 0; i--) this.emit(OP.STORE, proc.params[i]!);
    proc.calls.push(this.jump(OP.CALL));
    // The result (if any) stays on top while the saved parameters go back.
    for (let i = proc.params.length - 1; i >= 0; i--) {
      if (valued && proc.returns) this.emit(OP.SWAP);
      this.emit(OP.STORE, proc.params[i]!);
    }
    if (valued && !proc.returns) this.number(0);
  }

  /** Each of the learner's blocks, after the main program: its body, then RET. */
  private procedureBodies(): void {
    const starts = new Map<string, number>();
    for (const [name, proc] of this.procedures) {
      starts.set(name, this.here());
      this.inProcedure = { returns: proc.returns };
      this.loops = [];
      this.statements(inputBlock(proc.block, 'STACK'));
      if (proc.returns) this.expr(inputBlock(proc.block, 'RETURN'));
      this.emit(OP.RET);
      this.inProcedure = undefined;
    }
    // Only now: calls made inside the blocks' own bodies (one calling itself, or another) are known too.
    for (const [name, proc] of this.procedures) for (const c of proc.calls) this.patch(c, starts.get(name)!);
  }

  finish(): VmProgram {
    this.emit(OP.END);
    this.procedureBodies();
    if (this.problems.length) throw new Fail(this.problems[0]!.message, this.problems[0]!.blockId);
    if (this.here() > 0xffff) throw new Fail('The program is too long for the runner.');
    return { ...(this.format > 2 ? { format: this.format } : {}), code: new Uint8Array(this.code), texts: new Uint8Array(this.texts), variables: this.vars.size };
  }
  /** A PCA9685 block's board address (0x40 for blocks saved before there was a choice). */
  private pcaAddress(b: BlockJson): number {
    const a = Number(this.field(b, 'ADDR'));
    return Number.isInteger(a) && a >= 0x40 && a <= 0x7f ? a : 0x40;
  }
  /** The program format the blocks need (3 with the PCA9685). */
  private format = 2;
}

const u16 = (v: number) => [v & 0xff, v >> 8];

/** Compile the "when board starts up" program. Other top-level stacks (functions, other events) are reported. */
export function compileVm(workspace: WorkspaceJson, board: BoardDefinition): VmCompileResult {
  if (!runsTariroVm(board)) return { problems: [{ message: `The Tariro runner is for ATmega328P boards (Tariro, Malkon One, Uno, Nano). For ${board.name}, use MicroPython, or upload from a computer.` }] };
  const tops = (workspace.blocks?.blocks ?? []).filter((b) => !isDisabled(b));
  const start = tops.find((b) => b.type === 'tariro_on_start');
  if (!start) return { problems: [{ message: 'Add a "when board starts up" block: the runner starts the program there.' }] };
  const c = new Compiler(board);
  const defs = tops.filter((b) => b.type === 'procedures_defnoreturn' || b.type === 'procedures_defreturn');
  for (const other of tops) if (other !== start && !defs.includes(other)) c.problems.push({ ...(other.id ? { blockId: other.id } : {}), message: 'The runner runs the "when board starts up" program and your own blocks; other loose blocks are left out.' });
  c.declare(defs);
  c.statements(inputBlock(start, 'DO'));
  if (c.problems.length) return { problems: c.problems };
  try {
    const program = c.finish();
    return { program, bytes: packProgram(program), problems: [] };
  } catch (e) {
    if (e instanceof Fail) return { problems: c.problems.length ? c.problems : [{ ...(e.blockId ? { blockId: e.blockId } : {}), message: e.message }] };
    return { problems: [{ message: e instanceof Error ? e.message : String(e) }] };
  }
}
