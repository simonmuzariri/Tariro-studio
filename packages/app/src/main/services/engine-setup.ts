/**
 * Setting up the PCB engine (KiCad) by itself, so people only ever download Tariro Studio.
 *
 * On Linux the engine comes from a Flatpak repository (Flathub by default; Omorfo can point
 * TARIRO_ENGINE_FLATPAKREPO at its own mirror): KiCad, its symbol, footprint and template libraries,
 * and the runtime it needs, installed for the current user (no administrator password). The .deb
 * package depends on Flatpak, so it is there; an AppImage on a computer without Flatpak can install
 * it through the system's password prompt (pkexec apt-get), when apt is the package manager.
 *
 * Everything runs as fixed commands with fixed arguments, without a shell. The 3D part models
 * (3.2 GB more) are added only when asked for.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EngineSetupState } from '@tariro-studio/core';

export const FLATHUB_REPO = 'https://dl.flathub.org/repo/flathub.flatpakrepo';
const APP_ID = 'org.kicad.KiCad';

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
  private readonly prefsFile: string;
  constructor(
    stateDir: string,
    private readonly emit: (s: EngineSetupState) => void,
    /** Is a usable engine (KiCad 8 or later, with its libraries) already here? Re-checks when asked. */
    private readonly engineReady: (refresh: boolean) => { ready: boolean; models: boolean },
    private readonly arch = process.arch,
    private readonly repo = process.env['TARIRO_ENGINE_FLATPAKREPO'] || FLATHUB_REPO,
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

  status(): EngineSetupState {
    if (this.child) return this.state;
    const e = this.engineReady(false);
    const flatpak = process.platform === 'linux' && has('flatpak');
    const phase = e.ready ? 'done' : this.state.phase === 'failed' || this.state.phase === 'cancelled' ? this.state.phase : process.platform !== 'linux' ? 'manual' : flatpak ? 'idle' : 'needs-flatpak';
    this.state = { ...this.state, phase, models: e.models, canInstallFlatpak: process.platform === 'linux' && !flatpak && existsSync('/usr/bin/apt-get') && existsSync('/usr/bin/pkexec') };
    return this.state;
  }

  /** Start by itself after the app opens: Linux, Flatpak present, no engine yet, not stopped before. */
  autoStart(): void {
    if (process.platform !== 'linux' || this.declined) return;
    const s = this.status();
    if (s.phase === 'idle') void this.start(false);
  }

  /** How much would be downloaded (MB) for what is missing; undefined when it cannot be found out. */
  private downloadSize(refs: string[]): number | undefined {
    let total = 0;
    try {
      const installed = new Set(`${run('flatpak', ['list', '--user', '--columns=ref']).stdout}\n${run('flatpak', ['list', '--system', '--columns=ref']).stdout}`.split('\n').map((l) => l.trim()));
      const missing = refs.filter((r) => !installed.has(r.replace(/^(app|runtime)\//, '')));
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
    if (this.child) return this.state;
    if (process.platform !== 'linux' || !has('flatpak')) {
      this.set({ phase: process.platform !== 'linux' ? 'manual' : 'needs-flatpak' });
      return this.state;
    }
    this.setDeclined(false);
    this.set({ phase: 'installing', step: undefined, steps: undefined, percent: undefined, detail: 'Getting ready…', error: undefined, installingModels: models });
    const add = run('flatpak', ['remote-add', '--user', '--if-not-exists', this.remote, this.repo], 120_000);
    if (add.status !== 0) return this.fail(`The engine's download site could not be added: ${(add.stderr || add.stdout || '').trim().split('\n').pop() ?? 'no answer'}. Check the internet connection and try again.`);
    const refs = engineRefs(this.arch, models);
    const mb = this.downloadSize(refs);
    if (mb !== undefined) this.set({ downloadMb: mb });
    return new Promise((resolve) => {
      const child = spawn('flatpak', ['install', '--user', '-y', '--noninteractive', this.remote, ...refs], { stdio: ['ignore', 'pipe', 'pipe'] });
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
        const e = this.engineReady(true);
        if (!e.ready) return resolve(this.fail('The engine was installed but does not answer yet. Close Tariro Studio and open it again.'));
        this.set({ phase: 'done', percent: 100, detail: undefined, models: e.models, installingModels: false });
        resolve(this.state);
      });
    });
  }
  private fail(error: string): EngineSetupState {
    this.set({ phase: 'failed', error, installingModels: false });
    return this.state;
  }
  cancel(): EngineSetupState {
    if (this.child) {
      this.setDeclined(true);
      this.set({ phase: 'cancelled', detail: undefined, installingModels: false });
      this.child.kill('SIGTERM');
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
