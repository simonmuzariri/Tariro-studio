/**
 * The Tariro AI Electronics Assistant's offline engine.
 *
 * `designFromRequest` turns a plain-language request ("an ESP32 temperature monitor with an OLED")
 * into a CircuitDesign built only from catalogue parts and well-known reference circuits (LED +
 * series resistor, DS18B20 + 4.7k pull-up, transistor driver + base resistor + flyback diode…).
 * Every connection it makes is listed with the reason, and the result is written as a real KiCad
 * project that the user checks with ERC/DRC and edits in KiCad. It recognises a fixed set of
 * building blocks and says plainly what it did not understand rather than guessing.
 *
 * `answerQuestion` answers questions about parts, nets in the open design, check results and
 * manufacturing, from the catalogue, the design's netlist and the checks' explanations.
 */
import { PCB_CATALOGUE, pcbPart } from './catalogue.js';
import type { CircuitDesign } from './design.js';
import { describeNet, explainViolation, type CheckReport, type Netlist, type ReviewFinding } from './checks.js';

export interface DesignProposal {
  design: CircuitDesign;
  /** One line per block: what was added and how it is connected, and why. */
  explanation: string[];
  /** What the assistant assumed (supply, module pin order, pins chosen). */
  assumptions: string[];
  /** Parts of the request it did not turn into circuitry. */
  notUnderstood: string[];
}

interface Builder {
  parts: CircuitDesign['parts'];
  nets: Map<string, string[]>;
  counters: Map<string, number>;
  explanation: string[];
  assumptions: string[];
}

function add(b: Builder, part: string, value?: string): string {
  const p = pcbPart(part)!;
  const n = (b.counters.get(p.refPrefix) ?? 0) + 1;
  b.counters.set(p.refPrefix, n);
  const ref = `${p.refPrefix}${n}`;
  b.parts.push(value ? { ref, part, value } : { ref, part });
  return ref;
}
function connect(b: Builder, net: string, ...pins: string[]) {
  const list = b.nets.get(net) ?? [];
  list.push(...pins);
  b.nets.set(net, list);
}

/** GPIOs handed out in order for simple outputs and inputs (safe, non-strapping, output-capable). */
const OUTPUT_PINS = ['IO25', 'IO26', 'IO27', 'IO32', 'IO33', 'IO13', 'IO14', 'IO16', 'IO17', 'IO18', 'IO19', 'IO23'];

const words = (s: string) => s.toLowerCase();
const has = (s: string, ...re: RegExp[]) => re.some((r) => r.test(s));

/** Small numbers written as digits or words ("two LEDs", "3 leds"). */
function countOf(text: string, noun: RegExp, max: number): number {
  const m = text.match(new RegExp(`(\\d+|one|two|three|four|five|six)\\s+(?:\\w+\\s+)?${noun.source}`, 'i'));
  if (!m) return 1;
  const n = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 }[m[1]!.toLowerCase()] ?? Number(m[1]);
  return Math.max(1, Math.min(max, n));
}

/** Design a circuit from a request; undefined when nothing in it is something this engine can build. */
export function designFromRequest(request: string, opts: { name?: string } = {}): DesignProposal | undefined {
  const t = words(request);
  const b: Builder = { parts: [], nets: new Map(), counters: new Map(), explanation: [], assumptions: [] };
  const notUnderstood: string[] = [];
  const pins = [...OUTPUT_PINS];
  const nextPin = () => pins.shift();

  const recognised = {
    display: has(t, /\boled\b/, /ssd1306/, /\bdisplay\b/, /\bscreen\b/),
    temperature: has(t, /temperat/, /ds18b20/, /thermo/),
    environment: has(t, /humidity/, /pressure/, /bme280/, /bmp280/, /weather/),
    led: has(t, /\bleds?\b/, /indicator/, /status light/),
    button: has(t, /button/, /push ?switch/, /\bswitch\b/),
    buzzer: has(t, /buzzer/, /beep/, /alarm/, /piezo/),
    load: has(t, /\brelay\b/, /\bmotor\b/, /\bfan\b/, /\bpump\b/, /solenoid/, /led strip/),
    power: has(t, /battery/, /external power/, /power input/, /screw terminal/, /\b(5|9|12) ?v\b.*(in|supply|power)/),
    mcu: has(t, /esp32/, /esp-32/, /microcontroller/, /\bmcu\b/, /wi-?fi/, /\biot\b/),
  };
  if (!Object.values(recognised).some(Boolean)) return undefined;
  for (const [re, what] of [
    [/arduino|atmega|nano\b|uno\b/, 'an Arduino/ATmega board (this assistant designs with the ESP32-DevKitC; replace U1 in the schematic editor if you need another board)'],
    [/rp2040|pico\b|stm32|nrf52/, 'that microcontroller (only the ESP32-DevKitC is in the assistant\'s catalogue)'],
    [/\blcd\b|tft|e-?paper|eink/, 'that kind of display (the assistant uses the I²C SSD1306 OLED)'],
    [/usb-?c|usb port|usb connector/, 'a USB connector on the board (the DevKitC module has its own USB port for power and programming)'],
    [/lora|gsm|gps|sd card|microsd|rfid|camera|accelerometer|imu|gyro/, 'some of the modules you mentioned (they are not in the assistant\'s catalogue yet; add them from the component libraries)'],
    [/servo/, 'a servo header (add a 1×3 header: GND, +5V and a PWM pin)'],
  ] as Array<[RegExp, string]>) {
    if (re.test(t)) notUnderstood.push(what);
  }

  // ── the microcontroller and its power ──
  const mcu = add(b, 'esp32-devkitc');
  connect(b, 'GND', `${mcu}.GND`);
  connect(b, '+3V3', `${mcu}.3V3`);
  b.explanation.push(`${mcu}: ESP32-DevKitC V4 in two 19-pin sockets. It is powered and programmed through its own USB port; its 3V3 pin supplies the 3.3 V rail (+3V3) for the other parts, and its three GND pins are the ground (GND).`);
  b.assumptions.push('The ESP32 board is an ESP32-DevKitC V4 (38 pins, rows 25.4 mm apart). Other ESP32 boards have different pinouts: check before ordering.');
  if (!recognised.mcu) b.assumptions.push('No microcontroller was named, so an ESP32-DevKitC was used.');

  if (recognised.power) {
    const j = add(b, 'screw-terminal-2');
    const d = add(b, 'diode', '1N5819');
    const c = add(b, 'capacitor-polarised', '10u');
    connect(b, '+VIN', `${j}.1`, `${d}.A`);
    connect(b, '+5V', `${d}.K`, `${mcu}.5V`, `${c}.1`);
    connect(b, 'GND', `${j}.2`, `${c}.2`);
    b.explanation.push(`${j}: screw terminal for an external 5 V supply (pin 1 +, pin 2 −). ${d} (Schottky diode) blocks a reversed supply; ${c} (10 µF) smooths the 5 V rail feeding the DevKitC's 5V pin.`);
    b.assumptions.push('The external supply is 5 V regulated. The DevKitC\'s own regulator makes 3.3 V from it; do not apply more than 5.5 V to the 5V pin. Do not power from the terminal and USB at the same time without checking the DevKitC\'s USB diode.');
  }

  // ── I²C devices ──
  const i2c: string[] = [];
  if (recognised.display) {
    const ds = add(b, 'oled-ssd1306');
    connect(b, 'GND', `${ds}.GND`);
    connect(b, '+3V3', `${ds}.VCC`);
    i2c.push(ds);
    b.explanation.push(`${ds}: 128×64 SSD1306 OLED on the I²C bus (address 0x3C), powered from +3V3.`);
    b.assumptions.push(`${ds}'s header order is GND, VCC, SCL, SDA. Some modules use VCC, GND, SCL, SDA: check yours and swap the nets in the schematic editor if needed.`);
  }
  if (recognised.environment) {
    const u = add(b, 'i2c-sensor-module');
    connect(b, 'GND', `${u}.GND`);
    connect(b, '+3V3', `${u}.VIN`);
    i2c.push(u);
    b.explanation.push(`${u}: BME280-type breakout (temperature, humidity, pressure) on the I²C bus (address 0x76 or 0x77), powered from +3V3.`);
  }
  if (i2c.length) {
    connect(b, 'SDA', `${mcu}.IO21`, ...i2c.map((r) => `${r}.SDA`));
    connect(b, 'SCL', `${mcu}.IO22`, ...i2c.map((r) => `${r}.SCL`));
    b.explanation.push(`I²C bus: SDA on IO21 and SCL on IO22 (the ESP32's default I²C pins), shared by ${i2c.join(' and ')}.`);
    b.assumptions.push('The I²C modules have their own pull-up resistors on SDA and SCL (almost all breakout boards do). If yours do not, add 4.7 kΩ from each line to +3V3.');
  }

  // ── 1-Wire temperature ──
  if (recognised.temperature && !(recognised.environment && !has(t, /ds18b20/))) {
    const u = add(b, 'ds18b20');
    const r = add(b, 'resistor', '4.7k');
    const c = add(b, 'capacitor', '100n');
    const pin = 'IO4';
    connect(b, 'GND', `${u}.GND`, `${c}.2`);
    connect(b, '+3V3', `${u}.VDD`, `${r}.2`, `${c}.1`);
    connect(b, 'ONEWIRE', `${u}.DQ`, `${r}.1`, `${mcu}.${pin}`);
    b.explanation.push(`${u}: DS18B20 temperature sensor on a 1-Wire bus (net ONEWIRE) to ${pin}. ${r} (4.7 kΩ) pulls the data line up to 3.3 V, as the datasheet requires; ${c} (100 nF) decouples its supply.`);
  }

  // ── LEDs ──
  if (recognised.led) {
    const n = countOf(t, /leds?/, 4);
    for (let i = 0; i < n; i++) {
      const pin = nextPin();
      if (!pin) break;
      const d = add(b, 'led');
      const r = add(b, 'resistor', '330');
      const net = `LED${i + 1}`;
      connect(b, `${net}_DRIVE`, `${mcu}.${pin}`, `${r}.1`);
      connect(b, net, `${r}.2`, `${d}.A`);
      connect(b, 'GND', `${d}.K`);
      b.explanation.push(`${d}: LED driven from ${pin} through ${r} (330 Ω, about 4 mA at 3.3 V: safe for the pin and visible).`);
    }
  }

  // ── button ──
  if (recognised.button) {
    const sw = add(b, 'button');
    const pin = 'IO5';
    connect(b, 'BUTTON', `${mcu}.${pin}`, `${sw}.1`);
    connect(b, 'GND', `${sw}.2`);
    b.explanation.push(`${sw}: push button from ${pin} to GND. Enable the pin's internal pull-up in the program (pinMode(5, INPUT_PULLUP)); a press reads LOW.`);
  }

  // ── buzzer through a transistor ──
  if (recognised.buzzer) {
    const pin = nextPin()!;
    const q = add(b, 'npn');
    const r = add(b, 'resistor', '1k');
    const bz = add(b, 'buzzer');
    const d = add(b, 'diode', '1N4148');
    connect(b, 'BUZZER_DRIVE', `${mcu}.${pin}`, `${r}.1`);
    connect(b, 'BUZZER_BASE', `${r}.2`, `${q}.B`);
    connect(b, 'BUZZER_SW', `${q}.C`, `${bz}.-`, `${d}.A`);
    connect(b, recognised.power ? '+5V' : '+3V3', `${bz}.+`, `${d}.K`);
    connect(b, 'GND', `${q}.E`);
    b.explanation.push(`${bz}: buzzer switched by ${q} (2N3904) from ${pin} through ${r} (1 kΩ base resistor). ${d} across the buzzer absorbs the voltage spike of a magnetic buzzer's coil.`);
  }

  // ── a load through a MOSFET ──
  if (recognised.load) {
    const pin = nextPin()!;
    const q = add(b, 'nmos');
    const rg = add(b, 'resistor', '100');
    const rpd = add(b, 'resistor', '10k');
    const d = add(b, 'diode', '1N4007');
    const j = add(b, 'screw-terminal-2');
    const supply = recognised.power ? '+5V' : '+3V3';
    connect(b, 'LOAD_DRIVE', `${mcu}.${pin}`, `${rg}.1`);
    connect(b, 'LOAD_GATE', `${rg}.2`, `${q}.G`, `${rpd}.1`);
    connect(b, 'GND', `${q}.S`, `${rpd}.2`);
    connect(b, 'LOAD_SW', `${q}.D`, `${j}.2`, `${d}.A`);
    connect(b, supply, `${j}.1`, `${d}.K`);
    b.explanation.push(`${j}: terminal for the load (relay coil, small motor or fan): pin 1 to ${supply}, pin 2 switched to GND by ${q} (2N7000) from ${pin}. ${rg} (100 Ω) limits gate current, ${rpd} (10 kΩ) keeps the load off while the ESP32 boots, ${d} (1N4007) catches the coil's flyback spike.`);
    b.assumptions.push(`The 2N7000 switches up to about 200 mA. A larger motor or pump needs a bigger logic-level MOSFET (e.g. IRLZ44N) and its own supply.`);
  }

  if (b.parts.length === 1) notUnderstood.push('anything to connect to the microcontroller');

  const name = opts.name ?? titleFrom(request);
  const design: CircuitDesign = {
    name,
    description: request.trim().slice(0, 2000),
    parts: b.parts,
    nets: [...b.nets.entries()].map(([n, pinsOnNet]) => ({ name: n, pins: pinsOnNet })),
    board: { layers: 2, groundPlane: true, mountingHoles: true },
    notes: [...b.assumptions],
  };
  return { design, explanation: b.explanation, assumptions: b.assumptions, notUnderstood };
}

function titleFrom(request: string): string {
  const t = request.replace(/^(please\s+)?(design|make|create|build)\s+(me\s+)?(a|an)\s+(pcb|board|circuit)\s+(for|with)\s+(?:(?:a|an)\s+)?/i, '').trim();
  let s = t.split(/[.,;\n]/)[0]!.trim();
  if (s.length > 48) s = s.slice(0, 48).replace(/\s+\S*$/, '');
  // Never end on a joining word ("…monitoring system with").
  s = s.replace(/(\s+(with|and|for|a|an|the|of|to|on|using|plus))+$/i, '');
  return s ? s[0]!.toUpperCase() + s.slice(1) : 'Assistant design';
}

// ───────────────────────── questions ─────────────────────────

export interface AssistantContext {
  netlist?: Netlist;
  erc?: CheckReport;
  drc?: CheckReport;
  review?: ReviewFinding[];
}

const TOPICS: Array<[RegExp, string]> = [
  [/gerber/i, 'Gerber files are the standard manufacturing format: one file per layer (copper, solder mask, silkscreen, board outline). Send them, with the drill files, as a zip to a PCB maker (JLCPCB, PCBWay, OSH Park, Aisler…). Export Center makes both and checks the board with DRC first.'],
  [/drill|excellon/i, 'Drill files (Excellon format) tell the manufacturer where to drill holes and how big: plated holes for through-hole pads and vias, non-plated for mounting holes. They go in the same zip as the Gerbers.'],
  [/\bbom\b|bill of materials/i, 'The bill of materials (BOM) lists every part to buy or have assembled: reference, value, footprint and quantity. Assembly services also need the pick-and-place (position) file.'],
  [/pick.?and.?place|position file|\bcpl\b|centroid/i, 'The pick-and-place (position) file gives each part\'s X/Y position, rotation and side, so an assembly machine can place it. Only needed if the manufacturer assembles the board.'],
  [/manufactur|fabricat|order (a|the) board|jlc|pcbway/i, 'To manufacture: 1) fix every ERC and DRC error; 2) route every ratsnest line (DRC "unconnected" must be 0); 3) export Gerbers + drill files and zip them; 4) upload the zip to the PCB maker and check their preview; 5) for assembly also send the BOM and pick-and-place file. Typical hobby limits: 0.15 mm (6 mil) track and gap, 0.3 mm smallest hole.'],
  [/decoupl|bypass cap/i, 'Decoupling capacitors (usually 100 nF ceramic) sit right next to each IC\'s supply pin, to ground. They supply the quick current bursts the chip needs and keep noise off the rail. Place them as close to the pin as possible on the board.'],
  [/pull.?up|pull.?down/i, 'A pull-up (or pull-down) resistor holds a line at a known level when nothing drives it. I²C needs pull-ups (4.7 kΩ typical), 1-Wire needs 4.7 kΩ, and buttons need one (or the microcontroller\'s internal pull-up).'],
  [/ground plane|copper pour|\bpour\b/i, 'A ground plane is a large copper area connected to GND (here on the bottom layer). It gives every part a short return path, reduces noise and saves routing ground tracks. Refill it (B key in the PCB editor, or DRC refills it) after moving parts.'],
  [/\bvias?\b/i, 'A via is a plated hole that connects a track on one copper layer to another. Use them to change layers when tracks would cross, and to connect pads to the ground plane.'],
  [/track width|trace width|how wide/i, 'Track width sets how much current a track carries: on 1 oz copper about 0.25 mm for signals, 0.5 mm for ~1 A, 1 mm for ~2–3 A (outer layer, 10 °C rise). Power and ground tracks should be wider than signals.'],
  [/clearance/i, 'Clearance is the gap between copper of different nets. 0.2 mm is a safe default for most manufacturers; mains voltages need several millimetres.'],
  [/\berc\b|electrical rule/i, 'ERC (electrical rules check) looks at the schematic: unconnected pins, outputs joined together, power inputs with no source. Fix errors; read each warning.'],
  [/\bdrc\b|design rule/i, 'DRC (design rules check) looks at the board: clearances, track widths, unrouted connections, parts overlapping, copper near the edge, and whether the board matches the schematic.'],
  [/footprint/i, 'A footprint is the pattern of copper pads (and silkscreen, courtyard) for a part on the board. It must match the real part\'s package exactly: check the pin pitch and pin 1 against the datasheet.'],
  [/symbol/i, 'A symbol is a part\'s drawing in the schematic, with its pins. Its pin numbers must match the footprint\'s pad numbers.'],
  [/\b3\.?3 ?v\b.*5 ?v|5 ?v.*3\.?3 ?v|level shift/i, 'The ESP32\'s pins are 3.3 V only. A 5 V signal into one can damage it: use a level shifter (e.g. a BSS138 MOSFET module) or a resistor divider (e.g. 10k/20k) for 5 V inputs.'],
  [/route|routing|autorout/i, 'Routing joins the ratsnest lines with copper tracks. In the PCB editor press X to route a track, V to add a via while routing, and B to refill zones. There is no autorouter yet: route by hand, or export a Specctra DSN for the free Freerouting tool.'],
  [/layer/i, 'A 2-layer board has copper on top (F.Cu) and bottom (B.Cu); 4 layers add two inner layers, usually a solid ground plane and power. Silkscreen (SilkS) is the printed text, solder mask (Mask) the coloured coating, Edge.Cuts the board outline.'],
];

/** Answer a question from the catalogue, the open design and the checks. */
export function answerQuestion(question: string, ctx: AssistantContext = {}): string {
  const q = question.trim();
  const lower = q.toLowerCase();

  // A violation type, or "explain the errors".
  const v = [...(ctx.erc?.violations ?? []), ...(ctx.drc?.violations ?? [])];
  const typed = v.find((x) => lower.includes(x.type.replace(/_/g, ' ')) || lower.includes(x.type));
  if (typed) return `${typed.description}: ${typed.explanation}`;
  if (/explain.*(error|violation|problem|warning)|what.*(wrong|errors)|why.*fail/i.test(q)) {
    const lines: string[] = [];
    for (const r of [ctx.erc, ctx.drc]) {
      if (!r) continue;
      const byType = new Map<string, number>();
      for (const x of r.violations) byType.set(x.type, (byType.get(x.type) ?? 0) + 1);
      for (const [type, count] of byType) lines.push(`${r.kind.toUpperCase()} ${type} ×${count}: ${explainViolation(type)}`);
    }
    for (const f of ctx.review ?? []) lines.push(`Review (${f.severity}): ${f.message}`);
    return lines.length ? lines.join('\n') : 'Run ERC and DRC first (Checks tab); then I can explain each problem they find.';
  }

  // A net by name.
  if (ctx.netlist) {
    for (const n of ctx.netlist.nets) {
      if (n.name.length > 1 && new RegExp(`(^|[^A-Za-z0-9_+])${n.name.replace(/[+.]/g, '\\$&')}([^A-Za-z0-9_]|$)`, 'i').test(q)) {
        const d = describeNet(ctx.netlist, n.name);
        if (d) return d;
      }
    }
    // A reference (R1, U2).
    const ref = q.match(/\b([A-Z]{1,3}\d{1,3})\b/);
    const c = ref && ctx.netlist.components.find((x) => x.ref === ref[1]);
    if (c) {
      const pins = ctx.netlist.nets.flatMap((n) => n.nodes.filter((d) => d.ref === c.ref).map((d) => `pin ${d.pin}${d.pinfunction ? ` (${d.pinfunction})` : ''} → ${n.name}`));
      const part = PCB_CATALOGUE.find((p) => p.symbol === c.libId || p.value === c.value);
      return `${c.ref} is ${c.value} (${c.libId}, footprint ${c.footprint || 'none'}).${part ? ` ${part.description}` : c.description ? ` ${c.description}` : ''} Connections: ${pins.join('; ') || 'none'}.`;
    }
  }

  // A catalogue part.
  const part = PCB_CATALOGUE.find((p) => lower.includes(p.value.toLowerCase()) || lower.includes(p.name.toLowerCase().replace(/ \(.*\)$/, '')) || lower.includes(p.id));
  if (part) return [`${part.name}: ${part.description}`, ...(part.notes ?? [])].join(' ');

  for (const [re, answer] of TOPICS) if (re.test(q)) return answer;

  if (/suggest|which|what (part|component)|recommend/i.test(q)) {
    return `Parts in the assistant's catalogue: ${PCB_CATALOGUE.map((p) => p.name).join(', ')}. The component libraries (Components tab) have thousands more. Tell me what the part must do (e.g. "switch a 12 V fan", "measure temperature") and I will suggest one.`;
  }
  return 'I can explain parts (e.g. "what does the AMS1117 need?"), nets in your design ("what is connected to SDA?"), ERC/DRC problems ("explain the errors"), and manufacturing (Gerbers, drill files, BOM). To start a design, describe it in the box above, e.g. "ESP32 temperature monitor with an OLED display".';
}
