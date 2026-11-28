/** Machine-learning blocks: code for the board, and running in the simulator. */
import { describe, expect, it } from 'vitest';
import { CircuitSimulator, generateArduino, generateMicroPython, getBoard, LiveRun } from '@tariro-studio/core';
import { createRegistry } from '../src/index.js';
import { lightModel, mlWorkspace, soilModel } from './ml-programs.js';

const registry = createRegistry();
const uno = getBoard('arduino-uno');

describe('machine learning blocks', () => {
  it('write the trained model into the C++, reading its pins', () => {
    const r = generateArduino(mlWorkspace(), uno, registry, { dataModels: [soilModel, lightModel] });
    expect(r.warnings).toEqual([]);
    expect(r.code).toContain('int tml_soil_class()');
    expect(r.code).toContain('analogRead(A0) / 1023.0');
    expect(r.code).toContain('(tml_soil_class() == 1)');
    expect(r.code).toContain('float tml_brightness_predict()');
  });

  it('warn when the model is missing or untrained', () => {
    const r = generateArduino(mlWorkspace(), uno, registry, { dataModels: [{ ...soilModel, trained: undefined }] });
    expect(r.warnings.map((w) => w.message).join(' ')).toMatch(/not trained yet/);
  });

  it('write MicroPython for an ESP32, reading ADC as a share of full scale', () => {
    const r = generateMicroPython(mlWorkspace(), getBoard('esp32-s3-devkitc'), registry, { dataModels: [soilModel, lightModel] });
    expect(r.code).toContain('def tml_soil_class():');
    expect(r.code).toMatch(/ADC\(Pin\(\d+\)\)\.read_u16\(\) \/ 65535/);
  });

  it('run in the simulator: a dry soil reading lights pin 13 and names the class', async () => {
    const sim = new CircuitSimulator(
      {
        parts: [
          { kind: 'potentiometer', id: 'soil', label: 'Soil', high: '5V', wiper: 'D14', low: 'GND', ohms: 10_000 },
          { kind: 'potentiometer', id: 'light', label: 'Light', high: '5V', wiper: 'D15', low: 'GND', ohms: 10_000 },
        ],
      },
      uno,
    );
    sim.setInput('soil', 0.9); // AO at 90 % of full scale: dry
    sim.setInput('light', 0.5);
    let clock = 0;
    const printed: string[] = [];
    const run = new LiveRun(mlWorkspace(), uno, registry, { io: sim, now: () => clock, sleep: async (ms) => {
        // Like a real timer, a wait lets other work run (the test's own loop among it).
        clock += ms;
        await new Promise((r) => setImmediate(r));
      }, print: (t) => void printed.push(t), dataModels: [soilModel, lightModel] }, 'simulation');
    let ended: unknown;
    const done = run.run().then((r) => (ended = r));
    // Until 1.5 s of program time, or the program ends by itself (an error would end it at once).
    while (clock < 1500 && ended === undefined) await new Promise((r) => setImmediate(r));
    run.stop();
    expect(await done).toMatchObject({ outcome: 'stopped' });
    expect(printed.join('')).toMatch(/^dry\n/);
    expect(sim.getState().pins['D13']?.volts).toBeGreaterThan(4);
    // 255 − 200 × 0.5 = 155 on pin 9.
    expect(sim.getState().pins['D9']?.volts).toBeCloseTo((155 / 255) * 5, 1);
  });
});
