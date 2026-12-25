/** Reading a PCB project out of a file someone picked, to keep it online. */
import { strFromU8, unzipSync } from 'fflate';
import { projectJson } from './kicad-writer.js';

const DESIGN_FILE = /(\.(kicad_pro|kicad_sch|kicad_pcb|kicad_sym|kicad_mod|kicad_dru|kicad_wks)|^(sym-lib-table|fp-lib-table))$/;
const FILE_MAX = 12 * 1024 * 1024;
const IMPORT_MAX = 60 * 1024 * 1024;

/** The design files in what was picked: their names inside the project, its base name and project file. */
export function projectInFile(picked: { name: string; bytes: Uint8Array }): { name: string; base: string; pro: string; files: Array<[string, string]> } {
  // (Without the mark some editors put first.)
  const text = (b: Uint8Array) => strFromU8(b).replace(/^\uFEFF/, '');
  let entries: Array<[string, Uint8Array]>;
  if (/\.zip$/i.test(picked.name)) {
    let total = 0;
    let unzipped: Record<string, Uint8Array>;
    try {
      unzipped = unzipSync(picked.bytes, {
        filter: (f) => {
          const name = f.name.replace(/\\/g, '/');
          if (!DESIGN_FILE.test(name.split('/').pop() ?? '') || /(^|\/)(\.|__MACOSX\/|[^/]*-backups\/)/.test(name)) return false;
          total += f.originalSize;
          if (f.originalSize > FILE_MAX || total > IMPORT_MAX) throw new Error('That project is too large to keep online.');
          return true;
        },
      });
    } catch (e) {
      throw new Error((e as Error).message.startsWith('That project') ? (e as Error).message : 'That zip file could not be read. Is it damaged?', { cause: e });
    }
    entries = Object.entries(unzipped).map(([n, b]) => [n.replace(/\\/g, '/'), b]);
  } else entries = [[picked.name, picked.bytes]];

  const depth = (n: string) => n.split('/').length;
  const top = (ext: string) => entries.map(([n]) => n).filter((n) => n.endsWith(ext)).sort((a, b) => depth(a) - depth(b) || a.length - b.length)[0];
  const main = top('.kicad_pro') ?? top('.kicad_pcb') ?? top('.kicad_sch');
  if (!main) throw new Error('There is no PCB project in that file. Choose the .zip of a project, a board file or a schematic file.');
  const dir = main.slice(0, main.lastIndexOf('/') + 1);
  const base = main.slice(dir.length).replace(/\.[^.]+$/, '');
  const inside = entries.filter(([n]) => n.startsWith(dir)).map(([n, b]) => [n.slice(dir.length), b] as const);
  const pro = inside.find(([n]) => n === `${base}.kicad_pro`);
  return { name: base, base, pro: pro ? text(pro[1]) : projectJson(base), files: inside.filter(([n]) => n !== `${base}.kicad_pro`).map(([n, b]) => [n, text(b)]) };
}
