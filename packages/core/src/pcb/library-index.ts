/**
 * The component libraries (symbols and footprints), read on demand from two folders: names to search,
 * and definitions to copy into projects. The desktop app reads the PCB engine's own folders and the
 * Tariro server reads its copy; each says how to list and read files (`LibraryFolder`).
 */
import type { LibraryEntry } from './ipc-types.js';
import { footprintFromFile, symbolFromLibrary, type KicadLibraries } from './kicad-writer.js';
import { matchScore, searchWords } from './part-search.js';
import type { SExpr } from './sexpr.js';

/** One folder of library files. Names are relative to it; a missing file or folder reads as undefined or []. */
export interface LibraryFolder {
  list(sub?: string): string[];
  read(name: string): string | undefined;
  /** The same without holding up everything else (whole libraries are read for the search index). */
  readLater(name: string): Promise<string | undefined>;
}

/** The most library text kept in memory (some libraries are over 20 MB). */
const KEEP_CHARS = 24 * 1024 * 1024;
const FOOTPRINT_MAX = 4 * 1024 * 1024;
export const LIBRARY_RESULTS = 300;
/** A symbol's first line, or its description, footprint or keywords, in a library file as the engine writes them. */
const INDEX_LINE = /^(?:\t| {2})\(symbol "((?:[^"\\]|\\.)+)"|^(?:\t\t| {4})\(property "(ki_description|Description|Footprint|ki_keywords)" "((?:[^"\\]|\\.)*)"/gm;
/** A symbol as the search knows it: what is shown, and the words its library files it under. */
type IndexedSymbol = LibraryEntry & { keywords?: string };

/** One symbol's own text in a library file, without reading the rest of it. Undefined: not laid out as expected. */
function symbolSlice(text: string, name: string): string | undefined {
  const quoted = JSON.stringify(name);
  for (const indent of ['\t', '  ']) {
    const start = text.indexOf(`\n${indent}(symbol ${quoted}`);
    if (start < 0) continue;
    const end = text.indexOf(`\n${indent})`, start + 1);
    if (end > 0) return text.slice(start + 1, end + indent.length + 2);
  }
  return undefined;
}

export class LibraryIndex implements KicadLibraries {
  private symbolIndex: IndexedSymbol[] | undefined;
  private symbolIndexing: Promise<IndexedSymbol[]> | undefined;
  private footprintIndex: LibraryEntry[] | undefined;
  private readonly kept = new Map<string, string>();

  constructor(
    private readonly symbols: LibraryFolder | null,
    private readonly footprintFolders: LibraryFolder | null,
  ) {}

  symbolLibraries(): string[] {
    return names(this.symbols?.list() ?? [], '.kicad_sym');
  }
  footprintLibraries(): string[] {
    return names(this.footprintFolders?.list() ?? [], '.pretty');
  }

  /** A library's text, only for a library name that exists in the folder (no path tricks). */
  private readSymbols(lib: string): string | undefined {
    let text = this.kept.get(lib);
    if (text === undefined) {
      if (!this.symbolLibraries().includes(lib)) return undefined;
      text = this.symbols!.read(`${lib}.kicad_sym`);
      if (text === undefined) return undefined;
      let total = text.length;
      for (const t of this.kept.values()) total += t.length;
      if (total > KEEP_CHARS) this.kept.clear();
      this.kept.set(lib, text);
    }
    return text;
  }

  /** Every symbol's name and description. The first call reads all the libraries, one file at a time. */
  allSymbols(): Promise<IndexedSymbol[]> {
    if (this.symbolIndex) return Promise.resolve(this.symbolIndex);
    this.symbolIndexing ??= (async () => {
      const out: IndexedSymbol[] = [];
      for (const lib of this.symbolLibraries()) {
        const text = await this.symbols!.readLater(`${lib}.kicad_sym`).catch(() => undefined);
        if (text === undefined) continue;
        const found: IndexedSymbol[] = [];
        for (const m of text.matchAll(INDEX_LINE)) {
          if (m[1] !== undefined) found.push({ lib, name: m[1], description: '' });
          else if (found.length && m[3]) {
            const last = found[found.length - 1]!;
            if (m[2] === 'Footprint') last.footprint ??= m[3];
            else if (m[2] === 'ki_keywords') last.keywords ??= m[3];
            else if (!last.description) last.description = m[3];
          }
        }
        // Copied: a piece of a string keeps the whole library's text in memory.
        out.push(...(JSON.parse(JSON.stringify(found)) as IndexedSymbol[]));
      }
      this.symbolIndex = out;
      return out;
    })();
    return this.symbolIndexing;
  }

  /** Every footprint's name in every library (file names only: quick to list). */
  allFootprints(): LibraryEntry[] {
    this.footprintIndex ??= this.footprintLibraries().flatMap((lib) => this.footprints(lib));
    return this.footprintIndex;
  }
  footprints(lib: string): LibraryEntry[] {
    if (!this.footprintLibraries().includes(lib)) return [];
    return names(this.footprintFolders!.list(`${lib}.pretty`), '.kicad_mod').map((name) => ({ lib, name, description: '' }));
  }

  /** What the library search shows: a library's parts, or every part with all the words asked for, the closest first. */
  async search(kind: 'symbol' | 'footprint', library: string, query: string): Promise<{ libraries: string[]; entries: LibraryEntry[]; truncated: boolean }> {
    const words = searchWords(query);
    const libraries = kind === 'symbol' ? this.symbolLibraries() : this.footprintLibraries();
    let entries: IndexedSymbol[] = [];
    if (library || words.length) {
      if (kind === 'symbol') entries = (await this.allSymbols()).filter((e) => !library || e.lib === library);
      else entries = library ? this.footprints(library) : this.allFootprints();
    }
    if (words.length)
      entries = entries
        .map((e) => ({ e, score: matchScore(words, e.name, `${e.lib}:${e.name} ${e.description} ${e.keywords ?? ''}`) }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .map((x) => x.e);
    const shown = entries.slice(0, LIBRARY_RESULTS).map(({ keywords: _, ...e }) => e);
    return { libraries, entries: shown, truncated: entries.length > LIBRARY_RESULTS };
  }

  symbol(lib: string, name: string): SExpr[] | undefined {
    const text = this.readSymbols(lib);
    if (!text) return undefined;
    try {
      // Only this symbol and the one it is made from are read: some libraries take seconds to read whole.
      const own = symbolSlice(text, name);
      const parent = own ? /\(extends "((?:[^"\\]|\\.)+)"\)/.exec(own)?.[1] : undefined;
      const from = parent ? symbolSlice(text, JSON.parse(`"${parent}"`) as string) : '';
      if (own && from !== undefined) {
        const def = symbolFromLibrary(`(kicad_symbol_lib\n${own}\n${from}\n)`, name);
        if (def) return def;
      }
      return symbolFromLibrary(text, name);
    } catch {
      return undefined;
    }
  }

  footprint(lib: string, name: string): SExpr[] | undefined {
    if (/[\\/\0]|\.\./.test(name) || !this.footprintLibraries().includes(lib)) return undefined;
    const text = this.footprintFolders!.read(`${lib}.pretty/${name}.kicad_mod`);
    if (text === undefined || text.length > FOOTPRINT_MAX) return undefined;
    try {
      return footprintFromFile(text);
    } catch {
      return undefined;
    }
  }
}

const names = (files: string[], ending: string): string[] =>
  files
    .filter((f) => f.endsWith(ending))
    .map((f) => f.slice(0, -ending.length))
    .sort();
