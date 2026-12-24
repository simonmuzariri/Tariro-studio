/**
 * Every part on the workbench has an example, and every one of those examples works: its bench has no
 * wiring errors, the circuit check agrees with its program, and in the simulator the part does what the
 * example says (an LED lights, a relay clicks, a stepper turns, a reading prints).
 */
import { describe, expect, it } from 'vitest';
import {
  analyseLayout,
  CATALOGUE,
  checkLive,
  checkWiring,
  CircuitSimulator,
  generateArduino,
  getBoard,
  LiveRun,
  PLACEABLE,
  type SimState,
} from '@tariro-studio/core';
import { createRegistry, EXAMPLES } from '../src/index.js';
import { PARTS_EXAMPLES } from '../src/examples-parts.js';

const registry = createRegistry();
const byName = (name: string) => {
  const e = EXAMPLES.find((x) => x.name === name);
  if (!e) throw new Error(`No example ${name}`);
  return e;
};

interface Sample {
  t: number;
  state: SimState;
  printed: string;
}

/** Run an example in the simulator for `ms` of simulated time; `stimulus` changes the bench as time passes. */
async function simulate(name: string, ms: number, stimulus?: (sim: CircuitSimulator, t: number) => void): Promise<{ samples: Sample[]; printed: string; sim: CircuitSimulator }> {
  const ex = byName(name);
  const board = getBoard(ex.boards[0]!);
  const sim = new CircuitSimulator(analyseLayout(ex.layout!, board).circuit, board);
  let clock = 0;
  sim.clock = () => clock;
  let printed = '';
  const samples: Sample[] = [];
  stimulus?.(sim, 0);
  const run = new LiveRun(
    ex.workspace,
    board,
    registry,
    {
      io: sim,
      now: () => clock,
      sleep: async (d) => {
        clock += d;
        stimulus?.(sim, clock);
        samples.push({ t: clock, state: sim.getState(), printed });
        if (clock >= ms) run.stop();
        await new Promise((r) => setImmediate(r));
      },
      print: (s) => (printed += s),
    },
    'simulation',
  );
  await run.run();
  return { samples, printed, sim };
}
const between = (samples: Sample[], from: number, to: number) => samples.filter((s) => s.t > from && s.t <= to);
const lit = (s: Sample, id: string) => (s.state.parts[id]?.level ?? 0) > 0.3;

describe('every workbench part has an example', () => {
  // A servo goes on the bench as a kit of its own (its plug on jumper wires): that counts too.
  const placed = new Set<string>(EXAMPLES.flatMap((e) => [...(e.layout?.parts ?? []).map((p) => p.kind), ...(e.layout?.fixtures ?? []).map((f) => f.kind)]));
  const custom = new Set(EXAMPLES.flatMap((e) => (e.layout?.customParts ?? []).map((d) => d.id)));
  it.each([...PLACEABLE])('%s', (kind) => expect(placed.has(kind)).toBe(true));
  it('the 4WD robot car', () => expect(EXAMPLES.some((e) => e.layout?.parts.some((p) => p.kind === 'chassis' && p.fourWheel))).toBe(true));
  it('the servo on its own', () => expect(EXAMPLES.some((e) => e.layout?.fixtures?.some((f) => f.kind === 'servo'))).toBe(true));
  it.each(CATALOGUE.map((c) => c.key))('catalogue part %s', (key) => expect(custom.has(`tariro-${key}`.slice(0, 40))).toBe(true));
  it.each(['esp32-devkit-v1', 'esp8266-nodemcu', 'esp32-s3-supermini', 'xiao-esp32c3', 'esp32-cam'])('board %s', (id) => expect(EXAMPLES.some((e) => e.boards[0] === id)).toBe(true));
});

describe('the parts examples are wired right', () => {
  it.each(PARTS_EXAMPLES.map((e) => e.name))('%s', (name) => {
    const ex = byName(name);
    for (const id of ex.boards) {
      const board = getBoard(id);
      const analysis = analyseLayout(ex.layout!, board);
      expect(analysis.problems.filter((p) => p.severity === 'error')).toEqual([]);
      expect(checkLive(ex.workspace, board, registry, 'simulation')).toEqual([]);
      const { pins } = generateArduino(ex.workspace, board, registry);
      expect(checkWiring(pins ?? [], ex.layout!, board)).toEqual([]);
    }
  });
});

describe('the parts examples work in the simulator', { timeout: 60_000 }, () => {
  it('slide switch: the LED follows the switch', async () => {
    const { samples } = await simulate('part-slide-switch', 2000, (sim, t) => sim.setInput('switch', t >= 1000 ? 1 : 0));
    expect(between(samples, 200, 1000).every((s) => !lit(s, 'led'))).toBe(true);
    expect(between(samples, 1100, 2000).every((s) => lit(s, 'led'))).toBe(true);
  });

  it('potentiometer: the LED dims with the knob', async () => {
    const { samples } = await simulate('part-potentiometer', 2000, (sim, t) => sim.setInput('pot', t >= 1000 ? 0.9 : 0.1));
    const low = samples.find((s) => s.t > 500)!.state.parts['led']!.level;
    const high = samples.at(-1)!.state.parts['led']!.level;
    expect(high).toBeGreaterThan(low + 0.2);
  });

  it('RGB LED: shows red, then green, then blue', async () => {
    const { samples } = await simulate('part-rgb-led', 1600);
    const rgbAt = (t: number) => samples.find((s) => s.t >= t)!.state.parts['rgb']!.rgb!;
    expect(rgbAt(250)[0]).toBeGreaterThan(0.3);
    expect(rgbAt(750)[1]).toBeGreaterThan(0.3);
    expect(rgbAt(1250)[2]).toBeGreaterThan(0.3);
  });

  it('servo: turns to 0°, 90° and 180°', async () => {
    const { samples } = await simulate('part-servo', 1600);
    const angles = new Set(samples.map((s) => Math.round(s.state.parts['servo']?.angle ?? -1)));
    for (const a of [0, 90, 180]) expect(angles.has(a)).toBe(true);
  });

  it('light sensor: the lamp comes on in the dark', async () => {
    const { samples } = await simulate('part-light-sensor', 2000, (sim, t) => sim.setInput('ldr', t >= 1000 ? 0.05 : 0.9));
    expect(between(samples, 300, 1000).every((s) => !lit(s, 'led'))).toBe(true);
    expect(between(samples, 1300, 2000).some((s) => lit(s, 'led'))).toBe(true);
  });

  it('ultrasonic: lights the LED when something is near', async () => {
    const { samples, printed } = await simulate('part-ultrasonic', 2000, (sim, t) => sim.setInput('sonar', t >= 1000 ? 10 / 400 : 100 / 400));
    expect(between(samples, 300, 1000).every((s) => !lit(s, 'led'))).toBe(true);
    expect(between(samples, 1300, 2000).some((s) => lit(s, 'led'))).toBe(true);
    expect(printed).toMatch(/distance: \d+/);
  });

  it('slot sensor: counts what passes through', async () => {
    const { printed } = await simulate('part-slot-sensor', 2000, (sim, t) => sim.setInput('slot', Math.floor(t / 200) % 2));
    expect(printed).toContain('count: 3');
  });

  it('colour sensor: lights the LED of the strongest colour', async () => {
    const { samples } = await simulate('part-colour-sensor', 3000, (sim) => sim.setColour('colour', [0.9, 0.1, 0.1]));
    expect(samples.slice(-5).some((s) => lit(s, 'led-red'))).toBe(true);
    expect(samples.slice(-5).every((s) => !lit(s, 'led-blue'))).toBe(true);
  });

  it('4WD robot car: both sides drive', async () => {
    const { samples } = await simulate('part-4wd-car', 1200);
    const s = samples.find((x) => x.t >= 500)!;
    expect(s.state.parts['motor-a']!.level).toBeGreaterThan(0.3);
    expect(s.state.parts['motor-b']!.level).toBeGreaterThan(0.3);
  });

  it.each([
    ['part-flame-sensor', 'Flame!', 0],
    ['part-pir-sensor', 'Someone moved', 1],
    ['part-touch-sensor', 'Touched', 1],
    ['part-sound-sensor', 'Clap!', 1],
  ] as const)('%s: the alarm answers the sensor', async (name, message) => {
    // The catalogue's detectors are modelled as modules that detect while their input is near (low).
    const { samples, printed } = await simulate(name, 2000, (sim, t) => sim.setInput('sensor', t >= 1000 ? 0.01 : 1));
    expect(between(samples, 300, 1000).every((s) => !lit(s, 'led'))).toBe(true);
    expect(between(samples, 1100, 2000).some((s) => lit(s, 'led'))).toBe(true);
    expect(printed).toContain(message);
  });

  it.each([
    ['part-water-level', 0.9, 0.1],
    ['part-rain-sensor', 0.9, 0.1],
    ['part-light-module', 0.1, 0.9],
  ] as const)('%s: the reading and the LED follow the sensor', async (name, on, off) => {
    const { samples, printed } = await simulate(name, 2000, (sim, t) => sim.setInput('sensor', t >= 1000 ? on : off));
    expect(between(samples, 400, 1000).every((s) => !lit(s, 'led'))).toBe(true);
    expect(between(samples, 1400, 2000).some((s) => lit(s, 'led'))).toBe(true);
    expect(printed).toMatch(/level: \d+ %/);
  });

  it('photoresistor: the reading rises with the light', async () => {
    const { printed } = await simulate('part-photoresistor', 2000, (sim, t) => sim.setInput('ldr', t >= 1000 ? 0.9 : 0.1));
    const values = [...printed.matchAll(/A0 = (\d+)/g)].map((m) => Number(m[1]));
    expect(values.at(-1)!).toBeGreaterThan(values[0]! + 200);
  });

  it('DHT11: prints the temperature and humidity', async () => {
    const { printed } = await simulate('part-dht11', 2500, (sim) => sim.setInput('dht', 0.5));
    expect(printed).toContain('temperature: 25 C');
    expect(printed).toContain('humidity: 55 %');
  });

  it('weather station: the OLED shows the readings', async () => {
    const { samples } = await simulate('part-weather-oled', 2500, (sim) => sim.setInput('dht', 0.6));
    const oled = samples.at(-1)!.state.parts['oled']!.oled!;
    expect(oled.map((l) => l.text)).toEqual(['Weather', '30 C', '48 %']);
  });

  it('relay: switches the lamp on and off', async () => {
    const { samples } = await simulate('part-relay-1', 4500);
    expect(between(samples, 200, 1900).every((s) => s.state.parts['relay']!.on && lit(s, 'lamp'))).toBe(true);
    expect(between(samples, 2200, 3900).every((s) => !s.state.parts['relay']!.on && !lit(s, 'lamp'))).toBe(true);
  });

  it.each([
    ['part-relay-2', 2],
    ['part-relay-4', 4],
  ] as const)('%s: each relay lights its LED in turn', async (name, count) => {
    const { samples } = await simulate(name, count * 500 + 100);
    for (let i = 0; i < count; i++) {
      const s = samples.find((x) => x.t >= i * 500 + 250)!;
      for (let k = 0; k < count; k++) expect(lit(s, `led-${k + 1}`)).toBe(k === i);
    }
  });

  it('L298N: drives both motors forward, then backward, then stops', async () => {
    const { samples } = await simulate('part-l298n', 3000);
    const at = (t: number) => samples.find((s) => s.t >= t)!.state.parts;
    expect(at(500)['motor-1']!.level).toBeGreaterThan(0.2);
    expect(at(500)['motor-2']!.level).toBeGreaterThan(0.2);
    expect(at(1500)['motor-1']!.level).toBeLessThan(-0.1);
    expect(Math.abs(at(2500)['motor-1']!.level)).toBeLessThan(0.05);
  });

  it('ULN2003: the stepper turns half-step by half-step', async () => {
    const { samples } = await simulate('part-uln2003-stepper', 1200);
    // 64 rounds of the 8 half-steps: 511 moves after the first pattern, then the next round's first makes 512.
    expect(Math.max(...samples.map((s) => s.state.parts['driver']!.steps ?? 0))).toBeGreaterThanOrEqual(511);
  });

  it('A4988: the NEMA 17 turns a whole turn and back', async () => {
    const { samples } = await simulate('part-a4988-nema17', 2000);
    const steps = samples.map((s) => s.state.parts['driver']!.steps ?? 0);
    expect(Math.max(...steps)).toBe(200);
    expect(steps.at(-1)!).toBeLessThan(200);
  });

  it('tactile buttons: says which one is pressed', async () => {
    const { printed } = await simulate('part-tactile-buttons', 1000, (sim, t) => sim.setInput('button-green', t >= 300 && t < 600 ? 1 : 0));
    expect(printed).toContain('green button');
    expect(printed).not.toContain('red button');
  });

  it('LED parade: every LED lights in turn', async () => {
    const { samples } = await simulate('part-led-parade', 2200);
    for (const key of ['led-red', 'led-yellow', 'led-green', 'led-blue', 'led-white', 'led-warm', 'led-bicolour', 'led-uv', 'led-ir', 'led-2835']) expect(samples.some((s) => lit(s, key))).toBe(true);
  });

  it('RGB module: lights red first', async () => {
    const { samples } = await simulate('part-rgb-module', 500);
    expect(samples.find((s) => s.t >= 200)!.state.parts['rgb']!.rgb![0]).toBeGreaterThan(0.3);
  });

  it('RGB LEDs with resistors: both light, within their current', async () => {
    const { samples } = await simulate('part-rgb-resistors', 600);
    const s = samples.find((x) => x.t >= 300)!;
    for (const id of ['rgb-bare', 'rgb-5050']) {
      expect(s.state.parts[id]!.rgb![1]).toBeGreaterThan(0.3);
      expect(s.state.parts[id]!.problem).toBeUndefined();
    }
  });

  it('multimeter: the LED blinks', async () => {
    const { samples } = await simulate('part-multimeter', 4000);
    expect(between(samples, 100, 1900).every((s) => lit(s, 'led'))).toBe(true);
    expect(between(samples, 2100, 3900).every((s) => !lit(s, 'led'))).toBe(true);
    // On DC volts the meter reads the LED's forward voltage while it is lit, and 0 V while it is off.
    expect(between(samples, 100, 1900).every((s) => Math.abs((s.state.parts['meter']?.volts ?? 0) - 2) < 0.4)).toBe(true);
    expect(between(samples, 2100, 3900).every((s) => Math.abs(s.state.parts['meter']?.volts ?? 1) < 0.05)).toBe(true);
  });

  it.each(['board-esp32-devkit-v1', 'board-esp8266-nodemcu', 'board-esp32-s3-supermini', 'board-xiao-esp32c3', 'board-esp32-cam', 'part-esp-boards'])('%s: blinks', async (name) => {
    const { samples } = await simulate(name, 2000);
    const id = name === 'part-esp-boards' ? undefined : 'led';
    if (id) {
      expect(samples.some((s) => lit(s, id))).toBe(true);
      expect(samples.some((s) => !lit(s, id))).toBe(true);
    } else expect(samples.some((s) => (s.state.pins['D13']?.volts ?? 0) > 2)).toBe(true);
  });

  it('beepers: the buzzer module in the breadboard and the two alarms sound in turn', async () => {
    const { samples } = await simulate('part-beepers', 2000);
    for (const id of ['module', 'alarm-30', 'alarm-23']) {
      expect(samples.some((s) => lit(s, id)), id).toBe(true);
      expect(samples.some((s) => !lit(s, id)), id).toBe(true);
    }
  });

  it('knobs: the pot in the breadboard and the two on the table are read', async () => {
    const { printed } = await simulate('part-knobs', 1500, (sim) => {
      sim.setInput('pot-12', 0.2);
      sim.setInput('pot-16', 0.5);
      sim.setInput('pot-24', 0.8);
    });
    expect(printed).toMatch(/A0: 2\d % {2}A1: [45]\d % {2}A2: [78]\d %/);
  });

  it('sonar pan: the servo under the holder sweeps', async () => {
    const { samples } = await simulate('part-sonar-pan', 2000);
    const angles = new Set(samples.map((s) => Math.round(s.state.parts['pan']?.angle ?? -1)));
    for (const a of [30, 90, 150]) expect(angles.has(a)).toBe(true);
  });

  it('no example damages anything', async () => {
    for (const e of PARTS_EXAMPLES) {
      const { samples } = await simulate(e.name, 1500);
      const problems = [...new Set(samples.flatMap((s) => s.state.problems))];
      expect({ name: e.name, problems }).toEqual({ name: e.name, problems: [] });
    }
  });
});
