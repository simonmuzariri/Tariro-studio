/** The bodies of the parts on the board, as pictures from above (partPictures.ts) made from their real footprints. */
import type { pcbLayout as B, LookBox, LookPad } from '@tariro-studio/core';
import { topPicture, type PictureOf, type TopPicture } from './partPictures';

/** What each footprint is pictured from: worked out once for each footprint object (an edit makes a new one). */
const known = new WeakMap<B.BrdFootprint, PictureOf & { id: string }>();

/** What a footprint's part is pictured from, seen from its own side (one on the back is turned over). */
export function pictureOf(f: B.BrdFootprint): PictureOf & { id: string } {
  const have = known.get(f);
  if (have) return have;
  // Back into the footprint's own frame, unturned.
  const a = (f.angle * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  const local = (p: B.Pt) => {
    const [x, y] = [p.x - f.at.x, p.y - f.at.y];
    return { x: x * c - y * s, y: (x * s + y * c) * (f.side === 'bottom' ? -1 : 1) };
  };
  const pads: LookPad[] = f.pads
    .filter((p) => p.kind !== 'np_thru_hole')
    .map((p) => {
      const turned = Math.abs(Math.round((p.angle - f.angle) / 90)) % 2 === 1;
      return { number: p.number, ...local(p.at), w: p.size[turned ? 1 : 0], h: p.size[turned ? 0 : 1], hole: p.kind === 'thru_hole' };
    });
  const drawn = f.graphics.filter((g) => g.layer.endsWith('.Fab') && g.kind !== 'text' && g.pts.length > 1).flatMap((g) => g.pts.map(local));
  const outline = drawn.length ? drawn : (f.courtyard ?? []).map(local);
  const slack = drawn.length ? 0 : 0.25;
  const body: LookBox | null = outline.length
    ? { x0: Math.min(...outline.map((p) => p.x)) + slack, y0: Math.min(...outline.map((p) => p.y)) + slack, x1: Math.max(...outline.map((p) => p.x)) - slack, y1: Math.max(...outline.map((p) => p.y)) - slack }
    : null;
  const id = `${f.lib}#${pads.length}#${pads[0] ? `${pads[0].x.toFixed(1)},${pads[0].y.toFixed(1)}` : ''}`;
  const made = { id, footprint: f.lib, value: f.value, pads, body };
  known.set(f, made);
  return made;
}

/** A part's body from above, about the footprint's own position; undefined while it is being made. */
export function bodyPictures(f: B.BrdFootprint, ready: () => void): TopPicture | null | undefined {
  if (f.side !== 'top' || f.dnp) return null;
  const d = pictureOf(f);
  return topPicture(d, Math.round(f.angle * 10) / 10, d.id, ready);
}
