/**
 * Bringing the board up to date with the schematic ("Update PCB from schematic"), and arranging
 * parts.
 *
 * `planBoardUpdate` compares the schematic's netlist with the board: parts to add (with the
 * footprint the symbol names), parts to remove (on the board, not in the schematic), changed values
 * and footprints, and every pad whose net should change. `applyBoardUpdate` makes those changes:
 * new footprints from the libraries are linked to their symbols and put in a row below the board,
 * changed footprints are swapped in place, pad nets are set, and a net that was only renamed is
 * renamed on its tracks, vias and zones too.
 */
import type { Netlist } from '../checks.js';
import { head, L, type SExpr } from '../sexpr.js';
import { addGraphic, buildBoardView, deleteItems, moveItems, placeFootprint, replaceEls, setFootprintField, setPadNets, setTrackProps, setZone, type BoardView, type BrdFootprint } from './board.js';
import { emptyBox, growBox, type Box, type Pt } from './geometry.js';

export interface SyncComponent {
  ref: string;
  value: string;
  footprint: string;
  /** "/<sheet uuids>/<symbol uuid>" when known. */
  path?: string;
  /** Every unit's link, for a part drawn as several units: the board may name any of them. */
  paths?: string[];
  sheetname?: string;
  sheetfile?: string;
  dnp?: boolean;
  fields?: Record<string, string>;
}
export interface SyncNet {
  /** The net's full name, as the board names it ("/LED_A", "GND"). */
  name: string;
  nodes: Array<{ ref: string; pin: string; pinfunction?: string }>;
}
export interface SyncNetlist {
  components: SyncComponent[];
  nets: SyncNet[];
}
/** A schematic's netlist as the board update reads it. */
export const syncNetlist = (n: Netlist): SyncNetlist => ({
  components: n.components.map((c) => ({ ref: c.ref, value: c.value, footprint: c.footprint, ...(c.path ? { path: c.path } : {}), ...(c.paths ? { paths: c.paths } : {}), ...(c.sheetname ? { sheetname: c.sheetname } : {}), ...(c.sheetfile ? { sheetfile: c.sheetfile } : {}) })),
  nets: n.nets.map((x) => ({ name: x.fullName ?? x.name, nodes: x.nodes.map((d) => ({ ref: d.ref, pin: d.pin, pinfunction: d.pinfunction })) })),
});

export interface BoardUpdatePlan {
  add: SyncComponent[];
  remove: BrdFootprint[];
  values: Array<{ fp: BrdFootprint; to: string }>;
  footprints: Array<{ fp: BrdFootprint; to: string; comp: SyncComponent }>;
  /** Pad net changes: "<footprint uuid>/<pad index>" → net ('' = none). */
  pads: Map<string, string>;
  padChanges: Array<{ ref: string; pad: string; from: string; to: string }>;
  /** Nets that only changed name: old → new. */
  renames: Map<string, string>;
  /** Symbols with no footprint named (they cannot go on the board). */
  noFootprint: string[];
  links: Array<{ fp: BrdFootprint; path: string }>;
}
export const planIsEmpty = (p: BoardUpdatePlan) => !p.add.length && !p.remove.length && !p.values.length && !p.footprints.length && !p.padChanges.length && !p.links.length;

/** Footprints that are only on the board (holes, logos, fiducials) and never in a schematic. */
export const boardOnlyFootprint = (f: BrdFootprint) => !f.ref || f.attrs.includes('board_only') || /^(MountingHole|Fiducial|Symbol|TestPoint_Keystone)\b/.test(f.lib.split(':')[0] ?? '') || /^(H|FID|LOGO|MH|REF\*\*)\d*$/i.test(f.ref);

export function planBoardUpdate(view: BoardView, nl: SyncNetlist): BoardUpdatePlan {
  const byRef = new Map(view.footprints.map((f) => [f.ref, f]));
  const comps = nl.components.filter((c) => !/^#/.test(c.ref));
  const want = new Map<string, string>();
  for (const n of nl.nets) for (const d of n.nodes) want.set(`${d.ref}.${d.pin}`, n.name);
  const plan: BoardUpdatePlan = { add: [], remove: [], values: [], footprints: [], pads: new Map(), padChanges: [], renames: new Map(), noFootprint: [], links: [] };
  const inSchematic = new Set<string>();
  for (const c of comps) {
    inSchematic.add(c.ref);
    const fp = byRef.get(c.ref);
    if (!c.footprint) {
      if (!fp) plan.noFootprint.push(c.ref);
      continue;
    }
    if (!fp) {
      plan.add.push(c);
      continue;
    }
    if (fp.value !== c.value) plan.values.push({ fp, to: c.value });
    if (fp.lib !== c.footprint) plan.footprints.push({ fp, to: c.footprint, comp: c });
    if (c.path && fp.path !== c.path && !c.paths?.includes(fp.path ?? '')) plan.links.push({ fp, path: c.path });
  }
  for (const f of view.footprints) if (!inSchematic.has(f.ref) && !boardOnlyFootprint(f)) plan.remove.push(f);
  // Pads of parts that stay (and keep their footprint).
  const swap = new Set(plan.footprints.map((x) => x.fp.uuid));
  const votes = new Map<string, Map<string, number>>();
  for (const f of view.footprints) {
    if (!inSchematic.has(f.ref) || swap.has(f.uuid)) continue;
    for (const p of f.pads) {
      if (!p.number || p.kind === 'np_thru_hole') continue;
      const to = want.get(`${f.ref}.${p.number}`) ?? '';
      if (to === p.net) continue;
      plan.pads.set(`${f.uuid}/${p.index}`, to);
      plan.padChanges.push({ ref: f.ref, pad: p.number, from: p.net, to });
      if (p.net && to) {
        let m = votes.get(p.net);
        if (!m) votes.set(p.net, (m = new Map()));
        m.set(to, (m.get(to) ?? 0) + 1);
      }
    }
  }
  // A net is renamed when every pad that leaves it goes to the same new net, and that new net is not already on the board.
  const existing = new Set(view.nets);
  for (const [from, m] of votes) {
    if (m.size !== 1) continue;
    const [to] = [...m.keys()];
    const stays = view.footprints.some((f) => f.pads.some((p) => p.net === from && !plan.pads.has(`${f.uuid}/${p.index}`)));
    if (!stays && to && !existing.has(to)) plan.renames.set(from, to);
  }
  return plan;
}

/** Where new parts go: a row under the board's outline (or under everything). */
function parkingSpot(view: BoardView): { x: number; y: number } {
  const b = emptyBox();
  for (const l of view.outline.loops) l.forEach((p) => growBox(b, p));
  if (!Number.isFinite(b.x0)) {
    growBox(b, { x: view.box.x0, y: view.box.y0 });
    growBox(b, { x: view.box.x1, y: view.box.y1 });
  }
  if (!Number.isFinite(b.x0)) return { x: 10, y: 10 };
  return { x: b.x0, y: b.y1 + 8 };
}

export interface ApplyResult {
  root: SExpr[];
  log: string[];
  /** Parts that could not be added: their footprint is in no library. */
  missing: string[];
  added: string[];
}

/**
 * Make the planned changes. `defs` holds each needed footprint ("Lib:Name") read from the libraries
 * (undefined when it could not be found). Parts on the board but not in the schematic are removed
 * only when `removeExtra` is set.
 */
export function applyBoardUpdate(root: SExpr[], plan: BoardUpdatePlan, nl: SyncNetlist, defs: Map<string, SExpr[] | undefined>, opts: { removeExtra: boolean }): ApplyResult {
  const log: string[] = [];
  const missing: string[] = [];
  const added: string[] = [];
  let view = buildBoardView(root);
  const padNet = new Map<string, string>();
  const pinName = new Map<string, string>();
  for (const n of nl.nets)
    for (const d of n.nodes) {
      padNet.set(`${d.ref}.${d.pin}`, n.name);
      if (d.pinfunction) pinName.set(`${d.ref}.${d.pin}`, d.pinfunction);
    }
  const netsOf = (ref: string) => {
    const m = new Map<string, string>();
    const names = new Map<string, string>();
    for (const [k, v] of padNet) if (k.startsWith(`${ref}.`)) m.set(k.slice(ref.length + 1), v);
    for (const [k, v] of pinName) if (k.startsWith(`${ref}.`)) names.set(k.slice(ref.length + 1), v);
    return { m, names };
  };
  // Pad nets first (their uuids are those of the current view).
  if (plan.pads.size) {
    root = setPadNets(root, view, plan.pads);
    log.push(`${plan.padChanges.length} pad connection${plan.padChanges.length === 1 ? '' : 's'} updated`);
    view = buildBoardView(root);
  }
  for (const [from, to] of plan.renames) {
    const tracks = [...view.tracks.filter((t) => t.net === from).map((t) => t.uuid), ...view.vias.filter((v) => v.net === from).map((v) => v.uuid)];
    if (tracks.length) root = setTrackProps(root, view, tracks, { net: to });
    view = buildBoardView(root);
    for (const z of view.zones.filter((z) => z.net === from)) {
      root = setZone(root, view, z.uuid, { net: to });
      view = buildBoardView(root);
    }
    log.push(`Net ${from} renamed ${to} on its tracks, vias and zones`);
  }
  for (const v of plan.values) {
    const fp = view.footprints.find((f) => f.ref === v.fp.ref);
    if (!fp) continue;
    root = setFootprintField(root, view, fp.uuid, 'Value', v.to);
    view = buildBoardView(root);
    log.push(`${v.fp.ref}: value ${v.fp.value} → ${v.to}`);
  }
  for (const l of plan.links) {
    const fp = view.footprints.find((f) => f.ref === l.fp.ref);
    if (!fp) continue;
    const el = fp.el.filter((x) => head(x) !== 'path');
    const idx = el.reduce((last, x, i) => (head(x) === 'property' ? i : last), 4);
    el.splice(idx + 1, 0, L('path', l.path));
    root = replaceEls(root, new Map([[fp.el, el]]));
    view = buildBoardView(root);
  }
  // Swapped footprints: the new one where the old one was.
  for (const s of plan.footprints) {
    const def = defs.get(s.to);
    const fp = view.footprints.find((f) => f.ref === s.fp.ref);
    if (!fp) continue;
    if (!def) {
      missing.push(`${s.fp.ref} (${s.to})`);
      continue;
    }
    const { m, names } = netsOf(fp.ref);
    root = deleteItems(root, view, [fp.uuid]);
    view = buildBoardView(root);
    root = placeFootprint(root, view, def, { libId: s.to, at: fp.at, angle: fp.angle, side: fp.side, ref: fp.ref, value: s.comp.value, padNets: m, pinNames: names, ...(s.comp.path ? { path: s.comp.path } : {}), ...(s.comp.sheetname ? { sheetname: s.comp.sheetname } : {}), ...(s.comp.sheetfile ? { sheetfile: s.comp.sheetfile } : {}) }).root;
    view = buildBoardView(root);
    log.push(`${fp.ref}: footprint ${fp.lib} → ${s.to}`);
  }
  // New parts, in a row under the board.
  const spot = parkingSpot(view);
  let x = spot.x;
  let rowH = 0;
  let y = spot.y;
  const rowEnd = spot.x + Math.max(60, (view.outline.loops[0] ? width(view.outline.loops[0]) : 60) + 20);
  for (const c of plan.add) {
    const def = defs.get(c.footprint);
    if (!def) {
      missing.push(`${c.ref} (${c.footprint})`);
      continue;
    }
    const { m, names } = netsOf(c.ref);
    const placed = placeFootprint(root, view, def, { libId: c.footprint, at: { x, y }, ref: c.ref, value: c.value, padNets: m, pinNames: names, ...(c.path ? { path: c.path } : {}), ...(c.sheetname ? { sheetname: c.sheetname } : {}), ...(c.sheetfile ? { sheetfile: c.sheetfile } : {}), ...(c.fields ? { fields: c.fields } : {}) });
    root = placed.root;
    view = buildBoardView(root);
    const fp = view.byUuid.get(placed.id)?.item as BrdFootprint | undefined;
    if (fp) {
      // Put its box's top-left at the cursor.
      const dx = x - fp.box.x0;
      const dy = y - fp.box.y0;
      root = moveItems(root, view, [fp.uuid], { x: dx, y: dy });
      view = buildBoardView(root);
      const w = fp.box.x1 - fp.box.x0;
      rowH = Math.max(rowH, fp.box.y1 - fp.box.y0);
      x += w + 2;
      if (x > rowEnd) {
        x = spot.x;
        y += rowH + 2;
        rowH = 0;
      }
    }
    added.push(c.ref);
  }
  if (added.length) log.push(`${added.length} part${added.length === 1 ? '' : 's'} added below the board: ${added.join(', ')}`);
  if (opts.removeExtra && plan.remove.length) {
    const ids = plan.remove.map((f) => view.footprints.find((g) => g.ref === f.ref)?.uuid).filter((u): u is string => !!u);
    root = deleteItems(root, view, ids);
    log.push(`${ids.length} part${ids.length === 1 ? '' : 's'} not in the schematic removed: ${plan.remove.map((f) => f.ref).join(', ')}`);
  }
  if (missing.length) log.push(`Not found in the footprint libraries: ${missing.join(', ')}`);
  return { root, log, missing, added };
}

/**
 * A first layout for a board whose parts have just come from the schematic: they are arranged inside
 * its outline, or, when it has none, inside a new one big enough for them with room to route.
 * Undefined when they do not fit the outline that is there.
 */
export function firstLayout(root: SExpr[]): SExpr[] | undefined {
  const view = buildBoardView(root);
  const parts = view.footprints.filter((f) => !boardOnlyFootprint(f));
  if (view.outline.open.length || !parts.length) return undefined;
  const ids = parts.map((f) => f.uuid);
  const loop = view.outline.loops[0];
  if (loop) {
    // Roomy first; closer together if that does not fit.
    for (const gap of [4, 2.5, 1]) {
      const moves = arrangeFootprints(view, ids, loop.reduce((b, p) => growBox(b, p), emptyBox()), gap);
      if (moves.size < ids.length) continue;
      let r = root;
      for (const [id, d] of moves) r = moveItems(r, view, [id], d);
      return r;
    }
    return undefined;
  }
  const area = parts.reduce((s, f) => s + (f.box.x1 - f.box.x0 + 3) * (f.box.y1 - f.box.y0 + 3), 0);
  // Boards are usually wider than tall: 4 to 3.
  for (let size = Math.sqrt(area * 1.4), tries = 0; tries < 24; size *= 1.12, tries++) {
    const w = Math.max(20, Math.ceil(size * 1.155));
    const h = Math.max(15, Math.ceil(size / 1.155));
    // Around the middle of the sheet, on whole millimetres.
    const box = { x0: Math.round(148 - w / 2), y0: Math.round(105 - h / 2), x1: 0, y1: 0 };
    box.x1 = box.x0 + w;
    box.y1 = box.y0 + h;
    const moves = arrangeFootprints(view, ids, box, 3);
    if (moves.size < ids.length) continue;
    let r = root;
    for (const [id, d] of moves) r = moveItems(r, view, [id], d);
    return addGraphic(r, { kind: 'poly', layer: 'Edge.Cuts', pts: [{ x: box.x0, y: box.y0 }, { x: box.x1, y: box.y0 }, { x: box.x1, y: box.y1 }, { x: box.x0, y: box.y1 }], width: 0.1 }).root;
  }
  return undefined;
}
const width = (pts: Pt[]) => Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x));

/**
 * Arrange parts inside an area in rows (biggest first), keeping `gap` between their boxes. Parts
 * that are locked stay where they are and the others go around them. Returns the moves.
 */
export function arrangeFootprints(view: BoardView, ids: string[], area: Box, gap = 1): Map<string, Pt> {
  const moves = new Map<string, Pt>();
  const fps = ids.map((id) => view.byUuid.get(id)).filter((x): x is { kind: 'footprint'; item: BrdFootprint } => x?.kind === 'footprint').map((x) => x.item);
  const fixed = view.footprints.filter((f) => f.locked || !ids.includes(f.uuid)).map((f) => f.box);
  const todo = fps.filter((f) => !f.locked).sort((a, b) => b.box.y1 - b.box.y0 - (a.box.y1 - a.box.y0) || b.box.x1 - b.box.x0 - (a.box.x1 - a.box.x0));
  const placed: Box[] = [...fixed];
  const hits = (b: Box) => placed.some((p) => b.x0 < p.x1 + gap && p.x0 < b.x1 + gap && b.y0 < p.y1 + gap && p.y0 < b.y1 + gap);
  for (const f of todo) {
    const w = f.box.x1 - f.box.x0;
    const h = f.box.y1 - f.box.y0;
    let done = false;
    for (let y = area.y0 + gap; !done && y + h <= area.y1 - gap + 1e-9; y += 0.5)
      for (let x = area.x0 + gap; x + w <= area.x1 - gap + 1e-9; x += 0.5) {
        const b = { x0: x, y0: y, x1: x + w, y1: y + h };
        if (hits(b)) continue;
        placed.push(b);
        moves.set(f.uuid, { x: x - f.box.x0, y: y - f.box.y0 });
        done = true;
        break;
      }
  }
  return moves;
}
