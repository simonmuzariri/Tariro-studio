/**
 * YOLO object detection with OpenCV's DNN module (in the bundled OpenCV.js): the learner opens a
 * YOLO model exported to ONNX (YOLOv5 or YOLOv8 style, e.g. trained on a dataset exported from
 * Tariro Vision), and every object it finds gets a class, a confidence and a box.
 *
 * This file has the parts that need no OpenCV (reading the model's metadata, decoding its output,
 * non-maximum suppression), so the tests check them directly; `runYolo` uses OpenCV.
 */
import type { Cv, Detection, Frame } from './pipeline';

export interface YoloInfo {
  /** Class names by number, from the model's metadata (or given by the learner). */
  names: string[];
  /** The square input size the model was exported with (640 when the metadata does not say). */
  size: number;
}

/** The 80 COCO classes, for models without names in their metadata that have 80 classes. */
export const COCO_NAMES = 'person bicycle car motorcycle airplane bus train truck boat traffic_light fire_hydrant stop_sign parking_meter bench bird cat dog horse sheep cow elephant bear zebra giraffe backpack umbrella handbag tie suitcase frisbee skis snowboard sports_ball kite baseball_bat baseball_glove skateboard surfboard tennis_racket bottle wine_glass cup fork knife spoon bowl banana apple sandwich orange broccoli carrot hot_dog pizza donut cake chair couch potted_plant bed dining_table toilet tv laptop mouse remote keyboard cell_phone microwave oven toaster sink refrigerator book clock vase scissors teddy_bear hair_drier toothbrush'
  .split(' ')
  .map((n) => n.replace(/_/g, ' '));

/**
 * What a YOLO ONNX file says about itself: Ultralytics exports keep `names` ("{0: 'person', …}")
 * and, for YOLOv8, `imgsz` ("[640, 640]") in the model's metadata, as plain text.
 */
export function readYoloInfo(bytes: Uint8Array): YoloInfo {
  // One character a byte, so the metadata text can be searched directly. (A decoder, not
  // String.fromCharCode(...bytes): spreading that many arguments overflows a worker's stack.)
  const text = new TextDecoder('latin1').decode(bytes);
  const names: string[] = [];
  const dict = /\{\s*0\s*:\s*['"][^}]*\}/.exec(text);
  if (dict) for (const m of dict[0].matchAll(/(\d+)\s*:\s*(['"])(.*?)\2/g)) names[Number(m[1])] = m[3]!;
  const imgsz = /imgsz[^[]{0,8}\[\s*(\d+)\s*,\s*(\d+)\s*\]/.exec(text);
  const size = imgsz ? Math.max(Number(imgsz[1]), Number(imgsz[2])) : 640;
  return { names: names.filter((n) => n !== undefined), size };
}

/** Read class names given as a YOLO data.yaml ("names: [a, b]" or a list) or a text file (one a line). */
export function parseNames(text: string): string[] {
  const inline = /names\s*:\s*\[([^\]]*)\]/.exec(text);
  if (inline) return inline[1]!.split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
  const block = /names\s*:\s*\n((?:\s+(?:-|\d+\s*:).*\n?)+)/.exec(text);
  if (block) return block[1]!.split('\n').map((l) => l.replace(/^\s*(?:-|\d+\s*:)\s*/, '').trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
}

/** How the picture was fitted into the model's square input (scaled, then padded at the right and bottom). */
export interface Letterbox {
  scale: number;
  /** The model's input size. */
  size: number;
}
export const letterbox = (width: number, height: number, size: number): Letterbox => ({ scale: Math.min(size / width, size / height), size });

export interface DecodeOptions {
  /** Least confidence to keep (0–1). */
  minConfidence: number;
  /** Overlap (intersection over union) above which a weaker box of the same class is dropped. */
  iou: number;
  names: string[];
  letterbox: Letterbox;
  /** The picture's size, to keep boxes inside it. */
  width: number;
  height: number;
  maxDetections?: number;
  /** The output's layout; by default worked out from its shape (YOLO models have thousands of boxes). */
  layout?: 'v5' | 'v8';
}

interface Raw {
  cls: number;
  score: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Intersection over union of two boxes (left, top, width, height). */
export function iou(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

/** Non-maximum suppression, class by class: the strongest box wins over those overlapping it. */
export function nms<T extends Raw>(boxes: T[], threshold: number, max = 100): T[] {
  const kept: T[] = [];
  for (const b of [...boxes].sort((p, q) => q.score - p.score)) {
    if (kept.length >= max) break;
    if (kept.every((k) => k.cls !== b.cls || iou(k, b) <= threshold)) kept.push(b);
  }
  return kept;
}

/**
 * Turn a YOLO output into detections. YOLOv5 gives [1, N, 5 + classes] (centre x, centre y, width,
 * height, objectness, class scores); YOLOv8 gives [1, 4 + classes, N] (no objectness). Coordinates
 * are in the model's input pixels; they are mapped back to the picture through the letterbox.
 */
export function decodeYolo(data: Float32Array, dims: number[], o: DecodeOptions): Detection[] {
  const [, a = 0, b = 0] = dims;
  // v8 is "channels first": fewer rows (4 + classes) than boxes.
  const v8 = o.layout ? o.layout === 'v8' : a < b;
  const count = v8 ? b : a;
  const stride = v8 ? a : b;
  const classes = v8 ? stride - 4 : stride - 5;
  if (classes < 1) throw new Error(`This does not look like a YOLO model's output (shape ${dims.join(' × ')}).`);
  const at = (i: number, k: number) => (v8 ? data[k * count + i]! : data[i * stride + k]!);
  const raw: Raw[] = [];
  for (let i = 0; i < count; i++) {
    const objectness = v8 ? 1 : at(i, 4);
    if (objectness < o.minConfidence) continue;
    let best = 0;
    let cls = 0;
    for (let c = 0; c < classes; c++) {
      const s = at(i, (v8 ? 4 : 5) + c);
      if (s > best) {
        best = s;
        cls = c;
      }
    }
    const score = best * objectness;
    if (score < o.minConfidence) continue;
    const s = o.letterbox.scale;
    const w = at(i, 2) / s;
    const h = at(i, 3) / s;
    const x = Math.max(0, at(i, 0) / s - w / 2);
    const y = Math.max(0, at(i, 1) / s - h / 2);
    raw.push({ cls, score, x, y, w: Math.min(w, o.width - x), h: Math.min(h, o.height - y) });
  }
  return nms(raw, o.iou, o.maxDetections ?? 100).map((r) => ({
    kind: 'model',
    label: o.names[r.cls] ?? `class ${r.cls}`,
    confidence: Math.round(r.score * 100) / 100,
    x: r.x + r.w / 2,
    y: r.y + r.h / 2,
    box: { x: r.x, y: r.y, w: r.w, h: r.h },
    id: r.cls,
  }));
}

/** Load a YOLO ONNX model into OpenCV (from its bytes). */
export function loadYolo(cv: Cv, bytes: Uint8Array, name = 'model.onnx'): Cv {
  const path = `/${name.replace(/[^A-Za-z0-9._-]/g, '_')}`;
  try {
    cv.FS_unlink(path);
  } catch {
    /* not there yet */
  }
  cv.FS_createDataFile('/', path.slice(1), bytes, true, false, false);
  return cv.readNet(path);
}

/** Run a loaded YOLO model on a picture. */
export function runYolo(cv: Cv, net: Cv, frame: Frame, info: YoloInfo, minConfidence: number, iouThreshold = 0.45): Detection[] {
  const src = cv.matFromImageData(frame);
  const rgb = new cv.Mat();
  const square = new cv.Mat();
  let blob: Cv = null;
  let out: Cv = null;
  try {
    cv.cvtColor(src, rgb, cv.COLOR_RGBA2RGB);
    // Letterbox: scale to fit the model's square input, padding with YOLO's grey (114).
    const lb = letterbox(frame.width, frame.height, info.size);
    const w = Math.round(frame.width * lb.scale);
    const h = Math.round(frame.height * lb.scale);
    const scaled = new cv.Mat();
    cv.resize(rgb, scaled, new cv.Size(w, h), 0, 0, cv.INTER_LINEAR);
    cv.copyMakeBorder(scaled, square, 0, info.size - h, 0, info.size - w, cv.BORDER_CONSTANT, new cv.Scalar(114, 114, 114, 255));
    scaled.delete();
    blob = cv.blobFromImage(square, 1 / 255, new cv.Size(info.size, info.size), new cv.Scalar(0, 0, 0, 0), false, false);
    net.setInput(blob);
    out = net.forward();
    return decodeYolo(out.data32F as Float32Array, out.matSize as number[], { minConfidence, iou: iouThreshold, names: info.names, letterbox: lb, width: frame.width, height: frame.height });
  } finally {
    for (const m of [src, rgb, square, blob, out]) m?.delete();
  }
}
