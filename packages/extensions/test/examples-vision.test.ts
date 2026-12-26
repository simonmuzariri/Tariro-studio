/**
 * The vision, AI and machine-learning examples that reach the hardware: each Stage program runs
 * with what the camera or microphone would report, and the board gets the moves it should
 * (servo angles, LEDs, buzzer). The board-side machine-learning programs are compiled by the
 * golden tests.
 */
import { describe, expect, it } from 'vitest';
import { CreativeRuntime, getBoard, type StageBoardHandler } from '@tariro-studio/core';
import { EXAMPLES, stageBoardHandlers, type StageBoardIO } from '../src/index.js';

const tariro = getBoard('tariro');
const example = (name: string) => EXAMPLES.find((e) => e.name === name)!;

/** The camera and microphone blocks, answering what the test says the computer sees or hears. */
function senses(world: { seen?: string[]; x?: number; marker?: number; ai?: string; pose?: Record<string, number>; body?: boolean; loudness?: number }): Record<string, StageBoardHandler> {
  return {
    cv_start: { kind: 'statement', run: () => undefined },
    ai_video: { kind: 'statement', run: () => undefined },
    cv_seen: { kind: 'value', run: (ctx) => (world.seen ?? []).includes(ctx.field('WHAT')) },
    cv_property: { kind: 'value', run: () => world.x ?? 0 },
    cv_marker_number: { kind: 'value', run: () => world.marker ?? -1 },
    ai_is: { kind: 'value', run: (ctx) => world.ai === ctx.field('CLASS') },
    ai_body_seen: { kind: 'value', run: () => !!world.body },
    ai_pose_y: { kind: 'value', run: (ctx) => world.pose?.[ctx.field('POINT')] ?? 0 },
    ai_loudness: { kind: 'value', run: () => world.loudness ?? 0 },
  };
}

function run(name: string, world: Parameters<typeof senses>[0], ms = 600) {
  const log: string[] = [];
  const io: StageBoardIO = {
    digitalWrite: (p, on) => void log.push(`${p}=${on ? 1 : 0}`),
    analogWrite: (p, v) => void log.push(`${p}~${v}`),
    servoWrite: (p, a) => void log.push(`${p}^${a}`),
    digitalRead: () => false,
    analogRead: () => 0,
  };
  const rt = new CreativeRuntime(example(name).stage!, { board: { ...stageBoardHandlers(io, tariro), ...senses(world) } });
  rt.greenFlag();
  for (let t = 0; t < ms; t += 33) rt.step(33);
  expect(rt.problems).toEqual([]);
  const say = rt.view().sprites[0]?.say?.text ?? '';
  return { log, say };
}

describe('vision, AI and ML examples drive the hardware', () => {
  it('colour sorter: blue points the servo at the right bin and lights the LED blue', () => {
    const { log, say } = run('cv-colour-sorter', { seen: ['blue'] });
    expect(log).toContain('2^150');
    expect(log).toEqual(expect.arrayContaining(['3~0', '10~0', '11~255']));
    expect(say).toBe('Blue: right bin');
  });

  it('ball tracker: the servo turns towards the ball and the LED shows it is locked on', () => {
    // A ball at x = 80 (right of the middle): 90 − 80 / 4 = 70°.
    const { log } = run('cv-ball-tracker', { seen: ['red ball'], x: 80 });
    expect(log).toContain('2^70');
    expect(log).toContain('13=1');
  });

  it('marker key: marker 7 opens the door; another marker sounds the buzzer', () => {
    const open = run('cv-marker-door', { seen: ['marker 7'], marker: 7 });
    expect(open.log).toEqual(expect.arrayContaining(['2^100', '10=1']));
    const wrong = run('cv-marker-door', { marker: 3 });
    expect(wrong.log).toEqual(expect.arrayContaining(['13=1', '12=1']));
    expect(wrong.log).not.toContain('2^100');
  });

  it('recycling sorter: the model’s class picks the bin', () => {
    expect(run('ai-recycling-sorter', { ai: 'Paper' }).log).toContain('2^90');
    expect(run('ai-recycling-sorter', { ai: 'Metal' }).log).toContain('2^150');
    expect(example('ai-recycling-sorter').ai?.classes.map((c) => c.name)).toEqual(['Plastic', 'Paper', 'Metal', 'Empty']);
  });

  it('hand light: right hand above the head switches the light on, left hand off', () => {
    expect(run('ai-hand-light', { body: true, pose: { nose: 40, 'right wrist': 120, 'left wrist': -50 } }).log).toContain('13=1');
    expect(run('ai-hand-light', { body: true, pose: { nose: 40, 'right wrist': -50, 'left wrist': 120 } }).log).toContain('13=0');
    expect(run('ai-hand-light', { body: false, pose: { nose: 40, 'right wrist': 120 } }).log).not.toContain('13=1');
  });

  it('noise meter: quiet is green; too loud is red with a beep', () => {
    expect(run('ai-noise-meter', { loudness: 20 }).log).toEqual(expect.arrayContaining(['3~0', '10~255']));
    const loud = run('ai-noise-meter', { loudness: 90 });
    expect(loud.log).toEqual(expect.arrayContaining(['3~255', '12=1']));
    expect(loud.say).toBe('Too loud! Shh…');
  });

  it('machine-learning examples come with their models and run on the board (uploaded)', () => {
    for (const name of ['ml-night-light', 'ml-weather-alarm']) {
      const e = example(name);
      expect(e.dataModels?.length).toBe(1);
      expect(e.extensions).toContain('ml');
      expect(JSON.stringify(e.workspace)).toContain('"type":"ml_');
    }
    expect(example('ml-night-light').dataModels![0]!.kind).toBe('predict');
    expect(example('ml-weather-alarm').dataModels![0]!.classes).toEqual(['sunny', 'cloudy', 'raining']);
  });
});
