import { describe, expect, it } from 'vitest';
import {
  answerQuestion,
  child,
  children,
  atomAt,
  designFromRequest,
  footprintBounds,
  generateKicadProject,
  generatedFootprint,
  isList,
  parseCheckReport,
  parseNetlist,
  parseSExpr,
  PCB_CATALOGUE,
  PCB_TEMPLATES,
  pcbPart,
  resolveDesign,
  reviewDesign,
  symbolFromLibrary,
  symbolPins,
  templateDesign,
  uuidFrom,
  writeSExpr,
  type CircuitDesign,
  type DesignError,
  type Netlist,
  type SExpr,
} from '../src/index.js';

const parse1 = (t: string) => parseSExpr(t)[0] as SExpr[];

describe('S-expressions', () => {
  it('round-trips quoting, escapes and nesting', () => {
    const text = '(kicad_sch (version 20231120) (property "Value" "a \\"q\\" b") (at 1.5 -2 0))';
    const e = parse1(text);
    expect(atomAt(child(e, 'property'), 2)).toBe('a "q" b');
    expect(parse1(writeSExpr(e))).toEqual(e);
  });
  it('rejects unbalanced input', () => {
    expect(() => parseSExpr('(a (b)')).toThrow();
    expect(() => parseSExpr('(a))')).toThrow();
    expect(() => parseSExpr('"open')).toThrow();
  });
  it('refuses hostile nesting depth', () => {
    expect(() => parseSExpr('('.repeat(500) + ')'.repeat(500))).toThrow(/deep/);
  });
});

describe('catalogue', () => {
  it('every part has pads for every pin, and unique ids', () => {
    expect(new Set(PCB_CATALOGUE.map((p) => p.id)).size).toBe(PCB_CATALOGUE.length);
    for (const p of PCB_CATALOGUE) {
      const pads = new Set(p.pads.map((x) => x.number));
      for (const pin of p.pins) expect(pads.has(pin.number), `${p.id} pin ${pin.number}`).toBe(true);
    }
  });
  it('the DevKitC has 38 pins with three GNDs', () => {
    const d = pcbPart('esp32-devkitc')!;
    expect(d.pins).toHaveLength(38);
    expect(d.pins.filter((p) => p.name === 'GND')).toHaveLength(3);
    // Rows are 25.4 mm apart.
    expect(d.pads.find((p) => p.number === '20')!.x - d.pads.find((p) => p.number === '1')!.x).toBeCloseTo(25.4);
  });
  it('generated footprints have a courtyard around the pads', () => {
    const fp = generatedFootprint(pcbPart('resistor')!, 'resistor');
    const b = footprintBounds(fp);
    expect(b.x0).toBeLessThan(-0.8);
    expect(b.x1).toBeGreaterThan(10.16 + 0.8);
  });
});

const led: CircuitDesign = {
  name: 'LED test',
  parts: [
    { ref: 'J1', part: 'header-2' },
    { ref: 'R1', part: 'resistor', value: '330' },
    { ref: 'D1', part: 'led' },
  ],
  nets: [
    { name: '+5V', pins: ['J1.1', 'R1.1'] },
    { name: 'LED_A', pins: ['R1.2', 'D1.A'] },
    { name: 'GND', pins: ['J1.2', 'D1.K'] },
  ],
  board: { layers: 2, groundPlane: true, mountingHoles: true },
};

describe('design resolution', () => {
  it('resolves pins by number and by name', () => {
    const r = resolveDesign(led);
    expect(r.netOf.get('D1.2')).toBe('LED_A');
    expect(r.netOf.get('D1.1')).toBe('GND');
  });
  it('a shared pin name joins every such pin', () => {
    const r = resolveDesign({ name: 'x', parts: [{ ref: 'U1', part: 'esp32-devkitc' }], nets: [{ name: 'GND', pins: ['U1.GND'] }], board: led.board });
    expect(r.nets[0]!.nodes).toHaveLength(3);
  });
  it('lists every problem', () => {
    try {
      resolveDesign({ ...led, parts: [...led.parts, { ref: 'X1', part: 'flux-capacitor' }], nets: [...led.nets, { name: 'BAD', pins: ['R1.1', 'Q9.1', 'D1.Z'] }] });
      expect.unreachable();
    } catch (e) {
      const p = (e as DesignError).problems.join('\n');
      expect(p).toMatch(/flux-capacitor/);
      expect(p).toMatch(/no part Q9/);
      expect(p).toMatch(/no pin "Z"/);
      expect(p).toMatch(/on two nets/);
    }
  });
});

describe('KiCad project generation (no KiCad libraries)', () => {
  const out = generateKicadProject(led);
  const sch = parse1(out.files['LED-test.kicad_sch']!);
  const pcb = parse1(out.files['LED-test.kicad_pcb']!);

  it('writes the project, schematic, board and its own libraries', () => {
    expect(Object.keys(out.files)).toEqual(expect.arrayContaining(['LED-test.kicad_pro', 'LED-test.kicad_sch', 'LED-test.kicad_pcb', 'tariro.kicad_sym', 'sym-lib-table', 'fp-lib-table', 'tariro.pretty/led.kicad_mod']));
    expect(JSON.parse(out.files['LED-test.kicad_pro']!).meta.filename).toBe('LED-test.kicad_pro');
    expect(out.generated.map((g) => g.ref).sort()).toEqual(['D1', 'H1', 'H2', 'H3', 'H4', 'J1', 'R1']);
  });

  it('places every symbol with embedded definitions and per-pin labels', () => {
    const libIds = children(child(sch, 'lib_symbols')!, 'symbol').map((s) => atomAt(s, 1));
    expect(libIds).toEqual(expect.arrayContaining(['tariro:resistor', 'tariro:led', 'power:GND', 'power:+5V', 'power:PWR_FLAG']));
    const placed = children(sch, 'symbol').filter((s) => !atomAt(child(s, 'lib_id'), 1)!.startsWith('power:'));
    expect(placed.map((s) => children(s, 'property').find((p) => atomAt(p, 1) === 'Reference')![2]).map((a) => (a as { atom: string }).atom).sort()).toEqual(['D1', 'H1', 'H2', 'H3', 'H4', 'J1', 'R1']);
    expect(children(sch, 'label').map((l) => atomAt(l, 1))).toEqual(['LED_A', 'LED_A']);
  });

  it('every pin end has a wire and the wire ends at a label or power symbol', () => {
    const wires = children(sch, 'wire').map((w) => children(child(w, 'pts')!, 'xy').map((p) => `${atomAt(p, 1)},${atomAt(p, 2)}`));
    const ends = new Set(wires.map((w) => w[1]));
    const anchors = [...children(sch, 'label'), ...children(sch, 'symbol').filter((s) => atomAt(child(s, 'lib_id'), 1)!.startsWith('power:'))].map((x) => `${atomAt(child(x, 'at'), 1)},${atomAt(child(x, 'at'), 2)}`);
    for (const a of anchors) expect(ends.has(a) || wires.some((w) => w[0] === a), a).toBe(true);
  });

  it('assigns nets to pads and links footprints to symbols', () => {
    const nets = children(pcb, 'net').map((n) => atomAt(n, 2));
    // Label nets are root-sheet nets ("/NAME") on the board; power nets keep their global names.
    expect(nets).toEqual(['', '+5V', '/LED_A', 'GND']);
    const d1 = children(pcb, 'footprint').find((f) => children(f, 'property').some((p) => atomAt(p, 1) === 'Reference' && atomAt(p, 2) === 'D1'))!;
    const padNets = Object.fromEntries(children(d1, 'pad').map((p) => [atomAt(p, 1), atomAt(child(p, 'net'), 2)]));
    expect(padNets).toEqual({ '1': 'GND', '2': '/LED_A' });
    const symUuid = atomAt(child(children(sch, 'symbol').find((s) => children(s, 'property').some((p) => atomAt(p, 2) === 'D1'))!, 'uuid'), 1);
    expect(atomAt(child(d1, 'path'), 1)).toBe(`/${symUuid}`);
  });

  it('draws the outline, four mounting holes and a GND pour', () => {
    expect(children(pcb, 'gr_rect').some((r) => atomAt(child(r, 'layer'), 1) === 'Edge.Cuts')).toBe(true);
    // The holes are parts (H1-H4) in both the schematic and the board, so the two match.
    const refOf = (f: SExpr[]) => atomAt(children(f, 'property').find((p) => atomAt(p, 1) === 'Reference'), 2);
    expect(children(pcb, 'footprint').map(refOf).filter((r) => r!.startsWith('H'))).toEqual(['H1', 'H2', 'H3', 'H4']);
    expect(out.files['LED-test.kicad_sch']).toContain('(lib_id "tariro:mounting-hole")');
    const zone = child(pcb, 'zone')!;
    expect(atomAt(child(zone, 'net_name'), 1)).toBe('GND');
    expect(atomAt(child(zone, 'layer'), 1)).toBe('B.Cu');
  });

  it('keeps parts inside the board', () => {
    const w = out.board.width;
    const h = out.board.height;
    for (const f of children(pcb, 'footprint')) {
      const x = Number(atomAt(child(f, 'at'), 1));
      const y = Number(atomAt(child(f, 'at'), 2));
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(w);
      expect(y).toBeGreaterThan(0);
      expect(y).toBeLessThan(h);
    }
  });

  it('is deterministic', () => {
    expect(generateKicadProject(led).files).toEqual(out.files);
    expect(uuidFrom('a')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('every template generates', () => {
    for (const t of PCB_TEMPLATES) expect(() => generateKicadProject(templateDesign(t.id, `T ${t.id}`))).not.toThrow();
  });
});

describe('library symbols', () => {
  const lib = `(kicad_symbol_lib (version 20231120) (generator kicad_symbol_editor)
	(symbol "AP1117-15" (pin_names (offset 0.254)) (in_bom yes) (on_board yes)
		(property "Reference" "U" (at 0 0 0) (effects (font (size 1.27 1.27))))
		(property "Value" "AP1117-15" (at 0 0 0) (effects (font (size 1.27 1.27))))
		(symbol "AP1117-15_0_1" (rectangle (start -5.08 -5.08) (end 5.08 1.905)))
		(symbol "AP1117-15_1_1"
			(pin power_in line (at 0 -7.62 90) (length 2.54) (name "GND" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
			(pin power_out line (at 7.62 0 180) (length 2.54) (name "VO" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27)))))
			(pin power_in line (at -7.62 0 0) (length 2.54) (name "VI" (effects (font (size 1.27 1.27)))) (number "3" (effects (font (size 1.27 1.27)))))))
	(symbol "AMS1117-3.3" (extends "AP1117-15")
		(property "Reference" "U" (at 0 0 0) (effects (font (size 1.27 1.27))))
		(property "Value" "AMS1117-3.3" (at 0 0 0) (effects (font (size 1.27 1.27))))))`;

  it('flattens a derived symbol onto its parent', () => {
    const s = symbolFromLibrary(lib, 'AMS1117-3.3')!;
    expect(atomAt(s, 1)).toBe('AMS1117-3.3');
    expect(child(s, 'extends')).toBeUndefined();
    expect(children(s, 'symbol').map((u) => atomAt(u, 1))).toEqual(['AMS1117-3.3_0_1', 'AMS1117-3.3_1_1']);
    expect(children(s, 'property').find((p) => atomAt(p, 1) === 'Value')![2]).toMatchObject({ atom: 'AMS1117-3.3' });
    expect(symbolPins(s).map((p) => p.number)).toEqual(['1', '2', '3']);
  });

  it('uses library definitions when they are available', () => {
    const design: CircuitDesign = { name: 'reg', parts: [{ ref: 'U1', part: 'ams1117-3v3' }], nets: [{ name: 'GND', pins: ['U1.GND'] }], board: led.board };
    const out = generateKicadProject(design, { symbol: (l, n) => (l === 'Regulator_Linear' ? symbolFromLibrary(lib, n) : undefined), footprint: () => undefined });
    expect(out.generated.find((g) => g.ref === 'U1')).toEqual({ ref: 'U1', symbol: false, footprint: true });
    expect(out.files['reg.kicad_sch']).toContain('(lib_id "Regulator_Linear:AMS1117-3.3")');
    expect(out.files['tariro.kicad_sym']).not.toContain('ams1117');
  });
});

// A netlist as kicad-cli writes it (trimmed).
const netlistText = `(export (version "E")
  (components
    (comp (ref "D1") (value "LED") (footprint "LED_THT:LED_D5.0mm") (libsource (lib "Device") (part "LED") (description "Light emitting diode")))
    (comp (ref "U1") (value "ESP32-DevKitC") (footprint "tariro:esp32-devkitc") (libsource (lib "tariro") (part "esp32-devkitc") (description "")))
    (comp (ref "U2") (value "DS18B20") (footprint "Package_TO_SOT_THT:TO-92_Inline") (libsource (lib "Sensor_Temperature") (part "DS18B20") (description ""))))
  (nets
    (net (code "1") (name "GND") (class "Default") (node (ref "D1") (pin "1") (pinfunction "K") (pintype "passive")) (node (ref "U1") (pin "14") (pinfunction "GND") (pintype "power_in")) (node (ref "U2") (pin "1") (pinfunction "GND") (pintype "power_in")))
    (net (code "2") (name "/LED") (class "Default") (node (ref "D1") (pin "2") (pinfunction "A") (pintype "passive")) (node (ref "U1") (pin "5") (pinfunction "IO34") (pintype "input")))
    (net (code "3") (name "+5V") (class "Default") (node (ref "U1") (pin "26") (pinfunction "IO21") (pintype "bidirectional")) (node (ref "U2") (pin "3") (pinfunction "VDD") (pintype "power_in")))
    (net (code "4") (name "ONEWIRE") (class "Default") (node (ref "U2") (pin "2") (pinfunction "DQ") (pintype "bidirectional")) (node (ref "U1") (pin "13") (pinfunction "IO4") (pintype "bidirectional")))))`;

describe('netlist review', () => {
  const net: Netlist = parseNetlist(netlistText);
  it('parses components and nets', () => {
    expect(net.components.map((c) => c.libId)).toEqual(['Device:LED', 'tariro:esp32-devkitc', 'Sensor_Temperature:DS18B20']);
    expect(net.nets.map((n) => n.name)).toEqual(['GND', 'LED', '+5V', 'ONEWIRE']);
  });
  it('ignores pins KiCad lists as unconnected', () => {
    const quiet: Netlist = { ...net, nets: [...net.nets, { name: 'unconnected-(U1-CLK-Pad38)', nodes: [{ ref: 'U1', pin: '38', pinfunction: 'CLK', pintype: 'bidirectional' }] }] };
    expect(reviewDesign(quiet).filter((f) => f.rule === 'esp32-flash-pins')).toEqual([]);
  });
  it('finds the classic mistakes', () => {
    const rules = reviewDesign(net).map((f) => f.rule);
    expect(rules).toContain('led-resistor');
    expect(rules).toContain('onewire-pullup');
    expect(rules).toContain('esp32-5v');
    expect(rules).toContain('esp32-input-only');
  });
  it('is quiet on a good assistant design', () => {
    // Build the netlist the generated design implies and review it.
    const p = designFromRequest('Design a PCB for an ESP32-based temperature monitoring system with an OLED display and temperature sensor')!;
    const r = resolveDesign(p.design);
    const nl: Netlist = {
      components: r.parts.map((x) => ({ ref: x.ref, value: x.value, footprint: x.part.footprint ?? '', libId: x.part.symbol ?? `tariro:${x.part.id}`, description: x.part.description })),
      nets: r.nets.map((n) => ({ name: n.name, nodes: n.nodes.map((d) => ({ ref: d.ref, pin: d.pin.number, pinfunction: d.pin.name, pintype: d.pin.type })) })),
    };
    const serious = reviewDesign(nl).filter((f) => f.severity !== 'info');
    expect(serious).toEqual([]);
  });
});

it('cleans KiCad 10 pin names', async () => {
  const { cleanPinName } = await import('../src/index.js');
  expect(cleanPinName('V_{DD}_3', '3')).toBe('VDD');
  expect(cleanPinName('IO34_5', '5')).toBe('IO34');
  expect(cleanPinName('IO4', '13')).toBe('IO4');
});

describe('KiCad reports', () => {
  it('parses ERC and DRC JSON and explains each type', () => {
    const erc = parseCheckReport('erc', JSON.stringify({ sheets: [{ path: '/', violations: [{ type: 'pin_not_connected', severity: 'error', description: 'Pin not connected', items: [{ description: 'Symbol U1 Pin 5', pos: { x: 1, y: 2 } }] }] }] }));
    expect(erc.errors).toBe(1);
    expect(erc.violations[0]!.explanation).toMatch(/no-connect/);
    const drc = parseCheckReport('drc', JSON.stringify({ violations: [{ type: 'clearance', severity: 'error', description: 'Clearance violation', items: [] }], unconnected_items: [{ type: 'unconnected_items', severity: 'error', description: 'Missing connection', items: [] }], schematic_parity: [] }));
    expect(drc.unconnected).toBe(1);
    expect(drc.errors).toBe(2);
  });
});

describe('Electronics Assistant', () => {
  it('designs the example request with the right reference circuits', () => {
    const p = designFromRequest('Design a PCB for an ESP32-based temperature monitoring system with an OLED display and temperature sensor.')!;
    const ids = p.design.parts.map((x) => x.part);
    expect(ids).toEqual(expect.arrayContaining(['esp32-devkitc', 'oled-ssd1306', 'ds18b20', 'resistor']));
    const r = resolveDesign(p.design);
    // The DS18B20 data line has its 4.7k pull-up to +3V3.
    const dq = r.nets.find((n) => n.name === 'ONEWIRE')!;
    expect(dq.nodes.map((d) => `${d.ref}.${d.pin.name}`)).toEqual(expect.arrayContaining(['U2.DQ', 'U1.IO4']));
    expect(p.design.parts.find((x) => x.part === 'resistor')!.value).toBe('4.7k');
    // I²C on the ESP32's default pins.
    expect(r.nets.find((n) => n.name === 'SDA')!.nodes.map((d) => d.pin.name)).toEqual(['IO21', 'SDA']);
    expect(p.design.name).toBe('ESP32-based temperature monitoring system');
    expect(() => generateKicadProject(p.design)).not.toThrow();
  });
  it('counts LEDs and gives each a resistor', () => {
    const p = designFromRequest('ESP32 board with three LEDs')!;
    expect(p.design.parts.filter((x) => x.part === 'led')).toHaveLength(3);
    expect(p.design.parts.filter((x) => x.part === 'resistor')).toHaveLength(3);
  });
  it('says what it did not build and refuses nonsense', () => {
    expect(designFromRequest('Design a PCB for an ESP32 with a GPS and an LED')!.notUnderstood.join(' ')).toMatch(/modules/);
    expect(designFromRequest('write me a poem')).toBeUndefined();
  });
  it('answers from the netlist and the topics', () => {
    const net = parseNetlist(netlistText);
    expect(answerQuestion('What is connected to ONEWIRE?', { netlist: net })).toMatch(/U2 \(DS18B20\) pin 2 DQ/);
    expect(answerQuestion('Tell me about D1', { netlist: net })).toMatch(/D1 is LED/);
    expect(answerQuestion('How do I order boards from JLCPCB?')).toMatch(/Gerbers/);
    expect(answerQuestion('what does the AMS1117-3.3 need?')).toMatch(/10 µF/);
  });
});

it('generated files only contain balanced expressions', () => {
  const p = designFromRequest('ESP32 with OLED, DS18B20, two LEDs, a button, a buzzer, a relay and external power')!;
  const out = generateKicadProject(p.design);
  for (const [name, text] of Object.entries(out.files)) if (!name.endsWith('.kicad_pro')) expect(isList(parseSExpr(text)[0]), name).toBe(true);
});
