/**
 * The bench builder: every example's circuit is the one its title promises, wired so the simulator and the
 * circuit check have nothing to say, and "Build from code" reads the same circuit out of typed programs.
 */
import { analyseLayout, breadboardFootprint, breadboardPlacement, checkWiring, CircuitLayoutSchema, customPartOf, generateArduino, generateMicroPython, getBoard, partProblems, tableThings, type CircuitLayout } from '@tariro-studio/core';
import { describe, expect, it } from 'vitest';
import { buildFromProgram, createRegistry, EXAMPLES, needsFromBlocks, needsFromCode, pinNotes, type Program } from '../src/index.js';

const registry = createRegistry();
const example = (name: string) => EXAMPLES.find((e) => e.name === name)!;
/** What is on the bench, in a line: "chassis+sonar", "water-pump", "tariro-oled". */
const on = (l: CircuitLayout) => [
  ...l.parts.flatMap((p) => [p.kind as string, ...(p.encoders ? ['encoders'] : []), ...(p.sonar ? ['sonar'] : []), ...(p.irPair ? ['ir-pair'] : [])]),
  ...(l.fixtures ?? []).map((f) => (f.part ?? f.kind).replace(/^tariro-/, '')),
];
/** These two are wrong on purpose: finding the mistake is the lesson. */
const PUZZLES = ['find-the-wiring-mistakes', 'find-the-fault'];

describe('every example has its circuit on the workbench', () => {
  for (const ex of EXAMPLES)
    it(`${ex.name}: ${ex.title}`, () => {
      const board = getBoard(ex.boards[0]!);
      const layout = ex.layout!;
      expect(layout).toBeDefined();
      expect(CircuitLayoutSchema.safeParse(layout).success).toBe(true);
      for (const def of layout.customParts ?? []) expect(partProblems(def).filter((p) => p.severity === 'error')).toEqual([]);
      if (PUZZLES.includes(ex.name)) return;
      expect(analyseLayout(layout, board).problems).toEqual([]);
      const { pins } = generateArduino(ex.workspace, board, registry);
      if (ex.kit !== 'Parts') expect(checkWiring(pins, layout, board).map((p) => p.message)).toEqual([]);
    });

  it('nothing stands on top of something else on the table', () => {
    const clashes = EXAMPLES.filter((e) => e.kit !== 'Parts').flatMap((e) => {
      const l = e.layout!;
      const things = [...tableThings(l), ...(l.breadboard ? [{ id: 'breadboard', ...breadboardFootprint(breadboardPlacement(l)) }] : [])];
      return things.flatMap((a, i) => things.slice(i + 1).flatMap((b) => (Math.abs(a.x - b.x) < (a.w + b.w) / 2 - 1 && Math.abs(a.z - b.z) < (a.d + b.d) / 2 - 1 ? [`${e.name}: ${a.id} on ${b.id}`] : [])));
    });
    // The block is put where the arm can reach it.
    expect(clashes.filter((c) => !c.startsWith('arm-pca9685'))).toEqual([]);
  });

  /** The parts each title promises. */
  const PROMISED: Record<string, string[]> = {
    blink: ['led', 'resistor'],
    'night-light': ['ldr', 'led', 'buzzer'],
    'pedestrian-crossing': ['traffic-light', 'button', 'buzzer', 'seven-segment'],
    'sensor-report': ['potentiometer', 'ldr', 'soil-moisture', 'ir-obstacle', 'water-level', 'rain-board', 'rain-plate', 'sound'],
    'soil-moisture': ['soil-moisture', 'lcd', 'traffic-light'],
    'weather-station': ['lcd', 'ky015'],
    'plant-watering': ['soil-moisture', 'water-pump', 'battery'],
    'auto-irrigation': ['soil-moisture', 'water-pump', 'battery', 'lcd'],
    'ml-plant-care': ['soil-moisture', 'ldr', 'water-pump', 'battery'],
    'smart-garden': ['soil-moisture', 'relay-2', 'water-pump', 'pir', 'buzzer', 'oled'],
    'tariro-motors': ['chassis', 'dc-motor'],
    'obstacle-avoider': ['chassis', 'sonar', 'car-turret'],
    'colour-sorter': ['colour-sensor', 'servo'],
    'tilt-alarm': ['mpu6050', 'rgb-module', 'buzzer'],
    'bluetooth-car': ['chassis', 'hm10'],
    'encoder-straight-line': ['chassis', 'encoders'],
    'encoder-pid-speed': ['l298n', 'encoder-motor', 'battery-4aa'],
    'motor-driver-drive': ['l298n', 'tt-motor', 'battery-4aa'],
    'stepper-turn': ['a4988', 'nema17', 'bench-psu'],
    'arm-pick-and-place': ['servo-arm', 'servo'],
    'autonomy-square': ['chassis', 'encoders', 'sonar'],
    'autonomy-line-follower': ['chassis', 'line-left', 'line-right'],
    'ai-pick-and-place': ['chassis', 'car-gripper'],
    'cv-marker-door': ['servo', 'led', 'buzzer'],
    'ml-weather-alarm': ['rain-board', 'ldr', 'rgb-module', 'buzzer'],
  };
  for (const [name, parts] of Object.entries(PROMISED)) it(`${name} has its ${parts.join(', ')}`, () => expect(on(example(name).layout!)).toEqual(expect.arrayContaining(parts)));

  it('plant watering has one pump and no loose motors', () => {
    const parts = on(example('plant-watering').layout!);
    expect(parts.filter((p) => p === 'water-pump')).toHaveLength(1);
    expect(parts).not.toContain('dc-motor');
  });

  it('leaves no part with pins unwired: a motor by its driver is joined to it', () => {
    const loose = EXAMPLES.flatMap((ex) => {
      const l = ex.layout!;
      const ends = l.wires.flatMap((w) => [w.from, w.to]);
      return (l.fixtures ?? []).filter((f) => {
        const def = customPartOf(l, f);
        return def?.pins.length && !f.holes && !ends.some((e) => e.startsWith(`fx:${f.id}:`));
      }).map((f) => `${ex.name}: ${f.id}`);
    });
    expect(loose).toEqual([]);
  });

  it('the circuit check notices an LED with no way back to GND', () => {
    const l = example('blink').layout!;
    const board = getBoard('malkon-one');
    const { pins } = generateArduino(example('blink').workspace, board, registry);
    const messages = checkWiring(pins, { ...l, wires: l.wires.filter((w) => w.from !== 'pin:GND') }, board).map((p) => p.message);
    expect(messages).toEqual([expect.stringContaining('is not joined to GND')]);
  });

  it('works on every board an example lists', () => {
    for (const ex of EXAMPLES.filter((e) => e.kit !== 'Parts'))
      for (const id of ex.boards) {
        const board = getBoard(id);
        const { layout } = buildFromProgram({ workspace: ex.workspace, stage: ex.stage, dataModels: ex.dataModels, hints: ex.bench }, board);
        expect([ex.name, id, analyseLayout(layout, board).problems]).toEqual([ex.name, id, []]);
      }
  });
});

// ───────────────────────────── from typed code

const kinds = (p: Program) => p.needs.map((n) => ({ ...n }));
const uno = getBoard('arduino-uno');
const read = (code: string, board = uno, language: 'arduino' | 'micropython' = 'arduino') => needsFromCode(code, language, board);

describe('build from code', () => {
  it('blink, with its pin in a constant or LED_BUILTIN', () => {
    expect(kinds(read('const int ledPin = 8;\nvoid setup() { pinMode(ledPin, OUTPUT); }\nvoid loop() { digitalWrite(ledPin, HIGH); delay(500); digitalWrite(ledPin, LOW); delay(500); }'))).toEqual([{ kind: 'led', pin: '8' }]);
    expect(kinds(read('void setup() {\n  pinMode(LED_BUILTIN, OUTPUT);\n}\nvoid loop() { digitalWrite(LED_BUILTIN, HIGH); }'))).toEqual([{ kind: 'led', pin: '13' }]);
  });

  it('a button, a buzzer and coloured LEDs, by name and by #define', () => {
    const p = read(`#define GREEN_LED 9
#define RED_LED 10
#define BUZZER 6 // piezo
int buttonPin = 2;
void setup() { pinMode(GREEN_LED, OUTPUT); pinMode(RED_LED, OUTPUT); pinMode(BUZZER, OUTPUT); pinMode(buttonPin, INPUT_PULLUP); }
void loop() { if (digitalRead(buttonPin) == LOW) { digitalWrite(BUZZER, HIGH); digitalWrite(RED_LED, HIGH); } else digitalWrite(GREEN_LED, HIGH); }`);
    expect(kinds(p)).toEqual(
      expect.arrayContaining([
        { kind: 'led', pin: '9', colour: 'green' },
        { kind: 'led', pin: '10', colour: 'red' },
        { kind: 'buzzer', pin: '6' },
        { kind: 'button', pin: '2', pull: 'up' },
      ]),
    );
    expect(p.needs).toHaveLength(4);
  });

  it('LEDs in an array, set up in a loop', () => {
    const p = read(`int leds[] = {3, 5, 6, 9};
void setup() { for (int i = 0; i < 4; i++) { pinMode(leds[i], OUTPUT); } }
void loop() { for (int i = 0; i < sizeof(leds) / sizeof(leds[0]); i++) { digitalWrite(leds[i], HIGH); delay(100); digitalWrite(leds[i], LOW); } }`);
    expect(p.needs.map((n) => ('pin' in n ? n.pin : ''))).toEqual(['3', '5', '6', '9']);
    expect(read('void setup() { for (int p = 4; p <= 7; p++) pinMode(p, OUTPUT); }\nvoid loop() {}').needs).toHaveLength(4);
  });

  it('an ultrasonic sensor, in a function of its own or in loop()', () => {
    const own = read(`const int trigPin = 9; const int echoPin = 10; const int led = 13;
long readDistance(int trig, int echo) { digitalWrite(trig, LOW); delayMicroseconds(2); digitalWrite(trig, HIGH); delayMicroseconds(10); digitalWrite(trig, LOW); return pulseIn(echo, HIGH) * 0.034 / 2; }
void setup() { pinMode(trigPin, OUTPUT); pinMode(echoPin, INPUT); pinMode(led, OUTPUT); Serial.begin(9600); }
void loop() { long d = readDistance(trigPin, echoPin); digitalWrite(led, d < 20); }`);
    expect(kinds(own)).toEqual(expect.arrayContaining([{ kind: 'ultrasonic', trig: '9', echo: '10' }, { kind: 'led', pin: '13' }]));
    expect(own.needs).toHaveLength(2);
    expect(kinds(read('#include <NewPing.h>\nNewPing sonar(12, 11, 200);\nvoid setup() {}\nvoid loop() { sonar.ping_cm(); }'))).toEqual([{ kind: 'ultrasonic', trig: '12', echo: '11' }]);
  });

  it('automatic plant watering typed by hand: the soil sensor, and the pump on its relay', () => {
    const p = read(`int soilPin = A0;
int pumpRelay = 7;
void setup() { pinMode(pumpRelay, OUTPUT); digitalWrite(pumpRelay, HIGH); }
void loop() { int moisture = analogRead(soilPin); if (moisture > 600) { digitalWrite(pumpRelay, LOW); delay(2000); } digitalWrite(pumpRelay, HIGH); delay(10000); }`);
    expect(kinds(p)).toEqual(expect.arrayContaining([{ kind: 'analog', pin: 'A0', what: 'soil' }, { kind: 'relay', pin: '7', activeHigh: false, load: 'pump' }]));
    const { layout, skipped } = buildFromProgram({ code: { text: 'int soilPin = A0; int pumpRelay = 7;\nvoid setup() { pinMode(pumpRelay, OUTPUT); }\nvoid loop() { if (analogRead(soilPin) > 600) digitalWrite(pumpRelay, HIGH); }', language: 'arduino' } }, uno);
    expect(skipped).toEqual([]);
    expect(on(layout)).toEqual(expect.arrayContaining(['soil-moisture', 'relay-2', 'water-pump', 'battery-4aa']));
    expect(analyseLayout(layout, uno).problems).toEqual([]);
  });

  it('servos, a DHT, an LCD, an OLED and a Bluetooth module, by their libraries', () => {
    const p = read(`#include <Servo.h>
#include <DHT.h>
#include <LiquidCrystal_I2C.h>
#include <SoftwareSerial.h>
#define DHTPIN 4
#define DHTTYPE DHT22
DHT dht(DHTPIN, DHTTYPE);
LiquidCrystal_I2C lcd(0x27, 16, 2);
SoftwareSerial bt(2, 3);
Servo door;
void setup() { door.attach(9); dht.begin(); lcd.init(); bt.begin(9600); }
void loop() { door.write(90); lcd.print(dht.readTemperature()); }`);
    expect(kinds(p)).toEqual(expect.arrayContaining([{ kind: 'servo', pin: '9' }, { kind: 'dht', pin: '4', model: 'DHT22' }, { kind: 'lcd' }, { kind: 'bluetooth', rx: '2', tx: '3' }]));
    expect(p.needs).toHaveLength(4);
  });

  it('an L298N robot, by the names of its pins', () => {
    const p = read(`const int ENA = 10, IN1 = 9, IN2 = 8, IN3 = 7, IN4 = 6, ENB = 5;
void setup() { pinMode(ENA, OUTPUT); pinMode(IN1, OUTPUT); pinMode(IN2, OUTPUT); pinMode(IN3, OUTPUT); pinMode(IN4, OUTPUT); pinMode(ENB, OUTPUT); }
void forward() { digitalWrite(IN1, HIGH); digitalWrite(IN2, LOW); digitalWrite(IN3, HIGH); digitalWrite(IN4, LOW); analogWrite(ENA, 200); analogWrite(ENB, 200); }
void loop() { forward(); }`);
    expect(kinds(p)).toEqual([
      { kind: 'driver', index: 0, in1: '9', in2: '8', en: '10', type: 'L298N' },
      { kind: 'driver', index: 1, in1: '7', in2: '6', en: '5', type: 'L298N' },
    ]);
  });

  it("the Tariro board's own motor driver makes the robot car", () => {
    const tariro = getBoard('tariro');
    const { layout } = buildFromProgram(
      { code: { language: 'arduino', text: 'const int dirA = 4, pwmA = 5, dirB = 7, pwmB = 6;\nvoid setup() { pinMode(dirA, OUTPUT); pinMode(pwmA, OUTPUT); pinMode(dirB, OUTPUT); pinMode(pwmB, OUTPUT); }\nvoid loop() { digitalWrite(dirA, HIGH); analogWrite(pwmA, 150); digitalWrite(dirB, HIGH); analogWrite(pwmB, 150); }' } },
      tariro,
    );
    expect(on(layout)).toEqual(['chassis', 'dc-motor', 'dc-motor']);
  });

  it('RGB and traffic lights, steppers, potentiometers and light sensors', () => {
    expect(kinds(read('int redPin = 9, greenPin = 10, bluePin = 11;\nvoid setup() {}\nvoid loop() { analogWrite(redPin, 255); analogWrite(greenPin, 0); analogWrite(bluePin, 90); }'))).toEqual([{ kind: 'rgb', r: '9', g: '10', b: '11' }]);
    expect(kinds(read('int red = 10; int yellow = 11; int green = 12;\nvoid setup() { pinMode(red, OUTPUT); pinMode(yellow, OUTPUT); pinMode(green, OUTPUT); }\nvoid loop() {}'))).toEqual([{ kind: 'traffic-light', red: '10', yellow: '11', green: '12' }]);
    expect(kinds(read('#include <Stepper.h>\nStepper myStepper(2048, 8, 10, 9, 11);\nvoid setup() { myStepper.setSpeed(10); }\nvoid loop() { myStepper.step(2048); }'))).toEqual([{ kind: 'stepper-4', pins: ['8', '9', '10', '11'] }]);
    expect(kinds(read('void setup() {}\nvoid loop() { int light = analogRead(A1); int knob = analogRead(0); }'))).toEqual([{ kind: 'analog', pin: 'A1', what: 'light' }, { kind: 'analog', pin: 'A0', what: 'pot' }]);
  });

  it('ignores what is commented out or only printed', () => {
    expect(read('/* pinMode(5, OUTPUT); */\n// digitalWrite(6, HIGH);\nvoid setup() { Serial.println("pinMode(7, OUTPUT)"); }\nvoid loop() {}').needs).toEqual([]);
  });

  it('MicroPython', () => {
    const pico = getBoard('pico');
    const p = read(
      `from machine import Pin, PWM, ADC, time_pulse_us
import dht, time
LED = 15
led = Pin(LED, Pin.OUT)
button = Pin(14, Pin.IN, Pin.PULL_UP)
light = ADC(Pin(26))
servo = PWM(Pin(16))
servo.freq(50)
sensor = dht.DHT11(Pin(13))
trig = Pin(3, Pin.OUT)
echo = Pin(2, Pin.IN)
while True:
    trig.value(1)
    time.sleep_us(10)
    trig.value(0)
    t = time_pulse_us(echo, 1)
    led.value(not button.value())
`,
      pico,
      'micropython',
    );
    expect(kinds(p)).toEqual(
      expect.arrayContaining([
        { kind: 'led', pin: '15' },
        { kind: 'button', pin: '14', pull: 'up' },
        { kind: 'analog', pin: 'A0', what: 'light' },
        { kind: 'servo', pin: '16' },
        { kind: 'dht', pin: '13', model: 'DHT11' },
        { kind: 'ultrasonic', trig: '3', echo: '2' },
      ]),
    );
    expect(p.needs).toHaveLength(6);
    const { layout, skipped } = buildFromProgram({ code: { text: 'from machine import Pin\nleds = [Pin(n, Pin.OUT) for n in (2, 3, 4)]\n', language: 'micropython' } }, pico);
    expect(skipped).toEqual([]);
    expect(on(layout).filter((k) => k === 'led')).toHaveLength(3);
    expect(analyseLayout(layout, pico).problems).toEqual([]);
  });

  /** "Edit as code": the program made from the blocks, with what is on each pin in its header. */
  it('an example turned into code builds the same circuit as its blocks', () => {
    for (const ex of EXAMPLES.filter((e) => !e.stage && !e.dataModels)) {
      const board = getBoard(ex.boards[0]!);
      const blocks = needsFromBlocks(ex.workspace, board);
      const { code } = generateArduino(ex.workspace, board, registry);
      const typed = needsFromCode(code.replace(/^ \* Edit the blocks:.*$/m, () => pinNotes(blocks).map((n) => ` *   ${n}`).join('\n')), 'arduino', board);
      const same = (p: Program) => p.needs.map((n) => JSON.stringify(Object.entries(n).filter(([k]) => !['which', 'type', 'index'].includes(k)).sort())).sort();
      expect([ex.name, typed.car, same(typed)]).toEqual([ex.name, blocks.car, same(blocks)]);
    }
  });

  it('MicroPython made from blocks builds too', () => {
    const board = getBoard('pico');
    const ex = example('blink');
    const { code } = generateMicroPython(ex.workspace, board, registry);
    expect(kinds(needsFromCode(code, 'micropython', board))).toEqual([{ kind: 'led', pin: '13' }]);
  });
});
