/**
 * The PCB Designer without a computer's own files: projects are kept in the person's Tariro Online
 * account, so a board started in one browser opens in any other. Everything a board needs runs in the
 * page: drawing, the netlist, the checks, filling zones, the 3D board, the Gerber and drill files and
 * the manufacturing package. The server keeps the files, their earlier versions and the component
 * libraries. Only the engine's extra formats (STEP, ODB++, IPC-2581), imports from other tools and
 * ray-traced pictures stay with the desktop app.
 */
import { zipSync, strToU8 } from 'fflate';
import {
  bomCsv,
  designRuleProblems,
  fillRulesOf,
  gerberFiles,
  manufacturingPackage,
  pcbLayout as B,
  designTextProblem,
  footprintSvg,
  positionsCsv,
  quickBoardInfo,
  quickDrc,
  quickErc,
  readDesignRules,
  readSchematicDesign,
  reviewDesign,
  schematicNetlist,
  symbolSvg,
  writeDesignRules,
  projectFileBase,
  projectInFile,
  type KicadStatus,
  type PcbFile,
  type PcbProjectInfo,
  type StudioBridge,
} from '@tariro-studio/core';
import { api, online, OnlineError } from '../online/api';

type Pcb = StudioBridge['pcb'];
type Save = (fileName: string, bytes: Uint8Array) => Promise<{ path: string } | { error: string } | null>;
interface Listing {
  folders: string[];
  projects: PcbProjectInfo[];
  recent: string[];
  libraries: boolean;
}
interface DesignFile {
  name: string;
  text: string;
  rev: number;
  base: string;
}

const NOT_HERE = 'This is only in Tariro Studio on a computer. Download the project (Export) and open it there.';
const SIGN_IN = 'Sign in to Tariro Online to keep PCB projects in your account and work on them anywhere.';

const IMPORT_MAX = 60 * 1024 * 1024;

const q = encodeURIComponent;
const at = (id: string, rest = '') => `/api/pcb/projects/${q(id)}${rest}`;
const failure = (e: unknown) => ({ error: e instanceof Error && e.message ? e.message : 'That did not work. Try again.' });
/** Run it; anything thrown comes back as `{ error }`, as from the desktop app. */
const attempt = async <T>(work: () => Promise<T>): Promise<T | { error: string }> => {
  try {
    return await work();
  } catch (e) {
    return failure(e);
  }
};

/** A project file the person picks: a zip of the project, or one design file. */
function pickDesign(): Promise<{ name: string; bytes: Uint8Array } | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    // Phones know none of the design files' types: a filter there would hide them.
    if (!/Android|iPhone|iPad/i.test(navigator.userAgent)) input.accept = '.zip,.kicad_pcb,.kicad_sch';
    input.addEventListener('cancel', () => resolve(null));
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      if (file.size > IMPORT_MAX) return reject(new Error(`That file is over ${IMPORT_MAX / 1024 / 1024} MB, which is too large to import online.`));
      file.arrayBuffer().then(
        (b) => resolve({ name: file.name, bytes: new Uint8Array(b) }),
        () => reject(new Error('That file could not be read.')),
      );
    });
    input.click();
  });
}

export function onlinePcb(save: Save): Pcb {
  const listeners = new Set<(e: { id: string; file: string }) => void>();
  const changed = (id: string, file: string) => listeners.forEach((fn) => fn({ id, file }));
  /** The revision of each design file the editors opened or saved last ("id|name"). */
  const revs = new Map<string, number>();
  /** Files someone else saved while they were open here: what the next save replaces is kept in History. */
  const replaced = new Set<string>();
  /** Saves still on their way, by project: whatever reads the project waits for them. */
  const saving = new Map<string, Promise<unknown>>();
  const symbols = new Map<string, Promise<{ text: string }>>();

  const ready = async () => {
    if (online.get().available === undefined) await online.detect();
    const s = online.get();
    return !!s.available && !!s.token && (s.mode === 'here' || !!s.server);
  };
  const file = async (id: string, name: string): Promise<DesignFile> => {
    await saving.get(id)?.catch(() => undefined);
    return api<DesignFile>('GET', at(id, `/file?name=${q(name)}`));
  };
  /** Read a file to edit: the next save of it is made from this revision. */
  const open = async (id: string, name: string) => {
    const f = await file(id, name);
    revs.set(`${id}|${name}`, f.rev);
    return f;
  };
  const write = (id: string, name: string, text: string): Promise<void> => {
    const key = `${id}|${name}`;
    const before = saving.get(id) ?? Promise.resolve();
    const work = before
      .catch(() => undefined)
      .then(async () => {
        try {
          const r = await api<{ rev: number }>('PUT', at(id, `/file?name=${q(name)}&rev=${revs.get(key) ?? 0}${replaced.has(key) ? '&keep=1' : ''}`), strToU8(text));
          revs.set(key, r.rev);
          replaced.delete(key);
        } catch (e) {
          if (e instanceof OnlineError && e.status === 409) {
            replaced.add(key);
            // The editor reads the other version and asks which one to keep.
            setTimeout(() => changed(id, name));
          }
          throw e;
        }
      });
    saving.set(id, work);
    const done = () => void (saving.get(id) === work && saving.delete(id));
    work.then(done, done);
    return work;
  };
  const written = (id: string, name: string, kind: 'kicad_sch' | 'kicad_pcb', text: string) =>
    attempt(async () => {
      const problem = designTextProblem(kind, text);
      if (problem) throw new Error(problem);
      await write(id, name, text);
      return { ok: true as const };
    });

  /** The schematic's sheets, read once each. */
  const design = async (id: string) => {
    const root = await file(id, '@schematic');
    const sheets = new Map<string, Promise<string | undefined>>([[root.name, Promise.resolve(root.text)]]);
    const read = (name: string) => {
      if (!sheets.has(name))
        sheets.set(
          name,
          file(id, name).then(
            (f) => f.text,
            (e) => {
              if (e instanceof OnlineError && e.status === 404) return undefined;
              throw e;
            },
          ),
        );
      return sheets.get(name)!;
    };
    return { root: root.name, project: root.base, read };
  };
  const rulesOf = async (id: string) => readDesignRules((await file(id, '@project')).text);
  const project = async (id: string) => (await api<Listing>('GET', '/api/pcb')).projects.find((p) => p.id === id);

  const off = (problem: string): KicadStatus => ({ found: false, version: null, major: null, location: null, editors: false, libraries: { symbols: null, footprints: null, models: null }, root: '', problem });
  const listing = async (): Promise<Listing> => ((await ready()) ? api<Listing>('GET', '/api/pcb') : { folders: [], projects: [], recent: [], libraries: false });
  const logs = new Set<(e: { line: string }) => void>();
  /** Tell the screen what is being done, and let it draw before the next piece of work. */
  const step = async (s: string) => {
    logs.forEach((fn) => fn({ line: `step: ${s}` }));
    await new Promise((r) => setTimeout(r, 20));
  };
  /** The manufacturing package last made for a project, to download or send with an order. */
  const packages = new Map<string, { name: string; bytes: Uint8Array; ready: boolean }>();
  const zipOf = (files: Record<string, string | Uint8Array>) => zipSync(Object.fromEntries(Object.entries(files).map(([n, t]) => [n, typeof t === 'string' ? strToU8(t) : t])));
  /** The schematic read, or null when the project has none. */
  const schematicOf = async (id: string) => {
    try {
      const d = await design(id);
      return { design: await readSchematicDesign(d.root, d.project, d.read), netlist: await schematicNetlist(d.root, d.project, d.read) };
    } catch (e) {
      if (e instanceof OnlineError && e.status === 404) return null;
      throw e;
    }
  };
  const never = async () => ({ error: NOT_HERE });
  const manual = async () => ({ phase: 'manual' as const, models: false });
  const none = () => () => {};

  return {
    status: async () => {
      if (!(await ready())) return off(SIGN_IN);
      try {
        const l = await api<Listing>('GET', '/api/pcb');
        const libs = l.libraries ? 'online' : null;
        return { ...off(''), problem: undefined, root: 'Tariro Online', online: true, libraries: { symbols: libs, footprints: libs, models: null } };
      } catch (e) {
        return off(e instanceof OnlineError && e.status === 404 ? 'This Tariro server does not keep PCB projects yet.' : failure(e).error);
      }
    },
    engineSetupState: manual,
    engineSetup: manual,
    engineSetupCancel: manual,
    engineInstallFlatpak: manual,

    list: async () => {
      const l = await listing().catch(() => null);
      return { root: 'Tariro Online', folders: l?.folders ?? [], projects: l?.projects ?? [] };
    },
    recent: async () => {
      const l = await listing().catch(() => null);
      return l ? l.recent.flatMap((id) => l.projects.find((p) => p.id === id) ?? []) : [];
    },
    create: (req) => attempt(() => api('POST', '/api/pcb/projects', req)),
    createFromDesign: (d, folder) => attempt(() => api('POST', '/api/pcb/projects', { design: d, folder })),
    createFolder: (name) => attempt(() => api('POST', '/api/pcb/folders', { name })),
    move: (id, folder) => attempt(() => api('POST', at(id, '/move'), { folder })),
    trash: (id) =>
      attempt(async () => {
        await api('DELETE', at(id));
        return { ok: true as const };
      }),
    import: (folder) =>
      attempt(async () => {
        const picked = await pickDesign();
        if (!picked) return null;
        const p = projectInFile(picked);
        for (const [name, text] of p.files) {
          const kind = name.endsWith('.kicad_sch') ? 'kicad_sch' : name.endsWith('.kicad_pcb') ? 'kicad_pcb' : null;
          const problem = kind && designTextProblem(kind, text);
          if (problem) throw new Error(`${name} is damaged, so the project was not imported.`);
        }
        const made = await api<PcbProjectInfo>('POST', '/api/pcb/import', { name: p.name, folder, base: p.base, pro: p.pro });
        try {
          for (const [name, text] of p.files) await api('PUT', at(made.id, `/file?name=${q(name)}&rev=0`), strToU8(text));
        } catch (e) {
          await api('DELETE', at(made.id)).catch(() => undefined);
          throw e;
        }
        return (await project(made.id)) ?? made;
      }),
    importBoard: never,
    openDialog: never,
    open: (id) => attempt(() => api('POST', at(id, '/open'))),
    files: (id) => attempt(() => api<PcbFile[]>('GET', at(id, '/files'))),
    openEditor: async () => ({ ok: false, message: NOT_HERE }),
    preview: never,
    model3d: (id) => attempt(async () => B.boardDrawings((await file(id, '@board')).text)),
    render: never,

    check: (id, kind) =>
      attempt(async () => {
        if (kind === 'erc') {
          const d = await design(id);
          return quickErc(await readSchematicDesign(d.root, d.project, d.read));
        }
        const d = await design(id);
        const [board, rules, netlist] = await Promise.all([file(id, '@board'), rulesOf(id), schematicNetlist(d.root, d.project, d.read).catch(failure)]);
        return quickDrc(board.text, rules, netlist);
      }),
    netlist: (id) =>
      attempt(async () => {
        const d = await design(id);
        const netlist = await schematicNetlist(d.root, d.project, d.read);
        return { netlist, review: reviewDesign(netlist) };
      }),
    exportFiles: (id, kind) =>
      attempt(async () => {
        const p = await project(id);
        if (!p) throw new Error('That project was not found.');
        const base = projectFileBase(p.name);
        let name: string;
        let bytes: Uint8Array;
        let warnings: string[] = [];
        if (kind === 'project-zip') {
          const files = await api<PcbFile[]>('GET', at(id, '/files'));
          const zip: Record<string, Uint8Array> = {};
          for (const f of files) zip[`${base}/${f.name}`] = strToU8((await file(id, f.name)).text);
          name = `${base}.zip`;
          bytes = zipSync(zip);
        } else if (kind === 'bom') {
          const d = await design(id);
          name = `${base}-bom.csv`;
          bytes = strToU8(bomCsv(await readSchematicDesign(d.root, d.project, d.read)));
        } else if (kind === 'pos') {
          name = `${base}-positions.csv`;
          bytes = strToU8(positionsCsv((await file(id, '@board')).text));
        } else if (kind === 'gerbers' || kind === 'drill' || kind === 'fabrication') {
          const [board, pro] = await Promise.all([file(id, '@board'), file(id, '@project')]);
          const made = gerberFiles(board.text, base, fillRulesOf(pro.text), new Date().toISOString(), kind === 'drill' ? 'drill' : undefined);
          warnings = made.warnings;
          if (kind === 'drill' && !Object.keys(made.files).length) throw new Error('The board has no holes to drill.');
          name = `${base}-${kind}.zip`;
          bytes = zipOf(made.files);
          if (kind === 'fabrication') {
            const s = await schematicOf(id).catch((e: unknown) => (warnings.push(`There is no bill of materials: ${failure(e).error}`), null));
            bytes = zipOf({ [`${base}-gerbers.zip`]: bytes, [`${base}-positions.csv`]: positionsCsv(board.text), ...(s ? { [`${base}-bom.csv`]: bomCsv(s.design) } : {}) });
          }
        } else if (kind === 'svg') {
          const root = B.parseBoard((await file(id, '@board')).text);
          const view = B.buildBoardView(root);
          name = `${base}-drawings.zip`;
          bytes = zipOf(Object.fromEntries(B.boardLayers(view).map((l) => [`${base}-${l.replace('.', '_')}.svg`, B.layerSvg(B.layerPlot(view, root, l), B.boardBox(view))])));
        } else throw new Error(NOT_HERE);
        const r = await save(name, bytes);
        if (!r) return null;
        if ('error' in r) throw new Error(r.error);
        return { dir: '', files: [r.path], warnings };
      }),
    reveal: async () => false,

    libSearch: (kind, library, query) => attempt(() => api('GET', `/api/pcb/library?kind=${kind}&library=${q(library)}&q=${q(query)}`)),
    libPreview: (kind, library, name) =>
      attempt(async () => {
        const { text } = await api<{ text: string }>('GET', `/api/pcb/library/${kind}?library=${q(library)}&name=${q(name)}`);
        return { svg: (kind === 'symbol' ? symbolSvg : footprintSvg)(text, `${library}:${name}`) };
      }),
    libSymbol: (library, name) =>
      attempt(async () => {
        const key = `${library}:${name}`;
        if (!symbols.has(key)) {
          const r = api<{ text: string }>('GET', `/api/pcb/library/symbol?library=${q(library)}&name=${q(name)}`);
          symbols.set(key, r);
          r.catch(() => symbols.delete(key));
        }
        return symbols.get(key)!;
      }),
    libFootprint: (id, libId) => attempt(() => api('GET', at(id, `/footprint?id=${q(libId)}`))),
    starterPart: (id, partId) => attempt(() => api('POST', at(id, '/starter-part'), { partId })),

    schematicRead: (id, name) =>
      attempt(async () => {
        const f = await open(id, name || '@schematic');
        return { file: f.name, text: f.text, project: f.base };
      }),
    schematicWrite: (id, name, text) => written(id, name || '@schematic', 'kicad_sch', text),
    boardRead: (id) =>
      attempt(async () => {
        const f = await open(id, '@board');
        return { file: f.name, text: f.text, project: f.base };
      }),
    boardWrite: (id, text) => written(id, '@board', 'kicad_pcb', text),
    fillZones: (id, text) =>
      attempt(async () => {
        const rules = fillRulesOf((await file(id, '@project')).text);
        const r = B.fillZones(B.parseBoard(text), rules);
        return { text: B.boardText(r.root) };
      }),

    snapshots: async (id) => {
      await saving.get(id)?.catch(() => undefined);
      return api<Awaited<ReturnType<Pcb['snapshots']>>>('GET', at(id, '/snapshots')).catch(() => []);
    },
    restore: (id, when) =>
      attempt(async () => {
        await saving.get(id)?.catch(() => undefined);
        await api('POST', at(id, '/restore'), { at: when });
        return { ok: true as const };
      }),

    boardInfo: (id) => attempt(async () => quickBoardInfo((await file(id, '@board')).text)),
    rules: (id) => attempt(() => rulesOf(id)),
    setRules: (id, rules) =>
      attempt(async () => {
        const wrong = designRuleProblems(rules);
        if (wrong.length) throw new Error(wrong.join(' '));
        const f = await open(id, '@project');
        await write(id, '@project', writeDesignRules(f.text, rules));
        return { ok: true as const };
      }),

    autorouter: async () => ({ available: false, problem: NOT_HERE, version: null }),
    autorouteNets: never,
    autoroute: never,
    autorouteApply: never,
    autorouteDiscard: async () => false,
    manufacturing: (id, capabilities) =>
      attempt(async () => {
        packages.delete(id);
        const p = await project(id);
        if (!p) throw new Error('That project was not found.');
        const base = projectFileBase(p.name);
        const [board, pro, s] = await Promise.all([file(id, '@board'), file(id, '@project'), schematicOf(id).catch(failure)]);
        const made = await manufacturingPackage({ base, board: board.text, project: pro.text, design: s && 'design' in s ? s.design : null, netlist: !s ? { error: 'This project has no schematic.' } : 'error' in s ? s : s.netlist, capabilities, now: new Date().toISOString() }, step);
        const { ready } = made.report;
        const name = `${base}-manufacturing${ready ? '' : '-NOT-READY'}.zip`;
        packages.set(id, { name, bytes: zipOf(made.files), ready });
        return { ...made.report, zip: name };
      }),
    packageFile: async (id) => packages.get(id) ?? { error: 'Make the manufacturing package first.' },

    onChanged: (cb) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
    onEditor: none,
    onLog: (cb) => {
      logs.add(cb);
      return () => void logs.delete(cb);
    },
    onEngineSetup: none,
  };
}
