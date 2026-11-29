import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeYolo, iou, letterbox, nms, parseNames, readYoloInfo } from '../src/renderer/src/vision/yolo.js';
import type { Detection } from '../src/renderer/src/vision/pipeline.js';

const opts = (names: string[], width = 640, height = 480) => ({ minConfidence: 0.3, iou: 0.45, names, letterbox: letterbox(width, height, 640), width, height });

describe('YOLO object detection', () => {
  it('decodes YOLOv5 output (boxes × [x, y, w, h, objectness, classes…]) and drops overlapping boxes', () => {
    const rows = [
      [100, 100, 40, 40, 0.9, 0.1, 0.8], // ball, strong
      [102, 101, 42, 40, 0.8, 0.1, 0.7], // the same ball, weaker: dropped
      [300, 200, 80, 60, 0.95, 0.9, 0.05], // robot
      [500, 400, 10, 10, 0.2, 0.9, 0.1], // weak: dropped
    ];
    const d = decodeYolo(new Float32Array(rows.flat()), [1, rows.length, 7], { ...opts(['robot', 'ball']), layout: 'v5' });
    expect(d.map((x) => x.label).sort()).toEqual(['ball', 'robot']);
    const ball = d.find((x) => x.label === 'ball')!;
    expect(ball.confidence).toBeCloseTo(0.72, 2);
    expect(ball.box).toEqual({ x: 80, y: 80, w: 40, h: 40 });
    expect(ball.x).toBe(100);
  });

  it('decodes YOLOv8 output (channels first: [x, y, w, h, classes…] × boxes)', () => {
    // Two boxes, two classes, transposed.
    const boxes = [
      [320, 240, 64, 64, 0.1, 0.85],
      [100, 50, 20, 30, 0.6, 0.2],
    ];
    const data = new Float32Array(6 * 2);
    boxes.forEach((b, i) => b.forEach((v, k) => (data[k * 2 + i] = v)));
    const d = decodeYolo(data, [1, 6, 2], { ...opts(['person', 'stop sign']), layout: 'v8' });
    expect(d.map((x) => `${x.label} ${x.confidence}`)).toEqual(['stop sign 0.85', 'person 0.6']);
  });

  it('maps boxes back through the letterbox (a 1280 × 960 picture in a 640 input is scaled by ½)', () => {
    const d = decodeYolo(new Float32Array([320, 240, 100, 50, 1, 1]), [1, 1, 6], { ...opts(['thing'], 1280, 960), layout: 'v5' });
    expect(d[0]!.x).toBe(640);
    expect(d[0]!.box.w).toBe(200);
  });

  it('tells YOLOv5 and YOLOv8 outputs apart by their shape', () => {
    // [1, 25200, 6] (v5, one class) and [1, 5, 8400] (v8, one class): one box each, the rest empty.
    const v5 = new Float32Array(25200 * 6);
    v5.set([320, 240, 50, 50, 0.9, 0.9]);
    expect(decodeYolo(v5, [1, 25200, 6], opts(['a']))).toHaveLength(1);
    const v8 = new Float32Array(5 * 8400);
    [320, 240, 50, 50, 0.9].forEach((v, k) => (v8[k * 8400] = v));
    expect(decodeYolo(v8, [1, 5, 8400], opts(['a']))).toHaveLength(1);
  });

  it('measures overlap, keeps the strongest of each class, and reads class names', () => {
    expect(iou({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 0, w: 10, h: 10 })).toBeCloseTo(1 / 3);
    const kept = nms(
      [
        { cls: 0, score: 0.5, x: 0, y: 0, w: 10, h: 10 },
        { cls: 0, score: 0.9, x: 1, y: 0, w: 10, h: 10 },
        { cls: 1, score: 0.4, x: 1, y: 0, w: 10, h: 10 },
      ],
      0.45,
    );
    expect(kept.map((k) => k.score)).toEqual([0.9, 0.4]);
    expect(parseNames('path: .\nnames: ["red", "blue"]\n')).toEqual(['red', 'blue']);
    expect(parseNames('names:\n  0: ball\n  1: goal\n')).toEqual(['ball', 'goal']);
    expect(parseNames('cup\nbottle\n')).toEqual(['cup', 'bottle']);
    const meta = new TextEncoder().encode("\x00\x01stride\x04names\x10{0: 'person', 1: 'stop sign'}imgsz[320, 320]");
    expect(readYoloInfo(meta)).toEqual({ names: ['person', 'stop sign'], size: 320 });
  });

  const model = process.env['TARIRO_YOLO_MODEL'];
  it.skipIf(!model || !existsSync(model))('runs a real YOLO model with OpenCV’s DNN module and finds a stop sign', () => {
    const r = JSON.parse(execFileSync(process.execPath, [join(import.meta.dirname, 'fixtures/yolo-run.ts'), model!], { encoding: 'utf8', timeout: 120_000 })) as { info: { classes: number; size: number; first: string }; detections: Detection[] };
    expect(r.info.classes).toBe(80);
    expect(r.info.first).toBe('person');
    const stop = r.detections.find((d) => d.label === 'stop sign')!;
    expect(stop.confidence).toBeGreaterThan(0.8);
    expect(stop.x).toBeCloseTo(170, -1);
    expect(stop.y).toBeCloseTo(180, -1);
    expect(stop.box.w).toBeGreaterThan(150);
    expect(r.detections.every((d) => d.confidence >= 0.5)).toBe(true);
  }, 150_000);
});
