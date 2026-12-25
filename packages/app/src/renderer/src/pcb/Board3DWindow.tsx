/**
 * The 3D board in a window of its own, beside the layout: it follows the board as it is edited, before
 * it is saved. It floats over the PCB Designer (move it by its title, resize it by its corner, double-
 * click the title to fill the screen), and can be taken out into a real window, for a second screen.
 */
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { BoardData } from './boardModel';
import { AppWindow, Maximize, Minimize, PictureInPicture2, X } from '../ui/icons';
import { Busy, Note } from './ui';

const Board3D = lazy(() => import('./Board3D'));

interface Place {
  x: number;
  y: number;
  w: number;
  h: number;
}
const PLACE = 'tariro.pcb.window3d';
/** Wide enough for its own buttons. */
const LEAST = { w: 400, h: 240 };
/** Room to leave at the edges, so the title can always be reached. */
const EDGE = 8;

function within(p: Place): Place {
  const w = Math.min(Math.max(LEAST.w, p.w), window.innerWidth - 2 * EDGE);
  const h = Math.min(Math.max(LEAST.h, p.h), window.innerHeight - 2 * EDGE);
  return { w, h, x: Math.min(Math.max(EDGE, p.x), window.innerWidth - w - EDGE), y: Math.min(Math.max(EDGE, p.y), window.innerHeight - h - EDGE) };
}
function keptPlace(): Place {
  try {
    const p = JSON.parse(localStorage.getItem(PLACE) ?? '') as Place;
    if ([p.x, p.y, p.w, p.h].every(Number.isFinite)) return within(p);
  } catch {
    /* the first time */
  }
  // At the lower right of the drawing, clear of the zoom buttons, and of the details beside it where there is room.
  const w = Math.min(520, window.innerWidth * 0.42);
  const h = w * 0.72;
  return within({ w, h, x: window.innerWidth - w - (window.innerWidth > 1100 ? 324 : 16), y: window.innerHeight - h - 92 });
}

export interface Board3DWindowProps {
  /** The board's name. */
  name: string;
  data: BoardData | { error: string } | null;
  dark: boolean;
  /** The 3D view itself is on the screen: the floating window waits. */
  aside: boolean;
  onClose(): void;
}

export default function Board3DWindow({ name, data, dark, aside, onClose }: Board3DWindowProps) {
  const [place, setPlace] = useState(keptPlace);
  const [full, setFull] = useState(false);
  const [view, setView] = useState<'iso' | 'top' | 'bottom'>('iso');
  const [parts, setParts] = useState(true);
  const options = useMemo(() => ({ parts }), [parts]);
  /** The real window it was taken out into, and the element in it that holds the board. */
  const [out, setOut] = useState<{ win: Window; root: HTMLElement } | null>(null);
  const [blocked, setBlocked] = useState(false);
  const grab = useRef<{ kind: 'move' | 'size'; x: number; y: number; from: Place } | null>(null);

  useEffect(() => localStorage.setItem(PLACE, JSON.stringify(place)), [place]);
  useEffect(() => {
    const fit = () => setPlace(within);
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  const outRef = useRef(out);
  useLayoutEffect(() => {
    outRef.current = out;
  }, [out]);
  // Leaving the designer, or the page, takes the window with it.
  useEffect(() => {
    const shut = () => outRef.current?.win.close();
    window.addEventListener('pagehide', shut);
    return () => {
      window.removeEventListener('pagehide', shut);
      shut();
    };
  }, []);
  // The theme can be changed while it is out.
  useEffect(() => {
    if (!out) return;
    const copy = () => {
      for (const a of document.documentElement.attributes) out.win.document.documentElement.setAttribute(a.name, a.value);
    };
    copy();
    const mo = new MutationObserver(copy);
    mo.observe(document.documentElement, { attributes: true });
    return () => mo.disconnect();
  }, [out]);

  const takeOut = useCallback(() => {
    const win = window.open('', 'tariro-3d', `popup,width=${Math.round(Math.max(640, place.w))},height=${Math.round(Math.max(480, place.h))}`);
    if (!win) return setBlocked(true);
    setBlocked(false);
    const doc = win.document;
    doc.title = `${name}, 3D`;
    doc.head.replaceChildren();
    for (const el of document.querySelectorAll('style, link[rel="stylesheet"]')) {
      const c = doc.importNode(el, true) as HTMLStyleElement | HTMLLinkElement;
      // The window has no address of its own for a relative one to start from.
      if ('href' in c && c.href) c.href = (el as HTMLLinkElement).href;
      doc.head.append(c);
    }
    doc.body.className = document.body.className;
    const root = doc.createElement('div');
    root.className = 'pcb-win-out';
    doc.body.replaceChildren(root);
    // Closed by its own button: the board goes back into the page's window list, closed.
    win.addEventListener('pagehide', () => {
      if (outRef.current?.win === win) {
        setOut(null);
        onClose();
      }
    });
    setOut({ win, root });
  }, [name, place.w, place.h, onClose]);
  const bringBack = () => {
    const w = out?.win;
    outRef.current = null;
    setOut(null);
    w?.close();
  };

  const start = (kind: 'move' | 'size', e: React.PointerEvent) => {
    if (full || e.button !== 0 || (kind === 'move' && (e.target as HTMLElement).closest('button, label, input'))) return;
    grab.current = { kind, x: e.clientX, y: e.clientY, from: place };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const drag = (e: React.PointerEvent) => {
    const g = grab.current;
    if (!g) return;
    const [dx, dy] = [e.clientX - g.x, e.clientY - g.y];
    setPlace(within(g.kind === 'move' ? { ...g.from, x: g.from.x + dx, y: g.from.y + dy } : { ...g.from, w: g.from.w + dx, h: g.from.h + dy }));
  };
  const drop = () => {
    grab.current = null;
  };

  const head = (
    <header className="pcb-win-head" {...(out ? {} : { onPointerDown: (e: React.PointerEvent) => start('move', e), onPointerMove: drag, onPointerUp: drop, onPointerCancel: drop, onDoubleClick: (e: React.MouseEvent) => !(e.target as HTMLElement).closest('button, label') && setFull((f) => !f) })}>
      <strong>3D</strong>
      <div className="segmented small" role="group" aria-label="View">
        {(['iso', 'top', 'bottom'] as const).map((v) => (
          <button key={v} type="button" className={view === v ? 'on' : ''} aria-pressed={view === v} onClick={() => setView(v)}>
            {v === 'iso' ? 'Angled' : v === 'top' ? 'Top' : 'Bottom'}
          </button>
        ))}
      </div>
      <label className="pcb-check">
        <input type="checkbox" checked={parts} onChange={(e) => setParts(e.target.checked)} /> Parts
      </label>
      <span className="pcb-win-grow" />
      {out ? (
        <button type="button" className="btn ghost small icon-only" onClick={bringBack} aria-label="Put it back in the PCB Designer" title="Put it back in the PCB Designer" data-testid="pcb-win-back">
          <PictureInPicture2 className="icon sm" />
        </button>
      ) : (
        <>
          <button type="button" className="btn ghost small icon-only pcb-win-take" onClick={takeOut} aria-label="Open in its own window" data-tip="Open in its own window, for a second screen" data-testid="pcb-win-out">
            <AppWindow className="icon sm" />
          </button>
          <button type="button" className="btn ghost small icon-only pcb-win-full" onClick={() => setFull(!full)} aria-label={full ? 'Smaller' : 'Fill the screen'} data-tip={full ? 'Smaller' : 'Fill the screen'} data-testid="pcb-win-full">
            {full ? <Minimize className="icon sm" /> : <Maximize className="icon sm" />}
          </button>
          <button type="button" className="btn ghost small icon-only" onClick={onClose} aria-label="Close the 3D window" data-tip="Close" data-testid="pcb-win-close">
            <X className="icon sm" />
          </button>
        </>
      )}
    </header>
  );
  const body = (
    <div className="pcb-win-body">
      {blocked && !out && <Note kind="warn">The browser stopped the new window. Allow pop-ups for this site, then try again.</Note>}
      {data === null ? (
        <Busy text="Building the board…" />
      ) : 'error' in data ? (
        <Note kind="error">{data.error}</Note>
      ) : (
        <Suspense fallback={<Busy text="Loading the 3D view…" />}>
          <Board3D key={out ? 'out' : 'in'} data={data} view={view} dark={dark} options={options} pxPerMm={10} />
        </Suspense>
      )}
    </div>
  );
  if (out)
    return createPortal(
      <>
        {head}
        {body}
      </>,
      out.root,
    );
  if (aside) return null;
  return (
    <section className={`pcb-win${full ? ' full' : ''}`} role="dialog" aria-label="3D view of the board" style={full ? undefined : { left: place.x, top: place.y, width: place.w, height: place.h }} data-testid="pcb-window-3d">
      {head}
      {body}
      {!full && <span className="pcb-win-size" onPointerDown={(e) => start('size', e)} onPointerMove={drag} onPointerUp={drop} onPointerCancel={drop} aria-hidden="true" data-testid="pcb-win-size" />}
    </section>
  );
}
