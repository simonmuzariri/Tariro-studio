/**
 * What a part looks like, worked out from its footprint's name ("DIP-8_W7.62mm", "R_0805_2012Metric"):
 * the kind of body, its size, and where its pins are. The app builds its realistic pictures and the
 * bodies on the board from this. On a board the footprint's own pads and outline are passed in; for a
 * picture in a list, where only the name is known, they are worked out from the name.
 */
import { PCB_CATALOGUE } from './catalogue.js';

export type LookKind =
  | 'resistor' | 'diode' | 'inductor' | 'fuse' | 'disc' | 'film' | 'can' | 'smd-can' | 'chip'
  | 'led' | 'rgb-led' | 'ldr' | 'to92' | 'to220' | 'gullwing' | 'nolead' | 'dip'
  | 'header' | 'socket' | 'box-header' | 'terminal' | 'jst' | 'barrel-jack' | 'usb'
  | 'button' | 'slide-switch' | 'dip-switch' | 'buzzer' | 'crystal' | 'trimpot' | 'pot' | 'relay' | 'digits'
  | 'rf-module' | 'devboard' | 'oled' | 'breakout' | 'dht' | 'block';

export interface LookPad {
  number: string;
  x: number;
  y: number;
  w: number;
  h: number;
  hole: boolean;
}
export interface LookBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export interface PartLook {
  kind: LookKind;
  pads: LookPad[];
  /** The body seen from above (mm, the footprint's own frame: y grows down). */
  body: LookBox;
  /** How far it stands above the board (mm). */
  height: number;
  /** What is printed on it. */
  marking: string;
  /** A named colour (LEDs, terminals), or a chip's role: r, c, l, d, led, fuse. */
  tone: string;
}
export interface LookOptions {
  value?: string;
  /** The footprint's own pads and drawn outline, where it is known. */
  pads?: LookPad[];
  body?: LookBox | null;
}

const num = (s: string | undefined, or: number) => (s === undefined || !Number.isFinite(Number(s)) ? or : Number(s));
const pick = (name: string, re: RegExp) => re.exec(name)?.[1];
const box = (cx: number, cy: number, w: number, h: number): LookBox => ({ x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2 });
const pin = (n: number | string, x: number, y: number, size = 1.6): LookPad => ({ number: String(n), x, y, w: size, h: size, hole: true });
const land = (n: number | string, x: number, y: number, w: number, h: number): LookPad => ({ number: String(n), x, y, w, h, hole: false });
const row = (n: number, pitch: number, vertical = false) => Array.from({ length: n }, (_, i) => pin(i + 1, vertical ? 0 : i * pitch, vertical ? i * pitch : 0));

/** Sizes of the usual two-ended chips, by their inch code: length and width in mm. */
const CHIP: Record<string, [number, number]> = { '01005': [0.4, 0.2], '0201': [0.6, 0.3], '0402': [1, 0.5], '0603': [1.6, 0.8], '0805': [2, 1.25], '1206': [3.2, 1.6], '1210': [3.2, 2.5], '1812': [4.5, 3.2], '2010': [5, 2.5], '2512': [6.3, 3.2] };
/** Small moulded packages: body x, body y, lead span, pins on the left and right, pitch, height. */
const SOT: Array<[RegExp, number, number, number, number[], number[], number, number]> = [
  [/^SOT-23-5|^TSOT-23-5/, 1.6, 2.9, 2.8, [1, 2, 3], [4, 0, 5], 0.95, 1.1],
  [/^SOT-23-6|^TSOT-23-6/, 1.6, 2.9, 2.8, [1, 2, 3], [4, 5, 6], 0.95, 1.1],
  [/^SOT-23/, 1.3, 2.9, 2.4, [1, 0, 2], [0, 3, 0], 0.95, 1],
  [/^SOT-(323|353|363)|^SC-70/, 1.25, 2, 2.1, [1, 2, 3], [4, 5, 6], 0.65, 0.9],
  [/^SOT-223/, 3.5, 6.5, 7, [1, 2, 3], [0, 4, 0], 2.3, 1.6],
  [/^SOT-89/, 2.5, 4.5, 4, [1, 2, 3], [0, 4, 0], 1.5, 1.5],
];

/** The colour a part's value or footprint names, for LEDs. */
export function ledTone(text: string): string {
  return /\b(red|green|blue|yellow|white|orange|amber|ir|uv)\b/i.exec(text.replace(/[_-]/g, ' '))?.[1]?.toLowerCase() ?? 'red';
}

/** Where the libraries were missing, a starter part has a footprint Tariro drew ("tariro:led"): the standard one it stands for. */
export function standardFootprint(footprint: string): string {
  const part = footprint.startsWith('tariro:') ? PCB_CATALOGUE.find((p) => p.id === footprint.slice(7)) : undefined;
  return part?.footprint ?? (part?.mechanical ? 'MountingHole:MountingHole_3.2mm_M3' : footprint);
}

/** How a part looks, or null for what has no body (mounting holes, test points, jumpers, logos). */
export function partLook(named: string, opts: LookOptions = {}): PartLook | null {
  const footprint = standardFootprint(named);
  const lib = footprint.includes(':') ? footprint.slice(0, footprint.indexOf(':')) : '';
  const name = footprint.slice(footprint.indexOf(':') + 1);
  const value = opts.value ?? '';
  if (/^(MountingHole|TestPoint|Fiducial|NetTie|Symbol|Jumper|SolderJumper|Logo)/i.test(lib) || /^(MountingHole|TestPoint|Fiducial|NetTie|SolderJumper|Logo|Hole)/i.test(name)) return null;
  const guess = fromName(lib, name, value);
  if (!guess) return opts.pads?.length || opts.body ? finish({ kind: 'block', pads: [], body: box(0, 0, 5, 5), height: 2.5, marking: value, tone: '' }, opts) : null;
  return finish(guess, opts);
}

function finish(look: PartLook, opts: LookOptions): PartLook {
  const pads = opts.pads?.length ? opts.pads : look.pads;
  let body = look.body;
  if (opts.pads?.length) {
    // The real footprint may have its first pin elsewhere, or be drawn the other way: follow its outline, else its pads.
    const drawn = opts.body && opts.body.x1 - opts.body.x0 > 0.3 && opts.body.y1 - opts.body.y0 > 0.3 ? opts.body : null;
    const at = (l: LookPad[]) => ({ x: (Math.min(...l.map((p) => p.x)) + Math.max(...l.map((p) => p.x))) / 2, y: (Math.min(...l.map((p) => p.y)) + Math.max(...l.map((p) => p.y))) / 2 });
    const a = at(pads);
    const b = look.pads.length ? at(look.pads) : { x: (look.body.x0 + look.body.x1) / 2, y: (look.body.y0 + look.body.y1) / 2 };
    const moved = { x0: look.body.x0 + a.x - b.x, y0: look.body.y0 + a.y - b.y, x1: look.body.x1 + a.x - b.x, y1: look.body.y1 + a.y - b.y };
    body = drawn && !SIZED.has(look.kind) ? drawn : moved;
  }
  return { ...look, pads, body };
}
/** Bodies whose size comes from their name: the outline drawn for these is only part of them. */
const SIZED = new Set<LookKind>(['resistor', 'diode', 'inductor', 'disc', 'can', 'led', 'rgb-led', 'to92', 'chip', 'gullwing', 'nolead', 'dip', 'header', 'socket', 'buzzer', 'button', 'crystal']);

function fromName(lib: string, name: string, value: string): PartLook | null {
  const look = (kind: LookKind, pads: LookPad[], body: LookBox, height: number, tone = '', marking = value): PartLook => ({ kind, pads, body, height, marking, tone });
  const pitch = num(pick(name, /_P(\d+(?:\.\d+)?)mm/), 2.54);
  const d = num(pick(name, /_D(\d+(?:\.\d+)?)mm/), 0);
  const count = Math.min(80, num(pick(name, /(?:^|[_-])(?:\d+x)?0*(\d+)(?:-\d[A-Z]*)?_/), 2));

  // Modules are known by what they are, whatever they plug into.
  if (/ESP32.*(DevKit|dev.?board)/i.test(name) || /ESP32.*DevKit/i.test(value) || /^(Arduino_Nano|RaspberryPi_Pico)/.test(name)) {
    const [n, span, w, h] = /Nano/.test(name) ? [15, 15.24, 18, 43.2] : /Pico/.test(name) ? [20, 17.78, 21, 51] : [19, 25.4, 28.4, 57];
    const pads = [...Array.from({ length: n }, (_, i) => pin(i + 1, 0, i * 2.54)), ...Array.from({ length: n }, (_, i) => pin(n + i + 1, span, i * 2.54))];
    return look('devboard', pads, box(span / 2, ((n - 1) * 2.54) / 2, w, h), 8, /Nano|Pico/.exec(name)?.[0] ?? 'ESP32');
  }
  if (/OLED|SSD1306/i.test(value) && /1x04/.test(name)) return look('oled', row(4, 2.54, true), box(-11.4, 3.81, 27, 27.8), 6);
  if (/BME280|BMP280|breakout|sensor module/i.test(value) && /1x0\d/.test(name)) return look('breakout', row(num(pick(name, /1x0*(\d+)/), 4), 2.54, true), box(5.5, 3.81, 13.5, 11.5), 4);

  const chip = /^(R|C|L|D|LED|Fuse|CP|FB)_(\d{4,5})_/.exec(name);
  if (chip && CHIP[chip[2]!]) {
    const [l, w] = CHIP[chip[2]!]!;
    const role = { R: 'r', C: 'c', CP: 'c', L: 'l', FB: 'l', D: 'd', LED: 'led', Fuse: 'fuse' }[chip[1]!]!;
    return look('chip', [land(1, -l * 0.48, 0, l * 0.5, w * 1.1), land(2, l * 0.48, 0, l * 0.5, w * 1.1)], box(0, 0, l, w), role === 'c' ? w * 0.8 : Math.min(w * 0.55, 0.65), role);
  }
  if (/^(R|L|D|Fuse)_.*(Axial|DO-\d+|SOD\d)/.test(name) && /_P\d/.test(name) && !/Vertical/.test(name)) {
    const isDiode = name.startsWith('D_');
    const small = /DO-35/.test(name);
    const l = num(pick(name, /_L(\d+(?:\.\d+)?)mm/), small ? 4 : 5.2);
    const dia = num(pick(name, /_D(\d+(?:\.\d+)?)mm/), small ? 2 : 2.7);
    return look(isDiode ? 'diode' : name[0] === 'L' ? 'inductor' : name[0] === 'F' ? 'fuse' : 'resistor', row(2, pitch), box(pitch / 2, 0, l, dia), dia + 0.5, small ? 'glass' : '');
  }
  if (/^(R_Axial|D_DO).*Vertical/.test(name)) return look('disc', row(2, pitch), box(0, 0, 2.6, 2.6), 8, 'tan');
  if (/^(C_Disc|RV_Disc|C_Radial)/.test(name)) return look('disc', row(2, pitch), box(pitch / 2, 0, d || 5, num(pick(name, /_W(\d+(?:\.\d+)?)mm/), 2.5)), (d || 5) + 2, name.startsWith('RV') ? 'blue' : 'orange');
  if (/^C_Rect/.test(name)) return look('film', row(2, pitch), box(pitch / 2, 0, num(pick(name, /_L(\d+(?:\.\d+)?)/), 7), num(pick(name, /_W(\d+(?:\.\d+)?)/), 2.5)), 6.5, 'red');
  if (/^(CP|C)_Radial|^L_Radial/.test(name)) {
    const dia = d || 5;
    return look('can', row(2, pitch), box(pitch / 2, 0, dia, dia), dia <= 5 ? 11 : dia <= 8 ? 11.5 : dia * 1.4, name[0] === 'L' ? 'coil' : '');
  }
  if (/^CP_Elec/.test(name)) {
    const m = /_(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)/.exec(name);
    const dia = num(m?.[1], 6.3);
    return look('smd-can', [land(1, -dia * 0.42, 0, dia * 0.55, 1.6), land(2, dia * 0.42, 0, dia * 0.55, 1.6)], box(0, 0, dia, dia), num(m?.[2], 7.7));
  }
  if (/^LED_D\d.*-4_RGB|^LED_D\d.*-4/.test(name)) return look('rgb-led', row(4, 1.27), box(1.9, 0, d || 5, d || 5), 8.6, 'white');
  if (/^LED_D\d|^LED_Rect/.test(name)) return look('led', row(2, 2.54), box(1.27, 0, d || 5, d || 5), (d || 5) * 1.72, ledTone(`${value} ${name}`));
  if (/^LED_(WS2812|SK6812|RGB|PLCC|Cree)/.test(name) || /PLCC/.test(name)) return look('nolead', [land(1, -2.45, -1.6, 1.5, 1), land(2, -2.45, 1.6, 1.5, 1), land(3, 2.45, 1.6, 1.5, 1), land(4, 2.45, -1.6, 1.5, 1)], box(0, 0, 5, 5), 1.6, 'led');
  if (/^R_LDR/.test(name)) {
    const m = /_(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)mm/.exec(name);
    return look('ldr', row(2, pitch), box(pitch / 2, 0, num(m?.[1], 5), num(m?.[2], 4.3)), 2.6);
  }
  if (/^TO-92/.test(name)) return look('to92', row(3, pitch === 2.54 ? 1.27 : pitch), box(1.27, -0.35, 4.6, 3.7), 5.2);
  if (/^TO-(220|247|218|126)/.test(name)) {
    const n = num(pick(name, /^TO-\d+-(\d+)/), 3);
    const p = /^TO-247/.test(name) ? 5.45 : n > 3 ? 1.7 : 2.54;
    const mid = ((n - 1) * p) / 2;
    return look('to220', row(n, p), /Horizontal/.test(name) ? box(mid, -11.5, 10, 15.5) : box(mid, -0.95, 10, 4.4), /Horizontal/.test(name) ? 4.5 : 19, /Horizontal/.test(name) ? 'flat' : '');
  }
  if (/^TO-(252|263|268)/.test(name)) {
    const big = !/^TO-252/.test(name);
    return look('gullwing', [land(1, big ? -7.6 : -5, big ? -2.54 : -2.28, 2.5, 1.2), land(3, big ? -7.6 : -5, big ? 2.54 : 2.28, 2.5, 1.2), land(2, big ? 3 : 1.3, 0, big ? 9 : 6, big ? 10.5 : 5.8)], big ? box(-0.5, 0, 9, 10.2) : box(-0.4, 0, 6.1, 6.5), big ? 4.4 : 2.3, 'tab');
  }
  const sot = SOT.find(([re]) => re.test(name));
  if (sot) {
    const [, bx, by, span, left, right, p, h] = sot;
    const side = (list: number[], x: number) => list.flatMap((n, i) => (n ? [land(n, x, (x < 0 ? i - (list.length - 1) / 2 : (list.length - 1) / 2 - i) * p, 1.1, n === 4 && list.filter(Boolean).length === 1 && bx > 2 ? 3.2 : p * 0.55)] : []));
    return look('gullwing', [...side(left, -span / 2 + 0.2), ...side(right, span / 2 - 0.2)], box(0, 0, bx, by), h);
  }
  if (/^(SMA|SMB|SMC|SOD-\d+|D_SM|D_SOD|DO-21\dA)/.test(name)) {
    const [l, w] = /SMC/.test(name) ? [7, 6] : /SMB/.test(name) ? [4.6, 3.8] : /SMA/.test(name) ? [4.3, 2.6] : [2.7, 1.6];
    return look('gullwing', [land(1, -l * 0.5, 0, l * 0.35, w * 0.6), land(2, l * 0.5, 0, l * 0.35, w * 0.6)], box(0, 0, l, w), w * 0.75, 'band');
  }
  const body2 = /_(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)mm/.exec(name);
  if (/^(SOIC|SO|SOP|SSOP|TSSOP|MSOP|VSSOP|HTSSOP|HSOP|QSOP|SOJ|TSOP)[-_]?/.test(name) && body2) {
    const n = Math.max(2, Math.min(64, num(pick(name, /^[A-Z]+-(\d+)/), 8)));
    const [bx, by] = [Number(body2[1]), Number(body2[2])];
    const half = Math.ceil(n / 2);
    const x = bx / 2 + 0.85;
    const y = (i: number) => (i - (half - 1) / 2) * pitch;
    const pads = Array.from({ length: n }, (_, i) => (i < half ? land(i + 1, -x, y(i), 1.6, pitch * 0.5) : land(i + 1, x, y(n - 1 - i), 1.6, pitch * 0.5)));
    return look('gullwing', pads, box(0, 0, bx, by), 1.5);
  }
  if (/^(LQFP|TQFP|QFP|PQFP|VQFP|HTQFP|HLQFP)/.test(name) && body2) return look('gullwing', quad(num(pick(name, /-(\d+)/), 32), Number(body2[1]), Number(body2[2]), pitch, 0.75), box(0, 0, Number(body2[1]), Number(body2[2])), 1.4);
  if (/(QFN|DFN|SON|LGA|BGA|WLCSP|CSP)/.test(name) && body2) {
    const grid = /BGA|CSP/.test(name);
    const n = num(pick(name, /-(\d+)/), 16);
    const [bx, by] = [Number(body2[1]), Number(body2[2])];
    return look('nolead', grid ? [] : /DFN|SON/.test(name) ? twoSides(n, bx, pitch) : quad(n, bx, by, pitch, -0.05), box(0, 0, bx, by), 0.9);
  }
  if (/^SW_DIP/.test(name)) {
    const n = num(pick(name, /x0*(\d+)/), 4);
    return look('dip-switch', dipPins(n * 2, 7.62), box(3.81, ((n - 1) * 2.54) / 2, 9.8, n * 2.54 + 2.2), 5);
  }
  if (/^(C?DIP|PDIP|SPDIP)-/.test(name)) {
    const n = Math.max(4, Math.min(64, num(pick(name, /-(\d+)/), 8)));
    const span = num(pick(name, /_W(\d+(?:\.\d+)?)mm/), 7.62);
    return look('dip', dipPins(n, span), box(span / 2, ((n / 2 - 1) * 2.54) / 2, span - 1.27, (n / 2) * 2.54 - 0.5), 4.2);
  }
  const grid = /(\d+)x0*(\d+)/.exec(name);
  if (/^(PinHeader|PinSocket|IDC-Header|Pin_Header|Conn_ARM|ScrewTerminal)|^PinHeader/.test(name) && grid) {
    const rows = Math.min(4, Number(grid[1]));
    const n = Math.min(64, Number(grid[2]));
    const pads = Array.from({ length: rows * n }, (_, i) => pin(i + 1, (i % rows) * pitch, Math.floor(i / rows) * pitch));
    const cx = ((rows - 1) * pitch) / 2;
    const cy = ((n - 1) * pitch) / 2;
    if (/^IDC/.test(name)) return look('box-header', pads, box(cx, cy, 8.9, n * pitch + 7.6), 9);
    return look(/Socket/.test(name) ? 'socket' : 'header', pads, box(cx, cy, rows * pitch, n * pitch), /Socket/.test(name) ? 8.5 : 8.6);
  }
  if (/^TerminalBlock|ScrewTerminal/.test(name) || /^TerminalBlock/.test(lib)) {
    const n = Math.min(24, num(grid?.[2] ?? pick(name, /-(\d+)-/), 2));
    const p = pitch > 2 ? pitch : 5.08;
    return look('terminal', row(n, p), box(((n - 1) * p) / 2, -0.3, n * p, 9.8), 10, /WAGO|Phoenix/i.test(name) ? 'green' : 'blue');
  }
  if (/^(JST|Molex|Hirose|MOLEX)/.test(name) && grid) {
    const n = Math.min(40, Number(grid[1]) * Number(grid[2]));
    return look('jst', row(n, pitch), box(((n - 1) * pitch) / 2, 0.55, n * pitch + 2.3, 5.75), 7);
  }
  if (/BarrelJack|DCJ|DC_Jack/i.test(name)) return look('barrel-jack', [pin(1, 0, 0, 3), pin(2, -6, 0, 3), pin(3, -3, 4.7, 3)], box(-6.45, 0, 14.5, 9), 11);
  if (/^USB/.test(name)) return look('usb', [land(1, -2, -4, 0.6, 1.4), land(2, 0, -4, 0.6, 1.4), land(3, 2, -4, 0.6, 1.4)], /USB_C|Micro|Mini/.test(name) ? box(0, 0, 8.94, 7.3) : box(0, 0, 13, 15), /USB_C|Micro|Mini/.test(name) ? 3.2 : 7, /Micro/.test(name) ? 'micro' : /USB_C/.test(name) ? 'c' : 'a');
  if (/^(SW_PUSH|SW_Tactile|SW_SPST|Push_|SW_Push)/i.test(name)) return look('button', [pin(1, 0, 0, 2), pin(1, 6.5, 0, 2), pin(2, 0, 4.5, 2), pin(2, 6.5, 4.5, 2)], /12mm|12x12/.test(name) ? box(3.25, 2.25, 12, 12) : box(3.25, 2.25, 6, 6), 5);
  if (/^SW_(Slide|SPDT|DPDT|CK_JS|CuK)|OS102/i.test(name)) return look('slide-switch', [pin(1, 0, 0), pin(2, -2.54, 0), pin(3, 2.54, 0)], box(0, 0, 10, 2.8), 6.4);
  if (/^(Buzzer|MagneticBuzzer|PUIAudio|Indicator_PUI)/.test(name)) return look('buzzer', row(2, num(pick(name, /RM(\d+(?:\.\d+)?)/), 7.6)), box(num(pick(name, /RM(\d+(?:\.\d+)?)/), 7.6) / 2, 0, num(pick(name, /_(\d+)x/), 12), num(pick(name, /_(\d+)x/), 12)), 9.5);
  if (/^Crystal.*(HC49|HC-49|HC52|HC18|Vertical)/.test(name)) return look('crystal', row(2, 4.88), box(2.44, 0, 11, 4.65), /4H|US/.test(name) ? 3.6 : 13);
  if (/^(Crystal|Oscillator|Resonator)/.test(name) && body2) return look('nolead', [], box(0, 0, Number(body2[1]), Number(body2[2])), 1, 'metal');
  if (/^Potentiometer.*(3296|Trim|T93|3386|3266)/i.test(name)) return look('trimpot', [pin(1, 0, 0), pin(2, -2.54, 0), pin(3, -5.08, 0)], box(-2.54, 0, 9.53, 4.83), 10);
  if (/^Potentiometer/.test(name)) return look('pot', [pin(1, 0, 0), pin(2, 0, -2.5), pin(3, 0, -5)], box(6.5, -2.5, 11.5, 9.8), 7);
  if (/^Relay/.test(name)) return look('relay', [pin(1, 0, 0, 2.5), pin(2, 1.95, 6.05, 2.5), pin(3, 14.15, 6.05, 2.5), pin(4, 14.2, -6, 2.5), pin(5, 1.95, -5.95, 2.5)], box(8.5, 0, 19.2, 15.4), 15.6);
  if (/7Seg|SA15|Sx39|^D1X8K|CA56|LTS\d/i.test(name) || /7Segment/i.test(lib)) return look('digits', dipPins(10, 15.24), box(7.62, 5.08, 12.5, 19), 8);
  if (/DHT11|DHT22|AM2302/.test(name)) return look('dht', row(4, 2.54, true), box(0, 3.81, 5.5, 12), 15.5);
  if (/^(ESP32|ESP-|ESP8266|WROOM|WROVER)/.test(name) || /^RF_Module/.test(lib)) {
    const small = /^ESP-(12|07)/.test(name);
    const [w, , n, p] = small ? [16, 24, 8, 2] : [18, 25.5, 14, 1.27];
    const y0 = small ? -7 : -8.25;
    const pads = [...Array.from({ length: n }, (_, i) => land(i + 1, -w / 2 + 0.25, y0 + i * p, 1.8, p * 0.6)), ...Array.from({ length: n }, (_, i) => land(n + i + 1, w / 2 - 0.25, y0 + i * p, 1.8, p * 0.6))];
    return look('rf-module', pads, { x0: -w / 2, y0: small ? -14.3 : -15.74, x1: w / 2, y1: small ? 9.7 : 9.76 }, 3.1, '', value || name.split('_')[0]!);
  }
  if (/^Fuse/.test(name)) return look('fuse', row(2, 22), box(11, 0, 20, 5.2), 6, 'holder');
  if (/^L_/.test(name)) return look('nolead', [], body2 ? box(0, 0, Number(body2[1]), Number(body2[2])) : box(0, 0, 5, 5), 3);
  if (/^Conn/.test(lib)) return look('jst', row(count, pitch), box(((count - 1) * pitch) / 2, 0.5, count * pitch + 2, 5.5), 7);
  return null;
}

function dipPins(n: number, span: number): LookPad[] {
  const half = n / 2;
  return Array.from({ length: n }, (_, i) => (i < half ? pin(i + 1, 0, i * 2.54) : pin(i + 1, span, (n - 1 - i) * 2.54)));
}
function quad(n: number, bx: number, by: number, pitch: number, out: number): LookPad[] {
  const side = Math.max(1, Math.min(64, Math.round(n / 4)));
  const at = (i: number) => (i - (side - 1) / 2) * pitch;
  const w = pitch * 0.55;
  const l = out > 0 ? 1.5 : 0.7;
  return [
    ...Array.from({ length: side }, (_, i) => land(i + 1, -bx / 2 - out, at(i), l, w)),
    ...Array.from({ length: side }, (_, i) => land(side + i + 1, at(i), by / 2 + out, w, l)),
    ...Array.from({ length: side }, (_, i) => land(2 * side + i + 1, bx / 2 + out, -at(i), l, w)),
    ...Array.from({ length: side }, (_, i) => land(3 * side + i + 1, -at(i), -by / 2 - out, w, l)),
  ];
}
function twoSides(n: number, bx: number, pitch: number): LookPad[] {
  const half = Math.max(1, Math.ceil(n / 2));
  const at = (i: number) => (i - (half - 1) / 2) * pitch;
  return Array.from({ length: n }, (_, i) => (i < half ? land(i + 1, -bx / 2, at(i), 0.7, pitch * 0.55) : land(i + 1, bx / 2, at(n - 1 - i), 0.7, pitch * 0.55)));
}

// ── what a library symbol comes in ──

const PACKAGES: Array<[RegExp, (m: RegExpExecArray) => string]> = [
  [/\bP?DIP-?(\d+)/i, (m) => `Package_DIP:DIP-${m[1]}_W${Number(m[1]) > 24 && Number(m[1]) !== 28 ? '15.24' : '7.62'}mm`],
  [/\bTO-?220(?:-(\d))?/i, (m) => `Package_TO_SOT_THT:TO-220-${m[1] ?? 3}_Vertical`],
  [/\bTO-?92\b/i, () => 'Package_TO_SOT_THT:TO-92_Inline'],
  [/\bSOT-?223/i, () => 'Package_TO_SOT_SMD:SOT-223-3_TabPin2'],
  [/\bT?SOT-?23-?([568])/i, (m) => `Package_TO_SOT_SMD:SOT-23-${m[1]}`],
  [/\bSOT-?23\b/i, () => 'Package_TO_SOT_SMD:SOT-23'],
  [/\b(?:SOIC|SOP|SO)-?(\d+)/i, (m) => `Package_SO:SOIC-${m[1]}_3.9x${(Number(m[1]) * 0.6125).toFixed(1)}mm_P1.27mm`],
  [/\b[HT]*SSOP-?(\d+)/i, (m) => `Package_SO:TSSOP-${m[1]}_4.4x${(Number(m[1]) * 0.325).toFixed(1)}mm_P0.65mm`],
  [/\b[LT]?QFP-?(\d+)/i, (m) => `Package_QFP:LQFP-${m[1]}_${Number(m[1]) > 64 ? '14x14' : Number(m[1]) > 48 ? '10x10' : '7x7'}mm_P${Number(m[1]) > 32 ? '0.5' : '0.8'}mm`],
  [/\bQFN-?(\d+)/i, (m) => `Package_DFN_QFN:QFN-${m[1]}_${Number(m[1]) > 32 ? '7x7' : '5x5'}mm_P0.5mm`],
];
/** Generic symbols, by name. */
const DEVICES: Array<[RegExp, string]> = [
  [/^R_Photo/, 'OptoDevice:R_LDR_5.1x4.3mm_P3.4mm_Vertical'],
  [/^R_Pot.*Trim/, 'Potentiometer_THT:Potentiometer_Bourns_3296W_Vertical'],
  [/^R_Pot/, 'Potentiometer_THT:Potentiometer_Alps_RK09K_Single_Vertical'],
  [/^R(_|$)/, 'Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal'],
  [/^C_Polarized/, 'Capacitor_THT:CP_Radial_D5.0mm_P2.00mm'],
  [/^C(_|$)/, 'Capacitor_THT:C_Disc_D5.0mm_W2.5mm_P5.00mm'],
  [/^LED_(RGB|R[KA]BG|RAGB|RKBG|ARGB)/, 'LED_THT:LED_D5.0mm-4_RGB'],
  [/^LED/, 'LED_THT:LED_D5.0mm'],
  [/^D(_|$)/, 'Diode_THT:D_DO-41_SOD81_P10.16mm_Horizontal'],
  [/^L(_|$)/, 'Inductor_THT:L_Axial_L5.3mm_D2.2mm_P10.16mm_Horizontal_Vishay_IM-1'],
  [/^Q_/, 'Package_TO_SOT_THT:TO-92_Inline'],
  [/^(Crystal|Resonator)/, 'Crystal:Crystal_HC49-4H_Vertical'],
  [/^Buzzer/, 'Buzzer_Beeper:Buzzer_12x9.5RM7.6'],
  [/^(Varistor|Thermistor)/, 'Varistor:RV_Disc_D7mm_W3.4mm_P5mm'],
  [/^(Fuse|Polyfuse)/, 'Fuse:Fuseholder_Cylinder-5x20mm_Schurter_0031_8201_Horizontal_Open'],
];
/** The footprint to picture a library symbol with: its own, or the package its description names. '' when unknown. */
export function pictureFootprint(e: { lib: string; name: string; description: string; footprint?: string | undefined }): string {
  if (e.footprint) return e.footprint;
  if (e.lib === 'Device') return DEVICES.find(([re]) => re.test(e.name))?.[1] ?? '';
  const conn = /^(?:Conn|Screw_Terminal)_(\d\d)x(\d\d)/.exec(e.name);
  if (conn) return e.name.startsWith('Screw') ? `TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-${Number(conn[2])}-5.08_1x${conn[2]}_P5.08mm_Horizontal` : `Connector_Pin${/Socket/.test(e.name) ? 'Socket' : 'Header'}_2.54mm:Pin${/Socket/.test(e.name) ? 'Socket' : 'Header'}_${Number(conn[1])}x${conn[2]}_P2.54mm_Vertical`;
  if (/Barrel_Jack/.test(e.name)) return 'Connector_BarrelJack:BarrelJack_Horizontal';
  if (/^USB_C/.test(e.name)) return 'Connector_USB:USB_C_Receptacle_HRO_TYPE-C-31-M-12';
  if (/^USB_(B_)?(Micro|Mini)/.test(e.name)) return 'Connector_USB:USB_Micro-B_Molex-105017-0001';
  if (/^SW_Push/.test(e.name)) return 'Button_Switch_THT:SW_PUSH_6mm';
  if (/^SW_DIP_x(\d+)/.test(e.name)) return `Button_Switch_THT:SW_DIP_SPSTx${pick(e.name, /x(\d+)/)}_Slide`;
  if (/^SW_/.test(e.name)) return 'Button_Switch_THT:SW_Slide_SPDT_Straight_CK_OS102011MS2Q';
  if (/Relay/.test(e.lib)) return 'Relay_THT:Relay_SPDT_SANYOU_SRD_Series_Form_C';
  for (const [re, f] of PACKAGES) {
    const m = re.exec(e.description);
    if (m) return f(m);
  }
  // The logic families come as DIP chips unless told otherwise.
  if (/^(74xx|4xxx)/.test(e.lib)) return 'Package_DIP:DIP-14_W7.62mm';
  return '';
}

// ── resistor bands ──

/** A resistor's value in ohms: "10k", "4k7", "220R", "1M", "330 Ω". Undefined when it is not one. */
export function ohmsOf(value: string): number | undefined {
  const m = /^\s*(\d+(?:[.,]\d+)?)\s*([RrΩkKM]?)(\d*)\s*(?:ohms?|Ω)?\s*(?:[,/ ].*)?$/.exec(value);
  if (!m) return undefined;
  const unit = m[2] === 'k' || m[2] === 'K' ? 1e3 : m[2] === 'M' ? 1e6 : 1;
  return Number(m[3] && m[2] ? `${m[1]}.${m[3]}` : m[1]!.replace(',', '.')) * unit;
}
const BAND = ['#1b1b1b', '#7a3f1c', '#c8201d', '#e06a1b', '#e8c520', '#2f8d46', '#2a55b4', '#7a4aa8', '#8a8d92', '#f2f0ea'];
/** The four colour bands of a resistor: two digits, how many noughts, and gold for 5 %. */
export function resistorBandColours(value: string): [string, string, string, string] {
  const ohms = ohmsOf(value) || 10_000;
  let exp = Math.floor(Math.log10(ohms)) - 1;
  let digits = Math.round(ohms / 10 ** exp);
  if (digits >= 100) {
    digits = Math.round(digits / 10);
    exp++;
  }
  return [BAND[Math.floor(digits / 10)]!, BAND[digits % 10]!, exp === -1 ? '#c9a24a' : exp < -1 ? '#b8bcc2' : (BAND[Math.min(exp, 9)] ?? BAND[0]!), '#c9a24a'];
}
/** The three-figure code printed on small parts: 100n → 104, 10k → 103. */
export function threeFigureCode(value: string, kind: 'r' | 'c'): string {
  let n: number | undefined;
  if (kind === 'r') n = ohmsOf(value);
  else {
    const m = /^\s*(\d+(?:\.\d+)?)\s*([pnuµ])/.exec(value);
    if (m) n = Number(m[1]) * { p: 1, n: 1e3, u: 1e6, µ: 1e6 }[m[2] as 'p']!;
  }
  if (!n || n < 10) return n ? String(n) : '';
  const exp = Math.floor(Math.log10(n)) - 1;
  return `${Math.round(n / 10 ** exp)}${exp}`;
}
