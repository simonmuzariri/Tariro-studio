/**
 * Setting up the PCB engine (KiCad) by itself, so people only ever download Tariro Studio.
 *
 * On Linux the engine comes from a Flatpak repository (Flathub by default; Omorfo can point
 * TARIRO_ENGINE_FLATPAKREPO at its own mirror): KiCad, its symbol, footprint and template libraries,
 * and the runtime it needs, installed for the current user (no administrator password). The .deb
 * package depends on Flatpak, so it is there; an AppImage on a computer without Flatpak can install
 * it through the system's password prompt (pkexec apt-get), when apt is the package manager.
 *
 * On Windows it is KiCad's own installer, from KiCad's release page: downloaded once (about 1 GB), checked
 * against the SHA-256 below, and run silently for the current user only (no administrator password).
 *
 * An engine older than ENGINE_VERSION, whoever installed it, is brought up to date the same way.
 *
 * Everything runs as fixed commands with fixed arguments, without a shell. The 3D part models
 * (3.2 GB more) are added only when asked for.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, statfsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import type { EngineSetupState } from '@tariro-studio/core';

export const FLATHUB_REPO = 'https://dl.flathub.org/repo/flathub.flatpakrepo';
const APP_ID = 'org.kicad.KiCad';

/**
 * The engine version Tariro Studio is made and tested with: KiCad's latest stable release. To move to a
 * newer one, change it here together with the Windows installer's address, size and SHA-256 (both on
 * KiCad's GitHub release), and deploy/pcb-libraries.sh.
 */
export const ENGINE_VERSION = '10.0.9';
export interface EngineDownload {
  url: string;
  bytes: number;
  sha256: string;
}
export const WINDOWS_ENGINE: EngineDownload = {
  url: `https://github.com/KiCad/kicad-source-mirror/releases/download/${ENGINE_VERSION}/kicad-${ENGINE_VERSION}-x86_64.exe`,
  bytes: 974_011_872,
  sha256: '57fbbddd41a2a5b9d12d7c650bb159033d508396088582be2e79ac9c1286130a',
};
/** Room for the download and the installed engine with its libraries and 3D models. */
const WINDOWS_FREE_BYTES = 10e9;

/** Is version `a` older than `b`? Compares the numbers only ("10.0.9-rc1" counts as 10.0.9). */
export function olderVersion(a: string, b: string): boolean {
  const n = (v: string) => (/^\d+(\.\d+)*/.exec(v.trim())?.[0] ?? '0').split('.').map(Number);
  const [x, y] = [n(a), n(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0);
  return false;
}

/** Download to a file and check its size and SHA-256; anything else is deleted and refused. */
export async function downloadChecked(d: EngineDownload, file: string, signal: AbortSignal, onBytes: (done: number) => void): Promise<void> {
  try {
    const res = await fetch(d.url, { redirect: 'follow', signal });
    if (!res.ok || !res.body) throw new Error(`the download site answered ${res.status}`);
    const hash = createHash('sha256');
    let done = 0;
    const check = new Transform({
      transform(chunk: Buffer, _enc, next) {
        done += chunk.length;
        if (done > d.bytes) return next(new Error('the download is not the expected file'));
        hash.update(chunk);
        onBytes(done);
        next(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(res.body as ReadableStream), check, createWriteStream(file), { signal });
    if (done !== d.bytes || hash.digest('hex') !== d.sha256) throw new Error('the download is not the expected file');
  } catch (e) {
    rmSync(file, { force: true });
    throw e;
  }
}

/** The Flatpak references the engine needs (and the 3D models when asked). */
export function engineRefs(arch: string, models: boolean): string[] {
  const a = arch === 'arm64' ? 'aarch64' : 'x86_64';
  const refs = [`app/${APP_ID}/${a}/stable`, ...['Symbols', 'Footprints', 'Templates'].map((l) => `runtime/${APP_ID}.Library.${l}/${a}/stable`)];
  if (models) refs.push(`runtime/${APP_ID}.Library.Packages3D/${a}/stable`);
  return refs;
}

/** Sizes as Flatpak prints them ("602.4 MB", "1.3 GB", "24.0 kB") in megabytes. */
export function parseSize(s: string): number | undefined {
  const m = /([\d.]+)\s*(bytes|kB|MB|GB|TB)/.exec(s);
  if (!m) return undefined;
  const k: Record<string, number> = { bytes: 1e-6, kB: 1e-3, MB: 1, GB: 1e3, TB: 1e6 };
  return Number(m[1]) * k[m[2]!]!;
}

/**
 * What a line of `flatpak install` output says: which step of how many, the percentage, and a short
 * description. Flatpak redraws its progress with carriage returns, so the caller splits on them.
 */
export function parseProgress(line: string): { step?: number; steps?: number; percent?: number; text: string } {
  const text = line.replace(ANSI, '').replace(/[█▉▊▋▌▍▎▏░▒▓]+/g, '').replace(/\s+/g, ' ').trim();
  const out: { step?: number; steps?: number; percent?: number; text: string } = { text };
  const st = /(\d+)\/(\d+)/.exec(text);
  if (st && /Installing|Updating|Downloading/i.test(text)) {
    out.step = Number(st[1]);
    out.steps = Number(st[2]);
  }
  const pc = /(\d{1,3})%/.exec(text);
  if (pc) out.percent = Math.min(100, Number(pc[1]));
  return out;
}

/** Terminal colour and cursor codes (ESC [ … letter). */
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, 'g');

const run = (cmd: string, args: string[], timeout = 60_000) => spawnSync(cmd, args, { encoding: 'utf8', timeout });
const has = (cmd: string) => {
  try {
    return run(cmd, ['--version'], 10_000).status === 0;
  } catch {
    return false;
  }
};

export class EngineSetup {
  private state: EngineSetupState = { phase: 'idle', models: false };
  private child: ChildProcess | null = null;
  private download: AbortController | null = null;
  /** An update ran in this session: do not ask for another when the download site has nothing newer. */
  private updated = false;
  private readonly prefsFile: string;
  constructor(
    private readonly stateDir: string,
    private readonly emit: (s: EngineSetupState) => void,
    /** Is a usable engine (KiCad 8 or later, with its libraries) already here, and which version? Re-checks when asked. */
    private readonly engineReady: (refresh: boolean) => { ready: boolean; models: boolean; version?: string | null },
    private readonly arch = process.arch,
    private readonly repo = process.env['TARIRO_ENGINE_FLATPAKREPO'] || FLATHUB_REPO,
    private readonly platform: NodeJS.Platform = process.platform,
    /** The person's desktop folder: the engine's own shortcut does not stay there. */
    private readonly desktop?: string,
    private readonly windowsEngine: EngineDownload = WINDOWS_ENGINE,
  ) {
    this.prefsFile = join(stateDir, 'engine-setup.json');
  }

  private set(s: Partial<EngineSetupState>) {
    this.state = { ...this.state, ...s };
    this.emit(this.state);
  }
  private get remote() {
    return this.repo === FLATHUB_REPO ? 'flathub' : 'tariro-engine';
  }
  /** The person stopped the setup: do not start it by itself again (a button still does). */
  private get declined(): boolean {
    try {
      return existsSync(this.prefsFile) && (JSON.parse(readFileSync(this.prefsFile, 'utf8')) as { declined?: boolean }).declined === true;
    } catch {
      return false;
    }
  }
  private setDeclined(v: boolean) {
    try {
      writeFileSync(this.prefsFile, JSON.stringify({ declined: v }));
    } catch {
      /* not important */
    }
  }

  /** This system's way of setting the engine up, if it has one. (Windows on ARM runs the x64 app and engine.) */
  private get way(): 'flatpak' | 'windows' | null {
    return this.platform === 'linux' ? 'flatpak' : this.platform === 'win32' ? 'windows' : null;
  }

  status(): EngineSetupState {
    if (this.child || this.download) return this.state;
    const e = this.engineReady(false);
    const outdated = e.ready && !this.updated && !!e.version && olderVersion(e.version, ENGINE_VERSION);
    const flatpak = this.way === 'flatpak' && has('flatpak');
    const phase =
      e.ready && !outdated ? 'done'
      : this.state.phase === 'failed' || this.state.phase === 'cancelled' ? this.state.phase
      : !this.way ? 'manual'
      : this.way === 'windows' || flatpak ? 'idle'
      : 'needs-flatpak';
    this.state = { ...this.state, phase, outdated, models: e.models, canInstallFlatpak: this.way === 'flatpak' && !flatpak && existsSync('/usr/bin/apt-get') && existsSync('/usr/bin/pkexec') };
    return this.state;
  }

  /** Start by itself after the app opens: no engine yet or an old one, and not stopped before. */
  autoStart(): void {
    if (!this.way || this.declined) return;
    const s = this.status();
    if (s.phase === 'idle') void this.start(false);
  }

  /** How much would be downloaded (MB) for what is missing; undefined when it cannot be found out. */
  private downloadSize(refs: string[]): number | undefined {
    let total = 0;
    try {
      const installed = new Set(`${run('flatpak', ['list', '--user', '--columns=ref']).stdout}\n${run('flatpak', ['list', '--system', '--columns=ref']).stdout}`.split('\n').map((l) => l.trim()));
      const missing = this.state.outdated ? refs : refs.filter((r) => !installed.has(r.replace(/^(app|runtime)\//, '')));
      for (const r of missing) {
        const info = run('flatpak', ['remote-info', '--user', this.remote, r]).stdout;
        total += parseSize(/Download:\s*(.+)/.exec(info)?.[1] ?? '') ?? 0;
        // The app's runtime comes with it when it is not installed yet.
        const rt = /Runtime:\s*(\S+)/.exec(info)?.[1];
        if (rt && r.startsWith('app/') && !installed.has(rt)) total += parseSize(/Download:\s*(.+)/.exec(run('flatpak', ['remote-info', '--user', this.remote, `runtime/${rt}`]).stdout)?.[1] ?? '') ?? 0;
      }
      return Math.round(total);
    } catch {
      return undefined;
    }
  }

  /** Install the engine (and the 3D models when asked). Resolves when finished, stopped or failed. */
  async start(models: boolean): Promise<EngineSetupState> {
    if (this.child || this.download) return this.state;
    if (!this.way || (this.way === 'flatpak' && !has('flatpak'))) {
      this.set({ phase: this.way ? 'needs-flatpak' : 'manual' });
      return this.state;
    }
    this.setDeclined(false);
    this.set({ phase: 'installing', step: undefined, steps: undefined, percent: undefined, downloadMb: undefined, detail: 'Getting ready…', error: undefined, installingModels: models, canStop: true });
    if (this.way === 'windows') return this.startWindows();
    const add = run('flatpak', ['remote-add', '--user', '--if-not-exists', this.remote, this.repo], 120_000);
    if (add.status !== 0) return this.fail(`The engine's download site could not be added: ${(add.stderr || add.stdout || '').trim().split('\n').pop() ?? 'no answer'}. Check the internet connection and try again.`);
    const refs = engineRefs(this.arch, models);
    // Without this, Flatpak leaves what is installed as it is.
    const update = this.state.outdated ? ['--or-update'] : [];
    const mb = this.downloadSize(refs);
    if (mb !== undefined) this.set({ downloadMb: mb });
    return new Promise((resolve) => {
      const child = spawn('flatpak', ['install', '--user', '-y', '--noninteractive', ...update, this.remote, ...refs], { stdio: ['ignore', 'pipe', 'pipe'] });
      this.child = child;
      let tail = '';
      const onData = (buf: Buffer) => {
        const parts = `${tail}${buf.toString('utf8')}`.split(/[\r\n]/);
        tail = parts.pop() ?? '';
        for (const p of parts) {
          if (!p.trim()) continue;
          const g = parseProgress(p);
          this.set({ detail: g.text.slice(0, 200), ...(g.step !== undefined ? { step: g.step, steps: g.steps } : {}), ...(g.percent !== undefined ? { percent: g.percent } : {}) });
        }
      };
      child.stdout?.on('data', onData);
      child.stderr?.on('data', onData);
      child.on('error', (err) => {
        this.child = null;
        resolve(this.fail(err.message));
      });
      child.on('close', (code, signal) => {
        this.child = null;
        if (this.state.phase === 'cancelled') return resolve(this.state);
        if (code !== 0) return resolve(this.fail(`${tail.trim() || this.state.detail || `flatpak stopped (${signal ?? code})`}`));
        resolve(this.finish());
      });
    });
  }
  /** Look at what was installed. */
  private finish(): EngineSetupState {
    const e = this.engineReady(true);
    if (!e.ready) return this.fail('The engine was installed but does not answer yet. Close Tariro Studio and open it again.');
    this.updated = true;
    this.set({ phase: 'done', percent: 100, detail: undefined, outdated: false, models: e.models, installingModels: false });
    return this.state;
  }

  /** Windows: download KiCad's installer, check it, and run it silently for this user. */
  private async startWindows(): Promise<EngineSetupState> {
    const d = this.windowsEngine;
    const dir = join(this.stateDir, 'engine-download');
    const file = join(dir, `engine-${ENGINE_VERSION}.exe`);
    const abort = (this.download = new AbortController());
    try {
      // Left over from a download that was cut short.
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      const disk = statfsSync(dir);
      const free = disk.bavail * disk.bsize;
      if (free < WINDOWS_FREE_BYTES && d === WINDOWS_ENGINE) return this.fail(`The PCB engine needs ${WINDOWS_FREE_BYTES / 1e9} GB of free disk space, and this computer has ${(free / 1e9).toFixed(1)} GB. Free some space, then try again.`);
      this.set({ step: 1, steps: 2, percent: 0, downloadMb: Math.round(d.bytes / 1e6), detail: 'Downloading…' });
      let shown = 0;
      await downloadChecked(d, file, abort.signal, (done) => {
        const percent = Math.floor((done / d.bytes) * 100);
        if (percent === shown) return;
        shown = percent;
        this.set({ percent, detail: `Downloaded ${Math.round(done / 1e6)} of ${Math.round(d.bytes / 1e6)} MB.` });
      });
      if (abort.signal.aborted) return this.state;
      // Stopping the installer half way would leave a broken engine, so from here it runs to its end.
      this.set({ step: 2, percent: undefined, canStop: false, detail: 'Installing; this takes a few minutes.' });
      const shortcut = this.desktop && join(this.desktop, `KiCad ${ENGINE_VERSION.split('.').slice(0, 2).join('.')}.lnk`);
      const hadShortcut = !!shortcut && existsSync(shortcut);
      const code = await this.runInstaller(file);
      if (code !== 0) return this.fail(`The engine's installer stopped (code ${code}). Close any open PCB editor windows and try again.`);
      if (shortcut && !hadShortcut) rmSync(shortcut, { force: true });
      return this.finish();
    } catch (e) {
      if (abort.signal.aborted) return this.state;
      const cause = e instanceof Error && e.cause instanceof Error ? ` (${e.cause.message})` : '';
      return this.fail(`The PCB engine could not be downloaded: ${e instanceof Error ? e.message : String(e)}${cause}. Check the internet connection and try again.`);
    } finally {
      this.download = null;
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
    }
  }
  /** The installer's exit code. /S: no windows; /currentuser: into this person's own programs, no password. */
  protected runInstaller(file: string): Promise<number | string> {
    return new Promise((resolve) => {
      const child = spawn(file, ['/S', '/currentuser'], { stdio: 'ignore', windowsHide: true });
      this.child = child;
      const end = (code: number | string) => {
        this.child = null;
        resolve(code);
      };
      child.on('error', (err) => end(err.message));
      child.on('close', (code, signal) => end(code ?? signal ?? 'unknown'));
    });
  }
  private fail(error: string): EngineSetupState {
    this.set({ phase: 'failed', error, installingModels: false });
    return this.state;
  }
  cancel(): EngineSetupState {
    if ((this.child || this.download) && this.state.canStop !== false) {
      this.setDeclined(true);
      this.set({ phase: 'cancelled', detail: undefined, installingModels: false });
      this.download?.abort();
      this.child?.kill('SIGTERM');
    }
    return this.state;
  }
  /** Install Flatpak itself through the system's password prompt (apt-based systems), then the engine. */
  async installFlatpak(): Promise<EngineSetupState> {
    if (!existsSync('/usr/bin/apt-get') || !existsSync('/usr/bin/pkexec')) return this.fail('Install Flatpak with your system’s software centre, then press Look again.');
    this.set({ phase: 'installing', detail: 'Installing Flatpak (your computer asks for your password)…', error: undefined });
    const ok = await new Promise<boolean>((resolve) => {
      const c = spawn('/usr/bin/pkexec', ['/usr/bin/apt-get', 'install', '-y', 'flatpak'], { stdio: 'ignore' });
      c.on('error', () => resolve(false));
      c.on('close', (code) => resolve(code === 0));
    });
    if (!ok || !has('flatpak')) return this.fail('Flatpak was not installed (the password prompt was closed, or apt could not install it).');
    return this.start(false);
  }
}
