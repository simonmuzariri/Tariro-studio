/** The C++ the machine-learning blocks write compiles for the boards (real toolchain). */
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateArduino, getBoard } from '@tariro-studio/core';
import { createRegistry } from '../src/index.js';
import { lightModel, mlWorkspace, soilModel } from './ml-programs.js';

const cli = (() => {
  const c = process.env['ARDUINO_CLI'] ?? 'arduino-cli';
  return spawnSync(c, ['version'], { encoding: 'utf8' }).status === 0 ? c : undefined;
})();

describe.skipIf(!cli)('machine learning in uploaded programs', () => {
  it.each(['arduino-uno', 'malkon-one', 'tariro'])('the trained models compile for %s', (id) => {
    const board = getBoard(id);
    const { code } = generateArduino(mlWorkspace(), board, createRegistry(), { dataModels: [soilModel, lightModel] });
    const dir = mkdtempSync(join(tmpdir(), 'tariro-ml-'));
    try {
      mkdirSync(join(dir, 'sketch'));
      writeFileSync(join(dir, 'sketch', 'sketch.ino'), code);
      const r = spawnSync(cli!, ['compile', '--fqbn', board.fqbn!, '--build-path', join(dir, 'build'), join(dir, 'sketch')], { encoding: 'utf8', timeout: 180_000 });
      expect(r.status, r.stderr).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
