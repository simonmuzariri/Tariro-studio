/** The designs behind "New project from template" (each is written as a normal KiCad project). */
import { designFromRequest } from './assistant.js';
import type { CircuitDesign } from './design.js';
import type { PcbTemplate } from './ipc-types.js';

export const PCB_TEMPLATES: Array<{ id: PcbTemplate; name: string; description: string }> = [
  { id: 'blank', name: 'Blank board', description: 'An empty schematic and an 80 × 60 mm two-layer board with four M3 mounting holes' },
  { id: 'led-indicator', name: 'LED indicator', description: 'A power header, a series resistor and an LED: the smallest complete circuit' },
  { id: 'esp32-starter', name: 'ESP32 starter', description: 'ESP32-DevKitC with a status LED and a push button, ground plane and mounting holes' },
  { id: 'temperature-monitor', name: 'Temperature monitor', description: 'ESP32-DevKitC, DS18B20 temperature sensor with its pull-up, and an I²C OLED display' },
  { id: 'mosfet-driver', name: 'Load driver', description: 'ESP32-DevKitC switching a motor, fan or relay through a MOSFET, with flyback diode and external 5 V input' },
];

export function templateDesign(template: PcbTemplate, name: string): CircuitDesign {
  switch (template) {
    case 'blank':
      return { name, parts: [], nets: [], board: { width: 80, height: 60, layers: 2, groundPlane: false, mountingHoles: true } };
    case 'led-indicator':
      return {
        name,
        description: 'LED indicator: power header, series resistor and LED.',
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
        board: { layers: 2, groundPlane: true, mountingHoles: false },
        notes: ['J1 pin 1 is +5 V, pin 2 is GND. 330 Ω gives about 9 mA for a red LED from 5 V.'],
      };
    default: {
      const request = { 'esp32-starter': 'ESP32 with a status LED and a push button', 'temperature-monitor': 'ESP32 temperature monitor with an OLED display', 'mosfet-driver': 'ESP32 switching a motor from an external power input' }[template];
      return designFromRequest(request, { name })!.design;
    }
  }
}
