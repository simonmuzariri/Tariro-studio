/**
 * The netlist of a schematic, read in the page: which parts there are and which pins are joined,
 * across every sheet. It gives what `parseNetlist` reads from the PCB engine's netlist file, so
 * "Update from schematic" and the design review work where there is no engine (Tariro Studio online).
 *
 * Each sheet's own connections come from `connectivity`; this joins the sheets: global labels and
 * power ports everywhere, sheet pins to the hierarchical labels of the sheet they open, and buses
 * member by member. Nets are named as the engine names them, so a board made with either matches.
 */
import type { Netlist, NetlistComponent, NetlistNode } from './checks.js';
import { cleanPinName } from './checks.js';
import { atomAt, child, children, isList, numAt, type SExpr } from './sexpr.js';
import { buildView, connectivity, embeddedLibs, onInterior, parseSchematic, ptKey, samePt, sheetContext, uuidOf, type Connectivity, type ItemView, type Pt, type SchView } from './schematic.js';

export class NetlistError extends Error {}

/** How deep and how many sheets a design may have (a sheet that contains itself would never end). */
const MAX_DEPTH = 12;
const MAX_SHEETS = 400;

interface Sheet {
  /** Position in the list: names are private to it. */
  i: number;
  root: SExpr[];
  view: SchView;
  con: Connectivity;
  /** "/<uuid>/<uuid>" without the root's own uuid, as the board links parts. */
  uuids: string;
  /** The same with the root's uuid, as the editor and the check reports name a sheet. */
  path: string;
  /** "/" or "/Power/Regulator/". */
  names: string;
  sheetname: string;
  file: string;
  depth: number;
}

/** Lower is stronger. */
const RANK = { power: 0, global: 1, localPower: 2, local: 3, hier: 4, sheetPin: 5, pin: 6 } as const;
interface Driver {
  rank: number;
  depth: number;
  name: string;
}

class Union {
  private readonly parent = new Map<string, string>();
  find(k: string): string {
    let r = k;
    for (let p = this.parent.get(r); p !== undefined && p !== r; p = this.parent.get(r)) r = p;
    let c = k;
    while (c !== r) {
      const n = this.parent.get(c)!;
      this.parent.set(c, r);
      c = n;
    }
    return r;
  }
  join(a: string, b: string): void {
    for (const k of [a, b]) if (!this.parent.has(k)) this.parent.set(k, k);
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

/** The path of a sheet file named in `from` (sheet files are relative to the file that names them). */
function besideFile(from: string, file: string): string {
  const parts = from.split('/').slice(0, -1);
  for (const p of file.replace(/\\/g, '/').split('/')) {
    if (p === '..') parts.pop();
    else if (p && p !== '.') parts.push(p);
  }
  return parts.join('/');
}

/** The wires a bus name stands for: "D[0..7]" → D0…D7; "USB{DP DM}" → USB.DP, USB.DM; undefined for a plain name. */
export function busMembers(name: string, aliases: Map<string, string[]> = new Map(), depth = 0): string[] | undefined {
  const vector = /^(.*)\[(\d+)\.\.(\d+)\](.*)$/.exec(name);
  if (vector && !name.includes('{')) {
    const [, before, a, b, after] = vector as unknown as [string, string, string, string, string];
    const from = Number(a);
    const to = Number(b);
    if (Math.abs(to - from) > 1024) return undefined;
    const out: string[] = [];
    for (let i = Math.min(from, to); i <= Math.max(from, to); i++) out.push(`${before}${i}${after}`);
    return out;
  }
  // "~{RESET}" is an overbar and "V_{DD}" a subscript, not groups.
  const group = /^((?:[^{}]|[~_^]\{[^{}]*\})*?)(?<![~_^])\{(.*)\}$/.exec(name);
  if (group && depth < 4) {
    const prefix = group[1] ? `${group[1]}.` : '';
    return group[2]!
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean)
      .flatMap((m) => (aliases.get(m) ?? [m]).flatMap((x) => busMembers(x, aliases, depth + 1) ?? [x]))
      .map((m) => prefix + m);
  }
  return undefined;
}

/** Unit 1 → "A", 27 → "AA". */
function unitLetters(n: number): string {
  let s = '';
  for (let u = n; u > 0; u = Math.floor((u - 1) / 26)) s = String.fromCharCode(65 + ((u - 1) % 26)) + s;
  return s;
}

/** Every use of every sheet, from the root down. `read` gives a sheet file's text (undefined: missing). */
async function openSheets(rootFile: string, project: string, read: (file: string) => Promise<string | undefined>): Promise<Sheet[]> {
  const parsed = new Map<string, SExpr[]>();
  const load = async (file: string): Promise<SExpr[]> => {
    let root = parsed.get(file);
    if (!root) {
      const text = await read(file);
      if (text === undefined) throw new NetlistError(`The sheet file "${file}" is missing from the project.`);
      root = parseSchematic(text);
      parsed.set(file, root);
    }
    return root;
  };
  const out: Sheet[] = [];
  const walk = async (file: string, path: string | undefined, uuids: string, names: string, sheetname: string, depth: number) => {
    if (depth > MAX_DEPTH || out.length >= MAX_SHEETS) throw new NetlistError('This schematic has too many sheets inside each other to read here.');
    const root = await load(file);
    const ctx = sheetContext(root, project, path);
    const view = buildView(root, ctx);
    out.push({ i: out.length, root, view, con: connectivity(view), path: ctx.path, uuids, names, sheetname, file, depth });
    for (const v of view.items) {
      if (v.kind !== 'sheet' || !v.sheetFile) continue;
      const name = v.sheetName || v.uuid;
      await walk(besideFile(file, v.sheetFile), `${ctx.path}/${v.uuid}`, `${uuids}${v.uuid}/`, `${names}${name}/`, name, depth + 1);
    }
  };
  await walk(rootFile, undefined, '/', '/', 'Root', 0);
  return out;
}

/** A label's text as net names carry it: "/" only ever separates sheets. */
const escaped = (name: string) => name.replace(/\//g, '{slash}');

const touches = (p: Pt, v: ItemView) => samePt(p, v.a!) || samePt(p, v.b!) || onInterior(p, v.a!, v.b!);

/** One pin as drawn, with the net it is on: what the electrical check looks at. */
export interface DesignPin {
  /** The same for every pin on one net. */
  net: string;
  ref: string;
  pin: string;
  name: string;
  type: string;
  at: Pt;
  /** The symbol, and the path of the sheet it is on. */
  uuid: string;
  sheet: string;
  /** A no-connect flag is on it. */
  flagged: boolean;
}
export interface SchematicDesign {
  netlist: Netlist;
  pins: DesignPin[];
  /** Every part once, for the bill of materials. */
  parts: Array<{ ref: string; value: string; footprint: string; dnp: boolean; inBom: boolean }>;
  /** The pins of the power ports (GND, +5V). */
  ports: DesignPin[];
  /** Nets fed by a power flag. */
  powered: Set<string>;
  /** The name given to a net by a label or power port, if any. */
  labels: Map<string, string>;
  /** Parts without a number ("R?"), and references used twice: a board cannot be made from these. */
  unnumbered: Array<{ value: string; at: Pt; uuid: string; sheet: string }>;
  clashes: Array<{ ref: string; at: Pt; uuid: string; sheet: string }>;
}
type ReadSheet = (file: string) => Promise<string | undefined>;

/** Read a design's netlist. `rootFile` is the root sheet's name; sheets are asked for by their path beside it. */
export async function schematicNetlist(rootFile: string, project: string, read: ReadSheet): Promise<Netlist> {
  const d = await readSchematicDesign(rootFile, project, read);
  const n = d.unnumbered.length;
  if (n) throw new NetlistError(`${n === 1 ? 'A part has' : `${n} parts have`} no number yet (${[...new Set(d.unnumbered.map((u) => u.value))].slice(0, 4).join(', ')}). In the schematic, press Number parts first.`);
  if (d.clashes.length) throw new NetlistError(`Two parts share the same reference: ${[...new Set(d.clashes.map((c) => c.ref))].slice(0, 6).join(', ')}. In the schematic, give each part its own number first.`);
  return d.netlist;
}

/** Everything the netlist and the electrical check need, from every sheet. */
export async function readSchematicDesign(rootFile: string, project: string, read: ReadSheet): Promise<SchematicDesign> {
  const sheets = await openSheets(rootFile, project, read);
  const aliases = new Map<string, string[]>();
  for (const s of sheets) for (const a of children(s.root, 'bus_alias')) aliases.set(atomAt(a, 1) ?? '', (child(a, 'members') ?? []).slice(1).flatMap((m) => (isList(m) ? [] : [m.atom])));

  const nets = new Union();
  const drivers: Array<Driver & { key: string }> = [];
  const nodes: Array<{ key: string; owner: string; node: NetlistNode }> = [];
  const pinNames = new Map<string, number>();
  const components = new Map<string, NetlistComponent>();
  const unitsSeen = new Set<string>();
  /** The unit each part's link names: its lowest. */
  const linkedUnit = new Map<string, number>();
  /** Every unit's link, for each part. */
  const paths = new Map<string, string[]>();
  const unnumbered: SchematicDesign['unnumbered'] = [];
  const clashes: SchematicDesign['clashes'] = [];
  const pins: DesignPin[] = [];
  const ports: DesignPin[] = [];
  const parts = new Map<string, SchematicDesign['parts'][number]>();
  const flags: string[] = [];

  /** Names of nets in one sheet, over all sheets, and of a sheet's own connected group. */
  const local = (s: Sheet, name: string) => `${s.i}@L:${name}`;
  const port = (s: number, name: string) => `${s}@H:${name}`;
  const at = (s: Sheet, p: Pt) => {
    const n = s.con.netAt.get(ptKey(p));
    return n === undefined ? undefined : `${s.i}#${n}`;
  };

  let next = 1;
  const childOf = new Map<string, number>();
  // Sheets were listed depth first, so each sheet symbol's own sheet follows in the same order.
  const number = (s: Sheet): void => {
    for (const v of s.view.items) {
      if (v.kind !== 'sheet' || !v.sheetFile) continue;
      const c = next++;
      childOf.set(`${s.i}/${v.uuid}`, c);
      number(sheets[c]!);
    }
  };
  number(sheets[0]!);

  for (const s of sheets) {
    const libs = embeddedLibs(s.root);
    const lib = new Map<ItemView, SExpr[] | undefined>();
    for (const e of children(s.root, 'symbol')) {
      const v = s.view.byUuid.get(uuidOf(e) ?? '');
      if (v) lib.set(v, libs.get(atomAt(child(e, 'lib_name'), 1) ?? v.libId ?? '') ?? libs.get(v.libId ?? ''));
    }
    const netOfPin = new Map<string, string>();
    s.con.nets.forEach((n, i) => n.pins.forEach((p) => netOfPin.set(`${p.uuid}:${p.number}`, `${s.i}#${i}`)));

    const noConnects = new Set(s.view.items.filter((v) => v.kind === 'no_connect' && v.at).map((v) => ptKey(v.at!)));

    for (const v of s.view.items) {
      if (v.kind === 'symbol') {
        const here = { at: v.at ?? { x: 0, y: 0 }, uuid: v.uuid, sheet: s.path };
        if (v.power) {
          // A local power symbol names its net in its own sheet only.
          const isLocal = atomAt(child(lib.get(v) ?? [], 'power'), 1) === 'local';
          for (const p of v.pins ?? []) {
            const key = at(s, p.at);
            if (key && p.type === 'power_out') flags.push(key);
            if (!key || p.type !== 'power_in') continue;
            ports.push({ net: key, ref: v.ref ?? '', pin: p.number, name: v.value ?? '', type: p.type, at: p.at, uuid: v.uuid, sheet: s.path, flagged: false });
            const name = escaped(v.value ?? '');
            nets.join(key, isLocal ? local(s, name) : `G:${name}`);
            // A label with the power port's name, in the same sheet, is on its net too.
            if (!isLocal) nets.join(key, local(s, name));
            drivers.push({ key, rank: isLocal ? RANK.localPower : RANK.power, depth: s.depth, name: isLocal ? s.names + name : name });
          }
          continue;
        }
        const ref = v.ref ?? '';
        if (!ref || ref.startsWith('#')) {
          // Power ports from old libraries: a hidden power pin names the net, with no "power" mark.
          for (const p of v.pins ?? []) {
            const key = at(s, p.at);
            if (!key || !p.hidden || p.type !== 'power_in') continue;
            nets.join(key, `G:${escaped(p.name)}`);
            nets.join(key, local(s, escaped(p.name)));
            drivers.push({ key, rank: RANK.power, depth: s.depth, name: escaped(p.name) });
          }
          continue;
        }
        if (!parts.has(ref)) parts.set(ref, { ref, value: v.value ?? '', footprint: v.footprint ?? '', dnp: !!v.dnp, inBom: v.inBom !== false });
        if (v.onBoard === false) continue;
        const unitKey = `${ref}|${v.unit}`;
        if (/\?$/.test(ref)) unnumbered.push({ value: v.value || ref, ...here });
        else if (unitsSeen.has(unitKey) || (components.has(ref) && components.get(ref)!.libId !== v.libId)) clashes.push({ ref, ...here });
        unitsSeen.add(unitKey);
        const known = components.get(ref);
        paths.set(ref, [...(paths.get(ref) ?? []), `${s.uuids}${v.uuid}`]);
        const unit = v.unit ?? 1;
        if (!known || unit < linkedUnit.get(ref)!) {
          linkedUnit.set(ref, unit);
          components.set(ref, {
            ref,
            // A value may name one of the part's own fields: "${SIM.PARAMS}".
            value: (v.value ?? '').replace(/\$\{([^}]+)\}/g, (all, f: string) => v.fields?.find((x) => x.name.toUpperCase() === f.toUpperCase() && x.name !== 'Value')?.value ?? all),
            footprint: v.footprint || known?.footprint || '',
            libId: v.libId ?? '',
            description: v.fields?.find((f) => f.name === 'Description')?.value ?? '',
            path: `${s.uuids}${v.uuid}`,
            sheetname: s.sheetname,
            sheetfile: s.file,
          });
        } else if (!known.footprint && v.footprint) known.footprint = v.footprint;
        /** "U1A": the part and its unit, as nets named after a pin say it. */
        const owner = (v.units ?? 1) > 1 ? `${ref}${unitLetters(unit)}` : ref;
        for (const p of v.pins ?? []) {
          const key = netOfPin.get(`${v.uuid}:${p.number}`) ?? (p.hidden && p.type === 'power_in' ? undefined : at(s, p.at));
          if (!key) continue;
          if (p.hidden && p.type === 'power_in') {
            nets.join(key, `G:${escaped(p.name)}`);
            drivers.push({ key, rank: RANK.power, depth: s.depth, name: escaped(p.name) });
          }
          const nameKey = `${owner}|${p.name === '~' ? '' : p.name}`;
          pinNames.set(nameKey, (pinNames.get(nameKey) ?? 0) + 1);
          pins.push({ net: key, ref, pin: p.number, name: p.name === '~' ? '' : p.name, type: p.type, at: p.at, uuid: v.uuid, sheet: s.path, flagged: noConnects.has(ptKey(p.at)) });
          nodes.push({ key, owner, node: { ref, pin: p.number, pinfunction: p.name === '~' ? '' : p.name, pintype: p.type } });
        }
      } else if ((v.kind === 'label' || v.kind === 'global_label' || v.kind === 'hierarchical_label') && !busMembers(v.text ?? '', aliases)) {
        const key = at(s, v.at!);
        const name = escaped(v.text ?? '');
        if (!key) continue;
        if (v.kind === 'global_label') {
          nets.join(key, `G:${name}`);
          drivers.push({ key, rank: RANK.global, depth: s.depth, name });
        } else {
          // A label and a hierarchical label of one name are one net within their sheet.
          nets.join(key, local(s, name));
          if (v.kind === 'hierarchical_label') nets.join(key, port(s.i, name));
          drivers.push({ key, rank: v.kind === 'label' ? RANK.local : RANK.hier, depth: s.depth, name: s.names + name });
        }
      }
    }

    // Sheet pins: joined to the hierarchical label of the same name in the sheet they open.
    const busPins: Array<{ p: Pt; name: string; sheet: number }> = [];
    for (const e of children(s.root, 'sheet')) {
      const c = childOf.get(`${s.i}/${uuidOf(e)}`);
      if (c === undefined) continue;
      for (const pin of children(e, 'pin')) {
        const name = escaped(atomAt(pin, 1) ?? '');
        const p = { x: numAt(child(pin, 'at'), 1) ?? 0, y: numAt(child(pin, 'at'), 2) ?? 0 };
        if (busMembers(name, aliases)) {
          busPins.push({ p, name, sheet: c });
          continue;
        }
        const key = at(s, p);
        if (!key) continue;
        nets.join(key, port(c, name));
        drivers.push({ key, rank: RANK.sheetPin, depth: s.depth, name: s.names + name });
      }
    }

    // Buses: every name on one bus stands for the same wires, member by member.
    const buses = s.view.items.filter((v) => v.kind === 'bus' && v.a && v.b);
    const group = new Union();
    const junctions = s.view.items.filter((v) => v.kind === 'junction');
    for (const [i, b] of buses.entries()) {
      group.join(b.uuid, b.uuid);
      for (const o of buses.slice(i + 1)) {
        const ends = samePt(b.a!, o.a!) || samePt(b.a!, o.b!) || samePt(b.b!, o.a!) || samePt(b.b!, o.b!);
        if (ends || junctions.some((j) => touches(j.at!, b) && touches(j.at!, o))) group.join(b.uuid, o.uuid);
      }
    }
    const busAt = (p: Pt) => {
      const b = buses.find((x) => touches(p, x));
      return b ? group.find(b.uuid) : ptKey(p);
    };
    const named = new Map<string, string[][]>();
    const name = (bus: string, keys: string[]) => void named.set(bus, [...(named.get(bus) ?? []), keys]);
    for (const v of s.view.items) {
      if (v.kind !== 'label' && v.kind !== 'global_label' && v.kind !== 'hierarchical_label') continue;
      const text = escaped(v.text ?? '');
      const members = busMembers(text, aliases);
      if (!members) continue;
      name(busAt(v.at!), members.map((m) => (v.kind === 'global_label' ? `G:${m}` : local(s, m))));
      // From outside, a bus in a hierarchical label is reached through the sheet pin, wire by wire.
      if (v.kind === 'hierarchical_label') members.forEach((m, i) => nets.join(local(s, m), port(s.i, `${text}|${i}`)));
      members.forEach((m) => drivers.push({ key: v.kind === 'global_label' ? `G:${m}` : local(s, m), rank: v.kind === 'global_label' ? RANK.global : v.kind === 'label' ? RANK.local : RANK.hier, depth: s.depth, name: v.kind === 'global_label' ? m : s.names + m }));
    }
    // A bus with no label of its own takes its wires' names from the sheet pin it leaves.
    for (const b of busPins) if (!named.has(busAt(b.p))) name(busAt(b.p), busMembers(b.name, aliases)!.map((m) => local(s, m)));
    for (const b of busPins) name(busAt(b.p), busMembers(b.name, aliases)!.map((_, i) => port(b.sheet, `${b.name}|${i}`)));
    for (const lists of named.values()) for (const l of lists.slice(1)) l.forEach((k, i) => lists[0]![i] !== undefined && nets.join(lists[0]![i]!, k));
  }

  // Gather each net's pins, and the strongest name on it.
  const best = new Map<string, Driver>();
  for (const d of drivers) {
    const r = nets.find(d.key);
    const b = best.get(r);
    if (!b || d.rank < b.rank || (d.rank === b.rank && (d.depth < b.depth || (d.depth === b.depth && d.name < b.name)))) best.set(r, d);
  }
  const grouped = new Map<string, Array<NetlistNode & { owner: string }>>();
  const taken = new Set<string>();
  for (const n of nodes) {
    const r = nets.find(n.key);
    const list = grouped.get(r) ?? [];
    const once = `${r}|${n.node.ref}|${n.node.pin}`;
    if (!taken.has(once)) list.push({ ...n.node, owner: n.owner });
    taken.add(once);
    grouped.set(r, list);
  }
  const natural = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });
  const out: Netlist['nets'] = [];
  for (const [r, list] of grouped) {
    list.sort((a, b) => natural(a.ref, b.ref) || natural(a.pin, b.pin));
    let fullName = best.get(r)?.name;
    if (fullName === undefined) {
      const alone = list.length === 1;
      const names = list.map((n) => {
        const plain = !n.pinfunction || n.pinfunction === n.pin;
        const shared = (pinNames.get(`${n.owner}|${n.pinfunction}`) ?? 0) > 1;
        const pad = `Pad${n.pin}`;
        return { weak: plain || shared, name: `${alone ? 'unconnected' : 'Net'}-(${n.owner}-${plain ? pad : alone || shared ? `${n.pinfunction}-${pad}` : n.pinfunction})` };
      });
      names.sort((a, b) => Number(a.weak) - Number(b.weak) || (a.name < b.name ? -1 : 1));
      fullName = names[0]!.name.replace(/\//g, '{slash}');
    }
    out.push({ name: fullName.replace(/^\//, ''), fullName, nodes: list.map(({ owner: _, ...n }) => ({ ...n, pinfunction: cleanPinName(n.pinfunction, n.pin) })) });
  }
  out.sort((a, b) => natural(a.name, b.name));
  const netlist = { components: [...components.values()].map((c) => ((paths.get(c.ref)?.length ?? 0) > 1 ? { ...c, paths: paths.get(c.ref)! } : c)).sort((a, b) => natural(a.ref, b.ref)), nets: out };
  return {
    netlist,
    parts: [...parts.values()],
    pins: pins.map((p) => ({ ...p, net: nets.find(p.net) })),
    ports: ports.map((p) => ({ ...p, net: nets.find(p.net) })),
    powered: new Set(flags.map((k) => nets.find(k))),
    labels: new Map([...best].map(([k, d]) => [k, d.name.replace(/^\//, '').replace(/\{slash\}/g, '/')])),
    unnumbered,
    clashes,
  };
}
