import { describe, expect, it } from 'vitest';
import { carMotorOn, carMotorSlots, carPartNeeds, carSideOf, carWheelSlots, type PlacedPart } from '../src/index.js';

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
});
