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

/**
 * Parts that stand up on the bench instead of lying as their model is built: how far each one leans
 * back from lying face-up, degrees about its width (the multimeter stands on its tilt stand, its
 * display at the top, facing the learner).
 */
const STANDING: Record<string, number> = { multimeter: 70 };

/** A catalogue part as a part of the learner's own kind, ready to put on the bench. */
export function catalogueDef(e: CatalogueEntry): CustomPart {
  const tilt = STANDING[e.key];
  if (tilt !== undefined) return standUp(lyingDef(e), tilt);
  return (e.legs && withLegs(lyingDef(e), e.legs)) || lyingDef(e);
}

/** How a catalogue part is turned (Euler XYZ, degrees) so the pins of a header that point `dir` point down. */
function legTurn(dir: readonly number[], alongZ: boolean): [number, number, number] {
  const [x, y, z] = dir.map((v) => Math.round(v)) as [number, number, number];
  // Pins already down: only turn the row to run left to right.
  if (y === -1) return [0, alongZ ? 90 : 0, 0];
  // Right-angle headers: the board stands up on its pins, its components towards the learner (+z).
  if (x === 1) return [0, -90, -90];
  if (x === -1) return [0, 90, 90];
  if (z === 1) return [90, 0, 0];
  if (z === -1) return [90, 180, 0];
  return [0, 0, 0];
}

/** A point turned by Euler XYZ angles (degrees), as three.js turns an object: Z first, then Y, then X. */
function turnXYZ([ax, ay, az]: readonly number[], [x, y, z]: readonly number[]): [number, number, number] {
  const [cx, sx, cy, sy, cz, sz] = [ax, ay, az].flatMap((d) => [Math.cos((d! * Math.PI) / 180), Math.sin((d! * Math.PI) / 180)]) as number[];
  let [px, py, pz] = [x! * cz! - y! * sz!, x! * sz! + y! * cz!, z!];
  [px, pz] = [px * cy! + pz * sy!, -px * sy! + pz * cy!];
  [py, pz] = [py * cx! - pz * sx!, py * sx! + pz * cx!];
  return [px, py, pz];
}

const r2 = (v: number) => Math.round(v * 100) / 100 || 0;

/**
 * A part with a row of header pins (or leads) that push into a breadboard: turned so those pins point
 * down in a row along x, their tips at its base, the row's middle at its centre (as the breadboard
 * expects a part's legs). Undefined when the pins are not one straight row on the 2.54 mm grid.
 */
function withLegs(def: CustomPart, legs: NonNullable<CatalogueEntry['legs']>): CustomPart | undefined {
  const [w, h, d] = def.dimensions;
  const own = (id: string) => def.pins.find((p) => p.id === id);
  const raw = legs.pins.map(own);
  if (raw.length < 1 || raw.some((p) => !p)) return undefined;
  // Pins measured from the model's centre (their y was from its bottom).
  const centred = (p: [number, number, number]): [number, number, number] => [p[0], p[1] - h / 2, p[2]];
  const xs = raw.map((p) => p!.position[0]);
  const zs = raw.map((p) => p!.position[2]);
  const alongZ = Math.max(...zs) - Math.min(...zs) > Math.max(...xs) - Math.min(...xs);
  const turn = legTurn(legs.dir, alongZ);
  const at = new Map(def.pins.map((p) => [p.id, turnXYZ(turn, centred(p.position))]));
  const row = legs.pins.map((id) => ({ id, p: at.get(id)! })).sort((a, b) => a.p[0] - b.p[0]);
  const tip = Math.min(...row.map((r) => r.p[1]));
  const mid = [(row[0]!.p[0] + row.at(-1)!.p[0]) / 2, row.reduce((n, r) => n + r.p[2], 0) / row.length];
  // One row: in line, 2.54 mm apart, the tips about level (an LED's anode lead is a little longer).
  for (const [i, r] of row.entries()) {
    if (Math.abs(r.p[1] - tip) > 3.5 || Math.abs(r.p[2] - mid[1]!) > 0.6) return undefined;
    if (i && Math.abs(r.p[0] - row[i - 1]!.p[0] - 2.54) > 0.35) return undefined;
  }
  const shift = (p: readonly number[]): [number, number, number] => [r2(p[0]! - mid[0]!), r2(p[1]! - tip), r2(p[2]! - mid[1]!)];
  // Its size once turned: the box around the turned corners.
  const corners = [-1, 1].flatMap((sx) => [-1, 1].flatMap((sy) => [-1, 1].map((sz) => turnXYZ(turn, [(sx * w) / 2, (sy * h) / 2, (sz * d) / 2]))));
  const size = [0, 1, 2].map((i) => r2(Math.max(...corners.map((c) => c[i]!)) - Math.min(...corners.map((c) => c[i]!)))) as [number, number, number];
  // Legs in their row: exactly on the grid, so they line up with the holes.
  const first = -((row.length - 1) / 2) * 2.54;
  const legAt = new Map(row.map((r, i) => [r.id, [r2(first + i * 2.54), 0, 0] as [number, number, number]]));
  return {
    ...def,
    // 1.1.0: the version that plugs into the breadboard (projects with 1.0.0 are offered it).
    version: '1.1.0',
    dimensions: size,
    shapes: def.shapes.map((sh) => ({ ...sh, position: shift([0, 0, 0]), rotation: turn })),
    pins: def.pins.map((p) => ({ ...p, position: legAt.get(p.id) ?? shift(at.get(p.id)!) })),
    plug: { pins: row.map((r) => r.id), ...(legs.depth ? { depth: legs.depth } : {}) },
  };
}

/** The part stood up: its model turned `deg` about its width, resting on the table, its pins turned with it. */
function standUp(def: CustomPart, deg: number): CustomPart {
  const [w, h, d] = def.dimensions;
  const t = (deg * Math.PI) / 180;
  const [c, s] = [Math.cos(t), Math.sin(t)];
  const tall = h * c + d * s;
  const deep = h * s + d * c;
  const turn = ([x, y, z]: [number, number, number]): [number, number, number] => {
    const [py, pz] = [y - h / 2, z];
    return [x, py * c - pz * s + tall / 2, py * s + pz * c].map((v) => Math.round(v * 100) / 100) as [number, number, number];
  };
  return {
    ...def,
    dimensions: [w, tall, deep],
    shapes: def.shapes.map((sh) => ({ ...sh, position: [0, tall / 2, 0], rotation: [deg, 0, 0] })),
    pins: def.pins.map((p) => ({ ...p, position: turn(p.position) })),
  };
}

function lyingDef(e: CatalogueEntry): CustomPart {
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
