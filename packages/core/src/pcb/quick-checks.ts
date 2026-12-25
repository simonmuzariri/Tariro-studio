/**
 * The electrical and design checks made in the page, for where there is no PCB engine (Tariro Studio
 * online). They find the mistakes that matter most while designing; the engine's own checks, which know
 * more rules, are still the ones to run before a board is made.
 */
import { explainViolation, type CheckItem, type CheckReport, type Netlist, type Violation } from './checks.js';
import { buildBoardView, parseBoard } from './layout/board.js';
import { DRC_TITLES, runDrc } from './layout/drc.js';
import { planBoardUpdate, syncNetlist } from './layout/sync.js';
import type { BoardInfo, DesignRules } from './manufacturing.js';
import type { DesignPin, SchematicDesign } from './netlist.js';

/** The schematic and the board disagree. */
const PARITY = new Set(['missing_footprint', 'extra_footprint', 'net_conflict', 'footprint_symbol_mismatch', 'not_compared']);

function report(kind: 'erc' | 'drc', violations: Violation[]): CheckReport {
  const errors = violations.filter((v) => v.severity === 'error');
  const unconnected = violations.filter((v) => v.type === 'unconnected_items').length;
  return { kind, violations, errors: errors.length, warnings: violations.length - errors.length, unconnected, parity: violations.filter((v) => PARITY.has(v.type)).length, ruleErrors: errors.filter((v) => v.type !== 'unconnected_items' && !PARITY.has(v.type)).length };
}

/** Pins that set a level, and pins that feed power. */
const DRIVES = new Set(['output', 'power_out', 'passive', 'tri_state', 'bidirectional']);
/** Two of these on one net fight each other. */
const FIGHTS = new Set(['output', 'power_out']);

/** The electrical rules check of a schematic read by `readSchematicDesign`. */
export function quickErc(d: SchematicDesign): CheckReport {
  const out: Violation[] = [];
  const plain = (s: string) => s.replace(/[~_^]\{([^}]*)\}/g, '$1');
  const item = (p: DesignPin): CheckItem => ({ description: p.ref.startsWith('#') ? `Power port ${plain(p.name)}` : `${p.ref} pin ${p.pin}${p.name && p.name !== p.pin ? ` (${plain(p.name)})` : ''}`, x: p.at.x, y: p.at.y, uuid: p.uuid });
  const say = (type: string, severity: 'error' | 'warning', description: string, sheet: string, items: CheckItem[], explanation = explainViolation(type)) => out.push({ type, severity, description, items, explanation, sheet });

  for (const u of d.unnumbered) say('unannotated', 'error', `${u.value} has no number yet`, u.sheet, [{ description: u.value, x: u.at.x, y: u.at.y, uuid: u.uuid }], 'Every part needs its own reference (R1, U2) before a board can be made. Press Number parts.');
  for (const c of d.clashes) say('duplicate_reference', 'error', `The reference ${c.ref} is used twice`, c.sheet, [{ description: c.ref, x: c.at.x, y: c.at.y, uuid: c.uuid }], 'Two parts with one reference become one part on the board. Give one of them another number.');

  const ports = new Map(d.ports.map((p) => [p.net, p]));
  const nets = new Map<string, DesignPin[]>();
  for (const p of d.pins) nets.set(p.net, [...(nets.get(p.net) ?? []), p]);
  for (const [net, all] of nets) {
    // One pin of a part drawn twice (or stacked pins) counts once.
    const pins = all.filter((p, i) => all.findIndex((q) => q.uuid === p.uuid && q.at.x === p.at.x && q.at.y === p.at.y) === i);
    const label = d.labels.get(net);
    const name = label ? ` on ${plain(label)}` : '';
    if (pins.length === 1) {
      const p = pins[0]!;
      if (p.flagged || p.type === 'no_connect' || p.type === 'free') continue;
      if (label === undefined) say('pin_not_connected', 'error', `${p.ref} pin ${p.pin} is not connected`, p.sheet, [item(p)]);
      else if (p.type !== 'power_in') say('single_pin_net', 'warning', `${plain(label)} reaches only one pin`, p.sheet, [item(p)], 'A label or power port is on this pin, but nothing else has the same name. Check the spelling, or connect the other end.');
    }
    const flagged = pins.find((p) => p.flagged);
    if (flagged && pins.length > 1) say('no_connect_connected', 'warning', `${flagged.ref} pin ${flagged.pin} has a no-connect flag but is connected`, flagged.sheet, [item(flagged)]);
    const fights = all.filter((p) => FIGHTS.has(p.type));
    const other = fights.find((p) => p.ref !== fights[0]?.ref);
    if (other) say('pin_to_pin', 'error', `Two outputs are joined${name}`, fights[0]!.sheet, [item(fights[0]!), item(other)]);
    if (d.powered.has(net)) continue;
    // One problem for each net that nothing feeds: its power if it has any, else its input.
    const power = pins.find((p) => p.type === 'power_in' && !p.flagged) ?? (pins.length ? ports.get(net) : undefined);
    const input = pins.find((p) => p.type === 'input');
    // Alone and unnamed, it was already reported as not connected.
    if (power && (pins.length > 1 || label !== undefined) && !all.some((p) => p.type === 'power_out')) say('power_pin_not_driven', 'error', `Nothing marks where the power comes from${name}`, power.sheet, [item(power)]);
    else if (input && pins.length > 1 && !all.some((p) => DRIVES.has(p.type))) say('pin_not_driven', 'error', `Nothing drives ${input.ref} pin ${input.pin}${name}`, input.sheet, [item(input)]);
  }
  const order = { error: 0, warning: 1, info: 2, exclusion: 3 };
  return report('erc', out.sort((a, b) => order[a.severity] - order[b.severity]));
}

/**
 * The design rules check of a board file, as the board editor makes it while drawing, and whether the
 * board matches its schematic: `schematic` is its netlist, or why it could not be read.
 */
export function quickDrc(boardText: string, rules: DesignRules, schematic: Netlist | { error: string }): CheckReport {
  const view = buildBoardView(parseBoard(boardText));
  const name = new Map(view.footprints.map((f) => [f.uuid, f.ref]));
  const r = runDrc(view, { rules });
  const parity: Violation[] = [];
  const differs = (type: string, severity: 'error' | 'warning', description: string, ref = '', explanation = explainViolation(type)) => {
    const fp = view.footprints.find((f) => f.ref === ref);
    parity.push({ type, severity, description, items: [{ description: ref || description, ...(fp ? { x: fp.at.x, y: fp.at.y, uuid: fp.uuid } : {}) }], explanation });
  };
  if ('error' in schematic) differs('not_compared', 'warning', 'The board could not be compared with the schematic', '', schematic.error);
  else {
    const plan = planBoardUpdate(view, syncNetlist(schematic));
    for (const c of plan.add) differs('missing_footprint', 'error', `${c.ref} is not on the board`, c.ref);
    for (const ref of plan.noFootprint) differs('footprint_symbol_mismatch', 'warning', `${ref} has no footprint chosen, so it cannot go on the board`, ref, 'Select the part in the schematic and choose its footprint.');
    for (const f of plan.remove) differs('extra_footprint', 'warning', `${f.ref} is not in the schematic`, f.ref);
    for (const f of plan.footprints) differs('footprint_symbol_mismatch', 'warning', `${f.fp.ref} has another footprint in the schematic`, f.fp.ref);
    for (const v of plan.values) differs('footprint_symbol_mismatch', 'warning', `${v.fp.ref} has another value in the schematic`, v.fp.ref);
    for (const p of plan.padChanges) differs('net_conflict', 'error', `${p.ref} pad ${p.pad} is on another net in the schematic`, p.ref);
  }
  return report(
    'drc',
    [...r.violations.map((v): Violation => ({
      type: v.code,
      severity: v.severity,
      description: DRC_TITLES[v.code] ?? v.message,
      items: [{ description: v.message, x: v.at.x, y: v.at.y, ...(name.has(v.keys[0] ?? '') ? { uuid: v.keys[0]! } : {}) }],
      explanation: explainViolation(v.code),
    })), ...parity],
  );
}

/** What a board is made of, measured from its file. */
export function quickBoardInfo(boardText: string): BoardInfo {
  const v = buildBoardView(parseBoard(boardText));
  const all = v.outline.loops.flat();
  const span = (k: 'x' | 'y') => (all.length ? Math.max(...all.map((p) => p[k])) - Math.min(...all.map((p) => p[k])) : null);
  const pads = v.footprints.flatMap((f) => f.pads);
  const drills = new Map<string, BoardInfo['drills'][number]>();
  const hole = (w: number, h: number, plated: boolean) => {
    const d = { diameterMm: Math.min(w, h), count: 0, plated, slot: Math.abs(w - h) > 1e-6 };
    const k = `${d.diameterMm}|${plated}|${d.slot}`;
    drills.set(k, { ...d, count: (drills.get(k)?.count ?? 0) + 1 });
  };
  for (const p of pads) if (p.drill) hole(p.drill.w, p.drill.h, p.kind !== 'np_thru_hole');
  for (const x of v.vias) hole(x.drill, x.drill, true);
  const least = (n: number[]) => (n.length ? Math.min(...n) : null);
  return {
    hasOutline: v.outline.loops.length > 0,
    widthMm: span('x'),
    heightMm: span('y'),
    thicknessMm: v.thickness,
    copperLayers: v.copper,
    minTrackMm: least(v.tracks.map((t) => t.width)),
    minClearanceMm: null,
    minDrillMm: least([...drills.values()].map((d) => d.diameterMm)),
    pads: { tht: pads.filter((p) => p.kind === 'thru_hole').length, smd: pads.filter((p) => p.kind === 'smd' || p.kind === 'connect').length, npth: pads.filter((p) => p.kind === 'np_thru_hole').length },
    vias: { through: v.vias.filter((x) => x.type === 'through').length, blind: v.vias.filter((x) => x.type === 'blind').length, buried: 0, micro: v.vias.filter((x) => x.type === 'micro').length },
    components: { front: v.footprints.filter((f) => f.side === 'top').length, back: v.footprints.filter((f) => f.side === 'bottom').length },
    drills: [...drills.values()].sort((a, b) => a.diameterMm - b.diameterMm),
    tracks: v.tracks.length,
  };
}

/** One row of a CSV file. A cell that a spreadsheet would run as a formula is kept as text. */
const row = (cells: Array<string | number>) => cells.map((c) => (typeof c === 'number' ? String(c) : `"${(/^[=@\t\r]|^[+-](?![\d.])/.test(c) ? `'${c}` : c).replace(/"/g, '""')}"`)).join(',');
const byRef = (a: { ref: string }, b: { ref: string }) => a.ref.localeCompare(b.ref, 'en', { numeric: true });

/** The bill of materials: parts of one value and footprint on one line. */
export function bomCsv(d: SchematicDesign): string {
  const lines = new Map<string, SchematicDesign['parts']>();
  for (const p of [...d.parts].sort(byRef)) if (p.inBom) lines.set(`${p.value}|${p.footprint}|${p.dnp}`, [...(lines.get(`${p.value}|${p.footprint}|${p.dnp}`) ?? []), p]);
  return `${[row(['Refs', 'Value', 'Footprint', 'Qty', 'DNP']), ...[...lines.values()].map((l) => row([l.map((p) => p.ref).join(','), l[0]!.value, l[0]!.footprint, l.length, l[0]!.dnp ? 'DNP' : '']))].join('\n')}\n`;
}

/** Where a machine places each part: millimetres, Y upwards, as manufacturers expect. */
export function positionsCsv(boardText: string): string {
  const v = buildBoardView(parseBoard(boardText));
  const n = (x: number) => Number(x.toFixed(4)) + 0;
  const parts = v.footprints.filter((f) => !f.attrs.includes('exclude_from_pos_files') && !f.dnp).sort(byRef);
  return `${[row(['Ref', 'Val', 'Package', 'PosX', 'PosY', 'Rot', 'Side']), ...parts.map((f) => row([f.ref, f.value, f.lib.split(':').pop() ?? '', n(f.at.x), n(-f.at.y), n(f.angle), f.side]))].join('\n')}\n`;
}
