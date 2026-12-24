/**
 * Board blocks in Stage mode: sprites and the real board in one program (the board is driven over
 * the live-mode USB link). Stage scripts run frame by frame and cannot wait for the board, so
 * outputs are queued and inputs return the latest reading, which the app refreshes about 30 times
 * a second. Behaviour matches the live-mode handlers (live.ts) and the generated C++.
 */
import type { BoardDefinition, ExperienceLevel, ExtensionRegistry, StageBlockContext, StageBoardHandler, ToolboxCategorySpec } from '@tariro-studio/core';
import { DETECTOR_ACTIVE, DRIVE_MOVES, TRAFFIC_LIGHTS } from './live.js';

/** The board as the stage sees it: writes go into a queue, reads come from a cache. */
export interface StageBoardIO {
  digitalWrite(pin: number, on: boolean): void;
  analogWrite(pin: number, value: number): void;
  servoWrite(pin: number, angle: number): void;
  /** The latest reading (false until the first one arrives). */
  digitalRead(pin: number, pullup: boolean): boolean;
  /** The latest reading, 0–1023 (0 until the first one arrives). */
  analogRead(channel: number): number;
  /** The latest HC-SR04 distance in cm (0 = no echo, or none yet). Boards with the Tariro live firmware only. */
  ultrasonicCm?(trig: number, echo: number): number;
  /** The latest pulse count of a wheel encoder on an interrupt pin. Boards with the Tariro live firmware only. */
  encoderCount?(pin: number): number;
}

/** The board blocks that can run on the stage (the Stage mode toolbox offers only these). */
export const STAGE_BOARD_BLOCKS = [
  'io_digital_write',
  'io_pwm_write',
  'io_digital_read',
  'io_analog_read',
  'basic_led',
  'basic_led_brightness',
  'basic_buzzer',
  'basic_switch',
  'sensor_button_pressed',
  'sensor_analog_level',
  'sensor_detect',
  'act_servo',
  'act_rgb_led',
  'act_traffic_light',
  'act_relay',
  'tariro_motor_run',
  'tariro_motor_stop',
  'tariro_drive',
  'robot_go',
  'robot_stop',
  'robot_move',
  'robot_turn',
  'robot_gripper',
  // Read back from the robot (the Tariro live firmware times the echo and counts the pulses on the board).
  'sensor_ultrasonic_cm',
  'enc_setup',
  'enc_config',
  'enc_read',
  'enc_reset',
] as const;

/** Without encoders, how far the robot goes in a second at full power (as the uploaded program, tariro-board.ts). */
const CM_PER_SECOND = 50;
/** The wheels' distance apart (cm), for turns by time. */
const TRACK_CM = 12.6;
const driveMs = (cm: number, speed: number) => (cm / (CM_PER_SECOND * (Math.min(Math.max(speed, 1), 100) / 100))) * 1000;

const ENCODER_INDEX: Record<string, number> = { LEFT: 0, RIGHT: 1, E1: 2, E2: 3 };
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

class StagePinError extends Error {}

export function stageBoardHandlers(io: StageBoardIO, board: BoardDefinition): Record<string, StageBoardHandler> {
  const pin = (ctx: StageBlockContext, f = 'PIN'): number => {
    const n = Number(ctx.field(f));
    if (!Number.isInteger(n) || n < 0) throw new StagePinError(`Pin ${ctx.field(f)} is not a pin on ${board.name}.`);
    return n;
  };
  const channel = (ctx: StageBlockContext): number => {
    const m = /^A(\d+)$/.exec(ctx.field('PIN'));
    if (!m) throw new StagePinError(`Pin ${ctx.field('PIN')} is not an analog pin.`);
    return Number(m[1]);
  };
  const statement = (run: (ctx: StageBlockContext) => void): StageBoardHandler => ({ kind: 'statement', run });
  const value = (run: (ctx: StageBlockContext) => number | boolean): StageBoardHandler => ({ kind: 'value', run });

  const motorPins = () => {
    const driver = board.onboard?.find((p) => p.kind === 'dual-motor-driver');
    if (!driver) throw new StagePinError(`${board.name} has no onboard motor driver.`);
    return driver.pins;
  };
  const motorRun = (motor: 'A' | 'B', forward: boolean, percent: number) => {
    const pins = motorPins();
    const duty = clamp(Math.trunc((percent * 255) / 100), 0, 255);
    if (pins['INA'] !== undefined) {
      io.digitalWrite(pins[`IN${motor}`]!, forward);
      io.analogWrite(pins[`EN${motor}`]!, duty);
    } else {
      io.digitalWrite(pins[`${motor}IN1`]!, forward);
      io.digitalWrite(pins[`${motor}IN2`]!, !forward);
      io.analogWrite(pins[`PWM${motor}`]!, duty);
    }
  };
  const motorStop = (motor: 'A' | 'B') => {
    const pins = motorPins();
    if (pins['INA'] !== undefined) io.analogWrite(pins[`EN${motor}`]!, 0);
    else {
      io.digitalWrite(pins[`${motor}IN1`]!, false);
      io.digitalWrite(pins[`${motor}IN2`]!, false);
      io.analogWrite(pins[`PWM${motor}`]!, 0);
    }
  };

  // Encoders, as the uploaded program keeps them: left wheel, right wheel, encoder 1, encoder 2 (20 pulses a turn, 65 mm wheels).
  const encoders = [0, 1, 2, 3].map(() => ({ pin: -1, ppr: 20, gear: 1, diameterMm: 65, quad: false, offset: 0, last: { count: 0, at: 0 }, perSecond: 0 }));
  const encoderAt = (ctx: StageBlockContext) => encoders[ENCODER_INDEX[ctx.field('ENCODER')] ?? 0]!;
  const needsFirmware = 'Reading it on the Stage needs the Tariro live firmware on the board.';
  /** Pulses since the last reset, and pulses a second (from readings at least 100 ms apart). */
  const pulses = (e: (typeof encoders)[number]) => {
    if (e.pin < 0) throw new StagePinError('Set up the encoder first ("set up … encoder as … pin A …").');
    if (!io.encoderCount) throw new StagePinError(`Encoders: ${needsFirmware}`);
    const count = io.encoderCount(e.pin);
    const now = Date.now();
    if (now - e.last.at >= 100) {
      if (e.last.at) e.perSecond = ((count - e.last.count) * 1000) / (now - e.last.at);
      e.last = { count, at: now };
    }
    return count - e.offset;
  };

  return {
    sensor_ultrasonic_cm: value((ctx) => {
      if (!io.ultrasonicCm) throw new StagePinError(`Ultrasonic sensor: ${needsFirmware}`);
      return io.ultrasonicCm(pin(ctx, 'TRIG'), pin(ctx, 'ECHO'));
    }),
    enc_setup: statement((ctx) => {
      const e = encoderAt(ctx);
      e.pin = pin(ctx, 'PIN_A');
      e.quad = ctx.field('KIND') !== 'SINGLE';
      e.offset = io.encoderCount?.(e.pin) ?? 0;
    }),
    enc_config: statement((ctx) => {
      const e = encoderAt(ctx);
      e.ppr = Math.max(1, ctx.number('PPR', 20));
      e.gear = Math.max(0.001, ctx.number('GEAR', 1));
      e.diameterMm = Math.max(1, ctx.number('DIAMETER', 65));
    }),
    enc_reset: statement((ctx) => {
      for (const e of ctx.field('ENCODER') === 'ALL' ? encoders : [encoderAt(ctx)]) if (e.pin >= 0) e.offset = io.encoderCount?.(e.pin) ?? e.offset;
    }),
    // The board counts one per pulse on pin A (it cannot tell the direction), so direction is "moving or not".
    enc_read: value((ctx) => {
      const e = encoderAt(ctx);
      const n = pulses(e);
      const perTurn = e.ppr * e.gear;
      const circumferenceCm = (Math.PI * e.diameterMm) / 10;
      const turnsPerSecond = e.perSecond / perTurn;
      switch (ctx.field('WHAT')) {
        case 'COUNT':
          return n * (e.quad ? 2 : 1);
        case 'TURNS':
          return n / perTurn;
        case 'ANGLE':
          return (n / perTurn) * 360;
        case 'DIRECTION':
          return e.perSecond > 0 ? 1 : 0;
        case 'RPM':
          return turnsPerSecond * 60;
        case 'DEG_PER_S':
          return turnsPerSecond * 360;
        case 'DISTANCE':
          return (n / perTurn) * circumferenceCm;
        case 'CM_PER_S':
          return turnsPerSecond * circumferenceCm;
        default:
          return n;
      }
    }),
    io_digital_write: statement((ctx) => io.digitalWrite(pin(ctx), ctx.field('STATE') !== 'LOW')),
    io_pwm_write: statement((ctx) => io.analogWrite(pin(ctx), clamp(Math.trunc(ctx.number('VALUE')), 0, 255))),
    io_digital_read: value((ctx) => io.digitalRead(pin(ctx), ctx.field('PULL') === 'INPUT_PULLUP')),
    io_analog_read: value((ctx) => io.analogRead(channel(ctx))),
    basic_led: statement((ctx) => io.digitalWrite(pin(ctx), ctx.field('STATE') !== 'OFF')),
    basic_led_brightness: statement((ctx) => io.analogWrite(pin(ctx), clamp(Math.trunc((ctx.number('LEVEL') * 255) / 100), 0, 255))),
    basic_buzzer: statement((ctx) => io.digitalWrite(pin(ctx), ctx.field('STATE') !== 'OFF')),
    // Wired to GND with the pull-up on: closed reads LOW.
    basic_switch: value((ctx) => io.digitalRead(pin(ctx), true) === (ctx.field('STATE') === 'OPEN')),
    sensor_button_pressed: value((ctx) => !io.digitalRead(pin(ctx), true)),
    sensor_analog_level: value((ctx) => Math.trunc((io.analogRead(channel(ctx)) * 100) / 1023)),
    sensor_detect: value((ctx) => io.digitalRead(pin(ctx), false) === ((DETECTOR_ACTIVE[ctx.field('SENSOR')] ?? 'HIGH') === 'HIGH')),
    act_servo: statement((ctx) => io.servoWrite(pin(ctx), Math.trunc(clamp(ctx.number('ANGLE', 90), 0, 180)))),
    act_rgb_led: statement((ctx) => {
      for (const [f, input] of [['R', 'RV'], ['G', 'GV'], ['B', 'BV']] as const) io.analogWrite(pin(ctx, f), clamp(Math.trunc(ctx.number(input)), 0, 255));
    }),
    act_traffic_light: statement((ctx) => {
      const states = TRAFFIC_LIGHTS[ctx.field('LIGHT')] ?? TRAFFIC_LIGHTS['OFF']!;
      for (const [i, f] of ['RED', 'YELLOW', 'GREEN'].entries()) io.digitalWrite(pin(ctx, f), states[i]!);
    }),
    act_relay: statement((ctx) => {
      const activeLow = ctx.field('ACTIVE') !== 'HIGH';
      io.digitalWrite(pin(ctx), (ctx.field('STATE') !== 'OFF') !== activeLow);
    }),
    tariro_motor_run: statement((ctx) => motorRun(ctx.field('MOTOR') === 'B' ? 'B' : 'A', ctx.field('DIRECTION') !== 'BACKWARD', ctx.number('SPEED'))),
    tariro_drive: statement((ctx) => {
      const [lf, lk, rf, rk] = DRIVE_MOVES[ctx.field('MOVE')] ?? DRIVE_MOVES['FORWARD']!;
      const speed = ctx.number('SPEED');
      motorRun('A', lf, speed * lk);
      motorRun('B', rf, speed * rk);
    }),
    tariro_motor_stop: statement((ctx) => {
      const m = ctx.field('MOTOR');
      for (const motor of m === 'BOTH' ? (['A', 'B'] as const) : [m === 'B' ? ('B' as const) : ('A' as const)]) motorStop(motor);
    }),
    // Over the USB link the computer cannot count encoder pulses: both wheels get the same power.
    robot_go: statement((ctx) => {
      const forward = ctx.field('DIR') !== 'BACKWARD';
      const speed = ctx.number('SPEED');
      motorRun('A', forward, speed);
      motorRun('B', forward, speed);
    }),
    robot_stop: statement(() => {
      motorStop('A');
      motorStop('B');
    }),
    // Timed moves: the script waits while the robot drives, then the motors stop (over the USB link the
    // computer cannot count encoder pulses, so distances and angles are worked out from the speed).
    robot_move: {
      kind: 'statement',
      run: (ctx) => {
        const forward = ctx.field('DIR') !== 'BACKWARD';
        const speed = ctx.number('SPEED', 50);
        const amount = Math.max(0, ctx.number('AMOUNT', 20));
        motorRun('A', forward, speed);
        motorRun('B', forward, speed);
        return { ms: ctx.field('UNIT') === 'SECONDS' ? amount * 1000 : driveMs(amount, speed), then: () => (motorStop('A'), motorStop('B')) };
      },
    },
    robot_turn: {
      kind: 'statement',
      run: (ctx) => {
        const left = ctx.field('DIR') === 'LEFT';
        const speed = ctx.number('SPEED', 40);
        motorRun('A', !left, speed);
        motorRun('B', left, speed);
        return { ms: driveMs((Math.PI * TRACK_CM * Math.abs(ctx.number('DEG', 90))) / 360, speed), then: () => (motorStop('A'), motorStop('B')) };
      },
    },
    robot_gripper: statement((ctx) => io.servoWrite(pin(ctx), ctx.field('STATE') === 'CLOSE' ? 20 : 90)),
  };
}

/**
 * The board categories of the Stage mode toolbox: the board's own categories (Pins, the Tariro
 * motors, Basic Components, Actuators…) with only the blocks the stage can run. Sprite programs
 * bring their own events, control, operators and variables.
 */
export function stageBoardToolbox(registry: ExtensionRegistry, board: BoardDefinition, extensions: string[], level: ExperienceLevel): ToolboxCategorySpec[] {
  const allowed = new Set<string>(STAGE_BOARD_BLOCKS);
  return registry
    .toolboxFor(board, extensions, level)
    .filter((c) => !c.custom)
    .map((c) => {
      const kept = c.contents.filter((i) => i.kind !== 'block' || allowed.has(i.type));
      // Drop labels left without blocks under them.
      const tidy = kept.filter((i, n) => i.kind !== 'label' || kept.slice(n + 1).find((x) => x.kind !== 'sep')?.kind === 'block');
      return { ...c, contents: tidy };
    })
    .filter((c) => c.contents.some((i) => i.kind === 'block'));
}
