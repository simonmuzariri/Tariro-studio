/**
 * The schematic editor inside the PCB Designer: a project's schematic drawn and edited here, with
 * the tools a schematic needs — parts from the starter set and the component libraries, power
 * ports, wires, buses and bus entries, net, global and sheet labels, junctions, no-connect flags,
 * text and drawing lines; select, move, rotate, flip, copy, paste, duplicate, delete, undo and
 * redo; properties, annotation and the electrical rules check with its markers on the drawing.
 *
 * It edits the project's own .kicad_sch file (core/pcb/schematic.ts does the geometry and the
 * edits) and saves it back, so the board, the checks and the exports all read what was drawn here,
 * and the full schematic editor opens the same file unchanged.
 */
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import {
  addBusEntry,
  addJunction,
  addLabel,
  addLine,
  addNoConnect,
  addText,
  addWire,
  annotate,
  buildView,
  connectivity,
  copyItems,
  deleteItems,
  hitTest,
  itemsInBox,
  LABEL_SHAPES,
  mirrorItems,
  moveItems,
  nearestConnection,
  parseSchematic,
  parseSymbolDef,
  pasteItems,
  PCB_CATALOGUE,
  placeSymbol,
  powerPortSymbol,
  rotateItems,
  samePt,
  schematicText,
  setFieldVisible,
  setItemText,
  setLabelShape,
  setSymbolField,
  setSymbolFlag,
  setSymbolUnit,
  sheetContext,
  snapPt,
  type CheckReport,
  type Clip,
  type ItemView,
  type LabelKind,
  type PcbProjectInfo,
  type Pt,
  type SchBox,
  type SchShape,
  type SExpr,
  type SheetContext,
} from '@tariro-studio/core';
import { CircuitBoard, Redo2, Save, Trash2, Undo2, X, ZoomIn, ZoomOut, Copy, Maximize } from '../ui/icons';
import PartPicture from './PartPicture';
import type { DrawingPanels, DropTarget, PlaceRequest } from './placing';
import ToolTip from './ToolTip';
import schematicIcon from '../assets/pcb/schematic.png';
import { Busy, Conflict, DetailsButton, Note, isError, usePcbHost } from './ui';
import { saveOnLeave, takeDraft, useAutosave } from './saving';
import './schematic.css';

// ───────────────────────── tools ─────────────────────────

export type SchTool = 'select' | 'part' | 'power' | 'wire' | 'bus' | 'busentry' | 'label' | 'global' | 'hier' | 'junction' | 'noconnect' | 'text' | 'line';

interface ToolDef {
  id: SchTool;
  name: string;
  key: string;
  hint: string;
}
const TOOL_GROUPS: ToolDef[][] = [
  [{ id: 'select', name: 'Select and move', key: 'Esc', hint: 'Click a part, wire or label to select it; drag to move it (connected wires follow). Drag across empty space to select an area: left to right takes what is inside, right to left what it touches. Drag from an unconnected pin to start a wire.' }],
  [
    { id: 'part', name: 'Place a part', key: 'A', hint: 'Choose a part, then click on the sheet to place it. R turns it, X and Y flip it. Keep clicking to place more; Esc when done.' },
    { id: 'power', name: 'Power port', key: 'P', hint: 'Choose a supply or ground, then click to place it. Every port with the same name is the same net, anywhere on the schematic.' },
  ],
  [
    { id: 'wire', name: 'Wire', key: 'W', hint: 'Click to start, click to bend, and click on a pin or another wire to finish (or double-click). / switches which way the bend goes. Esc cancels.' },
    { id: 'bus', name: 'Bus', key: 'B', hint: 'A bus groups many signals (D[0..7]). Draw it like a wire; join wires to it with bus entries and name them with labels.' },
    { id: 'busentry', name: 'Bus entry', key: 'Z', hint: 'Click where a wire meets a bus to place the short diagonal entry. R turns it.' },
    { id: 'junction', name: 'Junction', key: 'J', hint: 'Click where wires cross to join them. Junctions are added by themselves where a wire ends on another wire.' },
    { id: 'noconnect', name: 'No-connect flag', key: 'Q', hint: 'Click on a pin you mean to leave unused, so the check does not report it.' },
  ],
  [
    { id: 'label', name: 'Net label', key: 'L', hint: 'Type a net name, then click on a wire or pin. Labels with the same name on this sheet are connected. A number at the end counts up as you place more (D0, D1…).' },
    { id: 'global', name: 'Global label', key: 'G', hint: 'Like a net label, but it connects across every sheet of the project. Choose whether the signal goes in, out or both ways.' },
    { id: 'hier', name: 'Sheet pin label', key: 'H', hint: 'Connects this sheet to the sheet symbol that uses it in the sheet above (a hierarchical label).' },
  ],
  [
    { id: 'text', name: 'Text', key: 'T', hint: 'Type a note, then click where it goes. Text is only words on the sheet; it connects nothing.' },
    { id: 'line', name: 'Drawing line', key: 'I', hint: 'Click to start, click for each corner, double-click to finish. Drawing lines are only pictures; they connect nothing.' },
  ],
];
const TOOLS = TOOL_GROUPS.flat();
const TOOL_BY_KEY = new Map(TOOLS.filter((t) => t.key.length === 1).map((t) => [t.key.toLowerCase(), t.id]));

function ToolGlyph({ tool }: { tool: SchTool }) {
  const g: Record<SchTool, ReactNode> = {
    select: <path d="M5 3l12 8-5 1.4L15 19l-2.4 1.2-3-6.6L5 17z" fill="currentColor" stroke="none" />,
    part: (
      <>
        <rect x="7" y="5" width="10" height="14" rx="1" />
        <path d="M3 8h4M3 12h4M3 16h4M17 8h4M17 12h4M17 16h4" />
      </>
    ),
    power: (
      <>
        <path d="M12 21V11M7 11h10" />
        <path d="M12 3l-3.5 5h7z" fill="currentColor" />
      </>
    ),
    wire: (
      <>
        <path d="M4 18h8V6h8" />
        <circle cx="4" cy="18" r="1.8" fill="currentColor" />
        <circle cx="20" cy="6" r="1.8" fill="currentColor" />
      </>
    ),
    bus: <path d="M4 18h8V6h8" strokeWidth="4" />,
    busentry: (
      <>
        <path d="M6 4v16" strokeWidth="4" />
        <path d="M6 12l6-6h8" />
      </>
    ),
    junction: (
      <>
        <path d="M3 12h18M12 12v9" />
        <circle cx="12" cy="12" r="3" fill="currentColor" />
      </>
    ),
    noconnect: (
      <>
        <path d="M3 12h9" />
        <path d="M9 7l8 10M17 7l-8 10" />
      </>
    ),
    label: (
      <>
        <path d="M3 18h18" />
        <text x="5" y="14" fontSize="10" fontWeight="700" fill="currentColor" stroke="none" fontFamily="var(--font-mono)">
          ab
        </text>
      </>
    ),
    global: <path d="M3 12l4-5h13v10H7z" />,
    hier: (
      <>
        <path d="M3 12l4-4h4v8H7z" />
        <path d="M13 12h8" />
      </>
    ),
    text: <path d="M5 6V4h14v2M12 4v16M9 20h6" />,
    line: <path d="M3 19L21 5" strokeDasharray="3 3" />,
  };
  return (
    <svg viewBox="0 0 24 24" width={20} height={20} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {g[tool]}
    </svg>
  );
}

const POWER_PORTS: Array<{ net: string; note: string }> = [
  { net: 'GND', note: 'Ground' },
  { net: '+5V', note: '5 volt supply' },
  { net: '+3V3', note: '3.3 volt supply' },
  { net: 'VCC', note: 'Main supply' },
  { net: '+12V', note: '12 volt supply' },
  { net: 'VBUS', note: 'USB supply' },
  { net: '+BATT', note: 'Battery' },
  { net: 'PWR_FLAG', note: 'Tells the check where power comes in (on a connector)' },
];

/** What a click places when the Part or Power tool is armed. */
interface Armed {
  def: SExpr[];
  libId: string;
  value?: string;
  footprint?: string;
  name: string;
}

// ───────────────────────── drawing ─────────────────────────

const BLANK = () => parseSchematic('(kicad_sch (version 20231120) (generator "tariro_studio") (uuid "00000000-0000-0000-0000-000000000000") (paper "A4") (lib_symbols))');
const GHOST_CTX: SheetContext = { project: 'ghost', path: '/00000000-0000-0000-0000-000000000000' };

const pts = (p: Pt[]) => p.map((q) => `${q.x},${q.y}`).join(' ');
const ANCHOR = { left: 'start', center: 'middle', right: 'end' } as const;
const BASELINE = { top: 'hanging', center: 'central', bottom: 'alphabetic' } as const;

function ShapeEl({ s }: { s: SchShape }) {
  const style = 'w' in s && s.w ? ({ ['--w' as string]: s.w } as CSSProperties) : undefined;
  const fill = 'fill' in s && s.fill && s.fill !== 'none' ? ` f-${s.fill}` : '';
  switch (s.k) {
    case 'line':
      return s.closed ? <polygon points={pts(s.pts)} className={`s-${s.cls}${fill}`} style={style} /> : <polyline points={pts(s.pts)} className={`s-${s.cls}${fill}${s.dash ? ' dash' : ''}`} style={style} />;
    case 'circle':
      return <circle cx={s.c.x} cy={s.c.y} r={s.r} className={`s-${s.cls}${fill}`} style={style} />;
    case 'path':
      return <path d={s.d} className={`s-${s.cls}${fill}`} style={style} />;
    case 'text':
      return (
        <text x={s.at.x} y={s.at.y} className={`t-${s.cls}`} fontSize={s.size * 1.3} textAnchor={ANCHOR[s.hj]} dominantBaseline={BASELINE[s.vj]} transform={s.angle ? `rotate(-90 ${s.at.x} ${s.at.y})` : undefined} fontWeight={s.bold ? 700 : undefined}>
          {s.text}
        </text>
      );
  }
}

const ItemShapes = memo(function ItemShapes({ v, state }: { v: ItemView; state: '' | 'sel' | 'hl' | 'hover' }) {
  return (
    <g className={`sch-item k-${v.kind}${state ? ` ${state}` : ''}`} data-uuid={v.uuid}>
      {v.shapes.map((s, i) => (
        <ShapeEl key={i} s={s} />
      ))}
    </g>
  );
});

/** The paper: its edge, a frame 10 mm in, and the title block in the corner. */
const Paper = memo(function Paper({ w, h, title }: { w: number; h: number; title: { title: string; date: string; rev: string; company: string } }) {
  const tbW = 110;
  const tbH = 24;
  const x = w - 10 - tbW;
  const y = h - 10 - tbH;
  return (
    <g className="sch-paper" aria-hidden="true">
      <rect x={0} y={0} width={w} height={h} className="sheet" />
      <rect x={10} y={10} width={w - 20} height={h - 20} className="frame" />
      <rect x={x} y={y} width={tbW} height={tbH} className="frame" />
      <line x1={x} y1={y + 8} x2={x + tbW} y2={y + 8} className="frame" />
      <line x1={x} y1={y + 16} x2={x + tbW} y2={y + 16} className="frame" />
      <text x={x + 2} y={y + 5.5} fontSize={3.2} className="tb strong">
        {title.title || 'Untitled'}
      </text>
      <text x={x + 2} y={y + 13.5} fontSize={2.6} className="tb">
        {title.company}
      </text>
      <text x={x + 2} y={y + 21.5} fontSize={2.2} className="tb">
        {[title.date && `Date ${title.date}`, title.rev && `Rev ${title.rev}`].filter(Boolean).join('   ')}
      </text>
    </g>
  );
});

const Layer = memo(function Layer({ items, selected, highlighted, hover }: { items: ItemView[]; selected: Set<string>; highlighted: Set<string>; hover: string | null }) {
  return (
    <g className="sch-layer">
      {items.map((v) => (
        <ItemShapes key={v.uuid} v={v} state={selected.has(v.uuid) ? 'sel' : highlighted.has(v.uuid) ? 'hl' : hover === v.uuid ? 'hover' : ''} />
      ))}
    </g>
  );
});

// ───────────────────────── the editor ─────────────────────────

interface Cam {
  x: number;
  y: number;
  s: number;
}
type Drag =
  | { kind: 'pan'; sx: number; sy: number; cx: number; cy: number; moved: boolean; right: boolean }
  | { kind: 'move'; start: Pt; base: SExpr[]; ids: string[]; dx: number; dy: number; clickedId: string | null; shift: boolean }
  | { kind: 'box'; start: Pt; end: Pt; shift: boolean };

interface SheetRef {
  file: string;
  path: string;
  name: string;
}

let clipboard: Clip | null = null;
/** Drawings of what the pointer carries (a part, label or flag), by what and how it is turned. */
const ghostCache = new Map<string, ItemView[]>();

const MAX_UNDO = 100;

export default function SchematicEditor(props: {
  project: PcbProjectInfo;
  revision: number;
  kicadReady: boolean;
  /** The full schematic editor has this project open: editing here would overwrite each other. */
  editing: boolean;
  onOpenFullEditor(): void;
  /** Parts selected on the board (cross-probing), and where to report the parts selected here. */
  probe?: { refs: string[]; n: number } | null;
  onProbe?(refs: string[]): void;
  /** Go to the board and bring it up to date with this schematic (already saved). */
  onToBoard(): void;
} & DrawingPanels) {
  const { project, revision, kicadReady, editing } = props;
  const readOnly = editing;
  const { online } = usePcbHost();
  /** Libraries and checks work: with the engine, or online. */
  const ready = kicadReady || online;

  // ── the document ──
  const [stack, setStack] = useState<SheetRef[]>([{ file: '', path: '', name: 'Root sheet' }]);
  const sheet = stack[stack.length - 1]!;
  const [doc, setDoc] = useState<SExpr[] | null>(null);
  const [saved, setSaved] = useState<SExpr[] | null>(null);
  const [ctx, setCtx] = useState<SheetContext | null>(null);
  const [past, setPast] = useState<SExpr[][]>([]);
  const [future, setFuture] = useState<SExpr[][]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const [status, setStatus] = useState<{ kind: 'error' | 'ok' | 'info' | 'warn'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const diskText = useRef<string | null>(null);
  const projectName = useRef('');
  const dirty = !!doc && doc !== saved;

  // ── interaction ──
  const [tool, setToolState] = useState<SchTool>('select');
  const [selection, setSelection] = useState<string[]>([]);
  const [hover, setHover] = useState<string | null>(null);
  const [cam, setCam] = useState<Cam>({ x: 0, y: 0, s: 3 });
  const [cursor, setCursor] = useState<Pt | null>(null);
  const [wirePts, setWirePts] = useState<Pt[]>([]);
  const [bendVertical, setBendVertical] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [preview, setPreview] = useState<SExpr[] | null>(null);
  const [armed, setArmed] = useState<Armed | null>(null);
  const [orient, setOrient] = useState<{ angle: number; mirror: 'x' | 'y' | null }>({ angle: 0, mirror: null });
  const [labelText, setLabelText] = useState('NET1');
  const [labelShape, setLabelShapeState] = useState<string>('bidirectional');
  const [noteText, setNoteText] = useState('Note');
  const [entryDir, setEntryDir] = useState<0 | 1 | 2 | 3>(0);
  const [returnToSelect, setReturnToSelect] = useState(false);
  const [erc, setErc] = useState<CheckReport | { error: string } | 'busy' | null>(null);
  const [focusMarker, setFocusMarker] = useState<Pt | null>(null);
  const [showGrid, setShowGrid] = useState(true);
  const svgRef = useRef<SVGSVGElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const spaceHeld = useRef(false);
  const pressWire = useRef<{ x: number; y: number } | null>(null);
  const fitted = useRef(false);
  /** The canvas's size when it was last looked at, and whether the whole drawing was fitted into it. */
  const steady = useRef({ w: 0, h: 0, fit: false });

  const shown = preview ?? doc;
  const view = useMemo(() => (shown && ctx ? buildView(shown, ctx) : null), [shown, ctx]);
  const conn = useMemo(() => (view ? connectivity(view) : null), [view]);
  const selSet = useMemo(() => new Set(selection), [selection]);

  // The net of a selected wire or label lights up.
  const highlighted = useMemo(() => {
    const out = new Set<string>();
    if (!view || !conn || selection.length !== 1) return out;
    const v = view.byUuid.get(selection[0]!);
    if (!v || !(v.kind === 'wire' || v.kind.endsWith('label') || v.kind === 'junction')) return out;
    const p = v.kind === 'wire' ? v.a! : v.at!;
    const net = conn.netAt.get(`${Math.round(p.x * 1000)},${Math.round(p.y * 1000)}`);
    if (net === undefined) return out;
    for (const id of conn.nets[net]!.wires) out.add(id);
    for (const pin of conn.nets[net]!.pins) out.add(pin.uuid);
    for (const it of view.items) if ((it.kind.endsWith('label') || it.kind === 'junction') && it.at && conn.nets[net]!.keys.has(`${Math.round(it.at.x * 1000)},${Math.round(it.at.y * 1000)}`)) out.add(it.uuid);
    return out;
  }, [view, conn, selection]);

  // Latest values for the window listeners.
  const live = useRef({ doc, saved, ctx, view, tool, selection, cam, cursor, wirePts, drag, armed, orient, readOnly, dirty, sheet, past, future });
  useLayoutEffect(() => {
    live.current = { doc, saved, ctx, view, tool, selection, cam, cursor, wirePts, drag, armed, orient, readOnly, dirty, sheet, past, future };
  });

  // Test hook (the e2e suite and screenshots): where things are on screen, and the file text.
  useEffect(() => {
    const w = window as unknown as { __tariroSchematic?: unknown };
    w.__tariroSchematic = {
      screenOf: (p: Pt) => {
        const r = svgRef.current?.getBoundingClientRect();
        const c = live.current.cam;
        return r ? { x: r.left + c.x + p.x * c.s, y: r.top + c.y + p.y * c.s } : null;
      },
      pin: (ref: string, number: string) => {
        const v = live.current.view?.items.find((i) => i.kind === 'symbol' && i.ref === ref);
        return v?.pins?.find((p) => p.number === number)?.at ?? null;
      },
      refs: () => (live.current.view?.items ?? []).filter((i) => i.kind === 'symbol').map((i) => i.ref),
      symbol: (ref: string) => {
        const v = live.current.view?.items.find((i) => i.kind === 'symbol' && i.ref === ref);
        return v ? { at: v.at, angle: v.angle, mirror: v.mirror ?? null, value: v.value } : null;
      },
      counts: () => {
        const out: Record<string, number> = {};
        for (const i of live.current.view?.items ?? []) out[i.kind] = (out[i.kind] ?? 0) + 1;
        return out;
      },
      text: () => (live.current.doc ? schematicText(live.current.doc) : null),
    };
    return () => {
      delete w.__tariroSchematic;
    };
  }, []);

  // ── loading and saving ──

  const openText = useCallback((text: string, project: string, ref: SheetRef) => {
    let root: SExpr[];
    try {
      root = parseSchematic(text);
    } catch (err) {
      setLoadError(`The schematic could not be read: ${(err as Error).message}`);
      return;
    }
    projectName.current = project;
    diskText.current = text;
    const c = sheetContext(root, project, ref.path || undefined);
    if (!ref.path) setStack((s) => [{ ...s[0]!, path: c.path }, ...s.slice(1)]);
    setCtx(c);
    setDoc(root);
    setSaved(root);
    setPast([]);
    setFuture([]);
    setPreview(null);
    setSelection([]);
    setConflict(null);
    setLoadError(null);
  }, []);

  useEffect(() => {
    let alive = true;
    void window.studio.pcb.schematicRead(project.id, sheet.file).then((r) => {
      if (!alive) return;
      if (isError(r)) return setLoadError(r.error);
      if (r.text === diskText.current) return;
      if (live.current.dirty) {
        setStatus(null);
        return setConflict(r.text);
      }
      openText(r.text, r.project, live.current.sheet);
      // What could not be saved when this sheet was left comes back, still to be saved.
      const draft = takeDraft(`${project.id}|${sheet.file}`);
      if (!draft || draft === r.text) return;
      setDoc(parseSchematic(draft));
      setStatus({ kind: 'warn', text: 'Your last changes had not been saved. They are back here: press Save.' });
    });
    return () => {
      alive = false;
    };
    // The sheet file names what to read; revision re-reads after the full editor saves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id, sheet.file, revision]);

  const save = useCallback(async (): Promise<boolean> => {
    const { doc: d, saved: sv, readOnly: ro, sheet: sh } = live.current;
    if (!d) return false;
    if (d === sv) return true;
    if (ro) return false;
    const text = schematicText(d);
    if (text === diskText.current) {
      setSaved(d);
      return true;
    }
    setSaving(true);
    const r = await window.studio.pcb.schematicWrite(project.id, sh.file, text);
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
  useAutosave({ doc, dirty: dirty && !readOnly, blocked: conflict !== null || !!drag, saving, save });

  // Leaving the tab (or closing the designer) saves what was drawn.
  useEffect(
    () => () => {
      const { doc: d, saved: s, readOnly: ro, sheet: sh } = live.current;
      if (d && d !== s && !ro) saveOnLeave(`${project.id}|${sh.file}`, schematicText(d), (t) => window.studio.pcb.schematicWrite(project.id, sh.file, t));
    },
    [project.id],
  );

  // ── editing ──

  const commit = useCallback((next: SExpr[], select?: string[]) => {
    const { doc: cur, past: p } = live.current;
    if (!cur || next === cur) return;
    const np = [...p.slice(-(MAX_UNDO - 1)), cur];
    setPast(np);
    setFuture([]);
    setDoc(next);
    if (select) setSelection(select);
    live.current = { ...live.current, past: np, future: [], doc: next };
  }, []);
  const undo = useCallback(() => {
    const { past: p, future: f, doc: d, readOnly: ro } = live.current;
    if (!p.length || !d || ro) return;
    const prev = p[p.length - 1]!;
    setPast(p.slice(0, -1));
    setFuture([d, ...f]);
    setDoc(prev);
    setSelection([]);
    // Keep the refs current until the next render, so a quick second Ctrl+Z steps back again.
    live.current = { ...live.current, past: p.slice(0, -1), future: [d, ...f], doc: prev };
  }, []);
  const redo = useCallback(() => {
    const { past: p, future: f, doc: d, readOnly: ro } = live.current;
    if (!f.length || !d || ro) return;
    const next = f[0]!;
    setPast([...p, d]);
    setFuture(f.slice(1));
    setDoc(next);
    setSelection([]);
    live.current = { ...live.current, past: [...p, d], future: f.slice(1), doc: next };
  }, []);

  const setTool = useCallback((t: SchTool) => {
    setToolState(t);
    setWirePts([]);
    setReturnToSelect(false);
    if (t !== 'part' && t !== 'power') setArmed(null);
    setOrient({ angle: 0, mirror: null });
    if (t !== 'select') setSelection([]);
  }, []);

  // ── camera ──

  const fitTo = useCallback((b: SchBox, pad = 24) => {
    const el = wrapRef.current;
    if (!el) return;
    const w = el.clientWidth;
    const h = el.clientHeight;
    const bw = Math.max(b.x1 - b.x0, 10);
    const bh = Math.max(b.y1 - b.y0, 10);
    const s = Math.min(40, Math.max(0.3, Math.min((w - pad * 2) / bw, (h - pad * 2) / bh)));
    steady.current = { w, h, fit: false };
    setCam({ s, x: w / 2 - ((b.x0 + b.x1) / 2) * s, y: h / 2 - ((b.y0 + b.y1) / 2) * s });
  }, []);
  const contentBox = useCallback((): SchBox | null => {
    const v = live.current.view;
    if (!v) return null;
    if (!v.items.length) return { x0: 0, y0: 0, x1: v.paper.w, y1: v.paper.h };
    const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (const i of v.items) {
      b.x0 = Math.min(b.x0, i.box.x0);
      b.y0 = Math.min(b.y0, i.box.y0);
      b.x1 = Math.max(b.x1, i.box.x1);
      b.y1 = Math.max(b.y1, i.box.y1);
    }
    return { x0: b.x0 - 10, y0: b.y0 - 10, x1: b.x1 + 10, y1: b.y1 + 10 };
  }, []);
  // Cross-probing: parts chosen on the board are selected here, and parts selected here are reported.
  useEffect(() => {
    const v = live.current.view;
    if (!props.probe || !v) return;
    const items = v.items.filter((i) => i.kind === 'symbol' && i.ref && props.probe!.refs.includes(i.ref));
    if (!items.length) return;
    const b = items.reduce((bb, i) => ({ x0: Math.min(bb.x0, i.box.x0), y0: Math.min(bb.y0, i.box.y0), x1: Math.max(bb.x1, i.box.x1), y1: Math.max(bb.y1, i.box.y1) }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
    requestAnimationFrame(() => {
      setSelection(items.map((i) => i.uuid));
      fitTo({ x0: b.x0 - 25, y0: b.y0 - 18, x1: b.x1 + 25, y1: b.y1 + 18 });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.probe?.n, view !== null]);
  const probed = useRef('');
  useEffect(() => {
    const v = live.current.view;
    if (!v || !props.onProbe) return;
    const refs = selection.map((id) => v.byUuid.get(id)).filter((i): i is ItemView => !!i && i.kind === 'symbol' && !i.power && !!i.ref).map((i) => i.ref!);
    const key = refs.join(',');
    if (refs.length && key !== probed.current) {
      probed.current = key;
      props.onProbe(refs);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection]);
  const fit = useCallback(() => {
    const b = contentBox();
    if (!b) return;
    // A few parts on a new sheet are not blown up to fill it: there is room left to draw.
    const [mx, my] = [Math.max(0, ROOM.w - (b.x1 - b.x0)) / 2, Math.max(0, ROOM.h - (b.y1 - b.y0)) / 2];
    fitTo({ x0: b.x0 - mx, y0: b.y0 - my, x1: b.x1 + mx, y1: b.y1 + my });
    steady.current.fit = true;
  }, [contentBox, fitTo]);
  // A panel folded away or opened: the fitted drawing fills the new room, any other view keeps its middle.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const was = steady.current;
      const [w, h] = [el.clientWidth, el.clientHeight];
      if (!was.w || (w === was.w && h === was.h)) return;
      if (was.fit) return fit();
      steady.current = { w, h, fit: false };
      setCam((c) => ({ ...c, x: c.x + (w - was.w) / 2, y: c.y + (h - was.h) / 2 }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit, doc === null]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (view && !fitted.current) {
      fitted.current = true;
      requestAnimationFrame(() => fit());
    }
  }, [view, fit]);
  useEffect(() => {
    fitted.current = false;
  }, [sheet.file]);
  const zoomAt = useCallback((factor: number, sx?: number, sy?: number) => {
    const el = wrapRef.current;
    steady.current.fit = false;
    setCam((c) => {
      const px = sx ?? (el ? el.clientWidth / 2 : 0);
      const py = sy ?? (el ? el.clientHeight / 2 : 0);
      const s = Math.min(60, Math.max(0.2, c.s * factor));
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
      if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.5) {
        steady.current.fit = false;
        setCam((c) => ({ ...c, x: c.x - e.deltaX, y: c.y - e.deltaY }));
        return;
      }
      const f = Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * (e.ctrlKey ? 0.01 : 0.0025));
      zoomAt(f, e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt, doc === null]); // eslint-disable-line react-hooks/exhaustive-deps

  const toSheet = (e: { clientX: number; clientY: number }): Pt => {
    const r = svgRef.current!.getBoundingClientRect();
    const c = live.current.cam;
    return { x: (e.clientX - r.left - c.x) / c.s, y: (e.clientY - r.top - c.y) / c.s };
  };
  /** Pick distance: about 6 screen pixels. */
  const tol = () => 6 / live.current.cam.s;

  /** Where a click lands: a nearby pin, wire end or wire first, else the grid. */
  const snapClick = (p: Pt, prefer = true): Pt => {
    const v = live.current.view;
    if (prefer && v) {
      const c = nearestConnection(v, p, Math.max(tol(), 0.9));
      if (c) return c.at;
    }
    return snapPt(p);
  };

  // ── placing things ──

  const ghost = useMemo((): ItemView[] | null => {
    const key = (k: string) => `${k}|${orient.angle}|${orient.mirror}`;
    const make = (k: string, f: () => SExpr[]) => {
      const hit = ghostCache.get(key(k));
      if (hit) return hit;
      const v = buildView(f(), GHOST_CTX).items;
      if (ghostCache.size > 200) ghostCache.clear();
      ghostCache.set(key(k), v);
      return v;
    };
    if ((tool === 'part' || tool === 'power') && armed) return make(`sym:${armed.libId}:${armed.value}`, () => placeSymbol(BLANK(), armed.def, armed.libId, { x: 0, y: 0 }, { angle: orient.angle, mirror: orient.mirror, value: armed.value, ctx: GHOST_CTX }).root);
    if (tool === 'label' || tool === 'global' || tool === 'hier') {
      const kind: LabelKind = tool === 'label' ? 'label' : tool === 'global' ? 'global_label' : 'hierarchical_label';
      return make(`lab:${kind}:${labelText}:${labelShape}`, () => addLabel(BLANK(), kind, labelText || '?', { x: 0, y: 0 }, orient.angle, labelShape).root);
    }
    if (tool === 'text') return make(`txt:${noteText}`, () => addText(BLANK(), noteText || 'Text', { x: 0, y: 0 }).root);
    if (tool === 'busentry') return make(`be:${entryDir}`, () => addBusEntry(BLANK(), { x: 0, y: 0 }, entryDir).root);
    if (tool === 'noconnect') return make('nc', () => addNoConnect(BLANK(), { x: 0, y: 0 }).root);
    if (tool === 'junction') return make('j', () => addJunction(BLANK(), { x: 0, y: 0 }).root);
    return null;
  }, [tool, armed, orient, labelText, labelShape, noteText, entryDir]);

  /** The next label name after one is placed: a trailing number counts up. */
  const bump = (s: string) => s.replace(/(\d+)(?!.*\d)/, (m) => String(Number(m) + 1).padStart(m.length, '0'));

  const placeAt = (p: Pt) => {
    const { doc: d, ctx: c } = live.current;
    if (!d || !c) return;
    if ((tool === 'part' || tool === 'power') && armed) {
      const r = placeSymbol(d, armed.def, armed.libId, p, { angle: orient.angle, mirror: orient.mirror, value: armed.value, footprint: armed.footprint, ctx: c });
      commit(r.root);
      return;
    }
    if (tool === 'label' || tool === 'global' || tool === 'hier') {
      const text = labelText.trim();
      if (!text) return setStatus({ kind: 'warn', text: 'Type the net name first.' });
      const r = addLabel(d, tool === 'label' ? 'label' : tool === 'global' ? 'global_label' : 'hierarchical_label', text, p, orient.angle, labelShape);
      commit(r.root);
      setLabelText(bump(text));
      return;
    }
    if (tool === 'text') {
      if (!noteText.trim()) return setStatus({ kind: 'warn', text: 'Type the text first.' });
      commit(addText(d, noteText, p).root);
      return;
    }
    if (tool === 'junction') return commit(addJunction(d, p, c).root);
    if (tool === 'noconnect') return commit(addNoConnect(d, p).root);
    if (tool === 'busentry') return commit(addBusEntry(d, p, entryDir).root);
  };

  /** The corner points from the last wire point to p: along one axis, then the other. */
  const elbow = (a: Pt, p: Pt): Pt[] => {
    if (samePt(a, p)) return [];
    if (a.x === p.x || a.y === p.y) return [p];
    return bendVertical ? [{ x: a.x, y: p.y }, p] : [{ x: p.x, y: a.y }, p];
  };

  /** A click while drawing a wire, bus or line: start, add a corner, or finish on a connection. */
  const wireClick = (p: Pt) => {
    const v = live.current.view;
    if (!v) return;
    const q = tool === 'line' ? snapPt(p) : snapClick(p);
    if (!wirePts.length) {
      setWirePts([q]);
      return;
    }
    const seg = elbow(wirePts[wirePts.length - 1]!, q);
    if (!seg.length) return;
    // Ending on a pin, a wire end or a wire finishes the wire.
    const c = tool === 'line' ? undefined : nearestConnection(v, q, 0.01);
    if (c && !samePt(q, wirePts[0]!)) return finishWire(seg);
    setWirePts([...wirePts, ...seg]);
  };

  const finishWire = (extra: Pt[] = []) => {
    const { doc: d, ctx: c } = live.current;
    const all = [...wirePts, ...extra];
    setWirePts([]);
    if (d && c && all.length >= 2) {
      if (tool === 'line') commit(addLine(d, all).root);
      else commit(addWire(d, all, tool === 'bus' ? 'bus' : 'wire', c).root);
    }
    if (returnToSelect) {
      setToolState('select');
      setReturnToSelect(false);
    }
  };

  // ── pointer ──

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    const p = toSheet(e);
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    if (e.button === 1 || e.button === 2 || (e.button === 0 && spaceHeld.current)) {
      setDrag({ kind: 'pan', sx: e.clientX, sy: e.clientY, cx: cam.x, cy: cam.y, moved: false, right: e.button === 2 });
      return;
    }
    if (e.button !== 0 || !view || !doc) return;
    if (readOnly) {
      const hit = hitTest(view, p, tol());
      setSelection(hit ? [hit.uuid] : []);
      return;
    }
    if (tool === 'select') {
      const hit = hitTest(view, p, tol());
      // Dragging from a pin that is not connected yet starts a wire.
      const pinHit = nearestConnection(view, p, tol());
      if (pinHit?.kind === 'pin' && conn?.danglingPins.some((q) => samePt(q, pinHit.at)) && !(hit && selSet.has(hit.uuid))) {
        setToolState('wire');
        setReturnToSelect(true);
        setWirePts([pinHit.at]);
        setSelection([]);
        pressWire.current = { x: e.clientX, y: e.clientY };
        return;
      }
      if (hit) {
        let ids = selection;
        if (e.shiftKey) ids = selSet.has(hit.uuid) ? selection.filter((x) => x !== hit.uuid) : [...selection, hit.uuid];
        else if (!selSet.has(hit.uuid)) ids = [hit.uuid];
        setSelection(ids);
        if (ids.includes(hit.uuid)) setDrag({ kind: 'move', start: snapPt(p), base: doc, ids, dx: 0, dy: 0, clickedId: hit.uuid, shift: e.shiftKey });
      } else {
        if (!e.shiftKey) setSelection([]);
        setDrag({ kind: 'box', start: p, end: p, shift: e.shiftKey });
      }
      return;
    }
    if (tool === 'wire' || tool === 'bus' || tool === 'line') return wireClick(p);
    if (tool === 'part' || tool === 'power') {
      if (!armed) return setStatus({ kind: 'info', text: tool === 'part' ? 'Choose a part in the Parts panel first' : 'Choose a power port from the list first' });
      placeAt(snapClick(p, tool === 'power'));
      return;
    }
    placeAt(tool === 'text' ? snapPt(p) : snapClick(p));
  };

  const moveRaf = useRef<number | null>(null);
  const lastMove = useRef<{ clientX: number; clientY: number } | null>(null);
  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    lastMove.current = { clientX: e.clientX, clientY: e.clientY };
    if (moveRaf.current !== null) return;
    moveRaf.current = requestAnimationFrame(() => {
      moveRaf.current = null;
      const m = lastMove.current;
      if (!m || !svgRef.current) return;
      handleMove(m);
    });
  };
  const handleMove = (m: { clientX: number; clientY: number }) => {
    const { drag: d, view: v, tool: t, ctx: c } = live.current;
    const p = toSheet(m);
    if (d?.kind === 'pan') {
      const moved = d.moved || Math.abs(m.clientX - d.sx) + Math.abs(m.clientY - d.sy) > 3;
      if (moved) steady.current.fit = false;
      setCam((cc) => ({ ...cc, x: d.cx + (m.clientX - d.sx), y: d.cy + (m.clientY - d.sy) }));
      if (moved !== d.moved) setDrag({ ...d, moved });
      return;
    }
    if (d?.kind === 'move' && c) {
      const q = snapPt(p);
      const dx = Math.round((q.x - d.start.x) * 10000) / 10000;
      const dy = Math.round((q.y - d.start.y) * 10000) / 10000;
      if (dx !== d.dx || dy !== d.dy) {
        setDrag({ ...d, dx, dy });
        setPreview(dx || dy ? moveItems(d.base, d.ids, dx, dy, c, { tidy: false }) : null);
      }
      return;
    }
    if (d?.kind === 'box') {
      setDrag({ ...d, end: p });
      return;
    }
    const snapped = t === 'select' ? snapPt(p) : t === 'text' || t === 'line' ? snapPt(p) : snapClick(p, t !== 'part');
    setCursor(snapped);
    if (t === 'select' && v) {
      const h = hitTest(v, p, tol());
      setHover(h?.uuid ?? null);
    } else if (hover) setHover(null);
  };

  const onPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    // A wire dragged out of a pin ends where the button is let go.
    const pw = pressWire.current;
    pressWire.current = null;
    if (pw && Math.hypot(e.clientX - pw.x, e.clientY - pw.y) > 6) {
      wireClick(toSheet(e));
      return;
    }
    const d = live.current.drag;
    setDrag(null);
    if (!d) return;
    if (d.kind === 'pan') {
      if (d.right && !d.moved) onRightClick();
      return;
    }
    if (d.kind === 'move') {
      setPreview(null);
      if ((d.dx || d.dy) && ctx) commit(moveItems(d.base, d.ids, d.dx, d.dy, ctx), d.ids);
      else if (!d.shift && d.clickedId && selection.length > 1) setSelection([d.clickedId]);
      return;
    }
    if (d.kind === 'box' && view) {
      const p = toSheet(e);
      if (Math.hypot(p.x - d.start.x, p.y - d.start.y) * cam.s < 4) return;
      const crossing = p.x < d.start.x;
      const found = itemsInBox(view, { x0: d.start.x, y0: d.start.y, x1: p.x, y1: p.y }, crossing).map((i) => i.uuid);
      setSelection(d.shift ? [...new Set([...selection, ...found])] : found);
    }
  };

  const onDoubleClick = (e: ReactMouseEvent) => {
    if (!view) return;
    if ((tool === 'wire' || tool === 'bus' || tool === 'line') && wirePts.length) {
      finishWire();
      return;
    }
    if (tool !== 'select') return;
    const hit = hitTest(view, toSheet(e), tol());
    if (hit?.kind === 'sheet' && hit.sheetFile) void enterSheet(hit);
    else if (hit) {
      setSelection([hit.uuid]);
      props.onDetails(true);
      setTimeout(() => document.querySelector<HTMLInputElement>('.sch-inspector input, .sch-inspector textarea')?.focus(), 60);
    }
  };

  const onRightClick = () => {
    if (wirePts.length >= 2) return finishWire();
    if (wirePts.length) return setWirePts([]);
    if (tool !== 'select') setTool('select');
  };

  // ── commands ──

  const act = useCallback(
    (what: 'rotate' | 'rotate-cw' | 'mirror-x' | 'mirror-y' | 'delete' | 'duplicate' | 'copy' | 'cut' | 'paste' | 'select-all') => {
      const { doc: d, ctx: c, selection: sel, readOnly: ro, cursor: cur, view: v } = live.current;
      if (!d || !c || !v) return;
      if (what === 'select-all') return setSelection(v.items.map((i) => i.uuid));
      if (what === 'copy' || what === 'cut') {
        if (!sel.length) return;
        clipboard = copyItems(d, sel, c);
        if (what === 'cut' && !ro) commit(deleteItems(d, sel, c), []);
        setStatus({ kind: 'info', text: `${sel.length} item${sel.length === 1 ? '' : 's'} copied. Ctrl+V pastes at the pointer.` });
        return;
      }
      if (ro) return;
      if (what === 'paste') {
        if (!clipboard) return;
        const at = cur ?? { x: clipboard.origin.x + 5.08, y: clipboard.origin.y + 5.08 };
        const r = pasteItems(d, clipboard, snapPt(at), c);
        commit(r.root, r.ids);
        return;
      }
      if (!sel.length) return;
      if (what === 'duplicate') {
        const clip = copyItems(d, sel, c);
        const r = pasteItems(d, clip, { x: clip.origin.x + 5.08, y: clip.origin.y + 5.08 }, c);
        commit(r.root, r.ids);
        return;
      }
      if (what === 'delete') return commit(deleteItems(d, sel, c), []);
      if (what === 'rotate' || what === 'rotate-cw') return commit(rotateItems(d, sel, c, what === 'rotate-cw'), sel);
      return commit(mirrorItems(d, sel, what === 'mirror-x' ? 'x' : 'y', c), sel);
    },
    [commit],
  );

  const runAnnotate = (mode: 'new' | 'all') => {
    if (!doc || !ctx || readOnly) return;
    const r = annotate(doc, ctx, mode);
    if (!r.changed) return setStatus({ kind: 'ok', text: mode === 'new' ? 'Every part already has a number.' : 'The numbers were already in order.' });
    commit(r.root);
    setStatus({ kind: 'ok', text: `${r.changed} part${r.changed === 1 ? '' : 's'} numbered.` });
  };

  const runErc = async () => {
    if (!ready) return setStatus({ kind: 'warn', text: 'The electrical rules check needs the PCB engine. Install it from the Start page.' });
    if (dirty && !(await save())) return;
    setErc('busy');
    const r = await window.studio.pcb.check(project.id, 'erc');
    setErc(r);
  };

  /** One press from the schematic to the board: parts without a number get one, then the board is updated. */
  const toBoard = async () => {
    if (!doc || !ctx || readOnly) return;
    const r = annotate(doc, ctx, 'new');
    if (r.changed) commit(r.root);
    if (await save()) props.onToBoard();
  };

  const enterSheet = async (v: ItemView) => {
    if (!(await save())) return;
    const parent = live.current.sheet;
    setStack((s) => [...s, { file: v.sheetFile!, path: `${parent.path}/${v.uuid}`, name: v.sheetName || v.sheetFile! }]);
    diskText.current = null;
    setDoc(null);
  };
  const leaveTo = async (i: number) => {
    if (i === stack.length - 1) return;
    if (!(await save())) return;
    diskText.current = null;
    setDoc(null);
    setStack((s) => s.slice(0, i + 1));
  };

  const arm = useCallback(
    async (req: PlaceRequest | { kind: 'power'; net: string }): Promise<Armed | null> => {
      setStatus(null);
      const failed = (text: string) => {
        setStatus({ kind: 'error', text });
        props.onPlacingDone();
        return null;
      };
      const carry = (t: 'part' | 'power', a: Armed) => {
        setToolState(t);
        setArmed(a);
        return a;
      };
      try {
        if (req.kind === 'power') {
          let def: SExpr[] | undefined;
          const known = POWER_PORTS.some((p) => p.net === req.net);
          if (ready && known) {
            const r = await window.studio.pcb.libSymbol('power', req.net);
            if (!isError(r)) def = parseSymbolDef(r.text);
          }
          const custom = !known;
          def ??= powerPortSymbol(custom ? (/GND/i.test(req.net) ? 'GND' : 'VCC') : req.net);
          const libId = custom ? `power:${/GND/i.test(req.net) ? 'GND' : 'VCC'}` : `power:${req.net}`;
          return carry('power', { def, libId, value: req.net, name: req.net });
        }
        if (req.kind === 'starter') {
          const part = PCB_CATALOGUE.find((p) => p.id === req.partId);
          const r = await window.studio.pcb.starterPart(project.id, req.partId);
          if (isError(r)) return failed(r.error);
          if (r.generated) setStatus({ kind: 'info', text: `${part?.name ?? 'This part'} uses a symbol or footprint Tariro drew (kept in the project's own library). Check it against the datasheet before ordering boards.` });
          return carry('part', { def: parseSymbolDef(r.symbol), libId: r.libId, value: part?.value, footprint: r.footprint, name: part?.name ?? req.partId });
        }
        if (req.kind === 'footprint') return failed('That is a footprint: it goes on the board, not the schematic');
        const r = await window.studio.pcb.libSymbol(req.lib, req.name);
        if (isError(r)) return failed(r.error);
        return carry('part', { def: parseSymbolDef(r.text), libId: `${req.lib}:${req.name}`, name: req.value ?? req.name, ...(req.value ? { value: req.value } : {}), ...(req.footprint ? { footprint: req.footprint } : {}) });
      } catch (err) {
        return failed(`That part could not be read: ${(err as Error).message}`);
      }
    },
    [ready, project.id], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // A part chosen in the side panel's Parts list.
  useEffect(() => {
    const req = props.placeRequest;
    if (!req || readOnly) return;
    props.onPlaceTaken();
    queueMicrotask(() => void arm(req));
  }, [props.placeRequest]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (tool !== 'part') props.onPlacingDone();
  }, [tool]); // eslint-disable-line react-hooks/exhaustive-deps
  /** The Place a part tool with nothing chosen yet opens the Parts panel, ready to type. */
  const pickTool = useCallback(
    (t: SchTool) => {
      setTool(t);
      if (t === 'part') props.onFindParts();
    },
    [setTool], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // A part dragged from the Parts panel: its symbol follows the pointer, and stays where it is let go.
  const dragged = useRef<Promise<Armed | null> | null>(null);
  const target: DropTarget = {
    begin: (r) => {
      setSelection([]);
      setOrient({ angle: 0, mirror: null });
      dragged.current = readOnly ? Promise.resolve(null) : arm(r);
    },
    over: (x, y) => {
      const r = wrapRef.current?.getBoundingClientRect();
      const inside = !!r && x > r.left && x < r.right && y > r.top && y < r.bottom;
      setCursor(inside ? snapClick(toSheet({ clientX: x, clientY: y })) : null);
      return inside;
    },
    drop: (x, y) => {
      const waiting = dragged.current;
      dragged.current = null;
      const r = wrapRef.current?.getBoundingClientRect();
      const at = r && x > r.left && x < r.right && y > r.top && y < r.bottom ? snapClick(toSheet({ clientX: x, clientY: y })) : null;
      void waiting?.then((a) => {
        const { doc: d, ctx: c } = live.current;
        setTool('select');
        if (!a || !at || !d || !c) return;
        const placed = placeSymbol(d, a.def, a.libId, at, { value: a.value, footprint: a.footprint, ctx: c });
        commit(placed.root, [placed.id]);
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

  // ── keyboard ──

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) {
        // Esc in the editor's own fields leaves the field, not the PCB Designer.
        if (e.key === 'Escape' && t.closest('.sch-editor')) {
          e.preventDefault();
          e.stopPropagation();
          t.blur();
        }
        return;
      }
      if (!document.querySelector('[data-testid="sch-editor"]')) return;
      const L = live.current;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const handled = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      if (e.key === ' ') {
        // Space held: drag to pan (and no button is pressed by it).
        spaceHeld.current = true;
        e.preventDefault();
        return;
      }
      if (mod && k === 's') return (handled(), void save());
      if (mod && k === 'z' && !e.shiftKey) return (handled(), undo());
      if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) return (handled(), redo());
      if (mod && k === 'c') return (handled(), act('copy'));
      if (mod && k === 'x') return (handled(), act('cut'));
      if (mod && k === 'v') return (handled(), act('paste'));
      if (mod && k === 'd') return (handled(), act('duplicate'));
      if (mod && k === 'a') return (handled(), act('select-all'));
      if (mod) return;
      if (e.key === 'Escape') {
        if (L.drag) {
          setDrag(null);
          setPreview(null);
          return handled();
        }
        if (L.wirePts.length) return (handled(), setWirePts([]));
        if (L.tool !== 'select') return (handled(), setTool('select'));
        // One Esc too many must not close the whole PCB Designer.
        return (handled(), setSelection([]));
      }
      if (e.key === 'Delete' || e.key === 'Backspace') return (handled(), act('delete'));
      if (e.key === 'Home' || k === 'f') return (handled(), fit());
      if (e.key === '+' || e.key === '=') return (handled(), zoomAt(1.25));
      if (e.key === '-') return (handled(), zoomAt(0.8));
      if (e.key === '/' && (L.tool === 'wire' || L.tool === 'bus' || L.tool === 'line')) return (handled(), setBendVertical((b) => !b));
      if (k === 'r') {
        handled();
        if (L.tool === 'busentry') return setEntryDir((d) => (((d + 1) % 4) as 0 | 1 | 2 | 3));
        if (L.tool !== 'select') return setOrient((o) => ({ ...o, angle: (o.angle + (e.shiftKey ? 270 : 90)) % 360 }));
        return act(e.shiftKey ? 'rotate-cw' : 'rotate');
      }
      if (k === 'x' || k === 'y') {
        handled();
        if (L.tool === 'part' || L.tool === 'power') return setOrient((o) => ({ ...o, mirror: o.mirror === k ? null : (k as 'x' | 'y') }));
        return act(k === 'x' ? 'mirror-x' : 'mirror-y');
      }
      if (L.readOnly) return;
      const tool = TOOL_BY_KEY.get(k);
      if (tool) {
        handled();
        pickTool(tool);
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.key === ' ') spaceHeld.current = false;
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onUp, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onUp, true);
    };
  }, [act, fit, pickTool, redo, save, setTool, undo, zoomAt]);

  // ── drawing the overlay ──

  const wirePreview = useMemo(() => {
    if (!wirePts.length || !cursor) return null;
    return [...wirePts, ...elbow(wirePts[wirePts.length - 1]!, cursor)];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wirePts, cursor, bendVertical]);

  const markers = useMemo(() => {
    if (!erc || erc === 'busy' || isError(erc) || !ctx) return [];
    const out: Array<{ at: Pt; severity: string; text: string }> = [];
    for (const v of erc.violations) {
      if (v.sheet && v.sheet !== ctx.path) continue;
      const i = v.items.find((it) => it.x !== undefined && it.y !== undefined);
      if (i) out.push({ at: { x: i.x!, y: i.y! }, severity: v.severity, text: v.description });
    }
    return out;
  }, [erc, ctx]);

  if (loadError && !doc)
    return (
      <div className="sch-editor" data-testid="sch-editor">
        <Note kind="error">{loadError}</Note>
      </div>
    );
  if (!doc || !view || !ctx) return <Busy text="Opening the schematic…" />;

  const gridPx = 2.54 * cam.s;
  const box = drag?.kind === 'box' ? drag : null;
  const toolDef = TOOLS.find((t) => t.id === tool)!;
  const selected = selection.map((id) => view.byUuid.get(id)).filter((v): v is ItemView => !!v);

  return (
    <div className="sch-editor" data-testid="sch-editor">
      <div className="sch-commands" role="toolbar" aria-label="Schematic commands">
        <button type="button" className={`btn small${dirty ? ' primary' : ''}`} onClick={() => void save()} disabled={readOnly || !dirty || saving} data-tip={dirty ? 'Save the schematic' : 'Everything is saved'} data-keys="Ctrl S" data-testid="sch-save">
          <Save className="icon sm" aria-hidden="true" />
          {saving ? 'Saving' : dirty ? 'Save' : 'Saved'}
        </button>
        <span className="sch-sep" />
        <IconBtn label="Undo" keys="Ctrl Z" onClick={undo} disabled={!past.length || readOnly} testid="sch-undo">
          <Undo2 className="icon sm" />
        </IconBtn>
        <IconBtn label="Redo" keys="Ctrl Y" onClick={redo} disabled={!future.length || readOnly}>
          <Redo2 className="icon sm" />
        </IconBtn>
        <span className="sch-sep" />
        <IconBtn label="Turn" keys="R" onClick={() => act('rotate')} disabled={!selection.length || readOnly} testid="sch-rotate">
          <svg viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M20 12a8 8 0 11-2.3-5.7M20 4v5h-5" />
          </svg>
        </IconBtn>
        <IconBtn label="Flip left to right" keys="Y" onClick={() => act('mirror-y')} disabled={!selection.length || readOnly}>
          <svg viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 3v18M9 7L4 17h5zM15 7l5 10h-5z" />
          </svg>
        </IconBtn>
        <IconBtn label="Flip top to bottom" keys="X" onClick={() => act('mirror-x')} disabled={!selection.length || readOnly}>
          <svg viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 12h18M7 9L17 4v5zM7 15l10 5v-5z" />
          </svg>
        </IconBtn>
        <IconBtn label="Duplicate" keys="Ctrl D" onClick={() => act('duplicate')} disabled={!selection.length || readOnly}>
          <Copy className="icon sm" />
        </IconBtn>
        <IconBtn label="Delete" keys="Del" onClick={() => act('delete')} disabled={!selection.length || readOnly} testid="sch-delete">
          <Trash2 className="icon sm" />
        </IconBtn>
        <span className="sch-sep" />
        <button type="button" className="btn small" onClick={(e) => runAnnotate(e.shiftKey ? 'all' : 'new')} disabled={readOnly} data-tip="Give every part showing ? its number (R?, U?). Hold Shift to renumber everything left to right." data-testid="sch-annotate">
          Number parts
        </button>
        <button type="button" className="btn small" onClick={() => void runErc()} disabled={erc === 'busy'} data-tip="Run the electrical rules check and mark each problem on the sheet" data-testid="sch-erc">
          {erc === 'busy' ? 'Checking' : 'Check'}
        </button>
        <button type="button" className="btn small" onClick={() => void toBoard()} disabled={readOnly} data-tip="Number the parts, save, and bring the PCB up to date: parts, values, footprints and connections" data-testid="sch-to-board">
          <CircuitBoard className="icon sm" aria-hidden="true" />
          {project.hasBoard ? 'Update the PCB' : 'Make the PCB'}
        </button>
        {stack.length > 1 || view.items.some((i) => i.kind === 'sheet') ? (
          <nav className="sch-sheets" aria-label="Sheets">
            {stack.map((s, i) => (
              <button key={`${s.file}|${i}`} type="button" className={i === stack.length - 1 ? 'on' : ''} onClick={() => void leaveTo(i)}>
                {s.name}
              </button>
            ))}
          </nav>
        ) : null}
        <span className="sch-grow" />
        {!online && (
        <button type="button" className="btn small ghost" onClick={async () => (await save()) && props.onOpenFullEditor()} disabled={!kicadReady} data-tip="Hierarchical sheets, the symbol editor, bus aliases and every other tool, in the full schematic editor's own window" data-testid="pcb-open-eeschema">
          <img className="pcb-app-icon" src={schematicIcon} alt="" aria-hidden="true" />
          {editing ? 'Full editor is open' : 'Full editor'}
        </button>
        )}
        <DetailsButton open={props.details} onDetails={props.onDetails} testid="sch-details" />
      </div>

      {readOnly && (
        <Note kind="warn">
          The schematic is open in the full schematic editor, so it is read-only here (each would overwrite the other). Save and close it there to edit here again.
        </Note>
      )}
      {conflict !== null && <Conflict what="schematic" onLoad={() => openText(conflict, projectName.current, sheet)} onKeep={() => setConflict(null)} />}

      <div className={`sch-work${props.details ? '' : ' no-details'}`}>
        <div className="sch-tools" role="toolbar" aria-label="Schematic tools" aria-orientation="vertical">
          {TOOL_GROUPS.map((group, gi) => (
            <div key={gi} className="sch-tool-group">
              {group.map((t) => (
                <button key={t.id} type="button" className={tool === t.id ? 'on' : ''} aria-pressed={tool === t.id} aria-label={t.name} data-tip={t.name} data-keys={t.key} disabled={readOnly && t.id !== 'select'} onClick={() => pickTool(t.id)} data-testid={`sch-tool-${t.id}`}>
                  <ToolGlyph tool={t.id} />
                </button>
              ))}
            </div>
          ))}
        </div>

        <div className="sch-canvas-col">
          <div className={`sch-canvas tool-${tool}${drag?.kind === 'pan' ? ' panning' : ''}`} ref={wrapRef}>
            <svg
              ref={svgRef}
              className="sch-svg"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerLeave={() => setCursor(null)}
              onDoubleClick={onDoubleClick}
              onContextMenu={(e) => e.preventDefault()}
              style={{ ['--px' as string]: 1 / cam.s }}
              data-testid="sch-canvas"
              role="application"
              aria-label="Schematic sheet"
            >
              <defs>
                <pattern id="sch-grid" width={2.54} height={2.54} patternUnits="userSpaceOnUse">
                  <circle cx={0} cy={0} r={Math.max(0.08, 0.9 / cam.s)} className="sch-griddot" />
                </pattern>
              </defs>
              <g transform={`translate(${cam.x} ${cam.y}) scale(${cam.s})`}>
                <Paper w={view.paper.w} h={view.paper.h} title={view.title} />
                {showGrid && gridPx >= 7 && <rect x={0} y={0} width={view.paper.w} height={view.paper.h} fill="url(#sch-grid)" pointerEvents="none" />}
                <SelectionBoxes items={selected} />
                <Layer items={view.items} selected={selSet} highlighted={highlighted} hover={hover} />
                {conn && !readOnly && (
                  <g className="sch-dangling" aria-hidden="true">
                    {conn.danglingPins.map((p, i) => (
                      <circle key={`p${i}`} cx={p.x} cy={p.y} r={0.5} />
                    ))}
                    {conn.danglingWires.map((p, i) => (
                      <rect key={`w${i}`} x={p.x - 0.45} y={p.y - 0.45} width={0.9} height={0.9} />
                    ))}
                  </g>
                )}
                {markers.map((m, i) => (
                  <g key={i} className={`sch-marker ${m.severity}`} transform={`translate(${m.at.x} ${m.at.y})`}>
                    <title>{m.text}</title>
                    <path d="M0 0l1.6-3.2h3.2z" />
                  </g>
                ))}
                {focusMarker && <circle className="sch-focus" cx={focusMarker.x} cy={focusMarker.y} r={3} />}
                {wirePreview && <polyline className={`sch-drawing ${tool === 'bus' ? 'bus' : tool === 'line' ? 'line' : 'wire'}`} points={pts(wirePreview)} />}
                {ghost && cursor && (
                  <g className="sch-ghost" transform={`translate(${cursor.x} ${cursor.y})`}>
                    {ghost.map((v) => (
                      <ItemShapes key={v.uuid} v={v} state="" />
                    ))}
                  </g>
                )}
                {cursor && tool !== 'select' && (
                  <g className="sch-cursor" transform={`translate(${cursor.x} ${cursor.y})`} aria-hidden="true">
                    <path d={`M-${2.2} 0H${2.2}M0 -${2.2}V${2.2}`} />
                  </g>
                )}
                {box && <rect className={`sch-box${box.end.x < box.start.x ? ' crossing' : ''}`} x={Math.min(box.start.x, box.end.x)} y={Math.min(box.start.y, box.end.y)} width={Math.abs(box.end.x - box.start.x)} height={Math.abs(box.end.y - box.start.y)} />}
              </g>
            </svg>
            {status && (
              <div className="sch-status-note" role="status" data-testid="sch-status">
                <Note kind={status.kind}>{status.text}</Note>
                <button type="button" className="btn ghost small icon-only" onClick={() => setStatus(null)} aria-label="Dismiss">
                  <X className="icon sm" />
                </button>
              </div>
            )}
            {tool !== 'select' && (
              <div className="sch-float">
                <div className="sch-options" data-testid="sch-options">
                  <strong>{toolDef.name}</strong>
                  {(tool === 'label' || tool === 'global' || tool === 'hier') && (
                    <>
                      <label className="sch-opt">
                        Name
                        <input value={labelText} onChange={(e) => setLabelText(e.target.value)} maxLength={80} spellCheck={false} data-testid="sch-label-text" />
                      </label>
                      {tool !== 'label' && (
                        <label className="sch-opt">
                          Signal
                          <select value={labelShape} onChange={(e) => setLabelShapeState(e.target.value)}>
                            {LABEL_SHAPES.map((s) => (
                              <option key={s} value={s}>
                                {SHAPE_NAME[s]}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                    </>
                  )}
                  {tool === 'text' && (
                    <label className="sch-opt grow">
                      Text
                      <input value={noteText} onChange={(e) => setNoteText(e.target.value)} maxLength={400} />
                    </label>
                  )}
                  {(tool === 'part' || tool === 'power') && armed && (
                    <span className="sch-armed">
                      Placing <b>{armed.name}</b>
                      {orient.angle ? `, turned ${orient.angle}°` : ''}
                      {orient.mirror ? ', flipped' : ''}
                    </span>
                  )}
                </div>
                <ToolTip text={toolDef.hint} />
                {tool === 'power' && !readOnly && <PowerPicker armed={armed} onPick={(net) => void arm({ kind: 'power', net })} />}
              </div>
            )}
            <div className="sch-zoom">
              <span className="sch-coords" aria-live="off">
                {cursor ? `${cursor.x.toFixed(2)}, ${cursor.y.toFixed(2)} mm` : `${view.paper.name}`}
              </span>
              <label className="sch-gridtoggle">
                <input type="checkbox" checked={showGrid} onChange={(e) => setShowGrid(e.target.checked)} /> Grid
              </label>
              <button type="button" className="btn small icon-only" onClick={() => zoomAt(1 / 1.3)} aria-label="Zoom out">
                <ZoomOut className="icon sm" />
              </button>
              <span className="sch-zoompct">{Math.round((cam.s / 3.78) * 100)}%</span>
              <button type="button" className="btn small icon-only" onClick={() => zoomAt(1.3)} aria-label="Zoom in">
                <ZoomIn className="icon sm" />
              </button>
              <button type="button" className="btn small icon-only" onClick={fit} aria-label="Fit the drawing" data-tip="Fit the drawing" data-keys="F">
                <Maximize className="icon sm" />
              </button>
            </div>
          </div>
        </div>

        {props.details && (
        <Inspector
          view={view}
          conn={conn}
          selected={selected}
          readOnly={readOnly}
          doc={doc}
          ctx={ctx}
          erc={erc}
          dirty={dirty}
          onCommit={commit}
          onSelect={(ids, b) => {
            setSelection(ids);
            if (b) fitTo({ x0: b.x0 - 25, y0: b.y0 - 18, x1: b.x1 + 25, y1: b.y1 + 18 });
          }}
          onFocus={(p) => {
            setFocusMarker(p);
            fitTo({ x0: p.x - 30, y0: p.y - 20, x1: p.x + 30, y1: p.y + 20 });
          }}
          onEnterSheet={(v) => void enterSheet(v)}
        />
        )}
      </div>
    </div>
  );
}

/** The least of the sheet a fitted view shows (mm). */
const ROOM = { w: 200, h: 130 };
const SHAPE_NAME: Record<string, string> = { input: 'In', output: 'Out', bidirectional: 'Both ways', tri_state: 'Tri-state', passive: 'Passive' };

function IconBtn({ label, keys, onClick, disabled, children, testid }: { label: string; keys?: string; onClick(): void; disabled?: boolean; children: ReactNode; testid?: string }) {
  return (
    <button type="button" className="btn small icon-only" aria-label={label} data-tip={label} data-keys={keys} onClick={onClick} disabled={disabled} data-testid={testid}>
      {children}
    </button>
  );
}

const SelectionBoxes = memo(function SelectionBoxes({ items }: { items: ItemView[] }) {
  return (
    <g className="sch-selboxes" aria-hidden="true">
      {items
        .filter((v) => v.kind === 'symbol' || v.kind === 'sheet' || v.kind === 'text' || v.kind.endsWith('label'))
        .map((v) => (
          <rect key={v.uuid} x={v.box.x0 - 0.6} y={v.box.y0 - 0.6} width={v.box.x1 - v.box.x0 + 1.2} height={v.box.y1 - v.box.y0 + 1.2} rx={0.6} />
        ))}
    </g>
  );
});

// ───────────────────────── pickers ─────────────────────────

function PowerPicker({ armed, onPick }: { armed: Armed | null; onPick(net: string): void }) {
  const [custom, setCustom] = useState('');
  return (
    <div className="sch-picker small" data-testid="sch-power-picker" onPointerDown={(e) => e.stopPropagation()}>
      <div className="sch-power-list">
        {POWER_PORTS.map((p) => (
          <button key={p.net} type="button" className={armed?.value === p.net ? 'on' : ''} onClick={() => onPick(p.net)} data-testid={`sch-power-${p.net}`}>
            <PowerGlyph net={p.net} />
            <span>
              <strong>{p.net}</strong>
              <small>{p.note}</small>
            </span>
          </button>
        ))}
      </div>
      <form
        className="sch-power-custom"
        onSubmit={(e) => {
          e.preventDefault();
          if (custom.trim()) onPick(custom.trim());
        }}
      >
        <input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Other net, e.g. +1V8" maxLength={40} aria-label="Other power net" />
        <button type="submit" className="btn small" disabled={!custom.trim()}>
          Use
        </button>
      </form>
    </div>
  );
}

function PowerGlyph({ net }: { net: string }) {
  const ground = /GND/i.test(net);
  return (
    <svg viewBox="0 0 24 24" width={22} height={22} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {net === 'PWR_FLAG' ? <path d="M12 21v-7l-3-3 3-3 3 3-3 3" /> : ground ? <path d="M12 3v9M6 12h12l-6 7z" /> : <path d="M12 21V8M8 12l4-7 4 7" />}
    </svg>
  );
}

// ───────────────────────── inspector ─────────────────────────

function FieldInput({ label, value, onCommit, disabled, list, testid, multiline }: { label: string; value: string; onCommit(v: string): void; disabled?: boolean; list?: string; testid?: string; multiline?: boolean }) {
  const [text, setText] = useState(value);
  const [shownFor, setShownFor] = useState(value);
  if (shownFor !== value) {
    setShownFor(value);
    setText(value);
  }
  const done = () => text !== value && onCommit(text);
  return (
    <label className="sch-field">
      <span>{label}</span>
      {multiline ? (
        <textarea value={text} onChange={(e) => setText(e.target.value)} onBlur={done} disabled={disabled} rows={3} data-testid={testid} />
      ) : (
        <input value={text} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()} disabled={disabled} list={list} spellCheck={false} data-testid={testid} />
      )}
    </label>
  );
}

function FootprintField({ value, onCommit, disabled }: { value: string; onCommit(v: string): void; disabled?: boolean }) {
  const [options, setOptions] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  useEffect(() => {
    const q = query.trim();
    if (q.length < 3 || q.includes(':')) return;
    const t = setTimeout(() => void window.studio.pcb.libSearch('footprint', '', q).then((r) => !isError(r) && setOptions(r.entries.slice(0, 80).map((e) => `${e.lib}:${e.name}`))), 250);
    return () => clearTimeout(t);
  }, [query]);
  return (
    <div onInput={(e) => setQuery((e.target as HTMLInputElement).value)}>
      <FieldInput label="Footprint" value={value} onCommit={onCommit} disabled={disabled} list="sch-footprints" testid="sch-prop-footprint" />
      <datalist id="sch-footprints">
        {options.map((o) => (
          <option key={o} value={o} />
        ))}
      </datalist>
    </div>
  );
}

function Inspector(props: {
  view: ReturnType<typeof buildView>;
  conn: ReturnType<typeof connectivity> | null;
  selected: ItemView[];
  readOnly: boolean;
  doc: SExpr[];
  ctx: SheetContext;
  erc: CheckReport | { error: string } | 'busy' | null;
  dirty: boolean;
  onCommit(root: SExpr[], select?: string[]): void;
  onSelect(ids: string[], box?: SchBox): void;
  onFocus(p: Pt): void;
  onEnterSheet(v: ItemView): void;
}) {
  const { view, conn, selected, readOnly, doc, ctx, erc } = props;
  const one = selected.length === 1 ? selected[0]! : null;
  const netOfPoint = (p: Pt) => {
    const i = conn?.netAt.get(`${Math.round(p.x * 1000)},${Math.round(p.y * 1000)}`);
    return i === undefined ? undefined : conn!.nets[i];
  };
  const parts = view.items.filter((i) => i.kind === 'symbol' && !i.power).sort((a, b) => (a.ref ?? '').localeCompare(b.ref ?? '', undefined, { numeric: true }));
  const set = (f: (root: SExpr[]) => SExpr[]) => props.onCommit(f(doc));

  let body: ReactNode;
  if (one?.kind === 'symbol') {
    const pins = one.pins ?? [];
    body = (
      <section data-testid="sch-properties">
        {!one.power && one.footprint && (
          <div className="sch-look">
            <PartPicture footprint={one.footprint} value={one.value ?? ''} />
          </div>
        )}
        <h4>{one.power ? 'Power port' : 'Part'}</h4>
        <p className="sch-libid">{one.libId}</p>
        {one.power ? (
          <FieldInput label="Net" value={one.value ?? ''} onCommit={(v) => set((r) => setSymbolField(r, one.uuid, 'Value', v, ctx))} disabled={readOnly} testid="sch-prop-value" />
        ) : (
          <>
            <FieldInput label="Reference" value={one.ref ?? ''} onCommit={(v) => set((r) => setSymbolField(r, one.uuid, 'Reference', v, ctx))} disabled={readOnly} testid="sch-prop-ref" />
            <FieldInput label="Value" value={one.value ?? ''} onCommit={(v) => set((r) => setSymbolField(r, one.uuid, 'Value', v, ctx))} disabled={readOnly} testid="sch-prop-value" />
            <FootprintField value={one.footprint ?? ''} onCommit={(v) => set((r) => setSymbolField(r, one.uuid, 'Footprint', v, ctx))} disabled={readOnly} />
            {(one.units ?? 1) > 1 && (
              <label className="sch-field">
                <span>Unit</span>
                <select value={one.unit} onChange={(e) => set((r) => setSymbolUnit(r, one.uuid, Number(e.target.value), ctx))} disabled={readOnly}>
                  {Array.from({ length: one.units! }, (_, i) => (
                    <option key={i} value={i + 1}>
                      {String.fromCharCode(65 + i)} (unit {i + 1})
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="sch-flags">
              <label>
                <input type="checkbox" checked={!!one.dnp} onChange={(e) => set((r) => setSymbolFlag(r, one.uuid, 'dnp', e.target.checked))} disabled={readOnly} /> Do not fit
              </label>
              <label>
                <input type="checkbox" checked={one.inBom !== false} onChange={(e) => set((r) => setSymbolFlag(r, one.uuid, 'in_bom', e.target.checked))} disabled={readOnly} /> In parts list
              </label>
              <label>
                <input type="checkbox" checked={one.onBoard !== false} onChange={(e) => set((r) => setSymbolFlag(r, one.uuid, 'on_board', e.target.checked))} disabled={readOnly} /> On the board
              </label>
            </div>
            <details className="sch-more">
              <summary>Other fields</summary>
              {(one.fields ?? [])
                .filter((f) => !['Reference', 'Value', 'Footprint'].includes(f.name))
                .map((f) => (
                  <div key={f.name} className="sch-field-row">
                    <FieldInput label={f.name} value={f.value} onCommit={(v) => set((r) => setSymbolField(r, one.uuid, f.name, v, ctx))} disabled={readOnly} />
                    <label className="sch-show" title="Show on the sheet">
                      <input type="checkbox" checked={!f.hidden} onChange={(e) => set((r) => setFieldVisible(r, one.uuid, f.name, e.target.checked))} disabled={readOnly} />
                    </label>
                  </div>
                ))}
            </details>
            <h4>Pins</h4>
            <ul className="sch-pins" data-testid="sch-pins">
              {pins.map((p) => {
                const n = netOfPoint(p.at);
                const alone = conn?.danglingPins.some((q) => samePt(q, p.at));
                return (
                  <li key={`${p.number}-${p.at.x}-${p.at.y}`} className={alone ? 'open' : ''}>
                    <span className="num">{p.number}</span>
                    <span className="name">{p.name !== '~' ? p.name.replace(/[_^~]\{([^}]*)\}/g, '$1') : ''}</span>
                    <code>{alone ? 'not connected' : (n?.name ?? '—')}</code>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>
    );
  } else if (one && (one.kind === 'label' || one.kind === 'global_label' || one.kind === 'hierarchical_label' || one.kind === 'directive_label')) {
    const n = netOfPoint(one.at!);
    body = (
      <section data-testid="sch-properties">
        <h4>{one.kind === 'label' ? 'Net label' : one.kind === 'global_label' ? 'Global label' : 'Sheet pin label'}</h4>
        <FieldInput label="Net name" value={one.text ?? ''} onCommit={(v) => v.trim() && set((r) => setItemText(r, one.uuid, v.trim()))} disabled={readOnly} testid="sch-prop-label" />
        {one.kind !== 'label' && (
          <label className="sch-field">
            <span>Signal</span>
            <select value={one.shape} onChange={(e) => set((r) => setLabelShape(r, one.uuid, e.target.value))} disabled={readOnly}>
              {LABEL_SHAPES.map((s) => (
                <option key={s} value={s}>
                  {SHAPE_NAME[s]}
                </option>
              ))}
            </select>
          </label>
        )}
        {n && <NetSummary net={n} />}
      </section>
    );
  } else if (one && (one.kind === 'text' || one.kind === 'text_box')) {
    body = (
      <section data-testid="sch-properties">
        <h4>Text</h4>
        <FieldInput label="Words" value={one.text ?? ''} onCommit={(v) => set((r) => setItemText(r, one.uuid, v))} disabled={readOnly} multiline />
      </section>
    );
  } else if (one && (one.kind === 'wire' || one.kind === 'junction')) {
    const n = netOfPoint(one.kind === 'wire' ? one.a! : one.at!);
    body = <section data-testid="sch-properties">{n ? <NetSummary net={n} /> : <h4>{one.kind === 'wire' ? 'Wire' : 'Junction'}</h4>}</section>;
  } else if (one?.kind === 'sheet') {
    body = (
      <section data-testid="sch-properties">
        <h4>Sheet</h4>
        <p>
          <strong>{one.sheetName}</strong>
        </p>
        <p className="muted">{one.sheetFile}</p>
        <button type="button" className="btn small" onClick={() => props.onEnterSheet(one)}>
          Open this sheet
        </button>
      </section>
    );
  } else if (selected.length > 1) {
    const counts = new Map<string, number>();
    for (const s of selected) counts.set(KIND_NAME[s.kind] ?? s.kind, (counts.get(KIND_NAME[s.kind] ?? s.kind) ?? 0) + 1);
    body = (
      <section data-testid="sch-properties">
        <h4>{selected.length} selected</h4>
        <ul className="sch-counts">
          {[...counts].map(([k, n]) => (
            <li key={k}>
              {n} {k}
              {n === 1 ? '' : 's'}
            </li>
          ))}
        </ul>
        <p className="pcb-hint">Drag to move them together. R turns, X and Y flip, Del deletes, Ctrl+D duplicates.</p>
      </section>
    );
  } else if (one) {
    body = (
      <section>
        <h4>{KIND_NAME[one.kind] ?? one.kind}</h4>
      </section>
    );
  } else {
    const open = conn?.danglingPins.length ?? 0;
    body = (
      <section>
        <h4>Parts ({parts.length})</h4>
        {parts.length ? (
          <ul className="sch-parts" data-testid="sch-parts-list">
            {parts.map((p) => (
              <li key={p.uuid}>
                <button type="button" onClick={() => props.onSelect([p.uuid], p.box)}>
                  <PartPicture footprint={p.footprint ?? ''} value={p.value ?? ''} />
                  <strong>{p.ref}</strong>
                  <span>{p.value}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="pcb-empty">No parts yet. Drag one in from the Parts panel, or press A to search.</p>
        )}
        <h4>Connections</h4>
        <p className={`sch-live${open ? ' warn' : ''}`} data-testid="sch-open-pins">
          {open ? `${open} pin${open === 1 ? ' is' : 's are'} not connected yet (marked with a small circle).` : parts.length ? 'Every pin is connected or marked as unused.' : '—'}
        </p>
        {open > 0 && conn && (
          <button type="button" className="btn small" onClick={() => props.onFocus(conn.danglingPins[0]!)}>
            Show the first one
          </button>
        )}
      </section>
    );
  }

  return (
    <aside className="sch-inspector" aria-label="Properties">
      {body}
      {erc && <ErcList erc={erc} ctx={ctx} view={view} onFocus={props.onFocus} onSelect={props.onSelect} dirty={props.dirty} />}
    </aside>
  );
}

const KIND_NAME: Partial<Record<ItemView['kind'], string>> = { symbol: 'part', wire: 'wire', bus: 'bus', bus_entry: 'bus entry', junction: 'junction', no_connect: 'no-connect flag', label: 'label', global_label: 'global label', hierarchical_label: 'sheet pin label', text: 'text', polyline: 'line', rectangle: 'rectangle', sheet: 'sheet' };

function NetSummary({ net }: { net: { name: string; pins: Array<{ ref: string; number: string; name: string }> } }) {
  return (
    <div className="sch-net" data-testid="sch-net">
      <h4>Net</h4>
      <p>
        <code>{net.name}</code>
      </p>
      {net.pins.length ? (
        <ul className="sch-pins">
          {net.pins.map((p) => (
            <li key={`${p.ref}.${p.number}`}>
              <span className="num">{p.ref}</span>
              <span className="name">
                pin {p.number}
                {p.name && p.name !== '~' ? ` ${p.name.replace(/[_^~]\{([^}]*)\}/g, '$1')}` : ''}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="pcb-empty">No pins on this net yet.</p>
      )}
    </div>
  );
}

function ErcList({ erc, ctx, view, dirty, onFocus, onSelect }: { erc: CheckReport | { error: string } | 'busy'; ctx: SheetContext; view: ReturnType<typeof buildView>; dirty: boolean; onFocus(p: Pt): void; onSelect(ids: string[]): void }) {
  if (erc === 'busy') return <Busy text="Checking the schematic…" />;
  if (isError(erc)) return <Note kind="error">{erc.error}</Note>;
  const here = erc.violations.filter((v) => !v.sheet || v.sheet === ctx.path);
  const elsewhere = erc.violations.length - here.length;
  return (
    <section className="sch-erc" data-testid="sch-erc-results">
      <h4>
        Check: {erc.errors} error{erc.errors === 1 ? '' : 's'}, {erc.warnings} warning{erc.warnings === 1 ? '' : 's'}
      </h4>
      {dirty && <p className="pcb-hint">You have changed the schematic since: check again.</p>}
      {!erc.violations.length && <Note kind="ok">No problems found.</Note>}
      <ul>
        {here.map((v, i) => {
          const at = v.items.find((it) => it.x !== undefined);
          const id = v.items.map((it) => it.uuid).find((u) => u && view.byUuid.has(u));
          return (
            <li key={i} className={v.severity}>
              <button
                type="button"
                onClick={() => {
                  if (id) onSelect([id]);
                  if (at) onFocus({ x: at.x!, y: at.y! });
                }}
              >
                <strong>{v.description}</strong>
                {v.items[0]?.description && <small>{v.items[0].description}</small>}
              </button>
              <p>{v.explanation}</p>
            </li>
          );
        })}
      </ul>
      {elsewhere > 0 && <p className="pcb-hint">{elsewhere} more on other sheets.</p>}
    </section>
  );
}

