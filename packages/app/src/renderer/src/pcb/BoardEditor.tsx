/**
 * The board editor inside the PCB Designer: the project's board drawn and edited here, with the tools
 * a layout needs — place, move, turn and flip parts (tracks on their pads follow), route tracks
 * (walkaround, highlight-collisions or free angle; 45° or 90° postures; arc corners; vias while
 * routing), vias, mounting holes, the board outline, copper zones and keepouts, drawings, text,
 * dimensions and a measuring tool; select, box select, copy, paste, group, lock, align, distribute,
 * undo and redo; layers (visibility, colours, the active layer), nets (highlight, lengths), the
 * stackup, a live design rule check with markers, the ratsnest, the in-app autorouter, zone filling
 * and "Update from schematic".
 *
 * It edits the project's .kicad_pcb directly (core/pcb/layout does the model, connectivity, checks
 * and routing) and saves it back, so the 3D view, the checks and the manufacturing files all read
 * what was drawn here, and the full PCB editor opens the same file unchanged.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { PCB_CATALOGUE, pcbLayout as B, type DesignRules, type PcbProjectInfo, type SExpr } from '@tariro-studio/core';
import { ArrowLeftRight, Box, Copy, Eye, Lock, Maximize, Redo2, RotateCcw, Save, Trash2, Undo2, Wand2, ZoomIn, ZoomOut } from '../ui/icons';
import { Busy, Conflict, DetailsButton, Note, isError, usePcbHost } from './ui';
import PartPicture from './PartPicture';
import type { DrawingPanels, DropTarget, PlaceRequest } from './placing';
import { bodyPictures } from './boardBodies';
import ToolTip from './ToolTip';
import { saveOnLeave, takeDraft, useAutosave } from './saving';
import { drawBoard, hitTest, itemsInBox, layerColour, selectionBox, type Cam, type Overlay } from './boardDraw';
import './schematic.css';
import './board.css';

type Pt = B.Pt;
type Tool = 'select' | 'route' | 'via' | 'footprint' | 'hole' | 'outline' | 'zone' | 'keepout' | 'line' | 'rect' | 'circle' | 'arc' | 'poly' | 'text' | 'dimension' | 'measure';
/** What a click with the Place a part tool puts on the board. */
interface Chosen {
  libId: string;
  def: SExpr[];
  value: string;
}
/** Tools that work on the copper: the board shows its layers while one is in hand. */
const COPPER_TOOLS: Tool[] = ['route', 'via', 'zone', 'keepout'];
const LOOK = 'tariro.pcb.view';
/** Room at the top of the canvas for the tool's options. */
const TOP = 40;
type RouteMode = 'walkaround' | 'highlight' | 'free';
type Panel = 'props' | 'layers' | 'nets' | 'checks' | 'board';

interface ToolDef {
  id: Tool;
  name: string;
  key: string;
  hint: string;
}
const TOOL_GROUPS: ToolDef[][] = [
  [{ id: 'select', name: 'Select and move', key: 'Esc', hint: 'Click a part, track, via, zone or drawing; drag to move it (tracks on a part’s pads follow). Drag across empty space to select an area: left to right takes what is inside, right to left what it touches. R turns, F flips to the other side, L locks.' }],
  [
    { id: 'route', name: 'Route tracks', key: 'X', hint: 'Click a pad or track to start; the track follows the pointer around obstacles. Click to fix corners; click on a pad of the same net (or double-click) to finish. V adds a via and changes layer, / switches the bend, Backspace takes back a corner, Esc stops.' },
    { id: 'via', name: 'Via', key: 'V', hint: 'Click to place a via. It takes the net of the copper under it.' },
  ],
  [
    { id: 'footprint', name: 'Place a part', key: 'A', hint: 'Choose a part in the Parts panel, then click to place it, or drag it straight onto the board. R turns it before placing.' },
    { id: 'hole', name: 'Mounting hole', key: 'H', hint: 'Click to place a mounting hole of the chosen size.' },
  ],
  [
    { id: 'outline', name: 'Board outline', key: 'E', hint: 'Drag a rectangle for the board’s edge, or choose Polygon and click each corner (double-click to close). Draw inside it for a cutout.' },
    { id: 'zone', name: 'Copper zone', key: 'Z', hint: 'Choose the net (GND for a ground plane), then click each corner of the area; double-click to close it. Fill zones (B) pours the copper.' },
    { id: 'keepout', name: 'Keepout area', key: 'K', hint: 'Click the corners of an area where tracks, vias and copper pours must not go; double-click to close.' },
  ],
  [
    { id: 'line', name: 'Line', key: 'I', hint: 'Click the start and the end of a line on the chosen layer.' },
    { id: 'rect', name: 'Rectangle', key: '', hint: 'Click two opposite corners.' },
    { id: 'circle', name: 'Circle', key: '', hint: 'Click the centre, then a point on the circle.' },
    { id: 'arc', name: 'Arc', key: '', hint: 'Click the start, a point on the arc, and the end.' },
    { id: 'poly', name: 'Polygon', key: '', hint: 'Click each corner; double-click to close.' },
    { id: 'text', name: 'Text', key: 'T', hint: 'Type the text in the bar above, then click where it goes.' },
    { id: 'dimension', name: 'Dimension', key: 'D', hint: 'Click the two points to measure; the dimension is drawn on the board.' },
  ],
  [{ id: 'measure', name: 'Measure', key: 'M', hint: 'Drag to measure a distance and an angle. Nothing is added to the board.' }],
];
const TOOLS = TOOL_GROUPS.flat();
const TOOL_BY_KEY = new Map(TOOLS.filter((t) => t.key.length === 1).map((t) => [t.key.toLowerCase(), t.id]));

function ToolGlyph({ tool }: { tool: Tool }) {
  const g: Record<Tool, ReactNode> = {
    select: <path d="M5 3l12 8-5 1.4L15 19l-2.4 1.2-3-6.6L5 17z" fill="currentColor" stroke="none" />,
    route: <path d="M4 18h6l6-6V5M16 5l-2 2M16 5l2 2" strokeWidth="2.2" />,
    via: (
      <>
        <circle cx="12" cy="12" r="6" />
        <circle cx="12" cy="12" r="2" fill="currentColor" />
      </>
    ),
    footprint: (
      <>
        <rect x="7" y="6" width="10" height="12" rx="1" />
        <path d="M4 9h3M4 15h3M17 9h3M17 15h3" />
      </>
    ),
    hole: (
      <>
        <circle cx="12" cy="12" r="7" />
        <circle cx="12" cy="12" r="3.5" />
      </>
    ),
    outline: <rect x="4" y="5" width="16" height="14" rx="2" strokeDasharray="3 2" />,
    zone: <path d="M4 6l9-2 7 5-3 10H6z" fill="currentColor" fillOpacity="0.35" />,
    keepout: (
      <>
        <path d="M4 6l9-2 7 5-3 10H6z" />
        <path d="M7 16l9-9M5 11l5-5M11 18l7-7" />
      </>
    ),
    line: <path d="M5 19L19 5" />,
    rect: <rect x="5" y="7" width="14" height="10" />,
    circle: <circle cx="12" cy="12" r="7" />,
    arc: <path d="M5 17a8 8 0 0 1 14 0" />,
    poly: <path d="M5 8l6-4 8 4-2 10H7z" />,
    text: <path d="M6 6h12M12 6v13" />,
    dimension: <path d="M4 12h16M4 8v8M20 8v8M7 10l-3 2 3 2M17 10l3 2-3 2" />,
    measure: <path d="M4 16L16 4l4 4L8 20zM8 12l2 2M11 9l2 2M14 6l2 2" />,
  };
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {g[tool]}
    </svg>
  );
}

const DEFAULT_RULES: DesignRules = {
  minTrackMm: 0.2,
  minClearanceMm: 0.2,
  minViaDiameterMm: 0.5,
  minViaAnnularMm: 0.1,
  minHoleMm: 0.3,
  minHoleToHoleMm: 0.25,
  edgeClearanceMm: 0.5,
  silkClearanceMm: 0,
  netclass: { trackMm: 0.25, clearanceMm: 0.2, viaDiameterMm: 0.6, viaDrillMm: 0.3, diffPairWidthMm: 0.2, diffPairGapMm: 0.25 },
};
const GRIDS = [0.05, 0.1, 0.25, 0.5, 1, 1.27, 2.54];
const HOLES: Array<{ name: string; drill: number; lib: string }> = [
  { name: 'M2', drill: 2.2, lib: 'MountingHole:MountingHole_2.2mm_M2' },
  { name: 'M2.5', drill: 2.7, lib: 'MountingHole:MountingHole_2.7mm_M2.5' },
  { name: 'M3', drill: 3.2, lib: 'MountingHole:MountingHole_3.2mm_M3' },
  { name: 'M4', drill: 4.3, lib: 'MountingHole:MountingHole_4.3mm_M4' },
];
const MAX_UNDO = 100;
const snap = (v: number, g: number) => Math.round(Math.round(v / g) * g * 10000) / 10000;
const fmt = (v: number, d = 2) => (Math.round(v * 10 ** d) / 10 ** d).toFixed(d);
/** A reference prefix from a footprint library name. */
function refPrefix(lib: string): string {
  const l = lib.toLowerCase();
  const table: Array<[RegExp, string]> = [
    [/^resistor/, 'R'],
    [/^capacitor/, 'C'],
    [/^inductor/, 'L'],
    [/^(led|diode)/, 'D'],
    [/^(connector|terminalblock)/, 'J'],
    [/^crystal|oscillator/, 'Y'],
    [/^(button|switch)/, 'SW'],
    [/^fuse/, 'F'],
    [/^testpoint/, 'TP'],
    [/^mountinghole/, 'H'],
    [/^relay/, 'K'],
    [/^transformer/, 'T'],
    [/^potentiometer/, 'RV'],
    [/^buzzer/, 'BZ'],
    [/^battery/, 'BT'],
  ];
  return table.find(([re]) => re.test(l))?.[1] ?? 'U';
}

/** Where the route being drawn ends now. */
function routeEnd(r: { runs: Array<{ pts: Pt[] }> }): Pt {
  const run = r.runs[r.runs.length - 1]!;
  return run.pts[run.pts.length - 1]!;
}

export interface BoardProbe {
  refs: string[];
  n: number;
}

export default function BoardEditor(props: {
  project: PcbProjectInfo;
  revision: number;
  kicadReady: boolean;
  /** The full PCB editor has this board open. */
  editing: boolean;
  onOpenFullEditor(): void;
  onEngineAutoroute(): void;
  onGoRules(): void;
  /** The board as it is now, each time it changes: the 3D window follows it. */
  onBoard(root: SExpr[]): void;
  /** The 3D window is open. */
  threeD: boolean;
  onThreeD(): void;
  probe: BoardProbe | null;
  onProbe(refs: string[]): void;
  /** Asked from the schematic: bring the board up to date once it is open. */
  updateRequest: boolean;
  onUpdateTaken(): void;
} & DrawingPanels) {
  const { project, revision, kicadReady, editing } = props;
  const readOnly = editing;
  const { online } = usePcbHost();
  const ready = kicadReady || online;

  const [doc, setDoc] = useState<SExpr[] | null>(null);
  const [saved, setSaved] = useState<SExpr[] | null>(null);
  const [past, setPast] = useState<SExpr[][]>([]);
  const [future, setFuture] = useState<SExpr[][]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** Another version of the board, saved while this one was being changed. */
  const [conflict, setConflict] = useState<string | null>(null);
  const [status, setStatus] = useState<{ kind: 'error' | 'ok' | 'info' | 'warn'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [rules, setRules] = useState<DesignRules>(DEFAULT_RULES);

  const [tool, setToolState] = useState<Tool>('select');
  const [selection, setSelection] = useState<string[]>([]);
  const [hover, setHover] = useState<string | null>(null);
  const [cam, setCam] = useState<Cam>({ x: 40, y: 40, s: 6 });
  const [cursor, setCursor] = useState<Pt | null>(null);
  const [active, setActive] = useState('F.Cu');
  const [drawLayer, setDrawLayer] = useState('F.SilkS');
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [colours, setColours] = useState<Record<string, string>>(() => {
    try {
      return JSON.parse(localStorage.getItem('tariro.pcb.colours') ?? '{}') as Record<string, string>;
    } catch {
      return {};
    }
  });
  /** The layers the board is made of, to route on, or the board as it will look. */
  const [look, setLook] = useState<'real' | 'layers'>(() => (localStorage.getItem(LOOK) === 'real' ? 'real' : 'layers'));
  useEffect(() => localStorage.setItem(LOOK, look), [look]);
  const [showBodies, setShowBodies] = useState(true);
  /** Counts the pictures of parts that have come in, so the board is drawn again with them. */
  const [bodiesIn, setBodiesIn] = useState(0);
  const onBody = useCallback(() => setBodiesIn((n) => n + 1), []);
  const [grid, setGrid] = useState(0.25);
  const [showGrid, setShowGrid] = useState(true);
  const [origin, setOrigin] = useState<Pt>({ x: 0, y: 0 });
  const [routeMode, setRouteMode] = useState<RouteMode>('walkaround');
  const [posture90, setPosture90] = useState(false);
  const [bendFlip, setBendFlip] = useState(false);
  const [arcRadius, setArcRadius] = useState(0);
  const [trackWidth, setTrackWidth] = useState<number | null>(null);
  const [viaSize, setViaSize] = useState<{ size: number; drill: number } | null>(null);
  const [highlightNet, setHighlightNet] = useState<string | null>(null);
  const [showRats, setShowRats] = useState(true);
  const [liveDrc, setLiveDrc] = useState(true);
  const [panel, setPanel] = useState<Panel>('props');
  const [focus, setFocus] = useState<Pt | null>(null);
  const [zoneNet, setZoneNet] = useState('GND');
  const [outlineShape, setOutlineShape] = useState<'rect' | 'poly' | 'circle'>('rect');
  const [textValue, setTextValue] = useState('Tariro');
  const [holeSize, setHoleSize] = useState(2);
  const [fpChoice, setFpChoice] = useState<Chosen | null>(null);
  const [placeAngle, setPlaceAngle] = useState(0);
  const [tracksFollow, setTracksFollow] = useState(true);
  const [clip, setClip] = useState<{ els: SExpr[][]; at: Pt } | null>(null);
  const [routeJob, setRouteJob] = useState<{ done: number; total: number; net: string } | null>(null);
  const [plan, setPlan] = useState<{ plan: B.BoardUpdatePlan; nl: B.SyncNetlist } | null>(null);

  // Tool state that changes with every pointer move.
  const [pts, setPts] = useState<Pt[]>([]);
  const [routing, setRouting] = useState<{ net: string; layer: string; runs: Array<{ layer: string; pts: Pt[] }>; vias: Pt[]; width: number } | null>(null);
  const [preview, setPreview] = useState<{ pts: Pt[]; bad: boolean; conflicts: B.Shape[]; finishOn?: boolean } | null>(null);
  const [drag, setDrag] = useState<{ kind: 'move'; from: Pt; d: Pt; ids: string[] } | { kind: 'box'; a: Pt; b: Pt } | { kind: 'pan'; sx: number; sy: number; cx: number; cy: number } | { kind: 'measure'; a: Pt; b: Pt } | null>(null);

  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const diskText = useRef<string | null>(null);
  const fitted = useRef(false);
  /** The canvas's size when it was last looked at, and whether the whole board was fitted into it. */
  const steady = useRef({ w: 0, h: 0, fit: false });
  const stopRoute = useRef(false);

  const view = useMemo(() => (doc ? B.buildBoardView(doc) : null), [doc]);
  const groups = useMemo(() => (doc ? B.boardGroups(doc) : []), [doc]);
  const conn = useMemo(() => (view ? B.buildConnectivity(view) : null), [view]);
  const drc = useMemo(() => (view && conn && liveDrc ? B.runDrc(view, { rules, conn }) : null), [view, conn, rules, liveDrc]);
  const drcRef = useRef(drc);
  useEffect(() => {
    drcRef.current = drc;
  }, [drc]);
  const clearance = Math.max(rules.minClearanceMm, rules.netclass.clearanceMm);
  const width = trackWidth ?? rules.netclass.trackMm;
  const via = useMemo(() => viaSize ?? { size: rules.netclass.viaDiameterMm, drill: rules.netclass.viaDrillMm }, [viaSize, rules.netclass.viaDiameterMm, rules.netclass.viaDrillMm]);
  const world = useMemo(() => (view && conn ? new B.RouteWorld(view, conn, { clearance, edgeClearance: rules.edgeClearanceMm }) : null), [view, conn, clearance, rules.edgeClearanceMm]);
  const dirty = !!doc && doc !== saved;

  const live = useRef({ doc, saved, past, future, view, conn, world, readOnly, cam, selection, tool, routing, preview, active, dirty, grid, groups });
  useLayoutEffect(() => {
    live.current = { doc, saved, past, future, view, conn, world, readOnly, cam, selection, tool, routing, preview, active, dirty, grid, groups };
  });

  // ── loading and saving ──
  const openText = useCallback((text: string) => {
    let root: SExpr[];
    try {
      root = B.parseBoard(text);
    } catch (err) {
      setLoadError(`The board could not be read: ${(err as Error).message}`);
      return;
    }
    diskText.current = text;
    setDoc(root);
    setSaved(root);
    setPast([]);
    setFuture([]);
    setSelection([]);
    setConflict(null);
    setLoadError(null);
  }, []);
  useEffect(() => {
    let alive = true;
    void window.studio.pcb.boardRead(project.id).then((r) => {
      if (!alive) return;
      if (isError(r)) return setLoadError(r.error);
      if (r.text === diskText.current) return;
      if (live.current.dirty) {
        setStatus(null);
        return setConflict(r.text);
      }
      openText(r.text);
      // What could not be saved when the board was left comes back, still to be saved.
      const draft = takeDraft(`${project.id}|board`);
      if (!draft || draft === r.text) return;
      setDoc(B.parseBoard(draft));
      setStatus({ kind: 'warn', text: 'Your last changes had not been saved. They are back here: press Save.' });
    });
    void window.studio.pcb.rules(project.id).then((r) => {
      if (alive && !isError(r)) setRules(r);
    });
    return () => {
      alive = false;
    };
  }, [project.id, revision, openText]);

  const save = useCallback(async (): Promise<boolean> => {
    const { doc: d, saved: sv, readOnly: ro } = live.current;
    if (!d || d === sv) return true;
    if (ro) return false;
    const text = B.boardText(d);
    setSaving(true);
    const r = await window.studio.pcb.boardWrite(project.id, text);
    setSaving(false);
    if (isError(r)) {
      setStatus({ kind: 'error', text: r.error });
      return false;
    }
    diskText.current = text;
    setSaved(d);
    setStatus((s) => (s?.kind === 'error' ? null : s));
    return true;
  }, [project.id]);
  useAutosave({ doc, dirty: dirty && !readOnly, blocked: conflict !== null || !!drag || !!busy || !!routeJob, saving, save });
  useEffect(
    () => () => {
      const { doc: d, saved: s, readOnly: ro } = live.current;
      if (d && d !== s && !ro) saveOnLeave(`${project.id}|board`, B.boardText(d), (t) => window.studio.pcb.boardWrite(project.id, t));
    },
    [project.id],
  );

  // ── editing ──
  const commit = useCallback((next: SExpr[], select?: string[]) => {
    const { doc: cur, past: p, readOnly: ro } = live.current;
    if (!cur || next === cur || ro) return;
    const np = [...p.slice(-(MAX_UNDO - 1)), cur];
    setPast(np);
    setFuture([]);
    setDoc(next);
    if (select) setSelection(select);
    live.current = { ...live.current, past: np, future: [], doc: next };
  }, []);
  const undo = useCallback(() => {
    const { past: p, future: f, doc: d } = live.current;
    if (!p.length || !d) return;
    setPast(p.slice(0, -1));
    setFuture([d, ...f]);
    setDoc(p[p.length - 1]!);
    setSelection([]);
    live.current = { ...live.current, past: p.slice(0, -1), future: [d, ...f], doc: p[p.length - 1]! };
  }, []);
  const redo = useCallback(() => {
    const { past: p, future: f, doc: d } = live.current;
    if (!f.length || !d) return;
    setPast([...p, d]);
    setFuture(f.slice(1));
    setDoc(f[0]!);
    setSelection([]);
    live.current = { ...live.current, past: [...p, d], future: f.slice(1), doc: f[0]! };
  }, []);
  const run = useCallback(
    (f: (root: SExpr[], v: B.BoardView) => SExpr[] | { root: SExpr[]; ids?: string[]; id?: string }, okText?: string) => {
      const { doc: d, view: v } = live.current;
      if (!d || !v) return;
      try {
        const r = f(d, v);
        if (Array.isArray(r)) commit(r);
        else commit(r.root, r.ids ?? (r.id ? [r.id] : undefined));
        if (okText) setStatus({ kind: 'ok', text: okText });
      } catch (err) {
        setStatus({ kind: 'error', text: (err as Error).message });
      }
    },
    [commit],
  );

  const setTool = useCallback((t: Tool) => {
    setToolState(t);
    setPts([]);
    setRouting(null);
    setPreview(null);
    setDrag(null);
    if (t !== 'select') setSelection([]);
  }, []);

  // Selecting a member of a group selects the whole group.
  const expandGroups = useCallback((ids: string[]) => {
    const out = new Set(ids);
    for (const g of live.current.groups) if (g.members.some((m) => out.has(m))) g.members.forEach((m) => out.add(m));
    return [...out];
  }, []);

  // ── camera ──
  const fitTo = useCallback((b: B.Box, pad = 24) => {
    const el = wrapRef.current;
    if (!el) return;
    const w = el.clientWidth;
    const h = el.clientHeight;
    const bw = Math.max(b.x1 - b.x0, 5);
    const bh = Math.max(b.y1 - b.y0, 5);
    const s = Math.min(200, Math.max(0.5, Math.min((w - pad * 2) / bw, (h - TOP - pad * 2) / bh)));
    steady.current = { w, h, fit: false };
    setCam({ s, x: w / 2 - ((b.x0 + b.x1) / 2) * s, y: (h + TOP) / 2 - ((b.y0 + b.y1) / 2) * s });
  }, []);
  const fit = useCallback(() => {
    const v = live.current.view;
    if (!v) return;
    const b = v.outline.loops[0] ? v.outline.loops[0].reduce((bb, p) => B.growBox(bb, p), B.emptyBox()) : v.box;
    if (B.boxOk(b)) fitTo(B.inflate(b, 3));
    else fitTo({ x0: 0, y0: 0, x1: 100, y1: 80 });
    steady.current.fit = true;
  }, [fitTo]);
  useEffect(() => {
    if (view && !fitted.current) {
      fitted.current = true;
      requestAnimationFrame(() => fit());
    }
  }, [view, fit]);
  const zoomAt = useCallback((factor: number, sx?: number, sy?: number) => {
    const el = wrapRef.current;
    steady.current.fit = false;
    setCam((c) => {
      const px = sx ?? (el ? el.clientWidth / 2 : 0);
      const py = sy ?? (el ? el.clientHeight / 2 : 0);
      const s = Math.min(400, Math.max(0.3, c.s * factor));
      const k = s / c.s;
      return { s, x: px - (px - c.x) * k, y: py - (py - c.y) * k };
    });
  }, []);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt, view]);
  const toBoard = useCallback((clientX: number, clientY: number): Pt => {
    const r = canvasRef.current!.getBoundingClientRect();
    const c = live.current.cam;
    return { x: (clientX - r.left - c.x) / c.s, y: (clientY - r.top - c.y) / c.s };
  }, []);
  const snapPt = useCallback((p: Pt): Pt => ({ x: snap(p.x - origin.x, grid) + origin.x, y: snap(p.y - origin.y, grid) + origin.y }), [grid, origin]);

  // ── cross-probing ──
  useEffect(() => {
    if (!props.probe || !view) return;
    const ids = view.footprints.filter((f) => props.probe!.refs.includes(f.ref)).map((f) => f.uuid);
    if (!ids.length) return;
    const b = selectionBox(view, ids);
    requestAnimationFrame(() => {
      setSelection(ids);
      if (b) fitTo(B.inflate(b, 8));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.probe?.n]);
  const lastProbe = useRef('');
  useEffect(() => {
    if (!view) return;
    const refs = selection.map((id) => view.byUuid.get(id)).filter((it): it is { kind: 'footprint'; item: B.BrdFootprint } => it?.kind === 'footprint').map((it) => it.item.ref);
    const key = refs.join(',');
    if (refs.length && key !== lastProbe.current) {
      lastProbe.current = key;
      props.onProbe(refs);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection]);

  // ── what the pointer is on ──
  /** A pad under the point: its footprint, the pad, on which layers. */
  const padAt = useCallback((p: Pt) => {
    const v = live.current.view;
    if (!v) return null;
    for (const f of v.footprints) for (const pad of f.pads) if (pad.layers.length && B.ptShapeDist(p, pad.copper) <= 0) return { fp: f, pad };
    return null;
  }, []);
  const copperAt = useCallback(
    (p: Pt): { net: string; layer: string; at: Pt; layers: string[] } | null => {
      const v = live.current.view;
      if (!v) return null;
      const pad = padAt(p);
      if (pad) return { net: B.realNet(pad.pad.net), layer: pad.pad.layers.includes(live.current.active) ? live.current.active : pad.pad.layers[0]!, at: pad.pad.at, layers: pad.pad.layers };
      for (const vi of v.vias) if (B.dist(p, vi.at) <= vi.size / 2) return { net: B.realNet(vi.net), layer: vi.layers.includes(live.current.active) ? live.current.active : vi.span[0], at: vi.at, layers: vi.layers };
      let best: { t: B.BrdTrack; d: number } | null = null;
      for (const t of v.tracks) {
        if (hidden.has(t.layer)) continue;
        for (let i = 0; i + 1 < t.pts.length; i++) {
          const d = B.ptSegDist(p, t.pts[i]!, t.pts[i + 1]!);
          if (d <= t.width / 2 && (!best || (t.layer === live.current.active && best.t.layer !== live.current.active) || d < best.d)) best = { t, d };
        }
      }
      if (best) {
        const t = best.t;
        const ends = [t.a, t.b].sort((x, y) => B.dist(p, x) - B.dist(p, y));
        const at = B.dist(p, ends[0]!) < t.width * 1.5 ? ends[0]! : (() => {
          let c = t.pts[0]!;
          let dd = Infinity;
          for (let i = 0; i + 1 < t.pts.length; i++) {
            const q = B.closestOnSeg(p, t.pts[i]!, t.pts[i + 1]!);
            if (B.dist(q, p) < dd) {
              dd = B.dist(q, p);
              c = q;
            }
          }
          return c;
        })();
        return { net: B.realNet(t.net), layer: t.layer, at, layers: [t.layer] };
      }
      for (const z of v.zones) for (const f of z.filled) if (!z.keepout && B.inPoly(p, f.pts)) return { net: B.realNet(z.net), layer: f.layer, at: p, layers: [f.layer] };
      return null;
    },
    [padAt, hidden],
  );

  // ── routing ──
  const computePreview = useCallback(
    (target: Pt) => {
      const { routing: r, world: w } = live.current;
      if (!r || !w) return;
      const from = routeEnd(r);
      // End on a pad of the same net when the pointer is on one.
      const pad = padAt(target);
      const finishOn = !!pad && B.realNet(pad.pad.net) === r.net && !!r.net && pad.pad.layers.includes(r.layer);
      const to = finishOn ? pad!.pad.at : target;
      if (B.dist(from, to) < 1e-6) return setPreview(null);
      const checkBad = (path: Pt[]) => {
        const conflicts: B.Shape[] = [];
        for (let i = 0; i + 1 < path.length; i++) for (const o of w.conflicts(r.layer, { k: 'seg', a: path[i]!, b: path[i + 1]!, r: r.width / 2 }, r.net, clearance, true)) conflicts.push(...o.shapes);
        return conflicts;
      };
      if (routeMode === 'walkaround') {
        const res = B.findRoute(w, { from, to, fromLayers: [r.layer], layers: [r.layer], net: r.net, width: r.width, clearance, margin: 4, deadlineMs: 45 });
        if (res) {
          const tidy = B.tidyRoute(w, r.layer, res.pts.map((x) => x.p), r.net, r.width, clearance, false);
          return setPreview({ pts: tidy, bad: false, conflicts: [], finishOn });
        }
      }
      const path = routeMode === 'free' ? [from, to] : posture90 ? B.posture90(from, to, !bendFlip) : B.posture45(from, to, bendFlip);
      const conflicts = checkBad(path);
      setPreview({ pts: path, bad: conflicts.length > 0, conflicts, finishOn });
    },
    [padAt, routeMode, posture90, bendFlip, clearance],
  );
  const finishRoute = useCallback(
    (extra?: Pt[]) => {
      const r = live.current.routing;
      const w = live.current.world;
      if (!r) return;
      const runs = r.runs.map((x, i) => (i === r.runs.length - 1 && extra ? { ...x, pts: [...x.pts, ...extra.slice(1)] } : x)).filter((x) => x.pts.length >= 2);
      setRouting(null);
      setPreview(null);
      setHighlightNet(null);
      if (!runs.length && !r.vias.length) return;
      run((root, v) => {
        const tracks: B.NewTrack[] = runs.map((x) => {
          if (arcRadius > 0) {
            const f = B.filletRoute(w, x.layer, x.pts, arcRadius, r.net, r.width, clearance);
            return { pts: f.pts, width: r.width, layer: x.layer, net: r.net, arcs: f.arcs };
          }
          return { pts: x.pts, width: r.width, layer: x.layer, net: r.net };
        });
        return B.addCopper(root, v, tracks, r.vias.map((at) => ({ at, size: via.size, drill: via.drill, net: r.net }))).root;
      });
    },
    [run, arcRadius, clearance, via.size, via.drill],
  );
  const addRouteVia = useCallback(() => {
    const { routing: r, world: w, view: v } = live.current;
    if (!r || !v || !w) return;
    const at = routeEnd(r);
    if (routeMode !== 'highlight' && !w.viaClear(at, via.size, via.drill, r.net, clearance, rules.minHoleToHoleMm)) return setStatus({ kind: 'warn', text: 'A via does not fit there: it would come too close to other copper or holes.' });
    const next = r.layer === v.copper[0] ? v.copper[v.copper.length - 1]! : v.copper[0]!;
    setRouting({ ...r, layer: next, vias: [...r.vias, at], runs: [...r.runs, { layer: next, pts: [at] }] });
    setActive(next);
    setPreview(null);
  }, [routeMode, via.size, via.drill, clearance, rules.minHoleToHoleMm]);

  // ── autorouter, zones, schematic ──
  const autorouteHere = useCallback(async () => {
    const { view: v, conn: c, doc: d } = live.current;
    if (!v || !c || !d) return;
    stopRoute.current = false;
    const pour = new Set(v.zones.filter((z) => !z.keepout).map((z) => z.net));
    setRouteJob({ done: 0, total: c.ratsnest.length, net: '' });
    const out = await B.autoroute(v, c, {
      layers: v.copper,
      width: () => width,
      clearance,
      edgeClearance: rules.edgeClearanceMm,
      via,
      skip: pour,
      onProgress: (done, total, net) => setRouteJob({ done, total, net }),
      pause: () => new Promise((res) => setTimeout(res, 0)),
      shouldStop: () => stopRoute.current,
    });
    setRouteJob(null);
    if (!out.tracks.length && !out.vias.length) return setStatus({ kind: out.total ? 'warn' : 'info', text: out.total ? `No connection could be routed (${out.failed.length} tried). Move parts apart or allow more room.` : 'Nothing to route: every connection is made (pour nets are left to their zones).' });
    commit(B.addCopper(d, v, out.tracks, out.vias).root);
    setStatus({ kind: out.failed.length ? 'warn' : 'ok', text: `Routed ${out.routed} of ${out.total} connections (${fmt(out.lengthMm, 1)} mm of track, ${out.vias.length} vias)${out.failed.length ? `; ${out.failed.length} could not be routed: ${[...new Set(out.failed.map((f) => f.net))].slice(0, 6).join(', ')}` : ''}${pour.size ? `. Nets with a zone (${[...pour].join(', ')}) are left to the zone: Fill zones.` : '.'} Undo takes it all back.` });
  }, [commit, width, clearance, rules.edgeClearanceMm, via]);

  const fillZones = useCallback(async () => {
    const d = live.current.doc;
    if (!d) return;
    setBusy('Filling the zones…');
    // Drawn before the work starts: here in the page it holds the screen for a moment.
    await new Promise((r) => setTimeout(r, 30));
    let r: { text: string } | { error: string };
    if (kicadReady || online) r = await window.studio.pcb.fillZones(project.id, B.boardText(d));
    else
      try {
        const here = B.fillZones(d, { edgeClearance: rules.edgeClearanceMm, clearance: Math.max(rules.minClearanceMm, rules.netclass.clearanceMm) });
        r = { text: B.boardText(here.root) };
      } catch (err) {
        r = { error: `The zones could not be filled: ${(err as Error).message}` };
      }
    setBusy(null);
    if (isError(r)) return setStatus({ kind: 'error', text: r.error });
    try {
      const root = B.parseBoard(r.text);
      commit(root);
      const empty = B.buildBoardView(root).zones.filter((z) => !z.keepout && !z.filled.length).map((z) => z.name || z.net || 'one with no net');
      setStatus(empty.length ? { kind: 'warn', text: `Filled, but no copper fits in: ${empty.join(', ')}. A zone needs a pad or via of its net inside it, and room around other copper.` } : { kind: 'ok', text: 'Zones filled.' });
    } catch (err) {
      setStatus({ kind: 'error', text: (err as Error).message });
    }
  }, [kicadReady, online, project.id, commit, rules]);

  const applyPlan = useCallback(
    async (plan: { plan: B.BoardUpdatePlan; nl: B.SyncNetlist }, removeExtra: boolean) => {
      const d = live.current.doc;
      if (!d) return;
      const need = [...new Set([...plan.plan.add.map((c) => c.footprint), ...plan.plan.footprints.map((f) => f.to)])];
      const defs = new Map<string, SExpr[] | undefined>();
      setBusy('Fetching footprints…');
      // Together: over a network, one at a time would be slow.
      const read = await Promise.all(need.map(async (id) => [id, await window.studio.pcb.libFootprint(project.id, id)] as const));
      for (const [id, r] of read) {
        defs.set(id, isError(r) ? undefined : B.parseBoard(`(kicad_pcb ${r.text})`).find((e): e is SExpr[] => Array.isArray(e) && (e[0] as { atom: string }).atom === 'footprint'));
      }
      setBusy(null);
      const res = B.applyBoardUpdate(d, plan.plan, plan.nl, defs, { removeExtra });
      // A new board gets an outline, with its parts inside.
      const laid = live.current.view?.footprints.every((f) => B.boardOnlyFootprint(f)) ? B.firstLayout(res.root) : undefined;
      commit(laid ?? res.root, []);
      if (laid) fitted.current = false;
      setPlan(null);
      const log = laid ? res.log.map((l) => l.replace('added below the board', 'placed inside the outline')) : res.log;
      setStatus({ kind: res.missing.length ? 'warn' : 'ok', text: `${log.join('. ')}.${laid ? ' Move them where you want them, then route.' : ''}` });
    },
    [project.id, commit],
  );
  const planUpdate = useCallback(async () => {
    const v = live.current.view;
    if (!v) return;
    if (!ready) return setStatus({ kind: 'warn', text: 'Reading the schematic needs the PCB engine.' });
    setBusy('Reading the schematic…');
    const r = await window.studio.pcb.netlist(project.id);
    setBusy(null);
    if (isError(r)) return setStatus({ kind: 'error', text: r.error });
    const nl = B.syncNetlist(r.netlist);
    const p = B.planBoardUpdate(v, nl);
    if (B.planIsEmpty(p) && !p.noFootprint.length) return setStatus({ kind: 'ok', text: 'The board already matches the schematic.' });
    // Nothing on the board yet: nothing to choose or lose.
    if (v.footprints.every((f) => B.boardOnlyFootprint(f)) && !p.noFootprint.length) return applyPlan({ plan: p, nl }, false);
    setPlan({ plan: p, nl });
  }, [ready, project.id, applyPlan]);

  // Asked from the schematic ("Update the PCB"): as soon as the board is open.
  const { updateRequest, onUpdateTaken } = props;
  const opened = !!view;
  useEffect(() => {
    if (!updateRequest || !opened || readOnly) return;
    onUpdateTaken();
    queueMicrotask(() => void planUpdate());
  }, [updateRequest, opened, readOnly, onUpdateTaken, planUpdate]);

  const placePart = useCallback(
    (part: Chosen, at: Pt, angle: number) =>
      run((root, v) => B.placeFootprint(root, v, part.def, { libId: part.libId, at, angle, side: live.current.active === 'B.Cu' ? 'bottom' : 'top', ref: B.nextRef(v, refPrefix(part.libId)), value: part.value })),
    [run],
  );
  /** Read a part chosen in the Parts panel, and take it in hand. */
  const take = useCallback(
    async (r: PlaceRequest): Promise<Chosen | null> => {
      const failed = (text: string) => {
        setStatus({ kind: 'error', text });
        props.onPlacingDone();
        return null;
      };
      setStatus(null);
      let libId = r.kind === 'footprint' ? `${r.lib}:${r.name}` : r.kind === 'library' ? (r.footprint ?? '') : '';
      let value = r.kind === 'footprint' ? r.name : r.kind === 'library' ? (r.value ?? r.name) : '';
      if (r.kind === 'starter') {
        const s = await window.studio.pcb.starterPart(project.id, r.partId);
        if (isError(s)) return failed(s.error);
        libId = s.footprint;
        value = PCB_CATALOGUE.find((p) => p.id === r.partId)?.value ?? r.partId;
      }
      if (!libId) return failed('That part has no footprint of its own. Place it on the schematic and choose one there.');
      const f = await window.studio.pcb.libFootprint(project.id, libId);
      if (isError(f)) return failed(f.error);
      const def = B.parseBoard(`(kicad_pcb ${f.text})`).find((x): x is SExpr[] => Array.isArray(x) && (x[0] as { atom: string }).atom === 'footprint');
      if (!def) return failed('That footprint could not be read.');
      const part = { libId, def, value };
      setTool('footprint');
      setFpChoice(part);
      return part;
    },
    [project.id, setTool], // eslint-disable-line react-hooks/exhaustive-deps
  );
  useEffect(() => {
    const r = props.placeRequest;
    if (!r || readOnly) return;
    props.onPlaceTaken();
    queueMicrotask(() => void take(r));
  }, [props.placeRequest]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (tool !== 'footprint') props.onPlacingDone();
  }, [tool]); // eslint-disable-line react-hooks/exhaustive-deps
  /** The Place a part tool opens the Parts panel, ready to type. */
  const pickTool = useCallback(
    (t: Tool) => {
      setTool(t);
      if (t === 'footprint') props.onFindParts();
    },
    [setTool], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // A part dragged from the Parts panel: it follows the pointer, and stays where it is let go.
  const dragged = useRef<Promise<Chosen | null> | null>(null);
  const placeOver = (x: number, y: number): Pt | null => {
    const r = wrapRef.current?.getBoundingClientRect();
    return r && canvasRef.current && x > r.left && x < r.right && y > r.top && y < r.bottom ? snapPt(toBoard(x, y)) : null;
  };
  const target: DropTarget = {
    begin: (r) => {
      setPlaceAngle(0);
      dragged.current = readOnly ? Promise.resolve(null) : take(r);
    },
    over: (x, y) => {
      const at = placeOver(x, y);
      setCursor(at);
      return !!at;
    },
    drop: (x, y) => {
      const waiting = dragged.current;
      dragged.current = null;
      const at = placeOver(x, y);
      void waiting?.then((part) => {
        setTool('select');
        if (part && at) placePart(part, at, 0);
      });
    },
    cancel: () => {
      const waiting = dragged.current;
      dragged.current = null;
      void waiting?.then(() => setTool('select'));
      setCursor(null);
    },
  };
  const { onDropTarget } = props;
  useLayoutEffect(() => onDropTarget(target));
  useEffect(() => () => onDropTarget(null), [onDropTarget]);
  const placeHole = useCallback(
    async (at: Pt) => {
      const h = HOLES[holeSize]!;
      const r = await window.studio.pcb.libFootprint(project.id, h.lib);
      let def: SExpr[] | undefined;
      if (!isError(r)) def = B.parseBoard(`(kicad_pcb ${r.text})`).find((e): e is SExpr[] => Array.isArray(e) && (e[0] as { atom: string }).atom === 'footprint');
      if (!def) {
        // Not in the libraries here: a plain non-plated hole with its courtyard.
        const t = `(footprint "MountingHole" (layer "F.Cu") (attr exclude_from_pos_files exclude_from_bom) (property "Reference" "H" (at 0 -${h.drill} 0) (layer "F.SilkS") (hide yes) (effects (font (size 1 1) (thickness 0.15)))) (property "Value" "${h.name}" (at 0 ${h.drill} 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15)))) (fp_circle (center 0 0) (end ${h.drill / 2 + 0.25} 0) (stroke (width 0.05) (type solid)) (fill none) (layer "F.CrtYd")) (pad "" np_thru_hole circle (at 0 0) (size ${h.drill} ${h.drill}) (drill ${h.drill}) (layers "*.Cu" "*.Mask")))`;
        def = B.parseBoard(`(kicad_pcb ${t})`).find((e): e is SExpr[] => Array.isArray(e) && (e[0] as { atom: string }).atom === 'footprint');
      }
      if (def) run((root, v) => B.placeFootprint(root, v, def!, { libId: h.lib, at, ref: B.nextRef(v, 'H'), value: h.name }));
    },
    [holeSize, project.id, run],
  );

  // Finish a multi-point drawing (zone, keepout, polygon outline, polygon).
  const closeShape = useCallback(
    (all: Pt[]) => {
      const ps = all.filter((p, i) => i === 0 || B.dist(p, all[i - 1]!) > 1e-6);
      if (ps.length < 3) return;
      const t = live.current.tool;
      const layer = live.current.active;
      if (t === 'zone') run((root, v) => B.addZone(root, v, { net: zoneNet, layers: [v.copper.includes(layer) ? layer : 'F.Cu'], outline: ps, clearance: Math.max(0.3, clearance), minThickness: Math.max(0.2, rules.minTrackMm) }), `Zone added on ${layer} for ${zoneNet || 'no net'}. Fill zones (B) to pour it.`);
      else if (t === 'keepout') run((root, v) => B.addZone(root, v, { net: '', layers: v.copper, outline: ps, keepout: { tracks: true, vias: true, pads: false, pour: true, footprints: false } }));
      else if (t === 'outline') run((root) => B.addGraphic(root, { kind: 'poly', layer: 'Edge.Cuts', pts: ps, width: 0.1 }));
      else if (t === 'poly') run((root) => B.addGraphic(root, { kind: 'poly', layer: drawLayer, pts: ps, width: 0.15 }));
      setPts([]);
    },
    [run, zoneNet, clearance, rules.minTrackMm, drawLayer],
  );

  // ── pointer ──
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const v = live.current.view;
    if (!v) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    if (e.button === 1 || e.button === 2 || (e.button === 0 && e.altKey)) {
      setDrag({ kind: 'pan', sx: e.clientX, sy: e.clientY, cx: cam.x, cy: cam.y });
      return;
    }
    if (e.button !== 0) return;
    const raw = toBoard(e.clientX, e.clientY);
    const p = snapPt(raw);
    const tol = 4 / cam.s;
    if (readOnly && tool !== 'select' && tool !== 'measure') return setStatus({ kind: 'warn', text: 'The full PCB editor has this board open; editing here is paused until it is closed.' });
    switch (tool) {
      case 'select': {
        const id = hitTest(v, raw, tol, active, hidden);
        if (id) {
          let sel = selection.includes(id) ? selection : e.shiftKey ? [...selection, id] : [id];
          sel = expandGroups(sel);
          setSelection(sel);
          if (!readOnly) setDrag({ kind: 'move', from: p, d: { x: 0, y: 0 }, ids: sel });
        } else {
          if (!e.shiftKey) setSelection([]);
          setDrag({ kind: 'box', a: raw, b: raw });
        }
        return;
      }
      case 'measure':
        setDrag({ kind: 'measure', a: p, b: p });
        return;
      case 'route': {
        if (!routing) {
          const c = copperAt(raw);
          const layer = c ? (c.layers.includes(active) ? active : c.layer) : v.copper.includes(active) ? active : v.copper[0]!;
          if (layer !== active) setActive(layer);
          const start = c ? c.at : p;
          setRouting({ net: c?.net ?? '', layer, runs: [{ layer, pts: [start] }], vias: [], width });
          if (c?.net) setHighlightNet(c.net);
          return;
        }
        const pr = live.current.preview;
        if (!pr) return;
        if (pr.bad && routeMode === 'walkaround') return setStatus({ kind: 'warn', text: 'The track cannot get there without coming too close to other copper. Try another way, add a via (V), or use Highlight mode.' });
        const runs = [...routing.runs];
        const last = runs[runs.length - 1]!;
        runs[runs.length - 1] = { ...last, pts: [...last.pts, ...pr.pts.slice(1)] };
        const next = { ...routing, runs };
        setPreview(null);
        if (pr.finishOn || e.detail >= 2) {
          live.current.routing = next;
          finishRoute();
        } else setRouting(next);
        return;
      }
      case 'via': {
        const c = copperAt(raw);
        const at = c?.at && B.dist(c.at, raw) < via.size ? c.at : p;
        run((root, vv) => B.addCopper(root, vv, [], [{ at, size: via.size, drill: via.drill, net: c?.net ?? '' }]));
        return;
      }
      case 'footprint':
        if (!fpChoice) return setStatus({ kind: 'info', text: 'Choose a part in the Parts panel first' });
        placePart(fpChoice, p, placeAngle);
        return;
      case 'hole':
        void placeHole(p);
        return;
      case 'outline':
        if (outlineShape === 'rect' || outlineShape === 'circle') {
          if (!pts.length) setPts([p]);
          else {
            if (outlineShape === 'rect') run((root) => B.addGraphic(root, { kind: 'rect', layer: 'Edge.Cuts', pts: [pts[0]!, p], width: 0.1 }), 'Board outline drawn.');
            else run((root) => B.addGraphic(root, { kind: 'circle', layer: 'Edge.Cuts', pts: [pts[0]!, p], width: 0.1 }), 'Board outline drawn.');
            setPts([]);
          }
          return;
        }
      // falls through: a polygon outline
      case 'zone':
      case 'keepout':
      case 'poly':
        if (e.detail >= 2 || (pts.length >= 3 && B.dist(p, pts[0]!) < tol * 2)) closeShape(pts);
        else setPts([...pts, p]);
        return;
      case 'line':
      case 'rect':
      case 'circle':
      case 'dimension':
        if (!pts.length) setPts([p]);
        else {
          run((root) => B.addGraphic(root, { kind: tool, layer: tool === 'dimension' ? 'Dwgs.User' : drawLayer, pts: [pts[0]!, p], width: tool === 'dimension' ? 0.15 : drawLayer === 'Edge.Cuts' ? 0.1 : 0.15 }));
          setPts([]);
        }
        return;
      case 'arc':
        if (pts.length < 2) setPts([...pts, p]);
        else {
          run((root) => B.addGraphic(root, { kind: 'arc', layer: drawLayer, pts: [pts[0]!, pts[1]!, p], width: 0.15 }));
          setPts([]);
        }
        return;
      case 'text':
        run((root) => B.addGraphic(root, { kind: 'text', layer: drawLayer, pts: [p], text: textValue || 'Text', size: 1 }));
        return;
    }
  };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const v = live.current.view;
    if (!v) return;
    const raw = toBoard(e.clientX, e.clientY);
    const p = snapPt(raw);
    setCursor(p);
    if (drag?.kind === 'pan') steady.current.fit = false;
    if (drag?.kind === 'pan') return setCam((c) => ({ ...c, x: drag.cx + e.clientX - drag.sx, y: drag.cy + e.clientY - drag.sy }));
    if (drag?.kind === 'move') return setDrag({ ...drag, d: { x: p.x - drag.from.x, y: p.y - drag.from.y } });
    if (drag?.kind === 'box') return setDrag({ ...drag, b: raw });
    if (drag?.kind === 'measure') return setDrag({ ...drag, b: p });
    if (tool === 'route' && routing) {
      const pad = padAt(raw);
      computePreview(pad && B.realNet(pad.pad.net) === routing.net ? pad.pad.at : p);
      return;
    }
    if (tool === 'select') setHover(hitTest(v, raw, 4 / cam.s, active, hidden));
  };
  const onPointerUp = () => {
    const v = live.current.view;
    if (!drag || !v) return setDrag(null);
    if (drag.kind === 'move' && (drag.d.x || drag.d.y)) {
      const movable = drag.ids.filter((id) => {
        const it = v.byUuid.get(id);
        return it && !('locked' in it.item && it.item.locked);
      });
      if (movable.length < drag.ids.length) setStatus({ kind: 'info', text: 'Locked items stay where they are (L unlocks).' });
      const fps = movable.filter((id) => v.byUuid.get(id)?.kind === 'footprint');
      run((root, vv) => {
        let r = B.moveItems(root, vv, movable, drag.d);
        if (tracksFollow && fps.length) r = B.stretchTracks(r, vv, fps, drag.d, new Set(movable));
        return r;
      });
    } else if (drag.kind === 'box') {
      const b = { x0: Math.min(drag.a.x, drag.b.x), y0: Math.min(drag.a.y, drag.b.y), x1: Math.max(drag.a.x, drag.b.x), y1: Math.max(drag.a.y, drag.b.y) };
      if (b.x1 - b.x0 > 0.2 || b.y1 - b.y0 > 0.2) setSelection(expandGroups(itemsInBox(v, b, drag.b.x < drag.a.x, hidden)));
    } else if (drag.kind === 'measure') {
      setStatus({ kind: 'info', text: `Distance ${fmt(B.dist(drag.a, drag.b), 3)} mm (dx ${fmt(drag.b.x - drag.a.x, 3)}, dy ${fmt(drag.b.y - drag.a.y, 3)}), angle ${fmt((-Math.atan2(drag.b.y - drag.a.y, drag.b.x - drag.a.x) * 180) / Math.PI, 1)}°` });
      return setDrag({ ...drag });
    }
    setDrag(null);
  };
  const onDoubleClick = (e: React.MouseEvent) => {
    const v = live.current.view;
    if (!v || tool !== 'select') return;
    // A double-click on a track selects the whole connected track.
    const id = hitTest(v, toBoard(e.clientX, e.clientY), 4 / cam.s, active, hidden);
    const it = id ? v.byUuid.get(id) : undefined;
    if (it?.kind === 'track' && conn) {
      const item = conn.items.find((c) => c.key === id);
      if (!item) return;
      const isl = conn.island[item.id];
      setSelection(conn.items.filter((c) => conn.island[c.id] === isl && (c.kind === 'track' || c.kind === 'via')).map((c) => c.key));
    }
  };

  // ── keys ──
  const rotateSel = useCallback(
    (deg: number) => {
      const { view: v, selection: sel } = live.current;
      if (!v || !sel.length) return;
      const b = selectionBox(v, sel);
      if (!b) return;
      const c = sel.length === 1 && v.byUuid.get(sel[0]!)?.kind === 'footprint' ? (v.byUuid.get(sel[0]!)!.item as B.BrdFootprint).at : { x: snap((b.x0 + b.x1) / 2, live.current.grid), y: snap((b.y0 + b.y1) / 2, live.current.grid) };
      run((root, vv) => B.rotateItems(root, vv, sel, c, deg));
    },
    [run],
  );
  const deleteSel = useCallback(() => {
    const sel = live.current.selection;
    if (!sel.length) return;
    run((root, v) => B.deleteItems(root, v, sel));
    setSelection([]);
  }, [run]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, [contenteditable]')) return;
      if (!wrapRef.current?.isConnected || !wrapRef.current.offsetParent) return;
      const k = e.key.toLowerCase();
      const ctrl = e.ctrlKey || e.metaKey;
      const { routing: r, selection: sel, view: v } = live.current;
      if (ctrl && k === 's') {
        e.preventDefault();
        void save();
      } else if (ctrl && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (ctrl && k === 'y') {
        e.preventDefault();
        redo();
      } else if (ctrl && k === 'a' && v) {
        e.preventDefault();
        setSelection([...v.byUuid.keys()]);
      } else if (ctrl && k === 'c' && v && sel.length) {
        e.preventDefault();
        const b = selectionBox(v, sel)!;
        setClip({ els: B.copyEls(v, sel), at: { x: b.x0, y: b.y0 } });
        setStatus({ kind: 'info', text: `${sel.length} item${sel.length === 1 ? '' : 's'} copied` });
      } else if (ctrl && k === 'v' && clip) {
        e.preventDefault();
        const at = cursor ?? { x: clip.at.x + 5, y: clip.at.y + 5 };
        run((root, vv) => B.pasteEls(root, vv, clip.els, { x: snap(at.x - clip.at.x, grid), y: snap(at.y - clip.at.y, grid) }));
      } else if (ctrl && k === 'd' && v && sel.length) {
        e.preventDefault();
        run((root, vv) => B.pasteEls(root, vv, B.copyEls(vv, sel), { x: 5, y: 5 }));
      } else if (ctrl && k === 'g' && sel.length) {
        e.preventDefault();
        if (e.shiftKey) run((root) => B.removeGroups(root, live.current.groups.filter((g) => g.members.some((m) => sel.includes(m))).map((g) => g.uuid)), 'Ungrouped');
        else run((root) => B.addGroup(root, sel), 'Grouped: they now select and move together');
      } else if (ctrl) return;
      else if (k === 'escape') {
        if (r && r.runs.some((x) => x.pts.length > 1)) finishRoute();
        else if (r) {
          setRouting(null);
          setPreview(null);
          setHighlightNet(null);
        } else if (pts.length) setPts([]);
        else setTool('select');
      } else if (k === 'delete' || (k === 'backspace' && !r)) deleteSel();
      else if (k === 'backspace' && r) {
        const runs = [...r.runs];
        const last = runs[runs.length - 1]!;
        if (last.pts.length > 1) runs[runs.length - 1] = { ...last, pts: last.pts.slice(0, -1) };
        else if (runs.length > 1) runs.pop();
        setRouting({ ...r, runs, vias: runs.length < r.runs.length ? r.vias.slice(0, -1) : r.vias });
      } else if (k === 'v' && r) addRouteVia();
      else if (k === '/') setBendFlip((b) => !b);
      else if (k === 'r') {
        if (live.current.tool === 'footprint') setPlaceAngle((a) => B.normDeg(a + (e.shiftKey ? -90 : 90)));
        else rotateSel(e.shiftKey ? -90 : 90);
      } else if (k === 'f' && sel.length) run((root, vv) => B.flipItems(root, vv, sel));
      else if (k === 'l' && sel.length && v) {
        const anyUnlocked = sel.some((id) => {
          const it = v.byUuid.get(id);
          return it && 'locked' in it.item && !it.item.locked;
        });
        run((root, vv) => B.setLockedItems(root, vv, sel, anyUnlocked), anyUnlocked ? 'Locked' : 'Unlocked');
      } else if (k === 'b') void fillZones();
      else if (k === 'n' && v && cursor) {
        const c = copperAt(cursor);
        setHighlightNet((h) => (c?.net && h !== c.net ? c.net : null));
      } else if (k === 'o' && cursor) {
        setOrigin(cursor);
        setStatus({ kind: 'info', text: `Origin set at ${fmt(cursor.x)}, ${fmt(cursor.y)} mm: coordinates now count from there` });
      } else if (k === 'home') fit();
      else if (k === 'pageup' && v) setActive(v.copper[0]!);
      else if (k === 'pagedown' && v) setActive(v.copper[v.copper.length - 1]!);
      else if (k === '+' || k === '=') zoomAt(1.25);
      else if (k === '-') zoomAt(0.8);
      else {
        const tl = TOOL_BY_KEY.get(k);
        if (tl && !(k === 'v' && r)) pickTool(tl);
        else return;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [save, undo, redo, finishRoute, addRouteVia, rotateSel, deleteSel, run, fillZones, copperAt, cursor, clip, grid, pts, fit, zoomAt, setTool, pickTool, expandGroups]);

  // ── drawing ──
  /** The part in hand, laid out about its own origin. */
  const held = useMemo(() => {
    if (!fpChoice) return null;
    try {
      const blank = B.parseBoard('(kicad_pcb (version 20240108) (generator "tariro_studio") (layers (0 "F.Cu" signal) (31 "B.Cu" signal)))');
      const placed = B.placeFootprint(blank, B.buildBoardView(blank), fpChoice.def, { libId: fpChoice.libId, at: { x: 0, y: 0 }, angle: placeAngle, side: active === 'B.Cu' ? 'bottom' : 'top', ref: '', value: fpChoice.value });
      return B.buildBoardView(placed.root).footprints[0] ?? null;
    } catch {
      return null;
    }
  }, [fpChoice, placeAngle, active]);
  const overlays = useMemo<Overlay[]>(() => {
    const o: Overlay[] = [];
    if (tool === 'footprint' && held && cursor) o.push({ kind: 'part', at: cursor, fp: held });
    if (routing) {
      for (const r of routing.runs) if (r.pts.length > 1) o.push({ kind: 'track', pts: r.pts, width: routing.width, layer: r.layer });
      for (const v of routing.vias) o.push({ kind: 'via', at: v, size: via.size, drill: via.drill });
      if (preview) {
        o.push({ kind: 'track', pts: preview.pts, width: routing.width, layer: routing.layer, bad: preview.bad });
        if (preview.conflicts.length) o.push({ kind: 'conflict', shapes: preview.conflicts });
      }
    }
    if (pts.length && cursor) {
      const colour = tool === 'zone' ? layerColour(active, colours) : tool === 'keepout' ? '#ff7a7a' : tool === 'outline' ? layerColour('Edge.Cuts', colours) : layerColour(drawLayer, colours);
      if (tool === 'rect' || (tool === 'outline' && outlineShape === 'rect')) o.push({ kind: 'path', pts: [pts[0]!, { x: cursor.x, y: pts[0]!.y }, cursor, { x: pts[0]!.x, y: cursor.y }], closed: true, colour });
      else if (tool === 'circle' || (tool === 'outline' && outlineShape === 'circle')) o.push({ kind: 'path', pts: B.circlePoints(pts[0]!, B.dist(pts[0]!, cursor), 0.05), closed: true, colour });
      else if (tool === 'arc' && pts.length === 2) o.push({ kind: 'path', pts: B.arcPoints(pts[0]!, pts[1]!, cursor, 0.02), colour });
      else o.push({ kind: 'path', pts: [...pts, cursor], closed: ['zone', 'keepout', 'poly', 'outline'].includes(tool), colour, dashed: tool === 'zone' || tool === 'keepout', ...(tool === 'zone' ? { fill: `${colour}30` } : {}) });
    }
    if (drag?.kind === 'box') o.push({ kind: 'box', a: drag.a, b: drag.b, crossing: drag.b.x < drag.a.x });
    if (drag?.kind === 'measure') o.push({ kind: 'measure', a: drag.a, b: drag.b });
    if (cursor && tool !== 'select') o.push({ kind: 'cursor', at: cursor });
    if (cursor && tool === 'via' && world) o.push({ kind: 'via', at: cursor, size: via.size, drill: via.drill, bad: !world.viaClear(cursor, via.size, via.drill, '', clearance) });
    return o;
  }, [routing, preview, pts, cursor, tool, drag, via, world, clearance, active, colours, drawLayer, outlineShape, held]);
  const real = look === 'real' && active !== 'B.Cu' && !COPPER_TOOLS.includes(tool);

  const { onBoard } = props;
  useEffect(() => {
    if (doc) onBoard(doc);
  }, [doc, onBoard]);

  const markers = useMemo(() => (drc ? drc.violations.filter((x) => x.code !== 'unconnected_items').slice(0, 2000).map((x) => ({ at: x.at, severity: x.severity })) : []), [drc]);
  const frame = useRef(0);
  useEffect(() => {
    const canvas = canvasRef.current;
    const el = wrapRef.current;
    if (!canvas || !el || !view || !conn) return;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const dpr = window.devicePixelRatio || 1;
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      drawBoard(ctx, {
        view,
        conn,
        cam,
        dpr,
        w,
        h,
        active,
        hidden,
        colours,
        selection: new Set(selection),
        hover,
        highlightNet,
        offset: drag?.kind === 'move' ? drag.d : null,
        ratsnest: showRats,
        markers,
        focus,
        overlays,
        grid,
        showGrid,
        real,
        bodies: showBodies ? (f) => bodyPictures(f, onBody) : null,
      });
      canvas.dataset.ready = 'yes';
    });
  }, [view, conn, cam, active, hidden, colours, selection, hover, highlightNet, drag, showRats, markers, focus, overlays, grid, showGrid, real, showBodies, bodiesIn, onBody]);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    // A panel folded away or opened: the fitted board fills the new room, any other view keeps its middle.
    const ro = new ResizeObserver(() => {
      const was = steady.current;
      const [w, h] = [el.clientWidth, el.clientHeight];
      if (was.fit && (w !== was.w || h !== was.h)) return fit();
      const moved = was.w > 0;
      steady.current = { w, h, fit: was.fit };
      setCam((c) => ({ ...c, x: c.x + (moved ? (w - was.w) / 2 : 0), y: c.y + (moved ? (h - was.h) / 2 : 0) }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [view === null, fit]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => localStorage.setItem('tariro.pcb.colours', JSON.stringify(colours)), [colours]);

  // Test hook (the Electron tests drive the editor through it).
  useEffect(() => {
    const w = window as unknown as { __tariroBoard?: unknown };
    w.__tariroBoard = {
      screenOf: (p: Pt) => {
        const r = canvasRef.current?.getBoundingClientRect();
        const c = live.current.cam;
        return r ? { x: r.left + c.x + p.x * c.s, y: r.top + c.y + p.y * c.s } : null;
      },
      pad: (ref: string, n: string) => {
        const p = live.current.view?.footprints.find((f) => f.ref === ref)?.pads.find((q) => q.number === n);
        return p ? { x: p.at.x, y: p.at.y, net: p.net } : null;
      },
      footprint: (ref: string) => {
        const f = live.current.view?.footprints.find((x) => x.ref === ref);
        return f ? { at: f.at, angle: f.angle, side: f.side, uuid: f.uuid } : null;
      },
      counts: () => {
        const v = live.current.view;
        const c = live.current.conn;
        return v && c ? { footprints: v.footprints.length, tracks: v.tracks.length, vias: v.vias.length, zones: v.zones.length, graphics: v.graphics.length, unrouted: c.unrouted, shorts: c.shorts.length, outline: v.outline.loops.length, copper: v.copper } : null;
      },
      drc: () => (drcRef.current ? { errors: drcRef.current.errors, warnings: drcRef.current.warnings, codes: drcRef.current.violations.map((x) => x.code) } : null),
      dirty: () => live.current.dirty,
    };
    return () => {
      delete w.__tariroBoard;
    };
  }, []);
  if (loadError && !doc)
    return (
      <div className="sch-editor brd-editor" data-testid="brd-editor">
        <Note kind="error">{loadError}</Note>
      </div>
    );
  if (!doc || !view || !conn) return <Busy text="Opening the board…" />;

  const toolDef = TOOLS.find((t) => t.id === tool)!;
  const selected = selection.map((id) => view.byUuid.get(id)).filter((x): x is B.BrdItem => !!x);
  const drawLayers = view.layers.filter((l) => !l.name.endsWith('.Cu')).map((l) => l.name);
  const rel = (p: Pt) => ({ x: p.x - origin.x, y: p.y - origin.y });

  return (
    <div className="sch-editor brd-editor" data-testid="brd-editor">
      <div className="sch-commands" role="toolbar" aria-label="Board commands">
        <button type="button" className={`btn small${dirty ? ' primary' : ''}`} onClick={() => void save()} disabled={!dirty || saving || readOnly} data-tip="Save" data-keys="Ctrl+S" data-testid="brd-save">
          <Save className="icon sm" />
          {saving ? 'Saving…' : dirty ? 'Save' : 'Saved'}
        </button>
        <button type="button" className="btn small icon-only" onClick={undo} disabled={!past.length} aria-label="Undo" data-tip="Undo" data-keys="Ctrl+Z">
          <Undo2 className="icon sm" />
        </button>
        <button type="button" className="btn small icon-only" onClick={redo} disabled={!future.length} aria-label="Redo" data-tip="Redo" data-keys="Ctrl+Y">
          <Redo2 className="icon sm" />
        </button>
        <span className="sch-sep" />
        <button type="button" className="btn small icon-only" onClick={() => rotateSel(90)} disabled={!selection.length || readOnly} aria-label="Turn" data-tip="Turn 90°" data-keys="R">
          <RotateCcw className="icon sm" />
        </button>
        <button type="button" className="btn small icon-only" onClick={() => run((root, v) => B.flipItems(root, v, selection))} disabled={!selected.some((s) => s.kind === 'footprint') || readOnly} aria-label="Flip to the other side" data-tip="Flip to the other side" data-keys="F" data-testid="brd-flip">
          <ArrowLeftRight className="icon sm" />
        </button>
        <button type="button" className="btn small icon-only" onClick={() => run((root, v) => B.setLockedItems(root, v, selection, !selected.every((s) => 'locked' in s.item && s.item.locked)))} disabled={!selection.length || readOnly} aria-label="Lock or unlock" data-tip="Lock / unlock" data-keys="L">
          <Lock className="icon sm" />
        </button>
        <button type="button" className="btn small icon-only" onClick={() => run((root, v) => B.pasteEls(root, v, B.copyEls(v, selection), { x: 5, y: 5 }))} disabled={!selection.length || readOnly} aria-label="Duplicate" data-tip="Duplicate" data-keys="Ctrl+D">
          <Copy className="icon sm" />
        </button>
        <button type="button" className="btn small icon-only" onClick={deleteSel} disabled={!selection.length || readOnly} aria-label="Delete" data-tip="Delete" data-keys="Del">
          <Trash2 className="icon sm" />
        </button>
        <span className="sch-sep" />
        <button type="button" className="btn small" onClick={() => void planUpdate()} disabled={readOnly || !!busy} data-tip="Bring the board up to date with the schematic: new parts, changed values and footprints, connections" data-testid="brd-update">
          Update from schematic
        </button>
        <button type="button" className="btn small" onClick={() => void autorouteHere()} disabled={readOnly || !!routeJob || !conn.unrouted} data-tip="Route every unrouted connection here, keeping the clearances (nets with a zone are left to it)" data-testid="brd-autoroute">
          <Wand2 className="icon sm" />
          Autoroute
        </button>
        <button type="button" className="btn small" onClick={() => void fillZones()} disabled={readOnly || !!busy || !view.zones.some((z) => !z.keepout)} data-tip="Pour the copper zones" data-keys="B" data-testid="brd-fill">
          Fill zones
        </button>
        <span className="sch-grow" />
        <div className="segmented small" role="group" aria-label="How the board is drawn">
          {(['real', 'layers'] as const).map((l) => (
            <button key={l} type="button" className={look === l ? 'on' : ''} aria-pressed={look === l} onClick={() => setLook(l)} data-tip={l === 'real' ? 'The board as it will look, with its parts on it' : 'Every layer in its own colour, for routing'} data-testid={`brd-look-${l}`}>
              {l === 'real' ? 'Real' : 'Layers'}
            </button>
          ))}
        </div>
        <button type="button" className={`btn small${props.threeD ? ' on' : ''}`} aria-pressed={props.threeD} onClick={props.onThreeD} data-tip="The board in 3D, in a window beside your work: it follows what you change" data-testid="brd-3d">
          <Box className="icon sm" />
          3D window
        </button>
        <label className="brd-select" data-tip="The copper layer you route and place on" data-keys="PgUp PgDn">
          <span className="brd-swatch" style={{ background: layerColour(active, colours) }} />
          <select value={active} onChange={(e) => setActive(e.target.value)} data-testid="brd-layer" aria-label="Active layer">
            {view.copper.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </label>
        {!online && (
        <button type="button" className="btn small" onClick={props.onOpenFullEditor} disabled={!kicadReady} data-tip="The full PCB editor, for its push-and-shove router, differential pairs and footprint editor">
          {editing ? 'Full editor is open' : 'Full editor'}
        </button>
        )}
        <DetailsButton open={props.details} onDetails={props.onDetails} testid="brd-details" />
      </div>

      {readOnly && <Note kind="info">The full PCB editor has this board open, so editing here is paused. Save and close it there to continue here.</Note>}
      {conflict !== null && <Conflict what="board" onLoad={() => openText(conflict)} onKeep={() => setConflict(null)} />}

      <div className={`sch-work${props.details ? '' : ' no-details'}`}>
        <div className="sch-tools" role="toolbar" aria-label="Board tools" aria-orientation="vertical">
          {TOOL_GROUPS.map((group, gi) => (
            <div key={gi} className="sch-tool-group">
              {group.map((t) => (
                <button key={t.id} type="button" className={tool === t.id ? 'on' : ''} onClick={() => pickTool(t.id)} aria-label={t.name} aria-pressed={tool === t.id} data-tip={t.name} data-keys={t.key || undefined} data-testid={`brd-tool-${t.id}`}>
                  <ToolGlyph tool={t.id} />
                </button>
              ))}
            </div>
          ))}
        </div>

        <div className="sch-canvas-col">
          <div ref={wrapRef} className={`sch-canvas brd-canvas tool-${tool}${drag?.kind === 'pan' ? ' panning' : ''}`} onContextMenu={(e) => e.preventDefault()}>
            <canvas ref={canvasRef} className="brd-canvas-el" data-testid="brd-canvas" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onDoubleClick={onDoubleClick} onPointerLeave={() => setHover(null)} />
            <div className={`sch-float${tool === 'select' ? ' resting' : ''}`}>
              <div className="sch-options" data-testid="brd-options">
                <strong>{toolDef.name}</strong>
                {tool === 'route' && (
                  <>
                    <label className="sch-opt">
                      Mode
                      <select value={routeMode} onChange={(e) => setRouteMode(e.target.value as RouteMode)} data-testid="brd-route-mode">
                        <option value="walkaround">Walk around</option>
                        <option value="highlight">Highlight collisions</option>
                        <option value="free">Free angle</option>
                      </select>
                    </label>
                    <label className="sch-opt">
                      Corners
                      <select value={posture90 ? '90' : arcRadius > 0 ? 'arc' : '45'} onChange={(e) => {
                        setPosture90(e.target.value === '90');
                        setArcRadius(e.target.value === 'arc' ? Math.max(0.5, width * 4) : 0);
                      }}>
                        <option value="45">45°</option>
                        <option value="90">90°</option>
                        <option value="arc">Rounded (arcs)</option>
                      </select>
                    </label>
                  </>
                )}
                {(tool === 'route' || tool === 'select') && (
                  <label className="sch-opt" data-tip="New tracks; the Default class gives the starting width">
                    Track
                    <select value={String(width)} onChange={(e) => setTrackWidth(Number(e.target.value))} data-testid="brd-width">
                      {[...new Set([rules.netclass.trackMm, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.8, 1, 1.5, 2].filter((w) => w >= rules.minTrackMm))].sort((a, b) => a - b).map((w) => (
                        <option key={w} value={w}>
                          {w} mm{w === rules.netclass.trackMm ? ' (class)' : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {(tool === 'route' || tool === 'via') && (
                  <label className="sch-opt">
                    Via
                    <select value={`${via.size}/${via.drill}`} onChange={(e) => {
                      const [s, d] = e.target.value.split('/').map(Number);
                      setViaSize({ size: s!, drill: d! });
                    }}>
                      {[[rules.netclass.viaDiameterMm, rules.netclass.viaDrillMm], [0.45, 0.2], [0.6, 0.3], [0.8, 0.4], [1, 0.5]].filter(([s, d]) => s! >= rules.minViaDiameterMm && d! >= rules.minHoleMm).map(([s, d]) => (
                        <option key={`${s}/${d}`} value={`${s}/${d}`}>
                          {s} / {d} mm
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {(tool === 'zone') && (
                  <label className="sch-opt">
                    Net
                    <select value={zoneNet} onChange={(e) => setZoneNet(e.target.value)} data-testid="brd-zone-net">
                      {[...new Set([...view.nets.filter((n) => !n.startsWith('unconnected-')), zoneNet])].map((n) => (
                        <option key={n} value={n}>
                          {n || '(none)'}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {tool === 'outline' && (
                  <label className="sch-opt">
                    Shape
                    <select value={outlineShape} onChange={(e) => setOutlineShape(e.target.value as 'rect' | 'poly' | 'circle')}>
                      <option value="rect">Rectangle</option>
                      <option value="poly">Polygon</option>
                      <option value="circle">Circle</option>
                    </select>
                  </label>
                )}
                {['line', 'rect', 'circle', 'arc', 'poly', 'text'].includes(tool) && (
                  <label className="sch-opt">
                    Layer
                    <select value={drawLayer} onChange={(e) => setDrawLayer(e.target.value)}>
                      {[...view.copper, ...drawLayers].map((l) => (
                        <option key={l} value={l}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {tool === 'text' && (
                  <label className="sch-opt grow">
                    Text
                    <input value={textValue} onChange={(e) => setTextValue(e.target.value)} />
                  </label>
                )}
                {tool === 'hole' && (
                  <label className="sch-opt">
                    Size
                    <select value={holeSize} onChange={(e) => setHoleSize(Number(e.target.value))}>
                      {HOLES.map((h, i) => (
                        <option key={h.name} value={i}>
                          {h.name} ({h.drill} mm)
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {tool === 'footprint' && (
                  <span className="sch-armed">
                    {fpChoice ? (
                      <>
                        Placing <b>{fpChoice.value || fpChoice.libId}</b>
                        {placeAngle ? `, turned ${B.normDeg(placeAngle)}°` : ''}
                      </>
                    ) : (
                      'Choose a part in the Parts panel'
                    )}
                  </span>
                )}
                {tool === 'select' && (
                  <label className="sch-opt" data-tip="Tracks ending on a part's pads stretch to follow it">
                    <input type="checkbox" checked={tracksFollow} onChange={(e) => setTracksFollow(e.target.checked)} /> Tracks follow parts
                  </label>
                )}
              </div>
              {tool !== 'select' && <ToolTip text={toolDef.hint} />}
            </div>
            {(status || busy || routeJob) && (
              <div className="sch-status-note" role="status" data-testid="brd-status">
                {routeJob ? (
                  <Note kind="info">
                    Routing {routeJob.done + 1} of {routeJob.total}
                    {routeJob.net ? ` (${routeJob.net})` : ''}…{' '}
                    <button type="button" className="btn small" onClick={() => (stopRoute.current = true)}>
                      Stop
                    </button>
                  </Note>
                ) : busy ? (
                  <Note kind="info">{busy}</Note>
                ) : status ? (
                  <Note kind={status.kind}>{status.text}</Note>
                ) : null}
                {status && !busy && !routeJob && (
                  <button type="button" className="btn small icon-only" onClick={() => setStatus(null)} aria-label="Close the message">
                    ×
                  </button>
                )}
              </div>
            )}
            {plan && <UpdateDialog plan={plan.plan} onApply={(rm) => void applyPlan(plan, rm)} onCancel={() => setPlan(null)} />}
            <div className="sch-zoom">
              {cursor && (
                <span className="sch-coords" aria-live="off" data-testid="brd-coords">
                  X {fmt(rel(cursor).x)} Y {fmt(rel(cursor).y)}
                </span>
              )}
              <label className="sch-gridtoggle" data-tip="Grid (snap)">
                <input type="checkbox" checked={showGrid} onChange={(e) => setShowGrid(e.target.checked)} aria-label="Show the grid" /> Grid
                <select value={grid} onChange={(e) => setGrid(Number(e.target.value))} aria-label="Grid" data-testid="brd-grid">
                  {GRIDS.map((g) => (
                    <option key={g} value={g}>
                      {g} mm
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" className="btn small icon-only" onClick={() => zoomAt(0.8)} aria-label="Zoom out">
                <ZoomOut className="icon sm" />
              </button>
              <span className="sch-zoompct">{Math.round(cam.s * 10)}%</span>
              <button type="button" className="btn small icon-only" onClick={() => zoomAt(1.25)} aria-label="Zoom in">
                <ZoomIn className="icon sm" />
              </button>
              <button type="button" className="btn small icon-only" onClick={fit} aria-label="Fit the board" data-tip="Fit the board" data-keys="Home">
                <Maximize className="icon sm" />
              </button>
            </div>
          </div>
          <div className="brd-statusbar" data-testid="brd-statusbar">
            <span>
              <span className="brd-swatch" style={{ background: layerColour(active, colours) }} /> {active}
            </span>
            <span className={conn.unrouted ? 'warn' : 'ok'} data-testid="brd-unrouted">
              {conn.unrouted ? `${conn.unrouted} connection${conn.unrouted === 1 ? '' : 's'} to route` : 'Every connection routed'}
            </span>
            {drc && (
              <button type="button" className={`brd-link ${drc.errors ? 'bad' : 'ok'}`} onClick={() => (setPanel('checks'), props.onDetails(true))} data-testid="brd-drc-count">
                {drc.errors} error{drc.errors === 1 ? '' : 's'}, {drc.warnings} warning{drc.warnings === 1 ? '' : 's'}
              </button>
            )}
            {highlightNet && (
              <button type="button" className="brd-link" onClick={() => setHighlightNet(null)}>
                Net {highlightNet} ×
              </button>
            )}
            <span className="sch-grow" />
            <span>
              {view.footprints.length} parts, {view.tracks.length} tracks, {view.vias.length} vias
            </span>
          </div>
        </div>

        {props.details && (
        <aside className="pcb-side-panel sch-inspector brd-inspector" aria-label="Board details" data-testid="brd-inspector">
          <div className="brd-tabs" role="tablist">
            {(
              [
                ['props', 'Properties'],
                ['layers', 'Layers'],
                ['nets', 'Nets'],
                ['checks', 'Checks'],
                ['board', 'Board'],
              ] as Array<[Panel, string]>
            ).map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={panel === id} className={panel === id ? 'on' : ''} onClick={() => setPanel(id)} data-testid={`brd-panel-${id}`}>
                {label}
                {id === 'checks' && drc?.errors ? <span className="brd-badge">{drc.errors}</span> : null}
              </button>
            ))}
          </div>
          {panel === 'props' && <Properties view={view} conn={conn} selected={selected} readOnly={readOnly} run={run} onAlign={(how) => run((root, v) => alignItems(root, v, selection, how))} />}
          {panel === 'layers' && <LayersPanel view={view} hidden={hidden} setHidden={setHidden} colours={colours} setColours={setColours} active={active} setActive={setActive} showRats={showRats} setShowRats={setShowRats} showBodies={showBodies} setShowBodies={setShowBodies} />}
          {panel === 'nets' && <NetsPanel view={view} conn={conn} highlight={highlightNet} onHighlight={setHighlightNet} onSelect={(ids) => setSelection(ids)} />}
          {panel === 'checks' && (
            <ChecksPanel
              drc={drc}
              live={liveDrc}
              setLive={setLiveDrc}
              onGo={(v) => {
                setFocus(v.at);
                const ids = v.keys.map((k) => (k.includes('/') ? k.split('/')[0]! : k)).filter((k) => view.byUuid.has(k));
                setSelection(ids);
                fitTo({ x0: v.at.x - 6, y0: v.at.y - 5, x1: v.at.x + 6, y1: v.at.y + 5 });
              }}
            />
          )}
          {panel === 'board' && <BoardPanel view={view} rules={rules} readOnly={readOnly} run={run} onGoRules={props.onGoRules} onArrange={() => run((root, v) => arrangeAll(root, v, selection))} onEngineAutoroute={props.onEngineAutoroute} kicadReady={kicadReady} />}
        </aside>
        )}
      </div>
    </div>
  );
}

// ───────────────────────── edits made of several steps

type Align = 'left' | 'right' | 'top' | 'bottom' | 'hcenter' | 'vcenter' | 'hspread' | 'vspread';
function alignItems(root: SExpr[], v: B.BoardView, ids: string[], how: Align): SExpr[] {
  const items = ids.map((id) => ({ id, it: v.byUuid.get(id) })).filter((x): x is { id: string; it: B.BrdItem } => !!x.it && !('locked' in x.it.item && x.it.item.locked));
  if (items.length < 2) return root;
  const boxes = items.map((x) => ({ id: x.id, b: x.it.kind === 'footprint' ? x.it.item.box : selectionBox(v, [x.id])! }));
  const all = boxes.reduce((a, x) => B.unionBox(a, x.b), B.emptyBox());
  const moves = new Map<string, Pt>();
  if (how === 'hspread' || how === 'vspread') {
    const h = how === 'hspread';
    const sorted = [...boxes].sort((a, b) => (h ? a.b.x0 - b.b.x0 : a.b.y0 - b.b.y0));
    const total = sorted.reduce((s, x) => s + (h ? x.b.x1 - x.b.x0 : x.b.y1 - x.b.y0), 0);
    const gap = ((h ? all.x1 - all.x0 : all.y1 - all.y0) - total) / (sorted.length - 1);
    let at = h ? all.x0 : all.y0;
    for (const x of sorted) {
      moves.set(x.id, h ? { x: at - x.b.x0, y: 0 } : { x: 0, y: at - x.b.y0 });
      at += (h ? x.b.x1 - x.b.x0 : x.b.y1 - x.b.y0) + gap;
    }
  } else
    for (const x of boxes) {
      const d = { x: 0, y: 0 };
      if (how === 'left') d.x = all.x0 - x.b.x0;
      if (how === 'right') d.x = all.x1 - x.b.x1;
      if (how === 'top') d.y = all.y0 - x.b.y0;
      if (how === 'bottom') d.y = all.y1 - x.b.y1;
      if (how === 'hcenter') d.x = (all.x0 + all.x1) / 2 - (x.b.x0 + x.b.x1) / 2;
      if (how === 'vcenter') d.y = (all.y0 + all.y1) / 2 - (x.b.y0 + x.b.y1) / 2;
      moves.set(x.id, d);
    }
  // Each item changes once, and untouched elements keep their identity, so one view serves every move.
  let r = root;
  for (const [id, d] of moves) if (d.x || d.y) r = B.moveItems(r, v, [id], d);
  return r;
}
function arrangeAll(root: SExpr[], v: B.BoardView, selection: string[]): SExpr[] {
  const loop = v.outline.loops[0];
  if (!loop) throw new Error('Draw the board outline first: parts are arranged inside it.');
  const area = loop.reduce((b, p) => B.growBox(b, p), B.emptyBox());
  const ids = (selection.length ? selection : v.footprints.map((f) => f.uuid)).filter((id) => {
    const f = v.byUuid.get(id);
    return f?.kind === 'footprint' && !B.boardOnlyFootprint(f.item);
  });
  const moves = B.arrangeFootprints(v, ids, B.inflate(area, -Math.max(1, 0.5)), 1);
  if (moves.size < ids.length) throw new Error(`Only ${moves.size} of ${ids.length} parts fit inside the outline. Make the board bigger.`);
  let r = root;
  for (const [id, d] of moves) r = B.moveItems(r, v, [id], d);
  return r;
}

// ───────────────────────── side panels

function NumField({ label, value, onCommit, step = 0.05, min, disabled, testid, unit = 'mm' }: { label: string; value: number; onCommit(v: number): void; step?: number; min?: number; disabled?: boolean; testid?: string; unit?: string }) {
  const [text, setText] = useState(String(value));
  const [shownFor, setShownFor] = useState(value);
  if (shownFor !== value) {
    setShownFor(value);
    setText(String(value));
  }
  const done = () => {
    const n = Number(text);
    if (Number.isFinite(n) && n !== value && (min === undefined || n >= min)) onCommit(n);
    else setText(String(value));
  };
  return (
    <label className="sch-field">
      <span>
        {label}
        {unit ? ` (${unit})` : ''}
      </span>
      <input type="number" step={step} value={text} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()} disabled={disabled} data-testid={testid} />
    </label>
  );
}
function TextField({ label, value, onCommit, disabled, testid }: { label: string; value: string; onCommit(v: string): void; disabled?: boolean; testid?: string }) {
  const [text, setText] = useState(value);
  const [shownFor, setShownFor] = useState(value);
  if (shownFor !== value) {
    setShownFor(value);
    setText(value);
  }
  return (
    <label className="sch-field">
      <span>{label}</span>
      <input value={text} onChange={(e) => setText(e.target.value)} onBlur={() => text !== value && onCommit(text)} onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()} disabled={disabled} spellCheck={false} data-testid={testid} />
    </label>
  );
}

type Run = (f: (root: SExpr[], v: B.BoardView) => SExpr[] | { root: SExpr[]; ids?: string[]; id?: string }, ok?: string) => void;

function Properties({ view, conn, selected, readOnly, run, onAlign }: { view: B.BoardView; conn: B.Connectivity; selected: B.BrdItem[]; readOnly: boolean; run: Run; onAlign(how: Align): void }) {
  if (!selected.length) {
    const loop = view.outline.loops[0];
    const b = loop ? loop.reduce((bb, p) => B.growBox(bb, p), B.emptyBox()) : null;
    return (
      <section>
        <h4>The board</h4>
        <ul className="sch-counts">
          <li>Size: {b ? `${fmt(b.x1 - b.x0)} × ${fmt(b.y1 - b.y0)} mm` : 'no outline yet (Board outline tool, E)'}</li>
          <li>{view.copper.length} copper layers, {fmt(view.thickness)} mm thick</li>
          <li>{view.footprints.length} parts, {view.nets.length} nets</li>
          <li>{conn.unrouted ? `${conn.unrouted} connections to route` : 'Every connection routed'}</li>
          {conn.shorts.length > 0 && <li className="warn">{conn.shorts.length} short circuit{conn.shorts.length === 1 ? '' : 's'}</li>}
        </ul>
        <h4>Parts</h4>
        <ul className="sch-parts" data-testid="brd-parts">
          {view.footprints
            .slice()
            .sort((a, b) => a.ref.localeCompare(b.ref, undefined, { numeric: true }))
            .slice(0, 400)
            .map((f) => (
              <li key={f.uuid}>
                <span className="brd-part-row">
                  <PartPicture footprint={f.lib} value={f.value} />
                  <strong>{f.ref || '—'}</strong>
                  <span>{f.value}</span>
                  <small>{f.side === 'bottom' ? 'bottom' : ''}</small>
                </span>
              </li>
            ))}
        </ul>
      </section>
    );
  }
  if (selected.length > 1) {
    const kinds = new Map<string, number>();
    selected.forEach((s) => kinds.set(s.kind, (kinds.get(s.kind) ?? 0) + 1));
    const tracks = selected.filter((s): s is { kind: 'track'; item: B.BrdTrack } => s.kind === 'track');
    return (
      <section>
        <h4>{selected.length} items</h4>
        <p className="sch-live">{[...kinds].map(([k, n]) => `${n} ${k}${n === 1 ? '' : 's'}`).join(', ')}</p>
        {tracks.length > 0 && (
          <>
            <p className="sch-live">Track length: {fmt(tracks.reduce((s, t) => s + t.item.length, 0))} mm</p>
            <NumField label="Width of the tracks" value={tracks[0]!.item.width} onCommit={(w) => run((root, v) => B.setTrackProps(root, v, tracks.map((t) => t.item.uuid), { width: w }))} disabled={readOnly} />
          </>
        )}
        <h4>Align</h4>
        <div className="brd-buttons">
          {(
            [
              ['left', 'Left'],
              ['hcenter', 'Centre'],
              ['right', 'Right'],
              ['top', 'Top'],
              ['vcenter', 'Middle'],
              ['bottom', 'Bottom'],
              ['hspread', 'Spread across'],
              ['vspread', 'Spread down'],
            ] as Array<[Align, string]>
          ).map(([k, l]) => (
            <button key={k} type="button" className="btn small" onClick={() => onAlign(k)} disabled={readOnly}>
              {l}
            </button>
          ))}
        </div>
      </section>
    );
  }
  const s = selected[0]!;
  if (s.kind === 'footprint') {
    const f = s.item;
    return (
      <section data-testid="brd-props-footprint">
        <div className="sch-look">
          <PartPicture footprint={f.lib} value={f.value} />
        </div>
        <h4>Part {f.ref}</h4>
        <p className="sch-libid">{f.lib}</p>
        <TextField label="Reference" value={f.ref} onCommit={(t) => run((root, v) => B.setFootprintField(root, v, f.uuid, 'Reference', t))} disabled={readOnly} testid="brd-prop-ref" />
        <TextField label="Value" value={f.value} onCommit={(t) => run((root, v) => B.setFootprintField(root, v, f.uuid, 'Value', t))} disabled={readOnly} />
        <div className="sch-field-row">
          <NumField label="X" value={Number(fmt(f.at.x, 4))} onCommit={(x) => run((root, v) => B.setFootprintPlacement(root, v, f.uuid, { x, y: f.at.y }, f.angle))} disabled={readOnly || f.locked} />
          <NumField label="Y" value={Number(fmt(f.at.y, 4))} onCommit={(y) => run((root, v) => B.setFootprintPlacement(root, v, f.uuid, { x: f.at.x, y }, f.angle))} disabled={readOnly || f.locked} />
        </div>
        <div className="sch-field-row">
          <NumField label="Angle" unit="°" step={45} value={f.angle} onCommit={(a) => run((root, v) => B.setFootprintPlacement(root, v, f.uuid, f.at, a))} disabled={readOnly || f.locked} testid="brd-prop-angle" />
          <label className="sch-field">
            <span>Side</span>
            <select value={f.side} onChange={(e) => run((root, v) => B.setFootprintPlacement(root, v, f.uuid, f.at, f.angle, e.target.value as 'top' | 'bottom'))} disabled={readOnly}>
              <option value="top">Top</option>
              <option value="bottom">Bottom</option>
            </select>
          </label>
        </div>
        <div className="sch-flags">
          <label>
            <input type="checkbox" checked={f.locked} onChange={(e) => run((root, v) => B.setLockedItems(root, v, [f.uuid], e.target.checked))} disabled={readOnly} /> Locked
          </label>
        </div>
        {f.fields.filter((x) => !['Reference', 'Value', 'Footprint'].includes(x.name) && x.value && x.value !== '~').length > 0 && (
          <details className="sch-more">
            <summary>Fields</summary>
            {f.fields
              .filter((x) => !['Reference', 'Value', 'Footprint'].includes(x.name))
              .map((x) => (
                <TextField key={x.name} label={x.name} value={x.value} onCommit={(t) => run((root, v) => B.setFootprintField(root, v, f.uuid, x.name, t))} disabled={readOnly} />
              ))}
          </details>
        )}
        <h4>Pads</h4>
        <ul className="sch-pins">
          {f.pads.map((p) => (
            <li key={p.index} className={p.net ? '' : 'open'}>
              <span className="num">{p.number || '·'}</span>
              <span className="name">{p.pinfunction ?? p.shape}</span>
              <code>{p.net || 'no net'}</code>
            </li>
          ))}
        </ul>
      </section>
    );
  }
  if (s.kind === 'track') {
    const t = s.item;
    const ns = conn.nets.get(t.net);
    return (
      <section data-testid="brd-props-track">
        <h4>Track</h4>
        <p className="sch-live">
          Net <code>{t.net || 'none'}</code> · {fmt(t.length)} mm{t.kind === 'arc' ? ' (arc)' : ''}
          {ns ? ` · the net has ${fmt(ns.length)} mm of track` : ''}
        </p>
        <NumField label="Width" value={t.width} onCommit={(w) => run((root, v) => B.setTrackProps(root, v, [t.uuid], { width: w }))} disabled={readOnly} testid="brd-prop-width" />
        <label className="sch-field">
          <span>Layer</span>
          <select value={t.layer} onChange={(e) => run((root, v) => B.setTrackProps(root, v, [t.uuid], { layer: e.target.value }))} disabled={readOnly}>
            {view.copper.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
        </label>
        <div className="sch-flags">
          <label>
            <input type="checkbox" checked={t.locked} onChange={(e) => run((root, v) => B.setLockedItems(root, v, [t.uuid], e.target.checked))} disabled={readOnly} /> Locked
          </label>
        </div>
        <TuneLength track={t} view={view} run={run} readOnly={readOnly} />
      </section>
    );
  }
  if (s.kind === 'via') {
    const vi = s.item;
    return (
      <section>
        <h4>Via</h4>
        <p className="sch-live">
          Net <code>{vi.net || 'none'}</code> · {vi.type === 'through' ? 'through the board' : `${vi.span[0]} to ${vi.span[1]}`}
        </p>
        <div className="sch-field-row">
          <NumField label="Size" value={vi.size} onCommit={(x) => run((root, v) => B.setViaProps(root, v, [vi.uuid], { size: x }))} disabled={readOnly} />
          <NumField label="Hole" value={vi.drill} onCommit={(x) => run((root, v) => B.setViaProps(root, v, [vi.uuid], { drill: x }))} disabled={readOnly} />
        </div>
        <div className="sch-field-row">
          {[0, 1].map((i) => (
            <label key={i} className="sch-field">
              <span>{i ? 'To' : 'From'}</span>
              <select value={vi.span[i]} onChange={(e) => run((root, v) => B.setViaProps(root, v, [vi.uuid], { span: (i ? [vi.span[0], e.target.value] : [e.target.value, vi.span[1]]) as [string, string] }))} disabled={readOnly}>
                {view.copper.map((l) => (
                  <option key={l}>{l}</option>
                ))}
              </select>
            </label>
          ))}
        </div>
        <p className="muted small">A via between inner layers is blind or buried: check your manufacturer makes them.</p>
      </section>
    );
  }
  if (s.kind === 'zone') {
    const z = s.item;
    const set = (p: Partial<B.ZoneSpec>) => run((root, v) => B.setZone(root, v, z.uuid, p));
    return (
      <section data-testid="brd-props-zone">
        <h4>{z.keepout ? 'Keepout area' : 'Copper zone'}</h4>
        {!z.keepout && (
          <>
            <label className="sch-field">
              <span>Net</span>
              <select value={z.net} onChange={(e) => set({ net: e.target.value })} disabled={readOnly}>
                {[...new Set([z.net, ...view.nets.filter((n) => !n.startsWith('unconnected-'))])].map((n) => (
                  <option key={n} value={n}>
                    {n || '(none)'}
                  </option>
                ))}
              </select>
            </label>
            <p className="sch-live">{z.filled.length ? `Filled: ${z.filled.length} piece${z.filled.length === 1 ? '' : 's'} of copper` : 'Not filled yet (Fill zones, B)'}</p>
          </>
        )}
        <fieldset className="brd-layers-pick">
          <legend>Layers</legend>
          {view.copper.map((l) => (
            <label key={l}>
              <input type="checkbox" checked={z.layers.includes(l)} disabled={readOnly || (z.layers.length === 1 && z.layers[0] === l)} onChange={(e) => set({ layers: e.target.checked ? view.copper.filter((c) => c === l || z.layers.includes(c)) : z.layers.filter((c) => c !== l) })} /> {l}
            </label>
          ))}
        </fieldset>
        {!z.keepout ? (
          <>
            <div className="sch-field-row">
              <NumField label="Clearance" value={z.clearance} onCommit={(x) => set({ clearance: x })} disabled={readOnly} />
              <NumField label="Thinnest copper" value={z.minThickness} onCommit={(x) => set({ minThickness: x })} disabled={readOnly} />
            </div>
            <div className="sch-field-row">
              <NumField label="Priority" unit="" step={1} value={z.priority} onCommit={(x) => set({ priority: Math.round(x) })} disabled={readOnly} />
              <label className="sch-field">
                <span>Pads</span>
                <select value={z.connect} onChange={(e) => set({ connect: e.target.value as B.BrdZone['connect'] })} disabled={readOnly}>
                  <option value="thermal">Thermal relief</option>
                  <option value="solid">Solid</option>
                  <option value="thru_hole_only">Thermal for through-hole only</option>
                  <option value="none">Not connected</option>
                </select>
              </label>
            </div>
            {z.connect !== 'solid' && z.connect !== 'none' && (
              <div className="sch-field-row">
                <NumField label="Relief gap" value={z.thermalGap} onCommit={(x) => set({ thermalGap: x })} disabled={readOnly} />
                <NumField label="Spoke width" value={z.thermalWidth} onCommit={(x) => set({ thermalWidth: x })} disabled={readOnly} />
              </div>
            )}
          </>
        ) : (
          <div className="sch-flags">
            {(['tracks', 'vias', 'pads', 'pour', 'footprints'] as const).map((k) => (
              <label key={k}>
                <input type="checkbox" checked={z.keepout![k]} onChange={(e) => set({ keepout: { ...z.keepout!, [k]: e.target.checked } })} disabled={readOnly} /> No {k === 'pour' ? 'copper pour' : k}
              </label>
            ))}
          </div>
        )}
      </section>
    );
  }
  const g = s.item;
  return (
    <section>
      <h4>{g.kind === 'text' ? 'Text' : g.kind === 'dimension' ? 'Dimension' : 'Drawing'}</h4>
      <label className="sch-field">
        <span>Layer</span>
        <select value={g.layer} onChange={(e) => run((root, v) => B.setGraphicProps(root, v, g.uuid, { layer: e.target.value }))} disabled={readOnly}>
          {view.layers.map((l) => (
            <option key={l.name}>{l.name}</option>
          ))}
        </select>
      </label>
      {g.kind === 'text' ? (
        <>
          <TextField label="Text" value={g.text ?? ''} onCommit={(t) => run((root, v) => B.setGraphicProps(root, v, g.uuid, { text: t }))} disabled={readOnly} />
          <NumField label="Size" value={g.textSize ?? 1} onCommit={(x) => run((root, v) => B.setGraphicProps(root, v, g.uuid, { size: x }))} disabled={readOnly} />
        </>
      ) : (
        <NumField label="Line width" value={g.width} onCommit={(x) => run((root, v) => B.setGraphicProps(root, v, g.uuid, { width: x }))} disabled={readOnly} />
      )}
      {g.closed && g.kind !== 'text' && (
        <div className="sch-flags">
          <label>
            <input type="checkbox" checked={g.filled} onChange={(e) => run((root, v) => B.setGraphicProps(root, v, g.uuid, { filled: e.target.checked }))} disabled={readOnly} /> Filled
          </label>
        </div>
      )}
    </section>
  );
}

/** Length tuning: a meander on a straight track adds length (to match another net). */
function TuneLength({ track, view, run, readOnly }: { track: B.BrdTrack; view: B.BoardView; run: Run; readOnly: boolean }) {
  const [extra, setExtra] = useState(2);
  const [amp, setAmp] = useState(1);
  const [msg, setMsg] = useState<string | null>(null);
  if (track.kind !== 'segment') return null;
  return (
    <details className="sch-more">
      <summary>Add length (meander)</summary>
      <div className="sch-field-row">
        <NumField label="Add" value={extra} onCommit={setExtra} step={0.5} min={0.1} />
        <NumField label="Height" value={amp} onCommit={setAmp} step={0.25} min={0.2} />
      </div>
      <button
        type="button"
        className="btn small"
        disabled={readOnly}
        onClick={() => {
          const conn = B.buildConnectivity(view);
          const world = new B.RouteWorld(view, conn, { clearance: 0.2, edgeClearance: 0.5 });
          const m = B.meander(world, track.layer, track.a, track.b, extra, amp, Math.max(track.width * 2, 0.3), track.net, track.width, 0.2);
          if (!m) return setMsg('No meander of that size fits here without coming too close to other copper. Try a smaller height or a longer track.');
          setMsg(null);
          run((root, v) => {
            const r = B.deleteItems(root, v, [track.uuid]);
            return B.addCopper(r, B.buildBoardView(r), [{ pts: m, width: track.width, layer: track.layer, net: track.net }]);
          });
        }}
      >
        Make the meander
      </button>
      {msg && <p className="sch-live warn">{msg}</p>}
    </details>
  );
}

function LayersPanel(p: { view: B.BoardView; hidden: Set<string>; setHidden(h: Set<string>): void; colours: Record<string, string>; setColours(c: Record<string, string>): void; active: string; setActive(l: string): void; showRats: boolean; setShowRats(b: boolean): void; showBodies: boolean; setShowBodies(on: boolean): void }) {
  const { view, hidden } = p;
  const toggle = (l: string) => {
    const n = new Set(hidden);
    if (n.has(l)) n.delete(l);
    else n.add(l);
    p.setHidden(n);
  };
  const preset = (keep: (l: string) => boolean) => p.setHidden(new Set(view.layers.map((l) => l.name).filter((l) => !keep(l))));
  return (
    <section data-testid="brd-layers">
      <div className="brd-buttons">
        <button type="button" className="btn small" onClick={() => p.setHidden(new Set())}>
          All
        </button>
        <button type="button" className="btn small" onClick={() => preset((l) => l.endsWith('.Cu') || l === 'Edge.Cuts')}>
          Copper
        </button>
        <button type="button" className="btn small" onClick={() => preset((l) => l.startsWith('F.') || l === 'Edge.Cuts')}>
          Top
        </button>
        <button type="button" className="btn small" onClick={() => preset((l) => l.startsWith('B.') || l === 'Edge.Cuts')}>
          Bottom
        </button>
      </div>
      <ul className="brd-layer-list">
        {view.layers.map((l) => (
          <li key={l.name} className={p.active === l.name ? 'on' : ''}>
            <input type="color" value={layerColour(l.name, p.colours).slice(0, 7)} onChange={(e) => p.setColours({ ...p.colours, [l.name]: e.target.value })} aria-label={`Colour of ${l.name}`} />
            <button type="button" className="brd-layer-name" onClick={() => l.name.endsWith('.Cu') && p.setActive(l.name)} title={l.name.endsWith('.Cu') ? 'Make this the active layer' : undefined}>
              {l.name}
              {l.user && l.user !== l.name ? <small> {l.user}</small> : null}
            </button>
            <button type="button" className="btn small icon-only" onClick={() => toggle(l.name)} aria-label={hidden.has(l.name) ? `Show ${l.name}` : `Hide ${l.name}`} aria-pressed={!hidden.has(l.name)}>
              <Eye className="icon sm" style={{ opacity: hidden.has(l.name) ? 0.3 : 1 }} />
            </button>
          </li>
        ))}
      </ul>
      <div className="sch-flags">
        <label>
          <input type="checkbox" checked={p.showRats} onChange={(e) => p.setShowRats(e.target.checked)} /> Show unrouted connections (ratsnest)
        </label>
        <label>
          <input type="checkbox" checked={p.showBodies} onChange={(e) => p.setShowBodies(e.target.checked)} data-testid="brd-bodies" /> Show the parts on the board
        </label>
      </div>
      <button type="button" className="btn small" onClick={() => p.setColours({})}>
        Default colours
      </button>
    </section>
  );
}

function NetsPanel({ view, conn, highlight, onHighlight, onSelect }: { view: B.BoardView; conn: B.Connectivity; highlight: string | null; onHighlight(n: string | null): void; onSelect(ids: string[]): void }) {
  const [q, setQ] = useState('');
  const nets = [...conn.nets.values()].filter((n) => n.net && !n.net.startsWith('unconnected-') && n.net.toLowerCase().includes(q.toLowerCase())).sort((a, b) => b.islands - a.islands || a.net.localeCompare(b.net, undefined, { numeric: true }));
  return (
    <section data-testid="brd-nets">
      <label className="sch-field">
        <span>Find a net</span>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="GND, SDA…" />
      </label>
      <table className="brd-nets">
        <thead>
          <tr>
            <th>Net</th>
            <th>Pads</th>
            <th>To route</th>
            <th>Length</th>
          </tr>
        </thead>
        <tbody>
          {nets.slice(0, 500).map((n) => (
            <tr key={n.net} className={highlight === n.net ? 'on' : ''} onClick={() => onHighlight(highlight === n.net ? null : n.net)} onDoubleClick={() => onSelect([...view.tracks.filter((t) => t.net === n.net).map((t) => t.uuid), ...view.vias.filter((v) => v.net === n.net).map((v) => v.uuid)])} title="Click to highlight; double-click to select its tracks">
              <td>
                <code>{n.net}</code>
              </td>
              <td>{n.pads}</td>
              <td className={n.islands > 1 ? 'warn' : ''}>{Math.max(0, n.islands - 1) || ''}</td>
              <td>{n.length ? fmt(n.length, 1) : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function ChecksPanel({ drc, live, setLive, onGo }: { drc: B.DrcReport | null; live: boolean; setLive(b: boolean): void; onGo(v: B.DrcViolation): void }) {
  const [onlyErrors, setOnlyErrors] = useState(false);
  const list = (drc?.violations ?? []).filter((v) => !onlyErrors || v.severity === 'error');
  return (
    <section className="sch-erc" data-testid="brd-checks">
      <div className="sch-flags">
        <label>
          <input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} /> Check as I edit
        </label>
        <label>
          <input type="checkbox" checked={onlyErrors} onChange={(e) => setOnlyErrors(e.target.checked)} /> Errors only
        </label>
      </div>
      {!drc ? (
        <p className="sch-live">Turn on checking to see the problems on the board.</p>
      ) : (
        <>
          <p className={`sch-live${drc.errors ? ' warn' : ''}`}>
            {drc.errors} errors, {drc.warnings} warnings ({fmt(drc.ms, 0)} ms). This is the quick check made here; the Checks tab runs the engine’s full one before manufacturing.
          </p>
          <ul>
            {list.slice(0, 300).map((v, i) => (
              <li key={i} className={v.severity}>
                <button type="button" onClick={() => onGo(v)}>
                  <strong>{B.DRC_TITLES[v.code] ?? v.code}</strong>
                  <small>{v.message}</small>
                </button>
              </li>
            ))}
          </ul>
          {list.length > 300 && <p className="sch-live">…and {list.length - 300} more.</p>}
        </>
      )}
    </section>
  );
}

const OZ: Array<[string, number]> = [
  ['½ oz (18 µm)', 0.0175],
  ['1 oz (35 µm)', 0.035],
  ['2 oz (70 µm)', 0.07],
];
function BoardPanel({ view, rules, readOnly, run, onGoRules, onArrange, onEngineAutoroute, kicadReady }: { view: B.BoardView; rules: DesignRules; readOnly: boolean; run: Run; onGoRules(): void; onArrange(): void; onEngineAutoroute(): void; kicadReady: boolean }) {
  const { online } = usePcbHost();
  const copperNow = view.copper.length;
  const dielNow = view.stackup.filter((l) => l.type === 'core' || l.type === 'prepreg');
  const [layers, setLayers] = useState(copperNow);
  const [cu, setCu] = useState<number[]>(() => view.copper.map((c) => view.stackup.find((s) => s.name === c)?.thickness ?? 0.035));
  const [diel, setDiel] = useState<Array<{ thickness: number; epsilonR: number }>>(() => Array.from({ length: copperNow - 1 }, (_, i) => ({ thickness: dielNow[i]?.thickness ?? Number(((1.6 - copperNow * 0.035 - 0.02) / (copperNow - 1)).toFixed(4)), epsilonR: dielNow[i]?.epsilonR ?? 4.5 })));
  const mask = view.stackup.find((l) => l.name === 'F.Mask')?.color ?? 'Green';
  const silk = view.stackup.find((l) => l.name === 'F.SilkS')?.color ?? 'White';
  const [maskC, setMask] = useState(mask);
  const [silkC, setSilk] = useState(silk);
  const resize = (n: number) => {
    setLayers(n);
    setCu((c) => Array.from({ length: n }, (_, i) => c[i] ?? 0.035));
    setDiel(Array.from({ length: n - 1 }, () => ({ thickness: Number(((1.6 - n * 0.035 - 0.02) / (n - 1)).toFixed(4)), epsilonR: 4.5 })));
  };
  const total = 0.02 + cu.slice(0, layers).reduce((s, x) => s + x, 0) + diel.slice(0, layers - 1).reduce((s, d) => s + d.thickness, 0);
  const names = ['F.Cu', ...Array.from({ length: layers - 2 }, (_, i) => `In${i + 1}.Cu`), 'B.Cu'];
  return (
    <section data-testid="brd-board-panel">
      <h4>Layer stack</h4>
      <label className="sch-field">
        <span>Copper layers</span>
        <select value={layers} onChange={(e) => resize(Number(e.target.value))} disabled={readOnly} data-testid="brd-copper-count">
          {[2, 4, 6, 8].map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <ol className="brd-stack">
        {names.map((n, i) => (
          <li key={n}>
            <div className="brd-stack-cu">
              <span className="brd-swatch" style={{ background: layerColour(n, {}) }} />
              <strong>{n}</strong>
              <select value={cu[i] ?? 0.035} onChange={(e) => setCu((c) => c.map((x, j) => (j === i ? Number(e.target.value) : x)))} disabled={readOnly}>
                {OZ.map(([l, v]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </div>
            {i < names.length - 1 && (
              <div className="brd-stack-diel">
                <span>{i % 2 === 0 ? 'Core' : 'Prepreg'}</span>
                <input type="number" step={0.01} min={0.05} value={diel[i]?.thickness ?? 0.2} onChange={(e) => setDiel((d) => d.map((x, j) => (j === i ? { ...x, thickness: Number(e.target.value) } : x)))} aria-label={`Dielectric ${i + 1} thickness (mm)`} disabled={readOnly} />
                <span>mm, εr</span>
                <input type="number" step={0.1} min={1} value={diel[i]?.epsilonR ?? 4.5} onChange={(e) => setDiel((d) => d.map((x, j) => (j === i ? { ...x, epsilonR: Number(e.target.value) } : x)))} aria-label={`Dielectric ${i + 1} permittivity`} disabled={readOnly} />
              </div>
            )}
          </li>
        ))}
      </ol>
      <div className="sch-field-row">
        <label className="sch-field">
          <span>Solder mask</span>
          <select value={maskC} onChange={(e) => setMask(e.target.value)} disabled={readOnly}>
            {['Green', 'Red', 'Blue', 'Black', 'White', 'Yellow', 'Purple'].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className="sch-field">
          <span>Silkscreen</span>
          <select value={silkC} onChange={(e) => setSilk(e.target.value)} disabled={readOnly}>
            {['White', 'Black', 'Yellow'].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
      </div>
      <p className="sch-live">Board thickness: {fmt(total, 3)} mm</p>
      <button type="button" className="btn small primary" disabled={readOnly} onClick={() => run((root, v) => B.setStackup(root, v, { copperLayers: layers, copperThickness: cu.slice(0, layers), dielectric: diel.slice(0, layers - 1), maskColour: maskC, silkColour: silkC }), `Stack set: ${layers} copper layers, ${fmt(total, 3)} mm`)} data-testid="brd-stack-apply">
        Use this stack
      </button>
      <h4>Rules</h4>
      <ul className="sch-counts">
        <li>Tracks at least {rules.minTrackMm} mm; new ones {rules.netclass.trackMm} mm</li>
        <li>Clearance {Math.max(rules.minClearanceMm, rules.netclass.clearanceMm)} mm, {rules.edgeClearanceMm} mm from the edge</li>
        <li>Vias {rules.netclass.viaDiameterMm}/{rules.netclass.viaDrillMm} mm; holes at least {rules.minHoleMm} mm</li>
      </ul>
      <button type="button" className="btn small" onClick={onGoRules}>
        Change the rules
      </button>
      <h4>Placement and routing</h4>
      <div className="brd-buttons">
        <button type="button" className="btn small" onClick={onArrange} disabled={readOnly} data-testid="brd-arrange">
          Arrange parts inside the outline
        </button>
        {!online && (
          <button type="button" className="btn small" onClick={onEngineAutoroute} disabled={!kicadReady}>
            Engine autorouter (Freerouting)
          </button>
        )}
      </div>
    </section>
  );
}

function UpdateDialog({ plan, onApply, onCancel }: { plan: B.BoardUpdatePlan; onApply(removeExtra: boolean): void; onCancel(): void }) {
  const [removeExtra, setRemoveExtra] = useState(false);
  return (
    <div className="brd-dialog" role="dialog" aria-label="Update from schematic" data-testid="brd-update-dialog">
      <h4>Update the board from the schematic</h4>
      <ul className="sch-counts">
        {plan.add.length > 0 && <li>Add {plan.add.length} part{plan.add.length === 1 ? '' : 's'} (below the board): {plan.add.map((c) => c.ref).join(', ')}</li>}
        {plan.values.length > 0 && <li>Change {plan.values.length} value{plan.values.length === 1 ? '' : 's'}: {plan.values.map((v) => `${v.fp.ref} → ${v.to}`).join(', ')}</li>}
        {plan.footprints.length > 0 && <li>Change {plan.footprints.length} footprint{plan.footprints.length === 1 ? '' : 's'}: {plan.footprints.map((v) => `${v.fp.ref} → ${v.to}`).join(', ')}</li>}
        {plan.padChanges.length > 0 && <li>Change {plan.padChanges.length} pad connection{plan.padChanges.length === 1 ? '' : 's'}</li>}
        {plan.renames.size > 0 && <li>Rename nets on their tracks: {[...plan.renames].map(([a, b]) => `${a} → ${b}`).join(', ')}</li>}
        {plan.links.length > 0 && <li>Link {plan.links.length} part{plan.links.length === 1 ? '' : 's'} to {plan.links.length === 1 ? 'its symbol' : 'their symbols'}</li>}
        {plan.remove.length > 0 && <li>{plan.remove.length} part{plan.remove.length === 1 ? ' is' : 's are'} on the board but not in the schematic: {plan.remove.map((f) => f.ref).join(', ')}</li>}
        {plan.noFootprint.length > 0 && <li className="warn">No footprint chosen in the schematic for {plan.noFootprint.join(', ')}: they cannot go on the board yet.</li>}
      </ul>
      {plan.remove.length > 0 && (
        <label className="sch-flags">
          <span>
            <input type="checkbox" checked={removeExtra} onChange={(e) => setRemoveExtra(e.target.checked)} /> Remove the parts that are not in the schematic
          </span>
        </label>
      )}
      <div className="brd-buttons">
        <button type="button" className="btn small primary" onClick={() => onApply(removeExtra)} data-testid="brd-update-apply">
          Update the board
        </button>
        <button type="button" className="btn small" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
