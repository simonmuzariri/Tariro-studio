/**
 * Builds the circuit a block program implies: an LED block on pin 13 means an LED and its
 * resistor on pin 13, a button block means a button, and so on. The Simulation Lab runs the
 * program against this circuit, and the wiring list tells the learner how to build the same
 * thing on a real breadboard.
 *
 * Only blocks that have a part model appear here. The rest of the program still runs; blocks
 * the simulator cannot run at all are reported by `checkLive(…, 'simulation')`.
 */
import { BATTERY_PACK_OPEN_VOLTS, isDisabled, logicRail, nodeOfPinField, pcaChannel, pcaPower, pinLabel, walk, type BlockJson, type BoardDefinition, type Circuit, type LedColour, type Part, type WorkspaceJson } from '@tariro-studio/core';
import { DETECTOR_ACTIVE } from './live.js';

export interface WiringStep {
  /** The part's id in the circuit. */
  partId: string;
  title: string;
  /** How to wire it on a breadboard. */
  how: string;
}

export interface DerivedCircuit {
  circuit: Circuit;
  wiring: WiringStep[];
}

const ANALOG_SENSOR_NAMES: Record<string, string> = { POT: 'Potentiometer', LDR: 'Light sensor', SOIL: 'Soil moisture sensor', WATER: 'Water level sensor', RAIN: 'Rain sensor' };
const DETECTOR_NAMES: Record<string, string> = { IR: 'IR obstacle sensor', PIR: 'PIR motion sensor', SOUND: 'Sound sensor', RAIN: 'Rain sensor', TOUCH: 'Touch sensor', LINE: 'Line sensor' };

export function deriveCircuit(workspace: WorkspaceJson, board: BoardDefinition): DerivedCircuit {
  const parts = new Map<string, Part>();
  const wiring: WiringStep[] = [];
  const add = (part: Part, title: string, how: string) => {
    if (parts.has(part.id)) return;
    parts.set(part.id, part);
    wiring.push({ partId: part.id, title, how });
  };
  const field = (b: BlockJson, name: string) => String(b.fields?.[name] ?? '');
  // Buttons and sensors go to the board's logic supply: 3V3 on a 3.3 V board (its pins take no more).
  const rail = logicRail(board);
  const railText = rail === '3V3' ? '3V3' : '5V';
  /** [node, label printed on the board] for a pin field, or undefined if the value is not a pin. */
  const pin = (b: BlockJson, name = 'PIN'): [string, string] | undefined => {
    const node = nodeOfPinField(board, field(b, name));
    return node ? [node, pinLabel(board, node)] : undefined;
  };

  const led = (p: [string, string] | undefined, colour: LedColour, name = `${colour[0]!.toUpperCase()}${colour.slice(1)} LED`) => {
    if (!p) return;
    const [node, label] = p;
    const id = `led:${node}`;
    if (parts.has(id)) return;
    const builtin = board.pins.builtinLed !== undefined && node === `D${board.pins.builtinLed}`;
    const mid = `${id}:mid`;
    parts.set(`${id}:r`, { kind: 'resistor', id: `${id}:r`, label: `220 Ω resistor for the LED on pin ${label}`, a: node, b: mid, ohms: 220 });
    add(
      { kind: 'led', id, label: `${name} on pin ${label}`, anode: mid, cathode: 'GND', colour },
      `${name} on pin ${label}`,
      `Pin ${label} → 220 Ω resistor → long leg of the LED. Short leg → GND.${builtin ? ` The board's built-in LED is on this pin too.` : ''}`,
    );
  };

  /** The PCA9685 board (one, at 0x40), on the board's I²C pins with a battery pack on V+. False when the board has no I²C. */
  /** The PCA9685 board at the block's address (0x40: "pca"; others "pca-41"…), on the board's I²C pins with a battery pack on V+; its id, or undefined when the board has no I²C. */
  const pca = (b: BlockJson): string | undefined => {
    const bus = board.pins.i2c;
    const sda = bus && nodeOfPinField(board, String(bus.sda));
    const scl = bus && nodeOfPinField(board, String(bus.scl));
    if (!sda || !scl) return undefined;
    const a = Number(field(b, 'ADDR'));
    const address = Number.isInteger(a) && a >= 0x40 && a <= 0x7f ? a : 0x40;
    const id = address === 0x40 ? 'pca' : `pca-${address.toString(16)}`;
    const at = `0x${address.toString(16)}`;
    // Its battery pack on V+ (red + to V+, black − to GND), drawn as part of the board here.
    parts.set(`${id}:battery`, { kind: 'battery', id: `${id}:battery`, label: 'Battery pack (4 × AA)', pos: pcaPower(id), neg: 'GND', volts: BATTERY_PACK_OPEN_VOLTS, ohms: 0.6 });
    add(
      { kind: 'pca9685', id, label: address === 0x40 ? 'PCA9685 servo driver' : `PCA9685 at ${at}`, vcc: '5V', gnd: 'GND', sda, scl, vplus: pcaPower(id), address },
      `PCA9685 servo driver at ${at} (I²C)`,
      `GND → GND, VCC → 5V, SDA → pin ${pinLabel(board, sda)}, SCL → pin ${pinLabel(board, scl)}.${address === 0x40 ? '' : ` Close its address jumpers to make ${at} (0x40, plus A0 = 1, A1 = 2, A2 = 4).`} A 4 × AA battery pack (6 V) → the V+ screw terminal (red +, black −): the servos take their power from it, never from the board.`,
    );
    return id;
  };
  const tops = (workspace.blocks?.blocks ?? []).filter((b) => !isDisabled(b));
  for (const b of walk(tops)) {
    if (isDisabled(b)) continue;
    switch (b.type) {
      case 'basic_led':
      case 'basic_led_brightness':
      case 'io_digital_write':
      case 'io_pwm_write':
        led(pin(b), 'red');
        break;
      case 'act_traffic_light':
        led(pin(b, 'RED'), 'red');
        led(pin(b, 'YELLOW'), 'yellow');
        led(pin(b, 'GREEN'), 'green');
        break;
      case 'act_servo':
      case 'act_servo_move':
      case 'act_servo_sweep': {
        const p = pin(b);
        if (p)
          add(
            { kind: 'servo', id: `servo:${p[0]}`, label: `Servo on pin ${p[1]}`, signal: p[0], pos: '5V', neg: 'GND' },
            `Servo on pin ${p[1]}`,
            `Orange (signal) wire → pin ${p[1]}. Red wire → 5V. Brown wire → GND. A big servo, or several, needs its own 5 V supply (its GND joined to the board's GND).`,
          );
        break;
      }
      case 'arm_joint_setup': {
        // A robotic arm (7g): each joint is a servo on its pin; the Simulator tab draws the arm from their angles.
        const p = pin(b);
        const joint = ['base', 'shoulder', 'elbow', 'wrist', 'gripper'][Number(field(b, 'JOINT'))] ?? 'joint';
        if (p)
          add(
            { kind: 'servo', id: `arm:${field(b, 'JOINT')}`, label: `Arm ${joint} (pin ${p[1]})`, signal: p[0], pos: '5V', neg: 'GND' },
            `Arm ${joint} servo on pin ${p[1]}`,
            `Orange (signal) wire → pin ${p[1]}. Red → the arm's 5 V supply, brown → GND (joined to the board's GND). An arm's servos together need their own supply: a board's 5 V pin cannot power them.`,
          );
        break;
      }
      case 'act_rgb_led':
        led(pin(b, 'R'), 'red', 'RGB LED red leg');
        led(pin(b, 'G'), 'green', 'RGB LED green leg');
        led(pin(b, 'B'), 'blue', 'RGB LED blue leg');
        break;
      case 'basic_buzzer': {
        const p = pin(b);
        if (p) add({ kind: 'buzzer', id: `buzzer:${p[0]}`, label: `Buzzer on pin ${p[1]}`, pos: p[0], neg: 'GND' }, `Buzzer on pin ${p[1]}`, `Pin ${p[1]} → buzzer + leg. Buzzer − leg → GND.`);
        break;
      }
      case 'sensor_button_pressed': {
        const p = pin(b);
        if (p) add({ kind: 'button', id: `button:${p[0]}`, label: `Button on pin ${p[1]}`, a: p[0], b: 'GND' }, `Button on pin ${p[1]}`, `One side of the button → pin ${p[1]}. Other side → GND. No resistor needed: the block switches on the pin's pull-up.`);
        break;
      }
      case 'basic_switch': {
        const p = pin(b);
        if (p) add({ kind: 'switch', id: `switch:${p[0]}`, label: `Switch on pin ${p[1]}`, a: p[0], b: 'GND' }, `Switch on pin ${p[1]}`, `Middle leg of the switch → pin ${p[1]}. One outer leg → GND.`);
        break;
      }
      case 'io_digital_read': {
        const p = pin(b);
        if (!p) break;
        if (field(b, 'PULL') === 'INPUT_PULLUP')
          add({ kind: 'button', id: `button:${p[0]}`, label: `Button on pin ${p[1]}`, a: p[0], b: 'GND' }, `Button on pin ${p[1]}`, `One side of the button → pin ${p[1]}. Other side → GND.`);
        else {
          parts.set(`pulldown:${p[0]}`, { kind: 'resistor', id: `pulldown:${p[0]}`, label: `10 kΩ pull-down on pin ${p[1]}`, a: p[0], b: 'GND', ohms: 10_000 });
          add({ kind: 'button', id: `button:${p[0]}`, label: `Button on pin ${p[1]}`, a: rail, b: p[0] }, `Button on pin ${p[1]}`, `One side of the button → ${railText}. Other side → pin ${p[1]}, and a 10 kΩ resistor from pin ${p[1]} to GND so the pin reads LOW when the button is up.`);
        }
        break;
      }
      case 'sensor_analog_level':
      case 'io_analog_read':
      case 'enc_absolute_analog': {
        const p = pin(b);
        if (!p) break;
        if (b.type === 'sensor_analog_level' && field(b, 'SENSOR') === 'SOIL') {
          add(
            { kind: 'soil-moisture', id: `soil:${p[0]}`, label: `Soil moisture sensor on pin ${p[1]}`, vcc: rail, gnd: 'GND', dout: `soil:${p[0]}:do`, aout: p[0] },
            `Soil moisture sensor on pin ${p[1]}`,
            `Comparator board VCC → ${railText}, GND → GND, AO → pin ${p[1]} (DO is not used). Its probe goes into the soil; two wires join the probe to the board.`,
          );
          break;
        }
        const name = b.type === 'sensor_analog_level' ? (ANALOG_SENSOR_NAMES[field(b, 'SENSOR')] ?? 'Sensor') : b.type === 'enc_absolute_analog' ? 'Absolute encoder' : 'Potentiometer';
        add(
          { kind: 'potentiometer', id: `pot:${p[0]}`, label: `${name} on pin ${p[1]}`, high: rail, wiper: p[0], low: 'GND', ohms: 10_000 },
          `${name} on pin ${p[1]}`,
          name === 'Potentiometer' ? `Outer legs → ${railText} and GND. Middle leg → pin ${p[1]}.` : `Module VCC → ${railText}, GND → GND, signal (A0 or OUT) → pin ${p[1]}. In the simulator a slider stands in for what the sensor measures.`,
        );
        break;
      }
      case 'sensor_detect': {
        const p = pin(b);
        if (!p) break;
        const kind = field(b, 'SENSOR');
        const name = DETECTOR_NAMES[kind] ?? 'Sensor';
        // The IR obstacle sensor is modelled as itself (the FC-51: a distance and the range on its trimmer).
        if (kind === 'IR') {
          add(
            { kind: 'ir-obstacle', id: `ir:${p[0]}`, label: `IR obstacle sensor on pin ${p[1]}`, vcc: rail, gnd: 'GND', out: p[0], rangeCm: 15 },
            `IR obstacle sensor (FC-51) on pin ${p[1]}`,
            `VCC → ${railText}, GND → GND, OUT → pin ${p[1]}. OUT goes LOW while something is nearer than the range set on its trimmer.`,
          );
          break;
        }
        add({ kind: 'signal', id: `signal:${p[0]}`, label: `${name} on pin ${p[1]}`, output: p[0], activeHigh: (DETECTOR_ACTIVE[kind] ?? 'HIGH') === 'HIGH' }, `${name} on pin ${p[1]}`, `Module VCC → ${railText}, GND → GND, OUT → pin ${p[1]}.`);
        break;
      }
      case 'sensor_ultrasonic_cm': {
        const trig = pin(b, 'TRIG');
        const echo = pin(b, 'ECHO');
        if (!trig || !echo) break;
        add(
          { kind: 'ultrasonic', id: `sonar:${trig[0]}`, label: `Ultrasonic sensor on pins ${trig[1]} and ${echo[1]}`, vcc: '5V', trig: trig[0], echo: echo[0], gnd: 'GND' },
          `Ultrasonic sensor (HC-SR04) on pins ${trig[1]} and ${echo[1]}`,
          `VCC → 5V, TRIG → pin ${trig[1]}, ECHO → pin ${echo[1]}${rail === '3V3' ? ' through a voltage divider (1 kΩ from ECHO, 2 kΩ to GND: ECHO gives 5 V)' : ''}, GND → GND.`,
        );
        break;
      }
      case 'pca_setup':
        pca(b);
        break;
      case 'pca_servo': {
        const ch = Math.min(15, Math.max(0, Math.trunc(Number(field(b, 'CHANNEL')) || 0)));
        const board1 = pca(b);
        if (board1)
          add(
            { kind: 'servo', id: `${board1}:servo:${ch}`, label: `Servo on PCA9685 channel ${ch}`, signal: pcaChannel(board1, ch), pos: pcaPower(board1), neg: 'GND' },
            `Servo on PCA9685 channel ${ch}`,
            `Its plug in column ${ch} of the PCA9685's servo headers: brown → GND (black row), red → V+ (red row), orange → PWM (yellow row).`,
          );
        break;
      }
      case 'arm_joint_setup_pca': {
        const ch = Math.min(15, Math.max(0, Math.trunc(Number(field(b, 'CHANNEL')) || 0)));
        const joint = ['base', 'shoulder', 'elbow', 'wrist', 'gripper'][Number(field(b, 'JOINT'))] ?? 'joint';
        const armBoard = pca(b);
        if (armBoard)
          add(
            { kind: 'servo', id: `arm:${field(b, 'JOINT')}`, label: `Arm ${joint} (PCA9685 channel ${ch})`, signal: pcaChannel(armBoard, ch), pos: pcaPower(armBoard), neg: 'GND' },
            `Arm ${joint} servo on PCA9685 channel ${ch}`,
            `Its plug in column ${ch} of the PCA9685's servo headers: brown → GND, red → V+, orange → PWM.`,
          );
        break;
      }
      case 'lcd_setup':
      case 'lcd_print':
      case 'lcd_clear': {
        const bus = board.pins.i2c;
        const sda = bus && nodeOfPinField(board, String(bus.sda));
        const scl = bus && nodeOfPinField(board, String(bus.scl));
        if (!sda || !scl) break;
        add(
          { kind: 'lcd', id: 'lcd', label: 'LCD 16×2', gnd: 'GND', vcc: '5V', sda, scl },
          'LCD 16×2 (I²C)',
          `GND → GND, VCC → 5V, SDA → pin ${pinLabel(board, sda)}, SCL → pin ${pinLabel(board, scl)}.${rail === '3V3' ? ' Its backpack pulls SDA and SCL up to 5 V: on this 3.3 V board use a level shifter, or remove the backpack’s pull-ups.' : ''}`,
        );
        break;
      }
      case 'sensor_colour_setup':
      case 'sensor_colour_read': {
        const setup = b.type === 'sensor_colour_setup';
        const at = (name: string, fallback: string) => (setup ? pin(b, name) : undefined) ?? [nodeOfPinField(board, fallback) ?? `D${fallback}`, pinLabel(board, nodeOfPinField(board, fallback) ?? `D${fallback}`)];
        const [s2, s3, out] = [at('S2', '10'), at('S3', '11'), at('OUT', '12')];
        // Without its set-up block nothing sets S0 and S1: wire them for 20 % on the breadboard.
        const [s0, s1] = setup ? [pin(b, 'S0'), pin(b, 'S1')] : [undefined, undefined];
        const id = 'colour';
        if (parts.has(id) && !setup) break;
        parts.delete(id);
        const i = wiring.findIndex((w) => w.partId === id);
        if (i >= 0) wiring.splice(i, 1);
        add(
          { kind: 'colour-sensor', id, label: 'Colour sensor', s0: s0?.[0] ?? rail, s1: s1?.[0] ?? 'GND', oe: 'GND', gnd: 'GND', s3: s3[0], s2: s2[0], out: out[0], vcc: rail },
          'Colour sensor (TCS3200)',
          `VCC → ${railText}, GND and OE → GND, S0 → ${s0 ? `pin ${s0[1]}` : railText}, S1 → ${s1 ? `pin ${s1[1]}` : 'GND'}, S2 → pin ${s2[1]}, S3 → pin ${s3[1]}, OUT → pin ${out[1]}. Hold the object about 1–2 cm in front of it.`,
        );
        break;
      }
      case 'act_relay': {
        const p = pin(b);
        if (p) add({ kind: 'logic-load', id: `relay:${p[0]}`, label: `Relay on pin ${p[1]}`, input: p[0], activeHigh: field(b, 'ACTIVE') === 'HIGH' }, `Relay module on pin ${p[1]}`, `Module VCC → 5V, GND → GND, IN → pin ${p[1]}.`);
        break;
      }
      case 'tariro_motor_run':
      case 'tariro_motor_stop':
      case 'tariro_drive': {
        const pins = board.onboard?.find((o) => o.kind === 'dual-motor-driver')?.pins;
        if (!pins || pins['INA'] === undefined) break;
        for (const m of ['A', 'B'] as const)
          add(
            { kind: 'motor', id: `motor:${m}`, label: `Motor ${m} (${m === 'A' ? 'left' : 'right'})`, direction: `D${pins[`IN${m}`]}`, speed: `D${pins[`EN${m}`]}` },
            `Motor ${m} (${m === 'A' ? 'left' : 'right'})`,
            `Plug the motor into the board's motor ${m} socket. The board drives it from pins ${pins[`IN${m}`]} (direction) and ${pins[`EN${m}`]} (speed).`,
          );
        break;
      }
    }
  }
  return { circuit: { parts: [...parts.values()] }, wiring };
}
