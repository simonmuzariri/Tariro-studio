/**
 * What typed code needs on the bench: reads an Arduino C++ or MicroPython program for the pins it uses and
 * what it does with them. The kind of part comes from the call (`tone` is a buzzer, `attach` a servo), then
 * from the names the learner gave ("buttonPin", "// soil sensor"). It is a reader of small programs, not a
 * compiler: a pin worked out while the program runs is not found.
 */
import type { BoardDefinition, LedColour } from '@tariro-studio/core';
import { analogFromName, finish, NeedList, type ArmJointIndex, type DetectorWhat, type Need, type Program } from './needs.js';

type Language = 'arduino' | 'micropython';

interface Fn {
  name: string;
  params: string[];
  start: number;
  end: number;
}
interface Loop {
  name: string;
  values: () => string[];
  start: number;
  end: number;
}
interface Call {
  name: string;
  args: string[];
  pos: number;
}
interface Use {
  names: string;
  out?: boolean;
  in?: boolean;
  up?: boolean;
  pwm?: boolean;
  tone?: boolean;
  servo?: boolean;
  interrupt?: boolean;
  analog?: boolean;
  /** Its first level, and whether that was set before it became an output (as relays are, to start switched off). */
  first?: 'HIGH' | 'LOW';
  early?: boolean;
}

/** Split at the commas that are not inside brackets. */
function splitArgs(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < s.length; i++) {
    if ('([{'.includes(s[i]!)) depth++;
    else if (')]}'.includes(s[i]!)) depth--;
    else if (s[i] === ',' && depth === 0) {
      out.push(s.slice(from, i));
      from = i + 1;
    }
  }
  out.push(s.slice(from));
  return out.map((x) => x.trim()).filter((x) => x !== '');
}
/** The index of the bracket that closes the one at `open`. */
function closing(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if ('([{'.includes(s[i]!)) depth++;
    else if (')]}'.includes(s[i]!) && --depth === 0) return i;
  }
  return s.length;
}
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

class Reader {
  readonly text: string;
  private readonly comments = new Map<number, string>();
  private readonly notes = new Map<string, string>();
  readonly functions: Fn[] = [];
  private readonly loops: Loop[] = [];
  /** name → its value's text, the first time it is given one. */
  private readonly values = new Map<string, { expr: string; comment: string }>();

  constructor(
    source: string,
    private readonly board: BoardDefinition,
    readonly language: Language,
  ) {
    for (const m of source.matchAll(/^\s*(?:\*|#|\/\/)[ \t]*pin[ \t]+([A-Z]*\d+)[ \t]*[:=][ \t]*([^\n]+)/gim)) this.notes.set(m[1]!.replace(/^D(?=\d)/i, '').toUpperCase(), m[2]!);
    this.text = this.clean(source);
    this.findFunctions();
    this.dropHelpers();
    this.findValues();
    this.findLoops();
  }

  /** Comments out (kept by line, for what they say of a pin), and strings emptied. */
  private clean(source: string): string {
    const py = this.language === 'micropython';
    let line = 0;
    return source.replace(/\r/g, '').replace(py ? /"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|#[^\n]*|\n/g : /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\n/g, (m) => {
      if (m === '\n') return line++, m;
      if (py ? m.startsWith('#') : m.startsWith('//')) {
        this.comments.set(line, m.slice(2));
        return '';
      }
      if (/^('''|""")/.test(m) || m.startsWith('/*')) {
        const lines = m.split('\n').length - 1;
        line += lines;
        return '\n'.repeat(lines);
      }
      // Short names and addresses in quotes are kept ("first", 'A'); what a program prints is not.
      return m.length <= 9 ? m : `${m[0]}${m[0]}`;
    });
  }
  private commentAt(pos: number): string {
    return this.comments.get(this.text.slice(0, pos).split('\n').length - 1) ?? '';
  }
  /** Where a Python block that starts at the line of `pos` ends: the next line that is not indented more. */
  private blockEnd(pos: number): number {
    const start = this.text.lastIndexOf('\n', pos) + 1;
    const indent = /^[ \t]*/.exec(this.text.slice(start))![0].length;
    let at = this.text.indexOf('\n', pos);
    while (at >= 0 && at < this.text.length) {
      const next = this.text.indexOf('\n', at + 1);
      const l = this.text.slice(at + 1, next < 0 ? undefined : next);
      if (l.trim() && /^[ \t]*/.exec(l)![0].length <= indent) return at;
      if (next < 0) break;
      at = next;
    }
    return this.text.length;
  }
  private findFunctions(): void {
    if (this.language === 'micropython') {
      for (const m of this.text.matchAll(/^[ \t]*def\s+(\w+)\s*\(([^)]*)\)[^\n]*:/gm)) this.functions.push({ name: m[1]!, params: splitArgs(m[2]!).map((p) => p.replace(/[:=].*$/s, '').trim()), start: m.index, end: this.blockEnd(m.index + m[0].length - 1) });
      return;
    }
    for (const m of this.text.matchAll(/^[ \t]*(?:[A-Za-z_][\w:<>]*[\s*&]+)+(\w+)\s*\(([^()]*)\)\s*\{/gm)) {
      if (/^(if|for|while|switch|else|return)$/.test(m[1]!)) continue;
      const open = m.index + m[0].length - 1;
      this.functions.push({ name: m[1]!, params: splitArgs(m[2]!).map((p) => /(\w+)\s*(?:\[\s*\])?\s*(?:=.*)?$/s.exec(p)?.[1] ?? ''), start: m.index, end: closing(this.text, open) + 1 });
    }
  }
  /** The app's own runtime ("tariroMotor") is known by name: what is inside it says nothing of the circuit. */
  private dropHelpers(): void {
    let t = this.text;
    for (const f of this.functions) if (/^tariro/i.test(f.name)) t = t.slice(0, f.start) + t.slice(f.start, f.end).replace(/[^\n]/g, ' ') + t.slice(f.end);
    (this as { text: string }).text = t;
    for (let i = this.functions.length - 1; i >= 0; i--) if (/^tariro/i.test(this.functions[i]!.name)) this.functions.splice(i, 1);
  }
  private findValues(): void {
    const keep = (name: string, expr: string, pos: number) => {
      if (!this.values.has(name)) this.values.set(name, { expr: expr.trim(), comment: this.commentAt(pos) });
    };
    if (this.language === 'arduino') {
      for (const m of this.text.matchAll(/^[ \t]*#define[ \t]+(\w+)[ \t]+([^\n]+)/gm)) keep(m[1]!, m[2]!, m.index);
      const declared = /(?:^|[;{})])\s*(?:static\s+|const\s+|constexpr\s+|volatile\s+)*(?:unsigned\s+)?(?:int|byte|char|long|short|float|double|uint8_t|uint16_t|int8_t|int16_t|gpio_num_t|auto)\s+(?:const\s+)?([^;{(]*(?:\{[^}]*\})?[^;({]*);/gm;
      for (let m = declared.exec(this.text); m; m = declared.exec(this.text)) {
        const end = m.index + m[0].length - 1;
        declared.lastIndex = end; // the ";" also starts the next declaration on the same line
        for (const d of splitArgs(m[1]!)) {
          const v = /^(\w+)\s*(?:\[[^\]]*\])?\s*=\s*([\s\S]+)$/.exec(d);
          if (v) keep(v[1]!, v[2]!, end);
        }
      }
      for (const m of this.text.matchAll(/enum\s*\w*\s*\{([^}]*)\}/g)) for (const d of splitArgs(m[1]!)) keep(d.split('=')[0]!.trim(), d.split('=')[1] ?? '', m.index);
    } else
      for (const m of this.text.matchAll(/^[ \t]*(\w+(?:\s*,\s*\w+)*)\s*=\s*([^=\n](?:[^\n]*))/gm)) {
        const names = m[1]!.split(',').map((x) => x.trim());
        const exprs = splitArgs(m[2]!);
        if (names.length > 1 && exprs.length === names.length) names.forEach((n, i) => keep(n, exprs[i]!, m.index));
        else if (names.length === 1) keep(names[0]!, m[2]!, m.index);
      }
  }
  private findLoops(): void {
    if (this.language === 'arduino') {
      for (const m of this.text.matchAll(/\bfor\s*\(/g)) {
        const close = closing(this.text, m.index + m[0].length - 1);
        const head = this.text.slice(m.index + m[0].length, close);
        const after = /^\s*\{/.exec(this.text.slice(close + 1));
        const end = after ? closing(this.text, close + after[0].length) : this.text.indexOf(';', close + 1);
        const each = /(\w+)\s*:\s*(.+)$/s.exec(head);
        const count = /(\w+)\s*=\s*([^;]+);\s*\1\s*(<=?|>=?)\s*([^;]+);\s*(?:\+\+\1|\1\s*\+\+|--\1|\1\s*--|\1\s*([+-])=\s*(\d+))/s.exec(head);
        if (each && !head.includes(';')) this.loops.push({ name: each[1]!, values: () => this.numbers(each[2]!, m.index), start: m.index, end });
        else if (count)
          this.loops.push({
            name: count[1]!,
            values: () => {
              const [a, b] = [Number(this.numbers(count[2]!, m.index)[0]), Number(this.numbers(this.length(count[4]!), m.index)[0])];
              if (!Number.isFinite(a) || !Number.isFinite(b)) return [];
              const step = Number(count[6] ?? 1);
              const out: string[] = [];
              if (count[3]!.startsWith('<')) for (let i = a; (count[3] === '<' ? i < b : i <= b) && out.length < 64; i += step) out.push(String(i));
              else for (let i = a; (count[3] === '>' ? i > b : i >= b) && out.length < 64; i -= step) out.push(String(i));
              return out;
            },
            start: m.index,
            end,
          });
      }
      return;
    }
    for (const m of this.text.matchAll(/\bfor\s+(\w+)\s+in\s+/g)) {
      const from = m.index + m[0].length;
      const lineStart = this.text.lastIndexOf('\n', m.index) + 1;
      const eol = this.text.indexOf('\n', from) < 0 ? this.text.length : this.text.indexOf('\n', from);
      const inside = this.text.slice(lineStart, m.index).trim() !== '';
      const what = this.text.slice(from, eol).replace(/:\s*$/, '').replace(inside ? /\]\s*$/ : /$^/, '');
      const range = /^range\s*\((.*)\)$/s.exec(what.trim());
      this.loops.push({
        name: m[1]!,
        values: () => {
          if (!range) return this.numbers(what, m.index);
          const a = splitArgs(range[1]!).map((x) => Number(this.numbers(this.length(x), m.index)[0]));
          const [start, stop, step] = a.length === 1 ? [0, a[0]!, 1] : [a[0]!, a[1]!, a[2] ?? 1];
          const out: string[] = [];
          if (Number.isFinite(start) && Number.isFinite(stop) && step > 0) for (let i = start; i < stop && out.length < 64; i += step) out.push(String(i));
          return out;
        },
        start: inside ? lineStart : m.index,
        end: inside ? eol : this.blockEnd(from),
      });
    }
  }
  /** `sizeof(pins) / sizeof(pins[0])` and `len(pins)`: how many the list has. */
  private length(expr: string): string {
    const m = /sizeof\s*\(\s*(\w+)\s*\)|\blen\s*\(\s*(\w+)\s*\)/.exec(expr);
    const list = m && this.values.get((m[1] ?? m[2])!)?.expr;
    return list ? String(splitArgs(list.replace(/^[{[(]|[}\])]$/g, '')).length) : expr;
  }

  /** Every pin an expression can be, as pin-field values ("13", "A0"), at this place in the program. */
  pins(expr: string | undefined, pos: number, analog = false): string[] {
    return expr === undefined ? [] : this.numbers(expr, pos).map((v) => this.pinName(v, analog)).filter((p): p is string => p !== undefined);
  }
  private pinName(v: string, analog: boolean): string | undefined {
    if (/^A\d+$/.test(v)) return v;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0) return undefined;
    const gpio = Object.entries(this.board.pins.analogGpio ?? {}).find(([, g]) => g === n)?.[0];
    if (gpio && (analog || !this.board.pins.digital.map(Number).includes(n))) return gpio;
    // On an Uno, analogRead(0) is A0, and pins 14 to 19 are A0 to A5.
    if (!this.board.pins.analogGpio) {
      const base = Math.max(...this.board.pins.digital.map(Number)) + 1;
      if (analog && n < this.board.pins.analog.length) return `A${n}`;
      if (n >= base) return `A${n - base}`;
    }
    return String(n);
  }
  private numbers(expr: string, pos: number, depth = 0): string[] {
    const e = expr.trim().replace(/^\((?:const\s+)?(?:uint8_t|int|byte|gpio_num_t|long)\)\s*/, '');
    if (depth > 8 || !e) return [];
    if (/^\d+$/.test(e)) return [String(Number(e))];
    if (/^0x[\da-f]+$/i.test(e)) return [String(parseInt(e, 16))];
    if (/^A\d+$/.test(e)) return [e];
    if (/^(LED_BUILTIN|["']LED["'])$/.test(e)) return this.board.pins.builtinLed === undefined ? [] : [String(this.board.pins.builtinLed)];
    if (/^GPIO_NUM_\d+$/.test(e)) return [e.slice(9)];
    if (/^\(.*\)$/s.test(e) && closing(e, 0) === e.length - 1 && !e.includes(',')) return this.numbers(e.slice(1, -1), pos, depth + 1);
    if (/^[{[(]/.test(e) && closing(e, 0) === e.length - 1) return splitArgs(e.slice(1, -1)).flatMap((x) => this.numbers(x, pos, depth + 1));
    // MicroPython: a pin object is its pin.
    const object = /^(?:machine\.)?(?:Pin|PWM|ADC|Servo|DHT11|DHT22|dht\.DHT11|dht\.DHT22|digitalPinToInterrupt)\s*\(/.exec(e);
    if (object && closing(e, object[0].length - 1) === e.length - 1) return this.numbers(splitArgs(e.slice(object[0].length, -1))[0] ?? '', pos, depth + 1);
    const item = /^(\w+)\s*\[(.+)\]$/s.exec(e);
    if (item) {
      const list = this.values.get(item[1]!)?.expr;
      if (!list) return [];
      const all = splitArgs(list.replace(/^[{[(]|[}\])]$/g, ''));
      const at = this.numbers(item[2]!, pos, depth + 1);
      const chosen = at.length ? at.map((i) => all[Number(i)]).filter((x): x is string => x !== undefined) : all;
      return chosen.flatMap((x) => this.numbers(x, pos, depth + 1));
    }
    const sum = /^(.+?)\s*([+-])\s*([\w[\]"]+)$/s.exec(e);
    if (sum) {
      const [a, b] = [this.numbers(sum[1]!, pos, depth + 1), this.numbers(sum[3]!, pos, depth + 1)];
      return a.flatMap((x) => b.map((y) => String(Number(x) + (sum[2] === '+' ? 1 : -1) * Number(y)))).filter((x) => x !== 'NaN');
    }
    if (!/^\w+$/.test(e)) return [];
    const loop = this.loops.filter((l) => l.name === e && pos >= l.start && pos <= l.end).sort((a, b) => a.end - a.start - (b.end - b.start))[0];
    if (loop) return loop.values();
    // A function's parameter: what it is called with, each call in turn.
    const fn = this.functions.find((f) => f.params.includes(e) && pos >= f.start && pos <= f.end);
    if (fn) return this.calls(escape(fn.name)).flatMap((c) => this.numbers(c.args[fn.params.indexOf(e)] ?? '', c.pos, depth + 1));
    const v = this.values.get(e);
    if (v) return v.expr === e ? [] : this.numbers(v.expr, pos, depth + 1);
    // The name printed beside a pin ("D5" on a NodeMCU).
    const printed = Object.entries(this.board.pins.labels ?? {}).find(([, l]) => l === e)?.[0];
    return printed ? [printed] : /^D\d+$/.test(e) ? [e.slice(1)] : [];
  }
  /** What the program calls a pin: the names on the way to its number, and the comments beside them. */
  names(expr: string | undefined, pos: number, depth = 0): string {
    if (!expr || depth > 6) return '';
    return (expr.match(/[A-Za-z_]\w*/g) ?? [])
      .map((id) => {
        const fn = this.functions.find((f) => f.params.includes(id) && pos >= f.start && pos <= f.end);
        const from = fn ? this.calls(escape(fn.name)).map((c) => this.names(c.args[fn.params.indexOf(id)], c.pos, depth + 1)).join(' ') : '';
        const v = this.values.get(id);
        return `${id} ${v?.comment ?? ''} ${from} ${v && v.expr !== id && /^\w+$/.test(v.expr) && !/^\d/.test(v.expr) ? this.names(v.expr, pos, depth + 1) : ''}`;
      })
      .join(' ');
  }
  /** Every call of a function whose name matches, except where it is defined. */
  calls(name: string): Call[] {
    const out: Call[] = [];
    for (const m of this.text.matchAll(new RegExp(`\\b(${name})\\s*\\(`, 'g'))) {
      if (this.functions.some((f) => m.index >= f.start && m.index < f.start + this.text.slice(f.start, f.end).search(/\)/) && m[1] === f.name)) continue;
      const open = m.index + m[0].length - 1;
      out.push({ name: m[1]!, args: splitArgs(this.text.slice(open + 1, closing(this.text, open))), pos: m.index });
    }
    return out;
  }
  functionAt(pos: number): Fn | undefined {
    return this.functions.find((f) => pos >= f.start && pos <= f.end);
  }
  /** What a comment says is on a pin: "pin 7: motion sensor", as the app writes when blocks are turned into code. */
  noted(pin: string): string {
    return this.notes.get(pin) ?? '';
  }
  /** The variable a call's value is put in, on the same line. */
  assignedTo(pos: number): string {
    const line = this.text.slice(this.text.lastIndexOf('\n', pos) + 1, pos);
    const name = /(\w+)\s*=[^=]*$/.exec(line)?.[1] ?? '';
    return name && `${name} ${this.commentAt(pos)}`;
  }
  has(re: RegExp): boolean {
    return re.test(this.text);
  }
  value(name: string): string | undefined {
    return this.values.get(name)?.expr;
  }
}

/** "greenLedPin", "GREEN_LED" → words apart, so "red" is not found in "measured". */
const words = (s: string) => ` ${s.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/[_\W]+/g, ' ').toLowerCase()} `;
const says = (s: string, re: string) => new RegExp(` (?:${re})s?\\d* `).test(words(s)) || new RegExp(` (?:${re})(?:pin|led|sensor|val|value|state|\\d)`).test(words(s));

const DETECTOR_WORDS: Array<[DetectorWhat, string]> = [
  ['LINE', 'line|tcrt|tcrt5000|ir left|ir right'],
  ['PIR', 'pir|motion|movement|presence'],
  ['IR', 'ir|obstacle|infrared|fc51|proximity|object'],
  ['SOUND', 'sound|mic|microphone|clap|noise'],
  ['TOUCH', 'touch|ttp223'],
  ['RAIN', 'rain'],
  ['FLAME', 'flame|fire'],
  ['SLOT', 'slot|beam'],
];
const colourOf = (names: string): LedColour | undefined => (['red', 'green', 'yellow', 'blue', 'white'] as const).find((c) => says(names, c)) ?? (says(names, 'amber|orange') ? 'yellow' : undefined);

/** The pins a part is on. */
function pinsOf(n: Need): string[] {
  const { kind: _kind, ...rest } = n;
  void _kind;
  const take = ['pin', 'red', 'yellow', 'green', 'r', 'g', 'b', 'pins', 'trig', 'echo', 's0', 's1', 's2', 's3', 'out', 'left', 'right', 'a', 'rx', 'tx', 'in1', 'in2', 'en', 'step', 'dir'];
  return Object.entries(rest).flatMap(([k, v]) => (take.includes(k) ? (Array.isArray(v) ? v : [String(v)]) : []));
}

/**
 * `before`: what the project's own blocks need, when the code was made from them. Code says little of what is
 * on a pin it only reads; the blocks do, so a part they put on the same pins is kept.
 */
export function needsFromCode(code: string, language: Language, board: BoardDefinition, before?: Program): Program {
  const r = new Reader(code, board, language);
  const out = new NeedList();
  const uses = new Map<string, Use>();
  const claimed = new Set<string>();
  const py = language === 'micropython';
  const use = (pin: string, names: string, what: Partial<Use>) => {
    const u = uses.get(pin) ?? { names: r.noted(pin) };
    Object.assign(u, { ...what, ...(u.first ? { first: u.first, early: u.early } : {}) });
    u.names += ` ${names}`;
    uses.set(pin, u);
  };
  const claim = (...pins: Array<string | undefined>) => pins.forEach((p) => p !== undefined && claimed.add(p));
  const one = (c: Call, i: number) => r.pins(c.args[i], c.pos)[0];
  const num = (c: Call, i: number) => Number(/^0x/i.test(c.args[i] ?? '') ? parseInt(c.args[i]!, 16) : (r.pins(c.args[i], c.pos)[0] ?? NaN));
  /** The app's helpers, as each language names them. */
  const helper = (name: string) => r.calls(py ? `tariro_${name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)}` : `tariro${name[0]!.toUpperCase()}${name.slice(1)}`);

  // ───────── the app's own runtime (code made from blocks)
  const driver = board.onboard?.find((o) => o.kind === 'dual-motor-driver')?.pins;
  let moves = false;
  if (driver) {
    const sides = new Set([...helper('motor'), ...helper('motorStop')].map((c) => /['"]([AB])['"]/.exec(c.args[0] ?? '')?.[1]).filter((s): s is 'A' | 'B' => !!s));
    const smart = r.calls('tariro(?:Robot|Auto|Drive|Follow|Turn|Square|Until|Hold|Straight|Steer|Smart|Wall)\\w*').length > 0;
    if (smart) moves = true;
    if (smart || (!sides.size && r.has(/\bTARIRO_INA\b/))) {
      sides.add('A');
      sides.add('B');
    }
    if (sides.size) claim(...Object.values(driver).map(String));
    for (const side of ['A', 'B'] as const) if (sides.has(side)) out.add({ kind: 'motor', side });
  }
  for (const c of helper('dcBegin')) {
    const [in1, in2, en] = [one(c, 1), one(c, 2), one(c, 3)];
    if (in1 && in2) out.add({ kind: 'driver', index: num(c, 0), in1, in2, ...(en ? { en } : {}), type: 'L298N' });
    claim(in1, in2, en);
  }
  for (const c of helper('encoderBegin')) {
    const [a, b] = [one(c, 1), one(c, 2)];
    if (a) out.add({ kind: 'encoder', which: ['LEFT', 'RIGHT'][num(c, 0)] ?? String(num(c, 0)), a, ...(b && b !== a && !/false/i.test(c.args[3] ?? '') ? { b } : {}) });
    claim(a, b);
  }
  for (const c of helper('stepperBegin')) {
    const [step, dir, en] = [one(c, 1), one(c, 2), one(c, 3)];
    if (step && dir) out.add({ kind: 'step-dir', step, dir, ...(en ? { en } : {}), type: 'A4988' });
    claim(step, dir, en);
  }
  for (const c of helper('armJoint')) {
    const pin = one(c, 1);
    if (pin) out.add({ kind: 'arm', joint: num(c, 0) as ArmJointIndex, pin });
    claim(pin);
  }
  for (const c of helper('pcaBegin')) out.add({ kind: 'pca', address: num(c, 0) || 0x40 });
  for (const c of helper('armJointPca')) {
    out.add({ kind: 'pca', address: num(c, 1) });
    out.add({ kind: 'pca-arm', joint: num(c, 0) as ArmJointIndex, address: num(c, 1), channel: num(c, 2) });
  }
  for (const c of helper('pcaServo')) {
    out.add({ kind: 'pca', address: num(c, 0) });
    out.add({ kind: 'pca-servo', address: num(c, 0), channel: num(c, 1) });
  }
  const sonar = (trig?: string, echo?: string) => {
    if (!trig || !echo) return;
    out.add({ kind: 'ultrasonic', trig, echo });
    claim(trig, echo);
  };
  for (const c of [...helper('distanceCm'), ...r.calls('NewPing\\s+\\w+|HCSR04')]) sonar(...([0, 1].map((i) => r.pins(c.args[i]?.replace(/^\w+\s*=(?!=)/, ''), c.pos)[0]) as [string?, string?]));
  for (const c of r.calls('tariro(?:Auto)?(?:FollowLine|LineStep|UntilObstacle)|tariro_follow_line')) {
    const [a, b] = [one(c, 0), one(c, 1)];
    if (/obstacle/i.test(c.name)) sonar(a, b);
    else for (const p of [a, b]) if (p) {
      out.add({ kind: 'detector', pin: p, what: 'LINE' });
      claim(p);
    }
  }
  for (const c of helper('tone')) for (const p of r.pins(c.args[0], c.pos)) use(p, 'buzzer', { tone: true });

  // ───────── parts with a library of their own
  const segFirst = r.value('sevenSegFirst') ?? /["']first["']\s*:\s*(\d+)/.exec(code)?.[1];
  if (segFirst && /^\d+$/.test(segFirst)) {
    const pins = Array.from({ length: 7 }, (_, i) => String(Number(segFirst) + i));
    out.add({ kind: 'seven-segment', pins, anode: /true/i.test(r.value('sevenSegCommonAnode') ?? /["']anode["']\s*:\s*(\w+)/.exec(code)?.[1] ?? '') });
    claim(...pins);
  }
  for (const m of r.text.matchAll(/\bDHT\w*\s+\w+\s*\(([^)]*)\)|\bDHT(11|22)\s*\(/g)) {
    const args = m[1] !== undefined ? m[1] : r.text.slice(m.index + m[0].length, closing(r.text, m.index + m[0].length - 1));
    const [pin] = r.pins(splitArgs(args)[0], m.index);
    if (!pin) continue;
    out.add({ kind: 'dht', pin, model: /22|AM230/.test(m[2] ?? args + (r.value(splitArgs(args)[1] ?? '') ?? '')) ? 'DHT22' : 'DHT11' });
    claim(pin);
  }
  if (r.has(/LiquidCrystal_I2C|I2cLcd|hd44780_I2Cexp|LCD_I2C/i)) out.add({ kind: 'lcd' });
  else if (r.has(/\bLiquidCrystal\b/)) {
    out.cannot('the 16-pin LCD (the bench has the I²C one: use LiquidCrystal_I2C)');
    for (const c of r.calls('LiquidCrystal\\s+\\w+')) c.args.forEach((_, i) => claim(one(c, i)));
  }
  if (r.has(/SSD1306|SH1106|SH1107|U8G2/i)) out.add({ kind: 'oled' });
  if (r.has(/MPU[_-]?6050|MPU9250|Adafruit_MPU/i) || r.has(/(?:beginTransmission|requestFrom|readfrom_mem|writeto_mem)\s*\(\s*(?:\(\w+\)\s*)?0x68/)) out.add({ kind: 'mpu6050' });
  if (r.has(/AS5600/i) || r.has(/(?:beginTransmission|requestFrom|readfrom_mem)\s*\(\s*(?:\(\w+\)\s*)?0x36/)) out.add({ kind: 'as5600' });
  for (const m of r.text.matchAll(/Adafruit_PWMServoDriver\s+(\w+)(?:\s*=\s*Adafruit_PWMServoDriver)?\s*(?:\(\s*(0x[\da-f]+)?[^)]*\))?/gi)) {
    const address = m[2] ? parseInt(m[2], 16) : 0x40;
    out.add({ kind: 'pca', address });
    for (const c of r.calls(`${m[1]}\\s*\\.\\s*(?:setPWM|setPin|writeMicroseconds)`)) for (const ch of r.pins(c.args[0], c.pos)) if (/^\d+$/.test(ch) && Number(ch) < 16) out.add({ kind: 'pca-servo', address, channel: Number(ch) });
  }
  for (const c of r.calls('(?:SoftwareSerial|AltSoftSerial)\\s+\\w+')) {
    const [rx, tx] = [one(c, 0), one(c, 1)];
    if (rx && tx) out.add({ kind: 'bluetooth', rx, tx });
    claim(rx, tx);
  }
  // Arduino's Stepper library takes the coils as IN1, IN3, IN2, IN4 (as does AccelStepper with four pins).
  for (const c of r.calls('(?:Accel)?Stepper\\s+\\w+')) {
    const p = c.args.slice(1).map((_, i) => one(c, i + 1));
    const first = c.args[0] ?? '';
    if (c.name.startsWith('Accel') && /DRIVER|^1$/.test(first)) {
      if (p[0] && p[1]) {
        out.add({ kind: 'step-dir', step: p[0], dir: p[1], type: 'A4988' });
        claim(p[0], p[1]);
      }
    } else if (p[0] && p[1] && p[2] && p[3]) {
      out.add({ kind: 'stepper-4', pins: [p[0], p[2], p[1], p[3]] });
      claim(...p);
    }
  }

  // ───────── the plain pin calls
  const write = (pin: string, names: string, level: string | undefined, setUp: boolean) =>
    use(pin, names, { out: true, ...(/^(HIGH|1|True|true)$/.test(level ?? '') ? { first: 'HIGH' as const, early: !setUp } : /^(LOW|0|False|false)$/.test(level ?? '') ? { first: 'LOW' as const, early: !setUp } : {}) });
  if (!py) {
    const calls = r.calls('pinMode|digitalWrite|analogWrite|digitalRead|analogRead|analogReadMilliVolts|tone|noTone|ledcAttachPin|ledcAttach|ledcWriteTone|digitalToggle|touchRead|\\w+(?:\\[\\w+\\])?\\s*\\.\\s*attach|attachInterrupt');
    const isOut = new Set<string>();
    for (const c of calls) {
      const fn = c.name.replace(/\s/g, '');
      const arg = c.args[0];
      const names = r.names(arg, c.pos);
      for (const pin of r.pins(arg, c.pos, /^analogRead/.test(fn))) {
        if (fn === 'pinMode') {
          if (/OUTPUT/.test(c.args[1] ?? '')) {
            isOut.add(pin);
            use(pin, names, { out: true });
          }
          else use(pin, names, { in: true, ...(/PULLUP/.test(c.args[1] ?? '') ? { up: true } : {}) });
        } else if (fn === 'digitalWrite') write(pin, names, c.args[1], isOut.has(pin) || r.functionAt(c.pos)?.name !== 'setup');
        else if (fn === 'analogWrite' || fn === 'ledcAttachPin' || fn === 'ledcAttach') use(pin, names, { out: true, pwm: true });
        else if (fn === 'digitalRead') use(pin, `${names} ${r.assignedTo(c.pos)}`, { in: true });
        else if (fn.startsWith('analogRead')) use(pin, `${names} ${r.assignedTo(c.pos)}`, { analog: true });
        else if (fn === 'tone' || fn === 'noTone') use(pin, names, { tone: true });
        else if (fn.endsWith('.attach')) use(pin, `${names} ${fn.split('.')[0]}`, { servo: true });
        else if (fn === 'attachInterrupt') use(pin, names, { interrupt: true });
        else if (fn === 'digitalToggle') use(pin, names, { out: true });
      }
    }
  } else {
    for (const c of r.calls('(?:machine\\.)?Pin')) {
      const before = r.text.slice(Math.max(0, c.pos - 12), c.pos);
      const wrap = /(PWM|ADC|Servo)\s*\(\s*(?:machine\.)?$/.exec(before)?.[1];
      const names = `${r.names(c.args[0], c.pos)} ${r.assignedTo(c.pos)}`;
      const line = r.text.slice(c.pos, r.text.indexOf('\n', c.pos) < 0 ? undefined : r.text.indexOf('\n', c.pos));
      const variable = /(\w+)\s*=[^=]*$/.exec(r.text.slice(r.text.lastIndexOf('\n', c.pos) + 1, c.pos))?.[1];
      const mode = c.args.slice(1).join(' ');
      for (const pin of r.pins(c.args[0], c.pos, wrap === 'ADC')) {
        if (wrap === 'ADC') use(pin, names, { analog: true });
        else if (wrap === 'Servo') use(pin, names, { servo: true });
        else if (wrap === 'PWM') {
          const servo = /freq\s*=\s*50\b/.test(line) || (variable && r.has(new RegExp(`\\b${variable}\\.freq\\(\\s*50\\s*\\)`)));
          use(pin, names, servo ? { servo: true } : { out: true, pwm: true });
        } else if (/OUT/.test(mode)) {
          const v = /value\s*=\s*(\w+)/.exec(mode)?.[1];
          if (v === '1') write(pin, names, '1', false);
          else use(pin, names, { out: true });
        } else if (/IN\b/.test(mode)) use(pin, names, { in: true, ...(/PULL_UP/.test(mode) ? { up: true } : {}) });
      }
    }
    for (const c of r.calls('(?:machine\\.)?ADC')) if (!/Pin\s*\(/.test(c.args[0] ?? '')) for (const pin of r.pins(c.args[0], c.pos, true)) use(pin, r.assignedTo(c.pos), { analog: true });
  }

  // ───────── the distance sensor and the colour sensor: a pulse measured on a pin
  for (const c of r.calls(py ? '(?:machine\\.)?time_pulse_us' : 'pulseIn|pulseInLong')) {
    const echo = r.pins(c.args[0], c.pos);
    const fn = r.functionAt(c.pos);
    const before = r.calls(py ? '\\w+\\.(?:value|on|off|high|low)' : 'digitalWrite').filter((w) => w.pos < c.pos && (!fn || w.pos > fn.start));
    if (!py && /LOW/.test(c.args[1] ?? '')) {
      const by = (re: string) => [...uses].find(([p, u]) => u.out && says(u.names, re) && !echo.includes(p))?.[0];
      const [s2, s3] = [r.pins('colourS2', c.pos)[0] ?? by('s2|cs2'), r.pins('colourS3', c.pos)[0] ?? by('s3|cs3')];
      const o = echo[0];
      if (s2 && s3 && o) {
        const [s0, s1] = [by('s0|cs0'), by('s1|cs1')];
        out.add({ kind: 'colour', ...(s0 ? { s0 } : {}), ...(s1 ? { s1 } : {}), s2, s3, out: o });
        claim(s0, s1, s2, s3, o);
        continue;
      }
    }
    const last = before[before.length - 1];
    const trig = last ? (py ? r.pins(last.name.split('.')[0], last.pos) : r.pins(last.args[0], last.pos)) : [];
    echo.forEach((e, i) => sonar(trig[i] ?? trig[0], e));
  }
  // Code made from blocks: the colour sensor is read by the app's helper, and set up in setup().
  if (!out.list.some((n) => n.kind === 'colour') && helper('colour').length && r.value('colourOut')) {
    const pick = (name: string) => r.pins(name, 0)[0];
    const [s2, s3, o] = [pick('colourS2'), pick('colourS3'), pick('colourOut')];
    const scale = /digitalWrite\((\w+), HIGH\);\s*digitalWrite\((\w+), LOW\);/.exec(r.text);
    const [s0, s1] = scale ? [r.pins(scale[1], scale.index)[0], r.pins(scale[2], scale.index)[0]] : [];
    if (s2 && s3 && o) out.add({ kind: 'colour', ...(s0 && s1 ? { s0, s1 } : {}), s2, s3, out: o });
    claim(s0, s1, s2, s3, o);
  }

  const left = () => [...uses].filter(([p]) => !claimed.has(p));
  const named = (re: string, test: (u: Use) => boolean | undefined = (u) => u.out) => left().find(([, u]) => test(u) && says(u.names, re))?.[0];

  // ───────── motors on a driver: by the names of its pins, or the board's own
  if (driver && !out.list.some((n) => n.kind === 'motor'))
    for (const side of ['A', 'B'] as const) {
      const [dir, en] = [String(driver[`IN${side}`]), String(driver[`EN${side}`])];
      const [d, e] = [uses.get(dir), uses.get(en)];
      if (!d?.out || !e?.out || claimed.has(dir) || claimed.has(en)) continue;
      if (!e.pwm && !says(`${d.names} ${e.names}`, 'motor|ina|inb|ena|enb|dir|pwm|pump')) continue;
      out.add({ kind: 'motor', side, ...(says(`${d.names} ${e.names}`, 'pump|water') ? { load: 'pump' as const } : {}) });
      claim(dir, en);
    }
  const pairs: Array<[string, string, string]> = [
    ['in 1|in1|ain1|a1a|motor a1|motor1 pin1|motor a in1|left forward|m1a|motor 1a', 'in 2|in2|ain2|a1b|motor a2|motor1 pin2|motor a in2|left backward|left back|m1b|motor 1b', 'en a|ena|pwma|enable a|speed a|enable1|left speed|enable'],
    ['in 3|in3|bin1|b1a|motor b1|motor2 pin1|motor b in1|right forward|m2a|motor 2a', 'in 4|in4|bin2|b1b|motor b2|motor2 pin2|motor b in2|right backward|right back|m2b|motor 2b', 'en b|enb|pwmb|enable b|speed b|enable2|right speed'],
  ];
  pairs.forEach(([a, b, e], index) => {
    const [in1, in2, en] = [named(a), named(b), named(e)];
    if (!in1 || !in2) return;
    out.add({ kind: 'driver', index, in1, in2, ...(en ? { en } : {}), type: 'L298N' });
    claim(in1, in2, en);
  });
  const step = named('step|stp');
  const dir = named('dir|direction');
  if (step && dir) {
    const en = named('en|enable');
    out.add({ kind: 'step-dir', step, dir, ...(en ? { en } : {}), type: 'A4988' });
    claim(step, dir, en);
  }

  // ───────── what the project's blocks say is on these pins
  for (const n of before?.needs ?? []) {
    const pins = pinsOf(n);
    const fits = (p: string) => {
      const u = uses.get(p);
      if (!u || claimed.has(p)) return false;
      const reads = ['button', 'switch', 'detector', 'analog'].includes(n.kind);
      return reads ? !u.out && !u.servo : !u.in && !u.analog;
    };
    if (!pins.length || !['led', 'traffic-light', 'rgb', 'button', 'switch', 'detector', 'analog', 'relay', 'buzzer', 'gripper', 'ir-pair', 'seven-segment'].includes(n.kind) || !pins.every(fits)) continue;
    out.add({ ...n });
    claim(...pins);
  }

  // ───────── three colours in one LED, or a traffic light
  const [red, green, blue, yellow] = [named('red|r'), named('green|g'), named('blue|b'), named('yellow|amber|orange')];
  const triple = /analogWrite\((\w+),[^;]*\);\s*analogWrite\((\w+),[^;]*\);\s*analogWrite\((\w+),/.exec(r.text);
  const three = triple ? [1, 2, 3].map((i) => r.pins(triple[i], triple.index)[0]) : [];
  if (red && green && yellow) {
    out.add({ kind: 'traffic-light', red, yellow, green });
    claim(red, yellow, green);
  } else if (red && green && blue && [red, green, blue].some((p) => uses.get(p)?.pwm || says(uses.get(p)?.names ?? '', 'rgb'))) {
    out.add({ kind: 'rgb', r: red, g: green, b: blue });
    claim(red, green, blue);
  } else if (three.every(Boolean) && new Set(three).size === 3 && three.every((p) => !claimed.has(p!))) {
    out.add({ kind: 'rgb', r: three[0]!, g: three[1]!, b: three[2]! });
    claim(...three);
  }
  // The car's two distance sensors, looking ahead to the left and the right.
  const [wallLeft, wallRight] = ['left', 'right'].map((side) => left().find(([, u]) => u.analog && says(u.names, side) && says(u.names, 'wall|distance|ir'))?.[0]);
  if (wallLeft && wallRight) {
    out.add({ kind: 'ir-pair', left: wallLeft, right: wallRight });
    claim(wallLeft, wallRight);
  }
  // Seven outputs called segments.
  const segments = left().filter(([, u]) => u.out && says(u.names, 'segment|seg|digit|seven seg|display'));
  if (segments.length >= 7) {
    const pins = segments.slice(0, 7).map(([p]) => p);
    out.add({ kind: 'seven-segment', pins, anode: r.has(/common\s*_?anode\s*=\s*true/i) });
    claim(...segments.map(([p]) => p));
  }
  // Wheel encoders: the pins that interrupt, each with its second channel if there is one.
  const encoders = left().filter(([, u]) => says(u.names, 'enc|encoder|wheel|speed|hall|pulse|tick') && !u.out && !u.analog);
  const counting = encoders.some(([, u]) => u.interrupt) ? encoders.filter(([, u]) => u.interrupt) : encoders.filter(([, u]) => !says(u.names, 'b'));
  const second = encoders.filter((e) => !counting.includes(e));
  counting.forEach(([a, u], i) => {
    const b = second[i]?.[0];
    out.add({ kind: 'encoder', which: says(u.names, 'right|r') ? 'RIGHT' : says(u.names, 'left|l') ? 'LEFT' : String(i), a, ...(b ? { b } : {}) });
    claim(a, b);
  });

  // ───────── one part on each pin that is left
  for (const [pin, u] of left()) {
    const what = u.names;
    if (u.servo) out.add(says(what, 'gripper|grip|claw') && r.has(/\btariroMotor|motor/i) ? { kind: 'gripper', pin } : { kind: 'servo', pin });
    else if (u.analog) out.add({ kind: 'analog', pin, what: analogFromName(what) ?? 'pot' });
    else if (u.tone) out.add({ kind: 'buzzer', pin });
    else if (u.out) {
      if (says(what, 'buzzer|buzz|piezo|speaker|alarm|beep|beeper')) out.add({ kind: 'buzzer', pin });
      else if (says(what, 'servo')) out.add({ kind: 'servo', pin });
      else if (!says(what, 'led|light') && (says(what, 'relay|pump|valve|water pump|fan|heater|lamp|bulb') || (u.early && !u.pwm)))
        // A relay module that starts HIGH (off) switches on LOW.
        out.add({ kind: 'relay', pin, activeHigh: u.first !== 'HIGH', ...(says(what, 'pump|valve|water') ? { load: 'pump' as const } : {}) });
      else {
        const colour = colourOf(what);
        out.add({ kind: 'led', pin, ...(colour ? { colour } : {}) });
      }
    } else if (u.in || u.interrupt) {
      const button = says(what, 'button|btn|key|push|press');
      const detector = button ? undefined : DETECTOR_WORDS.find(([, re]) => says(what, re))?.[0];
      if (detector) out.add({ kind: 'detector', pin, what: detector });
      else if (says(what, 'switch|toggle|slide') && u.up) out.add({ kind: 'switch', pin });
      else out.add({ kind: 'button', pin, pull: u.up ? 'up' : 'down' });
    }
  }
  if (r.has(/\bforward\b|\bbackward\b|\bturn_?(left|right)|\bdrive\b|\bgo_?(left|right|forward)/i)) moves = true;
  const both = out.list.filter((n) => n.kind === 'motor').length === 2 || out.list.some((n) => n.kind === 'driver');
  return finish(out, moves && both);
}
