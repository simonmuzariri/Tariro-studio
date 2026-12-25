/**
 * The manufacturing package made with no engine: the zones poured, the board checked, the Gerber and
 * drill files written, and the parts lists beside them, with a plain statement of whether the board is
 * ready to order. The desktop app does the same with the PCB engine's own files.
 */
import type { CheckReport } from './checks.js';
import { boardText, buildBoardView, parseBoard } from './layout/board.js';
import { fillZones, type FillRules } from './layout/fill.js';
import { drillFiles, fabricationFiles } from './gerber.js';
import { assessReadiness, isReady, readDesignRules, readinessText, type DesignRules, type ManufacturingCapabilities, type ReadinessReport } from './manufacturing.js';
import { bomCsv, positionsCsv, quickBoardInfo, quickDrc } from './quick-checks.js';

type SchematicDesign = Parameters<typeof bomCsv>[0];
type Schematic = Parameters<typeof quickDrc>[2];

/** What pouring must keep clear, from the project file: the widest clearance any of its net classes asks for. */
export function fillRulesOf(projectText: string): FillRules {
  const r = readDesignRules(projectText);
  let widest = Math.max(r.minClearanceMm, r.netclass.clearanceMm);
  let hole: number | undefined;
  try {
    const pro = JSON.parse(projectText) as { net_settings?: { classes?: Array<{ clearance?: unknown }> }; board?: { design_settings?: { rules?: { min_hole_clearance?: unknown } } } };
    for (const c of pro.net_settings?.classes ?? []) if (typeof c.clearance === 'number') widest = Math.max(widest, c.clearance);
    const h = pro.board?.design_settings?.rules?.min_hole_clearance;
    if (typeof h === 'number') hole = h;
  } catch {
    /* the default rules stand */
  }
  return { edgeClearance: r.edgeClearanceMm, clearance: widest, ...(hole !== undefined ? { holeClearance: hole } : {}) };
}

export interface FabFiles {
  files: Record<string, string>;
  /** What the person should know. */
  warnings: string[];
  /** The board the files were made from, with its zones poured. */
  board: string;
}

/** The Gerber and drill files of a board, its zones poured again first so they fit what is on it now. */
export function gerberFiles(boardFile: string, name: string, fill: FillRules, date: string, only?: 'drill'): FabFiles {
  let root = parseBoard(boardFile);
  const warnings: string[] = [];
  let view = buildBoardView(root);
  if (only !== 'drill' && view.zones.some((z) => !z.keepout)) {
    const r = fillZones(root, fill, view);
    root = r.root;
    view = buildBoardView(root);
    for (const z of r.empty) warnings.push(`The ${z} zone has no copper in it: nothing of its net is inside, or there is no room.`);
  }
  if (!view.outline.loops.length) warnings.push('The board has no closed outline on Edge.Cuts, so a manufacturer cannot cut it.');
  return { files: only === 'drill' ? drillFiles(view, { name, date }) : fabricationFiles(root, { name, date }, view), warnings, board: boardText(root) };
}

export interface PackageInput {
  /** The project's name, as its files are called. */
  base: string;
  board: string;
  /** The project file (its rules). */
  project: string;
  /** The schematic, read; null when the project has none. */
  design: SchematicDesign | null;
  netlist: Schematic;
  capabilities: ManufacturingCapabilities | null;
  /** When (ISO). */
  now: string;
}

/** Check the board, make every file, and say whether it is ready: the files by name and the report. */
export async function manufacturingPackage(i: PackageInput, step: (s: string) => unknown = () => {}): Promise<{ files: Record<string, string>; report: Omit<ReadinessReport, 'zip'>; drc: CheckReport | null }> {
  let rules: DesignRules | null = null;
  try {
    rules = readDesignRules(i.project);
  } catch {
    /* no rules to compare with */
  }
  const files: Record<string, string> = {};
  await step('Making the Gerber and drill files');
  let made: FabFiles | null = null;
  let outputError: string | undefined;
  try {
    made = gerberFiles(i.board, i.base, fillRulesOf(i.project), i.now);
    Object.assign(files, made.files);
  } catch (e) {
    outputError = `The files could not be made: ${(e as Error).message}`;
  }
  const outputs = made ? Object.keys(made.files) : null;
  const text = made?.board ?? i.board;
  await step('Measuring the board');
  const board = quickBoardInfo(text);
  await step('Running the design rules check');
  let drc: CheckReport | null = null;
  let drcError: string | undefined;
  try {
    if (!rules) throw new Error('the design rules could not be read');
    drc = quickDrc(text, rules, i.netlist);
  } catch (e) {
    drcError = (e as Error).message;
  }
  await step('Making the assembly files');
  if (i.design) files[`${i.base}-bom.csv`] = bomCsv(i.design);
  files[`${i.base}-positions.csv`] = positionsCsv(text);
  await step('Packaging');
  const checks = assessReadiness({
    board,
    drc: drc && {
      ruleErrors: drc.ruleErrors,
      unconnected: drc.unconnected,
      parity: drc.parity,
      outlineErrors: drc.violations.filter((v) => v.severity === 'error' && /outline|edge_cuts/i.test(v.type)).length,
      violationTypes: drc.violations.filter((v) => v.severity === 'error' && v.type !== 'unconnected_items').map((v) => v.type),
    },
    hasSchematic: !!i.design,
    rules,
    outputs,
    ...(outputError ? { outputError } : {}),
    ...(drcError ? { drcError } : {}),
    capabilities: i.capabilities,
  });
  const ready = isReady(checks);
  files['READINESS-REPORT.txt'] = readinessText(i.base, { ready, checks, board, generatedAt: i.now });
  return { files, report: { ready, checks, board, files: Object.keys(files).sort(), generatedAt: i.now }, drc };
}
