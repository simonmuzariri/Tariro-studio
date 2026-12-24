/**
 * The learner's own library of parts (Part Creator), kept on this device and shared by every project.
 * Each part is kept at its latest version, with the versions before it (up to HISTORY), so an earlier
 * one can be brought back. IndexedDB holds it (a part with an imported model can be megabytes); where
 * IndexedDB is missing, localStorage does.
 *
 * A project that uses a part keeps its own copy (layout.customParts), so deleting a part from the
 * library never breaks a project.
 */
import { compareVersions, parseCustomPart, type CustomPart } from '@tariro-studio/core';

export interface LibraryEntry {
  part: CustomPart;
  /** Earlier versions, newest first. */
  history: CustomPart[];
}

const DB = 'tariro-parts';
const STORE = 'parts';
const FALLBACK_KEY = 'tariro.parts.library';
export const HISTORY = 10;

type Listener = () => void;
const listeners = new Set<Listener>();
/** Called whenever the library changes (another window's changes are not seen until reopened). */
export function onLibraryChange(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const changed = () => listeners.forEach((fn) => fn());

let dbPromise: Promise<IDBDatabase | null> | null = null;
function db(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'part.id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function tx<T>(d: IDBDatabase, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const r = run(t.objectStore(STORE));
    t.oncomplete = () => resolve(r.result);
    t.onerror = () => reject(t.error ?? new Error('The parts library could not be saved.'));
    t.onabort = () => reject(t.error ?? new Error('The parts library could not be saved (the device may be out of space).'));
  });
}

const readFallback = (): LibraryEntry[] => {
  try {
    const raw = JSON.parse(localStorage.getItem(FALLBACK_KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? (raw as LibraryEntry[]) : [];
  } catch {
    return [];
  }
};
const writeFallback = (list: LibraryEntry[]) => {
  try {
    localStorage.setItem(FALLBACK_KEY, JSON.stringify(list));
  } catch {
    throw new Error('The parts library is full on this device. Delete a part (or its imported model) and try again.');
  }
};

/** Entries that are no longer valid parts (a damaged store) are left out, not shown broken. */
function valid(e: unknown): e is LibraryEntry {
  if (!e || typeof e !== 'object') return false;
  const r = parseCustomPart((e as LibraryEntry).part);
  if (!r.ok) return false;
  (e as LibraryEntry).part = r.part;
  (e as LibraryEntry).history = ((e as LibraryEntry).history ?? []).flatMap((h) => {
    const x = parseCustomPart(h);
    return x.ok ? [x.part] : [];
  });
  return true;
}

export async function listParts(): Promise<LibraryEntry[]> {
  const d = await db();
  const all = d ? await tx<LibraryEntry[]>(d, 'readonly', (s) => s.getAll() as IDBRequest<LibraryEntry[]>) : readFallback();
  return all.filter(valid).sort((a, b) => a.part.name.localeCompare(b.part.name));
}

export async function getPart(id: string): Promise<LibraryEntry | undefined> {
  const d = await db();
  const e = d ? await tx<LibraryEntry | undefined>(d, 'readonly', (s) => s.get(id) as IDBRequest<LibraryEntry | undefined>) : readFallback().find((x) => x.part.id === id);
  return e && valid(e) ? e : undefined;
}

/**
 * Save a part. A newer version of a part already there moves the old one into its history; saving the
 * same version again replaces it (small fixes before the version is moved on).
 */
export async function savePart(part: CustomPart): Promise<LibraryEntry> {
  const r = parseCustomPart(part);
  if (!r.ok) throw new Error(r.message);
  const before = await getPart(part.id);
  let history = before?.history ?? [];
  if (before && compareVersions(part.version, before.part.version) > 0) history = [before.part, ...history].slice(0, HISTORY);
  else if (before && compareVersions(part.version, before.part.version) < 0) throw new Error(`Your library has version ${before.part.version} of this part, newer than ${part.version}. Save it as a new version instead.`);
  const entry: LibraryEntry = { part: r.part, history };
  const d = await db();
  if (d) await tx(d, 'readwrite', (s) => s.put(entry));
  else writeFallback([...readFallback().filter((x) => x.part.id !== part.id), entry]);
  changed();
  return entry;
}

export async function deletePart(id: string): Promise<void> {
  const d = await db();
  if (d) await tx(d, 'readwrite', (s) => s.delete(id));
  else writeFallback(readFallback().filter((x) => x.part.id !== id));
  changed();
}

/** For tests: start with an empty library. */
export async function clearLibrary(): Promise<void> {
  const d = await db();
  if (d) await tx(d, 'readwrite', (s) => s.clear());
  else writeFallback([]);
  changed();
}
