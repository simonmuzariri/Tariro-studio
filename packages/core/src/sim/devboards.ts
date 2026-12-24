/**
 * The Raspberry Pi Pico and the ESP32-S3-DevKitC-1 on the workbench: where each pin is, from
 * Omorfo Tech Labs' 3D models of the boards and the makers' pinouts. Both models are centred and
 * lie the way the bench draws boards (bench x and z = the model's), their male pins pointing down.
 *
 * Pico (Raspberry Pi pinout): pins 1–20 down one side, 21–40 back up the other, 2.54 mm apart, the
 * rows 17.78 mm apart; the USB end at +x. Pin 1 (GP0) is beside the USB on the BOOTSEL side (z −).
 * DevKitC (Espressif user guide): J1 and J3, 22 pins each, rows 22.86 mm apart; pin 1 at the
 * module's end (−x). J1 is on the side of the 3.3 V regulator (z +), as in Espressif's photo.
 *
 * Pins named as the blocks' pin fields name them ('4' is GPIO4); power pins '5V', '3V3', 'GND'.
 * Pins that cannot be wired here (RUN/RST, EN, VSYS, ADC_VREF, and the GPIOs the board does not
 * offer) are left out: the model draws them, but nothing plugs in.
 */
import type { BenchPin } from './smrs.js';

const P = 2.54;
type Row = Array<string | null>;

function pins(rows: Array<{ header: string; z: number; x0: number; dx: number; pins: Row }>): BenchPin[] {
  const seen: Record<string, number> = {};
  const out: BenchPin[] = [];
  for (const r of rows)
    r.pins.forEach((pin, i) => {
      if (!pin) return;
      const n = (seen[pin] = (seen[pin] ?? 0) + 1);
      out.push({ id: n === 1 ? pin : `${pin}x${n}`, pin, header: r.header, x: r.x0 + i * r.dx, z: r.z });
    });
  return out;
}

const gp = (n: number) => String(n);
export const PICO_PINS: readonly BenchPin[] = pins([
  {
    // Pins 1–20 (GP0 … GP15 with GNDs), from the USB end.
    header: 'Pins 1–20',
    z: -8.89,
    x0: 24.13,
    dx: -P,
    pins: [gp(0), gp(1), 'GND', gp(2), gp(3), gp(4), gp(5), 'GND', gp(6), gp(7), gp(8), gp(9), 'GND', gp(10), gp(11), gp(12), gp(13), 'GND', gp(14), gp(15)],
  },
  {
    // Pins 21–40 back towards the USB: GP16 … GP22, RUN, GP26 (A0) … GP28 (A2), AGND, ADC_VREF, 3V3(OUT), 3V3_EN, GND, VSYS, VBUS (5 V from USB).
    header: 'Pins 21–40',
    z: 8.89,
    x0: -24.13,
    dx: P,
    pins: [gp(16), gp(17), 'GND', gp(18), gp(19), gp(20), gp(21), 'GND', gp(22), null, 'A0', 'A1', 'GND', null, '3V3', null, 'GND', null, null, '5V'],
  },
]);

export const DEVKITC_PINS: readonly BenchPin[] = pins([
  {
    header: 'J1',
    z: 11.43,
    x0: -27.4,
    dx: P,
    pins: ['3V3', '3V3', null, '4', '5', '6', '7', '15', '16', '17', '18', '8', '3', '46', '9', '10', '11', '12', '13', '14', '5V', 'GND'],
  },
  {
    // Not wireable: TX/RX (GPIO43/44, the USB-to-UART bridge), GPIO37–35 (memory), GPIO0 (BOOT), GPIO20/19 (USB).
    header: 'J3',
    z: -11.43,
    x0: -27.4,
    dx: P,
    pins: ['GND', null, null, '1', '2', '42', '41', '40', '39', '38', null, null, null, null, '45', '48', '47', '21', null, null, 'GND', 'GND'],
  },
]);

/**
 * The ESP boards from the part catalogue (workbench-parts/catalogue, made with the tariro-workbench-parts
 * skill): pins from the models' `pin_*` anchors (millimetres from the model's centre, pins pointing down).
 * Pins that cannot be wired here (EN/RST, the flash pins, the USB serial TX/RX) are left out.
 */
export const ESP32_DEVKIT_V1_PINS: readonly BenchPin[] = pins([
  { header: 'Top row', z: -12.7, x0: -17.78, dx: 2.54, pins: ['5V', 'GND', '13', '12', '14', '27', '26', '25', '33', '32', 'A7', 'A6', 'A3', 'A0', null] },
  { header: 'Bottom row', z: 12.7, x0: -17.78, dx: 2.54, pins: ['3V3', 'GND', '15', '2', '4', '16', '17', '5', '18', '19', '21', null, null, '22', '23'] },
]);
export const NODEMCU_PINS: readonly BenchPin[] = pins([
  { header: 'Top row', z: -11.43, x0: -17.78, dx: 2.54, pins: ['5V', 'GND', null, null, '3V3', 'GND', null, null, null, null, null, null, null, null, 'A0'] },
  { header: 'Bottom row', z: 11.43, x0: -17.78, dx: 2.54, pins: ['3V3', 'GND', null, null, '15', '13', '12', '14', 'GND', '3V3', '2', '0', '4', '5', '16'] },
]);
export const S3_SUPERMINI_PINS: readonly BenchPin[] = pins([
  { header: 'Top row', z: -7.62, x0: -10.16, dx: 2.54, pins: ['7', '6', '5', '4', '3', '2', '1', null, null] },
  { header: 'Bottom row', z: 7.62, x0: -10.16, dx: 2.54, pins: ['8', '9', '10', '11', '12', '13', '3V3', 'GND', '5V'] },
]);
export const XIAO_C3_PINS: readonly BenchPin[] = pins([
  { header: 'Top row', z: -8.89, x0: -8.38, dx: 2.54, pins: ['21', '7', '6', '5', '4', '3', '2'] },
  { header: 'Bottom row', z: 8.89, x0: -8.38, dx: 2.54, pins: ['20', '8', '9', '10', '3V3', 'GND', '5V'] },
]);
export const ESP32_CAM_PINS: readonly BenchPin[] = pins([
  { header: 'Top row', z: -11.43, x0: -0.51, dx: 2.54, pins: ['4', '2', '14', '15', '13', '12', 'GND', '5V'] },
  { header: 'Bottom row', z: 11.43, x0: -0.51, dx: 2.54, pins: ['GND', null, null, null, 'GND', null, null, '3V3'] },
]);

/** The boards' outlines (from the models): the DevKitC's module overhangs its PCB at the −x end. */
export const DEVBOARD_OUTLINES = {
  pico: { x: 0, w: 51, d: 21 },
  devkitc: { x: -3.05, w: 69.5, d: 25.4 },
  'esp32-devkit-v1': { x: -0.35, w: 52.3, d: 28.4 },
  nodemcu: { x: -0.45, w: 49.1, d: 25.8 },
  's3-supermini': { x: 0.45, w: 23.7, d: 19 },
  'xiao-c3': { x: 0.3, w: 21.6, d: 20.2 },
  'esp32-cam': { x: 0, w: 40.6, d: 27 },
} as const;
/** The catalogue boards, as the workbench names their models. */
export type CatalogueBoardModel = 'esp32-devkit-v1' | 'nodemcu' | 's3-supermini' | 'xiao-c3' | 'esp32-cam';
export const CATALOGUE_BOARD_MODELS: readonly CatalogueBoardModel[] = ['esp32-devkit-v1', 'nodemcu', 's3-supermini', 'xiao-c3', 'esp32-cam'];
