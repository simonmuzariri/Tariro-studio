/**
 * The Tariro live firmware with the real toolchain (`npm run test:compile`): the Firmata library's
 * StandardFirmata, changed by `tariroFirmata`, compiled by arduino-cli and run in the AVR emulator.
 * The live-mode client (`FirmataBoard`) talks to it over the emulated serial port, as the app talks
 * to a real board: it times an HC-SR04's echo and counts a wheel encoder's pulses on the chip.
 */
import { describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { AvrBoard, FirmataBoard, FirmataError, parseHex, tariroFirmata, type AvrCircuit } from '../src/index.js';

const cli = (() => {
  const c = process.env['ARDUINO_CLI'] ?? 'arduino-cli';
  return spawnSync(c, ['version'], { encoding: 'utf8' }).status === 0 ? c : undefined;
})();

/** StandardFirmata from the installed Firmata library, as the app finds it. */
const standardFirmata = (() => {
  if (!cli) return undefined;
  try {
    const listed = JSON.parse(spawnSync(cli, ['lib', 'list', 'Firmata', '--json'], { encoding: 'utf8' }).stdout) as { installed_libraries?: Array<{ library: { name: string; examples?: string[] } }> };
    const dir = listed.installed_libraries?.find((l) => l.library.name === 'Firmata')?.library.examples?.find((e) => basename(e) === 'StandardFirmata');
    return dir ? readFileSync(join(dir, 'StandardFirmata.ino'), 'utf8') : undefined;
  } catch {
    return undefined;
  }
})();

function compile(code: string): Uint16Array {
  const dir = mkdtempSync(join(tmpdir(), 'tariro-firmata-'));
  try {
    mkdirSync(join(dir, 'sketch'));
    writeFileSync(join(dir, 'sketch', 'sketch.ino'), code);
    execFileSync(cli!, ['compile', '--fqbn', 'arduino:avr:uno', '--build-path', join(dir, 'build'), join(dir, 'sketch')], { stdio: 'ignore', timeout: 240_000 });
    return parseHex(readFileSync(join(dir, 'build', 'sketch.ino.hex'), 'utf8'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const hex = standardFirmata && cli ? compile(tariroFirmata(standardFirmata)) : undefined;

/** A robot: an HC-SR04 on TRIG 12 / ECHO 13 seeing `cm`, and a wheel encoder on pin 2 turning at half speed. */
function robot(cm: () => number) {
  const circuit: AvrCircuit = {
    digitalWrite: async () => {},
    analogWrite: async () => {},
    digitalRead: async () => false,
    analogRead: async () => 0,
    ultrasonics: () => [{ trig: 12, echo: 13 }],
    distanceCm: () => cm(),
  };
  const avr = new AvrBoard(hex!, circuit, (text) => board.receive([...text].map((c) => c.charCodeAt(0))));
  avr.setEncoders([{ pin: 2, slots: 20, rpm: 150, speed: () => 0.5 }]);
  // Program time runs while the client waits, as real time does for a real board.
  const board = new FirmataBoard((bytes) => avr.serialInput(bytes), { sleep: (ms) => avr.run(ms), now: () => avr.millis, replyMs: 1000 });
  return { avr, board };
}

describe.skipIf(!hex)('the Tariro live firmware on the chip', () => {
  it('introduces itself as TariroFirmata and still drives pins like StandardFirmata', async () => {
    const { board } = robot(() => 50);
    const fw = await board.handshake(4000);
    expect(fw?.name).toMatch(/^TariroFirmata/);
    expect(board.hasSensors).toBe(true);
    expect(await board.analogRead(0)).toBe(0);
  }, 300_000);

  it('times the ultrasonic echo on the board: the distance in mm, and 0 with nothing in range', async () => {
    let cm = 37;
    const { board } = robot(() => cm);
    await board.handshake(4000);
    expect(Math.abs((await board.ultrasonicMm(12, 13)) - 370)).toBeLessThan(15);
    cm = 120;
    expect(Math.abs((await board.ultrasonicMm(12, 13)) - 1200)).toBeLessThan(30);
    cm = 0;
    expect(await board.ultrasonicMm(12, 13)).toBe(0);
  }, 300_000);

  it('counts a wheel encoder’s pulses on an interrupt pin, and refuses a pin without an interrupt', async () => {
    const { avr, board } = robot(() => 50);
    await board.handshake(4000);
    const first = await board.encoderCount(2);
    const t0 = avr.millis;
    await avr.run(2000);
    const n = (await board.encoderCount(2)) - first;
    // Half of 150 RPM, 20 slots (one pulse each): 20 × 1.25 turns a second.
    const expected = ((avr.millis - t0) / 1000) * ((0.5 * 150) / 60) * 20;
    expect(Math.abs(n - expected)).toBeLessThan(expected * 0.1);
    await expect(board.encoderCount(7)).rejects.toThrow(FirmataError);
  }, 300_000);
});
