/**
 * More lessons, by topic. Written like the first ones: short steps, each checked from the open project.
 * They work on any board with the default pins unless a lesson names its board.
 */
import type { PlaceableKind } from '../sim/layout.js';
import type { Lesson, LessonCheck, LessonStep } from './lessons.js';

type Fields = Record<string, string>;
const has = (type: string, text: string, fields?: Fields, inside?: string, atLeast?: number): LessonCheck => ({
  kind: 'block',
  type,
  text,
  ...(fields ? { fields } : {}),
  ...(inside ? { inside } : {}),
  ...(atLeast ? { atLeast } : {}),
});
/** In the loop, where it is done again and again. */
const loop = (type: string, text: string, fields?: Fields, atLeast?: number) => has(type, text, fields, 'tariro_forever', atLeast);
const either = (text: string, ...of: LessonCheck[]): LessonCheck => ({ kind: 'any', text, of });
const parts = (text: string, want: Partial<Record<PlaceableKind, number>>): LessonCheck => ({ kind: 'bench', parts: want, text });
const onBench = (text: string, ...any: string[]): LessonCheck => ({ kind: 'onBench', any, text });
const clean: LessonCheck = { kind: 'clean', text: 'The circuit check finds nothing wrong' };
const ran: LessonCheck = { kind: 'event', event: 'simulated', text: 'You ran the program' };
const lit: LessonCheck = { kind: 'event', event: 'ledLit', text: 'An LED lit' };
/** The circuit, laid out by the app from the blocks, then looked at by the learner. */
const build = (text: string, ...checks: LessonCheck[]): LessonStep => ({ title: 'Build the circuit', text: `Open the Workbench and press “Build from blocks”. ${text}`, checks: [...checks, clean] });

export const MORE_LESSONS: Lesson[] = [
  // ───────────── First steps
  {
    id: 'say-hello',
    topic: 'First steps',
    title: 'Make the board talk',
    summary: 'Send messages from the board to your computer. You will use this whenever a program does something you did not expect.',
    level: 'starter',
    minutes: 10,
    boards: [],
    steps: [
      {
        title: 'Say hello once',
        text: 'Set the experience level to Intermediate so the Serial category shows. Put “serial print line” in “when board starts up”, above “forever”, and type Hello in it.',
        hint: 'Blocks above “forever” run once, when the board starts.',
        checks: [has('serial_print', 'A “serial print” block')],
      },
      {
        title: 'Say something again and again',
        text: 'Put another “serial print line” inside “forever”, with “wait 1 seconds” after it. In its value, use “milliseconds since start” from Control.',
        checks: [loop('serial_print', '“serial print” inside “forever”'), loop('tariro_wait_seconds', 'A “wait” inside “forever”'), loop('tariro_millis', '“milliseconds since start” inside “forever”')],
      },
      { title: 'Read what it says', text: 'Press Run in the Simulator and open the Output tab at the bottom. Hello comes once; the number grows by about 1000 each time, because a second is 1000 milliseconds.', checks: [ran] },
    ],
  },
  {
    id: 'potentiometer',
    topic: 'First steps',
    title: 'Turn a knob, dim a light',
    summary: 'A knob gives any value between 0 and 100, not only on and off. Use it to set how bright an LED is.',
    level: 'starter',
    minutes: 15,
    boards: [],
    steps: [
      {
        title: 'Set a brightness',
        text: 'From Basic Components, put “set LED on pin 3 brightness to 50 %” inside “forever”. Choose pin 3: the board can dim it.',
        hint: 'Only some pins can dim. The board switches them on and off hundreds of times a second; the longer they are on, the brighter the LED looks. This is called PWM.',
        checks: [loop('basic_led_brightness', '“set LED brightness” inside “forever”', { PIN: '3' })],
      },
      {
        title: 'Take the brightness from the knob',
        text: 'From Sensors, drop “potentiometer on pin A0 (0–100)” onto the 50. The knob now decides.',
        checks: [has('sensor_analog_level', 'The potentiometer’s value used as the brightness', { SENSOR: 'POT' }, 'basic_led_brightness')],
      },
      build('The knob’s outer legs go to power and GND; its middle leg goes to pin A0.', parts('A potentiometer, an LED and a resistor', { potentiometer: 1, led: 1, resistor: 1 })),
      { title: 'Turn it', text: 'Press Run, select the potentiometer and move its slider. The LED follows.', checks: [lit] },
    ],
  },
  {
    id: 'find-the-fault',
    topic: 'First steps',
    title: 'Find what is wrong',
    summary: 'Break a circuit on purpose and learn what the circuit check tells you. Finding faults is most of an engineer’s day.',
    level: 'starter',
    minutes: 15,
    boards: [],
    steps: [
      {
        title: 'Start with a circuit that works',
        text: 'Open File, Examples, “Blink an LED”. It opens on the workbench. Press Run and see the LED blink, then press Stop.',
        checks: [parts('An LED and a resistor on the breadboard', { led: 1, resistor: 1 }), lit],
      },
      {
        title: 'Break it, then read the message',
        text: 'Click the wire on GND and press Delete. The current has no way back now. Read what the circuit check says, in the Problems tab, before you go on.',
        checks: [{ kind: 'broken', text: 'The circuit check has found the fault' }],
      },
      { title: 'Mend it', text: 'Draw the wire again with the Wire tool, from the LED’s short leg to GND. (Undo works too, but drawing it teaches more.)', checks: [clean, { kind: 'wire', pin: 'GND', text: 'A wire to GND' }] },
    ],
  },
  // ───────────── Light and sound
  {
    id: 'sos',
    topic: 'Light and sound',
    title: 'Flash SOS in Morse code',
    summary: 'Three short, three long, three short. Use “repeat” so you do not write the same blocks nine times.',
    level: 'starter',
    minutes: 15,
    boards: [],
    steps: [
      {
        title: 'Three short flashes',
        text: 'Inside “forever”, put “repeat 3 times” from Control. In it: LED on pin 13 on, wait 0.2 seconds, LED off, wait 0.2 seconds.',
        checks: [loop('controls_repeat_ext', 'A “repeat” inside “forever”'), has('tariro_wait_seconds', 'Two waits inside the “repeat”', undefined, 'controls_repeat_ext', 2)],
      },
      {
        title: 'Three long, three short',
        text: 'Add a second “repeat 3 times” with 0.6 seconds on, and a third like the first. Then “wait 2 seconds” before it starts again.',
        hint: 'Right-click a block and choose Duplicate to copy it with everything in it.',
        checks: [loop('controls_repeat_ext', 'Three “repeat” blocks', undefined, 3), loop('tariro_wait_seconds', 'A wait after them (seven in all)', undefined, 7)],
      },
      { title: 'Signal', text: 'Run it. Can someone else read it? S is three short, O is three long.', checks: [lit] },
    ],
  },
  {
    id: 'mix-colours',
    topic: 'Light and sound',
    title: 'Mix colours with light',
    summary: 'One RGB LED holds a red, a green and a blue light. Mixing them makes every colour on your screen.',
    level: 'starter',
    minutes: 10,
    boards: [],
    steps: [
      {
        title: 'Red, then green',
        text: 'From Basic Components, put “RGB LED” inside “forever” with R 255, G 0, B 0, then “wait 1 seconds”. Add a second one with R 0, G 255, B 0, and another wait.',
        hint: 'Each number goes from 0 (off) to 255 (full).',
        checks: [loop('act_rgb_led', 'Two RGB LED blocks inside “forever”', undefined, 2), loop('tariro_wait_seconds', 'Two waits', undefined, 2)],
      },
      {
        title: 'Now mix',
        text: 'Add a third colour with two lights on together, such as R 255 and G 255. Guess the colour before you run it: light does not mix like paint.',
        checks: [loop('act_rgb_led', 'Three RGB LED blocks', undefined, 3)],
      },
      build('Three wires carry the three colours, each through its own resistor, and the fourth goes to GND.', onBench('An RGB LED', 'rgb-led', 'tariro-rgb-module')),
      { title: 'See it', text: 'Run it on the workbench. Red and green light together make yellow.', checks: [ran] },
    ],
  },
  {
    id: 'play-a-tune',
    topic: 'Light and sound',
    title: 'Play a tune',
    summary: 'A note is a number: how many times a second the buzzer moves. Play three notes, then write your own tune.',
    level: 'intermediate',
    minutes: 15,
    boards: [],
    steps: [
      {
        title: 'One note',
        text: 'From Pins, put “play tone” above “forever”: pin 12, 262 Hz, for 400 ms. That is middle C. Add “wait 0.5 seconds” after it, so the note can finish.',
        checks: [has('io_tone', 'A “play tone” block on pin 12', { PIN: '12' }), has('tariro_wait_seconds', 'A wait after it')],
      },
      {
        title: 'Three notes',
        text: 'Add two more with waits between them: 330 Hz (E) and 392 Hz (G). Together they are the chord of C.',
        checks: [has('io_tone', 'Three “play tone” blocks', { PIN: '12' }, undefined, 3), has('tariro_wait_seconds', 'A wait after each', undefined, undefined, 3)],
      },
      build('The buzzer’s + leg goes to pin 12 and its other leg to GND.', parts('A buzzer', { buzzer: 1 })),
      { title: 'Listen', text: 'Run it with the sound of your computer on. A higher number is a higher note. Double the number and you hear the same note one octave up.', checks: [ran] },
    ],
  },
  // ───────────── Sensors
  {
    id: 'night-light',
    topic: 'Sensors',
    title: 'A light that comes on in the dark',
    summary: 'Street lights do this: measure the light, and switch the lamp on when it falls below a limit.',
    level: 'starter',
    minutes: 15,
    boards: [],
    steps: [
      {
        title: 'Compare the light with a limit',
        text: 'Put “if … else” inside “forever”. In its condition use a comparison from Operators: “light sensor on pin A0 (0–100)” < 40.',
        hint: 'Choose “light sensor” in the first menu of the sensor block.',
        checks: [has('sensor_analog_level', 'The light sensor inside a comparison', { SENSOR: 'LDR' }, 'logic_compare'), has('logic_compare', 'The comparison inside “if”', undefined, 'controls_if')],
      },
      {
        title: 'Switch the lamp',
        text: 'In “then”, turn the LED on pin 13 on. In “else”, turn it off.',
        checks: [has('basic_led', 'LED on, inside “if”', { STATE: 'ON' }, 'controls_if'), has('basic_led', 'LED off, inside “if”', { STATE: 'OFF' }, 'controls_if')],
      },
      build('The light sensor and a resistor share the voltage between them; the board measures the middle.', parts('A light sensor and an LED', { ldr: 1, led: 1 })),
      { title: 'Make it dark', text: 'Run it, select the light sensor and lower the light. The LED comes on. Change 40 to choose how dark it must be.', checks: [lit] },
    ],
  },
  {
    id: 'parking-sensor',
    topic: 'Sensors',
    title: 'A parking sensor',
    summary: 'Measure distance with sound, as a bat does, and warn when something is too close.',
    level: 'starter',
    minutes: 20,
    boards: [],
    steps: [
      {
        title: 'Measure the distance',
        text: 'Put “if … else” inside “forever”. Its condition: “distance (cm)” from Sensors < 20. Give the sensor trig pin 11 and echo pin 12.',
        hint: 'The sensor sends a click you cannot hear and times its echo. Sound travels about 34 cm in a thousandth of a second.',
        checks: [has('sensor_ultrasonic_cm', 'The distance inside a comparison', undefined, 'logic_compare'), has('logic_compare', 'The comparison inside “if”', undefined, 'controls_if')],
      },
      {
        title: 'Warn',
        text: 'In “then”, turn the buzzer on pin 10 on. In “else”, turn it off. After the “if”, wait 0.1 seconds.',
        checks: [
          has('basic_buzzer', 'Buzzer on, inside “if”', { STATE: 'ON' }, 'controls_if'),
          has('basic_buzzer', 'Buzzer off, inside “if”', { STATE: 'OFF' }, 'controls_if'),
          either('A short wait in the loop', loop('tariro_wait_seconds', ''), loop('tariro_wait_ms', '')),
        ],
      },
      build('Four wires go to the distance sensor: power, GND, trig and echo.', parts('A distance sensor and a buzzer', { ultrasonic: 1, buzzer: 1 })),
      { title: 'Park', text: 'Run it, select the distance sensor and bring the obstacle closer than 20 cm. Can you make it beep faster the closer it gets?', checks: [ran] },
    ],
  },
  {
    id: 'motion-alarm',
    topic: 'Sensors',
    title: 'A motion alarm',
    summary: 'A motion sensor notices warm things that move, such as people. Turn it into an alarm.',
    level: 'starter',
    minutes: 15,
    boards: [],
    steps: [
      {
        title: 'Has anyone moved?',
        text: 'Put “if” inside “forever” with “… on pin … detects something” from Sensors as its condition. Choose the motion sensor (PIR) in its first menu, and pin 2.',
        checks: [has('sensor_detect', 'The motion sensor inside “if”', { SENSOR: 'PIR' }, 'controls_if')],
      },
      {
        title: 'Sound the alarm',
        text: 'In “then”: buzzer on pin 12 on, wait 0.5 seconds, buzzer off, wait 0.5 seconds.',
        checks: [has('basic_buzzer', 'Buzzer on, inside “if”', { STATE: 'ON' }, 'controls_if'), has('basic_buzzer', 'Buzzer off, inside “if”', { STATE: 'OFF' }, 'controls_if'), has('tariro_wait_seconds', 'Two waits inside “if”', undefined, 'controls_if', 2)],
      },
      build('The motion sensor needs power, GND and one wire for its answer.', onBench('A motion sensor', 'pir', 'tariro-pir'), parts('A buzzer', { buzzer: 1 })),
      { title: 'Set it off', text: 'Run it, select the motion sensor and make it detect something. A real one needs about a minute to settle after you switch it on.', checks: [ran] },
    ],
  },
  {
    id: 'water-the-plant',
    topic: 'Sensors',
    title: 'Water a plant by itself',
    summary: 'Measure the soil and run a pump when it is dry. The same idea waters whole fields.',
    level: 'intermediate',
    minutes: 25,
    boards: ['tariro'],
    steps: [
      { title: 'Choose the Tariro', text: 'Under Board, choose Tariro Robotics. A pump takes far more current than a pin can give; this board has motor terminals that can drive one.', checks: [{ kind: 'board', ids: ['tariro'], text: 'The project is for the Tariro' }] },
      {
        title: 'Is the soil dry?',
        text: 'Put “if” inside “forever”, with the condition “soil moisture on pin A0 (0–100)” < 30.',
        checks: [has('sensor_analog_level', 'The soil sensor inside a comparison', { SENSOR: 'SOIL' }, 'logic_compare'), has('logic_compare', 'The comparison inside “if”', undefined, 'controls_if')],
      },
      {
        title: 'Water for a moment, then let it soak',
        text: 'In “then”: motor B forward at 50 % speed (from Tariro), wait 2 seconds, stop motor B. After the “if”, wait 10 seconds: water needs time to reach the sensor.',
        checks: [
          has('tariro_motor_run', 'The pump (motor B) runs inside “if”', { MOTOR: 'B' }, 'controls_if'),
          has('tariro_motor_stop', 'The pump stops inside “if”', undefined, 'controls_if'),
          loop('tariro_wait_seconds', 'Two waits in the loop', undefined, 2),
        ],
      },
      build('You get the sensor in its pot, the pump in its tank on terminal B, and a 9 V battery to drive it.', parts('A soil sensor and a pump', { 'soil-moisture': 1, 'water-pump': 1 })),
      { title: 'Let it dry', text: 'Run it, select the soil sensor and dry the soil. The pump runs for two seconds, then waits.', checks: [ran] },
    ],
  },
  {
    id: 'weather-station',
    topic: 'Sensors',
    title: 'A weather station with a screen',
    summary: 'Read the temperature and the humidity, and write them on a small screen.',
    level: 'intermediate',
    minutes: 25,
    boards: [],
    steps: [
      {
        title: 'Start the screen',
        text: 'Set the experience level to Intermediate. Above “forever”, put “set up LCD 16×2” from Displays. (No Displays category? Press Add under the blocks list and choose it.)',
        checks: [has('lcd_setup', '“set up LCD” in the program')],
      },
      {
        title: 'Write the temperature',
        text: 'Inside “forever”, add “LCD write” at row 1, column 1, with “DHT11 temperature on pin 2” from Sensors as its text. Then wait 2 seconds: the sensor cannot be read faster.',
        checks: [has('sensor_dht', 'The temperature written on the LCD', { READING: 'TEMP' }, 'lcd_print'), loop('tariro_wait_seconds', 'A wait in the loop')],
      },
      { title: 'And the humidity', text: 'Add a second “LCD write” at row 2 with the humidity.', checks: [has('sensor_dht', 'The humidity written on the LCD', { READING: 'HUM' }, 'lcd_print')] },
      build('The screen uses only two signal wires, SDA and SCL. They can be shared by many devices.', parts('An LCD', { lcd: 1 }), onBench('A temperature sensor', 'dht11', 'dht22', 'dht', 'tariro-ky015', 'tariro-dht22', 'tariro-dht11')),
      { title: 'Change the weather', text: 'Run it, select the temperature sensor and warm it up. Watch the screen.', checks: [ran] },
    ],
  },
  // ───────────── Moving things
  {
    id: 'servo-wave',
    topic: 'Moving things',
    title: 'Make a servo wave',
    summary: 'A servo turns to the angle you ask for and holds it. Arms, doors and steering all use one.',
    level: 'starter',
    minutes: 15,
    boards: [],
    steps: [
      {
        title: 'Two angles',
        text: 'Inside “forever”: “set servo on pin 3 to 30 degrees”, wait 1 second, “set servo on pin 3 to 150 degrees”, wait 1 second. The servo block is in Actuators.',
        checks: [loop('act_servo', 'Two “set servo” blocks inside “forever”', undefined, 2), loop('tariro_wait_seconds', 'Two waits', undefined, 2)],
      },
      build('A servo has three wires: brown to GND, red to 5 V and orange to its pin.', onBench('A servo', 'servo')),
      { title: 'Wave', text: 'Run it. Then change the angles and the waits until it waves the way you like.', checks: [ran] },
    ],
  },
  {
    id: 'knob-servo',
    topic: 'Moving things',
    title: 'Steer a servo with a knob',
    summary: 'The knob gives 0 to 100; the servo wants 0 to 180. Turn one range into the other.',
    level: 'intermediate',
    minutes: 15,
    boards: [],
    steps: [
      {
        title: 'Change the range',
        text: 'Inside “forever”, put “set servo on pin 3”. In its angle use “map” from Operators: value “potentiometer on pin A0”, from 0 – 100, to 0 – 180.',
        checks: [has('tariro_map', '“map” gives the servo its angle', undefined, 'act_servo'), has('sensor_analog_level', 'The potentiometer inside “map”', { SENSOR: 'POT' }, 'tariro_map')],
      },
      { title: 'Give it time', text: 'Add “wait 0.05 seconds” after it: a servo needs a moment to get there.', checks: [either('A short wait in the loop', loop('tariro_wait_seconds', ''), loop('tariro_wait_ms', ''))] },
      build('Compare the knob’s three wires with the servo’s.', parts('A potentiometer', { potentiometer: 1 }), onBench('A servo', 'servo')),
      { title: 'Steer', text: 'Run it and turn the knob. Swap the last two numbers of “map” and it turns the other way.', checks: [ran] },
    ],
  },
  // ───────────── Thinking in code
  {
    id: 'count-presses',
    topic: 'Thinking in code',
    title: 'Count button presses',
    summary: 'A variable remembers a number. Use one to count, and find out why one press can count as many.',
    level: 'intermediate',
    minutes: 20,
    boards: [],
    steps: [
      {
        title: 'Make a variable',
        text: 'In Variables, create one called presses. Above “forever”, set it to 0.',
        checks: [has('variables_set', 'A “set” block for your variable')],
      },
      {
        title: 'Add one for each press',
        text: 'Inside “forever”: if “button on pin 2 is pressed”, then change presses by 1 and “serial print line” presses.',
        checks: [
          has('sensor_button_pressed', 'The button inside “if”', undefined, 'controls_if'),
          either('presses goes up inside “if”', has('math_change', '', undefined, 'controls_if'), has('variables_set', '', undefined, 'controls_if')),
          has('serial_print', 'It is printed inside “if”', undefined, 'controls_if'),
        ],
      },
      {
        title: 'One press, one count',
        text: 'Run it and hold the button: it counts hundreds. The loop runs far faster than your finger. After printing, add “repeat while” with “button on pin 2 is pressed” and a wait of 0.02 seconds in it, so it waits until you let go.',
        checks: [has('sensor_button_pressed', 'The button inside “repeat while”', undefined, 'controls_whileUntil'), either('A short wait inside it', has('tariro_wait_seconds', '', undefined, 'controls_whileUntil'), has('tariro_wait_ms', '', undefined, 'controls_whileUntil'))],
      },
      { title: 'Try again', text: 'Run it and press ten times. The Output tab should say 10.', checks: [ran] },
    ],
  },
  {
    id: 'own-block',
    topic: 'Thinking in code',
    title: 'Make your own block',
    summary: 'Give a name to something you do often. Programmers call it a function.',
    level: 'intermediate',
    minutes: 15,
    boards: [],
    steps: [
      {
        title: 'Define it',
        text: 'In My Blocks, make a block called flash. In it: LED on pin 13 on, wait 0.2 seconds, LED off, wait 0.2 seconds.',
        checks: [has('basic_led', 'LED on, inside your block', { STATE: 'ON' }, 'procedures_defnoreturn'), has('basic_led', 'LED off, inside your block', { STATE: 'OFF' }, 'procedures_defnoreturn')],
      },
      {
        title: 'Use it',
        text: 'Your block is in My Blocks now. Put it inside “forever” twice, then wait 1 second.',
        checks: [loop('procedures_callnoreturn', 'Your block used twice inside “forever”', undefined, 2), loop('tariro_wait_seconds', 'A wait after them')],
      },
      { title: 'Change it once', text: 'Run it. Then change 0.2 to 0.05 in the definition and run it again: both flashes changed, and you edited one place.', checks: [lit] },
    ],
  },
  {
    id: 'reaction-game',
    topic: 'Thinking in code',
    title: 'A reaction game',
    summary: 'Wait a random time, light an LED, and measure how fast you press. Random numbers, time and variables together.',
    level: 'intermediate',
    minutes: 25,
    boards: [],
    steps: [
      {
        title: 'Wait a random time',
        text: 'Inside “forever”: LED on pin 13 off, then “wait … seconds” with “random whole number from 2 to 5” from Operators in it.',
        hint: 'If the wait were always the same, you would learn it.',
        checks: [has('math_random_int', 'A random number inside “wait”', undefined, 'tariro_wait_seconds')],
      },
      {
        title: 'Start the clock',
        text: 'Turn the LED on. Create a variable start and set it to “milliseconds since start”.',
        checks: [has('tariro_millis', 'The time kept in a variable', undefined, 'variables_set'), loop('basic_led', 'The LED turned on', { STATE: 'ON' })],
      },
      {
        title: 'Wait for the press, and say how long it took',
        text: 'Add “repeat until” with “button on pin 2 is pressed”. After it, “serial print line” the sum “milliseconds since start” − start.',
        checks: [has('sensor_button_pressed', 'The button inside “repeat until”', undefined, 'controls_whileUntil'), has('math_arithmetic', 'The time taken is worked out and printed', undefined, 'serial_print')],
      },
      { title: 'Play', text: 'Run it and press as soon as the LED lights. The number in Output is in thousandths of a second. Most people take about 250.', checks: [lit] },
    ],
  },
  // ───────────── Robots
  {
    id: 'avoid-walls',
    topic: 'Robots',
    title: 'A robot that avoids walls',
    summary: 'Look ahead, and turn away before you crash. This is a robot making its own decision.',
    level: 'intermediate',
    minutes: 25,
    boards: ['tariro'],
    steps: [
      { title: 'Choose the Tariro', text: 'Under Board, choose Tariro Robotics.', checks: [{ kind: 'board', ids: ['tariro'], text: 'The project is for the Tariro' }] },
      {
        title: 'Is something in the way?',
        text: 'Put “if … else” inside “forever”. Its condition: “distance (cm)” < 25, with trig pin 11 and echo pin 12.',
        checks: [has('sensor_ultrasonic_cm', 'The distance inside a comparison', undefined, 'logic_compare'), has('logic_compare', 'The comparison inside “if”', undefined, 'controls_if')],
      },
      {
        title: 'Turn away, or drive on',
        text: 'In “then”: drive spin left at 50 %, wait 0.4 seconds. In “else”: drive forward at 50 %.',
        checks: [has('tariro_drive', 'It drives forward', { MOVE: 'FORWARD' }, 'controls_if'), either('It turns away', ...['SPIN_LEFT', 'SPIN_RIGHT', 'LEFT', 'RIGHT'].map((MOVE) => has('tariro_drive', '', { MOVE }, 'controls_if')))],
      },
      { title: 'Build the robot', text: 'Open the Workbench and press “Build from blocks”. You get the robot car with its two motors, and the distance sensor on its front.', checks: [parts('The robot car', { chassis: 1 }), clean] },
      { title: 'Let it drive', text: 'Press Run. Put a wall in its way from the parts list and see what it does.', checks: [ran] },
    ],
  },
  {
    id: 'follow-a-line',
    topic: 'Robots',
    title: 'Follow a line',
    summary: 'Two sensors look down at a black line. If one sees it, the robot has drifted: steer back.',
    level: 'intermediate',
    minutes: 25,
    boards: ['tariro'],
    steps: [
      { title: 'Choose the Tariro', text: 'Under Board, choose Tariro Robotics.', checks: [{ kind: 'board', ids: ['tariro'], text: 'The project is for the Tariro' }] },
      {
        title: 'One step at a time',
        text: 'From Tariro, put “follow the line one step” inside “forever”. Left sensor on pin 10, right sensor on pin 11, at 40 % speed.',
        hint: 'Each step reads both sensors and sets both motors. “forever” takes many steps a second.',
        checks: [loop('auto_follow_line', '“follow the line one step” inside “forever”')],
      },
      { title: 'Build the robot', text: 'Open the Workbench and press “Build from blocks”. The two line sensors sit under the front of the car, one on each side of the line.', checks: [parts('The robot car', { chassis: 1 }), onBench('A line sensor', 'tariro-line-left', 'tariro-line-right', 'ir-obstacle'), clean] },
      { title: 'See how it decides', text: 'Press Verify, then read the C++ on the right: both sensors on white means go straight, one on black means turn towards it.', checks: [{ kind: 'event', event: 'verified', text: 'The program compiled' }] },
    ],
  },
];
