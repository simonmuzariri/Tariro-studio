/**
 * What the PCB Designer does with a project's files, wherever they are kept: a folder on the computer
 * (the desktop app) or a project online (the Tariro server). Only names inside the project are used.
 */
import { PCB_CATALOGUE } from './catalogue.js';
import { generatedFootprint, generatedSymbol, KICAD_SYM_VERSION, PROJECT_LIB, type KicadLibraries } from './kicad-writer.js';
import { symbolDefText } from './schematic.js';
import { atomAt, head, isList, L, parseSExpr, str, writeSExpr, type SExpr } from './sexpr.js';

/** A project's files, by name relative to the project ("tariro.pretty/led.kicad_mod"). */
export interface PcbProjectFiles {
  read(name: string): string | undefined;
  write(name: string, text: string): void;
}

/** An empty sheet to draw on. */
export const emptySchematicText = (title: string, uuid: string): string => `(kicad_sch\n\t(version 20231120)\n\t(generator "tariro_studio")\n\t(generator_version "1.0")\n\t(uuid "${uuid}")\n\t(paper "A4")\n\t(title_block (title "${title.replace(/["\\]/g, '')}"))\n\t(lib_symbols)\n\t(sheet_instances (path "/" (page "1")))\n)\n`;

/** An empty two-layer board. */
export const emptyBoardText = (): string => `(kicad_pcb\n\t(version 20240108)\n\t(generator "tariro_studio")\n\t(generator_version "1.0")\n\t(general (thickness 1.6) (legacy_teardrops no))\n\t(paper "A4")\n\t(layers\n\t\t(0 "F.Cu" signal)\n\t\t(31 "B.Cu" signal)\n\t\t(32 "B.Adhes" user "B.Adhesive")\n\t\t(33 "F.Adhes" user "F.Adhesive")\n\t\t(34 "B.Paste" user)\n\t\t(35 "F.Paste" user)\n\t\t(36 "B.SilkS" user "B.Silkscreen")\n\t\t(37 "F.SilkS" user "F.Silkscreen")\n\t\t(38 "B.Mask" user)\n\t\t(39 "F.Mask" user)\n\t\t(40 "Dwgs.User" user "User.Drawings")\n\t\t(41 "Cmts.User" user "User.Comments")\n\t\t(44 "Edge.Cuts" user)\n\t\t(45 "Margin" user)\n\t\t(46 "B.CrtYd" user "B.Courtyard")\n\t\t(47 "F.CrtYd" user "F.Courtyard")\n\t\t(48 "B.Fab" user)\n\t\t(49 "F.Fab" user)\n\t)\n\t(setup (pad_to_mask_clearance 0))\n\t(net 0 "")\n)\n`;

/** Why this text cannot be saved as the project's schematic or board; undefined when it can. */
export function designTextProblem(kind: 'kicad_sch' | 'kicad_pcb', text: string): string | undefined {
  const what = kind === 'kicad_sch' ? 'schematic' : 'board';
  try {
    const [root] = parseSExpr(text);
    return isList(root) && head(root) === kind ? undefined : `The ${what} could not be saved: it is not a ${what}.`;
  } catch (err) {
    return `The ${what} could not be saved: ${(err as Error).message}`;
  }
}

/** A footprint ("Lib:Name"): the project's own libraries first, then the component libraries. Undefined: in neither. */
export function projectFootprint(files: PcbProjectFiles, libId: string, libs: KicadLibraries | undefined): string | undefined {
  const [lib, name] = libId.split(':', 2) as [string, string | undefined];
  if (!lib || !name || /[\\/]|\.\./.test(name) || /[\\/]|\.\./.test(lib)) throw new Error('That is not a footprint name.');
  // A library in the project (its fp-lib-table, with ${KIPRJMOD} for the project).
  let dir: string | undefined;
  if (lib === PROJECT_LIB) dir = `${PROJECT_LIB}.pretty`;
  else {
    const m = new RegExp(`\\(name\\s+"?${lib.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"?\\)\\s*\\(type\\s+"?KiCad"?\\)\\s*\\(uri\\s+"?\\$\\{KIPRJMOD\\}/([^")]+)"?\\)`).exec(files.read('fp-lib-table') ?? '');
    if (m && !m[1]!.split('/').some((p) => p === '..' || p === '.')) dir = m[1]!.replace(/\/+$/, '');
  }
  const own = dir ? files.read(`${dir}/${name}.kicad_mod`) : undefined;
  if (own !== undefined) return own;
  const def = libs?.footprint(lib, name);
  return def ? writeSExpr(def) : undefined;
}

/**
 * A starter part for the schematic editor: its symbol (the component library's when it is there, or
 * one Tariro draws, kept in the project's own library) and the footprint it should use (generated into
 * the project's own library when the footprint library does not have it).
 */
export function starterPart(files: PcbProjectFiles, partId: string, libs: KicadLibraries | undefined): { libId: string; symbol: string; footprint: string; generated: boolean } {
  const part = PCB_CATALOGUE.find((p) => p.id === partId);
  if (!part) throw new Error('Unknown part.');
  let libId = part.symbol ?? '';
  let def = part.symbol ? libs?.symbol(...(part.symbol.split(':', 2) as [string, string])) : undefined;
  let generated = false;
  if (!def) {
    def = generatedSymbol(part, part.id);
    libId = `${PROJECT_LIB}:${part.id}`;
    generated = true;
    addProjectSymbol(files, def);
  }
  let footprint = part.footprint ?? '';
  if (!footprint || !libs?.footprint(...(footprint.split(':', 2) as [string, string]))) {
    footprint = `${PROJECT_LIB}:${part.id}`;
    generated = true;
    const file = `${PROJECT_LIB}.pretty/${part.id}.kicad_mod`;
    if (files.read(file) === undefined) files.write(file, `${writeSExpr(generatedFootprint(part, part.id))}\n`);
    addLibTableEntry(files, 'fp-lib-table', `\${KIPRJMOD}/${PROJECT_LIB}.pretty`, 'Footprints generated by Tariro Studio');
  }
  return { libId, symbol: symbolDefText(def), footprint, generated };
}

function addProjectSymbol(files: PcbProjectFiles, def: SExpr[]): void {
  const file = `${PROJECT_LIB}.kicad_sym`;
  const name = atomAt(def, 1);
  const have = files.read(file);
  let lib: SExpr[];
  if (have !== undefined) {
    const [root] = parseSExpr(have);
    if (!isList(root) || head(root) !== 'kicad_symbol_lib') throw new Error(`The project's own symbol library (${file}) is damaged.`);
    if (root.some((e) => isList(e) && head(e) === 'symbol' && atomAt(e, 1) === name)) return;
    lib = [...root, def];
  } else lib = L('kicad_symbol_lib', L('version', KICAD_SYM_VERSION), L('generator', str('tariro_studio')), def);
  files.write(file, `${writeSExpr(lib)}\n`);
  addLibTableEntry(files, 'sym-lib-table', `\${KIPRJMOD}/${file}`, 'Parts generated by Tariro Studio');
}

/** Make sure the project's library table lists Tariro's own library. */
function addLibTableEntry(files: PcbProjectFiles, table: 'sym-lib-table' | 'fp-lib-table', uri: string, descr: string): void {
  const line = `\t(lib (name "${PROJECT_LIB}")(type "KiCad")(uri "${uri}")(options "")(descr "${descr}"))`;
  const text = files.read(table);
  if (text === undefined) return files.write(table, `(${table === 'sym-lib-table' ? 'sym_lib_table' : 'fp_lib_table'}\n\t(version 7)\n${line}\n)\n`);
  if (new RegExp(`\\(name\\s+"?${PROJECT_LIB}"?\\)`).test(text)) return;
  const end = text.lastIndexOf(')');
  if (end < 0) throw new Error(`The project's ${table} is damaged.`);
  files.write(table, `${text.slice(0, end).replace(/\s*$/, '')}\n${line}\n)\n`);
}
