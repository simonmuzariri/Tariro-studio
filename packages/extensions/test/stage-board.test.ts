import { describe, expect, it } from 'vitest';
import { CreativeRuntime, getBoard, type Stage } from '@tariro-studio/core';
import { createRegistry, STAGE_BOARD_BLOCKS, stageBoardHandlers, stageBoardToolbox, type StageBoardIO } from '../src/index.js';

const registry = createRegistry();
const tariro = getBoard('tariro');

function fakeBoard(inputs: { digital?: Record<number, boolean>; analog?: Record<number, number> } = {}) {
  const log: string[] = [];
  const io: StageBoardIO = {
    digitalWrite: (p, on) => void log.push(`${p}=${on ? 1 : 0}`),
    analogWrite: (p, v) => void log.push(`${p}~${v}`),
    servoWrite: (p, a) => void log.push(`${p}^${a}`),
    digitalRead: (p) => inputs.digital?.[p] ?? false,
    analogRead: (c) => inputs.analog?.[c] ?? 0,
  };
  return { io, log };
}

type B = Record<string, unknown>;
const blk = (type: string, fields: B = {}, inputs: Record<string, B> = {}, next?: B): B => ({
  type,
  id: `${type}-${Math.random().toString(36).slice(2, 7)}`,
  fields,
  inputs: Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, { block: v }])),
  ...(next ? { next: { block: next } } : {}),
});
const n = (v: number) => blk('math_number', { NUM: v });
const stageWith = (...scripts: B[]): Stage => ({
  backdrops: ['plain'],
  backdrop: 0,
  sprites: [{ id: 'tari', name: 'Tari', costumes: ['tari-a'], costume: 0, x: 0, y: 0, direction: 90, size: 100, visible: true, workspace: { blocks: { blocks: scripts } } }],
});

describe('Stage mode: board blocks in sprite programs', () => {
  it('a sprite script turns an LED on and drives the Tariro motors', () => {
    const b = fakeBoard();
    const script = blk(
      'cs_when_flag',
      {},
      {},
      blk('basic_led', { PIN: '13', STATE: 'ON' }, {}, blk('tariro_motor_run', { MOTOR: 'A', DIRECTION: 'FORWARD' }, { SPEED: n(50) }, blk('tariro_motor_stop', { MOTOR: 'BOTH' }))),
    );
    const rt = new CreativeRuntime(stageWith(script), { board: stageBoardHandlers(b.io, tariro) });
    rt.greenFlag();
    rt.step(16);
    expect(rt.problems).toEqual([]);
    expect(b.log[0]).toBe('13=1');
    expect(b.log.length).toBeGreaterThan(3); // the motor pins of the Tariro driver
  });

  it('sensor readings steer the sprite: a pressed button makes it move', () => {
    const b = fakeBoard({ digital: { 2: false } }); // pull-up input reads LOW = pressed
    const script = blk(
      'cs_when_flag',
      {},
      {},
      blk('cs_forever', {}, {}, undefined),
    );
    (script['next'] as { block: B }).block['inputs'] = {
      DO: { block: blk('controls_if', {}, { IF0: blk('sensor_button_pressed', { PIN: '2' }) }) },
    };
    const ifBlock = ((script['next'] as { block: B }).block['inputs'] as Record<string, { block: B }>)['DO']!.block;
    (ifBlock['inputs'] as Record<string, unknown>)['DO0'] = { block: blk('cs_change_x', {}, { DX: n(5) }) };
    const rt = new CreativeRuntime(stageWith(script), { board: stageBoardHandlers(b.io, tariro) });
    rt.greenFlag();
    for (let i = 0; i < 4; i++) rt.step(33);
    expect(rt.view().sprites[0]!.x).toBe(20);
  });

  it('an analog level becomes 0–100 like the uploaded program', () => {
    const b = fakeBoard({ analog: { 0: 1023 } });
    const script = blk('cs_when_flag', {}, {}, blk('cs_set_x', {}, { X: blk('sensor_analog_level', { SENSOR: 'POT', PIN: 'A0' }) }));
    const rt = new CreativeRuntime(stageWith(script), { board: stageBoardHandlers(b.io, tariro) });
    rt.greenFlag();
    rt.step(16);
    expect(rt.view().sprites[0]!.x).toBe(100);
  });

  it('a wrong pin is reported on the sprite instead of crashing the stage', () => {
    const b = fakeBoard();
    const script = blk('cs_when_flag', {}, {}, blk('io_analog_read_as_statement'));
    const bad = blk('cs_when_flag', {}, {}, blk('cs_set_x', {}, { X: blk('io_analog_read', { PIN: '7' }) }));
    const rt = new CreativeRuntime(stageWith(script, bad), { board: stageBoardHandlers(b.io, tariro) });
    rt.greenFlag();
    rt.step(16);
    expect(rt.problems.map((p) => p.message)).toContain('Pin 7 is not an analog pin.');
  });

  it('every stage board block has a handler, and the Stage toolbox offers only those', () => {
    const handlers = stageBoardHandlers(fakeBoard().io, tariro);
    for (const t of STAGE_BOARD_BLOCKS) expect(handlers[t], t).toBeDefined();
    const cats = stageBoardToolbox(registry, tariro, [], 'advanced');
    const types = cats.flatMap((c) => c.contents.flatMap((i) => (i.kind === 'block' ? [i.type] : [])));
    expect(types.length).toBeGreaterThan(8);
    for (const t of types) expect(STAGE_BOARD_BLOCKS as readonly string[], t).toContain(t);
    expect(cats.map((c) => c.id)).toEqual(expect.arrayContaining(['pins', 'tariro', 'basic']));
    expect(cats.map((c) => c.id)).not.toContain('control');
  });
});

describe('Stage mode: smart driving and the gripper', () => {
  const pins = tariro.onboard!.find((p) => p.kind === 'dual-motor-driver')!.pins;
  it('"move forward 1 second" drives, waits while the robot moves, then stops before the next block', () => {
    const b = fakeBoard();
    const script = blk(
      'cs_when_flag',
      {},
      {},
      blk('robot_move', { DIR: 'FORWARD', UNIT: 'SECONDS' }, { AMOUNT: n(1), SPEED: n(50) }, blk('robot_gripper', { STATE: 'CLOSE', PIN: '9' })),
    );
    const rt = new CreativeRuntime(stageWith(script), { board: stageBoardHandlers(b.io, tariro) });
    rt.greenFlag();
    rt.step(16);
    expect(rt.problems).toEqual([]);
    // Both wheels forward at half power, and the gripper not yet closed.
    expect(b.log).toEqual([`${pins['INA']}=1`, `${pins['ENA']}~127`, `${pins['INB']}=1`, `${pins['ENB']}~127`]);
    for (let t = 0; t < 900; t += 16) rt.step(16);
    expect(b.log.some((l) => l.startsWith('9^'))).toBe(false);
    for (let t = 0; t < 300; t += 16) rt.step(16);
    // After a second: stopped, then the gripper closes.
    expect(b.log.slice(4)).toEqual([`${pins['ENA']}~0`, `${pins['ENB']}~0`, '9^20']);
  });

  it('"turn right 90 degrees" spins the wheels opposite ways for the time a quarter turn takes', () => {
    const b = fakeBoard();
    const rt = new CreativeRuntime(stageWith(blk('cs_when_flag', {}, {}, blk('robot_turn', { DIR: 'RIGHT' }, { DEG: n(90), SPEED: n(50) }))), { board: stageBoardHandlers(b.io, tariro) });
    rt.greenFlag();
    rt.step(16);
    expect(b.log).toEqual([`${pins['INA']}=1`, `${pins['ENA']}~127`, `${pins['INB']}=0`, `${pins['ENB']}~127`]);
    // A quarter of a 12.6 cm circle (9.9 cm) at 25 cm/s: about 0.4 s.
    for (let t = 0; t < 350; t += 16) rt.step(16);
    expect(b.log.length).toBe(4);
    for (let t = 0; t < 150; t += 16) rt.step(16);
    expect(b.log.slice(4)).toEqual([`${pins['ENA']}~0`, `${pins['ENB']}~0`]);
  });

  it('offers the new blocks in the Stage toolbox', () => {
    expect(STAGE_BOARD_BLOCKS).toEqual(expect.arrayContaining(['robot_move', 'robot_turn', 'robot_gripper', 'robot_go', 'robot_stop']));
  });
});

describe('Stage mode: readings back from the robot (the Tariro live firmware)', () => {
  const ctx = (fields: Record<string, string>, numbers: Record<string, number> = {}) => ({ field: (f: string) => fields[f] ?? '', number: (f: string, d = 0) => numbers[f] ?? d });
  const run = (h: ReturnType<typeof stageBoardHandlers>, type: string, c: ReturnType<typeof ctx>) => h[type]!.run(c as never);

  it('the ultrasonic block reads the distance the board measured', () => {
    const b = fakeBoard();
    const h = stageBoardHandlers({ ...b.io, ultrasonicCm: (t, e) => (t === 12 && e === 13 ? 31.4 : 0) }, tariro);
    expect(run(h, 'sensor_ultrasonic_cm', ctx({ TRIG: '12', ECHO: '13' }))).toBe(31.4);
  });

  it('encoders: set up on pin 2, the wheel distance comes from the board’s count (20 pulses a turn, 65 mm wheel)', () => {
    let count = 100;
    const h = stageBoardHandlers({ ...fakeBoard().io, encoderCount: (p) => (p === 2 ? count : 0) }, tariro);
    run(h, 'enc_setup', ctx({ ENCODER: 'LEFT', KIND: 'SINGLE', PIN_A: '2', PIN_B: '8' }));
    count = 140; // 40 pulses since the set-up: two turns
    expect(run(h, 'enc_read', ctx({ ENCODER: 'LEFT', WHAT: 'TURNS' }))).toBe(2);
    expect(run(h, 'enc_read', ctx({ ENCODER: 'LEFT', WHAT: 'DISTANCE' }))).toBeCloseTo(2 * Math.PI * 6.5, 5);
    run(h, 'enc_config', ctx({ ENCODER: 'LEFT' }, { PPR: 40, GEAR: 1, DIAMETER: 65 }));
    expect(run(h, 'enc_read', ctx({ ENCODER: 'LEFT', WHAT: 'TURNS' }))).toBe(1);
    run(h, 'enc_reset', ctx({ ENCODER: 'ALL' }));
    expect(run(h, 'enc_read', ctx({ ENCODER: 'LEFT', WHAT: 'COUNT' }))).toBe(0);
  });

  it('without the Tariro live firmware, says how to install it', () => {
    const h = stageBoardHandlers(fakeBoard().io, tariro);
    expect(() => run(h, 'sensor_ultrasonic_cm', ctx({ TRIG: '12', ECHO: '13' }))).toThrow(/Tariro live firmware/);
    run(h, 'enc_setup', ctx({ ENCODER: 'RIGHT', KIND: 'SINGLE', PIN_A: '3', PIN_B: '8' }));
    expect(() => run(h, 'enc_read', ctx({ ENCODER: 'RIGHT', WHAT: 'COUNT' }))).toThrow(/Tariro live firmware/);
  });

  it('the Stage toolbox offers the ultrasonic and encoder blocks', () => {
    const types = JSON.stringify(stageBoardToolbox(registry, tariro, [], 'advanced' as never));
    for (const t of ['sensor_ultrasonic_cm', 'enc_setup', 'enc_read']) expect(types).toContain(t);
  });
});
