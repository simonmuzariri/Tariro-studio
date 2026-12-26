import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EngineSetupState } from '@tariro-studio/core';
import { ENGINE_VERSION, EngineSetup, WINDOWS_ENGINE, engineRefs, olderVersion, parseProgress, parseSize, type EngineDownload } from '../src/main/services/engine-setup';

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

describe('keeping the PCB engine up to date', () => {
  it('compares versions by number', () => {
    expect(olderVersion('9.0.9', '10.0.9')).toBe(true);
    expect(olderVersion('10.0.8', '10.0.9')).toBe(true);
    expect(olderVersion('10.0', '10.0.9')).toBe(true);
    expect(olderVersion('10.0.9', '10.0.9')).toBe(false);
    expect(olderVersion('10.0.10', '10.0.9')).toBe(false);
    expect(olderVersion('10.0.9-rc1', '10.0.9')).toBe(false);
    expect(olderVersion('11.0.0', '10.0.9')).toBe(false);
  });
  it('the Windows installer is the same version', () => {
    expect(WINDOWS_ENGINE.url).toContain(`/${ENGINE_VERSION}/kicad-${ENGINE_VERSION}-x86_64.exe`);
    expect(WINDOWS_ENGINE.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('setting up the PCB engine on Windows', () => {
  const file = Buffer.from('a stand-in for the installer '.repeat(5000));
  let dir: string;
  let server: Server;
  let engine: EngineDownload;
  let hang = false;
  /** The Windows setup with the installer's run replaced: `install` says what it does. */
  class WindowsSetup extends EngineSetup {
    ran: string[] = [];
    install: (path: string) => number = () => 0;
    protected override runInstaller(path: string): Promise<number> {
      this.ran.push(path);
      return Promise.resolve(this.install(path));
    }
  }
  const setup = (version: () => string | null, seen: EngineSetupState[] = [], from: EngineDownload = engine) =>
    new WindowsSetup(dir, (s) => seen.push({ ...s }), () => ({ ready: version() !== null, models: true, version: version() }), 'x64', undefined, 'win32', dir, from);

  beforeEach(async () => {
    hang = false;
    dir = mkdtempSync(join(tmpdir(), 'tariro-engine-win-'));
    server = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Length': file.length });
      if (hang) res.write(file.subarray(0, 1000));
      else res.end(file);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    engine = { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/engine.exe`, bytes: file.length, sha256: createHash('sha256').update(file).digest('hex') };
  });
  afterEach(() => {
    server.closeAllConnections();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('downloads, checks and installs it, and leaves no download or new desktop shortcut behind', async () => {
    let version: string | null = null;
    const seen: EngineSetupState[] = [];
    const s = setup(() => version, seen);
    const shortcut = join(dir, 'KiCad 10.0.lnk');
    s.install = (path) => {
      expect(readFileSync(path).equals(file)).toBe(true);
      writeFileSync(shortcut, '');
      version = ENGINE_VERSION;
      return 0;
    };
    expect(s.status().phase).toBe('idle');
    expect(await s.start(false)).toMatchObject({ phase: 'done', outdated: false });
    expect(s.ran).toHaveLength(1);
    expect(existsSync(shortcut)).toBe(false);
    expect(existsSync(s.ran[0]!)).toBe(false);
    expect(seen.some((x) => x.step === 1 && x.canStop)).toBe(true);
    expect(seen.some((x) => x.step === 2 && x.canStop === false)).toBe(true);
    expect(s.status().phase).toBe('done');
  });
  it('never runs a download that is not the expected file', async () => {
    const s = setup(() => null, [], { ...engine, sha256: '0'.repeat(64) });
    const end = await s.start(false);
    expect(end.phase).toBe('failed');
    expect(end.error).toMatch(/not the expected file/);
    expect(s.ran).toEqual([]);
    expect(existsSync(join(dir, 'engine-download'))).toBe(false);
  });
  it('can be stopped while it downloads, and then does not start by itself again', async () => {
    hang = true;
    const s = setup(() => null);
    const end = s.start(false);
    await new Promise((r) => setTimeout(r, 200));
    expect(s.cancel().phase).toBe('cancelled');
    expect((await end).phase).toBe('cancelled');
    expect(s.ran).toEqual([]);
    const next = setup(() => null);
    next.autoStart();
    expect(next.status().phase).toBe('idle');
  });
  it('updates an older engine by itself, keeps a shortcut that was there, and leaves a current engine alone', async () => {
    let version = '9.0.4';
    const shortcut = join(dir, 'KiCad 10.0.lnk');
    writeFileSync(shortcut, '');
    const s = setup(() => version);
    s.install = () => {
      version = ENGINE_VERSION;
      return 0;
    };
    expect(s.status()).toMatchObject({ phase: 'idle', outdated: true });
    s.autoStart();
    await expect.poll(() => s.status().phase).toBe('done');
    expect(s.status().outdated).toBe(false);
    expect(existsSync(shortcut)).toBe(true);
    const current = setup(() => ENGINE_VERSION);
    current.autoStart();
    expect(current.status().phase).toBe('done');
    expect(current.ran).toEqual([]);
  });
});
