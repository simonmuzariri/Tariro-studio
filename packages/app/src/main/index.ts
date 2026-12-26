import { app, BrowserWindow, dialog, Menu, session, shell } from 'electron';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { BOARDS, fileNameFor, PRODUCT, symbolDefText, tariroFirmata, validateEvent, type EventChannel, type EventPayload, type HandlerMap } from '@tariro-studio/core';
import { registerIpc } from './ipc-router.js';
import { APP_ORIGIN, registerAppSchemePrivileges, serveRendererFrom } from './app-protocol.js';
import { ToolchainService } from './services/toolchain.js';
import { SerialService } from './services/serial.js';
import { mockBackend, realBackend } from './services/backends.js';
import { findArduinoCli, prepareArduinoHome } from './services/cli-path.js';
import { ProjectService } from './services/projects.js';
import { MicroPythonService } from './services/micropython.js';
import { LiveService } from './services/live.js';
import { REAL_TELLO, TelloService } from './services/tello.js';
import { CamLink } from './services/camlink.js';
import { FakeTello } from './services/fake-tello.js';
import { KicadService } from './services/kicad.js';
import { EngineSetup } from './services/engine-setup.js';
import { PcbError, PcbProjectService } from './services/pcb-projects.js';
import { PcbStudio } from './services/pcb-studio.js';

const devServerUrl = !app.isPackaged ? process.env['ELECTRON_RENDERER_URL'] : undefined;

// The phone-camera link's live video (WebRTC) on a local network: offer the phone this computer's
// real addresses, not hidden ".local" names that phones often cannot look up.
app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns');

// Development/test only: expose CDP so REA can inspect the UI (never in packaged builds).
const debugPort = process.env['TARIRO_STUDIO_REMOTE_DEBUG_PORT'];
if (!app.isPackaged && debugPort && /^\d{2,5}$/.test(debugPort)) {
  app.commandLine.appendSwitch('remote-debugging-port', debugPort);
}

// Tests only: a built-in fake camera instead of a real one (never in packaged builds).
if (!app.isPackaged && process.env['TARIRO_FAKE_CAMERA'] === '1') {
  app.commandLine.appendSwitch('use-fake-device-for-media-stream');
  // A test can show the fake camera a picture of its own (a .y4m video file).
  const file = process.env['TARIRO_FAKE_CAMERA_FILE'];
  if (file) app.commandLine.appendSwitch('use-file-for-fake-video-capture', file);
}

app.setName(PRODUCT.name);
registerAppSchemePrivileges();

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

const isTrustedSender = (url: string): boolean =>
  url.startsWith(`${APP_ORIGIN}/`) || (devServerUrl !== undefined && url.startsWith(devServerUrl));

/** Validate and push an event to every window. */
function emit<E extends EventChannel>(channel: E, payload: EventPayload<E>): void {
  const valid = validateEvent(channel, payload);
  for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send(channel, valid);
}

// Resources: packaged → process.resourcesPath; development → <repo>/resources.
const resourcesDir = app.isPackaged ? process.resourcesPath : join(import.meta.dirname, '../../../../resources');
// Development/test only: '1' = a port that echoes, 'firmata' = a simulated live-mode board.
const mockSerial = app.isPackaged ? undefined : process.env['TARIRO_SERIAL_MOCK'];

const portBackend =
  mockSerial === 'firmata'
    ? mockBackend('firmata', (line) => emit('toolchain:log', { line: `[simulated board] ${line}`, stream: 'info' }))
    : mockSerial === '1'
      ? mockBackend('echo')
      : realBackend;
const serial = new SerialService(portBackend, {
  ports: (e) => emit('serial:ports', e),
  data: (e) => emit('serial:data', e),
  state: (e) => emit('serial:state', e),
});

const micropython = new MicroPythonService(portBackend, {
  log: (e) => emit('toolchain:log', e),
  progress: (e) => emit('toolchain:progress', e),
});

const live = new LiveService(portBackend, { state: (e) => emit('live:state', e), safety: (e) => emit('live:safety', e) });
// The safety watchdog: if the app stops sending heartbeats while a board is driven, switch it off.
setInterval(() => void live.checkWatchdog(), 250).unref();
// Drone Studio's link to a real Tello. Development/test only: TARIRO_FAKE_TELLO=1 flies a pretend
// Tello on this computer (the simulator behind the real protocol) instead.
const fakeTello = !app.isPackaged && process.env['TARIRO_FAKE_TELLO'] === '1' ? new FakeTello(18889, 18890) : undefined;
const fakeTelloReady = fakeTello?.start();
const tello = new TelloService(
  fakeTello ? { host: '127.0.0.1', port: 18889, statePort: 18890, videoPort: 18891 } : REAL_TELLO,
  (s) => emit('drone:state', s),
  (data) => emit('drone:video', { data }),
);
// The phone-camera link (Wi-Fi/hotspot, or a relay on the internet). Tests may move it off the usual port.
const camlink = new CamLink(
  { frame: (data) => emit('camlink:frame', { data }), state: (s) => emit('camlink:state', s), offer: (o) => emit('camlink:offer', o) },
  !app.isPackaged && process.env['TARIRO_CAMLINK_PORT'] ? Number(process.env['TARIRO_CAMLINK_PORT']) : undefined,
);
// If the app stops sending heartbeats while the drone flies, land it.
setInterval(() => tello.checkWatchdog(), 250).unref();

/** Reopens the Serial Monitor that live mode took the port from. */
let reopenMonitor: (() => Promise<void>) | undefined;

/**
 * Resolves once the bundled toolchain is in place (a first start copies it into the user's data
 * folder, which takes a few seconds). Everything that needs arduino-cli awaits this.
 */
let toolchainReady: Promise<ToolchainService>;
async function createToolchain(): Promise<ToolchainService> {
  let configFile: string | undefined;
  try {
    // Development uses the machine's own arduino-cli setup unless TARIRO_USE_BUNDLE=1 asks for the bundle.
    const useBundle = app.isPackaged || process.env['TARIRO_USE_BUNDLE'] === '1';
    configFile = await prepareArduinoHome(resourcesDir, app.getPath('userData'), (line) => emit('toolchain:log', { line, stream: 'info' }), useBundle);
  } catch (err) {
    emit('toolchain:log', { line: `The bundled Arduino toolchain could not be prepared: ${(err as Error).message}`, stream: 'stderr' });
  }
  return new ToolchainService({
    cliPath: findArduinoCli(resourcesDir),
    ...(configFile ? { configFile } : {}),
    workDir: join(app.getPath('userData'), 'build'),
    events: {
      log: (e) => emit('toolchain:log', e),
      progress: (e) => emit('toolchain:progress', e),
    },
    releasePort: async (port) => {
      // An upload ends live mode on that port.
      if (live.connectedPort === port) await live.disconnect(false);
      return serial.releaseForUpload(port);
    },
  });
}

let projects: ProjectService;
/** The PCB Designer: KiCad found on this computer, and the PCB projects it works on. */
const kicad = new KicadService({ editor: (e) => emit('pcb:editor', e) });
let engineSetup: EngineSetup;
let pcb: PcbProjectService;
let pcbStudio: PcbStudio;
/** Errors from the PCB Designer as results the renderer shows; unexpected ones are logged too. */
async function pcbTry<T>(f: () => T | Promise<T>): Promise<T | { error: string }> {
  try {
    return await f();
  } catch (err) {
    if (!(err instanceof PcbError)) console.error('[pcb]', err);
    return failure(err);
  }
}
const KICAD_PRO_FILTER = [{ name: 'PCB project', extensions: ['kicad_pro'] }];
/** Unsaved changes in the renderer (it tells us); the window asks before closing. */
let dirty = false;
let allowClose = false;

const TSP_FILTER = [{ name: 'Tariro Studio project', extensions: ['tsp'] }];
const failure = (err: unknown) => ({ error: err instanceof Error ? err.message : String(err) });
/** Windows the app's page opened for itself (the 3D board): drawn by that page, never the app's main one. */
const sideWindows = new Set<BrowserWindow>();
const mainWindows = () => BrowserWindow.getAllWindows().filter((w) => !sideWindows.has(w));
const focusedWindow = () => mainWindows().find((w) => w.isFocused()) ?? mainWindows()[0];

/** .tsp paths handed to us by the OS ("Open with", double-click, second instance). */
const tspArgs = (argv: string[]) => argv.filter((a) => a.toLowerCase().endsWith('.tsp') && existsSync(a));
const pendingOpen: string[] = app.isPackaged ? tspArgs(process.argv.slice(1)) : [];
function requestOpen(path: string) {
  emit('project:open-request', { path: projects.grant(path) });
}

/** Screenshot of the block workspace, scaled to at most 480 px wide, for the project thumbnail. */
async function captureThumbnail(area: { x: number; y: number; width: number; height: number }): Promise<Uint8Array | undefined> {
  try {
    const image = await focusedWindow()?.webContents.capturePage(area);
    if (!image || image.isEmpty()) return undefined;
    const scaled = image.getSize().width > 480 ? image.resize({ width: 480, quality: 'good' }) : image;
    return new Uint8Array(scaled.toPNG());
  } catch {
    return undefined; // a missing thumbnail never blocks saving
  }
}

/** The Tariro Online server last confirmed by /api/health, kept so its live-class socket is allowed (app-protocol.ts). */
const onlineOriginFile = () => join(app.getPath('userData'), 'online-server.json');
function onlineOrigin(): string | null {
  try {
    const o = (JSON.parse(readFileSync(onlineOriginFile(), 'utf8')) as { origin?: unknown }).origin;
    return typeof o === 'string' && /^https?:\/\/[^\s/]+$/.test(o) ? o : null;
  } catch {
    return null;
  }
}
function rememberOnlineOrigin(origin: string): void {
  if (origin === onlineOrigin()) return;
  try {
    writeFileSync(onlineOriginFile(), JSON.stringify({ origin }));
  } catch {
    // Only the live-class socket depends on it; everything else still works.
  }
}

const handlers: HandlerMap = {
  'project:open-dialog': async () => {
    const win = focusedWindow();
    const opts = { title: 'Open project', filters: TSP_FILTER, properties: ['openFile' as const] };
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    const file = r.filePaths[0];
    if (r.canceled || !file) return null;
    try {
      return projects.open(projects.grant(file));
    } catch (err) {
      return failure(err);
    }
  },
  'project:open': (path) => {
    try {
      return projects.open(path);
    } catch (err) {
      return failure(err);
    }
  },
  'project:save': async (path, project, area) => {
    const thumbnail = area ? await captureThumbnail(area) : undefined;
    let target = path;
    if (!target) {
      const win = focusedWindow();
      const opts = { title: 'Save project', defaultPath: join(app.getPath('documents'), fileNameFor(project.name, '.tsp')), filters: TSP_FILTER };
      const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
      if (r.canceled || !r.filePath) return null;
      target = projects.grant(r.filePath.toLowerCase().endsWith('.tsp') ? r.filePath : `${r.filePath}.tsp`);
    }
    try {
      return { path: projects.save(target, project, thumbnail) };
    } catch (err) {
      return failure(err);
    }
  },
  'project:autosave': (project) => {
    projects.autosave(project);
    return true;
  },
  'project:recent': () => projects.recent(),
  'project:recoverable': () => projects.listRecoverable(),
  'project:recover': (id) => {
    try {
      return projects.recover(id);
    } catch (err) {
      return failure(err);
    }
  },
  'project:versions': (id) => {
    try {
      return projects.versions(id);
    } catch {
      return [];
    }
  },
  'project:version': (id, at) => {
    try {
      return projects.version(id, at);
    } catch (err) {
      return failure(err);
    }
  },
  'project:dismiss-recovery': () => {
    projects.dismissRecovery();
    return true;
  },
  'project:export-sketch': async (code, name, kind) => {
    const win = focusedWindow();
    const opts =
      kind === 'py'
        ? { title: 'Export MicroPython program', defaultPath: join(app.getPath('documents'), fileNameFor(name, '.py')), filters: [{ name: 'Python', extensions: ['py'] }] }
        : { title: 'Export Arduino sketch', defaultPath: join(app.getPath('documents'), fileNameFor(name, '.ino')), filters: [{ name: 'Arduino sketch', extensions: ['ino'] }] };
    const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
    if (r.canceled || !r.filePath) return null;
    try {
      return { path: projects.writeText(projects.grant(r.filePath), code) };
    } catch (err) {
      return failure(err);
    }
  },
  'report:export-pdf': async (html, name) => {
    const win = focusedWindow();
    const opts = { title: 'Save the report as PDF', defaultPath: join(app.getPath('documents'), fileNameFor(name, '.pdf')), filters: [{ name: 'PDF', extensions: ['pdf'] }] };
    const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
    if (r.canceled || !r.filePath) return null;
    // A hidden window with scripts off and no way out: it only lays out the page the app wrote.
    const printer = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true } });
    printer.webContents.on('will-navigate', (e) => e.preventDefault());
    printer.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    try {
      await printer.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      const pdf = await printer.webContents.printToPDF({ pageSize: 'A4', printBackground: true, margins: { top: 0.5, bottom: 0.5, left: 0.5, right: 0.5 } });
      return { path: projects.writeBytes(r.filePath, pdf) };
    } catch (err) {
      return failure(err);
    } finally {
      printer.destroy();
    }
  },
  'window:minimize': () => {
    focusedWindow()?.minimize();
    return true;
  },
  'window:toggle-maximize': () => {
    const win = focusedWindow();
    if (!win) return false;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
    return win.isMaximized();
  },
  'window:close': () => {
    // Goes through the normal 'close' event, so unsaved changes are still asked about.
    focusedWindow()?.close();
    return true;
  },
  'app:set-dirty': (value) => {
    dirty = value;
    return true;
  },
  'app:confirm-close': () => {
    allowClose = true;
    focusedWindow()?.close();
    return true;
  },
  'toolchain:status': async (fqbn) => (await toolchainReady).status(fqbn),
  'toolchain:compile': async (req) => (await toolchainReady).compile(req),
  'toolchain:firmware': async (projectId) => (await toolchainReady).firmware(projectId),
  'toolchain:upload': async (req) => (await toolchainReady).upload(req),
  'toolchain:install-platform': async (fqbn) => (await toolchainReady).installPlatform(fqbn),
  'toolchain:cancel': async () => (await toolchainReady).cancel(),
  'micropython:upload': async ({ port, code }) => {
    // The Serial Monitor shares the port: free it for the upload, then reconnect.
    const reopen = await serial.releaseForUpload(port);
    try {
      return await micropython.upload(port, code);
    } finally {
      await reopen();
    }
  },
  'live:connect': async (port) => {
    reopenMonitor = await serial.releaseForUpload(port);
    const r = await live.connect(port);
    if (!r.ok) {
      await reopenMonitor();
      reopenMonitor = undefined;
    }
    return r;
  },
  'live:disconnect': async (reset) => {
    const was = await live.disconnect(reset);
    await reopenMonitor?.();
    reopenMonitor = undefined;
    return was;
  },
  'live:io': (op) => live.io(op),
  'drone:connect': async () => {
    await fakeTelloReady;
    return tello.connect();
  },
  'drone:disconnect': () => tello.disconnect(),
  'drone:command': (c) => tello.command(c),
  'drone:land-now': () => tello.landNow(),
  'drone:emergency': () => tello.emergency(),
  'drone:heartbeat': () => {
    tello.heartbeat();
    return true;
  },
  'drone:video-start': () => tello.startVideo(),
  'drone:video-stop': () => tello.stopVideo(),
  'camlink:start': () => camlink.start(),
  'camlink:relay': (url, code) => camlink.relay(url, code),
  'camlink:stop': () => camlink.stop(),
  'camlink:answer': (id, sdp) => camlink.answer(id, sdp),
  'library:request': async (base, method, path, body, token) => {
    // To the library the learner chose; no cookies, nothing else of the app's goes with it.
    const url = new URL(path, base.endsWith('/') ? base : `${base}/`);
    if (!/^https?:$/.test(url.protocol) || !url.pathname.startsWith('/api/')) return { status: 400, body: JSON.stringify({ error: 'Not a library address.' }) };
    try {
      const r = await fetch(url, {
        method,
        headers: { Accept: 'application/json', ...(body !== null ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        ...(body !== null ? { body } : {}),
        redirect: 'error',
        signal: AbortSignal.timeout(20_000),
      });
      const text = await r.text();
      return { status: r.status, body: text.length > 12 * 1024 * 1024 ? JSON.stringify({ error: 'The answer was too big.' }) : text };
    } catch (e) {
      return { status: 0, body: JSON.stringify({ error: `The library could not be reached (${e instanceof Error ? e.message : String(e)}).` }) };
    }
  },
  'online:request': async (base, method, path, body, token, wantBytes) => {
    // To the Tariro server the learner chose; no cookies, nothing else of the app's goes with it.
    const url = new URL(path, base.endsWith('/') ? base : `${base}/`);
    if (!/^https?:$/.test(url.protocol) || !url.pathname.startsWith('/api/')) return { status: 400, body: JSON.stringify({ error: 'Not a Tariro server address.' }), bytes: null };
    try {
      const raw = body instanceof Uint8Array;
      const r = await fetch(url, {
        method,
        headers: {
          Accept: wantBytes ? 'application/octet-stream' : 'application/json',
          ...(body !== null ? { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        ...(body !== null ? { body } : {}),
        redirect: 'error',
        signal: AbortSignal.timeout(60_000),
      });
      // A server that answers as Tariro Online is remembered, so its live-class socket is allowed next start.
      if (url.pathname === '/api/health' && r.ok) rememberOnlineOrigin(url.origin);
      if (wantBytes && r.ok) {
        const bytes = new Uint8Array(await r.arrayBuffer());
        return bytes.byteLength > 60 * 1024 * 1024 ? { status: 413, body: JSON.stringify({ error: 'The answer was too big.' }), bytes: null } : { status: r.status, body: null, bytes };
      }
      const text = await r.text();
      return { status: r.status, body: text.length > 12 * 1024 * 1024 ? JSON.stringify({ error: 'The answer was too big.' }) : text, bytes: null };
    } catch (e) {
      return { status: 0, body: JSON.stringify({ error: `Tariro Online could not be reached (${e instanceof Error ? e.message : String(e)}).` }), bytes: null };
    }
  },
  'media:save': async (fileName, bytes) => {
    const win = focusedWindow();
    const video = /\.(mp4|webm)$/i.test(fileName);
    const model = /\.(tariromodel|zip)$/i.test(fileName);
    // A part from the Part Creator, or its 3D model for other programs.
    const part = /\.(tpart|glb|gltf|obj)$/i.test(fileName);
    const ext = fileName.split('.').pop()!.toLowerCase();
    const opts = {
      title: part ? (ext === 'tpart' ? 'Save the part' : 'Export the 3D model') : model ? 'Save the model' : video ? 'Save the video' : 'Save the photo',
      defaultPath: join(app.getPath(model || part ? 'documents' : video ? 'videos' : 'pictures'), fileName.replace(/[\\/:*?"<>|]+/g, '-')),
      filters: [{ name: part ? (ext === 'tpart' ? 'Tariro part' : `3D model (${ext.toUpperCase()})`) : ext === 'zip' ? 'Dataset (zip)' : model ? 'Tariro model' : video ? 'Video' : 'Picture', extensions: [ext] }],
    };
    const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
    if (r.canceled || !r.filePath) return null;
    try {
      return { path: projects.writeBytes(r.filePath, bytes) };
    } catch (err) {
      return failure(err);
    }
  },
  'drone:limits': (limits) => {
    tello.setLimits(limits);
    return true;
  },
  'live:heartbeat': () => {
    live.heartbeat();
    return true;
  },
  'live:estop': async () => {
    await live.emergencyStop();
    await reopenMonitor?.();
    reopenMonitor = undefined;
    return true;
  },
  'live:estop-reset': () => {
    live.resetEmergencyStop();
    return true;
  },
  'live:safety': ({ boardId, motorSpeedLimit }) => {
    live.configureSafety(BOARDS.find((b) => b.id === boardId), { motorSpeedLimit });
    return true;
  },
  'live:install-firmware': async ({ port, fqbn }) => {
    await live.disconnect(false);
    return (await toolchainReady).uploadLibraryExample({
      fqbn,
      port,
      projectId: 'live-firmware',
      library: { name: 'Firmata', version: '2.5.9' },
      example: 'StandardFirmata',
      libraries: [{ name: 'Servo', version: '1.3.0' }],
      // The Tariro live firmware: StandardFirmata that can also time an ultrasonic echo and count encoder pulses.
      transform: tariroFirmata,
    });
  },
  'pcb:status': (refresh) => {
    const status = kicad.status(pcb.root, refresh);
    // Start reading the symbol libraries now, so the first library search is quick.
    void kicad.libraries()?.allSymbols();
    return status;
  },
  'pcb:engine-setup-state': () => engineSetup.status(),
  'pcb:engine-setup': ({ models }) => engineSetup.start(models),
  'pcb:engine-setup-cancel': () => engineSetup.cancel(),
  'pcb:engine-install-flatpak': () => engineSetup.installFlatpak(),
  'pcb:list': () => pcb.list(),
  'pcb:recent': () => pcb.recent(),
  'pcb:create': ({ name, folder, template }) => pcbTry(() => pcb.create(name, folder, template)),
  'pcb:create-from-design': (design, folder) => pcbTry(() => pcb.createFromDesign(design, folder)),
  'pcb:create-folder': (name) => pcbTry(() => ({ folder: pcb.createFolder(name) })),
  'pcb:move': (id, folder) => pcbTry(() => pcb.move(id, folder)),
  'pcb:trash': (id) =>
    pcbTry(async () => {
      const dir = pcb.folderForTrash(id);
      if (dir) await shell.trashItem(dir);
      return { ok: true as const };
    }),
  'pcb:import': async (folder) => {
    const win = focusedWindow();
    const opts = { title: 'Import a PCB project (it is copied into Tariro PCB)', filters: KICAD_PRO_FILTER, properties: ['openFile' as const] };
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    const file = r.filePaths[0];
    if (r.canceled || !file) return null;
    return pcbTry(() => pcb.importProject(file, folder));
  },
  'pcb:import-board': async (folder) => {
    const win = focusedWindow();
    const opts = {
      title: 'Bring in a board from another design tool',
      filters: [
        { name: 'Boards from other tools', extensions: ['PcbDoc', 'pcbdoc', 'brd', 'asc', 'cpa', 'pcb', 'txt', 'fab'] },
        { name: 'Altium (.PcbDoc)', extensions: ['PcbDoc', 'pcbdoc'] },
        { name: 'Eagle (.brd)', extensions: ['brd'] },
        { name: 'PADS ASCII (.asc)', extensions: ['asc'] },
        { name: 'CADSTAR (.cpa)', extensions: ['cpa'] },
        { name: 'P-CAD ASCII (.pcb)', extensions: ['pcb'] },
        { name: 'Fabmaster (.txt, .fab)', extensions: ['txt', 'fab'] },
      ],
      properties: ['openFile' as const],
    };
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    const file = r.filePaths[0];
    if (r.canceled || !file) return null;
    return pcbTry(() => pcb.importBoard(file, folder));
  },
  'pcb:open-dialog': async () => {
    const win = focusedWindow();
    const opts = { title: 'Open a PCB project', filters: KICAD_PRO_FILTER, properties: ['openFile' as const] };
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    const file = r.filePaths[0];
    if (r.canceled || !file) return null;
    return pcbTry(() => pcb.openExternal(file));
  },
  'pcb:open': (id) => pcbTry(() => pcb.open(id)),
  'pcb:files': (id) => pcbTry(() => pcb.files(id)),
  'pcb:open-editor': async (id, editor) => {
    const r = await pcbTry(() => pcb.resolve(id));
    if ('error' in r) return { ok: false, message: r.error };
    const file = editor === 'schematic' ? r.sch : editor === 'pcb' || editor === 'viewer3d' ? r.pcb : r.pro;
    if (!existsSync(file)) return { ok: false, message: editor === 'pcb' ? 'There is no board yet: open the schematic and use "Update PCB from Schematic" (F8) in the PCB editor.' : 'That file does not exist yet.' };
    return kicad.openEditor(id, editor, file);
  },
  'pcb:preview': (id, kind) => pcbTry(async () => ({ svgs: await pcb.preview(id, kind) })),
  'pcb:model3d': (id) => pcbTry(() => pcb.model3d(id)),
  'pcb:render': (id, side) => pcbTry(async () => ({ png: await pcb.render(id, side) })),
  'pcb:check': (id, kind) => pcbTry(() => pcb.check(id, kind)),
  'pcb:netlist': (id) => pcbTry(() => pcb.netlist(id)),
  'pcb:export': async (id, kind) => {
    if (kind !== 'project-zip') return pcbTry(() => pcb.exportFiles(id, kind));
    // The whole project, to open in KiCad anywhere: saved where the user chooses.
    const zip = await pcbTry(() => pcb.projectZip(id));
    if ('error' in zip) return zip;
    const win = focusedWindow();
    const opts = { title: 'Export the PCB project', defaultPath: join(app.getPath('documents'), zip.name), filters: [{ name: 'Zip archive', extensions: ['zip'] }] };
    const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
    if (r.canceled || !r.filePath) return null;
    return pcbTry(() => {
      const path = projects.writeBytes(r.filePath!, zip.bytes);
      return { dir: dirname(path), files: [path], warnings: [] };
    });
  },
  'pcb:reveal': async (id, what) => {
    const r = await pcbTry(() => (what === 'fabrication' ? pcb.fabricationDir(id) : pcb.resolve(id).pro));
    if (typeof r !== 'string') return false;
    if (what === 'fabrication') {
      if (!existsSync(r)) return false;
      return (await shell.openPath(r)) === '';
    }
    shell.showItemInFolder(r);
    return true;
  },
  'pcb:lib-search': (kind, library, query) =>
    pcbTry(async () => {
      const libs = kicad.libraries();
      return libs ? libs.search(kind, library, query) : { libraries: [], entries: [], truncated: false };
    }),
  'pcb:lib-preview': (kind, library, name) =>
    pcbTry(async () => {
      const libs = kicad.libraries();
      const source = kind === 'symbol' ? libs?.symbolFile(library) : libs?.footprintDir(library);
      if (!source) throw new PcbError('That library was not found.');
      if (!/^[^\\/]{1,200}$/.test(name) || name.includes('\0')) throw new PcbError('Not a part name.');
      const out = join(app.getPath('userData'), 'pcb', 'cache', 'library-preview');
      rmSync(out, { recursive: true, force: true });
      mkdirSync(out, { recursive: true });
      const res = await kicad.cli(kind === 'symbol' ? ['sym', 'export', 'svg', '--symbol', name, '--output', out, source] : ['fp', 'export', 'svg', '--footprint', name, '--output', out, source], { timeoutMs: 60_000 });
      const svg = readdirSync(out).find((f) => f.endsWith('.svg'));
      if (!svg) throw new PcbError(`It could not be drawn${res.stderr ? `: ${res.stderr.trim().split('\n').pop()}` : '.'}`);
      return { svg: readFileSync(join(out, svg), 'utf8') };
    }),
  'pcb:schematic-read': (id, file) => pcbTry(() => pcb.readSchematic(id, file)),
  'pcb:schematic-write': (id, file, text) => pcbTry(() => (pcb.writeSchematic(id, file, text), { ok: true as const })),
  'pcb:lib-symbol': (library, name) =>
    pcbTry(() => {
      const def = kicad.libraries()?.symbol(library, name);
      if (!def) throw new PcbError(`The symbol ${library}:${name} was not found in the component libraries.`);
      return { text: symbolDefText(def) };
    }),
  'pcb:starter-part': (id, partId) => pcbTry(() => pcb.starterPart(id, partId)),
  'pcb:board-read': (id) => pcbTry(() => pcb.readBoardText(id)),
  'pcb:board-write': (id, text) => pcbTry(() => (pcb.writeBoardText(id, text), { ok: true as const })),
  'pcb:lib-footprint': (id, libId) => pcbTry(() => pcb.libFootprint(id, libId)),
  'pcb:fill-zones': (id, text) => pcbTry(() => pcb.fillZones(id, text)),
  'pcb:snapshots': (id) => {
    try {
      return pcb.snapshots(id);
    } catch {
      return [];
    }
  },
  'pcb:board-info': (id) => pcbTry(() => pcbStudio.boardInfo(id)),
  'pcb:rules': (id) => pcbTry(() => pcbStudio.rules(id)),
  'pcb:set-rules': (id, rules) => pcbTry(() => (pcbStudio.setRules(id, rules), { ok: true as const })),
  'pcb:autorouter': (refresh) => pcbStudio.autorouterStatus(refresh),
  'pcb:autoroute-nets': (id) => pcbTry(() => pcbStudio.autorouteNets(id)),
  'pcb:autoroute': (id, options) => pcbTry(() => pcbStudio.autoroute(id, options)),
  'pcb:autoroute-apply': (token) => pcbTry(() => (pcbStudio.applyRoute(token), { ok: true as const })),
  'pcb:autoroute-discard': (token) => (pcbStudio.discardRoute(token), true),
  'pcb:manufacturing': (id, caps) => pcbTry(() => pcbStudio.manufacturing(id, caps, (s) => emit('pcb:log', { line: `step: ${s}` }))),
  'pcb:package': (id) => pcbTry(() => pcbStudio.packageBytes(id)),
  'pcb:restore': (id, at) =>
    pcbTry(() => {
      pcb.restore(id, at);
      return { ok: true as const };
    }),
  'serial:list': () => serial.refresh(),
  'serial:open': (path, baud) => serial.open(path, baud),
  'serial:close': () => serial.close(),
  'serial:write': (data) => serial.write(data),
  'app:version': () => app.getVersion(),
  'app:info': () => ({
    name: PRODUCT.name,
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    versions: {
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
    },
  }),
};

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    title: PRODUCT.name,
    width: 1366,
    height: 860,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    // The app draws its own title bar. macOS keeps its traffic lights; elsewhere the window has
    // no native frame and the title bar provides minimise / maximise / close.
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const } : { frame: false }),
    backgroundColor: '#000000',
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    },
  });

  win.once('ready-to-show', () => win.show());
  const sendState = () => emit('window:state', { maximized: win.isMaximized() });
  win.on('maximize', sendState);
  win.on('unmaximize', sendState);

  // Unsaved changes: let the renderer ask Save / Don't save / Cancel.
  win.on('close', (e) => {
    if (dirty && !allowClose) {
      e.preventDefault();
      emit('app:close-requested', {});
    }
  });

  // Deliver .tsp files the OS asked us to open once the UI can receive them.
  win.webContents.once('did-finish-load', () => {
    for (const p of pendingOpen.splice(0)) requestOpen(p);
  });

  // The UI never navigates away or opens windows; external links go to the OS browser.
  win.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedSender(url)) event.preventDefault();
  });
  // One window of its own: the 3D board, empty when it opens and filled by the page that opened it.
  win.webContents.on('did-create-window', (w) => {
    sideWindows.add(w);
    w.removeMenu();
    w.webContents.on('will-navigate', (e) => e.preventDefault());
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.on('closed', () => sideWindows.delete(w));
  });
  win.on('closed', () => {
    for (const w of [...sideWindows]) if (!w.isDestroyed()) w.destroy();
  });
  win.webContents.setWindowOpenHandler(({ url, frameName }) => {
    if ((url === '' || url === 'about:blank') && frameName === 'tariro-3d')
      return { action: 'allow', overrideBrowserWindowOptions: { title: '3D board', frame: true, titleBarStyle: 'default', minWidth: 320, minHeight: 260, backgroundColor: '#171b20', webPreferences: { preload: undefined, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, spellcheck: false } } };
    // https links; and the Tariro Online server the learner chose, which may be plain http on a school
    // network (its Google or GitHub sign-in starts there, and its terms and privacy policy are there).
    const online = onlineOrigin();
    if (url.startsWith('https://') || (online && (url.startsWith(`${online}/api/auth/`) || url === `${online}/terms` || url === `${online}/privacy`))) void shell.openExternal(url);
    return { action: 'deny' };
  });

  if (devServerUrl) void win.loadURL(devServerUrl);
  else void win.loadURL(`${APP_ORIGIN}/index.html`);
  return win;
}

app.on('open-file', (e, path) => {
  // macOS "Open with" / double-click.
  e.preventDefault();
  if (projects && mainWindows().length) requestOpen(path);
  else pendingOpen.push(path);
});

app.on('second-instance', (_e, argv) => {
  for (const p of tspArgs(argv)) requestOpen(p);
  const [win] = mainWindows();
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

app.whenReady().then(() => {
  // Only the camera and the microphone are ever allowed, and only for the app's own pages: the AI
  // tools ask the learner first (in the app) and then open them. Location, notifications, screen
  // capture and everything else stay denied.
  const cameraOrMic = (perm: string, url: string, mediaTypes?: readonly string[]) =>
    perm === 'media' && isTrustedSender(url) && (mediaTypes === undefined || (mediaTypes.length > 0 && mediaTypes.every((t) => t === 'video' || t === 'audio')));
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb, details) =>
    cb(cameraOrMic(perm, details.requestingUrl, 'mediaTypes' in details ? details.mediaTypes : undefined)),
  );
  session.defaultSession.setPermissionCheckHandler((_wc, perm, origin, details) => {
    const type = (details as { mediaType?: string }).mediaType;
    return perm === 'media' && (type === 'video' || type === 'audio') && isTrustedSender(`${origin.replace(/\/$/, '')}/`);
  });
  serveRendererFrom(join(import.meta.dirname, '../renderer'), onlineOrigin);
  toolchainReady = createToolchain();
  projects = new ProjectService(app.getPath('userData'));
  projects.startSession();
  // Development/test only: TARIRO_PCB_ROOT puts the PCB projects folder elsewhere (never in packaged builds).
  const pcbDocs = !app.isPackaged && process.env['TARIRO_PCB_ROOT'] ? process.env['TARIRO_PCB_ROOT'] : app.getPath('documents');
  pcb = new PcbProjectService(pcbDocs, app.getPath('userData'), kicad, {
    changed: (e) => emit('pcb:changed', e),
    log: (line) => emit('pcb:log', { line: line.slice(0, 2000) }),
  });
  pcbStudio = new PcbStudio(pcb, kicad, { resources: resourcesDir, userData: app.getPath('userData') }, (line) => emit('pcb:log', { line: line.slice(0, 2000) }));
  // The PCB engine sets itself up (Linux: from Flatpak; Windows: its own installer) and keeps itself up to date, so nobody has to install it separately. It
  // starts by itself in the installed app, a few seconds after opening; in development and tests only
  // with TARIRO_ENGINE_AUTOSETUP=1.
  engineSetup = new EngineSetup(app.getPath('userData'), (s) => emit('pcb:engine-setup', s), (refresh) => {
    const st = kicad.status(pcb.root, refresh);
    return { ready: st.found && !st.problem && !!st.libraries.symbols && !!st.libraries.footprints, models: !!st.libraries.models, version: st.version };
  }, undefined, undefined, undefined, app.getPath('desktop'));
  if (app.isPackaged || process.env['TARIRO_ENGINE_AUTOSETUP'] === '1') setTimeout(() => engineSetup.autoStart(), 5000);
  // The app has its own menus and shortcuts; Electron's default menu would also bind Ctrl+R to
  // "reload", which is our Verify. macOS keeps the system menu for copy/paste and quit.
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  registerIpc(handlers, isTrustedSender);
  serial.startWatching();
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('before-quit', () => {
  projects?.markCleanExit();
  serial.stopWatching();
  void toolchainReady?.then((t) => t.cancel());
  void serial.close();
  void live.disconnect(true);
  void tello.disconnect();
  camlink.stop();
  fakeTello?.stop();
  pcb?.close();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
