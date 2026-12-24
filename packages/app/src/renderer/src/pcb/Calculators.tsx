/**
 * The PCB Designer's engineering calculators: track width and current (IPC-2221), copper
 * resistance and voltage drop, vias, impedance (microstrip, stripline, differential pairs, with
 * width and height solvers), conductor spacing (IPC-2221B), resistor colour codes, LED resistors,
 * dividers, RC and LC timing, and unit conversions. Every result shows its method, its assumptions
 * and any warning about the inputs (core/pcb/calc.ts does the arithmetic).
 */
import { useMemo, useState, type ReactNode } from 'react';
import { pcbCalc as C } from '@tariro-studio/core';
import './calc.css';

type Sheet = 'track' | 'via' | 'impedance' | 'spacing' | 'resistor' | 'led' | 'divider' | 'timing' | 'units';
const SHEETS: Array<[Sheet, string]> = [
  ['track', 'Track width and current'],
  ['via', 'Vias'],
  ['impedance', 'Impedance'],
  ['spacing', 'Conductor spacing'],
  ['resistor', 'Resistor colour code'],
  ['led', 'LED resistor'],
  ['divider', 'Voltage divider'],
  ['timing', 'RC and LC'],
  ['units', 'Units'],
];

const f = (v: number, d = 3) => (Number.isFinite(v) ? Number(v.toPrecision(d)).toString() : '—');

function Num({ label, value, onChange, unit, step = 0.01, testid }: { label: string; value: number; onChange(v: number): void; unit?: string; step?: number; testid?: string }) {
  return (
    <label className="sch-field calc-num">
      <span>
        {label}
        {unit ? ` (${unit})` : ''}
      </span>
      <input type="number" step={step} value={Number.isFinite(value) ? value : ''} onChange={(e) => onChange(Number(e.target.value))} data-testid={testid} />
    </label>
  );
}
function Pick<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: Array<[NoInfer<T>, string]>; onChange(v: NoInfer<T>): void }) {
  return (
    <label className="sch-field calc-num">
      <span>{label}</span>
      <select value={String(value)} onChange={(e) => onChange((typeof value === 'number' ? Number(e.target.value) : e.target.value) as T)}>
        {options.map(([v, l]) => (
          <option key={String(v)} value={String(v)}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
}
function Result({ rows, r }: { rows: Array<[string, string]>; r?: { method: string; assumptions: string[]; warnings: string[] } }) {
  return (
    <div className="calc-result" data-testid="calc-result">
      <dl>
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {r && (
        <>
          {r.warnings.map((w) => (
            <p key={w} className="calc-warn">
              {w}
            </p>
          ))}
          <p className="calc-method">
            <strong>Method.</strong> {r.method}
          </p>
          <ul className="calc-assume">
            {r.assumptions.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
/** A sheet's result, or the reason it cannot be worked out (the calculators throw on impossible inputs). */
function Guard({ children }: { children: () => ReactNode }) {
  let node: ReactNode = null;
  let problem: string | null = null;
  try {
    node = children();
  } catch (err) {
    problem = (err as Error).message;
  }
  return problem ? <p className="calc-warn">{problem}</p> : node;
}

const COPPER: Array<[number, string]> = [
  [0.0175, '½ oz (18 µm)'],
  [0.035, '1 oz (35 µm)'],
  [0.07, '2 oz (70 µm)'],
  [0.105, '3 oz (105 µm)'],
];

export default function Calculators() {
  const [sheet, setSheet] = useState<Sheet>('track');
  return (
    <div className="calc" data-testid="pcb-calculators">
      <nav className="calc-nav" aria-label="Calculators">
        {SHEETS.map(([id, label]) => (
          <button key={id} type="button" className={sheet === id ? 'on' : ''} onClick={() => setSheet(id)} data-testid={`calc-${id}`}>
            {label}
          </button>
        ))}
        <p className="calc-note">Planning values from published formulas, each with its method and assumptions. Confirm high-current and controlled-impedance values with your board maker.</p>
      </nav>
      <section className="calc-sheet">
        {sheet === 'track' && <TrackSheet />}
        {sheet === 'via' && <ViaSheet />}
        {sheet === 'impedance' && <ImpedanceSheet />}
        {sheet === 'spacing' && <SpacingSheet />}
        {sheet === 'resistor' && <ResistorSheet />}
        {sheet === 'led' && <LedSheet />}
        {sheet === 'divider' && <DividerSheet />}
        {sheet === 'timing' && <TimingSheet />}
        {sheet === 'units' && <UnitsSheet />}
      </section>
    </div>
  );
}

function TrackSheet() {
  const [current, setCurrent] = useState(1);
  const [rise, setRise] = useState(10);
  const [cu, setCu] = useState(0.035);
  const [layer, setLayer] = useState<'external' | 'internal'>('external');
  const [length, setLength] = useState(50);
  const [ambient, setAmbient] = useState(25);
  const [width, setWidth] = useState(0.5);
  return (
    <>
      <h3>Track width for a current</h3>
      <div className="calc-grid">
        <Num label="Current" unit="A" value={current} onChange={setCurrent} step={0.1} testid="calc-current" />
        <Num label="Temperature rise" unit="°C" value={rise} onChange={setRise} step={1} />
        <Pick label="Copper" value={cu} options={COPPER} onChange={setCu} />
        <Pick label="Layer" value={layer} options={[['external', 'Outer layer'], ['internal', 'Inner layer']]} onChange={setLayer} />
        <Num label="Track length" unit="mm" value={length} onChange={setLength} step={1} />
        <Num label="Room temperature" unit="°C" value={ambient} onChange={setAmbient} step={1} />
      </div>
      <Guard>
        {() => {
          const r = C.trackWidth({ current, riseC: rise, copperMm: cu, layer, lengthMm: length, ambientC: ambient });
          return <Result r={r} rows={[['Width', `${f(r.value.widthMm)} mm (${f(r.value.widthMm / C.MM_PER_MIL)} mil)`], ['Resistance', `${C.siFormat(r.value.resistanceOhm ?? NaN)}Ω at ${ambient + rise} °C`], ['Voltage drop', `${C.siFormat(r.value.dropV ?? NaN)}V`], ['Power lost', `${C.siFormat(r.value.lossW ?? NaN)}W`]]} />;
        }}
      </Guard>
      <h3>What a track can carry</h3>
      <div className="calc-grid">
        <Num label="Track width" unit="mm" value={width} onChange={setWidth} />
      </div>
      <Guard>
        {() => {
          const r = C.trackCurrent({ widthMm: width, riseC: rise, copperMm: cu, layer });
          const t = C.trackRise({ current, widthMm: width, copperMm: cu, layer });
          return <Result r={r} rows={[[`Current for ${rise} °C rise`, `${f(r.value)} A`], [`Rise at ${current} A`, `${f(t.value)} °C`]]} />;
        }}
      </Guard>
    </>
  );
}

function ViaSheet() {
  const [drill, setDrill] = useState(0.3);
  const [plating, setPlating] = useState(0.025);
  const [board, setBoard] = useState(1.6);
  const [rise, setRise] = useState(10);
  return (
    <>
      <h3>Via current and resistance</h3>
      <div className="calc-grid">
        <Num label="Drill" unit="mm" value={drill} onChange={setDrill} />
        <Num label="Plating" unit="mm" value={plating} onChange={setPlating} step={0.005} />
        <Num label="Board thickness" unit="mm" value={board} onChange={setBoard} step={0.1} />
        <Num label="Temperature rise" unit="°C" value={rise} onChange={setRise} step={1} />
      </div>
      <Guard>
        {() => {
          const r = C.viaCapacity({ drillMm: drill, platingMm: plating, boardMm: board, riseC: rise });
          return <Result r={r} rows={[['Current', `${f(r.value.current)} A`], ['Resistance', `${C.siFormat(r.value.resistanceOhm)}Ω`], ['Barrel copper', `${f(r.value.areaMm2)} mm²`]]} />;
        }}
      </Guard>
    </>
  );
}

function ImpedanceSheet() {
  const [kind, setKind] = useState<'microstrip' | 'stripline'>('microstrip');
  const [w, setW] = useState(0.3);
  const [h, setH] = useState(0.2);
  const [t, setT] = useState(0.035);
  const [er, setEr] = useState(4.3);
  const [gap, setGap] = useState(0.15);
  const [target, setTarget] = useState(50);
  const [diffTarget, setDiffTarget] = useState(90);
  const z0 = (ww: number, hh = h) => (kind === 'microstrip' ? C.microstrip({ widthMm: ww, heightMm: hh, thicknessMm: t, er }).value.z0 : C.stripline({ widthMm: ww, planeGapMm: hh, thicknessMm: t, er }).value.z0);
  const solvedW = useMemo(() => C.solveFor((x) => -(kind === 'microstrip' ? C.microstrip({ widthMm: x, heightMm: h, thicknessMm: t, er }).value.z0 : C.stripline({ widthMm: x, planeGapMm: h, thicknessMm: t, er }).value.z0), -target, 0.01, 20 * h), [kind, h, t, er, target]);
  const solvedH = useMemo(() => C.solveFor((x) => (kind === 'microstrip' ? C.microstrip({ widthMm: w, heightMm: x, thicknessMm: t, er }).value.z0 : C.stripline({ widthMm: w, planeGapMm: x, thicknessMm: t, er }).value.z0), target, Math.max(0.02, t * 2), 10), [kind, w, t, er, target]);
  const solvedGap = useMemo(() => C.solveFor((x) => C.differential({ kind, widthMm: w, gapMm: x, heightMm: h, thicknessMm: t, er }).value.zdiff, diffTarget, 0.02, 10), [kind, w, h, t, er, diffTarget]);
  return (
    <>
      <h3>Single-ended and differential impedance</h3>
      <div className="calc-grid">
        <Pick label="Kind" value={kind} options={[['microstrip', 'Microstrip (outer layer over a plane)'], ['stripline', 'Stripline (between two planes)']]} onChange={setKind} />
        <Num label="Track width" unit="mm" value={w} onChange={setW} testid="calc-z-width" />
        <Num label={kind === 'microstrip' ? 'Height above the plane' : 'Plane to plane'} unit="mm" value={h} onChange={setH} />
        <Num label="Copper thickness" unit="mm" value={t} onChange={setT} step={0.005} />
        <Num label="Dielectric constant εr" value={er} onChange={setEr} step={0.1} />
        <Num label="Pair gap" unit="mm" value={gap} onChange={setGap} />
      </div>
      <Guard>
        {() => {
          const r = kind === 'microstrip' ? C.microstrip({ widthMm: w, heightMm: h, thicknessMm: t, er }) : C.stripline({ widthMm: w, planeGapMm: h, thicknessMm: t, er });
          const d = C.differential({ kind, widthMm: w, gapMm: gap, heightMm: h, thicknessMm: t, er });
          return (
            <>
              <Result r={r} rows={[['Z₀', `${f(r.value.z0)} Ω`], ['IPC-2141A estimate', `${f(r.value.ipc2141)} Ω`], ...('eeff' in r.value ? ([['Effective εr', f((r.value as { eeff: number }).eeff)]] as Array<[string, string]>) : []), ['Delay', `${f(r.value.delayPsPerMm)} ps/mm`]]} />
              <Result r={d} rows={[['Differential impedance', `${f(d.value.zdiff)} Ω`]]} />
            </>
          );
        }}
      </Guard>
      <h3>Solve for a target</h3>
      <div className="calc-grid">
        <Num label="Target Z₀" unit="Ω" value={target} onChange={setTarget} step={1} />
        <Num label="Target Zdiff" unit="Ω" value={diffTarget} onChange={setDiffTarget} step={1} />
      </div>
      <Result
        rows={[
          [`Width for ${target} Ω`, solvedW ? `${f(solvedW)} mm (check: ${f(z0(solvedW))} Ω)` : 'out of range'],
          [`${kind === 'microstrip' ? 'Height' : 'Plane gap'} for ${target} Ω with ${w} mm`, solvedH ? `${f(solvedH)} mm` : 'out of range'],
          [`Pair gap for ${diffTarget} Ω`, solvedGap ? `${f(solvedGap)} mm` : 'out of range'],
        ]}
      />
    </>
  );
}

function SpacingSheet() {
  const [v, setV] = useState(48);
  const [c, setC] = useState<C.SpacingCase>('B2');
  const r = C.conductorSpacing(v, c);
  return (
    <>
      <h3>Smallest spacing between conductors</h3>
      <div className="calc-grid">
        <Num label="Voltage between them (DC or AC peak)" unit="V" value={v} onChange={setV} step={1} />
        <Pick label="Where" value={c} options={Object.entries(C.SPACING_CASES) as Array<[C.SpacingCase, string]>} onChange={setC} />
      </div>
      <Result r={r} rows={[['Spacing', `${f(r.value)} mm`]]} />
    </>
  );
}

const BAND_CSS: Record<string, string> = { black: '#111', brown: '#7b4a1f', red: '#d22', orange: '#f80', yellow: '#fd0', green: '#2a3', blue: '#24d', violet: '#83c', grey: '#888', white: '#f4f4f4', gold: '#c9a227', silver: '#c0c0c0', none: 'transparent' };
function ResistorSheet() {
  const [count, setCount] = useState<4 | 5 | 6>(4);
  const [bands, setBands] = useState<C.BandColour[]>(['yellow', 'violet', 'red', 'gold', 'brown', 'red']);
  const [value, setValue] = useState('4k7');
  const digitCols = [...C.COLOURS] as C.BandColour[];
  const options = (i: number): C.BandColour[] => {
    const dc = count === 4 ? 2 : 3;
    if (i < dc) return digitCols;
    if (i === dc) return [...digitCols, 'gold', 'silver'];
    if (i === dc + 1) return ['brown', 'red', 'green', 'blue', 'violet', 'grey', 'gold', 'silver'];
    return ['black', 'brown', 'red', 'orange', 'yellow', 'green', 'blue', 'violet', 'grey'];
  };
  const used = bands.slice(0, count);
  return (
    <>
      <h3>Colour bands to value</h3>
      <div className="calc-grid">
        <Pick label="Bands" value={count} options={[[4, '4 bands'], [5, '5 bands'], [6, '6 bands']]} onChange={(n) => setCount(n as 4 | 5 | 6)} />
        {used.map((b, i) => (
          <Pick key={i} label={`Band ${i + 1}`} value={options(i).includes(b) ? b : options(i)[0]!} options={options(i).map((c) => [c, c])} onChange={(c) => setBands((x) => x.map((y, j) => (j === i ? c : y)))} />
        ))}
      </div>
      <svg className="calc-resistor" viewBox="0 0 220 50" aria-hidden="true">
        <line x1="0" y1="25" x2="220" y2="25" stroke="#999" strokeWidth="4" />
        <rect x="40" y="8" width="140" height="34" rx="14" fill="#e8d3a6" />
        {used.map((b, i) => (
          <rect key={i} x={58 + i * (count === 4 ? 26 : 19) + (i === used.length - 1 ? 12 : 0)} y="8" width="10" height="34" fill={BAND_CSS[b]} />
        ))}
      </svg>
      <Guard>
        {() => {
          const r = C.decodeBands(used.map((b, i) => (options(i).includes(b) ? b : options(i)[0]!)));
          return <Result rows={[['Value', `${C.siFormat(r.ohms)}Ω`], ['Tolerance', `±${r.tolerance}%`], ...(r.tempco ? ([['Temperature coefficient', `${r.tempco} ppm/K`]] as Array<[string, string]>) : [])]} />;
        }}
      </Guard>
      <h3>Value to colour bands</h3>
      <div className="calc-grid">
        <label className="sch-field calc-num">
          <span>Value (4k7, 220, 1M)</span>
          <input value={value} onChange={(e) => setValue(e.target.value)} data-testid="calc-res-value" />
        </label>
      </div>
      <Guard>
        {() => {
          const ohms = C.siParse(value);
          if (!(ohms > 0)) throw new Error('Type a value such as 4k7, 220 or 1M.');
          return (
            <Result
              rows={[
                ['4 bands', C.encodeBands(ohms, 2).join(', ')],
                ['5 bands', C.encodeBands(ohms, 3).join(', ')],
                ['Nearest E12 / E24 / E96', `${C.siFormat(C.standardValue(ohms, 'E12'))}Ω / ${C.siFormat(C.standardValue(ohms, 'E24'))}Ω / ${C.siFormat(C.standardValue(ohms, 'E96'))}Ω`],
              ]}
            />
          );
        }}
      </Guard>
    </>
  );
}

function LedSheet() {
  const [vs, setVs] = useState(5);
  const [vf, setVf] = useState(2);
  const [ma, setMa] = useState(10);
  const [n, setN] = useState(1);
  return (
    <>
      <h3>Series resistor for LEDs</h3>
      <div className="calc-grid">
        <Num label="Supply" unit="V" value={vs} onChange={setVs} step={0.1} />
        <Num label="LED forward voltage" unit="V" value={vf} onChange={setVf} step={0.1} />
        <Num label="Current" unit="mA" value={ma} onChange={setMa} step={1} />
        <Num label="LEDs in series" value={n} onChange={(x) => setN(Math.max(1, Math.round(x)))} step={1} />
      </div>
      <Guard>
        {() => {
          const r = C.ledResistor({ supplyV: vs, forwardV: vf, currentA: ma / 1000, count: n });
          return <Result r={r} rows={[['Exact', `${f(r.value.exactOhm)} Ω`], ['Standard value (E24, next up)', `${C.siFormat(r.value.chosenOhm)}Ω`], ['Current with it', `${f(r.value.currentA * 1000)} mA`], ['Resistor dissipates', `${f(r.value.resistorW * 1000)} mW: use ${r.value.ratingW} W or more`]]} />;
        }}
      </Guard>
    </>
  );
}

function DividerSheet() {
  const [vin, setVin] = useState(5);
  const [r1, setR1] = useState(10_000);
  const [r2, setR2] = useState(20_000);
  const [load, setLoad] = useState(0);
  const [want, setWant] = useState(3.3);
  return (
    <>
      <h3>Voltage divider</h3>
      <div className="calc-grid">
        <Num label="Input" unit="V" value={vin} onChange={setVin} step={0.1} />
        <Num label="R1 (top)" unit="Ω" value={r1} onChange={setR1} step={100} />
        <Num label="R2 (bottom)" unit="Ω" value={r2} onChange={setR2} step={100} />
        <Num label="Load (0 = none)" unit="Ω" value={load} onChange={setLoad} step={100} />
      </div>
      <Guard>
        {() => {
          const r = C.divider({ vin, r1, r2, ...(load > 0 ? { loadOhm: load } : {}) });
          return <Result r={r} rows={[['Output', `${f(r.value.vout, 4)} V`], ['Current through R1', `${C.siFormat(r.value.currentA)}A`], ['Output resistance', `${C.siFormat(r.value.outputOhm)}Ω`]]} />;
        }}
      </Guard>
      <div className="calc-grid">
        <Num label="Wanted output" unit="V" value={want} onChange={setWant} step={0.1} />
      </div>
      <Guard>
        {() => {
          const s = C.dividerR2({ vin, vout: want, r1 });
          return <Result rows={[['R2 exact', `${f(s.exact, 4)} Ω`], ['R2 standard (E24)', `${C.siFormat(s.chosen)}Ω giving ${f(s.vout, 4)} V`]]} />;
        }}
      </Guard>
    </>
  );
}

function TimingSheet() {
  const [r, setR] = useState('10k');
  const [c, setC] = useState('100n');
  const [l, setL] = useState('10u');
  return (
    <>
      <h3>RC and LC</h3>
      <div className="calc-grid">
        {(
          [
            ['Resistance (Ω)', r, setR],
            ['Capacitance (F)', c, setC],
            ['Inductance (H)', l, setL],
          ] as Array<[string, string, (v: string) => void]>
        ).map(([label, v, set]) => (
          <label key={label} className="sch-field calc-num">
            <span>{label}</span>
            <input value={v} onChange={(e) => set(e.target.value)} />
          </label>
        ))}
      </div>
      <Guard>
        {() => {
          const R = C.siParse(r);
          const Cc = C.siParse(c);
          const Lh = C.siParse(l);
          if (!(R > 0 && Cc > 0)) throw new Error('Type values such as 10k and 100n.');
          const t = C.rc({ r: R, c: Cc });
          return <Result rows={[['Time constant τ = RC', `${C.siFormat(t.tau)}s`], ['Cut-off 1/(2πRC)', `${C.siFormat(t.cutoffHz)}Hz`], ['To 90% / 99%', `${C.siFormat(t.t90)}s / ${C.siFormat(t.t99)}s`], ...(Lh > 0 ? ([['LC resonance 1/(2π√LC)', `${C.siFormat(C.lcResonance({ l: Lh, c: Cc }))}Hz`]] as Array<[string, string]>) : [])]} />;
        }}
      </Guard>
    </>
  );
}

function UnitsSheet() {
  const [mm, setMm] = useState(0.254);
  const [oz, setOz] = useState(1);
  const [awg, setAwg] = useState(24);
  const [dbm, setDbm] = useState(0);
  const [c, setC] = useState(25);
  return (
    <>
      <h3>Units</h3>
      <div className="calc-grid">
        <Num label="Millimetres" value={mm} onChange={setMm} step={0.01} />
        <Num label="Copper weight" unit="oz" value={oz} onChange={setOz} step={0.5} />
        <Num label="Wire gauge" unit="AWG" value={awg} onChange={setAwg} step={1} />
        <Num label="Power" unit="dBm" value={dbm} onChange={setDbm} step={1} />
        <Num label="Temperature" unit="°C" value={c} onChange={setC} step={1} />
      </div>
      <Result
        rows={[
          [`${mm} mm`, `${f(C.units.mmToMil(mm), 4)} mil = ${f(mm / 25.4, 4)} in`],
          [`${oz} oz copper`, `${f(C.units.ozToMm(oz) * 1000, 3)} µm`],
          [`AWG ${awg}`, `${f(C.units.awgToMm(awg), 3)} mm across, ${f((Math.PI / 4) * C.units.awgToMm(awg) ** 2, 3)} mm²`],
          [`${dbm} dBm`, `${C.siFormat(C.units.dbmToW(dbm))}W`],
          [`${c} °C`, `${f(C.units.cToF(c), 4)} °F`],
        ]}
      />
    </>
  );
}
