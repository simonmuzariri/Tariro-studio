import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { ArgsOf, Channel, EventChannel, EventPayload, ResultOf, StudioBridge } from '@tariro-studio/core';

// Type-only imports from core: this file must bundle to a single CJS file that requires
// nothing but 'electron' (sandboxed preload). Validation happens in main.
const invoke = <C extends Channel>(channel: C, ...args: ArgsOf<C>): Promise<ResultOf<C>> =>
  ipcRenderer.invoke(channel, ...args) as Promise<ResultOf<C>>;

/** Subscribe to one main → renderer event; the Electron event object never reaches the page. */
const on =
  <E extends EventChannel>(channel: E) =>
  (cb: (payload: EventPayload<E>) => void) => {
    const listener = (_e: IpcRendererEvent, payload: EventPayload<E>) => cb(payload);
    ipcRenderer.on(channel, listener);
    return () => {
      ipcRenderer.removeListener(channel, listener);
    };
  };

const api: StudioBridge = {
  app: {
    version: () => invoke('app:version'),
    info: () => invoke('app:info'),
  },
  toolchain: {
    status: (fqbn) => invoke('toolchain:status', fqbn),
    compile: (req) => invoke('toolchain:compile', req),
    firmware: (projectId) => invoke('toolchain:firmware', projectId),
    upload: (req) => invoke('toolchain:upload', req),
    cancel: () => invoke('toolchain:cancel'),
    installPlatform: (fqbn) => invoke('toolchain:install-platform', fqbn),
    uploadMicroPython: (req) => invoke('micropython:upload', req),
    onLog: on('toolchain:log'),
    onProgress: on('toolchain:progress'),
  },
  project: {
    openDialog: () => invoke('project:open-dialog'),
    open: (path) => invoke('project:open', path),
    save: (path, project, area) => invoke('project:save', path, project, area),
    autosave: (project) => invoke('project:autosave', project),
    recent: () => invoke('project:recent'),
    recoverable: () => invoke('project:recoverable'),
    recover: (id) => invoke('project:recover', id),
    dismissRecovery: () => invoke('project:dismiss-recovery'),
    exportSketch: (code, name, kind) => invoke('project:export-sketch', code, name, kind),
    exportReport: (html, name) => invoke('report:export-pdf', html, name),
    versions: (id) => invoke('project:versions', id),
    version: (id, at) => invoke('project:version', id, at),
    onOpenRequest: on('project:open-request'),
  },
  window: {
    setDirty: (dirty) => invoke('app:set-dirty', dirty),
    confirmClose: () => invoke('app:confirm-close'),
    onCloseRequested: on('app:close-requested'),
    minimize: () => invoke('window:minimize'),
    toggleMaximize: () => invoke('window:toggle-maximize'),
    close: () => invoke('window:close'),
    onState: on('window:state'),
  },
  live: {
    connect: (port) => invoke('live:connect', port),
    disconnect: (reset) => invoke('live:disconnect', reset),
    io: (op) => invoke('live:io', op),
    installFirmware: (req) => invoke('live:install-firmware', req),
    heartbeat: () => invoke('live:heartbeat'),
    emergencyStop: () => invoke('live:estop'),
    resetEmergencyStop: () => invoke('live:estop-reset'),
    setSafety: (s) => invoke('live:safety', s),
    onState: on('live:state'),
    onSafety: on('live:safety'),
  },
  drone: {
    connect: () => invoke('drone:connect'),
    disconnect: () => invoke('drone:disconnect'),
    command: (c) => invoke('drone:command', c),
    landNow: () => invoke('drone:land-now'),
    emergency: () => invoke('drone:emergency'),
    heartbeat: () => invoke('drone:heartbeat'),
    setLimits: (l) => invoke('drone:limits', l),
    onState: on('drone:state'),
    videoStart: () => invoke('drone:video-start'),
    videoStop: () => invoke('drone:video-stop'),
    onVideo: on('drone:video'),
  },
  camlink: {
    start: () => invoke('camlink:start'),
    answer: (id, sdp) => invoke('camlink:answer', id, sdp),
    onOffer: on('camlink:offer'),
    relay: (url, code) => invoke('camlink:relay', url, code),
    stop: () => invoke('camlink:stop'),
    onFrame: on('camlink:frame'),
    onState: on('camlink:state'),
  },
  library: {
    request: (base, method, path, body, token) => invoke('library:request', base, method, path, body, token),
  },
  online: {
    request: (base, method, path, body, token, wantBytes) => invoke('online:request', base, method, path, body, token, wantBytes),
  },
  media: {
    save: (fileName, bytes) => invoke('media:save', fileName, bytes),
  },
  pcb: {
    status: (refresh) => invoke('pcb:status', refresh),
    engineSetupState: () => invoke('pcb:engine-setup-state'),
    engineSetup: (opts) => invoke('pcb:engine-setup', opts),
    engineSetupCancel: () => invoke('pcb:engine-setup-cancel'),
    engineInstallFlatpak: () => invoke('pcb:engine-install-flatpak'),
    list: () => invoke('pcb:list'),
    recent: () => invoke('pcb:recent'),
    create: (req) => invoke('pcb:create', req),
    createFromDesign: (design, folder) => invoke('pcb:create-from-design', design, folder),
    createFolder: (name) => invoke('pcb:create-folder', name),
    move: (id, folder) => invoke('pcb:move', id, folder),
    trash: (id) => invoke('pcb:trash', id),
    import: (folder) => invoke('pcb:import', folder),
    importBoard: (folder) => invoke('pcb:import-board', folder),
    openDialog: () => invoke('pcb:open-dialog'),
    open: (id) => invoke('pcb:open', id),
    files: (id) => invoke('pcb:files', id),
    openEditor: (id, editor) => invoke('pcb:open-editor', id, editor),
    preview: (id, kind) => invoke('pcb:preview', id, kind),
    model3d: (id) => invoke('pcb:model3d', id),
    render: (id, side) => invoke('pcb:render', id, side),
    check: (id, kind) => invoke('pcb:check', id, kind),
    netlist: (id) => invoke('pcb:netlist', id),
    exportFiles: (id, kind) => invoke('pcb:export', id, kind),
    reveal: (id, what) => invoke('pcb:reveal', id, what),
    libSearch: (kind, library, query) => invoke('pcb:lib-search', kind, library, query),
    libPreview: (kind, library, name) => invoke('pcb:lib-preview', kind, library, name),
    schematicRead: (id, file) => invoke('pcb:schematic-read', id, file),
    schematicWrite: (id, file, text) => invoke('pcb:schematic-write', id, file, text),
    libSymbol: (library, name) => invoke('pcb:lib-symbol', library, name),
    starterPart: (id, partId) => invoke('pcb:starter-part', id, partId),
    boardRead: (id) => invoke('pcb:board-read', id),
    boardWrite: (id, text) => invoke('pcb:board-write', id, text),
    libFootprint: (id, libId) => invoke('pcb:lib-footprint', id, libId),
    fillZones: (id, text) => invoke('pcb:fill-zones', id, text),
    snapshots: (id) => invoke('pcb:snapshots', id),
    restore: (id, at) => invoke('pcb:restore', id, at),
    boardInfo: (id) => invoke('pcb:board-info', id),
    rules: (id) => invoke('pcb:rules', id),
    setRules: (id, rules) => invoke('pcb:set-rules', id, rules),
    autorouter: (refresh) => invoke('pcb:autorouter', refresh),
    autorouteNets: (id) => invoke('pcb:autoroute-nets', id),
    autoroute: (id, options) => invoke('pcb:autoroute', id, options),
    autorouteApply: (token) => invoke('pcb:autoroute-apply', token),
    autorouteDiscard: (token) => invoke('pcb:autoroute-discard', token),
    manufacturing: (id, capabilities) => invoke('pcb:manufacturing', id, capabilities),
    packageFile: (id) => invoke('pcb:package', id),
    onChanged: on('pcb:changed'),
    onEditor: on('pcb:editor'),
    onLog: on('pcb:log'),
    onEngineSetup: on('pcb:engine-setup'),
  },
  serial: {
    list: () => invoke('serial:list'),
    open: (path, baud) => invoke('serial:open', path, baud),
    close: () => invoke('serial:close'),
    write: (data) => invoke('serial:write', data),
    onPorts: on('serial:ports'),
    onData: on('serial:data'),
    onState: on('serial:state'),
  },
};

contextBridge.exposeInMainWorld('studio', api);
