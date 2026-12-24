/**
 * The IR obstacle alarm example: its workbench is wired right for its blocks, and in the simulator
 * the LED and buzzer answer a hand in front of the sensor.
 */
import { describe, expect, it } from 'vitest';
import { analyseLayout, checkWiring, CircuitSimulator, generateArduino, getBoard, unpackProgram, VmRun } from '@tariro-studio/core';
import { compileVm, createRegistry, EXAMPLES } from '../src/index.js';

const board = getBoard('malkon-one');
const ex = EXAMPLES.find((e) => e.name === 'ir-obstacle-alarm')!;

describe('IR obstacle alarm example', { timeout: 30_000 }, () => {
  it('has a workbench with no wiring problems', () => {
    expect(ex).toBeDefined();
    const analysis = analyseLayout(ex.layout!, board);
    expect(analysis.problems).toEqual([]);
    const { pins, code } = generateArduino(ex.workspace, board, createRegistry());
    expect(checkWiring(pins ?? [], ex.layout!, board)).toEqual([]);
    expect(code).toContain('digitalRead(7)');
  });

  it('lights the LED and beeps while something is close, and goes quiet when it moves away', async () => {
    const compiled = compileVm(ex.workspace, board);
    expect(compiled.problems).toEqual([]);
    const sim = new CircuitSimulator(analyseLayout(ex.layout!, board).circuit, board);
    // Simulated time: clear until 0.5 s, a hand 5 cm away (inside the 15 cm range) until 1.5 s, then 40 cm away.
    let clock = 0;
    let printed = '';
    const seen: Record<'clear' | 'near' | 'away', Array<{ led: number; buzzer: number; printed: string }>> = { clear: [], near: [], away: [] };
    const run = new VmRun(unpackProgram(compiled.bytes!), {
      io: sim,
      now: () => clock,
      sleep: async (d) => {
        clock += d;
        const phase = clock < 500 ? 'clear' : clock < 1500 ? 'near' : 'away';
        const pins = sim.getState().pins;
        seen[phase].push({ led: (pins['D13']?.volts ?? 0) > 2 ? 1 : 0, buzzer: (pins['D8']?.volts ?? 0) > 2 ? 1 : 0, printed });
        sim.setInput('ir', clock < 500 ? 1 : clock < 1500 ? 5 / 60 : 40 / 60);
        if (clock > 2500) run.stop();
      },
      print: (s) => (printed += s),
    });
    await run.run(200_000);

    // Nothing in front of it: the ready message only, LED and buzzer off.
    expect(seen.clear.every((s) => s.led === 0 && s.buzzer === 0)).toBe(true);
    expect(seen.clear.at(-1)!.printed).toBe('IR alarm ready: bring your hand close to the sensor\n');
    // A hand close: the LED lights (after the first step), the buzzer beeps on and off, the message prints.
    expect(seen.near.slice(2).every((s) => s.led === 1)).toBe(true);
    expect(seen.near.map((s) => s.buzzer)).toEqual(expect.arrayContaining([0, 1]));
    expect(seen.near.at(-1)!.printed).toContain('Something is in front of me!');
    // The hand moves away: quiet again.
    expect(seen.away.slice(3).every((s) => s.led === 0 && s.buzzer === 0)).toBe(true);
  });
});
