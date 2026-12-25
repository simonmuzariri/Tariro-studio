/**
 * Drawing the board in the board editor (a 2D canvas, millimetres scaled by the camera), and
 * finding what is under the pointer. Layers are drawn back to front with the active copper layer on
 * top, each in its own colour; a highlighted net dims everything else.
 */
import { pcbLayout as B } from '@tariro-studio/core';
import type { TopPicture } from './partPictures';

type Pt = B.Pt;
export interface Cam {
  x: number;
  y: number;
  /** Pixels per millimetre. */
  s: number;
}

export const DEFAULT_COLOURS: Record<string, string> = {
  'F.Cu': '#d24a43',
  'B.Cu': '#4f86d6',
  'In1.Cu': '#c9b33b',
  'In2.Cu': '#b65bc4',
  'In3.Cu': '#4fb08a',
  'In4.Cu': '#d48a3c',
  'In5.Cu': '#7b8fd6',
  'In6.Cu': '#c46b8f',
  'F.SilkS': '#f1edd8',
  'B.SilkS': '#d9b7c9',
  'F.Mask': '#8a5ab0',
  'B.Mask': '#3fa39a',
  'F.Paste': '#b0b0b0',
  'B.Paste': '#8fa6b8',
  'F.CrtYd': '#e85bd0',
  'B.CrtYd': '#36b3d9',
  'F.Fab': '#a8a39a',
  'B.Fab': '#6f7f9a',
  'Edge.Cuts': '#e8e4c9',
  'Dwgs.User': '#c8c8c8',
  'Cmts.User': '#7a9fd6',
  Margin: '#d6c33a',
  pads: '#d4a93c',
  vias: '#c6c9cf',
  ratsnest: '#f2f2f2',
  background: '#101317',
  board: '#18211b',
};
export const layerColour = (l: string, colours: Record<string, string>) => colours[l] ?? DEFAULT_COLOURS[l] ?? '#9aa3ad';

export type Overlay =
  | { kind: 'track'; pts: Pt[]; width: number; layer: string; bad?: boolean; arcs?: Map<number, Pt> }
  | { kind: 'path'; pts: Pt[]; closed?: boolean; colour: string; dashed?: boolean; fill?: string; width?: number }
  | { kind: 'via'; at: Pt; size: number; drill: number; bad?: boolean }
  | { kind: 'measure'; a: Pt; b: Pt }
  | { kind: 'box'; a: Pt; b: Pt; crossing: boolean }
  | { kind: 'conflict'; shapes: B.Shape[] }
  /** A part in hand, laid out about its own origin. */
  | { kind: 'part'; at: Pt; fp: B.BrdFootprint }
  | { kind: 'cursor'; at: Pt };

export interface DrawState {
  view: B.BoardView;
  conn: B.Connectivity;
  cam: Cam;
  dpr: number;
  w: number;
  h: number;
  active: string;
  hidden: Set<string>;
  colours: Record<string, string>;
  selection: Set<string>;
  hover: string | null;
  highlightNet: string | null;
  /** The selection being dragged, drawn moved by this much. */
  offset: Pt | null;
  ratsnest: boolean;
  markers: Array<{ at: Pt; severity: 'error' | 'warning' }>;
  focus: Pt | null;
  overlays: Overlay[];
  grid: number;
  showGrid: boolean;
  /** The board as it will look (solder mask, gold pads, the parts on it), not its layers. */
  real: boolean;
  /** The picture of a part from above; null draws the board bare. */
  bodies: ((f: B.BrdFootprint) => TopPicture | null | undefined) | null;
}

/** The colours of a finished board. */
const REAL = { mask: '#12613c', track: '#2a8a58', pour: '#1b7347', under: '#0a3f27', underPour: '#0f5735', gold: '#dcb556', goldEdge: '#a98634', hole: '#0c1210', silk: '#f4f4ee', edge: '#cdb878', via: '#3d9c6b', net: '#ffd84d' };

const alphaHex = (a: number) =>
  Math.round(Math.max(0, Math.min(1, a)) * 255)
    .toString(16)
    .padStart(2, '0');

function shapePath(ctx: CanvasRenderingContext2D, s: B.Shape) {
  ctx.beginPath();
  if (s.k === 'seg') {
    ctx.moveTo(s.a.x, s.a.y);
    ctx.lineTo(s.b.x, s.b.y);
  } else {
    s.pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
  }
}
/** Fill a copper shape: a capsule as a round-capped line, a rounded polygon as a fill plus a stroke. */
export function fillShape(ctx: CanvasRenderingContext2D, s: B.Shape, colour: string) {
  shapePath(ctx, s);
  if (s.k === 'seg') {
    ctx.strokeStyle = colour;
    ctx.lineWidth = Math.max(2 * s.r, 1e-3);
    ctx.lineCap = 'round';
    if (B.dist(s.a, s.b) < 1e-9) {
      ctx.beginPath();
      ctx.arc(s.a.x, s.a.y, s.r, 0, Math.PI * 2);
      ctx.fillStyle = colour;
      ctx.fill();
      return;
    }
    ctx.stroke();
  } else {
    ctx.fillStyle = colour;
    ctx.fill();
    if (s.r > 0) {
      ctx.strokeStyle = colour;
      ctx.lineWidth = 2 * s.r;
      ctx.lineJoin = 'round';
      ctx.stroke();
    }
  }
}
function polyline(ctx: CanvasRenderingContext2D, pts: Pt[], closed = false) {
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  if (closed) ctx.closePath();
}

const isSel = (st: DrawState, id: string) => st.selection.has(id);
const shifted = (st: DrawState, id: string | undefined) => (id && st.offset && st.selection.has(id) ? st.offset : null);

export function drawBoard(ctx: CanvasRenderingContext2D, st: DrawState) {
  const { view, cam, dpr } = st;
  const px = 1 / cam.s;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = layerColour('background', st.colours);
  ctx.fillRect(0, 0, st.w, st.h);
  ctx.setTransform(dpr * cam.s, 0, 0, dpr * cam.s, dpr * cam.x, dpr * cam.y);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const dim = (net: string) => (st.highlightNet && B.realNet(net) !== st.highlightNet ? 0.22 : 1);
  const vis = (l: string) => !st.hidden.has(l);

  // Board area.
  const outer = view.outline.loops[0];
  if (outer) {
    polyline(ctx, outer, true);
    for (const c of view.outline.loops.slice(1)) {
      ctx.moveTo(c[0]!.x, c[0]!.y);
      c.forEach((p) => ctx.lineTo(p.x, p.y));
      ctx.closePath();
    }
    ctx.fillStyle = st.real ? REAL.mask : layerColour('board', st.colours);
    if (st.real) {
      // It lies on the table.
      ctx.shadowColor = '#000000b0';
      ctx.shadowBlur = 22 * dpr;
      ctx.shadowOffsetY = 6 * dpr;
    }
    ctx.fill('evenodd');
    ctx.shadowColor = 'transparent';
  }

  // Grid dots when they are far enough apart.
  if (st.showGrid) {
    let g = st.grid;
    while (g * cam.s < 8) g *= 5;
    const x0 = Math.floor(-cam.x / cam.s / g) * g;
    const y0 = Math.floor(-cam.y / cam.s / g) * g;
    const x1 = (st.w - cam.x) / cam.s;
    const y1 = (st.h - cam.y) / cam.s;
    ctx.fillStyle = st.real ? '#ffffff1c' : '#ffffff2e';
    const r = 0.9 * px;
    for (let x = x0; x <= x1; x += g) for (let y = y0; y <= y1; y += g) ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
  }

  const graphicsOn = (layer: string) => [...view.graphics.filter((g) => g.layer === layer), ...view.footprints.flatMap((f) => f.graphics.filter((g) => g.layer === layer))];
  const drawGraphic = (g: B.BrdGraphic, colour: string) => {
    const off = shifted(st, g.fp ?? g.uuid);
    if (off) {
      ctx.save();
      ctx.translate(off.x, off.y);
    }
    const sel = isSel(st, g.uuid) || (g.fp ? isSel(st, g.fp) : false);
    const c = sel ? '#ffffff' : st.hover === g.uuid ? '#fff8c8' : colour;
    if (g.kind === 'text' && g.text) {
      ctx.save();
      const p = g.pts[0]!;
      ctx.translate(p.x, p.y);
      let a = g.angle ?? 0;
      if (a > 90 || a <= -90) a = B.normDeg(a + 180);
      ctx.rotate((-a * Math.PI) / 180);
      if (g.mirror) ctx.scale(-1, 1);
      const size = g.textSize ?? 1;
      ctx.font = `600 ${size * 1.25}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = c;
      ctx.fillText(g.text, 0, 0);
      ctx.restore();
    } else if (g.kind === 'dimension' && g.pts.length >= 2) {
      const [a, b] = g.pts as [Pt, Pt];
      ctx.strokeStyle = c;
      ctx.lineWidth = Math.max(g.width, px);
      polyline(ctx, [a, b]);
      ctx.stroke();
      const len = B.dist(a, b);
      const u = len ? { x: (b.x - a.x) / len, y: (b.y - a.y) / len } : { x: 1, y: 0 };
      for (const [p, d] of [
        [a, 1],
        [b, -1],
      ] as Array<[Pt, number]>) {
        polyline(ctx, [{ x: p.x + d * (u.x * 1.2 - u.y * 0.4), y: p.y + d * (u.y * 1.2 + u.x * 0.4) }, p, { x: p.x + d * (u.x * 1.2 + u.y * 0.4), y: p.y + d * (u.y * 1.2 - u.x * 0.4) }]);
        ctx.stroke();
      }
      ctx.save();
      ctx.translate((a.x + b.x) / 2 + u.y * 1.2, (a.y + b.y) / 2 - u.x * 1.2);
      let ang = Math.atan2(u.y, u.x);
      if (ang > Math.PI / 2 || ang <= -Math.PI / 2) ang += Math.PI;
      ctx.rotate(ang);
      ctx.font = `600 1.2px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillStyle = c;
      ctx.fillText(g.text ?? `${len.toFixed(2)} mm`, 0, 0);
      ctx.restore();
    } else if (g.pts.length) {
      polyline(ctx, g.pts, g.closed);
      if (g.filled) {
        ctx.fillStyle = c;
        ctx.fill();
      }
      ctx.strokeStyle = c;
      ctx.lineWidth = Math.max(g.width, px);
      ctx.stroke();
    }
    if (off) ctx.restore();
  };

  if (st.real) drawReal(ctx, st, graphicsOn, drawGraphic);
  else {
  // Back to front: back drawings, back copper, inner copper, front copper (the active layer last), front drawings.
  const copperOrder = [...view.copper].reverse().filter((l) => l !== st.active);
  if (view.copper.includes(st.active)) copperOrder.push(st.active);
  for (const l of ['B.Fab', 'B.CrtYd', 'B.SilkS']) if (vis(l)) graphicsOn(l).forEach((g) => drawGraphic(g, layerColour(l, st.colours) + (st.active.startsWith('F') ? '99' : 'ff')));

  for (const layer of copperOrder) {
    if (!vis(layer)) continue;
    const base = layerColour(layer, st.colours);
    const activeA = layer === st.active ? 1 : 0.55;
    // Zones: the fill, and the outline dashed.
    for (const z of view.zones) {
      if (!z.layers.includes(layer)) continue;
      const a = dim(z.net) * activeA;
      const sel = isSel(st, z.uuid);
      if (!z.keepout)
        for (const f of z.filled) {
          if (f.layer !== layer) continue;
          polyline(ctx, f.pts, true);
          ctx.fillStyle = base + alphaHex(0.42 * a);
          ctx.fill();
        }
      const off = shifted(st, z.uuid);
      const pts = off ? z.outline.map((p) => B.add(p, off)) : z.outline;
      polyline(ctx, pts, true);
      ctx.setLineDash([4 * px, 3 * px]);
      ctx.strokeStyle = sel ? '#ffffff' : z.keepout ? '#ff7a7a' : base + alphaHex(0.9 * a);
      ctx.lineWidth = (sel ? 2 : 1.2) * px;
      ctx.stroke();
      ctx.setLineDash([]);
      if (z.keepout) {
        ctx.save();
        polyline(ctx, pts, true);
        ctx.clip();
        ctx.strokeStyle = '#ff7a7a55';
        ctx.lineWidth = px;
        const b = pts.reduce((bb, p) => B.growBox(bb, p), B.emptyBox());
        for (let x = b.x0 - (b.y1 - b.y0); x < b.x1; x += 1) {
          ctx.beginPath();
          ctx.moveTo(x, b.y1);
          ctx.lineTo(x + (b.y1 - b.y0), b.y0);
          ctx.stroke();
        }
        ctx.restore();
      }
    }
    // Drawings in copper.
    for (const g of [...view.graphics, ...view.footprints.flatMap((f) => f.graphics)]) if (g.layer === layer && g.kind !== 'text') drawGraphic(g, base + alphaHex(dim(g.net ?? '') * activeA));
    // Tracks.
    for (const t of view.tracks) {
      if (t.layer !== layer) continue;
      const off = shifted(st, t.uuid);
      const pts = off ? t.pts.map((p) => B.add(p, off)) : t.pts;
      polyline(ctx, pts);
      const sel = isSel(st, t.uuid);
      ctx.strokeStyle = sel ? '#ffffff' : st.hover === t.uuid ? '#ffe9a8' : base + alphaHex(dim(t.net) * activeA);
      ctx.lineWidth = t.width;
      ctx.stroke();
      if (sel) {
        polyline(ctx, pts);
        ctx.strokeStyle = base;
        ctx.lineWidth = Math.max(t.width - 4 * px, t.width * 0.5);
        ctx.stroke();
      }
    }
    // SMD pads on this layer.
    for (const f of view.footprints) {
      const off = shifted(st, f.uuid);
      if (off) {
        ctx.save();
        ctx.translate(off.x, off.y);
      }
      for (const p of f.pads) {
        if (p.kind === 'thru_hole' || p.kind === 'np_thru_hole' || !p.layers.includes(layer)) continue;
        const c = isSel(st, f.uuid) ? '#ffffff' : base;
        const a = dim(p.net) * (layer === st.active ? 1 : 0.7);
        fillShape(ctx, p.copper, c + alphaHex(a));
        p.extra?.forEach((s) => fillShape(ctx, s, c + alphaHex(a)));
      }
      if (off) ctx.restore();
    }
  }

  // Through-hole pads and vias above all copper.
  for (const f of view.footprints) {
    const off = shifted(st, f.uuid);
    if (off) {
      ctx.save();
      ctx.translate(off.x, off.y);
    }
    for (const p of f.pads) {
      if (p.kind !== 'thru_hole' && p.kind !== 'np_thru_hole') continue;
      const a = dim(p.net);
      if (p.kind === 'thru_hole' && p.layers.some(vis)) {
        fillShape(ctx, p.copper, (isSel(st, f.uuid) ? '#ffffff' : layerColour('pads', st.colours)) + alphaHex(a));
        p.extra?.forEach((s) => fillShape(ctx, s, layerColour('pads', st.colours) + alphaHex(a)));
      }
      if (p.drill) {
        ctx.fillStyle = '#0b0d10';
        if (p.drill.w === p.drill.h) {
          ctx.beginPath();
          ctx.arc(p.at.x, p.at.y, p.drill.w / 2, 0, Math.PI * 2);
          ctx.fill();
        } else fillShape(ctx, B.padShape(p.at, p.angle, 'oval', p.drill.w, p.drill.h), '#0b0d10');
        if (p.kind === 'np_thru_hole') {
          ctx.strokeStyle = '#c8c8c8';
          ctx.lineWidth = px;
          ctx.beginPath();
          ctx.arc(p.at.x, p.at.y, Math.max(p.drill.w, p.drill.h) / 2, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }
    if (off) ctx.restore();
  }
  for (const v of view.vias) {
    if (!v.layers.some(vis)) continue;
    const off = shifted(st, v.uuid);
    const at = off ? B.add(v.at, off) : v.at;
    ctx.beginPath();
    ctx.arc(at.x, at.y, v.size / 2, 0, Math.PI * 2);
    ctx.fillStyle = (isSel(st, v.uuid) ? '#ffffff' : st.hover === v.uuid ? '#fff2c0' : layerColour('vias', st.colours)) + alphaHex(dim(v.net));
    ctx.fill();
    if (v.type !== 'through') {
      ctx.strokeStyle = layerColour(v.span[1], st.colours);
      ctx.lineWidth = v.size * 0.18;
      ctx.beginPath();
      ctx.arc(at.x, at.y, v.size * 0.4, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(at.x, at.y, v.drill / 2, 0, Math.PI * 2);
    ctx.fillStyle = '#0b0d10';
    ctx.fill();
  }

  for (const l of ['F.SilkS', 'F.CrtYd', 'F.Fab', 'Dwgs.User', 'Cmts.User', 'Edge.Cuts']) if (vis(l)) graphicsOn(l).forEach((g) => drawGraphic(g, layerColour(l, st.colours) + (l === 'F.SilkS' && st.active === 'B.Cu' ? '88' : 'ff')));
  // Other user layers (User.1…).
  const known = new Set(['B.Fab', 'B.CrtYd', 'B.SilkS', 'F.SilkS', 'F.CrtYd', 'F.Fab', 'Dwgs.User', 'Cmts.User', 'Edge.Cuts', 'F.Mask', 'B.Mask', 'F.Paste', 'B.Paste']);
  for (const l of view.layers) if (!l.name.endsWith('.Cu') && !known.has(l.name) && vis(l.name)) graphicsOn(l.name).forEach((g) => drawGraphic(g, layerColour(l.name, st.colours)));

  // Pad numbers and net names when zoomed in.
  if (cam.s > 9) {
    ctx.fillStyle = '#ffffffd0';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const f of view.footprints) {
      const off = shifted(st, f.uuid);
      for (const p of f.pads) {
        const size = Math.min(p.size[0], p.size[1]);
        if (size * cam.s < 14) continue;
        const at = off ? B.add(p.at, off) : p.at;
        ctx.font = `600 ${Math.min(size * 0.45, 1.2)}px system-ui, sans-serif`;
        ctx.fillText(p.number, at.x, at.y - (p.net && size * cam.s > 26 ? size * 0.18 : 0));
        if (p.net && size * cam.s > 26) {
          ctx.font = `500 ${Math.min(size * 0.22, 0.6)}px system-ui, sans-serif`;
          ctx.fillText(p.net.replace(/^\//, '').slice(0, 12), at.x, at.y + size * 0.22);
        }
      }
    }
  }

  }

  // Selected footprints: their box.
  for (const f of view.footprints) {
    if (!isSel(st, f.uuid) && st.hover !== f.uuid) continue;
    const off = shifted(st, f.uuid) ?? { x: 0, y: 0 };
    const pts = f.courtyard ?? [
      { x: f.box.x0, y: f.box.y0 },
      { x: f.box.x1, y: f.box.y0 },
      { x: f.box.x1, y: f.box.y1 },
      { x: f.box.x0, y: f.box.y1 },
    ];
    polyline(
      ctx,
      pts.map((p) => B.add(p, off)),
      true,
    );
    ctx.strokeStyle = isSel(st, f.uuid) ? '#ffffff' : '#ffffff80';
    ctx.lineWidth = (isSel(st, f.uuid) ? 1.6 : 1) * px;
    ctx.setLineDash(isSel(st, f.uuid) ? [] : [3 * px, 3 * px]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // The ratsnest.
  if (st.ratsnest) {
    ctx.strokeStyle = layerColour('ratsnest', st.colours) + 'c0';
    ctx.lineWidth = 1 * px;
    for (const l of st.conn.ratsnest) {
      if (st.highlightNet && l.net !== st.highlightNet) continue;
      ctx.beginPath();
      ctx.moveTo(l.a.x, l.a.y);
      ctx.lineTo(l.b.x, l.b.y);
      ctx.stroke();
    }
  }

  // Check markers.
  for (const m of st.markers) {
    const r = 7 * px;
    ctx.beginPath();
    ctx.moveTo(m.at.x, m.at.y - r);
    ctx.lineTo(m.at.x + r * 0.87, m.at.y + r * 0.5);
    ctx.lineTo(m.at.x - r * 0.87, m.at.y + r * 0.5);
    ctx.closePath();
    ctx.fillStyle = m.severity === 'error' ? '#e5484dd8' : '#f5a524d0';
    ctx.fill();
    ctx.strokeStyle = '#00000099';
    ctx.lineWidth = px;
    ctx.stroke();
  }
  if (st.focus) {
    ctx.beginPath();
    ctx.arc(st.focus.x, st.focus.y, 14 * px, 0, Math.PI * 2);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2 * px;
    ctx.stroke();
  }

  // Tool previews.
  for (const o of st.overlays) {
    if (o.kind === 'part') {
      ctx.save();
      ctx.translate(o.at.x, o.at.y);
      ctx.globalAlpha = 0.85;
      const pic = st.bodies?.(o.fp);
      for (const p of o.fp.pads) {
        fillShape(ctx, p.copper, REAL.gold);
        if (p.drill) fillShape(ctx, B.padShape(p.at, p.angle, 'oval', p.drill.w, p.drill.h), REAL.hole);
      }
      if (pic && st.real) ctx.drawImage(pic.image, pic.box.x0, pic.box.y0, pic.box.x1 - pic.box.x0, pic.box.y1 - pic.box.y0);
      const b = o.fp.box;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = px;
      ctx.setLineDash([4 * px, 3 * px]);
      ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
      ctx.setLineDash([]);
      ctx.restore();
    } else if (o.kind === 'track') {
      polyline(ctx, o.pts);
      ctx.strokeStyle = (o.bad ? '#ff4d4d' : layerColour(o.layer, st.colours)) + 'd8';
      ctx.lineWidth = o.width;
      ctx.stroke();
      polyline(ctx, o.pts);
      ctx.strokeStyle = '#ffffffb0';
      ctx.lineWidth = px;
      ctx.stroke();
    } else if (o.kind === 'path') {
      polyline(ctx, o.pts, o.closed);
      if (o.fill) {
        ctx.fillStyle = o.fill;
        ctx.fill();
      }
      ctx.strokeStyle = o.colour;
      ctx.lineWidth = Math.max(o.width ?? 0, 1.5 * px);
      ctx.setLineDash(o.dashed ? [5 * px, 4 * px] : []);
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (o.kind === 'via') {
      ctx.beginPath();
      ctx.arc(o.at.x, o.at.y, o.size / 2, 0, Math.PI * 2);
      ctx.fillStyle = o.bad ? '#ff4d4dc0' : '#d8dbe0c0';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(o.at.x, o.at.y, o.drill / 2, 0, Math.PI * 2);
      ctx.fillStyle = '#0b0d10';
      ctx.fill();
    } else if (o.kind === 'measure') {
      ctx.strokeStyle = '#ffd34d';
      ctx.lineWidth = 1.5 * px;
      polyline(ctx, [o.a, o.b]);
      ctx.stroke();
      ctx.setLineDash([3 * px, 3 * px]);
      polyline(ctx, [o.a, { x: o.b.x, y: o.a.y }, o.b]);
      ctx.strokeStyle = '#ffd34d70';
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (o.kind === 'box') {
      const x = Math.min(o.a.x, o.b.x);
      const y = Math.min(o.a.y, o.b.y);
      ctx.fillStyle = o.crossing ? '#4cc47a18' : '#6a9cff18';
      ctx.fillRect(x, y, Math.abs(o.b.x - o.a.x), Math.abs(o.b.y - o.a.y));
      ctx.strokeStyle = o.crossing ? '#4cc47a' : '#6a9cff';
      ctx.lineWidth = px;
      ctx.setLineDash(o.crossing ? [5 * px, 3 * px] : []);
      ctx.strokeRect(x, y, Math.abs(o.b.x - o.a.x), Math.abs(o.b.y - o.a.y));
      ctx.setLineDash([]);
    } else if (o.kind === 'conflict') {
      for (const s of o.shapes) {
        shapePath(ctx, s);
        ctx.strokeStyle = '#ff4d4d';
        ctx.lineWidth = s.k === 'seg' ? 2 * s.r + 3 * px : 3 * px;
        ctx.globalAlpha = 0.6;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    } else if (o.kind === 'cursor') {
      ctx.strokeStyle = '#ffffffa0';
      ctx.lineWidth = px;
      const r = 6 * px;
      polyline(ctx, [
        { x: o.at.x - r, y: o.at.y },
        { x: o.at.x + r, y: o.at.y },
      ]);
      ctx.stroke();
      polyline(ctx, [
        { x: o.at.x, y: o.at.y - r },
        { x: o.at.x, y: o.at.y + r },
      ]);
      ctx.stroke();
    }
  }
}

/** The finished board from above: copper under green mask, gold pads, white print, and the parts standing on it. */
function drawReal(ctx: CanvasRenderingContext2D, st: DrawState, graphicsOn: (layer: string) => B.BrdGraphic[], drawGraphic: (g: B.BrdGraphic, colour: string) => void) {
  const { view } = st;
  const px = 1 / st.cam.s;
  const lit = (net: string) => !!st.highlightNet && B.realNet(net) === st.highlightNet;
  const moved = (id: string, draw: () => void) => {
    const off = shifted(st, id);
    if (!off) return draw();
    ctx.save();
    ctx.translate(off.x, off.y);
    draw();
    ctx.restore();
  };
  const vis = (l: string) => !st.hidden.has(l);
  const back = view.copper[view.copper.length - 1];
  for (const layer of [back, 'F.Cu']) {
    if (!layer || !vis(layer)) continue;
    const front = layer === 'F.Cu';
    for (const z of view.zones)
      for (const f of z.filled) {
        if (f.layer !== layer) continue;
        polyline(ctx, f.pts, true);
        ctx.fillStyle = front ? REAL.pour : REAL.underPour;
        ctx.fill();
      }
    for (const t of view.tracks) {
      if (t.layer !== layer) continue;
      moved(t.uuid, () => {
        polyline(ctx, t.pts);
        ctx.strokeStyle = isSel(st, t.uuid) ? '#ffffff' : lit(t.net) ? REAL.net : st.hover === t.uuid ? '#8fd6ae' : front ? REAL.track : REAL.under;
        ctx.lineWidth = t.width;
        ctx.stroke();
      });
    }
  }
  // The outlines of zones, so they can still be found and chosen.
  for (const z of view.zones)
    moved(z.uuid, () => {
      polyline(ctx, z.outline, true);
      ctx.strokeStyle = isSel(st, z.uuid) ? '#ffffff' : z.keepout ? '#ff7a7a' : '#ffffff40';
      ctx.lineWidth = px;
      ctx.setLineDash([4 * px, 3 * px]);
      ctx.stroke();
      ctx.setLineDash([]);
    });
  for (const g of graphicsOn('F.Cu')) if (vis('F.Cu')) drawGraphic(g, REAL.gold);
  for (const v of view.vias)
    moved(v.uuid, () => {
      ctx.beginPath();
      ctx.arc(v.at.x, v.at.y, v.size / 2, 0, Math.PI * 2);
      ctx.fillStyle = isSel(st, v.uuid) ? '#ffffff' : lit(v.net) ? REAL.net : REAL.via;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(v.at.x, v.at.y, v.drill / 2, 0, Math.PI * 2);
      ctx.fillStyle = REAL.hole;
      ctx.fill();
    });
  for (const f of view.footprints)
    moved(f.uuid, () => {
      for (const p of f.pads) {
        const through = p.kind === 'thru_hole' || p.kind === 'np_thru_hole';
        if (!through && !p.layers.includes('F.Cu')) continue;
        if (p.kind !== 'np_thru_hole')
          for (const s of [p.copper, ...(p.extra ?? [])]) {
            fillShape(ctx, s, REAL.goldEdge);
            // A lighter middle: the solder lies a little higher there.
            fillShape(ctx, { ...s, r: Math.max(0, s.r - 0.08) } as B.Shape, lit(p.net) ? REAL.net : REAL.gold);
          }
        if (p.drill) fillShape(ctx, B.padShape(p.at, p.angle, 'oval', p.drill.w, p.drill.h), REAL.hole);
      }
    });
  if (vis('F.SilkS')) graphicsOn('F.SilkS').forEach((g) => drawGraphic(g, REAL.silk));
  for (const l of ['Edge.Cuts', 'Dwgs.User']) if (vis(l)) graphicsOn(l).forEach((g) => drawGraphic(g, l === 'Edge.Cuts' ? REAL.edge : layerColour(l, st.colours)));
  for (const f of view.footprints)
    moved(f.uuid, () => {
      const pic = st.bodies?.(f);
      if (pic) {
        ctx.drawImage(pic.image, f.at.x + pic.box.x0, f.at.y + pic.box.y0, pic.box.x1 - pic.box.x0, pic.box.y1 - pic.box.y0);
        return;
      }
      // Parts on the other side, and parts whose picture is not here (yet): where they are.
      if (f.courtyard && (f.side === 'bottom' || pic === undefined)) {
        polyline(ctx, f.courtyard, true);
        ctx.strokeStyle = '#ffffff55';
        ctx.lineWidth = px;
        ctx.setLineDash([2 * px, 3 * px]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    });
}

// ───────────────────────── picking

export function itemBox(it: B.BrdItem): B.Box {
  const b = B.emptyBox();
  switch (it.kind) {
    case 'footprint':
      return it.item.box;
    case 'track':
      it.item.pts.forEach((p) => B.growBox(b, p, it.item.width / 2));
      return b;
    case 'via':
      return B.growBox(b, it.item.at, it.item.size / 2);
    case 'zone':
      it.item.outline.forEach((p) => B.growBox(b, p));
      return b;
    case 'graphic':
      it.item.pts.forEach((p) => B.growBox(b, p, Math.max(it.item.width / 2, it.item.kind === 'text' ? (it.item.text?.length ?? 1) * (it.item.textSize ?? 1) * 0.4 : 0)));
      return b;
  }
}

/** What is under the pointer: the closest item, preferring the active layer, small things before big ones. */
export function hitTest(view: B.BoardView, p: Pt, tol: number, active: string, hidden: Set<string>): string | null {
  const disc: B.Shape = { k: 'seg', a: p, b: p, r: tol };
  let best: { id: string; score: number } | null = null;
  const consider = (id: string, d: number, rank: number) => {
    if (d > tol) return;
    const score = rank * 10 + Math.max(0, d);
    if (!best || score < best.score) best = { id, score };
  };
  for (const v of view.vias) if (v.layers.some((l) => !hidden.has(l))) consider(v.uuid, B.dist(p, v.at) - v.size / 2, 0);
  for (const t of view.tracks) {
    if (hidden.has(t.layer)) continue;
    let d = Infinity;
    for (let i = 0; i + 1 < t.pts.length; i++) d = Math.min(d, B.ptSegDist(p, t.pts[i]!, t.pts[i + 1]!) - t.width / 2);
    consider(t.uuid, d, t.layer === active ? 1 : 3);
  }
  for (const f of view.footprints) {
    const onSide = (f.side === 'top') === (active !== 'B.Cu');
    for (const pad of f.pads) {
      if (pad.layers.length && pad.layers.every((l) => hidden.has(l))) continue;
      // On a pad the part wins over a track ending there (as in the PCB editor).
      const d = B.shapeDist(disc, pad.copper) + tol;
      consider(f.uuid, d, onSide ? (d <= 0 ? 0.5 : 1) : 3);
    }
    if (f.courtyard ? B.inPoly(p, f.courtyard) : p.x >= f.box.x0 && p.x <= f.box.x1 && p.y >= f.box.y0 && p.y <= f.box.y1) consider(f.uuid, 0, onSide ? 4 : 6);
  }
  for (const g of view.graphics) {
    if (hidden.has(g.layer)) continue;
    let d = Infinity;
    if (g.kind === 'text') {
      const b = itemBox({ kind: 'graphic', item: g });
      d = p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1 ? 0 : Infinity;
    } else {
      for (let i = 0; i + 1 < g.pts.length; i++) d = Math.min(d, B.ptSegDist(p, g.pts[i]!, g.pts[i + 1]!) - g.width / 2);
      if (g.closed && g.pts.length > 2) d = Math.min(d, B.ptSegDist(p, g.pts[g.pts.length - 1]!, g.pts[0]!) - g.width / 2);
      if (g.filled && g.closed && B.inPoly(p, g.pts)) d = 0;
    }
    consider(g.uuid, d, 2);
  }
  for (const z of view.zones) {
    if (z.layers.every((l) => hidden.has(l))) continue;
    const edge = B.ptPolyEdgeDist(p, z.outline);
    consider(z.uuid, edge, z.layers.includes(active) ? 2 : 5);
    if (B.inPoly(p, z.outline)) consider(z.uuid, 0, z.layers.includes(active) ? 7 : 8);
  }
  return (best as { id: string } | null)?.id ?? null;
}

export function itemsInBox(view: B.BoardView, b: B.Box, crossing: boolean, hidden: Set<string>): string[] {
  const out: string[] = [];
  const within = (bb: B.Box) => bb.x0 >= b.x0 && bb.x1 <= b.x1 && bb.y0 >= b.y0 && bb.y1 <= b.y1;
  for (const [id, it] of view.byUuid) {
    if (it.kind === 'track' && hidden.has(it.item.layer)) continue;
    if (it.kind === 'graphic' && hidden.has(it.item.layer)) continue;
    const bb = itemBox(it);
    if (crossing ? B.boxesTouch(bb, b) : within(bb)) out.push(id);
  }
  return out;
}

/** Where the selection's items sit together. */
export function selectionBox(view: B.BoardView, ids: string[]): B.Box | null {
  let b: B.Box | null = null;
  for (const id of ids) {
    const it = view.byUuid.get(id);
    if (!it) continue;
    const bb = itemBox(it);
    b = b ? B.unionBox(b, bb) : bb;
  }
  return b;
}
