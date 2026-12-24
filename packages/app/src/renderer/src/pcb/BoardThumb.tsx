/**
 * A template's board as it will be made: the outline, every pad where the generator puts it, and the
 * mounting holes, drawn from the real generated .kicad_pcb (not an illustration).
 */
import { atomAt, child, children, generateKicadProject, numAt, parseSExpr, templateDesign, type PcbTemplate, type SExpr } from '@tariro-studio/core';

interface Pad {
  x: number;
  y: number;
  w: number;
  h: number;
  round: boolean;
  hole: number;
  plated: boolean;
}
interface Board {
  w: number;
  h: number;
  pads: Pad[];
}

const cache = new Map<PcbTemplate, Board>();

function boardFor(template: PcbTemplate): Board {
  const hit = cache.get(template);
  if (hit) return hit;
  const files = generateKicadProject(templateDesign(template, 'thumb')).files;
  const pcbText = Object.entries(files).find(([n]) => n.endsWith('.kicad_pcb'))![1];
  const pcb = parseSExpr(pcbText)[0] as SExpr[];
  const outline = children(pcb, 'gr_rect').find((r) => atomAt(child(r, 'layer'), 1) === 'Edge.Cuts');
  const w = numAt(child(outline ?? [], 'end'), 1) ?? 80;
  const h = numAt(child(outline ?? [], 'end'), 2) ?? 60;
  const pads: Pad[] = [];
  for (const fp of children(pcb, 'footprint')) {
    const fx = numAt(child(fp, 'at'), 1) ?? 0;
    const fy = numAt(child(fp, 'at'), 2) ?? 0;
    for (const p of children(fp, 'pad')) {
      const type = atomAt(p, 2);
      const shape = atomAt(p, 3);
      pads.push({
        x: fx + (numAt(child(p, 'at'), 1) ?? 0),
        y: fy + (numAt(child(p, 'at'), 2) ?? 0),
        w: numAt(child(p, 'size'), 1) ?? 1,
        h: numAt(child(p, 'size'), 2) ?? 1,
        round: shape === 'circle' || shape === 'oval',
        hole: numAt(child(p, 'drill'), 1) ?? 0,
        plated: type !== 'np_thru_hole',
      });
    }
  }
  const board = { w, h, pads };
  cache.set(template, board);
  return board;
}

export default function BoardThumb({ template }: { template: PcbTemplate }) {
  const b = boardFor(template);
  const m = 3;
  return (
    <svg className="pcb-thumb" viewBox={`${-m} ${-m} ${b.w + 2 * m} ${b.h + 2 * m}`} role="img" aria-label={`Board outline with ${b.pads.filter((p) => p.plated).length} pads`}>
      <rect x={0} y={0} width={b.w} height={b.h} rx={1.2} className="mask" />
      {b.pads.map((p, i) =>
        p.plated ? (
          <g key={i}>
            {p.round ? <ellipse cx={p.x} cy={p.y} rx={p.w / 2} ry={p.h / 2} className="pad" /> : <rect x={p.x - p.w / 2} y={p.y - p.h / 2} width={p.w} height={p.h} rx={0.2} className="pad" />}
            {p.hole > 0 && <circle cx={p.x} cy={p.y} r={p.hole / 2} className="drill" />}
          </g>
        ) : (
          <circle key={i} cx={p.x} cy={p.y} r={p.hole / 2} className="drill" />
        ),
      )}
    </svg>
  );
}
