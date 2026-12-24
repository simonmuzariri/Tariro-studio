import { describe, expect, it } from 'vitest';
import { checkLive, CircuitSimulator, getBoard, LiveRun, type BlockJson, type WorkspaceJson } from '@tariro-studio/core';
import { createRegistry, deriveCircuit, EXAMPLES } from '../src/index.js';
import { block, forever, n, program, t, wait, workspace } from '../src/build.js';

const registry = createRegistry();
const uno = getBoard('arduino-uno');
const tariro = getBoard('tariro');
const example = (name: string) => EXAMPLES.find((e) => e.name === name)!.workspace;
const tick = () => new Promise<void>((r) => setImmediate(r));

/** Run a program against its derived circuit. Time is virtual, so waits pass instantly. */
function simulate(ws: WorkspaceJson, board = uno) {
  const { circuit, wiring } = deriveCircuit(ws, board);
  const sim = new CircuitSimulator(circuit, board);
  const printed: string[] = [];
  let clock = 0;
  const run = new LiveRun(
    ws,
    board,
    registry,
    {
      io: sim,
      sleep: async (ms) => {
        clock += ms;
        await tick();
      },
      now: () => clock,
      print: (t) => void printed.push(t),
    },
    'simulation',
  );
  return { sim, run, wiring, printed, clock: () => clock };
}
const ledLevel = (sim: CircuitSimulator, id: string) => sim.getState().parts[id]!.level;
const println = (value: BlockJson) => block('serial_print', { fields: { MODE: 'println' }, inputs: { VALUE: value } });

describe('circuit derived from blocks', () => {
  it('Blink implies one LED with its resistor on pin 13, and says how to wire it', () => {
    const { circuit, wiring } = deriveCircuit(example('blink'), uno);
    expect(circuit.parts.map((p) => p.kind).sort()).toEqual(['led', 'resistor']);
    expect(wiring).toEqual([{ partId: 'led:D13', title: 'Red LED on pin 13', how: "Pin 13 → 220 Ω resistor → long leg of the LED. Short leg → GND. The board's built-in LED is on this pin too." }]);
  });

  it('several blocks on the same pin share one part', () => {
    const ws = workspace([program(block('basic_led', { fields: { PIN: '9', STATE: 'ON' } }), block('basic_led_brightness', { fields: { PIN: '9' }, inputs: { LEVEL: n(40) } }), block('basic_led', { fields: { PIN: '9', STATE: 'OFF' } }))]);
    expect(deriveCircuit(ws, uno).circuit.parts.filter((p) => p.kind === 'led')).toHaveLength(1);
  });

  it('the Tariro motor blocks imply both motors on the confirmed driver pins', () => {
    const motors = deriveCircuit(example('tariro-motors'), tariro).circuit.parts.filter((p) => p.kind === 'motor');
    expect(motors).toEqual([
      { kind: 'motor', id: 'motor:A', label: 'Motor A (left)', direction: 'D4', speed: 'D5' },
      { kind: 'motor', id: 'motor:B', label: 'Motor B (right)', direction: 'D7', speed: 'D6' },
    ]);
  });
});

describe('block programs driving the simulated circuit', () => {
  it('Blink switches the virtual LED on and off through the solver', async () => {
    const { sim, run, clock } = simulate(example('blink'));
    const seen: number[] = [];
    sim.onChange((s) => seen.push(Math.round(s.parts['led:D13']!.milliamps)));
    const done = run.run();
    while (clock() < 4000) await tick();
    run.stop();
    expect((await done).outcome).toBe('stopped');
    // On (about 13 mA through the 220 Ω resistor and the pin's own 25 Ω), off, on, off…
    expect(seen.slice(0, 4)).toEqual([13, 0, 13, 0]);
  });

  it('a button lights an LED: the program reads the solved pin voltage', async () => {
    const ws = workspace([
      program(
        forever(
          block('controls_if', {
            extraState: { hasElse: true },
            inputs: { IF0: block('sensor_button_pressed', { fields: { PIN: '2' } }) },
            do: { DO0: [block('basic_led', { fields: { PIN: '9', STATE: 'ON' } })], ELSE: [block('basic_led', { fields: { PIN: '9', STATE: 'OFF' } })] },
          }),
          block('tariro_wait_ms', { inputs: { MS: n(20) } }),
        ),
      ),
    ]);
    const { sim, run, clock } = simulate(ws);
    const done = run.run();
    const settle = async () => {
      const until = clock() + 200;
      while (clock() < until) await tick();
    };
    await settle();
    expect(ledLevel(sim, 'led:D9')).toBe(0);
    sim.setInput('button:D2', 1);
    await settle();
    expect(ledLevel(sim, 'led:D9')).toBeGreaterThan(0.75);
    sim.setInput('button:D2', 0);
    await settle();
    expect(ledLevel(sim, 'led:D9')).toBe(0);
    run.stop();
    await done;
  });

  it('a potentiometer dims an LED and its reading is printed 0–100', async () => {
    const level = () => block('sensor_analog_level', { fields: { SENSOR: 'POT', PIN: 'A0' } });
    const ws = workspace([program(forever(block('basic_led_brightness', { fields: { PIN: '3' }, inputs: { LEVEL: level() } }), println(level()), wait(0.1)))]);
    const { sim, run, printed, clock } = simulate(ws);
    const done = run.run();
    const settle = async () => {
      const until = clock() + 400;
      while (clock() < until) await tick();
    };
    sim.setInput('pot:D14', 0);
    await settle();
    expect(ledLevel(sim, 'led:D3')).toBe(0);
    sim.setInput('pot:D14', 1);
    await settle();
    expect(ledLevel(sim, 'led:D3')).toBeGreaterThan(0.75);
    run.stop();
    await done;
    expect(printed).toContain('0\n');
    expect(printed).toContain('100\n');
  });

  it('the traffic-light block lights the right colours', async () => {
    const light = (l: string) => block('act_traffic_light', { fields: { RED: '10', YELLOW: '11', GREEN: '12', LIGHT: l } });
    const { sim, run } = simulate(workspace([program(light('RED_YELLOW'))]));
    expect((await run.run()).outcome).toBe('finished');
    expect(ledLevel(sim, 'led:D10')).toBeGreaterThan(0.7);
    expect(ledLevel(sim, 'led:D11')).toBeGreaterThan(0.7);
    expect(ledLevel(sim, 'led:D12')).toBe(0);
  });

  it('the Tariro motor example drives both virtual motors forward, stops, then reverses', async () => {
    const { sim, run, clock } = simulate(example('tariro-motors'), tariro);
    const speeds: string[] = [];
    sim.onChange((s) => {
      const now = `${s.parts['motor:A']!.level.toFixed(1)},${s.parts['motor:B']!.level.toFixed(1)}`;
      if (speeds.at(-1) !== now) speeds.push(now);
    });
    const done = run.run();
    while (clock() < 4200) await tick();
    run.stop();
    await done;
    expect(speeds).toContain('0.6,0.6'); // both forward at 60 %
    expect(speeds).toContain('0.0,0.0'); // stopped
    expect(speeds).toContain('-0.4,-0.4'); // both backward at 40 %
  });

  it('says which blocks and boards the simulator cannot handle yet', () => {
    // Servos are simulated since 7d.
    const servo = block('act_servo', { fields: { PIN: '9' }, inputs: { ANGLE: n(90) } });
    expect(checkLive(workspace([program(servo)]), uno, registry, 'simulation')).toEqual([]);
    // The OLED is simulated now; the MPU-6050 is not yet.
    const imu = block('sensor_mpu6050', { fields: { READING: 'AX' } });
    expect(checkLive(workspace([program(block('serial_print', { fields: { MODE: 'println' }, inputs: { VALUE: imu } }))]), uno, registry, 'simulation')).toEqual([{ blockId: imu.id, message: 'This block cannot run in the simulator yet.' }]);
    // The ESP32 is simulated (at 3.3 V); live mode still needs an AVR board with Firmata.
    expect(checkLive(example('blink'), getBoard('malkon-esp32s3'), registry, 'simulation')).toEqual([]);
    expect(checkLive(example('blink'), getBoard('malkon-esp32s3'), registry)[0]?.message).toBe('Live mode is not available for Malkon ESP32 (ESP32-S3) yet. Use Upload instead.');
    expect(checkLive(example('blink'), uno, registry, 'simulation')).toEqual([]);
  });
});

describe('the Malkon ESP32 (ESP32-S3) in the simulator', () => {
  const esp = getBoard('malkon-esp32s3');

  it('Blink lights the LED on D13 from a 3.3 V pin', async () => {
    const { sim, run, clock } = simulate(example('blink'), esp);
    const seen: Array<[number, number]> = [];
    sim.onChange((st) => seen.push([Math.round(st.parts['led:D13']!.milliamps), st.pins['D13']?.volts ?? 0]));
    const done = run.run();
    while (clock() < 4000) await tick();
    run.stop();
    await done;
    // On, off, on, off; less current than on a 5 V board (about 6 mA through 220 Ω and the pin).
    expect(seen.slice(0, 4).map(([mA]) => mA)).toEqual([6, 0, 6, 0]);
    expect(seen[0]![1]).toBeGreaterThan(3);
    expect(seen[0]![1]).toBeLessThan(3.31);
    expect(sim.getState().problems).toEqual([]);
  });

  it('reads analog pins 0–4095 against 3.3 V, and buttons and sensors go to 3V3', async () => {
    const level = block('sensor_analog_level', { fields: { SENSOR: 'POT', PIN: 'A0' } });
    const ws = workspace([program(println(block('io_analog_read', { fields: { PIN: 'A0' } })), println(level))]);
    const { circuit, wiring } = deriveCircuit(ws, esp);
    expect(circuit.parts.find((p) => p.kind === 'potentiometer')).toMatchObject({ high: '3V3', wiper: 'D43' });
    expect(wiring.map((w) => w.how).join(' ')).toContain('3V3');
    const { sim, printed, run } = simulate(ws, esp);
    await run.run();
    // The slider starts in the middle: half of 4095 (2047, which the level block rounds down to 49 %).
    expect(Number(printed[0])).toBeCloseTo(2048, -1);
    expect(Number(printed[1])).toBe(49);
    expect(sim.getState().problems).toEqual([]);
  });

  it('a pull-up reads HIGH at 3.3 V, and 5 V on a pin is reported', async () => {
    const pullup = workspace([program(println(block('io_digital_read', { fields: { PIN: '21', PULL: 'INPUT_PULLUP' } })))]);
    const { sim, printed, run } = simulate(pullup, esp);
    await run.run();
    expect(printed[0]?.trim()).toBe('1');
    expect(sim.getState().pins['D21']!.volts).toBeCloseTo(3.3, 1);

    // A button from D3 (GPIO21) to 5V, held down: too much for an ESP32 pin.
    const circuit = { parts: [{ kind: 'button' as const, id: 'b', label: 'Button', a: '5V', b: 'D21' }] };
    const hot = new CircuitSimulator(circuit, esp);
    hot.setInput('b', 1);
    await hot.digitalRead(21, false);
    expect(hot.getState().problems.join(' ')).toContain('Pin D3 (GPIO21) gets 5.0 V');
  });
});

describe('kit modules in the block runner (a board whose chip is not emulated)', () => {
  const pico = getBoard('pico');

  it('the LCD blocks show the text on an LCD wired to the board’s SDA and SCL', async () => {
    const ws = workspace([program(block('lcd_setup', { fields: { ADDR: '0x27' } }), block('lcd_print', { fields: { ROW: '1' }, inputs: { TEXT: t('Plant OK'), COL: n(3) } }))]);
    expect(checkLive(ws, pico, registry, 'simulation')).toEqual([]);
    const { sim, run, wiring } = simulate(ws, pico);
    expect(wiring.find((w) => w.partId === 'lcd')?.how).toMatch(/SDA → pin GP4/);
    await run.run();
    expect(sim.getState().parts['lcd']!.lcd!.lines[1]).toBe('  Plant OK      ');
  });

  it('the colour blocks read a red card strongest on red', async () => {
    const read = (c: string) => block('sensor_colour_read', { fields: { COLOUR: c } });
    const ws = workspace([
      program(
        block('sensor_colour_setup', { fields: { S0: '6', S1: '7', S2: '10', S3: '11', OUT: '12' } }),
        block('serial_print', { fields: { MODE: 'println' }, inputs: { VALUE: read('RED') } }),
        block('serial_print', { fields: { MODE: 'println' }, inputs: { VALUE: read('GREEN') } }),
      ),
    ]);
    const { sim, run, printed } = simulate(ws, pico);
    sim.setColour('colour', [0.9, 0.08, 0.08]);
    await run.run();
    const [red, green] = printed.join('').trim().split('\n').map(Number) as [number, number];
    expect(red).toBeGreaterThan(2000);
    expect(red).toBeGreaterThan(3 * green);
  });
});
