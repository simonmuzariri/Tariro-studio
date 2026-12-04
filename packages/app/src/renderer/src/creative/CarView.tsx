import { useEffect, useRef, useState } from 'react';
import type { StageBlockContext, StageBoardHandler } from '@tariro-studio/core';
import { camera } from '../ai/camera';
import { vision } from '../vision/engine';
import type { AiSession } from './aiSession';

/** The last move the stage sent the robot, for the AI car's view ("Sent: turn left at 55 %"). */
export class CommandLog {
  text = '';
  at = 0;
  set(text: string): void {
    this.text = text;
    this.at = performance.now();
  }
}

const words = (v: string) => v.toLowerCase().replace(/_/g, ' ');

/** A board block in plain words, or '' for blocks that do not move the robot. */
export function describeCommand(type: string, ctx: StageBlockContext): string {
  const speed = () => `${Math.round(ctx.number('SPEED', 0))} %`;
  switch (type) {
    case 'tariro_drive':
      return `${words(ctx.field('MOVE'))} at ${speed()}`;
    case 'tariro_motor_run':
      return `motor ${ctx.field('MOTOR')} ${words(ctx.field('DIRECTION'))} at ${speed()}`;
    case 'tariro_motor_stop':
    case 'robot_stop':
      return 'stop';
    case 'robot_go':
      return `keep moving ${words(ctx.field('DIR'))} at ${speed()}`;
    case 'robot_move':
      return `move ${words(ctx.field('DIR'))} ${ctx.number('AMOUNT', 0)} ${ctx.field('UNIT') === 'SECONDS' ? 's' : 'cm'}`;
    case 'robot_turn':
      return `turn ${words(ctx.field('DIR'))} ${ctx.number('DEG', 0)}°`;
    case 'robot_gripper':
      return `${words(ctx.field('STATE'))} the gripper`;
    case 'act_servo':
      return `servo on pin ${ctx.field('PIN')} to ${Math.round(ctx.number('ANGLE', 0))}°`;
    case 'cv_steer':
      return `steer towards ${ctx.field('WHAT')}`;
    case 'ai_colour_follow':
      return `follow ${ctx.field('COLOUR')}`;
    default:
      return '';
  }
}

/** The same handlers, each move also written to the log. */
export function logCommands(handlers: Record<string, StageBoardHandler>, log: CommandLog): Record<string, StageBoardHandler> {
  return Object.fromEntries(
    Object.entries(handlers).map(([type, h]) => {
      if (h.kind !== 'statement') return [type, h];
      return [
        type,
        {
          kind: 'statement',
          run: (ctx: StageBlockContext) => {
            const text = describeCommand(type, ctx);
            if (text) log.set(text);
            return h.run(ctx);
          },
        } satisfies StageBoardHandler,
      ];
    }),
  );
}

/** What the AI sees now, in a few words. */
function seeing(session: AiSession | null): string {
  if (vision.isRunning) {
    if (!vision.healthy) return 'no pictures';
    const s = vision.snapshot;
    const parts = s.detections.slice(0, 3).map((d) => `${d.label} ${d.x < s.width / 3 ? 'left' : d.x > (s.width * 2) / 3 ? 'right' : 'ahead'}`);
    if (s.prediction && s.prediction.confidence >= 0.6) parts.unshift(`${s.prediction.label} (${Math.round(s.prediction.confidence * 100)} %)`);
    return parts.join(', ') || 'nothing yet';
  }
  if (session) {
    if (session.stalled) return 'no pictures';
    const label = session.label;
    const colours = Object.entries(session.detectors?.latest.colours ?? {})
      .filter(([, c]) => c?.seen)
      .map(([name]) => name);
    return [label, ...colours].filter(Boolean).join(', ') || 'nothing yet';
  }
  return 'the camera is off';
}

/**
 * The AI car's view under the stage while it runs: the camera picture with what Tariro Vision
 * found boxed, what the AI sees in words, and the last move sent to the robot.
 */
export function CarView({ log, session }: { log: CommandLog; session: () => AiSession | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [text, setText] = useState({ sees: '', sent: '' });

  useEffect(() => {
    let raf = 0;
    let lastText = 0;
    const draw = (now: number) => {
      const c = canvas.current;
      const v = camera.video;
      if (c && v.videoWidth > 0) {
        const g = c.getContext('2d')!;
        const w = c.width;
        const h = Math.round((w * v.videoHeight) / v.videoWidth);
        if (c.height !== h) c.height = h;
        g.drawImage(v, 0, 0, w, h);
        if (vision.isRunning) {
          const s = vision.snapshot;
          const k = w / Math.max(1, s.width);
          g.lineWidth = 2;
          g.font = '600 11px system-ui, sans-serif';
          for (const d of s.detections.slice(0, 8)) {
            g.strokeStyle = '#e50914';
            g.strokeRect(d.box.x * k, d.box.y * k, d.box.w * k, d.box.h * k);
            g.fillStyle = '#e50914';
            g.fillText(d.label, d.box.x * k + 3, Math.max(11, d.box.y * k - 3));
          }
        }
      }
      if (now - lastText > 150) {
        lastText = now;
        const sent = log.text ? `${log.text}${now - log.at > 1500 ? ' (still)' : ''}` : 'nothing yet';
        setText((t) => {
          const sees = seeing(session());
          return t.sees === sees && t.sent === sent ? t : { sees, sent };
        });
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [log, session]);

  return (
    <div className="car-view" data-testid="car-view">
      <canvas ref={canvas} width={160} height={120} aria-label="What the car's camera sees" />
      <dl>
        <dt>Sees</dt>
        <dd data-testid="car-sees">{text.sees}</dd>
        <dt>Sent</dt>
        <dd data-testid="car-sent">{text.sent}</dd>
      </dl>
    </div>
  );
}
