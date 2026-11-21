/** Phase 7h: a compiled program runs in the AVR emulator and drives the circuit simulator. */
import { describe, expect, it } from 'vitest';
import { AvrBoard, CircuitSimulator, getBoard, parseHex, runsOnAvrSim, type Circuit } from '../src/index.js';

/** Intel HEX for program bytes at address 0. */
function hexOf(bytes: number[]): string {
  const rec = [bytes.length, 0, 0, 0, ...bytes];
  const sum = (-rec.reduce((s, b) => s + b, 0)) & 0xff;
  return `:${[...rec, sum].map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('')}\n:00000001FF\n`;
}

/** Pin 13 → 220 Ω → LED → GND. */
const ledOn13: Circuit = {
  parts: [
    { kind: 'resistor', id: 'r', label: '220 Ω', a: 'D13', b: 'mid', ohms: 220 },
    { kind: 'led', id: 'led', label: 'LED', anode: 'mid', cathode: 'GND', colour: 'red' },
  ],
};

describe('AVR emulator', () => {
  it('reads Intel HEX, and refuses a damaged one', () => {
    const p = parseHex(hexOf([0x25, 0x9a, 0x2d, 0x9a, 0xff, 0xcf]));
    expect([...p.slice(0, 3)]).toEqual([0x9a25, 0x9a2d, 0xcfff]);
    expect(() => parseHex(':0400000001020304FF\n')).toThrow(/damaged/);
  });

  it('runs the program and its pin 13 lights the LED in the circuit', async () => {
    // sbi DDRB,5 ; sbi PORTB,5 ; rjmp .-2 (pin 13 is PB5)
    const sim = new CircuitSimulator(ledOn13, getBoard('arduino-uno'));
    const avr = new AvrBoard(parseHex(hexOf([0x25, 0x9a, 0x2d, 0x9a, 0xff, 0xcf])), sim);
    expect(sim.getState().parts['led']!.level).toBe(0);
    await avr.run(20);
    expect(avr.millis).toBeCloseTo(20, 0);
    expect(sim.getState().pins['D13']!.mode).toBe('output');
    expect(sim.getState().parts['led']!.level).toBeGreaterThan(0.5);
  });

  it('runs only ATmega328P boards', () => {
    expect(['tariro', 'malkon-one', 'arduino-uno', 'arduino-nano'].every((b) => runsOnAvrSim(getBoard(b).fqbn))).toBe(true);
    expect(runsOnAvrSim(getBoard('arduino-mega').fqbn)).toBe(false);
    expect(runsOnAvrSim(getBoard('malkon-esp32s3').fqbn)).toBe(false);
  });
});
