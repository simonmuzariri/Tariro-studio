/// <reference lib="webworker" />
/**
 * Tariro Vision's background worker: OpenCV.js runs here, so processing a picture never holds up
 * the interface. The page sends a picture (an ImageBitmap) with the settings; the worker answers
 * with what it found and the picture of the chosen step.
 */
import { loadOpenCv } from './loadOpenCv';
import { processFrame, type Cv, type VisionSettings } from './pipeline';

export type ToWorker = { type: 'init' } | { type: 'frame'; id: number; bitmap: ImageBitmap; settings: VisionSettings };
export type FromWorker =
  | { type: 'ready'; ms: number }
  | { type: 'error'; message: string; id?: number }
  | { type: 'result'; id: number; width: number; height: number; detections: ReturnType<typeof processFrame>['detections']; view: Uint8ClampedArray; ms: number };

const scope = self as unknown as DedicatedWorkerGlobalScope;
let cv: Cv | null = null;
let canvas: OffscreenCanvas | null = null;

scope.onmessage = async (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  if (msg.type === 'init') {
    if (cv) return scope.postMessage({ type: 'ready', ms: 0 } satisfies FromWorker);
    const t0 = performance.now();
    try {
      const source = await (await fetch(new URL('/models/opencv/opencv.js', scope.location.href))).text();
      cv = (await loadOpenCv(source)).cv;
      scope.postMessage({ type: 'ready', ms: Math.round(performance.now() - t0) } satisfies FromWorker);
    } catch (err) {
      scope.postMessage({ type: 'error', message: `OpenCV could not start: ${err instanceof Error ? err.message : String(err)}` } satisfies FromWorker);
    }
    return;
  }
  if (msg.type === 'frame') {
    const { bitmap, id, settings } = msg;
    try {
      if (!cv) throw new Error('OpenCV is not ready.');
      if (!canvas || canvas.width !== bitmap.width || canvas.height !== bitmap.height) canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const g = canvas.getContext('2d', { willReadFrequently: true })!;
      g.drawImage(bitmap, 0, 0);
      const t = performance.now();
      const r = processFrame(cv, g.getImageData(0, 0, bitmap.width, bitmap.height), settings);
      // The time the worker spent on this picture (reading it, and OpenCV).
      scope.postMessage({ type: 'result', id, ...r, ms: Math.round(performance.now() - t) } satisfies FromWorker, [r.view.buffer]);
    } catch (err) {
      scope.postMessage({ type: 'error', id, message: err instanceof Error ? err.message : String(err) } satisfies FromWorker);
    } finally {
      bitmap.close();
    }
  }
};
