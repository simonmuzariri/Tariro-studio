/** What crosses IPC for the PCB Designer (validated by main in both directions, see ipc.ts). */
import { z } from 'zod';

export const KicadStatusSchema = z.object({
  /** kicad-cli was found and answered. */
  found: z.boolean(),
  version: z.string().nullable(),
  /** Major version, e.g. 9. */
  major: z.number().int().nullable(),
  /** Where it was found: a path, "flatpak org.kicad.KiCad"… (for the user, never run as given). */
  location: z.string().nullable(),
  /** The KiCad editors can be opened from the app. */
  editors: z.boolean(),
  libraries: z.object({ symbols: z.string().nullable(), footprints: z.string().nullable(), models: z.string().nullable() }),
  /** Where Tariro keeps PCB projects. */
  root: z.string(),
  problem: z.string().optional(),
  /** The projects are kept online (the web and phone apps): editing, libraries and quick checks work, the engine's own jobs do not. */
  online: z.boolean().optional(),
});
export type KicadStatus = z.infer<typeof KicadStatusSchema>;

/**
 * Setting up the PCB engine by itself (Linux: from a Flatpak repository; Windows: its own
 * installer). `manual`: this system cannot do it yet (macOS); `needs-flatpak`: Linux without Flatpak.
 */
export const EngineSetupStateSchema = z.object({
  phase: z.enum(['idle', 'installing', 'done', 'failed', 'cancelled', 'needs-flatpak', 'manual']),
  step: z.number().int().optional(),
  steps: z.number().int().optional(),
  percent: z.number().optional(),
  detail: z.string().max(400).optional(),
  error: z.string().max(2000).optional(),
  /** What is still to download (MB). */
  downloadMb: z.number().optional(),
  /** The 3D part models are installed. */
  models: z.boolean(),
  installingModels: z.boolean().optional(),
  /** The engine here works but is older than the version Tariro Studio is made for. */
  outdated: z.boolean().optional(),
  /** False while it cannot be stopped safely (Windows: once the installer runs). */
  canStop: z.boolean().optional(),
  /** Flatpak can be installed from here (apt and a password prompt). */
  canInstallFlatpak: z.boolean().optional(),
});
export type EngineSetupState = z.infer<typeof EngineSetupStateSchema>;

/** Projects are named by id (a path relative to the projects folder, or "ext:<n>" for one opened elsewhere). */
export const PcbProjectId = z.string().min(1).max(300).regex(/^(ext:\d{1,6}|[A-Za-z0-9 _.()-]+(\/[A-Za-z0-9 _.()-]+)?)$/);

export const PcbProjectInfoSchema = z.object({
  id: z.string(),
  name: z.string(),
  folder: z.string(),
  /** Where it is, for the user to see. */
  path: z.string(),
  modifiedAt: z.string(),
  hasSchematic: z.boolean(),
  hasBoard: z.boolean(),
  external: z.boolean(),
});
export type PcbProjectInfo = z.infer<typeof PcbProjectInfoSchema>;

export const PcbTemplateSchema = z.enum(['blank', 'esp32-starter', 'led-indicator', 'temperature-monitor', 'mosfet-driver']);
export type PcbTemplate = z.infer<typeof PcbTemplateSchema>;

export const PcbEditorSchema = z.enum(['project', 'schematic', 'pcb', 'symbols', 'footprints', 'viewer3d']);
export type PcbEditor = z.infer<typeof PcbEditorSchema>;

export const PcbExportKindSchema = z.enum(['fabrication', 'gerbers', 'drill', 'bom', 'pos', 'pdf', 'svg', 'step', 'odb', 'ipc2581', 'project-zip']);
export type PcbExportKind = z.infer<typeof PcbExportKindSchema>;

const ViolationSchema = z.object({
  type: z.string(),
  severity: z.enum(['error', 'warning', 'info', 'exclusion']),
  description: z.string(),
  items: z.array(z.object({ description: z.string(), x: z.number().optional(), y: z.number().optional(), uuid: z.string().optional() })),
  explanation: z.string(),
  sheet: z.string().optional(),
});
export const CheckReportSchema = z.object({
  kind: z.enum(['erc', 'drc']),
  violations: z.array(ViolationSchema),
  errors: z.number().int(),
  warnings: z.number().int(),
  unconnected: z.number().int(),
  parity: z.number().int(),
  ruleErrors: z.number().int(),
});
export const NetlistSchema = z.object({
  components: z.array(z.object({ ref: z.string(), value: z.string(), footprint: z.string(), libId: z.string(), description: z.string(), path: z.string().optional(), paths: z.array(z.string()).optional(), sheetname: z.string().optional(), sheetfile: z.string().optional() })),
  nets: z.array(z.object({ name: z.string(), fullName: z.string().optional(), nodes: z.array(z.object({ ref: z.string(), pin: z.string(), pinfunction: z.string(), pintype: z.string() })) })),
});
export const ReviewFindingSchema = z.object({ severity: z.enum(['error', 'warning', 'info']), rule: z.string(), message: z.string(), refs: z.array(z.string()) });

export const LibraryEntrySchema = z.object({
  lib: z.string(),
  name: z.string(),
  description: z.string(),
  /** The footprint a symbol names as its own, if it does. */
  footprint: z.string().optional(),
});
export type LibraryEntry = z.infer<typeof LibraryEntrySchema>;

export const PcbSnapshotSchema = z.object({ at: z.string(), files: z.array(z.string()) });
export type PcbSnapshot = z.infer<typeof PcbSnapshotSchema>;

export const PcbFileSchema = z.object({ name: z.string(), size: z.number(), modifiedAt: z.string() });
export type PcbFile = z.infer<typeof PcbFileSchema>;

// ── autorouter (Freerouting through Specctra DSN/SES) ──

export const AutorouterStatusSchema = z.object({
  available: z.boolean(),
  /** Why not, in plain words (no Java, no router, no PCB engine Python). */
  problem: z.string().optional(),
  version: z.string().nullable(),
});
export type AutorouterStatus = z.infer<typeof AutorouterStatusSchema>;

export const AutorouteOptionsSchema = z.object({
  /** Nets to route; empty = every net. */
  nets: z.array(z.string().max(200)).max(5000),
  /** Existing tracks and vias stay exactly where they are. */
  keepExisting: z.boolean(),
  /** Nets that have a copper pour (GND) are left to the pour. */
  skipPourNets: z.boolean(),
  /** Routing passes (more: better completion, slower). */
  passes: z.number().int().min(1).max(200),
  /** Run the optimiser after routing (shorter tracks, fewer vias). */
  optimize: z.boolean(),
});
export type AutorouteOptions = z.infer<typeof AutorouteOptionsSchema>;

export const AutorouteNetsSchema = z.object({ nets: z.array(z.object({ name: z.string(), pads: z.number().int(), pour: z.boolean(), routed: z.boolean() })) });

export const AutorouteResultSchema = z.object({
  /** Names the routed board waiting to be applied (or discarded). */
  token: z.string(),
  netsRouted: z.number().int(),
  added: z.object({ tracks: z.number().int(), vias: z.number().int(), lengthMm: z.number() }),
  after: z.object({ unconnected: z.number().int(), errors: z.number().int(), types: z.array(z.string()) }),
  seconds: z.number(),
  log: z.array(z.string()),
});
export type AutorouteResult = z.infer<typeof AutorouteResultSchema>;
