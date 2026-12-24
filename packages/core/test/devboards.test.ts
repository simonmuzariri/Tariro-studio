/** The Raspberry Pi Pico and the ESP32-S3-DevKitC-1: pins from the makers' pinouts, 3.3 V logic. */
import { describe, expect, it } from 'vitest';
import { analyseLayout, benchConnectors, boardHoles, freeBoardColumn, layoutFromCircuit, nearestBoardColumn, boardLogic, boardPlacement, boardSpan, breadboardPlacement, CircuitSimulator, getBoard, holePosition, pinOptions, pinPosition, placeOnBreadboard, ROWS, type CircuitLayout } from '../src/index.js';

const pico = getBoard('pico');
const devkit = getBoard('esp32-s3-devkitc');
const at = (b: typeof pico, p: string) => pinPosition(b, `pin:${p}`)!;

describe('Raspberry Pi Pico', () => {
  it('has the official pinout: GP0 beside the USB, GP15 at the far end, GP16 opposite it, ADC0–2 on GP26–28', () => {
    expect(at(pico, '0').x).toBeGreaterThan(at(pico, '15').x + 45); // pin 1 near the USB (+x), pin 20 at the other end
    expect(at(pico, '0').z).toBeCloseTo(at(pico, '15').z, 5);
    expect(at(pico, '16').x).toBeCloseTo(at(pico, '15').x, 5); // pin 21 faces pin 20
    expect(Math.abs(at(pico, '16').z - at(pico, '15').z)).toBeCloseTo(17.78, 5); // the rows are 0.7" apart
    expect(at(pico, 'A0').x - at(pico, '22').x).toBeCloseTo(2 * 2.54, 5); // RUN between GP22 and GP26
    expect(benchConnectors(pico)).toEqual(expect.arrayContaining(['3V3', '5V', 'GND', 'GNDx8']));
    expect(pinPosition(pico, 'pin:25')).toBeUndefined(); // the LED is on the board, not on a pin
  });

  it('is MicroPython at 3.3 V, with pins named as printed', () => {
    expect(pico.languages).toEqual(['micropython']);
    expect(boardLogic(pico)).toMatchObject({ volts: 3.3, adcMax: 4095 });
    expect(pinOptions(pico, 'digital')[4]).toEqual(['GP4', '4']);
    expect(pinOptions(pico, 'analog')[0]).toEqual(['A0 · GPIO26', 'A0']);
  });

  it('a potentiometer on 3V3 reads half way at A0', async () => {
    const l: CircuitLayout = {
      version: 1,
      parts: [{ id: 'pot', kind: 'potentiometer', row: 2, col: 3, rotation: 0 }],
      wires: [
        { id: 'w1', from: 'pin:A0', to: 'bb:a4', colour: '#e53935' },
        { id: 'w2', from: 'pin:3V3', to: 'bb:a5', colour: '#e53935' },
        { id: 'w3', from: 'pin:GND', to: 'bb:a3', colour: '#212121' },
      ],
    };
    const a = analyseLayout(l, pico);
    expect(a.problems).toEqual([]);
    const sim = new CircuitSimulator(a.circuit, pico);
    expect(await sim.analogRead(0)).toBeCloseTo(2048, -1);
  });
});

describe('ESP32-S3-DevKitC-1', () => {
  it('has J1 and J3 as in Espressif’s guide, pin 1 at the module end', () => {
    expect(at(devkit, '3V3').x).toBeLessThan(at(devkit, '4').x); // J1: 3V3, 3V3, RST, 4…
    expect(at(devkit, '4').x - at(devkit, '3V3').x).toBeCloseTo(3 * 2.54, 5);
    expect(Math.abs(at(devkit, '1').z - at(devkit, '4').z)).toBeCloseTo(22.86, 5); // J3 is the other row, 0.9" away
    expect(at(devkit, '21').x - at(devkit, '1').x).toBeCloseTo(14 * 2.54, 5); // J3 pin 18 is GPIO21, pin 4 is GPIO1
    for (const off of ['0', '19', '20', '35', '36', '37', '43', '44']) expect(pinPosition(devkit, `pin:${off}`), off).toBeUndefined();
    expect(devkit.pins.digital).not.toContain(35);
  });
});

describe('boards plugged into the breadboard, as in real life', () => {
  const nano = getBoard('arduino-nano');
  const plugged = (b: typeof nano, col: number, extra: Partial<CircuitLayout> = {}): CircuitLayout => ({ version: 1, breadboard: true, board: true, boardInBreadboard: { col }, parts: [], wires: [], ...extra });

  it('puts the pin rows across the centre gap: Nano in d and h, Pico in d and i, DevKitC in b and i', () => {
    const rows = (b: typeof nano) => [...new Set([...boardHoles(plugged(b, 5), b)!.values()].map((h) => h[3]))].sort();
    expect(rows(nano)).toEqual(['d', 'h']);
    expect(rows(pico)).toEqual(['d', 'i']);
    expect(rows(devkit)).toEqual(['b', 'i']);
    expect([boardSpan(nano), boardSpan(pico), boardSpan(devkit)]).toEqual([15, 20, 22]);
  });

  it('each pin joins its own strip: an LED in the strip of D13 lights from pin 13', async () => {
    const l = plugged(nano, 8);
    const hole13 = boardHoles(l, nano)!.get('13')!; // a breadboard hole like bb:h8
    // In the board's columns every strip has a pin in it: the LED goes beyond the board (columns 25–30),
    // with a wire from a free hole in D13's strip, as you would on a real breadboard.
    const free = `bb:${hole13[3]! >= 'f' ? 'j' : 'a'}${hole13.slice(4)}`;
    const withLed: CircuitLayout = {
      ...l,
      parts: [
        { id: 'r', kind: 'resistor', row: 0, col: 25, rotation: 0, ohms: 220 }, // a25–a29
        { id: 'led', kind: 'led', row: 1, col: 29, rotation: 0, colour: 'red' }, // b29 (+), b30 (−)
      ],
      wires: [
        { id: 'w13', from: free, to: 'bb:c25', colour: '#e53935' },
        { id: 'g', from: 'bb:c30', to: 'pin:GND', colour: '#212121' },
      ],
    };
    const a = analyseLayout(withLed, nano);
    expect(a.problems).toEqual([]);
    expect(a.nodeOf.get(hole13)).toBe(a.nodeAt('pin:13'));
    const sim = new CircuitSimulator(a.circuit, nano);
    await sim.digitalWrite(13, true);
    expect(sim.getState().parts['led']!.level).toBeGreaterThan(0.5);
    // Two pins never share a strip (that would short them).
    expect(new Set(boardHoles(l, nano)!.values()).size).toBe(boardHoles(l, nano)!.size);
  });

  it('says so when a leg shares a hole with a pin, or the board hangs off the end', () => {
    const l = plugged(nano, 8);
    const hole = boardHoles(l, nano)!.get('13')!;
    const clash = analyseLayout({ ...l, parts: [{ id: 'led', kind: 'led', row: ROWS.indexOf(hole[3]!), col: Number(hole.slice(4)), rotation: 0 }] }, nano);
    expect(clash.problems.map((p) => p.message).join(' ')).toContain('where a pin of Arduino Nano already is');
    expect(analyseLayout(plugged(devkit, 20), devkit).problems.map((p) => p.message).join(' ')).toContain('hangs off the end of the breadboard');
  });

  it('sits over the holes its pins are in, and follows the breadboard when it moves', () => {
    const l = plugged(pico, 6);
    const p13 = pinPosition(pico, 'pin:13', boardPlacement(l, pico))!;
    const h = boardHoles(l, pico)!.get('13')!;
    const bb = breadboardPlacement(l);
    const hole = placeOnBreadboard(bb, holePosition(h)!.x, holePosition(h)!.z);
    expect(p13.x).toBeCloseTo(hole.x, 5);
    expect(p13.z).toBeCloseTo(hole.z, 5);
    const moved = { ...l, breadboardAt: { x: 40, z: 10 } };
    const p13b = pinPosition(pico, 'pin:13', boardPlacement(moved, pico))!;
    expect(p13b.x - p13.x).toBeCloseTo(40, 5);
  });
});

describe('putting the boards in and out of the breadboard', () => {
  const nano = getBoard('arduino-nano');
  const empty: CircuitLayout = { version: 1, breadboard: true, board: true, parts: [], wires: [] };

  it('goes in at the free columns nearest the right end, and not where parts are', () => {
    expect(freeBoardColumn(empty, nano)).toBe(16); // columns 16–30
    const busy: CircuitLayout = { ...empty, parts: [{ id: 'led', kind: 'led', row: 7, col: 25, rotation: 0 }] }; // h25: a Nano pin hole
    const col = freeBoardColumn(busy, nano)!;
    expect(col + 14).toBeLessThan(25);
    expect(freeBoardColumn(empty, getBoard('arduino-uno'))).toBeUndefined(); // an Uno has sockets on top
  });

  it('dropped on the breadboard, it plugs in at the columns nearest the drop', () => {
    const where = boardPlacement({ ...empty, boardInBreadboard: { col: 4 } }, nano);
    expect(nearestBoardColumn(empty, nano, { x: where.x + 1, z: where.z })).toBe(4);
  });

  it('Build from blocks puts a Nano in a full breadboard and wires from the pins’ strips, and Blink lights the LED', async () => {
    const circuit = { parts: [
      { kind: 'resistor' as const, id: 'r', label: 'R', a: 'D13', b: 'm', ohms: 220 },
      { kind: 'led' as const, id: 'led:D13', label: 'LED', anode: 'm', cathode: 'GND', colour: 'red' as const },
    ] };
    const { layout } = layoutFromCircuit(circuit, nano);
    expect(layout.breadboardSize).toBe('full');
    expect(layout.boardInBreadboard).toEqual({ col: 49 }); // columns 49–63
    // No wire goes to the board's pins themselves: they start in a free hole of the pin's strip.
    expect(layout.wires.every((w) => !w.from.startsWith('pin:') && !w.to.startsWith('pin:'))).toBe(true);
    const a = analyseLayout(layout, nano);
    expect(a.problems).toEqual([]);
    const sim = new CircuitSimulator(a.circuit, nano);
    await sim.digitalWrite(13, true);
    const led = a.circuit.parts.find((p) => p.kind === 'led')!;
    expect(sim.getState().parts[led.id]!.level).toBeGreaterThan(0.5);
  });
});
