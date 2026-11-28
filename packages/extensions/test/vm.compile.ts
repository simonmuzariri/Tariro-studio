/**
 * The Tariro runner firmware, compiled with the real toolchain and run on the emulated ATmega328P:
 * programs go to it over its serial port exactly as the phone sends them (frames in chunks, each
 * answered), and then run on the circuit.
 */
import { describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AVRUSART, CPU, avrInstruction, usart0Config } from 'avr8js';
import { AvrBoard, CircuitSimulator, CMD, flashOptiboot, frame, getBoard, hexToBytes, parseHex, programFrames, Received, runnerInfo, sendToRunner, type Circuit, type SerialLink } from '@tariro-studio/core';
import { compileVm, deriveCircuit, EXAMPLES } from '../src/index.js';
import { factorialWorkspace } from './vm-programs.js';

const root = join(import.meta.dirname, '..', '..', '..');
const cli = (() => {
  const c = process.env['ARDUINO_CLI'] ?? 'arduino-cli';
  return spawnSync(c, ['version'], { encoding: 'utf8' }).status === 0 ? c : undefined;
})();

function compileRunnerHex(): string {
  const dir = mkdtempSync(join(tmpdir(), 'tariro-runner-'));
  try {
    execFileSync(cli!, ['compile', '--fqbn', 'arduino:avr:uno', '--libraries', join(root, 'resources', 'arduino-libraries'), '--build-path', dir, join(root, 'resources', 'firmware', 'tariro-runner')], { stdio: 'ignore', timeout: 180_000 });
    return readFileSync(join(dir, 'tariro-runner.ino.hex'), 'utf8');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function compileRunner(): Uint16Array {
  const dir = mkdtempSync(join(tmpdir(), 'tariro-runner-'));
  try {
    execFileSync(cli!, ['compile', '--fqbn', 'arduino:avr:uno', '--libraries', join(root, 'resources', 'arduino-libraries'), '--build-path', dir, join(root, 'resources', 'firmware', 'tariro-runner')], { stdio: 'ignore', timeout: 180_000 });
    return parseHex(readFileSync(join(dir, 'tariro-runner.ino.hex'), 'utf8'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const board = getBoard('malkon-one');

/** The runner on a circuit, with a way to send frames and wait for its answer line. */
function bench(firmware: Uint16Array, circuit: Circuit) {
  const sim = new CircuitSimulator(circuit, board);
  let out = '';
  const avr = new AvrBoard(firmware, sim, (t) => (out += t));
  const until = async (re: RegExp, ms = 3000) => {
    for (let t = 0; t < ms && !re.test(out); t += 20) await avr.run(20);
    const m = re.exec(out);
    if (!m) throw new Error(`No "${re}" from the runner; it said: ${JSON.stringify(out.slice(-300))}`);
    out = out.slice(m.index + m[0].length);
    return m[0];
  };
  const send = async (f: Uint8Array) => {
    avr.serialInput(f);
    return until(/@TV (OK|ERR)[^\n]*\n/, 5000);
  };
  return { sim, avr, until, send, output: () => out };
}

describe.skipIf(!cli)('the Tariro runner on the emulated ATmega328P', () => {
  const firmware = cli ? compileRunner() : new Uint16Array();

  it('the runner the Android app carries is this source, compiled (run `npm run firmware` after changing it)', () => {
    const bundled = readFileSync(join(root, 'packages', 'app', 'src', 'renderer', 'src', 'assets', 'firmware', 'tariro-runner.uno.hex'), 'utf8');
    expect(bundled).toBe(compileRunnerHex());
  });

  it('starts with no program and says what it is', async () => {
    const b = bench(firmware, { parts: [] });
    expect(await b.until(/@TV READY[^\n]*\n/)).toContain('no program');
    expect(await b.send(frame(CMD.INFO))).toMatch(/@TV OK tariro-runner 1 format 2 bytes 1024 program none/);
  });

  it('takes Blink over serial in chunks and runs it: pin 13 on and off every second', async () => {
    const ex = EXAMPLES.find((e) => e.name === 'blink')!;
    const { bytes } = compileVm(ex.workspace, board);
    const b = bench(firmware, deriveCircuit(ex.workspace, board).circuit);
    await b.until(/@TV READY[^\n]*\n/);
    const replies: string[] = [];
    for (const f of programFrames(bytes!)) replies.push(await b.send(f));
    expect(replies.at(-1)).toContain('@TV OK running');
    expect(replies.every((r) => r.startsWith('@TV OK'))).toBe(true);
    // Sample the LED over 3 seconds.
    const levels: number[] = [];
    for (let i = 0; i < 6; i++) {
      await b.avr.run(500);
      levels.push((b.sim.getState().parts['led:D13']?.level ?? 0) > 0.3 ? 1 : 0);
    }
    expect(levels.join('')).toMatch(/1+0+1+0+/);
  });

  it('runs the learner\u2019s own blocks on the chip, one calling itself (factorial)', async () => {
    const { bytes, problems } = compileVm(factorialWorkspace(), board);
    expect(problems).toEqual([]);
    const b = bench(firmware, { parts: [] });
    await b.until(/@TV READY[^\n]*\n/);
    for (const f of programFrames(bytes!)) await b.send(f);
    expect(await b.until(/120\r?\n/, 3000)).toBeTruthy();
    expect(b.output()).not.toContain('ERR');
  });

  it('a damaged chunk is refused, and a program never runs half-written', async () => {
    const ex = EXAMPLES.find((e) => e.name === 'blink')!;
    const { bytes } = compileVm(ex.workspace, board);
    const b = bench(firmware, { parts: [] });
    await b.until(/@TV READY[^\n]*\n/);
    const frames = programFrames(bytes!);
    const bad = frames[1]!.slice();
    bad[6] ^= 0xff;
    expect(await b.send(bad)).toContain('ERR checksum');
    // Only the first chunk, then RUN: the checksum over the whole program does not match.
    expect(await b.send(frames[0]!)).toContain('OK');
    expect(await b.send(frames.at(-1)!)).toMatch(/ERR the stored program is damaged/);
  });

  it('the soil moisture example: the LCD shows the moisture and the program prints it', async () => {
    const ex = EXAMPLES.find((e) => e.name === 'soil-moisture')!;
    const { bytes, problems } = compileVm(ex.workspace, board);
    expect(problems).toEqual([]);
    const b = bench(firmware, deriveCircuit(ex.workspace, board).circuit);
    await b.until(/@TV READY[^\n]*\n/);
    for (const f of programFrames(bytes!)) await b.send(f);
    // LiquidCrystal_I2C waits a second after starting the LCD.
    await b.until(/moisture \d+ %\r?\n/, 4000);
    const lcd = b.sim.getState().parts['lcd']!.lcd!;
    expect(lcd.lines[0]).toMatch(/^Moisture \d+ %/);
    expect(lcd.lines[1]).toBe('Needs water     ');
  });

  it('the phone flashes the runner through the board’s own bootloader (Optiboot, STK500), then sends it a program', async () => {
    // The chip as it leaves the factory for an Uno: Optiboot at 0x7E00, nothing else.
    const optiboot = readFileSync(join(process.env['HOME']!, '.arduino15/packages/arduino/hardware/avr/1.8.7/bootloaders/optiboot/optiboot_atmega328.hex'), 'utf8');
    const cpu = new CPU(parseHex(optiboot));
    const usart = new AVRUSART(cpu, usart0Config, 16_000_000);
    const received = new Received();
    usart.onByteTransmit = (b) => received.push([b]);
    const rx: number[] = [];
    // avr8js does not do SPM (a bootloader writing the flash): emulate it from the ATmega328P
    // datasheet. SPMCSR (0x57): SPMEN alone fills the page buffer with r1:r0 at Z; with PGERS it
    // erases the page at Z, with PGWRT it writes the buffer there; RWWSRE re-enables the flash.
    const SPMCSR = 0x57;
    const pageBuffer = new Uint8Array(128).fill(0xff);
    const spm = () => {
      const mode = cpu.data[SPMCSR]! & 0x1f;
      const z = cpu.data[30]! | (cpu.data[31]! << 8);
      const page = z & ~0x7f;
      if (mode === 0x01) {
        pageBuffer[z & 0x7e] = cpu.data[0]!;
        pageBuffer[(z & 0x7e) + 1] = cpu.data[1]!;
      } else if (mode === 0x03) cpu.progBytes.fill(0xff, page, page + 128);
      else if (mode === 0x05) {
        cpu.progBytes.set(pageBuffer, page);
        pageBuffer.fill(0xff);
      }
      cpu.data[SPMCSR] = cpu.data[SPMCSR]! & ~0x1f;
      cpu.pc += 1;
      cpu.cycles += 2;
    };
    // The emulated chip runs while the uploader waits: 1 ms of chip time per ms asked.
    const sleep = async (ms: number) => {
      const end = cpu.cycles + ms * 16_000;
      while (cpu.cycles < end) {
        if (rx.length && !usart.rxBusy && usart.writeByte(rx[0]!)) rx.shift();
        if (cpu.progMem[cpu.pc] === 0x95e8) spm();
        else avrInstruction(cpu);
        cpu.tick();
      }
    };
    const link: SerialLink = {
      write: async (bytes) => {
        rx.push(...bytes);
      },
      // A reset by DTR: the bootloader starts, as after an external reset (MCUSR EXTRF).
      reset: async () => {
        cpu.reset();
        cpu.data[0x54] = 0x02;
        cpu.pc = 0x7e00 / 2;
        await sleep(5);
      },
    };
    const hex = compileRunnerHex();
    const image = hexToBytes(hex);
    const phases = new Set<string>();
    await flashOptiboot(link, received, image, { sleep, onProgress: (p) => phases.add(p.phase) });
    expect([...phases]).toEqual(['connecting', 'writing', 'verifying', 'done']);
    expect([...cpu.progBytes.slice(0, image.length)]).toEqual([...image]);

    // The flash now holds the runner: start it, and send it Blink over the same link.
    const flash = new Uint16Array(cpu.progBytes.slice().buffer);
    const sim = new CircuitSimulator({ parts: [] }, board);
    const rec = new Received();
    const avr = new AvrBoard(flash, sim, (t) => rec.push([...t].map((c) => c.charCodeAt(0))));
    const runnerLink: SerialLink = { write: async (bytes) => avr.serialInput(bytes) };
    const tick = (ms: number) => avr.run(ms);
    await tick(50);
    expect(await runnerInfo(runnerLink, rec, tick)).toMatch(/tariro-runner 1/);
    const blink = compileVm(EXAMPLES.find((e) => e.name === 'blink')!.workspace, board).bytes!;
    let last = 0;
    await sendToRunner(runnerLink, rec, blink, tick, (d) => (last = d));
    expect(last).toBe(1);
  });
});
