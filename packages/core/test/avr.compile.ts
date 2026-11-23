/**
 * Phase 7h with the real toolchain (`npm run test:compile`): sketches compiled by arduino-cli run in
 * the AVR emulator against the circuit simulator, timers, PWM, inputs and serial included.
 */
import { describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AvrBoard, CircuitSimulator, getBoard, parseHex, SAMPLE_COLOURS, type Circuit } from '../src/index.js';

const cli = (() => {
  const c = process.env['ARDUINO_CLI'] ?? 'arduino-cli';
  return spawnSync(c, ['version'], { encoding: 'utf8' }).status === 0 ? c : undefined;
})();

function compile(code: string): Uint16Array {
  const dir = mkdtempSync(join(tmpdir(), 'tariro-avr-'));
  try {
    mkdirSync(join(dir, 'sketch'));
    writeFileSync(join(dir, 'sketch', 'sketch.ino'), code);
    // The libraries the app ships (LiquidCrystal_I2C…), as the app compiles with them.
    const libs = join(import.meta.dirname, '..', '..', '..', 'resources', 'arduino-libraries');
    execFileSync(cli!, ['compile', '--fqbn', 'arduino:avr:uno', '--libraries', libs, '--build-path', join(dir, 'build'), join(dir, 'sketch')], { stdio: 'ignore', timeout: 180_000 });
    return parseHex(readFileSync(join(dir, 'build', 'sketch.ino.hex'), 'utf8'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const uno = getBoard('arduino-uno');
const led = (pin: string, id: string): Circuit['parts'] => [
  { kind: 'resistor', id: `${id}-r`, label: '220 Ω', a: pin, b: `${id}-mid`, ohms: 220 },
  { kind: 'led', id, label: id, anode: `${id}-mid`, cathode: 'GND', colour: 'red' },
];

describe.skipIf(!cli)('typed C++ runs in the simulator', () => {
  it('Blink: on for 500 ms, off for 500 ms, timed by the chip’s own timer (delay)', async () => {
    const sim = new CircuitSimulator({ parts: led('D13', 'led') }, uno);
    const avr = new AvrBoard(compile('void setup(){pinMode(13,OUTPUT);} void loop(){digitalWrite(13,HIGH);delay(500);digitalWrite(13,LOW);delay(500);}'), sim);
    const at = async (ms: number) => {
      await avr.run(ms - avr.millis);
      return sim.getState().parts['led']!.level;
    };
    expect(await at(250)).toBeGreaterThan(0.5);
    expect(await at(750)).toBe(0);
    expect(await at(1250)).toBeGreaterThan(0.5);
  });

  it('analogWrite: PWM on pin 9 dims the LED in proportion', async () => {
    const sim = new CircuitSimulator({ parts: led('D9', 'led') }, uno);
    const avr = new AvrBoard(compile('void setup(){pinMode(9,OUTPUT);analogWrite(9,64);} void loop(){}'), sim);
    await avr.run(100);
    const pin = sim.getState().pins['D9']!;
    expect(pin.mode).toBe('pwm');
    expect(pin.volts).toBeGreaterThan(5 * (64 / 255) * 0.6);
    expect(pin.volts).toBeLessThan(5 * (64 / 255) * 1.4);
  });

  it('digitalRead with the pull-up: a button to GND lights the LED while pressed; Serial prints', async () => {
    const sim = new CircuitSimulator({ parts: [...led('D13', 'led'), { kind: 'button', id: 'btn', label: 'Button', a: 'D2', b: 'GND' }] }, uno);
    let printed = '';
    const avr = new AvrBoard(
      compile('void setup(){Serial.begin(9600);pinMode(2,INPUT_PULLUP);pinMode(13,OUTPUT);Serial.println("ready");} void loop(){digitalWrite(13, digitalRead(2)==LOW);}'),
      sim,
      (t) => (printed += t),
    );
    await avr.run(50);
    expect(sim.getState().parts['led']!.level).toBe(0);
    sim.setInput('btn', 1);
    await avr.run(30);
    expect(sim.getState().parts['led']!.level).toBeGreaterThan(0.5);
    sim.setInput('btn', 0);
    await avr.run(30);
    expect(sim.getState().parts['led']!.level).toBe(0);
    expect(printed).toContain('ready');
  });

  it('the Servo library: the servo turns to the angle the program writes', async () => {
    const sim = new CircuitSimulator({ parts: [{ kind: 'servo', id: 's', label: 'Servo', signal: 'D9', pos: '5V', neg: 'GND' }] }, uno);
    const avr = new AvrBoard(compile('#include <Servo.h>\nServo s; void setup(){s.attach(9);s.write(45);} void loop(){}'), sim);
    await avr.run(200);
    const angle = sim.getState().parts['s']!.angle!;
    expect(angle).toBeGreaterThan(35);
    expect(angle).toBeLessThan(55);
  });

  it('wheel encoders: interrupts count the pulses of a turning wheel at its real speed', async () => {
    const sim = new CircuitSimulator({ parts: [] }, uno);
    let printed = '';
    const avr = new AvrBoard(
      compile('volatile long n = 0; void tick(){n++;} void setup(){Serial.begin(115200);pinMode(2,INPUT_PULLUP);attachInterrupt(digitalPinToInterrupt(2),tick,RISING);} void loop(){delay(2000);noInterrupts();long c=n;interrupts();Serial.println(c);while(1);}'),
      sim,
      (t) => (printed += t),
    );
    // Half speed of a 150 rpm wheel, 20 slots: 1.25 turns/s → 25 pulses a second → about 50 in 2 s.
    avr.setEncoders([{ pin: 2, speed: () => 0.5, slots: 20, rpm: 150 }]);
    await avr.run(2300);
    const counted = Number(printed.trim());
    expect(counted).toBeGreaterThan(45);
    expect(counted).toBeLessThan(55);
  });

  it('HC-SR04: pulseIn times the ECHO pulse the sensor gives for the distance set (58 µs a cm)', async () => {
    const sim = new CircuitSimulator({ parts: [{ kind: 'ultrasonic', id: 's', label: 'sonar', vcc: '5V', trig: 'D12', echo: 'D13', gnd: 'GND' }] }, uno);
    sim.setInput('s', 42 / 400);
    let out = '';
    const avr = new AvrBoard(
      compile('void setup(){Serial.begin(9600);pinMode(12,OUTPUT);pinMode(13,INPUT);} void loop(){digitalWrite(12,LOW);delayMicroseconds(2);digitalWrite(12,HIGH);delayMicroseconds(10);digitalWrite(12,LOW);unsigned long us=pulseIn(13,HIGH,30000UL);Serial.println(us*0.0343/2.0);delay(60);}'),
      sim,
      (t) => (out += t),
    );
    await avr.run(400);
    const readings = out.trim().split(/\r?\n/).map(Number);
    expect(readings.length).toBeGreaterThan(2);
    for (const cm of readings.slice(1)) expect(cm).toBeCloseTo(42, 0);
    // Nothing in range: no echo comes back, pulseIn times out and the program reads 0.
    sim.setInput('s', 0);
    out = '';
    await avr.run(300);
    expect(out.trim().split(/\r?\n/).slice(1).map(Number)).toEqual(expect.arrayContaining([0]));
  });

  it('slot speed sensor: an interrupt counts a 20-slot disc at 300 RPM (100 pulses a second)', async () => {
    const sim = new CircuitSimulator({ parts: [{ kind: 'speed-sensor', id: 'slot', label: 'slot', vcc: '5V', gnd: 'GND', out: 'D2', slots: 20 }] }, uno);
    sim.setInput('slot', 300 / 600);
    let out = '';
    const avr = new AvrBoard(
      compile('volatile unsigned long n=0; void count(){n++;} void setup(){Serial.begin(9600);pinMode(2,INPUT);attachInterrupt(digitalPinToInterrupt(2),count,RISING);} void loop(){delay(1000);noInterrupts();unsigned long c=n;n=0;interrupts();Serial.println(c);}'),
      sim,
      (t) => (out += t),
    );
    await avr.run(3050);
    const perSecond = out.trim().split(/\r?\n/).map(Number);
    expect(perSecond.length).toBe(3);
    for (const c of perSecond.slice(1)) expect(Math.abs(c - 100)).toBeLessThanOrEqual(2);
  });

  it('LiquidCrystal_I2C: the library’s own I²C bytes reach the LCD at 0x27 on A4/A5, and it shows the text', async () => {
    const sim = new CircuitSimulator({ parts: [{ kind: 'lcd', id: 'lcd', label: 'LCD', gnd: 'GND', vcc: '5V', sda: 'D18', scl: 'D19' }] }, uno);
    const avr = new AvrBoard(
      compile('#include <Wire.h>\n#include <LiquidCrystal_I2C.h>\nLiquidCrystal_I2C lcd(0x27, 16, 2);\nvoid setup(){lcd.init();lcd.backlight();lcd.setCursor(2,0);lcd.print("Hello!");lcd.setCursor(0,1);lcd.print(millis() < 5000 ? "Tariro" : "late");}\nvoid loop(){}'),
      sim,
    );
    // The library waits a second after power-up before it sets the controller up, as the HD44780 needs.
    await avr.run(1600);
    const s = sim.getState().parts['lcd']!;
    expect(s.lcd!.lines).toEqual(['  Hello!        ', 'Tariro          ']);
    expect(s.level).toBe(1);
  });

  it('LiquidCrystal_I2C at the wrong address: nothing answers and the LCD stays blank', async () => {
    const sim = new CircuitSimulator({ parts: [{ kind: 'lcd', id: 'lcd', label: 'LCD', gnd: 'GND', vcc: '5V', sda: 'D18', scl: 'D19' }] }, uno);
    const avr = new AvrBoard(compile('#include <Wire.h>\n#include <LiquidCrystal_I2C.h>\nLiquidCrystal_I2C lcd(0x3F, 16, 2);\nvoid setup(){lcd.init();lcd.backlight();lcd.print("Hello!");}\nvoid loop(){}'), sim);
    await avr.run(1600);
    expect(sim.getState().parts['lcd']!.lcd!.ready).toBe(false);
  });

  it('TCS3200: pulseIn times the square wave the filter selects, so a red card reads strongest on red', async () => {
    const sim = new CircuitSimulator(
      { parts: [{ kind: 'colour-sensor', id: 'c', label: 'Colour sensor', s0: 'D4', s1: 'D5', oe: 'GND', gnd: 'GND', s3: 'D11', s2: 'D10', out: 'D12', vcc: '5V' }] },
      uno,
    );
    sim.setColour('c', SAMPLE_COLOURS['red']!);
    let out = '';
    const avr = new AvrBoard(
      compile(
        'long col(int s2,int s3){digitalWrite(10,s2);digitalWrite(11,s3);delay(5);return pulseIn(12,LOW,50000UL);}\n' +
          'void setup(){Serial.begin(115200);pinMode(4,OUTPUT);pinMode(5,OUTPUT);pinMode(10,OUTPUT);pinMode(11,OUTPUT);pinMode(12,INPUT);digitalWrite(4,HIGH);digitalWrite(5,LOW);}\n' +
          'void loop(){Serial.print(col(LOW,LOW));Serial.print(" ");Serial.print(col(HIGH,HIGH));Serial.print(" ");Serial.println(col(LOW,HIGH));delay(100);}',
      ),
      sim,
      (t) => (out += t),
    );
    await avr.run(400);
    const [r, g, b] = out.trim().split(/\r?\n/)[0]!.split(' ').map(Number) as [number, number, number];
    // At 20 % a red card's red channel is about 14 kHz: a LOW half-period of about 35 µs.
    expect(r).toBeGreaterThan(25);
    expect(r).toBeLessThan(50);
    expect(g).toBeGreaterThan(3 * r);
    expect(b).toBeGreaterThan(3 * r);
  });
});
