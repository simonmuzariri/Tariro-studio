/**
 * Computer vision, AI and machine learning that reach the hardware: the computer sees or listens
 * (OpenCV in Tariro Vision, a TensorFlow image model, body pose, the microphone) and the board
 * moves a servo, lights LEDs or sounds a buzzer; or the board itself runs a model trained on its
 * own sensors' readings.
 *
 * The Stage examples drive the board over the live link (USB or Bluetooth); the machine learning
 * ones are uploaded and run on the board with no computer.
 *
 * Wiring used throughout (all changeable in the blocks): servo signal on pin 2, an RGB LED on
 * pins 3 (red), 10 (green) and 11 (blue), LEDs on pins 10 and 13, a buzzer on pin 12: pins that both
 * the Tariro board and an Arduino Uno have on their headers.
 */
import { defaultStage, newImageModel, type BlockJson, type DataModel, type ImageModel, type Stage } from '@tariro-studio/core';
import type { ExampleProject } from './examples.js';
import { block, forever, n, program, workspace } from './build.js';

type S = Record<string, unknown>;
let counter = 0;
const sid = (k: string) => `${k}-v${++counter}`;
const blk = (type: string, extra: S = {}): S => ({ type, id: sid(type), ...extra });
const num = (x: number) => ({ shadow: { type: 'math_number', id: sid('n'), fields: { NUM: x } } });
const txt = (x: string) => ({ shadow: { type: 'text', id: sid('t'), fields: { TEXT: x } } });
function seq(...bs: S[]): S {
  for (let i = bs.length - 2; i >= 0; i--) bs[i]!['next'] = { block: bs[i + 1] };
  return bs[0]!;
}
const say = (text: string) => blk('cs_say', { inputs: { TEXT: txt(text) } });
const sayValue = (value: S) => blk('cs_say', { inputs: { TEXT: { ...txt(''), block: value } } });
const pause = (s: number) => blk('cs_wait', { inputs: { SECS: num(s) } });
const servo = (angle: number | S) => blk('act_servo', { fields: { PIN: '2' }, inputs: { ANGLE: typeof angle === 'number' ? num(angle) : { ...num(90), block: angle } } });
const rgb = (r: number, g: number, b: number) => blk('act_rgb_led', { fields: { R: '3', G: '10', B: '11' }, inputs: { RV: num(r), GV: num(g), BV: num(b) } });
const led = (pin: string, on: boolean) => blk('basic_led', { fields: { PIN: pin, STATE: on ? 'ON' : 'OFF' } });
const buzzer = (on: boolean) => blk('basic_buzzer', { fields: { PIN: '12', STATE: on ? 'ON' : 'OFF' } });
const numBlock = (x: number) => blk('math_number', { fields: { NUM: x } });
const compare = (op: string, a: S, b: S) => blk('logic_compare', { fields: { OP: op }, inputs: { A: { block: a }, B: { block: b } } });
const and = (a: S, b: S) => blk('logic_operation', { fields: { OP: 'AND' }, inputs: { A: { block: a }, B: { block: b } } });
const arith = (op: string, a: S, b: S) => blk('math_arithmetic', { fields: { OP: op }, inputs: { A: { block: a }, B: { block: b } } });
/** if … else if … (else …) */
function choose(branches: Array<[S, S[]]>, otherwise?: S[]): S {
  return blk('controls_if', {
    extraState: { elseIfCount: branches.length - 1, hasElse: !!otherwise },
    inputs: Object.fromEntries([
      ...branches.flatMap(([cond, body], i) => [
        [`IF${i}`, { block: cond }],
        [`DO${i}`, { block: seq(...body) }],
      ]),
      ...(otherwise ? [['ELSE', { block: seq(...otherwise) }]] : []),
    ]),
  });
}

/** A stage whose sprite runs `start`, then `body` forever, after the green flag. */
function stageProgram(start: S[], body: S[], backdrops = ['plain', 'grid']): Stage {
  const s = defaultStage();
  s.backdrops = backdrops;
  s.sprites[0]!.workspace = {
    blocks: {
      languageVersion: 0,
      blocks: [{ ...blk('cs_when_flag'), x: 30, y: 30, next: { block: seq(...start, blk('cs_forever', { inputs: { DO: { block: seq(...body) } } })) } }],
    },
  };
  return s;
}

const LIVE =
  ' The computer does the seeing and sends each move to the board over USB (or Bluetooth): choose its port with Connect and click the green flag; the first time, the Stage offers to install the live firmware.';

// ───────── OpenCV (Tariro Vision): no training ─────────

const seen = (what: string) => blk('cv_seen', { fields: { WHAT: what } });

/** Colour sorter: a servo points a chute at the bin for the colour the camera sees; the RGB LED shows it. */
const colourSorter = stageProgram(
  [blk('cv_start', { fields: { PRESET: 'targets' } }), say('Show me something red, green or blue')],
  [
    choose(
      [
        [seen('red'), [servo(30), rgb(255, 0, 0), say('Red: left bin')]],
        [seen('green'), [servo(90), rgb(0, 255, 0), say('Green: middle bin')]],
        [seen('blue'), [servo(150), rgb(0, 0, 255), say('Blue: right bin')]],
      ],
      [rgb(0, 0, 0), say('Waiting for something to sort')],
    ),
    pause(0.1),
  ],
);

/** Tracker: the servo turns to keep the red ball in the middle of the picture (a pan camera or a turret). */
const ballX = () => blk('cv_property', { fields: { PROP: 'x', WHAT: 'red ball' } });
const tracker = stageProgram(
  [blk('cv_start', { fields: { PRESET: 'balls' } }), servo(90)],
  [
    choose(
      [[seen('red ball'), [servo(arith('MINUS', numBlock(90), arith('DIVIDE', ballX(), numBlock(4)))), led('13', true), sayValue(ballX())]]],
      [led('13', false), say('Looking for the red ball…')],
    ),
    pause(0.05),
  ],
);

/** Marker key: ArUco marker 7 opens the door (a servo); any other marker sounds the buzzer. */
const markerDoor = stageProgram(
  [blk('cv_start', { fields: { PRESET: 'markers' } }), servo(0), say('Show your key: marker 7')],
  [
    choose(
      [
        [seen('marker 7'), [servo(100), led('10', true), led('13', false), say('Welcome! The door is open'), pause(3), servo(0), led('10', false), say('Door closed')]],
        [compare('GT', blk('cv_marker_number'), numBlock(-1)), [led('13', true), buzzer(true), say('Wrong key'), pause(0.4), buzzer(false), pause(1), led('13', false)]],
      ],
      [say('Show your key: marker 7')],
    ),
    pause(0.1),
  ],
);

// ───────── AI vision and listening ─────────

/** Recycling sorter: a TensorFlow image model learns plastic, paper, metal (and an empty tray). */
const recyclingModel: ImageModel = {
  ...newImageModel(),
  classes: [
    { id: 'class-1', name: 'Plastic', samples: [] },
    { id: 'class-2', name: 'Paper', samples: [] },
    { id: 'class-3', name: 'Metal', samples: [] },
    { id: 'class-4', name: 'Empty', samples: [] },
  ],
};
const aiSees = (cls: string) => blk('ai_is', { fields: { CLASS: cls } });
const recycling = stageProgram(
  [blk('ai_video', { fields: { MODE: 'ON' } }), servo(90)],
  [
    choose(
      [
        [aiSees('Plastic'), [servo(30), rgb(255, 255, 0), say('Plastic')]],
        [aiSees('Paper'), [servo(90), rgb(0, 0, 255), say('Paper')]],
        [aiSees('Metal'), [servo(150), rgb(255, 255, 255), say('Metal')]],
      ],
      [rgb(0, 0, 0), say('Put something on the tray')],
    ),
    pause(0.2),
  ],
);

/** Raise a hand: body pose (no training) switches a light: right hand up for on, left hand up for off. */
const poseY = (point: string) => blk('ai_pose_y', { fields: { POINT: point } });
const handLight = stageProgram(
  [blk('ai_video', { fields: { MODE: 'ON' } }), say('Raise your right hand to switch the light on')],
  [
    choose([
      [and(blk('ai_body_seen'), compare('GT', poseY('right wrist'), poseY('nose'))), [led('13', true), say('Lights on')]],
      [and(blk('ai_body_seen'), compare('GT', poseY('left wrist'), poseY('nose'))), [led('13', false), say('Lights off')]],
    ]),
    pause(0.1),
  ],
);

/** Classroom noise meter: the microphone's loudness as a traffic light, and the buzzer when it is too loud. */
const loud = () => blk('ai_loudness');
const noiseMeter = stageProgram(
  [say('Listening…')],
  [
    choose(
      [
        [compare('LT', loud(), numBlock(40)), [rgb(0, 255, 0), buzzer(false), sayValue(loud())]],
        [compare('LT', loud(), numBlock(70)), [rgb(255, 160, 0), buzzer(false), sayValue(loud())]],
      ],
      [rgb(255, 0, 0), say('Too loud! Shh…'), buzzer(true), pause(0.3), buzzer(false), pause(0.7)],
    ),
    pause(0.1),
  ],
);

// ───────── machine learning on the board's own sensors (runs with no computer) ─────────

const wait = (ms: number) => block('tariro_wait_ms', { inputs: { MS: n(ms) } });
const ifElse = (cond: BlockJson, then: BlockJson[], otherwise: BlockJson[]) =>
  block('controls_if', { extraState: { hasElse: true }, inputs: { IF0: cond }, do: { DO0: then, ELSE: otherwise } });
const boardRgb = (r: number, g: number, b: number) => block('act_rgb_led', { fields: { R: '3', G: '10', B: '11' }, inputs: { RV: n(r), GV: n(g), BV: n(b) } });
const boardBuzzer = (on: boolean) => block('basic_buzzer', { fields: { PIN: '12', STATE: on ? 'ON' : 'OFF' } });

/** Night light that learns: from the light sensor, the brightness the learner likes (a straight-line model). */
const nightModel: DataModel = { id: 'model-1', name: 'Brightness', kind: 'predict', inputs: [{ name: 'room light', pin: 'A0' }], degree: 1, rows: [] };
const nightLight = workspace([
  program(
    forever(
      block('basic_led_brightness', { fields: { PIN: '3' }, inputs: { LEVEL: block('ml_predict', { fields: { MODEL: 'model-1' } }) } }),
      wait(100),
    ),
  ),
]);

/** Weather alarm: a rain sensor and a light sensor; the model learns sunny, cloudy and raining. */
const weatherModel: DataModel = {
  id: 'model-1',
  name: 'Weather',
  kind: 'classify',
  inputs: [
    { name: 'rain', pin: 'A0' },
    { name: 'light', pin: 'A1' },
  ],
  classes: ['sunny', 'cloudy', 'raining'],
  rows: [],
};
const weatherIs = (cls: string) => block('ml_class_is', { fields: { MODEL: 'model-1', CLASS: cls } });
const weatherAlarm = workspace([
  program(
    forever(
      ifElse(weatherIs('raining'), [boardRgb(0, 0, 255), boardBuzzer(true), wait(200), boardBuzzer(false), wait(800)], [
        ifElse(weatherIs('cloudy'), [boardRgb(120, 120, 120)], [boardRgb(255, 200, 0)]),
        wait(500),
      ]),
    ),
  ),
]);

const stageExample = (e: Omit<ExampleProject, 'workspace' | 'opensIn' | 'boards'>): ExampleProject => ({
  boards: ['tariro', 'arduino-uno'],
  workspace: workspace([program()]),
  opensIn: 'stage',
  ...e,
});

export const VISION_EXAMPLES: ExampleProject[] = [
  stageExample({
    name: 'cv-colour-sorter',
    title: 'OpenCV colour sorter',
    description: `OpenCV finds red, green or blue things in the camera picture. A servo on pin 2 points a chute at the bin for that colour and an RGB LED (pins 3, 10, 11) shows it. No training needed.${LIVE}`,
    kit: 'Robotics',
    stage: colourSorter,
  }),
  stageExample({
    name: 'cv-ball-tracker',
    title: 'OpenCV tracker: a servo follows the ball',
    description: `OpenCV finds a red ball and the servo on pin 2 turns to keep it in the middle of the picture, like a camera that follows a player or a turret. The LED on pin 13 lights while the ball is locked on.${LIVE}`,
    kit: 'Robotics',
    stage: tracker,
  }),
  stageExample({
    name: 'cv-marker-door',
    title: 'OpenCV marker key: open the door',
    description: `Print ArUco marker 7 (Tariro Vision → Markers) as the key. Shown to the camera, the servo on pin 2 opens the door and the green LED (pin 10) lights; any other marker is the wrong key: red LED (pin 13) and the buzzer (pin 12).${LIVE}`,
    kit: 'IoT',
    bench: { ledColours: { '10': 'green', '13': 'red' } },
    stage: markerDoor,
  }),
  stageExample({
    name: 'ai-recycling-sorter',
    title: 'AI recycling sorter (TensorFlow)',
    description: `Teach the image model "Plastic", "Paper", "Metal" and "Empty" with pictures of real rubbish on your tray (Teach AI). The servo on pin 2 tips each piece towards its bin and the RGB LED shows the kind.${LIVE}`,
    kit: 'Robotics',
    stage: recycling,
    ai: recyclingModel,
  }),
  stageExample({
    name: 'ai-hand-light',
    title: 'AI body pose: raise your hand for the light',
    description: `The camera finds your body (no training). Raise your right hand above your head and the light on pin 13 comes on; your left hand switches it off. Use a relay module on pin 13 for a real lamp.${LIVE}`,
    kit: 'IoT',
    stage: handLight,
  }),
  stageExample({
    name: 'ai-noise-meter',
    title: 'AI noise meter for the classroom',
    description: `The computer's microphone measures how loud the room is. The RGB LED (pins 3, 10, 11) is green when it is quiet, orange when it gets loud, and red with a beep from the buzzer (pin 12) when it is too loud.${LIVE}`,
    kit: 'IoT',
    stage: noiseMeter,
  }),
  {
    name: 'ml-night-light',
    title: 'Machine learning night light',
    description:
      'A light sensor on A0 and an LED on pin 3. In Machine learning (the ML button), record a few readings with the brightness you want for each (dark room: 100, dusk: 50, daylight: 0) and train: the board then sets the LED itself, on its own, with no computer.',
    kit: 'IoT',
    boards: ['tariro', 'arduino-uno'],
    extensions: ['ml'],
    dataModels: [nightModel],
    workspace: nightLight,
  },
  {
    name: 'ml-weather-alarm',
    title: 'Machine learning weather alarm',
    description:
      'A rain sensor on A0 and a light sensor on A1. In Machine learning, record what "sunny", "cloudy" and "raining" read like outside and train; the board shows the weather on the RGB LED (pins 3, 10, 11) and beeps (pin 12) when it rains.',
    kit: 'IoT',
    boards: ['tariro', 'arduino-uno'],
    extensions: ['ml'],
    dataModels: [weatherModel],
    workspace: weatherAlarm,
  },
];
