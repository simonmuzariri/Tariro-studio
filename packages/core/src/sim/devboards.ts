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

/** The boards' outlines (from the models): the DevKitC's module overhangs its PCB at the −x end. */
export const DEVBOARD_OUTLINES = { pico: { x: 0, w: 51, d: 21 }, devkitc: { x: -3.05, w: 69.5, d: 25.4 } } as const;
