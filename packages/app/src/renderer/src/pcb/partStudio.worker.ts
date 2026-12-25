/** The photo studio of partStudio.ts, off the page: see getStudio in partPictures.ts. */
import type { StudioJob, StudioReply } from './partPictures';
import { openStudio } from './partStudio';

const studio = openStudio(new OffscreenCanvas(8, 8));
const reply = (r: StudioReply) => (self as unknown as { postMessage(m: unknown, t: Transferable[]): void }).postMessage(r, r.top ? [r.top.image] : []);

self.onmessage = async (e: MessageEvent<StudioJob>) => {
  const j = e.data;
  try {
    if (j.view === 'angled') reply({ n: j.n, blob: await studio.angled(j.look) });
    else reply({ n: j.n, top: await studio.above(j.look, j.angle) });
  } catch {
    reply({ n: j.n });
  }
};
