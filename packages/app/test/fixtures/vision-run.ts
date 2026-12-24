/**
 * Runs Tariro Vision's pipeline on test pictures in a plain Node process (OpenCV.js cannot start
 * inside the test runner's environment) and prints the results as JSON for vision-pipeline.test.ts.
 * Run: node test/fixtures/vision-run.ts
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadOpenCv } from '../../src/renderer/src/vision/loadOpenCv.ts';
import { DEFAULT_VISION, processFrame, type VisionSettings } from '../../src/renderer/src/vision/pipeline.ts';

const { cv } = await loadOpenCv(readFileSync(join(import.meta.dirname, '../../models/opencv-4.10.0/opencv.js'), 'utf8'));

function picture(w = 320, h = 240) {
  const data = new Uint8ClampedArray(w * h * 4).fill(225);
  return {
    data,
    width: w,
    height: h,
    fill(test: (x: number, y: number) => boolean, rgb: [number, number, number]) {
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (test(x, y)) data.set([...rgb, 255], (y * w + x) * 4);
    },
  };
}
const only = (detect: Partial<VisionSettings['detect']>, more: Partial<VisionSettings> = {}): VisionSettings => ({
  ...DEFAULT_VISION,
  width: 320,
  detect: { colours: false, balls: false, shapes: false, line: false, edges: false, boundary: false, markers: false, ...detect },
  ...more,
});
const summary = (r: ReturnType<typeof processFrame>) => ({ width: r.width, height: r.height, viewBytes: r.view.length, viewValues: [...new Set(Array.from(r.view.filter((_, i) => i % 4 === 0)))].slice(0, 5), detections: r.detections });

const out: Record<string, unknown> = {};

const colours = picture();
colours.fill((x, y) => (x - 80) ** 2 + (y - 120) ** 2 < 30 ** 2, [220, 20, 20]);
colours.fill((x, y) => x > 200 && x < 260 && y > 60 && y < 110, [20, 60, 220]);
out['colours'] = summary(processFrame(cv, colours, only({ colours: true, balls: true }, { colours: ['red', 'blue'] })));

const shapes = picture();
shapes.fill((x, y) => x > 30 && x < 100 && y > 60 && y < 130, [30, 30, 30]);
shapes.fill((x, y) => y > 60 && y < 140 && Math.abs(x - 200) < (y - 60) * 0.6, [30, 30, 30]);
out['shapes'] = summary(processFrame(cv, shapes, only({ shapes: true })));

const line = picture();
line.fill((x) => x > 200 && x < 220, [15, 15, 15]);
line.fill((_, y) => y > 220, [255, 255, 255]);
out['line'] = summary(processFrame(cv, line, only({ line: true, boundary: true })));

for (const [dict, cvDict, id] of [['aruco4x4', 'DICT_4X4_50', 7], ['apriltag36h11', 'DICT_APRILTAG_36h11', 12]] as const) {
  const m = new cv.Mat();
  cv.getPredefinedDictionary(cv[cvDict]).generateImageMarker(id, 120, m, 1);
  const p = picture();
  for (let y = 0; y < 120; y++)
    for (let x = 0; x < 120; x++) {
      const v = m.ucharAt(y, x);
      p.data.set([v, v, v, 255], ((y + 60) * 320 + x + 100) * 4);
    }
  m.delete();
  out[dict] = summary(processFrame(cv, p, only({ markers: true }, { view: 'edges', dictionary: dict })));
}

process.stdout.write(JSON.stringify(out));
