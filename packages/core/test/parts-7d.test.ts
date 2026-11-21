/** Phase 7d: RGB LED, servo and light sensor in the simulator. */
import { describe, expect, it } from 'vitest';
import { analyseLayout, CircuitSimulator, getBoard, ldrOhms, legHoles, type Circuit } from '../src/index.js';

const uno = getBoard('arduino-uno');

describe('new parts', () => {
  it('RGB LED: each colour leg through its own resistor; purple is red and blue', async () => {
    const c: Circuit = {
      parts: [
        { kind: 'resistor', id: 'rr', label: 'R', a: 'D9', b: 'r', ohms: 220 },
        { kind: 'resistor', id: 'rg', label: 'G', a: 'D10', b: 'g', ohms: 220 },
        { kind: 'resistor', id: 'rb', label: 'B', a: 'D11', b: 'b', ohms: 220 },
        { kind: 'rgb-led', id: 'rgb', label: 'RGB LED 1', r: 'r', g: 'g', b: 'b', cathode: 'GND' },
      ],
    };
    const sim = new CircuitSimulator(c, uno);
    await sim.digitalWrite(9, true);
    await sim.digitalWrite(11, true);
    const [r, g, b] = sim.getState().parts['rgb']!.rgb!;
    expect(r).toBeGreaterThan(0.5);
    expect(g).toBe(0);
    expect(b).toBeGreaterThan(0.2);
    // Without resistors, a colour takes too much current.
    const bare = new CircuitSimulator({ parts: [{ kind: 'rgb-led', id: 'rgb', label: 'RGB LED 1', r: 'D9', g: 'D10', b: 'D11', cathode: 'GND' }] }, uno);
    await bare.digitalWrite(9, true);
    expect(bare.getState().parts['rgb']!.problem).toMatch(/Each colour leg needs its own resistor/);
  });

  it('servo: turns to the angle a block asks for, but only with power', async () => {
    const powered: Circuit = { parts: [{ kind: 'servo', id: 's', label: 'Servo 1', signal: 'D9', pos: '5V', neg: 'GND' }] };
    const sim = new CircuitSimulator(powered, uno);
    expect(sim.getState().parts['s']!.angle).toBe(90); // where it starts
    await sim.servoWrite(9, 30);
    expect(sim.getState().parts['s']!.angle).toBeCloseTo(30, 5);
    expect(sim.getState().pins['D9']!.mode).toBe('servo');
    // From the width of the pulses, as the Servo library makes them (1.47 ms ≈ 90°).
    await sim.analogWrite(9, Math.round((1.472 / 20) * 255));
    expect(sim.getState().parts['s']!.angle).toBeGreaterThan(80);
    expect(sim.getState().parts['s']!.angle).toBeLessThan(100);
    const unpowered = new CircuitSimulator({ parts: [{ kind: 'servo', id: 's', label: 'Servo 1', signal: 'D9', pos: 'x', neg: 'GND' }] }, uno);
    await unpowered.servoWrite(9, 30);
    expect(unpowered.getState().parts['s']!.angle).toBe(90);
    expect(unpowered.getState().parts['s']!.problem).toMatch(/no power/);
  });

  it('light sensor: in a divider with 10 kΩ, more light reads higher on A0', async () => {
    expect(ldrOhms(0)).toBeGreaterThan(900_000);
    expect(ldrOhms(1)).toBeLessThan(300);
    const c: Circuit = {
      parts: [
        { kind: 'ldr', id: 'ldr', label: 'Light sensor 1', a: '5V', b: 'D14' },
        { kind: 'resistor', id: 'r', label: '10k', a: 'D14', b: 'GND', ohms: 10_000 },
      ],
    };
    const sim = new CircuitSimulator(c, uno);
    sim.setInput('ldr', 0.1);
    const dark = await sim.analogRead(0);
    sim.setInput('ldr', 0.9);
    const bright = await sim.analogRead(0);
    expect(dark).toBeLessThan(200);
    expect(bright).toBeGreaterThan(800);
  });

  it('on the breadboard: legs where they belong, joined into the circuit', () => {
    expect(legHoles({ kind: 'rgb-led', row: 0, col: 5, rotation: 0 })).toEqual(['bb:a5', 'bb:a6', 'bb:a7', 'bb:a8']);
    expect(legHoles({ kind: 'servo', row: 0, col: 5, rotation: 0 })).toEqual(['bb:a5', 'bb:a6', 'bb:a7']);
    const a = analyseLayout(
      {
        version: 1,
        parts: [{ id: 'sv', kind: 'servo', row: 0, col: 5, rotation: 0 }],
        wires: [
          { id: 'w1', from: 'pin:9', to: 'bb:b5', colour: '#fb8c00' },
          { id: 'w2', from: 'pin:5V', to: 'bb:b6', colour: '#e53935' },
          { id: 'w3', from: 'pin:GND', to: 'bb:b7', colour: '#212121' },
        ],
      },
      uno,
    );
    expect(a.circuit.parts).toEqual([{ kind: 'servo', id: 'sv', label: 'Servo 1', signal: 'D9', pos: '5V', neg: 'GND' }]);
  });
});
