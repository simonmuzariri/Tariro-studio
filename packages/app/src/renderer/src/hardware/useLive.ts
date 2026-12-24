import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { checkLive, LiveRun, type BoardDefinition, type LiveBoard, type LiveOp, type LiveProblem, type WorkspaceJson } from '@tariro-studio/core';
import { mlContext } from '@tariro-studio/extensions';
import { registry } from '../registry';
import { debug } from '../debug/debugger';

export type LivePhase = 'idle' | 'connecting' | 'running';

export interface LiveStatus {
  ok: boolean;
  message: string;
}

/** Every pin operation goes to the Firmata connection in the main process. */
/** The board on the live-mode link (connect it first with window.studio.live.connect). */
export const remoteBoard: LiveBoard = (() => {
  // I²C writes return at once (as the simulator's do) but go to the board in order, before the next
  // command; one that failed stops the program at the next command, with its reason.
  let pending: Promise<unknown> = Promise.resolve();
  let failed: Error | null = null;
  const io = async (op: LiveOp): Promise<number | null> => {
    await pending;
    if (failed) {
      const e = failed;
      failed = null;
      throw e;
    }
    const r = await window.studio.live.io(op);
    if ('error' in r) throw new Error(r.error);
    return r.value;
  };
  return {
    digitalWrite: async (pin, on) => void (await io({ op: 'digitalWrite', pin, on })),
    analogWrite: async (pin, value) => void (await io({ op: 'analogWrite', pin, value })),
    servoWrite: async (pin, angle) => void (await io({ op: 'servoWrite', pin, angle })),
    digitalRead: async (pin, pullup) => (await io({ op: 'digitalRead', pin, pullup })) === 1,
    analogRead: async (channel) => (await io({ op: 'analogRead', channel })) ?? 0,
    analogPin: async (channel) => (await io({ op: 'analogPin', channel })) ?? undefined,
    // The Tariro live firmware times the echo on the board (mm → cm, like the uploaded program's reading).
    ultrasonicCm: async (trig, echo) => ((await io({ op: 'ultrasonic', trig, echo })) ?? 0) / 10,
    i2cWrite: (address, bytes) => {
      pending = pending
        .then(() => window.studio.live.io({ op: 'i2cWrite', address, bytes }))
        .then((r) => {
          if ('error' in r) failed = new Error(r.error);
        })
        .catch((e: unknown) => {
          failed = e instanceof Error ? e : new Error(String(e));
        });
      return true;
    },
  };
})();

interface Options {
  /** Lines for the Output tab. */
  log(line: string, stream: 'stdout' | 'stderr' | 'info'): void;
  /** The block that is running now (null when none). */
  onBlock(blockId: string | null): void;
  /**
   * The simulated circuit to mirror the real board on (Phase 9e, the digital twin): every pin the
   * program sets on the board is set there too, so the workbench and the circuit diagram show what
   * the board is doing. Read on each run.
   */
  mirror?(): (LiveBoard & { reset(): void }) | null;
}

/** The board, with every output also set on the mirror (which can never stop the real board). */
function mirrored(board: LiveBoard, mirror: (LiveBoard & { reset(): void }) | null): LiveBoard {
  if (!mirror) return board;
  const also = (f: () => Promise<void>) => void f().catch(() => {});
  return {
    ...board,
    digitalWrite: async (pin, on) => {
      await board.digitalWrite(pin, on);
      also(() => mirror.digitalWrite(pin, on));
    },
    analogWrite: async (pin, value) => {
      await board.analogWrite(pin, value);
      also(() => mirror.analogWrite(pin, value));
    },
    servoWrite: async (pin, angle) => {
      await board.servoWrite(pin, angle);
      also(() => mirror.servoWrite(pin, angle));
    },
    // The PCA9685 and the LCD on the real board, and on the bench's twin.
    ...(board.i2cWrite
      ? {
          i2cWrite: (address: number, bytes: number[]) => {
            const ok = board.i2cWrite!(address, bytes);
            try {
              mirror.i2cWrite?.(address, bytes);
            } catch {
              /* the twin can never stop the real board */
            }
            return ok;
          },
        }
      : {}),
  };
}

/**
 * Live mode: run the blocks on this computer and drive the board over Firmata. The program is a
 * snapshot taken at start; edits made while it runs take effect on the next run.
 */
export function useLive({ log, onBlock, mirror }: Options) {
  const [phase, setPhase] = useState<LivePhase>('idle');
  const [status, setStatus] = useState<LiveStatus | null>(null);
  /** The error that ended the last run, if any. */
  const [problems, setProblems] = useState<LiveProblem[]>([]);
  /**
   * The last start was refused because some blocks cannot run live. The caller then lists
   * `checkLive` problems for the workspace as it is now, so fixing a block clears its entry.
   */
  const [refused, setRefused] = useState(false);
  /** Set when the board has no Firmata firmware: the UI offers to install it. */
  const [needsFirmware, setNeedsFirmware] = useState<string | null>(null);
  const run = useRef<LiveRun | null>(null);
  const callbacks = useRef({ log, onBlock, mirror });
  useLayoutEffect(() => {
    callbacks.current = { log, onBlock, mirror };
  });

  const stop = useCallback(() => run.current?.stop(), []);

  // The board was unplugged while a program was running.
  useEffect(
    () =>
      window.studio.live.onState((s) => {
        if (!s.connected && s.error) run.current?.stop();
      }),
    [],
  );
  // Leaving the page (reload, close) must not leave motors running.
  useEffect(
    () => () => {
      run.current?.stop();
      void window.studio.live.disconnect(true);
    },
    [],
  );

  /** Resolves when the run is over; true when it left entries in `problems`. */
  const start = useCallback(async (workspace: WorkspaceJson, board: BoardDefinition, port: string): Promise<boolean> => {
    if (run.current) return false;
    const found = checkLive(workspace, board, registry);
    setProblems([]);
    setRefused(found.length > 0);
    if (found.length) {
      setStatus({ ok: false, message: found.length === 1 ? found[0]!.message : `${found.length} blocks cannot run in live mode. See Problems.` });
      return true;
    }
    const { log, onBlock } = callbacks.current;
    setPhase('connecting');
    setStatus(null);
    log(`Live mode: connecting to ${port}…`, 'info');
    const connected = await window.studio.live.connect(port);
    if (!connected.ok) {
      setPhase('idle');
      setStatus({ ok: false, message: connected.message });
      log(connected.message, 'stderr');
      if (connected.needsFirmware) setNeedsFirmware(port);
      return false;
    }
    log(connected.message, 'info');
    // Ultrasonic and encoder readings need the Tariro live firmware (a board may still have StandardFirmata): offer the update.
    if (/"type":"(sensor_ultrasonic_cm|enc_read)"/.test(JSON.stringify(workspace)) && !connected.message.includes('Tariro live firmware')) {
      await window.studio.live.disconnect(false);
      const message = 'This program reads an ultrasonic sensor or wheel encoders: live mode needs the Tariro live firmware on the board for that.';
      setPhase('idle');
      setStatus({ ok: false, message });
      log(message, 'stderr');
      setNeedsFirmware(port);
      return false;
    }

    let pending = '';
    let lastBlock: string | null = null;
    let frame = 0;
    // Speed (PWM) pins of the board's own motor driver, stopped while the debugger pauses the program.
    const driverPins = board.onboard?.find((p) => p.kind === 'dual-motor-driver')?.pins ?? {};
    const speedPins = Object.entries(driverPins)
      .filter(([role]) => /^(EN|PWM)[AB]$/.test(role))
      .map(([, pin]) => pin);
    const held = new Map<number, number>();
    // The digital twin starts from power-on, like the board.
    const twin = callbacks.current.mirror?.() ?? null;
    twin?.reset();
    const live = new LiveRun(workspace, board, registry, {
      io: mirrored(remoteBoard, twin),
      dataModels: mlContext.models,
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      now: () => performance.now(),
      print: (text) => {
        // The Output tab shows whole lines.
        const lines = (pending + text).split('\n');
        pending = lines.pop() ?? '';
        for (const line of lines) callbacks.current.log(line, 'stdout');
      },
      // The debugger (8c). A paused robot must not keep driving: the motor driver's speed pins go
      // to 0 (through the safety layer like any command) and get their speed back on Continue or Step.
      onPause: async (id) => {
        callbacks.current.onBlock(id);
        held.clear();
        for (const pin of speedPins) {
          const last = live.pinWatch.get(pin);
          if (last && last.mode === 'pwm' && last.value > 0) {
            held.set(pin, last.value);
            await remoteBoard.analogWrite(pin, 0);
          }
        }
        if (held.size) callbacks.current.log('Debugger: paused. The motors are stopped while the program is paused.', 'info');
        debug.refresh();
      },
      onResume: async () => {
        for (const [pin, value] of held) await remoteBoard.analogWrite(pin, value);
        held.clear();
        debug.refresh();
      },
      onBlock: (id) => {
        // Highlight at most once per frame; fast loops would otherwise flood the workspace.
        lastBlock = id ?? null;
        if (!frame)
          frame = requestAnimationFrame(() => {
            frame = 0;
            callbacks.current.onBlock(lastBlock);
          });
      },
    });
    run.current = live;
    debug.attach(live, 'live');
    setPhase('running');
    const result = await live.run();
    debug.detach(live);
    run.current = null;
    if (pending) callbacks.current.log(pending, 'stdout');
    cancelAnimationFrame(frame);
    onBlock(result.outcome === 'error' ? (result.blockId ?? null) : null);
    // A finished program leaves its pins as they are (an LED it turned on stays on); stopping or
    // an error switches everything off.
    await window.studio.live.disconnect(result.outcome !== 'finished');
    // The twin follows: stopped or failed, its pins go off too; finished, they stay as the board's do.
    if (result.outcome !== 'finished') twin?.reset();
    if (result.outcome === 'error') setProblems([{ message: result.message, ...(result.blockId ? { blockId: result.blockId } : {}) }]);
    const message = result.outcome === 'finished' ? 'Live: the program finished.' : result.outcome === 'stopped' ? 'Live: stopped. The pins are switched off.' : `Live: ${result.message}`;
    callbacks.current.log(message, result.outcome === 'error' ? 'stderr' : 'info');
    setStatus({ ok: result.outcome !== 'error', message });
    setPhase('idle');
    return result.outcome === 'error';
  }, []);

  return {
    phase,
    status,
    problems,
    refused,
    clearProblems: useCallback(() => setProblems([]), []),
    needsFirmware,
    dismissFirmware: useCallback(() => setNeedsFirmware(null), []),
    start,
    stop,
  };
}
