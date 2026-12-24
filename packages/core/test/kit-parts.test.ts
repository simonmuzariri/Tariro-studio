/**
 * The traffic light module, the I²C LCD, the soil moisture sensor, the mini water pump and the
 * TCS3200 colour sensor, against how the real parts behave: the HD44780 takes 4-bit nibbles from
 * a PCF8574T at 0x27; the soil probe and a 10 kΩ resistor divide VCC; a 3–5 V pump draws about
 * 180 mA; the TCS3200's frequency follows S0–S3.
 */
import { describe, expect, it } from 'vitest';
import {
  analyseLayout,
  CircuitSimulator,
  colourFrequency,
  getBoard,
  LcdController,
  lcdCursorBytes,
  lcdInitBytes,
  lcdTextBytes,
  PART_KINDS,
  SAMPLE_COLOURS,
  type Circuit,
  type CircuitLayout,
} from '../src/index.js';

const uno = getBoard('arduino-uno');
const esp = getBoard('malkon-esp32s3');

describe('HD44780 behind a PCF8574T', () => {
  it('shows what LiquidCrystal_I2C sends: init, setCursor, print', () => {
    const lcd = new LcdController();
    expect(lcd.view().ready).toBe(false);
    for (const b of [...lcdInitBytes(), ...lcdCursorBytes(3, 0), ...lcdTextBytes('Hello'), ...lcdCursorBytes(0, 1), ...lcdTextBytes('Tariro 42')]) lcd.write(b);
    const v = lcd.view();
    expect(v).toMatchObject({ ready: true, displayOn: true, backlight: true });
    expect(v.lines[0]).toBe('   Hello        ');
    expect(v.lines[1]).toBe('Tariro 42       ');
  });

  it('clear empties the screen; text past the 16th column is off the screen', () => {
    const lcd = new LcdController();
    for (const b of [...lcdInitBytes(), ...lcdTextBytes('ABCDEFGHIJKLMNOPQRS')]) lcd.write(b);
    expect(lcd.view().lines[0]).toBe('ABCDEFGHIJKLMNOP');
    for (const b of [0x08, 0x0c, 0x08, 0x1c, 0x18]) lcd.write(b); // clear (0x01): high nibble 0, low nibble 1, with E pulses
    expect(lcd.view().lines[0]).toBe(' '.repeat(16));
  });
});

describe('LCD 16×2 on I²C', () => {
  const lcd = (vcc = '5V', sda = 'D18', scl = 'D19'): Circuit => ({ parts: [{ kind: 'lcd', id: 'lcd', label: 'LCD', gnd: 'GND', vcc, sda, scl }] });

  it('answers at 0x27 on the Uno’s A4/A5 and shows the text; nothing answers at 0x3F', () => {
    const sim = new CircuitSimulator(lcd(), uno);
    expect(sim.i2cStart(0x3f)).toBe(false);
    expect(sim.i2cStart(0x27)).toBe(true);
    // Powered but never set up: the backlight is off and nothing is shown yet.
    expect(sim.getState().parts['lcd']!.lcd!.ready).toBe(false);
    sim.i2cWrite(0x27, [...lcdInitBytes(), ...lcdTextBytes('Hi!')]);
    const s = sim.getState().parts['lcd']!;
    expect(s.lcd!.lines[0]).toBe('Hi!             ');
    expect(s.level).toBe(1); // backlight on
    // The pull-ups hold SDA and SCL at 5 V; it draws about 20–25 mA.
    expect(s.milliamps).toBeGreaterThan(18);
    expect(sim.getState().nodes['D18']).toBeGreaterThan(4.9);
  });

  it('on the wrong pins the program cannot reach it, and on 3.3 V its characters do not show', () => {
    const wrong = new CircuitSimulator(lcd('5V', 'D2', 'D3'), uno);
    expect(wrong.i2cStart(0x27)).toBe(false);
    expect(wrong.getState().parts['lcd']!.problem).toMatch(/SDA goes to/);
    const low = new CircuitSimulator(lcd('3V3', 'D40', 'D39'), esp);
    expect(low.i2cWrite(0x27, [...lcdInitBytes(), ...lcdTextBytes('Hi')])).toBe(true);
    expect(low.getState().parts['lcd']!.lcd!.lines[0]).toBe(' '.repeat(16));
    expect(low.getState().parts['lcd']!.problem).toMatch(/5 V/);
  });

  it('on a 3.3 V board, its pull-ups to 5V put 5 V on the board’s SDA and SCL', () => {
    const sim = new CircuitSimulator(lcd('5V', 'D40', 'D39'), esp);
    expect(sim.getState().problems.some((p) => /Pin SDA.*5\.0 V/.test(p))).toBe(true);
  });
});

describe('traffic light module', () => {
  it('lights the LED whose pin is HIGH, through the resistor on the module', async () => {
    const sim = new CircuitSimulator({ parts: [{ kind: 'traffic-light', id: 't', label: 'Traffic light', r: 'D10', y: 'D11', g: 'D12', gnd: 'GND' }] }, uno);
    await sim.digitalWrite(10, true);
    const s = sim.getState().parts['t']!;
    expect(s.lights![0]).toBeGreaterThan(0.5);
    expect(s.lights![1]).toBe(0);
    expect(s.lights![2]).toBe(0);
    // About 14 mA through 220 Ω: safe for the pin.
    expect(s.milliamps).toBeGreaterThan(10);
    expect(s.milliamps).toBeLessThan(20);
  });
});

describe('soil moisture sensor', () => {
  const soil: Circuit = { parts: [{ kind: 'soil-moisture', id: 'soil', label: 'Soil sensor', vcc: '5V', gnd: 'GND', dout: 'D7', aout: 'D14' }] };

  it('AO reads high in dry soil and falls as it gets wetter; DO goes LOW past the trimmer', async () => {
    const sim = new CircuitSimulator(soil, uno);
    sim.setInput('soil', 0);
    const dry = await sim.analogRead(0);
    expect(dry).toBeGreaterThan(1000);
    expect(await sim.digitalRead(7, false)).toBe(true);
    sim.setInput('soil', 1);
    const water = await sim.analogRead(0);
    expect(water).toBeGreaterThan(200);
    expect(water).toBeLessThan(400);
    expect(await sim.digitalRead(7, false)).toBe(false);
    expect(sim.getState().parts['soil']!.level).toBe(1); // DO LED on
  });
});

describe('mini water pump', () => {
  it('pumps from 5 V, draws about 180 mA, and is too much for a pin', async () => {
    const supply = new CircuitSimulator({ parts: [{ kind: 'water-pump', id: 'p', label: 'Pump', pos: '5V', neg: 'GND' }] }, uno);
    const s = supply.getState().parts['p']!;
    expect(s.milliamps).toBeGreaterThan(150);
    expect(s.milliamps).toBeLessThan(200);
    expect(s.amount).toBeGreaterThan(90);
    supply.setInput('p', 0); // lifted out of the water
    expect(supply.getState().parts['p']!.problem).toMatch(/running dry/);
    const pin = new CircuitSimulator({ parts: [{ kind: 'water-pump', id: 'p', label: 'Pump', pos: 'D9', neg: 'GND' }] }, uno);
    await pin.digitalWrite(9, true);
    expect(pin.getState().parts['p']!.problem).toMatch(/a pin cannot power a pump/);
  });
});

describe('TCS3200 colour sensor', () => {
  const sensor: Circuit = {
    parts: [{ kind: 'colour-sensor', id: 'c', label: 'Colour sensor', s0: 'D4', s1: 'D5', oe: 'GND', gnd: 'GND', s3: 'D11', s2: 'D10', out: 'D12', vcc: '5V' }],
  };

  it('its frequency follows the scaling and the filter, as in the datasheet', () => {
    const white = SAMPLE_COLOURS['white']!;
    expect(colourFrequency(white, false, false, false, false)).toBe(0); // powered down
    const f20 = colourFrequency(white, true, false, false, false);
    expect(colourFrequency(white, true, true, false, false) / f20).toBeCloseTo(5, 1);
    expect(f20 / colourFrequency(white, false, true, false, false)).toBeCloseTo(10, 1);
    const red = SAMPLE_COLOURS['red']!;
    const [r, g, b] = [colourFrequency(red, true, false, false, false), colourFrequency(red, true, false, true, true), colourFrequency(red, true, false, false, true)];
    expect(r).toBeGreaterThan(3 * g);
    expect(r).toBeGreaterThan(3 * b);
  });

  it('pulseIn reads a short LOW pulse for a strong colour, as the block measures it', async () => {
    const sim = new CircuitSimulator(sensor, uno);
    await sim.digitalWrite(4, true); // S0 HIGH, S1 LOW: 20 %
    await sim.digitalWrite(5, false);
    await sim.digitalWrite(10, false); // red filter
    await sim.digitalWrite(11, false);
    sim.setColour('c', SAMPLE_COLOURS['red']!);
    const redOnRed = sim.colourPulseUs(12);
    await sim.digitalWrite(10, true); // green filter
    await sim.digitalWrite(11, true);
    const greenOnRed = sim.colourPulseUs(12);
    expect(redOnRed).toBeGreaterThan(20);
    expect(redOnRed).toBeLessThan(60);
    expect(greenOnRed).toBeGreaterThan(3 * redOnRed);
  });
});

describe('placed on the workbench', () => {
  it('each module’s legs are in the order printed on it', () => {
    expect(PART_KINDS['traffic-light'].legs.map((l) => l.name)).toEqual(['G', 'Y', 'R', 'GND']);
    expect(PART_KINDS.lcd.legs.map((l) => l.name)).toEqual(['GND', 'VCC', 'SDA', 'SCL']);
    expect(PART_KINDS['soil-moisture'].legs.map((l) => l.name)).toEqual(['VCC', 'GND', 'DO', 'AO']);
    expect(PART_KINDS['colour-sensor'].legs.map((l) => l.name)).toEqual(['S0', 'S1', 'OE', 'GND', 'S3', 'S2', 'OUT', 'VCC']);
  });

  it('an LCD wired to 5V, GND, A4 and A5 is on the Uno’s I²C bus', () => {
    const layout: CircuitLayout = {
      version: 1,
      parts: [{ id: 'lcd', kind: 'lcd', row: 0, col: 10, rotation: 0 }],
      wires: [
        { id: 'w1', from: 'bb:b10', to: 'pin:GND', colour: '#212121' },
        { id: 'w2', from: 'bb:b11', to: 'pin:5V', colour: '#e53935' },
        { id: 'w3', from: 'bb:b12', to: 'pin:A4', colour: '#1e88e5' },
        { id: 'w4', from: 'bb:b13', to: 'pin:A5', colour: '#fdd835' },
      ],
    };
    const { circuit, problems } = analyseLayout(layout, uno);
    expect(problems.filter((p) => p.severity === 'error')).toEqual([]);
    const sim = new CircuitSimulator(circuit, uno);
    expect(sim.i2cStart(0x27)).toBe(true);
  });
});
