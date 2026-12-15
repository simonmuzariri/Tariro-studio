/**
 * The bench instruments' front panels, worked as the real ones are:
 * - the bench supply: its mains plug, its power button, and four knobs (volts coarse and fine, current
 *   limit coarse and fine). Its screen shows only what it is set to and what it gives.
 * - the multimeter: its rotary dial (OFF, V~, V⎓, mV, Ω, continuity, diode, A~, A⎓) and its reading.
 * A knob turns by dragging it up or down, with the mouse wheel, or with the arrow keys.
 */
import { useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { METER_DIALS, supplySettings, type InstrumentSettings, type MeterDial, type PartState } from '@tariro-studio/core';
import { meterText } from './instrumentModels';

interface Props {
  model: 'bench-supply' | 'meter';
  settings: InstrumentSettings | undefined;
  reading: PartState | undefined;
  onChange(next: InstrumentSettings): void;
}

export function InstrumentControls({ model, settings, reading, onChange }: Props) {
  return model === 'bench-supply' ? <Supply settings={settings} reading={reading} onChange={onChange} /> : <Meter settings={settings} reading={reading} onChange={onChange} />;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

function Supply({ settings, reading, onChange }: Omit<Props, 'model'>) {
  const set = supplySettings(settings);
  const on = set.plugged && set.on;
  const patch = (p: Partial<typeof set>) => onChange({ ...settings, ...set, ...p });
  const volts = (v: number) => patch({ volts: Math.round(clamp(v, 0, 30) * 100) / 100 });
  const amps = (a: number) => patch({ amps: Math.round(clamp(a, 0, 5) * 1000) / 1000 });
  const outV = on ? (reading?.volts ?? set.volts) : 0;
  const outA = on ? Math.max((reading?.milliamps ?? 0) / 1000, 0) : 0;
  return (
    <div className="inst inst-psu" data-testid="bench-psu">
      <div className="inst-row">
        <button type="button" className={`btn small${set.plugged ? ' primary' : ''}`} aria-pressed={set.plugged} onClick={() => patch({ plugged: !set.plugged })} data-testid="bench-psu-plug" data-tip={set.plugged ? 'Pull the mains plug out' : 'Plug its mains lead into the wall socket'}>
          {set.plugged ? 'Plugged in' : 'Plug into mains'}
        </button>
        <button type="button" className={`inst-power${set.on ? ' on' : ''}`} aria-pressed={set.on} onClick={() => patch({ on: !set.on })} data-testid="bench-psu-power" data-tip={set.on ? 'Switch it off' : 'Switch it on'}>
          <span aria-hidden="true">⏻</span> Power
        </button>
      </div>
      {set.on && !set.plugged && <p className="bench-muted">It is switched on but not plugged in: nothing happens until it has mains power.</p>}
      <div className={`inst-screen psu${on ? '' : ' dark'}`} aria-live="polite" data-testid="bench-psu-screen">
        {on && (
          <>
            <span className="v">{outV.toFixed(2)} V</span>
            <span className="a">{outA.toFixed(3)} A</span>
            <span className={`mode${reading?.cc ? ' cc' : ''}`}>{reading?.cc ? 'CC' : 'CV'}</span>
          </>
        )}
      </div>
      <div className="inst-knobs">
        <Knob label="Volts" sub="coarse" value={set.volts} step={1} min={0} max={30} onValue={volts} testId="bench-psu-v-coarse" />
        <Knob label="Volts" sub="fine" value={set.volts} step={0.01} min={0} max={30} onValue={volts} testId="bench-psu-v-fine" />
        <Knob label="Current" sub="coarse" value={set.amps} step={0.1} min={0} max={5} onValue={amps} testId="bench-psu-i-coarse" />
        <Knob label="Current" sub="fine" value={set.amps} step={0.001} min={0} max={5} onValue={amps} testId="bench-psu-i-fine" />
      </div>
      <p className="inst-set">
        Set to <b>{set.volts.toFixed(2)} V</b>, current limit <b>{set.amps.toFixed(3)} A</b>. Wire its red + and black − posts to the circuit.
      </p>
    </div>
  );
}

/**
 * A knob: drag up or down (or the mouse wheel, or the arrow keys) to turn it by `step`s. Its mark turns
 * with the value, as a 10-turn pot's knob does (one turn every ten steps).
 */
function Knob({ label, sub, value, step, min, max, onValue, testId }: { label: string; sub: string; value: number; step: number; min: number; max: number; onValue(v: number): void; testId: string }) {
  const drag = useRef<{ y: number; from: number } | null>(null);
  // Quick wheel ticks or key presses each count, before the new value comes back.
  const latest = useRef(value);
  useLayoutEffect(() => {
    latest.current = value;
  }, [value]);
  const turnBy = (steps: number) => {
    latest.current = clamp(Math.round((latest.current + steps * step) / step) * step, min, max);
    onValue(latest.current);
  };
  const angle = ((value / step) % 10) * 32 - 150;
  return (
    <div className="knob">
      <div
        className="knob-cap"
        role="slider"
        tabIndex={0}
        aria-label={`${label} (${sub})`}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        data-testid={testId}
        onPointerDown={(e: ReactPointerEvent<HTMLDivElement>) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { y: e.clientY, from: value };
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          // 8 px a step.
          const steps = Math.round((drag.current.y - e.clientY) / 8);
          onValue(clamp(drag.current.from + steps * step, min, max));
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onWheel={(e) => turnBy(e.deltaY < 0 ? 1 : -1)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp' || e.key === 'ArrowRight') turnBy(1);
          else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') turnBy(-1);
          else return;
          e.preventDefault();
        }}
      >
        <span className="knob-mark" style={{ transform: `rotate(${angle}deg)` }} />
      </div>
      <span className="knob-label">
        {label}
        <small>{sub}</small>
      </span>
    </div>
  );
}

const DIAL_LABELS: Record<MeterDial, [string, string]> = {
  off: ['OFF', 'Off'],
  acv: ['V~', 'AC volts'],
  dcv: ['V⎓', 'DC volts'],
  mv: ['mV', 'Millivolts'],
  ohm: ['Ω', 'Resistance'],
  cont: ['·)))', 'Continuity (beeps when joined)'],
  diode: ['→|', 'Diode test'],
  aca: ['A~', 'AC current'],
  dca: ['A⎓', 'DC current'],
};
/** The positions round the dial, degrees clockwise from the top (as on the meter). */
const DIAL_AT: Record<MeterDial, number> = { off: -120, acv: -90, dcv: -60, mv: -30, ohm: 0, cont: 30, diode: 60, aca: 90, dca: 120 };

function Meter({ settings, reading, onChange }: Omit<Props, 'model'>) {
  const dial = settings?.dial ?? 'off';
  const turnTo = (d: MeterDial) => onChange({ ...settings, dial: d });
  const step = (by: number) => turnTo(METER_DIALS[clamp(METER_DIALS.indexOf(dial) + by, 0, METER_DIALS.length - 1)]!);
  const [main, unit, mode] = meterText(dial, { volts: reading?.volts, milliamps: reading?.milliamps, ohms: reading?.ohms });
  const amps = dial === 'aca' || dial === 'dca';
  return (
    <div className="inst inst-meter" data-testid="bench-meter">
      <div className={`inst-screen lcd${dial === 'off' ? ' dark' : ''}`} aria-live="polite" data-testid="bench-meter-screen">
        {dial !== 'off' && (
          <>
            <span className="lcd-mode">{mode}</span>
            <span className="lcd-main">{main}</span>
            <span className="lcd-unit">{unit}</span>
          </>
        )}
      </div>
      <div
        className="meter-dial"
        role="radiogroup"
        aria-label="Multimeter dial"
        tabIndex={0}
        onWheel={(e) => step(e.deltaY < 0 ? -1 : 1)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight' || e.key === 'ArrowDown') step(1);
          else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') step(-1);
          else return;
          e.preventDefault();
        }}
      >
        <span className="meter-knob" style={{ transform: `rotate(${DIAL_AT[dial]}deg)` }} aria-hidden="true">
          <span />
        </span>
        {METER_DIALS.map((d) => {
          const a = (DIAL_AT[d] * Math.PI) / 180;
          return (
            <button
              key={d}
              type="button"
              role="radio"
              aria-checked={d === dial}
              aria-label={DIAL_LABELS[d][1]}
              data-tip={DIAL_LABELS[d][1]}
              className={`meter-pos${d === dial ? ' on' : ''}${d === 'aca' || d === 'dca' ? ' amps' : ''}`}
              style={{ left: `${50 + Math.sin(a) * 41}%`, top: `${54 - Math.cos(a) * 41}%` }}
              onClick={() => turnTo(d)}
              data-testid={`bench-meter-${d}`}
            >
              {DIAL_LABELS[d][0]}
            </button>
          );
        })}
      </div>
      <p className="inst-set">
        {dial === 'off'
          ? 'Turn the dial to choose what to measure.'
          : amps
            ? 'Current: the red lead goes in the A jack, black in COM, and the meter goes in the circuit’s path (in series), never across a supply.'
            : dial === 'ohm' || dial === 'cont' || dial === 'diode'
              ? 'Red lead in V/Ω, black in COM. Measure with the circuit’s power off.'
              : 'Red lead in V/Ω, black in COM, across the part you measure.'}
      </p>
    </div>
  );
}
