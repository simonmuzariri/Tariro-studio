/** Phase 7f: practice faults change the circuit, and the circuit check leaves them to be found. */
import { describe, expect, it } from 'vitest';
import { analyseLayout, checkWiring, CircuitSimulator, generateArduino, getBoard, type CircuitLayout } from '@tariro-studio/core';
import { createRegistry, EXAMPLES } from '../src/index.js';

const uno = getBoard('arduino-uno');
const ex = EXAMPLES.find((e) => e.name === 'find-the-fault')!;
const lit = async (layout: CircuitLayout) => {
  const sim = new CircuitSimulator(analyseLayout(layout, uno).circuit, uno);
  await sim.digitalWrite(13, true);
  return sim.getState().parts['led']!.level;
};

describe('practice faults', () => {
  it('"Find the fault": a loose GND wire keeps the LED dark; pushed in, it lights', async () => {
    const layout = ex.layout!;
    expect(await lit(layout)).toBeLessThan(0.01);
    const fixed = { ...layout, wires: layout.wires.map(({ fault: _f, ...w }) => (void _f, w)) };
    expect(await lit(fixed)).toBeGreaterThan(0.5);
    // The circuit check does not give it away: as built, the circuit is right.
    expect(checkWiring(generateArduino(ex.workspace, uno, createRegistry()).pins ?? [], layout, uno)).toEqual([]);
  });

  it('a broken part passes no current; a shorted LED takes the current and stays dark', async () => {
    const base = { ...ex.layout!, wires: ex.layout!.wires.map(({ fault: _f, ...w }) => (void _f, w)) };
    const withFault = (id: string, fault: 'open' | 'short') => ({ ...base, parts: base.parts.map((p) => (p.id === id ? { ...p, fault } : p)) });
    expect(await lit(withFault('resistor', 'open'))).toBeLessThan(0.01);
    const shorted = new CircuitSimulator(analyseLayout(withFault('led', 'short'), uno).circuit, uno);
    await shorted.digitalWrite(13, true);
    expect(shorted.getState().parts['led']!.level).toBeLessThan(0.01);
    expect(shorted.getState().pins['D13']!.milliamps).toBeGreaterThan(18); // 5 V across the 220 Ω alone
  });
});
