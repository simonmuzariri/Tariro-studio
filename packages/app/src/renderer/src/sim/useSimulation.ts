import { carOdometer } from './odometer';
/** The car's wheels at full power: a 1:48 TT gear motor at 5 V, 2.5 turns a second (as the 3D car). */
const WHEEL_RPM = 150;
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { analyseLayout, AvrBoard, checkLive, nodeOfPinField, checkWiring, CircuitSimulator, generateArduino, LiveRun, type Circuit, type BoardDefinition, type CircuitLayout, type SimState, type WorkspaceJson } from '@tariro-studio/core';
import { deriveCircuit, type WiringStep } from '@tariro-studio/extensions';
import { mlContext } from '@tariro-studio/extensions';
import { registry } from '../registry';
import { debug } from '../debug/debugger';

export interface SimProblem {
  message: string;
  severity: 'error' | 'warning';
  /** A part on the workbench this is about. */
  partId?: string;
  /** The block it is about. */
  blockId?: string;
  /** From the circuit check (8a): reported, but the program can still run so the learner can see what happens. */
  check?: boolean;
  /** Blocks the block runner cannot run; the compiled program runs instead (7g). */
  viaCompiled?: boolean;
}

export interface Simulation {
  sim: CircuitSimulator;
  state: SimState;
  /** Where the circuit comes from: worked out from the blocks, or built by hand on the workbench. */
  source: 'blocks' | 'bench';
  /** For a circuit worked out from the blocks: how to build it on a breadboard. */
  wiring: WiringStep[];
  /** Why the program cannot run, and warnings about the circuit. */
  problems: SimProblem[];
  canRun: boolean;
  running: boolean;
  outcome: { ok: boolean; message: string } | null;
  /** Which pin or rail each workbench connection point is joined to. */
  nodeAt(id: string): string | undefined;
  /** How many legs and wire ends share a node. */
  linksOn(node: string): number;
  start(): Promise<void>;
  stop(): void;
}

interface Options {
  workspace: WorkspaceJson;
  board: BoardDefinition;
  /** The project's workbench; used when it has parts on it. */
  layout: CircuitLayout | undefined;
  log(line: string, stream: 'stdout' | 'stderr' | 'info'): void;
  onBlock(blockId: string | null): void;
  /** Set when something else drives the block highlight (live mode). */
  blocked: string | undefined;
  /** Why this program cannot run in the simulator at all (typed code for a chip that is not emulated). */
  cannotRun?: string | undefined;
  /**
   * Typed C++ (7h): compile the program and hand over the result, which then runs in the AVR
   * emulator instead of the blocks running in the interpreter.
   */
  typed?: { firmware(): Promise<Uint16Array | { error: string }> } | undefined;
  /** For blocks the block runner cannot run (encoders, tones…): the compiled program, on the same emulated chip (7g). */
  compiled?: { firmware(): Promise<Uint16Array | { error: string }> } | undefined;
}

/** With nothing on the workbench, a typed program drives the board's own LED on pin 13. */
/** JSON.stringify's replacer that leaves out a bench supply's and a meter's settings. */
function instrumentFree(this: unknown, key: string, value: unknown): unknown {
  const kind = (this as { kind?: string } | null)?.kind;
  return (kind === 'bench-supply' || kind === 'meter') && ['volts', 'amps', 'on', 'dial'].includes(key) ? undefined : value;
}

const builtinLed = (board: BoardDefinition): Circuit => {
  const pin = board.pins.builtinLed ?? 13;
  return {
    parts: [
      { kind: 'resistor', id: 'builtin:r', label: 'Resistor of the built-in LED', a: `D${pin}`, b: 'builtin:mid', ohms: 1000 },
      { kind: 'led', id: 'builtin:led', label: `Built-in LED (pin ${pin})`, anode: 'builtin:mid', cathode: 'GND', colour: 'yellow' },
    ],
  };
};

/**
 * The one simulation of the open project. The Simulator tab and the 3D workbench both show it,
 * and the block program drives it through the same interpreter as live mode.
 */
export function useSimulation({ workspace, board, layout, log, onBlock, blocked, cannotRun, typed, compiled }: Options): Simulation {
  // The bench is the circuit once something is on it: parts on the breadboard, or kits (a servo arm, a PCA9685) on the table.
  const fromBench = (layout?.parts.length ?? 0) > 0 || (layout?.fixtures?.length ?? 0) > 0;
  const derived = useMemo(() => deriveCircuit(workspace, board), [workspace, board]);
  const analysis = useMemo(() => (layout && fromBench ? analyseLayout(layout, board) : undefined), [layout, fromBench, board]);
  const circuit = analysis ? analysis.circuit : typed ? builtinLed(board) : derived.circuit;
  // Rebuild the simulator only when the circuit itself changes, so editing an unrelated block
  // does not reset switches and sliders.
  // A bench supply's knobs and a meter's dial are set on the running simulator (below), not by rebuilding it.
  const circuitKey = JSON.stringify(circuit, instrumentFree);
  const sim = useMemo(() => new CircuitSimulator(circuit, board), [circuitKey, board]); // eslint-disable-line react-hooks/exhaustive-deps
  // The bench's Safety mode (off: parts burn out) and its room (every light and soil sensor reads it).
  const safety = layout?.safety !== false;
  const roomLight = layout?.room?.light;
  const roomSoil = layout?.room?.soil;
  useEffect(() => sim.setSafety(safety), [sim, safety]);
  useEffect(() => {
    for (const p of sim.circuit.parts) {
      if (p.kind === 'ldr' && roomLight !== undefined) sim.setInput(p.id, roomLight);
      if (p.kind === 'soil-moisture' && roomSoil !== undefined) sim.setInput(p.id, roomSoil);
    }
  }, [sim, roomLight, roomSoil]);
  const [, repaint] = useState(0);
  const instruments = JSON.stringify(
    circuit.parts.flatMap((p): Array<[string, Parameters<CircuitSimulator['setInstrument']>[1]]> => (p.kind === 'bench-supply' ? [[p.id, { volts: p.volts, amps: p.amps, on: p.on }]] : p.kind === 'meter' ? [[p.id, { dial: p.dial }]] : [])),
  );
  useEffect(() => {
    for (const [id, settings] of JSON.parse(instruments) as Array<[string, Parameters<CircuitSimulator['setInstrument']>[1]]>) sim.setInstrument(id, settings);
  }, [sim, instruments]);
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<{ ok: boolean; message: string } | null>(null);
  const run = useRef<LiveRun | null>(null);
  /** Stops the typed program running in the emulator (7h). */
  const typedStop = useRef<(() => void) | null>(null);
  const typedRef = useRef(typed);
  const compiledRef = useRef(compiled);
  const layoutRef = useRef(layout);
  useLayoutEffect(() => {
    typedRef.current = typed;
    compiledRef.current = compiled;
    layoutRef.current = layout;
  });
  const callbacks = useRef({ log, onBlock });
  useLayoutEffect(() => {
    callbacks.current = { log, onBlock };
  });

  const problems = useMemo<SimProblem[]>(() => {
    const out: SimProblem[] = [];
    // Typed code for a chip that is not emulated: the bench still builds and checks its wiring.
    if (cannotRun) {
      out.push({ message: cannotRun, severity: 'error' });
      for (const p of analysis?.problems ?? []) out.push({ message: p.message, severity: p.severity, ...(p.id ? { partId: p.id } : {}) });
      return out;
    }
    // A typed program is checked by the compiler; the blocks are not what runs.
    if (typed) {
      for (const p of analysis?.problems ?? []) out.push({ message: p.message, severity: p.severity, ...(p.id ? { partId: p.id } : {}) });
      return out;
    }
    const refusals = checkLive(workspace, board, registry, 'simulation');
    // On a board whose chip is emulated, blocks the block runner cannot run are not a dead end:
    // the compiled program runs instead, exactly as it would be uploaded.
    if (refusals.length && compiled)
      out.push({ message: 'Some blocks cannot run in the block runner, so Run compiles the program and runs it on a simulated ATmega328P instead (as it would be uploaded).', severity: 'warning', viaCompiled: true });
    else for (const p of refusals) if (!out.some((o) => o.message === p.message)) out.push({ message: p.message, severity: 'error' });
    for (const p of analysis?.problems ?? []) out.push({ message: p.message, severity: p.severity, ...(p.id ? { partId: p.id } : {}) });
    // The circuit check (8a): the program's pins against the workbench wiring.
    if (layout && fromBench && board.languages.includes('arduino')) {
      let pins: ReturnType<typeof generateArduino>['pins'] = [];
      try {
        pins = generateArduino(workspace, board, registry).pins;
      } catch {
        /* a program the generator cannot read is reported elsewhere */
      }
      for (const p of checkWiring(pins ?? [], layout, board)) out.push({ ...p, check: true });
    }
    return out;
  }, [workspace, board, analysis, layout, fromBench, cannotRun, typed, compiled]);

  useEffect(() => {
    let frame = 0;
    sim.onChange(() => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          repaint((n) => n + 1);
        });
    });
    return () => {
      cancelAnimationFrame(frame);
      sim.onChange(undefined);
      // A different circuit (or leaving the page) ends the run that was driving the old one.
      run.current?.stop();
    };
  }, [sim]);

  const stop = useCallback(() => {
    run.current?.stop();
    typedStop.current?.();
  }, []);
  const canRun = !blocked && !problems.some((p) => p.severity === 'error' && !p.check);

  /** Typed C++ (7h): compile, then run the program on a simulated ATmega328P in real time. */
  const startTyped = useCallback(async (t: NonNullable<Options['typed']>) => {
    sim.reset();
    setOutcome(null);
    setRunning(true);
    let stopped = false;
    typedStop.current = () => (stopped = true);
    const say = (message: string, ok: boolean) => {
      callbacks.current.log(message, ok ? 'info' : 'stderr');
      setOutcome({ ok, message });
    };
    callbacks.current.log('Simulator: compiling the program for the chip…', 'info');
    const fw = await t.firmware();
    if ('error' in fw) {
      typedStop.current = null;
      setRunning(false);
      return say(`Simulator: ${fw.error}`, false);
    }
    if (stopped) {
      typedStop.current = null;
      setRunning(false);
      return say('Simulator: stopped.', true);
    }
    let pending = '';
    const avr = new AvrBoard(fw, sim, (text) => {
      const lines = (pending + text).split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) callbacks.current.log(line.replace(/\r$/, ''), 'stdout');
    });
    // The robot car's wheels (7g): each follows its motor (left = Motor A, right = Motor B). They turn in
    // the chip's time; with encoders their discs pulse on the encoder pins. The 3D car moves by these turns.
    const car = layoutRef.current?.parts.find((p) => p.kind === 'chassis');
    if (car) {
      const motor = (t: 'A' | 'B') => layoutRef.current?.parts.find((p) => p.kind === 'dc-motor' && p.terminal === t)?.id;
      const enc = car.encoders;
      carOdometer.reset(true);
      avr.setEncoders(
        (
          [
            ['A', enc?.left, motor('A')],
            ['B', enc?.right, motor('B')],
          ] as const
        ).flatMap(([side, pin, id]) => {
          if (!id) return [];
          const node = pin ? nodeOfPinField(board, pin) : undefined;
          const speed = () => {
            const level = sim.getState().parts[id]?.level ?? 0;
            carOdometer[side] += (level * WHEEL_RPM) / 60_000; // called once a simulated millisecond
            return level;
          };
          // No encoder on this wheel: pin −1 turns the wheel without pulsing a pin.
          return [{ pin: node ? Number(node.slice(1)) : -1, slots: enc?.slots ?? 20, rpm: WHEEL_RPM, speed }];
        }),
      );
    }
    callbacks.current.log(`Simulator: running the compiled program on a simulated ATmega328P (the ${fromBench ? 'workbench circuit' : "board's built-in LED"})…`, 'info');
    let last = performance.now();
    try {
      while (!stopped) {
        // A timer, not animation frames: it keeps running when the window is not on top.
        await new Promise((r) => setTimeout(r, 16));
        const now = performance.now();
        await avr.run(Math.min(now - last, 50));
        last = now;
      }
      say('Simulator: stopped.', true);
    } catch (e) {
      say(`Simulator: the program could not run (${e instanceof Error ? e.message : String(e)}).`, false);
    } finally {
      typedStop.current = null;
      carOdometer.reset(false);
      if (pending) callbacks.current.log(pending, 'stdout');
      sim.reset();
      setRunning(false);
    }
  }, [sim, fromBench, board]);

  const start = useCallback(async () => {
    if (run.current || typedStop.current || !canRun) return;
    if (typedRef.current) return startTyped(typedRef.current);
    if (compiledRef.current && problems.some((p) => p.viaCompiled)) return startTyped(compiledRef.current);
    sim.reset();
    setOutcome(null);
    let pending = '';
    let lastBlock: string | null = null;
    let frame = 0;
    const r = new LiveRun(
      workspace,
      board,
      registry,
      {
        io: sim,
        dataModels: mlContext.models,
        sleep: (ms) => new Promise((res) => setTimeout(res, ms)),
        now: () => performance.now(),
        print: (text) => {
          const lines = (pending + text).split('\n');
          pending = lines.pop() ?? '';
          for (const line of lines) callbacks.current.log(line, 'stdout');
        },
        onBlock: (id) => {
          lastBlock = id ?? null;
          if (!frame)
            frame = requestAnimationFrame(() => {
              frame = 0;
              callbacks.current.onBlock(lastBlock);
            });
        },
        // The debugger (8c): show where it stopped at once.
        onPause: (id) => {
          callbacks.current.onBlock(id);
          debug.refresh();
        },
        onResume: () => debug.refresh(),
      },
      'simulation',
    );
    run.current = r;
    debug.attach(r, 'simulation');
    setRunning(true);
    callbacks.current.log(`Simulator: running the program on the ${fromBench ? 'workbench circuit' : 'circuit worked out from the blocks'}…`, 'info');
    const result = await r.run();
    debug.detach(r);
    run.current = null;
    cancelAnimationFrame(frame);
    if (pending) callbacks.current.log(pending, 'stdout');
    callbacks.current.onBlock(result.outcome === 'error' ? (result.blockId ?? null) : null);
    // Stopping is like pulling the plug: every pin goes back to unused. A program that ends by
    // itself leaves its outputs as they are, as a real board would.
    if (result.outcome !== 'finished') sim.reset();
    const message = result.outcome === 'finished' ? 'Simulator: the program finished.' : result.outcome === 'stopped' ? 'Simulator: stopped.' : `Simulator: ${result.message}`;
    callbacks.current.log(message, result.outcome === 'error' ? 'stderr' : 'info');
    setOutcome({ ok: result.outcome !== 'error', message });
    setRunning(false);
  }, [canRun, sim, workspace, board, fromBench, startTyped, problems]);

  return {
    sim,
    state: sim.getState(),
    source: fromBench ? 'bench' : 'blocks',
    wiring: fromBench ? [] : derived.wiring,
    problems,
    canRun,
    running,
    outcome,
    nodeAt: analysis ? analysis.nodeAt : () => undefined,
    linksOn: analysis ? analysis.linksOn : () => 0,
    start,
    stop,
  };
}
