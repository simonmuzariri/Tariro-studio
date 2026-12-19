/**
 * The PCB Designer's component catalogue: the parts the Electronics Assistant can design with and
 * the Component Library panel offers first.
 *
 * Each part names the KiCad standard-library symbol and footprint it corresponds to. When the
 * computer's KiCad libraries are found, those exact definitions are copied into the project (as
 * KiCad itself does). When they are not, or for parts KiCad has no symbol for (development-board
 * modules), the pins and pad layout below are used to generate a symbol and footprint, which go
 * into the project's own library (`tariro.kicad_sym`, `tariro.pretty`) so the project still opens
 * and edits in standalone KiCad.
 *
 * Pin numbers here are the KiCad library's pin numbers (checked against KiCad 10's libraries);
 * generated parts use the same numbers. Pin names are for referring to pins in designs and may be
 * written differently in KiCad (the DS18B20's VDD is "V_{DD}" there); connections use numbers.
 */

export type PinType = 'input' | 'output' | 'bidirectional' | 'tri_state' | 'passive' | 'power_in' | 'power_out' | 'open_collector' | 'no_connect';

export interface CataloguePin {
  number: string;
  name: string;
  type: PinType;
}

/** A pad of a generated footprint (mm, footprint coordinates: y grows down). */
export interface PadSpec {
  number: string;
  x: number;
  y: number;
  /** Through-hole when a drill is given, surface-mount otherwise. */
  drill?: number;
  w: number;
  h: number;
  shape: 'circle' | 'rect' | 'oval' | 'roundrect';
}

export type PcbPartCategory = 'Passive' | 'Semiconductor' | 'Power' | 'Microcontroller' | 'Sensor' | 'Display' | 'Connector' | 'Switch' | 'Output' | 'Mechanical';

export interface CataloguePart {
  id: string;
  name: string;
  category: PcbPartCategory;
  /** What it is and when to use it, for the library panel and the assistant. */
  description: string;
  refPrefix: string;
  value: string;
  /** KiCad standard library symbol "Library:Name"; absent: generated only (lib "tariro"). */
  symbol?: string;
  /** KiCad standard library footprint "Library:Name"; absent: generated only. */
  footprint?: string;
  pins: CataloguePin[];
  /** Pads for the generated footprint (used when the KiCad footprint library is not available). */
  pads: PadSpec[];
  /** Body outline for the generated footprint's silkscreen and courtyard (mm, around the pads). */
  body?: { x: number; y: number; w: number; h: number };
  datasheet?: string;
  /** Design notes the checker and the assistant use (decoupling, pull-ups, current limits…). */
  notes?: string[];
  /** Not in the bill of materials or the netlist (mounting holes, logos). */
  mechanical?: boolean;
}

// ── pad layouts ──

const tht = (number: string, x: number, y: number, drill: number, size: number, square = false): PadSpec => ({ number, x, y, drill, w: size, h: size, shape: square ? 'rect' : 'circle' });
/** Two through-hole pads `pitch` apart horizontally. */
const twoPin = (pitch: number, drill = 0.8, size = 1.6): PadSpec[] => [tht('1', 0, 0, drill, size, true), tht('2', pitch, 0, drill, size)];
/** A single row of pins (pin headers, TO-92), pin 1 square. */
export const inline = (n: number, pitch = 2.54, drill = 1.0, size = 1.7, vertical = true): PadSpec[] =>
  Array.from({ length: n }, (_, i) => tht(String(i + 1), vertical ? 0 : i * pitch, vertical ? i * pitch : 0, drill, size, i === 0));
/** Two rows of pins `rowSpacing` apart: 1..n down the left, n+1..2n down the right. */
const dualRow = (n: number, rowSpacing: number, pitch = 2.54, drill = 1.0, size = 1.7): PadSpec[] => [
  ...Array.from({ length: n }, (_, i) => tht(String(i + 1), 0, i * pitch, drill, size, i === 0)),
  ...Array.from({ length: n }, (_, i) => tht(String(n + i + 1), rowSpacing, i * pitch, drill, size)),
];
const pins = (spec: string): CataloguePin[] =>
  spec.split(',').map((s) => {
    const [number, name, type] = s.split(':') as [string, string, PinType];
    return { number, name, type };
  });

// The ESP32-DevKitC V4 (Espressif's reference board): two rows of 19 pins, 25.4 mm (1") apart.
const DEVKITC_LEFT = ['3V3:power_out', 'EN:input', 'SENSOR_VP:input', 'SENSOR_VN:input', 'IO34:input', 'IO35:input', 'IO32:bidirectional', 'IO33:bidirectional', 'IO25:bidirectional', 'IO26:bidirectional', 'IO27:bidirectional', 'IO14:bidirectional', 'IO12:bidirectional', 'GND:power_in', 'IO13:bidirectional', 'SD2:bidirectional', 'SD3:bidirectional', 'CMD:bidirectional', '5V:passive'];
const DEVKITC_RIGHT = ['GND:power_in', 'IO23:bidirectional', 'IO22:bidirectional', 'TXD0:output', 'RXD0:input', 'IO21:bidirectional', 'GND:power_in', 'IO19:bidirectional', 'IO18:bidirectional', 'IO5:bidirectional', 'IO17:bidirectional', 'IO16:bidirectional', 'IO4:bidirectional', 'IO0:bidirectional', 'IO2:bidirectional', 'IO15:bidirectional', 'SD1:bidirectional', 'SD0:bidirectional', 'CLK:bidirectional'];

export const PCB_CATALOGUE: CataloguePart[] = [
  {
    id: 'resistor',
    name: 'Resistor',
    category: 'Passive',
    description: 'Limits current or sets a voltage (LED series resistors, pull-ups, dividers). Through-hole, 1/4 W.',
    refPrefix: 'R',
    value: '10k',
    symbol: 'Device:R',
    footprint: 'Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal',
    pins: pins('1:~:passive,2:~:passive'),
    pads: twoPin(10.16),
    body: { x: 1.93, y: -1.25, w: 6.3, h: 2.5 },
  },
  {
    id: 'capacitor',
    name: 'Capacitor (ceramic)',
    category: 'Passive',
    description: 'Non-polarised capacitor. 100 nF next to every IC supply pin removes noise (decoupling).',
    refPrefix: 'C',
    value: '100n',
    symbol: 'Device:C',
    footprint: 'Capacitor_THT:C_Disc_D5.0mm_W2.5mm_P5.00mm',
    pins: pins('1:~:passive,2:~:passive'),
    pads: twoPin(5),
    body: { x: 0, y: -1.25, w: 5, h: 2.5 },
  },
  {
    id: 'capacitor-polarised',
    name: 'Capacitor (electrolytic)',
    category: 'Passive',
    description: 'Polarised bulk capacitor for supply rails (10 µF and up). Pin 1 is +; reversing it can make it fail.',
    refPrefix: 'C',
    value: '10u',
    symbol: 'Device:C_Polarized',
    footprint: 'Capacitor_THT:CP_Radial_D5.0mm_P2.00mm',
    pins: pins('1:~:passive,2:~:passive'),
    pads: twoPin(2),
    body: { x: -1.5, y: -2.5, w: 5, h: 5 },
    notes: ['Check the voltage rating is above the rail voltage with margin (e.g. 16 V for a 5 V rail).'],
  },
  {
    id: 'led',
    name: 'LED',
    category: 'Output',
    description: 'Light-emitting diode, 5 mm. Always needs a series resistor (about 220–1k Ω from 3.3–5 V). Pin 1 is the cathode (K, flat side).',
    refPrefix: 'D',
    value: 'LED',
    symbol: 'Device:LED',
    footprint: 'LED_THT:LED_D5.0mm',
    pins: pins('1:K:passive,2:A:passive'),
    pads: twoPin(2.54),
    body: { x: -1.23, y: -2.5, w: 5, h: 5 },
  },
  {
    id: 'diode',
    name: 'Diode (1N4007)',
    category: 'Semiconductor',
    description: 'Rectifier diode: reverse-polarity protection, or flyback protection across relay and motor coils. Pin 1 is the cathode.',
    refPrefix: 'D',
    value: '1N4007',
    symbol: 'Device:D',
    footprint: 'Diode_THT:D_DO-41_SOD81_P10.16mm_Horizontal',
    pins: pins('1:K:passive,2:A:passive'),
    pads: twoPin(10.16, 1.1, 2.2),
    body: { x: 2.58, y: -1.35, w: 5, h: 2.7 },
  },
  {
    id: 'npn',
    name: 'NPN transistor (2N3904)',
    category: 'Semiconductor',
    description: 'Small-signal NPN switch for loads up to ~100 mA (buzzers, small relays). Needs a base resistor (about 1k from a 3.3 V pin).',
    refPrefix: 'Q',
    value: '2N3904',
    symbol: 'Transistor_BJT:2N3904',
    footprint: 'Package_TO_SOT_THT:TO-92_Inline',
    pins: pins('1:E:passive,2:B:input,3:C:passive'),
    pads: inline(3, 1.27, 0.75, 1.05, false),
    body: { x: -0.6, y: -2.2, w: 3.74, h: 3.2 },
  },
  {
    id: 'nmos',
    name: 'N-channel MOSFET (2N7000)',
    category: 'Semiconductor',
    description: 'Logic-level N-channel MOSFET for switching loads to ground (up to ~200 mA). Add a 10k gate pull-down so it stays off at reset.',
    refPrefix: 'Q',
    value: '2N7000',
    symbol: 'Transistor_FET:2N7000',
    footprint: 'Package_TO_SOT_THT:TO-92_Inline',
    pins: pins('1:S:passive,2:G:input,3:D:passive'),
    pads: inline(3, 1.27, 0.75, 1.05, false),
    body: { x: -0.6, y: -2.2, w: 3.74, h: 3.2 },
  },
  {
    id: 'ams1117-3v3',
    name: 'Voltage regulator AMS1117-3.3',
    category: 'Power',
    description: '3.3 V linear regulator, up to 1 A, from 4.5–12 V in. Needs a 10 µF capacitor on its input and on its output to be stable.',
    refPrefix: 'U',
    value: 'AMS1117-3.3',
    symbol: 'Regulator_Linear:AMS1117-3.3',
    footprint: 'Package_TO_SOT_SMD:SOT-223-3_TabPin2',
    pins: pins('1:GND:power_in,2:VO:power_out,3:VI:power_in'),
    pads: [
      { number: '1', x: -2.3, y: 3.15, w: 1, h: 2, shape: 'rect' },
      { number: '2', x: 0, y: 3.15, w: 1, h: 2, shape: 'rect' },
      { number: '3', x: 2.3, y: 3.15, w: 1, h: 2, shape: 'rect' },
      { number: '2', x: 0, y: -3.15, w: 3.6, h: 2, shape: 'rect' },
    ],
    body: { x: -3.25, y: -1.75, w: 6.5, h: 3.5 },
    datasheet: 'http://www.advanced-monolithic.com/pdf/ds1117.pdf',
    notes: ['Input and output each need ≥10 µF (tantalum or electrolytic).', 'Dissipates (Vin − 3.3 V) × current as heat: 5 V at 500 mA is 0.85 W.'],
  },
  {
    id: 'esp32-devkitc',
    name: 'ESP32-DevKitC V4 module',
    category: 'Microcontroller',
    description: 'Espressif ESP32-DevKitC V4 board plugged into two 19-pin sockets: Wi-Fi + Bluetooth, USB programming and a 3.3 V regulator on the module. Its I/O pins are 3.3 V only.',
    refPrefix: 'U',
    value: 'ESP32-DevKitC',
    pins: [...DEVKITC_LEFT, ...DEVKITC_RIGHT].map((s, i) => {
      const [name, type] = s.split(':') as [string, PinType];
      return { number: String(i + 1), name, type };
    }),
    pads: dualRow(19, 25.4),
    body: { x: -1.5, y: -6, w: 28.4, h: 57 },
    datasheet: 'https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32/esp32-devkitc/user_guide.html',
    notes: [
      'GPIO 34–39 (IO34, IO35, SENSOR_VP, SENSOR_VN) are input-only and have no internal pull-ups.',
      'IO0, IO2, IO12 and IO15 are strapping pins read at reset: avoid loads that pull them at boot.',
      'SD0–SD3, CMD and CLK connect to the module flash: never use them.',
      'Default I²C pins: IO21 = SDA, IO22 = SCL.',
    ],
  },
  {
    id: 'oled-ssd1306',
    name: 'OLED display 128×64 (SSD1306, I²C)',
    category: 'Display',
    description: '0.96" I²C OLED module with a 4-pin header (GND, VCC, SCL, SDA), address 0x3C. Most modules include 3.3 V regulation and I²C pull-ups.',
    refPrefix: 'DS',
    value: 'SSD1306 OLED',
    footprint: 'Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical',
    pins: pins('1:GND:power_in,2:VCC:power_in,3:SCL:input,4:SDA:bidirectional'),
    pads: inline(4),
    body: { x: -1.27, y: -1.27, w: 2.54, h: 10.16 },
    notes: ['Check your module’s pin order: some modules swap GND and VCC.'],
  },
  {
    id: 'ds18b20',
    name: 'Temperature sensor DS18B20',
    category: 'Sensor',
    description: '1-Wire digital temperature sensor, −55…125 °C, ±0.5 °C. Needs a 4.7k pull-up from DQ to VDD.',
    refPrefix: 'U',
    value: 'DS18B20',
    symbol: 'Sensor_Temperature:DS18B20',
    footprint: 'Package_TO_SOT_THT:TO-92_Inline',
    pins: pins('1:GND:power_in,2:DQ:bidirectional,3:VDD:power_in'),
    pads: inline(3, 1.27, 0.75, 1.05, false),
    body: { x: -0.6, y: -2.2, w: 3.74, h: 3.2 },
    datasheet: 'https://www.analog.com/media/en/technical-documentation/data-sheets/DS18B20.pdf',
    notes: ['DQ needs a 4.7 kΩ pull-up resistor to VDD.'],
  },
  {
    id: 'i2c-sensor-module',
    name: 'I²C sensor module (BME280/BMP280 breakout)',
    category: 'Sensor',
    description: '4-pin I²C environment-sensor breakout (VIN, GND, SCL, SDA): temperature, humidity and pressure.',
    refPrefix: 'U',
    value: 'BME280 module',
    footprint: 'Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical',
    pins: pins('1:VIN:power_in,2:GND:power_in,3:SCL:input,4:SDA:bidirectional'),
    pads: inline(4),
    body: { x: -1.27, y: -1.27, w: 2.54, h: 10.16 },
    notes: ['Check your module’s pin order and whether it runs from 3.3 V.'],
  },
  {
    id: 'button',
    name: 'Push button',
    category: 'Switch',
    description: '6 mm tactile push button. Use with the microcontroller’s internal pull-up, or an external 10k pull-up.',
    refPrefix: 'SW',
    value: 'SW_Push',
    symbol: 'Switch:SW_Push',
    footprint: 'Button_Switch_THT:SW_PUSH_6mm',
    pins: pins('1:1:passive,2:2:passive'),
    pads: [tht('1', 0, 0, 1.1, 2), tht('2', 6.5, 0, 1.1, 2), tht('1', 0, 4.5, 1.1, 2), tht('2', 6.5, 4.5, 1.1, 2)],
    body: { x: 0, y: -0.75, w: 6.5, h: 6 },
  },
  {
    id: 'buzzer',
    name: 'Buzzer',
    category: 'Output',
    description: 'Piezo or magnetic buzzer, 12 mm. A magnetic buzzer draws ~30 mA: drive it through a transistor, not straight from a pin.',
    refPrefix: 'BZ',
    value: 'Buzzer',
    symbol: 'Device:Buzzer',
    footprint: 'Buzzer_Beeper:Buzzer_12x9.5RM7.6',
    pins: pins('1:+:passive,2:-:passive'),
    pads: twoPin(7.6),
    body: { x: -2.2, y: -6, w: 12, h: 12 },
  },
  {
    id: 'header-2',
    name: 'Pin header 1×2',
    category: 'Connector',
    description: '2-pin 2.54 mm header: power input or a two-wire connection.',
    refPrefix: 'J',
    value: 'Conn_01x02',
    symbol: 'Connector_Generic:Conn_01x02',
    footprint: 'Connector_PinHeader_2.54mm:PinHeader_1x02_P2.54mm_Vertical',
    pins: pins('1:Pin_1:passive,2:Pin_2:passive'),
    pads: inline(2),
  },
  {
    id: 'header-3',
    name: 'Pin header 1×3',
    category: 'Connector',
    description: '3-pin 2.54 mm header: a servo, or a sensor with power, ground and signal.',
    refPrefix: 'J',
    value: 'Conn_01x03',
    symbol: 'Connector_Generic:Conn_01x03',
    footprint: 'Connector_PinHeader_2.54mm:PinHeader_1x03_P2.54mm_Vertical',
    pins: pins('1:Pin_1:passive,2:Pin_2:passive,3:Pin_3:passive'),
    pads: inline(3),
  },
  {
    id: 'header-4',
    name: 'Pin header 1×4',
    category: 'Connector',
    description: '4-pin 2.54 mm header: an I²C bus (GND, VCC, SCL, SDA) or a UART.',
    refPrefix: 'J',
    value: 'Conn_01x04',
    symbol: 'Connector_Generic:Conn_01x04',
    footprint: 'Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical',
    pins: pins('1:Pin_1:passive,2:Pin_2:passive,3:Pin_3:passive,4:Pin_4:passive'),
    pads: inline(4),
  },
  {
    id: 'screw-terminal-2',
    name: 'Screw terminal 2-pin',
    category: 'Connector',
    description: '5.08 mm screw terminal for power input or motors.',
    refPrefix: 'J',
    value: 'Screw_Terminal_01x02',
    symbol: 'Connector:Screw_Terminal_01x02',
    footprint: 'TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal',
    pins: pins('1:Pin_1:passive,2:Pin_2:passive'),
    pads: twoPin(5.08, 1.3, 3),
    body: { x: -2.54, y: -4, w: 10.16, h: 8 },
  },
  {
    id: 'mounting-hole',
    name: 'Mounting hole M3',
    category: 'Mechanical',
    description: '3.2 mm non-plated mounting hole for an M3 screw or stand-off.',
    refPrefix: 'H',
    value: 'MountingHole',
    symbol: 'Mechanical:MountingHole',
    footprint: 'MountingHole:MountingHole_3.2mm_M3',
    pins: [],
    // A pad with no number and a drill as wide as the pad is a non-plated hole.
    pads: [{ number: '', x: 0, y: 0, drill: 3.2, w: 3.2, h: 3.2, shape: 'circle' }],
    mechanical: true,
  },
];

export const pcbPart = (id: string): CataloguePart | undefined => PCB_CATALOGUE.find((p) => p.id === id);

/**
 * A part's pins for a reference: a pin number, or a pin name. A name shared by several pins (the
 * three GND pins of a DevKitC) means all of them, since they are joined inside the part anyway.
 */
export function findPins(part: CataloguePart, pin: string): CataloguePin[] {
  const byNumber = part.pins.find((p) => p.number === pin);
  if (byNumber) return [byNumber];
  return part.pins.filter((p) => p.name === pin);
}
