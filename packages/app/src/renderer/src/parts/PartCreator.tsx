/**
 * The Part Creator: make your own parts for the workbench. Build a model from simple shapes (or
 * import one), give it pins, attachment points and a behaviour in the simulator, keep it in your
 * library, and put it on the bench in any project.
 *
 * Two views in one window: the library (your parts, new from a template, import) and the editor.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import {
  BEHAVIOUR_NAMES,
  BEHAVIOUR_PINS,
  childGroups,
  dissolveGroup,
  groupPath,
  groupShapeIds,
  legPositions,
  makeGroup,
  MAX_GROUP_DEPTH,
  topGroupOf,
  compareVersions,
  libraryFile,
  measure,
  MATERIALS,
  MOUNT_KINDS,
  MOUNT_NAMES,
  newShape,
  nextVersion,
  PART_CATEGORIES,
  PART_CATEGORY_NAMES,
  PART_TEMPLATES,
  partFromTemplate,
  partProblems,
  PIN_ROLE_NAMES,
  PIN_ROLES,
  readPartsFile,
  SHAPE_KINDS,
  SHAPE_NAMES,
  slug,
  TEXTURES,
  type BehaviourModel,
  type CustomPart,
  type PartBehaviour,
  type PartCategory,
  type PartMount,
  type PartPin,
  type Shape,
  type ShapeKind,
} from '@tariro-studio/core';
import { Box, Copy, Download, Pencil, Plus, Redo2, Trash2, Undo2, Upload, X, Maximize, Move, RotateCw, Component, CircleDot } from '../ui/icons';
import type { ThemeName } from '../ui/theme';
import { PartScene, type GizmoMode, type PlaceSnap } from './partScene';
import { deletePart, listParts, onLibraryChange, savePart, type LibraryEntry } from './partLibrary';
import { exportModel, importImage, importModel, pickFile, type ExportFormat } from './modelIO';
import { ShareSection, SharedLibrary } from './SharedLibrary';

interface Props {
  theme: ThemeName;
  /** Open this part in the editor at once (a part on the bench, to change it). */
  initial?: CustomPart | undefined;
  /** Opened from the workbench: put the part on the bench. */
  onInsert?: ((part: CustomPart) => void) | undefined;
  /** The insert button's words ("Put on bench", or "Update on bench" when changing a part already there). */
  insertLabel?: string | undefined;
  onClose(): void;
}

type Tab = 'shape' | 'part' | 'pins' | 'behaviour';
type Placing = { what: 'pin' | 'mount'; id: string } | null;

const TEXTURE_NAMES: Record<(typeof TEXTURES)[number], string> = { none: 'None', grid: 'Grid', stripes: 'Stripes', dots: 'Dots', carbon: 'Carbon fibre', 'pcb-traces': 'Circuit traces', image: 'My image' };
const MATERIAL_NAMES: Record<(typeof MATERIALS)[number], string> = { plastic: 'Plastic', metal: 'Metal', rubber: 'Rubber', pcb: 'Circuit board', glass: 'Glass', wood: 'Wood' };
/** Colours a maker has on the shelf: filament, boards, metal. */
const SWATCHES = ['#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#3949ab', '#263238', '#eceff1', '#9e9e9e', '#1b5e20', '#795548', '#ffffff'];

const uniqueId = (taken: Iterable<string>, prefix: string) => {
  const set = new Set(taken);
  let n = 1;
  while (set.has(`${prefix}-${n}`)) n++;
  return `${prefix}-${n}`;
};
/**
 * A pin id not taken yet: "P1", "P2"… (or the name itself first, "VCC", then "VCC2"…, with `bare`).
 * Pin ids are what the learner reads on the bench, so they have no dashes.
 */
const pinId = (taken: Iterable<string>, base: string, bare = false): string => {
  const set = new Set(taken);
  if (bare && !set.has(base)) return base;
  let n = bare ? 2 : 1;
  while (set.has(`${base}${n}`)) n++;
  return `${base}${n}`;
};
const fmt = (n: number) => String(Math.round(n * 10) / 10);

async function saveFile(fileName: string, bytes: Uint8Array): Promise<string> {
  const r = await window.studio.media.save(fileName, bytes);
  return !r ? '' : 'error' in r ? r.error : `Saved ${r.path.split(/[\\/]/).pop()}.`;
}

export default function PartCreator({ theme, initial, onInsert, insertLabel = 'Put on bench', onClose }: Props) {
  const [view, setView] = useState<'library' | 'editor'>(initial ? 'editor' : 'library');
  const [part, setPart] = useState<CustomPart | null>(initial ?? null);
  /** The version in the library when the editor opened (to tell a new version from a fix). */
  const [savedVersion, setSavedVersion] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);

  const open = (p: CustomPart, inLibrary: boolean) => {
    setPart(p);
    setSavedVersion(inLibrary ? p.version : null);
    setView('editor');
    setNote(null);
  };
  useEffect(() => {
    if (!initial) return;
    void listParts().then((all) => setSavedVersion(all.find((e) => e.part.id === initial.id)?.part.version ?? null));
  }, [initial]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && !(e.target as HTMLElement | null)?.closest?.('input, select, textarea') && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && view === 'library' && onClose()}>
      <section className="modal pc" role="dialog" aria-modal="true" aria-label="Part Creator" data-testid="part-creator">
        {view === 'library' || !part ? (
          <Library onOpen={open} onInsert={onInsert} onClose={onClose} note={note} setNote={setNote} />
        ) : (
          <Editor
            key={part.id}
            theme={theme}
            initial={part}
            savedVersion={savedVersion}
            onSaved={(p) => setSavedVersion(p.version)}
            onBack={() => setView('library')}
            onInsert={onInsert}
            insertLabel={insertLabel}
            onClose={onClose}
          />
        )}
      </section>
    </div>
  );
}

// ───────────────────────────── the library

function Library({ onOpen, onInsert, onClose, note, setNote }: { onOpen(p: CustomPart, inLibrary: boolean): void; onInsert: Props['onInsert']; onClose(): void; note: { text: string; bad?: boolean } | null; setNote(n: { text: string; bad?: boolean } | null): void }) {
  const [entries, setEntries] = useState<LibraryEntry[] | null>(null);
  const [template, setTemplate] = useState('sensor-housing');
  /** Your own parts, or the shared library (a server your school or club runs). */
  const [where, setWhere] = useState<'mine' | 'shared'>('mine');
  const load = useCallback(() => void listParts().then(setEntries).catch((e: unknown) => setNote({ text: e instanceof Error ? e.message : String(e), bad: true })), [setNote]);
  useEffect(() => {
    load();
    return onLibraryChange(load);
  }, [load]);

  const importParts = async () => {
    const f = await pickFile('.tpart,.json');
    if (!f) return;
    const { parts, problems } = readPartsFile(new TextDecoder().decode(f.bytes));
    let added = 0;
    for (const p of parts) {
      try {
        await savePart(p);
        added++;
      } catch (e) {
        problems.push(`${p.name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    setNote({ text: [added ? `Added ${added} part${added > 1 ? 's' : ''} to your library.` : '', ...problems].filter(Boolean).join(' '), bad: !added });
  };
  const exportAll = async () => {
    if (!entries?.length) return;
    const msg = await saveFile('my-parts.tpart', new TextEncoder().encode(libraryFile(entries.map((e) => e.part))));
    if (msg) setNote({ text: msg });
  };

  return (
    <>
      <header className="pc-head">
        <Component className="icon" aria-hidden="true" />
        <div className="segmented small pc-where" role="tablist" aria-label="Parts">
          <button type="button" role="tab" aria-selected={where === 'mine'} className={where === 'mine' ? 'on' : ''} onClick={() => setWhere('mine')} data-testid="pc-where-mine">
            My parts
          </button>
          <button type="button" role="tab" aria-selected={where === 'shared'} className={where === 'shared' ? 'on' : ''} onClick={() => setWhere('shared')} data-testid="pc-where-shared">
            Shared library
          </button>
        </div>
        <span className="pc-head-gap" />
        {where === 'mine' && (
        <>
        <button type="button" className="btn ghost small" onClick={() => void importParts()} data-tip="Add parts from a .tpart file" data-testid="pc-import-part">
          <Upload className="icon sm" aria-hidden="true" />
          Import
        </button>
        <button type="button" className="btn ghost small" onClick={() => void exportAll()} disabled={!entries?.length} data-tip="Save every part in your library to one .tpart file" data-testid="pc-export-library">
          <Download className="icon sm" aria-hidden="true" />
          Export all
        </button>
        </>
        )}
        <button type="button" className="btn ghost icon-only small" onClick={onClose} aria-label="Close the Part Creator" data-testid="pc-close">
          <X className="icon" />
        </button>
      </header>
      {where === 'shared' ? (
        <div className="pc-library pc-shared">
          <SharedLibrary />
        </div>
      ) : (
      <div className="pc-library">
        <section className="pc-new" aria-label="New part">
          <h3>New part</h3>
          <p>Start from a part like the one you want to make, then change it.</p>
          <div className="pc-templates" role="radiogroup" aria-label="Start from">
            {Object.entries(PART_TEMPLATES).map(([key, t]) => (
              <button key={key} type="button" role="radio" aria-checked={template === key} className={`pc-template${template === key ? ' on' : ''}`} onClick={() => setTemplate(key)} data-testid={`pc-template-${key}`}>
                <b>{t.name}</b>
                <small>{templateSummary(t.make())}</small>
              </button>
            ))}
          </div>
          <button type="button" className="btn primary" onClick={() => onOpen(partFromTemplate(template), false)} data-testid="pc-new">
            <Plus className="icon sm" aria-hidden="true" />
            Make this part
          </button>
        </section>
        <section className="pc-mine" aria-label="Your parts">
          <h3>
            Your library <span className="pc-count">{entries?.length ?? ''}</span>
          </h3>
          {note && (
            <p className={`pc-note${note.bad ? ' bad' : ''}`} role="status" data-testid="pc-note">
              {note.text}
            </p>
          )}
          {entries === null ? (
            <p className="pc-muted">Opening your library…</p>
          ) : !entries.length ? (
            <p className="pc-muted">Parts you save appear here, ready for any project.</p>
          ) : (
            <ul className="pc-list">
              {entries.map(({ part: p, history }) => (
                <li key={p.id} className="pc-item" data-testid="pc-library-item">
                  <div className="pc-item-text">
                    <b>{p.name}</b>
                    <small>
                      {PART_CATEGORY_NAMES[p.category]} · v{p.version}
                      {history.length ? ` · ${history.length} earlier` : ''} · {p.pins.length} pin{p.pins.length === 1 ? '' : 's'}
                    </small>
                  </div>
                  <div className="pc-item-actions">
                    {onInsert && (
                      <button type="button" className="btn small primary" onClick={() => onInsert(p)} data-testid="pc-library-insert">
                        Put on bench
                      </button>
                    )}
                    <button type="button" className="btn small" onClick={() => onOpen(p, true)} data-testid="pc-library-edit">
                      <Pencil className="icon sm" aria-hidden="true" />
                      Edit
                    </button>
                    <button
                      type="button"
                      className="btn small ghost icon-only"
                      aria-label={`Delete ${p.name}`}
                      data-tip="Delete from your library (projects that use it keep their copy)"
                      onClick={() => {
                        if (window.confirm(`Delete "${p.name}" from your library? Projects that use it keep their own copy.`)) void deletePart(p.id);
                      }}
                      data-testid="pc-library-delete"
                    >
                      <Trash2 className="icon sm" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      )}
    </>
  );
}

/** What a template comes with, in a few words ("3 pins, digital sensor"). */
function templateSummary(t: Pick<CustomPart, 'pins' | 'behaviour' | 'shapes'>): string {
  if (t.behaviour.model === 'none') return t.pins.length ? `${t.pins.length} pins` : `${t.shapes.length} shapes, no electronics`;
  const short: Partial<Record<BehaviourModel, string>> = { switch: 'switch', 'digital-sensor': 'digital sensor', 'analog-sensor': 'analog sensor', light: 'light', sound: 'buzzer', motor: 'DC motor', servo: 'servo' };
  const what = short[t.behaviour.model] ?? BEHAVIOUR_NAMES[t.behaviour.model].toLowerCase();
  return `${t.pins.length} pins, ${what}`;
}

// ───────────────────────────── the editor

function Editor({ theme, initial, savedVersion, onSaved, onBack, onInsert, insertLabel, onClose }: { theme: ThemeName; initial: CustomPart; savedVersion: string | null; onSaved(p: CustomPart): void; onBack(): void; onInsert: Props['onInsert']; insertLabel: string; onClose(): void }) {
  const [part, setPartState] = useState(initial);
  const past = useRef<CustomPart[]>([]);
  const future = useRef<CustomPart[]>([]);
  const [selected, setSelected] = useState<string[]>([initial.shapes[0]!.id]);
  const [tab, setTab] = useState<Tab>('shape');
  const [mode, setMode] = useState<GizmoMode>('translate');
  const [placing, setPlacing] = useState<Placing>(null);
  /** Where a placed pin lands: on a 2.54 mm grid to begin with, as on a real header. */
  const [snap, setSnap] = useState<PlaceSnap>('grid');
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Phones: the model or the panels, one at a time. */
  const [pane, setPane] = useState<'model' | 'shapes' | 'details'>('model');
  /** The size follows the model until the learner types their own. */
  const [autoSize, setAutoSize] = useState(() => measure(initial).every((v, i) => Math.abs(v - initial.dimensions[i]!) < 0.2));
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<PartScene | null>(null);
  const live = useRef({ part, selected, placing });
  live.current = { part, selected, placing };

  /** Change the part (one undo step). */
  const change = useCallback(
    (next: CustomPart | ((p: CustomPart) => CustomPart)) => {
      const before = live.current.part;
      let p = typeof next === 'function' ? next(before) : next;
      if (autoSize) p = { ...p, dimensions: measure(p) };
      p = { ...p, updatedAt: new Date().toISOString() };
      past.current = [...past.current.slice(-49), before];
      future.current = [];
      setPartState(p);
      setDirty(true);
    },
    [autoSize],
  );
  const undo = () => {
    const prev = past.current.pop();
    if (!prev) return;
    future.current.push(part);
    setPartState(prev);
    setSelected((s) => s.filter((id) => prev.shapes.some((x) => x.id === id)));
  };
  const redo = () => {
    const next = future.current.pop();
    if (!next) return;
    past.current.push(part);
    setPartState(next);
  };

  // The 3D view.
  useEffect(() => {
    if (!host.current) return;
    let s: PartScene;
    try {
      s = new PartScene(
        host.current,
        {
          pick: (id, add) => {
            if (!id) return setSelected([]);
            const p = live.current.part;
            // A shape in a group picks its outermost group, every shape in it.
            const top = topGroupOf(p, id);
            const ids = top ? groupShapeIds(p, top) : [id];
            setSelected((cur) => (add ? [...new Set([...cur, ...ids])] : ids));
            setTab('shape');
          },
          transformed: (changes) => change((p) => ({ ...p, shapes: p.shapes.map((sh) => { const c = changes.find((x) => x.id === sh.id); return c ? { ...sh, position: c.position, rotation: c.rotation, scale: c.scale } : sh; }) })),
          placed: (at, normal) => {
            const pl = live.current.placing;
            if (!pl) return;
            change((p) => (pl.what === 'pin' ? { ...p, pins: p.pins.map((x) => (x.id === pl.id ? { ...x, position: at } : x)) } : { ...p, mounts: p.mounts.map((x) => (x.id === pl.id ? { ...x, position: at, normal } : x)) }));
            setPlacing(null);
          },
        },
        theme === 'dark' ? 'dark' : 'light',
      );
    } catch (e) {
      queueMicrotask(() => setNote({ text: `The 3D view could not start on this device (${e instanceof Error ? e.message : String(e)}). You can still edit the part's numbers.`, bad: true }));
      return;
    }
    scene.current = s;
    s.setPart(live.current.part, true);
    (window as unknown as { __tariroPartCreator?: unknown }).__tariroPartCreator = { part: () => live.current.part, selected: () => live.current.selected };
    return () => {
      s.dispose();
      scene.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => scene.current?.setPart(part), [part]);
  useEffect(() => scene.current?.setSelection(selected), [selected, part]);
  useEffect(() => scene.current?.setMode(mode), [mode]);
  useEffect(() => scene.current?.setPlacing(!!placing), [placing]);
  useEffect(() => scene.current?.setSnap(snap), [snap]);
  useEffect(() => scene.current?.setTheme(theme === 'dark' ? 'dark' : 'light'), [theme]);

  // Keyboard: undo, redo, duplicate, delete (not while typing in a field).
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.('input, select, textarea')) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      } else if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        duplicate();
      } else if (e.key === 'Delete' || e.key === 'Backspace') deleteSelected();
      else if (e.key === 'g' && !mod) setMode('translate');
      else if (e.key === 'r' && !mod) setMode('rotate');
      else if (e.key === 's' && !mod) setMode('scale');
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  const shapes = part.shapes.filter((s) => selected.includes(s.id));
  const one = shapes.length === 1 ? shapes[0]! : undefined;
  const problems = useMemo(() => partProblems(part), [part]);
  const errors = problems.filter((p) => p.severity === 'error');

  // ── shapes
  const addShape = (kind: ShapeKind) => {
    const id = uniqueId(part.shapes.map((s) => s.id), 'shape');
    const s = newShape(kind, id);
    // Beside the part, not inside it.
    const [w] = measure(part);
    s.position = [Math.round((w / 2 + s.size[0] / 2 + 5) * 2) / 2, s.size[1] / 2, 0];
    change((p) => ({ ...p, shapes: [...p.shapes, s] }));
    setSelected([id]);
    setTab('shape');
    setPane('model');
  };
  const patchShapes = (patch: (s: Shape) => Partial<Shape>) => change((p) => ({ ...p, shapes: p.shapes.map((s) => (selected.includes(s.id) ? { ...s, ...patch(s) } : s)) }));
  const duplicate = () => {
    if (!selected.length || part.shapes.length + selected.length > 200) return;
    const taken = part.shapes.map((s) => s.id);
    const chosen = new Set(selected);
    // Groups wholly chosen are copied too (nested ones inside them as well), with new ids.
    const groupIds = (part.groups ?? []).map((g) => g.id);
    const copiedGroups = new Map<string, string>();
    for (const g of part.groups ?? []) {
      const inside = groupShapeIds(part, g.id);
      if (inside.length && inside.every((x) => chosen.has(x))) {
        const id = uniqueId([...groupIds, ...copiedGroups.values()], 'group');
        copiedGroups.set(g.id, id);
      }
    }
    const copies = shapes.map((s) => {
      const id = uniqueId(taken, 'shape');
      taken.push(id);
      const group = s.group ? (copiedGroups.get(s.group) ?? s.group) : undefined;
      return { ...s, id, name: `${s.name} copy`.slice(0, 60), position: [s.position[0] + 10, s.position[1], s.position[2] + 10] as [number, number, number], ...(group ? { group } : {}) };
    });
    change((p) => ({
      ...p,
      shapes: [...p.shapes, ...copies],
      groups: [
        ...(p.groups ?? []),
        ...[...copiedGroups].map(([from, id]) => {
          const g = p.groups!.find((x) => x.id === from)!;
          const parent = g.parent ? (copiedGroups.get(g.parent) ?? g.parent) : undefined;
          return { id, name: `${g.name} copy`.slice(0, 60), ...(parent ? { parent } : {}) };
        }),
      ],
    }));
    setSelected(copies.map((c) => c.id));
  };
  const deleteSelected = () => {
    if (!selected.length) return;
    if (selected.length >= part.shapes.length) return setNote({ text: 'A part needs at least one shape: add another before deleting this one.', bad: true });
    change((p) => {
      const left = p.shapes.filter((s) => !selected.includes(s.id));
      const b = p.behaviour;
      const behaviour = 'shape' in b && b.shape && selected.includes(b.shape) ? (({ shape: _gone, ...rest }) => rest)(b) as PartBehaviour : b;
      // A group left with no shapes in it (in it or in its own groups) goes.
      const groups = (p.groups ?? []).filter((g) => groupShapeIds({ ...p, shapes: left }, g.id).length > 0);
      return { ...p, shapes: left, behaviour, groups };
    });
    setSelected([]);
  };
  /** What the selection is made of: whole outermost groups, and shapes on their own. */
  const units = new Set(selected.map((id) => topGroupOf(part, id) ?? id));
  /** A group the selection is exactly (the outermost such): what Ungroup takes apart. */
  const exactGroup = (part.groups ?? [])
    .filter((g) => {
      const inside = groupShapeIds(part, g.id);
      return inside.length === selected.length && inside.every((x) => selected.includes(x));
    })
    .sort((a, b) => groupPath(part, a.id).length - groupPath(part, b.id).length)[0];
  const group = () => {
    if (units.size < 2) return;
    const id = uniqueId((part.groups ?? []).map((g) => g.id), 'group');
    change((p) => {
      const next = makeGroup(p, selected, id, `Group ${(p.groups?.length ?? 0) + 1}`);
      if (next.groups && groupPath(next, id).length > MAX_GROUP_DEPTH) {
        setNote({ text: `Groups can be nested ${MAX_GROUP_DEPTH} deep at most.`, bad: true });
        return p;
      }
      return next;
    });
  };
  const ungroup = () => {
    if (exactGroup) change((p) => dissolveGroup(p, exactGroup.id));
  };

  const importMesh = async () => {
    const f = await pickFile('.glb,.gltf,.obj');
    if (!f) return;
    setBusy(true);
    try {
      const assetId = uniqueId((part.assets ?? []).map((a) => a.id), 'model');
      const { asset, size } = await importModel(f, assetId);
      if ((part.assets?.length ?? 0) >= 8) throw new Error('A part can carry 8 imported files at most.');
      const id = uniqueId(part.shapes.map((s) => s.id), 'shape');
      const s: Shape = { ...newShape('mesh', id, { size, colour: '#ffffff' }), name: f.name.replace(/\.[^.]+$/, '').slice(0, 60), asset: assetId };
      // Beside the part, standing on the table (as a shape that is added).
      const [w] = measure(part);
      s.position = [Math.round((w / 2 + size[0] / 2 + 5) * 2) / 2, size[1] / 2, 0];
      change((p) => ({ ...p, assets: [...(p.assets ?? []), asset], shapes: [...p.shapes, s] }));
      setSelected([id]);
      setNote({ text: `${f.name} is in the part, ${fmt(size[0])} × ${fmt(size[1])} × ${fmt(size[2])} mm. Change its size on the Shape tab if it came in at the wrong scale.` });
      requestAnimationFrame(() => scene.current?.frameAll());
    } catch (e) {
      setNote({ text: e instanceof Error ? e.message : String(e), bad: true });
    } finally {
      setBusy(false);
    }
  };
  const importTexture = async () => {
    const f = await pickFile('.png,.jpg,.jpeg');
    if (!f || !one) return;
    try {
      const assetId = uniqueId((part.assets ?? []).map((a) => a.id), 'image');
      const asset = await importImage(f, assetId);
      change((p) => ({ ...p, assets: [...(p.assets ?? []), asset], shapes: p.shapes.map((s) => (s.id === one.id ? { ...s, texture: 'image' as const, textureAsset: assetId } : s)) }));
    } catch (e) {
      setNote({ text: e instanceof Error ? e.message : String(e), bad: true });
    }
  };

  // ── saving, exporting, inserting
  const save = async (asNew: boolean): Promise<CustomPart | undefined> => {
    if (errors.length) {
      setNote({ text: errors[0]!.message, bad: true });
      return undefined;
    }
    const p = asNew ? nextVersion(part) : part;
    try {
      await savePart(p);
      setPartState(p);
      setDirty(false);
      onSaved(p);
      setNote({ text: asNew ? `Saved as version ${p.version}. The earlier version is kept in your library's history.` : `Saved "${p.name}" (version ${p.version}) in your library.` });
      return p;
    } catch (e) {
      setNote({ text: e instanceof Error ? e.message : String(e), bad: true });
      return undefined;
    }
  };
  const exportAs = async (format: ExportFormat | 'tpart') => {
    setBusy(true);
    try {
      const out = format === 'tpart' ? { fileName: `${slug(part.name)}-${part.version}.tpart`, bytes: new TextEncoder().encode(JSON.stringify(part, null, 1)) } : await exportModel(part, format);
      const msg = await saveFile(out.fileName, out.bytes);
      if (msg) setNote({ text: msg, bad: !msg.startsWith('Saved') });
    } catch (e) {
      setNote({ text: `The part could not be exported (${e instanceof Error ? e.message : String(e)}).`, bad: true });
    } finally {
      setBusy(false);
    }
  };
  const insert = async () => {
    // What goes on the bench is what is in the library, so the project and the library agree.
    const p = dirty || savedVersion === null ? await save(false) : part;
    if (p) onInsert?.(p);
  };
  const leave = (then: () => void) => {
    if (dirty && !window.confirm('Leave without saving your changes to this part?')) return;
    then();
  };
  /** This version is the one in the library. */
  const saved = savedVersion !== null && compareVersions(part.version, savedVersion) === 0;

  return (
    <>
      <header className="pc-head">
        <button type="button" className="btn ghost small" onClick={() => leave(onBack)} data-tip="Back to your library" data-testid="pc-back">
          My parts
        </button>
        <span className="pc-crumb" aria-hidden="true">
          /
        </span>
        <input className="pc-name" value={part.name} maxLength={60} onChange={(e) => change({ ...part, name: e.target.value || 'Part' })} aria-label="Part name" data-testid="pc-name" />
        <span className="pc-version" data-testid="pc-version">
          v{part.version}
        </span>
        <span className="pc-head-gap" />
        <button type="button" className="btn ghost icon-only small" onClick={undo} disabled={!past.current.length} aria-label="Undo" data-keys="Ctrl+Z" data-tip="Undo">
          <Undo2 className="icon sm" />
        </button>
        <button type="button" className="btn ghost icon-only small" onClick={redo} disabled={!future.current.length} aria-label="Redo" data-keys="Ctrl+Y" data-tip="Redo">
          <Redo2 className="icon sm" />
        </button>
        <label className="pc-export picker narrow" data-tip="Export the part, or its 3D model for other programs and 3D printing">
          <Download className="icon sm" aria-hidden="true" />
          <span className="sr-only">Export</span>
          <select
            value=""
            onChange={(e) => {
              const v = e.target.value as ExportFormat | 'tpart';
              e.target.value = '';
              if (v) void exportAs(v);
            }}
            disabled={busy}
            data-testid="pc-export"
          >
            <option value="">Export</option>
            <option value="tpart">Part file (.tpart)</option>
            <option value="glb">3D model (.glb)</option>
            <option value="gltf">3D model (.gltf)</option>
            <option value="obj">3D model (.obj)</option>
          </select>
        </label>
        <button
          type="button"
          className="btn small"
          onClick={() => void save(savedVersion !== null)}
          disabled={busy || (saved && !dirty)}
          data-tip={saved && !dirty ? 'In your library, no changes since' : savedVersion !== null ? 'Save your changes as the next version (the one before stays in the history)' : 'Keep this part in your library'}
          data-testid="pc-save"
        >
          {saved && !dirty ? 'Saved' : savedVersion !== null ? 'Save new version' : 'Save'}
        </button>
        {onInsert && (
          <button type="button" className="btn small primary" onClick={() => void insert()} disabled={busy || errors.length > 0} data-tip={errors[0]?.message ?? 'Save the part and put it on the workbench'} data-testid="pc-insert">
            {insertLabel}
          </button>
        )}
        <button type="button" className="btn ghost icon-only small" onClick={() => leave(onClose)} aria-label="Close the Part Creator" data-testid="pc-close">
          <X className="icon" />
        </button>
      </header>
      <div className="pc-phone-switch" role="tablist" aria-label="Show">
        {(['shapes', 'model', 'details'] as const).map((p) => (
          <button key={p} type="button" role="tab" aria-selected={pane === p} className={pane === p ? 'on' : ''} onClick={() => setPane(p)} data-testid={`pc-pane-${p}`}>
            {p === 'shapes' ? 'Shapes' : p === 'model' ? 'Model' : 'Details'}
          </button>
        ))}
      </div>
      <div className="pc-body" data-pane={pane}>
        <aside className="pc-left" aria-label="Shapes">
          <h3>Add</h3>
          <div className="pc-add">
            {SHAPE_KINDS.filter((k) => k !== 'mesh').map((k) => (
              <button key={k} type="button" className="pc-add-btn" onClick={() => addShape(k)} data-testid={`pc-add-${k}`}>
                <ShapeIcon kind={k} />
                {SHAPE_NAMES[k]}
              </button>
            ))}
          </div>
          <button type="button" className="btn small pc-import" onClick={() => void importMesh()} disabled={busy} data-tip="Bring in a model made in another program (GLB, glTF or OBJ)" data-testid="pc-import-model">
            <Upload className="icon sm" aria-hidden="true" />
            Import a model
          </button>
          <h3>
            Shapes <span className="pc-count">{part.shapes.length}</span>
          </h3>
          <div className="pc-shape-tools">
            <button type="button" className="btn small ghost" onClick={duplicate} disabled={!selected.length} data-keys="Ctrl+D" data-tip="Duplicate" data-testid="pc-duplicate">
              <Copy className="icon sm" aria-hidden="true" />
              Copy
            </button>
            <button type="button" className="btn small ghost" onClick={group} disabled={units.size < 2} data-tip="Select two or more shapes or groups (Shift-click), then group them to move them as one. Groups can go inside groups." data-testid="pc-group">
              Group
            </button>
            <button type="button" className="btn small ghost" onClick={ungroup} disabled={!exactGroup} data-tip={exactGroup ? `Take ${exactGroup.name} apart (one level)` : 'Select a group to take it apart'} data-testid="pc-ungroup">
              Ungroup
            </button>
            <button type="button" className="btn small ghost" onClick={deleteSelected} disabled={!selected.length} data-keys="Del" data-tip="Delete" aria-label="Delete the selected shapes" data-testid="pc-delete">
              <Trash2 className="icon sm" />
            </button>
          </div>
          <ShapeList part={part} selected={selected} onSelect={(ids, add) => setSelected((cur) => (add ? [...new Set([...cur, ...ids])] : ids))} />
        </aside>
        <div className="pc-view-wrap">
          <div className="pc-view" ref={host} />
          <div className="pc-view-tools" role="toolbar" aria-label="Gizmo">
            {(
              [
                ['translate', Move, 'Move', 'G'],
                ['rotate', RotateCw, 'Turn', 'R'],
                ['scale', Maximize, 'Size', 'S'],
              ] as const
            ).map(([m, Icon, label, k]) => (
              <button key={m} type="button" className={`pc-tool${mode === m ? ' on' : ''}`} aria-pressed={mode === m} onClick={() => setMode(m)} data-keys={k} data-tip={`${label} the selected shapes with the handles`} data-testid={`pc-mode-${m}`}>
                <Icon className="icon sm" aria-hidden="true" />
                {label}
              </button>
            ))}
            <span className="pc-tool-sep" />
            <button type="button" className="pc-tool" onClick={() => scene.current?.frameAll()} data-tip="Look at the whole part" data-testid="pc-frame">
              <Box className="icon sm" aria-hidden="true" />
              Fit
            </button>
          </div>
          {placing && (
            <p className="pc-placing" role="status" data-testid="pc-placing">
              <CircleDot className="icon sm" aria-hidden="true" />
              Click the model where the {placing.what === 'pin' ? 'pin' : 'attachment point'} goes
              <SnapChoice snap={snap} setSnap={setSnap} />
              <button type="button" className="btn small ghost" onClick={() => setPlacing(null)}>
                Cancel
              </button>
            </p>
          )}
          <p className="pc-size" data-testid="pc-size">
            {fmt(part.dimensions[0])} × {fmt(part.dimensions[1])} × {fmt(part.dimensions[2])} mm
          </p>
        </div>
        <aside className="pc-right" aria-label="Details">
          <div className="pc-tabs" role="tablist">
            {(['shape', 'part', 'pins', 'behaviour'] as const).map((t) => (
              <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)} data-testid={`pc-tab-${t}`}>
                {t === 'shape' ? 'Shape' : t === 'part' ? 'Part' : t === 'pins' ? `Pins${part.pins.length ? ` ${part.pins.length}` : ''}` : 'Behaviour'}
              </button>
            ))}
          </div>
          <div className="pc-panel">
            {note && (
              <p className={`pc-note${note.bad ? ' bad' : ''}`} role="status" data-testid="pc-note">
                {note.text}
              </p>
            )}
            {tab === 'shape' && <ShapePanel part={part} shapes={shapes} one={one} patch={patchShapes} onTexture={() => void importTexture()} />}
            {tab === 'part' && <PartPanel part={part} change={change} autoSize={autoSize} setAutoSize={setAutoSize} />}
            {tab === 'part' && <ShareSection part={part} saved={saved && !dirty} />}
            {tab === 'pins' && <PinsPanel part={part} change={change} placing={placing} snap={snap} setSnap={setSnap} setPlacing={(p) => { setPlacing(p); if (p) setPane('model'); }} />}
            {tab === 'behaviour' && <BehaviourPanel part={part} change={change} />}
            {problems.length > 0 && (
              <ul className="pc-problems" data-testid="pc-problems">
                {problems.map((p) => (
                  <li key={p.message} className={p.severity}>
                    {p.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      </div>
    </>
  );
}

function ShapeIcon({ kind }: { kind: ShapeKind }) {
  const d: Record<ShapeKind, string> = {
    box: 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8',
    cylinder: 'M5 6c0-1.7 3.1-3 7-3s7 1.3 7 3v12c0 1.7-3.1 3-7 3s-7-1.3-7-3zM5 6c0 1.7 3.1 3 7 3s7-1.3 7-3',
    sphere: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M3 12c0 2 4 3.5 9 3.5s9-1.5 9-3.5',
    cone: 'M12 3l7 15c0 1.7-3.1 3-7 3s-7-1.3-7-3zM5 18c0-1.7 3.1-3 7-3s7 1.3 7 3',
    torus: 'M12 6c5 0 9 2.7 9 6s-4 6-9 6-9-2.7-9-6 4-6 9-6M12 10c2 0 3.5.9 3.5 2S14 14 12 14s-3.5-.9-3.5-2S10 10 12 10',
    wedge: 'M4 19h16L4 5zM4 19l3 2h16l-3-2M20 19l3 2',
    tube: 'M5 6c0-1.7 3.1-3 7-3s7 1.3 7 3v12c0 1.7-3.1 3-7 3s-7-1.3-7-3zM9 6c0 .6 1.3 1 3 1s3-.4 3-1-1.3-1-3-1-3 .4-3 1',
    mesh: 'M4 4h16v16H4z',
  };
  return (
    <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d[kind]} />
    </svg>
  );
}

function ShapeList({ part, selected, onSelect }: { part: CustomPart; selected: string[]; onSelect(ids: string[], add: boolean): void }) {
  const row = (s: Shape) => (
    <li key={s.id}>
      <button type="button" className={`pc-shape${selected.includes(s.id) ? ' on' : ''}`} onClick={(e) => onSelect([s.id], e.shiftKey || e.ctrlKey || e.metaKey)} data-testid="pc-shape-row">
        <i style={{ background: s.colour }} aria-hidden="true" />
        <span>{s.name}</span>
        <small>{SHAPE_NAMES[s.shape]}</small>
      </button>
    </li>
  );
  /** A group, with the groups and shapes in it, indented a step for each level. */
  const groupItem = (g: { id: string; name: string }): ReactElement => {
    const members = groupShapeIds(part, g.id);
    return (
      <li key={g.id} className="pc-group">
        <button type="button" className={`pc-group-head${members.length && members.every((m) => selected.includes(m)) ? ' on' : ''}`} onClick={(e) => onSelect(members, e.shiftKey || e.ctrlKey || e.metaKey)} data-testid="pc-group-row">
          {g.name} <small>{members.length}</small>
        </button>
        <ul>
          {childGroups(part, g.id).map(groupItem)}
          {part.shapes.filter((s) => s.group === g.id).map(row)}
        </ul>
      </li>
    );
  };
  return (
    <ul className="pc-shapes">
      {childGroups(part, undefined).map(groupItem)}
      {part.shapes.filter((s) => !s.group).map(row)}
    </ul>
  );
}

/** Three number fields in a row (x, y, z or width, height, depth). */
function Triple({ label, value, onChange, step = 1, min, names = ['X', 'Y', 'Z'], testId }: { label: string; value: readonly number[]; onChange(v: [number, number, number]): void; step?: number; min?: number; names?: readonly string[]; testId?: string }) {
  return (
    <fieldset className="pc-triple">
      <legend>{label}</legend>
      {[0, 1, 2].map((i) => (
        <label key={i}>
          <span>{names[i]}</span>
          <input
            type="number"
            step={step}
            {...(min !== undefined ? { min } : {})}
            value={fmt(value[i]!)}
            onChange={(e) => {
              const n = e.target.valueAsNumber;
              if (!Number.isFinite(n) || (min !== undefined && n < min)) return;
              const next = [...value] as [number, number, number];
              next[i] = n;
              onChange(next);
            }}
            {...(testId ? { 'data-testid': `${testId}-${i}` } : {})}
          />
        </label>
      ))}
    </fieldset>
  );
}

function ShapePanel({ part, shapes, one, patch, onTexture }: { part: CustomPart; shapes: Shape[]; one: Shape | undefined; patch(f: (s: Shape) => Partial<Shape>): void; onTexture(): void }) {
  if (!shapes.length) return <p className="pc-muted">Click a shape in the model or the list to change it. Shift-click to choose several.</p>;
  const first = shapes[0]!;
  return (
    <div className="pc-form">
      {one ? (
        <label className="pc-field">
          <span>Name</span>
          <input value={one.name} maxLength={60} onChange={(e) => patch(() => ({ name: e.target.value }))} data-testid="pc-shape-name" />
        </label>
      ) : (
        <p className="pc-muted">{shapes.length} shapes chosen: colour and material change all of them; drag the handles to move them together.</p>
      )}
      {one && (
        <>
          <Triple label={one.shape === 'torus' ? 'Size (mm): across, height, tube' : 'Size (mm)'} names={['W', 'H', 'D']} value={one.size} min={0.1} step={1} onChange={(v) => patch(() => ({ size: v }))} testId="pc-size" />
          {one.shape === 'tube' && (
            <label className="pc-field">
              <span>Wall (mm)</span>
              <input type="number" min={0.2} step={0.5} value={one.wall ?? 2} onChange={(e) => Number.isFinite(e.target.valueAsNumber) && e.target.valueAsNumber > 0 && patch(() => ({ wall: e.target.valueAsNumber }))} />
            </label>
          )}
          <Triple label="Position (mm)" value={one.position} step={0.5} onChange={(v) => patch(() => ({ position: v }))} testId="pc-pos" />
          <Triple label="Rotation (°)" value={one.rotation} step={5} onChange={(v) => patch(() => ({ rotation: v }))} testId="pc-rot" />
          <Triple label="Scale" value={one.scale} step={0.1} min={0.01} onChange={(v) => patch(() => ({ scale: v }))} testId="pc-scale" />
          <button type="button" className="btn small ghost pc-table" onClick={() => patch((s) => ({ position: [s.position[0], Math.round(((s.size[1] * s.scale[1]) / 2) * 10) / 10, s.position[2]] }))} data-tip="Stand it on the table (its bottom at height 0, when it is not turned)">
            Stand on the table
          </button>
        </>
      )}
      <div className="pc-field">
        <span>Colour</span>
        <div className="pc-swatches">
          {SWATCHES.map((c) => (
            <button key={c} type="button" className={`pc-swatch${first.colour.toLowerCase() === c ? ' on' : ''}`} style={{ background: c }} onClick={() => patch(() => ({ colour: c }))} aria-label={`Colour ${c}`} />
          ))}
          <input type="color" value={first.colour} onChange={(e) => patch(() => ({ colour: e.target.value }))} aria-label="Any colour" data-testid="pc-colour" />
        </div>
      </div>
      <div className="pc-row">
        <label className="pc-field">
          <span>Material</span>
          <select value={first.material} onChange={(e) => patch(() => ({ material: e.target.value as Shape['material'] }))} data-testid="pc-material">
            {MATERIALS.map((m) => (
              <option key={m} value={m}>
                {MATERIAL_NAMES[m]}
              </option>
            ))}
          </select>
        </label>
        <label className="pc-field">
          <span>Texture</span>
          <select
            value={first.texture}
            onChange={(e) => {
              const v = e.target.value as Shape['texture'];
              if (v === 'image' && !first.textureAsset) return onTexture();
              patch(() => ({ texture: v }));
            }}
            data-testid="pc-texture"
          >
            {TEXTURES.filter((t) => t !== 'image' || one).map((t) => (
              <option key={t} value={t}>
                {t === 'image' && !first.textureAsset ? 'My image…' : TEXTURE_NAMES[t]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="pc-field">
        <span>See-through {Math.round((1 - first.opacity) * 100)} %</span>
        <input type="range" min={0.05} max={1} step={0.05} value={first.opacity} onChange={(e) => patch(() => ({ opacity: e.target.valueAsNumber }))} />
      </label>
      {part.assets?.some((a) => a.id === first.asset) && <p className="pc-muted">Imported from {part.assets.find((a) => a.id === first.asset)!.name}. Paint it a colour other than white to colour all of it.</p>}
    </div>
  );
}

function PartPanel({ part, change, autoSize, setAutoSize }: { part: CustomPart; change(p: CustomPart): void; autoSize: boolean; setAutoSize(v: boolean): void }) {
  const props = Object.entries(part.properties ?? {});
  const setProps = (entries: Array<[string, number | string | boolean]>) => change({ ...part, properties: Object.fromEntries(entries.filter(([k]) => k.trim())) });
  return (
    <div className="pc-form">
      <label className="pc-field">
        <span>Category</span>
        <select value={part.category} onChange={(e) => change({ ...part, category: e.target.value as PartCategory })} data-testid="pc-category">
          {PART_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {PART_CATEGORY_NAMES[c]}
            </option>
          ))}
        </select>
      </label>
      <label className="pc-field">
        <span>What it is for</span>
        <textarea rows={3} maxLength={2000} value={part.description ?? ''} onChange={(e) => change({ ...part, description: e.target.value })} data-testid="pc-description" />
      </label>
      <Triple
        label="Real size (mm)"
        names={['W', 'H', 'D']}
        value={part.dimensions}
        min={0.1}
        onChange={(v) => {
          setAutoSize(false);
          change({ ...part, dimensions: v });
        }}
        testId="pc-dims"
      />
      <label className="check pc-check">
        <input
          type="checkbox"
          checked={autoSize}
          onChange={(e) => {
            setAutoSize(e.target.checked);
            if (e.target.checked) change({ ...part, dimensions: measure(part) });
          }}
        />
        Measure it from the model
      </label>
      <label className="pc-field">
        <span>Weight (g)</span>
        <input type="number" min={0} step={1} value={part.massGrams ?? ''} onChange={(e) => change(Number.isFinite(e.target.valueAsNumber) && e.target.valueAsNumber > 0 ? { ...part, massGrams: e.target.valueAsNumber } : (({ massGrams: _m, ...rest }) => rest)(part))} />
      </label>
      <div className="pc-field">
        <span>Properties</span>
        <ul className="pc-props">
          {props.map(([k, v], i) => (
            <li key={i}>
              <input value={k} maxLength={40} aria-label="Property" onChange={(e) => setProps(props.map((x, j) => (j === i ? [e.target.value, x[1]] : x)))} />
              <input value={String(v)} maxLength={200} aria-label="Value" onChange={(e) => setProps(props.map((x, j) => (j === i ? [x[0], e.target.value !== '' && Number.isFinite(Number(e.target.value)) ? Number(e.target.value) : e.target.value] : x)))} />
              <button type="button" className="btn small ghost icon-only" aria-label={`Remove ${k}`} onClick={() => setProps(props.filter((_, j) => j !== i))}>
                <X className="icon sm" />
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className="btn small ghost" onClick={() => setProps([...props, [`Property ${props.length + 1}`, '']])} disabled={props.length >= 32} data-testid="pc-add-property">
          <Plus className="icon sm" aria-hidden="true" />
          Add a property
        </button>
      </div>
      <div className="pc-row">
        <label className="pc-field">
          <span>Made by</span>
          <input value={part.author ?? ''} maxLength={80} onChange={(e) => change({ ...part, author: e.target.value })} />
        </label>
        <label className="pc-field">
          <span>Licence</span>
          <select value={part.license ?? ''} onChange={(e) => change({ ...part, license: e.target.value })}>
            <option value="">Not chosen</option>
            <option value="CC-BY-4.0">CC BY 4.0</option>
            <option value="CC-BY-SA-4.0">CC BY-SA 4.0</option>
            <option value="CC0-1.0">CC0 (public domain)</option>
            <option value="All rights reserved">All rights reserved</option>
          </select>
        </label>
      </div>
      <label className="pc-field">
        <span>Tags (comma between)</span>
        <input value={(part.tags ?? []).join(', ')} onChange={(e) => change({ ...part, tags: e.target.value.split(',').map((t) => t.trim().slice(0, 30)).filter(Boolean).slice(0, 12) })} />
      </label>
      <p className="pc-meta" data-testid="pc-publish-state">
        Version {part.version} · {part.publish?.state === 'approved' ? 'shared' : part.publish?.state === 'submitted' ? 'waiting for review' : part.publish?.state === 'rejected' ? 'returned by a reviewer' : 'only on this device'}
      </p>
    </div>
  );
}

const SNAP_NAMES: Record<PlaceSnap, string> = { grid: '2.54 mm grid', edge: 'Nearest edge', off: 'Where I click' };
/** Where a placed pin lands. */
function SnapChoice({ snap, setSnap }: { snap: PlaceSnap; setSnap(s: PlaceSnap): void }) {
  return (
    <label className="pc-snap">
      <span className="sr-only">Snap to</span>
      <select value={snap} onChange={(e) => setSnap(e.target.value as PlaceSnap)} aria-label="Snap to" data-testid="pc-snap">
        {(Object.keys(SNAP_NAMES) as PlaceSnap[]).map((k) => (
          <option key={k} value={k}>
            {SNAP_NAMES[k]}
          </option>
        ))}
      </select>
    </label>
  );
}

function PinsPanel({ part, change, placing, setPlacing, snap, setSnap }: { part: CustomPart; change(p: CustomPart): void; placing: Placing; setPlacing(p: Placing): void; snap: PlaceSnap; setSnap(s: PlaceSnap): void }) {
  const setPin = (id: string, patch: Partial<PartPin>) => change({ ...part, pins: part.pins.map((p) => (p.id === id ? { ...p, ...patch } : p)) });
  const setMount = (id: string, patch: Partial<PartMount>) => change({ ...part, mounts: part.mounts.map((m) => (m.id === id ? { ...m, ...patch } : m)) });
  const addPin = () => {
    const id = pinId(part.pins.map((p) => p.id), 'P');
    const at: [number, number, number] = [-part.dimensions[0] / 2, 2, part.pins.length * 2.54];
    change({ ...part, pins: [...part.pins, { id, name: id, role: 'signal', position: at }], ...(part.plug && part.plug.pins.length < 30 ? { plug: { pins: [...part.plug.pins, id] } } : {}) });
    setPlacing({ what: 'pin', id });
  };
  const removePin = (id: string) => {
    const b = part.behaviour as Record<string, unknown>;
    const inUse = BEHAVIOUR_PINS[part.behaviour.model].some(({ key }) => b[key] === id);
    if (inUse && !window.confirm('The behaviour uses this pin. Delete it anyway? (Choose another pin for the behaviour after.)')) return;
    const pins = part.pins.filter((p) => p.id !== id);
    const legs = part.plug?.pins.filter((x) => x !== id) ?? [];
    const rest = (({ plug: _p, ...r }) => r)(part);
    change({ ...rest, pins, ...(legs.length ? { plug: { pins: legs } } : {}) });
  };
  return (
    <div className="pc-form">
      <p className="pc-muted">Pins are where jumper wires go on the bench. Give each the name printed on the real part.</p>
      <label className="pc-field">
        <span>Placing on the model snaps to</span>
        <SnapChoice snap={snap} setSnap={setSnap} />
      </label>
      <div className="pc-plug" data-testid="pc-plug">
        <label className="check pc-check">
          <input
            type="checkbox"
            checked={!!part.plug}
            disabled={!part.pins.length}
            onChange={(e) => {
              if (e.target.checked) change({ ...part, plug: { pins: part.pins.map((p) => p.id).slice(0, 30) } });
              else change((({ plug: _p, ...rest }) => rest)(part));
            }}
            data-testid="pc-plug-toggle"
          />
          Its pins are legs that push into a breadboard, in this order, 2.54 mm apart
        </label>
        {part.plug && (
          <>
            <label className="check pc-check">
              <input
                type="checkbox"
                checked={!!part.plug.straddle}
                onChange={(e) => change({ ...part, plug: e.target.checked ? { ...part.plug!, straddle: true } : { pins: part.plug!.pins } })}
                data-testid="pc-plug-straddle"
              />
              Across the centre channel, as a chip: the first half of the legs along one side, the rest back along the other
            </label>
            <p className="pc-muted">
              Legs: {part.plug.pins.join(', ')}. {part.plug.straddle ? 'On the bench, choose the column for the first leg (rows e and f).' : 'On the bench, choose the row and column for the first leg.'}
            </p>
            <button
              type="button"
              className="btn small"
              onClick={() => {
                const at = legPositions(part.plug!.pins.length, !!part.plug!.straddle);
                change({ ...part, pins: part.pins.map((p) => { const i = part.plug!.pins.indexOf(p.id); return i < 0 ? p : { ...p, position: at[i]! }; }) });
              }}
              data-tip="Put the legs in a row along the part's width, at its base, so they line up with the breadboard's holes"
              data-testid="pc-plug-line-up"
            >
              Line the legs up
            </button>
          </>
        )}
      </div>
      <ul className="pc-pins">
        {part.pins.map((p) => (
          <li key={p.id} className={placing?.id === p.id ? 'placing' : ''} data-testid="pc-pin">
            <div className="pc-row">
              <label className="pc-field narrow">
                <span>Label</span>
                <input
                  value={p.id}
                  maxLength={12}
                  onChange={(e) => {
                    const id = e.target.value.replace(/[^A-Za-z0-9_+-]/g, '');
                    if (!id || part.pins.some((x) => x.id === id && x !== p)) return;
                    // The behaviour follows a renamed pin.
                    const b = { ...part.behaviour } as Record<string, unknown>;
                    for (const { key } of BEHAVIOUR_PINS[part.behaviour.model]) if (b[key] === p.id) b[key] = id;
                    change({ ...part, pins: part.pins.map((x) => (x === p ? { ...x, id, name: x.name === x.id ? id : x.name } : x)), behaviour: b as PartBehaviour, ...(part.plug ? { plug: { pins: part.plug.pins.map((x) => (x === p.id ? id : x)) } } : {}) });
                  }}
                  data-testid="pc-pin-id"
                />
              </label>
              <label className="pc-field">
                <span>Name</span>
                <input value={p.name} maxLength={40} onChange={(e) => setPin(p.id, { name: e.target.value || p.id })} />
              </label>
            </div>
            <label className="pc-field">
              <span>Kind</span>
              <select value={p.role} onChange={(e) => setPin(p.id, { role: e.target.value as PartPin['role'] })} data-testid="pc-pin-role">
                {PIN_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {PIN_ROLE_NAMES[r]}
                  </option>
                ))}
              </select>
            </label>
            <Triple label="Where (mm)" value={p.position} step={0.5} onChange={(v) => setPin(p.id, { position: v })} />
            <div className="pc-row-actions">
              <button type="button" className="btn small" onClick={() => setPlacing(placing?.id === p.id ? null : { what: 'pin', id: p.id })} aria-pressed={placing?.id === p.id} data-testid="pc-pin-place">
                <CircleDot className="icon sm" aria-hidden="true" />
                Place on the model
              </button>
              {part.plug && part.pins.indexOf(p) > 0 && (
                <button
                  type="button"
                  className="btn small ghost"
                  onClick={() => {
                    const i = part.pins.indexOf(p);
                    const pins = [...part.pins];
                    [pins[i - 1], pins[i]] = [pins[i]!, pins[i - 1]!];
                    change({ ...part, pins, plug: { pins: pins.map((x) => x.id).filter((id) => part.plug!.pins.includes(id)) } });
                  }}
                  data-tip="Move this leg one place earlier"
                  data-testid="pc-pin-up"
                >
                  Earlier
                </button>
              )}
              <button type="button" className="btn small ghost icon-only" aria-label={`Delete pin ${p.id}`} onClick={() => removePin(p.id)}>
                <Trash2 className="icon sm" />
              </button>
            </div>
          </li>
        ))}
      </ul>
      <button type="button" className="btn small" onClick={addPin} disabled={part.pins.length >= 32} data-testid="pc-add-pin">
        <Plus className="icon sm" aria-hidden="true" />
        Add a pin
      </button>
      <h4>Attachment points</h4>
      <p className="pc-muted">Where screws, shafts and other parts fasten to it.</p>
      <ul className="pc-pins">
        {part.mounts.map((m) => (
          <li key={m.id} className={placing?.id === m.id ? 'placing' : ''} data-testid="pc-mount">
            <div className="pc-row">
              <label className="pc-field">
                <span>Name</span>
                <input value={m.name} maxLength={40} onChange={(e) => setMount(m.id, { name: e.target.value })} />
              </label>
              <label className="pc-field">
                <span>Kind</span>
                <select value={m.kind} onChange={(e) => setMount(m.id, { kind: e.target.value as PartMount['kind'] })}>
                  {MOUNT_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {MOUNT_NAMES[k]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <Triple label="Where (mm)" value={m.position} step={0.5} onChange={(v) => setMount(m.id, { position: v })} />
            <div className="pc-row-actions">
              <button type="button" className="btn small" onClick={() => setPlacing(placing?.id === m.id ? null : { what: 'mount', id: m.id })} aria-pressed={placing?.id === m.id}>
                <CircleDot className="icon sm" aria-hidden="true" />
                Place on the model
              </button>
              <button type="button" className="btn small ghost icon-only" aria-label={`Delete ${m.name}`} onClick={() => change({ ...part, mounts: part.mounts.filter((x) => x.id !== m.id) })}>
                <Trash2 className="icon sm" />
              </button>
            </div>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="btn small"
        onClick={() => {
          const id = uniqueId(part.mounts.map((m) => m.id), 'mount');
          change({ ...part, mounts: [...part.mounts, { id, name: `Point ${part.mounts.length + 1}`, kind: 'screw-m3', position: [0, 0, 0], normal: [0, -1, 0] }] });
          setPlacing({ what: 'mount', id });
        }}
        disabled={part.mounts.length >= 32}
        data-testid="pc-add-mount"
      >
        <Plus className="icon sm" aria-hidden="true" />
        Add an attachment point
      </button>
    </div>
  );
}

function BehaviourPanel({ part, change }: { part: CustomPart; change(p: CustomPart): void }) {
  const b = part.behaviour;
  const fields = BEHAVIOUR_PINS[b.model];
  const rec = b as unknown as Record<string, unknown>;
  const setModel = (model: BehaviourModel) => {
    // Wire the new behaviour to pins with matching names where there are some.
    const byName = (key: string) => part.pins.find((p) => p.id.toLowerCase() === key || p.name.toLowerCase().startsWith(key))?.id ?? '';
    const pins = Object.fromEntries(BEHAVIOUR_PINS[model].map(({ key }) => [key, byName(key)]));
    const next = (model === 'light' ? { model, ...pins, colour: 'red' } : { model, ...pins }) as PartBehaviour;
    change({ ...part, behaviour: next });
  };
  /** Add the pins the behaviour needs that the part does not have yet. */
  const addNeeded = () => {
    const pins = [...part.pins];
    const next = { ...rec };
    for (const [i, { key, label, role }] of fields.entries()) {
      if (next[key] && pins.some((p) => p.id === next[key])) continue;
      const id = pinId(pins.map((p) => p.id), key.toUpperCase(), true);
      pins.push({ id, name: label, role, position: [-part.dimensions[0] / 2, 2, (i - (fields.length - 1) / 2) * 2.54] });
      next[key] = id;
    }
    change({ ...part, pins, behaviour: next as PartBehaviour });
  };
  const missing = fields.some(({ key }) => !part.pins.some((p) => p.id === rec[key]));
  return (
    <div className="pc-form">
      <p className="pc-muted">How the part acts in a circuit on the bench. The simulator runs it as the part named here, through your part's own pins.</p>
      <label className="pc-field">
        <span>It behaves as</span>
        <select value={b.model} onChange={(e) => setModel(e.target.value as BehaviourModel)} data-testid="pc-behaviour">
          {/* A circuit board's own parts come only from the PCB Designer. */}
          {(Object.keys(BEHAVIOUR_NAMES) as BehaviourModel[])
            .filter((m) => m !== 'circuit' || b.model === 'circuit')
            .map((m) => (
              <option key={m} value={m}>
                {BEHAVIOUR_NAMES[m]}
              </option>
            ))}
        </select>
      </label>
      {b.model === 'circuit' && (
        <p className="pc-muted" data-testid="pc-board-parts">
          {b.parts.length ? `${b.parts.map((p) => p.ref).join(', ')} work in the simulator, wired as on the board.` : 'The board has no parts the simulator models.'} To change them, change the board in the PCB Designer and choose Use on the workbench again.
        </p>
      )}
      {fields.map(({ key, label }) => (
        <label key={key} className="pc-field">
          <span>{label} pin</span>
          <select value={String(rec[key] ?? '')} onChange={(e) => change({ ...part, behaviour: { ...rec, [key]: e.target.value } as PartBehaviour })} data-testid={`pc-behaviour-${key}`}>
            <option value="">Choose a pin</option>
            {part.pins.map((p) => (
              <option key={p.id} value={p.id}>
                {p.id}
                {p.name !== p.id ? ` (${p.name})` : ''}
              </option>
            ))}
          </select>
        </label>
      ))}
      {missing && fields.length > 0 && (
        <button type="button" className="btn small" onClick={addNeeded} data-testid="pc-add-needed-pins">
          <Plus className="icon sm" aria-hidden="true" />
          Add the pins it needs
        </button>
      )}
      {b.model === 'light' && (
        <label className="pc-field">
          <span>Light colour</span>
          <select value={b.colour} onChange={(e) => change({ ...part, behaviour: { ...b, colour: e.target.value as typeof b.colour } })}>
            {(['red', 'yellow', 'green', 'blue', 'white'] as const).map((c) => (
              <option key={c} value={c}>
                {c[0]!.toUpperCase() + c.slice(1)}
              </option>
            ))}
          </select>
        </label>
      )}
      {(b.model === 'light' || b.model === 'motor' || b.model === 'servo') && (
        <label className="pc-field">
          <span>{b.model === 'light' ? 'The shape that lights up' : b.model === 'motor' ? 'The shape that spins' : 'The shape the servo turns'}</span>
          <select value={b.shape ?? ''} onChange={(e) => change({ ...part, behaviour: e.target.value ? { ...b, shape: e.target.value } : ((({ shape: _s, ...rest }) => rest)(b) as PartBehaviour) })} data-testid="pc-behaviour-shape">
            <option value="">None</option>
            {part.shapes.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {b.model === 'switch' && (
        <label className="check pc-check">
          <input type="checkbox" checked={!!b.latching} onChange={(e) => change({ ...part, behaviour: { ...b, latching: e.target.checked } })} />
          Stays on or off when pressed (a switch, not a button)
        </label>
      )}
      {b.model === 'digital-sensor' && (
        <label className="check pc-check">
          <input type="checkbox" checked={!!b.activeHigh} onChange={(e) => change({ ...part, behaviour: e.target.checked ? { ...b, activeHigh: true } : (({ activeHigh: _a, ...rest }) => rest)(b) })} data-testid="pc-active-high" />
          OUT goes HIGH when it detects (active high). Off: OUT goes LOW, as on most sensor boards.
        </label>
      )}
      {(b.model === 'digital-sensor' || b.model === 'analog-sensor') && (
        <label className="pc-field">
          <span>What it senses</span>
          <input value={b.what ?? ''} maxLength={40} placeholder={b.model === 'digital-sensor' ? 'Something in front' : 'Light level'} onChange={(e) => change({ ...part, behaviour: { ...b, what: e.target.value } })} />
        </label>
      )}
    </div>
  );
}
