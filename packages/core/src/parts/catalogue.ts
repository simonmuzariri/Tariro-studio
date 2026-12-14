/**
 * The workbench's part catalogue: ready-made parts (sensors, displays, drivers, boards, tools) from the
 * tariro-workbench-parts skill. Each one goes on the bench as a part of the learner's own kind (a
 * Part Creator part): one imported model, its pins where the real part's pins are, and a behaviour the
 * simulator models (a digital sensor's OUT, a relay's contacts, a motor driver's outputs).
 *
 * The model is not copied into the project: its asset is named `catalogue:<file>` with no data, and
 * the app loads the file that ships with it.
 */
import { PART_FORMAT, PART_SCHEMA_VERSION, type CustomPart, type PartAsset } from './customPart.js';
import { CATALOGUE, type CatalogueEntry } from './catalogueData.js';

export { CATALOGUE, CATALOGUE_GROUPS, type CatalogueEntry } from './catalogueData.js';

/** A catalogue model's asset name starts with this; the file name follows. */
export const CATALOGUE_PREFIX = 'catalogue:';

/** The part's id in a project: one per catalogue part, so every copy on the bench shares it. */
export const catalogueId = (e: CatalogueEntry): string => `tariro-${e.key}`.slice(0, 40);

/** A catalogue part by its key ('relay-1'). */
export function catalogueEntry(key: string): CatalogueEntry {
  const e = CATALOGUE.find((c) => c.key === key);
  if (!e) throw new Error(`No catalogue part "${key}"`);
  return e;
}

/** A catalogue part as a part of the learner's own kind, ready to put on the bench. */
export function catalogueDef(e: CatalogueEntry): CustomPart {
  const [w, h, d] = e.size;
  const asset: PartAsset = { id: 'model', name: `${CATALOGUE_PREFIX}${e.file}`, mime: 'model/gltf-binary', data: '' };
  const t = '2026-12-14T00:00:00.000Z';
  return {
    format: PART_FORMAT,
    schemaVersion: PART_SCHEMA_VERSION,
    id: catalogueId(e),
    name: e.name,
    category: e.group === 'Sensors' ? 'sensor' : e.group === 'Motion' ? 'actuator' : 'other',
    version: '1.0.0',
    description: e.description || `${e.name}, from the Tariro part catalogue.`,
    author: 'Tariro Studio',
    tags: e.keywords.slice(0, 12).map((k) => k.slice(0, 30)),
    createdAt: t,
    updatedAt: t,
    dimensions: [Math.max(w, 0.1), Math.max(h, 0.1), Math.max(d, 0.1)],
    shapes: [
      {
        id: 'model',
        name: e.name.slice(0, 60),
        shape: 'mesh',
        size: [Math.max(w, 0.1), Math.max(h, 0.1), Math.max(d, 0.1)],
        position: [0, h / 2, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        colour: '#ffffff',
        material: 'plastic',
        opacity: 1,
        texture: 'none',
        asset: 'model',
      },
    ],
    assets: [asset],
    pins: e.pins,
    mounts: [],
    behaviour: e.behaviour,
  };
}

/** The catalogue parts that match a search: every word in the name, group or keywords. */
export function searchCatalogue(query: string, list: readonly CatalogueEntry[] = CATALOGUE): CatalogueEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...list];
  return list.filter((e) => {
    const hay = `${e.name} ${e.group} ${e.keywords.join(' ')}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
