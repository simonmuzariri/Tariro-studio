import { describe, expect, it } from 'vitest';
import {
  analyseLayout,
  boardOnBench,
  CircuitSimulator,
  customCircuitParts,
  generateKicadProject,
  getBoard,
  isConnector,
  ledColour,
  netLabel,
  netRole,
  padFinish,
  parseCustomPart,
  parseOhms,
  parseVolts,
  partProblems,
  readBoard,
  rotateLocal,
  stackupColour,
  templateDesign,
  type BoardBench,
  type CircuitLayout,
  type CustomPart,
} from '../src/index.js';

/** The LED indicator template as the PCB Designer writes it: J1 (+5 V, GND), R1 330 Ω, D1. */
function ledBoard(): string {
  const g = generateKicadProject(templateDesign('led-indicator', 'LED board'));
  return g.files[Object.keys(g.files).find((f) => f.endsWith('.kicad_pcb'))!]!;
}

/** A small board written by hand: a red ENIG board, a part on the back, a rotated footprint, KiCad 10 nets. */
const HAND_BOARD = `(kicad_pcb (version 20250114) (generator "pcbnew")
  (general (thickness 1.2))
  (layers (0 "F.Cu" signal "top_cu") (2 "B.Cu" signal) (37 "F.SilkS" user "F.Silkscreen"))
  (setup (stackup
    (layer "F.SilkS" (type "Top Silk Screen") (color "Yellow"))
    (layer "F.Mask" (type "Top Solder Mask") (color "Red") (thickness 0.01))
    (layer "B.Mask" (type "Bottom Solder Mask") (color "#102040FF"))
    (copper_finish "ENIG")))
  (footprint "Button_Switch_THT:SW_PUSH_6mm" (layer "B.Cu") (at 10 20 90)
    (property "Reference" "SW1") (property "Value" "SW_Push")
    (pad "1" thru_hole circle (at 0 0) (size 2 2) (drill 1.1) (net "/IN"))
    (pad "2" thru_hole circle (at 6.5 0) (size 2 2) (drill 1.1) (net "GND"))
    (pad "1" thru_hole circle (at 0 4.5) (size 2 2) (drill 1.1) (net "/IN"))
    (pad "2" thru_hole circle (at 6.5 4.5) (size 2 2) (drill 1.1) (net "GND"))
    (model "\${KICAD10_3DMODEL_DIR}/Button_Switch_THT.3dshapes/SW_PUSH_6mm.step"))
  (footprint "Connector_PinHeader_2.54mm:PinHeader_1x03_P2.54mm_Vertical" (layer "F.Cu") (at 30 20)
    (property "Reference" "J1") (property "Value" "Conn_01x03")
    (pad "1" thru_hole rect (at 0 0) (size 1.7 1.7) (drill 1) (net 1 "/IN"))
    (pad "2" thru_hole oval (at 0 2.54) (size 1.7 1.7) (drill 1) (net 2 "GND"))
    (pad "3" thru_hole oval (at 0 5.08) (size 1.7 1.7) (drill 1) (net 3 "unconnected-(J1-Pad3)")))
  (footprint "Connector_PinHeader_2.54mm:PinHeader_1x02_P2.54mm_Vertical" (layer "F.Cu") (at 40 20)
    (property "Reference" "J2") (property "Value" "Conn_01x02")
    (pad "1" thru_hole rect (at 0 0) (size 1.7 1.7) (drill 1) (net "/IN"))
    (pad "2" thru_hole oval (at 0 2.54) (size 1.7 1.7) (drill 1) (net "+3V3")))
  (footprint "Resistor_SMD:R_0805" (layer "F.Cu") (at 20 10)
    (property "Reference" "R1") (property "Value" "10k")
    (pad "1" smd roundrect (at -1 0) (size 1 1.2) (net "+3V3"))
    (pad "2" smd roundrect (at 1 0) (size 1 1.2) (net "/IN")))
  (footprint "Package_DIP:DIP-8_W7.62mm" (layer "F.Cu") (at 50 10)
    (property "Reference" "U1") (property "Value" "NE555")
    (pad "1" thru_hole rect (at 0 0) (size 1.6 1.6) (drill 0.8) (net "GND")))
  (footprint "Capacitor_SMD:C_0805" (layer "F.Cu") (at 25 10)
    (property "Reference" "C1") (property "Value" "100n")
    (pad "1" smd roundrect (at -1 0) (size 1 1.2) (net "+3V3"))
    (pad "2" smd roundrect (at 1 0) (size 1 1.2) (net "GND")))
  (footprint "MountingHole:MountingHole_3.2mm_M3" (layer "F.Cu") (at 3 3)
    (property "Reference" "H1") (property "Value" "MountingHole")
    (attr exclude_from_pos_files exclude_from_bom)
    (pad "" np_thru_hole circle (at 0 0) (size 3.2 3.2) (drill 3.2)))
)`;

describe('PCB 3D and the workbench: reading a component value', () => {
  it('reads resistances the way they are printed', () => {
    expect(parseOhms('330')).toBe(330);
    expect(parseOhms('4k7')).toBe(4700);
    expect(parseOhms('10K')).toBe(10_000);
    expect(parseOhms('2.2k')).toBe(2200);
    expect(parseOhms('1M')).toBe(1_000_000);
    expect(parseOhms('220R')).toBe(220);
    expect(parseOhms('330 Ω')).toBe(330);
    expect(parseOhms('1R5')).toBe(1.5);
    expect(parseOhms('LED')).toBeNaN();
  });
  it('reads battery voltages, LED colours, net roles and finishes', () => {
    expect(parseVolts('9V')).toBe(9);
    expect(parseVolts('3.7 V Li-ion')).toBe(3.7);
    expect(parseVolts('CR2032')).toBe(3);
    expect(parseVolts('4xAA')).toBe(6);
    expect(parseVolts('Battery')).toBeUndefined();
    expect(ledColour('LED_Green')).toBe('green');
    expect(ledColour('LED', 'LED_THT:LED_D5.0mm')).toBe('red');
    expect(ledColour('amber')).toBe('yellow');
    expect(netRole('GND')).toBe('ground');
    expect(netRole('/GND')).toBe('ground');
    expect(netRole('+5V')).toBe('power');
    expect(netRole('+3V3')).toBe('power');
    expect(netRole('VBUS')).toBe('power');
    expect(netRole('/SDA')).toBe('i2c-sda');
    expect(netRole('I2C_SCL')).toBe('i2c-scl');
    expect(netRole('/LED_A')).toBe('signal');
    expect(netLabel('Net-(R1-Pad2)')).toBe('');
    expect(netLabel('/LED_A')).toBe('LED_A');
    expect(padFinish('ENIG')).toBe('gold');
    expect(padFinish('OSP')).toBe('copper');
    // KiCad's default "None": boards are made tinned unless asked otherwise.
    expect(padFinish('None')).toBe('tin');
    expect(padFinish(undefined)).toBe('tin');
    expect(stackupColour('Red', { red: [1, 2, 3] })).toEqual([1, 2, 3]);
    expect(stackupColour('#102040FF', {})).toEqual([16, 32, 64]);
  });
  it('turns a footprint-local point into the board as the editor does (counter-clockwise, y down)', () => {
    const [x, y] = rotateLocal(1, 0, 90);
    expect(x).toBeCloseTo(0);
    expect(y).toBeCloseTo(-1);
  });
});

describe('PCB 3D and the workbench: reading a board', () => {
  it('reads the generated LED board: parts, pads, nets, pin names, the default look', () => {
    const facts = readBoard(ledBoard());
    expect(facts.footprints.map((f) => f.ref).sort()).toEqual(['D1', 'J1', 'R1']);
    const d1 = facts.footprints.find((f) => f.ref === 'D1')!;
    expect(d1.pads.map((p) => [p.number, p.net, p.pin])).toEqual([
      ['1', 'GND', 'K'],
      ['2', '/LED_A', 'A'],
    ]);
    expect(d1.side).toBe('top');
    expect(facts.look.finish).toBe('tin');
    expect(facts.look.thickness).toBe(1.6);
    expect(facts.layerNames['F.Cu']).toBe('F.Cu');
  });
  it('reads the stackup colours, a part on the back, rotated pads and both net formats', () => {
    const facts = readBoard(HAND_BOARD);
    expect(facts.look.mask.top).toEqual([168, 32, 30]);
    expect(facts.look.mask.bottom).toEqual([16, 32, 64]);
    expect(facts.look.silk.top).toEqual([232, 204, 48]);
    expect(facts.look.finish).toBe('gold');
    expect(facts.look.thickness).toBe(1.2);
    expect(facts.layerNames['F.Cu']).toBe('top_cu');
    expect(facts.layerNames['F.SilkS']).toBe('F.Silkscreen');
    const sw = facts.footprints.find((f) => f.ref === 'SW1')!;
    expect(sw.side).toBe('bottom');
    expect(sw.hasModel).toBe(true);
    // Pad 2 is 6.5 mm along the footprint's x; turned 90°, that is 6.5 mm up the board.
    expect(sw.pads[1]!.x).toBeCloseTo(10);
    expect(sw.pads[1]!.y).toBeCloseTo(13.5);
    expect(sw.pads[1]!.net).toBe('GND');
    const j1 = facts.footprints.find((f) => f.ref === 'J1')!;
    expect(j1.pads.map((p) => p.net)).toEqual(['/IN', 'GND', '']);
    expect(isConnector(j1)).toBe(true);
    expect(facts.footprints.find((f) => f.ref === 'H1')!.boardOnly).toBe(true);
  });
  it('refuses a file that is not a board', () => {
    expect(() => readBoard('(kicad_sch (version 1))')).toThrow(/not a board/);
  });
});

describe('PCB 3D and the workbench: the board as a part', () => {
  it('the LED board: two pins, and R1 and D1 in series between them', () => {
    const b = boardOnBench(readBoard(ledBoard()));
    expect(b.pins.map((p) => [p.id, p.role, p.net])).toEqual([
      ['J1-1', 'power', '+5V'],
      ['J1-2', 'ground', 'GND'],
    ]);
    expect(b.pins[0]!.name).toBe('J1 pin 1 · +5V');
    expect(b.elements).toEqual([
      { kind: 'resistor', ref: 'R1', a: 'J1-1', b: '~1', ohms: 330 },
      { kind: 'led', ref: 'D1', anode: '~1', cathode: 'J1-2', colour: 'red' },
    ]);
    expect(b.joins).toEqual([]);
    expect(b.simulated).toEqual(['D1', 'R1']);
    expect(b.notSimulated).toEqual([]);
  });
  it('joins connector pins on one net, simulates a push button, lists chips as not simulated', () => {
    const b = boardOnBench(readBoard(HAND_BOARD));
    expect(b.pins.map((p) => p.id)).toEqual(['J1-1', 'J1-2', 'J1-3', 'J2-1', 'J2-2']);
    // /IN is on J1 pin 1 and J2 pin 1: the board's copper joins them.
    expect(b.joins).toEqual([['J1-1', 'J2-1']]);
    const sw = b.elements.find((e) => e.ref === 'SW1');
    expect(sw).toEqual({ kind: 'button', ref: 'SW1', a: 'J1-1', b: 'J1-2' });
    expect(b.elements.find((e) => e.ref === 'R1')).toEqual({ kind: 'resistor', ref: 'R1', a: 'J2-2', b: 'J1-1', ohms: 10_000 });
    // Capacitors are open at DC and quiet; a chip is named.
    expect(b.notSimulated).toEqual(['U1']);
  });
});

/** A workbench part from a board, as the PCB Designer makes it (without the 3D model). */
function boardPart(b: BoardBench): CustomPart {
  const t = '2026-12-21T00:00:00.000Z';
  return {
    format: 'tariro-part',
    schemaVersion: 1,
    id: 'pcb-led-board-abc123',
    name: 'LED board',
    category: 'pcb',
    version: '1.0.0',
    createdAt: t,
    updatedAt: t,
    dimensions: [20, 10, 20],
    shapes: [{ id: 'board', name: 'Circuit board', shape: 'box', size: [20, 1.6, 20], position: [0, 0.8, 0], rotation: [0, 0, 0], scale: [1, 1, 1], colour: '#1a6b3c', material: 'pcb', opacity: 1, texture: 'none' }],
    pins: b.pins.map((p, i) => ({ id: p.id, name: p.name, role: p.role, position: [i * 2.54, 8, 0] as [number, number, number] })),
    mounts: [],
    behaviour: { model: 'circuit', parts: b.elements, joins: b.joins, board: 'LED board' },
  };
}

describe('PCB 3D and the workbench: the board works on the bench', () => {
  const uno = getBoard('arduino-uno');
  const W = (id: string, from: string, to: string) => ({ id, from, to, colour: '#1e88e5' });
  const bench = (def: CustomPart, wires: CircuitLayout['wires']): CircuitLayout => ({ version: 1, board: true, parts: [], wires, fixtures: [{ id: 'cp-1', kind: 'custom', part: def.id, x: 120, z: 120, turn: 0 }], customParts: [def] });

  it('is a valid part, and one wired to a pin it does not have is refused', () => {
    const def = boardPart(boardOnBench(readBoard(ledBoard())));
    expect(parseCustomPart(def).ok).toBe(true);
    const broken: CustomPart = { ...def, pins: def.pins.slice(0, 1) };
    expect(partProblems(broken).some((p) => p.severity === 'error' && /J1-2/.test(p.message))).toBe(true);
  });

  it('becomes the simulator’s parts: inside nets are the board’s own, joined pins get copper between them', () => {
    const b = boardOnBench(readBoard(HAND_BOARD));
    const parts = customCircuitParts(boardPart(b), 'cp-1', 'Board', (pin) => `node:${pin}`);
    expect(parts.find((p) => p.id === 'cp-1/SW1')).toMatchObject({ kind: 'button', a: 'node:J1-1', b: 'node:J1-2', label: 'Board SW1' });
    expect(parts.find((p) => p.id === 'cp-1/copper-1')).toMatchObject({ kind: 'resistor', a: 'node:J1-1', b: 'node:J2-1' });
    const led = customCircuitParts(boardPart(boardOnBench(readBoard(ledBoard()))), 'cp-1', 'LED board', (pin) => `node:${pin}`);
    expect(led.find((p) => p.id === 'cp-1/D1')).toMatchObject({ kind: 'led', anode: 'cp-1:~1', cathode: 'node:J1-2' });
  });

  it('the LED on the board lights from an Arduino pin through its own resistor', async () => {
    const def = boardPart(boardOnBench(readBoard(ledBoard())));
    const layout = bench(def, [W('w1', 'fx:cp-1:J1-1', 'pin:13'), W('w2', 'fx:cp-1:J1-2', 'pin:GND')]);
    const a = analyseLayout(layout, uno);
    expect(a.circuit.parts.map((p) => p.id).sort()).toEqual(['cp-1/D1', 'cp-1/R1']);
    const sim = new CircuitSimulator(a.circuit, uno);
    await sim.digitalWrite(13, true);
    const d1 = sim.getState().parts['cp-1/D1']!;
    expect(d1.level).toBeGreaterThan(0);
    // (5 V − about 1.9 V) / 330 Ω: about 9 mA, well inside an LED's rating.
    expect(d1.milliamps).toBeGreaterThan(6);
    expect(d1.milliamps).toBeLessThan(12);
    await sim.digitalWrite(13, false);
    expect(sim.getState().parts['cp-1/D1']!.level).toBe(0);
  });

  it('a button on the board pulls an input low while held', async () => {
    const def = boardPart(boardOnBench(readBoard(HAND_BOARD)));
    // J1-1 (/IN) to pin 7, J1-2 to GND, J2-2 (+3V3, through R1 10 kΩ to /IN) to 5 V.
    const layout = bench(def, [W('w1', 'fx:cp-1:J1-1', 'pin:7'), W('w2', 'fx:cp-1:J1-2', 'pin:GND'), W('w3', 'fx:cp-1:J2-2', 'pin:5V')]);
    const sim = new CircuitSimulator(analyseLayout(layout, uno).circuit, uno);
    expect(await sim.digitalRead(7, false)).toBe(true);
    sim.setInput('cp-1/SW1', 1);
    expect(await sim.digitalRead(7, false)).toBe(false);
    sim.setInput('cp-1/SW1', 0);
    expect(await sim.digitalRead(7, false)).toBe(true);
  });
});
