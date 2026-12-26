import { describe, expect, it } from 'vitest';
import { carMotorOn, carMotorSlots, carMotorsFor, carPartNeeds, carSideOf, carWheelSlots, type PlacedPart } from '../src/index.js';

const car = (extra: Partial<PlacedPart> = {}): PlacedPart => ({ id: 'car', kind: 'chassis', row: 0, col: 1, rotation: 0, ...extra });
const motor = (id: string, extra: Partial<PlacedPart>): PlacedPart => ({ id, kind: 'dc-motor', row: 0, col: 1, rotation: 0, ...extra });

describe('fitting motors and wheels to the robot car', () => {
  it('a wheel goes on its motor, everything else on the chassis', () => {
    expect(carPartNeeds('wheel-left')).toBe('motor-left');
    expect(carPartNeeds('wheel-rear-right')).toBe('motors');
    expect(carPartNeeds('motor-right')).toBe('chassis');
    expect(carPartNeeds('chassis')).toBeUndefined();
  });

  it('lists the sides and wheels of a 2WD and a 4WD car', () => {
    expect(carMotorSlots(false).map((s) => s.part)).toEqual(['motor-left', 'motor-right']);
    expect(carMotorSlots(true).map((s) => s.part)).toEqual(['motors', 'motors']);
    expect(carWheelSlots(true)).toHaveLength(4);
  });

  it('a motor fitted to a side drives it, wherever its wires go', () => {
    const parts = [car({ fitted: ['chassis', 'motor-left'] }), motor('m1', { onCar: 'A', row: 2, col: 5 }), motor('m2', { terminal: 'B' })];
    expect(carMotorOn({ parts }, 'A')?.id).toBe('m1');
    // A motor in a terminal is not the car's on a car being built: it has to be fitted.
    expect(carMotorOn({ parts }, 'B')).toBeUndefined();
    expect(carSideOf({ parts }, parts[1]!)).toBe('A');
    expect(carSideOf({ parts }, parts[2]!)).toBeUndefined();
  });

  it('on a car put down built (older projects), the motors in the terminals are its motors', () => {
    const parts = [car(), motor('m1', { terminal: 'A' }), motor('m2', { terminal: 'B' })];
    expect(carSideOf({ parts }, parts[1]!)).toBe('A');
    expect(carMotorOn({ parts }, 'B')?.id).toBe('m2');
  });

  it('a board put on the car wires the car’s own motors, and adds none beside it', () => {
    const put = (parts: PlacedPart[], terminals: Array<'A' | 'B'> = ['A', 'B']) => carMotorsFor({ parts }, terminals);
    // Built by hand before there was a board: its fitted motors get their wires, as the car's motors.
    const built = [car({ fitted: ['chassis', 'motor-left', 'motor-right', 'wheel-left', 'wheel-right', 'caster'] })];
    expect(put(built)).toEqual([expect.objectContaining({ terminal: 'A', onCar: 'A' }), expect.objectContaining({ terminal: 'B', onCar: 'B' })]);
    const after = [...built, ...put(built).map((m, i) => ({ ...m, id: `m${i}` }))];
    expect(after.slice(1).map((m) => carSideOf({ parts: after }, m))).toEqual(['A', 'B']);
    expect(put(after)).toEqual([]);
    // Only the motors that are on it: a bare chassis has none, and one wired to a motor driver keeps its wires.
    expect(put([car({ fitted: ['chassis'] })])).toEqual([]);
    expect(put([car({ fitted: ['chassis', 'motor-left', 'motor-right'] }), motor('m1', { onCar: 'A', row: 2, col: 5 })]).map((m) => m.terminal)).toEqual(['B']);
    // Put down built it has both; a board without motor terminals, or no car, gets none.
    expect(put([car()]).map((m) => m.terminal)).toEqual(['A', 'B']);
    expect(put(built, [])).toEqual([]);
    expect(put([])).toEqual([]);
  });
});
