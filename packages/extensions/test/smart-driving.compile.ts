/**
 * Smart driving with the real toolchain (`npm run test:compile`): the programs the beginner's move
 * blocks upload, compiled by arduino-cli for the Tariro board and run in the AVR emulator on a robot
 * whose left motor is weaker than its right one (as real TT motors often are). The wheel encoders
 * pulse at each wheel's real speed; with them the robot must still drive straight, stop at the
 * distance and turn the right amount.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AvrBoard, generateArduino, getBoard, parseHex, type AvrCircuit, type WorkspaceJson } from '@tariro-studio/core';
import { createRegistry } from '../src/index.js';
import { block, n, program, workspace } from '../src/build.js';

const cli = (() => {
  const c = process.env['ARDUINO_CLI'] ?? 'arduino-cli';
  return spawnSync(c, ['version'], { encoding: 'utf8' }).status === 0 ? c : undefined;
})();

const tariro = getBoard('tariro');
const registry = createRegistry();
const pins = tariro.onboard!.find((p) => p.kind === 'dual-motor-driver')!.pins as Record<string, number>;

function compile(ws: WorkspaceJson): Uint16Array {
  const { code } = generateArduino(ws, tariro, registry);
  const dir = mkdtempSync(join(tmpdir(), 'tariro-smart-'));
  try {
    mkdirSync(join(dir, 'sketch'));
    writeFileSync(join(dir, 'sketch', 'sketch.ino'), code);
    execFileSync(cli!, ['compile', '--fqbn', 'arduino:avr:uno', '--build-path', join(dir, 'build'), join(dir, 'sketch')], { stdio: 'ignore', timeout: 180_000 });
    return parseHex(readFileSync(join(dir, 'build', 'sketch.ino.hex'), 'utf8'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A two-wheeled robot: 65 mm wheels, 20-slot encoder discs, 150 RPM at full power; the left motor gives `leftStrength` of that. */
function robot(leftStrength: number) {
  const level = new Map<number, number>();
  const circuit: AvrCircuit = {
    digitalWrite: async (pin, on) => void level.set(pin, on ? 1 : 0),
    analogWrite: async (pin, v) => void level.set(pin, v / 255),
    digitalRead: async () => false,
    analogRead: async () => 0,
  };
  const speed = (dir: number, pwm: number, strength: number) => (level.get(pwm) ?? 0) * ((level.get(dir) ?? 0) > 0.5 ? 1 : -1) * strength;
  const turns = { left: 0, right: 0 };
  const left = () => speed(pins['INA']!, pins['ENA']!, leftStrength);
  const right = () => speed(pins['INB']!, pins['ENB']!, 1);
  return {
    circuit,
    turns,
    left,
    right,
    encoders: [
      // speed() is asked once per millisecond for each wheel: count the turns here too.
      {
        pin: 2,
        slots: 20,
        rpm: 150,
        speed: () => ((turns.left += (left() * 150) / 60_000), left()),
      },
      {
        pin: 3,
        slots: 20,
        rpm: 150,
        speed: () => ((turns.right += (right() * 150) / 60_000), right()),
      },
    ],
  };
}

const CIRCUMFERENCE_CM = (65 * Math.PI) / 10;
const setup = (has = 'YES') =>
  block('robot_setup', {
    fields: { HAS: has, LEFT: '2', RIGHT: '3' },
    inputs: { SLOTS: n(20), WHEEL: n(65), TRACK: n(12.6) },
  });

describe.skipIf(!cli)('smart driving on a robot with a weak left motor', () => {
  it('"move forward 50 cm" with encoders: both wheels go 50 cm (straight), then the robot stops', async () => {
    const r = robot(0.7);
    const avr = new AvrBoard(
      compile(
        workspace([
          program(
            setup(),
            block('robot_move', {
              fields: { DIR: 'FORWARD', UNIT: 'CM' },
              inputs: { AMOUNT: n(50), SPEED: n(60) },
            }),
          ),
        ]),
      ),
      r.circuit,
    );
    avr.setEncoders(r.encoders);
    await avr.run(6000);
    const [l, rt] = [r.turns.left * CIRCUMFERENCE_CM, r.turns.right * CIRCUMFERENCE_CM];
    expect((l + rt) / 2).toBeGreaterThan(48);
    expect((l + rt) / 2).toBeLessThan(54);
    // Straight: the wheels end within about one slot (1 cm) of each other.
    expect(Math.abs(l - rt)).toBeLessThan(2);
    expect(r.left()).toBe(0);
    expect(r.right()).toBe(0);
  }, 240_000);

  it('without encoders the same block drives by time: the weak wheel falls behind (a curve)', async () => {
    const r = robot(0.7);
    const avr = new AvrBoard(
      compile(
        workspace([
          program(
            setup('NO'),
            block('robot_move', {
              fields: { DIR: 'FORWARD', UNIT: 'CM' },
              inputs: { AMOUNT: n(50), SPEED: n(60) },
            }),
          ),
        ]),
      ),
      r.circuit,
    );
    avr.setEncoders(r.encoders);
    await avr.run(6000);
    expect(r.turns.right * CIRCUMFERENCE_CM - r.turns.left * CIRCUMFERENCE_CM).toBeGreaterThan(8);
  }, 240_000);

  it('"turn right 90 degrees": each wheel goes a quarter of the circle the wheels make, one forward and one back', async () => {
    const r = robot(0.7);
    const avr = new AvrBoard(
      compile(
        workspace([
          program(
            setup(),
            block('robot_turn', {
              fields: { DIR: 'RIGHT' },
              inputs: { DEG: n(90), SPEED: n(50) },
            }),
          ),
        ]),
      ),
      r.circuit,
    );
    avr.setEncoders(r.encoders);
    let sawLeftForward = false;
    let sawRightBack = false;
    for (let t = 0; t < 4000; t += 20) {
      await avr.run(20);
      if (r.left() > 0) sawLeftForward = true;
      if (r.right() < 0) sawRightBack = true;
    }
    const arc = (Math.PI * 12.6) / 4; // 9.9 cm
    expect(sawLeftForward && sawRightBack).toBe(true);
    expect(Math.abs(r.turns.left) * CIRCUMFERENCE_CM).toBeGreaterThan(arc - 1.5);
    expect(Math.abs(r.turns.right) * CIRCUMFERENCE_CM).toBeLessThan(arc + 2);
    expect(r.left()).toBe(0);
  }, 240_000);

  it('"keep moving forward" then "wait 3 seconds": the wheels stay balanced while the program waits', async () => {
    const r = robot(0.7);
    const avr = new AvrBoard(
      compile(
        workspace([
          program(
            setup(),
            block('robot_go', {
              fields: { DIR: 'FORWARD' },
              inputs: { SPEED: n(60) },
            }),
            block('tariro_wait_seconds', { inputs: { SECONDS: n(3) } }),
            block('robot_stop'),
          ),
        ]),
      ),
      r.circuit,
    );
    avr.setEncoders(r.encoders);
    await avr.run(4000);
    const [l, rt] = [r.turns.left * CIRCUMFERENCE_CM, r.turns.right * CIRCUMFERENCE_CM];
    expect(l).toBeGreaterThan(20);
    expect(Math.abs(l - rt)).toBeLessThan(2.5);
    expect(r.right()).toBe(0);
  }, 240_000);
});
