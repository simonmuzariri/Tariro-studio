/** The robot car's two IR distance sensors (left and right of its bumper): analog inputs the workbench sets. */
import { describe, expect, it } from 'vitest';
import { analyseLayout, carIrId, carIrPins, CircuitSimulator, getBoard, type CircuitLayout } from '../src/index.js';

const tariro = getBoard('tariro');

const car = (irPair?: { left: string; right: string }): CircuitLayout => ({
  version: 1,
  board: true,
  parts: [{ id: 'car', kind: 'chassis', row: 0, col: 1, rotation: 0, ...(irPair ? { irPair } : {}) }],
  wires: [],
});

describe('robot car IR distance sensors', () => {
  it('are wired inside the car to their analog pins, and read what the workbench reports', async () => {
    const layout = car({ left: 'A0', right: 'A1' });
    expect(carIrPins(layout)).toEqual(['A0', 'A1']);
    const { circuit } = analyseLayout(layout, tariro);
    const left = circuit.parts.find((p) => p.id === carIrId('car', 'left'));
    expect(left).toMatchObject({ kind: 'potentiometer', high: '5V', low: 'GND' });
    const sim = new CircuitSimulator(circuit, tariro);
    sim.setInput(carIrId('car', 'left'), 0.46); // a wall about 10 cm ahead-left
    sim.setInput(carIrId('car', 'right'), 0.06); // nothing in range on the right
    expect(await sim.analogRead(0)).toBeGreaterThan(400);
    expect(await sim.analogRead(1)).toBeLessThan(100);
  });

  it('are not there on a car without them', () => {
    expect(carIrPins(car())).toEqual([]);
    expect(analyseLayout(car(), tariro).circuit.parts.some((p) => p.id.startsWith('car-ir'))).toBe(false);
  });
});
