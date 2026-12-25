/**
 * The Parts panel: one place to find any part, for the schematic and the board. The common parts by
 * kind, with real-looking pictures; a search that understands plain words ("temperature", "knob")
 * and goes on into the component libraries. Press a part and click where it goes, or drag it there.
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { matchScore, PART_GROUPS, PCB_CATALOGUE, pickerParts, pictureFootprint, searchWords, type KicadStatus, type LibraryEntry, type PartGroup } from '@tariro-studio/core';
import { ChevronDown, Search, X } from '../ui/icons';
import PartPicture from './PartPicture';
import { requestKey, type PartDrag, type PlaceRequest } from './placing';
import { Busy, isError, Note } from './ui';
import './parts.css';

/** One part in the list, whatever it came from. */
interface Item {
  key: string;
  request: PlaceRequest;
  name: string;
  note: string;
  footprint: string;
  value: string;
  /** Its picture and test id, for the common parts. */
  id?: string;
  /** Library entries: where it is from. */
  lib?: string;
}

const STORE = 'tariro.pcb.parts';
interface Kept {
  folded: string[];
  recent: Item[];
}
function kept(): Kept {
  try {
    const k = JSON.parse(localStorage.getItem(STORE) ?? '{}') as Partial<Kept>;
    return { folded: Array.isArray(k.folded) ? k.folded : [], recent: Array.isArray(k.recent) ? k.recent.filter((i) => i && i.key && i.request && i.name) : [] };
  } catch {
    return { folded: [], recent: [] };
  }
}

const fromLibrary = (e: LibraryEntry, kind: 'symbol' | 'footprint'): Item => {
  const footprint = kind === 'footprint' ? `${e.lib}:${e.name}` : pictureFootprint(e);
  const request: PlaceRequest = kind === 'footprint' ? { kind: 'footprint', lib: e.lib, name: e.name } : { kind: 'library', lib: e.lib, name: e.name };
  return { key: requestKey(request), request, name: e.name, note: e.description, footprint, value: kind === 'footprint' ? '' : e.name, lib: e.lib };
};

export default function PartsPanel(props: {
  status: KicadStatus | null;
  /** Where parts go now; null while no project is open. */
  place: 'schematic' | 'board' | null;
  /** The part being placed (requestKey). */
  placing: string | null;
  /** Bumped to put the cursor in the search box. */
  focus: number;
  onPlace(r: PlaceRequest): void;
  drag: PartDrag;
}) {
  const { status, place, placing } = props;
  const kind = place === 'board' ? 'footprint' : 'symbol';
  const hasLibs = kind === 'symbol' ? !!status?.libraries.symbols : !!status?.libraries.footprints;
  const [query, setQuery] = useState('');
  const [library, setLibrary] = useState('');
  const [browse, setBrowse] = useState(false);
  const [chosen, setChosen] = useState<Item | null>(null);
  const [{ folded, recent }, setKept] = useState(kept);
  useEffect(() => localStorage.setItem(STORE, JSON.stringify({ folded, recent })), [folded, recent]);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (props.focus) searchRef.current?.select();
  }, [props.focus]);

  // ── the common parts ──
  const common = useMemo(
    () =>
      pickerParts(!!status?.libraries.symbols).map((p) => {
        const request: PlaceRequest = p.starter
          ? { kind: 'starter', partId: p.starter }
          : { kind: 'library', lib: p.symbol!.slice(0, p.symbol!.indexOf(':')), name: p.symbol!.slice(p.symbol!.indexOf(':') + 1), footprint: p.footprint, value: p.value };
        return { group: p.group, words: `${p.note} ${p.words} ${p.group} ${p.value}`, item: { key: requestKey(request), request, name: p.name, note: p.note, footprint: p.footprint, value: p.value, id: p.id } satisfies Item };
      }),
    [status?.libraries.symbols],
  );
  const q = query.trim();
  const matches = useMemo(() => {
    const words = searchWords(q);
    if (!words.length) return [];
    return common
      .map((c) => ({ item: c.item, score: matchScore(words, c.item.name, c.words) }))
      .filter((c) => c.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((c) => c.item);
  }, [common, q]);

  // ── the libraries ──
  const searching = hasLibs && (q.length >= 2 || !!library || browse);
  const key = `${kind}|${library}|${q}`;
  const [found, setFound] = useState<{ key: string; kind: 'symbol' | 'footprint'; r: { libraries: string[]; entries: LibraryEntry[]; truncated: boolean } | { error: string } } | null>(null);
  useEffect(() => {
    if (!searching) return;
    let live = true;
    const t = setTimeout(() => void window.studio.pcb.libSearch(kind, library, q).then((r) => live && setFound({ key, kind, r })), 220);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [searching, kind, library, q, key]);
  const result = found && found.kind === kind ? found.r : null;
  const libraries = result && !isError(result) ? result.libraries : [];
  const libItems = searching && result && !isError(result) && (q || library) ? result.entries.slice(0, 120).map((e) => fromLibrary(e, kind)) : [];

  // ── choosing and placing ──
  const choose = (item: Item) => {
    setChosen(item);
    if (!place) return;
    setKept((k) => ({ ...k, recent: [item, ...k.recent.filter((r) => r.key !== item.key)].slice(0, 6) }));
    props.onPlace(item.request);
  };

  /** A tile that is pressed and pulled comes along under the pointer. */
  const [carried, setCarried] = useState<Item | null>(null);
  const carriedRef = useRef<HTMLDivElement>(null);
  const dragged = useRef(false);
  const letGo = useRef<(() => void) | null>(null);
  useEffect(() => () => letGo.current?.(), []);
  const latest = useRef(props.drag);
  useEffect(() => {
    latest.current = props.drag;
  });
  const press = (item: Item) => (e: ReactPointerEvent) => {
    dragged.current = false;
    if (e.button !== 0 || !place || !e.isPrimary) return;
    const from = { x: e.clientX, y: e.clientY, id: e.pointerId };
    let on = false;
    const show = (x: number, y: number) => {
      const over = latest.current.move(x, y);
      const el = carriedRef.current;
      if (el) {
        el.style.transform = `translate(${x}px, ${y}px)`;
        el.classList.toggle('over', over);
      }
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== from.id) return;
      if (!on) {
        if (Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < 6) return;
        on = dragged.current = true;
        setCarried(item);
        latest.current.start(item.request);
      }
      show(ev.clientX, ev.clientY);
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', drop);
      window.removeEventListener('keydown', esc, true);
      letGo.current = null;
      setCarried(null);
    };
    const drop = () => {
      stop();
      if (on) latest.current.cancel();
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== from.id) return;
      stop();
      if (!on) return;
      setKept((k) => ({ ...k, recent: [item, ...k.recent.filter((r) => r.key !== item.key)].slice(0, 6) }));
      latest.current.end(ev.clientX, ev.clientY);
    };
    const esc = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || !on) return;
      ev.preventDefault();
      ev.stopPropagation();
      drop();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', drop);
    window.addEventListener('keydown', esc, true);
    letGo.current = drop;
  };
  const handlers = (item: Item) => ({
    onPointerDown: press(item),
    // The press that ends a drag is not a choice.
    onClick: () => !dragged.current && choose(item),
    'aria-pressed': placing === item.key,
    className: placing === item.key ? 'on' : '',
  });

  const tile = (item: Item, testid?: string) => (
    <button key={item.key} type="button" title={item.note} data-testid={testid} {...handlers(item)}>
      <PartPicture footprint={item.footprint} value={item.value} {...(item.id ? { id: item.id } : {})} />
      <span>{item.name}</span>
    </button>
  );
  const row = (item: Item) => (
    <li key={item.key}>
      <button type="button" {...handlers(item)}>
        <PartPicture footprint={item.footprint} value={item.value} />
        <span>
          <strong>{item.name}</strong> <em>{item.lib}</em>
          {item.note && <small>{item.note}</small>}
        </span>
      </button>
    </li>
  );
  const fold = (name: string) => setKept((k) => ({ ...k, folded: k.folded.includes(name) ? k.folded.filter((x) => x !== name) : [...k.folded, name] }));
  const section = (name: string, items: Item[], idOf?: (i: Item) => string) => {
    const open = !folded.includes(name);
    return (
      <section key={name} className="pcb-shelf">
        <button type="button" className="pcb-shelf-head" aria-expanded={open} onClick={() => fold(name)}>
          <span>{name}</span>
          <small>{items.length}</small>
          <ChevronDown className="icon sm" aria-hidden="true" />
        </button>
        {open && <div className="pcb-tiles">{items.map((i) => tile(i, idOf?.(i)))}</div>}
      </section>
    );
  };
  const testid = (i: Item) => `pcb-part-${i.id}`;
  const usable = recent.filter((r) => (kind === 'symbol' ? r.request.kind !== 'footprint' : true) && (r.request.kind === 'starter' || !!status?.libraries.symbols));

  return (
    <div className="pcb-parts" data-testid="pcb-parts">
      <div className="pcb-parts-find">
        <label className="pcb-search">
          <Search className="icon sm" aria-hidden="true" />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setChosen(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                // Esc empties the search, then leaves it; it never closes the designer from here.
                e.preventDefault();
                e.stopPropagation();
                if (query) setQuery('');
                else e.currentTarget.blur();
              } else if (e.key === 'Enter') {
                const first = matches[0] ?? libItems[0];
                if (!first) return;
                e.currentTarget.blur();
                choose(first);
              }
            }}
            placeholder="Search parts"
            aria-label="Search parts"
            spellCheck={false}
            data-testid="pcb-part-search"
          />
          {query ? (
            <button type="button" onClick={() => (setQuery(''), searchRef.current?.focus())} aria-label="Clear the search">
              <X className="icon sm" />
            </button>
          ) : (
            place && <kbd title="Press A in the drawing to search here">A</kbd>
          )}
        </label>
        {(searching || browse) && (
          <div className="pcb-parts-lib">
            <select value={library} onChange={(e) => setLibrary(e.target.value)} aria-label="Library" data-testid="pcb-lib-select">
              <option value="">{kind === 'symbol' ? 'Every library' : 'Every footprint library'}</option>
              {(library && !libraries.includes(library) ? [library, ...libraries] : libraries).map((l) => (
                <option key={l} value={l}>
                  {l.replaceAll('_', ' ')}
                </option>
              ))}
            </select>
            {(browse || library) && !q && (
              <button type="button" className="btn ghost small" onClick={() => (setBrowse(false), setLibrary(''))}>
                Done
              </button>
            )}
          </div>
        )}
        {place === 'board' && <p className="pcb-parts-tip">Parts you put on the schematic arrive here already connected. A part placed here is on the board only.</p>}
      </div>

      <div className="pcb-parts-scroll">
        {q || library || browse ? (
          <>
            {matches.length > 0 && !library && <div className="pcb-tiles">{matches.map((i) => tile(i, testid(i)))}</div>}
            {hasLibs ? (
              <>
                {(q.length >= 2 || library) && <h4>From the libraries</h4>}
                {searching && found?.key !== key && !libItems.length && <Busy text="Searching the libraries (the first search takes a few seconds)…" />}
                {result && isError(result) && <p className="pcb-empty">{result.error}</p>}
                <ul className="pcb-libresults">{libItems.map(row)}</ul>
                {found?.key === key && !libItems.length && !matches.length && <p className="pcb-empty">{q ? `Nothing matches “${q}”. Try what it does, like “light” or “temperature”, or the number printed on it.` : 'Choose a library to see what is in it'}</p>}
                {result && !isError(result) && (result.truncated || result.entries.length > 120) && libItems.length > 0 && <p className="pcb-empty">There are more. Type more to narrow them down</p>}
              </>
            ) : (
              !matches.length && <p className="pcb-empty">Nothing matches “{q}”</p>
            )}
          </>
        ) : (
          <>
            {usable.length > 0 && section('Used lately', usable)}
            {PART_GROUPS.map((g: PartGroup) => {
              const items = common.filter((c) => c.group === g).map((c) => c.item);
              return items.length ? section(g, items, testid) : null;
            })}
            {hasLibs ? (
              <button type="button" className="btn small pcb-browse" onClick={() => setBrowse(true)} data-testid="pcb-parts-libraries">
                Browse the libraries
              </button>
            ) : (
              status && <Note kind="info">{status.online ? 'The component libraries are not set up on this server yet. The parts above work.' : 'The component libraries were not found on this computer. The parts above work without them.'}</Note>
            )}
          </>
        )}
      </div>

      {chosen && <Detail key={chosen.key} item={chosen} place={place} online={!!status?.online} onClose={() => setChosen(null)} />}
      {carried && (
        <div className="pcb-carried" ref={carriedRef} aria-hidden="true">
          <PartPicture footprint={carried.footprint} value={carried.value} {...(carried.id ? { id: carried.id } : {})} />
        </div>
      )}
    </div>
  );
}

/** What is known about the chosen part. */
function Detail({ item, place, online, onClose }: { item: Item; place: 'schematic' | 'board' | null; online: boolean; onClose(): void }) {
  const r = item.request;
  const starter = r.kind === 'starter' ? PCB_CATALOGUE.find((p) => p.id === r.partId) : undefined;
  const [drawing, setDrawing] = useState<{ svg: string } | { error: string } | null>(null);
  useEffect(() => {
    if (r.kind === 'starter') return;
    let live = true;
    void window.studio.pcb.libPreview(r.kind === 'footprint' ? 'footprint' : 'symbol', r.lib, r.name).then((d) => live && setDrawing(d));
    return () => {
      live = false;
    };
  }, [r]);
  const symbol = r.kind === 'starter' ? starter?.symbol : r.kind === 'library' ? `${r.lib}:${r.name}` : undefined;
  const footprint = r.kind === 'starter' ? starter?.footprint : r.kind === 'footprint' ? `${r.lib}:${r.name}` : r.footprint;
  return (
    <div className="pcb-parts-detail" data-testid="pcb-part-detail">
      <header>
        <PartPicture footprint={item.footprint} value={item.value} {...(item.id ? { id: item.id } : {})} />
        <div>
          <h4>{item.name}</h4>
          <p>{starter?.description ?? item.note}</p>
        </div>
        <button type="button" className="btn ghost small icon-only" onClick={onClose} aria-label="Close the details">
          <X className="icon sm" />
        </button>
      </header>
      {starter?.notes?.filter((n) => !starter.description.toLowerCase().includes(n.toLowerCase().slice(0, 12))).map((n) => <p key={n}>{n}</p>)}
      {drawing && !isError(drawing) && (
        <div className="pcb-libpreview">
          <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(drawing.svg)}`} alt={`${item.name}, ${r.kind === 'footprint' ? 'footprint' : 'symbol'}`} />
        </div>
      )}
      <dl>
        {r.kind !== 'footprint' && (
          <>
            <dt>Symbol</dt>
            <dd>{symbol ?? 'Drawn by Tariro'}</dd>
          </>
        )}
        <dt>Footprint</dt>
        <dd>{footprint ?? (r.kind === 'starter' ? 'Drawn by Tariro' : 'Choose one after placing it')}</dd>
      </dl>
      <p className="pcb-hint">{place ? `Click on the ${place} to place it, or drag it there` : online ? 'Open a project to place it' : 'Open or create a project to place it'}</p>
    </div>
  );
}
