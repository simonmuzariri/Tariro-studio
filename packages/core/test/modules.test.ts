/**
 * The sensor modules and the 9 V battery, against how the real parts behave (datasheets):
 * FC-51 (LM393, OUT LOW within its trimmer's range), HC-SR04 (5 V, 58 µs of echo a centimetre,
 * 2–400 cm), the LM393 slot sensor (OUT HIGH while the slot is blocked) and a PP3 battery
 * (about 9.4 V with no load, about 1.7 Ω inside).
 */
import { describe, expect, it } from 'vitest';
import { analyseLayout, BATTERY_VOLTS, CircuitSimulator, getBoard, SENSOR_SPAN, type Circuit, type CircuitLayout, type PlacedPart, type Wire } from '../src/index.js';

const uno = getBoard('arduino-uno');
const esp = getBoard('malkon-esp32s3');

describe('FC-51 IR obstacle sensor', () => {
  const circuit: Circuit = { parts: [{ kind: 'ir-obstacle', id: 'ir', label: 'IR sensor', vcc: '5V', gnd: 'GND', out: 'D2', rangeCm: 15 }] };

  it('OUT stays HIGH with nothing in range, and goes LOW (its LED on) for something nearer than the trimmer is set to', async () => {
    const sim = new CircuitSimulator(circuit, uno);
    expect(await sim.digitalRead(2, false)).toBe(true);
    expect(sim.getState().parts['ir']!.level).toBe(0);
    sim.setInput('ir', 10 / SENSOR_SPAN['ir-obstacle']); // 10 cm away
    expect(await sim.digitalRead(2, false)).toBe(false);
    expect(sim.getState().parts['ir']).toMatchObject({ level: 1, amount: 10 });
    sim.setInput('ir', 20 / SENSOR_SPAN['ir-obstacle']); // beyond its 15 cm
    expect(await sim.digitalRead(2, false)).toBe(true);
    // It draws about 20 mA from 5 V.
    expect(sim.getState().parts['ir']!.milliamps).toBeCloseTo(20, 0);
  });

  it('says so when VCC and GND are swapped, and works at 3.3 V on an ESP32', async () => {
    const swapped = new CircuitSimulator({ parts: [{ ...circuit.parts[0]!, vcc: 'GND', gnd: '5V' } as Circuit['parts'][number]] }, uno);
    expect(swapped.getState().problems.join(' ')).toContain('VCC and GND are swapped');
    const on3v3 = new CircuitSimulator({ parts: [{ ...circuit.parts[0]!, vcc: '3V3', out: 'D21' } as Circuit['parts'][number]] }, esp);
    on3v3.setInput('ir', 5 / SENSOR_SPAN['ir-obstacle']);
    expect(await on3v3.digitalRead(21, false)).toBe(false);
    expect(on3v3.getState().problems).toEqual([]);
  });
});

describe('HC-SR04 ultrasonic sensor', () => {
  const sonar = (vcc = '5V', echo = 'D13', trig = 'D12'): Circuit => ({ parts: [{ kind: 'ultrasonic', id: 's', label: 'Ultrasonic sensor', vcc, trig, echo, gnd: 'GND' }] });

  it('measures the distance set for it, within its 2–400 cm range (0 = no echo)', () => {
    const sim = new CircuitSimulator(sonar(), uno);
    expect(sim.distanceCm(12, 13)).toBeCloseTo(100, 0); // starts with something 1 m away
    sim.setInput('s', 25 / SENSOR_SPAN.ultrasonic);
    expect(sim.distanceCm(12, 13)).toBeCloseTo(25, 0);
    sim.setInput('s', 1 / SENSOR_SPAN.ultrasonic);
    expect(sim.distanceCm(12, 13)).toBe(0); // too near to hear
    expect(sim.distanceCm(11, 13)).toBe(0); // the program triggers another pin
  });

  it('needs 5 V: on 3.3 V it does not work, and on an ESP32 its 5 V ECHO needs a divider', () => {
    const weak = new CircuitSimulator(sonar('3V3', 'D13'), esp);
    expect(weak.distanceCm(12, 13)).toBe(0);
    expect(weak.getState().problems.join(' ')).toContain('It needs 5 V on VCC');
    const hot = new CircuitSimulator(sonar('5V', 'D13'), esp);
    expect(hot.getState().problems.join(' ')).toContain('voltage divider');
  });
});

describe('slot (fork) speed sensor', () => {
  const circuit: Circuit = { parts: [{ kind: 'speed-sensor', id: 'slot', label: 'Slot sensor', vcc: '5V', gnd: 'GND', out: 'D3', slots: 20 }] };

  it('OUT is LOW while light passes and HIGH while something blocks the slot', async () => {
    const sim = new CircuitSimulator(circuit, uno);
    expect(await sim.digitalRead(3, false)).toBe(false);
    sim.setSlotBlocked('slot', true);
    expect(await sim.digitalRead(3, false)).toBe(true);
    expect(sim.getState().parts['slot']!.level).toBe(1);
  });

  it('a 20-slot disc at 300 RPM gives 100 pulses a second', async () => {
    const sim = new CircuitSimulator(circuit, uno);
    let t = 0;
    sim.clock = () => t;
    sim.setInput('slot', 300 / SENSOR_SPAN['speed-sensor']);
    let rising = 0;
    let last = await sim.digitalRead(3, false);
    for (t = 0; t < 1000; t += 0.5) {
      const now = await sim.digitalRead(3, false);
      if (now && !last) rising++;
      last = now;
    }
    expect(rising).toBeGreaterThanOrEqual(99);
    expect(rising).toBeLessThanOrEqual(100);
    expect(sim.slotSensors()).toEqual([{ pin: 3, rpm: 300, slots: 20, blocked: false }]);
  });
});

describe('9 V battery', () => {
  let n = 0;
  const part = (p: Omit<PlacedPart, 'id'>): PlacedPart => ({ id: `p-${++n}`, ...p });
  const wire = (from: string, to: string): Wire => ({ id: `w-${++n}`, from, to, colour: '#e53935' });
  const layout = (parts: PlacedPart[], wires: Wire[]): CircuitLayout => ({ version: 1, parts, wires });
  const run = (l: CircuitLayout) => {
    const a = analyseLayout(l, uno);
    return new CircuitSimulator(a.circuit, uno).getState();
  };

  it('lights an LED through 470 Ω, and sags a little under load', () => {
    // Battery leads in a1 (+) and a2 (−); 470 Ω from b1 to b6; the LED from c6 (+) to c2's strip… across rows.
    const bat = part({ kind: 'battery', row: 0, col: 1, rotation: 0 });
    const r = part({ kind: 'resistor', row: 1, col: 1, rotation: 0, ohms: 470 }); // b1–b5
    const led = part({ kind: 'led', row: 2, col: 5, rotation: 0, colour: 'red' }); // c5 (+), c6 (−)
    const s = run(layout([bat, r, led], [wire('bb:d6', 'bb:d2')]));
    const lit = s.parts[led.id]!;
    expect(lit.level).toBeGreaterThan(0.3);
    expect(lit.milliamps).toBeGreaterThan(14);
    expect(lit.milliamps).toBeLessThan(17);
    const b = s.parts[bat.id]!;
    expect(b.volts).toBeLessThan(BATTERY_VOLTS);
    expect(b.volts).toBeGreaterThan(9.3);
    expect(s.problems).toEqual([]);
  });

  it('says so when its leads are shorted, or it is wired to a pin', () => {
    const bat = part({ kind: 'battery', row: 0, col: 1, rotation: 0 });
    expect(run(layout([bat], [wire('bb:b1', 'bb:b2')])).problems.join(' ')).toContain('short circuit');
    const onPin = run(layout([bat], [wire('bb:b1', 'pin:7'), wire('bb:b2', 'pin:GND')]));
    expect(onPin.problems.join(' ')).toContain('Pin 7 gets 9.');
    expect(onPin.problems.join(' ')).toContain('never to a pin');
  });
});
