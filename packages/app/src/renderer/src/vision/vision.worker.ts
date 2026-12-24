/// <reference lib="webworker" />
/**
 * Tariro Vision's background worker: OpenCV.js runs here, so processing a picture never holds up
 * the interface. The page sends a picture (an ImageBitmap) with the settings; the worker answers
 * with what it found and the picture of the chosen step.
 *
 * The same worker also runs a YOLO object detector (ONNX, OpenCV's DNN module). The engine starts a
 * second copy of this worker for that, so a detector that takes seconds a picture never holds up
 * the colour, shape and marker detectors.
 */
import { loadOpenCv } from './loadOpenCv';
import { processFrame, type Cv, type Detection, type VisionSettings } from './pipeline';
import { loadYolo, readYoloInfo, runYolo, type YoloInfo } from './yolo';

export type ToWorker = { type: 'init' } | { type: 'frame'; id: number; bitmap: ImageBitmap; settings: VisionSettings };
export type FromWorker =
  | { type: 'ready'; ms: number }
  | { type: 'error'; message: string; id?: number }
  | { type: 'result'; id: number; width: number; height: number; detections: ReturnType<typeof processFrame>['detections']; view: Uint8ClampedArray; ms: number };

export type ToDetector = { type: 'load'; bytes: Uint8Array; name: string; names?: string[] | undefined } | { type: 'detect'; id: number; bitmap: ImageBitmap; minConfidence: number };
export type FromDetector =
  | { type: 'loaded'; info: YoloInfo; ms: number }
  | { type: 'error'; message: string; id?: number }
  | { type: 'detected'; id: number; detections: Detection[]; width: number; height: number; ms: number };

const scope = self as unknown as DedicatedWorkerGlobalScope;
let cv: Cv | null = null;
let canvas: OffscreenCanvas | null = null;
let net: Cv | null = null;
let info: YoloInfo | null = null;

/**
 * OpenCV, started the first time it is needed. Handed back wrapped: the OpenCV module has a `then`
 * method, so an async function returning it would wait on it for ever (the detector hang).
 */
async function opencv(): Promise<{ cv: Cv }> {
  if (!cv) {
    const source = await (await fetch(new URL('/models/opencv/opencv.js', scope.location.href))).text();
    cv = (await loadOpenCv(source)).cv;
  }
  return { cv };
}

/** The picture as pixels (the worker's own canvas, reused). */
function pixels(bitmap: ImageBitmap): ImageData {
  if (!canvas || canvas.width !== bitmap.width || canvas.height !== bitmap.height) canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(bitmap, 0, 0);
  return g.getImageData(0, 0, bitmap.width, bitmap.height);
}

scope.onmessage = async (e: MessageEvent<ToWorker | ToDetector>) => {
  const msg = e.data;
  if (msg.type === 'init') {
    const t0 = performance.now();
    try {
      await opencv();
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
      const t = performance.now();
      const r = processFrame(cv, pixels(bitmap), settings);
      // The time the worker spent on this picture (reading it, and OpenCV).
      scope.postMessage({ type: 'result', id, ...r, ms: Math.round(performance.now() - t) } satisfies FromWorker, [r.view.buffer]);
    } catch (err) {
      scope.postMessage({ type: 'error', id, message: err instanceof Error ? err.message : String(err) } satisfies FromWorker);
    } finally {
      bitmap.close();
    }
    return;
  }
  if (msg.type === 'load') {
    const t0 = performance.now();
    try {
      const { cv: c } = await opencv();
      net?.delete();
      net = null;
      const found = readYoloInfo(msg.bytes);
      info = { ...found, names: msg.names?.length ? msg.names : found.names };
      net = loadYolo(c, msg.bytes, msg.name);
      scope.postMessage({ type: 'loaded', info, ms: Math.round(performance.now() - t0) } satisfies FromDetector);
    } catch (err) {
      net = null;
      scope.postMessage({ type: 'error', message: `This model could not be opened: ${err instanceof Error ? err.message : String(err)}. Tariro Vision opens YOLO models exported to ONNX (YOLOv5 or YOLOv8 style).` } satisfies FromDetector);
    }
    return;
  }
  // detect
  const { bitmap, id } = msg;
  try {
    if (!cv || !net || !info) throw new Error('No detector is open.');
    const t = performance.now();
    const detections = runYolo(cv, net, pixels(bitmap), info, msg.minConfidence);
    scope.postMessage({ type: 'detected', id, detections, width: bitmap.width, height: bitmap.height, ms: Math.round(performance.now() - t) } satisfies FromDetector);
  } catch (err) {
    scope.postMessage({ type: 'error', id, message: err instanceof Error ? err.message : String(err) } satisfies FromDetector);
  } finally {
    bitmap.close();
  }
};
