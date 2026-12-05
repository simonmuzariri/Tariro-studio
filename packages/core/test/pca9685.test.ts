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

import { layoutFromCircuit } from '../src/index.js';

describe('Build from blocks lays out servos as real kits, wired as the blocks say', () => {
  const uno = getBoard('arduino-uno');
  it('a servo block on pin 9: a servo with jumper wires from its plug to GND, 5V and pin 9', () => {
    const { layout, skipped } = layoutFromCircuit({ parts: [{ kind: 'servo', id: 'servo:D9', label: 'Servo on pin 9', signal: 'D9', pos: '5V', neg: 'GND' }] }, uno);
    expect(skipped).toEqual([]);
    expect(layout.fixtures?.map((f) => f.kind)).toEqual(['servo']);
    expect(layout.wires.map((w) => `${w.from}>${w.to}`)).toEqual(['fx:servo-1:G>pin:GND', 'fx:servo-1:V>pin:5V', 'fx:servo-1:S>pin:9']);
    const sim = new CircuitSimulator(analyseLayout(layout, uno).circuit, uno);
    void sim.servoWrite(9, 120);
    expect(sim.getState().parts['servo-1']!.angle).toBeCloseTo(120, 0);
  });

  it('arm blocks on a PCA9685: the board, its battery pack and jumpers, and each servo on its channel', () => {
    const circuit = {
      parts: [
        { kind: 'battery' as const, id: 'pca:battery', label: 'Battery pack (4 × AA)', pos: 'pca:V+', neg: 'GND', volts: 6.4, ohms: 0.6 },
        { kind: 'pca9685' as const, id: 'pca', label: 'PCA9685 servo driver', vcc: '5V', gnd: 'GND', sda: 'D18', scl: 'D19', vplus: 'pca:V+' },
        { kind: 'servo' as const, id: 'arm:0', label: 'Arm base', signal: 'pca:ch0', pos: 'pca:V+', neg: 'GND' },
        { kind: 'servo' as const, id: 'arm:4', label: 'Arm gripper', signal: 'pca:ch3', pos: 'pca:V+', neg: 'GND' },
        { kind: 'servo' as const, id: 'arm:3', label: 'Arm wrist', signal: 'pca:ch2', pos: 'pca:V+', neg: 'GND' },
      ],
    };
    const { layout, skipped } = layoutFromCircuit(circuit, uno);
    expect(layout.fixtures?.map((f) => f.kind)).toEqual(['pca9685', 'battery-pack', 'servo-arm']);
    const arm = layout.fixtures!.find((f) => f.kind === 'servo-arm')!;
    expect(arm.joints?.base.pin).toBe('ch0');
    expect(arm.joints?.gripper.pin).toBe('ch3');
    expect(skipped[0]).toMatch(/no wrist/);
    expect(layout.wires.map((w) => `${w.from}>${w.to}`)).toEqual(['fx:pca-1:GND>pin:GND', 'fx:pca-1:VCC>pin:5V', 'fx:pca-1:SDA>pin:A4', 'fx:pca-1:SCL>pin:A5', 'fx:bat-1:P>fx:pca-1:TV', 'fx:bat-1:N>fx:pca-1:TG']);
    // And it really works: the program drives channel 0 and the base turns.
    const sim = new CircuitSimulator(analyseLayout(layout, uno).circuit, uno);
    for (const t of pca9685InitBytes()) sim.i2cWrite(0x40, t);
    sim.i2cWrite(0x40, pca9685ServoBytes(0, 45));
    expect(sim.getState().parts['arm-1:base']!.angle).toBeCloseTo(45, -0.5);
  });

  it('an arm servo not on a PCA9685 turns through jumper wires to its plug’s sockets', async () => {
    const { layout } = layoutFromCircuit({ parts: [{ kind: 'servo', id: 'arm:1', label: 'Arm shoulder (pin 5)', signal: 'D5', pos: '5V', neg: 'GND' }] }, uno);
    expect(layout.wires.map((w) => `${w.from}>${w.to}`)).toEqual(['fx:arm-1:HG>pin:GND', 'fx:arm-1:HV>pin:5V', 'fx:arm-1:HS>pin:5']);
    const sim = new CircuitSimulator(analyseLayout(layout, uno).circuit, uno);
    await sim.servoWrite(5, 60);
    expect(sim.getState().parts['arm-1:shoulder']!.angle).toBeCloseTo(60, 0);
  });
});

describe('several PCA9685 boards, told apart by their address jumpers', () => {
  const uno = getBoard('arduino-uno');
  const jumpers = (id: string) => [
    { id: `${id}-gnd`, from: `fx:${id}:GND`, to: 'pin:GND', colour: '#212121' },
    { id: `${id}-vcc`, from: `fx:${id}:VCC`, to: 'pin:5V', colour: '#e53935' },
    { id: `${id}-sda`, from: `fx:${id}:SDA`, to: 'pin:A4', colour: '#1e88e5' },
    { id: `${id}-scl`, from: `fx:${id}:SCL`, to: 'pin:A5', colour: '#fdd835' },
    { id: `${id}-bp`, from: `fx:bat-${id}:P`, to: `fx:${id}:TV`, colour: '#e53935' },
    { id: `${id}-bn`, from: `fx:bat-${id}:N`, to: `fx:${id}:TG`, colour: '#212121' },
  ];
  const bench = (secondAddress: number): CircuitLayout => ({
    version: 1,
    board: true,
    parts: [],
    wires: [...jumpers('pca-1'), ...jumpers('pca-2')],
    fixtures: [
      { id: 'pca-1', kind: 'pca9685', x: 150, z: 130, turn: 0 },
      { id: 'pca-2', kind: 'pca9685', x: 240, z: 130, turn: 0, address: secondAddress },
      { id: 'bat-pca-1', kind: 'battery-pack', x: 150, z: 230, turn: 0 },
      { id: 'bat-pca-2', kind: 'battery-pack', x: 240, z: 230, turn: 0 },
      { id: 'servo-1', kind: 'servo', x: 60, z: 130, turn: 0, lead: 'ch0@pca-1' },
      { id: 'servo-2', kind: 'servo', x: 60, z: 180, turn: 0, lead: 'ch0@pca-2' },
    ],
  });

  it('each board answers at its own address and moves only its own servos', () => {
    const analysis = analyseLayout(bench(0x41), uno);
    expect(analysis.problems.filter((p) => /answer at/.test(p.message))).toEqual([]);
    const sim = new CircuitSimulator(analysis.circuit, uno);
    for (const t of pca9685InitBytes()) sim.i2cWrite(0x41, t);
    sim.i2cWrite(0x41, pca9685ServoBytes(0, 30));
    expect(sim.getState().parts['servo-2']!.angle).toBeCloseTo(30, -0.5);
    expect(sim.getState().parts['servo-1']!.angle).toBe(90); // the board at 0x40 was not told anything
  });

  it('two boards on the same address are flagged', () => {
    expect(analyseLayout(bench(0x40), uno).problems.some((p) => /2 PCA9685 boards answer at I²C address 0x40/.test(p.message))).toBe(true);
  });

  it('a program talking to an address no board has is told which jumpers to close', () => {
    const sim = new CircuitSimulator(analyseLayout(bench(0x41), uno).circuit, uno);
    sim.i2cWrite(0x42, pca9685InitBytes()[0]!);
    expect(sim.getState().problems.some((m) => /at 0x42, but no board on the bench has that address/.test(m))).toBe(true);
  });
});

import { migrateProject, newProject } from '../src/index.js';

describe('workbenches saved by the first PCA9685 version open working', () => {
  it('turns its battery switch and self-drawn jumpers into a real battery pack and real wires', () => {
    const old = {
      ...newProject({ board: 'arduino-uno', workspace: { blocks: { languageVersion: 0, blocks: [] } }, appVersion: '0.1.0', name: 'Old arm' }),
      circuit: {
        version: 1,
        board: true,
        parts: [],
        wires: [],
        fixtures: [
          { id: 'pca-1', kind: 'pca9685', x: 150, z: 130, turn: 0, battery: true },
          { id: 'arm-1', kind: 'servo-arm', x: 260, z: -40, turn: 0, joints: PCA_ARM_JOINTS },
        ],
      },
    };
    const project = migrateProject(JSON.parse(JSON.stringify(old)));
    const layout = project.circuit!;
    expect(layout.fixtures!.map((f) => f.kind)).toEqual(['pca9685', 'battery-pack', 'servo-arm']);
    expect(layout.wires.map((w) => `${w.from}>${w.to}`)).toEqual(['fx:pca-1:GND>pin:GND', 'fx:pca-1:VCC>pin:5V', 'fx:pca-1:SDA>pin:A4', 'fx:pca-1:SCL>pin:A5', 'fx:bat-1:P>fx:pca-1:TV', 'fx:bat-1:N>fx:pca-1:TG']);
    const uno = getBoard('arduino-uno');
    const sim = new CircuitSimulator(analyseLayout(layout, uno).circuit, uno);
    for (const t of pca9685InitBytes()) sim.i2cWrite(0x40, t);
    sim.i2cWrite(0x40, pca9685ServoBytes(0, 45));
    expect(sim.getState().parts['arm-1:base']!.angle).toBeCloseTo(45, -0.5);
  });

  it('leaves a bench from today’s version alone', () => {
    const now = { ...newProject({ board: 'arduino-uno', workspace: { blocks: { languageVersion: 0, blocks: [] } }, appVersion: '0.1.0', name: 'New' }), circuit: { version: 1, parts: [], wires: [], fixtures: [{ id: 'pca-1', kind: 'pca9685', x: 0, z: 0, turn: 0 }] } };
    expect(migrateProject(JSON.parse(JSON.stringify(now))).circuit!.wires).toEqual([]);
  });
});
