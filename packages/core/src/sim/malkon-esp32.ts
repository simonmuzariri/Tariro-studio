/**
 * The Malkon ESP32 (ESP32-S3) on the workbench: where each header pin is, from Omorfo Tech Labs' 3D
 * model of the board (malkon_esp32.glb) and its pinout.
 *
 * The board has the Uno's shape and header places, and the model already lies the way the bench
 * draws boards: the digital header along the back edge (negative z), D0 on the right. So bench x and
 * z are the model's own x and z, in millimetres from the board centre, and it needs no turn.
 *
 * Pins are named by the value a block's pin field holds, which on this board is the GPIO ('21' is
 * the socket printed D3). Left out (drawn by the model, but not wireable): D0/D1, EN, VIN, the H4
 * header's RX/TX, and the IR / buzzer / RGB jumpers (no GPIO on the pinout). SDA (GPIO40) and SCL (GPIO39) have no socket on the pinout, so they are in the
 * block menus but not on the workbench.
 */
import type { BenchPin } from './smrs.js';

const DIGITAL_Z = -24.1;
const FRONT_Z = 22;

const at = (header: string, z: number, pins: ReadonlyArray<readonly [string | null, number]>) =>
  pins.flatMap(([pin, x]) => (pin ? [{ pin, header, x, z }] : []));

const D8_ON_X = [-19.52, -16.98, -14.44, -11.9, -9.36, -6.82, -4.28, -1.74, 0.8, 3.34];
const D0_7_X = [6.98, 9.52, 12.06, 14.6, 17.14, 19.68, 22.22, 24.76];
const ANALOG_X = [16.28, 18.82, 21.36, 23.9, 26.44, 28.98];
const row = (pin: string, xs: number[]) => xs.map((x) => [pin, x] as const);

const ROWS = [
  // The analog header first, so 'A4' and 'A5' are its sockets and their copies on the digital header 'A4x2', 'A5x2'.
  ...at('Analog header (A0–A5)', FRONT_Z, (['A0', 'A1', 'A2', 'A3', 'A4', 'A5'] as const).map((p, i) => [p, ANALOG_X[i]!] as const)),
  // Left to right along the back, as printed: A5, A4, 5V (where an Uno has AREF), GND, D13…D8.
  ...at('Digital header (A5, A4, 5V, GND, D13–D8)', DIGITAL_Z, [
    ['A5', -19.52], ['A4', -16.98], ['5V', -14.44], ['GND', -11.9],
    ['13', -9.36], ['12', -6.82], ['11', -4.28], ['10', -1.74], ['9', 0.8], ['38', 3.34],
  ]),
  // D7…D0; D1/TX and D0/RX have no GPIO on the pinout.
  ...at('Digital header (D7–D0)', DIGITAL_Z, [
    ['7', 6.98], ['6', 9.52], ['5', 12.06], ['4', 14.6], ['21', 17.14], ['2', 19.68], [null, 22.22], [null, 24.76],
  ]),
  // Beside the digital header: the black row (GND) next to it, then the red row (5V).
  ...at('Sensor pins (GND)', -21.4, [...row('GND', D8_ON_X), ...row('GND', D0_7_X)]),
  ...at('Sensor pins (5V)', -18.86, [...row('5V', D8_ON_X), ...row('5V', D0_7_X)]),
  // Beside the analog header: the black row (GND) next to it, then the red row (3.3 V).
  ...at('Analog sensor pins (GND)', 19.04, row('GND', ANALOG_X)),
  ...at('Analog sensor pins (3V3)', 16.5, row('3V3', ANALOG_X)),
  // Two unmarked sockets, EN, 3V3, 5V, GND, GND, VIN.
  ...at('Power header', FRONT_Z, [['3V3', -0.2], ['5V', 2.34], ['GND', 4.88], ['GND', 7.42]]),
  // RX, TX, GND, 3V3, 5V.
  ...at('H4 header', -7.4, [['GND', -16.34], ['3V3', -13.8], ['5V', -11.26]]),
];

/** The wireable pins, in bench orientation (millimetres from the board centre). */
export const MALKON_ESP32_PINS: readonly BenchPin[] = (() => {
  const seen: Record<string, number> = {};
  return ROWS.map((r) => {
    const n = (seen[r.pin] = (seen[r.pin] ?? 0) + 1);
    return { id: n === 1 ? r.pin : `${r.pin}x${n}`, ...r };
  });
})();

/** The board's outline: the Uno's 68.6 × 53.3 mm, centred on the model's origin. */
export const MALKON_ESP32_OUTLINE = { w: 68.6, d: 53.3 } as const;
