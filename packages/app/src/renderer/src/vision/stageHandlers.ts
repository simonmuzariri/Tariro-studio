import type { StageBoardHandler } from '@tariro-studio/core';
import { vision } from './engine';
import { steerStep, type VisionSettings } from './pipeline';

/** What "start Tariro Vision looking for …" sets (the same as the Vision panel's presets). */
const PRESETS: Record<string, VisionSettings['detect']> = {
  targets: { colours: true, balls: false, shapes: true, line: false, edges: false, boundary: false, markers: false },
  balls: { colours: false, balls: true, shapes: false, line: false, edges: false, boundary: false, markers: false },
  line: { colours: false, balls: false, shapes: false, line: true, edges: false, boundary: true, markers: false },
  markers: { colours: false, balls: false, shapes: false, line: false, edges: false, boundary: false, markers: true },
};

/** Stage coordinates (−240…240 left to right, −180…180 bottom to top), like the other AI blocks. */
const stageX = (x: number) => Math.round((x / Math.max(1, vision.snapshot.width)) * 480 - 240);
const stageY = (y: number) => Math.round(180 - (y / Math.max(1, vision.snapshot.height)) * 360);

/** The board's motor blocks, which "steer towards" drives (through the safety layer, like any motor block). */
export interface VisionMotors {
  run?: StageBoardHandler | undefined;
  stop?: StageBoardHandler | undefined;
}

/** The Computer Vision blocks on the stage (they read Tariro Vision's engine). */
export function visionStageHandlers(motors: VisionMotors = {}): Record<string, StageBoardHandler> {
  const drive = (motor: 'A' | 'B', speed: number) => {
    if (motors.run?.kind !== 'statement') throw new Error('Steering needs the Tariro motors: choose the Tariro board.');
    motors.run.run({ field: (f) => (f === 'MOTOR' ? motor : 'FORWARD'), number: () => speed });
  };
  const stopBoth = () => {
    if (motors.stop?.kind !== 'statement') throw new Error('Steering needs the Tariro motors: choose the Tariro board.');
    motors.stop.run({ field: () => 'BOTH', number: () => 0 });
  };
  const prediction = () => {
    const p = vision.snapshot.prediction;
    return p && p.confidence >= 0.6 ? p : null;
  };
  return {
    cv_start: {
      kind: 'statement',
      run: (ctx) => {
        const preset = PRESETS[ctx.field('PRESET')];
        if (preset) vision.update({ detect: preset });
        if (!vision.isRunning) void vision.start();
      },
    },
    cv_stop: { kind: 'statement', run: () => vision.stop() },
    cv_running: { kind: 'value', run: () => vision.healthy },
    cv_capture: { kind: 'statement', run: () => void vision.capture() },
    cv_seen: { kind: 'value', run: (ctx) => !!vision.find(ctx.field('WHAT')) || prediction()?.label === ctx.field('WHAT') },
    cv_count: { kind: 'value', run: (ctx) => vision.count(ctx.field('WHAT')) },
    cv_property: {
      kind: 'value',
      run: (ctx) => {
        const d = vision.find(ctx.field('WHAT'));
        const prop = ctx.field('PROP');
        if (!d) return prop === 'dist' || prop === 'track' ? -1 : 0;
        const { width, height } = vision.snapshot;
        switch (prop) {
          case 'x':
            return stageX(d.x);
          case 'y':
            return stageY(d.y);
          case 'w':
            return Math.round((d.box.w / Math.max(1, width)) * 1000) / 10;
          case 'h':
            return Math.round((d.box.h / Math.max(1, height)) * 1000) / 10;
          case 'conf':
            return Math.round(d.confidence * 100);
          case 'dist':
            return d.distanceCm ?? -1;
          default:
            return d.track ?? -1;
        }
      },
    },
    cv_marker_number: {
      kind: 'value',
      run: () => {
        const ids = vision.snapshot.detections.filter((d) => d.kind === 'marker' && d.id !== undefined).map((d) => d.id!);
        return ids.length ? Math.min(...ids) : -1;
      },
    },
    cv_model_use: { kind: 'statement', run: (ctx) => vision.useModel(ctx.field('MODEL')) },
    cv_model_class: { kind: 'value', run: () => prediction()?.label ?? '' },
    cv_model_confidence: { kind: 'value', run: () => Math.round((vision.snapshot.prediction?.confidence ?? 0) * 100) },
    cv_steer: {
      kind: 'statement',
      run: (ctx) => {
        const d = vision.healthy ? vision.find(ctx.field('WHAT')) : undefined;
        const { width } = vision.snapshot;
        const step = steerStep(d ? d.x / Math.max(1, width) * 2 - 1 : undefined, d ? (d.box.w / Math.max(1, width)) * 100 : undefined, ctx.number('SPEED', 40), ctx.number('STOP', 45));
        if (step.state !== 'steering') return stopBoth();
        drive('A', step.left);
        drive('B', step.right);
      },
    },
  };
}

/** Whether a stage uses any Computer Vision block. */
export const usesVision = (workspaces: unknown[]): boolean => JSON.stringify(workspaces).includes('"type":"cv_');
