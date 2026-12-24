/**
 * Runs a YOLO ONNX model (path in the first argument) with OpenCV.js in a plain Node process, on a
 * drawn stop sign, and prints what it finds as JSON for vision-yolo.test.ts. The model is not in the
 * repository (YOLO models are AGPL-3.0); the test runs when TARIRO_YOLO_MODEL names one.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadOpenCv } from '../../src/renderer/src/vision/loadOpenCv.ts';
import { loadYolo, readYoloInfo, runYolo } from '../../src/renderer/src/vision/yolo.ts';

const { cv } = await loadOpenCv(readFileSync(join(import.meta.dirname, '../../models/opencv-4.10.0/opencv.js'), 'utf8'));
const bytes = new Uint8Array(readFileSync(process.argv[2]!));
const info = readYoloInfo(bytes);
const net = loadYolo(cv, bytes);
const W = 640;
const H = 480;
const m = new cv.Mat(H, W, cv.CV_8UC4, new cv.Scalar(200, 210, 220, 255));
const octagon = (r: number) => {
  const pts: number[] = [];
  for (let i = 0; i < 8; i++) {
    const a = Math.PI / 8 + (i * Math.PI) / 4;
    pts.push(Math.round(170 + r * Math.cos(a)), Math.round(180 + r * Math.sin(a)));
  }
  const v = new cv.MatVector();
  v.push_back(cv.matFromArray(8, 1, cv.CV_32SC2, pts));
  return v;
};
// A stop sign on a pole: a red octagon with a white rim and "STOP".
cv.rectangle(m, new cv.Point(164, 180), new cv.Point(176, H), new cv.Scalar(120, 120, 120, 255), -1);
cv.fillPoly(m, octagon(95), new cv.Scalar(255, 255, 255, 255));
cv.fillPoly(m, octagon(87), new cv.Scalar(200, 20, 30, 255));
cv.putText(m, 'STOP', new cv.Point(98, 200), cv.FONT_HERSHEY_SIMPLEX, 1.9, new cv.Scalar(255, 255, 255, 255), 7);
const t = Date.now();
const detections = runYolo(cv, net, { data: new Uint8ClampedArray(m.data), width: W, height: H }, info, 0.5);
process.stdout.write(JSON.stringify({ info: { classes: info.names.length, size: info.size, first: info.names[0] }, ms: Date.now() - t, detections }));
