/**
 * Manufacturing: board facts, design rules, the readiness gate before files go to a manufacturer,
 * and Omorfo Tech Labs' PCB ordering data (capabilities, order specifications, statuses).
 *
 * Pure code, shared by the desktop app (main and renderer) and the Tariro server, so the app and the
 * server validate orders with the same rules.
 *
 * Nothing here invents a manufacturing capability, price or delivery time: Omorfo's capabilities are
 * data that its staff enter on the server, and they start empty (orders closed).
 */
import { z } from 'zod';

// ───────────────────────── board facts ─────────────────────────

export const BoardInfoSchema = z.object({
  hasOutline: z.boolean(),
  widthMm: z.number().nullable(),
  heightMm: z.number().nullable(),
  thicknessMm: z.number().nullable(),
  copperLayers: z.array(z.string()),
  minTrackMm: z.number().nullable(),
  minClearanceMm: z.number().nullable(),
  minDrillMm: z.number().nullable(),
  pads: z.object({ tht: z.number().int(), smd: z.number().int(), npth: z.number().int() }),
  vias: z.object({ through: z.number().int(), blind: z.number().int(), buried: z.number().int(), micro: z.number().int() }),
  components: z.object({ front: z.number().int(), back: z.number().int() }),
  drills: z.array(z.object({ diameterMm: z.number(), count: z.number().int(), plated: z.boolean(), slot: z.boolean() })),
  tracks: z.number().int(),
});
export type BoardInfo = z.infer<typeof BoardInfoSchema>;

/** "1.6000 mm" → 1.6; anything else → null. */
const mm = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const m = typeof v === 'string' ? /^\s*(-?\d+(?:\.\d+)?)\s*mm\b/.exec(v) : null;
  return m ? Number(m[1]) : null;
};
const int = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : 0);

/**
 * Board facts from `kicad-cli pcb export stats --format json` (KiCad 9+), the copper layers the
 * board declares, and the number of track segments in the board file.
 */
export function parseBoardStats(json: string, copperLayers: string[], tracks: number): BoardInfo {
  const d = JSON.parse(json) as Record<string, Record<string, unknown> | unknown[] | undefined>;
  const b = (d['board'] ?? {}) as Record<string, unknown>;
  const pads = (d['pads'] ?? {}) as Record<string, unknown>;
  const vias = (d['vias'] ?? {}) as Record<string, unknown>;
  const comps = ((d['components'] as Record<string, unknown> | undefined)?.['total'] ?? {}) as Record<string, unknown>;
  const holes = Array.isArray(d['drill_holes']) ? (d['drill_holes'] as Array<Record<string, unknown>>) : [];
  const drills = holes
    .map((h) => {
      const x = mm(h['x_size']);
      const y = mm(h['y_size']);
      return { diameterMm: Math.min(x ?? 0, y ?? x ?? 0), count: int(h['count']), plated: h['plated'] === true, slot: x !== null && y !== null && Math.abs(x - y) > 1e-6 };
    })
    .filter((h) => h.diameterMm > 0);
  return {
    hasOutline: b['has_outline'] === true,
    widthMm: mm(b['width']),
    heightMm: mm(b['height']),
    thicknessMm: mm(b['board_thickness']),
    copperLayers,
    minTrackMm: mm(b['min_track_width']),
    minClearanceMm: mm(b['min_track_clearance']),
    minDrillMm: mm(b['min_drill_diameter']) ?? (drills.length ? Math.min(...drills.map((h) => h.diameterMm)) : null),
    pads: { tht: int(pads['through_hole']), smd: int(pads['smd']), npth: int(pads['npth']) },
    vias: { through: int(vias['through']), blind: int(vias['blind']), buried: int(vias['buried']), micro: int(vias['micro']) },
    components: { front: int(comps['front']), back: int(comps['back']) },
    drills,
    tracks,
  };
}

// ───────────────────────── design rules (.kicad_pro) ─────────────────────────

/** The board's minimum rules and the Default net class, in millimetres. */
export const DesignRulesSchema = z.object({
  minTrackMm: z.number().min(0.01).max(10),
  minClearanceMm: z.number().min(0.01).max(10),
  minViaDiameterMm: z.number().min(0.05).max(10),
  minViaAnnularMm: z.number().min(0.01).max(5),
  minHoleMm: z.number().min(0.05).max(10),
  minHoleToHoleMm: z.number().min(0).max(10),
  edgeClearanceMm: z.number().min(0).max(10),
  silkClearanceMm: z.number().min(0).max(10),
  netclass: z.object({
    trackMm: z.number().min(0.01).max(10),
    clearanceMm: z.number().min(0.01).max(10),
    viaDiameterMm: z.number().min(0.05).max(10),
    viaDrillMm: z.number().min(0.05).max(10),
    diffPairWidthMm: z.number().min(0.01).max(10),
    diffPairGapMm: z.number().min(0.01).max(10),
  }),
});
export type DesignRules = z.infer<typeof DesignRulesSchema>;

/** KiCad's own defaults for rules a project file leaves out (KiCad 8–10). */
const KICAD_RULE_DEFAULTS: Record<string, number> = {
  min_track_width: 0,
  min_clearance: 0,
  min_via_diameter: 0.5,
  min_via_annular_width: 0.1,
  min_through_hole_diameter: 0.3,
  min_hole_to_hole: 0.25,
  min_copper_edge_clearance: 0.5,
  min_silk_clearance: 0,
};
const NETCLASS_DEFAULTS = { track_width: 0.2, clearance: 0.2, via_diameter: 0.6, via_drill: 0.3, diff_pair_width: 0.2, diff_pair_gap: 0.25 };

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** Read the rules from a .kicad_pro file's JSON text. */
export function readDesignRules(proJson: string): DesignRules {
  const pro = JSON.parse(proJson) as Record<string, unknown>;
  const rules = (((pro['board'] as Record<string, unknown> | undefined)?.['design_settings'] as Record<string, unknown> | undefined)?.['rules'] ?? {}) as Record<string, unknown>;
  const classes = ((pro['net_settings'] as Record<string, unknown> | undefined)?.['classes'] ?? []) as Array<Record<string, unknown>>;
  const def = classes.find((c) => c['name'] === 'Default') ?? {};
  const r = (k: string) => num(rules[k], KICAD_RULE_DEFAULTS[k]!);
  const n = (k: keyof typeof NETCLASS_DEFAULTS) => num(def[k], NETCLASS_DEFAULTS[k]);
  return {
    minTrackMm: r('min_track_width'),
    minClearanceMm: r('min_clearance'),
    minViaDiameterMm: r('min_via_diameter'),
    minViaAnnularMm: r('min_via_annular_width'),
    minHoleMm: r('min_through_hole_diameter'),
    minHoleToHoleMm: r('min_hole_to_hole'),
    edgeClearanceMm: r('min_copper_edge_clearance'),
    silkClearanceMm: r('min_silk_clearance'),
    netclass: {
      trackMm: n('track_width'),
      clearanceMm: n('clearance'),
      viaDiameterMm: n('via_diameter'),
      viaDrillMm: n('via_drill'),
      diffPairWidthMm: n('diff_pair_width'),
      diffPairGapMm: n('diff_pair_gap'),
    },
  };
}

/** Problems with a set of rules that would make KiCad's rules contradict each other. */
export function designRuleProblems(r: DesignRules): string[] {
  const out: string[] = [];
  if (r.netclass.trackMm < r.minTrackMm) out.push(`The default track width (${r.netclass.trackMm} mm) is below the minimum track width (${r.minTrackMm} mm).`);
  if (r.netclass.clearanceMm < r.minClearanceMm) out.push(`The default clearance (${r.netclass.clearanceMm} mm) is below the minimum clearance (${r.minClearanceMm} mm).`);
  if (r.netclass.viaDrillMm >= r.netclass.viaDiameterMm) out.push('The via drill must be smaller than the via diameter.');
  if (r.netclass.viaDiameterMm < r.minViaDiameterMm) out.push(`The default via diameter (${r.netclass.viaDiameterMm} mm) is below the minimum via diameter (${r.minViaDiameterMm} mm).`);
  if (r.netclass.viaDrillMm < r.minHoleMm) out.push(`The default via drill (${r.netclass.viaDrillMm} mm) is below the minimum hole (${r.minHoleMm} mm).`);
  if ((r.netclass.viaDiameterMm - r.netclass.viaDrillMm) / 2 < r.minViaAnnularMm - 1e-9) out.push(`The default via's ring ((diameter − drill) / 2) is below the minimum annular width (${r.minViaAnnularMm} mm).`);
  return out;
}

/** Write rules into a .kicad_pro file's JSON text, keeping everything else in it. */
export function writeDesignRules(proJson: string, r: DesignRules): string {
  const pro = JSON.parse(proJson) as Record<string, unknown>;
  const board = (pro['board'] ??= {}) as Record<string, unknown>;
  const ds = (board['design_settings'] ??= {}) as Record<string, unknown>;
  const rules = (ds['rules'] ??= {}) as Record<string, unknown>;
  Object.assign(rules, {
    min_track_width: r.minTrackMm,
    min_clearance: r.minClearanceMm,
    min_via_diameter: r.minViaDiameterMm,
    min_via_annular_width: r.minViaAnnularMm,
    min_through_hole_diameter: r.minHoleMm,
    min_hole_to_hole: r.minHoleToHoleMm,
    min_copper_edge_clearance: r.edgeClearanceMm,
    min_silk_clearance: r.silkClearanceMm,
  });
  const ns = (pro['net_settings'] ??= {}) as Record<string, unknown>;
  const classes = (Array.isArray(ns['classes']) ? ns['classes'] : (ns['classes'] = [])) as Array<Record<string, unknown>>;
  let def = classes.find((c) => c['name'] === 'Default');
  if (!def) classes.unshift((def = { name: 'Default' }));
  Object.assign(def, {
    track_width: r.netclass.trackMm,
    clearance: r.netclass.clearanceMm,
    via_diameter: r.netclass.viaDiameterMm,
    via_drill: r.netclass.viaDrillMm,
    diff_pair_width: r.netclass.diffPairWidthMm,
    diff_pair_gap: r.netclass.diffPairGapMm,
  });
  return `${JSON.stringify(pro, null, 2)}\n`;
}

// ───────────────────────── Omorfo's capabilities ─────────────────────────

const Option = z.string().min(1).max(60);
/** What Omorfo Tech Labs makes. Entered by its staff on the server; nothing is assumed. */
export const ManufacturingCapabilitiesSchema = z.object({
  /** Orders are accepted only when this is on and every list below has at least one entry. */
  open: z.boolean(),
  layers: z.array(z.number().int().min(1).max(32)).max(16),
  thicknessMm: z.array(z.number().min(0.2).max(5)).max(16),
  copperOz: z.array(z.number().min(0.25).max(6)).max(8),
  maskColours: z.array(Option).max(16),
  silkColours: z.array(Option).max(8),
  finishes: z.array(Option).max(12),
  delivery: z.array(Option).max(12),
  /** Countries shipped to; empty with `open` = nowhere yet. */
  destinations: z.array(Option).max(250),
  minTrackMm: z.number().min(0.01).max(5).nullable(),
  minClearanceMm: z.number().min(0.01).max(5).nullable(),
  minDrillMm: z.number().min(0.05).max(5).nullable(),
  minViaDiameterMm: z.number().min(0.05).max(5).nullable(),
  minEdgeClearanceMm: z.number().min(0).max(5).nullable(),
  maxWidthMm: z.number().min(5).max(2000).nullable(),
  maxHeightMm: z.number().min(5).max(2000).nullable(),
  minQuantity: z.number().int().min(1).max(100000),
  maxQuantity: z.number().int().min(1).max(1000000),
  /** Shown to customers on the order form (lead times, how quotations work). Staff's own words. */
  notes: z.string().max(2000),
});
export type ManufacturingCapabilities = z.infer<typeof ManufacturingCapabilitiesSchema>;

export const NO_CAPABILITIES: ManufacturingCapabilities = {
  open: false,
  layers: [],
  thicknessMm: [],
  copperOz: [],
  maskColours: [],
  silkColours: [],
  finishes: [],
  delivery: [],
  destinations: [],
  minTrackMm: null,
  minClearanceMm: null,
  minDrillMm: null,
  minViaDiameterMm: null,
  minEdgeClearanceMm: null,
  maxWidthMm: null,
  maxHeightMm: null,
  minQuantity: 1,
  maxQuantity: 1000,
  notes: '',
};

/** Whether orders can be taken, and if not, why (for the order screen). */
export function ordersOpen(c: ManufacturingCapabilities): { open: boolean; reason?: string } {
  if (!c.open) return { open: false, reason: 'Omorfo Tech Labs is not taking PCB orders through the studio yet.' };
  const missing = (
    [
      ['layer counts', c.layers],
      ['board thicknesses', c.thicknessMm],
      ['copper weights', c.copperOz],
      ['solder mask colours', c.maskColours],
      ['silkscreen colours', c.silkColours],
      ['surface finishes', c.finishes],
      ['delivery methods', c.delivery],
      ['destinations', c.destinations],
    ] as Array<[string, unknown[]]>
  )
    .filter(([, v]) => !v.length)
    .map(([n]) => n);
  if (missing.length) return { open: false, reason: `The order form is not set up yet (no ${missing.join(', ')}).` };
  if (c.minQuantity > c.maxQuantity) return { open: false, reason: 'The order form is not set up yet (quantities).' };
  return { open: true };
}

/** The design rules that match Omorfo's minimums, for "Use Omorfo's rules" (null when not given). */
export function rulesFromCapabilities(c: ManufacturingCapabilities, current: DesignRules): DesignRules | null {
  if (c.minTrackMm === null && c.minClearanceMm === null && c.minDrillMm === null && c.minViaDiameterMm === null && c.minEdgeClearanceMm === null) return null;
  const r: DesignRules = { ...current, netclass: { ...current.netclass } };
  if (c.minTrackMm !== null) {
    r.minTrackMm = c.minTrackMm;
    r.netclass.trackMm = Math.max(r.netclass.trackMm, c.minTrackMm);
  }
  if (c.minClearanceMm !== null) {
    r.minClearanceMm = c.minClearanceMm;
    r.netclass.clearanceMm = Math.max(r.netclass.clearanceMm, c.minClearanceMm);
  }
  if (c.minDrillMm !== null) {
    r.minHoleMm = c.minDrillMm;
    r.netclass.viaDrillMm = Math.max(r.netclass.viaDrillMm, c.minDrillMm);
  }
  if (c.minViaDiameterMm !== null) {
    r.minViaDiameterMm = c.minViaDiameterMm;
    r.netclass.viaDiameterMm = Math.max(r.netclass.viaDiameterMm, c.minViaDiameterMm);
  }
  if (c.minEdgeClearanceMm !== null) r.edgeClearanceMm = c.minEdgeClearanceMm;
  if (r.netclass.viaDiameterMm - r.netclass.viaDrillMm < 2 * r.minViaAnnularMm) r.netclass.viaDiameterMm = +(r.netclass.viaDrillMm + 2 * r.minViaAnnularMm).toFixed(3);
  return r;
}

// ───────────────────────── readiness gate ─────────────────────────

export const ReadinessCheckSchema = z.object({
  id: z.string(),
  label: z.string(),
  status: z.enum(['pass', 'fail', 'warn', 'skip']),
  detail: z.string(),
  /** A failed required check blocks "ready for manufacturing". */
  required: z.boolean(),
});
export type ReadinessCheck = z.infer<typeof ReadinessCheckSchema>;

export const ReadinessReportSchema = z.object({
  ready: z.boolean(),
  checks: z.array(ReadinessCheckSchema),
  board: BoardInfoSchema.nullable(),
  /** The package's path relative to the project (only when made), and what is in it. */
  zip: z.string().nullable(),
  files: z.array(z.string()),
  generatedAt: z.string(),
});
export type ReadinessReport = z.infer<typeof ReadinessReportSchema>;

export interface ReadinessInputs {
  board: BoardInfo | null;
  drc: { ruleErrors: number; unconnected: number; parity: number; outlineErrors: number; violationTypes: string[] } | null;
  hasSchematic: boolean;
  rules: DesignRules | null;
  /** The Gerber and drill files written, by name. Null when generation was not reached or failed. */
  outputs: string[] | null;
  outputError?: string;
  /** Why DRC could not run, when it could not. */
  drcError?: string;
  capabilities?: ManufacturingCapabilities | null;
}

const fmt = (n: number) => `${+n.toFixed(3)} mm`;

/**
 * Every check before a board goes to a manufacturer. "Ready" only when every required check passes:
 * the report never calls a board ready when a required check failed or could not run.
 */
export function assessReadiness(i: ReadinessInputs): ReadinessCheck[] {
  const out: ReadinessCheck[] = [];
  const add = (id: string, label: string, status: ReadinessCheck['status'], detail: string, required = true) => out.push({ id, label, status, detail, required });
  const b = i.board;
  const caps = i.capabilities && ordersOpen(i.capabilities).open ? i.capabilities : null;

  // 1. outline
  if (!b) add('outline', 'Board outline', 'fail', 'The board could not be measured.');
  else if (!b.hasOutline || (i.drc?.outlineErrors ?? 0) > 0) add('outline', 'Board outline', 'fail', 'The board has no closed outline on Edge.Cuts. Draw it in the PCB editor (a rectangle or closed shape on the Edge.Cuts layer).');
  else add('outline', 'Board outline', 'pass', `Closed outline, ${fmt(b.widthMm ?? 0)} × ${fmt(b.heightMm ?? 0)}.`);

  // 2–4. DRC
  if (!i.drc) {
    const why = i.drcError ? `DRC could not run: ${i.drcError}` : 'DRC did not run.';
    add('drc', 'Design rules check', 'fail', why);
    add('unrouted', 'Unrouted connections', 'fail', 'Unknown: DRC did not run.');
  } else {
    const other = i.drc.ruleErrors;
    add('drc', 'Design rules check', other > 0 ? 'fail' : 'pass', other > 0 ? `${other} DRC error${other === 1 ? '' : 's'} (${[...new Set(i.drc.violationTypes)].slice(0, 6).join(', ')}). Open the Checks tab to see where.` : 'No DRC errors.');
    add('unrouted', 'Unrouted connections', i.drc.unconnected > 0 ? 'fail' : 'pass', i.drc.unconnected > 0 ? `${i.drc.unconnected} connection${i.drc.unconnected === 1 ? ' is' : 's are'} not routed. Route ${i.drc.unconnected === 1 ? 'it' : 'them'} (or use the autorouter).` : 'Every connection is routed.');
    if (i.hasSchematic) add('parity', 'Schematic and board match', i.drc.parity > 0 ? 'fail' : 'pass', i.drc.parity > 0 ? `${i.drc.parity} difference${i.drc.parity === 1 ? '' : 's'} between the schematic and the board. Run "Update PCB from Schematic" in the PCB editor.` : 'The board matches the schematic.');
    else add('parity', 'Schematic and board match', 'skip', 'No schematic in this project.', false);
  }

  // 5. layers
  if (b) {
    const n = b.copperLayers.length;
    if (n < 1) add('layers', 'Copper layers', 'fail', 'The board declares no copper layers.');
    else if (n > 1 && n % 2) add('layers', 'Copper layers', 'fail', `${n} copper layers: multilayer boards are made with an even number of layers.`);
    else if (caps && !caps.layers.includes(n)) add('layers', 'Copper layers', 'fail', `${n} copper layer${n === 1 ? '' : 's'}: Omorfo Tech Labs makes ${caps.layers.join(', ')}-layer boards.`);
    else add('layers', 'Copper layers', 'pass', `${n} copper layer${n === 1 ? '' : 's'} (${b.copperLayers.join(', ')}).`);
  }

  // 6. drills
  if (b) {
    const minHole = caps?.minDrillMm ?? i.rules?.minHoleMm ?? null;
    if (!b.drills.length) add('drill', 'Drill holes', 'pass', 'No holes.', true);
    else if (minHole !== null && b.minDrillMm !== null && b.minDrillMm + 1e-6 < minHole) add('drill', 'Drill holes', 'fail', `The smallest hole is ${fmt(b.minDrillMm)}, below the ${caps ? 'manufacturer\'s' : 'board\'s'} minimum of ${fmt(minHole)}.`);
    else add('drill', 'Drill holes', 'pass', `${b.drills.reduce((s, d) => s + d.count, 0)} holes, smallest ${b.minDrillMm !== null ? fmt(b.minDrillMm) : 'unknown'}${b.drills.some((d) => d.slot) ? ', with slots' : ''}.`);
  }

  // 7. manufacturer's limits (only with Omorfo's capabilities)
  if (b && caps) {
    const probs: string[] = [];
    if (caps.minTrackMm !== null && b.minTrackMm !== null && b.minTrackMm + 1e-6 < caps.minTrackMm) probs.push(`thinnest track ${fmt(b.minTrackMm)} < ${fmt(caps.minTrackMm)}`);
    if (caps.minClearanceMm !== null && b.minClearanceMm !== null && b.minClearanceMm + 1e-6 < caps.minClearanceMm) probs.push(`closest tracks ${fmt(b.minClearanceMm)} apart < ${fmt(caps.minClearanceMm)}`);
    if (caps.maxWidthMm !== null && b.widthMm !== null && b.widthMm > caps.maxWidthMm) probs.push(`width ${fmt(b.widthMm)} > ${fmt(caps.maxWidthMm)}`);
    if (caps.maxHeightMm !== null && b.heightMm !== null && b.heightMm > caps.maxHeightMm) probs.push(`height ${fmt(b.heightMm)} > ${fmt(caps.maxHeightMm)}`);
    if (b.vias.blind + b.vias.buried + b.vias.micro > 0) probs.push('blind, buried or micro vias (ask Omorfo before ordering)');
    add('limits', 'Manufacturer\'s limits', probs.length ? 'fail' : 'pass', probs.length ? `Outside Omorfo Tech Labs' limits: ${probs.join('; ')}.` : 'Within Omorfo Tech Labs\' published limits.');
  } else {
    add('limits', 'Manufacturer\'s limits', 'skip', 'Not compared: the manufacturer\'s limits are not known here. Compare your board with your manufacturer\'s capabilities.', false);
  }

  // 8. outputs
  if (i.outputs === null) add('outputs', 'Manufacturing files', 'fail', i.outputError ?? 'The files were not made.');
  else {
    const names = i.outputs.map((f) => f.toLowerCase());
    const has = (re: RegExp) => names.some((n) => re.test(n));
    const missing: string[] = [];
    for (const l of b?.copperLayers ?? ['F.Cu', 'B.Cu']) if (!has(new RegExp(`${l.replace('.', '_').toLowerCase()}\\.(gbr|g[tb]l|g\\d+)$`))) missing.push(l);
    if (!has(/edge_cuts\.gbr$/)) missing.push('Edge.Cuts');
    if (!has(/f_mask\.gbr$/) || !has(/b_mask\.gbr$/)) missing.push('solder mask');
    if ((b?.drills.length ?? 1) > 0 && !has(/\.drl$/)) missing.push('drill file');
    add('outputs', 'Manufacturing files', missing.length ? 'fail' : 'pass', missing.length ? `Missing: ${missing.join(', ')}.` : `${i.outputs.length} Gerber and drill files written.`);
  }
  return out;
}

export const isReady = (checks: ReadinessCheck[]): boolean => checks.length > 0 && checks.every((c) => !c.required || c.status === 'pass');

/** A plain-text readiness report, put in the manufacturing package. */
export function readinessText(projectName: string, r: { ready: boolean; checks: ReadinessCheck[]; board: BoardInfo | null; generatedAt: string }): string {
  const lines = [
    `Manufacturing readiness report: ${projectName}`,
    `Made ${r.generatedAt} by Tariro Studio`,
    '',
    r.ready ? 'RESULT: READY. Every required check passed.' : 'RESULT: NOT READY. One or more required checks failed. Do not order this board until they pass.',
    '',
  ];
  for (const c of r.checks) lines.push(`[${c.status.toUpperCase()}]${c.required ? '' : ' (advisory)'} ${c.label}: ${c.detail}`);
  if (r.board) {
    const b = r.board;
    lines.push('', 'Board', `  Size: ${b.widthMm ?? '?'} × ${b.heightMm ?? '?'} mm, ${b.thicknessMm ?? '?'} mm thick`, `  Copper layers: ${b.copperLayers.join(', ')}`, `  Thinnest track: ${b.minTrackMm ?? '?'} mm; smallest hole: ${b.minDrillMm ?? '?'} mm`, `  Pads: ${b.pads.tht} through-hole, ${b.pads.smd} SMD, ${b.pads.npth} non-plated holes; vias: ${b.vias.through}`);
  }
  return `${lines.join('\n')}\n`;
}

// ───────────────────────── orders ─────────────────────────

export const ShippingAddressSchema = z.object({
  name: z.string().trim().min(1).max(80),
  line1: z.string().trim().min(1).max(120),
  line2: z.string().trim().max(120),
  city: z.string().trim().min(1).max(80),
  region: z.string().trim().max(80),
  postcode: z.string().trim().max(20),
  country: z.string().trim().min(1).max(60),
  phone: z.string().trim().max(30),
});
export type ShippingAddress = z.infer<typeof ShippingAddressSchema>;

export const OrderSpecSchema = z.object({
  projectName: z.string().trim().min(1).max(80),
  widthMm: z.number().min(1).max(2000),
  heightMm: z.number().min(1).max(2000),
  quantity: z.number().int().min(1).max(1000000),
  layers: z.number().int().min(1).max(32),
  thicknessMm: z.number().min(0.2).max(5),
  copperOz: z.number().min(0.25).max(6),
  maskColour: z.string().min(1).max(60),
  silkColour: z.string().min(1).max(60),
  finish: z.string().min(1).max(60),
  minTrackMm: z.number().min(0).max(10).nullable(),
  minDrillMm: z.number().min(0).max(10).nullable(),
  delivery: z.string().min(1).max(60),
  shipTo: ShippingAddressSchema,
  notes: z.string().max(2000),
});
export type OrderSpec = z.infer<typeof OrderSpecSchema>;

/** Why an order cannot be accepted with these capabilities (empty: it can). */
export function orderProblems(s: OrderSpec, c: ManufacturingCapabilities): string[] {
  const open = ordersOpen(c);
  if (!open.open) return [open.reason!];
  const p: string[] = [];
  const near = (list: number[], v: number) => list.some((x) => Math.abs(x - v) < 1e-6);
  if (!near(c.layers, s.layers)) p.push(`${s.layers}-layer boards are not offered.`);
  if (!near(c.thicknessMm, s.thicknessMm)) p.push(`A ${s.thicknessMm} mm board is not offered.`);
  if (!near(c.copperOz, s.copperOz)) p.push(`${s.copperOz} oz copper is not offered.`);
  if (!c.maskColours.includes(s.maskColour)) p.push(`Solder mask "${s.maskColour}" is not offered.`);
  if (!c.silkColours.includes(s.silkColour)) p.push(`Silkscreen "${s.silkColour}" is not offered.`);
  if (!c.finishes.includes(s.finish)) p.push(`Finish "${s.finish}" is not offered.`);
  if (!c.delivery.includes(s.delivery)) p.push(`Delivery "${s.delivery}" is not offered.`);
  if (!c.destinations.includes(s.shipTo.country)) p.push(`Omorfo Tech Labs does not ship to ${s.shipTo.country}.`);
  if (s.quantity < c.minQuantity || s.quantity > c.maxQuantity) p.push(`Quantity must be between ${c.minQuantity} and ${c.maxQuantity}.`);
  if (c.maxWidthMm !== null && s.widthMm > c.maxWidthMm) p.push(`The board is wider than ${c.maxWidthMm} mm.`);
  if (c.maxHeightMm !== null && s.heightMm > c.maxHeightMm) p.push(`The board is taller than ${c.maxHeightMm} mm.`);
  if (c.minTrackMm !== null && s.minTrackMm !== null && s.minTrackMm + 1e-6 < c.minTrackMm) p.push(`Tracks thinner than ${c.minTrackMm} mm are not made.`);
  if (c.minDrillMm !== null && s.minDrillMm !== null && s.minDrillMm + 1e-6 < c.minDrillMm) p.push(`Holes smaller than ${c.minDrillMm} mm are not drilled.`);
  return p;
}

export const ORDER_STATUSES = ['submitted', 'quoted', 'accepted', 'in_production', 'shipped', 'delivered', 'rejected', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const PAYMENT_STATUSES = ['unpaid', 'paid', 'refunded'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** Which status changes staff may make (customers: accept a quote, or cancel before production). */
export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  submitted: ['quoted', 'rejected', 'cancelled'],
  quoted: ['quoted', 'accepted', 'rejected', 'cancelled'],
  accepted: ['in_production', 'cancelled'],
  in_production: ['shipped'],
  shipped: ['delivered'],
  delivered: [],
  rejected: [],
  cancelled: [],
};

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  submitted: 'Waiting for a quotation',
  quoted: 'Quotation ready',
  accepted: 'Quotation accepted',
  in_production: 'In production',
  shipped: 'Shipped',
  delivered: 'Delivered',
  rejected: 'Not accepted',
  cancelled: 'Cancelled',
};

// ───────────────────────── design service ─────────────────────────

export const DesignRequestSchema = z.object({
  title: z.string().trim().min(3).max(120),
  description: z.string().trim().min(20).max(8000),
  requirements: z.string().max(8000),
  functionality: z.string().max(8000),
  widthMm: z.number().min(1).max(2000).nullable(),
  heightMm: z.number().min(1).max(2000).nullable(),
  layers: z.number().int().min(1).max(32).nullable(),
  components: z.string().max(4000),
  quantity: z.number().int().min(1).max(10000000).nullable(),
  budget: z.string().max(120),
  deadline: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/),
  contactName: z.string().trim().min(1).max(80),
  contactEmail: z.string().trim().max(254).regex(/^([^\s@]{1,64}@[^\s@]+\.[^\s@]{2,})?$/),
  contactPhone: z.string().max(30),
});
export type DesignRequest = z.infer<typeof DesignRequestSchema>;

export const DESIGN_STATUSES = ['submitted', 'needs_info', 'quoted', 'accepted', 'in_progress', 'review', 'delivered', 'closed', 'rejected', 'cancelled'] as const;
export type DesignStatus = (typeof DESIGN_STATUSES)[number];

export const DESIGN_TRANSITIONS: Record<DesignStatus, DesignStatus[]> = {
  submitted: ['needs_info', 'quoted', 'rejected', 'cancelled'],
  needs_info: ['submitted', 'quoted', 'rejected', 'cancelled'],
  quoted: ['quoted', 'accepted', 'needs_info', 'rejected', 'cancelled'],
  accepted: ['in_progress', 'cancelled'],
  in_progress: ['review', 'needs_info'],
  review: ['in_progress', 'delivered'],
  delivered: ['closed', 'in_progress'],
  closed: [],
  rejected: [],
  cancelled: [],
};

export const DESIGN_STATUS_LABEL: Record<DesignStatus, string> = {
  submitted: 'Waiting for review',
  needs_info: 'More information needed',
  quoted: 'Quotation ready',
  accepted: 'Quotation accepted',
  in_progress: 'Being designed',
  review: 'Ready for your review',
  delivered: 'Delivered',
  closed: 'Closed',
  rejected: 'Not accepted',
  cancelled: 'Cancelled',
};
