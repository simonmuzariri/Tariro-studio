/**
 * The lessons that ship with Tariro Studio (Phase 9a). Original text, written for learners new to
 * electronics and block programming. Each step is checked from the open project, offline.
 */
import { MORE_LESSONS } from './catalog-more.js';
import { LESSON_TOPICS, type Lesson, type LessonCheck } from './lessons.js';

const forever = (text = 'A “forever” block') => ({ kind: 'block', type: 'tariro_forever', text }) as const;
/** "set pin N to HIGH/LOW" or the LED block, inside forever. */
const ledOn = (pin: string, inside = 'tariro_forever'): LessonCheck => ({
  kind: 'any',
  text: `Pin ${pin} turned on inside “forever”`,
  of: [
    { kind: 'block', type: 'io_digital_write', fields: { PIN: pin, STATE: 'HIGH' }, inside, text: '' },
    { kind: 'block', type: 'basic_led', fields: { PIN: pin, STATE: 'ON' }, inside, text: '' },
  ],
});
const ledOff = (pin: string, inside = 'tariro_forever'): LessonCheck => ({
  kind: 'any',
  text: `Pin ${pin} turned off inside “forever”`,
  of: [
    { kind: 'block', type: 'io_digital_write', fields: { PIN: pin, STATE: 'LOW' }, inside, text: '' },
    { kind: 'block', type: 'basic_led', fields: { PIN: pin, STATE: 'OFF' }, inside, text: '' },
  ],
});
const waits = (n: number): LessonCheck => ({
  kind: 'any',
  text: `${n} “wait” blocks inside “forever”`,
  of: [
    { kind: 'block', type: 'tariro_wait_seconds', inside: 'tariro_forever', atLeast: n, text: '' },
    { kind: 'block', type: 'tariro_wait_ms', inside: 'tariro_forever', atLeast: n, text: '' },
  ],
});

const FIRST_LESSONS: Lesson[] = [
  {
    id: 'blink',
    topic: 'First steps',
    title: 'Make an LED blink',
    summary: 'Your first program: turn the LED on pin 13 on and off, and watch it blink in the simulator.',
    level: 'starter',
    minutes: 10,
    boards: [],
    steps: [
      {
        title: 'Repeat forever',
        text: 'Programs on a board usually run in a loop. A new project already has “forever” inside “when board starts up”; if yours does not, drag one in from Control.',
        checks: [forever()],
      },
      {
        title: 'Turn the LED on',
        text: 'From Pins, put “set pin 13 to HIGH” inside “forever”. Pin 13 has an LED on most boards.',
        hint: 'HIGH means on (5 volts); LOW means off.',
        checks: [ledOn('13')],
      },
      {
        title: 'Wait, then turn it off',
        text: 'Add “wait 1 seconds” (from Control), then “set pin 13 to LOW”, then another “wait 1 seconds”. Without the waits it would blink too fast to see.',
        checks: [ledOff('13'), waits(2)],
      },
      {
        title: 'Try it in the simulator',
        text: 'Open the Simulator tab on the right and press Run. Watch the LED blink.',
        checks: [{ kind: 'event', event: 'ledLit', text: 'The simulator lit the LED' }],
      },
    ],
  },
  {
    id: 'led-circuit',
    topic: 'First steps',
    title: 'Build the LED circuit on the workbench',
    summary: 'Build a real LED circuit on the 3D breadboard: pin 13, a resistor, an LED and GND.',
    level: 'starter',
    minutes: 15,
    boards: [],
    steps: [
      {
        title: 'A program that blinks pin 13',
        text: 'Start from the Blink lesson’s program (File → Examples → Blink an LED, or your own).',
        checks: [ledOn('13'), ledOff('13')],
      },
      {
        title: 'Board, breadboard, LED and resistor',
        text: 'Press Workbench. Put the board and the breadboard on the bench, then add an LED and a resistor.',
        checks: [{ kind: 'bench', parts: { led: 1, resistor: 1 }, text: 'An LED and a resistor on the breadboard' }],
      },
      {
        title: 'Wire it',
        text: 'Use the Wire tool: pin 13 to the resistor, the resistor to the LED’s long leg (+), and the LED’s short leg (−) to GND. Parts in the same column of five are joined.',
        hint: 'Select a part to see where each leg is joined; “Wire to…” next to a leg adds a wire for you.',
        checks: [
          { kind: 'wire', pin: '13', text: 'A wire from pin 13' },
          { kind: 'wire', pin: 'GND', text: 'A wire to GND' },
        ],
      },
      {
        title: 'Nothing wrong in the circuit',
        text: 'The circuit check looks for LEDs in backwards, missing resistors and pins with nothing on them. Fix what it finds.',
        checks: [{ kind: 'clean', text: 'The circuit check finds nothing wrong' }],
      },
      {
        title: 'Run it',
        text: 'Press Run on the workbench. The LED on the breadboard should blink.',
        checks: [{ kind: 'event', event: 'ledLit', text: 'The LED lit on the workbench' }],
      },
    ],
  },
  {
    id: 'button',
    topic: 'First steps',
    title: 'A button that switches the LED',
    summary: 'Read a push button and light the LED only while it is pressed.',
    level: 'starter',
    minutes: 15,
    boards: [],
    steps: [
      {
        title: 'Read the button',
        text: 'From Control, put “if … else” inside “forever”. From Basic Components, put “button on pin 2 is pressed” into its condition.',
        checks: [
          { kind: 'block', type: 'controls_if', inside: 'tariro_forever', text: 'An “if” block inside “forever”' },
          { kind: 'block', type: 'sensor_button_pressed', fields: { PIN: '2' }, inside: 'tariro_forever', text: '“button on pin 2 is pressed” inside “forever”' },
        ],
        hint: 'The reading has to be inside “forever”: read once at the start, the button would never be noticed.',
      },
      {
        title: 'Light the LED while pressed',
        text: 'In “then”, turn pin 13 on; in “else”, turn it off.',
        checks: [ledOn('13', 'controls_if'), ledOff('13', 'controls_if')],
      },
      {
        title: 'Build it',
        text: 'On the workbench add a push button across the centre gap, wire one leg to pin 2 and the other to GND, and build the LED circuit on pin 13.',
        checks: [
          { kind: 'bench', parts: { button: 1, led: 1, resistor: 1 }, text: 'A button, an LED and a resistor' },
          { kind: 'wire', pin: '2', text: 'A wire from pin 2' },
          { kind: 'clean', text: 'The circuit check finds nothing wrong' },
        ],
      },
      {
        title: 'Press it',
        text: 'Run it and press the button (click it on the bench, or in the circuit diagram).',
        checks: [{ kind: 'event', event: 'ledLit', text: 'The LED lit' }],
      },
    ],
  },
  {
    id: 'traffic-lights',
    topic: 'Light and sound',
    title: 'Traffic lights',
    summary: 'Three LEDs on three pins, switched in turn: green, yellow, red.',
    level: 'intermediate',
    minutes: 20,
    boards: [],
    steps: [
      {
        title: 'Three lights',
        text: 'Use three pins (for example 10, 11 and 12), one for each light. Turn each on and off inside “forever”.',
        checks: [{ kind: 'outputs', count: 3, text: 'Three different pins used as outputs' }, forever()],
      },
      {
        title: 'Timing',
        text: 'Give each light a wait: green for a few seconds, yellow for one, red for a few.',
        checks: [waits(3)],
      },
      {
        title: 'Watch them change',
        text: 'Run it in the simulator (or build it on the workbench).',
        checks: [{ kind: 'event', event: 'ledLit', text: 'The lights lit in the simulator' }],
      },
    ],
  },
  {
    id: 'drive-tariro',
    topic: 'Robots',
    title: 'Drive the Tariro robot',
    summary: 'Make the robot drive forward for two seconds and stop.',
    level: 'starter',
    minutes: 15,
    boards: ['tariro'],
    steps: [
      {
        title: 'Choose the Tariro',
        text: 'Under Board, choose Tariro Robotics.',
        checks: [{ kind: 'board', ids: ['tariro'], text: 'The project is for the Tariro' }],
      },
      {
        title: 'Drive and stop',
        text: 'From the Tariro category, use “drive forward at 60 % speed”, then “wait 2 seconds”, then “stop motor A and B”, in “when board starts up” (not in “forever”, so it drives only once).',
        checks: [
          { kind: 'block', type: 'tariro_drive', text: 'A “drive” block' },
          { kind: 'block', type: 'tariro_motor_stop', text: 'A “stop motor” block' },
        ],
      },
      {
        title: 'Check it compiles',
        text: 'Press Verify. The program is turned into C++ and checked, without a robot.',
        checks: [{ kind: 'event', event: 'verified', text: 'The program compiled' }],
      },
      {
        title: 'Upload it to the robot',
        text: 'With the robot connected by USB and on the floor (not the table), press Upload. Keep a hand near it the first time.',
        optional: true,
        checks: [{ kind: 'event', event: 'uploaded', text: 'The program was uploaded' }],
      },
    ],
  },
];

/** Every lesson, by topic and from easy to harder within each. */
export const LESSONS: Lesson[] = LESSON_TOPICS.flatMap((topic) => [...FIRST_LESSONS, ...MORE_LESSONS].filter((l) => l.topic === topic));

export const lessonById = (id: string): Lesson | undefined => LESSONS.find((l) => l.id === id);
