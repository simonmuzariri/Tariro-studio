/**
 * Tariro Studio project files (`.tsp`, IDE_DESIGN.md §9): a zip holding `project.json` and an
 * optional `thumbnail.png`. Pure TypeScript (fflate), so the format is tested in Node and shared
 * by main and renderer.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { z } from 'zod';
import { FlightLogSchema } from './drone/flight.js';
import { PRODUCT } from './product.js';
import { CircuitLayoutSchema } from './sim/layout.js';
import { BOARDS } from './boards.js';
import { StageSchema } from './creative/model.js';
import { ImageModelSchema } from './ai.js';
import { DataModelSchema, MAX_DATA_MODELS } from './ml.js';
import { DatasetSchema } from './dataset.js';

export const PROJECT_FORMAT = PRODUCT.projectFormat;
export const PROJECT_FORMAT_VERSION = PRODUCT.projectFormatVersion;
/**
 * The file format of a project that uses parts made in the Part Creator (layout.customParts): version 1
 * plus those parts. Only such projects are written as version 2, so an app from before custom parts
 * says "made with a newer version" for them (instead of "damaged"), and still opens every other project.
 * In memory a project is always version 1; the version is the file's.
 */
export const PROJECT_FORMAT_VERSION_CUSTOM_PARTS = 2;
/** The newest file format this app reads. */
export const PROJECT_FORMAT_VERSION_READ = PROJECT_FORMAT_VERSION_CUSTOM_PARTS;
/** The format version a project's file gets. */
export const fileFormatVersion = (p: Pick<Project, 'circuit'>): number => (p.circuit?.customParts?.length ? PROJECT_FORMAT_VERSION_CUSTOM_PARTS : PROJECT_FORMAT_VERSION);

const MAX_ENTRY_BYTES = 20 * 1024 * 1024; // refuse zip bombs / absurd files
const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024;

export const ProjectIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

export const ProjectSchema = z.object({
  format: z.literal(PROJECT_FORMAT),
  formatVersion: z.literal(1),
  appVersion: z.string(),
  id: ProjectIdSchema,
  name: z.string().trim().min(1).max(120),
  board: z.string().min(1).max(64),
  extensions: z.array(z.string().max(64)).max(64),
  mode: z.enum(['blocks', 'code']),
  /** Target language; absent means Arduino C++ (projects saved before MicroPython support). */
  language: z.enum(['arduino', 'micropython']).optional(),
  /** Blockly.serialization.workspaces.save() output. */
  workspace: z.record(z.string(), z.unknown()).optional(),
  code: z.string().max(2_000_000).optional(),
  /** The workbench: parts on the breadboard and wires (Simulation Lab). Absent until the learner builds one. */
  circuit: CircuitLayoutSchema.optional(),
  /** The Python environment's program (runs on this computer). Absent until the learner writes one. */
  python: z.string().max(2_000_000).optional(),
  /** Creative Studio: backdrops and sprites with their scripts. Absent until the learner changes the starter stage. */
  stage: StageSchema.optional(),
  /** The AI image classifier: its classes, their pictures' features and the trained model. */
  ai: ImageModelSchema.optional(),
  /** Sound recognition (4f): classes of sounds recorded from the microphone, and the trained model. */
  sound: ImageModelSchema.optional(),
  /** Gestures (4f): classes of body poses from the camera, and the trained model. */
  gesture: ImageModelSchema.optional(),
  /** Machine learning from the board's own readings: classify and predict models, their rows and training. */
  dataModels: z.array(DataModelSchema).max(MAX_DATA_MODELS).optional(),
  /** Tariro Vision's image dataset (pictures, classes, boxes). */
  dataset: DatasetSchema.optional(),
  /** Drone Studio: the flight program and the learner's safety limits. */
  drone: z
    .object({
      workspace: z.record(z.string(), z.unknown()),
      limits: z.object({ maxHeight: z.number().min(50).max(1000), fenceRadius: z.number().min(100).max(2000) }).optional(),
      /** Saved flights (recorded positions and commands), to replay or turn into blocks. */
      flights: z.array(FlightLogSchema).max(10).optional(),
    })
    .optional(),
  serial: z.object({ baud: z.number().int().positive() }),
  createdAt: z.string(),
  modifiedAt: z.string(),
});
export type Project = z.infer<typeof ProjectSchema>;

export class ProjectFileError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'ProjectFileError';
  }
}

export function newProjectId(): string {
  // Web Crypto exists in Node ≥19, Electron and browsers; core has no DOM lib, so type it locally.
  const { crypto } = globalThis as unknown as { crypto: { randomUUID(): string } };
  return crypto.randomUUID().replace(/-/g, '').slice(0, 24);
}

export function newProject(opts: {
  board: string;
  workspace: Record<string, unknown>;
  appVersion: string;
  name?: string;
  extensions?: string[];
  now?: Date;
}): Project {
  const now = (opts.now ?? new Date()).toISOString();
  return {
    format: PROJECT_FORMAT,
    formatVersion: PROJECT_FORMAT_VERSION,
    appVersion: opts.appVersion,
    id: newProjectId(),
    name: opts.name ?? 'My Project',
    board: opts.board,
    extensions: opts.extensions ?? [],
    mode: 'blocks',
    workspace: opts.workspace,
    serial: { baud: 9600 },
    createdAt: now,
    modifiedAt: now,
  };
}

/**
 * Bring any supported project.json up to the current format. Each future format version adds one
 * step here (v1 → v2 → …); files from a newer app are refused rather than half-read.
 */
export function migrateProject(raw: unknown): Project {
  if (!raw || typeof raw !== 'object') throw new ProjectFileError('This file does not contain a Tariro Studio project.');
  const r = raw as { format?: unknown; formatVersion?: unknown };
  if (r.format !== PROJECT_FORMAT) throw new ProjectFileError('This file is not a Tariro Studio project.');
  if (typeof r.formatVersion !== 'number') throw new ProjectFileError('This project file is damaged (no format version).');
  if (r.formatVersion > PROJECT_FORMAT_VERSION_READ)
    throw new ProjectFileError('This project was made with a newer version of Tariro Studio. Please update the app to open it.');
  // Version 2 is version 1 with the learner's own parts in it: read as version 1.
  const parsed = ProjectSchema.safeParse(upgradeLegacyKits({ ...(raw as object), formatVersion: PROJECT_FORMAT_VERSION }));
  if (!parsed.success) throw new ProjectFileError(`This project file is damaged: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

type RawWire = { id: string; from: string; to: string; colour: string };
type RawKit = { id: string; kind: string; x: number; z: number; turn: number; battery?: boolean };

/**
 * Workbenches saved by the first PCA9685 version (December 2026), before kits were wired by hand:
 * that PCA9685 had a `battery` switch and drew its four jumpers to the board by itself. Opened now,
 * those become real wires to the board's GND, 5V, SDA and SCL pins and, with the switch on, a real
 * battery pack wired to its V+ screw terminal, so the project works as it did and every wire can be
 * pulled out. A bench with nothing of the sort is left as it is.
 */
export function upgradeLegacyKits(raw: unknown): unknown {
  const r = raw as { board?: unknown; circuit?: { fixtures?: RawKit[]; wires?: RawWire[] } };
  const circuit = r.circuit;
  if (!circuit?.fixtures?.some((f) => f?.kind === 'pca9685' && 'battery' in f)) return raw;
  const board = BOARDS.find((b) => b.id === r.board);
  const bus = board?.pins.i2c;
  const rail = board && (board.family === 'esp32' || board.family === 'esp8266' || board.family === 'rp2040') ? '3V3' : '5V';
  const wires = [...(circuit.wires ?? [])];
  const fixtures: RawKit[] = [];
  const ids = new Set(circuit.fixtures.map((f) => f.id));
  const wire = (id: string, from: string, to: string, colour: string) => wires.push({ id, from, to, colour });
  for (const f of circuit.fixtures) {
    if (f?.kind !== 'pca9685' || !('battery' in f)) {
      fixtures.push(f);
      continue;
    }
    const { battery, ...kit } = f;
    fixtures.push(kit);
    const own = (w: RawWire) => w.from.startsWith(`fx:${f.id}:`) || w.to.startsWith(`fx:${f.id}:`);
    if (!wires.some(own) && bus) {
      wire(`${f.id}-gnd`, `fx:${f.id}:GND`, 'pin:GND', '#212121');
      wire(`${f.id}-vcc`, `fx:${f.id}:VCC`, `pin:${rail}`, '#e53935');
      wire(`${f.id}-sda`, `fx:${f.id}:SDA`, `pin:${bus.sda}`, '#1e88e5');
      wire(`${f.id}-scl`, `fx:${f.id}:SCL`, `pin:${bus.scl}`, '#fdd835');
    }
    if (battery) {
      let n = 1;
      while (ids.has(`bat-${n}`)) n++;
      const pack = `bat-${n}`;
      ids.add(pack);
      fixtures.push({ id: pack, kind: 'battery-pack', x: f.x, z: f.z + 100, turn: f.turn });
      wire(`${pack}-plus`, `fx:${pack}:P`, `fx:${f.id}:TV`, '#e53935');
      wire(`${pack}-minus`, `fx:${pack}:N`, `fx:${f.id}:TG`, '#212121');
    }
  }
  return { ...(raw as object), circuit: { ...circuit, fixtures, wires } };
}

export function encodeProject(project: Project, thumbnail?: Uint8Array): Uint8Array {
  const valid = ProjectSchema.parse(project);
  const files: Record<string, Uint8Array> = { 'project.json': strToU8(JSON.stringify({ ...valid, formatVersion: fileFormatVersion(valid) }, null, 2)) };
  if (thumbnail && thumbnail.byteLength > 0 && thumbnail.byteLength <= MAX_THUMBNAIL_BYTES) files['thumbnail.png'] = thumbnail;
  return zipSync(files, { level: 6, mtime: new Date(valid.modifiedAt) });
}

export function decodeProject(bytes: Uint8Array): { project: Project; thumbnail?: Uint8Array } {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes, {
      filter: (f) => (f.name === 'project.json' || f.name === 'thumbnail.png') && f.originalSize <= MAX_ENTRY_BYTES,
    });
  } catch (err) {
    throw new ProjectFileError('This file is not a Tariro Studio project (it is not a valid .tsp archive).', { cause: err });
  }
  const json = entries['project.json'];
  if (!json) throw new ProjectFileError('This file is not a Tariro Studio project (project.json is missing).');
  let raw: unknown;
  try {
    raw = JSON.parse(strFromU8(json));
  } catch (err) {
    throw new ProjectFileError('This project file is damaged (project.json is not valid JSON).', { cause: err });
  }
  const project = migrateProject(raw);
  const thumbnail = entries['thumbnail.png'];
  return thumbnail ? { project, thumbnail } : { project };
}

/** Content identity for "unsaved changes": ignores timestamps and app version. */
export function projectFingerprint(p: Pick<Project, 'name' | 'board' | 'extensions' | 'mode' | 'workspace' | 'code' | 'serial' | 'circuit' | 'python' | 'stage' | 'ai' | 'drone' | 'sound' | 'gesture'>): string {
  // Block positions are part of the workspace, so moving blocks counts as a change (as learners expect).
  return JSON.stringify([p.name, p.board, p.extensions, p.mode, p.workspace ?? null, p.code ?? null, p.serial.baud, p.circuit ?? null, p.python ?? null, p.stage ?? null, p.ai ?? null, p.drone ?? null, p.sound ?? null, p.gesture ?? null]);
}

/** A safe file name for exports derived from the project name. */
export function fileNameFor(name: string, ext: string): string {
  const base = name.normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'project';
  return `${base}${ext}`;
}
