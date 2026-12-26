/**
 * Tariro PCB Designer: KiCad projects inside Tariro Studio.
 *
 * KiCad does the engineering. This workspace manages the projects (folders, templates, import,
 * snapshots), opens KiCad's own Schematic and PCB editors on them, shows what KiCad draws of them
 * (schematic, board sides, the 3D model), runs KiCad's ERC and DRC, makes the manufacturing files
 * with kicad-cli, and hosts the Electronics Assistant. Every preview here is KiCad's output for the
 * real files; nothing is a mock-up.
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { zipSync, strToU8 } from 'fflate';
import {
  answerQuestion,
  designFromRequest,
  generateKicadProject,
  PCB_CATALOGUE,
  PCB_TEMPLATES,
  pcbLayout,
  projectFileBase,
  type CheckReport,
  type CustomPart,
  type DesignProposal,
  type EngineSetupState,
  type KicadStatus,
  type Netlist,
  type PcbEditor,
  type PcbExportKind,
  type PcbProjectInfo,
  type PcbSnapshot,
  type PcbTemplate,
  type ReviewFinding,
  type SExpr,
} from '@tariro-studio/core';
import {
  Assistant,
  AppWindow,
  CircuitBoard,
  Download,
  FilePlus,
  FolderOpen,
  History,
  Pcb,
  Plus,
  RotateCcw,
  Search,
  Upload,
  X,
  Cpu,
  Maximize,
  Minimize,
  PanelLeftClose,
} from '../ui/icons';
import type { BoardData } from './boardModel';
import BoardThumb from './BoardThumb';
import pcbIcon from '../assets/pcb/pcb-designer.png';
import schematicIcon from '../assets/pcb/schematic.png';
import { useOnline } from '../online/api';
import { Busy, isError, Note, PcbHost, usePcbHost } from './ui';
import { AutoroutePanel, ManufacturingWizard, RulesTab } from './StudioTools';
import SchematicEditor from './SchematicEditor';
import PartsPanel from './PartsPanel';
import { requestKey, type DrawingPanels, type DropTarget, type PartDrag, type PlaceRequest } from './placing';
import BoardEditor, { type BoardProbe } from './BoardEditor';
import Calculators from './Calculators';
import './pcb.css';

const Board3D = lazy(() => import('./Board3D'));
const Board3DWindow = lazy(() => import('./Board3DWindow'));

type Tab = 'overview' | 'schematic' | 'board' | '3d' | 'rules' | 'checks' | 'export' | 'calc' | 'assistant';
/** What the side panel shows (the rail on the far left switches it). */
type Side = 'projects' | 'parts' | 'history';

/** The side panel lies over the work on narrow windows (pcb.css uses the same width). */
const sideOverlays = () => window.matchMedia('(max-width: 1100px)').matches;

/** Whether the details beside a drawing were showing when it was last left. */
const PANELS = 'tariro.pcb.panels';
function keptDetails(): boolean {
  if (sideOverlays()) return !window.matchMedia('(max-width: 900px)').matches;
  try {
    return (JSON.parse(localStorage.getItem(PANELS) ?? '{}') as { details?: boolean }).details !== false;
  } catch {
    return true;
  }
}

/** The tabs that have a picture of their own (the Assistant has an icon). */
const TAB_ICON: Partial<Record<Tab, string>> = { schematic: schematicIcon, board: pcbIcon };

/** The views of a project, in the order the work goes: design, check and make, then help. */
const TABS: Array<[Tab, string]> = [
  ['overview', 'Project'],
  ['schematic', 'Schematic'],
  ['board', 'PCB layout'],
  ['3d', '3D view'],
  ['rules', 'Rules'],
  ['checks', 'Checks'],
  ['export', 'Export'],
  ['calc', 'Calculators'],
  ['assistant', 'Assistant'],
];
/** Views that draw a board or schematic: they sit on the work surface. */
const CANVAS_TABS: Tab[] = ['schematic', 'board', '3d'];

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Zoom and pan over one of KiCad's drawings. */
/** The result of loading something for `key`; null while the load for the current key is running. */
function useLoaded<T>(key: string | null, load: () => Promise<T>): T | null {
  const [state, setState] = useState<{ key: string; value: T } | null>(null);
  useEffect(() => {
    if (key === null) return;
    let live = true;
    void load().then((value) => live && setState({ key, value }));
    return () => {
      live = false;
    };
    // The key names everything the load depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state && state.key === key ? state.value : null;
}

export default function PcbDesigner({ onClose, theme, onUseOnBench }: { onClose: () => void; theme: 'light' | 'dark'; /** A board made into a workbench part (already in My parts): put it on the bench. */ onUseOnBench?: (part: CustomPart) => void }) {
  const [status, setStatus] = useState<KicadStatus | null>(null);
  const [list, setList] = useState<{ root: string; folders: string[]; projects: PcbProjectInfo[] }>({ root: '', folders: [], projects: [] });
  const [recent, setRecent] = useState<PcbProjectInfo[]>([]);
  const [current, setCurrent] = useState<PcbProjectInfo | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  // Where there is no room for it beside the work, the side panel opens over it: closed until asked for.
  const [side, setSide] = useState<Side | null>(() => (sideOverlays() ? null : 'projects'));
  const doneWithSide = () => sideOverlays() && setSide(null);
  /** The details beside a drawing (properties, layers, checks). */
  const [details, setDetails] = useState(keptDetails);
  /** Every panel folded away: only the drawing and its tools. */
  const [only, setOnly] = useState(false);
  useEffect(() => {
    if (!sideOverlays()) localStorage.setItem(PANELS, JSON.stringify({ details }));
  }, [details]);
  const showSide = (next: Side | null) => {
    setSide(next);
    setOnly(false);
  };
  const showDetails = useCallback((on: boolean) => {
    setDetails(on);
    setOnly(false);
  }, []);
  const [message, setMessage] = useState<{ kind: 'error' | 'ok' | 'info' | 'warn'; text: string } | null>(null);
  const [editors, setEditors] = useState<Set<string>>(new Set());
  /** Bumped when KiCad saves the open project's files, so the previews redraw. */
  const [revision, setRevision] = useState(0);
  const [log, setLog] = useState<string[]>([]);
  /** The autorouter panel beside the board drawing. */
  const [routing, setRouting] = useState(false);
  /** A part chosen in the Parts panel, for the schematic editor to place. */
  const [placeRequest, setPlaceRequest] = useState<PlaceRequest | null>(null);
  /** The part being placed, marked in the Parts panel until the drawing is done with it. */
  const [placing, setPlacing] = useState<string | null>(null);
  const onPlacingDone = useCallback(() => setPlacing(null), []);
  /** Counts the times the search box of the Parts panel was asked for (the Place a part tool). */
  const [partsFocus, setPartsFocus] = useState(0);
  const findParts = useCallback(() => {
    setSide('parts');
    setOnly(false);
    setPartsFocus((n) => n + 1);
  }, []);
  /** Cross-probing: parts selected in one editor are selected in the other. */
  const [probe, setProbe] = useState<(BoardProbe & { from: 'schematic' | 'board' }) | null>(null);
  const probeFrom = (from: 'schematic' | 'board') => (refs: string[]) => setProbe((p) => ({ refs, from, n: (p?.n ?? 0) + 1 }));
  const kicadReady = !!status?.found && !status.problem;
  /** The projects are in the person's Tariro Online account (the web and phone apps). */
  const isOnline = !!status?.online;
  const host = useMemo(() => ({ online: isOnline }), [isOnline]);
  /** "Update the PCB" was pressed in the schematic: the board does it once it is open. */
  const [updateBoard, setUpdateBoard] = useState(false);
  const onUpdateTaken = useCallback(() => setUpdateBoard(false), []);
  const account = useOnline();
  /** The 3D window beside the work, and the board it shows: as it is being edited, else as it was saved. */
  const [threeD, setThreeD] = useState(false);
  const [live, setLive] = useState<{ id: string; revision: number; root: SExpr[] } | null>(null);
  const liveId = current?.id;
  const closeThreeD = useCallback(() => setThreeD(false), []);
  const onBoard = useCallback((root: SExpr[]) => void (liveId && setLive({ id: liveId, revision, root })), [liveId, revision]);

  const refreshList = useCallback(async () => {
    setList(await window.studio.pcb.list());
    setRecent(await window.studio.pcb.recent());
  }, []);

  useEffect(() => {
    void window.studio.pcb.status(false).then(setStatus);
    void window.studio.pcb.list().then(setList);
    void window.studio.pcb.recent().then(setRecent);
    // Online, whose projects these are follows who is signed in.
  }, [account.available, account.token, account.server]);

  useEffect(() => {
    const offEditor = window.studio.pcb.onEditor((e) =>
      setEditors((s) => {
        const n = new Set(s);
        if (e.running) n.add(`${e.id}:${e.editor}`);
        else n.delete(`${e.id}:${e.editor}`);
        return n;
      }),
    );
    const offLog = window.studio.pcb.onLog((e) => setLog((l) => [...l.slice(-200), e.line]));
    return () => {
      offEditor();
      offLog();
    };
  }, []);

  useEffect(() => {
    if (!current) return;
    return window.studio.pcb.onChanged((e) => {
      if (e.id === current.id) setRevision((r) => r + 1);
    });
  }, [current]);

  const lastSide = useRef<Side>('projects');
  useEffect(() => {
    if (side) lastSide.current = side;
  }, [side]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === 'Escape') return onClose();
      const t = e.target as HTMLElement | null;
      if (t && (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.isContentEditable)) return;
      if (e.key === '\\' && (e.ctrlKey || e.metaKey)) setOnly((x) => !x);
      else if (e.ctrlKey || e.metaKey || e.altKey) return;
      else if (e.key === '[') {
        // With every panel put away, the key brings its own back.
        setSide((x) => (x && !only ? null : lastSide.current));
        setOnly(false);
      } else if (e.key === ']') {
        setDetails((x) => only || !x);
        setOnly(false);
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, only]);

  // A project without a schematic or board gets one when it is first saved: the views that need it open up.
  const currentId = current && !(current.hasBoard && current.hasSchematic) ? current.id : null;
  useEffect(() => {
    if (!currentId) return;
    let alive = true;
    void window.studio.pcb.list().then((l) => {
      const now = l.projects.find((p) => p.id === currentId);
      if (alive && now) setCurrent((c) => (c?.id === now.id && (c.hasBoard !== now.hasBoard || c.hasSchematic !== now.hasSchematic) ? now : c));
    });
    return () => {
      alive = false;
    };
  }, [currentId, tab]);

  /** Counted, so an answer that comes late never undoes what was pressed after it. */
  const openPressed = useRef(0);
  const tabPressed = useRef(0);
  const openProject = useCallback(
    async (id: string, goTo: Tab = 'overview') => {
      const mine = ++openPressed.current;
      const tabs = tabPressed.current;
      const r = await window.studio.pcb.open(id);
      if (mine !== openPressed.current) return;
      if (isError(r)) return setMessage({ kind: 'error', text: r.error });
      setCurrent(r);
      if (tabs === tabPressed.current) setTab(goTo);
      setRevision((x) => x + 1);
      setMessage(null);
      void refreshList();
    },
    [refreshList],
  );

  const openEditor = async (editor: PcbEditor) => {
    if (!current) return;
    const r = await window.studio.pcb.openEditor(current.id, editor);
    setMessage({ kind: r.ok ? 'info' : 'error', text: r.message });
  };

  const openElsewhere = async () => {
    const r = await window.studio.pcb.openDialog();
    if (!r) return;
    if (isError(r)) return setMessage({ kind: 'error', text: r.error });
    opened(r);
  };
  const importBoard = async () => {
    const r = await window.studio.pcb.importBoard('');
    if (!r) return;
    if (isError(r)) return setMessage({ kind: 'error', text: r.error });
    setMessage({ kind: 'ok', text: `${r.notes.join(' ')} Only the board comes from another tool: draw its schematic here if you want checks against one.` });
    opened(r.project, 'board');
  };
  const importProject = async () => {
    const r = await window.studio.pcb.import('');
    if (!r) return;
    if (isError(r)) return setMessage({ kind: 'error', text: r.error });
    setMessage({ kind: 'ok', text: isOnline ? `Imported "${r.name}" into your account` : `Imported "${r.name}" into the projects folder` });
    opened(r);
  };
  /** Drawing a schematic needs the parts, not the list of projects. */
  const toDraw = (id: Tab) => {
    if (id === 'schematic' && side === 'projects' && !sideOverlays()) setSide('parts');
    setTab(id);
  };
  function opened(p: PcbProjectInfo, goTo: Tab = 'overview') {
    openPressed.current++;
    setCurrent(p);
    toDraw(goTo);
    setRevision((x) => x + 1);
    void refreshList();
  }

  // ── a part dragged from the Parts panel ──
  const dropOn = useRef<DropTarget | null>(null);
  const setDropTarget = useCallback((t: DropTarget | null) => {
    dropOn.current = t;
  }, []);
  const carried = useRef<{ request: PlaceRequest; to: DropTarget | null } | null>(null);
  const [carrying, setCarrying] = useState(false);
  const drag: PartDrag = {
    start: (request) => {
      carried.current = { request, to: null };
      setCarrying(true);
      setPlacing(requestKey(request));
      if (tab !== 'schematic' && tab !== 'board') setTab('schematic');
    },
    move: (x, y) => {
      const c = carried.current;
      const t = dropOn.current;
      if (!c || !t) return false;
      if (!c.to) t.begin(c.request);
      c.to = t;
      return t.over(x, y);
    },
    end: (x, y) => {
      setCarrying(false);
      doneWithSide();
      if (carried.current?.to) dropOn.current?.drop(x, y);
      else setPlacing(null);
      carried.current = null;
    },
    cancel: () => {
      setCarrying(false);
      setPlacing(null);
      if (carried.current?.to) dropOn.current?.cancel();
      carried.current = null;
    },
  };
  const onDrawing = tab === 'schematic' || tab === 'board';
  const sideShown = side && !only ? side : null;
  const openEditors = current ? (['schematic', 'pcb'] as const).filter((e) => editors.has(`${current.id}:${e}`)) : [];

  return (
    <PcbHost.Provider value={host}>
    <div className="modal-backdrop pcb-full">
      <section className={`modal ai-panel pcb-panel${only ? ' only' : ''}`} role="dialog" aria-label="PCB Designer" data-testid="pcb-panel">
        <header className="pcb-head">
          <h2 title={current ? `${current.name}, in the PCB Designer` : undefined}>
            <Pcb className="pcb-app-icon lg" aria-hidden="true" />
            <span>{current ? current.name : 'PCB Designer'}</span>
          </h2>
          <div className="pcb-tabs" role="tablist" aria-label="Views">
            {TABS.map(([id, label]) => {
              const needsProject = id !== 'overview' && id !== 'assistant' && id !== 'calc';
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={tab === id}
                  className={tab === id ? 'on' : ''}
                  disabled={needsProject && !current}
                  title={needsProject && !current ? 'Open or create a project first' : undefined}
                  onClick={() => {
                    tabPressed.current++;
                    toDraw(id);
                    setMessage(null);
                  }}
                  data-testid={`pcb-tab-${id}`}
                >
                  {TAB_ICON[id] && <img className="pcb-app-icon" src={TAB_ICON[id]} alt="" aria-hidden="true" />}
                  {id === 'assistant' && <Assistant className="pcb-app-icon" aria-hidden="true" />}
                  {id === 'overview' && !current ? 'Start' : label}
                </button>
              );
            })}
          </div>
          <div className="pcb-status" data-testid="pcb-status">
            {openEditors.map((e) => (
              <span key={e}>{e === 'pcb' ? 'PCB editor open' : 'Schematic editor open'}</span>
            ))}
            <span className={`pcb-engine${kicadReady || isOnline ? ' ok' : status === null ? '' : ' off'}`} data-testid="pcb-engine" title={kicadReady && status?.version ? `PCB engine ${status.version}` : isOnline ? 'Your work is saved in your Tariro account' : undefined}>
              <i className="pcb-ring" aria-hidden="true" />
              <span>{status === null ? 'Starting' : isOnline ? 'Saved in your account' : kicadReady ? 'PCB engine ready' : 'PCB engine not installed'}</span>
            </span>
          </div>
          <button type="button" className={`btn ghost icon-only${only ? ' on' : ''}`} onClick={() => setOnly(!only)} aria-pressed={only} aria-label={only ? 'Show the panels' : 'Hide the panels'} data-tip={only ? 'Show the panels' : 'Hide the panels'} data-keys="Ctrl \\" data-testid="pcb-only">
            {only ? <Minimize className="icon" /> : <Maximize className="icon" />}
          </button>
          <button type="button" className="btn ghost icon-only" onClick={onClose} aria-label="Close the PCB Designer" data-testid="pcb-close">
            <X className="icon" />
          </button>
        </header>
        <div className={`pcb-body${sideShown ? '' : ' no-side'}`}>
          <nav className="pcb-rail" aria-label="Panels">
            {(
              [
                ['projects', 'Projects', FolderOpen],
                ['parts', 'Parts', Cpu],
                ['history', 'History', History],
              ] as const
            ).map(([id, label, Icon]) => (
              <button key={id} type="button" className={sideShown === id ? 'on' : ''} aria-pressed={sideShown === id} onClick={() => showSide(sideShown === id ? null : id)} data-testid={`pcb-rail-${id}`} data-tip={sideShown === id ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`} data-keys={side === id ? '[' : undefined}>
                <Icon className="icon" aria-hidden="true" />
                <span>{label}</span>
              </button>
            ))}
          </nav>
          {sideShown && !carrying && <button type="button" className="pcb-side-shade" onClick={() => setSide(null)} aria-label="Close the panel" tabIndex={-1} />}
          {sideShown && (
            <aside className={`pcb-side${carrying ? ' carrying' : ''}`} aria-label={sideShown}>
              <header className="pcb-side-head">
                <h3>{sideShown === 'projects' ? 'Projects' : sideShown === 'parts' ? 'Parts' : 'History'}</h3>
                <button type="button" className="btn ghost small icon-only" onClick={() => setSide(null)} aria-label="Fold this panel away" data-tip="Fold away" data-keys="[" data-testid="pcb-side-fold">
                  <PanelLeftClose className="icon sm" />
                </button>
              </header>
              {sideShown === 'projects' && (
                <Explorer
                  list={list}
                  current={current}
                  onOpen={(id) => {
                    doneWithSide();
                    void openProject(id);
                  }}
                  onNew={() => {
                    doneWithSide();
                    openPressed.current++;
                    setCurrent(null);
                    setTab('overview');
                  }}
                  onOpenElsewhere={() => void openElsewhere()}
                  onImport={() => void importProject()}
                  onChanged={refreshList}
                  onMessage={setMessage}
                />
              )}
              {sideShown === 'parts' && (
                <PartsPanel
                  status={status}
                  place={!current ? null : tab === 'board' ? 'board' : 'schematic'}
                  placing={placing}
                  focus={partsFocus}
                  onPlace={(r) => {
                    doneWithSide();
                    if (!onDrawing) setTab('schematic');
                    setPlacing(requestKey(r));
                    setPlaceRequest(r);
                  }}
                  drag={drag}
                />
              )}
              {sideShown === 'history' && <HistoryPanel project={current} revision={revision} onMessage={setMessage} onRestored={() => setRevision((x) => x + 1)} />}
            </aside>
          )}
          <div className="pcb-main">
            {message && (
              <div className={`pcb-message ${message.kind}`}>
                <Note kind={message.kind}>{message.text}</Note>
                <button type="button" className="btn ghost small icon-only" onClick={() => setMessage(null)} aria-label="Dismiss">
                  <X className="icon sm" />
                </button>
              </div>
            )}
            <div className={`pcb-content${CANVAS_TABS.includes(tab) ? ' canvas' : ''}`}>
              {tab === 'overview' &&
                (current ? (
                  <ProjectOverview
                    project={current}
                    editors={editors}
                    kicadReady={kicadReady}
                    onEdit={openEditor}
                    onGo={toDraw}
                    onRemoved={(error) => {
                      if (error) return setMessage({ kind: 'error', text: error });
                      setCurrent(null);
                      setMessage({ kind: 'ok', text: 'Project removed' });
                      void refreshList();
                    }}
                  />
                ) : (
                  <Dashboard
                    status={status}
                    folders={list.folders}
                    recent={recent}
                    onRefreshStatus={async () => setStatus(await window.studio.pcb.status(true))}
                    onOpen={(id) => void openProject(id)}
                    onOpenElsewhere={() => void openElsewhere()}
                    onImport={() => void importProject()}
                    onImportBoard={() => void importBoard()}
                    onAssistant={() => setTab('assistant')}
                    onCreated={(p, generated) => {
                      opened(p, 'schematic');
                      setMessage(generated.length ? { kind: 'warn', text: `Project created. ${generated.length} part${generated.length === 1 ? ' uses' : 's use'} a symbol or footprint that Tariro drew, because the component libraries have none for ${generated.length === 1 ? 'it' : 'them'}: check ${generated.length === 1 ? 'it' : 'them'} against the datasheet` } : { kind: 'ok', text: 'Project created' });
                    }}
                    onMessage={setMessage}
                  />
                ))}
              {tab === 'schematic' && current && (
                <SchematicEditor
                  key={current.id}
                  project={current}
                  revision={revision}
                  kicadReady={kicadReady}
                  editing={editors.has(`${current.id}:schematic`)}
                  onOpenFullEditor={() => void openEditor('schematic')}
                  placeRequest={placeRequest}
                  onPlaceTaken={() => setPlaceRequest(null)}
                  onPlacingDone={onPlacingDone}
                  onFindParts={findParts}
                  onDropTarget={setDropTarget}
                  details={details && !only}
                  onDetails={showDetails}
                  probe={probe?.from === 'board' ? probe : null}
                  onProbe={probeFrom('schematic')}
                  onToBoard={() => {
                    setMessage(null);
                    setUpdateBoard(true);
                    setTab('board');
                  }}
                />
              )}
              {tab === 'board' && current && (
                <BoardTab
                  project={current} revision={revision} kicadReady={kicadReady} onEdit={() => void openEditor('pcb')} editing={editors.has(`${current.id}:pcb`)} log={log} routing={routing} onRouting={setRouting} onApplied={() => setRevision((x) => x + 1)} onGoRules={() => setTab('rules')} onBoard={onBoard} threeD={threeD} onThreeD={() => setThreeD((x) => !x)} probe={probe?.from === 'schematic' ? probe : null} onProbe={probeFrom('board')} updateRequest={updateBoard} onUpdateTaken={onUpdateTaken}
                  placeRequest={placeRequest}
                  onPlaceTaken={() => setPlaceRequest(null)}
                  onPlacingDone={onPlacingDone}
                  onFindParts={findParts}
                  onDropTarget={setDropTarget}
                  details={details && !only}
                  onDetails={showDetails}
                />
              )}
              {tab === '3d' && current && <ThreeDTab project={current} revision={revision} kicadReady={kicadReady} dark={theme === 'dark'} onUseOnBench={onUseOnBench} onWindow={() => {
                setThreeD(true);
                setTab('board');
              }} />}
              {tab === 'rules' && current && <RulesTab project={current} revision={revision} kicadReady={kicadReady} editing={editors.has(`${current.id}:pcb`)} onEdit={() => void openEditor('pcb')} />}
              {tab === 'checks' && current && <ChecksTab project={current} kicadReady={kicadReady} />}
              {tab === 'export' && current && (
                <ExportTab
                  project={current}
                  kicadReady={kicadReady}
                  log={log}
                  editing={editors.has(`${current.id}:pcb`)}
                  onGo={(t) => {
                    if (t === 'board') setRouting(true);
                    setTab(t);
                  }}
                />
              )}
              {tab === 'calc' && <Calculators />}
              {tab === 'assistant' && <AssistantTab project={current} kicadReady={kicadReady} desktop={!!status?.root} folders={list.folders} onCreated={(p) => opened(p, 'schematic')} onMessage={setMessage} />}
            </div>
          </div>
        </div>
        {threeD && current && <Window3D key={current.id} project={current} revision={revision} live={live?.id === current.id && (tab === 'board' || live.revision === revision) ? live.root : null} aside={tab === '3d'} dark={theme === 'dark'} onClose={closeThreeD} />}
      </section>
    </div>
    </PcbHost.Provider>
  );
}

// ───────────────────────── explorer ─────────────────────────

function Explorer(props: {
  list: { root: string; folders: string[]; projects: PcbProjectInfo[] };
  current: PcbProjectInfo | null;
  onOpen(id: string): void;
  onNew(): void;
  onOpenElsewhere(): void;
  onImport(): void;
  onChanged(): void;
  onMessage(m: { kind: 'error' | 'ok' | 'info'; text: string }): void;
}) {
  const { list, current } = props;
  const { online } = usePcbHost();
  const [filter, setFilter] = useState('');
  const groups = useMemo(() => {
    const f = filter.trim().toLowerCase();
    const shown = list.projects.filter((p) => !f || p.name.toLowerCase().includes(f));
    const out: Array<[string, PcbProjectInfo[]]> = [['', shown.filter((p) => !p.folder && !p.external)]];
    for (const folder of list.folders) out.push([folder, shown.filter((p) => p.folder === folder)]);
    const ext = shown.filter((p) => p.external);
    if (ext.length) out.push(['Opened from elsewhere', ext]);
    return out;
  }, [list, filter]);

  const newFolder = async () => {
    const name = window.prompt('Folder name');
    if (!name) return;
    const r = await window.studio.pcb.createFolder(name);
    if (isError(r)) props.onMessage({ kind: 'error', text: r.error });
    props.onChanged();
  };
  return (
    <div className="pcb-explorer" data-testid="pcb-explorer">
      <button type="button" className="btn primary pcb-new-btn" onClick={props.onNew} data-testid="pcb-new">
        <FilePlus className="icon sm" aria-hidden="true" />
        New project
      </button>
      <div className="pcb-explorer-actions">
        {!online && (
          <button type="button" className="btn small" onClick={props.onOpenElsewhere} data-tip="Open a PCB project where it is">
            <FolderOpen className="icon sm" aria-hidden="true" />
            Open
          </button>
        )}
        <button type="button" className="btn small" onClick={props.onImport} data-tip={online ? 'Bring in a project from this device (a project .zip, a board or a schematic)' : 'Copy a PCB project into Tariro PCB'} data-testid="pcb-import">
          <Upload className="icon sm" aria-hidden="true" />
          Import
        </button>
      </div>
      <div className="pcb-explorer-head">
        <span>Projects</span>
        <button type="button" className="btn ghost small icon-only" onClick={() => void newFolder()} aria-label="New folder" data-tip="New folder">
          <Plus className="icon sm" aria-hidden="true" />
        </button>
      </div>
      {list.projects.length > 5 && (
        <label className="pcb-search">
          <Search className="icon sm" aria-hidden="true" />
          <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find" aria-label="Find a project" />
        </label>
      )}
      <div className="pcb-tree">
        {groups.map(([folder, projects]) =>
          folder === '' && !projects.length ? null : (
            <div key={folder || '(none)'} className="pcb-folder">
              {folder && <div className="pcb-folder-name">{folder}</div>}
              {projects.map((p) => (
                <div key={p.id} className={`pcb-project-row${current?.id === p.id ? ' on' : ''}`}>
                  <button type="button" className="pcb-project-btn" onClick={() => props.onOpen(p.id)} title={p.path} data-testid="pcb-project">
                    <CircuitBoard className="icon sm" aria-hidden="true" />
                    <span>{p.name}</span>
                  </button>
                  {!p.external && list.folders.length > 0 && (
                    <select
                      className="pcb-move"
                      value={p.folder}
                      aria-label={`Move ${p.name} to a folder`}
                      onChange={async (e) => {
                        const r = await window.studio.pcb.move(p.id, e.target.value);
                        if (isError(r)) props.onMessage({ kind: 'error', text: r.error });
                        props.onChanged();
                      }}
                    >
                      <option value="">No folder</option>
                      {list.folders.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              ))}
              {folder && !projects.length && <p className="pcb-empty">Empty folder</p>}
            </div>
          ),
        )}
        {!list.projects.length && <p className="pcb-empty">No projects yet. Start one from a template, or {online ? 'import' : 'open'} a PCB project you already have</p>}
      </div>
    </div>
  );
}

// ───────────────────────── dashboard ─────────────────────────

/**
 * The PCB engine, set up and kept up to date by Tariro Studio itself: on Linux (from Flatpak) and
 * Windows (its own installer) it installs by itself after the app opens (this shows how far it is, and
 * lets it be stopped or tried again); with Flatpak missing it can install Flatpak through the system's
 * password prompt. On macOS, for now, the engine is installed by hand.
 */
function KicadMissing({ status, onRefresh }: { status: KicadStatus | null; onRefresh?: () => void }) {
  const [setup, setSetup] = useState<EngineSetupState | null>(null);
  const refresh = useRef(onRefresh);
  useEffect(() => {
    refresh.current = onRefresh;
  }, [onRefresh]);
  useEffect(() => {
    let alive = true;
    void window.studio.pcb.engineSetupState().then((s) => alive && setSetup(s));
    const off = window.studio.pcb.onEngineSetup((s) => {
      setSetup(s);
      if (s.phase === 'done') refresh.current?.();
    });
    return () => {
      alive = false;
      off();
    };
  }, []);
  const ready = !!status && status.found && !status.problem;
  if (!status || status.online) return null;
  if (ready) {
    if (setup?.phase === 'installing' && !setup.installingModels) return <EngineProgress setup={setup} what="new version of the PCB engine" />;
    if (setup?.outdated && setup.phase !== 'manual')
      return (
        <Note kind="info">
          <span>{setup.phase === 'failed' ? `The PCB engine could not be updated. ${setup.error ?? ''}` : 'A newer version of the PCB engine is ready to download. This one still works.'}</span>{' '}
          <button type="button" className="btn small" onClick={() => void window.studio.pcb.engineSetup({ models: false })} data-testid="pcb-engine-update">
            {setup.phase === 'failed' ? 'Try again' : 'Update the PCB engine'}
          </button>
        </Note>
      );
    // The engine is here; the 3D part models are a separate, large download.
    if (!setup || status.libraries.models || setup.phase === 'manual') return null;
    if (setup.phase === 'installing' && setup.installingModels) return <EngineProgress setup={setup} what="3D part models" />;
    return (
      <Note kind="info">
        <span>The 3D view shows boards without their parts’ 3D models until they are added (about 3 GB).</span>{' '}
        <button type="button" className="btn small" onClick={() => void window.studio.pcb.engineSetup({ models: true })} data-testid="pcb-engine-models">
          Add the 3D part models
        </button>
      </Note>
    );
  }
  // A phone, a tablet or a browser: the engine cannot be installed here, so nothing asks for it.
  if (!status.root)
    return (
      <Note kind="info">
        <strong>{status.problem ?? 'On this device: the Assistant and the calculators'}</strong>
        <p>Until then the Assistant and the calculators work here, and a design the Assistant makes downloads as a project.</p>
        {onRefresh && (
          <button type="button" className="btn small" onClick={onRefresh}>
            Look again
          </button>
        )}
      </Note>
    );
  if (setup?.phase === 'installing') return <EngineProgress setup={setup} what="PCB engine" />;
  if (setup && setup.phase !== 'manual') {
    return (
      <Note kind={setup.phase === 'failed' ? 'error' : 'warn'}>
        <strong>{setup.phase === 'needs-flatpak' ? 'The PCB engine needs Flatpak, which this computer does not have yet' : setup.phase === 'failed' ? 'The PCB engine could not be set up' : 'The PCB engine is not set up yet'}</strong>
        {setup.error && <p>{setup.error}</p>}
        <p>{setup.phase === 'needs-flatpak' ? 'Tariro Studio sets the engine up by itself once Flatpak is installed (the Tariro Studio .deb package brings it along).' : 'Tariro Studio downloads and installs it by itself (1 to 1.5 GB, once). The Assistant can design circuits without it.'}</p>
        <div className="pcb-row">
          {setup.phase === 'needs-flatpak' ? (
            setup.canInstallFlatpak && (
              <button type="button" className="btn small primary" onClick={() => void window.studio.pcb.engineInstallFlatpak()} data-testid="pcb-engine-flatpak">
                Install Flatpak and the engine
              </button>
            )
          ) : (
            <button type="button" className="btn small primary" onClick={() => void window.studio.pcb.engineSetup({ models: false })} data-testid="pcb-engine-setup">
              <Download className="icon sm" aria-hidden="true" />
              {setup.phase === 'failed' || setup.phase === 'cancelled' ? 'Try again' : 'Set up the PCB engine'}
            </button>
          )}
          {onRefresh && (
            <button type="button" className="btn small" onClick={onRefresh} data-testid="pcb-look-again">
              Look again
            </button>
          )}
        </div>
      </Note>
    );
  }
  return (
    <Note kind="warn">
      <strong>{status.found ? 'The PCB engine needs updating' : 'The PCB engine is needed for editing, checks and exports'}</strong>
      <p>{status.problem}</p>
      <p>On this system it is not yet set up by Tariro Studio: install it once and Tariro Studio finds it by itself. The Assistant can still design circuits and download them as project files without it.</p>
      <div className="pcb-row">
        <a className="btn small" href="https://www.kicad.org/download/" target="_blank" rel="noreferrer">
          <Download className="icon sm" aria-hidden="true" />
          Download the PCB engine
        </a>
        {onRefresh && (
          <button type="button" className="btn small" onClick={onRefresh} data-testid="pcb-look-again">
            Look again
          </button>
        )}
      </div>
    </Note>
  );
}

function EngineProgress({ setup, what }: { setup: EngineSetupState; what: string }) {
  const pct = setup.steps && setup.step ? ((setup.step - 1 + (setup.percent ?? 0) / 100) / setup.steps) * 100 : setup.percent;
  return (
    <Note kind="info">
      <div className="pcb-engine-setup" data-testid="pcb-engine-progress">
        <strong>
          Setting up the {what}
          {setup.downloadMb ? ` (${setup.downloadMb >= 1000 ? `${(setup.downloadMb / 1000).toFixed(1)} GB` : `${setup.downloadMb} MB`} to download)` : ''}…
        </strong>
        <progress max={100} value={pct ?? undefined} aria-label={`Setting up the ${what}`} />
        <small>{setup.detail ?? 'Starting…'} You can keep working; the PCB Designer is ready when this finishes.</small>
        {setup.canStop !== false && (
          <div className="pcb-row">
            <button type="button" className="btn small" onClick={() => void window.studio.pcb.engineSetupCancel()}>
              Stop
            </button>
          </div>
        )}
      </div>
    </Note>
  );
}

function Dashboard(props: {
  status: KicadStatus | null;
  folders: string[];
  recent: PcbProjectInfo[];
  onRefreshStatus(): void;
  onOpen(id: string): void;
  onOpenElsewhere(): void;
  onImport(): void;
  onImportBoard(): void;
  onAssistant(): void;
  onCreated(p: PcbProjectInfo, generated: string[]): void;
  onMessage(m: { kind: 'error'; text: string }): void;
}) {
  const [name, setName] = useState('My board');
  const [folder, setFolder] = useState('');
  const [busy, setBusy] = useState<PcbTemplate | null>(null);
  const create = async (template: PcbTemplate) => {
    setBusy(template);
    const r = await window.studio.pcb.create({ name, folder, template });
    setBusy(null);
    if (isError(r)) return props.onMessage({ kind: 'error', text: r.error });
    props.onCreated(r.project, r.generated);
  };
  const desktop = props.status?.root !== '';
  const { online } = usePcbHost();
  return (
    <div className="pcb-dashboard" data-testid="pcb-dashboard">
      <KicadMissing status={props.status} onRefresh={props.onRefreshStatus} />
      <section className="pcb-quick" aria-label="Quick start">
        <button type="button" className="pcb-quick-item" onClick={props.onAssistant} data-testid="pcb-quick-assistant">
          <Assistant className="pcb-app-icon xl" aria-hidden="true" />
          <span>
            <strong>Design with the Assistant</strong>
            <span>Describe a board in plain words and get a first schematic and layout</span>
          </span>
        </button>
        {desktop && (
          <>
            {!online && (
              <button type="button" className="pcb-quick-item" onClick={props.onOpenElsewhere}>
                <span className="pcb-quick-icon">
                  <FolderOpen className="icon" aria-hidden="true" />
                </span>
                <span>
                  <strong>Open a project</strong>
                  <span>Work on a project where it is saved</span>
                </span>
              </button>
            )}
            <button type="button" className="pcb-quick-item" onClick={props.onImport}>
              <span className="pcb-quick-icon">
                <Upload className="icon" aria-hidden="true" />
              </span>
              <span>
                <strong>Import a project</strong>
                <span>{online ? 'From this device: a project .zip, a board or a schematic' : 'Copy a project into your Tariro PCB folder'}</span>
              </span>
            </button>
            {!online && (
              <button type="button" className="pcb-quick-item" onClick={props.onImportBoard} data-testid="pcb-import-board">
                <span className="pcb-quick-icon">
                  <CircuitBoard className="icon" aria-hidden="true" />
                </span>
                <span>
                  <strong>Board from another tool</strong>
                  <span>Altium, Eagle, PADS, CADSTAR, P-CAD or Fabmaster</span>
                </span>
              </button>
            )}
          </>
        )}
      </section>
      {desktop && (
        <section className="pcb-new">
          <div className="pcb-new-head">
            <h3>Start from an example board</h3>
            <label className="pcb-field">
              Name
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} data-testid="pcb-new-name" />
            </label>
            <label className="pcb-field">
              Folder
              <select value={folder} onChange={(e) => setFolder(e.target.value)}>
                <option value="">No folder</option>
                {props.folders.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="pcb-sub">Pick a starting board. Each one is a complete project: schematic, placed board and libraries</p>
          <div className="pcb-templates">
            {PCB_TEMPLATES.map((t) => (
              <button key={t.id} type="button" className="pcb-template" onClick={() => void create(t.id)} disabled={!!busy || !name.trim()} data-testid={`pcb-template-${t.id}`}>
                <BoardThumb template={t.id} />
                <strong>{busy === t.id ? 'Creating' : t.name}</strong>
                <span>{t.description}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      {props.recent.length > 0 && (
        <section className="pcb-card">
          <h3>Recently opened</h3>
          <ul className="pcb-list">
            {props.recent.map((p) => (
              <li key={p.id}>
                <button type="button" className="pcb-link" onClick={() => props.onOpen(p.id)}>
                  {p.name}
                </button>
                <span className="muted">{when(p.modifiedAt)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="pcb-card pcb-how">
        <h3>From idea to board</h3>
        <ol className="pcb-steps">
          <li>Create a project, or ask the Assistant to design one, and open the <strong>schematic editor</strong> to draw and edit the circuit.</li>
          <li>Press <strong>Make the PCB</strong>: every part goes on the board. Place them, route tracks (X) and add vias (V).</li>
          <li>Look at the board in <strong>3D view</strong>, or keep the <strong>3D window</strong> open beside the layout: it follows what you change.</li>
          <li>Run <strong>ERC and DRC</strong> in Checks until there are no errors, then make the <strong>fabrication files</strong> in Export.</li>
        </ol>
      </section>
    </div>
  );
}

// ───────────────────────── project overview ─────────────────────────

function ProjectOverview({ project, editors, kicadReady, onEdit, onGo, onRemoved }: { project: PcbProjectInfo; editors: Set<string>; kicadReady: boolean; onEdit(e: PcbEditor): void; onGo(t: Tab): void; onRemoved(error?: string): void }) {
  const [files, setFiles] = useState<Array<{ name: string; size: number; modifiedAt: string }>>([]);
  const [confirmTrash, setConfirmTrash] = useState(false);
  useEffect(() => {
    void window.studio.pcb.files(project.id).then((r) => setFiles(isError(r) ? [] : r));
  }, [project]);
  const { online } = usePcbHost();
  const running = (e: PcbEditor) => editors.has(`${project.id}:${e}`);
  return (
    <div className="pcb-overview">
      <section className="pcb-card">
        <h3>{project.name}</h3>
        {!online && <p className="muted">{project.path}</p>}
        {online ? (
          <>
            <div className="pcb-row wrap">
              <button type="button" className="btn primary" onClick={() => onGo('schematic')} data-testid="pcb-edit-schematic">
                <img className="pcb-app-icon" src={schematicIcon} alt="" aria-hidden="true" />
                Edit schematic
              </button>
              <button type="button" className="btn primary" onClick={() => onGo('board')} data-testid="pcb-edit-board">
                <CircuitBoard className="icon sm" aria-hidden="true" />
                Edit PCB layout
              </button>
            </div>
            <p className="pcb-hint">Your work is saved to your account as you draw. Sign in on any computer, tablet or phone to carry on from there.</p>
          </>
        ) : (
          <>
        <div className="pcb-row wrap">
          <button type="button" className="btn primary" disabled={!kicadReady || !project.hasSchematic} onClick={() => onEdit('schematic')} data-testid="pcb-edit-schematic">
            <img className="pcb-app-icon" src={schematicIcon} alt="" aria-hidden="true" />
            {running('schematic') ? 'Schematic Editor is open' : 'Edit schematic'}
          </button>
          <button type="button" className="btn primary" disabled={!kicadReady || !project.hasBoard} onClick={() => onEdit('pcb')} data-testid="pcb-edit-board">
            <CircuitBoard className="icon sm" aria-hidden="true" />
            {running('pcb') ? 'PCB Editor is open' : 'Edit PCB layout'}
          </button>
          <button type="button" className="btn" disabled={!kicadReady} onClick={() => onEdit('project')}>
            Open project manager
          </button>
          <button type="button" className="btn ghost" onClick={() => void window.studio.pcb.reveal(project.id, 'project')}>
            <FolderOpen className="icon sm" aria-hidden="true" />
            Show files
          </button>
        </div>
        <p className="pcb-hint">The editors open in their own window with every tool: symbols, wires, labels, annotation, properties, footprints, layers, tracks, vias, zones and board setup. When you save there, this window updates.</p>
          </>
        )}
      </section>
      <div className="pcb-grid2">
        <section className="pcb-card">
          <h3>Next steps</h3>
          <ul className="pcb-list">
            <li>
              <button type="button" className="pcb-link" onClick={() => onGo('schematic')}>Look at the schematic</button>
            </li>
            <li>
              <button type="button" className="pcb-link" onClick={() => onGo('checks')}>Run ERC and DRC</button>
            </li>
            <li>
              <button type="button" className="pcb-link" onClick={() => onGo('3d')}>See the board in 3D</button>
            </li>
            <li>
              <button type="button" className="pcb-link" onClick={() => onGo('export')}>Make manufacturing files</button>
            </li>
          </ul>
        </section>
        <section className="pcb-card">
          <h3>Files</h3>
          <ul className="pcb-files">
            {files.map((f) => (
              <li key={f.name}>
                <span>{f.name}</span>
                <span className="muted">{f.size < 1024 ? `${f.size} B` : `${Math.round(f.size / 1024)} KB`}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
      <section className="pcb-card">
        {confirmTrash ? (
          <div className="pcb-row wrap">
            <span>{online ? 'Delete this project and all its earlier versions from your account? This cannot be undone.' : project.external ? 'Remove this project from the list? Its files stay where they are.' : 'Move this project folder to the computer\'s trash? You can restore it from there.'}</span>
            <button
              type="button"
              className="btn danger small"
              onClick={async () => {
                const r = await window.studio.pcb.trash(project.id);
                setConfirmTrash(false);
                onRemoved(isError(r) ? r.error : undefined);
              }}
            >
              {online ? 'Delete for good' : project.external ? 'Remove from list' : 'Move to trash'}
            </button>
            <button type="button" className="btn small" onClick={() => setConfirmTrash(false)}>
              Cancel
            </button>
          </div>
        ) : (
          <button type="button" className="btn ghost small" onClick={() => setConfirmTrash(true)}>
            {online ? 'Delete project…' : project.external ? 'Remove from list…' : 'Move project to trash…'}
          </button>
        )}
      </section>
    </div>
  );
}

// ───────────────────────── schematic & board ─────────────────────────

function BoardTab(props: { project: PcbProjectInfo; revision: number; kicadReady: boolean; onEdit(): void; editing: boolean; log: string[]; routing: boolean; onRouting(on: boolean): void; onApplied(): void; onGoRules(): void; onBoard(root: SExpr[]): void; threeD: boolean; onThreeD(): void; probe: BoardProbe | null; onProbe(refs: string[]): void; updateRequest: boolean; onUpdateTaken(): void } & DrawingPanels) {
  const { project, revision, kicadReady, onEdit, editing, routing } = props;
  return (
    <div className="pcb-stage">
      <div className={`pcb-board-work${routing ? ' with-tool' : ''}`}>
        <BoardEditor key={project.id} project={project} revision={revision} kicadReady={kicadReady} editing={editing} onOpenFullEditor={onEdit} onEngineAutoroute={() => props.onRouting(true)} onGoRules={props.onGoRules} onBoard={props.onBoard} threeD={props.threeD} onThreeD={props.onThreeD} probe={props.probe} onProbe={props.onProbe} updateRequest={props.updateRequest} onUpdateTaken={props.onUpdateTaken} placeRequest={props.placeRequest} onPlaceTaken={props.onPlaceTaken} onPlacingDone={props.onPlacingDone} onFindParts={props.onFindParts} onDropTarget={props.onDropTarget} details={props.details} onDetails={props.onDetails} />
        {routing && kicadReady && project.hasBoard && <AutoroutePanel project={project} editing={editing} log={props.log} onClose={() => props.onRouting(false)} onApplied={props.onApplied} />}
      </div>
    </div>
  );
}

/** The saved board made ready for 3D in the page: no engine, so it is there at once. */
async function savedBoard3D(project: PcbProjectInfo, online: boolean): Promise<BoardData | { error: string }> {
  // Online, reading the board to edit it marks what the next save replaces: the 3D view only looks.
  if (online) return window.studio.pcb.model3d(project.id);
  const r = await window.studio.pcb.boardRead(project.id);
  if (isError(r)) return r;
  try {
    return pcbLayout.boardDrawings(r.text);
  } catch (e) {
    return { error: `The board could not be drawn: ${(e as Error).message}` };
  }
}

/** The 3D window's board: what is on the layout now, a moment after it changes. */
function Window3D({ project, revision, live: root, aside, dark, onClose }: { project: PcbProjectInfo; revision: number; /** Null when what was last on the layout is no longer what is saved. */ live: SExpr[] | null; aside: boolean; dark: boolean; onClose(): void }) {
  const { online } = usePcbHost();
  const [drawn, setDrawn] = useState<{ of: SExpr[]; data: BoardData | { error: string } } | null>(null);
  const saved = useLoaded(root || !project.hasBoard ? null : `${project.id}|${revision}`, () => savedBoard3D(project, online));
  const first = !drawn;
  useEffect(() => {
    if (!root) return;
    const t = setTimeout(
      () => {
        try {
          setDrawn({ of: root, data: pcbLayout.boardDrawings(root) });
        } catch (e) {
          setDrawn({ of: root, data: { error: `The board could not be drawn: ${(e as Error).message}` } });
        }
      },
      first ? 0 : 500,
    );
    return () => clearTimeout(t);
  }, [root, first]);
  const data = root ? (drawn?.data ?? null) : project.hasBoard ? saved : { error: 'There is no board yet.' };
  return (
    <Suspense fallback={null}>
      <Board3DWindow name={project.name} data={data} dark={dark} aside={aside} onClose={onClose} />
    </Suspense>
  );
}

function ThreeDTab({ project, revision, kicadReady, dark, onUseOnBench, onWindow }: { project: PcbProjectInfo; revision: number; kicadReady: boolean; dark: boolean; onUseOnBench?: ((part: CustomPart) => void) | undefined; onWindow(): void }) {
  const { online } = usePcbHost();
  const key = project.hasBoard ? `${project.id}|${revision}` : null;
  // Tariro's own board is there at once; the engine's, with the makers' part models, takes its place when it is ready.
  const own = useLoaded(key, () => savedBoard3D(project, online));
  const engine = useLoaded(kicadReady ? key : null, () => window.studio.pcb.model3d(project.id));
  const detailed = engine && !isError(engine) ? engine : null;
  const waiting = kicadReady && !!key && engine === null;
  const model = detailed ?? own;
  const [view, setView] = useState<'top' | 'bottom' | 'iso'>('iso');
  const [showParts, setShowParts] = useState(true);
  const options3d = useMemo(() => ({ parts: showParts }), [showParts]);
  const [render, setRender] = useState<{ url: string } | { error: string } | 'busy' | null>(null);
  // What "Use on the workbench" made, for this board as it is now (a new revision starts again).
  const benchKey = `${project.id}|${revision}`;
  const [benchFor, setBenchFor] = useState<{ key: string; state: { busy: true } | { part: CustomPart; notes: string[] } | { error: string } } | null>(null);
  const bench = benchFor?.key === benchKey ? benchFor.state : null;
  const setBench = (state: NonNullable<typeof bench>) => setBenchFor({ key: benchKey, state });
  useEffect(() => () => void (render && typeof render === 'object' && 'url' in render && URL.revokeObjectURL(render.url)), [render]);
  const ray = async (side: 'top' | 'bottom') => {
    setRender('busy');
    const r = await window.studio.pcb.render(project.id, side);
    setRender(isError(r) ? r : { url: URL.createObjectURL(new Blob([r.png as Uint8Array<ArrayBuffer>], { type: 'image/png' })) });
  };
  /** Make the board a workbench part, keep it in My parts (a new version of it, if it is there) and offer the bench. */
  const toBench = async () => {
    if (!model || isError(model)) return;
    setBench({ busy: true });
    try {
      const [{ boardBenchPart, boardPartId }, lib] = await Promise.all([import('./benchPart'), import('../parts/partLibrary')]);
      const previous = (await lib.getPart(boardPartId(project)))?.part;
      const made = await boardBenchPart(project, model, previous);
      await lib.savePart(made.part);
      setBench(made);
    } catch (e) {
      setBench({ error: e instanceof Error ? e.message : String(e) });
    }
  };
  const ready = !!model && !isError(model);
  return (
    <div className="pcb-stage">
      <div className="pcb-toolbar">
        <div className="segmented small" role="tablist" aria-label="View">
          {(['iso', 'top', 'bottom'] as const).map((v) => (
            <button key={v} type="button" className={view === v ? 'on' : ''} onClick={() => setView(v)}>
              {v === 'iso' ? '3D' : v === 'top' ? 'Top' : 'Bottom'}
            </button>
          ))}
        </div>
        <label className="pcb-check">
          <input type="checkbox" checked={showParts} onChange={(e) => setShowParts(e.target.checked)} data-testid="pcb-3d-parts" /> Parts
        </label>
        <button type="button" className="btn small" onClick={onWindow} disabled={!project.hasBoard} data-tip="Keep the 3D board beside the PCB layout: it follows what you change there" data-testid="pcb-3d-window">
          <AppWindow className="icon sm" />
          Open beside the layout
        </button>
        {!online && (
          <>
            <button type="button" className="btn small" onClick={() => void ray('top')} disabled={!kicadReady || render === 'busy'}>
              Ray-traced picture (top)
            </button>
            <button type="button" className="btn small" onClick={() => void ray('bottom')} disabled={!kicadReady || render === 'busy'}>
              (bottom)
            </button>
          </>
        )}
        <button type="button" className="btn small primary" onClick={() => void toBench()} disabled={!ready || waiting || (!!bench && 'busy' in bench)} data-tip="Make this board a part for the workbench: wire it to a board and breadboard and run it in your projects" data-testid="pcb-3d-to-bench">
          Use on the workbench
        </button>
        <span className="muted">{waiting ? 'Getting the detailed part models…' : 'Drag to rotate, scroll to zoom, right-drag to pan, click a part to name it.'}</span>
      </div>
      {bench && (
        <div className="pcb-bench-result" data-testid="pcb-3d-bench-result">
          {'busy' in bench ? (
            <Busy text="Making the workbench part…" />
          ) : 'error' in bench ? (
            <Note kind="error">{bench.error}</Note>
          ) : (
            <Note kind="ok">
              <strong>{bench.part.name}</strong> (version {bench.part.version}) is in My parts on the workbench, with {bench.part.pins.length} pin{bench.part.pins.length === 1 ? '' : 's'}
              {bench.part.behaviour.model === 'circuit' && bench.part.behaviour.parts.length ? ` and ${bench.part.behaviour.parts.map((p) => p.ref).join(', ')} working in the simulator` : ''}.{' '}
              {bench.notes.join(' ')}
              {onUseOnBench && (
                <>
                  {' '}
                  <button type="button" className="btn small primary" onClick={() => onUseOnBench(bench.part)} data-testid="pcb-3d-open-bench">
                    Put it on the workbench
                  </button>
                </>
              )}
            </Note>
          )}
        </div>
      )}
      {!project.hasBoard ? (
        <Note kind="info">There is no board yet.</Note>
      ) : model === null ? (
        <Busy text="Building the board…" />
      ) : isError(model) ? (
        <Note kind="error">{model.error}</Note>
      ) : (
        <Suspense fallback={<Busy text="Loading the 3D view…" />}>
          <Board3D data={model} view={view} dark={dark} options={options3d} />
        </Suspense>
      )}
      {render === 'busy' && <Busy text="Ray-tracing the board…" />}
      {render && typeof render === 'object' && ('error' in render ? <Note kind="error">{render.error}</Note> : <img className="pcb-render" src={render.url} alt="Ray-traced board" />)}
    </div>
  );
}

// ───────────────────────── checks ─────────────────────────

function ReportView({ report }: { report: CheckReport }) {
  const groups = useMemo(() => {
    const m = new Map<string, CheckReport['violations']>();
    for (const v of report.violations) m.set(v.type, [...(m.get(v.type) ?? []), v]);
    return [...m.entries()].sort((a, b) => (a[1][0]!.severity === 'error' ? 0 : 1) - (b[1][0]!.severity === 'error' ? 0 : 1));
  }, [report]);
  return (
    <div className="pcb-report" data-testid={`pcb-report-${report.kind}`}>
      <p className={`pcb-summary ${report.errors ? 'bad' : 'good'}`}>
        {report.kind.toUpperCase()}: {report.errors} error{report.errors === 1 ? '' : 's'}, {report.warnings} warning{report.warnings === 1 ? '' : 's'}
        {report.kind === 'drc' && `, ${report.unconnected} unrouted, ${report.parity} schematic mismatch${report.parity === 1 ? '' : 'es'}`}
      </p>
      {!report.violations.length && <Note kind="ok">No problems found with these rules. That does not prove the circuit works: test the first boards before ordering many.</Note>}
      {groups.map(([type, vs]) => (
        <details key={type} className={`pcb-violation ${vs[0]!.severity}`} open={vs[0]!.severity === 'error'}>
          <summary>
            <span className="sev">{vs[0]!.severity}</span> {vs[0]!.description} <span className="muted">×{vs.length}</span>
          </summary>
          <p>{vs[0]!.explanation}</p>
          <ul>
            {vs.slice(0, 30).flatMap((v, i) =>
              v.items.map((it, j) => (
                <li key={`${i}-${j}`}>
                  {it.description}
                  {it.x !== undefined && it.y !== undefined && <span className="muted"> at ({it.x.toFixed(2)}, {it.y.toFixed(2)}) mm</span>}
                </li>
              )),
            )}
          </ul>
        </details>
      ))}
    </div>
  );
}

function ChecksTab({ project, kicadReady }: { project: PcbProjectInfo; kicadReady: boolean }) {
  const { online } = usePcbHost();
  const ready = kicadReady || online;
  const [erc, setErc] = useState<CheckReport | { error: string } | 'busy' | null>(null);
  const [drc, setDrc] = useState<CheckReport | { error: string } | 'busy' | null>(null);
  const [review, setReview] = useState<ReviewFinding[] | { error: string } | 'busy' | null>(null);
  const run = async (kind: 'erc' | 'drc') => {
    const set = kind === 'erc' ? setErc : setDrc;
    set('busy');
    set(await window.studio.pcb.check(project.id, kind));
  };
  const runReview = async () => {
    setReview('busy');
    const r = await window.studio.pcb.netlist(project.id);
    setReview(isError(r) ? r : r.review);
  };
  const show = (r: CheckReport | { error: string } | 'busy' | null, what: string) => (r === 'busy' ? <Busy text={`Running ${what}…`} /> : r && isError(r) ? <Note kind="error">{r.error}</Note> : r ? <ReportView report={r} /> : null);
  return (
    <div className="pcb-checks">
      {!ready && <Note kind="warn">Install the PCB engine to run the checks.</Note>}
      {online && <p className="pcb-hint">These are quick checks, made here in the page: pins left unconnected, outputs joined, nets nothing drives or powers, clearances, holes, unrouted connections.</p>}
      <div className="pcb-row wrap">
        <button type="button" className="btn primary small" disabled={!ready || !project.hasSchematic || erc === 'busy'} onClick={() => void run('erc')} data-testid="pcb-run-erc">
          Run ERC (schematic)
        </button>
        <button type="button" className="btn primary small" disabled={!ready || !project.hasBoard || drc === 'busy'} onClick={() => void run('drc')} data-testid="pcb-run-drc">
          Run DRC (board)
        </button>
        <button type="button" className="btn small" disabled={!ready || !project.hasSchematic || review === 'busy'} onClick={() => void runReview()} data-testid="pcb-run-review">
          <Assistant className="pcb-app-icon" aria-hidden="true" />
          Assistant design review
        </button>
      </div>
      {show(erc, 'the electrical rules check')}
      {show(drc, 'the design rules check')}
      {review === 'busy' ? (
        <Busy text="Reading the netlist…" />
      ) : review && isError(review) ? (
        <Note kind="error">{review.error}</Note>
      ) : review ? (
        <div className="pcb-report" data-testid="pcb-review">
          <p className="pcb-summary">Design review: {review.length} finding{review.length === 1 ? '' : 's'}</p>
          <p className="pcb-hint">The review applies common rules of thumb (LED resistors, pull-ups, regulator capacitors, ESP32 pin limits, flyback diodes) to the netlist. It is not a proof that the circuit is safe or works.</p>
          {review.map((f, i) => (
            <Note key={i} kind={f.severity === 'error' ? 'error' : f.severity === 'warning' ? 'warn' : 'info'}>
              {f.message}
            </Note>
          ))}
        </div>
      ) : null}
    </div>
  );
}

// ───────────────────────── export ─────────────────────────

const EXPORTS: Array<{ kind: PcbExportKind; name: string; description: string }> = [
  { kind: 'fabrication', name: 'Gerber zip, BOM and positions', description: 'The Gerber and drill files zipped, with the BOM and pick-and-place file (DRC problems are listed as warnings; use the package above for the full checks)' },
  { kind: 'gerbers', name: 'Gerber + drill files', description: 'Copper, mask, paste, silkscreen and outline layers, with the ground pour filled' },
  { kind: 'drill', name: 'Excellon drill files', description: 'Plated and non-plated holes, with a drill map (PDF)' },
  { kind: 'bom', name: 'Bill of materials (CSV)', description: 'Parts grouped by value and footprint, with quantities' },
  { kind: 'pos', name: 'Pick-and-place (CSV)', description: 'Part positions and rotations for machine assembly' },
  { kind: 'pdf', name: 'Schematic PDF', description: 'The schematic for printing or review' },
  { kind: 'svg', name: 'SVG drawings', description: 'Schematic sheets and the board as vector drawings' },
  { kind: 'step', name: '3D STEP model', description: 'The assembled board for mechanical CAD (enclosures)' },
  { kind: 'odb', name: 'ODB++ (zip)', description: 'Every layer, drill, netlist and part in one archive, for manufacturers that take ODB++ instead of Gerbers' },
  { kind: 'ipc2581', name: 'IPC-2581 (XML)', description: 'The open all-in-one format: layers, stackup, netlist and parts list in one file' },
  { kind: 'project-zip', name: 'Project (.zip)', description: 'The whole project, to open on another computer or share' },
];

/** What the page makes by itself for a project kept online. */
const ONLINE_EXPORTS: PcbExportKind[] = ['fabrication', 'gerbers', 'drill', 'bom', 'pos', 'svg', 'project-zip'];
/** What a file holds online, where that differs. */
const ONLINE_SAYS: Partial<Record<PcbExportKind, string>> = { drill: 'Plated and non-plated holes, each in its own file', svg: 'Every layer of the board as a vector drawing' };

function ExportTab({ project, kicadReady, log, editing, onGo }: { project: PcbProjectInfo; kicadReady: boolean; log: string[]; editing: boolean; onGo(t: 'checks' | 'board' | 'rules'): void }) {
  const { online } = usePcbHost();
  const [busy, setBusy] = useState<PcbExportKind | null>(null);
  const [result, setResult] = useState<{ kind: PcbExportKind; dir: string; files: string[]; warnings: string[] } | { error: string } | null>(null);
  const run = async (kind: PcbExportKind) => {
    setBusy(kind);
    setResult(null);
    const r = await window.studio.pcb.exportFiles(project.id, kind);
    setBusy(null);
    if (r) setResult(isError(r) ? r : { kind, ...r });
  };
  return (
    <div className="pcb-export">
      {!kicadReady && !online && <Note kind="warn">Install the PCB engine to make manufacturing files.</Note>}
      {(() => {
        const disabled = (kind: PcbExportKind) => !(kicadReady || online) || !!busy || ((kind === 'bom' || kind === 'pdf') && !project.hasSchematic) || (['fabrication', 'gerbers', 'drill', 'pos', 'step', 'odb', 'ipc2581'].includes(kind) && !project.hasBoard);
        return (
          <>
            <ManufacturingWizard project={project} kicadReady={kicadReady} editing={editing} log={log} onGo={onGo} />
            <h3 className="pcb-section-head">Single files</h3>
            <ul className="pcb-export-list">
              {(online ? EXPORTS.filter((e) => ONLINE_EXPORTS.includes(e.kind)) : EXPORTS).map((e) => (
                <li key={e.kind}>
                  <div>
                    <strong>{e.name}</strong>
                    <span>{(online && ONLINE_SAYS[e.kind]) || e.description}</span>
                  </div>
                  <button type="button" className="btn small" disabled={disabled(e.kind)} onClick={() => void run(e.kind)} data-testid={`pcb-export-${e.kind}`}>
                    {busy === e.kind ? 'Exporting' : 'Export'}
                  </button>
                </li>
              ))}
            </ul>
          </>
        );
      })()}
      {busy && <Busy text="Making the files…" />}
      {result && isError(result) && <Note kind="error">{result.error}</Note>}
      {result && !isError(result) && (
        <section className="pcb-card" data-testid="pcb-export-result">
          {result.warnings.map((w) => (
            <Note key={w} kind="warn">
              {w}
            </Note>
          ))}
          <Note kind="ok">
            {online ? `Downloaded ${result.files.join(', ')}` : `${result.files.length} file${result.files.length === 1 ? '' : 's'} written to ${result.dir}`}
          </Note>
          {!online && (
            <ul className="pcb-files">
              {result.files.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          )}
          {result.kind !== 'project-zip' && !online && (
            <button type="button" className="btn small" onClick={() => void window.studio.pcb.reveal(project.id, 'fabrication')}>
              <FolderOpen className="icon sm" aria-hidden="true" />
              Open the fabrication folder
            </button>
          )}
          <p className="pcb-hint">Before ordering: look at the Gerbers (the manufacturing package above opens them here) and compare their design rules with your board's.</p>
        </section>
      )}
      {log.length > 0 && (
        <details className="pcb-log">
          <summary>Engine output</summary>
          <pre>{log.slice(-60).join('\n')}</pre>
        </details>
      )}
    </div>
  );
}

// ───────────────────────── assistant ─────────────────────────

interface Turn {
  role: 'user' | 'assistant';
  text: string;
  proposal?: DesignProposal;
}

function downloadProject(p: DesignProposal) {
  const out = generateKicadProject(p.design);
  const base = projectFileBase(p.design.name);
  const files: Record<string, Uint8Array> = {};
  for (const [name, text] of Object.entries(out.files)) files[`${base}/${name}`] = strToU8(text);
  void window.studio.media.save(`${base}.zip`, zipSync(files));
}

function AssistantTab({ project, kicadReady, desktop, folders, onCreated, onMessage }: { project: PcbProjectInfo | null; kicadReady: boolean; desktop: boolean; folders: string[]; onCreated(p: PcbProjectInfo): void; onMessage(m: { kind: 'error' | 'ok' | 'warn'; text: string }): void }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [folder, setFolder] = useState('');
  const ready = usePcbHost().online || kicadReady;
  const context = useRef<{ netlist?: Netlist; review?: ReviewFinding[]; erc?: CheckReport; drc?: CheckReport }>({});
  useEffect(() => {
    context.current = {};
  }, [project?.id]);

  const send = async (text: string) => {
    const q = text.trim();
    if (!q) return;
    setInput('');
    setTurns((t) => [...t, { role: 'user', text: q }]);
    setBusy(true);
    try {
      const wantsDesign = /\b(design|make|create|build|generate)\b.*\b(pcb|board|circuit|schematic|project)\b|\b(pcb|board|circuit) for\b/i.test(q);
      if (wantsDesign) {
        const proposal = designFromRequest(q);
        if (proposal) {
          setTurns((t) => [...t, { role: 'assistant', text: 'Here is a first design. Read what I connected and what I assumed, then create the project and check it with ERC and DRC.', proposal }]);
          return;
        }
        setTurns((t) => [...t, { role: 'assistant', text: 'I could not find anything I know how to build in that request. I design with an ESP32-DevKitC and: OLED displays, DS18B20 or BME280 sensors, LEDs, buttons, buzzers, MOSFET-switched loads (motor, fan, relay) and an external 5 V input. Try: "Design a PCB for an ESP32 temperature monitor with an OLED display and a buzzer".' }]);
        return;
      }
      // Questions about the open project use its real netlist and the latest checks.
      if (project && ready && !context.current.netlist) {
        const n = await window.studio.pcb.netlist(project.id);
        if (!isError(n)) context.current = { ...context.current, netlist: n.netlist, review: n.review };
      }
      if (project && ready && /error|violation|problem|warning|wrong|drc|erc/i.test(q) && !context.current.erc) {
        const [e, d] = await Promise.all([project.hasSchematic ? window.studio.pcb.check(project.id, 'erc') : null, project.hasBoard ? window.studio.pcb.check(project.id, 'drc') : null]);
        if (e && !isError(e)) context.current.erc = e;
        if (d && !isError(d)) context.current.drc = d;
      }
      setTurns((t) => [...t, { role: 'assistant', text: answerQuestion(q, context.current) }]);
    } finally {
      setBusy(false);
    }
  };

  const create = async (p: DesignProposal) => {
    const r = await window.studio.pcb.createFromDesign(p.design, folder);
    if (isError(r)) return onMessage({ kind: 'error', text: r.error });
    onMessage({ kind: r.generated.length ? 'warn' : 'ok', text: `Created "${r.project.name}". Run ERC and DRC (Checks) before trusting it${r.generated.length ? `; ${r.generated.length} part(s) use generated symbols or footprints` : ''}.` });
    onCreated(r.project);
  };

  return (
    <div className="pcb-assistant" data-testid="pcb-assistant">
      <header className="pcb-assistant-head">
        <Assistant className="pcb-app-icon xl" aria-hidden="true" />
        <div>
          <h3>Electronics Assistant</h3>
          <p>Designs from proven reference circuits and answers from your project's netlist and design checks. Treat every design as a first draft: check it with ERC, DRC and the datasheets</p>
        </div>
      </header>
      <div className="pcb-chat" aria-live="polite">
        {!turns.length && (
          <div className="pcb-suggestions">
            {['Design a PCB for an ESP32-based temperature monitoring system with an OLED display and temperature sensor', 'Design a board for an ESP32 with two LEDs, a button and a buzzer', ...(project ? ['Explain the errors', 'What is connected to GND?'] : []), 'What does the AMS1117 need?', 'How do I get my board manufactured?'].map((s) => (
              <button key={s} type="button" className="btn small" onClick={() => void send(s)}>
                {s}
              </button>
            ))}
          </div>
        )}
        {turns.map((t, i) => (
          <div key={i} className={`pcb-turn ${t.role}`}>
            {t.role === 'assistant' && <Assistant className="pcb-turn-avatar" role="img" aria-label="Assistant" aria-hidden={false} />}
            {t.text.split('\n').map((line, j) => (
              <p key={j}>{line}</p>
            ))}
            {t.proposal && (
              <div className="pcb-proposal" data-testid="pcb-proposal">
                <h4>{t.proposal.design.name}</h4>
                <table>
                  <thead>
                    <tr>
                      <th>Ref</th>
                      <th>Part</th>
                      <th>Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {t.proposal.design.parts.map((p) => (
                      <tr key={p.ref}>
                        <td>{p.ref}</td>
                        <td>{PCB_CATALOGUE.find((c) => c.id === p.part)?.name ?? p.part}</td>
                        <td>{p.value ?? PCB_CATALOGUE.find((c) => c.id === p.part)?.value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <h5>Connections</h5>
                <ul>
                  {t.proposal.explanation.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
                <details>
                  <summary>Nets ({t.proposal.design.nets.length})</summary>
                  <ul className="pcb-nets">
                    {t.proposal.design.nets.map((n) => (
                      <li key={n.name}>
                        <code>{n.name}</code>: {n.pins.join(', ')}
                      </li>
                    ))}
                  </ul>
                </details>
                <h5>Assumptions to check</h5>
                <ul>
                  {t.proposal.assumptions.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
                {t.proposal.notUnderstood.length > 0 && (
                  <Note kind="warn">
                    Not included: {t.proposal.notUnderstood.join('; ')}.
                  </Note>
                )}
                <div className="pcb-row wrap">
                  {desktop ? (
                    <>
                      <select value={folder} onChange={(e) => setFolder(e.target.value)} aria-label="Folder">
                        <option value="">No folder</option>
                        {folders.map((f) => (
                          <option key={f} value={f}>
                            {f}
                          </option>
                        ))}
                      </select>
                      <button type="button" className="btn primary small" onClick={() => void create(t.proposal!)} data-testid="pcb-create-design">
                        <FilePlus className="icon sm" aria-hidden="true" />
                        Create project
                      </button>
                    </>
                  ) : null}
                  <button type="button" className="btn small" onClick={() => downloadProject(t.proposal!)} data-testid="pcb-download-design">
                    <Download className="icon sm" aria-hidden="true" />
                    Download project (.zip)
                  </button>
                </div>
              </div>
            )}
          </div>
        ))}
        {busy && <Busy text="Thinking…" />}
      </div>
      <form
        className="pcb-ask"
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        <textarea value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), void send(input))} placeholder='Describe a circuit to design ("Design a PCB for…"), or ask about parts, connections, errors or manufacturing' rows={2} data-testid="pcb-ask" />
        <button type="submit" className="btn primary" disabled={busy || !input.trim()}>
          Send
        </button>
      </form>
    </div>
  );
}

// ───────────────────────── history ─────────────────────────

function HistoryPanel({ project, revision, onMessage, onRestored }: { project: PcbProjectInfo | null; revision: number; onMessage(m: { kind: 'error' | 'ok'; text: string }): void; onRestored(): void }) {
  const [snaps, setSnaps] = useState<{ id: string; list: PcbSnapshot[] } | null>(null);
  useEffect(() => {
    if (!project) return;
    void window.studio.pcb.snapshots(project.id).then((list) => setSnaps({ id: project.id, list }));
  }, [project, revision]);
  const { online } = usePcbHost();
  const label = (at: string) => {
    const iso = at.replace(/^(\d{4}-\d{2}-\d{2}T\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/, '$1:$2:$3.$4Z');
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? at : when(d.toISOString());
  };
  if (!project) return <p className="pcb-empty pcb-side-empty">Open a project to see its saved versions</p>;
  const list = snaps?.id === project.id ? snaps.list : [];
  return (
    <div className="pcb-history" data-testid="pcb-history">
      <div className="pcb-explorer-head">
        <span>Saved versions</span>
      </div>
      <p className="pcb-hint">{online ? 'Earlier versions of this project: one is kept every few minutes while you work (the last 25).' : 'A copy is kept each time the schematic or board is saved (the last 25). Close the editor before restoring.'}</p>
      {!list.length && <p className="pcb-empty">No saved versions yet</p>}
      <ul className="pcb-snaps">
        {list.map((s, i) => (
          <li key={s.at}>
            <History className="icon sm" aria-hidden="true" />
            <span className="pcb-snap-when">
              {label(s.at)}
              <small>{i === 0 && !online ? 'Current' : [...new Set(s.files.map((f) => ({ kicad_sch: 'schematic', kicad_pcb: 'board', kicad_pro: 'rules' })[f.replace(/^.*\./, '')]).filter(Boolean))].join(', ')}</small>
            </span>
            {(i > 0 || online) && (
              <button
                type="button"
                className="btn small"
                onClick={async () => {
                  const r = await window.studio.pcb.restore(project.id, s.at);
                  if (isError(r)) onMessage({ kind: 'error', text: r.error });
                  else {
                    onMessage({ kind: 'ok', text: 'Restored. The version before restoring was kept too' });
                    onRestored();
                  }
                }}
                aria-label={`Restore the version from ${label(s.at)}`}
              >
                <RotateCcw className="icon sm" aria-hidden="true" />
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
