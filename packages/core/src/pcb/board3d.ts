/**
 * What the 3D board and the workbench need from a .kicad_pcb: its parts (footprints) with their pads
 * and nets, the colours it will be made in (solder mask, silkscreen, pad finish), and the user names of
 * its layers (which name the layer drawings the PCB engine writes).
 *
 * From that, `boardOnBench` works out how a board behaves as a part on the workbench: its connector
 * pins (wired with jumper wires), and the parts on it the simulator can model (resistors, LEDs,
 * buttons, switches, potentiometers, buzzers, light sensors, batteries and motors), each between the
 * board's nets. Everything else on the board (chips, transistors, capacitors) is listed as not
 * simulated, so the learner knows.
 *
 * Units: millimetres in the board's own coordinates (x right, y down, as the PCB editor shows them).
 */
import { isAtom, isList, parseSExpr, type SExpr } from './sexpr.js';

export type PadKind = 'thru_hole' | 'smd' | 'np_thru_hole' | 'connect';

export interface BoardPad {
  /** The pad's number ("1", "2", "A1"); several pads may share one (a switch's pairs). */
  number: string;
  kind: PadKind;
  /** Centre, in board millimetres. */
  x: number;
  y: number;
  size: [number, number];
  /** Hole diameter (0 for SMD pads). */
  drill: number;
  /** The net's name ('' when unconnected). */
  net: string;
  /** The symbol pin's name, when the board carries it ("A", "K", "+"). */
  pin?: string;
}

export interface BoardFootprint {
  ref: string;
  value: string;
  /** Library id, e.g. "LED_THT:LED_D5.0mm". */
  lib: string;
  side: 'top' | 'bottom';
  x: number;
  y: number;
  /** Degrees, counter-clockwise as the editor shows it. */
  angle: number;
  pads: BoardPad[];
  /** It names a 3D model. */
  hasModel: boolean;
  /** Not a real part (a mounting hole, a logo, a fiducial). */
  boardOnly: boolean;
  dnp: boolean;
}

export type PadFinish = 'tin' | 'gold' | 'copper';

export interface BoardLook {
  /** sRGB 0–255. */
  mask: { top: [number, number, number]; bottom: [number, number, number] };
  silk: { top: [number, number, number]; bottom: [number, number, number] };
  finish: PadFinish;
  /** Board thickness (mm). */
  thickness: number;
}

export interface BoardFacts {
  footprints: BoardFootprint[];
  look: BoardLook;
  /** Canonical layer name → the name the board gives it ("F.Cu" → "top_cu"), for the layer drawings' file names. */
  layerNames: Record<string, string>;
}

// ───────────────────────── reading the file

const child = (e: SExpr[], name: string): SExpr[] | undefined => e.find((x): x is SExpr[] => isList(x) && isAtom(x[0]) && x[0].atom === name);
const children = (e: SExpr[], name: string): SExpr[][] => e.filter((x): x is SExpr[] => isList(x) && isAtom(x[0]) && x[0].atom === name);
const atomAt = (e: SExpr[] | undefined, i: number): string | undefined => {
  const a = e?.[i];
  return isAtom(a) ? a.atom : undefined;
};
const numAt = (e: SExpr[] | undefined, i: number): number | undefined => {
  const s = atomAt(e, i);
  if (s === undefined) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
};
/** A footprint's property: (property "Reference" "R1") in KiCad 8+, (fp_text reference "R1") before. */
function property(fp: SExpr[], name: string): string | undefined {
  for (const p of children(fp, 'property')) if (atomAt(p, 1)?.toLowerCase() === name.toLowerCase()) return atomAt(p, 2);
  for (const t of children(fp, 'fp_text')) if (atomAt(t, 1) === name.toLowerCase()) return atomAt(t, 2);
  return undefined;
}
const yesFlag = (e: SExpr[] | undefined) => !!e && atomAt(e, 1) !== 'no';

/** Rotate a footprint-local point into the board (KiCad: degrees counter-clockwise on screen, y down). */
export function rotateLocal(x: number, y: number, deg: number): [number, number] {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [x * c + y * s, -x * s + y * c];
}

const MASK_COLOURS: Record<string, [number, number, number]> = {
  green: [24, 96, 58],
  red: [168, 32, 30],
  blue: [16, 42, 112],
  black: [14, 15, 16],
  'matte black': [22, 23, 24],
  white: [232, 232, 228],
  yellow: [222, 182, 34],
  purple: [76, 32, 112],
  'light green': [64, 150, 88],
  'dark green': [16, 64, 40],
  'light blue': [52, 120, 196],
};
const SILK_COLOURS: Record<string, [number, number, number]> = { white: [240, 240, 234], black: [22, 22, 22], yellow: [232, 204, 48], red: [200, 40, 32], blue: [40, 80, 190], green: [40, 150, 70] };
const DEFAULT_LOOK: BoardLook = { mask: { top: MASK_COLOURS.green!, bottom: MASK_COLOURS.green! }, silk: { top: SILK_COLOURS.white!, bottom: SILK_COLOURS.white! }, finish: 'tin', thickness: 1.6 };

/** A stackup colour: a name KiCad offers, or "#RRGGBB[AA]". */
export function stackupColour(name: string | undefined, table: Record<string, [number, number, number]>): [number, number, number] | undefined {
  if (!name) return undefined;
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(name.trim());
  if (hex) return [parseInt(hex[1]!, 16), parseInt(hex[2]!, 16), parseInt(hex[3]!, 16)];
  return table[name.trim().toLowerCase()];
}

/** The pad finish named in the stackup. "None" is the engine's default, and boards are tinned (HASL) unless asked otherwise. */
export function padFinish(name: string | undefined): PadFinish {
  const n = (name ?? '').toLowerCase();
  if (/enig|enepig|gold/.test(n)) return 'gold';
  if (/osp|bare/.test(n)) return 'copper';
  return 'tin';
}

export function readBoard(text: string): BoardFacts {
  const root = parseSExpr(text).find((e): e is SExpr[] => isList(e) && atomAt(e, 0) === 'kicad_pcb');
  if (!root) throw new Error('This is not a board file.');
  const layerNames: Record<string, string> = {};
  for (const l of child(root, 'layers')?.slice(1) ?? []) {
    if (!isList(l)) continue;
    const canonical = atomAt(l, 1);
    if (canonical) layerNames[canonical] = atomAt(l, 3) ?? canonical;
  }
  const setup = child(root, 'setup');
  const stackup = setup && child(setup, 'stackup');
  const look: BoardLook = { mask: { ...DEFAULT_LOOK.mask }, silk: { ...DEFAULT_LOOK.silk }, finish: DEFAULT_LOOK.finish, thickness: numAt(child(child(root, 'general') ?? [], 'thickness'), 1) ?? 1.6 };
  if (stackup) {
    for (const l of children(stackup, 'layer')) {
      const name = atomAt(l, 1);
      const colour = atomAt(child(l, 'color'), 1);
      if (name === 'F.Mask') look.mask.top = stackupColour(colour, MASK_COLOURS) ?? look.mask.top;
      if (name === 'B.Mask') look.mask.bottom = stackupColour(colour, MASK_COLOURS) ?? look.mask.bottom;
      if (name === 'F.SilkS') look.silk.top = stackupColour(colour, SILK_COLOURS) ?? look.silk.top;
      if (name === 'B.SilkS') look.silk.bottom = stackupColour(colour, SILK_COLOURS) ?? look.silk.bottom;
    }
    look.finish = padFinish(atomAt(child(stackup, 'copper_finish'), 1));
  }
  const footprints: BoardFootprint[] = [];
  for (const fp of [...children(root, 'footprint'), ...children(root, 'module')]) {
    const at = child(fp, 'at');
    const fx = numAt(at, 1) ?? 0;
    const fy = numAt(at, 2) ?? 0;
    const angle = numAt(at, 3) ?? 0;
    const attr = child(fp, 'attr');
    const attrs = new Set((attr ?? []).slice(1).filter(isAtom).map((a) => a.atom));
    const pads: BoardPad[] = [];
    for (const p of children(fp, 'pad')) {
      const pat = child(p, 'at');
      const [dx, dy] = rotateLocal(numAt(pat, 1) ?? 0, numAt(pat, 2) ?? 0, angle);
      const net = child(p, 'net');
      // (net 3 "GND") before KiCad 10, (net "GND") from it.
      const netName = net ? ([...net].reverse().find(isAtom)?.atom ?? '') : '';
      const kind = (atomAt(p, 2) ?? 'smd') as PadKind;
      const drill = child(p, 'drill');
      const drillSizes = (drill ?? []).slice(1).filter(isAtom).map((a) => Number(a.atom)).filter(Number.isFinite);
      const pin = atomAt(child(p, 'pinfunction'), 1);
      pads.push({
        number: atomAt(p, 1) ?? '',
        kind: ['thru_hole', 'smd', 'np_thru_hole', 'connect'].includes(kind) ? kind : 'smd',
        x: fx + dx,
        y: fy + dy,
        size: [numAt(child(p, 'size'), 1) ?? 1, numAt(child(p, 'size'), 2) ?? numAt(child(p, 'size'), 1) ?? 1],
        drill: drillSizes.length ? Math.min(...drillSizes) : 0,
        net: /^unconnected-/.test(netName) ? '' : netName,
        ...(pin ? { pin } : {}),
      });
    }
    const lib = atomAt(fp, 1) ?? '';
    footprints.push({
      ref: property(fp, 'Reference') ?? '',
      value: property(fp, 'Value') ?? '',
      lib,
      side: atomAt(child(fp, 'layer'), 1)?.startsWith('B.') ? 'bottom' : 'top',
      x: fx,
      y: fy,
      angle,
      pads,
      hasModel: children(fp, 'model').some((m) => !yesFlag(child(m, 'hide')) && !(m as SExpr[]).some((x) => isAtom(x) && x.atom === 'hide')),
      boardOnly: attrs.has('board_only') || /^(MountingHole|Fiducial|Symbol|TestPoint_Keystone)\b/.test(lib.split(':')[0] ?? '') || /MountingHole|Fiducial|Logo/i.test(lib),
      dnp: attrs.has('dnp') || yesFlag(child(fp, 'dnp')),
    });
  }
  return { footprints, look, layerNames };
}

// ───────────────────────── the board as a workbench part

/** A component value in ohms: "330", "4k7", "10K", "2.2k", "1M", "220R", "330 Ω". NaN if it is not one. */
export function parseOhms(value: string): number {
  const v = value.trim().replace(/\s*(ohms?|Ω|Ω)$/i, '').replace(/,/g, '.');
  const m = /^(\d+(?:\.\d+)?)\s*([rRkKmM])?(\d+)?$/.exec(v);
  if (!m) return NaN;
  const mult = { r: 1, k: 1e3, m: 1e6 }[(m[2] ?? 'r').toLowerCase() as 'r' | 'k' | 'm'];
  // "4k7": the letter is the decimal point.
  const n = m[3] ? Number(`${m[1]}.${m[3]}`) : Number(m[1]);
  return n * mult;
}

/** A battery's voltage from its value ("9V", "3.7 V", "CR2032", "4xAA"). */
export function parseVolts(value: string): number | undefined {
  const v = value.trim();
  const m = /(\d+(?:[.,]\d+)?)\s*V\b/i.exec(v);
  if (m) return Number(m[1]!.replace(',', '.'));
  if (/CR\d{4}/i.test(v)) return 3;
  const aa = /(\d)\s*[x×]\s*AAA?/i.exec(v);
  if (aa) return Number(aa[1]) * 1.5;
  if (/\bAAA?\b/i.test(v)) return 1.5;
  if (/li-?ion|lipo|18650/i.test(v)) return 3.7;
  return undefined;
}

export type BoardLedColour = 'red' | 'yellow' | 'green' | 'blue' | 'white';
export function ledColour(...texts: string[]): BoardLedColour {
  const t = texts.join(' ').toLowerCase();
  for (const c of ['green', 'blue', 'white', 'yellow'] as const) if (t.includes(c)) return c;
  if (/amber|orange/.test(t)) return 'yellow';
  if (/\bwht\b|\bww\b|\bcw\b/.test(t)) return 'white';
  if (/\bgrn\b|\bgn\b/.test(t)) return 'green';
  if (/\bblu\b|\bbl\b/.test(t)) return 'blue';
  if (/\byel\b|\bye\b/.test(t)) return 'yellow';
  return 'red';
}

export type BenchPinRole = 'power' | 'ground' | 'i2c-sda' | 'i2c-scl' | 'signal';
/** What a net is for, from its name: GND, a supply, I²C, or a signal. */
export function netRole(net: string): BenchPinRole {
  const n = net.replace(/^\//, '').replace(/^.*\//, '').toUpperCase();
  if (/^(GND|GNDA|GNDD|AGND|DGND|PGND|VSS|0V|GND\d*|EARTH|-BATT|BAT-|VBAT-)$/.test(n)) return 'ground';
  if (/^(\+?\d+([.,]\d+)?V\d*|\+?\dV\d|VCC|VDD|VIN|VBUS|VBAT|\+?BATT|BAT\+|VBAT\+|V\+|VSYS|VMOT|VM|PWR|POWER)$/.test(n)) return 'power';
  if (/(^|_)SDA($|_)/.test(n)) return 'i2c-sda';
  if (/(^|_)SCL($|_)/.test(n)) return 'i2c-scl';
  return 'signal';
}
/** A net's name to show (KiCad's made-up names for unnamed nets are not shown). */
export function netLabel(net: string): string {
  if (!net || /^(Net-|unconnected-)/.test(net)) return '';
  return net.replace(/^\//, '');
}

/** The parts of a board a learner connects to: connectors, headers, terminal blocks and test points. */
export function isConnector(fp: BoardFootprint): boolean {
  if (/MountingHole|Fiducial/i.test(fp.lib)) return false;
  if (/^(Connector|Connector_[A-Za-z0-9_]+|TerminalBlock[A-Za-z0-9_]*|TestPoint)$/.test(fp.lib.split(':')[0] ?? '')) return true;
  if (/PinHeader|PinSocket|TerminalBlock|JST_|Molex|Conn_|USB|BarrelJack|Jack_|TestPoint|AK300|Phoenix|ScrewTerminal/i.test(fp.lib)) return true;
  return /^(J|P|CN|CON|TP|X)\d/i.test(fp.ref) && fp.pads.some((p) => p.kind !== 'np_thru_hole');
}

/** A terminal of a board part: a pin id (a connector pin, so the outside reaches it) or an inside net ("~3"). */
export type BoardNode = string;

export type BoardElement =
  | { kind: 'resistor'; ref: string; a: BoardNode; b: BoardNode; ohms: number }
  | { kind: 'led'; ref: string; anode: BoardNode; cathode: BoardNode; colour: BoardLedColour }
  | { kind: 'button'; ref: string; a: BoardNode; b: BoardNode }
  | { kind: 'switch'; ref: string; a: BoardNode; b: BoardNode }
  | { kind: 'potentiometer'; ref: string; high: BoardNode; wiper: BoardNode; low: BoardNode; ohms: number }
  | { kind: 'buzzer'; ref: string; pos: BoardNode; neg: BoardNode }
  | { kind: 'ldr'; ref: string; a: BoardNode; b: BoardNode }
  | { kind: 'battery'; ref: string; pos: BoardNode; neg: BoardNode; volts: number }
  | { kind: 'motor'; ref: string; pos: BoardNode; neg: BoardNode };

export interface BoardBenchPin {
  /** Unique, as a part's pin id: "J1-1". */
  id: string;
  name: string;
  role: BenchPinRole;
  ref: string;
  pad: string;
  net: string;
  /** Where the pin is on the board (mm, board coordinates), and which side its part is on. */
  x: number;
  y: number;
  side: 'top' | 'bottom';
}

export interface BoardBench {
  pins: BoardBenchPin[];
  /** The simulated parts, each between pins or inside nets. */
  elements: BoardElement[];
  /** Pins joined by the board's copper (the same net on two connector pins). */
  joins: Array<[string, string]>;
  /** Parts the simulator models (their references), and the ones it does not. */
  simulated: string[];
  notSimulated: string[];
  /** Connector pins left out (a part has at most MAX_PINS). */
  pinsLeftOut: number;
}

export const BOARD_MAX_PINS = 32;
export const BOARD_MAX_ELEMENTS = 60;

const PIN_ID = /^[A-Za-z0-9_+-]{1,12}$/;
function pinIdFor(ref: string, pad: string, taken: Set<string>): string {
  const clean = (s: string) => s.replace(/[^A-Za-z0-9_+-]/g, '');
  let id = `${clean(ref)}-${clean(pad)}`.slice(0, 12);
  if (!PIN_ID.test(id)) id = `P${taken.size + 1}`;
  let n = 2;
  const base = id.slice(0, 10);
  while (taken.has(id)) id = `${base}_${n++}`.slice(0, 12);
  taken.add(id);
  return id;
}

/** A connector's mounting or shield pad (not a pin to wire to). */
const MECHANICAL_PAD = /^(MP|SH|SHIELD|EP|PAD|MH)\d*$/i;

/** Pads in pin order (1, 2, 3 …, then letters), one per number. */
function padsInOrder(fp: BoardFootprint): BoardPad[] {
  const seen = new Set<string>();
  return fp.pads
    .filter((p) => p.kind !== 'np_thru_hole' && p.number !== '' && !MECHANICAL_PAD.test(p.number) && !seen.has(p.number) && (seen.add(p.number), true))
    .sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
}

/**
 * The board as a workbench part: its connector pins (at most BOARD_MAX_PINS), and the parts on it the
 * simulator models, wired between those pins and the board's inside nets.
 */
export function boardOnBench(facts: BoardFacts): BoardBench {
  const real = facts.footprints.filter((f) => !f.boardOnly && !f.dnp && f.ref && !/^#/.test(f.ref));
  const connectors = real.filter(isConnector).sort((a, b) => (a.ref.startsWith('TP') ? 1 : 0) - (b.ref.startsWith('TP') ? 1 : 0) || a.ref.localeCompare(b.ref, undefined, { numeric: true }));
  const taken = new Set<string>();
  const allPins: BoardBenchPin[] = [];
  for (const fp of connectors)
    for (const p of padsInOrder(fp)) {
      const label = netLabel(p.net);
      allPins.push({ id: pinIdFor(fp.ref, p.number, taken), name: `${fp.ref} pin ${p.number}${label ? ` · ${label}` : ''}`.slice(0, 40), role: label ? netRole(p.net) : 'signal', ref: fp.ref, pad: p.number, net: p.net, x: p.x, y: p.y, side: fp.side });
    }
  const pins = allPins.slice(0, BOARD_MAX_PINS);

  // Each net's node: its first connector pin (so the outside reaches it), or a name inside the board.
  const nodeOfNet = new Map<string, BoardNode>();
  const joins: Array<[string, string]> = [];
  for (const p of pins) {
    if (!p.net) continue;
    const first = nodeOfNet.get(p.net);
    if (first) joins.push([first, p.id]);
    else nodeOfNet.set(p.net, p.id);
  }
  let inside = 0;
  const node = (net: string): BoardNode => {
    if (!net) return `~${++inside}`;
    let n = nodeOfNet.get(net);
    if (!n) nodeOfNet.set(net, (n = `~${++inside}`));
    return n;
  };
  const elements: BoardElement[] = [];
  const simulated: string[] = [];
  const notSimulated: string[] = [];
  const quiet = /^(C|L|FB|H|MH|FID|TP|JP|NT|G|LOGO|REF)\d/i;
  for (const fp of real) {
    if (isConnector(fp)) continue;
    const pads = padsInOrder(fp);
    const byPin = (...names: string[]) => pads.find((p) => p.pin && names.includes(p.pin.toUpperCase()));
    const num = (n: string) => pads.find((p) => p.number === n);
    const two = (): [BoardPad, BoardPad] | undefined => (pads.length >= 2 ? [pads[0]!, pads[1]!] : undefined);
    const ref = fp.ref.slice(0, 12);
    const text = `${fp.value} ${fp.lib}`;
    const prefix = (/^[A-Za-z]+/.exec(fp.ref)?.[0] ?? '').toUpperCase();
    let el: BoardElement | undefined;
    if (prefix === 'R' && /LDR|photo|GL55/i.test(text)) {
      const t = two();
      if (t) el = { kind: 'ldr', ref, a: node(t[0].net), b: node(t[1].net) };
    } else if (prefix === 'R' || (prefix === 'RN' && pads.length === 2)) {
      const t = two();
      const ohms = parseOhms(fp.value);
      if (t && ohms > 0) el = { kind: 'resistor', ref, a: node(t[0].net), b: node(t[1].net), ohms };
    } else if ((prefix === 'D' || prefix === 'LED') && /LED/i.test(text) && !/RGB/i.test(text)) {
      const a = byPin('A', '+', 'ANODE') ?? num('2');
      const k = byPin('K', '-', 'C', 'CATHODE') ?? num('1');
      if (a && k && a !== k) el = { kind: 'led', ref, anode: node(a.net), cathode: node(k.net), colour: ledColour(fp.value, fp.lib) };
    } else if (prefix === 'RV' || prefix === 'POT' || (prefix === 'VR' && pads.length >= 3)) {
      const [h, w, l] = [num('1'), num('2'), num('3')];
      const ohms = parseOhms(fp.value.replace(/\s*(pot|trim|lin|log|[ab])$/i, ''));
      if (h && w && l) el = { kind: 'potentiometer', ref, high: node(h.net), wiper: node(w.net), low: node(l.net), ohms: ohms > 0 ? ohms : 10_000 };
    } else if (prefix === 'SW' || prefix === 'S' || prefix === 'BTN' || (prefix === 'K' && /button|push|tact/i.test(text))) {
      // A push button's four legs are two pairs (1-1, 2-2): it joins net of 1 to net of 2.
      const nets = [...new Set(fp.pads.filter((p) => p.kind !== 'np_thru_hole').map((p) => p.net))];
      const latching = /slide|toggle|spdt|spst|dip|rocker/i.test(text) && !/push|tact|button/i.test(text);
      if (nets.length >= 2) el = { kind: latching ? 'switch' : 'button', ref, a: node(nets[0]!), b: node(nets[1]!) };
    } else if (prefix === 'BZ' || prefix === 'LS' || /buzzer|piezo/i.test(text)) {
      const pos = byPin('+', 'POS') ?? num('1');
      const neg = byPin('-', 'NEG') ?? num('2');
      if (pos && neg && pos !== neg) el = { kind: 'buzzer', ref, pos: node(pos.net), neg: node(neg.net) };
    } else if (prefix === 'BT' || prefix === 'BAT') {
      const pos = byPin('+', 'POS') ?? num('1');
      const neg = byPin('-', 'NEG') ?? num('2');
      const volts = parseVolts(fp.value) ?? 3;
      if (pos && neg && pos !== neg) el = { kind: 'battery', ref, pos: node(pos.net), neg: node(neg.net), volts: Math.min(30, Math.max(0.5, volts)) };
    } else if (prefix === 'M' && pads.length === 2 && /motor/i.test(text)) {
      el = { kind: 'motor', ref, pos: node(pads[0]!.net), neg: node(pads[1]!.net) };
    } else if (/^(L|FB)$/.test(prefix) && pads.length === 2) {
      // An inductor or ferrite bead passes direct current: a short.
      el = { kind: 'resistor', ref, a: node(pads[0]!.net), b: node(pads[1]!.net), ohms: 0.05 };
    }
    if (el && elements.length < BOARD_MAX_ELEMENTS) {
      elements.push(el);
      simulated.push(fp.ref);
    } else if (!quiet.test(fp.ref) || /^(L|FB)\d/i.test(fp.ref)) notSimulated.push(fp.ref);
  }
  const byRef = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
  return { pins, elements, joins, simulated: simulated.sort(byRef), notSimulated: notSimulated.sort(byRef), pinsLeftOut: allPins.length - pins.length };
}
