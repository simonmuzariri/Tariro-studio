/**
 * PCB Designer projects: plain KiCad project folders under Documents/Tariro PCB (or opened where
 * they are), and the work done on them with kicad-cli (previews, checks, exports).
 *
 * The renderer names a project by id only. An id is a folder path relative to the projects folder
 * (checked to stay inside it), or "ext:<n>" for a project the user opened elsewhere through a file
 * dialog. Every file read, written or passed to KiCad is one of that project's own files.
 */
import { createHash, randomUUID } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, watch, type FSWatcher } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { zipSync } from 'fflate';
import {
  generatedFootprint,
  generatedSymbol,
  generateKicadProject,
  head,
  projectFileBase,
  projectJson,
  isList,
  KICAD_SYM_VERSION,
  L,
  parseSExpr,
  PCB_CATALOGUE,
  PROJECT_LIB,
  readBoard,
  str,
  symbolDefText,
  writeSExpr,
  parseCheckReport,
  parseNetlist,
  reviewDesign,
  templateDesign,
  type CheckReport,
  type CircuitDesign,
  type Netlist,
  type PcbExportKind,
  type PcbFile,
  type PcbProjectInfo,
  type PcbSnapshot,
  type PcbTemplate,
  type ReviewFinding,
} from '@tariro-studio/core';
import type { KicadService } from './kicad.js';

const MAX_RECENT = 10;
const MAX_SNAPSHOTS = 25;
/** Import limits: a KiCad project folder bigger than this is not a project. */
const IMPORT_MAX_FILES = 3000;
const IMPORT_MAX_BYTES = 400 * 1024 * 1024;
const KICAD_FILE = /\.(kicad_pro|kicad_sch|kicad_pcb|kicad_prl|kicad_sym|kicad_mod|kicad_dru|kicad_wks)$|^(sym-lib-table|fp-lib-table)$/;
/** The files a snapshot keeps (the design itself; libraries and outputs are not snapshotted). */
const SNAPSHOT_FILE = /\.(kicad_pro|kicad_sch|kicad_pcb)$|^(sym-lib-table|fp-lib-table)$/;
/** The largest schematic sheet the editor reads or writes. */
const SHEET_MAX_BYTES = 40 * 1024 * 1024;
/** The engine's zone filler, run on a copy of the board (fixed program; only paths are passed). */
const FILL_PY = String.raw`
import sys, pcbnew
b = pcbnew.LoadBoard(sys.argv[1])
pcbnew.ZONE_FILLER(b).Fill(b.Zones())
pcbnew.SaveBoard(sys.argv[2], b)
`;
const SHEET_NAME = /^[A-Za-z0-9 _.()+-]+(\/[A-Za-z0-9 _.()+-]+)*\.kicad_sch$/;

export class PcbError extends Error {}

export interface Resolved {
  id: string;
  dir: string;
  base: string;
  pro: string;
  sch: string;
  pcb: string;
  external: boolean;
}

export interface PcbProjectEvents {
  changed(e: { id: string; file: string }): void;
  log(line: string): void;
}

/** A folder or project name the user typed, made safe as a single folder name. */
export function safeName(name: string): string {
  const s = name
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9 _.()-]+/g, '-')
    .replace(/^[\s.-]+|[\s.-]+$/g, '')
    .slice(0, 60);
  if (!s || s === '.' || s === '..') throw new PcbError('Choose a name with letters or numbers in it.');
  return s;
}

/** The layers the 3D board is painted from. */
const BOARD_3D_LAYERS = ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask', 'F.SilkS', 'B.SilkS'];
const LAYER_DEFAULT_NAMES: Record<string, string> = { 'F.SilkS': 'F.Silkscreen', 'B.SilkS': 'B.Silkscreen', 'F.Mask': 'F.Mask', 'B.Mask': 'B.Mask', 'F.Cu': 'F.Cu', 'B.Cu': 'B.Cu' };

export class PcbProjectService {
  readonly root: string;
  private readonly stateDir: string;
  private readonly externalFile: string;
  private readonly recentFile: string;
  private readonly watchers = new Map<string, FSWatcher>();
  private readonly pendingChange = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    documentsDir: string,
    userData: string,
    private readonly kicad: KicadService,
    private readonly events: PcbProjectEvents,
  ) {
    this.root = join(documentsDir, 'Tariro PCB');
    this.stateDir = join(userData, 'pcb');
    this.externalFile = join(this.stateDir, 'external.json');
    this.recentFile = join(this.stateDir, 'recent.json');
    mkdirSync(this.stateDir, { recursive: true });
  }

  private ensureRoot() {
    mkdirSync(this.root, { recursive: true });
  }

  // ── ids and paths ──

  private externals(): string[] {
    try {
      const v = JSON.parse(readFileSync(this.externalFile, 'utf8')) as unknown;
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  }

  /** Register a project folder opened through a dialog; its id stays the same across starts. */
  registerExternal(dir: string): string {
    const list = this.externals();
    const abs = resolve(dir);
    let i = list.indexOf(abs);
    if (i < 0) {
      list.push(abs);
      i = list.length - 1;
      writeFileSync(this.externalFile, JSON.stringify(list));
    }
    return `ext:${i}`;
  }

  /** The project folder for an id; throws if the id escapes the projects folder or has no KiCad project. */
  resolve(id: string): Resolved {
    let dir: string;
    let external = false;
    if (id.startsWith('ext:')) {
      const p = this.externals()[Number(id.slice(4))];
      if (!p) throw new PcbError('That project is no longer in the list. Open it again.');
      dir = p;
      external = true;
    } else {
      dir = resolve(this.root, id);
      const back = relative(this.root, dir);
      if (!back || back.startsWith('..') || isAbsolute(back) || back.split(/[\\/]/).length > 2) throw new PcbError('Not a project in the projects folder.');
    }
    if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new PcbError('The project folder was moved or deleted.');
    const pro = readdirSync(dir).find((f) => f.endsWith('.kicad_pro'));
    if (!pro) throw new PcbError('This folder has no PCB project (.kicad_pro) in it.');
    const base = pro.slice(0, -'.kicad_pro'.length);
    return { id, dir, base, pro: join(dir, pro), sch: join(dir, `${base}.kicad_sch`), pcb: join(dir, `${base}.kicad_pcb`), external };
  }

  info(r: Resolved): PcbProjectInfo {
    const mtime = Math.max(...[r.pro, r.sch, r.pcb].filter((f) => existsSync(f)).map((f) => statSync(f).mtimeMs));
    return {
      id: r.id,
      // The folder's name is the one the user gave; the KiCad files use a file-safe form of it.
      name: basename(r.dir),
      folder: r.external ? '' : dirname(r.id) === '.' ? '' : dirname(r.id),
      path: r.dir,
      modifiedAt: new Date(mtime).toISOString(),
      hasSchematic: existsSync(r.sch),
      hasBoard: existsSync(r.pcb),
      external: r.external,
    };
  }

  // ── listing ──

  list(): { root: string; folders: string[]; projects: PcbProjectInfo[] } {
    this.ensureRoot();
    const folders: string[] = [];
    const projects: PcbProjectInfo[] = [];
    const tryAdd = (id: string) => {
      try {
        projects.push(this.info(this.resolve(id)));
        return true;
      } catch {
        return false;
      }
    };
    for (const e of readdirSync(this.root, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith('.')) continue;
      if (tryAdd(e.name)) continue;
      folders.push(e.name);
      for (const sub of readdirSync(join(this.root, e.name), { withFileTypes: true })) if (sub.isDirectory() && !sub.name.startsWith('.')) tryAdd(`${e.name}/${sub.name}`);
    }
    this.externals().forEach((_, i) => tryAdd(`ext:${i}`));
    projects.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
    return { root: this.root, folders: folders.sort(), projects };
  }

  recent(): PcbProjectInfo[] {
    let ids: string[] = [];
    try {
      ids = (JSON.parse(readFileSync(this.recentFile, 'utf8')) as unknown[]).filter((x): x is string => typeof x === 'string');
    } catch {
      /* none yet */
    }
    const out: PcbProjectInfo[] = [];
    for (const id of ids) {
      try {
        out.push(this.info(this.resolve(id)));
      } catch {
        /* moved or deleted */
      }
    }
    return out;
  }

  touch(id: string): void {
    const ids = [id, ...this.recent().map((p) => p.id).filter((x) => x !== id)].slice(0, MAX_RECENT);
    writeFileSync(this.recentFile, JSON.stringify(ids));
  }

  open(id: string): PcbProjectInfo {
    const r = this.resolve(id);
    this.touch(id);
    this.watch(r);
    return this.info(r);
  }

  // ── creating ──

  createFolder(name: string): string {
    this.ensureRoot();
    const n = safeName(name);
    const dir = join(this.root, n);
    if (existsSync(dir)) throw new PcbError(`A folder or project called "${n}" already exists.`);
    mkdirSync(dir);
    return n;
  }

  private folderDir(folder: string): { dir: string; prefix: string } {
    this.ensureRoot();
    if (!folder) return { dir: this.root, prefix: '' };
    const f = safeName(folder);
    const dir = join(this.root, f);
    if (!existsSync(dir)) mkdirSync(dir);
    else if (readdirSync(dir).some((x) => x.endsWith('.kicad_pro'))) throw new PcbError(`"${f}" is a project, not a folder.`);
    return { dir, prefix: `${f}/` };
  }

  /** Write a design as a new KiCad project folder. */
  createFromDesign(design: CircuitDesign, folder: string): { project: PcbProjectInfo; generated: string[] } {
    const { dir: parent, prefix } = this.folderDir(folder);
    const dirName = safeName(design.name);
    const dir = join(parent, dirName);
    if (existsSync(dir)) throw new PcbError(`A project called "${dirName}" already exists in ${folder || 'the projects folder'}. Choose another name.`);
    const libs = this.kicad.libraries();
    const out = generateKicadProject(design, libs ?? undefined);
    // Written into a temporary folder first, then renamed: a half-written project never appears.
    const tmp = `${dir}.creating`;
    rmSync(tmp, { recursive: true, force: true });
    for (const [name, text] of Object.entries(out.files)) {
      const file = join(tmp, name);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
    renameSync(tmp, dir);
    const id = `${prefix}${dirName}`;
    const generated = out.generated.map((g) => `${g.ref}: ${[g.symbol && 'symbol', g.footprint && 'footprint'].filter(Boolean).join(' and ')} generated (not found in the component libraries)`);
    return { project: this.open(id), generated };
  }

  create(name: string, folder: string, template: PcbTemplate): { project: PcbProjectInfo; generated: string[] } {
    return this.createFromDesign(templateDesign(template, safeName(name)), folder);
  }

  /** Copy a KiCad project folder (the one holding `proFile`) into the projects folder, after checking it. */
  importProject(proFile: string, folder: string): PcbProjectInfo {
    if (!proFile.endsWith('.kicad_pro')) throw new PcbError('Choose a PCB project file (.kicad_pro).');
    const src = dirname(resolve(proFile));
    validateProjectFolder(src);
    const { dir: parent, prefix } = this.folderDir(folder);
    if (resolve(src).startsWith(resolve(this.root))) throw new PcbError('That project is already in the projects folder.');
    let name = safeName(basename(proFile, '.kicad_pro'));
    while (existsSync(join(parent, name))) name = `${name} (imported)`.slice(0, 60);
    const dest = join(parent, name);
    // Only regular files and folders; links are skipped so nothing outside the project is copied.
    cpSync(src, dest, { recursive: true, dereference: false, filter: (p) => !lstatSync(p).isSymbolicLink() && !/[\\/](\.git|\.history)([\\/]|$)/.test(p) });
    return this.open(`${prefix}${name}`);
  }

  /**
   * A board from another design tool turned into a new project (the PCB engine's importer: Altium,
   * Eagle, PADS, CADSTAR, P-CAD, Fabmaster). Only the board comes across; the original file is
   * kept beside it. The engine reads a copy in the app's own folder, so files anywhere can be used.
   */
  async importBoard(file: string, folder: string): Promise<{ project: PcbProjectInfo; notes: string[] }> {
    const ext = file.slice(file.lastIndexOf('.') + 1).toLowerCase();
    const formats: Record<string, string> = { pcbdoc: 'altium', brd: 'eagle', asc: 'pads', cpa: 'cadstar', pcb: 'pcad', txt: 'fabmaster', fab: 'fabmaster' };
    const format = formats[ext];
    if (!format) throw new PcbError('Choose a board file from Altium (.PcbDoc), Eagle (.brd), PADS (.asc), CADSTAR (.cpa), P-CAD (.pcb) or Fabmaster (.txt, .fab).');
    const st = statSync(file);
    if (!st.isFile() || st.size > 200 * 1024 * 1024) throw new PcbError('That file is not a board file this can bring in.');
    const { dir: parent, prefix } = this.folderDir(folder);
    let name = safeName(basename(file).replace(/\.[^.]+$/, ''));
    while (existsSync(join(parent, name))) name = `${name} (imported)`.slice(0, 60);
    const base = projectFileBase(name);
    const work = this.cacheDirFor('import-board');
    const src = join(work, `source.${ext}`);
    cpSync(file, src);
    const out = join(work, `${base}.kicad_pcb`);
    const report = join(work, 'report.json');
    await this.run(['pcb', 'import', '--format', format, '--output', out, '--report-format', 'json', '--report-file', report, src], 'bring in the board', 300_000);
    if (!existsSync(out)) throw new PcbError('The PCB engine could not read that board.');
    const notes: string[] = [];
    try {
      const rep = JSON.parse(readFileSync(report, 'utf8')) as { errors?: unknown[]; warnings?: unknown[]; statistics?: Record<string, number> };
      const st = rep.statistics ?? {};
      notes.push(`Brought in ${st['footprints'] ?? 0} parts, ${st['tracks'] ?? 0} tracks, ${st['vias'] ?? 0} vias and ${st['zones'] ?? 0} copper zones.`);
      const text = (m: unknown) => (typeof m === 'string' ? m : m && typeof m === 'object' && 'message' in m ? String((m as { message: unknown }).message) : JSON.stringify(m));
      for (const m of [...(rep.errors ?? []), ...(rep.warnings ?? [])].slice(0, 20)) notes.push(text(m));
    } catch {
      /* no report: nothing to add */
    }
    const tmp = join(parent, `${name}.creating`);
    rmSync(tmp, { recursive: true, force: true });
    mkdirSync(tmp, { recursive: true });
    cpSync(out, join(tmp, `${base}.kicad_pcb`));
    writeFileSync(join(tmp, `${base}.kicad_pro`), projectJson(base));
    cpSync(file, join(tmp, `original-${basename(file)}`));
    renameSync(tmp, join(parent, name));
    return { project: this.open(`${prefix}${name}`), notes };
  }

  /** A fresh working folder of the app's own (not tied to one project). */
  private cacheDirFor(what: string): string {
    const d = join(this.stateDir, 'cache', what);
    rmSync(d, { recursive: true, force: true });
    mkdirSync(d, { recursive: true });
    return d;
  }

  /** Open a project where it is: registered so it shows in the list. */
  openExternal(proFile: string): PcbProjectInfo {
    if (!proFile.endsWith('.kicad_pro')) throw new PcbError('Choose a PCB project file (.kicad_pro).');
    const dir = dirname(resolve(proFile));
    validateProjectFolder(dir);
    if (resolve(dir).startsWith(`${resolve(this.root)}`)) {
      const rel = relative(this.root, dir).split(/[\\/]/).join('/');
      return this.open(rel);
    }
    return this.open(this.registerExternal(dir));
  }

  move(id: string, folder: string): PcbProjectInfo {
    const r = this.resolve(id);
    if (r.external) throw new PcbError('Projects opened from elsewhere stay where they are. Import a copy to organise it here.');
    if (this.kicad.editing(id)) throw new PcbError('Close the project in the editor first.');
    const { dir: parent, prefix } = this.folderDir(folder);
    const name = basename(r.dir);
    const dest = join(parent, name);
    if (resolve(dest) === resolve(r.dir)) return this.info(r);
    if (existsSync(dest)) throw new PcbError(`There is already a project called "${name}" there.`);
    this.unwatch(id);
    renameSync(r.dir, dest);
    return this.open(`${prefix}${name}`);
  }

  /** The folder to move to the trash (the caller uses the OS trash so it can be restored). */
  folderForTrash(id: string): string {
    const r = this.resolve(id);
    if (this.kicad.editing(id)) throw new PcbError('Close the project in the editor first.');
    this.unwatch(id);
    if (r.external) {
      // Opened from elsewhere: only taken off the list, never deleted.
      const list = this.externals();
      list[Number(id.slice(4))] = '';
      writeFileSync(this.externalFile, JSON.stringify(list));
      return '';
    }
    return r.dir;
  }

  files(id: string): PcbFile[] {
    const r = this.resolve(id);
    return readdirSync(r.dir, { withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => {
        const s = statSync(join(r.dir, e.name));
        return { name: e.name, size: s.size, modifiedAt: s.mtime.toISOString() };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  // ── watching, snapshots and recovery ──

  private snapshotDir(r: Resolved): string {
    return join(this.stateDir, 'snapshots', createHash('sha1').update(r.dir).digest('hex').slice(0, 16));
  }

  /** Keep a copy of the design files (called when they change; identical copies are skipped). */
  snapshot(r: Resolved): void {
    const files = readdirSync(r.dir).filter((f) => SNAPSHOT_FILE.test(f));
    if (!files.length) return;
    const dir = this.snapshotDir(r);
    mkdirSync(dir, { recursive: true });
    const hash = createHash('sha1');
    for (const f of files) hash.update(f).update(readFileSync(join(r.dir, f)));
    const digest = hash.digest('hex');
    const existing = readdirSync(dir).sort();
    const last = existing[existing.length - 1];
    if (last && existsSync(join(dir, last, '.digest')) && readFileSync(join(dir, last, '.digest'), 'utf8') === digest) return;
    const at = new Date().toISOString().replace(/[:.]/g, '-');
    const snap = join(dir, at);
    mkdirSync(snap);
    for (const f of files) cpSync(join(r.dir, f), join(snap, f));
    writeFileSync(join(snap, '.digest'), digest);
    for (const old of existing.slice(0, Math.max(0, existing.length + 1 - MAX_SNAPSHOTS))) rmSync(join(dir, old), { recursive: true, force: true });
  }

  snapshots(id: string): PcbSnapshot[] {
    const dir = this.snapshotDir(this.resolve(id));
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .sort()
      .reverse()
      .map((at) => ({ at, files: readdirSync(join(dir, at)).filter((f) => f !== '.digest') }));
  }

  /** Put a snapshot's files back (the current files are snapshotted first, so this can be undone). */
  restore(id: string, at: string): void {
    const r = this.resolve(id);
    if (this.kicad.editing(id)) throw new PcbError('Close the project in the editor first, so it does not overwrite the restored files.');
    if (!/^[0-9TZ-]{10,40}$/.test(at)) throw new PcbError('Unknown snapshot.');
    const snap = join(this.snapshotDir(r), at);
    if (!existsSync(snap)) throw new PcbError('That snapshot no longer exists.');
    this.snapshot(r);
    for (const f of readdirSync(snap)) if (SNAPSHOT_FILE.test(f)) cpSync(join(snap, f), join(r.dir, f));
  }

  private watch(r: Resolved): void {
    if (this.watchers.has(r.id)) return;
    try {
      const w = watch(r.dir, { persistent: false }, (_e, file) => {
        const name = typeof file === 'string' ? file : '';
        if (!SNAPSHOT_FILE.test(name)) return;
        clearTimeout(this.pendingChange.get(r.id));
        this.pendingChange.set(
          r.id,
          setTimeout(() => {
            try {
              this.snapshot(r);
            } catch {
              /* a snapshot never blocks anything */
            }
            this.events.changed({ id: r.id, file: name });
          }, 800),
        );
      });
      this.watchers.set(r.id, w);
      this.snapshot(r);
    } catch {
      /* no live refresh for this project */
    }
  }

  private unwatch(id: string) {
    this.watchers.get(id)?.close();
    this.watchers.delete(id);
  }

  close(): void {
    for (const w of this.watchers.values()) w.close();
    this.watchers.clear();
  }

  // ── the schematic editor ──

  /** A schematic file of the project: '' is the root sheet, others are named relative to the project folder. */
  private sheetFile(r: Resolved, file: string): string {
    if (!file) return r.sch;
    if (!SHEET_NAME.test(file) || file.split('/').some((p) => p === '..' || p === '.')) throw new PcbError('That is not a schematic sheet of this project.');
    const abs = resolve(r.dir, file);
    const back = relative(r.dir, abs);
    if (!back || back.startsWith('..') || isAbsolute(back)) throw new PcbError('That is not a schematic sheet of this project.');
    return abs;
  }

  /** A sheet's text for the editor. */
  readSchematic(id: string, file: string): { file: string; text: string; project: string } {
    const r = this.resolve(id);
    const f = this.sheetFile(r, file);
    if (!existsSync(f) && !file) {
      // No schematic yet: an empty sheet to draw on (written when it is first saved).
      const text = `(kicad_sch\n\t(version 20231120)\n\t(generator "tariro_studio")\n\t(generator_version "1.0")\n\t(uuid "${randomUUID()}")\n\t(paper "A4")\n\t(title_block (title "${basename(r.dir).replace(/["\\]/g, '')}"))\n\t(lib_symbols)\n\t(sheet_instances (path "/" (page "1")))\n)\n`;
      return { file: `${r.base}.kicad_sch`, text, project: r.base };
    }
    if (!existsSync(f)) throw new PcbError(`The sheet file "${file}" is missing from the project folder.`);
    if (statSync(f).size > SHEET_MAX_BYTES) throw new PcbError('This schematic sheet is too large to edit here. Open it in the full schematic editor.');
    return { file: relative(r.dir, f).split(sep).join('/'), text: readFileSync(f, 'utf8'), project: r.base };
  }

  /**
   * Save a sheet from the editor. Refused while the full schematic editor has the project open
   * (each would overwrite the other's work). The text must read as a schematic; the previous
   * version is kept as a snapshot, and the file is replaced in one step so it is never half written.
   */
  writeSchematic(id: string, file: string, text: string): void {
    const r = this.resolve(id);
    if (this.kicad.editingWith(id, 'schematic')) throw new PcbError('The schematic is open in the full schematic editor. Save and close it there first, so one does not overwrite the other.');
    const f = this.sheetFile(r, file);
    if (text.length > SHEET_MAX_BYTES) throw new PcbError('The schematic is too large to save.');
    let root: unknown;
    try {
      [root] = parseSExpr(text);
    } catch (err) {
      throw new PcbError(`The schematic could not be saved: ${(err as Error).message}`);
    }
    if (!isList(root as never) || head(root as never) !== 'kicad_sch') throw new PcbError('The schematic could not be saved: it is not a schematic.');
    try {
      this.snapshot(r);
    } catch {
      /* a snapshot never blocks saving */
    }
    const tmp = `${f}.tariro-saving`;
    writeFileSync(tmp, text);
    renameSync(tmp, f);
  }

  // ── the board editor ──

  /** The board's text for the in-app editor (an empty two-layer board when the project has none yet). */
  readBoardText(id: string): { text: string; file: string; project: string } {
    const r = this.resolve(id);
    if (!existsSync(r.pcb)) {
      const text = `(kicad_pcb\n\t(version 20240108)\n\t(generator "tariro_studio")\n\t(generator_version "1.0")\n\t(general (thickness 1.6) (legacy_teardrops no))\n\t(paper "A4")\n\t(layers\n\t\t(0 "F.Cu" signal)\n\t\t(31 "B.Cu" signal)\n\t\t(32 "B.Adhes" user "B.Adhesive")\n\t\t(33 "F.Adhes" user "F.Adhesive")\n\t\t(34 "B.Paste" user)\n\t\t(35 "F.Paste" user)\n\t\t(36 "B.SilkS" user "B.Silkscreen")\n\t\t(37 "F.SilkS" user "F.Silkscreen")\n\t\t(38 "B.Mask" user)\n\t\t(39 "F.Mask" user)\n\t\t(40 "Dwgs.User" user "User.Drawings")\n\t\t(41 "Cmts.User" user "User.Comments")\n\t\t(44 "Edge.Cuts" user)\n\t\t(45 "Margin" user)\n\t\t(46 "B.CrtYd" user "B.Courtyard")\n\t\t(47 "F.CrtYd" user "F.Courtyard")\n\t\t(48 "B.Fab" user)\n\t\t(49 "F.Fab" user)\n\t)\n\t(setup (pad_to_mask_clearance 0))\n\t(net 0 "")\n)\n`;
      return { text, file: basename(r.pcb), project: r.base };
    }
    if (statSync(r.pcb).size > SHEET_MAX_BYTES) throw new PcbError('This board is too large to edit here. Open it in the full PCB editor.');
    return { text: readFileSync(r.pcb, 'utf8'), file: basename(r.pcb), project: r.base };
  }

  /** Save the board from the in-app editor: refused while the full PCB editor has it open; snapshot first; replaced in one step. */
  writeBoardText(id: string, text: string): void {
    const r = this.resolve(id);
    if (this.kicad.editingWith(id, 'pcb')) throw new PcbError('The board is open in the full PCB editor. Save and close it there first, so one does not overwrite the other.');
    if (text.length > SHEET_MAX_BYTES) throw new PcbError('The board is too large to save.');
    let root: unknown;
    try {
      [root] = parseSExpr(text);
    } catch (err) {
      throw new PcbError(`The board could not be saved: ${(err as Error).message}`);
    }
    if (!isList(root as never) || head(root as never) !== 'kicad_pcb') throw new PcbError('The board could not be saved: it is not a board.');
    try {
      this.snapshot(r);
    } catch {
      /* a snapshot never blocks saving */
    }
    const tmp = `${r.pcb}.tariro-saving`;
    writeFileSync(tmp, text);
    renameSync(tmp, r.pcb);
  }

  /** A footprint from the libraries ("Lib:Name"): the project's own libraries first, then the component libraries. */
  libFootprint(id: string, libId: string): { text: string } {
    const r = this.resolve(id);
    const [lib, name] = libId.split(':', 2) as [string, string | undefined];
    if (!lib || !name || /[\\/]|\.\./.test(name) || /[\\/]|\.\./.test(lib)) throw new PcbError('That is not a footprint name.');
    // A library in the project folder (the project's fp-lib-table with ${KIPRJMOD}).
    const table = join(r.dir, 'fp-lib-table');
    let dir: string | undefined;
    if (lib === PROJECT_LIB) dir = join(r.dir, `${PROJECT_LIB}.pretty`);
    else if (existsSync(table)) {
      const m = new RegExp(`\\(name\\s+"?${lib.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"?\\)\\s*\\(type\\s+"?KiCad"?\\)\\s*\\(uri\\s+"?\\$\\{KIPRJMOD\\}/([^")]+)"?\\)`).exec(readFileSync(table, 'utf8'));
      if (m) dir = resolve(r.dir, m[1]!);
    }
    if (dir) {
      const back = relative(r.dir, dir);
      if (back.startsWith('..') || isAbsolute(back)) dir = undefined;
    }
    if (dir) {
      const f = join(dir, `${name}.kicad_mod`);
      if (existsSync(f) && statSync(f).size < 4 * 1024 * 1024) return { text: readFileSync(f, 'utf8') };
    }
    const def = this.kicad.libraries()?.footprint(lib, name);
    if (!def) throw new PcbError(`The footprint ${libId} was not found in the footprint libraries.`);
    return { text: writeSExpr(def) };
  }

  /**
   * Fill the board's copper zones with the PCB engine's zone filler (clearances, thermal reliefs,
   * priorities, islands), on a copy of the editor's current text; returns the filled board's text.
   */
  async fillZones(id: string, text: string): Promise<{ text: string }> {
    const r = this.resolve(id);
    if (text.length > SHEET_MAX_BYTES) throw new PcbError('The board is too large.');
    const out = this.cacheDir(r, 'fill');
    const name = basename(r.pcb);
    const src = join(out, name);
    const dst = join(out, `filled-${name}`);
    writeFileSync(src, text);
    if (existsSync(r.pro)) cpSync(r.pro, join(out, basename(r.pro)));
    for (const f of ['fp-lib-table', 'sym-lib-table']) if (existsSync(join(r.dir, f))) cpSync(join(r.dir, f), join(out, f));
    const res = await this.kicad.python(FILL_PY, [src, dst], { timeoutMs: 300_000 });
    if (!existsSync(dst)) throw new PcbError(`The zones could not be filled${res.stderr ? `: ${res.stderr.trim().split('\n').pop()}` : '.'}`);
    return { text: readFileSync(dst, 'utf8') };
  }

  /**
   * A starter part for the editor: its symbol (the component library's when it is there, or one
   * Tariro draws, kept in the project's own library) and the footprint it should use (generated
   * into the project's own library when the footprint library does not have it).
   */
  starterPart(id: string, partId: string): { libId: string; symbol: string; footprint: string; generated: boolean } {
    const r = this.resolve(id);
    const part = PCB_CATALOGUE.find((p) => p.id === partId);
    if (!part) throw new PcbError('Unknown part.');
    const libs = this.kicad.libraries();
    let libId = part.symbol ?? '';
    let def = part.symbol ? libs?.symbol(...(part.symbol.split(':', 2) as [string, string])) : undefined;
    let generated = false;
    if (!def) {
      def = generatedSymbol(part, part.id);
      libId = `${PROJECT_LIB}:${part.id}`;
      generated = true;
      this.addProjectSymbol(r, def);
    }
    let footprint = part.footprint ?? '';
    if (!footprint || !libs?.footprint(...(footprint.split(':', 2) as [string, string]))) {
      footprint = `${PROJECT_LIB}:${part.id}`;
      generated = true;
      const dir = join(r.dir, `${PROJECT_LIB}.pretty`);
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `${part.id}.kicad_mod`);
      if (!existsSync(file)) writeFileSync(file, `${writeSExpr(generatedFootprint(part, part.id))}\n`);
      this.addLibTableEntry(r, 'fp-lib-table', `\${KIPRJMOD}/${PROJECT_LIB}.pretty`, 'Footprints generated by Tariro Studio');
    }
    return { libId, symbol: symbolDefText(def), footprint, generated };
  }

  private addProjectSymbol(r: Resolved, def: ReturnType<typeof generatedSymbol>): void {
    const file = join(r.dir, `${PROJECT_LIB}.kicad_sym`);
    const name = (def[1] as { atom: string }).atom;
    let lib: ReturnType<typeof generatedSymbol>;
    if (existsSync(file)) {
      const [root] = parseSExpr(readFileSync(file, 'utf8'));
      if (!isList(root) || head(root) !== 'kicad_symbol_lib') throw new PcbError(`The project's own symbol library (${PROJECT_LIB}.kicad_sym) is damaged.`);
      if (root.some((e) => isList(e) && head(e) === 'symbol' && (e[1] as { atom: string }).atom === name)) return;
      lib = [...root, def];
    } else lib = L('kicad_symbol_lib', L('version', KICAD_SYM_VERSION), L('generator', str('tariro_studio')), def);
    writeFileSync(file, `${writeSExpr(lib)}\n`);
    this.addLibTableEntry(r, 'sym-lib-table', `\${KIPRJMOD}/${PROJECT_LIB}.kicad_sym`, 'Parts generated by Tariro Studio');
  }

  /** Make sure the project's library table lists Tariro's own library. */
  private addLibTableEntry(r: Resolved, table: 'sym-lib-table' | 'fp-lib-table', uri: string, descr: string): void {
    const file = join(r.dir, table);
    const line = `\t(lib (name "${PROJECT_LIB}")(type "KiCad")(uri "${uri}")(options "")(descr "${descr}"))`;
    if (!existsSync(file)) {
      writeFileSync(file, `(${table === 'sym-lib-table' ? 'sym_lib_table' : 'fp_lib_table'}\n\t(version 7)\n${line}\n)\n`);
      return;
    }
    const text = readFileSync(file, 'utf8');
    if (new RegExp(`\\(name\\s+"?${PROJECT_LIB}"?\\)`).test(text)) return;
    const end = text.lastIndexOf(')');
    if (end < 0) throw new PcbError(`The project's ${table} is damaged.`);
    writeFileSync(file, `${text.slice(0, end).replace(/\s*$/, '')}\n${line}\n)\n`);
  }

  // ── KiCad operations ──

  /** A fresh cache folder for one kind of output (internal to the PCB services). */
  cacheDir(r: Resolved, what: string): string {
    const d = join(this.stateDir, 'cache', createHash('sha1').update(r.dir).digest('hex').slice(0, 16), what);
    rmSync(d, { recursive: true, force: true });
    mkdirSync(d, { recursive: true });
    return d;
  }

  async run(args: string[], what: string, timeoutMs = 180_000): Promise<void> {
    this.events.log(`kicad-cli ${args.filter((a) => !isAbsolute(a)).join(' ')}`);
    let res: Awaited<ReturnType<KicadService['cli']>>;
    try {
      res = await this.kicad.cli(args, { timeoutMs, onLine: (l) => this.events.log(l) });
    } catch (err) {
      throw new PcbError((err as Error).message);
    }
    if (res.timedOut) throw new PcbError(`The PCB engine took too long to ${what}.`);
    if (res.code !== 0 && res.code !== 5) {
      const msg = `${res.stderr}\n${res.stdout}`.trim().split('\n').filter(Boolean).slice(-4).join(' ');
      throw new PcbError(`The PCB engine could not ${what}${msg ? `: ${msg}` : '.'}`);
    }
  }

  need(r: Resolved, kind: 'sch' | 'pcb'): string {
    const f = kind === 'sch' ? r.sch : r.pcb;
    if (!existsSync(f)) throw new PcbError(kind === 'sch' ? 'This project has no schematic yet.' : 'This project has no board (.kicad_pcb) yet. Create it in the PCB editor with "Update PCB from Schematic".');
    return f;
  }

  async preview(id: string, kind: 'schematic' | 'board-front' | 'board-back'): Promise<string[]> {
    const r = this.resolve(id);
    const out = this.cacheDir(r, `preview-${kind}`);
    if (kind === 'schematic') {
      await this.run(['sch', 'export', 'svg', '--output', out, this.need(r, 'sch')], 'draw the schematic');
    } else {
      const front = kind === 'board-front';
      const copper = copperLayers(this.need(r, 'pcb'));
      const layers = front ? ['F.Cu', 'F.Mask', 'F.SilkS', 'Edge.Cuts', ...copper.filter((l) => l.startsWith('In'))] : ['B.Cu', 'B.Mask', 'B.SilkS', 'Edge.Cuts'];
      const file = join(out, 'board.svg');
      const args = ['pcb', 'export', 'svg', '--output', file, '--layers', layers.join(','), '--exclude-drawing-sheet', '--page-size-mode', '2'];
      if (!front) args.push('--mirror');
      if ((this.kicad.locate()?.major ?? 8) >= 9) args.push('--mode-single');
      await this.run([...args, r.pcb], 'draw the board');
    }
    const svgs = readdirSync(out)
      .filter((f) => f.endsWith('.svg'))
      .sort()
      .map((f) => readFileSync(join(out, f), 'utf8'));
    if (!svgs.length) throw new PcbError('The PCB engine did not produce a drawing.');
    return svgs;
  }

  /**
   * The board in 3D: the engine's glTF model (board body, pads and the parts' 3D models), and drawings of
   * the copper, solder mask and silkscreen on both sides, from which the 3D view paints the board as it
   * will be made (copper under the mask, tinned pads, printed silkscreen). Pours are refilled for the
   * drawings without touching the file.
   */
  async model3d(id: string): Promise<{ glb: Uint8Array; layers: Record<string, string>; board: string }> {
    const r = this.resolve(id);
    const pcb = this.need(r, 'pcb');
    const out = this.cacheDir(r, 'model3d');
    const file = join(out, 'board.glb');
    const major = this.kicad.locate()?.major ?? 8;
    const args = ['pcb', 'export', 'glb', '--output', file, '--subst-models', '--include-tracks', '--include-pads', '--include-zones', '--include-silkscreen', '--include-soldermask', '--force'];
    // KiCad 9+: inner layers (seen through the board edge) and real holes through the board body.
    if (major >= 9) args.push('--include-inner-copper', '--cut-vias-in-body');
    await this.run([...args, pcb], 'export the 3D model', 300_000);
    if (!existsSync(file)) throw new PcbError('The PCB engine did not produce a 3D model.');
    const board = readFileSync(pcb, 'utf8');
    return { glb: new Uint8Array(readFileSync(file)), layers: await this.layerDrawings(r, pcb, board, major), board };
  }

  /** The board's copper, mask and silkscreen layers, each as a black-on-clear drawing of the board's area (by canonical layer name). */
  private async layerDrawings(r: Resolved, pcb: string, text: string, major: number): Promise<Record<string, string>> {
    const out = this.cacheDir(r, 'layers3d');
    const base = ['pcb', 'export', 'svg', '--exclude-drawing-sheet', '--page-size-mode', '2', '--black-and-white', '--drill-shape-opt', '0'];
    const layers: Record<string, string> = {};
    let names: Record<string, string> = {};
    try {
      names = readBoard(text).layerNames;
    } catch {
      // Unreadable here: the engine still draws it, under the layers' usual names.
    }
    if (major >= 9) {
      await this.run([...base, '--mode-multi', '--check-zones', '--output', out, '--layers', BOARD_3D_LAYERS.join(','), pcb], 'draw the board layers', 240_000);
      const files = readdirSync(out).filter((f) => f.endsWith('.svg'));
      const stem = basename(pcb).replace(/\.kicad_pcb$/, '');
      for (const layer of BOARD_3D_LAYERS) {
        // The engine names each file after the layer's name on this board ("top_cu"), or its usual one.
        const wanted = [names[layer], LAYER_DEFAULT_NAMES[layer], layer].filter((n): n is string => !!n).map((n) => `${stem}-${n.replace(/[.\s/]/g, '_')}.svg`);
        const found = wanted.find((w) => files.includes(w));
        if (found) layers[layer] = readFileSync(join(out, found), 'utf8');
      }
    } else
      for (const layer of BOARD_3D_LAYERS) {
        const f = join(out, `${layer.replace('.', '_')}.svg`);
        await this.run([...base, '--output', f, '--layers', layer, pcb], 'draw the board layers', 120_000);
        if (existsSync(f)) layers[layer] = readFileSync(f, 'utf8');
      }
    return layers;
  }

  async render(id: string, side: 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right'): Promise<Uint8Array> {
    const r = this.resolve(id);
    const k = this.kicad.locate();
    if ((k?.major ?? 0) < 9) throw new PcbError('Ray-traced pictures need PCB engine version 9 or later; the interactive 3D view still works.');
    const out = this.cacheDir(r, `render-${side}`);
    const file = join(out, 'render.png');
    await this.run(['pcb', 'render', '--output', file, '--side', side, '--width', '1600', '--height', '1000', '--quality', 'basic', '--floor', '--background', 'opaque', this.need(r, 'pcb')], 'render the board', 300_000);
    return new Uint8Array(readFileSync(file));
  }

  async check(id: string, kind: 'erc' | 'drc'): Promise<CheckReport> {
    const r = this.resolve(id);
    const out = this.cacheDir(r, kind);
    const file = join(out, `${kind}.json`);
    if (kind === 'erc') await this.run(['sch', 'erc', '--format', 'json', '--severity-all', '--units', 'mm', '--output', file, this.need(r, 'sch')], 'run the electrical rules check');
    else {
      const args = ['pcb', 'drc', '--format', 'json', '--severity-all', '--units', 'mm', '--output', file];
      if (existsSync(r.sch)) args.push('--schematic-parity');
      if ((this.kicad.locate()?.major ?? 8) >= 9) args.push('--refill-zones');
      // Refilling pours and checking parity takes minutes on a big board or a slow computer.
      await this.run([...args, this.need(r, 'pcb')], 'run the design rules check', 420_000);
    }
    if (!existsSync(file)) throw new PcbError('The PCB engine did not write a report.');
    return parseCheckReport(kind, readFileSync(file, 'utf8'));
  }

  async netlist(id: string): Promise<{ netlist: Netlist; review: ReviewFinding[] }> {
    const r = this.resolve(id);
    const out = this.cacheDir(r, 'netlist');
    const file = join(out, 'netlist.net');
    await this.run(['sch', 'export', 'netlist', '--format', 'kicadsexpr', '--output', file, this.need(r, 'sch')], 'read the schematic');
    const netlist = parseNetlist(readFileSync(file, 'utf8'));
    return { netlist, review: reviewDesign(netlist) };
  }

  /**
   * A copy of the board with its copper pours filled (KiCad 9+ refills during DRC and can save), so
   * exports include the ground plane even if the user never pressed "Fill all zones".
   */
  private async filledBoard(r: Resolved): Promise<{ file: string; warning?: string }> {
    const pcb = this.need(r, 'pcb');
    if ((this.kicad.locate()?.major ?? 8) < 9) return { file: pcb, warning: 'This PCB engine version exports zones as last filled: press B in the PCB editor and save before exporting.' };
    const out = this.cacheDir(r, 'filled');
    const copy = join(out, basename(pcb));
    cpSync(pcb, copy);
    if (existsSync(r.pro)) cpSync(r.pro, join(out, basename(r.pro)));
    for (const f of ['fp-lib-table', 'sym-lib-table']) if (existsSync(join(r.dir, f))) cpSync(join(r.dir, f), join(out, f));
    await this.run(['pcb', 'drc', '--refill-zones', '--save-board', '--output', join(out, 'drc.rpt'), copy], 'fill the copper zones');
    return { file: copy };
  }

  /** Make manufacturing or exchange files in the project's fabrication folder. */
  async exportFiles(id: string, kind: Exclude<PcbExportKind, 'project-zip'>): Promise<{ dir: string; files: string[]; warnings: string[] }> {
    const r = this.resolve(id);
    const fab = join(r.dir, 'fabrication');
    const warnings: string[] = [];
    const made: string[] = [];
    const sub = (name: string) => {
      const d = join(fab, name);
      rmSync(d, { recursive: true, force: true });
      mkdirSync(d, { recursive: true });
      return d;
    };
    const listNew = (d: string) => made.push(...readdirSync(d).map((f) => join(d, f)));

    const gerbers = async (dir: string) => {
      const board = await this.filledBoard(r);
      if (board.warning) warnings.push(board.warning);
      const copper = copperLayers(board.file);
      const layers = [...copper, 'F.Paste', 'B.Paste', 'F.SilkS', 'B.SilkS', 'F.Mask', 'B.Mask', 'Edge.Cuts'];
      await this.run(['pcb', 'export', 'gerbers', '--output', `${dir}/`, '--layers', layers.join(','), '--subtract-soldermask', '--no-protel-ext', board.file], 'export the Gerber files');
      await this.run(['pcb', 'export', 'drill', '--output', `${dir}/`, '--format', 'excellon', '--excellon-separate-th', '--generate-map', '--map-format', 'gerberx2', '--drill-origin', 'absolute', '--excellon-units', 'mm', board.file], 'export the drill files');
    };

    switch (kind) {
      case 'fabrication': {
        const report = await this.check(id, 'drc');
        if (report.errors) warnings.push(`DRC found ${report.errors} error${report.errors === 1 ? '' : 's'}${report.unconnected ? ` (${report.unconnected} unrouted connection${report.unconnected === 1 ? '' : 's'})` : ''}. A manufacturer will make the board as drawn: fix them first.`);
        const d = sub('gerbers');
        await gerbers(d);
        const zip: Record<string, Uint8Array> = {};
        for (const f of readdirSync(d)) zip[f] = new Uint8Array(readFileSync(join(d, f)));
        const zipFile = join(fab, `${r.base}-gerbers.zip`);
        writeFileSync(zipFile, zipSync(zip, { level: 6 }));
        made.push(zipFile);
        listNew(d);
        if (existsSync(r.sch)) {
          const bom = join(fab, `${r.base}-bom.csv`);
          await this.run(['sch', 'export', 'bom', '--output', bom, '--fields', 'Reference,Value,Footprint,${QUANTITY},${DNP}', '--labels', 'Refs,Value,Footprint,Qty,DNP', '--group-by', 'Value,Footprint', '--exclude-dnp', this.need(r, 'sch')], 'export the bill of materials');
          made.push(bom);
        }
        const pos = join(fab, `${r.base}-positions.csv`);
        await this.run(['pcb', 'export', 'pos', '--output', pos, '--format', 'csv', '--units', 'mm', '--side', 'both', '--use-drill-file-origin', this.need(r, 'pcb')], 'export the pick-and-place file');
        made.push(pos);
        break;
      }
      case 'gerbers': {
        const d = sub('gerbers');
        await gerbers(d);
        listNew(d);
        break;
      }
      case 'drill': {
        const d = sub('drill');
        await this.run(['pcb', 'export', 'drill', '--output', `${d}/`, '--format', 'excellon', '--excellon-separate-th', '--generate-map', '--map-format', 'pdf', '--excellon-units', 'mm', this.need(r, 'pcb')], 'export the drill files');
        listNew(d);
        break;
      }
      case 'bom': {
        mkdirSync(fab, { recursive: true });
        const bom = join(fab, `${r.base}-bom.csv`);
        await this.run(['sch', 'export', 'bom', '--output', bom, '--fields', 'Reference,Value,Footprint,${QUANTITY},${DNP}', '--labels', 'Refs,Value,Footprint,Qty,DNP', '--group-by', 'Value,Footprint', this.need(r, 'sch')], 'export the bill of materials');
        made.push(bom);
        break;
      }
      case 'pos': {
        mkdirSync(fab, { recursive: true });
        const pos = join(fab, `${r.base}-positions.csv`);
        await this.run(['pcb', 'export', 'pos', '--output', pos, '--format', 'csv', '--units', 'mm', '--side', 'both', this.need(r, 'pcb')], 'export the pick-and-place file');
        made.push(pos);
        break;
      }
      case 'pdf': {
        mkdirSync(fab, { recursive: true });
        const pdf = join(fab, `${r.base}-schematic.pdf`);
        await this.run(['sch', 'export', 'pdf', '--output', pdf, this.need(r, 'sch')], 'export the schematic PDF');
        made.push(pdf);
        break;
      }
      case 'svg': {
        const d = sub('svg');
        if (existsSync(r.sch)) await this.run(['sch', 'export', 'svg', '--output', d, r.sch], 'export the schematic SVG');
        if (existsSync(r.pcb)) {
          const args = ['pcb', 'export', 'svg', '--output', join(d, `${r.base}-board.svg`), '--layers', [...copperLayers(r.pcb), 'F.SilkS', 'Edge.Cuts'].join(','), '--exclude-drawing-sheet', '--page-size-mode', '2'];
          if ((this.kicad.locate()?.major ?? 8) >= 9) args.push('--mode-single');
          await this.run([...args, r.pcb], 'export the board SVG');
        }
        listNew(d);
        break;
      }
      case 'odb': {
        // ODB++: one zip that many assembly houses take instead of Gerbers.
        mkdirSync(fab, { recursive: true });
        const board = await this.filledBoard(r);
        if (board.warning) warnings.push(board.warning);
        const odb = join(fab, `${r.base}-odb.zip`);
        await this.run(['pcb', 'export', 'odb', '--output', odb, '--compression', 'zip', '--units', 'mm', board.file], 'export ODB++', 300_000);
        made.push(odb);
        break;
      }
      case 'ipc2581': {
        // IPC-2581 (revision C): board, stackup, netlist and parts list in one XML file.
        mkdirSync(fab, { recursive: true });
        const board = await this.filledBoard(r);
        if (board.warning) warnings.push(board.warning);
        const xml = join(fab, `${r.base}-ipc2581.xml`);
        await this.run(['pcb', 'export', 'ipc2581', '--output', xml, '--version', 'C', '--units', 'mm', board.file], 'export IPC-2581', 300_000);
        made.push(xml);
        break;
      }
      case 'step': {
        mkdirSync(fab, { recursive: true });
        const step = join(fab, `${r.base}.step`);
        await this.run(['pcb', 'export', 'step', '--output', step, '--subst-models', '--force', this.need(r, 'pcb')], 'export the STEP model', 600_000);
        made.push(step);
        break;
      }
    }
    return { dir: fab, files: made.map((f) => relative(r.dir, f)), warnings };
  }

  /** The whole project as a zip (KiCad files and its libraries; no generated outputs). */
  projectZip(id: string): { name: string; bytes: Uint8Array } {
    const r = this.resolve(id);
    const entries: Record<string, Uint8Array> = {};
    let total = 0;
    const walk = (d: string, rel: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        if (e.isSymbolicLink()) continue;
        const p = join(d, e.name);
        const relName = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) {
          if (e.name === 'fabrication' || e.name.endsWith('-backups') || e.name.startsWith('.')) continue;
          walk(p, relName);
        } else if (e.isFile()) {
          total += statSync(p).size;
          if (total > IMPORT_MAX_BYTES) throw new PcbError('The project is too big to zip.');
          entries[`${r.base}/${relName}`] = new Uint8Array(readFileSync(p));
        }
      }
    };
    walk(r.dir, '');
    return { name: `${r.base}.zip`, bytes: zipSync(entries, { level: 6 }) };
  }

  fabricationDir(id: string): string {
    return join(this.resolve(id).dir, 'fabrication');
  }
}

/** The copper layers a board file declares, in stack order. */
export function copperLayers(pcbFile: string): string[] {
  const head = readFileSync(pcbFile, 'utf8').slice(0, 20_000);
  const layers = [...head.matchAll(/\(\d+ "((?:F|B|In\d+)\.Cu)" (?:signal|power|mixed|jumper)/g)].map((m) => m[1]!);
  return layers.length ? layers : ['F.Cu', 'B.Cu'];
}

/** Refuse folders that are not KiCad projects or are suspiciously large, and malformed KiCad files. */
export function validateProjectFolder(dir: string): void {
  let files = 0;
  let bytes = 0;
  const walk = (d: string, depth: number) => {
    if (depth > 6) return;
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isSymbolicLink() || e.name === '.git') continue;
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (e.isFile()) {
        files++;
        bytes += statSync(p).size;
        if (files > IMPORT_MAX_FILES || bytes > IMPORT_MAX_BYTES) throw new PcbError('That folder is too large to be a PCB project (over 3000 files or 400 MB). Choose the project\'s own folder.');
      }
    }
  };
  walk(dir, 0);
  const top = readdirSync(dir);
  const pro = top.filter((f) => f.endsWith('.kicad_pro'));
  if (pro.length !== 1) throw new PcbError(pro.length ? 'That folder has more than one PCB project in it.' : 'That folder has no PCB project.');
  try {
    JSON.parse(readFileSync(join(dir, pro[0]!), 'utf8'));
  } catch {
    throw new PcbError('The .kicad_pro file is damaged (not valid JSON).');
  }
  for (const f of top) {
    if (!KICAD_FILE.test(f) || f.endsWith('.kicad_pro')) continue;
    const start = readFileSync(join(dir, f), 'utf8').slice(0, 200).trimStart();
    const expected = f.endsWith('.kicad_sch') ? '(kicad_sch' : f.endsWith('.kicad_pcb') ? '(kicad_pcb' : f.endsWith('.kicad_sym') ? '(kicad_symbol_lib' : null;
    if (expected && !start.startsWith(expected)) throw new PcbError(`${f} is not a PCB project file this can read (it may be from a very old version).`);
  }
}
