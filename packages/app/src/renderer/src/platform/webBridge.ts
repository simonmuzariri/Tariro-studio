/**
 * The studio bridge without Electron: Tariro Studio on Android (in Capacitor's web view) and in a
 * browser. Everything that runs in the page works as on a computer: blocks, the C++ and Python
 * views, Python (Pyodide), Stage, the AI models, lessons, the 3D workbench and its simulator.
 *
 * What needs a computer says so instead: compiling with arduino-cli and uploading, live mode and the
 * Serial Monitor (a USB serial port), and flying a real Tello (UDP). Projects are kept in the app's
 * own storage (IndexedDB), with recent files, crash recovery and the last 30 versions of each, as on
 * the desktop; files to keep elsewhere (a sketch, a report, a copy of a project) go to Documents and
 * the share sheet.
 */
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { decodeProject, encodeProject, type BuildResult, type Project, type RecentProject, type RecoverableProject, type StoredProject, type StudioBridge } from '@tariro-studio/core';

const NEEDS_COMPUTER = 'Uploading to a board needs Tariro Studio on a computer (Windows or Linux) with the board plugged in. On this device you can build, simulate and save your programs.';
const MAX_VERSIONS = 30;
const MAX_RECENT = 12;

// ───────────────────────── storage (IndexedDB) ─────────────────────────

let dbPromise: Promise<IDBDatabase> | undefined;
function db(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('tariro-studio', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('files');
      req.result.createObjectStore('meta');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('storage unavailable'));
  });
  return dbPromise;
}
async function tx<T>(store: 'files' | 'meta', mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise<T>((resolve, reject) => {
    const req = run(d.transaction(store, mode).objectStore(store));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('storage error'));
  });
}
const getFile = (key: string) => tx<Uint8Array | undefined>('files', 'readonly', (s) => s.get(key) as IDBRequest<Uint8Array | undefined>);
const putFile = (key: string, bytes: Uint8Array) => tx('files', 'readwrite', (s) => s.put(bytes, key));
const delFile = (key: string) => tx('files', 'readwrite', (s) => s.delete(key));
const fileKeys = async (prefix: string) =>
  ((await tx<IDBValidKey[]>('files', 'readonly', (s) => s.getAllKeys(IDBKeyRange.bound(prefix, `${prefix}￿`)))) as string[]).sort();
const getMeta = <T>(key: string) => tx<T | undefined>('meta', 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
const putMeta = (key: string, value: unknown) => tx('meta', 'readwrite', (s) => s.put(value, key));

const stamp = (d = new Date()) => d.toISOString().replace(/[:.]/g, '-');
const safeName = (name: string) => name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 60) || 'Project';
const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
const message = (e: unknown, fallback: string) => ({ error: e instanceof Error && e.message ? e.message : fallback });

/**
 * Where a project is kept on the device: its own name, or "Name (2)" and so on when another project
 * already has that name, so saving or importing a project never overwrites a different one. The same
 * project (same id) keeps its place.
 */
async function freePath(project: Project): Promise<string> {
  const saved = await getMeta<{ path: string }>(`saved/${project.id}`);
  if (saved?.path) return saved.path;
  const base = safeName(project.name);
  for (let n = 1; ; n++) {
    const path = `projects/${n === 1 ? base : `${base} (${n})`}.tsp`;
    const there = await getFile(path);
    if (!there) return path;
    try {
      if (decodeProject(there).project.id === project.id) return path;
    } catch {
      /* a damaged file there: leave it, use another name */
    }
  }
}

async function addRecent(path: string, project: Project): Promise<void> {
  const list = (await getMeta<RecentProject[]>('recent')) ?? [];
  const next = [{ path, name: project.name, modifiedAt: project.modifiedAt }, ...list.filter((r) => r.path !== path)].slice(0, MAX_RECENT);
  await putMeta('recent', next);
}

async function keepVersion(project: Project): Promise<void> {
  const bytes = encodeProject(project);
  const keys = await fileKeys(`history/${project.id}/`);
  const last = keys.at(-1);
  if (last) {
    const prev = await getFile(last);
    if (prev && sameBytes(prev, bytes)) return;
  }
  await putFile(`history/${project.id}/${stamp()}`, bytes);
  for (const old of keys.slice(0, Math.max(0, keys.length + 1 - MAX_VERSIONS))) await delFile(old);
}

// ───────────────────────── files to keep outside the app ─────────────────────────

/** A file the learner keeps: Documents/Tariro Studio and the share sheet on a phone; a download in a browser. */
async function deliver(fileName: string, data: string | Uint8Array, mime: string): Promise<{ path: string } | { error: string } | null> {
  try {
    if (Capacitor.isNativePlatform()) {
      const path = `Tariro Studio/${fileName}`;
      const isText = typeof data === 'string';
      const b64 = isText ? undefined : btoa(Array.from(data, (c) => String.fromCharCode(c)).join(''));
      const written = await Filesystem.writeFile({ path, directory: Directory.Documents, recursive: true, ...(isText ? { data, encoding: 'utf8' as never } : { data: b64! }) });
      await Share.share({ title: fileName, files: [written.uri] }).catch(() => undefined); // closing the share sheet is fine
      return { path: `Documents/${path}` };
    }
    const blob = new Blob([typeof data === 'string' ? data : new Uint8Array(data)], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    return { path: fileName };
  } catch (e) {
    return message(e, 'The file could not be saved on this device.');
  }
}

/** Pick a .tsp file from the device (the system file picker). */
function pickFile(): Promise<{ name: string; bytes: Uint8Array } | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.tsp,application/zip,application/octet-stream';
    let done = false;
    const finish = (v: { name: string; bytes: Uint8Array } | null) => {
      if (done) return;
      done = true;
      resolve(v);
    };
    input.addEventListener('cancel', () => finish(null));
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) return finish(null);
      file.arrayBuffer().then(
        (b) => finish({ name: file.name, bytes: new Uint8Array(b) }),
        () => finish(null),
      );
    });
    input.click();
  });
}

// ───────────────────────── the bridge ─────────────────────────

const none = () => () => {};
const failed = (text = NEEDS_COMPUTER): BuildResult => ({ ok: false, phase: 'error', message: text, diagnostics: [] });
const androidVersion = /Chrome\/([\d.]+)/.exec(navigator.userAgent)?.[1] ?? '';

export const webBridge: StudioBridge = {
  app: {
    version: async () => __APP_VERSION__,
    info: async () => ({
      name: 'Tariro Studio',
      version: __APP_VERSION__,
      platform: /Android/i.test(navigator.userAgent) ? 'android' : 'linux',
      arch: 'web',
      versions: { electron: '', chrome: androidVersion, node: '' },
    }),
  },
  toolchain: {
    status: async () => ({ ready: false, cliPath: null, version: null, platforms: [], problem: NEEDS_COMPUTER }),
    compile: async () => failed('Checking the code with the Arduino compiler needs Tariro Studio on a computer. The simulator runs your blocks here.'),
    firmware: async () => null,
    upload: async () => failed(),
    cancel: async () => false,
    installPlatform: async () => failed(),
    uploadMicroPython: async () => failed(),
    onLog: none,
    onProgress: none,
  },
  project: {
    openDialog: async () => {
      const picked = await pickFile();
      if (!picked) return null;
      try {
        const { project, thumbnail } = decodeProject(picked.bytes);
        const path = await freePath(project);
        await putFile(path, picked.bytes);
        await addRecent(path, project);
        return thumbnail ? { path, project, thumbnail } : { path, project };
      } catch (e) {
        return message(e, 'That file is not a Tariro Studio project.');
      }
    },
    open: async (path) => {
      try {
        const bytes = await getFile(path);
        if (!bytes) return { error: 'That project is no longer on this device.' };
        const { project, thumbnail } = decodeProject(bytes);
        await addRecent(path, project);
        return thumbnail ? { path, project, thumbnail } : { path, project };
      } catch (e) {
        return message(e, 'The project could not be read.');
      }
    },
    save: async (path, project) => {
      try {
        const p = path ?? (await freePath(project));
        await putFile(p, encodeProject(project));
        await putMeta(`saved/${project.id}`, { modifiedAt: project.modifiedAt, path: p });
        await addRecent(p, project);
        await keepVersion(project);
        return { path: p };
      } catch (e) {
        return message(e, 'The project could not be saved on this device (storage may be full).');
      }
    },
    stored: async () => {
      const out: StoredProject[] = [];
      for (const path of await fileKeys('projects/')) {
        const bytes = await getFile(path);
        if (!bytes) continue;
        try {
          const { project } = decodeProject(bytes);
          const history = await fileKeys(`history/${project.id}/`);
          let historyBytes = 0;
          for (const k of history) historyBytes += (await getFile(k))?.length ?? 0;
          out.push({ path, id: project.id, name: project.name, modifiedAt: project.modifiedAt, bytes: bytes.length, historyBytes, versions: history.length });
        } catch {
          // A damaged file is listed too, so it can be deleted.
          out.push({ path, id: '', name: path.replace(/^projects\/|\.tsp$/g, ''), modifiedAt: '', bytes: bytes.length, historyBytes: 0, versions: 0 });
        }
      }
      return out.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
    },
    remove: async (path) => {
      try {
        if (!path.startsWith('projects/')) return { error: 'Only projects kept in the app can be deleted here.' };
        const bytes = await getFile(path);
        let id = '';
        try {
          if (bytes) id = decodeProject(bytes).project.id;
        } catch {
          /* a damaged file: delete the file itself */
        }
        await delFile(path);
        if (id) {
          // Its saved versions and any autosave go with it; another file of the same project keeps them.
          const others = [];
          for (const p of await fileKeys('projects/')) {
            if (p === path) continue;
            try {
              if (decodeProject((await getFile(p))!).project.id === id) others.push(p);
            } catch {
              /* skip */
            }
          }
          if (!others.length) {
            for (const k of await fileKeys(`history/${id}/`)) await delFile(k);
            await delFile(`autosave/${id}`);
            await tx('meta', 'readwrite', (s) => s.delete(`saved/${id}`));
          }
        }
        const recent = (await getMeta<RecentProject[]>('recent')) ?? [];
        await putMeta('recent', recent.filter((r) => r.path !== path));
        return { ok: true as const };
      } catch (e) {
        return message(e, 'The project could not be deleted.');
      }
    },
    autosave: async (project) => {
      try {
        await putFile(`autosave/${project.id}`, encodeProject(project));
        return true;
      } catch {
        return false;
      }
    },
    recent: async () => {
      const list = (await getMeta<RecentProject[]>('recent')) ?? [];
      const alive: RecentProject[] = [];
      for (const r of list) if (await getFile(r.path)) alive.push(r);
      return alive;
    },
    recoverable: async () => {
      const out: RecoverableProject[] = [];
      for (const key of await fileKeys('autosave/')) {
        try {
          const bytes = await getFile(key);
          if (!bytes) continue;
          const { project } = decodeProject(bytes);
          const saved = await getMeta<{ modifiedAt: string; path: string }>(`saved/${project.id}`);
          if (saved && saved.modifiedAt >= project.modifiedAt) continue;
          out.push({ id: project.id, name: project.name, modifiedAt: project.modifiedAt, file: key, ...(saved ? { savedPath: saved.path } : {}) });
        } catch {
          /* a damaged snapshot is skipped */
        }
      }
      return out.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
    },
    recover: async (id) => {
      const bytes = await getFile(`autosave/${id}`);
      if (!bytes) return { error: 'That recovered project is no longer available.' };
      try {
        return decodeProject(bytes).project;
      } catch (e) {
        return message(e, 'The recovered project could not be read.');
      }
    },
    dismissRecovery: async () => {
      for (const key of await fileKeys('autosave/')) await delFile(key);
      return true;
    },
    versions: async (id) => {
      const out: Array<{ at: string; name: string; blocks: number; parts: number }> = [];
      for (const key of (await fileKeys(`history/${id}/`)).reverse()) {
        try {
          const { project } = decodeProject((await getFile(key))!);
          out.push({ at: key.slice(key.lastIndexOf('/') + 1), name: project.name, blocks: JSON.stringify(project.workspace).match(/"type":/g)?.length ?? 0, parts: project.circuit?.parts.length ?? 0 });
        } catch {
          /* a damaged version is left out */
        }
      }
      return out;
    },
    version: async (id, at) => {
      const bytes = await getFile(`history/${id}/${at}`);
      if (!bytes) return { error: 'That version is no longer kept.' };
      return decodeProject(bytes).project;
    },
    exportSketch: (code, name, kind) => deliver(`${safeName(name)}.${kind}`, code, 'text/plain'),
    // No PDF printer in a phone's web view: the report is kept as a web page, which opens and prints anywhere.
    exportReport: (html, name) => deliver(`${safeName(name.replace(/\.pdf$/i, ''))}.html`, html, 'text/html'),
    onOpenRequest: none,
  },
  window: {
    setDirty: async () => true,
    confirmClose: async () => true,
    onCloseRequested: none,
    minimize: async () => false,
    toggleMaximize: async () => false,
    close: async () => false,
    onState: none,
  },
  live: {
    connect: async () => ({ ok: false, message: 'Live mode needs Tariro Studio on a computer with the board on a USB cable. Here, press Run to try your program in the simulator.', needsFirmware: false }),
    disconnect: async () => true,
    io: async () => ({ error: 'Live mode needs a computer.' }),
    installFirmware: async () => failed(),
    heartbeat: async () => false,
    emergencyStop: async () => true,
    resetEmergencyStop: async () => true,
    setSafety: async () => true,
    onState: none,
    onSafety: none,
  },
  drone: {
    connect: async () => ({ ok: false, message: 'Flying a real Tello needs Tariro Studio on a computer. The drone simulator works here.' }),
    disconnect: async () => true,
    command: async () => ({ error: 'No drone is connected.' }),
    landNow: async () => true,
    emergency: async () => true,
    heartbeat: async () => false,
    setLimits: async () => true,
    onState: none,
    videoStart: async () => ({ ok: false, message: 'A real Tello\u2019s camera needs Tariro Studio on a computer. The simulator\u2019s camera works here.' }),
    videoStop: async () => false,
    onVideo: none,
  },
  // A phone sends its camera to a computer (PhoneCamera's sender), it does not receive one.
  camlink: {
    start: async () => ({ error: 'A phone sends its camera to a computer: use “Send this phone’s camera”.' }),
    relay: async () => ({ ok: false, message: 'Only Tariro Studio on a computer receives a phone’s camera.' }),
    stop: async () => true,
    answer: async () => false,
    onOffer: none,
    onFrame: none,
    onState: none,
  },
  library: {
    // The phone app's page may talk to http(s) hosts itself (vite.web.config.ts widens its CSP for the phone camera too).
    request: async (base, method, path, body, token) => {
      try {
        const r = await fetch(new URL(path, base.endsWith('/') ? base : `${base}/`), {
          method,
          headers: { Accept: 'application/json', ...(body !== null ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          ...(body !== null ? { body } : {}),
          signal: AbortSignal.timeout(20_000),
        });
        return { status: r.status, body: await r.text() };
      } catch (e) {
        return { status: 0, body: JSON.stringify({ error: `The library could not be reached (${e instanceof Error ? e.message : String(e)}).` }) };
      }
    },
  },
  online: {
    // The phone app talks to the Tariro server itself (its CSP allows http(s) and ws(s) hosts).
    request: async (base, method, path, body, token, wantBytes) => {
      try {
        const raw = body instanceof Uint8Array;
        const r = await fetch(new URL(path, base.endsWith('/') ? base : `${base}/`), {
          method,
          headers: {
            Accept: wantBytes ? 'application/octet-stream' : 'application/json',
            ...(body !== null ? { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' } : {}),
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          ...(body !== null ? { body: body as BodyInit } : {}),
          signal: AbortSignal.timeout(60_000),
        });
        if (wantBytes && r.ok) return { status: r.status, body: null, bytes: new Uint8Array(await r.arrayBuffer()) };
        return { status: r.status, body: await r.text(), bytes: null };
      } catch (e) {
        return { status: 0, body: JSON.stringify({ error: `Tariro Online could not be reached (${e instanceof Error ? e.message : String(e)}).` }), bytes: null };
      }
    },
  },
  media: {
    save: (fileName, bytes) =>
      deliver(
        fileName,
        bytes,
        /\.png$/i.test(fileName)
          ? 'image/png'
          : /\.(tariromodel|tpart|gltf)$/i.test(fileName)
            ? 'application/json'
            : /\.glb$/i.test(fileName)
              ? 'model/gltf-binary'
              : /\.obj$/i.test(fileName)
                ? 'text/plain'
                : /\.zip$/i.test(fileName)
                  ? 'application/zip'
                  : /\.mp4$/i.test(fileName)
                    ? 'video/mp4'
                    : 'video/webm',
      ),
  },
  // KiCad runs as a program on a computer, not in a browser or on a phone: the PCB Designer here
  // offers the Electronics Assistant and KiCad project downloads only (see PcbDesigner.tsx).
  pcb: (() => {
    const msg = 'The PCB Designer needs the Tariro Studio desktop app on Windows, macOS or Linux.';
    const fail = async () => ({ error: msg });
    return {
      status: async () => ({ found: false, version: null, major: null, location: null, editors: false, libraries: { symbols: null, footprints: null, models: null }, root: '', problem: msg }),
      engineSetupState: async () => ({ phase: 'manual' as const, models: false }),
      engineSetup: async () => ({ phase: 'manual' as const, models: false }),
      engineSetupCancel: async () => ({ phase: 'manual' as const, models: false }),
      engineInstallFlatpak: async () => ({ phase: 'manual' as const, models: false }),
      list: async () => ({ root: '', folders: [], projects: [] }),
      recent: async () => [],
      create: fail,
      createFromDesign: fail,
      createFolder: fail,
      move: fail,
      trash: fail,
      import: fail,
      importBoard: fail,
      openDialog: fail,
      open: fail,
      files: fail,
      openEditor: async () => ({ ok: false, message: msg }),
      preview: fail,
      model3d: fail,
      render: fail,
      check: fail,
      netlist: fail,
      exportFiles: fail,
      reveal: async () => false,
      libSearch: fail,
      libPreview: fail,
      schematicRead: fail,
      schematicWrite: fail,
      libSymbol: fail,
      starterPart: fail,
      boardRead: fail,
      boardWrite: fail,
      libFootprint: fail,
      fillZones: fail,
      snapshots: async () => [],
      restore: fail,
      boardInfo: fail,
      rules: fail,
      setRules: fail,
      autorouter: async () => ({ available: false, problem: msg, version: null }),
      autorouteNets: fail,
      autoroute: fail,
      autorouteApply: fail,
      autorouteDiscard: async () => false,
      manufacturing: fail,
      packageFile: fail,
      onChanged: none,
      onEditor: none,
      onLog: none,
      onEngineSetup: none,
    };
  })(),
  serial: {
    list: async () => [],
    open: async () => ({ open: false, error: 'The Serial Monitor needs a computer with the board on a USB cable.' }),
    close: async () => ({ open: false }),
    write: async () => false,
    onPorts: none,
    onData: none,
    onState: none,
  },
};

/** Saving a copy of the open project outside the app (Documents and the share sheet). */
export const shareProject = (project: Project) => deliver(`${safeName(project.name)}.tsp`, encodeProject(project), 'application/zip');
