import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { EngineSetupState } from '@tariro-studio/core';
import { EngineSetup, engineRefs, parseProgress, parseSize } from '../src/main/services/engine-setup';

describe('setting up the PCB engine by itself', () => {
  it('asks Flatpak for KiCad, its libraries and (only when wanted) the 3D models, by full reference', () => {
    expect(engineRefs('x64', false)).toEqual([
      'app/org.kicad.KiCad/x86_64/stable',
      'runtime/org.kicad.KiCad.Library.Symbols/x86_64/stable',
      'runtime/org.kicad.KiCad.Library.Footprints/x86_64/stable',
      'runtime/org.kicad.KiCad.Library.Templates/x86_64/stable',
    ]);
    expect(engineRefs('arm64', true)).toContain('runtime/org.kicad.KiCad.Library.Packages3D/aarch64/stable');
  });
  it('reads Flatpak’s sizes and progress lines', () => {
    expect(parseSize('602.4 MB')).toBeCloseTo(602.4, 6);
    expect(parseSize('1.3 GB')).toBeCloseTo(1300, 6);
    expect(parseSize('24.0 kB')).toBeCloseTo(0.024, 6);
    expect(parseSize('nothing')).toBeUndefined();
    expect(parseProgress('Installing 2/5… ████████▌           42%  8.1 MB/s  01:12')).toEqual({ step: 2, steps: 5, percent: 42, text: 'Installing 2/5… 42% 8.1 MB/s 01:12' });
    expect(parseProgress('Skipping: org.kicad.KiCad.Library.Templates/x86_64/stable is already installed')).toEqual({ text: 'Skipping: org.kicad.KiCad.Library.Templates/x86_64/stable is already installed' });
  });
  it('says the engine is there when it is, without running anything', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tariro-engine-'));
    try {
      const s = new EngineSetup(dir, () => {}, () => ({ ready: true, models: false }));
      expect(s.status()).toMatchObject({ phase: 'done', models: false });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // With Flatpak and the engine already installed for this user, the real setup runs every step
  // (download site, sizes, install) and Flatpak skips what is there: nothing is downloaded.
  const flatpak = process.platform === 'linux' && spawnSync('flatpak', ['--version']).status === 0;
  const installed = flatpak && engineRefs(process.arch, false).every((r) => spawnSync('flatpak', ['info', '--user', r.replace(/^(app|runtime)\//, '')]).status === 0);
  it.skipIf(!installed)('runs the real Flatpak setup when everything is already installed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tariro-engine-'));
    const seen: EngineSetupState[] = [];
    let ready = false;
    try {
      const s = new EngineSetup(dir, (st) => seen.push({ ...st }), (refresh) => ({ ready: ready || refresh, models: false }));
      expect(s.status().phase).toBe('idle');
      const end = await s.start(false);
      expect(end.phase).toBe('done');
      expect(end.downloadMb).toBe(0);
      expect(seen.some((x) => x.phase === 'installing')).toBe(true);
      expect(seen.some((x) => /already installed/.test(x.detail ?? ''))).toBe(true);
      expect(JSON.parse(readFileSync(join(dir, 'engine-setup.json'), 'utf8'))).toEqual({ declined: false });
      ready = true;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 300_000);
});
