import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { calibrate, steerStep, Tracker, withDistances, type Detection } from '../src/renderer/src/vision/pipeline.js';

interface Run {
  width: number;
  height: number;
  viewBytes: number;
  viewValues: number[];
  detections: Detection[];
}
let runs: Record<string, Run>;

beforeAll(() => {
  // OpenCV.js runs in a plain Node process (it cannot start inside the test runner's environment).
  runs = JSON.parse(execFileSync(process.execPath, [join(import.meta.dirname, 'fixtures/vision-run.ts')], { encoding: 'utf8', timeout: 60_000 })) as Record<string, Run>;
}, 90_000);

describe('Tariro Vision pipeline (OpenCV.js)', () => {
  it('finds a red ball and a blue box by colour, with their centres and sizes', () => {
    const r = runs['colours']!;
    const red = r.detections.find((d) => d.kind === 'colour' && d.label === 'red')!;
    expect(red.x).toBeCloseTo(80, -1);
    expect(red.y).toBeCloseTo(120, -1);
    expect(red.box.w).toBeGreaterThan(55);
    expect(r.detections.find((d) => d.label === 'blue')!.x).toBeCloseTo(230, -1);
    // Only the round one is a ball.
    expect(r.detections.filter((d) => d.kind === 'ball').map((d) => d.label)).toEqual(['red ball']);
    expect(r.viewBytes).toBe(r.width * r.height * 4);
  });

  it('names shapes from their outlines', () => {
    const labels = runs['shapes']!.detections.map((d) => d.label);
    expect(labels).toContain('square');
    expect(labels).toContain('triangle');
  });

  it('follows a dark line in the bottom third, and sees a white boundary', () => {
    const r = runs['line']!;
    expect(r.detections.find((d) => d.kind === 'line')!.x).toBeCloseTo(210, -1);
    expect(r.detections.some((d) => d.kind === 'boundary')).toBe(true);
  });

  it('reads ArUco markers and AprilTags drawn by OpenCV, and shows the edges step', () => {
    const aruco = runs['aruco4x4']!.detections.find((d) => d.kind === 'marker')!;
    expect(aruco.id).toBe(7);
    expect(aruco.x).toBeCloseTo(160, -1);
    expect(runs['apriltag36h11']!.detections.find((d) => d.kind === 'marker')!.label).toBe('tag 12');
    expect(runs['aruco4x4']!.viewValues.every((v) => v === 0 || v === 255)).toBe(true);
  });

  it('keeps an object’s number as it moves, and gives a distance only once calibrated', () => {
    const t = new Tracker();
    const at = (x: number): Detection[] => [{ kind: 'colour', label: 'red', confidence: 1, x, y: 50, box: { x: x - 10, y: 40, w: 20, h: 20 } }];
    const a = t.update(at(100), 320)[0]!.track;
    expect(t.update(at(110), 320)[0]!.track).toBe(a);
    expect(t.update(at(300), 320)[0]!.track).not.toBe(a); // too far: a new object
    expect(withDistances(at(100), [], 320)[0]!.distanceCm).toBeUndefined();
    // A 6 cm ball, 40 px wide at 50 cm: 20 px wide is twice as far.
    expect(withDistances(at(100), [calibrate('red', 40, 6, 50, 320)], 320)[0]!.distanceCm).toBeCloseTo(100, 0);
  });

  it('steers towards a target: turns towards it, and stops when it is close or lost', () => {
    expect(steerStep(0, 10, 50, 45)).toEqual({ state: 'steering', left: 50, right: 50 });
    // Target on the right: the right wheel slows, so the robot turns right.
    const right = steerStep(0.5, 10, 50, 45);
    expect(right.left).toBeGreaterThan(right.right);
    expect(steerStep(-0.5, 10, 50, 45).right).toBeGreaterThan(steerStep(-0.5, 10, 50, 45).left);
    expect(steerStep(0, 50, 50, 45).state).toBe('arrived');
    expect(steerStep(undefined, undefined, 50, 45).state).toBe('lost');
  });
});
