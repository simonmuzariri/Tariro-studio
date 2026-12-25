/**
 * Looks at the files a manufacturer is sent: Gerber layers and drill files read back from the package
 * (or from any zip or files the person chooses) and laid over each other. Drawn from the files alone,
 * so it shows what will be made, not what the board editor meant.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { strFromU8, unzipSync } from 'fflate';
import { readDrill, readGerber, type GerberShape } from '@tariro-studio/core';
import { Maximize, Upload, X } from '../ui/icons';
import { Busy, Note } from './ui';

export interface GerberSource {
  name: string;
  bytes: Uint8Array;
}
/** A run of shapes with one polarity, ready to paint: areas, and strokes by width (mm). */
interface Run {
  dark: boolean;
  areas: Path2D[];
  strokes: Map<number, Path2D>;
}
interface Layer {
  file: string;
  name: string;
  colour: string;
  /** Where it lies: higher is painted later. */
  order: number;
  runs: Run[];
  count: number;
  problems: string[];
}
interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const KINDS: Array<[RegExp, (m: RegExpExecArray) => Pick<Layer, 'name' | 'colour' | 'order'>]> = [
  [/^Copper,L(\d+),(Top|Bot|Inr)/, (m) => (m[2] === 'Top' ? { name: 'Top copper', colour: '#d5564c', order: 50 } : m[2] === 'Bot' ? { name: 'Bottom copper', colour: '#4f8fd0', order: 10 } : { name: `Inner copper ${m[1]}`, colour: '#c9a13b', order: 30 - Number(m[1]) })],
  [/^Soldermask,(Top|Bot)/, (m) => (m[1] === 'Top' ? { name: 'Top mask openings', colour: '#b06fc0', order: 60 } : { name: 'Bottom mask openings', colour: '#3fa79a', order: 8 })],
  [/^Paste,(Top|Bot)/, (m) => (m[1] === 'Top' ? { name: 'Top paste', colour: '#a9a9b4', order: 65 } : { name: 'Bottom paste', colour: '#7f8794', order: 6 })],
  [/^Legend,(Top|Bot)/, (m) => (m[1] === 'Top' ? { name: 'Top printing', colour: '#efe9c8', order: 70 } : { name: 'Bottom printing', colour: '#c6b6e0', order: 4 })],
  [/^Profile/, () => ({ name: 'Board outline', colour: '#e4d23c', order: 80 })],
];
/** Mask and paste sit exactly on the pads and would hide them: they wait to be asked for. */
const HIDDEN = /mask|paste/;

/** Every Gerber and drill file in what was given; a zip in a zip is opened too. */
function textFiles(sources: GerberSource[], depth = 0): Array<{ file: string; text: string }> {
  return sources.flatMap(({ name, bytes }) => {
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) return depth > 2 ? [] : textFiles(Object.entries(unzipSync(bytes)).map(([n, b]) => ({ name: n, bytes: b })), depth + 1);
    const file = name.split('/').pop() ?? name;
    const text = /\.(csv|txt|svg|json|gbrjob|kicad_\w+|pdf|step|d356)$/i.test(file) ? '' : strFromU8(bytes);
    return /%FS|%MO(MM|IN)/.test(text) || /^\s*M48/m.test(text) ? [{ file, text }] : [];
  });
}

function runsOf(shapes: GerberShape[], grow: (x: number, y: number, r: number) => void): Run[] {
  const runs: Run[] = [];
  for (const { dark, shape } of shapes) {
    let run = runs[runs.length - 1];
    if (!run || run.dark !== dark) runs.push((run = { dark, areas: [], strokes: new Map() }));
    const stroke = (r: number) => {
      const w = Math.round(r * 2 * 1e4) / 1e4;
      let p = run.strokes.get(w);
      if (!p) run.strokes.set(w, (p = new Path2D()));
      return p;
    };
    if (shape.k === 'seg') {
      const p = stroke(shape.r);
      p.moveTo(shape.a.x, shape.a.y);
      // A line of no length is not always painted: a dot is given a hair of it.
      p.lineTo(shape.b.x + (shape.a.x === shape.b.x && shape.a.y === shape.b.y ? 1e-4 : 0), shape.b.y);
      grow(shape.a.x, shape.a.y, shape.r);
      grow(shape.b.x, shape.b.y, shape.r);
    } else if (shape.pts.length > 1) {
      const trace = (p: Path2D) => {
        shape.pts.forEach((q, i) => (i ? p.lineTo(q.x, q.y) : p.moveTo(q.x, q.y)));
        p.closePath();
      };
      const area = new Path2D();
      trace(area);
      run.areas.push(area);
      if (shape.r > 0) trace(stroke(shape.r));
      for (const q of shape.pts) grow(q.x, q.y, shape.r);
    }
  }
  return runs;
}

function read(sources: GerberSource[]): { layers: Layer[]; box: Box | null } {
  const box: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const grow = (x: number, y: number, r: number) => {
    box.x0 = Math.min(box.x0, x - r);
    box.y0 = Math.min(box.y0, y - r);
    box.x1 = Math.max(box.x1, x + r);
    box.y1 = Math.max(box.y1, y + r);
  };
  const layers = textFiles(sources).map(({ file, text }, i): Layer => {
    if (/^\s*M48/m.test(text)) {
      const d = readDrill(text);
      return { file, name: d.plated ? 'Plated holes' : 'Holes without plating', colour: d.plated ? '#7fd6e8' : '#f0f0f0', order: d.plated ? 90 : 91, runs: runsOf(d.hits.map((h) => ({ dark: true, shape: { k: 'seg', a: h.a, b: h.b, r: h.d / 2 } })), grow), count: d.hits.length, problems: [] };
    }
    const g = readGerber(text);
    let kind: Pick<Layer, 'name' | 'colour' | 'order'> = { name: file, colour: ['#6cc08b', '#d99a5b', '#8fa6e8', '#d98fb8'][i % 4]!, order: 20 };
    for (const [re, of] of KINDS) {
      const m = re.exec(g.fileFunction);
      if (m) kind = of(m);
    }
    return { file, ...kind, runs: runsOf(g.shapes, grow), count: g.shapes.length, problems: g.problems };
  });
  return { layers: layers.sort((a, b) => b.order - a.order), box: box.x0 <= box.x1 ? box : null };
}

export default function GerberViewer({ sources, title, onClose }: { /** Null while they are being fetched. */ sources: GerberSource[] | null; title: string; onClose(): void }) {
  const [opened, setOpened] = useState<{ name: string; sources: GerberSource[] } | null>(null);
  const shown = opened?.sources ?? sources;
  const { layers, box, error } = useMemo(() => {
    if (!shown) return { layers: [], box: null, error: null };
    try {
      return { ...read(shown), error: null };
    } catch (e) {
      return { layers: [], box: null, error: `These files could not be read: ${(e as Error).message}` };
    }
  }, [shown]);
  /** Layers switched away from how they start. */
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(new Set());
  const isOn = useCallback((l: Layer) => HIDDEN.test(l.name) === flipped.has(l.file), [flipped]);
  const [fromBelow, setFromBelow] = useState(false);
  const [cam, setCam] = useState<{ x: number; y: number; s: number } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scratch = useRef<HTMLCanvasElement | null>(null);
  const root = useRef<HTMLElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    root.current?.focus();
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setRoom({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  /** The whole board in the window; what is drawn until it is moved or zoomed. */
  const fitted = useMemo(() => {
    if (!box || !room.w) return null;
    const s = Math.min((room.w - 48) / Math.max(1, box.x1 - box.x0), (room.h - 48) / Math.max(1, box.y1 - box.y0));
    return { s, x: room.w / 2 - ((box.x0 + box.x1) / 2) * s, y: room.h / 2 - ((box.y0 + box.y1) / 2) * s };
  }, [box, room]);
  const view = cam ?? fitted;

  useEffect(() => {
    const c = canvas.current;
    if (!c || !view || !room.w) return;
    const frame = requestAnimationFrame(() => {
      const dpr = window.devicePixelRatio || 1;
      const [w, h] = [Math.round(room.w * dpr), Math.round(room.h * dpr)];
      const off = (scratch.current ??= document.createElement('canvas'));
      for (const k of [c, off]) if (k.width !== w || k.height !== h) [k.width, k.height] = [w, h];
      const ctx = c.getContext('2d');
      const o = off.getContext('2d');
      if (!ctx || !o) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const s = view.s * dpr;
      const painted = layers.filter(isOn).reverse();
      if (fromBelow) painted.reverse();
      for (const l of painted) {
        // Each layer on its own first: what it clears must not cut into the layers under it.
        o.setTransform(1, 0, 0, 1, 0, 0);
        o.globalCompositeOperation = 'source-over';
        o.clearRect(0, 0, w, h);
        o.setTransform(fromBelow ? -s : s, 0, 0, s, fromBelow ? w - view.x * dpr : view.x * dpr, view.y * dpr);
        o.lineCap = o.lineJoin = 'round';
        o.fillStyle = o.strokeStyle = l.colour;
        for (const r of l.runs) {
          o.globalCompositeOperation = r.dark ? 'source-over' : 'destination-out';
          for (const a of r.areas) o.fill(a);
          for (const [width, p] of r.strokes) {
            o.lineWidth = Math.max(width, 1 / s);
            o.stroke(p);
          }
        }
        ctx.globalAlpha = l.order >= 80 ? 1 : 0.78;
        ctx.drawImage(off, 0, 0);
      }
      ctx.globalAlpha = 1;
      c.dataset.ready = 'yes';
    });
    return () => cancelAnimationFrame(frame);
  }, [layers, isOn, view, room, fromBelow]);

  const zoom = useCallback(
    (at: { x: number; y: number }, by: number) =>
      setCam((c) => {
        const v = c ?? fitted;
        if (!v) return c;
        const s = Math.min(400, Math.max(0.5, v.s * by));
        const k = s / v.s;
        // Seen from below, the picture is mirrored across the window.
        const x = fromBelow ? room.w - at.x : at.x;
        return { s, x: x - (x - v.x) * k, y: at.y - (at.y - v.y) * k };
      }),
    [fitted, fromBelow, room.w],
  );
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoom({ x: e.clientX - r.left, y: e.clientY - r.top }, Math.exp(-e.deltaY * 0.0015));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoom]);
  /** The fingers (or the mouse) on the picture: one moves it, two zoom it. */
  const held = useRef(new Map<number, { x: number; y: number }>());
  const onMove = (e: React.PointerEvent) => {
    const was = held.current.get(e.pointerId);
    if (!was) return;
    const now = { x: e.clientX, y: e.clientY };
    const other = [...held.current].find(([id]) => id !== e.pointerId)?.[1];
    held.current.set(e.pointerId, now);
    if (other) {
      const r = wrap.current!.getBoundingClientRect();
      const far = (p: { x: number; y: number }) => Math.max(1, Math.hypot(p.x - other.x, p.y - other.y));
      return zoom({ x: (now.x + other.x) / 2 - r.left, y: (now.y + other.y) / 2 - r.top }, far(now) / far(was));
    }
    setCam((c) => {
      const v = c ?? fitted;
      return v && { ...v, x: v.x + (now.x - was.x) * (fromBelow ? -1 : 1), y: v.y + now.y - was.y };
    });
  };
  const letGo = (e: React.PointerEvent) => void held.current.delete(e.pointerId);

  const open = async (list: FileList | null) => {
    if (!list?.length) return;
    const files = await Promise.all([...list].map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })));
    setCam(null);
    setFlipped(new Set());
    setOpened({ name: files.length === 1 ? files[0]!.name : `${files.length} files`, sources: files });
  };
  const turn = (below: boolean) => {
    if (below !== fromBelow) setCam(null);
    setFromBelow(below);
  };
  const problems = layers.flatMap((l) => l.problems.map((p) => `${l.file}: ${p}`));
  return (
    <section
      ref={root}
      className="pcb-win full gbv"
      role="dialog"
      aria-label="Gerber viewer"
      tabIndex={-1}
      data-testid="pcb-gerber-viewer"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      <header className="pcb-win-head">
        <strong>Gerber viewer</strong>
        <span className="gbv-name">{opened?.name ?? title}</span>
        <span className="pcb-win-grow" />
        <div className="segmented small" role="group" aria-label="Seen from">
          {([false, true] as const).map((b) => (
            <button key={String(b)} type="button" className={fromBelow === b ? 'on' : ''} aria-pressed={fromBelow === b} onClick={() => turn(b)}>
              {b ? 'From below' : 'From above'}
            </button>
          ))}
        </div>
        <button type="button" className="btn ghost small icon-only" onClick={() => setCam(null)} aria-label="Fit the board" data-tip="Fit the board">
          <Maximize className="icon sm" />
        </button>
        <label className="btn small gbv-open" aria-label="Open files" data-tip="A zip, or Gerber and drill files, from any program">
          <Upload className="icon sm" aria-hidden="true" />
          <span>Open files</span>
          <input type="file" multiple accept=".zip,.gbr,.ger,.gtl,.gbl,.gts,.gbs,.gto,.gbo,.gtp,.gbp,.gko,.gm1,.g1,.g2,.drl,.xln" onChange={(e) => void open(e.target.files)} data-testid="pcb-gerber-open" />
        </label>
        <button type="button" className="btn ghost small icon-only" onClick={onClose} aria-label="Close the Gerber viewer" data-tip="Close" data-testid="pcb-gerber-close">
          <X className="icon sm" />
        </button>
      </header>
      <div className="gbv-work">
        <div
          className="gbv-canvas"
          ref={wrap}
          onPointerDown={(e) => {
            held.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={onMove}
          onPointerUp={letGo}
          onPointerCancel={letGo}
        >
          <canvas ref={canvas} data-testid="pcb-gerber-canvas" />
          {!shown && <Busy text="Opening the files…" />}
          {shown && !layers.length && <Note kind={error ? 'error' : 'info'}>{error ?? 'There are no Gerber or drill files here. Choose a zip or the files themselves with Open files.'}</Note>}
        </div>
        {layers.length > 0 && (
          <aside className="gbv-layers" aria-label="Layers">
            {box && (
              <p>
                {(box.x1 - box.x0).toFixed(1)} × {(box.y1 - box.y0).toFixed(1)} mm drawn
              </p>
            )}
            <ul>
              {layers.map((l) => (
                <li key={l.file}>
                  <label title={l.file}>
                    <input
                      type="checkbox"
                      checked={isOn(l)}
                      onChange={() =>
                        setFlipped((s) => {
                          const n = new Set(s);
                          if (!n.delete(l.file)) n.add(l.file);
                          return n;
                        })
                      }
                    />
                    <span className="brd-swatch" style={{ background: l.colour }} />
                    <span>{l.name}</span>
                    <small>{l.count || 'empty'}</small>
                  </label>
                </li>
              ))}
            </ul>
            {problems.length > 0 && <Note kind="warn">{problems.slice(0, 4).join(' ')}</Note>}
          </aside>
        )}
      </div>
    </section>
  );
}
