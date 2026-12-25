/**
 * PCB projects kept online: what the PCB Designer in the web app opens and saves. A project is its
 * design files (the same files the desktop app keeps in a folder), so it moves between the two as a
 * zip. Only the project's owner can see or change it.
 *
 * Every file has a revision. A save says which revision it was made from, and is refused when the file
 * has moved on since: two tabs, or a phone and a computer, never overwrite each other's work.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import {
  CircuitDesignSchema,
  emptyBoardText,
  emptySchematicText,
  generateKicadProject,
  LibraryIndex,
  PcbTemplateSchema,
  projectFootprint,
  starterPart,
  symbolDefText,
  templateDesign,
  writeSExpr,
  type CircuitDesign,
  type LibraryFolder,
  type PcbFile,
  type PcbProjectFiles,
  type PcbProjectInfo,
  type PcbSnapshot,
} from '@tariro-studio/core';
import type { Route } from './server.js';
import { StoreError, type Account, type Store } from './store.js';

/** One design file, as text. */
export const PCB_FILE_MAX = 12 * 1024 * 1024;
const PCB_PROJECTS_MAX = 200;
const PCB_FOLDERS_MAX = 60;
const PCB_FILES_MAX = 400;
/** What one account may keep, compressed, with its history. */
const PCB_ACCOUNT_MAX = 150 * 1024 * 1024;
const SNAPSHOTS_MAX = 25;
/** Saves close together share one place in the history (the editors save by themselves). */
const SNAPSHOT_EVERY_MS = 5 * 60 * 1000;
const DESIGN_FILE = /(\.(kicad_pro|kicad_sch|kicad_pcb|kicad_sym|kicad_mod|kicad_dru|kicad_wks)|^(sym-lib-table|fp-lib-table))$/;
const SNAPSHOT_FILE = /\.(kicad_pro|kicad_sch|kicad_pcb)$|^(sym-lib-table|fp-lib-table)$/;
/** What a file of each kind starts with. */
const STARTS: Record<string, string> = { kicad_sch: '(kicad_sch', kicad_pcb: '(kicad_pcb', kicad_sym: '(kicad_symbol_lib' };

interface ProjectRow {
  id: number;
  owner_id: number;
  name: string;
  folder: string;
  base: string;
  updated: string;
}

/** A project or folder name, as the desktop app would name its folder. */
function safeName(name: unknown): string {
  const s = String(name ?? '')
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9 _.()-]+/g, '-')
    .replace(/^[\s.-]+|[\s.-]+$/g, '')
    .slice(0, 60);
  if (!s) throw new StoreError(400, 'Choose a name with letters or numbers in it.');
  return s;
}

/** A file's name inside its project; never a path out of it. */
function fileName(name: string): string {
  if (!name || name.length > 200 || !DESIGN_FILE.test(name) || /[\\:]|\p{Cc}/u.test(name) || name.split('/').some((p) => !p || p === '.' || p === '..')) throw new StoreError(400, `“${name.slice(0, 80)}” is not a PCB project file.`);
  return name;
}

/** The files of a library folder on the server. */
const folder = (dir: string): LibraryFolder | null =>
  existsSync(dir)
    ? {
        list: (sub) => {
          const d = sub ? join(dir, sub) : dir;
          return existsSync(d) ? readdirSync(d) : [];
        },
        read: (name) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : undefined),
        readLater: (name) => readFile(join(dir, name), 'utf8'),
      }
    : null;

/** The component libraries in `dir` (its symbols/ and footprints/), or undefined when they are not there. */
export function pcbLibraries(dir: string | undefined): LibraryIndex | undefined {
  if (!dir) return undefined;
  const symbols = folder(join(dir, 'symbols'));
  const footprints = folder(join(dir, 'footprints'));
  return symbols || footprints ? new LibraryIndex(symbols, footprints) : undefined;
}

export class PcbStore {
  constructor(
    private readonly store: Store,
    readonly libraries: LibraryIndex | undefined,
    private readonly now: () => Date = () => new Date(),
  ) {
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS pcb_projects (
        id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, name TEXT NOT NULL,
        folder TEXT NOT NULL DEFAULT '', base TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL, opened TEXT);
      CREATE INDEX IF NOT EXISTS pcb_projects_owner ON pcb_projects(owner_id);
      CREATE TABLE IF NOT EXISTS pcb_folders (
        owner_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, name TEXT NOT NULL, PRIMARY KEY (owner_id, name));
      CREATE TABLE IF NOT EXISTS pcb_files (
        project_id INTEGER NOT NULL REFERENCES pcb_projects(id) ON DELETE CASCADE, name TEXT NOT NULL, data BLOB NOT NULL,
        bytes INTEGER NOT NULL, rev INTEGER NOT NULL, updated TEXT NOT NULL, PRIMARY KEY (project_id, name));
      CREATE TABLE IF NOT EXISTS pcb_snapshots (
        id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES pcb_projects(id) ON DELETE CASCADE, at TEXT NOT NULL,
        digest TEXT NOT NULL, names TEXT NOT NULL, data BLOB NOT NULL);
      CREATE INDEX IF NOT EXISTS pcb_snapshots_project ON pcb_snapshots(project_id);
    `);
  }

  private get db() {
    return this.store.db;
  }
  private iso = () => this.now().toISOString();

  /** Do all of it or none of it. */
  private together<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const r = work();
      this.db.exec('COMMIT');
      return r;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  // ───────────────────────────── projects

  private project(a: Account, id: number): ProjectRow {
    const p = this.db.prepare('SELECT * FROM pcb_projects WHERE id = ? AND owner_id = ?').get(id, a.id) as ProjectRow | undefined;
    if (!p) throw new StoreError(404, 'That PCB project is not here any more.');
    return p;
  }

  private info(p: ProjectRow): PcbProjectInfo {
    const has = (ending: string) => !!this.db.prepare('SELECT 1 FROM pcb_files WHERE project_id = ? AND name = ?').get(p.id, `${p.base}.${ending}`);
    return { id: String(p.id), name: p.name, folder: p.folder, path: p.folder ? `${p.folder} / ${p.name}` : p.name, modifiedAt: p.updated, hasSchematic: has('kicad_sch'), hasBoard: has('kicad_pcb'), external: false };
  }

  list(a: Account): { folders: string[]; projects: PcbProjectInfo[]; recent: string[] } {
    const rows = this.db.prepare('SELECT * FROM pcb_projects WHERE owner_id = ? ORDER BY updated DESC').all(a.id) as unknown as ProjectRow[];
    const recent = this.db.prepare('SELECT id FROM pcb_projects WHERE owner_id = ? AND opened IS NOT NULL ORDER BY opened DESC LIMIT 10').all(a.id) as Array<{ id: number }>;
    const folders = this.db.prepare('SELECT name FROM pcb_folders WHERE owner_id = ? ORDER BY name').all(a.id) as Array<{ name: string }>;
    return { folders: folders.map((f) => f.name), projects: rows.map((p) => this.info(p)), recent: recent.map((r) => String(r.id)) };
  }

  open(a: Account, id: number): PcbProjectInfo {
    const p = this.project(a, id);
    this.db.prepare('UPDATE pcb_projects SET opened = ? WHERE id = ?').run(this.iso(), id);
    return this.info(p);
  }

  createFolder(a: Account, name: unknown): string {
    const n = safeName(name);
    const have = this.db.prepare('SELECT name FROM pcb_folders WHERE owner_id = ?').all(a.id) as Array<{ name: string }>;
    if (have.some((f) => f.name.toLowerCase() === n.toLowerCase())) throw new StoreError(409, `A folder called "${n}" already exists.`);
    if (have.length >= PCB_FOLDERS_MAX) throw new StoreError(409, `You have ${PCB_FOLDERS_MAX} folders. Use one of them.`);
    this.db.prepare('INSERT INTO pcb_folders (owner_id, name) VALUES (?, ?)').run(a.id, n);
    return n;
  }

  /** The folder to put a project in: '' or one of the account's (made when it is new). */
  private folder(a: Account, name: unknown): string {
    if (!name) return '';
    const n = safeName(name);
    const have = this.db.prepare('SELECT name FROM pcb_folders WHERE owner_id = ? AND name = ? COLLATE NOCASE').get(a.id, n) as { name: string } | undefined;
    return have?.name ?? this.createFolder(a, n);
  }

  private taken(a: Account, folder: string, name: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM pcb_projects WHERE owner_id = ? AND folder = ? AND name = ? COLLATE NOCASE').get(a.id, folder, name);
  }

  /** A new project with these files. `base` is the design files' own name (the .kicad_pro's). */
  private add(a: Account, name: string, into: unknown, base: string, files: Record<string, string>): PcbProjectInfo {
    return this.together(() => {
      const n = (this.db.prepare('SELECT COUNT(*) AS n FROM pcb_projects WHERE owner_id = ?').get(a.id) as { n: number }).n;
      if (n >= PCB_PROJECTS_MAX) throw new StoreError(409, `You have ${PCB_PROJECTS_MAX} PCB projects online. Delete some first.`);
      const folder = this.folder(a, into);
      if (this.taken(a, folder, name)) throw new StoreError(409, `A project called "${name}" already exists ${folder ? `in ${folder}` : 'in your projects'}. Choose another name.`);
      const id = Number(this.db.prepare('INSERT INTO pcb_projects (owner_id, name, folder, base, created, updated, opened) VALUES (?, ?, ?, ?, ?, ?, ?)').run(a.id, name, folder, base, this.iso(), this.iso(), this.iso()).lastInsertRowid);
      for (const [file, text] of Object.entries(files)) this.put(id, file, text);
      this.room(a);
      return this.info(this.project(a, id));
    });
  }

  createFromDesign(a: Account, design: CircuitDesign, into: unknown): { project: PcbProjectInfo; generated: string[] } {
    const name = safeName(design.name);
    const out = generateKicadProject(design, this.libraries);
    const base = Object.keys(out.files)
      .find((f) => f.endsWith('.kicad_pro'))!
      .slice(0, -'.kicad_pro'.length);
    const generated = out.generated.map((g) => `${g.ref}: ${[g.symbol && 'symbol', g.footprint && 'footprint'].filter(Boolean).join(' and ')} generated (not found in the component libraries)`);
    return { project: this.add(a, name, into, base, out.files), generated };
  }

  create(a: Account, name: unknown, into: unknown, template: unknown): { project: PcbProjectInfo; generated: string[] } {
    const t = PcbTemplateSchema.safeParse(template);
    if (!t.success) throw new StoreError(400, 'Choose a template.');
    return this.createFromDesign(a, templateDesign(t.data, safeName(name)), into);
  }

  /** Start bringing in a project from a zip: its project file; the other files are then saved into it one by one. */
  importProject(a: Account, name: unknown, into: unknown, base: unknown, pro: unknown): PcbProjectInfo {
    const b = String(base ?? '');
    fileName(`${b}.kicad_pro`);
    if (b.includes('/')) throw new StoreError(400, 'That is not a PCB project.');
    const text = String(pro ?? '');
    checkFile(`${b}.kicad_pro`, text);
    let n = safeName(name);
    const inFolder = into ? safeName(into) : '';
    for (let i = 2; this.taken(a, inFolder, n); i++) n = `${safeName(name).slice(0, 54)} (${i})`;
    return this.add(a, n, inFolder, b, { [`${b}.kicad_pro`]: text });
  }

  move(a: Account, id: number, into: unknown): PcbProjectInfo {
    const p = this.project(a, id);
    return this.together(() => {
      const folder = this.folder(a, into);
      if (folder !== p.folder) {
        if (this.taken(a, folder, p.name)) throw new StoreError(409, `There is already a project called "${p.name}" there.`);
        this.db.prepare('UPDATE pcb_projects SET folder = ? WHERE id = ?').run(folder, id);
      }
      return this.info(this.project(a, id));
    });
  }

  delete(a: Account, id: number): void {
    this.project(a, id);
    this.db.prepare('DELETE FROM pcb_projects WHERE id = ?').run(id);
  }

  // ───────────────────────────── files

  files(a: Account, id: number): PcbFile[] {
    this.project(a, id);
    const rows = this.db.prepare('SELECT name, bytes, updated FROM pcb_files WHERE project_id = ? ORDER BY name').all(id) as Array<{ name: string; bytes: number; updated: string }>;
    return rows.map((r) => ({ name: r.name, size: r.bytes, modifiedAt: r.updated }));
  }

  private get(id: number, name: string): { text: string; rev: number } | undefined {
    const r = this.db.prepare('SELECT data, rev FROM pcb_files WHERE project_id = ? AND name = ?').get(id, name) as { data: Uint8Array; rev: number } | undefined;
    return r && { text: gunzipSync(r.data).toString('utf8'), rev: r.rev };
  }

  private put(id: number, name: string, text: string): number {
    const row = this.db
      .prepare(
        `INSERT INTO pcb_files (project_id, name, data, bytes, rev, updated) VALUES (?, ?, ?, ?, 1, ?)
         ON CONFLICT (project_id, name) DO UPDATE SET data = excluded.data, bytes = excluded.bytes, rev = rev + 1, updated = excluded.updated RETURNING rev`,
      )
      .get(id, name, gzipSync(text), Buffer.byteLength(text), this.iso()) as { rev: number };
    this.db.prepare('UPDATE pcb_projects SET updated = ? WHERE id = ?').run(this.iso(), id);
    return row.rev;
  }

  /**
   * A design file and its revision. '@schematic', '@board' and '@project' are the project's main files;
   * a schematic or board that was never drawn comes as an empty one, at revision 0.
   */
  read(a: Account, id: number, asked: string): { name: string; text: string; rev: number; base: string } {
    const p = this.project(a, id);
    const name = main(p, asked);
    const have = this.get(id, name);
    if (have) return { name, ...have, base: p.base };
    if (name === `${p.base}.kicad_sch`) return { name, text: emptySchematicText(p.name, randomUUID()), rev: 0, base: p.base };
    if (name === `${p.base}.kicad_pcb`) return { name, text: emptyBoardText(), rev: 0, base: p.base };
    throw new StoreError(404, `The file “${name}” is not in this project.`);
  }

  /** Save a design file made from revision `rev` (0: a new file). `keep`: put what it replaces in the history, however recent. */
  write(a: Account, id: number, asked: string, text: string, rev: number, keep = false): { rev: number } {
    const p = this.project(a, id);
    const name = main(p, asked);
    checkFile(name, text);
    return this.together(() => {
      const now = (this.db.prepare('SELECT rev FROM pcb_files WHERE project_id = ? AND name = ?').get(id, name) as { rev: number } | undefined)?.rev ?? 0;
      if (now !== rev) throw new StoreError(409, 'This design was saved in another tab or on another device since you opened it here.');
      if (!now) {
        const n = (this.db.prepare('SELECT COUNT(*) AS n FROM pcb_files WHERE project_id = ?').get(id) as { n: number }).n;
        if (n >= PCB_FILES_MAX) throw new StoreError(409, `A project online holds at most ${PCB_FILES_MAX} files.`);
      } else if (SNAPSHOT_FILE.test(name)) this.snapshot(p, keep);
      const next = this.put(id, name, text);
      this.room(a);
      return { rev: next };
    });
  }

  /** Refuse what would take the account past its space (called inside the change, which is then undone). */
  private room(a: Account): void {
    const sum = (sql: string) => (this.db.prepare(sql).get(a.id) as { n: number | null }).n ?? 0;
    const used =
      sum('SELECT SUM(LENGTH(f.data)) AS n FROM pcb_files f JOIN pcb_projects p ON p.id = f.project_id WHERE p.owner_id = ?') + sum('SELECT SUM(LENGTH(s.data)) AS n FROM pcb_snapshots s JOIN pcb_projects p ON p.id = s.project_id WHERE p.owner_id = ?');
    if (used > PCB_ACCOUNT_MAX) throw new StoreError(413, 'Your PCB projects have used all their space online. Download a project you have finished with, then delete it here.');
  }

  /** The project's files for the parts the server adds to them (its own symbol and footprint libraries). */
  private filesOf(id: number): PcbProjectFiles {
    return {
      read: (name) => this.get(id, name)?.text,
      write: (name, text) => {
        checkFile(fileName(name), text);
        this.put(id, name, text);
      },
    };
  }

  starterPart(a: Account, id: number, partId: string): { libId: string; symbol: string; footprint: string; generated: boolean } {
    this.project(a, id);
    return this.together(() => {
      const part = plainly(() => starterPart(this.filesOf(id), partId, this.libraries));
      this.room(a);
      return part;
    });
  }

  footprint(a: Account, id: number, libId: string): { text: string } {
    this.project(a, id);
    const text = plainly(() => projectFootprint(this.filesOf(id), libId, this.libraries));
    if (text === undefined) throw new StoreError(404, `The footprint ${libId} was not found in the footprint libraries.`);
    return { text };
  }

  // ───────────────────────────── history

  /** Keep a copy of the design as it is now. Not `always`: only when the last copy is a few minutes old. */
  private snapshot(p: ProjectRow, always: boolean): void {
    const last = this.db.prepare('SELECT at, digest FROM pcb_snapshots WHERE project_id = ? ORDER BY id DESC LIMIT 1').get(p.id) as { at: string; digest: string } | undefined;
    if (last && !always && this.now().getTime() - Date.parse(last.at) < SNAPSHOT_EVERY_MS) return;
    const rows = this.db.prepare('SELECT name, data FROM pcb_files WHERE project_id = ? ORDER BY name').all(p.id) as Array<{ name: string; data: Uint8Array }>;
    const files: Record<string, string> = {};
    for (const r of rows) if (SNAPSHOT_FILE.test(r.name)) files[r.name] = gunzipSync(r.data).toString('utf8');
    const text = JSON.stringify(files);
    const digest = createHash('sha256').update(text).digest('hex');
    if (last?.digest === digest) return;
    this.db.prepare('INSERT INTO pcb_snapshots (project_id, at, digest, names, data) VALUES (?, ?, ?, ?, ?)').run(p.id, this.iso(), digest, JSON.stringify(Object.keys(files)), gzipSync(text));
    this.db.prepare('DELETE FROM pcb_snapshots WHERE project_id = ? AND id NOT IN (SELECT id FROM pcb_snapshots WHERE project_id = ? ORDER BY id DESC LIMIT ?)').run(p.id, p.id, SNAPSHOTS_MAX);
  }

  snapshots(a: Account, id: number): PcbSnapshot[] {
    this.project(a, id);
    const rows = this.db.prepare('SELECT at, names FROM pcb_snapshots WHERE project_id = ? ORDER BY id DESC').all(id) as Array<{ at: string; names: string }>;
    return rows.map((r) => ({ at: r.at, files: JSON.parse(r.names) as string[] }));
  }

  /** Put an earlier copy back. The design as it is now goes in the history first, so this can be undone. */
  restore(a: Account, id: number, at: string): void {
    const p = this.project(a, id);
    const s = this.db.prepare('SELECT data FROM pcb_snapshots WHERE project_id = ? AND at = ? ORDER BY id DESC LIMIT 1').get(id, at) as { data: Uint8Array } | undefined;
    if (!s) throw new StoreError(404, 'That earlier version is no longer kept.');
    const files = JSON.parse(gunzipSync(s.data).toString('utf8')) as Record<string, string>;
    this.together(() => {
      this.snapshot(p, true);
      for (const [name, text] of Object.entries(files)) if (this.get(id, name)?.text !== text) this.put(id, name, text);
      this.room(a);
    });
  }
}

function main(p: ProjectRow, asked: string): string {
  const kind = ({ '@schematic': 'kicad_sch', '@board': 'kicad_pcb', '@project': 'kicad_pro' } as Record<string, string>)[asked];
  return kind ? `${p.base}.${kind}` : fileName(asked);
}

/** Is this what its name says it is? (Only its owner opens it, and the editors read it whole before saving.) */
function checkFile(name: string, text: string): void {
  if (Buffer.byteLength(text) > PCB_FILE_MAX) throw new StoreError(413, `“${name}” is too large to keep online (over ${PCB_FILE_MAX / 1024 / 1024} MB).`);
  if (text.includes('\0')) throw new StoreError(400, `“${name}” is not a PCB project file this can read.`);
  if (name.endsWith('.kicad_pro')) {
    try {
      JSON.parse(text);
    } catch {
      throw new StoreError(400, `The project file “${name}” is damaged.`);
    }
    return;
  }
  const start = STARTS[name.slice(name.lastIndexOf('.') + 1)];
  if (start && !(text.trimStart().startsWith(start) && text.trimEnd().endsWith(')'))) throw new StoreError(400, `“${name}” is not a PCB project file this can read (it may be from a very old version).`);
}

/** What the shared design code refuses, as an answer to the person rather than a server error. */
function plainly<T>(work: () => T): T {
  try {
    return work();
  } catch (e) {
    if (e instanceof StoreError) throw e;
    throw new StoreError(400, e instanceof Error ? e.message : 'That did not work.');
  }
}

export function pcbRoutes(pcb: PcbStore): Route[] {
  const need = (me: Account | undefined): Account => {
    if (!me) throw new StoreError(401, 'Sign in first.');
    return me;
  };
  const libs = () => {
    if (!pcb.libraries) throw new StoreError(503, 'The component libraries are not set up on this server yet. The starter parts work.');
    return pcb.libraries;
  };
  const P = '/api/pcb/projects/(\\d{1,12})';
  const at = (rest: string) => new RegExp(`^${P}${rest}$`);
  return [
    ['GET', /^\/api\/pcb$/, ({ me }) => [200, { ...pcb.list(need(me)), libraries: !!pcb.libraries }]],
    [
      'POST',
      /^\/api\/pcb\/folders$/,
      async ({ me, body }) => {
        const a = need(me);
        return [201, { folder: pcb.createFolder(a, ((await body()) as { name?: unknown }).name) }];
      },
    ],
    [
      'POST',
      /^\/api\/pcb\/projects$/,
      async ({ me, body }) => {
        const a = need(me);
        const b = (await body()) as Record<string, unknown>;
        if (b['design'] === undefined) return [201, pcb.create(a, b['name'], b['folder'], b['template'])];
        const design = CircuitDesignSchema.safeParse(b['design']);
        if (!design.success) throw new StoreError(400, 'That is not a circuit design.');
        return [201, pcb.createFromDesign(a, design.data, b['folder'])];
      },
    ],
    [
      'POST',
      /^\/api\/pcb\/import$/,
      async ({ me, body }) => {
        const a = need(me);
        const b = (await body()) as Record<string, unknown>;
        return [201, pcb.importProject(a, b['name'], b['folder'], b['base'], b['pro'])];
      },
    ],
    ['POST', at('/open'), ({ me, params }) => [200, pcb.open(need(me), Number(params[0]))]],
    ['DELETE', at(''), ({ me, params }) => (pcb.delete(need(me), Number(params[0])), [204, null])],
    [
      'POST',
      at('/move'),
      async ({ me, params, body }) => {
        const a = need(me);
        return [200, pcb.move(a, Number(params[0]), ((await body()) as { folder?: unknown }).folder)];
      },
    ],
    ['GET', at('/files'), ({ me, params }) => [200, pcb.files(need(me), Number(params[0]))]],
    ['GET', at('/file'), ({ me, params, query }) => [200, pcb.read(need(me), Number(params[0]), query.get('name') ?? '')]],
    [
      'PUT',
      at('/file'),
      async ({ me, params, query, raw }) => {
        const a = need(me);
        let text: string;
        const bytes = await raw(PCB_FILE_MAX);
        try {
          text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        } catch {
          throw new StoreError(400, 'That file is not text.');
        }
        return [200, pcb.write(a, Number(params[0]), query.get('name') ?? '', text, Number(query.get('rev') ?? 0), query.get('keep') === '1')];
      },
    ],
    ['GET', at('/snapshots'), ({ me, params }) => [200, pcb.snapshots(need(me), Number(params[0]))]],
    [
      'POST',
      at('/restore'),
      async ({ me, params, body }) => {
        const a = need(me);
        pcb.restore(a, Number(params[0]), String(((await body()) as { at?: unknown }).at ?? '').slice(0, 40));
        return [200, { ok: true }];
      },
    ],
    [
      'POST',
      at('/starter-part'),
      async ({ me, params, body }) => {
        const a = need(me);
        return [200, pcb.starterPart(a, Number(params[0]), String(((await body()) as { partId?: unknown }).partId ?? '').slice(0, 60))];
      },
    ],
    ['GET', at('/footprint'), ({ me, params, query }) => [200, pcb.footprint(need(me), Number(params[0]), (query.get('id') ?? '').slice(0, 300))]],

    // ── the component libraries
    [
      'GET',
      /^\/api\/pcb\/library$/,
      async ({ me, query }) => {
        need(me);
        return [200, await libs().search(query.get('kind') === 'footprint' ? 'footprint' : 'symbol', (query.get('library') ?? '').slice(0, 80), (query.get('q') ?? '').slice(0, 120))];
      },
    ],
    [
      'GET',
      /^\/api\/pcb\/library\/(symbol|footprint)$/,
      ({ me, params, query }) => {
        need(me);
        const lib = (query.get('library') ?? '').slice(0, 120);
        const name = (query.get('name') ?? '').slice(0, 200);
        const def = params[0] === 'symbol' ? libs().symbol(lib, name) : libs().footprint(lib, name);
        if (!def) throw new StoreError(404, `${lib}:${name} was not found in the component libraries.`);
        return [200, { text: params[0] === 'symbol' ? symbolDefText(def) : writeSExpr(def) }];
      },
    ],
  ];
}
