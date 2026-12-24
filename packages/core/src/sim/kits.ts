/**
 * "Build it for real": what is on the bench, as a parts list, and which Tariro kits have those parts.
 * The kits' contents follow the Tariro shop (packages/site/src/data/kits.ts): the Mini Starter Kit,
 * the Robotics Kit Alpha, the IoT Kit, the boards sold on their own and the Servo Mini Arm.
 */
import { PART_KINDS, type CircuitLayout, type PlaceableKind } from './layout.js';

export interface TariroKit {
  /** The shop's id for it (/shop/<id>). */
  id: string;
  name: string;
  /** Bench parts it has. */
  parts: readonly PlaceableKind[];
  /** Kits on the table it has (fixture kinds). */
  fixtures: readonly string[];
  /** The boards it comes with (board ids). */
  boards: readonly string[];
  breadboard: boolean;
}

export const TARIRO_KITS: readonly TariroKit[] = [
  { id: 'starter-kit', name: 'Tariro Mini Starter Kit', parts: ['led', 'resistor', 'button', 'potentiometer', 'buzzer', 'soil-moisture', 'ir-obstacle'], fixtures: [], boards: ['malkon-one'], breadboard: true },
  { id: 'robotics-kit', name: 'Tariro Robotics Kit Alpha', parts: ['chassis', 'dc-motor', 'speed-sensor', 'ir-obstacle', 'ultrasonic', 'colour-sensor', 'servo', 'battery'], fixtures: ['servo'], boards: ['tariro'], breadboard: false },
  { id: 'iot-kit', name: 'Tariro IoT Kit', parts: ['ldr', 'ir-obstacle', 'potentiometer', 'buzzer', 'button', 'resistor', 'led', 'rgb-led'], fixtures: [], boards: ['malkon-esp32s3'], breadboard: true },
  { id: 'servo-mini-arm', name: 'Servo Mini Arm with PCA9685 driver', parts: ['servo'], fixtures: ['servo-arm', 'pca9685', 'servo'], boards: [], breadboard: false },
  { id: 'tariro-board', name: 'Malkon SMRS', parts: [], fixtures: [], boards: ['tariro'], breadboard: false },
  { id: 'malkon-one', name: 'Malkon One', parts: [], fixtures: [], boards: ['malkon-one'], breadboard: false },
  { id: 'malkon-esp32', name: 'Malkon ESP32', parts: [], fixtures: [], boards: ['malkon-esp32s3'], breadboard: false },
];

const FIXTURE_NAMES: Record<string, string> = { 'servo-arm': 'Servo Mini Arm', pca9685: 'PCA9685 servo driver', 'battery-pack': '4 × AA battery pack', servo: 'Servo', block: 'Block to pick up' };

export interface ShoppingItem {
  /** What it is, as the shop names it. */
  name: string;
  count: number;
  /** In which of the kits suggested (their names), or none. */
  inKits: string[];
}
export interface ShoppingList {
  items: ShoppingItem[];
  /** Kits that cover the parts, fewest first: each one adds what the ones before did not have. */
  kits: Array<{ id: string; name: string; covers: string[] }>;
  /** Parts on the bench no Tariro kit has yet (bought on their own). */
  notInKits: string[];
}

/** The bench as a parts list, with the Tariro kits that have them (a greedy choice: the kit with the most still needed first). */
export function shoppingList(layout: CircuitLayout, boardId: string, boardName: string): ShoppingList {
  type Need = { key: string; name: string; count: number; test: (k: TariroKit) => boolean };
  const needs: Need[] = [];
  const add = (key: string, name: string, test: (k: TariroKit) => boolean) => {
    const n = needs.find((x) => x.key === key);
    if (n) n.count++;
    else needs.push({ key, name, count: 1, test });
  };
  const boardShown = layout.board !== false && (layout.board === true || layout.parts.length > 0 || layout.wires.length > 0);
  if (boardShown) add(`board:${boardId}`, boardName.replace(/\s*\(.*\)$/, ''), (k) => k.boards.includes(boardId));
  if (layout.breadboard !== false && (layout.breadboard === true || layout.parts.some((p) => p.kind !== 'chassis'))) add('breadboard', layout.breadboardSize === 'full' ? 'Breadboard (830 holes)' : 'Breadboard (400 holes)', (k) => k.breadboard);
  for (const p of layout.parts) add(`part:${p.kind}`, PART_KINDS[p.kind].name, (k) => k.parts.includes(p.kind));
  for (const f of layout.fixtures ?? []) {
    if (f.kind === 'custom' || f.kind === 'block') continue;
    add(`fixture:${f.kind}`, FIXTURE_NAMES[f.kind] ?? f.kind, (k) => k.fixtures.includes(f.kind));
  }
  if (layout.wires.length) add('wires', 'Jumper wires', (k) => k.breadboard || k.id === 'robotics-kit');
  const wires = needs.find((n) => n.key === 'wires');
  if (wires) wires.count = layout.wires.length;

  const open = new Set(needs.filter((n) => TARIRO_KITS.some((k) => n.test(k))).map((n) => n.key));
  const kits: ShoppingList['kits'] = [];
  while (open.size) {
    let best: TariroKit | undefined;
    let bestCovers: Need[] = [];
    for (const k of TARIRO_KITS) {
      if (kits.some((x) => x.id === k.id)) continue;
      const covers = needs.filter((n) => open.has(n.key) && n.test(k));
      if (covers.length > bestCovers.length) {
        best = k;
        bestCovers = covers;
      }
    }
    if (!best) break;
    kits.push({ id: best.id, name: best.name, covers: bestCovers.map((n) => n.name) });
    for (const n of bestCovers) open.delete(n.key);
  }
  return {
    items: needs.map((n) => ({ name: n.name, count: n.count, inKits: kits.filter((k) => k.covers.includes(n.name)).map((k) => k.name) })),
    kits,
    notInKits: needs.filter((n) => !TARIRO_KITS.some((k) => n.test(k))).map((n) => n.name),
  };
}
