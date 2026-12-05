/**
 * The Tariro VM: block programs compiled to bytecode and run on the TypeScript runner against the
 * circuit simulator, compared with what the same program does in the block runner (live mode).
 */
import { describe, expect, it } from 'vitest';
import { CircuitSimulator, getBoard, LcdController, lcdCursorBytes, lcdInitBytes, lcdTextBytes, packProgram, unpackProgram, VmRun, frame, crc16, CMD, type WorkspaceJson } from '@tariro-studio/core';
import { compileVm, deriveCircuit, EXAMPLES } from '../src/index.js';
import { block, forever, n, program, t, wait, workspace } from '../src/build.js';
import { factorialWorkspace } from './vm-programs.js';

const malkon = getBoard('malkon-one');
/** Ids of a block and everything inside it. */
function* walkIds(b: { id?: string; inputs?: Record<string, { block?: unknown; shadow?: unknown }>; next?: { block?: unknown } }): Generator<string> {
  if (b.id) yield b.id;
  for (const slot of Object.values(b.inputs ?? {})) if (slot.block ?? slot.shadow) yield* walkIds((slot.block ?? slot.shadow) as typeof b);
  if (b.next?.block) yield* walkIds(b.next.block as typeof b);
}
const tariro = getBoard('tariro');

/** Run a compiled program for `ms` of simulated time on the circuit its blocks imply. */
async function runFor(ws: WorkspaceJson, ms: number, board = malkon) {
  const result = compileVm(ws, board);
  expect(result.problems).toEqual([]);
  const sim = new CircuitSimulator(deriveCircuit(ws, board).circuit, board);
  let clock = 0;
  let printed = '';
  const lcd = new LcdController();
  const seen: Array<Record<string, number>> = [];
  const run = new VmRun(unpackProgram(result.bytes!), {
    io: sim,
    now: () => clock,
    sleep: async (d) => {
      clock += d;
      seen.push(Object.fromEntries(Object.entries(sim.getState().pins).map(([k, p]) => [k, p.volts])));
    },
    print: (s) => (printed += s),
    lcd: {
      init: () => lcdInitBytes().forEach((x) => lcd.write(x)),
      clear: () => [0x08, 0x0c, 0x08, 0x1c, 0x18].forEach((x) => lcd.write(x)),
      cursor: (c, r) => lcdCursorBytes(c, r).forEach((x) => lcd.write(x)),
      print: (s) => lcdTextBytes(s).forEach((x) => lcd.write(x)),
    },
  });
  const done = run.run(200_000);
  while (clock < ms) await new Promise((r) => setImmediate(r)).then(() => (clock < ms ? undefined : run.stop()));
  run.stop();
  await done;
  return { sim, printed, seen, lcd, bytes: result.bytes! };
}

// Each test simulates seconds of a program: give them room when the whole suite runs at once.
describe('Tariro VM', { timeout: 30_000 }, () => {
  it('stores a program with its checksum, and finds a damaged one', () => {
    const p = { code: new Uint8Array([1, 2, 3]), texts: new Uint8Array([65, 0]), variables: 2 };
    const bytes = packProgram(p);
    expect(unpackProgram(bytes)).toEqual(p);
    bytes[11] ^= 1;
    expect(() => unpackProgram(bytes)).toThrow(/damaged/);
    // Frames carry a CRC over command, length and payload.
    const f = frame(CMD.INFO);
    expect([...f.slice(0, 4)]).toEqual([0xa5, 0x49, 0, 0]);
    expect(f[4]! | (f[5]! << 8)).toBe(crc16(f, 1, 4));
  });

  it('Blink: pin 13 on and off every second', async () => {
    const ex = EXAMPLES.find((e) => e.name === 'blink')!;
    const { seen } = await runFor(ex.workspace, 4000);
    const levels = seen.map((s) => ((s['D13'] ?? 0) > 2 ? 1 : 0));
    expect(levels.slice(0, 4)).toEqual([1, 0, 1, 0]);
  });

  it('counts with a for loop and prints numbers as the C++ does', async () => {
    const ws = workspace(
      [
        program(
          block('controls_for', { fields: { VAR: { id: 'i' } }, inputs: { FROM: n(3), TO: n(1), BY: n(1) }, do: { DO: [block('serial_print', { fields: { MODE: 'println' }, inputs: { VALUE: block('variables_get', { fields: { VAR: { id: 'i' } } }) } })] } }),
          block('serial_print', { fields: { MODE: 'println' }, inputs: { VALUE: block('math_arithmetic', { fields: { OP: 'DIVIDE' }, inputs: { A: n(7), B: n(2) } }) } }),
          forever(wait(1)),
        ),
      ],
      [{ id: 'i', name: 'i' }],
    );
    const { printed } = await runFor(ws, 100);
    expect(printed).toBe('3\n2\n1\n3.50\n');
  });

  it('the soil moisture example: the LCD shows the moisture and the light follows it', async () => {
    const ex = EXAMPLES.find((e) => e.name === 'soil-moisture')!;
    const { lcd, sim, printed, bytes } = await runFor(ex.workspace, 2500);
    expect(bytes.length).toBeLessThan(1024);
    expect(lcd.view().lines[0]).toMatch(/^Moisture \d+ %/);
    expect(printed).toMatch(/^moisture \d+ %\n/);
    // The soil sensor starts fairly dry (30 % wet): its AO reads high, so the moisture is low and the light red.
    const pins = sim.getState().pins;
    expect([pins['D10']?.volts ?? 0, pins['D11']?.volts ?? 0, pins['D12']?.volts ?? 0].map((v) => (v > 2 ? 1 : 0))).toEqual([1, 0, 0]);
    expect(lcd.view().lines[1]).toBe('Needs water     ');
  });

  it('drives the Tariro motors from their driver pins (direction on IN, speed on EN)', async () => {
    const ws = workspace([program(block('tariro_motor_run', { fields: { MOTOR: 'A', DIRECTION: 'FORWARD' }, inputs: { SPEED: n(50) } }), forever(wait(1)))]);
    const { sim } = await runFor(ws, 100, tariro);
    const pins = sim.getState().pins;
    expect(pins['D4']?.volts).toBeGreaterThan(4); // INA HIGH: forward
    expect(pins['D5']?.mode).toBe('pwm'); // ENA
  });

  it('runs the learner\u2019s own blocks, including one that calls itself', async () => {
    const { printed } = await runFor(factorialWorkspace(), 100);
    expect(printed).toBe('1\n2\n6\n24\n120\n');
  });

  it('the night-light example\u2019s own blocks compile for the runner (its text variable and serial input do not)', () => {
    const ex = EXAMPLES.find((e) => e.name === 'night-light')!;
    const defs = new Set(ex.workspace.blocks!.blocks.filter((b) => b.type.startsWith('procedures_def')).flatMap((d) => [...walkIds(d)]));
    const r = compileVm(ex.workspace, malkon);
    expect(r.problems.length).toBeGreaterThan(0);
    expect(r.problems.filter((p) => p.blockId && defs.has(p.blockId))).toEqual([]);
  });

  it('says which blocks cannot run on the runner, and which boards it is for', () => {
    const oled = block('oled_clear');
    expect(compileVm(workspace([program(oled)]), malkon).problems).toEqual([{ blockId: oled.id, message: 'This block cannot run on the Tariro runner yet. Upload it from a computer instead.' }]);
    expect(compileVm(workspace([program(block('serial_print', { inputs: { VALUE: t('hi') } }))]), getBoard('malkon-esp32s3')).problems[0]!.message).toMatch(/MicroPython/);
  });
});

describe('the PCA9685 on the Tariro runner', () => {
  it('needs format 3, and drives the servo on its channel the way the uploaded program does', async () => {
    const ws = workspace([program(block('pca_setup'), block('pca_servo', { fields: { CHANNEL: '5' }, inputs: { ANGLE: n(150) } }), wait(0.1))]);
    const { sim, bytes } = await runFor(ws, 50, getBoard('arduino-uno'));
    expect(bytes[2]).toBe(3);
    expect(sim.getState().parts['pca:servo:5']!.angle).toBeCloseTo(150, -0.5);
  });

  it('keeps format 2 for programs without it, so older runners still take them', () => {
    const r = compileVm(workspace([program(block('io_digital_write', { fields: { PIN: '13', STATE: 'HIGH' } }))]), malkon);
    expect(r.bytes![2]).toBe(2);
  });
});
