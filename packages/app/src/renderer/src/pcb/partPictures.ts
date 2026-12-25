/**
 * Realistic pictures of PCB parts, made from their 3D bodies (partBodies.ts) in one hidden renderer
 * with the workbench's lighting: at an angle for the part list, and straight from above, to scale and
 * with its shadow, for the board. Each picture is made once and kept. Where the computer has no 3D
 * graphics there are no pictures, and the screens show their line drawings instead.
 */
import { useEffect, useState } from 'react';
import { partLook, type LookBox, type LookPad, type PartLook } from '@tariro-studio/core';

/** What to picture: a footprint, what is printed on the part, and its real pads where known. */
export interface PictureOf {
  footprint: string;
  value: string;
  pads?: LookPad[];
  body?: LookBox | null;
}
/** A part from above: the picture, and the footprint-frame rectangle (mm) it covers. */
export interface TopPicture {
  image: ImageBitmap;
  box: LookBox;
}

/** What the worker is asked for (partStudio.worker.ts), and what comes back. */
export type StudioJob = { n: number; look: PartLook } & ({ view: 'angled' } | { view: 'above'; angle: number });
export type StudioReply = { n: number; blob?: Blob; top?: TopPicture };

/*
 * The studio is in a worker: without a graphics chip a picture can take seconds, and the page must not wait.
 * Where a worker cannot draw in 3D there are no pictures.
 */
interface Studio {
  angled(look: PartLook): Promise<Blob | null>;
  above(look: PartLook, angle: number): Promise<TopPicture | null>;
}
let studio: Studio | null | undefined;
function getStudio(): Studio | null {
  if (studio !== undefined) return studio;
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return (studio = null);
  const w = new Worker(new URL('./partStudio.worker.ts', import.meta.url), { type: 'module' });
  const waiting = new Map<number, (r: StudioReply) => void>();
  let count = 0;
  w.onmessage = (e: MessageEvent<StudioReply>) => {
    waiting.get(e.data.n)?.(e.data);
    waiting.delete(e.data.n);
  };
  w.onerror = () => {
    // It could not start: everything asked of it, and everything after, goes without.
    studio = null;
    waiting.forEach((done, n) => done({ n }));
    waiting.clear();
    w.terminate();
  };
  const ask = (job: { look: PartLook } & ({ view: 'angled' } | { view: 'above'; angle: number })) =>
    new Promise<StudioReply>((done) => {
      const n = ++count;
      waiting.set(n, done);
      w.postMessage({ ...job, n } satisfies StudioJob);
    });
  return (studio = {
    angled: async (look) => (await ask({ view: 'angled', look })).blob ?? null,
    above: async (look, angle) => (await ask({ view: 'above', look, angle })).top ?? null,
  });
}

/** One at a time, with a breath between them, so scrolling and drawing stay smooth. */
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(job: () => Promise<T>): Promise<T> {
  const next = queue.then(() => new Promise<void>((r) => setTimeout(r, 0))).then(job);
  queue = next.catch(() => undefined);
  return next;
}

/** The most pictures kept of each sort; the oldest go first. */
const KEEP = 260;
function keep<T>(m: Map<string, T>, key: string, v: T) {
  m.set(key, v);
  if (m.size > KEEP) m.delete(m.keys().next().value!);
}

// ── at an angle, for lists ──

const angled = new Map<string, string | null>();
const angledWaiting = new Map<string, Promise<string | null>>();
const keyOf = (p: PictureOf) => `${p.footprint}|${p.value}`;

export function partPicture(p: PictureOf): Promise<string | null> {
  const key = keyOf(p);
  const have = angled.get(key);
  if (have !== undefined) return Promise.resolve(have);
  let waiting = angledWaiting.get(key);
  if (!waiting) {
    const look = partLook(p.footprint, { value: p.value });
    waiting = (look ? inTurn(async () => {
          const blob = await getStudio()?.angled(look);
          return blob ? URL.createObjectURL(blob) : null;
        }) : Promise.resolve(null))
      .catch(() => null)
      .then((url) => {
        angledWaiting.delete(key);
        keep(angled, key, url);
        return url;
      });
    angledWaiting.set(key, waiting);
  }
  return waiting;
}

/** A part's picture for the screen: undefined while it is being made, null when there is none. */
export function usePartPicture(p: PictureOf | null): string | null | undefined {
  const key = p ? keyOf(p) : null;
  const [made, setMade] = useState<{ key: string; url: string | null } | null>(null);
  const have = key === null ? null : angled.get(key);
  useEffect(() => {
    if (!p || key === null || angled.get(key) !== undefined) return;
    let live = true;
    void partPicture(p).then((url) => live && setMade({ key, url }));
    return () => {
      live = false;
    };
    // The key says everything the picture depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return have !== undefined ? have : made?.key === key ? made.url : undefined;
}

// ── from above, for the board ──

const tops = new Map<string, TopPicture | null>();
const topsWaiting = new Set<string>();

/** The part from above turned by `angle` degrees, or undefined until it is ready (`ready` is called then). */
export function topPicture(p: PictureOf, angle: number, id: string, ready: () => void): TopPicture | null | undefined {
  const key = `${id}|${angle}|${keyOf(p)}`;
  const have = tops.get(key);
  if (have !== undefined || topsWaiting.has(key)) return have;
  topsWaiting.add(key);
  const look = partLook(p.footprint, p);
  void (look ? inTurn(async () => (await getStudio()?.above(look, angle)) ?? null) : Promise.resolve(null))
    .catch(() => null)
    .then((t) => {
      topsWaiting.delete(key);
      keep(tops, key, t);
      ready();
    });
  return undefined;
}
