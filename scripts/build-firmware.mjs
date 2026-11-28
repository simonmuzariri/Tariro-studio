// Compiles the Tariro runner (resources/firmware/tariro-runner) for ATmega328P boards and writes the
// .hex the Android app bundles, so a phone can install it over USB: `npm run firmware`.
// Needs arduino-cli with the AVR core (ARDUINO_CLI, or the bundled one).
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = process.env.ARDUINO_CLI ?? join(root, 'resources', 'arduino-cli', `${process.platform}-${process.arch}`, 'arduino-cli');
const build = mkdtempSync(join(tmpdir(), 'tariro-runner-'));
try {
  execFileSync(cli, ['compile', '--fqbn', 'arduino:avr:uno', '--libraries', join(root, 'resources', 'arduino-libraries'), '--build-path', build, join(root, 'resources', 'firmware', 'tariro-runner')], { stdio: 'inherit' });
  const out = join(root, 'packages', 'app', 'src', 'renderer', 'src', 'assets', 'firmware', 'tariro-runner.uno.hex');
  copyFileSync(join(build, 'tariro-runner.ino.hex'), out);
  console.log(`Wrote ${out}`);
} finally {
  rmSync(build, { recursive: true, force: true });
}
