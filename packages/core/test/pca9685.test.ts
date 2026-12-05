import { describe, expect, it } from 'vitest';
import { Pca9685, pca9685InitBytes, pca9685Prescale, pca9685ServoBytes, servoAngleOfPulse } from '../src/sim/pca9685.js';

const send = (chip: Pca9685, bytes: number[]) => {
  chip.begin();
  for (const b of bytes) chip.write(b);
};

describe('PCA9685', () => {
  it('sleeps after power-up, so no channel is driven', () => {
    const chip = new Pca9685();
    expect(chip.sleeping).toBe(true);
    send(chip, pca9685ServoBytes(0, 90));
    expect(chip.pulseUs(0)).toBe(0);
  });

  it('runs at 50 Hz after the set-up transfers (PRE_SCALE 121)', () => {
    expect(pca9685Prescale(50)).toBe(121);
    const chip = new Pca9685();
    for (const t of pca9685InitBytes()) send(chip, t);
    expect(chip.sleeping).toBe(false);
    expect(chip.hz).toBeCloseTo(50.03, 1);
  });

  it('gives servo pulses from 544 µs (0°) to 2400 µs (180°), within a count', () => {
    const chip = new Pca9685();
    for (const t of pca9685InitBytes()) send(chip, t);
    for (const [angle, us] of [[0, 544], [90, 1472], [180, 2400]] as const) {
      send(chip, pca9685ServoBytes(3, angle));
      expect(Math.abs(chip.pulseUs(3) - us)).toBeLessThan(5);
      expect(servoAngleOfPulse(chip.pulseUs(3))).toBeCloseTo(angle, -0.5);
    }
    expect(chip.pulseUs(2)).toBe(0); // the others stay off
  });

  it('takes a transfer one byte at a time, as the I²C hardware delivers it', () => {
    const chip = new Pca9685();
    for (const t of pca9685InitBytes()) send(chip, t);
    chip.begin();
    for (const b of pca9685ServoBytes(15, 45)) chip.write(b);
    expect(servoAngleOfPulse(chip.pulseUs(15))).toBeCloseTo(45, -0.5);
  });

  it('only changes the frequency while asleep', () => {
    const chip = new Pca9685();
    for (const t of pca9685InitBytes()) send(chip, t);
    send(chip, [0xfe, 3]);
    expect(chip.hz).toBeCloseTo(50.03, 1);
  });
});

import { analyseLayout, CircuitSimulator, getBoard, PCA_ARM_JOINTS, type CircuitLayout } from '../src/index.js';

describe('PCA9685 on the workbench, driving the Servo Mini Arm', () => {
  const uno = getBoard('arduino-uno');
  const bench = (battery: boolean): CircuitLayout => ({
    version: 1,
    board: true,
    parts: [],
    wires: [],
    fixtures: [
      { id: 'pca-1', kind: 'pca9685', x: 150, z: 130, turn: 0, battery },
      { id: 'arm-1', kind: 'servo-arm', x: 260, z: -40, turn: 0, joints: PCA_ARM_JOINTS },
    ],
  });
  const run = (battery: boolean) => {
    const sim = new CircuitSimulator(analyseLayout(bench(battery), uno).circuit, uno);
    for (const t of pca9685InitBytes()) sim.i2cWrite(0x40, t);
    sim.i2cWrite(0x40, pca9685ServoBytes(0, 40)); // base
    sim.i2cWrite(0x40, pca9685ServoBytes(3, 150)); // gripper
    return sim.getState();
  };

  it('answers at 0x40 on the board’s I²C pins, and the arm’s servos follow channels 0–3', () => {
    const s = run(true);
    expect(s.parts['pca-1']!.channels![0]).toBeGreaterThan(900);
    expect(s.parts['arm-1:base']!.angle).toBeCloseTo(40, -0.5);
    expect(s.parts['arm-1:gripper']!.angle).toBeCloseTo(150, -0.5);
    expect(s.parts['arm-1:shoulder']!.angle).toBe(90); // channel 1 not driven: it stays
    expect(s.parts['arm-1:base']!.volts).toBeGreaterThan(5.5); // the 6 V battery pack on V+
    expect(s.problems.filter((p) => /PCA9685|servo/.test(p))).toEqual([]);
  });

  it('without a battery pack on V+ the servos do not move, and the learner is told why', () => {
    const s = run(false);
    expect(s.parts['arm-1:base']!.angle).toBe(90);
    expect(s.parts['pca-1']!.problem).toMatch(/battery pack/);
    expect(s.parts['arm-1:base']!.problem).toBeUndefined(); // said once, by the PCA9685
  });
});
