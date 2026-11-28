import { useSyncExternalStore } from 'react';
import { loadClassifier, type ImageModel, type Prediction } from '@tariro-studio/core';
import { camera } from '../ai/camera';
import { loadVision } from '../ai/vision';
import { calibrate, DEFAULT_VISION, Tracker, withDistances, type Calibration, type Detection, type VisionSettings } from './pipeline';
import type { FromWorker, ToWorker } from './vision.worker';

/**
 * Tariro Vision's engine: takes pictures from the shared camera (this computer's, or a linked
 * phone's), has OpenCV process them in the background worker, keeps objects' numbers from picture
 * to picture, adds distances where the camera is calibrated, and runs a trained image model on the
 * picture or on each object found. The Vision panel shows it; the Computer Vision blocks read it.
 */
export interface VisionModel {
  name: string;
  model: ImageModel;
}

export interface VisionState {
  status: 'off' | 'loading' | 'running' | 'error';
  message: string;
  settings: VisionSettings;
  /** Size of the processed picture (detections are in its pixels). */
  width: number;
  height: number;
  detections: Detection[];
  /** The active model's answer for the whole picture. */
  prediction: Prediction | null;
  models: VisionModel[];
  activeModel: string | null;
  /** Name each object found with the active model (object identification). */
  identify: boolean;
  calibrations: Calibration[];
  /** Pictures kept with "capture" (JPEG data URLs, newest last), to save or add to a dataset. */
  captures: string[];
  fps: number;
  ms: number;
}

const CAL_KEY = 'tariro.visionCalibrations';
const SETTINGS_KEY = 'tariro.visionSettings';
const load = <T,>(key: string, fallback: T): T => {
  try {
    const v = localStorage.getItem(key);
    return v ? ({ ...fallback, ...(JSON.parse(v) as T) } as T) : fallback;
  } catch {
    return fallback;
  }
};
const save = (key: string, v: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* kept for this session only */
  }
};

class VisionEngine {
  private state: VisionState = {
    status: 'off',
    message: '',
    settings: load(SETTINGS_KEY, DEFAULT_VISION),
    width: 0,
    height: 0,
    detections: [],
    prediction: null,
    models: [],
    activeModel: null,
    identify: false,
    calibrations: load<{ list: Calibration[] }>(CAL_KEY, { list: [] }).list,
    captures: [],
    fps: 0,
    ms: 0,
  };
  private readonly listeners = new Set<() => void>();
  private worker: Worker | null = null;
  private ready: Promise<void> | null = null;
  private running = false;
  private frameId = 0;
  private tracker = new Tracker();
  private times: number[] = [];
  private classifying = false;
  /** When the last picture was processed (for the stage's fail-safe). */
  lastResultAt = 0;
  /** The processed picture (the chosen step), for the panel. */
  readonly view: HTMLCanvasElement = document.createElement('canvas');

  get snapshot() {
    return this.state;
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  private set(change: Partial<VisionState>) {
    this.state = { ...this.state, ...change };
    for (const fn of this.listeners) fn();
  }

  private startWorker(): Promise<void> {
    this.ready ??= new Promise<void>((resolve, reject) => {
      const w = new Worker(new URL('./vision.worker.ts', import.meta.url), { type: 'module' });
      this.worker = w;
      w.onmessage = (e: MessageEvent<FromWorker>) => {
        const m = e.data;
        if (m.type === 'ready') resolve();
        else if (m.type === 'error' && m.id === undefined) reject(new Error(m.message));
      };
      w.onerror = (e) => reject(new Error(e.message || 'The vision worker stopped.'));
      w.postMessage({ type: 'init' } satisfies ToWorker);
    }).catch((e: unknown) => {
      this.ready = null;
      this.worker?.terminate();
      this.worker = null;
      throw e;
    });
    return this.ready;
  }

  /** Start processing the camera's pictures (switching the camera on if it is off). */
  async start(): Promise<boolean> {
    if (this.running) return true;
    this.set({ status: 'loading', message: 'Starting OpenCV…' });
    try {
      await this.startWorker();
    } catch (e) {
      this.set({ status: 'error', message: e instanceof Error ? e.message : String(e) });
      return false;
    }
    if (!camera.snapshot.on && !(await camera.start())) {
      this.set({ status: 'error', message: camera.snapshot.error ?? 'The camera did not start.' });
      return false;
    }
    this.running = true;
    this.set({ status: 'running', message: '' });
    void this.loop();
    return true;
  }

  stop() {
    this.running = false;
    this.set({ status: 'off', detections: [], prediction: null, fps: 0 });
  }

  get isRunning() {
    return this.running;
  }

  private async loop() {
    const w = this.worker!;
    while (this.running) {
      if (!camera.ready) {
        await new Promise((r) => setTimeout(r, 100));
        continue;
      }
      const id = ++this.frameId;
      let bitmap: ImageBitmap;
      try {
        bitmap = await createImageBitmap(camera.source);
      } catch {
        await new Promise((r) => setTimeout(r, 100));
        continue;
      }
      const result = await new Promise<FromWorker>((resolve) => {
        const on = (e: MessageEvent<FromWorker>) => {
          if ('id' in e.data && e.data.id === id) {
            w.removeEventListener('message', on);
            resolve(e.data);
          }
        };
        w.addEventListener('message', on);
        w.postMessage({ type: 'frame', id, bitmap, settings: this.state.settings } satisfies ToWorker, [bitmap]);
      });
      if (!this.running) break;
      if (result.type === 'error') {
        this.set({ message: result.message });
        await new Promise((r) => setTimeout(r, 500));
        continue;
      }
      if (result.type !== 'result') continue;
      // The picture of the chosen step.
      if (this.view.width !== result.width || this.view.height !== result.height) {
        this.view.width = result.width;
        this.view.height = result.height;
      }
      this.view.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(result.view), result.width, result.height), 0, 0);
      this.lastResultAt = performance.now();
      const tracked = withDistances(this.tracker.update(result.detections, result.width), this.state.calibrations, result.width);
      const now = performance.now();
      this.times = [...this.times.filter((t) => now - t < 2000), now];
      this.set({ width: result.width, height: result.height, detections: [...tracked, ...this.modelDetections(tracked)], fps: Math.round(this.times.length / 2), ms: result.ms, message: '' });
      void this.classify(tracked, result.width);
      // No pause: waiting for the worker already leaves the interface free (and a timer would be
      // slowed to once a second while the window is in the background).
    }
  }

  // ───────── trained models on the live picture ─────────

  private named: Detection[] = [];
  private modelDetections(found: Detection[]): Detection[] {
    // Keep the last naming of each object that is still in the picture.
    return this.state.identify ? this.named.filter((n) => found.some((f) => f.track === n.track)) : [];
  }

  private classifier(): ((e: Float32Array) => Prediction) | null {
    const m = this.state.models.find((x) => x.name === this.state.activeModel)?.model;
    return m?.trained ? loadClassifier(m.trained) : null;
  }

  private async classify(found: Detection[], width: number) {
    if (this.classifying) return;
    const classify = this.classifier();
    if (!classify) {
      if (this.state.prediction) this.set({ prediction: null });
      return;
    }
    this.classifying = true;
    try {
      const vision = await loadVision();
      const video = camera.source;
      const prediction = classify(vision.embed(video));
      if (this.state.identify) {
        // Each of the three biggest objects, cut out of the camera picture and named.
        const scale = (video instanceof HTMLVideoElement ? video.videoWidth : video.width) / width;
        const crop = document.createElement('canvas');
        crop.width = crop.height = 160;
        const g = crop.getContext('2d')!;
        const biggest = found.filter((d) => d.kind !== 'model' && d.kind !== 'edge' && d.box.w * d.box.h > 64).sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h).slice(0, 3);
        this.named = biggest.map((d) => {
          const side = Math.max(d.box.w, d.box.h) * 1.2 * scale;
          g.drawImage(video, d.x * scale - side / 2, d.y * scale - side / 2, side, side, 0, 0, 160, 160);
          const p = classify(vision.embed(crop));
          return { ...d, kind: 'model', label: p.label, confidence: Math.round(p.confidence * 100) / 100 } satisfies Detection;
        });
      }
      this.set({ prediction });
    } catch (e) {
      this.set({ message: `The model could not run: ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      // About three namings a second: MobileNet is the slow part.
      setTimeout(() => (this.classifying = false), 300);
    }
  }

  /** The models Vision can use: the project's camera model, plus any opened from model files. */
  setModels(models: VisionModel[]) {
    const active = models.some((m) => m.name === this.state.activeModel) ? this.state.activeModel : (models.find((m) => m.model.trained)?.name ?? null);
    this.set({ models, activeModel: active });
  }
  addModel(m: VisionModel) {
    this.setModels([...this.state.models.filter((x) => x.name !== m.name), m]);
  }
  /** Switch the active model (no restart needed). */
  useModel(name: string | null) {
    this.set({ activeModel: name, prediction: null });
    this.named = [];
  }
  setIdentify(on: boolean) {
    this.named = [];
    this.set({ identify: on });
  }

  // ───────── settings and calibration ─────────

  update(change: Partial<VisionSettings>) {
    const settings = { ...this.state.settings, ...change, detect: { ...this.state.settings.detect, ...(change.detect ?? {}) } };
    save(SETTINGS_KEY, settings);
    this.set({ settings });
  }

  /** Calibrate distance for one kind of object: its real width, and how far it is now. */
  calibrate(d: Detection, realWidthCm: number, distanceCm: number) {
    const c = calibrate(d.label, d.box.w, realWidthCm, distanceCm, this.state.width);
    const calibrations = [...this.state.calibrations.filter((x) => x.label !== d.label), c];
    save(CAL_KEY, { list: calibrations });
    this.set({ calibrations });
  }
  forgetCalibration(label: string) {
    const calibrations = this.state.calibrations.filter((x) => x.label !== label);
    save(CAL_KEY, { list: calibrations });
    this.set({ calibrations });
  }

  /** Keep the camera's picture now (at most 60 are kept). */
  capture(): string | null {
    if (!camera.ready) return null;
    const src = camera.source;
    const c = document.createElement('canvas');
    c.width = src instanceof HTMLVideoElement ? src.videoWidth : src.width;
    c.height = src instanceof HTMLVideoElement ? src.videoHeight : src.height;
    c.getContext('2d')!.drawImage(src, 0, 0);
    const url = c.toDataURL('image/jpeg', 0.85);
    this.set({ captures: [...this.state.captures, url].slice(-60) });
    return url;
  }
  clearCaptures() {
    this.set({ captures: [] });
  }

  /** Running, and pictures are still being processed (not stuck). */
  get healthy(): boolean {
    return this.running && performance.now() - this.lastResultAt < 1500;
  }

  // ───────── for the blocks ─────────

  /** The biggest detection matching a label ("red", "red ball", "marker 3", "triangle") or kind. */
  find(what: string): Detection | undefined {
    const w = what.trim().toLowerCase();
    return this.state.detections
      .filter((d) => d.label.toLowerCase() === w || d.kind === w || (w === 'ball' && d.kind === 'ball') || (w === 'marker' && d.kind === 'marker'))
      .sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h)[0];
  }
  count(what: string): number {
    const w = what.trim().toLowerCase();
    return w === 'anything' || w === '' ? this.state.detections.length : this.state.detections.filter((d) => d.label.toLowerCase() === w || d.kind === w).length;
  }
}

export const vision = new VisionEngine();

export function useVision(): VisionState {
  return useSyncExternalStore(vision.subscribe, () => vision.snapshot);
}
