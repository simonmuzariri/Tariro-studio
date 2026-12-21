import { describe, expect, it } from 'vitest';
import { pcbCalc as C } from '../src/index.js';

describe('PCB calculators', () => {
  it('track width by IPC-2221 (1 A, 10 °C, 1 oz outer layer: about 0.30 mm)', () => {
    const r = C.trackWidth({ current: 1, riseC: 10, copperMm: 0.035, layer: 'external' });
    expect(r.value.widthMm).toBeGreaterThan(0.29);
    expect(r.value.widthMm).toBeLessThan(0.31);
    // Internal layers need about 2.6× the area (k halves: (1/0.5)^(1/0.725)).
    const inner = C.trackWidth({ current: 1, riseC: 10, copperMm: 0.035, layer: 'internal' });
    expect(inner.value.widthMm / r.value.widthMm).toBeCloseTo(2 ** (1 / 0.725), 6);
    // Current and rise are the same formula the other way round.
    expect(C.trackCurrent({ widthMm: r.value.widthMm, riseC: 10, copperMm: 0.035, layer: 'external' }).value).toBeCloseTo(1, 9);
    expect(C.trackRise({ current: 1, widthMm: r.value.widthMm, copperMm: 0.035, layer: 'external' }).value).toBeCloseTo(10, 6);
    expect(C.trackWidth({ current: 50, riseC: 10, copperMm: 0.035, layer: 'external' }).warnings.join(' ')).toMatch(/35 A/);
    expect(r.method).toMatch(/IPC-2221/);
  });
  it('copper resistance and a via barrel', () => {
    // 100 mm × 1 mm × 35 µm at 20 °C: 49.3 mΩ.
    expect(C.copperResistance({ lengthMm: 100, widthMm: 1, thicknessMm: 0.035 }).value).toBeCloseTo(0.04926, 4);
    const v = C.viaCapacity({ drillMm: 0.3, boardMm: 1.6, riseC: 10 });
    expect(v.value.areaMm2).toBeCloseTo(Math.PI * 0.025 * 0.275, 9);
    expect(v.value.resistanceOhm).toBeGreaterThan(0.001);
    expect(v.value.current).toBeGreaterThan(0.5);
  });
  it('microstrip: 3 mm over 1.6 mm FR-4 is about 50 Ω', () => {
    const m = C.microstrip({ widthMm: 3.0, heightMm: 1.6, thicknessMm: 0, er: 4.5 });
    expect(m.value.z0).toBeGreaterThan(49.5);
    expect(m.value.z0).toBeLessThan(50.7);
    expect(m.value.eeff).toBeGreaterThan(3.3);
    expect(m.value.eeff).toBeLessThan(3.5);
    // Copper thickness lowers it a little.
    expect(C.microstrip({ widthMm: 3.0, heightMm: 1.6, thicknessMm: 0.035, er: 4.5 }).value.z0).toBeLessThan(m.value.z0);
    // Solving for the width finds 3 mm again.
    const w = C.solveFor((x) => -C.microstrip({ widthMm: x, heightMm: 1.6, thicknessMm: 0, er: 4.5 }).value.z0, -m.value.z0, 0.05, 20)!;
    expect(w).toBeCloseTo(3.0, 4);
  });
  it('stripline: Cohn’s exact formula against its known limits', () => {
    expect(C.ellipticK(Math.SQRT1_2)).toBeCloseTo(1.854074677, 8);
    expect(C.ellipticK(0)).toBeCloseTo(Math.PI / 2, 12);
    // When k = k′ (sech x = tanh x) the ratio is 1: Z₀ = η₀ / (4 √εr).
    const x = Math.asinh(1);
    const s = C.stripline({ widthMm: (2 * x) / Math.PI, planeGapMm: 1, thicknessMm: 0, er: 4 });
    expect(s.value.z0).toBeCloseTo(376.730313668 / 8, 6);
    // Wider tracks, lower impedance.
    expect(C.stripline({ widthMm: 0.5, planeGapMm: 1, thicknessMm: 0, er: 4 }).value.z0).toBeLessThan(C.stripline({ widthMm: 0.3, planeGapMm: 1, thicknessMm: 0, er: 4 }).value.z0);
  });
  it('differential pairs couple: Zdiff below twice Z₀, approaching it when far apart', () => {
    const near = C.differential({ kind: 'microstrip', widthMm: 0.2, gapMm: 0.15, heightMm: 0.2, thicknessMm: 0.035, er: 4.3 });
    const far = C.differential({ kind: 'microstrip', widthMm: 0.2, gapMm: 5, heightMm: 0.2, thicknessMm: 0.035, er: 4.3 });
    expect(near.value.zdiff).toBeLessThan(2 * near.value.z0);
    expect(far.value.zdiff).toBeCloseTo(2 * far.value.z0, 1);
  });
  it('conductor spacing from IPC-2221B table 6-1', () => {
    expect(C.conductorSpacing(12, 'B2').value).toBe(0.1);
    expect(C.conductorSpacing(48, 'B2').value).toBe(0.6);
    expect(C.conductorSpacing(230, 'B4').value).toBe(0.4);
    expect(C.conductorSpacing(600, 'B2').value).toBeCloseTo(2.5 + 100 * 0.005, 9);
  });
  it('resistor colour codes both ways, and standard values', () => {
    expect(C.decodeBands(['yellow', 'violet', 'red', 'gold'])).toEqual({ ohms: 4700, tolerance: 5 });
    expect(C.decodeBands(['brown', 'black', 'black', 'red', 'brown'])).toEqual({ ohms: 10000, tolerance: 1 });
    expect(C.decodeBands(['brown', 'black', 'black', 'red', 'brown', 'red'])).toMatchObject({ tempco: 50 });
    expect(C.decodeBands(['orange', 'orange', 'gold', 'gold'])).toEqual({ ohms: 3.3, tolerance: 5 });
    expect(C.encodeBands(4700)).toEqual(['yellow', 'violet', 'red', 'gold']);
    expect(C.encodeBands(220, 3)).toEqual(['red', 'red', 'black', 'black', 'brown']);
    expect(C.encodeBands(3.3)).toEqual(['orange', 'orange', 'gold', 'gold']);
    expect(C.standardValue(4500, 'E12')).toBe(4700);
    expect(C.standardValue(150.5, 'E24', 'up')).toBe(160);
    expect(C.standardValue(10_100, 'E96')).toBe(10_200);
  });
  it('LED resistor, divider, RC and units', () => {
    const led = C.ledResistor({ supplyV: 5, forwardV: 2, currentA: 0.01 });
    expect(led.value.exactOhm).toBeCloseTo(300, 9);
    expect(led.value.chosenOhm).toBe(300);
    expect(() => C.ledResistor({ supplyV: 3, forwardV: 2, currentA: 0.01, count: 2 })).toThrow(/forward voltage/);
    expect(C.divider({ vin: 12, r1: 10_000, r2: 10_000 }).value.vout).toBe(6);
    expect(C.divider({ vin: 12, r1: 10_000, r2: 10_000, loadOhm: 10_000 }).value.vout).toBeCloseTo(4, 9);
    expect(C.dividerR2({ vin: 5, vout: 3.3, r1: 10_000 }).chosen).toBe(20_000);
    const t = C.rc({ r: 1000, c: 1e-6 });
    expect(t.tau).toBeCloseTo(1e-3, 12);
    expect(t.cutoffHz).toBeCloseTo(159.155, 2);
    expect(C.lcResonance({ l: 1e-6, c: 1e-9 })).toBeCloseTo(5.0329e6, -2);
    expect(C.units.awgToMm(24)).toBeCloseTo(0.511, 3);
    expect(C.units.dbmToW(30)).toBe(1);
    expect(C.units.ozToMm(1)).toBeCloseTo(0.0348, 4);
    expect(C.siParse('4k7')).toBeCloseTo(4700, 9);
    expect(C.siParse('100n')).toBeCloseTo(1e-7, 15);
    expect(C.siFormat(4700)).toBe('4.7 k');
  });
});
