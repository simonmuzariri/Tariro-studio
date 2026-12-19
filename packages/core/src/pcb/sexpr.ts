/**
 * KiCad's S-expression format (used by .kicad_sch, .kicad_pcb, .kicad_sym and .kicad_mod files):
 * a small parser and writer, enough to read symbol and footprint libraries, copy their definitions
 * into a design, and write the design files KiCad opens.
 *
 * Atoms keep whether they were quoted, so a definition read from a library is written back the way
 * KiCad wrote it.
 */

export type SAtom = { atom: string; quoted: boolean };
export type SExpr = SAtom | SExpr[];

export class SExprError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SExprError';
  }
}

/** The largest file this parser accepts (characters); KiCad libraries are well under it. */
export const SEXPR_MAX_LENGTH = 64 * 1024 * 1024;
/** Deepest nesting accepted, so a hostile file cannot exhaust the stack. */
const MAX_DEPTH = 200;

export const isList = (e: SExpr | undefined): e is SExpr[] => Array.isArray(e);
export const isAtom = (e: SExpr | undefined): e is SAtom => !!e && !Array.isArray(e);

/** Parse one file: the top-level expressions it holds. */
export function parseSExpr(text: string): SExpr[] {
  if (text.length > SEXPR_MAX_LENGTH) throw new SExprError('The file is too large.');
  const out: SExpr[] = [];
  const stack: SExpr[][] = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i]!;
    if (c === '(') {
      if (stack.length >= MAX_DEPTH) throw new SExprError('The file is nested too deeply.');
      stack.push([]);
      i++;
    } else if (c === ')') {
      const done = stack.pop();
      if (!done) throw new SExprError(`Unexpected ")" at character ${i}.`);
      if (stack.length) stack[stack.length - 1]!.push(done);
      else out.push(done);
      i++;
    } else if (c === ' ' || c === '\n' || c === '\r' || c === '\t') {
      i++;
    } else if (c === '"') {
      let s = '';
      i++;
      for (;;) {
        if (i >= n) throw new SExprError('A quoted string is not closed.');
        const d = text[i]!;
        if (d === '\\') {
          const e = text[i + 1];
          s += e === 'n' ? '\n' : e === 't' ? '\t' : e === 'r' ? '\r' : (e ?? '');
          i += 2;
        } else if (d === '"') {
          i++;
          break;
        } else {
          s += d;
          i++;
        }
      }
      push({ atom: s, quoted: true });
    } else {
      let j = i;
      while (j < n && !' \n\r\t()"'.includes(text[j]!)) j++;
      push({ atom: text.slice(i, j), quoted: false });
      i = j;
    }
  }
  if (stack.length) throw new SExprError('The file ends before every "(" is closed.');
  return out;

  function push(a: SAtom) {
    if (!stack.length) throw new SExprError('Text outside any expression.');
    stack[stack.length - 1]!.push(a);
  }
}

const quote = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`;

/** Write expressions back as text, one nested list per line, indented like KiCad. */
export function writeSExpr(e: SExpr, indent = 0): string {
  if (isAtom(e)) return e.quoted ? quote(e.atom) : e.atom;
  const pad = '\t'.repeat(indent);
  // Short lists of atoms stay on one line.
  if (e.every(isAtom) || (e.length <= 4 && e.every((x) => isAtom(x) || (isList(x) && x.every(isAtom) && x.length <= 4)))) {
    return `(${e.map((x) => writeSExpr(x, 0)).join(' ')})`;
  }
  let s = '(';
  let first = true;
  for (const x of e) {
    if (isAtom(x)) {
      s += first ? writeSExpr(x) : ` ${writeSExpr(x)}`;
    } else {
      s += `\n${pad}\t${writeSExpr(x, indent + 1)}`;
    }
    first = false;
  }
  return `${s}\n${pad})`;
}

// ── building ──

/** An unquoted atom (keywords, numbers). */
export const sym = (s: string | number): SAtom => ({ atom: typeof s === 'number' ? num(s) : s, quoted: false });
/** A quoted string. */
export const str = (s: string): SAtom => ({ atom: s, quoted: true });
/** `(head ...items)`; numbers become atoms, strings become quoted strings. */
export function L(head: string, ...items: Array<SExpr | string | number | undefined | false>): SExpr[] {
  const out: SExpr[] = [sym(head)];
  for (const it of items) {
    if (it === undefined || it === false) continue;
    out.push(typeof it === 'string' ? str(it) : typeof it === 'number' ? sym(it) : it);
  }
  return out;
}
/** Numbers as KiCad writes them: at most 4 decimals, no trailing zeros. */
export function num(v: number): string {
  const r = Math.round(v * 10_000) / 10_000;
  return Object.is(r, -0) ? '0' : String(r);
}

// ── reading ──

export const head = (e: SExpr | undefined): string | undefined => (isList(e) && isAtom(e[0]) ? e[0].atom : undefined);
/** The child lists named `name`. */
export const children = (e: SExpr[], name: string): SExpr[][] => e.filter((x): x is SExpr[] => head(x) === name);
export const child = (e: SExpr[], name: string): SExpr[] | undefined => children(e, name)[0];
/** The atom at `index` of a list (0 is the head). */
export const atomAt = (e: SExpr[] | undefined, index: number): string | undefined => {
  const a = e?.[index];
  return isAtom(a) ? a.atom : undefined;
};
export const numAt = (e: SExpr[] | undefined, index: number): number | undefined => {
  const a = atomAt(e, index);
  const v = a === undefined ? NaN : Number(a);
  return Number.isFinite(v) ? v : undefined;
};
/** A `(property "Name" "Value" ...)` of a symbol or footprint. */
export function property(e: SExpr[], name: string): string | undefined {
  for (const p of children(e, 'property')) if (atomAt(p, 1) === name) return atomAt(p, 2);
  return undefined;
}
/** Deep copy (definitions copied out of a library are changed per use). */
export const clone = <T extends SExpr>(e: T): T => (isAtom(e) ? ({ ...e } as T) : (e.map(clone) as T));
