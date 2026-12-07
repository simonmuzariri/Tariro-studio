/**
 * Examples for the beginner's smart-driving blocks (wheel encoders and an ultrasonic sensor), for the
 * AI robot car that sees through a phone (the phone camera link, Tariro Vision and TensorFlow
 * models on the computer, the robot driven over its USB or Bluetooth link) and for plant care.
 *
 * Upload-mode examples are golden programs like every other (snapshot-compared and compiled);
 * Stage-mode ones run on the computer, which does the seeing and sends the robot its moves.
 */
import { defaultStage, newImageModel, type CircuitLayout, type DataModel, type ImageModel, type Stage } from '@tariro-studio/core';
import type { ExampleProject } from './examples.js';
import { block, forever, n, program, set, t, v, wait, workspace } from './build.js';

type BJ = ReturnType<typeof block>;
const cmp = (op: string, a: BJ, b: BJ) => block('logic_compare', { fields: { OP: op }, inputs: { A: a, B: b } });
const and = (a: BJ, b: BJ) => block('logic_operation', { fields: { OP: 'AND' }, inputs: { A: a, B: b } });
const ifThen = (cond: BJ, then: BJ[], otherwise?: BJ[]) =>
  block('controls_if', {
    ...(otherwise ? { extraState: { hasElse: true } } : {}),
    inputs: { IF0: cond },
    do: { DO0: then, ...(otherwise ? { ELSE: otherwise } : {}) },
  });
const join = (...parts: BJ[]) =>
  block('text_join', {
    extraState: { itemCount: parts.length },
    inputs: Object.fromEntries(parts.map((p, i) => [`ADD${i}`, p])),
  });
const println = (value: BJ) =>
  block('serial_print', {
    fields: { MODE: 'println' },
    inputs: { VALUE: value },
  });
const arith = (op: string, a: BJ, b: BJ) => block('math_arithmetic', { fields: { OP: op }, inputs: { A: a, B: b } });
const repeat = (times: number, ...body: BJ[]) =>
  block('controls_repeat_ext', {
    inputs: { TIMES: n(times) },
    do: { DO: body },
  });

// ───────── smart driving ─────────

/** "My robot has wheel encoders", wired as the sensing car on the workbench: left on 2, right on 3 (the interrupt pins). */
const robotSetup = () =>
  block('robot_setup', {
    fields: { HAS: 'YES', LEFT: '2', RIGHT: '3' },
    inputs: { SLOTS: n(20), WHEEL: n(65), TRACK: n(12.6) },
  });
const move = (dir: 'FORWARD' | 'BACKWARD', amount: number, speed: number, unit: 'CM' | 'SECONDS' = 'CM') =>
  block('robot_move', {
    fields: { DIR: dir, UNIT: unit },
    inputs: { AMOUNT: n(amount), SPEED: n(speed) },
  });
const turn = (dir: 'LEFT' | 'RIGHT', deg: number, speed = 40) =>
  block('robot_turn', {
    fields: { DIR: dir },
    inputs: { DEG: n(deg), SPEED: n(speed) },
  });
const keepMoving = (speed: number) =>
  block('robot_go', {
    fields: { DIR: 'FORWARD' },
    inputs: { SPEED: n(speed) },
  });
const stop = () => block('robot_stop');
/** The ultrasonic sensor on the car's bumper: TRIG on 12, ECHO on 13. */
const distance = () => block('sensor_ultrasonic_cm', { fields: { TRIG: '12', ECHO: '13' } });

/** The sensing robot car on the workbench: wheel encoders on 2 and 3, the ultrasonic sensor on 12 and 13, a wall 50 cm ahead. */
const sensorCar = (): CircuitLayout => ({
  version: 1,
  board: true,
  parts: [
    {
      id: 'car',
      kind: 'chassis',
      row: 0,
      col: 1,
      rotation: 0,
      encoders: { left: '2', right: '3', slots: 20 },
      sonar: { trig: '12', echo: '13' },
    },
    {
      id: 'motor-left',
      kind: 'dc-motor',
      row: 0,
      col: 1,
      rotation: 0,
      terminal: 'A',
    },
    {
      id: 'motor-right',
      kind: 'dc-motor',
      row: 0,
      col: 1,
      rotation: 0,
      terminal: 'B',
    },
  ],
  wires: [],
});

const smartSquare: ExampleProject = {
  name: 'smart-square',
  title: 'Smart car: drive a perfect square',
  description:
    'Four sides of 30 cm and four right turns. "My robot has wheel encoders" makes every move measure both wheels and keep them level, so the square closes even if one motor is weaker. Try it with "has no" to see the difference.',
  kit: 'Robotics',
  boards: ['tariro'],
  layout: sensorCar(),
  workspace: workspace([program(robotSetup(), repeat(4, move('FORWARD', 30, 50), turn('RIGHT', 90)), println(t('Square done')))]),
};

const smartThereAndBack: ExampleProject = {
  name: 'smart-there-and-back',
  title: 'Smart car: there and back again',
  description: 'Drives 40 cm, turns round (180 degrees) and drives back to where it started. The wheel encoders measure the distance and the turn.',
  kit: 'Robotics',
  boards: ['tariro'],
  layout: sensorCar(),
  workspace: workspace([program(robotSetup(), move('FORWARD', 40, 50), turn('LEFT', 180), move('FORWARD', 40, 50), turn('LEFT', 180), println(t('Home again')))]),
};

const smartPark: ExampleProject = {
  name: 'smart-park',
  title: 'Smart car: park 10 cm from the wall',
  description:
    'The ultrasonic sensor measures how far the wall is; the wheel encoders then drive exactly that distance minus 10 cm, in a straight line. Sensors working together, as on a real self-parking car.',
  kit: 'Robotics',
  boards: ['tariro'],
  layout: sensorCar(),
  workspace: workspace(
    [
      program(
        robotSetup(),
        set('wall', distance()),
        println(join(t('Wall is '), v('wall'), t(' cm away'))),
        // Drive the measured distance minus 10 cm.
        ifThen(cmp('GT', v('wall'), n(10)), [
          block('robot_move', {
            fields: { DIR: 'FORWARD', UNIT: 'CM' },
            inputs: { AMOUNT: arith('MINUS', v('wall'), n(10)), SPEED: n(40) },
          }),
        ]),
        println(join(t('Parked: '), distance(), t(' cm from the wall'))),
      ),
    ],
    [{ id: 'wall', name: 'wall' }],
  ),
};
const smartExplorer: ExampleProject = {
  name: 'smart-explorer',
  title: 'Smart car: explore and turn away from walls',
  description:
    'Keeps moving forward in a straight line (the encoders balance the wheels all the time). When the ultrasonic sensor sees something nearer than 20 cm it stops, backs up 10 cm and turns right, then carries on.',
  kit: 'Robotics',
  boards: ['tariro'],
  layout: sensorCar(),
  workspace: workspace([
    program(
      robotSetup(),
      forever(
        ifThen(and(cmp('GT', distance(), n(0)), cmp('LT', distance(), n(20))), [stop(), move('BACKWARD', 10, 40), turn('RIGHT', 90)], [keepMoving(50)]),
        block('tariro_wait_ms', { inputs: { MS: n(60) } }),
      ),
    ),
  ]),
};

// ───────── the AI robot car: the phone sees, the computer thinks, the robot drives ─────────

type S = Record<string, unknown>;
let counter = 0;
const sid = (k: string) => `${k}-s${++counter}`;
const blk = (type: string, extra: S = {}): S => ({
  type,
  id: sid(type),
  ...extra,
});
const num = (x: number) => ({
  shadow: { type: 'math_number', id: sid('n'), fields: { NUM: x } },
});
const txt = (x: string) => ({
  shadow: { type: 'text', id: sid('t'), fields: { TEXT: x } },
});
function seq(...bs: S[]): S {
  for (let i = bs.length - 2; i >= 0; i--) bs[i]!['next'] = { block: bs[i + 1] };
  return bs[0]!;
}
const drive = (moveTo: string, speed: number) =>
  blk('tariro_drive', {
    fields: { MOVE: moveTo },
    inputs: { SPEED: num(speed) },
  });
const halt = () => blk('robot_stop');
const say = (text: string) => blk('cs_say', { inputs: { TEXT: txt(text) } });
const pause = (s: number) => blk('cs_wait', { inputs: { SECS: num(s) } });
const prop = (p: string, what: string) => blk('cv_property', { fields: { PROP: p, WHAT: what } });
const seen = (what: string) => blk('cv_seen', { fields: { WHAT: what } });
const lt = (a: S, b: S) =>
  blk('logic_compare', {
    fields: { OP: 'LT' },
    inputs: { A: { block: a }, B: { block: b } },
  });
const gt = (a: S, b: S) =>
  blk('logic_compare', {
    fields: { OP: 'GT' },
    inputs: { A: { block: a }, B: { block: b } },
  });
const numBlock = (x: number) => blk('math_number', { fields: { NUM: x } });
const ifElse = (branches: Array<[S, S]>, otherwise?: S) =>
  blk('controls_if', {
    extraState: { elseIfCount: branches.length - 1, hasElse: !!otherwise },
    inputs: Object.fromEntries([
      ...branches.flatMap(([c, d], i) => [
        [`IF${i}`, { block: c }],
        [`DO${i}`, { block: d }],
      ]),
      ...(otherwise ? [['ELSE', { block: otherwise }]] : []),
    ]),
  });

/** A stage whose one sprite runs `body` forever after the green flag (after `start`). */
function stageProgram(start: S[], body: S[]): Stage {
  const s = defaultStage();
  s.backdrops = ['plain', 'grid'];
  s.sprites[0]!.workspace = {
    blocks: {
      languageVersion: 0,
      blocks: [
        {
          ...blk('cs_when_flag'),
          x: 30,
          y: 30,
          next: {
            block: seq(...start, blk('cs_forever', { inputs: { DO: { block: seq(...body) } } })),
          },
        },
      ],
    },
  };
  return s;
}

const PHONE_HOW =
  ' How it works: put a phone on the car as its camera (Camera settings → Phone camera, the phone and the computer on the same Wi-Fi or hotspot). The computer looks at each picture and sends the robot its moves over the USB cable or Bluetooth link (Connect).';

/** AI racing: Tariro Vision follows the track's line; the further the line is to one side, the harder the car turns. */
const racingStage = stageProgram(
  [blk('cv_start', { fields: { PRESET: 'line' } }), say('Racing!')],
  [
    ifElse(
      [
        [blk('logic_negate', { inputs: { BOOL: { block: seen('line') } } }), seq(halt(), say('Where is the track?'))],
        [lt(prop('x', 'line'), numBlock(-60)), drive('LEFT', 55)],
        [gt(prop('x', 'line'), numBlock(60)), drive('RIGHT', 55)],
      ],
      drive('FORWARD', 65),
    ),
    pause(0.03),
  ],
);

/**
 * TensorFlow racing: the learner drives the car round the track and records pictures from its
 * phone camera for each class ("Left", "Straight", "Right"); a TensorFlow image model learns them,
 * and the car then drives itself, as the first self-driving cars learned to.
 */
const raceModel: ImageModel = {
  ...newImageModel(),
  classes: [
    { id: 'class-1', name: 'Straight', samples: [] },
    { id: 'class-2', name: 'Left', samples: [] },
    { id: 'class-3', name: 'Right', samples: [] },
  ],
};
const aiIs = (cls: string) => blk('ai_is', { fields: { CLASS: cls } });
const tfRaceStage = stageProgram(
  [blk('ai_video', { fields: { MODE: 'ON' } })],
  [
    ifElse(
      [
        [aiIs('Straight'), drive('FORWARD', 60)],
        [aiIs('Left'), drive('LEFT', 50)],
        [aiIs('Right'), drive('RIGHT', 50)],
      ],
      seq(halt(), say('Not sure: stopping')),
    ),
    pause(0.05),
  ],
);

/**
 * Competition: find an object with a YOLO detector (loaded in Tariro Vision → Model) and drive to
 * it; when it is close, stop and say what was found. Any class the model knows can be the target.
 */
const findStage = stageProgram(
  [blk('cv_start', { fields: { PRESET: 'current' } })],
  [
    ifElse([
      [
        seen('bottle'),
        seq(
          blk('cv_steer', {
            fields: { WHAT: 'bottle' },
            inputs: { SPEED: num(40), STOP: num(40) },
          }),
        ),
      ],
      [blk('logic_boolean', { fields: { BOOL: 'TRUE' } }), seq(drive('SPIN_RIGHT', 30), say('Searching…'))],
    ]),
    pause(0.05),
  ],
);

/**
 * Pick and place: drive to the red block, close the gripper (a servo on pin 9), turn round, drive
 * to the green zone and let go. A typical robotics-competition task.
 */
const servo = (angle: number) => blk('act_servo', { fields: { PIN: '9' }, inputs: { ANGLE: num(angle) } });
const steerUntilClose = (what: string, width: number) =>
  blk('cs_repeat_until', {
    inputs: {
      COND: { block: gt(prop('w', what), numBlock(width)) },
      DO: {
        block: seq(
          ifElse(
            [
              [
                seen(what),
                blk('cv_steer', {
                  fields: { WHAT: what },
                  inputs: { SPEED: num(35), STOP: num(width) },
                }),
              ],
            ],
            drive('SPIN_LEFT', 30),
          ),
          pause(0.05),
        ),
      },
    },
  });
const pickStage: Stage = (() => {
  const s = defaultStage();
  s.backdrops = ['plain', 'grid'];
  s.sprites[0]!.workspace = {
    blocks: {
      languageVersion: 0,
      blocks: [
        {
          ...blk('cs_when_flag'),
          x: 30,
          y: 30,
          next: {
            block: seq(
              blk('cv_start', { fields: { PRESET: 'targets' } }),
              servo(90),
              say('Looking for the red block'),
              steerUntilClose('red', 35),
              halt(),
              servo(20),
              say('Got it!'),
              pause(0.5),
              drive('SPIN_RIGHT', 40),
              pause(1.2),
              say('Taking it to the green zone'),
              steerUntilClose('green', 45),
              halt(),
              servo(90),
              say('Delivered'),
              drive('BACKWARD', 40),
              pause(0.8),
              halt(),
            ),
          },
        },
      ],
    },
  };
  return s;
})();

/** Marker race: drive through gates marked with ArUco markers 1, 2 and 3, in order. */
const gate = (k: number) => [say(`Gate ${k}`), steerUntilClose(`marker ${k}`, 30), drive('FORWARD', 50), pause(0.6)];
const markerStage: Stage = (() => {
  const s = defaultStage();
  s.backdrops = ['plain', 'grid'];
  s.sprites[0]!.workspace = {
    blocks: {
      languageVersion: 0,
      blocks: [
        {
          ...blk('cs_when_flag'),
          x: 30,
          y: 30,
          next: {
            block: seq(blk('cv_start', { fields: { PRESET: 'markers' } }), ...gate(1), ...gate(2), ...gate(3), halt(), say('Finished!')),
          },
        },
      ],
    },
  };
  return s;
})();

// ───────── plants ─────────

/** The Tariro board runs the pump from its Motor B terminal (a small 3–6 V pump), and reads the soil sensor's AO on A0. */
const soil = () => block('sensor_analog_level', { fields: { SENSOR: 'SOIL', PIN: 'A0' } });
const pump = (on: boolean) =>
  on
    ? block('tariro_motor_run', {
        fields: { MOTOR: 'B', DIRECTION: 'FORWARD' },
        inputs: { SPEED: n(80) },
      })
    : block('tariro_motor_stop', { fields: { MOTOR: 'B' } });

const plantWatering: ExampleProject = {
  name: 'plant-watering',
  title: 'Automatic plant watering',
  description:
    'Reads the soil moisture sensor (AO on A0). When the soil is dry it runs the pump (on Motor B) for 2 seconds, then waits 10 seconds for the water to soak in before measuring again, so the pot never floods. It stops after 5 waterings in a row in case the tank is empty.',
  kit: 'IoT',
  boards: ['tariro'],
  workspace: workspace(
    [
      program(
        set('waterings', n(0)),
        forever(
          set('moisture', arith('MINUS', n(100), soil())),
          println(join(t('moisture '), v('moisture'), t(' %'))),
          ifThen(
            cmp('LT', v('moisture'), n(35)),
            [
              ifThen(
                cmp('LT', v('waterings'), n(5)),
                [println(t('Dry: watering')), pump(true), wait(2), pump(false), set('waterings', arith('ADD', v('waterings'), n(1))), wait(10)],
                [println(t('Still dry after 5 waterings: is the tank empty?')), wait(5)],
              ),
            ],
            [set('waterings', n(0)), wait(1)],
          ),
        ),
      ),
    ],
    [
      { id: 'moisture', name: 'moisture' },
      { id: 'waterings', name: 'waterings' },
    ],
  ),
};

/**
 * Automatic irrigation, laid out on a full-size breadboard so every part can be seen: from the left,
 * a 9 V battery in the board's battery terminal (it powers the motor driver that runs the pump),
 * the 16×2 I²C LCD (SDA on A4, SCL on A5), the soil moisture sensor in its plant pot (AO on A0)
 * and the tank of water with the mini pump, on the board's Motor B terminal (a pin alone cannot
 * power a pump). Its hose waters the pot.
 */
const irrigationLayout: CircuitLayout = {
  version: 1,
  board: true,
  breadboard: true,
  breadboardSize: 'full',
  parts: [
    { id: 'battery', kind: 'battery', row: 0, col: 1, rotation: 0, inTerminal: true },
    { id: 'lcd', kind: 'lcd', row: 0, col: 5, rotation: 0 },
    { id: 'soil', kind: 'soil-moisture', row: 0, col: 46, rotation: 0 },
    { id: 'pump', kind: 'water-pump', row: 0, col: 62, rotation: 0 },
  ],
  wires: [
    { id: 'w-dg', from: 'bb:b5', to: 'pin:GND', colour: '#212121' },
    { id: 'w-dv', from: 'bb:b6', to: 'pin:5V', colour: '#e53935' },
    { id: 'w-dd', from: 'bb:b7', to: 'pin:A4', colour: '#1e88e5' },
    { id: 'w-dc', from: 'bb:b8', to: 'pin:A5', colour: '#fdd835' },
    { id: 'w-sv', from: 'bb:b46', to: 'pin:5V', colour: '#e53935' },
    { id: 'w-sg', from: 'bb:b47', to: 'pin:GND', colour: '#212121' },
    { id: 'w-sa', from: 'bb:b49', to: 'pin:A0', colour: '#1e88e5' },
    { id: 'w-p1', from: 'bb:b62', to: 'pin:MB1', colour: '#e53935' },
    { id: 'w-p2', from: 'bb:b63', to: 'pin:MB2', colour: '#212121' },
  ],
};
/** The pump at a gentler speed: 50 % of the 9 V battery is about 4.5 V, inside a 3–5 V pump's rating. */
const pumpAt = (speed: number) => block('tariro_motor_run', { fields: { MOTOR: 'B', DIRECTION: 'FORWARD' }, inputs: { SPEED: n(speed) } });
const lcdRow = (text: BJ, row: '0' | '1') => block('lcd_print', { fields: { ROW: row }, inputs: { TEXT: text, COL: n(1) } });
const autoIrrigation: ExampleProject = {
  name: 'auto-irrigation',
  title: 'Automatic irrigation',
  description:
    "Shows how wet the soil is on the LCD. When the soil is dry (below 35 %) the pump on Motor B waters the plant; when it is moist again the pump stops. A 9 V battery in the board's battery terminal powers the pump.",
  kit: 'IoT',
  boards: ['tariro'],
  extensions: ['sensors', 'displays'],
  layout: irrigationLayout,
  workspace: workspace(
    [
      program(
        block('lcd_setup', { fields: { ADDR: '0x27' } }),
        forever(
          set('moisture', arith('MINUS', n(100), soil())),
          lcdRow(join(t('Moisture '), v('moisture'), t(' %    ')), '0'),
          ifThen(cmp('LT', v('moisture'), n(35)), [pumpAt(50), lcdRow(t('Watering...     '), '1')], [pump(false), lcdRow(t('Soil is moist   '), '1')]),
          wait(1),
        ),
      ),
    ],
    [{ id: 'moisture', name: 'moisture' }],
  ),
};

/** Machine learning plant care: the model learns from soil and light readings when the plant wants water. */
const plantModel: DataModel = {
  id: 'model-1',
  name: 'Plant',
  kind: 'classify',
  inputs: [
    { name: 'soil', pin: 'A0' },
    { name: 'light', pin: 'A1' },
  ],
  classes: ['needs water', 'happy', 'too wet'],
  rows: [],
};
const plantIs = (cls: string) => block('ml_class_is', { fields: { MODEL: 'model-1', CLASS: cls } });
const mlPlant: ExampleProject = {
  name: 'ml-plant-care',
  title: 'Machine learning plant care',
  description:
    'A soil moisture sensor (A0) and a light sensor (A1). In Machine learning, record what "needs water", "happy" and "too wet" read like for your plant and train; the board then decides on its own when to run the pump (Motor B).',
  kit: 'IoT',
  boards: ['tariro'],
  extensions: ['ml'],
  dataModels: [plantModel],
  workspace: workspace([
    program(
      forever(
        ifThen(
          plantIs('needs water'),
          [println(t('Watering')), pump(true), wait(2), pump(false), wait(10)],
          [ifThen(plantIs('too wet'), [println(t('Too wet: no water for a while')), wait(5)], [wait(1)])],
        ),
      ),
    ),
  ]),
};

export const SMART_EXAMPLES: ExampleProject[] = [
  smartSquare,
  smartThereAndBack,
  smartPark,
  smartExplorer,
  {
    name: 'ai-racing-line',
    title: 'AI racing car: follow the track',
    description: `Tariro Vision (OpenCV) finds the track's line in the phone camera's picture and steers: the further the line is to one side, the more the car turns. No training needed.${PHONE_HOW}`,
    kit: 'Robotics',
    boards: ['tariro'],
    workspace: workspace([program()]),
    stage: racingStage,
    opensIn: 'stage',
  },
  {
    name: 'ai-racing-tensorflow',
    title: 'TensorFlow racing car: learn to drive',
    description: `Drive the car round your track by hand and record pictures from its phone camera for "Straight", "Left" and "Right" (AI → Image model). A TensorFlow model learns them, then the car drives the track itself.${PHONE_HOW}`,
    kit: 'Robotics',
    boards: ['tariro'],
    workspace: workspace([program()]),
    stage: tfRaceStage,
    ai: raceModel,
    opensIn: 'stage',
  },
  {
    name: 'ai-find-object',
    title: 'Competition car: find the object (YOLO)',
    description: `Open a YOLO model in Tariro Vision → Model (one trained on your own objects, or a COCO one that knows bottles, balls, cups…). The car turns until it sees a bottle, drives to it and stops in front of it. Change "bottle" to any class your model knows.${PHONE_HOW}`,
    kit: 'Robotics',
    boards: ['tariro'],
    workspace: workspace([program()]),
    stage: findStage,
    opensIn: 'stage',
  },
  {
    name: 'ai-pick-and-place',
    title: 'Competition car: pick and place',
    description: `Finds the red block, drives to it and closes its gripper (a servo on pin 9), then carries it to the green zone and lets go. Colours are found by OpenCV; no training needed.${PHONE_HOW}`,
    kit: 'Robotics',
    boards: ['tariro'],
    workspace: workspace([program()]),
    stage: pickStage,
    opensIn: 'stage',
  },
  {
    name: 'ai-marker-race',
    title: 'Competition car: marker race',
    description: `Print ArUco markers 1, 2 and 3 (Tariro Vision → Markers) and stand them up as gates. The car finds each gate in turn and drives through it.${PHONE_HOW}`,
    kit: 'Robotics',
    boards: ['tariro'],
    workspace: workspace([program()]),
    stage: markerStage,
    opensIn: 'stage',
  },
  plantWatering,
  autoIrrigation,
  mlPlant,
];

/** The AI car tasks the Stage's guided setup offers (the same programs as the examples above). */
export interface AiCarTask {
  id: 'racing' | 'tensorflow' | 'find' | 'pick' | 'markers';
  title: string;
  /** One line for the learner: what the car does. */
  summary: string;
  /** What has to be ready first: nothing (OpenCV), a trained image model, or a YOLO model. */
  needs: 'nothing' | 'image-model' | 'yolo';
  /** The car's script (a "when the green flag is clicked" stack, for a new sprite). */
  workspace: Record<string, unknown>;
  /** For the TensorFlow car: the classes its image model learns. */
  classes?: string[];
}

const scriptOf = (s: Stage) => s.sprites[0]!.workspace as Record<string, unknown>;

export const AI_CAR_TASKS: AiCarTask[] = [
  { id: 'racing', title: 'Racing: follow the track', summary: 'OpenCV finds the track’s line and the car steers to keep it in the middle.', needs: 'nothing', workspace: scriptOf(racingStage) },
  {
    id: 'tensorflow',
    title: 'Racing: learn to drive (TensorFlow)',
    summary: 'Teach an image model "Straight", "Left" and "Right" with pictures from the car, then it drives itself.',
    needs: 'image-model',
    workspace: scriptOf(tfRaceStage),
    classes: ['Straight', 'Left', 'Right'],
  },
  { id: 'find', title: 'Find an object (YOLO)', summary: 'The car turns until it sees a bottle, then drives up to it and stops.', needs: 'yolo', workspace: scriptOf(findStage) },
  { id: 'pick', title: 'Pick and place', summary: 'Drives to the red block, grips it (servo on pin 9) and carries it to the green zone.', needs: 'nothing', workspace: scriptOf(pickStage) },
  { id: 'markers', title: 'Marker race', summary: 'Drives through gates marked with ArUco markers 1, 2 and 3, in order.', needs: 'nothing', workspace: scriptOf(markerStage) },
];
