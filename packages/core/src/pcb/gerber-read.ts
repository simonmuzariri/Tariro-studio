/**
 * Reads Gerber and Excellon files back into shapes, for looking at what will be made and for checking
 * our files against others'. It covers what board programs write: circle, rectangle, obround and macro
 * apertures, straight and arc strokes, regions, both polarities; drill hits, G85 and routed slots.
 */
import type { Pt, Shape } from './layout/geometry.js';

export interface GerberShape {
  /** Copper (or ink) on, or cleared again. */
  dark: boolean;
  shape: Shape;
}
export interface GerberLayer {
  shapes: GerberShape[];
  /** X2 file function, e.g. "Copper,L1,Top". */
  fileFunction: string;
  /** What could not be read, in words. */
  problems: string[];
}

type Prim = Array<string>;
type Aperture = { kind: 'C' | 'R' | 'O' | 'P' | 'M'; n: number[]; macro?: string };

/** A macro's arithmetic: + - x X / and brackets, $n for what the aperture gives. */
function evaluate(text: string, vars: number[]): number {
  let i = 0;
  const s = text.replace(/\s/g, '');
  const atom = (): number => {
    if (s[i] === '-') { i++; return -atom(); }
    if (s[i] === '+') { i++; return atom(); }
    if (s[i] === '(') { i++; const v = sum(); i++; return v; }
    const m = /^(\$?)([\d.]+)/.exec(s.slice(i));
    if (!m) return 0;
    i += m[0].length;
    return m[1] ? (vars[Number(m[2]) - 1] ?? 0) : Number(m[2]);
  };
  const product = (): number => {
    let v = atom();
    while (s[i] === 'x' || s[i] === 'X' || s[i] === '/') v = s[i++] === '/' ? v / atom() : v * atom();
    return v;
  };
  const sum = (): number => {
    let v = product();
    while (s[i] === '+' || s[i] === '-') v = s[i++] === '-' ? v - product() : v + product();
    return v;
  };
  return sum();
}
const turn = (p: Pt, deg: number): Pt => {
  const a = (deg * Math.PI) / 180;
  return { x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) };
};
/** Points along an arc about c from a to b, a first and b last. */
function arcTo(a: Pt, b: Pt, c: Pt, clockwise: boolean): Pt[] {
  const r = Math.hypot(a.x - c.x, a.y - c.y);
  const from = Math.atan2(a.y - c.y, a.x - c.x);
  let by = Math.atan2(b.y - c.y, b.x - c.x) - from;
  if (clockwise) while (by >= -1e-9) by -= 2 * Math.PI;
  else while (by <= 1e-9) by += 2 * Math.PI;
  const n = Math.max(2, Math.ceil(Math.abs(by) / (2 * Math.acos(Math.max(0, 1 - 0.003 / Math.max(r, 0.01))))));
  return [a, ...Array.from({ length: n - 1 }, (_, i) => ({ x: c.x + r * Math.cos(from + (by * (i + 1)) / n), y: c.y + r * Math.sin(from + (by * (i + 1)) / n) })), b];
}

/** Read one Gerber layer. Its shapes come in the board editor's frame: millimetres, y down. */
export function readGerber(text: string): GerberLayer {
  const out: GerberLayer = { shapes: [], fileFunction: '', problems: [] };
  const problem = (s: string) => out.problems.length < 20 && !out.problems.includes(s) && out.problems.push(s);
  const macros = new Map<string, Prim[]>();
  const apertures = new Map<number, Aperture>();
  let decimals = [6, 6];
  let unit = 1;
  let dark = true;
  let mode: 'G01' | 'G02' | 'G03' = 'G01';
  let at: Pt = { x: 0, y: 0 };
  let tool: Aperture | undefined;
  let region: Pt[][] | null = null;
  const down = (p: Pt): Pt => ({ x: p.x * unit, y: -p.y * unit });
  const put = (shape: Shape, on = dark) => out.shapes.push({ dark: on, shape });
  const rect = (c: Pt, w: number, h: number, deg = 0): Shape => ({ k: 'poly', r: 0, pts: ([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]] as const).map(([x, y]) => turn({ x: c.x + x, y: c.y + y }, deg)) });
  /** An aperture's shapes about the origin, y up, in the file's unit. */
  const shapesOf = (a: Aperture): Array<{ on: boolean; s: Shape }> => {
    const [p, q] = [a.n[0] ?? 0, a.n[1] ?? a.n[0] ?? 0];
    if (a.kind === 'C') return [{ on: true, s: { k: 'seg', a: { x: 0, y: 0 }, b: { x: 0, y: 0 }, r: p / 2 } }];
    if (a.kind === 'R') return [{ on: true, s: rect({ x: 0, y: 0 }, p, q) }];
    if (a.kind === 'O') {
      const h = Math.abs(p - q) / 2;
      const d = p > q ? { x: h, y: 0 } : { x: 0, y: h };
      return [{ on: true, s: { k: 'seg', a: { x: -d.x, y: -d.y }, b: d, r: Math.min(p, q) / 2 } }];
    }
    if (a.kind === 'P') return [{ on: true, s: { k: 'poly', r: 0, pts: Array.from({ length: Math.max(3, a.n[1] ?? 3) }, (_, i) => turn({ x: p / 2, y: 0 }, (a.n[2] ?? 0) + (360 * i) / Math.max(3, a.n[1] ?? 3))) } }];
    const vars = [...a.n];
    const list: Array<{ on: boolean; s: Shape }> = [];
    for (const prim of macros.get(a.macro ?? '') ?? []) {
      const set = /^\$(\d+)=(.*)$/.exec(prim.join(','));
      if (set) {
        vars[Number(set[1]) - 1] = evaluate(set[2]!, vars);
        continue;
      }
      const v = prim.map((t) => evaluate(t, vars));
      const on = v[1] !== 0;
      if (v[0] === 1) {
        const c = turn({ x: v[3] ?? 0, y: v[4] ?? 0 }, v[5] ?? 0);
        list.push({ on, s: { k: 'seg', a: c, b: c, r: (v[2] ?? 0) / 2 } });
      } else if (v[0] === 20 || v[0] === 2) {
        const [w, x0, y0, x1, y1, deg] = [v[2]!, v[3]!, v[4]!, v[5]!, v[6]!, v[7] ?? 0];
        const len = Math.hypot(x1 - x0, y1 - y0) || 1;
        const n = { x: (-(y1 - y0) / len) * (w / 2), y: ((x1 - x0) / len) * (w / 2) };
        list.push({ on, s: { k: 'poly', r: 0, pts: [{ x: x0 + n.x, y: y0 + n.y }, { x: x1 + n.x, y: y1 + n.y }, { x: x1 - n.x, y: y1 - n.y }, { x: x0 - n.x, y: y0 - n.y }].map((t) => turn(t, deg)) } });
      } else if (v[0] === 21) list.push({ on, s: rect({ x: v[4] ?? 0, y: v[5] ?? 0 }, v[2]!, v[3]!, v[6] ?? 0) });
      else if (v[0] === 4) {
        const n = v[2]!;
        const deg = v[3 + 2 * (n + 1)] ?? 0;
        list.push({ on, s: { k: 'poly', r: 0, pts: Array.from({ length: n }, (_, i) => turn({ x: v[3 + 2 * i]!, y: v[4 + 2 * i]! }, deg)) } });
      } else if (v[0] === 5) list.push({ on, s: { k: 'poly', r: 0, pts: Array.from({ length: v[2]! }, (_, i) => turn({ x: v[3]! + (v[5]! / 2) * Math.cos((2 * Math.PI * i) / v[2]!), y: v[4]! + (v[5]! / 2) * Math.sin((2 * Math.PI * i) / v[2]!) }, v[6] ?? 0)) } });
      else if (v[0] !== 0) problem(`A pad shape (macro primitive ${v[0]}) is not shown.`);
    }
    return list;
  };
  const place = (s: Shape, by: Pt): Shape => {
    const m = (p: Pt) => down({ x: p.x + by.x, y: p.y + by.y });
    return s.k === 'seg' ? { k: 'seg', a: m(s.a), b: m(s.b), r: s.r * unit } : { k: 'poly', pts: s.pts.map(m), r: s.r * unit };
  };

  const command = (c: string) => {
    let rest = c;
    const g = /^G0*(\d+)/.exec(rest);
    if (g) {
      rest = rest.slice(g[0].length);
      const n = Number(g[1]);
      if (n === 4) return;
      if (n >= 1 && n <= 3) mode = `G0${n}` as typeof mode;
      if (n === 36) region = [];
      if (n === 37) {
        for (const pts of region ?? []) if (pts.length > 2) put({ k: 'poly', pts: pts.map(down), r: 0 });
        region = null;
      }
      if (n === 70) unit = 25.4;
      if (n === 71) unit = 1;
    }
    const d = /D0*(\d+)$/.exec(rest);
    const op = d ? Number(d[1]) : undefined;
    if (op !== undefined && op >= 10) {
      tool = apertures.get(op);
      return;
    }
    const co = (k: string, i: number) => {
      const m = new RegExp(`${k}([+-]?\\d+)`).exec(rest);
      return m ? Number(m[1]) / 10 ** decimals[i]! : undefined;
    };
    if (op === undefined && !/[XY]/.test(rest)) return;
    const to = { x: co('X', 0) ?? at.x, y: co('Y', 1) ?? at.y };
    if (op === 2) {
      if (region) region.push([to]);
    } else if (op === 3) {
      if (tool) for (const { on, s } of shapesOf(tool)) put(place(s, to), on === dark);
    } else {
      const pts = mode === 'G01' ? [at, to] : arcTo(at, to, { x: at.x + (co('I', 0) ?? 0), y: at.y + (co('J', 1) ?? 0) }, mode === 'G02');
      if (region) {
        if (!region.length) region.push([at]);
        region[region.length - 1]!.push(...pts.slice(1));
      } else if (tool) {
        if (tool.kind !== 'C') problem('Lines drawn with a pad shape are shown with a round pen.');
        const r = ((tool.n[0] ?? 0) / 2) * unit;
        for (let i = 0; i + 1 < pts.length; i++) put({ k: 'seg', a: down(pts[i]!), b: down(pts[i + 1]!), r });
      }
    }
    at = to;
  };

  // Extended commands stand between % signs; the rest are words that end in *.
  text.split('%').forEach((part, i) => {
    const words = part.split('*').map((w) => w.replace(/[\r\n]/g, '').trim());
    if (i % 2 === 0) return words.filter(Boolean).forEach(command);
    const first = words[0] ?? '';
    if (first.startsWith('AM')) {
      macros.set(first.slice(2), words.slice(1).filter(Boolean).map((w) => (/^\$\d+=/.test(w) ? [w] : w.split(','))));
      return;
    }
    for (const w of words) {
      const fs = /^FS[LT][AI]X\d(\d)Y\d(\d)/.exec(w);
      if (fs) decimals = [Number(fs[1]), Number(fs[2])];
      else if (w.startsWith('MO')) unit = w === 'MOIN' ? 25.4 : 1;
      else if (w === 'LPD') dark = true;
      else if (w === 'LPC') dark = false;
      else if (w.startsWith('TF.FileFunction,')) out.fileFunction = w.slice(16);
      else if (w.startsWith('AD')) {
        const m = /^ADD(\d+)([A-Za-z_.$][\w.$-]*)(?:,(.*))?$/.exec(w);
        if (!m) continue;
        const n = (m[3] ?? '').split('X').filter(Boolean).map(Number);
        const std = ['C', 'R', 'O', 'P'].includes(m[2]!);
        apertures.set(Number(m[1]), std ? { kind: m[2] as 'C', n } : { kind: 'M', n, macro: m[2]! });
      } else if (/^(SR|AB|LM[^N]|LR|LS)/.test(w) && !/^LR0|^LS1/.test(w)) problem('Repeated or turned patterns in this file are not shown.');
    }
  });
  return out;
}

export interface DrillHit {
  a: Pt;
  b: Pt;
  d: number;
}
/** Read an Excellon drill file: its holes, and slots with two different ends (mm, y down). */
export function readDrill(text: string): { hits: DrillHit[]; plated: boolean } {
  const tools = new Map<string, number>();
  let unit = 1;
  let plated = true;
  let d = 0;
  let at: Pt = { x: 0, y: 0 };
  let start: Pt | null = null;
  const hits: DrillHit[] = [];
  const pt = (s: string, from: Pt): Pt => {
    const n = (k: string) => new RegExp(`${k}([+-]?[\\d.]+)`).exec(s)?.[1];
    return { x: n('X') !== undefined ? Number(n('X')) * unit : from.x, y: n('Y') !== undefined ? -Number(n('Y')) * unit : from.y };
  };
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim();
    if (/FileFunction,NonPlated/.test(l)) plated = false;
    if (!l || l.startsWith(';')) continue;
    if (l.startsWith('INCH')) unit = 25.4;
    if (l.startsWith('METRIC')) unit = 1;
    const def = /^T0*(\d+).*?C([\d.]+)/.exec(l);
    if (def) {
      tools.set(def[1]!, Number(def[2]) * unit);
      continue;
    }
    const pick = /^T0*(\d+)$/.exec(l);
    if (pick) {
      d = tools.get(pick[1]!) ?? 0;
      continue;
    }
    if (/^G00/.test(l)) {
      at = pt(l, at);
      start = at;
    } else if (/^G01/.test(l) && start) {
      const to = pt(l, at);
      hits.push({ a: at, b: to, d });
      at = to;
    } else if (/^[XY]/.test(l)) {
      const [a, b] = l.split('G85');
      at = pt(a!, at);
      const end = b ? pt(b, at) : at;
      hits.push({ a: at, b: end, d });
      at = end;
    }
  }
  return { hits, plated };
}
