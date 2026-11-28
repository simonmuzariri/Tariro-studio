/**
 * Tariro Vision's image processing with OpenCV.js: one function that takes OpenCV and a picture
 * and returns what was found, plus the picture to show for the chosen step (grey, edges…). It runs
 * in the vision worker (never on the interface's thread) and in Node for the tests.
 *
 * Coordinates are in pixels of the processed picture (`width` × `height` in the result), the
 * origin at the top left. Confidence for the classic detectors is how well a shape fits (a
 * contour's fill or roundness, 0–1), not a probability, and is labelled as such in the interface.
 */

/** OpenCV.js has no TypeScript types; it is used through this loose shape. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Cv = any;

export interface Frame {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export type ColourName = 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | 'black' | 'white';
export const COLOUR_NAMES: ColourName[] = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'black', 'white'];

/** HSV ranges in OpenCV's units (H 0–180, S and V 0–255); red wraps round, so it has two. */
export const HSV_RANGES: Record<ColourName, Array<[number[], number[]]>> = {
  red: [
    [[0, 90, 70], [9, 255, 255]],
    [[170, 90, 70], [180, 255, 255]],
  ],
  orange: [[[10, 100, 90], [22, 255, 255]]],
  yellow: [[[23, 80, 90], [35, 255, 255]]],
  green: [[[36, 60, 50], [85, 255, 255]]],
  blue: [[[90, 80, 50], [130, 255, 255]]],
  purple: [[[131, 60, 50], [165, 255, 255]]],
  black: [[[0, 0, 0], [180, 255, 55]]],
  white: [[[0, 0, 200], [180, 45, 255]]],
};

export type ViewStep = 'camera' | 'gray' | 'blur' | 'edges' | 'threshold' | 'mask';
export type MarkerDictionary = 'aruco4x4' | 'aruco5x5' | 'aruco6x6' | 'apriltag36h11';

export interface VisionSettings {
  /** What the picture shows: the camera, or one processing step. */
  view: ViewStep;
  /** Processing width in pixels (smaller is faster); the height keeps the picture's shape. */
  width: number;
  /** Part of the picture to look at, as fractions (0–1); the whole picture when absent. */
  crop?: { x: number; y: number; w: number; h: number } | undefined;
  /** Gaussian blur kernel (odd, 1 = none). */
  blur: number;
  canny: { low: number; high: number };
  threshold: { value: number; adaptive: boolean; invert: boolean };
  /** Colours to find (each becomes detections labelled with its name). */
  colours: ColourName[];
  /** The colour shown by the "mask" view. */
  maskColour: ColourName;
  detect: {
    colours: boolean;
    /** Round blobs of the chosen colours (competition balls). */
    balls: boolean;
    /** Triangles, squares, rectangles, pentagons, circles, from the edges. */
    shapes: boolean;
    /** A dark line on a light floor (line following), in the bottom third. */
    line: boolean;
    /** Straight edges (Hough lines). */
    edges: boolean;
    /** A light boundary (white tape) in the bottom third. */
    boundary: boolean;
    markers: boolean;
  };
  dictionary: MarkerDictionary;
  /** Smallest object, as a share of the picture's area. */
  minArea: number;
}

export const DEFAULT_VISION: VisionSettings = {
  view: 'camera',
  width: 480,
  blur: 5,
  canny: { low: 60, high: 160 },
  threshold: { value: 110, adaptive: false, invert: true },
  colours: ['red', 'green', 'blue', 'yellow'],
  maskColour: 'red',
  detect: { colours: true, balls: false, shapes: false, line: false, edges: false, boundary: false, markers: true },
  dictionary: 'aruco4x4',
  minArea: 0.002,
};

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Detection {
  kind: 'colour' | 'ball' | 'shape' | 'line' | 'edge' | 'boundary' | 'marker' | 'model';
  /** "red", "triangle", "marker 7", "line", … */
  label: string;
  /** 0–1: how well it fits (classic detectors) or the model's confidence. */
  confidence: number;
  /** Centre. */
  x: number;
  y: number;
  box: Box;
  /** Marker number, for markers. */
  id?: number;
  /** For lines and edges: the angle in degrees (0 = horizontal). */
  angle?: number;
  /** Set by the tracker: the same object keeps its number from picture to picture. */
  track?: number;
  /** Estimated distance in cm, only when the camera is calibrated for this kind of object. */
  distanceCm?: number;
}

export interface VisionResult {
  width: number;
  height: number;
  detections: Detection[];
  /** The picture for the chosen view (RGBA, width × height). */
  view: Uint8ClampedArray;
  ms: number;
}

const DICTS: Record<MarkerDictionary, string> = {
  aruco4x4: 'DICT_4X4_50',
  aruco5x5: 'DICT_5X5_100',
  aruco6x6: 'DICT_6X6_250',
  apriltag36h11: 'DICT_APRILTAG_36h11',
};

/** Delete OpenCV objects when done (they live in WebAssembly memory, not the JS heap). */
function using<T>(objs: Array<{ delete(): void }>, run: () => T): T {
  try {
    return run();
  } finally {
    for (const o of objs) o.delete();
  }
}

function colourMask(cv: Cv, hsv: Cv, colour: ColourName): Cv {
  const out = cv.Mat.zeros(hsv.rows, hsv.cols, cv.CV_8UC1);
  for (const [lo, hi] of HSV_RANGES[colour]) {
    const low = new cv.Mat(hsv.rows, hsv.cols, hsv.type(), [...lo, 0]);
    const high = new cv.Mat(hsv.rows, hsv.cols, hsv.type(), [...hi, 255]);
    const part = new cv.Mat();
    cv.inRange(hsv, low, high, part);
    cv.bitwise_or(out, part, out);
    low.delete();
    high.delete();
    part.delete();
  }
  // Remove speckles and fill small holes.
  const k = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(5, 5));
  cv.morphologyEx(out, out, cv.MORPH_OPEN, k);
  cv.morphologyEx(out, out, cv.MORPH_CLOSE, k);
  k.delete();
  return out;
}

/** Each outer contour of a binary picture, with its area, box and roundness. */
function blobs(cv: Cv, mask: Cv, minPixels: number): Array<{ area: number; box: Box; circularity: number; fill: number; contour: Cv }> {
  const contours = new cv.MatVector();
  const hierarchy = new cv.Mat();
  cv.findContours(mask, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
  hierarchy.delete();
  const out: Array<{ area: number; box: Box; circularity: number; fill: number; contour: Cv }> = [];
  for (let i = 0; i < contours.size(); i++) {
    const c = contours.get(i);
    const area = cv.contourArea(c);
    if (area < minPixels) {
      c.delete();
      continue;
    }
    const r = cv.boundingRect(c);
    const perimeter = cv.arcLength(c, true);
    out.push({ area, box: { x: r.x, y: r.y, w: r.width, h: r.height }, circularity: perimeter ? Math.min(1, (4 * Math.PI * area) / (perimeter * perimeter)) : 0, fill: area / Math.max(1, r.width * r.height), contour: c });
  }
  contours.delete();
  return out.sort((a, b) => b.area - a.area);
}

const centre = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

function shapeName(sides: number, box: Box, circularity: number): string | null {
  if (sides === 3) return 'triangle';
  if (sides === 4) return Math.abs(box.w / box.h - 1) < 0.18 ? 'square' : 'rectangle';
  if (sides === 5) return 'pentagon';
  if (sides === 6) return 'hexagon';
  if (sides > 6 && circularity > 0.8) return 'circle';
  return null;
}

/** Run the pipeline on one picture. */
export function processFrame(cv: Cv, frame: Frame, s: VisionSettings): VisionResult {
  const t0 = Date.now();
  const src0 = cv.matFromImageData(frame);
  const objs: Cv[] = [src0];
  return using(objs, () => {
    // Crop, then scale to the processing width.
    let src = src0;
    if (s.crop) {
      const r = new cv.Rect(Math.round(s.crop.x * frame.width), Math.round(s.crop.y * frame.height), Math.max(1, Math.round(s.crop.w * frame.width)), Math.max(1, Math.round(s.crop.h * frame.height)));
      src = src0.roi(r);
      objs.push(src);
    }
    const scale = Math.min(1, s.width / src.cols);
    const rgba = new cv.Mat();
    objs.push(rgba);
    if (scale < 1) cv.resize(src, rgba, new cv.Size(Math.round(src.cols * scale), Math.round(src.rows * scale)), 0, 0, cv.INTER_AREA);
    else src.copyTo(rgba);
    const W = rgba.cols;
    const H = rgba.rows;
    const minPixels = Math.max(12, s.minArea * W * H);

    const rgb = new cv.Mat();
    const gray = new cv.Mat();
    const blurred = new cv.Mat();
    const hsv = new cv.Mat();
    objs.push(rgb, gray, blurred, hsv);
    cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB);
    cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
    const k = Math.max(1, s.blur | 1);
    if (k > 1) cv.GaussianBlur(gray, blurred, new cv.Size(k, k), 0);
    else gray.copyTo(blurred);
    const rgbBlur = new cv.Mat();
    objs.push(rgbBlur);
    if (k > 1) cv.GaussianBlur(rgb, rgbBlur, new cv.Size(k, k), 0);
    else rgb.copyTo(rgbBlur);
    cv.cvtColor(rgbBlur, hsv, cv.COLOR_RGB2HSV);

    let edges: Cv | null = null;
    const getEdges = () => {
      if (!edges) {
        edges = new cv.Mat();
        objs.push(edges);
        cv.Canny(blurred, edges, s.canny.low, s.canny.high);
      }
      return edges;
    };
    let thresh: Cv | null = null;
    const getThreshold = () => {
      if (!thresh) {
        thresh = new cv.Mat();
        objs.push(thresh);
        const type = s.threshold.invert ? cv.THRESH_BINARY_INV : cv.THRESH_BINARY;
        if (s.threshold.adaptive) cv.adaptiveThreshold(blurred, thresh, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, type, 21, 7);
        else cv.threshold(blurred, thresh, s.threshold.value, 255, type);
      }
      return thresh;
    };

    const detections: Detection[] = [];

    // Colours, and round blobs of them (balls).
    if (s.detect.colours || s.detect.balls)
      for (const colour of s.colours) {
        const mask = colourMask(cv, hsv, colour);
        for (const b of blobs(cv, mask, minPixels)) {
          const c = centre(b.box);
          if (s.detect.colours) detections.push({ kind: 'colour', label: colour, confidence: Math.round(b.fill * 100) / 100, ...c, box: b.box });
          // Round: a circle fills about 79 % of its box (π/4); a box or a square fills nearly all of it.
          if (s.detect.balls && b.circularity > 0.75 && b.fill < 0.88 && Math.abs(b.box.w / b.box.h - 1) < 0.3) {
            const circle = cv.minEnclosingCircle(b.contour);
            detections.push({ kind: 'ball', label: `${colour} ball`, confidence: Math.round(b.circularity * 100) / 100, x: circle.center.x, y: circle.center.y, box: b.box });
          }
          b.contour.delete();
        }
        mask.delete();
      }

    // Shapes from the edges.
    if (s.detect.shapes) {
      const closed = new cv.Mat();
      const kk = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3));
      cv.dilate(getEdges(), closed, kk);
      kk.delete();
      for (const b of blobs(cv, closed, minPixels)) {
        const approx = new cv.Mat();
        cv.approxPolyDP(b.contour, approx, 0.03 * cv.arcLength(b.contour, true), true);
        const name = shapeName(approx.rows, b.box, b.circularity);
        if (name) detections.push({ kind: 'shape', label: name, confidence: Math.round((name === 'circle' ? b.circularity : b.fill) * 100) / 100, ...centre(b.box), box: b.box });
        approx.delete();
        b.contour.delete();
      }
      closed.delete();
    }

    // A dark line on a light floor, in the bottom third (where a line follower looks).
    if (s.detect.line || s.detect.boundary) {
      const top = Math.floor((H * 2) / 3);
      const band = new cv.Rect(0, top, W, H - top);
      const roi = blurred.roi(band);
      const bin = new cv.Mat();
      if (s.detect.line) {
        cv.threshold(roi, bin, 0, 255, cv.THRESH_BINARY_INV + cv.THRESH_OTSU);
        const best = blobs(cv, bin, minPixels / 2)[0];
        if (best) {
          const box = { ...best.box, y: best.box.y + top };
          detections.push({ kind: 'line', label: 'line', confidence: Math.round(Math.min(1, best.area / (W * (H - top) * 0.05)) * 100) / 100, ...centre(box), box });
          best.contour.delete();
        }
      }
      if (s.detect.boundary) {
        cv.threshold(roi, bin, 200, 255, cv.THRESH_BINARY);
        const best = blobs(cv, bin, minPixels / 2)[0];
        if (best) {
          const box = { ...best.box, y: best.box.y + top };
          // Wide and low in the picture: the edge of the table or a taped boundary ahead.
          if (box.w > W * 0.3) detections.push({ kind: 'boundary', label: 'boundary', confidence: Math.round(Math.min(1, box.w / W) * 100) / 100, ...centre(box), box });
          best.contour.delete();
        }
      }
      bin.delete();
      roi.delete();
    }

    // Straight edges (Hough), the longest few.
    if (s.detect.edges) {
      const lines = new cv.Mat();
      cv.HoughLinesP(getEdges(), lines, 1, Math.PI / 180, 60, Math.min(W, H) / 4, 10);
      const found: Detection[] = [];
      for (let i = 0; i < lines.rows; i++) {
        const [x1, y1, x2, y2] = [lines.data32S[i * 4], lines.data32S[i * 4 + 1], lines.data32S[i * 4 + 2], lines.data32S[i * 4 + 3]] as number[];
        const len = Math.hypot(x2! - x1!, y2! - y1!);
        const box = { x: Math.min(x1!, x2!), y: Math.min(y1!, y2!), w: Math.abs(x2! - x1!), h: Math.abs(y2! - y1!) };
        found.push({ kind: 'edge', label: 'edge', confidence: Math.round(Math.min(1, len / Math.max(W, H)) * 100) / 100, x: (x1! + x2!) / 2, y: (y1! + y2!) / 2, box, angle: Math.round((Math.atan2(y2! - y1!, x2! - x1!) * 180) / Math.PI) });
      }
      lines.delete();
      detections.push(...found.sort((a, b) => b.confidence - a.confidence).slice(0, 8));
    }

    // ArUco markers and AprilTags.
    if (s.detect.markers) {
      const dict = cv.getPredefinedDictionary(cv[DICTS[s.dictionary]]);
      const params = new cv.aruco_DetectorParameters();
      const refine = new cv.aruco_RefineParameters(10, 3, true);
      const detector = new cv.aruco_ArucoDetector(dict, params, refine);
      const corners = new cv.MatVector();
      const ids = new cv.Mat();
      const rejected = new cv.MatVector();
      detector.detectMarkers(gray, corners, ids, rejected);
      for (let i = 0; i < ids.rows; i++) {
        const c = corners.get(i);
        const xs = [c.data32F[0], c.data32F[2], c.data32F[4], c.data32F[6]] as number[];
        const ys = [c.data32F[1], c.data32F[3], c.data32F[5], c.data32F[7]] as number[];
        const box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
        const id = ids.data32S[i] as number;
        detections.push({ kind: 'marker', label: `${s.dictionary === 'apriltag36h11' ? 'tag' : 'marker'} ${id}`, id, confidence: 1, x: xs.reduce((a, v) => a + v, 0) / 4, y: ys.reduce((a, v) => a + v, 0) / 4, box, angle: Math.round((Math.atan2(ys[1]! - ys[0]!, xs[1]! - xs[0]!) * 180) / Math.PI) });
        c.delete();
      }
      for (const o of [dict, params, refine, detector, corners, ids, rejected]) o.delete();
    }

    // The picture for the chosen step.
    const show = new cv.Mat();
    objs.push(show);
    if (s.view === 'gray') cv.cvtColor(gray, show, cv.COLOR_GRAY2RGBA);
    else if (s.view === 'blur') cv.cvtColor(blurred, show, cv.COLOR_GRAY2RGBA);
    else if (s.view === 'edges') cv.cvtColor(getEdges(), show, cv.COLOR_GRAY2RGBA);
    else if (s.view === 'threshold') cv.cvtColor(getThreshold(), show, cv.COLOR_GRAY2RGBA);
    else if (s.view === 'mask') {
      const m = colourMask(cv, hsv, s.maskColour);
      cv.cvtColor(m, show, cv.COLOR_GRAY2RGBA);
      m.delete();
    } else rgba.copyTo(show);

    return { width: W, height: H, detections, view: new Uint8ClampedArray(show.data), ms: Date.now() - t0 };
  });
}

// ───────── tracking and distance (plain TypeScript) ─────────

/**
 * Keeps each object's number from one picture to the next: a detection takes the number of the
 * nearest one with the same label in the last picture (within a quarter of the picture's width);
 * others get new numbers. Objects not seen for a few pictures are forgotten.
 */
export class Tracker {
  private next = 1;
  private known: Array<{ id: number; label: string; x: number; y: number; missed: number }> = [];

  update(detections: Detection[], width: number): Detection[] {
    const reach = width / 4;
    const taken = new Set<number>();
    const out = detections.map((d) => {
      let best: (typeof this.known)[number] | undefined;
      let bestD = reach;
      for (const k of this.known) {
        if (k.label !== d.label || taken.has(k.id)) continue;
        const dist = Math.hypot(k.x - d.x, k.y - d.y);
        if (dist < bestD) {
          bestD = dist;
          best = k;
        }
      }
      const id = best?.id ?? this.next++;
      taken.add(id);
      if (best) Object.assign(best, { x: d.x, y: d.y, missed: 0 });
      else this.known.push({ id, label: d.label, x: d.x, y: d.y, missed: 0 });
      return { ...d, track: id };
    });
    for (const k of this.known) if (!taken.has(k.id)) k.missed++;
    this.known = this.known.filter((k) => k.missed < 5);
    return out;
  }
}

/**
 * Distance from the camera by the pinhole model, once calibrated: show an object of known width at
 * a known distance; its width in pixels gives the camera's focal length (in pixels, at this
 * processing width). Without a calibration for an object there is no distance: uncalibrated
 * estimates are not shown as measurements.
 */
export interface Calibration {
  label: string;
  realWidthCm: number;
  focalPx: number;
  /** The processing width it was calibrated at (the focal length scales with it). */
  atWidth: number;
}

export const calibrate = (label: string, pixelWidth: number, realWidthCm: number, distanceCm: number, atWidth: number): Calibration => ({ label, realWidthCm, focalPx: (pixelWidth * distanceCm) / realWidthCm, atWidth });

export function withDistances(detections: Detection[], calibrations: Calibration[], width: number): Detection[] {
  return detections.map((d) => {
    const c = calibrations.find((x) => x.label === d.label);
    if (!c || d.box.w < 2) return d;
    const focal = c.focalPx * (width / c.atWidth);
    return { ...d, distanceCm: Math.round(((c.realWidthCm * focal) / d.box.w) * 10) / 10 };
  });
}

// ───────── steering (the stage's "steer towards" block) ─────────

/**
 * One steering step towards a target: how far it is from the middle (−1 left … 1 right) turns the
 * robot, slowing the wheel on that side; when the target is wide enough (close) or not seen, stop.
 */
export function steerStep(x: number | undefined, widthShare: number | undefined, speed: number, stopShare: number): { state: 'steering' | 'arrived' | 'lost'; left: number; right: number } {
  if (x === undefined || widthShare === undefined) return { state: 'lost', left: 0, right: 0 };
  if (widthShare >= stopShare) return { state: 'arrived', left: 0, right: 0 };
  const turn = Math.max(-1, Math.min(1, x));
  const s = Math.max(0, Math.min(100, speed));
  return { state: 'steering', left: Math.round(s * Math.min(1, 1 + turn)), right: Math.round(s * Math.min(1, 1 - turn)) };
}

