/** A library symbol or footprint drawn as an SVG picture, for choosing one. */
import { buildBoardView, parseBoard, placeFootprint } from './layout/board.js';
import { emptyBoardText, emptySchematicText } from './project-files.js';
import { buildView, parseSchematic, parseSymbolDef, placeSymbol, sheetContext, type Pt } from './schematic.js';
import { head, isList, type SExpr } from './sexpr.js';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const n = (v: number) => Number(v.toFixed(3));
const points = (p: Pt[]) => p.map((q) => `${n(q.x)},${n(q.y)}`).join(' ');
const svg = (b: { x0: number; y0: number; x1: number; y1: number }, pad: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${n(b.x0 - pad)} ${n(b.y0 - pad)} ${n(b.x1 - b.x0 + 2 * pad)} ${n(b.y1 - b.y0 + 2 * pad)}" fill="none" stroke-linecap="round" stroke-linejoin="round" font-family="sans-serif">${body}</svg>`;

export function symbolSvg(defText: string, libId: string): string {
  const empty = parseSchematic(emptySchematicText('', '00000000-0000-0000-0000-000000000000'));
  const ctx = sheetContext(empty, 'preview');
  const v = buildView(placeSymbol(empty, parseSymbolDef(defText), libId, { x: 101.6, y: 101.6 }, { ctx }).root, ctx).items.find((i) => i.kind === 'symbol');
  if (!v) throw new Error('That symbol could not be drawn.');
  const ink = (cls: string) => (cls.includes('pin') ? '#0f6f66' : '#8b2f1f');
  const body = v.shapes
    .map((s) => {
      if (s.k === 'text') return `<text x="${n(s.at.x)}" y="${n(s.at.y)}" fill="${ink(s.cls)}" font-size="${n(s.size * 1.3)}" text-anchor="${{ left: 'start', center: 'middle', right: 'end' }[s.hj]}" dominant-baseline="${{ top: 'hanging', center: 'central', bottom: 'alphabetic' }[s.vj]}"${s.angle ? ` transform="rotate(-90 ${n(s.at.x)} ${n(s.at.y)})"` : ''}>${esc(s.text)}</text>`;
      const look = `stroke="${ink(s.cls)}" stroke-width="${Math.max(0.15, s.w ?? 0.2)}"${s.fill === 'background' ? ' fill="#fff8d6"' : s.fill === 'outline' ? ` fill="${ink(s.cls)}"` : ''}`;
      if (s.k === 'circle') return `<circle cx="${n(s.c.x)}" cy="${n(s.c.y)}" r="${n(s.r)}" ${look}/>`;
      if (s.k === 'path') return `<path d="${esc(s.d)}" ${look}/>`;
      return `<${s.closed ? 'polygon' : 'polyline'} points="${points(s.pts)}" ${look}/>`;
    })
    .join('');
  return svg(v.box, 3, body);
}

export function footprintSvg(defText: string, libId: string): string {
  const def = parseBoard(`(kicad_pcb ${defText})`).find((e): e is SExpr[] => isList(e) && head(e) === 'footprint');
  if (!def) throw new Error('That footprint could not be drawn.');
  const root = parseBoard(emptyBoardText());
  const fp = buildBoardView(placeFootprint(root, buildBoardView(root), def, { libId, at: { x: 100, y: 100 }, ref: '', value: '' }).root).footprints[0]!;
  const colour: Record<string, string> = { 'F.SilkS': '#1f7a6f', 'F.CrtYd': '#c026a3', 'F.Fab': '#9aa3ad' };
  const lines = fp.graphics
    .filter((g) => colour[g.layer] && g.kind !== 'text' && g.pts.length > 1)
    .map((g) => `<${g.closed ? 'polygon' : 'polyline'} points="${points(g.pts)}" stroke="${colour[g.layer]}" stroke-width="${Math.max(0.05, g.width)}"${g.filled ? ` fill="${colour[g.layer]}"` : ''}/>`);
  const pads = fp.pads.map((p) => {
    const c = '#c4462f';
    const shapes = [p.copper, ...(p.extra ?? [])].map((s) =>
      s.k === 'seg' ? `<line x1="${n(s.a.x)}" y1="${n(s.a.y)}" x2="${n(s.b.x + 1e-3)}" y2="${n(s.b.y)}" stroke="${c}" stroke-width="${n(2 * s.r)}"/>` : `<polygon points="${points(s.pts)}" fill="${c}"${s.r ? ` stroke="${c}" stroke-width="${n(2 * s.r)}"` : ''}/>`,
    );
    const size = Math.min(p.size[0], p.size[1]) * 0.55;
    return `${shapes.join('')}${p.drill ? `<circle cx="${n(p.at.x)}" cy="${n(p.at.y)}" r="${n(Math.min(p.drill.w, p.drill.h) / 2)}" fill="#ffffff"/>` : ''}<text x="${n(p.at.x)}" y="${n(p.at.y)}" fill="${p.drill ? '#30363d' : '#ffffff'}" font-size="${n(size)}" text-anchor="middle" dominant-baseline="central">${esc(p.number)}</text>`;
  });
  return svg(fp.box, 0.8, [...lines, ...pads].join(''));
}
