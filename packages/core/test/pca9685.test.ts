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

describe('PCA9685 on the workbench, wired by the learner, driving the Servo Mini Arm', () => {
  const uno = getBoard('arduino-uno');
  const JUMPERS = [
    { id: 'pca-gnd', from: 'fx:pca-1:GND', to: 'pin:GND', colour: '#212121' },
    { id: 'pca-vcc', from: 'fx:pca-1:VCC', to: 'pin:5V', colour: '#e53935' },
    { id: 'pca-sda', from: 'fx:pca-1:SDA', to: 'pin:A4', colour: '#1e88e5' },
    { id: 'pca-scl', from: 'fx:pca-1:SCL', to: 'pin:A5', colour: '#fdd835' },
  ];
  const PACK = [
    { id: 'bat-p', from: 'fx:bat-1:P', to: 'fx:pca-1:TV', colour: '#e53935' },
    { id: 'bat-n', from: 'fx:bat-1:N', to: 'fx:pca-1:TG', colour: '#212121' },
  ];
  const bench = (wires: CircuitLayout['wires']): CircuitLayout => ({
    version: 1,
    board: true,
    parts: [],
    wires,
    fixtures: [
      { id: 'pca-1', kind: 'pca9685', x: 150, z: 130, turn: 0 },
      { id: 'bat-1', kind: 'battery-pack', x: 150, z: 230, turn: 0 },
      { id: 'arm-1', kind: 'servo-arm', x: 260, z: -40, turn: 0, joints: PCA_ARM_JOINTS },
    ],
  });
  const run = (wires: CircuitLayout['wires']) => {
    const sim = new CircuitSimulator(analyseLayout(bench(wires), uno).circuit, uno);
    for (const t of pca9685InitBytes()) sim.i2cWrite(0x40, t);
    sim.i2cWrite(0x40, pca9685ServoBytes(0, 40)); // base
    sim.i2cWrite(0x40, pca9685ServoBytes(3, 150)); // gripper
    return sim.getState();
  };

  it('answers on the board’s I²C pins once wired, and the arm’s servos follow channels 0–3 on the battery pack’s power', () => {
    const s = run([...JUMPERS, ...PACK]);
    expect(s.parts['pca-1']!.channels![0]).toBeGreaterThan(900);
    expect(s.parts['arm-1:base']!.angle).toBeCloseTo(40, -0.5);
    expect(s.parts['arm-1:gripper']!.angle).toBeCloseTo(150, -0.5);
    expect(s.parts['arm-1:shoulder']!.angle).toBe(90); // channel 1 not driven: it stays
    expect(s.parts['arm-1:base']!.volts).toBeGreaterThan(5.5); // the 4 × AA pack on V+
    expect(s.problems.filter((p) => /PCA9685|servo/.test(p))).toEqual([]);
  });

  it('without the battery pack wired to V+ the servos do not move, and the learner is told why', () => {
    const s = run(JUMPERS);
    expect(s.parts['arm-1:base']!.angle).toBe(90);
    expect(s.parts['pca-1']!.problem).toMatch(/battery pack/);
  });

  it('with SDA not wired the program gets no answer, and the bench says which wire is missing', () => {
    const s = run([...JUMPERS.filter((w) => w.id !== 'pca-sda'), ...PACK]);
    expect(s.parts['arm-1:base']!.angle).toBe(90);
    expect(s.parts['pca-1']!.problem).toMatch(/SDA to pin A4/);
  });
});

import { ARM_PARTS, canFitArmPart, canRemoveArmPart, type Fixture } from '../src/index.js';

describe('building the Servo Mini Arm part by part, as its assembly sheet does', () => {
  const arm = (parts: Fixture['parts']): Fixture => ({ id: 'arm-1', kind: 'servo-arm', x: 260, z: -40, turn: 0, joints: PCA_ARM_JOINTS, ...(parts ? { parts } : {}) });

  it('fits a part only once what it goes on is there, and takes off only what nothing needs', () => {
    const start = arm(['base-attach']);
    expect(canFitArmPart(start, 'base-servo')).toBe(true); // step 1: servos into the turntable
    expect(canFitArmPart(start, 'first-arm')).toBe(false); // needs the shoulder servo
    expect(canFitArmPart(start, 'base')).toBe(true); // the base plate, any time
    const more = arm(['base-attach', 'shoulder-servo', 'first-arm']);
    expect(canRemoveArmPart(more, 'shoulder-servo')).toBe(false); // the lower arm is on it
    expect(canRemoveArmPart(more, 'first-arm')).toBe(true);
    expect(canFitArmPart(arm(undefined), 'gripper')).toBe(false); // a built arm has every part
    expect(ARM_PARTS).toHaveLength(9);
  });

  it('wires only the servos fitted so far', () => {
    const uno = getBoard('arduino-uno');
    const layout: CircuitLayout = {
      version: 1,
      board: true,
      parts: [],
      wires: [],
      fixtures: [{ id: 'pca-1', kind: 'pca9685', x: 150, z: 130, turn: 0 }, arm(['base-attach', 'base-servo', 'base'])],
    };
    const ids = analyseLayout(layout, uno).circuit.parts.map((p) => p.id);
    expect(ids).toContain('arm-1:base');
    expect(ids).not.toContain('arm-1:shoulder');
  });
});

describe('a servo on its own, connected the way a learner would', () => {
  const uno = getBoard('arduino-uno');
  it('turns with jumper wires from its plug to 5V, GND and pin 9', async () => {
    const layout: CircuitLayout = {
      version: 1,
      board: true,
      parts: [],
      wires: [
        { id: 'g', from: 'fx:servo-1:G', to: 'pin:GND', colour: '#212121' },
        { id: 'v', from: 'fx:servo-1:V', to: 'pin:5V', colour: '#e53935' },
        { id: 's', from: 'fx:servo-1:S', to: 'pin:9', colour: '#fb8c00' },
      ],
      fixtures: [{ id: 'servo-1', kind: 'servo', x: 120, z: 120, turn: 0 }],
    };
    const sim = new CircuitSimulator(analyseLayout(layout, uno).circuit, uno);
    await sim.servoWrite(9, 30);
    expect(sim.getState().parts['servo-1']!.angle).toBeCloseTo(30, 0);
  });

  it('turns on a PCA9685 channel only with the battery pack wired to V+', () => {
    const wires = [
      { id: 'pca-gnd', from: 'fx:pca-1:GND', to: 'pin:GND', colour: '#212121' },
      { id: 'pca-vcc', from: 'fx:pca-1:VCC', to: 'pin:5V', colour: '#e53935' },
      { id: 'pca-sda', from: 'fx:pca-1:SDA', to: 'pin:A4', colour: '#1e88e5' },
      { id: 'pca-scl', from: 'fx:pca-1:SCL', to: 'pin:A5', colour: '#fdd835' },
    ];
    const pack = [
      { id: 'bat-p', from: 'fx:bat-1:P', to: 'fx:pca-1:TV', colour: '#e53935' },
      { id: 'bat-n', from: 'fx:bat-1:N', to: 'fx:pca-1:TG', colour: '#212121' },
    ];
    const run = (w: CircuitLayout['wires']) => {
      const layout: CircuitLayout = {
        version: 1,
        board: true,
        parts: [],
        wires: w,
        fixtures: [
          { id: 'pca-1', kind: 'pca9685', x: 150, z: 130, turn: 0 },
          { id: 'bat-1', kind: 'battery-pack', x: 150, z: 230, turn: 0 },
          { id: 'servo-1', kind: 'servo', x: 60, z: 130, turn: 0, lead: 'ch5' },
        ],
      };
      const sim = new CircuitSimulator(analyseLayout(layout, uno).circuit, uno);
      for (const t of pca9685InitBytes()) sim.i2cWrite(0x40, t);
      sim.i2cWrite(0x40, pca9685ServoBytes(5, 150));
      return sim.getState().parts['servo-1']!.angle!;
    };
    expect(run([...wires, ...pack])).toBeCloseTo(150, -0.5);
    expect(run(wires)).toBe(90);
  });
});
