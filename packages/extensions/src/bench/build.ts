/**
 * Lays out what a program needs on the workbench, with every wire: the same builder for "Build from
 * blocks", "Build from code" and the project examples, so a circuit is right in one place.
 *
 * Small parts and modules go in the breadboard from the left, their signal wires in the row next to the
 * board and their power through the rails. Things too big for it stand on the table in front. A two-wheeled
 * robot gets the car, with the sensors its program reads fastened to it.
 */
import {
  ARM_PLUG_LETTER,
  benchConnectors,
  benchPins,
  boardHoles,
  boardSpan,
  canonicalPin,
  catalogueDef,
  catalogueEntry,
  COLUMNS,
  fixtureFootprint,
  FULL_COLUMNS,
  legHoles,
  logicRail,
  parseHole,
  PITCH,
  plugsIntoBreadboard,
  ROWS,
  separateBoard,
  type ArmJointName,
  type BoardDefinition,
  type CircuitLayout,
  type CustomPart,
  type Fixture,
  type LedColour,
  type PlacedPart,
  type Wire,
} from '@tariro-studio/core';
import { as5600, CAR_BUMPER, CAR_DECK, carGripper, carTurret, encoderMotor, hm10, lineSensor, mpu6050, sevenSegment } from './parts.js';
import type { ArmJointIndex, Need, Program } from './needs.js';

const RED = '#e53935';
const BLACK = '#212121';
// A stepper motor's leads, in their real colours.
const GREEN = '#43a047';
const BLUE = '#1e88e5';
const PINK = '#ec407a';
const YELLOW = '#fdd835';
const ORANGE = '#fb8c00';
const SIGNALS = ['#1e88e5', '#43a047', '#fdd835', '#fb8c00', '#8e24aa'];
const LED_COLOURS: LedColour[] = ['red', 'green', 'yellow', 'blue', 'white'];
const ARM_JOINTS: Record<ArmJointIndex, ArmJointName | undefined> = { 0: 'base', 1: 'shoulder', 2: 'elbow', 3: undefined, 4: 'gripper' };

export interface BuiltBench {
  layout: CircuitLayout;
  /** What could not be put on the bench, each with the reason. */
  skipped: string[];
}

type Side = 'top' | 'bot';
/** A power connection, made to a rail (or straight to the board when there is no breadboard). */
type Supply = 'GND' | 'LOGIC' | '5V';
interface Rect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}
const rectAt = (x: number, z: number, w: number, d: number): Rect => ({ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2 });
const overlap = (a: Rect, b: Rect, gap: number) => a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.z0 < b.z1 + gap && b.z0 < a.z1 + gap;
const colX = (col: number) => (col - (COLUMNS + 1) / 2) * PITCH;
/** The breadboard's front edge on the table. */
const FRONT = 27.5;

class NoRoom extends Error {}

class Desk {
  readonly parts: PlacedPart[] = [];
  readonly wires: Wire[] = [];
  readonly fixtures: Fixture[] = [];
  readonly customParts: CustomPart[] = [];
  readonly skipped: string[] = [];
  private readonly power: Array<{ from: string; supply: Supply; side: Side }> = [];
  private readonly columns: Record<Side, Set<number>> = { top: new Set(), bot: new Set() };
  private readonly table: Rect[] = [];
  private readonly holes = new Set<string>();
  private readonly ids = new Map<string, number>();
  private readonly bus = new Map<string, string>();
  private readonly plugged: boolean;
  private readonly lastCol: number;
  private readonly connectors: Array<{ id: string; pin: string }>;
  private signals = 0;

  constructor(readonly board: BoardDefinition) {
    this.plugged = plugsIntoBreadboard(board);
    this.lastCol = this.plugged ? FULL_COLUMNS - boardSpan(board) - 1 : FULL_COLUMNS;
    this.connectors = benchPins(board)?.map((p) => ({ id: p.id, pin: p.pin })) ?? benchConnectors(board).map((id) => ({ id, pin: canonicalPin(id) }));
  }

  // ───────── names and pins

  id(base: string): string {
    const n = (this.ids.get(base) ?? 0) + 1;
    this.ids.set(base, n);
    return n === 1 ? base : `${base}-${n}`;
  }
  /** The board connection for a pin field's value ("13", "A0"), if its headers have it. */
  conn(pin: string): string | undefined {
    const found = this.connectors.find((c) => c.pin === pin) ?? (this.board.pins.analogShared ? this.connectors.find((c) => c.pin === String(this.board.pins.analogGpio?.[pin])) : undefined);
    return found && `pin:${found.id}`;
  }
  has(...pins: Array<string | undefined>): boolean {
    return pins.every((p) => p === undefined || this.conn(p) !== undefined);
  }

  // ───────── wires

  wire(from: string, to: string, colour?: string): void {
    this.wires.push({ id: this.id('w'), from, to, colour: colour ?? SIGNALS[this.signals++ % SIGNALS.length]! });
    for (const end of [from, to]) if (end.startsWith('bb:')) this.holes.add(end);
  }
  signal(pin: string, to: string, colour?: string): void {
    this.wire(this.conn(pin)!, to, colour);
  }
  supply(from: string, supply: Supply): void {
    const at = parseHole(from);
    if (at) this.holes.add(from);
    this.power.push({ from, supply, side: at && at.row > 4 ? 'bot' : 'top' });
  }
  /** The I²C bus: the first part's wires go to the board, the next one's to a free hole beside the first's. */
  i2c(sda: string, scl: string): void {
    const pins = this.board.pins.i2c!;
    for (const [name, end, colour] of [['sda', sda, SIGNALS[0]!], ['scl', scl, SIGNALS[2]!]] as const) {
      const first = this.bus.get(name);
      const free = first && this.freeInStrip(first);
      if (free) this.wire(end, free, colour);
      else this.signal(String(pins[name]), end, colour);
      if (!first && end.startsWith('bb:')) this.bus.set(name, end);
    }
  }
  hasI2c(): boolean {
    const p = this.board.pins.i2c;
    return !!p && this.has(String(p.sda), String(p.scl));
  }
  private freeInStrip(hole: string): string | undefined {
    const at = parseHole(hole)!;
    for (const r of at.row < 5 ? [0, 1, 2, 3, 4] : [9, 8, 7, 6, 5]) {
      const h = `bb:${ROWS[r]}${at.col}`;
      if (!this.holes.has(h)) return h;
    }
    return undefined;
  }

  // ───────── room on the breadboard and on the table

  private free(side: Side, col: number, width: number): boolean {
    if (col < 1 || col + width - 1 > this.lastCol) return false;
    for (let c = col; c < col + width; c++) if (this.columns[side].has(c)) return false;
    return true;
  }
  /**
   * The first free `width` columns: in the top half, or the bottom half when the top is full (`both` for a
   * part that needs both). `table` is what the part puts on the table in front, from its first column.
   */
  columnsFor(width: number, o: { table?: (x: number) => Rect; topOnly?: boolean; both?: boolean } = {}): { side: Side; col: number } {
    for (const side of (o.topOnly || o.both ? ['top'] : ['top', 'bot']) as Side[])
      for (let col = 1; col + width - 1 <= this.lastCol; col++) {
        if (!this.free(side, col, width) || (o.both && !this.free('bot', col, width))) continue;
        const rect = o.table?.(colX(col));
        if (rect && this.table.some((t) => overlap(rect, t, 6))) continue;
        for (let c = col; c < col + width; c++) {
          this.columns[side].add(c);
          if (o.both) this.columns.bot.add(c);
        }
        if (rect) this.table.push(rect);
        return { side, col };
      }
    throw new NoRoom();
  }
  /** Room for a w × d thing on the table, as near as can be to (x, z). */
  spot(w: number, d: number, x = 0, z = 60): { x: number; z: number } {
    let best: { x: number; z: number; cost: number } | undefined;
    for (let cz = Math.ceil(FRONT + 12 + d / 2); cz <= 420; cz += 8)
      for (let cx = -320; cx <= 480; cx += 10) {
        const cost = Math.hypot(cx - x, (cz - z) * 1.3);
        if (best && cost >= best.cost) continue;
        const rect = rectAt(cx, cz, w, d);
        if (!this.table.some((t) => overlap(rect, t, 12))) best = { x: cx, z: cz, cost };
      }
    if (!best) throw new NoRoom();
    this.table.push(rectAt(best.x, best.z, w, d));
    return { x: best.x, z: best.z };
  }

  // ───────── parts

  part(p: PlacedPart): void {
    this.parts.push(p);
    if (!p.terminal && !p.inTerminal) for (const h of legHoles(p) ?? []) this.holes.add(h);
  }
  private define(def: CustomPart): void {
    if (!this.customParts.some((d) => d.id === def.id)) this.customParts.push(def);
  }
  /** A part with breadboard legs, pushed in. Returns the free hole beside each of its pins. */
  plug(def: CustomPart, base: string): (pin: string) => string {
    this.define(def);
    const legs = def.plug!.pins;
    const margin = Math.max(0, Math.ceil((def.dimensions[0] / PITCH - legs.length) / 2));
    const { side, col } = this.columnsFor(legs.length + margin * 2 + (margin ? 0 : 1));
    const row = side === 'top' ? 'c' : 'h';
    const holes = legs.map((_, i) => `bb:${row}${col + margin + i}`);
    holes.forEach((h) => this.holes.add(h));
    this.fixtures.push({ id: this.id(base), kind: 'custom', part: def.id, x: 0, z: 0, turn: 0, holes });
    return (pin) => holes[legs.indexOf(pin)]!.replace(/[ch](?=\d)/, side === 'top' ? 'a' : 'j');
  }
  /** A part standing on the table. Returns its pins. */
  stand(def: CustomPart, base: string, near: { x?: number; z?: number } = {}, more: Partial<Fixture> = {}): (pin: string) => string {
    this.define(def);
    const id = this.id(base);
    const f: Fixture = { id, kind: 'custom', part: def.id, x: 0, z: 0, turn: 0, ...more };
    const size = fixtureFootprint({ customParts: this.customParts }, f);
    if (!f.attachedTo) Object.assign(f, this.spot(size.w, size.d, near.x, near.z));
    this.fixtures.push(f);
    return (pin) => `fx:${id}:${pin}`;
  }
  kit(f: Omit<Fixture, 'x' | 'z' | 'turn'>, w: number, d: number, near: { x?: number; z?: number }): void {
    this.fixtures.push({ ...f, ...this.spot(w, d, near.x, near.z), turn: 0 });
  }
  reserve(r: Rect): void {
    this.table.push(r);
  }
  lastTableX(): number {
    return Math.max(0, ...this.table.map((t) => t.x1));
  }

  // ───────── finishing

  layout(): CircuitLayout {
    const used = (pin: string) => this.connectors.filter((c) => c.pin === pin);
    const logic = logicRail(this.board) as '5V' | '3V3';
    const pinFor = (s: Supply) => (s === 'GND' ? 'GND' : s === '5V' ? '5V' : logic);
    const count = (pin: string) => this.power.filter((p) => pinFor(p.supply) === pin).length;
    const inBreadboard = this.holes.size > 0;
    // Without a breadboard each part takes a power socket of its own; when they run out, the rails share them.
    const breadboard = this.plugged || inBreadboard || ['GND', '5V', '3V3'].some((p) => count(p) > used(p).length);
    const cols = this.plugged ? FULL_COLUMNS : Math.max(COLUMNS, ...this.columns.top, ...this.columns.bot) > COLUMNS ? FULL_COLUMNS : COLUMNS;
    if (!breadboard) {
      const next = new Map<string, number>();
      for (const p of this.power) {
        const pin = pinFor(p.supply);
        const i = next.get(pin) ?? 0;
        next.set(pin, i + 1);
        this.wire(`pin:${used(pin)[i]!.id}`, p.from, pin === 'GND' ? BLACK : RED);
      }
      // Nothing between the board and what stands on the table: bring it closer.
      for (const f of this.fixtures) if (!f.holes && !f.attachedTo) f.z -= 40;
    } else this.rails(cols, logic, pinFor);
    const layout: CircuitLayout = {
      version: 1,
      board: true,
      breadboard,
      ...(breadboard && cols === FULL_COLUMNS ? { breadboardSize: 'full' as const } : {}),
      ...(this.plugged ? { boardInBreadboard: { col: FULL_COLUMNS - boardSpan(this.board) + 1 } } : {}),
      parts: this.parts,
      wires: this.wires,
      ...(this.fixtures.length ? { fixtures: this.fixtures } : {}),
      ...(this.customParts.length ? { customParts: this.customParts } : {}),
    };
    if (this.plugged) this.pinsToHoles(layout);
    return separateBoard(layout, this.board);
  }
  /** Power through the rails: each one joined to the board once, and each part to the nearest hole of its rail. */
  private rails(cols: number, logic: '5V' | '3V3', pinFor: (s: Supply) => string): void {
    const taken = new Set<string>();
    const railHole = (rail: string, col: number): string => {
      for (let d = 0; d < cols; d++)
        for (const c of [col + d, col - d]) {
          const h = `bb:${rail}${c}`;
          if (c >= 1 && c <= cols && !taken.has(h)) {
            taken.add(h);
            return h;
          }
        }
      throw new NoRoom();
    };
    // On a 3.3 V board the front + rail is 5 V; on a 5 V board both + rails are the same 5 V.
    const railOf = (pin: string, side: Side): string => (pin === 'GND' ? `${side}-` : pin === logic && logic === '3V3' ? 'top+' : pin === '5V' && logic === '3V3' ? 'bot+' : `${side}+`);
    const end = this.plugged ? this.lastCol : COLUMNS;
    const fed = new Set<string>();
    const feed = (rail: string, pin: string) => {
      if (fed.has(rail)) return;
      fed.add(rail);
      const colour = pin === 'GND' ? BLACK : RED;
      const back = `top${rail.slice(3)}`;
      if (rail.startsWith('bot') && !(rail === 'bot+' && logic === '3V3')) {
        feed(back, pin);
        this.wire(railHole(back, end - 1), railHole(rail, end - 1), colour);
      } else this.wire(`pin:${this.connectors.find((c) => c.pin === pin)?.id ?? pin}`, railHole(rail, end), colour);
    };
    for (const p of this.power) feed(railOf(pinFor(p.supply), p.side), pinFor(p.supply));
    for (const p of this.power) {
      const pin = pinFor(p.supply);
      const f = this.fixtures.find((x) => p.from.startsWith(`fx:${x.id}:`));
      const col = parseHole(p.from)?.col ?? Math.min(cols - 3, Math.max(2, Math.round((f?.x ?? 0) / PITCH + (COLUMNS + 1) / 2)));
      this.wire(p.from, railHole(railOf(pin, p.side), col), pin === 'GND' ? BLACK : RED);
    }
  }
  /** A board plugged into the breadboard: its wires start in a free hole of the pin's strip, as you would wire it. */
  private pinsToHoles(layout: CircuitLayout): void {
    const holes = boardHoles(layout, this.board)!;
    for (const h of holes.values()) this.holes.add(h);
    for (const w of layout.wires)
      for (const end of ['from', 'to'] as const) {
        if (!w[end].startsWith('pin:')) continue;
        const h = holes.get(w[end].slice(4));
        const free = h && this.freeInStrip(h);
        if (!free) continue;
        w[end] = free;
        this.holes.add(free);
      }
  }
}

/**
 * The rows of the half a part went in: `wire` next to the board (or the learner), `legs` for the part, `gnd` for the
 * rail's wires, and `back` for one behind the part, so its plug does not hide it.
 */
const rows = (side: Side) => (side === 'top' ? { wire: 'a', second: 1, legs: 2, gnd: 'd', back: 'a' } : { wire: 'j', second: 8, legs: 7, gnd: 'g', back: 'g' });

/** Put everything a program needs on the bench, wired. */
export function buildBench(program: Program, board: BoardDefinition): BuiltBench {
  const desk = new Desk(board);
  const { needs } = program;
  const all = <K extends Need['kind']>(kind: K) => needs.filter((n): n is Extract<Need, { kind: K }> => n.kind === kind);
  const skipped = desk.skipped;
  const cat = (key: string) => catalogueDef(catalogueEntry(key));

  // Tables first: what always stands in the same place.
  const terminals = ['MA1', 'MB1'].every((t) => benchConnectors(board).includes(t));
  const motors = all('motor').filter(() => terminals);
  const car = program.car && motors.length === 2;
  const done = new Set<Need>();
  if (car) desk.reserve({ x0: -90, x1: 90, z0: -215, z1: -30 });

  const noPin = (what: string, ...pins: Array<string | undefined>) => {
    const missing = [...new Set(pins.filter((p): p is string => p !== undefined && !desk.has(p)))];
    if (missing.length) skipped.push(`${what} (${board.name} has no header for pin ${missing.join(', ')})`);
    return missing.length > 0;
  };
  const attempt = (what: string, pins: Array<string | undefined>, put: () => void) => {
    if (noPin(what, ...pins)) return;
    try {
      put();
    } catch (e) {
      if (!(e instanceof NoRoom)) throw e;
      skipped.push(`${what} (no room left on the bench)`);
    }
  };

  if (car) buildCar();
  // Encoders for motors on their own driver are on those motors: placed with them.
  const motorEncoders = all('encoder').filter((e) => !done.has(e) && desk.has(e.a, e.b)).slice(0, all('driver').length);
  motorEncoders.forEach((e) => done.add(e));
  let ledCount = 0;
  const nextColour = () => LED_COLOURS[ledCount++ % LED_COLOURS.length]!;
  /** An LED and its 220 Ω resistor (seven columns). Returns the hole the pin's wire goes to. */
  const led = (colour: LedColour, id = 'led'): string => {
    const { side, col } = desk.columnsFor(7);
    const r = rows(side);
    desk.part({ id: desk.id('resistor'), kind: 'resistor', row: r.second, col, rotation: 0, ohms: 220 });
    desk.part({ id: desk.id(id), kind: 'led', row: r.legs, col: col + 4, rotation: 0, colour });
    desk.supply(`bb:${r.back}${col + 5}`, 'GND');
    return `bb:${r.wire}${col}`;
  };

  for (const n of needs) {
    if (done.has(n)) continue;
    switch (n.kind) {
      case 'led':
        attempt(`LED on pin ${n.pin}`, [n.pin], () => desk.signal(n.pin, led(n.colour ?? nextColour())));
        break;
      case 'traffic-light':
        attempt('Traffic light', [n.red, n.yellow, n.green], () => {
          const { side, col } = desk.columnsFor(9);
          const [r, c] = [rows(side), col + 2];
          desk.part({ id: desk.id('traffic-light'), kind: 'traffic-light', row: r.legs, col: c, rotation: 0 });
          desk.signal(n.green, `bb:${r.wire}${c}`, SIGNALS[1]);
          desk.signal(n.yellow, `bb:${r.wire}${c + 1}`, SIGNALS[2]);
          desk.signal(n.red, `bb:${r.wire}${c + 2}`, SIGNALS[3]);
          desk.supply(`bb:${r.gnd}${c + 3}`, 'GND');
        });
        break;
      case 'rgb':
        attempt('RGB LED', [n.r, n.g, n.b], () => {
          const at = desk.plug(cat('rgb-module'), 'rgb');
          desk.signal(n.r, at('R'), SIGNALS[3]);
          desk.signal(n.g, at('G'), SIGNALS[1]);
          desk.signal(n.b, at('B'), SIGNALS[0]);
          desk.supply(at('GND'), 'GND');
        });
        break;
      case 'seven-segment':
        attempt('7-segment display', n.pins, () => {
          const at = desk.plug(sevenSegment(n.anode), 'digit');
          ['A', 'B', 'C', 'D', 'E', 'F', 'G'].forEach((s, i) => desk.signal(n.pins[i]!, at(s)));
          desk.supply(at(n.anode ? 'VCC' : 'GND'), n.anode ? 'LOGIC' : 'GND');
        });
        break;
      case 'button':
      case 'switch':
        attempt(`${n.kind === 'button' ? 'Button' : 'Switch'} on pin ${n.pin}`, [n.pin], () => {
          const down = n.kind === 'button' && n.pull === 'down';
          const { side, col } = desk.columnsFor(down ? 6 : 4);
          const r = rows(side);
          desk.part({ id: desk.id(n.kind), kind: n.kind, row: r.legs, col, rotation: 0 });
          desk.signal(n.pin, `bb:${r.wire}${col}`);
          desk.supply(`bb:${r.gnd}${col + 2}`, down ? 'LOGIC' : 'GND');
          if (down) {
            // Held LOW through 10 kΩ until the button joins the pin to the supply.
            desk.part({ id: desk.id('resistor'), kind: 'resistor', row: r.second, col, rotation: 0, ohms: 10_000 });
            desk.supply(`bb:${r.gnd}${col + 4}`, 'GND');
          }
        });
        break;
      case 'analog':
        analog(n);
        break;
      case 'buzzer':
        attempt(`Buzzer on pin ${n.pin}`, [n.pin], () => {
          const { side, col } = desk.columnsFor(6);
          const [r, c] = [rows(side), col + 1];
          desk.part({ id: desk.id('buzzer'), kind: 'buzzer', row: r.legs, col: c, rotation: 0 });
          desk.signal(n.pin, `bb:${r.wire}${c}`);
          desk.supply(`bb:${r.gnd}${c + 3}`, 'GND');
        });
        break;
      case 'servo':
        attempt(`Servo on pin ${n.pin}`, [n.pin], () => servo(n.pin));
        break;
      case 'gripper':
        attempt(`Gripper servo on pin ${n.pin}`, [n.pin], () => servo(n.pin));
        break;
      case 'detector':
        detector(n);
        break;
      case 'ultrasonic':
        attempt('Ultrasonic sensor', [n.trig, n.echo], () => {
          const divided = logicRail(board) === '3V3';
          const { col } = desk.columnsFor(18, { topOnly: true });
          const c = col + 7;
          desk.part({ id: desk.id('ultrasonic'), kind: 'ultrasonic', row: 2, col: c, rotation: 0 });
          desk.supply(`bb:a${c}`, '5V');
          desk.signal(n.trig, `bb:a${c + 1}`);
          desk.supply(`bb:a${c + 3}`, 'GND');
          if (divided) divider(`bb:a${c + 2}`, (hole) => desk.signal(n.echo, hole));
          else desk.signal(n.echo, `bb:a${c + 2}`);
        });
        break;
      case 'dht':
        attempt(`${n.model} sensor`, [n.pin], () => {
          const module = cat('ky015');
          const at = desk.plug(n.model === 'DHT22' ? { ...module, id: 'tariro-dht22', name: 'DHT22 temperature & humidity' } : module, 'dht');
          desk.signal(n.pin, at('DATA'));
          desk.supply(at('VCC'), 'LOGIC');
          desk.supply(at('GND'), 'GND');
        });
        break;
      case 'lcd':
        i2cPart('LCD', () => {
          // It lies in front of the breadboard, a little to the right of its wires.
          const { col } = desk.columnsFor(5, { topOnly: true, table: (x) => ({ x0: x + 7, x1: x + 90, z0: FRONT + 8, z1: FRONT + 48 }) });
          desk.part({ id: desk.id('lcd'), kind: 'lcd', row: 2, col, rotation: 0 });
          desk.supply(`bb:a${col}`, 'GND');
          desk.supply(`bb:a${col + 1}`, '5V');
          return [`bb:a${col + 2}`, `bb:a${col + 3}`];
        });
        break;
      case 'oled':
      case 'mpu6050':
      case 'as5600':
        i2cPart({ oled: 'OLED display', mpu6050: 'Tilt sensor (MPU6050)', as5600: 'Magnetic encoder (AS5600)' }[n.kind], () => {
          const at = desk.plug(n.kind === 'oled' ? cat('oled') : n.kind === 'mpu6050' ? mpu6050() : as5600(), n.kind);
          desk.supply(at('VCC'), 'LOGIC');
          desk.supply(at('GND'), 'GND');
          return [at('SDA'), at('SCL')];
        });
        break;
      case 'colour':
        attempt('Colour sensor', [n.s0, n.s1, n.s2, n.s3, n.out], () => {
          const { col } = desk.columnsFor(9, { topOnly: true, table: (x) => ({ x0: x + 8.9 - 22, x1: x + 8.9 + 22, z0: FRONT + 6, z1: FRONT + 54 }) });
          desk.part({ id: desk.id('colour-sensor'), kind: 'colour-sensor', row: 2, col, rotation: 0 });
          const at = (i: number) => `bb:a${col + i}`;
          if (n.s0) desk.signal(n.s0, at(0));
          else desk.supply(at(0), 'LOGIC');
          if (n.s1) desk.signal(n.s1, at(1));
          else desk.supply(at(1), 'GND');
          desk.supply(at(2), 'GND');
          desk.supply(at(3), 'GND');
          desk.signal(n.s3, at(4));
          desk.signal(n.s2, at(5));
          desk.signal(n.out, at(6));
          desk.supply(at(7), 'LOGIC');
        });
        break;
      case 'bluetooth':
        attempt('Bluetooth module', [n.rx, n.tx], () => {
          const at = desk.plug(hm10(), 'bluetooth');
          desk.supply(at('VCC'), 'LOGIC');
          desk.supply(at('GND'), 'GND');
          desk.signal(n.rx, at('TXD'));
          desk.signal(n.tx, at('RXD'));
        });
        break;
      case 'motor': {
        const what = n.load === 'pump' ? 'Water pump' : `Motor ${n.side}`;
        if (!terminals) {
          skipped.push(`${what} (${board.name} has no motor terminals)`);
          break;
        }
        attempt(what, [], () => {
          if (n.load !== 'pump') return void desk.part({ id: `motor-${n.side.toLowerCase()}`, kind: 'dc-motor', row: 0, col: 1, rotation: 0, terminal: n.side });
          const hole = pump();
          desk.wire(`pin:M${n.side}1`, hole.plus, RED);
          desk.wire(`pin:M${n.side}2`, hole.minus, BLACK);
        });
        break;
      }
      case 'step-dir':
        attempt('Stepper motor and its driver', [n.step, n.dir, n.en], () => {
          const d = desk.stand(cat('a4988'), 'stepper-driver');
          const m = desk.stand(cat('nema17'), 'stepper', { x: 90, z: 70 });
          const psu = desk.stand(cat('bench-psu'), 'supply', { x: -150, z: 160 }, { instrument: { plugged: true, on: true, volts: 12, amps: 1.5 } });
          desk.supply(d('VDD'), 'LOGIC');
          desk.supply(d('GND'), 'GND');
          desk.signal(n.step, d('STEP'));
          desk.signal(n.dir, d('DIR'));
          if (n.en) desk.signal(n.en, d('EN'));
          desk.wire(d('RST'), d('SLP'));
          desk.wire(psu('POS'), d('VMOT'), RED);
          desk.wire(psu('NEG'), d('GND2'), BLACK);
          // Coil A (black, green) on 1A and 1B, coil B (red, blue) on 2A and 2B.
          desk.wire(d('1A'), m('BLACK'), BLACK);
          desk.wire(d('1B'), m('GREEN'), GREEN);
          desk.wire(d('2A'), m('RED'), RED);
          desk.wire(d('2B'), m('BLUE'), BLUE);
        });
        break;
      case 'stepper-4':
        attempt('Stepper motor on a ULN2003', n.pins, () => {
          const d = desk.stand(cat('uln2003'), 'stepper-driver');
          const m = desk.stand(cat('stepper-28byj48'), 'stepper', { x: 80, z: 70 });
          n.pins.forEach((p, i) => desk.signal(p, d(`IN${i + 1}`)));
          // Its plug's order: a coil on each output, and the red common lead on the 5 V end.
          desk.wire(d('M1'), m('BLUE'), BLUE);
          desk.wire(d('M2'), m('PINK'), PINK);
          desk.wire(d('M3'), m('YELLOW'), YELLOW);
          desk.wire(d('M4'), m('ORANGE'), ORANGE);
          desk.wire(d('M5'), m('RED'), RED);
          desk.supply(d('VCC'), '5V');
          desk.supply(d('GND'), 'GND');
        });
        break;
      case 'encoder':
        attempt(`Wheel encoder on pin ${n.a}`, [n.a], () => {
          const { side, col } = desk.columnsFor(8);
          const [r, c] = [rows(side), col + 2];
          desk.part({ id: desk.id('encoder'), kind: 'speed-sensor', row: r.legs, col: c, rotation: 0, slots: 20 });
          desk.supply(`bb:${r.wire}${c}`, 'LOGIC');
          desk.supply(`bb:${r.wire}${c + 1}`, 'GND');
          desk.signal(n.a, `bb:${r.wire}${c + 2}`);
        });
        break;
      case 'ir-pair':
        for (const pin of [n.left, n.right]) analog({ kind: 'analog', pin, what: 'pot' });
        break;
      case 'relay':
      case 'driver':
      case 'arm':
      case 'pca':
      case 'pca-servo':
      case 'pca-arm':
        break; // several of these make one kit: below
    }
  }
  relays();
  drivers();
  servoKits();
  const layout = desk.layout();
  return { layout, skipped: [...program.missing, ...skipped] };

  // ───────────────────────── the parts that take more than a line

  /** A 5 V signal brought down to 3.3 V for the board: 1 kΩ across the centre channel, 2 kΩ to GND. */
  function divider(from: string, toPin: (hole: string) => void): void {
    const c = parseHole(from)!.col;
    desk.part({ id: desk.id('resistor'), kind: 'resistor', row: 3, col: c, rotation: 90, ohms: 1000 });
    desk.part({ id: desk.id('resistor'), kind: 'resistor', row: 8, col: c, rotation: 0, ohms: 2000 });
    desk.supply(`bb:g${c + 4}`, 'GND');
    toPin(`bb:j${c}`);
  }

  function i2cPart(what: string, put: () => [string, string]): void {
    if (!desk.hasI2c()) return void skipped.push(`${what} (${board.name} has no SDA and SCL pins on its headers)`);
    attempt(what, [], () => desk.i2c(...put()));
  }

  function analog(n: Extract<Need, { kind: 'analog' }>): void {
    const what = { pot: 'Potentiometer', light: 'Light sensor', soil: 'Soil moisture sensor', water: 'Water level sensor', rain: 'Rain sensor' }[n.what];
    attempt(`${what} on ${n.pin}`, [n.pin], () => {
      if (n.what === 'pot') {
        const { side, col } = desk.columnsFor(5);
        const [r, c] = [rows(side), col + 1];
        desk.part({ id: desk.id('potentiometer'), kind: 'potentiometer', row: r.legs, col: c, rotation: 0, ohms: 10_000 });
        desk.supply(`bb:${r.gnd}${c}`, 'GND');
        desk.signal(n.pin, `bb:${r.wire}${c + 1}`);
        desk.supply(`bb:${r.gnd}${c + 2}`, 'LOGIC');
      } else if (n.what === 'light') {
        // A divider: the light sensor to the supply, 10 kΩ to GND, so more light reads higher.
        const { side, col } = desk.columnsFor(8);
        const r = rows(side);
        desk.part({ id: desk.id('light-sensor'), kind: 'ldr', row: r.legs, col, rotation: 0 });
        desk.part({ id: desk.id('resistor'), kind: 'resistor', row: r.second, col: col + 2, rotation: 0, ohms: 10_000 });
        desk.supply(`bb:${r.gnd}${col}`, 'LOGIC');
        desk.signal(n.pin, `bb:${r.wire}${col + 2}`);
        desk.supply(`bb:${r.gnd}${col + 6}`, 'GND');
      } else if (n.what === 'soil') {
        const { col } = desk.columnsFor(8, { topOnly: true, table: (x) => ({ x0: x + 8.9 - 27, x1: x + 8.9 + 27, z0: FRONT + 4, z1: FRONT + 62 }) });
        desk.part({ id: desk.id('soil-sensor'), kind: 'soil-moisture', row: 2, col: col + 2, rotation: 0 });
        desk.supply(`bb:a${col + 2}`, 'LOGIC');
        desk.supply(`bb:a${col + 3}`, 'GND');
        desk.signal(n.pin, `bb:a${col + 5}`);
      } else {
        const at = desk.plug(cat(n.what === 'water' ? 'water-level' : 'rain-board'), n.what === 'water' ? 'water-sensor' : 'rain-sensor');
        desk.supply(at('VCC'), 'LOGIC');
        desk.supply(at('GND'), 'GND');
        desk.signal(n.pin, at(n.what === 'water' ? 'S' : 'AO'));
        if (n.what === 'rain') rainPlate(desk.fixtures[desk.fixtures.length - 1]!.id);
      }
    });
  }
  function rainPlate(module: string): void {
    const x = colX(parseHole(desk.fixtures.find((f) => f.id === module)!.holes![0]!)!.col);
    const plate = desk.stand(cat('rain-plate'), 'rain-plate', { x, z: 60 });
    desk.wire(plate('P1'), `fx:${module}:IN1`);
    desk.wire(plate('P2'), `fx:${module}:IN2`);
  }

  function detector(n: Extract<Need, { kind: 'detector' }>): void {
    const names = { IR: 'IR obstacle sensor', PIR: 'Motion sensor', SOUND: 'Sound sensor', RAIN: 'Rain sensor', TOUCH: 'Touch sensor', LINE: 'Line sensor', FLAME: 'Flame sensor', SLOT: 'Slot sensor' };
    attempt(`${names[n.what]} on pin ${n.pin}`, [n.pin], () => {
      if (n.what === 'IR' || n.what === 'SLOT') {
        const { side, col } = desk.columnsFor(8);
        const [r, c] = [rows(side), col + 2];
        const ir = n.what === 'IR';
        desk.part({ id: desk.id(ir ? 'ir-sensor' : 'slot-sensor'), kind: ir ? 'ir-obstacle' : 'speed-sensor', row: r.legs, col: c, rotation: 0 });
        // FC-51: OUT, GND, VCC. Slot sensor: VCC, GND, OUT.
        desk.supply(`bb:${r.wire}${c + (ir ? 2 : 0)}`, 'LOGIC');
        desk.supply(`bb:${r.wire}${c + 1}`, 'GND');
        desk.signal(n.pin, `bb:${r.wire}${c + (ir ? 0 : 2)}`);
        return;
      }
      if (n.what === 'LINE') {
        const lines = needs.filter((x) => x.kind === 'detector' && x.what === 'LINE');
        const at = desk.stand(lineSensor(lines.indexOf(n) % 2 ? 'right' : 'left'), 'line-sensor');
        desk.supply(at('VCC'), 'LOGIC');
        desk.supply(at('GND'), 'GND');
        desk.signal(n.pin, at('OUT'));
        return;
      }
      const [key, out, id] = { PIR: ['pir', 'OUT', 'motion-sensor'], SOUND: ['sound', 'OUT', 'sound-sensor'], RAIN: ['rain-board', 'DO', 'rain-sensor'], TOUCH: ['touch', 'IO', 'touch-sensor'], FLAME: ['flame', 'DO', 'flame-sensor'] }[n.what] as [string, string, string];
      const at = desk.plug(cat(key), id);
      // The HC-SR501 needs 5 V; its output is 3.3 V, safe for every board.
      desk.supply(at('VCC'), n.what === 'PIR' ? '5V' : 'LOGIC');
      desk.supply(at('GND'), 'GND');
      desk.signal(n.pin, at(out));
      if (n.what === 'RAIN') rainPlate(desk.fixtures[desk.fixtures.length - 1]!.id);
    });
  }

  function servo(pin: string): void {
    const id = desk.id('servo');
    desk.kit({ id, kind: 'servo', lead: '', angle: 90 }, 36, 40, { x: 20, z: 60 });
    desk.signal(pin, `fx:${id}:S`, SIGNALS[3]);
    desk.supply(`fx:${id}:V`, '5V');
    desk.supply(`fx:${id}:G`, 'GND');
  }

  /** The mini pump in its tank, its two wires in the breadboard. On the board's own driver a 9 V battery feeds it. */
  function pump(onBoard = true): { plus: string; minus: string } {
    const { col } = desk.columnsFor(2, { topOnly: true, table: (x) => ({ x0: x + 1.3 + 5, x1: x + 1.3 + 76, z0: FRONT + 8, z1: FRONT + 80 }) });
    desk.part({ id: desk.id('pump'), kind: 'water-pump', row: 2, col, rotation: 0 });
    if (onBoard && benchConnectors(board).includes('VIN') && !desk.parts.some((p) => p.kind === 'battery')) desk.part({ id: 'battery', kind: 'battery', row: 0, col: 1, rotation: 0, inTerminal: true });
    return { plus: `bb:a${col}`, minus: `bb:a${col + 1}` };
  }

  /** The two-wheeled car on Motor A and Motor B, with the sensors its program reads fastened to it. */
  function buildCar(): void {
    const at: PlacedPart = { id: 'car', kind: 'chassis', row: 0, col: 1, rotation: 0 };
    const encoders = all('encoder').filter((e) => desk.has(e.a));
    if (encoders.length) {
      const left = encoders.find((e) => e.which === 'LEFT') ?? encoders[0]!;
      const right = encoders.find((e) => e.which === 'RIGHT') ?? encoders.find((e) => e !== left);
      at.encoders = { left: left.a, right: right?.a ?? '', slots: 20 };
      for (const e of [left, right]) if (e) done.add(e);
    }
    const sonar = all('ultrasonic').find((s) => desk.has(s.trig, s.echo));
    if (sonar) {
      at.sonar = { trig: sonar.trig, echo: sonar.echo };
      done.add(sonar);
    }
    const ir = all('ir-pair').find((s) => desk.has(s.left, s.right));
    if (ir) {
      at.irPair = { left: ir.left, right: ir.right };
      done.add(ir);
    }
    desk.part(at);
    desk.part({ id: 'motor-left', kind: 'dc-motor', row: 0, col: 1, rotation: 0, terminal: 'A' });
    desk.part({ id: 'motor-right', kind: 'dc-motor', row: 0, col: 1, rotation: 0, terminal: 'B' });
    for (const m of motors) done.add(m);
    const fasten = (def: CustomPart, id: string, to: { own: string; at: string }) => desk.stand(def, id, {}, { attachedTo: { fixture: 'car', mount: to.at, own: to.own } });
    all('detector')
      .filter((d) => d.what === 'LINE' && desk.has(d.pin))
      .slice(0, 2)
      .forEach((d, i) => {
        const pins = fasten(lineSensor(i ? 'right' : 'left'), i ? 'line-right' : 'line-left', CAR_BUMPER);
        desk.supply(pins('VCC'), 'LOGIC');
        desk.supply(pins('GND'), 'GND');
        desk.signal(d.pin, pins('OUT'));
        done.add(d);
      });
    // Its servo: the gripper in front, or the one that turns the distance sensor to look round.
    const grip = all('gripper').find((g) => desk.has(g.pin));
    // A servo on a car that has nothing to look round with holds something: the gripper.
    const hold = grip ?? (!sonar ? all('servo').find((x) => desk.has(x.pin)) : undefined);
    const look = sonar && all('servo').find((s) => desk.has(s.pin));
    const servoPins = (pins: (p: string) => string, pin: string) => {
      desk.signal(pin, pins('SIG'), SIGNALS[3]);
      desk.supply(pins('VCC'), '5V');
      desk.supply(pins('GND'), 'GND');
    };
    if (hold && !sonar) {
      servoPins(fasten(carGripper(), 'gripper', CAR_BUMPER), hold.pin);
      done.add(hold);
    }
    if (look) {
      servoPins(fasten(carTurret(), 'look-servo', CAR_DECK), look.pin);
      done.add(look);
    }
  }

  function relays(): void {
    const list = all('relay').filter((r) => !noPin(`Relay on pin ${r.pin}`, r.pin));
    const low = list.filter((r) => !r.activeHigh);
    const load = (r: (typeof list)[number], com: string, no: string) => {
      if (r.load === 'pump') {
        // The pump runs from its own batteries; the relay's contacts join them to it.
        const p = pump(false);
        const pack = desk.stand(cat('battery-4aa'), 'battery', { x: -110, z: 80 });
        desk.wire(pack('BAT+'), com, RED);
        desk.wire(no, p.plus, RED);
        desk.wire(p.minus, pack('BAT-'), BLACK);
      } else {
        desk.supply(com, '5V');
        desk.wire(no, led(nextColour(), 'lamp'), SIGNALS[3]);
      }
    };
    for (const r of list.filter((x) => x.activeHigh))
      attempt(`Relay on pin ${r.pin}`, [], () => {
        const at = desk.stand(cat('relay-1'), 'relay', { x: -40, z: 60 });
        desk.supply(at('VCC'), '5V');
        desk.supply(at('GND'), 'GND');
        desk.signal(r.pin, at('S'));
        load(r, at('K1_COM'), at('K1_NO'));
      });
    for (let i = 0; i < low.length; i += 4) {
      const group = low.slice(i, i + 4);
      attempt('Relay module', [], () => {
        const at = desk.stand(cat(group.length > 2 ? 'relay-4' : 'relay-2'), 'relay', { x: -40, z: 60 });
        desk.supply(at('VCC'), '5V');
        desk.supply(at('GND'), 'GND');
        group.forEach((r, k) => {
          desk.signal(r.pin, at(`IN${k + 1}`));
          load(r, at(`K${k + 1}_COM`), at(`K${k + 1}_NO`));
        });
      });
    }
  }

  /** Motors on an L298N, two to a board, with their own batteries. */
  function drivers(): void {
    const list = all('driver').filter((d) => !noPin(`Motor ${d.index + 1} and its driver`, d.in1, d.in2, d.en));
    const encoders = [...motorEncoders];
    for (let i = 0; i < list.length; i += 2)
      attempt('Motor driver (L298N)', [], () => {
        const d = desk.stand(cat('l298n'), 'motor-driver', { x: 0, z: 70 });
        const pack = desk.stand(cat('battery-4aa'), 'battery', { x: -110, z: 80 });
        desk.wire(pack('BAT+'), d('VIN'), RED);
        desk.wire(pack('BAT-'), d('GND'), BLACK);
        desk.supply(d('GND'), 'GND');
        list.slice(i, i + 2).forEach((m, k) => {
          desk.signal(m.in1, d(k ? 'IN3' : 'IN1'));
          desk.signal(m.in2, d(k ? 'IN4' : 'IN2'));
          if (m.en) desk.signal(m.en, d(k ? 'ENB' : 'ENA'));
          else desk.supply(d(k ? 'ENB' : 'ENA'), '5V');
          const enc = encoders.shift();
          const motor = enc ? desk.stand(encoderMotor(), 'motor', { x: 100, z: 60 + k * 70 }) : desk.stand(cat('tt-motor'), 'motor', { x: 100, z: 60 + k * 60 });
          desk.wire(d(k ? 'OUT3' : 'OUT1'), motor('M1'), RED);
          desk.wire(d(k ? 'OUT4' : 'OUT2'), motor('M2'), BLACK);
          if (enc) {
            desk.supply(motor('VCC'), 'LOGIC');
            desk.supply(motor('GND'), 'GND');
            desk.signal(enc.a, motor('A'));
            if (enc.b) desk.signal(enc.b, motor('B'));
          }
        });
      });
  }

  /** The Servo Mini Arm, and servos on a PCA9685 with their battery pack. */
  function servoKits(): void {
    const pcas = all('pca');
    const kitOf = new Map<number, string>();
    if (pcas.length && !desk.hasI2c()) {
      skipped.push(`PCA9685 servo driver (${board.name} has no SDA and SCL pins on its headers)`);
      return;
    }
    for (const p of pcas) {
      const id = desk.id('pca');
      const pack = desk.id('battery-pack');
      kitOf.set(p.address, id);
      desk.kit({ id, kind: 'pca9685', ...(p.address !== 0x40 ? { address: p.address } : {}) }, 66, 40, { x: 60, z: 70 });
      desk.kit({ id: pack, kind: 'battery-pack' }, 64, 60, { x: 60, z: 140 });
      desk.supply(`fx:${id}:GND`, 'GND');
      desk.supply(`fx:${id}:VCC`, 'LOGIC');
      desk.i2c(`fx:${id}:SDA`, `fx:${id}:SCL`);
      desk.wire(`fx:${pack}:P`, `fx:${id}:TV`, RED);
      desk.wire(`fx:${pack}:N`, `fx:${id}:TG`, BLACK);
    }
    const lead = (address: number, channel: number) => (pcas.length > 1 ? `ch${channel}@${kitOf.get(address)}` : `ch${channel}`);
    const onPins = all('arm').filter((a) => !noPin(`Arm servo on pin ${a.pin}`, a.pin));
    const onPca = all('pca-arm');
    const armPca = onPca.filter((a) => ARM_JOINTS[a.joint]);
    const armPins = onPins.filter((a) => ARM_JOINTS[a.joint] && !armPca.some((b) => b.joint === a.joint));
    if (armPca.length || armPins.length) {
      const joints: NonNullable<Fixture['joints']> = { base: { pin: '', angle: 90 }, shoulder: { pin: '', angle: 90 }, elbow: { pin: '', angle: 90 }, gripper: { pin: '', angle: 90 } };
      for (const a of armPca) joints[ARM_JOINTS[a.joint]!] = { pin: lead(a.address, a.channel), angle: 90 };
      desk.kit({ id: 'arm', kind: 'servo-arm', joints }, 212, 212, { x: Math.max(150, desk.lastTableX() + 60), z: 90 });
      for (const a of armPins) {
        const l = ARM_PLUG_LETTER[ARM_JOINTS[a.joint]!];
        desk.signal(a.pin, `fx:arm:${l}S`, SIGNALS[3]);
        desk.supply(`fx:arm:${l}V`, '5V');
        desk.supply(`fx:arm:${l}G`, 'GND');
      }
    }
    // The Mini Arm has no wrist servo: one of its own stands beside it.
    for (const a of onPins) if (!ARM_JOINTS[a.joint]) servo(a.pin);
    const loose = [...all('pca-servo'), ...onPca.filter((a) => !ARM_JOINTS[a.joint])];
    for (const s of loose) desk.kit({ id: desk.id('servo'), kind: 'servo', lead: lead(s.address, s.channel), angle: 90 }, 36, 40, { x: 20, z: 60 });
  }
}
