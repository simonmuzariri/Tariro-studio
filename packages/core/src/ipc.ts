/**
 * Typed IPC contract between renderer (via preload) and main.
 *
 * Invoke channels (renderer → main → reply): main validates the arguments before running a
 * handler and validates the result before replying. Event channels (main → renderer): main
 * validates every payload before sending. The preload only forwards; the renderer gets static
 * types. Channels are added as milestones implement them — the contract never lists a channel
 * without a handler (`HandlerMap` makes that a compile error).
 */
import { z } from 'zod';
import { ProjectSchema, type Project } from './project.js';
import { DroneCommandSchema, DroneLinkStateSchema, type DroneCommand } from './drone/tello.js';
import { CircuitDesignSchema, type CircuitDesign } from './pcb/design.js';
import type { CheckReport, Netlist, ReviewFinding } from './pcb/checks.js';
import { BoardInfoSchema, DesignRulesSchema, ManufacturingCapabilitiesSchema, ReadinessReportSchema, type BoardInfo, type DesignRules, type ManufacturingCapabilities, type ReadinessReport } from './pcb/manufacturing.js';
import { AutorouteNetsSchema, AutorouteOptionsSchema, AutorouteResultSchema, AutorouterStatusSchema, type AutorouteOptions, type AutorouteResult, type AutorouterStatus } from './pcb/ipc-types.js';
import {
  CheckReportSchema,
  KicadStatusSchema,
  LibraryEntrySchema,
  NetlistSchema,
  PcbEditorSchema,
  PcbExportKindSchema,
  PcbFileSchema,
  PcbProjectId,
  PcbProjectInfoSchema,
  PcbSnapshotSchema,
  PcbTemplateSchema,
  ReviewFindingSchema,
  type KicadStatus,
  EngineSetupStateSchema,
  type EngineSetupState,
  type LibraryEntry,
  type PcbEditor,
  type PcbExportKind,
  type PcbFile,
  type PcbProjectInfo,
  type PcbSnapshot,
  type PcbTemplate,
} from './pcb/ipc-types.js';

export const AppInfoSchema = z.object({
  name: z.string(),
  version: z.string(),
  platform: z.enum(['win32', 'linux', 'darwin', 'freebsd', 'openbsd', 'sunos', 'aix', 'android', 'haiku', 'cygwin', 'netbsd']),
  arch: z.string(),
  versions: z.object({
    electron: z.string(),
    chrome: z.string(),
    node: z.string(),
  }),
});
export type AppInfo = z.infer<typeof AppInfoSchema>;

// ───────────────────────── toolchain ─────────────────────────

const ProjectId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const Fqbn = z.string().regex(/^[A-Za-z0-9_.-]+:[A-Za-z0-9_.-]+:[A-Za-z0-9_.-]+(:[A-Za-z0-9_.=,-]+)?$/);
const Code = z.string().max(2_000_000);

export const LibrarySchema = z.object({ name: z.string().min(1).max(120), version: z.string().regex(/^[0-9A-Za-z.+-]{1,40}$/) });
export const CompileRequestSchema = z.object({ code: Code, fqbn: Fqbn, projectId: ProjectId, libraries: z.array(LibrarySchema).max(64).optional() });
export const UploadRequestSchema = CompileRequestSchema.extend({ port: z.string().min(1).max(256) });
export type CompileRequest = z.infer<typeof CompileRequestSchema>;
export type UploadRequest = z.infer<typeof UploadRequestSchema>;

export const BuildPhaseSchema = z.enum(['idle', 'installing', 'compiling', 'uploading', 'done', 'error', 'cancelled']);
export const DiagnosticSchema = z.object({
  file: z.string(),
  line: z.number().int().positive(),
  column: z.number().int().positive().optional(),
  severity: z.enum(['error', 'warning']),
  message: z.string(),
});
export const SizesSchema = z.object({
  flash: z.number(),
  flashMax: z.number(),
  ram: z.number().optional(),
  ramMax: z.number().optional(),
});
export const BuildResultSchema = z.object({
  ok: z.boolean(),
  phase: BuildPhaseSchema,
  /** One-sentence, learner-friendly outcome. */
  message: z.string(),
  diagnostics: z.array(DiagnosticSchema),
  sizes: SizesSchema.optional(),
});
export type BuildResult = z.infer<typeof BuildResultSchema>;
export type Diagnostic = z.infer<typeof DiagnosticSchema>;
export type BuildSizes = z.infer<typeof SizesSchema>;

export const ToolchainStatusSchema = z.object({
  ready: z.boolean(),
  cliPath: z.string().nullable(),
  version: z.string().nullable(),
  platforms: z.array(z.string()),
  problem: z.string().optional(),
  /** Set when the only problem is board support that the app can install, e.g. "esp32:esp32". */
  missingPlatform: z.string().optional(),
});
export type ToolchainStatus = z.infer<typeof ToolchainStatusSchema>;

// ───────────────────────── serial ─────────────────────────

export const PortInfoSchema = z.object({
  path: z.string(),
  label: z.string(),
  vid: z.string().optional(),
  pid: z.string().optional(),
  manufacturer: z.string().optional(),
  serialNumber: z.string().optional(),
  suggestedBoardId: z.string().optional(),
});
export type PortInfo = z.infer<typeof PortInfoSchema>;

export const BAUD_RATES = [300, 1200, 2400, 4800, 9600, 19200, 38400, 57600, 74880, 115200, 230400, 250000] as const;
const Baud = z.number().int().refine((b) => (BAUD_RATES as readonly number[]).includes(b), 'unsupported baud rate');
export const SerialStateSchema = z.object({
  open: z.boolean(),
  path: z.string().optional(),
  baud: z.number().optional(),
  error: z.string().optional(),
});
export type SerialState = z.infer<typeof SerialStateSchema>;

// ───────────────────────── live mode ─────────────────────────

const Pin = z.number().int().min(0).max(127);
/** One pin operation on the connected Firmata board. */
export const LiveOpSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('digitalWrite'), pin: Pin, on: z.boolean() }),
  z.object({ op: z.literal('analogWrite'), pin: Pin, value: z.number() }),
  z.object({ op: z.literal('servoWrite'), pin: Pin, angle: z.number() }),
  z.object({ op: z.literal('digitalRead'), pin: Pin, pullup: z.boolean() }),
  z.object({ op: z.literal('analogRead'), channel: z.number().int().min(0).max(15) }),
  z.object({ op: z.literal('analogPin'), channel: z.number().int().min(0).max(15) }),
  /** The Tariro live firmware only: an HC-SR04's distance in mm (0 = no echo), timed on the board. */
  z.object({ op: z.literal('ultrasonic'), trig: Pin, echo: Pin }),
  /** The Tariro live firmware only: a wheel encoder's pulse count on an interrupt pin. */
  z.object({ op: z.literal('encoder'), pin: Pin }),
  /** Bytes written to an I²C device (a PCA9685, an LCD backpack) through Firmata's I²C requests. */
  z.object({ op: z.literal('i2cWrite'), address: z.number().int().min(0).max(127), bytes: z.array(z.number().int().min(0).max(255)).min(1).max(256) }),
]);
export type LiveOp = z.infer<typeof LiveOpSchema>;
export const LiveConnectResultSchema = z.object({
  ok: z.boolean(),
  message: z.string(),
  /** The port opened but no Firmata firmware answered: offer to install it. */
  needsFirmware: z.boolean(),
});
export type LiveConnectResult = z.infer<typeof LiveConnectResultSchema>;
export const LiveStateSchema = z.object({
  connected: z.boolean(),
  port: z.string().optional(),
  firmware: z.string().optional(),
  error: z.string().optional(),
  /** The emergency stop is latched: nothing drives the board until it is reset. */
  estop: z.boolean().optional(),
});
/** A command the safety layer limited or refused, or a watchdog / emergency-stop action. */
export const SafetyEventSchema = z.object({ kind: z.enum(['limited', 'blocked', 'watchdog', 'estop']), message: z.string().max(500) });
export type SafetyEvent = z.infer<typeof SafetyEventSchema>;
export type LiveState = z.infer<typeof LiveStateSchema>;

// ───────────────────────── projects ─────────────────────────

const FilePath = z.string().min(1).max(4096);
/** Uint8Array of any backing buffer (z.instanceof narrows to Uint8Array<ArrayBuffer>). */
const Bytes = z.custom<Uint8Array>((v) => v instanceof Uint8Array, 'expected bytes');
const ThumbnailArea = z.object({ x: z.number().int().min(0), y: z.number().int().min(0), width: z.number().int().min(1).max(10_000), height: z.number().int().min(1).max(10_000) });
export type ThumbnailArea = z.infer<typeof ThumbnailArea>;

export const RecentProjectSchema = z.object({ path: z.string(), name: z.string(), modifiedAt: z.string() });
export const ProjectVersionSchema = z.object({ at: z.string(), name: z.string(), blocks: z.number(), parts: z.number() });
export type ProjectVersion = z.infer<typeof ProjectVersionSchema>;
export const RecoverableProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  modifiedAt: z.string(),
  file: z.string(),
  savedPath: z.string().optional(),
});
export type RecentProject = z.infer<typeof RecentProjectSchema>;
export type RecoverableProject = z.infer<typeof RecoverableProjectSchema>;

export const OpenedProjectSchema = z.object({ path: z.string(), project: ProjectSchema, thumbnail: Bytes.optional() });
export type OpenedProject = z.infer<typeof OpenedProjectSchema>;
/** Errors cross IPC as results, so the renderer can show the friendly message as-is. */
const Failure = z.object({ error: z.string() });
const OrFailure = <T extends z.ZodType>(t: T) => z.union([t, Failure]);

// ───────────────────────── contract ─────────────────────────

export const ipcContract = {
  'app:version': { args: z.tuple([]), result: z.string().min(1) },
  'app:info': { args: z.tuple([]), result: AppInfoSchema },
  'toolchain:status': { args: z.tuple([z.string().optional()]), result: ToolchainStatusSchema },
  'toolchain:compile': { args: z.tuple([CompileRequestSchema]), result: BuildResultSchema },
  /** The last compiled program of a project (Intel HEX), for the simulator to run (7h). */
  'toolchain:firmware': { args: z.tuple([z.string().max(64)]), result: z.string().max(400_000).nullable() },
  'toolchain:upload': { args: z.tuple([UploadRequestSchema]), result: BuildResultSchema },
  /** Download and install board support (a pinned core) for this board. Needs the internet. */
  'toolchain:install-platform': { args: z.tuple([Fqbn]), result: BuildResultSchema },
  'toolchain:cancel': { args: z.tuple([]), result: z.boolean() },
  /** Save a MicroPython program on the board as main.py and start it. */
  'micropython:upload': { args: z.tuple([z.object({ port: z.string().min(1).max(256), code: Code })]), result: BuildResultSchema },
  /** Open the port and wait for the Firmata firmware (live mode). Closes the Serial Monitor on that port. */
  'live:connect': { args: z.tuple([z.string().min(1).max(256)]), result: LiveConnectResultSchema },
  /** `reset` puts every pin back to its default first (outputs and motors off). */
  'live:disconnect': { args: z.tuple([z.boolean()]), result: z.boolean() },
  /** `value` is the reading for read operations, null otherwise. */
  'live:io': { args: z.tuple([LiveOpSchema]), result: z.union([z.object({ value: z.number().nullable() }), z.object({ error: z.string() })]) },
  /** Compile and upload the StandardFirmata firmware that live mode talks to. */
  /** The app is alive (sent twice a second); without it the safety watchdog switches the board off. */
  'live:heartbeat': { args: z.tuple([]), result: z.boolean() },
  /** Emergency stop: switch every pin off and refuse commands until reset. */
  'live:estop': { args: z.tuple([]), result: z.boolean() },
  'live:estop-reset': { args: z.tuple([]), result: z.boolean() },
  /** Safety settings for the board in use. */
  'live:safety': { args: z.tuple([z.object({ boardId: z.string().min(1).max(64), motorSpeedLimit: z.number().int().min(10).max(100) })]), result: z.boolean() },
  'live:install-firmware': { args: z.tuple([z.object({ port: z.string().min(1).max(256), fqbn: Fqbn })]), result: BuildResultSchema },
  /** Drone Studio, a real Tello over Wi-Fi: switch it into SDK mode and start the state stream. */
  'drone:connect': { args: z.tuple([]), result: z.object({ ok: z.boolean(), message: z.string() }) },
  /** Land it if flying, then close the link. */
  'drone:disconnect': { args: z.tuple([]), result: z.boolean() },
  /** One command, through the drone safety guard; resolves when the drone has done it. */
  'drone:command': { args: z.tuple([DroneCommandSchema]), result: z.union([z.object({ ok: z.literal(true) }), z.object({ error: z.string() })]) },
  /** Stop the command in progress and land where it is. */
  'drone:land-now': { args: z.tuple([]), result: z.boolean() },
  /** Cut the motors at once (the drone falls). */
  'drone:emergency': { args: z.tuple([]), result: z.boolean() },
  /** The app is alive; without it a flying drone is told to land. */
  'drone:heartbeat': { args: z.tuple([]), result: z.boolean() },
  'drone:limits': { args: z.tuple([z.object({ maxHeight: z.number().min(50).max(1000), fenceRadius: z.number().min(100).max(2000) })]), result: z.boolean() },
  /** The Tello's camera: "streamon", and its H.264 packets arrive as "drone:video" events. */
  'drone:video-start': { args: z.tuple([]), result: z.object({ ok: z.boolean(), message: z.string() }) },
  'drone:video-stop': { args: z.tuple([]), result: z.boolean() },
  /**
   * The phone-camera link (camlink.ts). "Start" listens on this computer's network for a phone
   * (Wi-Fi or hotspot) and gives the addresses and pairing code to show; "relay" fetches a phone's
   * pictures from a relay server on the internet instead. Pictures arrive as "camlink:frame" events.
   */
  'camlink:start': { args: z.tuple([]), result: OrFailure(z.object({ port: z.number(), securePort: z.number().nullable(), fingerprint: z.string().nullable(), code: z.string(), addresses: z.array(z.string()) })) },
  /** The app's answer to a phone browser's live-video offer ("camlink:offer"); null declines it. */
  'camlink:answer': { args: z.tuple([z.number().int().positive(), z.string().max(64_000).nullable()]), result: z.boolean() },
  'camlink:relay': { args: z.tuple([z.string().url().max(300), z.string().regex(/^[A-HJ-NP-Z2-9]{6}$/)]), result: z.object({ ok: z.boolean(), message: z.string() }) },
  'camlink:stop': { args: z.tuple([]), result: z.boolean() },
  /** Save a photo (PNG) or a video (MP4/WebM) the learner made, where they choose. Null = cancelled. */
  /**
   * The shared parts library: one JSON request to the library server the learner chose (Settings),
   * made by the main process (the window's content security policy keeps the page to its own origin).
   * Only http(s) addresses, and only the library's /api/ paths.
   */
  'library:request': {
    args: z.tuple([
      z.string().max(300).regex(/^https?:\/\/[^\s/]+(\/[^\s]*)?$/),
      z.enum(['GET', 'POST', 'DELETE']),
      z.string().max(300).regex(/^\/api\/[A-Za-z0-9_./?=&%-]*$/),
      z.string().max(9 * 1024 * 1024).nullable(),
      z.string().max(200).nullable(),
    ]),
    result: z.object({ status: z.number().int(), body: z.string().max(12 * 1024 * 1024) }),
  },
  /**
   * Tariro Online: one request to the Tariro server the learner chose (its address is asked for in
   * the Online panel), made by the main process. JSON text or project bytes go up; JSON text or
   * bytes come back. Only http(s) addresses and the server's /api/ paths; no redirects.
   */
  'online:request': {
    args: z.tuple([
      z.string().max(300).regex(/^https?:\/\/[^\s/]+(\/[^\s]*)?$/),
      z.enum(['GET', 'POST', 'PUT', 'DELETE']),
      z.string().max(300).regex(/^\/api\/[A-Za-z0-9_./?=&%-]*$/),
      z.union([z.string().max(9 * 1024 * 1024), z.custom<Uint8Array>((v) => v instanceof Uint8Array && v.byteLength <= 50 * 1024 * 1024, 'expected bytes (at most 50 MB)')]).nullable(),
      z.string().max(200).nullable(),
      z.boolean(),
    ]),
    result: z.object({
      status: z.number().int(),
      body: z.string().max(12 * 1024 * 1024).nullable(),
      bytes: z.custom<Uint8Array>((v) => v instanceof Uint8Array && v.byteLength <= 60 * 1024 * 1024, 'expected bytes').nullable(),
    }),
  },
  'media:save': { args: z.tuple([z.string().min(1).max(120), z.custom<Uint8Array>((v) => v instanceof Uint8Array && v.byteLength <= 500_000_000, 'expected bytes (at most 500 MB)')]), result: OrFailure(z.object({ path: z.string() })).nullable() },
  'serial:list': { args: z.tuple([]), result: z.array(PortInfoSchema) },
  'serial:open': { args: z.tuple([z.string().min(1).max(256), Baud]), result: SerialStateSchema },
  'serial:close': { args: z.tuple([]), result: SerialStateSchema },
  'serial:write': { args: z.tuple([z.string().max(65_536)]), result: z.boolean() },
  'project:open-dialog': { args: z.tuple([]), result: OrFailure(OpenedProjectSchema).nullable() },
  'project:open': { args: z.tuple([FilePath]), result: OrFailure(OpenedProjectSchema) },
  /**
   * path null → "Save As" dialog. `thumbnailArea` is the workspace rectangle (CSS px) that main
   * captures as the project thumbnail. Result null = the learner cancelled the dialog.
   */
  'project:save': { args: z.tuple([FilePath.nullable(), ProjectSchema, ThumbnailArea.nullable()]), result: OrFailure(z.object({ path: z.string() })).nullable() },
  'project:autosave': { args: z.tuple([ProjectSchema]), result: z.boolean() },
  'project:recent': { args: z.tuple([]), result: z.array(RecentProjectSchema) },
  'project:recoverable': { args: z.tuple([]), result: z.array(RecoverableProjectSchema) },
  'project:recover': { args: z.tuple([z.string()]), result: OrFailure(ProjectSchema) },
  'project:dismiss-recovery': { args: z.tuple([]), result: z.boolean() },
  /** Saved versions of a project (9d), newest first. */
  'project:versions': { args: z.tuple([z.string().max(64)]), result: z.array(ProjectVersionSchema) },
  /** One saved version, to open as unsaved changes. */
  'project:version': { args: z.tuple([z.string().max(64), z.string().max(40)]), result: OrFailure(ProjectSchema) },
  'project:export-sketch': { args: z.tuple([z.string().max(2_000_000), z.string().max(120), z.enum(['ino', 'py'])]), result: OrFailure(z.object({ path: z.string() })).nullable() },
  /** Learner report (9c): the report page as HTML, printed to a PDF the learner chooses where to save. Null = cancelled. */
  'report:export-pdf': { args: z.tuple([z.string().max(8_000_000), z.string().max(120)]), result: OrFailure(z.object({ path: z.string() })).nullable() },
  /** Window controls for our own title bar (the window has no native frame on Windows and Linux). */
  'window:minimize': { args: z.tuple([]), result: z.boolean() },
  /** Maximise, or restore if already maximised. Resolves to the new state. */
  'window:toggle-maximize': { args: z.tuple([]), result: z.boolean() },
  /** Ask the window to close; unsaved changes are still asked about first. */
  'window:close': { args: z.tuple([]), result: z.boolean() },
  'app:set-dirty': { args: z.tuple([z.boolean()]), result: z.boolean() },
  'app:confirm-close': { args: z.tuple([]), result: z.boolean() },

  // ── PCB Designer (KiCad) ──
  /** Find KiCad (kicad-cli, the editors, the libraries). `refresh` looks again. */
  'pcb:status': { args: z.tuple([z.boolean()]), result: KicadStatusSchema },
  /** Setting up the PCB engine by itself: where it is, start (optionally with the 3D models), stop, install Flatpak first. */
  'pcb:engine-setup-state': { args: z.tuple([]), result: EngineSetupStateSchema },
  'pcb:engine-setup': { args: z.tuple([z.object({ models: z.boolean() })]), result: EngineSetupStateSchema },
  'pcb:engine-setup-cancel': { args: z.tuple([]), result: EngineSetupStateSchema },
  'pcb:engine-install-flatpak': { args: z.tuple([]), result: EngineSetupStateSchema },
  /** The projects folder: its folders and the projects in it. */
  'pcb:list': { args: z.tuple([]), result: z.object({ root: z.string(), folders: z.array(z.string()), projects: z.array(PcbProjectInfoSchema) }) },
  'pcb:recent': { args: z.tuple([]), result: z.array(PcbProjectInfoSchema) },
  'pcb:create': { args: z.tuple([z.object({ name: z.string().min(1).max(80), folder: z.string().max(80), template: PcbTemplateSchema })]), result: OrFailure(z.object({ project: PcbProjectInfoSchema, generated: z.array(z.string()) })) },
  /** A design from the Electronics Assistant, written as a new KiCad project. */
  'pcb:create-from-design': { args: z.tuple([CircuitDesignSchema, z.string().max(80)]), result: OrFailure(z.object({ project: PcbProjectInfoSchema, generated: z.array(z.string()) })) },
  'pcb:create-folder': { args: z.tuple([z.string().min(1).max(80)]), result: OrFailure(z.object({ folder: z.string() })) },
  'pcb:move': { args: z.tuple([PcbProjectId, z.string().max(80)]), result: OrFailure(PcbProjectInfoSchema) },
  /** Move a project to the computer's trash (it can be restored from there). */
  'pcb:trash': { args: z.tuple([PcbProjectId]), result: OrFailure(z.object({ ok: z.literal(true) })) },
  /** Copy a KiCad project the user picks into the projects folder. Null = cancelled. */
  'pcb:import': { args: z.tuple([z.string().max(80)]), result: OrFailure(PcbProjectInfoSchema).nullable() },
  /** A board from another design tool (Altium, Eagle, PADS, CADSTAR, P-CAD, Fabmaster), turned into a new project. Null when the dialog is cancelled. */
  'pcb:import-board': { args: z.tuple([z.string().max(80)]), result: OrFailure(z.object({ project: PcbProjectInfoSchema, notes: z.array(z.string()) })).nullable() },
  /** Open a KiCad project where it is (not copied). Null = cancelled. */
  'pcb:open-dialog': { args: z.tuple([]), result: OrFailure(PcbProjectInfoSchema).nullable() },
  'pcb:open': { args: z.tuple([PcbProjectId]), result: OrFailure(PcbProjectInfoSchema) },
  'pcb:files': { args: z.tuple([PcbProjectId]), result: OrFailure(z.array(PcbFileSchema)) },
  /** Open a KiCad editor on the project (a separate KiCad window the app keeps track of). */
  'pcb:open-editor': { args: z.tuple([PcbProjectId, PcbEditorSchema]), result: z.object({ ok: z.boolean(), message: z.string() }) },
  /** The schematic or one board side drawn by KiCad as SVG. */
  'pcb:preview': { args: z.tuple([PcbProjectId, z.enum(['schematic', 'board-front', 'board-back'])]), result: OrFailure(z.object({ svgs: z.array(z.string().max(40 * 1024 * 1024)) })) },
  /** The board as a 3D model (glTF binary), exported by KiCad with the parts' 3D models. */
  /** The board in 3D: the engine's model, its copper, mask and silkscreen drawings (for the board's textures) and the board file. */
  'pcb:model3d': { args: z.tuple([PcbProjectId]), result: OrFailure(z.object({ glb: Bytes.optional(), layers: z.record(z.string(), z.string().max(40 * 1024 * 1024)), board: z.string().max(64 * 1024 * 1024) })) },
  /** KiCad's ray-traced picture of the board (KiCad 9 or later). */
  'pcb:render': { args: z.tuple([PcbProjectId, z.enum(['top', 'bottom', 'front', 'back', 'left', 'right'])]), result: OrFailure(z.object({ png: Bytes })) },
  'pcb:check': { args: z.tuple([PcbProjectId, z.enum(['erc', 'drc'])]), result: OrFailure(CheckReportSchema) },
  /** The schematic's netlist and the assistant's design review of it. */
  'pcb:netlist': { args: z.tuple([PcbProjectId]), result: OrFailure(z.object({ netlist: NetlistSchema, review: z.array(ReviewFindingSchema) })) },
  'pcb:export': { args: z.tuple([PcbProjectId, PcbExportKindSchema]), result: OrFailure(z.object({ dir: z.string(), files: z.array(z.string()), warnings: z.array(z.string()) })).nullable() },
  /** Show the project (or its fabrication folder) in the file manager. */
  'pcb:reveal': { args: z.tuple([PcbProjectId, z.enum(['project', 'fabrication'])]), result: z.boolean() },
  'pcb:lib-search': { args: z.tuple([z.enum(['symbol', 'footprint']), z.string().max(80), z.string().max(120)]), result: OrFailure(z.object({ libraries: z.array(z.string()), entries: z.array(LibraryEntrySchema), truncated: z.boolean() })) },
  /** The schematic editor: read one sheet ('' = the root sheet) of a project. */
  'pcb:schematic-read': { args: z.tuple([PcbProjectId, z.string().max(300)]), result: OrFailure(z.object({ file: z.string(), text: z.string().max(40 * 1024 * 1024), project: z.string() })) },
  /** Save a sheet from the schematic editor (refused while the full schematic editor is open). */
  'pcb:schematic-write': { args: z.tuple([PcbProjectId, z.string().max(300), z.string().max(40 * 1024 * 1024)]), result: OrFailure(z.object({ ok: z.literal(true) })) },
  /** The board editor: the project's board text (an empty board when there is none yet). */
  'pcb:board-read': { args: z.tuple([PcbProjectId]), result: OrFailure(z.object({ text: z.string().max(40 * 1024 * 1024), file: z.string(), project: z.string() })) },
  /** Save the board from the board editor (refused while the full PCB editor is open). */
  'pcb:board-write': { args: z.tuple([PcbProjectId, z.string().max(40 * 1024 * 1024)]), result: OrFailure(z.object({ ok: z.literal(true) })) },
  /** A footprint ("Lib:Name") from the project's own or the component libraries, as S-expression text. */
  'pcb:lib-footprint': { args: z.tuple([PcbProjectId, z.string().min(3).max(300)]), result: OrFailure(z.object({ text: z.string().max(4 * 1024 * 1024) })) },
  /** Fill the copper zones of a board text with the PCB engine's zone filler; returns the filled text. */
  'pcb:fill-zones': { args: z.tuple([PcbProjectId, z.string().max(40 * 1024 * 1024)]), result: OrFailure(z.object({ text: z.string().max(64 * 1024 * 1024) })) },
  /** A symbol definition from the component libraries, as S-expression text. */
  'pcb:lib-symbol': { args: z.tuple([z.string().min(1).max(120), z.string().min(1).max(200)]), result: OrFailure(z.object({ text: z.string().max(4 * 1024 * 1024) })) },
  /** A starter part for the schematic editor (its symbol, and the footprint it should use). */
  'pcb:starter-part': { args: z.tuple([PcbProjectId, z.string().min(1).max(60)]), result: OrFailure(z.object({ libId: z.string(), symbol: z.string(), footprint: z.string(), generated: z.boolean() })) },
  'pcb:lib-preview': { args: z.tuple([z.enum(['symbol', 'footprint']), z.string().min(1).max(120), z.string().min(1).max(200)]), result: OrFailure(z.object({ svg: z.string().max(8 * 1024 * 1024) })) },
  /** Copies of the project's KiCad files kept each time they change (newest first). */
  'pcb:snapshots': { args: z.tuple([PcbProjectId]), result: z.array(PcbSnapshotSchema) },
  'pcb:restore': { args: z.tuple([PcbProjectId, z.string().max(40)]), result: OrFailure(z.object({ ok: z.literal(true) })) },
  /** The board's size, layers, smallest track and hole, pads, vias and holes, measured by the PCB engine. */
  'pcb:board-info': { args: z.tuple([PcbProjectId]), result: OrFailure(BoardInfoSchema) },
  /** The board's design rules (minimums and the Default net class) from the project file. */
  'pcb:rules': { args: z.tuple([PcbProjectId]), result: OrFailure(DesignRulesSchema) },
  'pcb:set-rules': { args: z.tuple([PcbProjectId, DesignRulesSchema]), result: OrFailure(z.object({ ok: z.literal(true) })) },
  /** Whether the autorouter (Freerouting, Java and the PCB engine's Python) can run here. */
  'pcb:autorouter': { args: z.tuple([z.boolean()]), result: AutorouterStatusSchema },
  'pcb:autoroute-nets': { args: z.tuple([PcbProjectId]), result: OrFailure(AutorouteNetsSchema) },
  /** Route a copy of the board; the result waits (by token) for the user to apply or discard it. */
  'pcb:autoroute': { args: z.tuple([PcbProjectId, AutorouteOptionsSchema]), result: OrFailure(AutorouteResultSchema) },
  'pcb:autoroute-apply': { args: z.tuple([z.string().regex(/^[0-9a-f]{16}$/)]), result: OrFailure(z.object({ ok: z.literal(true) })) },
  'pcb:autoroute-discard': { args: z.tuple([z.string().regex(/^[0-9a-f]{16}$/)]), result: z.boolean() },
  /** The manufacturing wizard: checks, files, the package and its readiness report. */
  'pcb:manufacturing': { args: z.tuple([PcbProjectId, ManufacturingCapabilitiesSchema.nullable()]), result: OrFailure(ReadinessReportSchema) },
  /** The manufacturing package the wizard made, to attach to an order. */
  'pcb:package': { args: z.tuple([PcbProjectId]), result: OrFailure(z.object({ name: z.string(), bytes: Bytes, ready: z.boolean() })) },
} as const;

/** Main → renderer push events. */
export const eventContract = {
  'toolchain:log': z.object({ line: z.string(), stream: z.enum(['stdout', 'stderr', 'info']) }),
  'toolchain:progress': z.object({ phase: BuildPhaseSchema, percent: z.number().min(0).max(100).optional() }),
  'serial:ports': z.array(PortInfoSchema),
  'serial:data': z.object({ data: z.string() }),
  'serial:state': SerialStateSchema,
  'live:state': LiveStateSchema,
  'live:safety': SafetyEventSchema,
  'drone:state': DroneLinkStateSchema,
  /** H.264 from the Tello's camera, as it arrives (Annex B, in UDP-sized pieces). */
  'drone:video': z.object({ data: z.custom<Uint8Array>((v) => v instanceof Uint8Array, 'expected bytes') }),
  /** A picture (JPEG) from the linked phone's camera. */
  'camlink:frame': z.object({ data: z.custom<Uint8Array>((v) => v instanceof Uint8Array, 'expected bytes') }),
  /** A phone's browser offers live video (WebRTC): answer with "camlink:answer". */
  'camlink:offer': z.object({ id: z.number(), sdp: z.string() }),
  /** The phone link's state: whether pictures are arriving, or why not. */
  'camlink:state': z.object({ receiving: z.boolean(), message: z.string() }),
  /** The OS asked us to open a .tsp (double-click, "Open with"). The path is already granted. */
  'project:open-request': z.object({ path: z.string() }),
  /** The window is closing with unsaved changes; the renderer asks the learner what to do. */
  'app:close-requested': z.object({}),
  'window:state': z.object({ maximized: z.boolean() }),
  /** A PCB project's KiCad files changed on disk (saved in KiCad). */
  'pcb:changed': z.object({ id: z.string(), file: z.string() }),
  /** A KiCad editor the app opened started or closed. */
  'pcb:editor': z.object({ id: z.string(), editor: PcbEditorSchema, running: z.boolean() }),
  /** Progress lines from kicad-cli. */
  'pcb:log': z.object({ line: z.string() }),
  /** The PCB engine's setup moved on. */
  'pcb:engine-setup': EngineSetupStateSchema,
} as const;

export type Channel = keyof typeof ipcContract;
export type ArgsOf<C extends Channel> = z.infer<(typeof ipcContract)[C]['args']>;
export type ResultOf<C extends Channel> = z.infer<(typeof ipcContract)[C]['result']>;
export type Handler<C extends Channel> = (...args: ArgsOf<C>) => ResultOf<C> | Promise<ResultOf<C>>;
export type HandlerMap = { [C in Channel]: Handler<C> };

export type EventChannel = keyof typeof eventContract;
export type EventPayload<E extends EventChannel> = z.infer<(typeof eventContract)[E]>;

export const channels = Object.keys(ipcContract) as Channel[];
export const eventChannels = Object.keys(eventContract) as EventChannel[];

export class IpcValidationError extends Error {
  constructor(
    readonly channel: string,
    readonly direction: 'args' | 'result' | 'event',
    readonly issues: string,
  ) {
    super(`IPC ${direction} validation failed on "${channel}": ${issues}`);
    this.name = 'IpcValidationError';
  }
}

/** Validate args, run handler, validate result. Used by the main-process router. */
export async function dispatch<C extends Channel>(channel: C, handler: Handler<C>, rawArgs: unknown[]): Promise<ResultOf<C>> {
  const spec = ipcContract[channel];
  const parsedArgs = spec.args.safeParse(rawArgs);
  if (!parsedArgs.success) throw new IpcValidationError(channel, 'args', z.prettifyError(parsedArgs.error));
  const result = await handler(...(parsedArgs.data as ArgsOf<C>));
  const parsedResult = spec.result.safeParse(result);
  if (!parsedResult.success) throw new IpcValidationError(channel, 'result', z.prettifyError(parsedResult.error));
  return parsedResult.data as ResultOf<C>;
}

/** Validate an outgoing event payload. */
export function validateEvent<E extends EventChannel>(channel: E, payload: unknown): EventPayload<E> {
  const parsed = eventContract[channel].safeParse(payload);
  if (!parsed.success) throw new IpcValidationError(channel, 'event', z.prettifyError(parsed.error));
  return parsed.data as EventPayload<E>;
}

type Listener<E extends EventChannel> = (payload: EventPayload<E>) => void;
export type Unsubscribe = () => void;

/** The API the preload exposes on `window.studio`. */
/** A project kept inside the app (Android, browser). */
export interface StoredProject {
  path: string;
  id: string;
  name: string;
  modifiedAt: string;
  /** Bytes of the project file, and of its saved history. */
  bytes: number;
  historyBytes: number;
  versions: number;
}

export interface StudioBridge {
  app: {
    version(): Promise<string>;
    info(): Promise<AppInfo>;
  };
  toolchain: {
    status(fqbn?: string): Promise<ToolchainStatus>;
    compile(req: CompileRequest): Promise<BuildResult>;
    firmware(projectId: string): Promise<string | null>;
    upload(req: UploadRequest): Promise<BuildResult>;
    cancel(): Promise<boolean>;
    installPlatform(fqbn: string): Promise<BuildResult>;
    uploadMicroPython(req: { port: string; code: string }): Promise<BuildResult>;
    onLog(cb: Listener<'toolchain:log'>): Unsubscribe;
    onProgress(cb: Listener<'toolchain:progress'>): Unsubscribe;
  };
  project: {
    openDialog(): Promise<OpenedProject | { error: string } | null>;
    open(path: string): Promise<OpenedProject | { error: string }>;
    save(path: string | null, project: Project, thumbnailArea: ThumbnailArea | null): Promise<{ path: string } | { error: string } | null>;
    autosave(project: Project): Promise<boolean>;
    recent(): Promise<RecentProject[]>;
    recoverable(): Promise<RecoverableProject[]>;
    recover(id: string): Promise<Project | { error: string }>;
    dismissRecovery(): Promise<boolean>;
    versions(id: string): Promise<ProjectVersion[]>;
    version(id: string, at: string): Promise<Project | { error: string }>;
    exportSketch(code: string, projectName: string, kind: 'ino' | 'py'): Promise<{ path: string } | { error: string } | null>;
    /** Print the report page to a PDF (9c). */
    exportReport(html: string, fileName: string): Promise<{ path: string } | { error: string } | null>;
    onOpenRequest(cb: Listener<'project:open-request'>): Unsubscribe;
    /**
     * The projects kept inside the app (the Android app and the browser, which have no files of their
     * own to manage). Absent on the desktop, where projects are files the learner keeps where they like.
     */
    stored?(): Promise<StoredProject[]>;
    /** Delete a project kept inside the app, with its saved history and any autosave of it. */
    remove?(path: string): Promise<{ ok: true } | { error: string }>;
  };
  window: {
    setDirty(dirty: boolean): Promise<boolean>;
    confirmClose(): Promise<boolean>;
    onCloseRequested(cb: Listener<'app:close-requested'>): Unsubscribe;
    minimize(): Promise<boolean>;
    toggleMaximize(): Promise<boolean>;
    close(): Promise<boolean>;
    onState(cb: Listener<'window:state'>): Unsubscribe;
  };
  live: {
    connect(port: string): Promise<LiveConnectResult>;
    disconnect(reset: boolean): Promise<boolean>;
    io(op: LiveOp): Promise<{ value: number | null } | { error: string }>;
    installFirmware(req: { port: string; fqbn: string }): Promise<BuildResult>;
    heartbeat(): Promise<boolean>;
    emergencyStop(): Promise<boolean>;
    resetEmergencyStop(): Promise<boolean>;
    setSafety(s: { boardId: string; motorSpeedLimit: number }): Promise<boolean>;
    onState(cb: Listener<'live:state'>): Unsubscribe;
    onSafety(cb: Listener<'live:safety'>): Unsubscribe;
  };
  drone: {
    connect(): Promise<{ ok: boolean; message: string }>;
    disconnect(): Promise<boolean>;
    command(c: DroneCommand): Promise<{ ok: true } | { error: string }>;
    landNow(): Promise<boolean>;
    emergency(): Promise<boolean>;
    heartbeat(): Promise<boolean>;
    setLimits(l: { maxHeight: number; fenceRadius: number }): Promise<boolean>;
    onState(cb: Listener<'drone:state'>): Unsubscribe;
    videoStart(): Promise<{ ok: boolean; message: string }>;
    videoStop(): Promise<boolean>;
    onVideo(cb: Listener<'drone:video'>): Unsubscribe;
  };
  camlink: {
    start(): Promise<{ port: number; securePort: number | null; fingerprint: string | null; code: string; addresses: string[] } | { error: string }>;
    answer(id: number, sdp: string | null): Promise<boolean>;
    onOffer(cb: Listener<'camlink:offer'>): Unsubscribe;
    relay(url: string, code: string): Promise<{ ok: boolean; message: string }>;
    stop(): Promise<boolean>;
    onFrame(cb: Listener<'camlink:frame'>): Unsubscribe;
    onState(cb: Listener<'camlink:state'>): Unsubscribe;
  };
  library: {
    /** One request to the shared parts library at `base` (its answer's status and JSON text; status 0: it could not be reached). */
    request(base: string, method: 'GET' | 'POST' | 'DELETE', path: string, body: string | null, token: string | null): Promise<{ status: number; body: string }>;
  };
  online: {
    /**
     * One request to the Tariro server at `base` for Tariro Online. `wantBytes` returns the answer
     * as bytes (a project file) instead of text. Status 0: the server could not be reached.
     */
    request(base: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body: string | Uint8Array | null, token: string | null, wantBytes: boolean): Promise<{ status: number; body: string | null; bytes: Uint8Array | null }>;
  };
  media: {
    /** A photo or video the learner made (drone camera, phone camera), saved where they choose. */
    save(fileName: string, bytes: Uint8Array): Promise<{ path: string } | { error: string } | null>;
  };
  pcb: {
    status(refresh: boolean): Promise<KicadStatus>;
    engineSetupState(): Promise<EngineSetupState>;
    engineSetup(opts: { models: boolean }): Promise<EngineSetupState>;
    engineSetupCancel(): Promise<EngineSetupState>;
    engineInstallFlatpak(): Promise<EngineSetupState>;
    list(): Promise<{ root: string; folders: string[]; projects: PcbProjectInfo[] }>;
    recent(): Promise<PcbProjectInfo[]>;
    create(req: { name: string; folder: string; template: PcbTemplate }): Promise<{ project: PcbProjectInfo; generated: string[] } | { error: string }>;
    createFromDesign(design: CircuitDesign, folder: string): Promise<{ project: PcbProjectInfo; generated: string[] } | { error: string }>;
    createFolder(name: string): Promise<{ folder: string } | { error: string }>;
    move(id: string, folder: string): Promise<PcbProjectInfo | { error: string }>;
    trash(id: string): Promise<{ ok: true } | { error: string }>;
    import(folder: string): Promise<PcbProjectInfo | { error: string } | null>;
    importBoard(folder: string): Promise<{ project: PcbProjectInfo; notes: string[] } | { error: string } | null>;
    openDialog(): Promise<PcbProjectInfo | { error: string } | null>;
    open(id: string): Promise<PcbProjectInfo | { error: string }>;
    files(id: string): Promise<PcbFile[] | { error: string }>;
    openEditor(id: string, editor: PcbEditor): Promise<{ ok: boolean; message: string }>;
    preview(id: string, kind: 'schematic' | 'board-front' | 'board-back'): Promise<{ svgs: string[] } | { error: string }>;
    /** No `glb` where there is no engine: the board and its parts are then built in the page. */
    model3d(id: string): Promise<{ glb?: Uint8Array; layers: Record<string, string>; board: string } | { error: string }>;
    render(id: string, side: 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right'): Promise<{ png: Uint8Array } | { error: string }>;
    check(id: string, kind: 'erc' | 'drc'): Promise<CheckReport | { error: string }>;
    netlist(id: string): Promise<{ netlist: Netlist; review: ReviewFinding[] } | { error: string }>;
    exportFiles(id: string, kind: PcbExportKind): Promise<{ dir: string; files: string[]; warnings: string[] } | { error: string } | null>;
    reveal(id: string, what: 'project' | 'fabrication'): Promise<boolean>;
    libSearch(kind: 'symbol' | 'footprint', library: string, query: string): Promise<{ libraries: string[]; entries: LibraryEntry[]; truncated: boolean } | { error: string }>;
    libPreview(kind: 'symbol' | 'footprint', library: string, name: string): Promise<{ svg: string } | { error: string }>;
    schematicRead(id: string, file: string): Promise<{ file: string; text: string; project: string } | { error: string }>;
    schematicWrite(id: string, file: string, text: string): Promise<{ ok: true } | { error: string }>;
    libSymbol(library: string, name: string): Promise<{ text: string } | { error: string }>;
    starterPart(id: string, partId: string): Promise<{ libId: string; symbol: string; footprint: string; generated: boolean } | { error: string }>;
    boardRead(id: string): Promise<{ text: string; file: string; project: string } | { error: string }>;
    boardWrite(id: string, text: string): Promise<{ ok: true } | { error: string }>;
    libFootprint(id: string, libId: string): Promise<{ text: string } | { error: string }>;
    fillZones(id: string, text: string): Promise<{ text: string } | { error: string }>;
    snapshots(id: string): Promise<PcbSnapshot[]>;
    restore(id: string, at: string): Promise<{ ok: true } | { error: string }>;
    boardInfo(id: string): Promise<BoardInfo | { error: string }>;
    rules(id: string): Promise<DesignRules | { error: string }>;
    setRules(id: string, rules: DesignRules): Promise<{ ok: true } | { error: string }>;
    autorouter(refresh: boolean): Promise<AutorouterStatus>;
    autorouteNets(id: string): Promise<{ nets: Array<{ name: string; pads: number; pour: boolean; routed: boolean }> } | { error: string }>;
    autoroute(id: string, options: AutorouteOptions): Promise<AutorouteResult | { error: string }>;
    autorouteApply(token: string): Promise<{ ok: true } | { error: string }>;
    autorouteDiscard(token: string): Promise<boolean>;
    manufacturing(id: string, capabilities: ManufacturingCapabilities | null): Promise<ReadinessReport | { error: string }>;
    packageFile(id: string): Promise<{ name: string; bytes: Uint8Array; ready: boolean } | { error: string }>;
    onChanged(cb: Listener<'pcb:changed'>): Unsubscribe;
    onEditor(cb: Listener<'pcb:editor'>): Unsubscribe;
    onLog(cb: Listener<'pcb:log'>): Unsubscribe;
    onEngineSetup(cb: Listener<'pcb:engine-setup'>): Unsubscribe;
  };
  serial: {
    list(): Promise<PortInfo[]>;
    open(path: string, baud: number): Promise<SerialState>;
    close(): Promise<SerialState>;
    write(data: string): Promise<boolean>;
    onPorts(cb: Listener<'serial:ports'>): Unsubscribe;
    onData(cb: Listener<'serial:data'>): Unsubscribe;
    onState(cb: Listener<'serial:state'>): Unsubscribe;
  };
}
