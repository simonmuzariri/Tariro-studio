/**
 * Engineering calculators for board design. Each result carries the method it used and the
 * assumptions behind it, and says when the inputs are outside the method's range. These are
 * published approximations for planning a design, not certified results: check critical values
 * (high current, controlled impedance) with the manufacturer's own stackup calculator.
 *
 * Units: millimetres, amperes, volts, ohms, degrees Celsius unless the name says otherwise.
 */

export interface CalcResult<T> {
  value: T;
  method: string;
  assumptions: string[];
  /** Inputs outside the range the method was made for. */
  warnings: string[];
}

export const MM_PER_MIL = 0.0254;
/** One ounce of copper per square foot: 34.79 µm (usually rounded to 35 µm). */
export const MM_PER_OZ = 0.03479;
/** Annealed copper at 20 °C (Ω·m), and its temperature coefficient (1/°C). */
export const RHO_CU = 1.724e-8;
export const ALPHA_CU = 0.00393;
const ETA0 = 376.730313668;

// ───────────────────────── current and tracks (IPC-2221)

const IPC2221_K = { external: 0.048, internal: 0.024 };
function ipcRange(widthMm: number, current: number, rise: number, copperMm: number): string[] {
  const w: string[] = [];
  if (current > 35) w.push('IPC-2221 charts stop at 35 A.');
  if (widthMm > 10.16) w.push('IPC-2221 charts stop at 10.16 mm (400 mil) wide tracks.');
  if (rise < 10 || rise > 100) w.push('IPC-2221 charts cover a temperature rise of 10–100 °C.');
  if (copperMm < 0.0175 * 0.99 || copperMm > 0.105 * 1.01) w.push('IPC-2221 charts cover ½ to 3 oz copper.');
  return w;
}

/** The track width that carries a current with a given temperature rise (IPC-2221). */
export function trackWidth(p: { current: number; riseC: number; copperMm: number; layer: 'external' | 'internal'; lengthMm?: number; ambientC?: number }): CalcResult<{ widthMm: number; areaMil2: number; resistanceOhm?: number; dropV?: number; lossW?: number }> {
  const k = IPC2221_K[p.layer];
  const area = (p.current / (k * p.riseC ** 0.44)) ** (1 / 0.725);
  const tMil = p.copperMm / MM_PER_MIL;
  const widthMm = (area / tMil) * MM_PER_MIL;
  const value: { widthMm: number; areaMil2: number; resistanceOhm?: number; dropV?: number; lossW?: number } = { widthMm, areaMil2: area };
  if (p.lengthMm) {
    const r = copperResistance({ lengthMm: p.lengthMm, widthMm, thicknessMm: p.copperMm, tempC: (p.ambientC ?? 25) + p.riseC }).value;
    value.resistanceOhm = r;
    value.dropV = r * p.current;
    value.lossW = r * p.current ** 2;
  }
  return {
    value,
    method: `IPC-2221: I = k · ΔT^0.44 · A^0.725 (A in mil², k = ${k} for ${p.layer} layers), width = A / copper thickness`,
    assumptions: ['A single track on its own, in still air, with no other heat sources near it.', 'IPC-2221 comes from charts made in the 1950s; for internal layers it is known to be very conservative (IPC-2152 gives narrower tracks).', 'Copper thickness is the finished thickness; plating on outer layers adds to it.'],
    warnings: ipcRange(widthMm, p.current, p.riseC, p.copperMm),
  };
}
/** The current a track of a given width carries with a given temperature rise (IPC-2221). */
export function trackCurrent(p: { widthMm: number; riseC: number; copperMm: number; layer: 'external' | 'internal' }): CalcResult<number> {
  const area = (p.widthMm / MM_PER_MIL) * (p.copperMm / MM_PER_MIL);
  const i = IPC2221_K[p.layer] * p.riseC ** 0.44 * area ** 0.725;
  return { value: i, method: 'IPC-2221: I = k · ΔT^0.44 · A^0.725', assumptions: ['A single track in still air.'], warnings: ipcRange(p.widthMm, i, p.riseC, p.copperMm) };
}
/** How much a track warms up carrying a current (IPC-2221, solved for ΔT). */
export function trackRise(p: { current: number; widthMm: number; copperMm: number; layer: 'external' | 'internal' }): CalcResult<number> {
  const area = (p.widthMm / MM_PER_MIL) * (p.copperMm / MM_PER_MIL);
  const rise = (p.current / (IPC2221_K[p.layer] * area ** 0.725)) ** (1 / 0.44);
  return { value: rise, method: 'IPC-2221 solved for the temperature rise: ΔT = (I / (k · A^0.725))^(1/0.44)', assumptions: ['A single track in still air.'], warnings: ipcRange(p.widthMm, p.current, rise, p.copperMm) };
}
/** Resistance of a copper conductor at a temperature. */
export function copperResistance(p: { lengthMm: number; widthMm: number; thicknessMm: number; tempC?: number }): CalcResult<number> {
  const t = p.tempC ?? 20;
  const r = ((RHO_CU * (p.lengthMm / 1000)) / ((p.widthMm / 1000) * (p.thicknessMm / 1000))) * (1 + ALPHA_CU * (t - 20));
  return { value: r, method: 'R = ρ · L / (w · t) · (1 + α (T − 20 °C)), ρ = 1.724×10⁻⁸ Ω·m, α = 0.00393 /°C', assumptions: ['Annealed copper, uniform cross-section, direct current (no skin effect).'], warnings: [] };
}

/** A via's current and resistance: its plated barrel as a conductor (IPC-2221 external constant). */
export function viaCapacity(p: { drillMm: number; platingMm?: number; boardMm: number; riseC: number }): CalcResult<{ current: number; resistanceOhm: number; areaMm2: number }> {
  const t = p.platingMm ?? 0.025;
  const areaMm2 = Math.PI * t * (p.drillMm - t);
  const areaMil2 = areaMm2 / MM_PER_MIL ** 2;
  const current = IPC2221_K.external * p.riseC ** 0.44 * areaMil2 ** 0.725;
  const resistanceOhm = (RHO_CU * (p.boardMm / 1000)) / (areaMm2 / 1e6);
  return { value: { current, resistanceOhm, areaMm2 }, method: 'Barrel area π · t · (d − t) (plating t inside the drilled hole d); current by IPC-2221 with the external constant; R = ρ · board thickness / area', assumptions: [`Plating ${t * 1000} µm (IPC class 2 average is 20–25 µm).`, 'The via is treated like a short track in air; vias in planes run cooler.'], warnings: p.drillMm <= 2 * t ? ['The hole is smaller than twice the plating.'] : [] };
}

// ───────────────────────── impedance

/** The complete elliptic integral of the first kind K(k), by the arithmetic–geometric mean. */
export function ellipticK(k: number): number {
  if (k >= 1) return Infinity;
  let a = 1;
  let b = Math.sqrt(1 - k * k);
  for (let i = 0; i < 40 && Math.abs(a - b) > 1e-15; i++) [a, b] = [(a + b) / 2, Math.sqrt(a * b)];
  return Math.PI / (2 * a);
}

function hjZ01(u: number): number {
  const f = 6 + (2 * Math.PI - 6) * Math.exp(-((30.666 / u) ** 0.7528));
  return (ETA0 / (2 * Math.PI)) * Math.log(f / u + Math.sqrt(1 + 4 / (u * u)));
}
function hjEeff(u: number, er: number): number {
  const a = 1 + Math.log((u ** 4 + (u / 52) ** 2) / (u ** 4 + 0.432)) / 49 + Math.log(1 + (u / 18.1) ** 3) / 18.7;
  const b = 0.564 * ((er - 0.9) / (er + 3)) ** 0.053;
  return (er + 1) / 2 + ((er - 1) / 2) * (1 + 10 / u) ** (-a * b);
}
/**
 * Microstrip (a track over a plane, with air above). Hammerstad and Jensen (1980), with their
 * correction for the track's thickness; IPC-2141A's simpler formula alongside.
 */
export function microstrip(p: { widthMm: number; heightMm: number; thicknessMm: number; er: number }): CalcResult<{ z0: number; eeff: number; ipc2141: number; delayPsPerMm: number }> {
  const u = p.widthMm / p.heightMm;
  const t = p.thicknessMm / p.heightMm;
  let u1 = u;
  let ur = u;
  if (t > 0) {
    const coth = 1 / Math.tanh(Math.sqrt(6.517 * u));
    const du1 = (t / Math.PI) * Math.log(1 + (4 * Math.E) / (t * coth * coth));
    u1 = u + du1;
    ur = u + 0.5 * (1 + 1 / Math.cosh(Math.sqrt(p.er - 1))) * du1;
  }
  const z01r = hjZ01(ur);
  const eeff = hjEeff(ur, p.er) * (hjZ01(u1) / z01r) ** 2;
  const z0 = z01r / Math.sqrt(eeff);
  const ipc2141 = (87 / Math.sqrt(p.er + 1.41)) * Math.log((5.98 * p.heightMm) / (0.8 * p.widthMm + p.thicknessMm));
  const warnings: string[] = [];
  if (u < 0.01 || u > 100) warnings.push('Hammerstad–Jensen is checked for 0.01 ≤ w/h ≤ 100.');
  if (p.er > 128) warnings.push('Hammerstad–Jensen is checked for εr ≤ 128.');
  if (u < 0.1 || u > 2) warnings.push('The IPC-2141A formula is only meant for 0.1 < w/h < 2.');
  return {
    value: { z0, eeff, ipc2141, delayPsPerMm: (Math.sqrt(eeff) / 299.792458) * 1000 },
    method: 'Hammerstad & Jensen (1980) with their thickness correction; IPC-2141A: Z₀ = 87/√(εr+1.41) · ln(5.98h / (0.8w + t))',
    assumptions: ['Static (quasi-TEM) value: no dispersion, no solder mask over the track (mask lowers Z₀ by a few ohms), smooth copper.', 'Hammerstad–Jensen is accurate to about 1% in its range; IPC-2141A to about 5–10%.'],
    warnings,
  };
}
/** Stripline (a track centred between two planes). Cohn's exact result for a thin track; IPC-2141A with thickness. */
export function stripline(p: { widthMm: number; planeGapMm: number; thicknessMm: number; er: number }): CalcResult<{ z0: number; ipc2141: number; delayPsPerMm: number }> {
  const b = p.planeGapMm;
  const x = (Math.PI * p.widthMm) / (2 * b);
  const k = 1 / Math.cosh(x);
  const kp = Math.tanh(x);
  const z0 = ((ETA0 / 4) / Math.sqrt(p.er)) * (ellipticK(k) / ellipticK(kp));
  const ipc2141 = (60 / Math.sqrt(p.er)) * Math.log((1.9 * b) / (0.8 * p.widthMm + p.thicknessMm));
  const warnings: string[] = [];
  if (p.thicknessMm / b > 0.25) warnings.push('IPC-2141A stripline is meant for t/b < 0.25.');
  if (p.widthMm / (b - p.thicknessMm) > 0.35) warnings.push('IPC-2141A stripline is meant for w/(b − t) < 0.35; Cohn’s value is the better one here.');
  return {
    value: { z0, ipc2141, delayPsPerMm: (Math.sqrt(p.er) / 299.792458) * 1000 },
    method: 'Cohn (1954), exact for a zero-thickness track: Z₀ = (η₀/4√εr) · K(k)/K(k′), k = sech(πw/2b); IPC-2141A: Z₀ = 60/√εr · ln(1.9b / (0.8w + t)), b = plane-to-plane distance',
    assumptions: ['The track is centred between the planes; the dielectric is the same above and below.', 'Cohn’s value ignores the track’s thickness (a thick track gives slightly less).'],
    warnings,
  };
}
/** Differential impedance of an edge-coupled pair (IPC-2141A / National AN-905 approximations). */
export function differential(p: { kind: 'microstrip' | 'stripline'; widthMm: number; gapMm: number; heightMm: number; thicknessMm: number; er: number }): CalcResult<{ zdiff: number; z0: number }> {
  const single = p.kind === 'microstrip' ? microstrip({ widthMm: p.widthMm, heightMm: p.heightMm, thicknessMm: p.thicknessMm, er: p.er }).value.z0 : stripline({ widthMm: p.widthMm, planeGapMm: p.heightMm, thicknessMm: p.thicknessMm, er: p.er }).value.z0;
  const zdiff = p.kind === 'microstrip' ? 2 * single * (1 - 0.48 * Math.exp((-0.96 * p.gapMm) / p.heightMm)) : 2 * single * (1 - 0.347 * Math.exp((-2.9 * p.gapMm) / p.heightMm));
  return {
    value: { zdiff, z0: single },
    method: p.kind === 'microstrip' ? 'Zdiff = 2 Z₀ (1 − 0.48 e^(−0.96 s/h))' : 'Zdiff = 2 Z₀ (1 − 0.347 e^(−2.9 s/b))',
    assumptions: ['An empirical fit: a few percent off for typical geometries, more for tight coupling (s < w).', 'Z₀ of each track from the single-ended calculation.'],
    warnings: p.gapMm < p.widthMm / 2 ? ['The gap is much smaller than the track width: the fit is least accurate there.'] : [],
  };
}
/** Find x in [lo, hi] where f(x) = target (f monotonic), by bisection. */
export function solveFor(f: (x: number) => number, target: number, lo: number, hi: number): number | null {
  let a = lo;
  let b = hi;
  let fa = f(a) - target;
  const fb = f(b) - target;
  if (!Number.isFinite(fa) || !Number.isFinite(fb) || fa * fb > 0) return null;
  for (let i = 0; i < 100; i++) {
    const m = (a + b) / 2;
    const fm = f(m) - target;
    if (Math.abs(fm) < 1e-9 || b - a < 1e-9) return m;
    if (fa * fm <= 0) b = m;
    else {
      a = m;
      fa = fm;
    }
  }
  return (a + b) / 2;
}

// ───────────────────────── spacing (IPC-2221B table 6-1)

export type SpacingCase = 'B1' | 'B2' | 'B3' | 'B4' | 'A5' | 'A6' | 'A7';
export const SPACING_CASES: Record<SpacingCase, string> = {
  B1: 'Internal conductors',
  B2: 'External, uncoated, sea level to 3050 m',
  B3: 'External, uncoated, above 3050 m',
  B4: 'External, with permanent polymer coating',
  A5: 'External, with conformal coating over the assembly',
  A6: 'External component lead or termination, uncoated',
  A7: 'External component lead or termination, with conformal coating',
};
const SPACING_ROWS: Array<[number, Record<SpacingCase, number>]> = [
  [15, { B1: 0.05, B2: 0.1, B3: 0.1, B4: 0.05, A5: 0.13, A6: 0.13, A7: 0.13 }],
  [30, { B1: 0.05, B2: 0.1, B3: 0.1, B4: 0.05, A5: 0.13, A6: 0.25, A7: 0.13 }],
  [50, { B1: 0.1, B2: 0.6, B3: 0.6, B4: 0.13, A5: 0.13, A6: 0.4, A7: 0.13 }],
  [100, { B1: 0.1, B2: 0.6, B3: 1.5, B4: 0.13, A5: 0.13, A6: 0.5, A7: 0.13 }],
  [150, { B1: 0.2, B2: 0.6, B3: 3.2, B4: 0.4, A5: 0.4, A6: 0.8, A7: 0.4 }],
  [170, { B1: 0.2, B2: 1.25, B3: 3.2, B4: 0.4, A5: 0.4, A6: 0.8, A7: 0.4 }],
  [250, { B1: 0.2, B2: 1.25, B3: 6.4, B4: 0.4, A5: 0.4, A6: 0.8, A7: 0.4 }],
  [300, { B1: 0.2, B2: 1.25, B3: 12.5, B4: 0.4, A5: 0.4, A6: 0.8, A7: 0.8 }],
  [500, { B1: 0.25, B2: 2.5, B3: 12.5, B4: 0.8, A5: 0.8, A6: 1.5, A7: 0.8 }],
];
const SPACING_PER_VOLT: Record<SpacingCase, number> = { B1: 0.0025, B2: 0.005, B3: 0.025, B4: 0.00305, A5: 0.00305, A6: 0.00305, A7: 0.00305 };
/** The smallest spacing between conductors for a voltage (DC or AC peak), from IPC-2221B table 6-1. */
export function conductorSpacing(volts: number, c: SpacingCase): CalcResult<number> {
  const v = Math.abs(volts);
  const row = SPACING_ROWS.find(([max]) => v <= max);
  const value = row ? row[1][c] : SPACING_ROWS[SPACING_ROWS.length - 1]![1][c] + (v - 500) * SPACING_PER_VOLT[c];
  return { value, method: 'IPC-2221B table 6-1 (minimum conductor spacing); above 500 V the per-volt increments of the table', assumptions: [`${SPACING_CASES[c]}.`, 'Electrical spacing only: safety standards (IEC 62368-1, IEC 60664) often ask for more creepage and clearance at mains voltages.', 'Values as published in the standard; check them against your copy.'], warnings: [] };
}

// ───────────────────────── components

export const E_SERIES: Record<'E6' | 'E12' | 'E24' | 'E96', number[]> = {
  E6: [1.0, 1.5, 2.2, 3.3, 4.7, 6.8],
  E12: [1.0, 1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 3.9, 4.7, 5.6, 6.8, 8.2],
  E24: [1.0, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2.0, 2.2, 2.4, 2.7, 3.0, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1],
  E96: [1.0, 1.02, 1.05, 1.07, 1.1, 1.13, 1.15, 1.18, 1.21, 1.24, 1.27, 1.3, 1.33, 1.37, 1.4, 1.43, 1.47, 1.5, 1.54, 1.58, 1.62, 1.65, 1.69, 1.74, 1.78, 1.82, 1.87, 1.91, 1.96, 2.0, 2.05, 2.1, 2.15, 2.21, 2.26, 2.32, 2.37, 2.43, 2.49, 2.55, 2.61, 2.67, 2.74, 2.8, 2.87, 2.94, 3.01, 3.09, 3.16, 3.24, 3.32, 3.4, 3.48, 3.57, 3.65, 3.74, 3.83, 3.92, 4.02, 4.12, 4.22, 4.32, 4.42, 4.53, 4.64, 4.75, 4.87, 4.99, 5.11, 5.23, 5.36, 5.49, 5.62, 5.76, 5.9, 6.04, 6.19, 6.34, 6.49, 6.65, 6.81, 6.98, 7.15, 7.32, 7.5, 7.68, 7.87, 8.06, 8.25, 8.45, 8.66, 8.87, 9.09, 9.31, 9.53, 9.76],
};
/** The nearest standard value (or the next one up, or down). */
export function standardValue(v: number, series: keyof typeof E_SERIES, mode: 'nearest' | 'up' | 'down' = 'nearest'): number {
  if (!(v > 0)) return v;
  const dec = 10 ** Math.floor(Math.log10(v));
  const cands = [-1, 0, 1].flatMap((k) => E_SERIES[series].map((m) => Math.round(m * dec * 10 ** k * 1e9) / 1e9));
  if (mode === 'up') return cands.filter((c) => c >= v * (1 - 1e-9)).sort((a, b) => a - b)[0]!;
  if (mode === 'down') return cands.filter((c) => c <= v * (1 + 1e-9)).sort((a, b) => b - a)[0]!;
  return cands.reduce((best, c) => (Math.abs(Math.log(c / v)) < Math.abs(Math.log(best / v)) ? c : best));
}

export const COLOURS = ['black', 'brown', 'red', 'orange', 'yellow', 'green', 'blue', 'violet', 'grey', 'white'] as const;
export type BandColour = (typeof COLOURS)[number] | 'gold' | 'silver' | 'none';
const MULT: Partial<Record<BandColour, number>> = { gold: 0.1, silver: 0.01, ...Object.fromEntries(COLOURS.map((c, i) => [c, 10 ** i])) };
const TOL: Partial<Record<BandColour, number>> = { brown: 1, red: 2, green: 0.5, blue: 0.25, violet: 0.1, grey: 0.05, gold: 5, silver: 10, none: 20 };
const TEMPCO: Partial<Record<BandColour, number>> = { black: 250, brown: 100, red: 50, orange: 15, yellow: 25, green: 20, blue: 10, violet: 5, grey: 1 };
/** A resistor's value from its colour bands (4, 5 or 6 bands). */
export function decodeBands(bands: BandColour[]): { ohms: number; tolerance: number; tempco?: number } {
  const n = bands.length;
  if (n < 3 || n > 6) throw new Error('A resistor has 3 to 6 bands.');
  const digitCount = n <= 4 ? 2 : 3;
  const digits = bands.slice(0, digitCount).map((b) => COLOURS.indexOf(b as (typeof COLOURS)[number]));
  if (digits.some((d) => d < 0)) throw new Error('The first bands must be digit colours.');
  const mult = MULT[bands[digitCount]!];
  if (mult === undefined) throw new Error('That colour is not a multiplier.');
  const ohms = Number(digits.join('')) * mult;
  const tolerance = n === 3 ? 20 : (TOL[bands[digitCount + 1]!] ?? NaN);
  const tempco = n === 6 ? TEMPCO[bands[5]!] : undefined;
  return { ohms: Math.round(ohms * 1e6) / 1e6, tolerance, ...(tempco !== undefined ? { tempco } : {}) };
}
/** The colour bands for a value (4 bands for 2 significant digits, 5 for 3). */
export function encodeBands(ohms: number, digits: 2 | 3 = 2, tolerance = digits === 2 ? 5 : 1): BandColour[] {
  if (!(ohms > 0)) throw new Error('A resistance must be above zero.');
  let exp = Math.floor(Math.log10(ohms)) - (digits - 1);
  let sig = Math.round(ohms / 10 ** exp);
  if (sig >= 10 ** digits) {
    sig = Math.round(sig / 10);
    exp++;
  }
  if (exp < -2 || exp > 9) throw new Error('That value has no colour code.');
  const ds = String(sig).padStart(digits, '0').split('').map((d) => COLOURS[Number(d)]!);
  const multColour = exp === -1 ? 'gold' : exp === -2 ? 'silver' : COLOURS[exp]!;
  const tolColour = (Object.entries(TOL).find(([, t]) => t === tolerance)?.[0] ?? 'gold') as BandColour;
  return [...ds, multColour, tolColour];
}

/** The series resistor for LEDs. */
export function ledResistor(p: { supplyV: number; forwardV: number; currentA: number; count?: number; series?: keyof typeof E_SERIES }): CalcResult<{ exactOhm: number; chosenOhm: number; currentA: number; resistorW: number; ledW: number; ratingW: number }> {
  const n = p.count ?? 1;
  const headroom = p.supplyV - n * p.forwardV;
  if (headroom <= 0) throw new Error(`The supply (${p.supplyV} V) is not above the LEDs' forward voltage (${n} × ${p.forwardV} V).`);
  const exact = headroom / p.currentA;
  const chosen = standardValue(exact, p.series ?? 'E24', 'up');
  const i = headroom / chosen;
  const pr = i * i * chosen;
  const rating = [0.0625, 0.1, 0.125, 0.25, 0.5, 1, 2, 3, 5].find((r) => r >= 2 * pr) ?? 2 * pr;
  return { value: { exactOhm: exact, chosenOhm: chosen, currentA: i, resistorW: pr, ledW: n * p.forwardV * i, ratingW: rating }, method: 'R = (Vsupply − n · Vf) / I, rounded up to the next standard value', assumptions: ['The forward voltage is constant (it varies with current, temperature and the part: see the datasheet).', 'The resistor rating is at least twice what it dissipates.'], warnings: headroom < 0.5 ? ['Very little voltage is left for the resistor: the current will change a lot with Vf.'] : [] };
}
/** A voltage divider, optionally loaded. */
export function divider(p: { vin: number; r1: number; r2: number; loadOhm?: number }): CalcResult<{ vout: number; currentA: number; r2Effective: number; outputOhm: number }> {
  const r2e = p.loadOhm ? (p.r2 * p.loadOhm) / (p.r2 + p.loadOhm) : p.r2;
  const vout = (p.vin * r2e) / (p.r1 + r2e);
  return { value: { vout, currentA: p.vin / (p.r1 + r2e), r2Effective: r2e, outputOhm: (p.r1 * r2e) / (p.r1 + r2e) }, method: 'Vout = Vin · R2 / (R1 + R2), with R2 in parallel with the load', assumptions: ['Ideal resistors; tolerance moves the output by up to about ±(tol1 + tol2).'], warnings: [] };
}
/** R2 for a wanted output, given R1. */
export function dividerR2(p: { vin: number; vout: number; r1: number; series?: keyof typeof E_SERIES }): { exact: number; chosen: number; vout: number } {
  if (p.vout <= 0 || p.vout >= p.vin) throw new Error('The output must be between 0 and the input.');
  const exact = (p.vout * p.r1) / (p.vin - p.vout);
  const chosen = standardValue(exact, p.series ?? 'E24');
  return { exact, chosen, vout: (p.vin * chosen) / (p.r1 + chosen) };
}
/** RC and LC timing. */
export function rc(p: { r: number; c: number }): { tau: number; cutoffHz: number; t63: number; t90: number; t99: number } {
  const tau = p.r * p.c;
  return { tau, cutoffHz: 1 / (2 * Math.PI * tau), t63: tau, t90: -tau * Math.log(0.1), t99: -tau * Math.log(0.01) };
}
export function lcResonance(p: { l: number; c: number }): number {
  return 1 / (2 * Math.PI * Math.sqrt(p.l * p.c));
}

// ───────────────────────── units

export const units = {
  milToMm: (v: number) => v * MM_PER_MIL,
  mmToMil: (v: number) => v / MM_PER_MIL,
  ozToMm: (v: number) => v * MM_PER_OZ,
  mmToOz: (v: number) => v / MM_PER_OZ,
  /** American wire gauge to diameter (mm). */
  awgToMm: (n: number) => 0.127 * 92 ** ((36 - n) / 39),
  dbmToW: (v: number) => 10 ** ((v - 30) / 10),
  wToDbm: (v: number) => 10 * Math.log10(v) + 30,
  cToF: (v: number) => (v * 9) / 5 + 32,
  fToC: (v: number) => ((v - 32) * 5) / 9,
};

/** A number with an SI prefix: 4700 → "4.7 k". */
export function siFormat(v: number, digits = 3): string {
  if (!Number.isFinite(v)) return String(v);
  if (v === 0) return '0 ';
  const prefixes: Array<[number, string]> = [
    [1e9, 'G'],
    [1e6, 'M'],
    [1e3, 'k'],
    [1, ''],
    [1e-3, 'm'],
    [1e-6, 'µ'],
    [1e-9, 'n'],
    [1e-12, 'p'],
  ];
  const [m, p] = prefixes.find(([m]) => Math.abs(v) >= m * 0.9995) ?? prefixes[prefixes.length - 1]!;
  return `${Number((v / m).toPrecision(digits))} ${p}`;
}
/** "4k7", "10 µ", "2.2n", "100" → a number. */
export function siParse(s: string): number {
  const m = /^\s*([0-9]*\.?[0-9]+)\s*([GMkKmuµnpRr]?)([0-9]*)\s*[a-zA-ZΩ]*\s*$/.exec(s);
  if (!m) return NaN;
  const mult: Record<string, number> = { G: 1e9, M: 1e6, k: 1e3, K: 1e3, '': 1, R: 1, r: 1, m: 1e-3, u: 1e-6, µ: 1e-6, n: 1e-9, p: 1e-12 };
  const frac = m[3] ? Number(`0.${m[3]}`) : 0;
  return (Number(m[1]) + frac) * mult[m[2]!]!;
}
