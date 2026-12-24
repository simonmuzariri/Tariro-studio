import { describe, expect, it } from 'vitest';
import { BOARDS, CircuitSimulator, type Circuit } from '../src/index.js';

const uno = BOARDS.find((b) => b.id === 'arduino-uno')!;
const supply = (ohms: number, volts: number, amps: number, on = true): Circuit => ({
  parts: [
    { kind: 'bench-supply', id: 'psu', label: 'Bench supply', pos: 'p', neg: 'n', gnd: 'e', volts, amps, on },
    { kind: 'resistor', id: 'load', label: 'Load', a: 'p', b: 'n', ohms },
    { kind: 'meter', id: 'meter', label: 'Meter', a: 'ma', com: 'n', vohm: 'p', dial: 'dcv' },
  ],
});

describe('bench supply and multimeter', () => {
  it('gives its set voltage while the load draws less than its limit (CV)', () => {
    const s = new CircuitSimulator(supply(100, 12, 1), uno).getState();
    expect(s.parts['psu']!.volts).toBeCloseTo(12, 1);
    expect(s.parts['psu']!.milliamps).toBeCloseTo(120, 0);
    expect(s.parts['psu']!.cc).toBe(false);
    expect(s.parts['meter']!.volts).toBeCloseTo(12, 1);
  });

  it('holds its current limit when the load wants more (CC), its voltage falling', () => {
    const s = new CircuitSimulator(supply(10, 12, 0.5), uno).getState();
    expect(s.parts['psu']!.cc).toBe(true);
    expect(s.parts['psu']!.milliamps).toBeCloseTo(500, -1);
    expect(s.parts['psu']!.volts).toBeCloseTo(5, 0);
  });

  it('a short circuit just holds the limit, as a real bench supply does', () => {
    const s = new CircuitSimulator(supply(0.001, 12, 2), uno).getState();
    expect(s.parts['psu']!.cc).toBe(true);
    expect(s.parts['psu']!.milliamps).toBeCloseTo(2000, -2);
  });

  it('gives nothing while it is off, and turns on without the circuit being rebuilt', () => {
    const sim = new CircuitSimulator(supply(100, 9, 1, false), uno);
    expect(sim.getState().parts['meter']!.volts).toBeCloseTo(0, 2);
    sim.setInstrument('psu', { on: true });
    expect(sim.getState().parts['meter']!.volts).toBeCloseTo(9, 1);
    sim.setInstrument('psu', { volts: 3.3 });
    expect(sim.getState().parts['meter']!.volts).toBeCloseTo(3.3, 1);
  });

  it('the meter measures resistance on Ω, and a diode’s forward voltage on the diode test', () => {
    const c: Circuit = {
      parts: [
        { kind: 'resistor', id: 'r', label: 'R', a: 'x', b: 'y', ohms: 4700 },
        { kind: 'led', id: 'd', label: 'LED', anode: 'k', cathode: 'y', colour: 'red' },
        { kind: 'meter', id: 'meter', label: 'Meter', a: 'ma', com: 'y', vohm: 'x', dial: 'ohm' },
      ],
    };
    const sim = new CircuitSimulator(c, uno);
    expect(sim.getState().parts['meter']!.ohms).toBeCloseTo(4700, -1);
    const led: Circuit = { parts: [c.parts[1]!, { kind: 'meter', id: 'meter', label: 'Meter', a: 'ma', com: 'y', vohm: 'k', dial: 'diode' }] };
    const v = new CircuitSimulator(led, uno).getState().parts['meter']!.volts;
    expect(v).toBeGreaterThan(1.5);
    expect(v).toBeLessThan(2.3);
  });
});
