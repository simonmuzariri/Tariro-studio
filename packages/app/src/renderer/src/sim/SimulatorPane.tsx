import { Box, CircleAlert, CircleCheck, Info, Play, RotateCcw, Square, TriangleAlert, Volume2, VolumeX, Zap } from '../ui/icons';
import { guideHtml, pinLabel, type BoardDefinition, type Part, type PartState, type WiringGuide } from '@tariro-studio/core';
import { useState } from 'react';
import type { Simulation } from './useSimulation';
import { PaneTabs, type RightView } from '../ui/PaneTabs';
import { Schematic } from './Schematic';
import { ArmView } from './ArmView';

interface Props {
  simulation: Simulation;
  board: BoardDefinition;
  view: RightView;
  onView(view: RightView): void;
  codeLabel: string;
  /** Set when live mode is using the board highlight: the reason Run is disabled. */
  blocked?: string | undefined;
  /** Open the 3D workbench. */
  onOpenBench(): void;
  /** Live mode is running a real board, and this circuit mirrors it (9e). */
  mirroring?: boolean;
  /** How to build the workbench circuit for real (7i). */
  guide?: WiringGuide | undefined;
  projectName?: string;
}

const LED_COLOURS: Record<string, string> = { red: '#ff3b30', yellow: '#ffcc00', green: '#34c759', blue: '#3b9eff', white: '#f5f7ff' };
const fmt = (n: number, digits = 1) => (Math.abs(n) < 0.05 ? '0' : n.toFixed(digits));

/**
 * Simulator view: every part of the circuit with live readings and controls, pin and supply
 * meters, problems, and (for a circuit worked out from the blocks) how to wire it for real.
 */
export function SimulatorPane({ simulation: s, board, view, onView, codeLabel, blocked, onOpenBench, mirroring = false, guide, projectName = 'Project' }: Props) {
  const [guideNote, setGuideNote] = useState<string | null>(null);
  const { sim, state } = s;
  const visible = sim.circuit.parts.filter((p) => p.kind !== 'resistor' || s.source === 'bench');
  const pins = Object.entries(state.pins);
  const firstError = s.problems.find((p) => p.severity === 'error' && !p.check);

  return (
    <section className="code-pane sim-pane" aria-label="Simulator" hidden={view !== 'sim'} data-testid="simulator">
      <header className="pane-header">
        <PaneTabs view={view} onView={onView} codeLabel={codeLabel} place="sim" />
        <span className="pane-hint">
          {s.running ? (
            <button type="button" className="btn small primary" onClick={s.stop} data-testid="sim-stop">
              <Square className="icon sm" fill="currentColor" />
              Stop
            </button>
          ) : (
            <>
              <button type="button" className="btn small ghost icon-only" onClick={() => sim.reset()} aria-label="Reset the circuit" data-tip="Reset: every pin back to unused" data-testid="sim-reset">
                <RotateCcw className="icon sm" />
              </button>
              <button type="button" className="btn small primary" onClick={() => void s.start()} disabled={!s.canRun} data-tip={blocked ?? firstError?.message ?? 'Run the blocks on the virtual circuit'} data-testid="sim-run">
                <Play className="icon sm" fill="currentColor" />
                Run
              </button>
            </>
          )}
        </span>
      </header>
      <div className="sim-body">
        <p className={`sim-status ${s.running || mirroring ? 'running' : s.outcome && !s.outcome.ok ? 'bad' : ''}`} role="status" data-testid="sim-status">
          {s.running ? <Zap className="icon sm" aria-hidden="true" /> : s.outcome && !s.outcome.ok ? <CircleAlert className="icon sm" aria-hidden="true" /> : <Info className="icon sm" aria-hidden="true" />}
          <span>
            {mirroring
              ? 'Live mode: this circuit shows what the real board is doing. Every pin the program sets on the board is set here too.'
              : s.running
              ? 'Running. Press buttons and move sliders to see the program react.'
              : s.outcome
                ? s.outcome.message
                : s.source === 'bench'
                  ? 'Simulating the circuit you built on the workbench.'
                  : 'These parts are worked out from your blocks and solved as an electrical circuit. Build your own on the workbench.'}
          </span>
        </p>
        <p className="sim-source" data-testid="sim-source">
          <span>Circuit: {s.source === 'bench' ? 'built on the workbench' : 'worked out from the blocks'}</span>
          <button type="button" className="btn small" onClick={onOpenBench} data-testid="sim-open-bench">
            <Box className="icon sm" aria-hidden="true" />
            {s.source === 'bench' ? 'Open workbench' : 'Build it on the workbench'}
          </button>
        </p>

        {s.source === 'blocks' && sim.circuit.parts.some((p) => p.kind === 'pca9685' || p.kind === 'servo') && (
          <p className="sim-ideal" data-testid="sim-ideal">
            <Info className="icon sm" aria-hidden="true" />
            <span>
              {sim.circuit.parts.some((p) => p.kind === 'pca9685')
                ? 'This takes everything as wired correctly: the PCA9685 to SDA, SCL, 5V and GND, a battery pack on its V+, and each servo on its channel.'
                : 'This takes each servo as wired correctly: brown to GND, red to 5V, orange to its pin.'}{' '}
              Build it on the workbench to wire it yourself, and to see what happens when a wire is missing.
            </span>
          </p>
        )}
        <ArmView parts={sim.circuit.parts} state={state.parts} />
        {sim.circuit.parts.length > 0 && (
          <details className="sim-diagram" open data-testid="sim-diagram">
            <summary>Circuit diagram</summary>
            <Schematic parts={sim.circuit.parts} state={state.parts} board={board} onInput={(id, v) => sim.setInput(id, v)} />
          </details>
        )}

        {[...s.problems.map((p) => ({ message: p.message, severity: p.severity })), ...state.problems.map((m) => ({ message: m, severity: 'warning' as const }))].map((p) => (
          <p key={p.message} className={`sim-problem ${p.severity}`} data-testid="sim-problem">
            <TriangleAlert className="icon sm" aria-hidden="true" />
            <span>{p.message}</span>
          </p>
        ))}

        {visible.length === 0 ? (
          <p className="empty">
            <Info className="icon" style={{ color: 'var(--muted)' }} aria-hidden="true" />
            Add a block that uses a part, for example “turn LED on pin 13 on” from Basic Components, or build a circuit on the workbench.
          </p>
        ) : (
          <ul className="sim-parts">
            {visible.map((part) => (
              <PartCard key={part.id} part={part} state={state.parts[part.id]} onInput={(v) => sim.setInput(part.id, v)} />
            ))}
          </ul>
        )}

        <div className="sim-meters">
          <div className="sim-meter" data-testid="sim-supply">
            <span>5 V supply</span>
            <b>{fmt(state.supplyMilliamps)} mA</b>
          </div>
          {pins.map(([node, pin]) => (
            <div key={node} className="sim-meter" data-testid={`sim-pin-${pinLabel(board, node)}`}>
              <span>
                Pin {pinLabel(board, node)} · {pin.mode === 'pwm' ? 'PWM' : pin.mode === 'input_pullup' ? 'input, pull-up' : pin.mode}
              </span>
              <b>
                {fmt(pin.volts, 2)} V{pin.mode === 'output' || pin.mode === 'pwm' ? ` · ${fmt(pin.milliamps)} mA` : ''}
              </b>
            </div>
          ))}
        </div>

        {s.source === 'bench' && guide && (
          <details className="sim-wiring" data-testid="sim-guide">
            <summary>How to build it on a real breadboard</summary>
            <p>
              <b>Before you start</b>
            </p>
            <ul>
              {guide.before.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
            <ol>
              {guide.steps.map((st, i) => (
                <li key={i}>
                  <b>{st.title}.</b> {st.how}
                </li>
              ))}
            </ol>
            <p>
              <b>How the real circuit can differ from the simulator</b>
            </p>
            <ul>
              {guide.differences.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
            <button
              type="button"
              className="btn small"
              onClick={async () => {
                const r = await window.studio.project.exportReport(guideHtml(guide, projectName), `${projectName} wiring guide`);
                if (r) setGuideNote('error' in r ? `The guide could not be saved: ${r.error}` : `Saved: ${r.path}`);
              }}
              data-testid="sim-guide-pdf"
            >
              Save as PDF…
            </button>
            {guideNote && <p data-testid="sim-guide-note">{guideNote}</p>}
          </details>
        )}
        {s.wiring.length > 0 && (
          <details className="sim-wiring" data-testid="sim-wiring">
            <summary>How to wire this on a real breadboard</summary>
            <ol>
              {s.wiring.map((w) => (
                <li key={w.partId}>
                  <b>{w.title}.</b> {w.how}
                </li>
              ))}
            </ol>
            <p>Check the real board against this list before powering it. The simulator and a real circuit can differ; for example it does not model loose wires or a flat battery.</p>
          </details>
        )}
      </div>
    </section>
  );
}

export { LED_COLOURS };

function PartCard({ part, state, onInput }: { part: Part; state: PartState | undefined; onInput(value: number): void }) {
  const level = state?.level ?? 0;
  const input = state?.input ?? 0;
  return (
    <li className={`sim-part kind-${part.kind} ${state?.problem ? 'has-problem' : ''}`} data-testid={`sim-part-${part.id}`} data-level={level.toFixed(2)}>
      <div className="sim-visual" aria-hidden="true">
        {part.kind === 'resistor' && <span className="sim-resistor" />}
        {part.kind === 'led' && <span className="sim-led" style={{ '--led': LED_COLOURS[part.colour], '--glow': level } as React.CSSProperties} />}
        {part.kind === 'buzzer' && (level > 0 ? <Volume2 className="icon sim-on" /> : <VolumeX className="icon" />)}
        {part.kind === 'logic-load' && <span className={`sim-relay ${level > 0 ? 'on' : ''}`}>{level > 0 ? 'ON' : 'OFF'}</span>}
        {(part.kind === 'motor' || part.kind === 'dc-motor') && (
          <span className="sim-wheel" style={{ animationDuration: level === 0 ? '0s' : `${(0.5 / Math.abs(level)).toFixed(2)}s`, animationDirection: level < 0 ? 'reverse' : 'normal' }}>
            <i />
          </span>
        )}
        {(part.kind === 'button' || part.kind === 'switch' || part.kind === 'signal') && <span className={`sim-contact ${input >= 0.5 ? 'closed' : ''}`} />}
        {part.kind === 'potentiometer' && <span className="sim-knob" style={{ transform: `rotate(${-135 + input * 270}deg)` }} />}
        {part.kind === 'rgb-led' && (
          <span className="sim-led" style={{ '--led': `rgb(${(state?.rgb ?? [0, 0, 0]).map((c) => Math.round(80 + c * 175)).join(',')})`, '--glow': level } as React.CSSProperties} data-rgb={(state?.rgb ?? [0, 0, 0]).map((c) => c.toFixed(2)).join(',')} />
        )}
        {part.kind === 'servo' && <span className="sim-servo" style={{ transform: `rotate(${(state?.angle ?? 90) - 90}deg)` }} />}
        {part.kind === 'ldr' && <span className="sim-ldr" style={{ '--light': input } as React.CSSProperties} />}
        {part.kind === 'ir-obstacle' && <span className={`sim-relay ${level > 0 ? 'on' : ''}`}>{level > 0 ? 'SEEN' : 'CLEAR'}</span>}
        {part.kind === 'ultrasonic' && <span className="sim-relay">{Math.round(state?.amount ?? 0)} cm</span>}
        {part.kind === 'speed-sensor' && (
          <span className="sim-wheel" style={{ animationDuration: (state?.amount ?? 0) > 0 ? `${(60 / (state?.amount ?? 1)).toFixed(2)}s` : '0s' }}>
            <i />
          </span>
        )}
        {part.kind === 'battery' && <span className="sim-relay on">{fmt(state?.volts ?? 0, 1)} V</span>}
        {part.kind === 'traffic-light' && (
          <span className="sim-traffic">
            {(['#ff3b2f', '#ffb300', '#2bd463'] as const).map((c, i) => (
              <span key={c} className="sim-led" style={{ '--led': c, '--glow': state?.lights?.[i] ?? 0 } as React.CSSProperties} />
            ))}
          </span>
        )}
        {part.kind === 'soil-moisture' && <span className={`sim-relay ${level > 0 ? 'on' : ''}`}>{level > 0 ? 'WET' : 'DRY'}</span>}
        {part.kind === 'water-pump' && (
          <span className="sim-wheel" style={{ animationDuration: level === 0 ? '0s' : `${(0.5 / Math.abs(level)).toFixed(2)}s` }}>
            <i />
          </span>
        )}
        {part.kind === 'colour-sensor' && <span className="sim-swatch" style={{ background: `rgb(${(state?.rgb ?? [1, 1, 1]).map((c) => Math.round(c * 255)).join(',')})` }} />}
      </div>
      <div className="sim-info">
        <strong>{part.label}</strong>
        <span className="sim-reading">
          {part.kind === 'led' && `${fmt(state?.volts ?? 0, 2)} V · ${fmt(state?.milliamps ?? 0)} mA`}
          {part.kind === 'resistor' && `${fmt(state?.volts ?? 0, 2)} V · ${fmt(state?.milliamps ?? 0)} mA`}
          {part.kind === 'buzzer' && (level > 0 ? `sounding · ${fmt(state?.milliamps ?? 0)} mA` : 'silent')}
          {part.kind === 'logic-load' && `input ${fmt(state?.volts ?? 0, 2)} V`}
          {part.kind === 'motor' && (level === 0 ? 'stopped' : `${level > 0 ? 'forward' : 'backward'} · ${Math.round(Math.abs(level) * 100)} %`)}
          {part.kind === 'dc-motor' && `${level === 0 ? 'stopped' : `${level > 0 ? 'forward' : 'backward'} · ${Math.round(Math.abs(level) * 100)} %`} · ${fmt(Math.abs(state?.milliamps ?? 0))} mA`}
          {part.kind === 'potentiometer' && `${fmt(state?.volts ?? 0, 2)} V at the pin`}
          {(part.kind === 'button' || part.kind === 'switch') && (input >= 0.5 ? 'closed' : 'open')}
          {part.kind === 'signal' && `output ${fmt(state?.volts ?? 0, 2)} V`}
          {part.kind === 'rgb-led' && `red ${Math.round((state?.rgb?.[0] ?? 0) * 100)} % · green ${Math.round((state?.rgb?.[1] ?? 0) * 100)} % · blue ${Math.round((state?.rgb?.[2] ?? 0) * 100)} %`}
          {part.kind === 'servo' && `${Math.round(state?.angle ?? 90)}°`}
          {part.kind === 'ldr' && `light ${Math.round(input * 100)} % · ${fmt(state?.volts ?? 0, 2)} V across`}
          {part.kind === 'ir-obstacle' && ((state?.volts ?? 0) < 3 ? 'no power' : `something ${Math.round(state?.amount ?? 0)} cm away · OUT ${level > 0 ? 'LOW (sees it)' : 'HIGH'}`)}
          {part.kind === 'ultrasonic' && ((state?.volts ?? 0) < 4.5 ? 'needs 5 V' : `something ${Math.round(state?.amount ?? 0)} cm away`)}
          {part.kind === 'speed-sensor' && ((state?.amount ?? 0) > 0 ? `disc at ${Math.round(state?.amount ?? 0)} RPM` : `slot ${level > 0 ? 'blocked · OUT HIGH' : 'open · OUT LOW'}`)}
          {part.kind === 'battery' && `${fmt(state?.volts ?? 0, 2)} V · ${fmt(Math.abs(state?.milliamps ?? 0))} mA`}
          {part.kind === 'traffic-light' && (['red', 'yellow', 'green'].filter((_, i) => (state?.lights?.[i] ?? 0) > 0.05).join(' and ') || 'all off')}
          {part.kind === 'lcd' && (state?.lcd?.displayOn && (state?.volts ?? 0) >= 4 ? <code className="sim-lcd">{state.lcd.lines.join('\n')}</code> : (state?.volts ?? 0) < 4 ? 'needs 5 V' : 'waiting for the program')}
          {part.kind === 'soil-moisture' && ((state?.volts ?? 0) < 3 ? 'no power' : `soil ${Math.round(input * 100)} % wet · DO ${level > 0 ? 'LOW' : 'HIGH'}`)}
          {part.kind === 'water-pump' && (level === 0 ? 'stopped' : `${state?.amount ?? 0} L/h · ${fmt(Math.abs(state?.milliamps ?? 0))} mA`)}
          {part.kind === 'colour-sensor' && ((state?.amount ?? 0) > 0 ? `OUT ${fmt((state?.amount ?? 0) / 1000, 1)} kHz` : 'OUT off')}
        </span>
        {state?.problem && (
          <span className="sim-part-problem">
            <TriangleAlert className="icon sm" aria-hidden="true" /> {part.kind === 'servo' ? 'no power' : part.kind === 'ir-obstacle' || part.kind === 'ultrasonic' || part.kind === 'speed-sensor' ? 'check its wiring' : 'too much current'}
          </span>
        )}
      </div>
      <div className="sim-control">
        {part.kind === 'button' && (
          <button
            type="button"
            className={`btn small ${input >= 0.5 ? 'primary' : ''}`}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              onInput(1);
            }}
            onPointerUp={() => onInput(0)}
            onPointerCancel={() => onInput(0)}
            onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && !e.repeat && onInput(1)}
            onKeyUp={(e) => (e.key === ' ' || e.key === 'Enter') && onInput(0)}
            data-testid={`sim-input-${part.id}`}
          >
            Hold to press
          </button>
        )}
        {(part.kind === 'switch' || part.kind === 'signal') && (
          <label className="check">
            <input type="checkbox" checked={input >= 0.5} onChange={(e) => onInput(e.target.checked ? 1 : 0)} data-testid={`sim-input-${part.id}`} />
            {part.kind === 'switch' ? 'on' : 'detects something'}
          </label>
        )}
        {(part.kind === 'ir-obstacle' || part.kind === 'ultrasonic' || part.kind === 'speed-sensor') && (
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(input * 100)}
            onChange={(e) => onInput(Number(e.target.value) / 100)}
            aria-label={part.kind === 'speed-sensor' ? `Speed of the disc in ${part.label}` : `Distance in front of ${part.label}`}
            data-testid={`sim-input-${part.id}`}
          />
        )}
        {part.kind === 'soil-moisture' && (
          <input type="range" min={0} max={100} value={Math.round(input * 100)} onChange={(e) => onInput(Number(e.target.value) / 100)} aria-label={`How wet the soil is at ${part.label}`} data-testid={`sim-input-${part.id}`} />
        )}
        {part.kind === 'water-pump' && (
          <label className="check">
            <input type="checkbox" checked={input >= 0.5} onChange={(e) => onInput(e.target.checked ? 1 : 0)} data-testid={`sim-input-${part.id}`} />
            under water
          </label>
        )}
        {(part.kind === 'potentiometer' || part.kind === 'ldr') && (
          <input type="range" min={0} max={100} value={Math.round(input * 100)} onChange={(e) => onInput(Number(e.target.value) / 100)} aria-label={part.kind === 'ldr' ? `Light on ${part.label}` : `${part.label} position`} data-testid={`sim-input-${part.id}`} />
        )}
        {(part.kind === 'led' || part.kind === 'buzzer' || part.kind === 'logic-load' || part.kind === 'motor' || part.kind === 'dc-motor') && (level !== 0 ? <CircleCheck className="icon sim-on" aria-label="on" /> : null)}
      </div>
    </li>
  );
}
