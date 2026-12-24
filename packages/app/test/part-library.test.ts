import { beforeEach, describe, expect, it } from 'vitest';
import { nextVersion, partFromTemplate, type CustomPart } from '@tariro-studio/core';

// No IndexedDB in Node: the library keeps parts in localStorage instead (as on a device without it).
const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};
// Renderer modules (they use the DOM's types): loaded by path, so the Node type check does not take them in.
type Entry = { part: CustomPart; history: CustomPart[] };
interface Lib {
  savePart(p: CustomPart): Promise<Entry>;
  getPart(id: string): Promise<Entry | undefined>;
  listParts(): Promise<Entry[]>;
  deletePart(id: string): Promise<void>;
  clearLibrary(): Promise<void>;
  onLibraryChange(fn: () => void): () => void;
}
interface Phone {
  isPhoneLayout(): boolean;
  onMobilePlatform(): boolean;
  PHONE_QUERY: string;
}
const LIB = '../src/renderer/src/parts/partLibrary.js';
const PHONE = '../src/renderer/src/ui/phone.js';
const lib = (await import(LIB)) as Lib;
const { isPhoneLayout, onMobilePlatform, PHONE_QUERY } = (await import(PHONE)) as Phone;

describe('the personal parts library', () => {
  beforeEach(() => lib.clearLibrary());

  it('saves a part, lists it, and reads it back whole', async () => {
    const p = partFromTemplate('sensor-housing');
    await lib.savePart(p);
    const all = await lib.listParts();
    expect(all).toHaveLength(1);
    expect(all[0]!.part).toEqual(p);
    expect((await lib.getPart(p.id))?.part.name).toBe(p.name);
  });

  it('a new version keeps the one before in its history; an older version is refused', async () => {
    const v1 = partFromTemplate('wheel');
    await lib.savePart(v1);
    const v2 = nextVersion({ ...v1, name: 'Big wheel' });
    await lib.savePart(v2);
    const e = await lib.getPart(v1.id);
    expect(e?.part.version).toBe('1.1.0');
    expect(e?.history.map((h) => h.version)).toEqual(['1.0.0']);
    await expect(lib.savePart(v1)).rejects.toThrow(/newer than 1.0.0/);
  });

  it('refuses a broken part, deletes, and tells listeners about changes', async () => {
    const p = partFromTemplate('bracket');
    await expect(lib.savePart({ ...p, shapes: [] })).rejects.toThrow();
    let calls = 0;
    const off = lib.onLibraryChange(() => calls++);
    await lib.savePart(p);
    await lib.deletePart(p.id);
    off();
    expect(calls).toBe(2);
    expect(await lib.listParts()).toEqual([]);
  });

  it('skips damaged entries instead of failing the whole list', async () => {
    await lib.savePart(partFromTemplate('enclosure'));
    const raw = JSON.parse(store.get('tariro.parts.library')!) as unknown[];
    store.set('tariro.parts.library', JSON.stringify([...raw, { part: { format: 'tariro-part', name: 'broken' } }]));
    expect(await lib.listParts()).toHaveLength(1);
  });
});

describe('the phone layout', () => {
  it('a phone or an upright tablet is narrow, or a touch screen held sideways; never a desktop window by its height alone', () => {
    expect(PHONE_QUERY).toBe('(max-width: 900px), (max-height: 500px) and (pointer: coarse)');
    // No window in Node: not a phone, not the mobile app.
    expect(isPhoneLayout()).toBe(false);
    expect(onMobilePlatform()).toBe(false);
  });
});
