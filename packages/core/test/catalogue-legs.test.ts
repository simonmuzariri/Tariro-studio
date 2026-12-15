import { describe, expect, it } from 'vitest';
import { analyseLayout, BOARDS, CATALOGUE, catalogueDef, catalogueEntry, emptyLayout, fixtureConn, freePlugHoles, type CircuitLayout } from '../src/index.js';

/** Catalogue sensors and displays push into the breadboard by their header pins (or leads). */
describe('catalogue parts in the breadboard', () => {
  const PLUGS: Record<string, string[]> = {
    oled: ['GND', 'VCC', 'SCL', 'SDA'],
    dht11: ['VCC', 'DATA', 'NC', 'GND'],
    sound: ['OUT', 'VCC', 'GND'],
    flame: ['DO', 'GND', 'VCC'],
    touch: ['GND', 'VCC', 'IO'],
    pir: ['VCC', 'OUT', 'GND'],
    'ldr-module': ['AO', 'DO', 'GND', 'VCC'],
    'water-level': ['GND', 'VCC', 'S'],
    'buzzer-module': ['GND', 'VCC', 'S'],
    'led-warm': ['K', 'A'],
  };
  for (const [key, pins] of Object.entries(PLUGS))
    it(`${key} has its legs in one row on the 2.54 mm grid`, () => {
      const def = catalogueDef(catalogueEntry(key));
      expect(def.plug?.pins).toEqual(pins);
      const xs = def.plug!.pins.map((id) => def.pins.find((p) => p.id === id)!.position);
      xs.forEach((p, i) => expect(p).toEqual([Math.round((i - (xs.length - 1) / 2) * 254) / 100, 0, 0]));
      // The part stands on its leg tips: nothing of it below them by more than the legs' depth.
      expect(def.shapes[0]!.position[1]).toBeGreaterThan(0);
    });

  it('parts with pins up, two rows or wire leads stay on the table', () => {
    for (const key of ['l298n', 'uln2003', 'a4988', 'relay-4', 'rain-plate', 'piezo-30', 'sonar-pan', 'bench-psu']) expect(catalogueDef(catalogueEntry(key)).plug, key).toBeUndefined();
  });

  it('the duplicates of built-in parts are hidden but still there for old projects', () => {
    const hidden = CATALOGUE.filter((e) => e.hidden).map((e) => e.key).sort();
    expect(hidden).toEqual(['ldr-bare', 'led-blue', 'led-green', 'led-red', 'led-white', 'led-yellow', 'rgb-bare']);
  });

  it('a pushed-in OLED joins the strips its legs are in', () => {
    const def = catalogueDef(catalogueEntry('oled'));
    const board = BOARDS.find((b) => b.id === 'uno') ?? BOARDS[0]!;
    const base: CircuitLayout = { ...emptyLayout(), breadboard: true, customParts: [def] };
    const holes = freePlugHoles(base, def, board)!;
    expect(holes).toEqual(['bb:a1', 'bb:a2', 'bb:a3', 'bb:a4']);
    const layout: CircuitLayout = { ...base, fixtures: [{ id: 'part-1', kind: 'custom', part: def.id, x: 0, z: 0, turn: 0, holes }], wires: [{ id: 'w1', from: 'bb:e3', to: 'pin:A5', colour: '#1e88e5' }] };
    const a = analyseLayout(layout, board);
    expect(a.problems.filter((p) => p.severity === 'error')).toEqual([]);
    expect(a.nodeAt(fixtureConn('part-1', 'SCL'))).toBeDefined();
    expect(a.nodeAt(fixtureConn('part-1', 'SCL'))).toBe(a.nodeAt('pin:A5'));
    expect(a.nodeAt(fixtureConn('part-1', 'SDA'))).not.toBe(a.nodeAt('pin:A5'));
    // The next part goes beside it, one column clear.
    expect(freePlugHoles(layout, catalogueDef(catalogueEntry('sound')), board)).toEqual(['bb:a6', 'bb:a7', 'bb:a8']);
  });
});
