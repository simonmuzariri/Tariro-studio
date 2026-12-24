/**
 * The KiCad engine behind the PCB Designer: finds the computer's KiCad (kicad-cli, the editors and
 * the standard libraries) and runs it.
 *
 * Nothing the renderer sends is ever run as a command: every kicad-cli call is built here from a
 * fixed list of operations, with paths the project service has already resolved inside a project
 * folder. Processes get no shell, a time limit, and are stopped with their children on timeout.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { footprintFromFile, symbolFromLibrary, type KicadLibraries, type KicadStatus, type LibraryEntry, type PcbEditor, type SExpr } from '@tariro-studio/core';

const FLATPAK_ID = 'org.kicad.KiCad';
const isWin = process.platform === 'win32';

/** How to run one KiCad program: the executable and the arguments that come before ours. */
export interface Launcher {
  cmd: string;
  pre: string[];
}

export interface KicadInstall {
  cli: Launcher;
  /** The editors by name (kicad, eeschema, pcbnew…); absent when they cannot be found. */
  gui?: (program: string) => Launcher;
  /** KiCad's own Python, with its pcbnew module (used for the autorouter's DSN/SES exchange). */
  python?: Launcher;
  version: string;
  major: number;
  location: string;
  /** Folders a sandboxed KiCad (Flathub) can read and write; undefined = no sandbox. */
  sandbox?: string[];
  /** Host folders that a sandboxed KiCad sees under another path (Flathub's library extensions). */
  pathMap?: Array<[host: string, inside: string]>;
  symbols: string | null;
  footprints: string | null;
  models: string | null;
}

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

const probeVersion = (l: Launcher): string | undefined => {
  try {
    const r = spawnSync(l.cmd, [...l.pre, 'version'], { windowsHide: true, timeout: 60_000, encoding: 'utf8' });
    const v = r.status === 0 ? r.stdout.trim().split(/\s+/)[0] : undefined;
    return v && /^\d+\.\d+/.test(v) ? v : undefined;
  } catch {
    return undefined;
  }
};

const firstDir = (...dirs: Array<string | undefined>) => dirs.find((d): d is string => !!d && existsSync(d)) ?? null;

/** KiCad's library folders from its environment variables (KICAD9_SYMBOL_DIR…), when set. */
function envDir(kind: 'SYMBOL' | 'FOOTPRINT' | '3DMODEL'): string | undefined {
  for (const v of [10, 9, 8, 7]) {
    const d = process.env[`KICAD${v}_${kind}_DIR`];
    if (d && existsSync(d)) return d;
  }
  return undefined;
}

/** Candidate kicad-cli locations for this platform, most specific first. */
function candidates(): Array<{ cli: Launcher; base?: string; location: string; flatpak?: boolean }> {
  const out: Array<{ cli: Launcher; base?: string; location: string; flatpak?: boolean }> = [];
  const fromEnv = process.env['TARIRO_KICAD_CLI'];
  if (fromEnv && existsSync(fromEnv)) out.push({ cli: { cmd: fromEnv, pre: [] }, location: fromEnv });
  if (isWin) {
    for (const root of [process.env['ProgramFiles'], process.env['ProgramFiles(x86)'], process.env['LOCALAPPDATA'] && join(process.env['LOCALAPPDATA'], 'Programs')]) {
      const kicad = root && join(root, 'KiCad');
      if (!kicad || !existsSync(kicad)) continue;
      const versions = readdirSync(kicad).filter((v) => /^\d+(\.\d+)?$/.test(v)).sort((a, b) => Number(b) - Number(a));
      for (const v of versions) {
        const cli = join(kicad, v, 'bin', 'kicad-cli.exe');
        if (existsSync(cli)) out.push({ cli: { cmd: cli, pre: [] }, base: join(kicad, v), location: cli });
      }
    }
  } else if (process.platform === 'darwin') {
    const app = '/Applications/KiCad/KiCad.app';
    const cli = join(app, 'Contents/MacOS/kicad-cli');
    if (existsSync(cli)) out.push({ cli: { cmd: cli, pre: [] }, base: app, location: cli });
  }
  out.push({ cli: { cmd: isWin ? 'kicad-cli.exe' : 'kicad-cli', pre: [] }, location: 'kicad-cli (on PATH)' });
  if (process.platform === 'linux') out.push({ cli: { cmd: 'flatpak', pre: ['run', `--command=kicad-cli`, FLATPAK_ID] }, location: `Flatpak ${FLATPAK_ID}`, flatpak: true });
  return out;
}

function flatpakLocation(id = FLATPAK_ID): string | undefined {
  try {
    for (const scope of ['--user', '--system']) {
      const r = spawnSync('flatpak', ['info', scope, '--show-location', id], { encoding: 'utf8', timeout: 10_000 });
      if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
    }
  } catch {
    /* no flatpak */
  }
  return undefined;
}

/** The host folders the KiCad Flatpak may use (its "filesystems" permission). */
function flatpakFilesystems(): string[] {
  const home = homedir();
  try {
    const r = spawnSync('flatpak', ['info', '--show-permissions', FLATPAK_ID], { encoding: 'utf8', timeout: 10_000 });
    const line = r.stdout.split('\n').find((l) => l.startsWith('filesystems='));
    if (!line) return [home];
    const out: string[] = [];
    for (const raw of line.slice('filesystems='.length).split(';')) {
      const f = raw.replace(/:(ro|rw|create)$/, '').trim();
      if (!f || f.startsWith('!')) continue;
      if (f === 'host' || f === 'host-os') return ['/'];
      if (f === 'home') out.push(home);
      else if (f.startsWith('~/')) out.push(join(home, f.slice(2)));
      else if (f.startsWith('/')) out.push(f);
      else if (f.startsWith('xdg-documents')) out.push(join(home, 'Documents'));
    }
    return out.length ? out : [home];
  } catch {
    return [home];
  }
}

/** Find KiCad. Slow (it runs kicad-cli once), so the result is cached by KicadService. */
export function findKicad(): KicadInstall | undefined {
  // The first engine new enough wins; an older one (a distribution's KiCad 7 on PATH) is kept only
  // when nothing newer is here, such as the one Tariro Studio sets up by itself.
  let tooOld: KicadInstall | undefined;
  for (const c of candidates()) {
    if (c.flatpak && !flatpakLocation()) continue;
    const version = probeVersion(c.cli);
    if (!version) continue;
    const major = Number(version.split('.')[0]);
    let gui: (program: string) => Launcher;
    let python: Launcher | undefined;
    let share: string | undefined;
    let sandbox: string[] | undefined;
    let pathMap: Array<[string, string]> | undefined;
    /** Flathub ships the libraries as extensions: org.kicad.KiCad.Library.Symbols/Footprints/Packages3D. */
    const ext: { symbols?: string; footprints?: string; models?: string } = {};
    if (c.flatpak) {
      gui = (program) => ({ cmd: 'flatpak', pre: ['run', `--command=${program}`, FLATPAK_ID] });
      python = { cmd: 'flatpak', pre: ['run', '--command=python3', FLATPAK_ID] };
      const loc = flatpakLocation();
      share = loc && join(loc, 'files/share/kicad');
      const extDir = (name: string, sub: string) => {
        const l = flatpakLocation(`${FLATPAK_ID}.Library.${name}`);
        return l ? join(l, 'files', sub) : undefined;
      };
      ext.symbols = extDir('Symbols', 'symbols');
      ext.footprints = extDir('Footprints', 'footprints');
      ext.models = extDir('Packages3D', '3dmodels');
      sandbox = flatpakFilesystems();
      // The extensions are mounted at /app/extensions/Library inside the sandbox; their host paths are hidden from it.
      pathMap = (
        [
          [ext.symbols, '/app/extensions/Library/symbols'],
          [ext.footprints, '/app/extensions/Library/footprints'],
          [ext.models, '/app/extensions/Library/3dmodels'],
        ] as Array<[string | undefined, string]>
      ).filter((m): m is [string, string] => !!m[0]);
    } else if (c.base && isWin) {
      gui = (program) => ({ cmd: join(c.base!, 'bin', `${program}.exe`), pre: [] });
      if (existsSync(join(c.base, 'bin', 'python.exe'))) python = { cmd: join(c.base, 'bin', 'python.exe'), pre: [] };
      share = join(c.base, 'share', 'kicad');
    } else if (c.base && process.platform === 'darwin') {
      // macOS: the editors are apps inside KiCad.app; `open -a` starts them with a file.
      gui = (program) => ({ cmd: 'open', pre: ['-n', '-a', program === 'kicad' ? c.base! : join('/Applications/KiCad', `${program === 'pcbnew' ? 'PCB Editor' : program === 'eeschema' ? 'Schematic Editor' : program}.app`), '--args'] });
      share = join(c.base, 'Contents/SharedSupport');
      const py = join(c.base, 'Contents/Frameworks/Python.framework/Versions/Current/bin/python3');
      if (existsSync(py)) python = { cmd: py, pre: [] };
    } else {
      const dir = c.cli.cmd.includes('/') ? join(c.cli.cmd, '..') : '';
      gui = (program) => ({ cmd: dir ? join(dir, program) : program, pre: [] });
      share = ['/usr/share/kicad', '/usr/local/share/kicad'].find((d) => existsSync(d));
      // Distribution packages put pcbnew in the system Python.
      python = { cmd: 'python3', pre: [] };
    }
    const found: KicadInstall = {
      cli: c.cli,
      gui,
      ...(python ? { python } : {}),
      ...(sandbox ? { sandbox } : {}),
      ...(pathMap ? { pathMap } : {}),
      version,
      major,
      location: c.location,
      symbols: firstDir(envDir('SYMBOL'), ext.symbols, share && join(share, 'symbols'), share && join(share, 'library')),
      footprints: firstDir(envDir('FOOTPRINT'), ext.footprints, share && join(share, 'footprints'), share && join(share, 'modules')),
      models: firstDir(envDir('3DMODEL'), ext.models, share && join(share, '3dmodels')),
    };
    if (major >= 8) return found;
    tooOld ??= found;
  }
  return tooOld;
}

/** Run a program with a time limit; on timeout it and its children are stopped. */
export function runProcess(l: Launcher, args: string[], opts: { timeoutMs: number; cwd?: string; onLine?: (line: string) => void; stdoutLines?: boolean }): Promise<RunResult> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let child: ChildProcess;
    try {
      child = spawn(l.cmd, [...l.pre, ...args], { cwd: opts.cwd, windowsHide: true, detached: !isWin, stdio: ['ignore', 'pipe', 'pipe'], shell: false });
    } catch (err) {
      resolve({ code: -1, stdout: '', stderr: (err as Error).message, timedOut: false });
      return;
    }
    const kill = () => {
      if (!child.pid) return;
      if (isWin) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
      else {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, opts.timeoutMs);
    const MAX = 8 * 1024 * 1024;
    child.stdout?.on('data', (b: Buffer) => {
      const t = b.toString('utf8');
      if (stdout.length < MAX) stdout += t;
      if (opts.stdoutLines) for (const line of t.split(/\r?\n/)) if (line.trim()) opts.onLine?.(line.trim());
    });
    child.stderr?.on('data', (b: Buffer) => {
      const t = b.toString('utf8');
      if (stderr.length < MAX) stderr += t;
      for (const line of t.split(/\r?\n/)) if (line.trim()) opts.onLine?.(line.trim());
    });
    child.on('error', (err) => {
      stderr += err.message;
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
  });
}

// ───────────────────────── libraries ─────────────────────────

const SYMBOL_LINE = /^\t\(symbol "((?:[^"\\]|\\.)+)"/;
const DESCRIPTION = /^\t\t\(property "Description" "((?:[^"\\]|\\.)*)"/;
const KI_DESCRIPTION = /^\t\t\(property "ki_description" "((?:[^"\\]|\\.)*)"/;

/** Reads the KiCad standard libraries on demand: names for search, and definitions to copy into projects. */
export class LibraryIndex implements KicadLibraries {
  private symbolIndex: LibraryEntry[] | undefined;
  private readonly symbolFiles = new Map<string, string>();

  constructor(
    private readonly symbolsDir: string | null,
    private readonly footprintsDir: string | null,
  ) {}

  symbolLibraries(): string[] {
    if (!this.symbolsDir) return [];
    return readdirSync(this.symbolsDir)
      .filter((f) => f.endsWith('.kicad_sym'))
      .map((f) => f.slice(0, -'.kicad_sym'.length))
      .sort();
  }

  footprintLibraries(): string[] {
    if (!this.footprintsDir) return [];
    return readdirSync(this.footprintsDir)
      .filter((f) => f.endsWith('.pretty'))
      .map((f) => f.slice(0, -'.pretty'.length))
      .sort();
  }

  /** A library's file path, only for a library name that exists in the folder (no path tricks). */
  symbolFile(lib: string): string | undefined {
    if (!this.symbolsDir || !this.symbolLibraries().includes(lib)) return undefined;
    return join(this.symbolsDir, `${lib}.kicad_sym`);
  }
  footprintDir(lib: string): string | undefined {
    if (!this.footprintsDir || !this.footprintLibraries().includes(lib)) return undefined;
    return join(this.footprintsDir, `${lib}.pretty`);
  }

  private readSymbols(lib: string): string | undefined {
    let text = this.symbolFiles.get(lib);
    if (text === undefined) {
      const file = this.symbolFile(lib);
      if (!file) return undefined;
      text = readFileSync(file, 'utf8');
      // Keep the few libraries the designs use; the index keeps only names.
      if (this.symbolFiles.size > 12) this.symbolFiles.clear();
      this.symbolFiles.set(lib, text);
    }
    return text;
  }

  private symbolIndexing: Promise<LibraryEntry[]> | undefined;

  /**
   * Every symbol's name and description. The first call reads all the libraries (KiCad 10 has
   * over 200, ~15 s): asynchronously, one file at a time, so the app never freezes.
   */
  allSymbols(): Promise<LibraryEntry[]> {
    if (this.symbolIndex) return Promise.resolve(this.symbolIndex);
    this.symbolIndexing ??= (async () => {
      const out: LibraryEntry[] = [];
      for (const lib of this.symbolLibraries()) {
        let text: string;
        try {
          text = await readFile(this.symbolFile(lib)!, 'utf8');
        } catch {
          continue;
        }
        let current: LibraryEntry | undefined;
        for (const line of text.split('\n')) {
          const m = SYMBOL_LINE.exec(line);
          if (m) {
            current = { lib, name: m[1]!, description: '' };
            out.push(current);
            continue;
          }
          if (current && !current.description) {
            const d = DESCRIPTION.exec(line) ?? KI_DESCRIPTION.exec(line);
            if (d) current.description = d[1]!;
          }
        }
      }
      this.symbolIndex = out;
      return out;
    })();
    return this.symbolIndexing;
  }

  private footprintIndex: LibraryEntry[] | undefined;
  /** Every footprint's name in every library (file names only: quick to list, cached). */
  allFootprints(): LibraryEntry[] {
    this.footprintIndex ??= this.footprintLibraries().flatMap((lib) => this.footprints(lib));
    return this.footprintIndex;
  }

  footprints(lib: string): LibraryEntry[] {
    const dir = this.footprintDir(lib);
    if (!dir) return [];
    return readdirSync(dir)
      .filter((f) => f.endsWith('.kicad_mod'))
      .map((f) => ({ lib, name: f.slice(0, -'.kicad_mod'.length), description: '' }));
  }

  symbol(lib: string, name: string): SExpr[] | undefined {
    const text = this.readSymbols(lib);
    if (!text) return undefined;
    try {
      return symbolFromLibrary(text, name);
    } catch {
      return undefined;
    }
  }

  footprint(lib: string, name: string): SExpr[] | undefined {
    const dir = this.footprintDir(lib);
    if (!dir || /[\\/]|\.\./.test(name)) return undefined;
    const file = join(dir, `${name}.kicad_mod`);
    if (!existsSync(file) || statSync(file).size > 4 * 1024 * 1024) return undefined;
    try {
      return footprintFromFile(readFileSync(file, 'utf8'));
    } catch {
      return undefined;
    }
  }
}

// ───────────────────────── the service ─────────────────────────

/** A file KiCad cannot reach (outside a Flatpak's folders). */
export class KicadAccessError extends Error {}

export interface EditorEvents {
  editor(e: { id: string; editor: PcbEditor; running: boolean }): void;
}

/** Program names of the KiCad editors. */
const EDITOR_PROGRAM: Record<PcbEditor, string> = {
  project: 'kicad',
  schematic: 'eeschema',
  pcb: 'pcbnew',
  symbols: 'kicad',
  footprints: 'kicad',
  viewer3d: 'pcbnew',
};

export class KicadService {
  private install: KicadInstall | undefined | null = null;
  private libs: LibraryIndex | undefined;
  private readonly editors = new Map<string, ChildProcess>();

  constructor(private readonly events: EditorEvents) {}

  /** The KiCad found (null: not looked yet). */
  locate(refresh = false): KicadInstall | undefined {
    if (refresh || this.install === null) {
      this.install = findKicad();
      this.libs = this.install ? new LibraryIndex(this.install.symbols, this.install.footprints) : undefined;
    }
    return this.install ?? undefined;
  }

  libraries(): LibraryIndex | undefined {
    this.locate();
    return this.libs;
  }

  status(root: string, refresh: boolean): KicadStatus {
    const k = this.locate(refresh);
    if (!k) {
      return {
        found: false,
        version: null,
        major: null,
        location: null,
        editors: false,
        libraries: { symbols: null, footprints: null, models: null },
        root,
        problem: 'The PCB engine is not installed on this computer. Install it, then press "Look again".',
      };
    }
    return {
      found: true,
      version: k.version,
      major: k.major,
      location: k.location,
      editors: !!k.gui,
      libraries: { symbols: k.symbols, footprints: k.footprints, models: k.models },
      root,
      ...(k.major < 8 ? { problem: `This PCB engine (version ${k.version}) is too old: the PCB Designer needs version 8 or later.` } : {}),
    };
  }

  /** Map host paths for a sandboxed KiCad and refuse files it cannot see. */
  private sandboxArgs(k: KicadInstall, args: string[]): string[] {
    if (k.pathMap) {
      args = args.map((a) => {
        for (const [host, inside] of k.pathMap!) {
          const rel = relative(host, a);
          if (isAbsolute(a) && (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel)))) return rel ? join(inside, rel) : inside;
        }
        return a;
      });
    }
    if (k.sandbox) {
      for (const a of args) {
        if (!isAbsolute(a) || a.startsWith('/app/extensions/')) continue;
        const inside = k.sandbox.some((root) => {
          const rel = relative(root, resolve(a));
          return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
        });
        if (!inside) throw new KicadAccessError(`The PCB engine can only use files in ${k.sandbox.join(', ')}. Move or import the project into your home folder (for example Documents).`);
      }
    }
    return args;
  }

  private ready(): KicadInstall {
    const k = this.locate();
    if (!k) throw new Error('The PCB engine is not installed on this computer.');
    if (k.major < 8) throw new Error(`This PCB engine (version ${k.version}) is too old: the PCB Designer needs version 8 or later.`);
    return k;
  }

  /** Run kicad-cli with arguments built by the caller from fixed operations. */
  async cli(args: string[], opts: { timeoutMs?: number; cwd?: string; onLine?: (l: string) => void } = {}): Promise<RunResult> {
    const k = this.ready();
    const a = this.sandboxArgs(k, args);
    return this.oneAtATime(() => runProcess(k.cli, a, { timeoutMs: opts.timeoutMs ?? 180_000, ...(opts.cwd ? { cwd: opts.cwd } : {}), ...(opts.onLine ? { onLine: opts.onLine } : {}) }));
  }

  /**
   * The engine's command-line programs run one at a time: two at once (a DRC while another refills
   * pours, say) were seen to stall each other in the Flatpak for many minutes, and each takes over a
   * gigabyte of memory on a big board. The time limit counts from when a run starts.
   */
  private queue: Promise<unknown> = Promise.resolve();
  private oneAtATime<T>(run: () => Promise<T>): Promise<T> {
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => {});
    return next;
  }

  /**
   * Run a fixed Python program (written in this app, passed with -c) in KiCad's Python with path
   * arguments. Never a script from the renderer or a project.
   */
  async python(program: string, args: string[], opts: { timeoutMs?: number; onLine?: (l: string) => void } = {}): Promise<RunResult> {
    const k = this.ready();
    if (!k.python) throw new Error('The PCB engine on this computer has no Python, which the autorouter needs.');
    const a = ['-c', program, ...this.sandboxArgs(k, args)];
    return this.oneAtATime(() => runProcess(k.python!, a, { timeoutMs: opts.timeoutMs ?? 180_000, ...(opts.onLine ? { onLine: opts.onLine } : {}) }));
  }

  /** Open a KiCad editor on a file. One per project and editor; a second request focuses nothing new. */
  openEditor(id: string, editor: PcbEditor, file: string): { ok: boolean; message: string } {
    const k = this.locate();
    if (!k?.gui) return { ok: false, message: 'The PCB editors were not found on this computer. Install the PCB engine first.' };
    const key = `${id}\u0000${editor}`;
    if (this.editors.has(key)) return { ok: true, message: 'That editor is already open for this project.' };
    const program = EDITOR_PROGRAM[editor];
    const l = k.gui(program);
    // The 3D viewer opens from the PCB editor (Alt+3); the library editors from the project manager.
    const args = [file];
    let child: ChildProcess;
    try {
      child = spawn(l.cmd, [...l.pre, ...args], { detached: true, stdio: 'ignore', windowsHide: false, shell: false });
    } catch (err) {
      return { ok: false, message: `The PCB editor could not be started: ${(err as Error).message}` };
    }
    this.editors.set(key, child);
    this.events.editor({ id, editor, running: true });
    const done = () => {
      if (this.editors.get(key) === child) {
        this.editors.delete(key);
        this.events.editor({ id, editor, running: false });
      }
    };
    child.on('exit', done);
    child.on('error', done);
    // KiCad keeps running if Tariro Studio closes: the user's unsaved work stays in its window.
    child.unref();
    const hint = editor === 'viewer3d' ? ' Press Alt+3 in the PCB editor for the 3D viewer.' : editor === 'symbols' || editor === 'footprints' ? ' Open the Symbol or Footprint Editor from the project manager window.' : '';
    return { ok: true, message: `Opening the ${editor === 'schematic' ? 'schematic editor' : editor === 'pcb' || editor === 'viewer3d' ? 'PCB editor' : 'project manager'}…${hint}` };
  }

  /** Whether this KiCad editor (opened by the app) is running on this project. */
  editingWith(id: string, editor: PcbEditor): boolean {
    return this.editors.has(`${id}\u0000${editor}`);
  }

  /** Whether a KiCad editor the app opened is running on this project. */
  editing(id: string): boolean {
    for (const key of this.editors.keys()) if (key.startsWith(`${id}\u0000`)) return true;
    return false;
  }
}
