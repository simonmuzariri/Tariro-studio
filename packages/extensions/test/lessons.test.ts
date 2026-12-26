/** Phase 9a: every lesson can be finished, and its checks see what the learner did. */
import { describe, expect, it } from 'vitest';
import { checkWiring, generateArduino, getBoard, LESSONS, lessonById, lessonProgress, type BoardDefinition, type LessonCheck, type LessonEvent, type LessonState, type WorkspaceJson } from '@tariro-studio/core';
import { buildFromProgram, createRegistry, EXAMPLES } from '../src/index.js';
import { block, forever, n, program, set, t, v, wait, workspace } from '../src/build.js';

const registry = createRegistry();
const uno = getBoard('arduino-uno');

function state(ws: WorkspaceJson, board: BoardDefinition, opts: { bench?: boolean; events?: LessonEvent[] } = {}): LessonState {
  const pins = generateArduino(ws, board, registry).pins ?? [];
  const layout = opts.bench ? buildFromProgram({ workspace: ws }, board).layout : undefined;
  return { board, workspace: ws, pins, layout, wiring: layout ? checkWiring(pins, layout, board) : [], events: new Set(opts.events ?? []) };
}

const blink = EXAMPLES.find((e) => e.name === 'blink')!.workspace;
const led = (pin: string, on: boolean) => block('basic_led', { fields: { PIN: pin, STATE: on ? 'ON' : 'OFF' } });

describe('lessons', () => {
  it('every block a lesson asks for exists', () => {
    const known = new Set(registry.blocks().map((b) => b.type));
    const types = (c: LessonCheck): string[] => (c.kind === 'block' ? [c.type, ...(c.inside ? [c.inside] : [])] : c.kind === 'any' ? c.of.flatMap(types) : []);
    for (const l of LESSONS) for (const s of l.steps) for (const c of s.checks) for (const t of types(c)) expect(known.has(t) || t === 'controls_if', `${l.id}: ${t}`).toBe(true);
  });

  it('Blink: each step ticks as the program grows, and it is complete once the simulator lights the LED', () => {
    const lesson = lessonById('blink')!;
    const empty = workspace([program(forever())]);
    expect(lessonProgress(lesson, state(empty, uno)).current).toBe(1); // "forever" is there already
    expect(lessonProgress(lesson, state(blink, uno)).current).toBe(3);
    const done = lessonProgress(lesson, state(blink, uno, { events: ['ledLit'] }));
    expect(done.complete).toBe(true);
    // A step stays done once done, even if the program changes later.
    expect(lessonProgress(lesson, state(empty, uno), new Set([0, 1, 2])).current).toBe(3);
  });

  it('The LED circuit: the blocks, the bench built from them, a clean check and a lit LED complete it', () => {
    const p = lessonProgress(lessonById('led-circuit')!, state(blink, uno, { bench: true, events: ['ledLit'] }));
    expect(p.steps.map((s) => s.checks)).toEqual([[true, true], [true], [true, true], [true], [true]]);
    expect(p.complete).toBe(true);
    expect(lessonProgress(lessonById('led-circuit')!, state(blink, uno)).current).toBe(1); // nothing on the bench yet
  });

  it('The button: reading the button inside the loop and lighting the LED in then/else', () => {
    const ws = workspace([
      program(
        forever(
          block('controls_if', {
            extraState: { hasElse: true },
            inputs: { IF0: block('sensor_button_pressed', { fields: { PIN: '2' } }) },
            do: { DO0: [led('13', true)], ELSE: [led('13', false)] },
          }),
        ),
      ),
    ]);
    const p = lessonProgress(lessonById('button')!, state(ws, uno, { bench: true, events: ['ledLit'] }));
    expect(p.steps.map((s) => s.checks)).toEqual([[true, true], [true, true], [true, true, true], [true]]);
    expect(p.complete).toBe(true);
    // The button read once, outside the loop, does not tick the first step.
    const outside = workspace([program(block('controls_if', { inputs: { IF0: block('sensor_button_pressed', { fields: { PIN: '2' } }) } }), forever())]);
    expect(lessonProgress(lessonById('button')!, state(outside, uno)).steps[0]!.checks).toEqual([false, false]);
  });

  it('Traffic lights: three output pins with waits', () => {
    const ws = workspace([program(forever(led('12', true), wait(3), led('12', false), led('11', true), wait(1), led('11', false), led('10', true), wait(3), led('10', false)))]);
    expect(lessonProgress(lessonById('traffic-lights')!, state(ws, uno, { events: ['ledLit'] })).complete).toBe(true);
    expect(lessonProgress(lessonById('traffic-lights')!, state(blink, uno)).current).toBe(0); // only one pin
  });

  it('Driving the Tariro completes with Verify; uploading is optional (no robot needed)', () => {
    const tariro = getBoard('tariro');
    const ws = workspace([program(block('tariro_drive', { fields: { MOVE: 'FORWARD' }, inputs: { SPEED: n(60) } }), wait(2), block('tariro_motor_stop', { fields: { MOTOR: 'BOTH' } }))]);
    const lesson = lessonById('drive-tariro')!;
    expect(lessonProgress(lesson, state(ws, uno, { events: ['verified'] })).current).toBe(0); // not the Tariro yet
    const p = lessonProgress(lesson, state(ws, tariro, { events: ['verified'] }));
    expect(p.current).toBe(3);
    expect(p.complete).toBe(true);
  });

  /** A learner's finished program for each of the other lessons. */
  const tariro = getBoard('tariro');
  const buzzer = (on: boolean, pin = '12') => block('basic_buzzer', { fields: { PIN: pin, STATE: on ? 'ON' : 'OFF' } });
  const say = (value: ReturnType<typeof t>) => block('serial_print', { fields: { MODE: 'println' }, inputs: { VALUE: value } });
  const less = (a: ReturnType<typeof t>, b: number) => block('logic_compare', { fields: { OP: 'LT' }, inputs: { A: a, B: n(b) } });
  const when = (test: ReturnType<typeof t>, yes: Array<ReturnType<typeof t>>, no?: Array<ReturnType<typeof t>>) =>
    block('controls_if', { ...(no ? { extraState: { hasElse: true } } : {}), inputs: { IF0: test }, do: { DO0: yes, ...(no ? { ELSE: no } : {}) } });
  const level = (SENSOR: string) => block('sensor_analog_level', { fields: { SENSOR, PIN: 'A0' } });
  const pressed = () => block('sensor_button_pressed', { fields: { PIN: '2' } });
  const repeat = (times: number, ...body: Array<ReturnType<typeof t>>) => block('controls_repeat_ext', { inputs: { TIMES: n(times) }, do: { DO: body } });
  const flash = (s: number) => repeat(3, led('13', true), wait(s), led('13', false), wait(0.2));
  const colour = (RV: number, GV: number, BV: number) => block('act_rgb_led', { fields: { R: '3', G: '10', B: '11' }, inputs: { RV: n(RV), GV: n(GV), BV: n(BV) } });
  const tone = (hz: number) => block('io_tone', { fields: { PIN: '12' }, inputs: { FREQUENCY: n(hz), DURATION: n(400) } });
  const cm = () => block('sensor_ultrasonic_cm', { fields: { TRIG: '11', ECHO: '12' } });
  const dht = (READING: string) => block('sensor_dht', { fields: { MODEL: 'DHT11', READING, PIN: '2' } });
  const lcd = (ROW: string, text: ReturnType<typeof t>) => block('lcd_print', { fields: { ROW }, inputs: { TEXT: text, COL: n(1) } });
  const servo = (angle: ReturnType<typeof t>) => block('act_servo', { fields: { PIN: '3' }, inputs: { ANGLE: angle } });
  const drive = (MOVE: string) => block('tariro_drive', { fields: { MOVE }, inputs: { SPEED: n(50) } });
  const until = (MODE: string, test: ReturnType<typeof t>, ...body: Array<ReturnType<typeof t>>) => block('controls_whileUntil', { fields: { MODE }, inputs: { BOOL: test }, do: { DO: body } });
  const millis = () => block('tariro_millis');
  const vars = [{ id: 'x', name: 'presses' }];

  const DONE: Record<string, { ws: WorkspaceJson; board?: BoardDefinition }> = {
    'say-hello': { ws: workspace([program(say(t('Hello')), forever(say(millis()), wait(1)))]) },
    potentiometer: { ws: workspace([program(forever(block('basic_led_brightness', { fields: { PIN: '3' }, inputs: { LEVEL: level('POT') } })))]) },
    sos: { ws: workspace([program(forever(flash(0.2), flash(0.6), flash(0.2), wait(2)))]) },
    'mix-colours': { ws: workspace([program(forever(colour(255, 0, 0), wait(1), colour(0, 255, 0), wait(1), colour(255, 255, 0), wait(1)))]) },
    'play-a-tune': { ws: workspace([program(tone(262), wait(0.5), tone(330), wait(0.5), tone(392), wait(0.5), forever())]) },
    'night-light': { ws: workspace([program(forever(when(less(level('LDR'), 40), [led('13', true)], [led('13', false)])))]) },
    'parking-sensor': { ws: workspace([program(forever(when(less(cm(), 20), [buzzer(true, '10')], [buzzer(false, '10')]), wait(0.1)))]) },
    'motion-alarm': { ws: workspace([program(forever(when(block('sensor_detect', { fields: { SENSOR: 'PIR', PIN: '2' } }), [buzzer(true), wait(0.5), buzzer(false), wait(0.5)])))]) },
    'water-the-plant': {
      board: tariro,
      ws: workspace([program(forever(when(less(level('SOIL'), 30), [block('tariro_motor_run', { fields: { MOTOR: 'B', DIRECTION: 'FORWARD' }, inputs: { SPEED: n(50) } }), wait(2), block('tariro_motor_stop', { fields: { MOTOR: 'B' } })]), wait(10)))]),
    },
    'weather-station': { ws: workspace([program(block('lcd_setup', { fields: { ADDR: '0x27' } }), forever(lcd('0', dht('TEMP')), lcd('1', dht('HUM')), wait(2)))]) },
    'servo-wave': { ws: workspace([program(forever(servo(n(30)), wait(1), servo(n(150)), wait(1)))]) },
    'knob-servo': { ws: workspace([program(forever(servo(block('tariro_map', { inputs: { VALUE: level('POT'), FROM_LOW: n(0), FROM_HIGH: n(100), TO_LOW: n(0), TO_HIGH: n(180) } })), wait(0.05)))]) },
    'count-presses': {
      ws: workspace([program(set('x', n(0)), forever(when(pressed(), [block('math_change', { fields: { VAR: { id: 'x' } }, inputs: { DELTA: n(1) } }), say(v('x')), until('WHILE', pressed(), wait(0.02))])))], vars),
    },
    'own-block': {
      ws: workspace([
        program(forever(block('procedures_callnoreturn', { extraState: { name: 'flash' } }), block('procedures_callnoreturn', { extraState: { name: 'flash' } }), wait(1))),
        block('procedures_defnoreturn', { fields: { NAME: 'flash' }, do: { STACK: [led('13', true), wait(0.2), led('13', false), wait(0.2)] } }),
      ]),
    },
    'reaction-game': {
      ws: workspace(
        [
          program(
            forever(
              led('13', false),
              block('tariro_wait_seconds', { inputs: { SECONDS: block('math_random_int', { inputs: { FROM: n(2), TO: n(5) } }) } }),
              led('13', true),
              set('x', millis()),
              until('UNTIL', pressed()),
              say(block('math_arithmetic', { fields: { OP: 'MINUS' }, inputs: { A: millis(), B: v('x') } })),
            ),
          ),
        ],
        vars,
      ),
    },
    'avoid-walls': { board: tariro, ws: workspace([program(forever(when(less(cm(), 25), [drive('SPIN_LEFT'), wait(0.4)], [drive('FORWARD')])))]) },
    'follow-a-line': { board: tariro, ws: workspace([program(forever(block('auto_follow_line', { fields: { LEFT: '10', RIGHT: '11' }, inputs: { SPEED: n(40) } })))]) },
  };

  it('every lesson is finished by some program here', () => {
    expect(LESSONS.map((l) => l.id).sort()).toEqual([...Object.keys(DONE), 'blink', 'led-circuit', 'button', 'traffic-lights', 'drive-tariro', 'find-the-fault'].sort());
    expect(new Set(LESSONS.map((l) => l.id)).size).toBe(LESSONS.length);
  });

  for (const [id, { ws, board = uno }] of Object.entries(DONE))
    it(`${id}: its finished program, built on the workbench and run, completes it`, () => {
      const lesson = lessonById(id)!;
      const p = lessonProgress(lesson, state(ws, board, { bench: true, events: ['ledLit', 'simulated', 'verified'] }));
      expect(p.steps.map((s, i) => lesson.steps[i]!.checks.filter((_, j) => !s.checks[j]).map((c) => c.text))).toEqual(lesson.steps.map(() => []));
      expect(p.complete).toBe(true);
      // An empty project has done none of its program.
      expect(lessonProgress(lesson, state(workspace([program(forever())]), uno)).complete).toBe(false);
      expect(generateArduino(ws, board, registry).warnings.map((w) => w.message)).toEqual([]);
    });

  it('finding the fault: the check notices the missing wire, and the mended circuit is clean', () => {
    const lesson = lessonById('find-the-fault')!;
    const good = state(blink, uno, { bench: true, events: ['ledLit'] });
    expect(lessonProgress(lesson, good).steps.map((s) => s.done)).toEqual([true, false, true]);
    const broken = { ...good.layout!, wires: good.layout!.wires.filter((w) => w.from !== 'pin:GND' && w.to !== 'pin:GND') };
    const bad: LessonState = { ...good, layout: broken, wiring: checkWiring(good.pins, broken, uno) };
    expect(lessonProgress(lesson, bad).steps.map((s) => s.done)).toEqual([true, true, false]);
    expect(lessonProgress(lesson, good, new Set([0, 1])).complete).toBe(true);
  });
});
