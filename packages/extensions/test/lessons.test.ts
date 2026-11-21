/** Phase 9a: every lesson can be finished, and its checks see what the learner did. */
import { describe, expect, it } from 'vitest';
import { checkWiring, generateArduino, getBoard, layoutFromCircuit, LESSONS, lessonById, lessonProgress, type BoardDefinition, type LessonCheck, type LessonEvent, type LessonState, type WorkspaceJson } from '@tariro-studio/core';
import { createRegistry, deriveCircuit, EXAMPLES } from '../src/index.js';
import { block, forever, n, program, wait, workspace } from '../src/build.js';

const registry = createRegistry();
const uno = getBoard('arduino-uno');

function state(ws: WorkspaceJson, board: BoardDefinition, opts: { bench?: boolean; events?: LessonEvent[] } = {}): LessonState {
  const pins = generateArduino(ws, board, registry).pins ?? [];
  const layout = opts.bench ? { ...layoutFromCircuit(deriveCircuit(ws, board).circuit, board).layout, board: true, breadboard: true } : undefined;
  return { board, workspace: ws, pins, layout, wiring: layout ? checkWiring(pins, layout, board) : [], events: new Set(opts.events ?? []) };
}

const blink = EXAMPLES.find((e) => e.name === 'blink')!.workspace;
const led = (pin: string, on: boolean) => block('basic_led', { fields: { PIN: pin, STATE: on ? 'ON' : 'OFF' } });

describe('lessons', () => {
  it('every block a lesson asks for exists', () => {
    const known = new Set(registry.blocks().map((b) => b.type));
    const types = (c: LessonCheck): string[] => (c.kind === 'block' ? [c.type, ...(c.inside ? [c.inside] : [])] : c.kind === 'any' ? c.of.flatMap(types) : []);
    for (const l of LESSONS) for (const s of l.steps) for (const c of s.checks) for (const t of types(c)) expect(known.has(t) || t === 'controls_if', `${l.id}: ${t}`).toBe(true);
  });

  it('Blink: each step ticks as the program grows, and it is complete once the simulator lights the LED', () => {
    const lesson = lessonById('blink')!;
    const empty = workspace([program(forever())]);
    expect(lessonProgress(lesson, state(empty, uno)).current).toBe(1); // "forever" is there already
    expect(lessonProgress(lesson, state(blink, uno)).current).toBe(3);
    const done = lessonProgress(lesson, state(blink, uno, { events: ['ledLit'] }));
    expect(done.complete).toBe(true);
    // A step stays done once done, even if the program changes later.
    expect(lessonProgress(lesson, state(empty, uno), new Set([0, 1, 2])).current).toBe(3);
  });

  it('The LED circuit: the blocks, the bench built from them, a clean check and a lit LED complete it', () => {
    const p = lessonProgress(lessonById('led-circuit')!, state(blink, uno, { bench: true, events: ['ledLit'] }));
    expect(p.steps.map((s) => s.checks)).toEqual([[true, true], [true], [true, true], [true], [true]]);
    expect(p.complete).toBe(true);
    expect(lessonProgress(lessonById('led-circuit')!, state(blink, uno)).current).toBe(1); // nothing on the bench yet
  });

  it('The button: reading the button inside the loop and lighting the LED in then/else', () => {
    const ws = workspace([
      program(
        forever(
          block('controls_if', {
            extraState: { hasElse: true },
            inputs: { IF0: block('sensor_button_pressed', { fields: { PIN: '2' } }) },
            do: { DO0: [led('13', true)], ELSE: [led('13', false)] },
          }),
        ),
      ),
    ]);
    const p = lessonProgress(lessonById('button')!, state(ws, uno, { bench: true, events: ['ledLit'] }));
    expect(p.steps.map((s) => s.checks)).toEqual([[true, true], [true, true], [true, true, true], [true]]);
    expect(p.complete).toBe(true);
    // The button read once, outside the loop, does not tick the first step.
    const outside = workspace([program(block('controls_if', { inputs: { IF0: block('sensor_button_pressed', { fields: { PIN: '2' } }) } }), forever())]);
    expect(lessonProgress(lessonById('button')!, state(outside, uno)).steps[0]!.checks).toEqual([false, false]);
  });

  it('Traffic lights: three output pins with waits', () => {
    const ws = workspace([program(forever(led('12', true), wait(3), led('12', false), led('11', true), wait(1), led('11', false), led('10', true), wait(3), led('10', false)))]);
    expect(lessonProgress(lessonById('traffic-lights')!, state(ws, uno, { events: ['ledLit'] })).complete).toBe(true);
    expect(lessonProgress(lessonById('traffic-lights')!, state(blink, uno)).current).toBe(0); // only one pin
  });

  it('Driving the Tariro completes with Verify; uploading is optional (no robot needed)', () => {
    const tariro = getBoard('tariro');
    const ws = workspace([program(block('tariro_drive', { fields: { MOVE: 'FORWARD' }, inputs: { SPEED: n(60) } }), wait(2), block('tariro_motor_stop', { fields: { MOTOR: 'BOTH' } }))]);
    const lesson = lessonById('drive-tariro')!;
    expect(lessonProgress(lesson, state(ws, uno, { events: ['verified'] })).current).toBe(0); // not the Tariro yet
    const p = lessonProgress(lesson, state(ws, tariro, { events: ['verified'] }));
    expect(p.current).toBe(3);
    expect(p.complete).toBe(true);
  });
});
