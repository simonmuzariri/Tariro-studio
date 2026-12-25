/**
 * The files a board is made from, written here with no engine: Gerber (RS-274X with X2 attributes) for
 * every layer, Excellon drill files, and the Gerber job file that says how they go together.
 *
 * Coordinates are the board's own, with Y turned upwards as the format has it: millimetres, 4.6.
 * Checked against the PCB engine's files for the same boards (scripts/pcb-fab-compare.mjs).
 */
import { boardBox, boardHoles, boardLayers, layerPlot, type Hole, type PlotItem } from './layout/plot.js';
import { buildBoardView, type BoardView } from './layout/board.js';
import type { Pt, Shape } from './layout/geometry.js';
import type { SExpr } from './sexpr.js';

export interface FabOptions {
  /** The project's name, as its files are called. */
  name: string;
  /** When (ISO); passed in so the same board gives the same files. */
  date: string;
  /** The version written as the program's. */
  version?: string;
}

const MADE_BY = 'Omorfo Tech Labs,Tariro Studio';
const nm = (v: number) => String(Math.round(v * 1e6) + 0);
const mm = (v: number) => (Math.round(v * 1e6) / 1e6 + 0).toFixed(6);
/** Text inside an attribute: no * or %, commas are separators, everything else in \uXXXX. */
const field = (s: string) => [...s].map((c) => (/[%*,\\]/.test(c) || c.charCodeAt(0) < 32 || c.charCodeAt(0) > 126 ? `\\u${(c.codePointAt(0)! & 0xffff).toString(16).padStart(4, '0').toUpperCase()}` : c)).join('');

/** A file name for a layer: "F.Cu" → "F_Cu". */
export const layerFile = (base: string, layer: string) => `${base}-${({ 'F.SilkS': 'F_Silkscreen', 'B.SilkS': 'B_Silkscreen' } as Record<string, string>)[layer] ?? layer.replace(/[.\s/\\]/g, '_')}.gbr`;

function fileFunction(view: BoardView, layer: string): string {
  const i = view.copper.indexOf(layer);
  if (i >= 0) return `Copper,L${i + 1},${i === 0 ? 'Top' : i === view.copper.length - 1 ? 'Bot' : 'Inr'}`;
  const side = layer.startsWith('F.') ? 'Top' : 'Bot';
  if (layer.endsWith('.Mask')) return `Soldermask,${side}`;
  if (layer.endsWith('.Paste')) return `Paste,${side}`;
  if (layer.endsWith('.SilkS')) return `Legend,${side}`;
  return 'Profile,NP';
}

class Writer {
  private readonly apertures = new Map<string, number>();
  private readonly defs: string[] = [];
  private readonly macros = new Map<string, string>();
  private readonly body: string[] = [];
  private current = -1;
  private net: string | null = null;
  private object = '';

  private aperture(spec: string, use: string): number {
    const key = `${spec}|${use}`;
    let n = this.apertures.get(key);
    if (n === undefined) {
      n = 10 + this.apertures.size;
      this.apertures.set(key, n);
      if (use) this.defs.push(`%TA.AperFunction,${use}*%`);
      this.defs.push(`%ADD${n}${spec}*%`);
      if (use) this.defs.push('%TD*%');
    }
    return n;
  }
  private pick(n: number) {
    if (n !== this.current) this.body.push(`D${n}*`);
    this.current = n;
  }
  private xy(p: Pt, d: string) {
    this.body.push(`X${nm(p.x)}Y${nm(-p.y)}${d}*`);
  }
  /** The net and pad the next objects belong to (X2). */
  about(net: string | undefined, pad?: { ref: string; number: string }) {
    const object = pad ? `${field(pad.ref)},${field(pad.number)}` : '';
    const n = net ?? null;
    if (n === this.net && object === this.object) return;
    if (this.net !== null || this.object) this.body.push('%TD*%');
    if (pad) this.body.push(`%TO.P,${object}*%`);
    if (n !== null) this.body.push(`%TO.N,${field(n)}*%`);
    this.net = n;
    this.object = object;
  }
  path(pts: Pt[], width: number, use: string) {
    this.pick(this.aperture(`C,${mm(width)}`, use));
    this.xy(pts[0]!, 'D02');
    if (pts.length === 1) return this.xy(pts[0]!, 'D01');
    this.body.push('G01*');
    for (const p of pts.slice(1)) this.xy(p, 'D01');
  }
  area(pts: Pt[]) {
    this.body.push('G36*');
    this.xy(pts[0]!, 'D02');
    this.body.push('G01*');
    for (const p of pts.slice(1)) this.xy(p, 'D01');
    this.xy(pts[0]!, 'D01');
    this.body.push('G37*');
  }
  /** One flash for a pad, whatever its shape. */
  flash(shapes: Shape[], use: string) {
    const one = shapes.length === 1 ? shapes[0]! : null;
    let at: Pt = { x: 0, y: 0 };
    let spec = '';
    if (one?.k === 'seg') {
      at = { x: (one.a.x + one.b.x) / 2, y: (one.a.y + one.b.y) / 2 };
      const [dx, dy] = [Math.abs(one.a.x - one.b.x), Math.abs(one.a.y - one.b.y)];
      if (dx < 1e-6 && dy < 1e-6) spec = `C,${mm(2 * one.r)}`;
      else if (dx < 1e-6 || dy < 1e-6) spec = `O,${mm(dx + 2 * one.r)}X${mm(dy + 2 * one.r)}`;
    } else if (one) {
      const xs = one.pts.map((p) => p.x);
      const ys = one.pts.map((p) => p.y);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      at = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
      const square = one.pts.length === 4 && one.pts.every((p) => (Math.abs(p.x - x0) < 1e-6 || Math.abs(p.x - x1) < 1e-6) && (Math.abs(p.y - y0) < 1e-6 || Math.abs(p.y - y1) < 1e-6));
      if (square && one.r === 0) spec = `R,${mm(x1 - x0)}X${mm(y1 - y0)}`;
    } else if (shapes[0]) {
      const s = shapes[0];
      at = s.k === 'seg' ? s.a : s.pts[0]!;
    }
    if (!spec) spec = this.macro(shapes, at);
    this.pick(this.aperture(spec, use));
    this.xy(at, 'D03');
  }
  /** Any other shape as an aperture macro about its middle. */
  private macro(shapes: Shape[], at: Pt): string {
    const p = (q: Pt) => `${mm(q.x - at.x)},${mm(at.y - q.y)}`;
    const line = (a: Pt, b: Pt, r: number) => (Math.hypot(a.x - b.x, a.y - b.y) < 1e-6 ? '' : `20,1,${mm(2 * r)},${p(a)},${p(b)},0*`);
    const dot = (a: Pt, r: number) => `1,1,${mm(2 * r)},${p(a)}*`;
    const parts: string[] = [];
    for (const s of shapes) {
      if (s.k === 'seg') parts.push(line(s.a, s.b, s.r), dot(s.a, s.r), dot(s.b, s.r));
      else {
        parts.push(`4,1,${s.pts.length},${[...s.pts, s.pts[0]!].map(p).join(',')},0*`);
        if (s.r > 0) s.pts.forEach((a, i) => parts.push(line(a, s.pts[(i + 1) % s.pts.length]!, s.r), dot(a, s.r)));
      }
    }
    const text = parts.filter(Boolean).join('\n');
    let name = this.macros.get(text);
    if (!name) {
      name = `Pad${this.macros.size + 1}`;
      this.macros.set(text, name);
      this.defs.push(`%AM${name}*\n${text}%`);
    }
    return name;
  }
  text(header: string[]): string {
    this.about(undefined);
    return `${[...header, '%FSLAX46Y46*%', '%MOMM*%', '%LPD*%', 'G01*', ...this.defs, ...this.body, 'M02*'].join('\n')}\n`;
  }
}

/** One layer's Gerber file. */
export function layerGerber(view: BoardView, layer: string, items: PlotItem[], o: FabOptions): string {
  const w = new Writer();
  const copper = layer.endsWith('.Cu');
  const outer = layer === 'F.Cu' || layer === 'B.Cu';
  for (const it of items) {
    if (it.k === 'pad') {
      if (copper) w.about(it.net, it.use === 'via' ? undefined : { ref: it.ref ?? '', number: it.pad ?? '' });
      w.flash(it.shapes, copper ? (it.use === 'via' ? 'ViaPad' : it.use === 'tht' ? 'ComponentPad' : outer ? 'SMDPad,CuDef' : 'ComponentPad') : '');
    } else {
      if (copper) w.about(it.net ?? '');
      if (it.k === 'area') w.area(it.pts);
      else w.path(it.pts, it.width, it.use === 'profile' ? 'Profile' : it.use === 'track' ? 'Conductor' : copper ? 'NonConductor' : '');
    }
  }
  return w.text([
    `%TF.GenerationSoftware,${MADE_BY},${field(o.version ?? '1')}*%`,
    `%TF.CreationDate,${o.date}*%`,
    `%TF.SameCoordinates,Original*%`,
    `%TF.FileFunction,${fileFunction(view, layer)}*%`,
    ...(layer === 'Edge.Cuts' ? [] : [`%TF.FilePolarity,${layer.endsWith('.Mask') ? 'Negative' : 'Positive'}*%`]),
  ]);
}

/** One Excellon file for holes that go through the same layers and are plated alike. */
export function excellon(holes: Hole[], view: BoardView, o: FabOptions): string {
  const plated = holes[0]?.plated ?? true;
  const span = holes[0]?.span ?? [view.copper[0]!, view.copper[view.copper.length - 1]!];
  const [from, to] = span.map((l) => view.copper.indexOf(l) + 1);
  const through = from === 1 && to === view.copper.length;
  const n = (v: number) => String(Math.round(v * 1e4) / 1e4 + 0).replace(/^(-?\d+)$/, '$1.0');
  const at = (p: Pt) => `X${n(p.x)}Y${n(-p.y)}`;
  const sizes = [...new Set(holes.map((h) => `${h.d.toFixed(4)}|${h.via ? 'v' : 'c'}`))].sort((a, b) => parseFloat(a) - parseFloat(b));
  const lines = [
    'M48',
    `; DRILL file made by Tariro Studio, date ${o.date}`,
    '; FORMAT={-:-/ absolute / metric / decimal}',
    `; #@! TF.CreationDate,${o.date}`,
    `; #@! TF.GenerationSoftware,${MADE_BY},${field(o.version ?? '1')}`,
    `; #@! TF.FileFunction,${plated ? 'Plated' : 'NonPlated'},${from},${to},${plated ? (through ? 'PTH' : from === 1 || to === view.copper.length ? 'Blind' : 'Buried') : 'NPTH'}`,
    'FMAT,2',
    'METRIC',
  ];
  sizes.forEach((s, i) => lines.push(`; #@! TA.AperFunction,${plated ? `Plated,PTH,${s.endsWith('v') ? 'ViaDrill' : 'ComponentDrill'}` : 'NonPlated,NPTH,ComponentDrill'}`, `T${i + 1}C${parseFloat(s).toFixed(3)}`));
  lines.push('%', 'G90', 'G05');
  sizes.forEach((s, i) => {
    lines.push(`T${i + 1}`);
    for (const h of holes) {
      if (`${h.d.toFixed(4)}|${h.via ? 'v' : 'c'}` !== s) continue;
      const slot = Math.hypot(h.a.x - h.b.x, h.a.y - h.b.y) > 1e-4;
      lines.push(slot ? `${at(h.a)}G85${at(h.b)}` : at(h.at));
      if (slot) lines.push('G05');
    }
  });
  lines.push('M30');
  return `${lines.join('\n')}\n`;
}

/** Drill files by name: plated and not, and one for each pair of layers blind and buried vias join. */
export function drillFiles(view: BoardView, o: FabOptions): Record<string, string> {
  const groups = new Map<string, Hole[]>();
  const ends = `${view.copper[0]}|${view.copper[view.copper.length - 1]}`;
  for (const h of boardHoles(view)) {
    const span = h.span.join('|');
    const key = !h.plated ? 'NPTH' : span === ends ? 'PTH' : `PTH-${h.span.map((l) => l.replace('.', '_')).join('-')}`;
    groups.set(key, [...(groups.get(key) ?? []), h]);
  }
  return Object.fromEntries([...groups].sort(([a], [b]) => a.localeCompare(b)).map(([k, holes]) => [`${o.name}-${k}.drl`, excellon(holes, view, o)]));
}

function jobFile(view: BoardView, files: string[], o: FabOptions): string {
  const b = boardBox(view);
  const r = (n: number) => Math.round(n * 1000) / 1000;
  const layers = boardLayers(view);
  return `${JSON.stringify(
    {
      Header: { GenerationSoftware: { Vendor: 'Omorfo Tech Labs', Application: 'Tariro Studio', Version: o.version ?? '1' }, CreationDate: o.date },
      GeneralSpecs: { ProjectId: { Name: o.name, GUID: '', Revision: 'rev?' }, Size: { X: r(b.x1 - b.x0), Y: r(b.y1 - b.y0) }, LayerNumber: view.copper.length, BoardThickness: view.thickness },
      FilesAttributes: layers.filter((l) => files.includes(layerFile(o.name, l))).map((l) => ({ Path: layerFile(o.name, l), FileFunction: fileFunction(view, l).replace('Legend', 'Legend').replace('Soldermask', 'SolderMask').replace('Paste', 'SolderPaste').replace(',NP', ''), FilePolarity: l.endsWith('.Mask') ? 'Negative' : 'Positive' })),
    },
    null,
    2,
  )}\n`;
}

/** Everything a manufacturer needs for the bare board, by file name. */
export function fabricationFiles(root: SExpr[], o: FabOptions, view: BoardView = buildBoardView(root)): Record<string, string> {
  const out: Record<string, string> = {};
  for (const layer of boardLayers(view)) {
    const items = layerPlot(view, root, layer);
    out[layerFile(o.name, layer)] = layerGerber(view, layer, items, o);
  }
  Object.assign(out, drillFiles(view, o));
  out[`${o.name}-job.gbrjob`] = jobFile(view, Object.keys(out), o);
  return out;
}
