/**
 * The circuit check (Phase 8a): the program and the workbench wiring, compared before anything runs.
 *
 * The program says how it sets each pin up (`PinUse`, from the code generator); the workbench says
 * what is wired to each pin. Some mistakes show from that alone (a pin the program uses with nothing
 * on it, an input with only an LED on it). Others need the circuit tried: every output the program
 * uses is set HIGH, then LOW, in the simulator, with the buttons not pressed, and the LEDs and pins
 * are looked at (an LED with no resistor, an LED in backwards, an input that floats).
 *
 * Every message says what was found and what usually fixes it; the check cannot know what the
 * learner meant, so it never rewires anything.
 */
import type { BoardDefinition, PinUse } from '../types.js';
import { CircuitSimulator, logicRail, nodeOfPinField, pinLabel, SUPPLY, SUPPLY_3V3, type Part } from './circuit.js';
import { analyseLayout, carEncoderPins, carIrPins, carSonarPins, type CircuitLayout } from './layout.js';
import { GROUND } from './solver.js';

export interface WiringProblem {
  message: string;
  /** Errors would damage a part or the board when run; warnings are mistakes that stop it working. */
  severity: 'error' | 'warning';
  /** The workbench part it is about. */
  partId?: string;
  /** The block that uses the pin. */
  blockId?: string;
}

const MODE_WORDS: Record<PinUse['mode'], string> = { OUTPUT: 'as an output', INPUT: 'as an input', INPUT_PULLUP: 'as an input with pull-up' };

/** The nodes each part's legs are on, by leg name. */
function legsOf(p: Part): Record<string, string> {
  switch (p.kind) {
    case 'resistor':
    case 'button':
    case 'switch':
      return { a: p.a, b: p.b };
    case 'led':
      return { anode: p.anode, cathode: p.cathode };
    case 'potentiometer':
      return { high: p.high, wiper: p.wiper, low: p.low };
    case 'buzzer':
    case 'dc-motor':
      return { pos: p.pos, neg: p.neg };
    case 'ldr':
      return { a: p.a, b: p.b };
    case 'rgb-led':
      return { red: p.r, green: p.g, blue: p.b, cathode: p.cathode };
    case 'servo':
      return { signal: p.signal, pos: p.pos, neg: p.neg };
    case 'ir-obstacle':
    case 'speed-sensor':
      return { vcc: p.vcc, gnd: p.gnd, out: p.out };
    case 'ultrasonic':
      return { vcc: p.vcc, trig: p.trig, echo: p.echo, gnd: p.gnd };
    case 'battery':
    case 'water-pump':
      return { pos: p.pos, neg: p.neg };
    case 'traffic-light':
      return { red: p.r, yellow: p.y, green: p.g, gnd: p.gnd };
    case 'lcd':
      return { gnd: p.gnd, vcc: p.vcc, sda: p.sda, scl: p.scl };
    case 'pca9685':
      return { gnd: p.gnd, vcc: p.vcc, sda: p.sda, scl: p.scl };
    case 'soil-moisture':
      return { vcc: p.vcc, gnd: p.gnd, do: p.dout, ao: p.aout };
    case 'colour-sensor':
      return { s0: p.s0, s1: p.s1, oe: p.oe, gnd: p.gnd, s3: p.s3, s2: p.s2, out: p.out, vcc: p.vcc };
    case 'relay':
      return { in: p.input, vcc: p.vcc, gnd: p.gnd, com: p.com, no: p.no, nc: p.nc };
    case 'driver-channel':
      return { in1: p.in1, in2: p.in2, ...(p.en ? { en: p.en } : {}), out1: p.out1, out2: p.out2, vcc: p.vcc, gnd: p.gnd };
    case 'stepper-driver':
      return { in1: p.ins[0], in2: p.ins[1], in3: p.ins[2], in4: p.ins[3], vcc: p.vcc, gnd: p.gnd };
    case 'step-dir':
      return { step: p.step, dir: p.dir, ...(p.en ? { en: p.en } : {}), vcc: p.vcc, gnd: p.gnd };
    case 'dht':
      return { vcc: p.vcc, data: p.data, gnd: p.gnd };
    case 'oled':
      return { gnd: p.gnd, vcc: p.vcc, sda: p.sda, scl: p.scl };
    case 'bench-supply':
      return { pos: p.pos, neg: p.neg, gnd: p.gnd };
    case 'meter':
      return { a: p.a, com: p.com, vohm: p.vohm };
    default:
      // The board's own motor driver, and modules not placed on the workbench.
      return {};
  }
}

const isSwitchLike = (p: Part) => p.kind === 'button' || p.kind === 'switch';
const otherLeg = (p: Part, node: string) => Object.values(legsOf(p)).find((n) => n !== node);
const railName = (node: string | undefined) => (node === GROUND ? 'GND' : node === SUPPLY ? '5V' : node === SUPPLY_3V3 ? '3.3V' : undefined);

/** The same layout with every practice fault taken out. */
export function withoutFaults(layout: CircuitLayout): CircuitLayout {
  if (!layout.parts.some((p) => p.fault) && !layout.wires.some((w) => w.fault)) return layout;
  return {
    ...layout,
    parts: layout.parts.map(({ fault: _f, ...p }) => (void _f, p)),
    wires: layout.wires.map(({ fault: _f, ...w }) => (void _f, w)),
  };
}

export function checkWiring(pins: PinUse[], layout: CircuitLayout, board: BoardDefinition): WiringProblem[] {
  const placed = layout.parts.filter((p) => p.kind !== 'chassis');
  if (!placed.length) return [];
  // The check reasons about the circuit as it was built: practice faults (7f) are there to be found by measuring.
  const analysis = analyseLayout(withoutFaults(layout), board);
  // Wiring errors (a short, two parts in one hole) are reported by the workbench itself; checking on top of them would only confuse.
  if (analysis.problems.some((p) => p.severity === 'error')) return [];
  const parts = analysis.circuit.parts;
  const problems: WiringProblem[] = [];
  const driverPins = new Set(Object.values(board.onboard?.find((o) => o.kind === 'dual-motor-driver')?.pins ?? {}).map(String));
  // The robot car's wheel encoders are wired to their pins inside the car (7g).
  for (const p of carEncoderPins(layout)) driverPins.add(p);
  // So is its ultrasonic sensor.
  for (const p of carSonarPins(layout)) driverPins.add(p);
  // And its IR distance sensors.
  for (const p of carIrPins(layout)) driverPins.add(p);

  // First use of each pin (a second, different use is the code generator's warning).
  const uses = new Map<string, PinUse & { node: string }>();
  for (const u of pins) {
    const node = nodeOfPinField(board, u.pin);
    if (node && !uses.has(node) && !driverPins.has(u.pin)) uses.set(node, { ...u, node });
  }
  const on = (node: string) => parts.filter((p) => Object.values(legsOf(p)).includes(node));
  const blockOf = (u: PinUse) => (u.blockId ? { blockId: u.blockId } : {});

  for (const u of uses.values()) {
    const label = pinLabel(board, u.node);
    const here = on(u.node);
    if (!here.length) {
      problems.push({ message: `The program uses pin ${label} ${MODE_WORDS[u.mode]}, but nothing on the workbench is wired to pin ${label}.`, severity: 'warning', ...blockOf(u) });
      continue;
    }
    const switches = here.filter(isSwitchLike);
    if (u.mode === 'OUTPUT') {
      for (const s of switches) {
        const rail = railName(otherLeg(s, u.node));
        if (rail)
          problems.push({
            message: `Pressing ${s.label} joins pin ${label} straight to ${rail} while the program drives it: a short that can damage the pin. A pin with a button on it should be an input (for example "button pressed?").`,
            severity: 'warning',
            partId: s.id,
            ...blockOf(u),
          });
      }
    } else {
      if (!here.some((p) => isSwitchLike(p) || p.kind === 'potentiometer' || p.kind === 'resistor' || p.kind === 'ldr' || p.kind === 'ir-obstacle' || p.kind === 'speed-sensor' || p.kind === 'ultrasonic' || p.kind === 'soil-moisture' || p.kind === 'colour-sensor'))
        problems.push({
          message: `The program reads pin ${label}, but only ${here.map((p) => p.label).join(' and ')} ${here.length > 1 ? 'are' : 'is'} wired there: nothing that could change what the pin reads, like a button.`,
          severity: 'warning',
          ...blockOf(u),
        });
      for (const s of switches) {
        const rail = railName(otherLeg(s, u.node));
        if (u.mode === 'INPUT_PULLUP' && (rail === '5V' || rail === '3.3V'))
          problems.push({
            message: `${s.label} joins pin ${label} to ${rail}, but the pull-up already holds the pin HIGH, so pressing it changes nothing. Wire its other leg to GND instead.`,
            severity: 'warning',
            partId: s.id,
            ...blockOf(u),
          });
      }
    }
  }

  // Try the circuit: inputs set up as the program sets them, outputs HIGH, then LOW.
  const sim = new CircuitSimulator(analysis.circuit, board);
  for (const u of uses.values()) {
    if (u.mode === 'OUTPUT') continue;
    const n = Number(u.node.slice(1));
    void sim.digitalRead(n, u.mode === 'INPUT_PULLUP');
    // A plain input with only a button or switch on it floats while the button is open.
    const switches = on(u.node).filter(isSwitchLike);
    if (u.mode === 'INPUT' && switches.length && sim.measureResistance(u.node, GROUND) === Infinity && sim.measureResistance(u.node, SUPPLY) === Infinity && sim.measureResistance(u.node, SUPPLY_3V3) === Infinity) {
      const toSupply = ['5V', '3.3V'].includes(railName(otherLeg(switches[0]!, u.node)) ?? '');
      // The fix depends on where the button goes: a pull-down for a button to 5V, the pull-up for one to GND.
      const fix = toSupply
        ? `Add a 10 kΩ resistor from pin ${pinLabel(board, u.node)} to GND (a pull-down), so it reads LOW until the button is pressed.`
        : `Turn on the pull-up in the block (then pressed reads LOW), or add a 10 kΩ resistor from the pin to ${logicRail(board) === SUPPLY_3V3 ? '3V3' : '5V'}.`;
      problems.push({
        message: `Pin ${pinLabel(board, u.node)} floats while ${switches[0]!.label} is not pressed (nothing holds it HIGH or LOW), so it reads at random. ${fix}`,
        severity: 'warning',
        partId: switches[0]!.id,
        ...blockOf(u),
      });
    }
  }
  const outputs = [...uses.values()].filter((u) => u.mode === 'OUTPUT');
  const leds = parts.filter((p): p is Extract<Part, { kind: 'led' }> => p.kind === 'led');
  const seen = new Map<string, { lit: boolean; reversed: boolean; problem?: string }>();
  for (const level of [true, false]) {
    for (const u of outputs) void sim.digitalWrite(Number(u.node.slice(1)), level);
    const state = sim.getState();
    for (const led of leds) {
      const s = state.parts[led.id];
      if (!s) continue;
      const was = seen.get(led.id) ?? { lit: false, reversed: false };
      seen.set(led.id, {
        lit: was.lit || s.level > 0.05,
        // Pushed the wrong way: well below zero across it, and no current.
        reversed: was.reversed || s.volts < -1,
        ...((was.problem ?? s.problem) ? { problem: was.problem ?? s.problem! } : {}),
      });
    }
  }
  const joined = (node: string, to: string[]) => to.some((t) => t === node || sim.measureResistance(node, t) !== Infinity);
  /** On nothing but wires and resistors that end in the air (through another part it may well be meant). */
  const loose = (node: string, led: string) =>
    on(node).every((p) => p.id === led || p.kind === 'resistor') && !joined(node, [GROUND, SUPPLY, SUPPLY_3V3, ...outputs.map((u) => u.node)]);
  for (const led of leds) {
    const s = seen.get(led.id);
    if (!s) continue;
    if (s.problem) problems.push({ message: s.problem, severity: 'error', partId: led.id });
    else if (s.reversed && !s.lit)
      problems.push({
        message: `${led.label} never lights: it is in backwards. Turn it round so its long leg (+) points towards the pin and its short leg (−) towards GND.`,
        severity: 'warning',
        partId: led.id,
      });
    else if (!s.lit && joined(led.anode, outputs.map((u) => u.node)) && loose(led.cathode, led.id))
      problems.push({
        message: `${led.label} cannot light: its short leg (−) is not joined to GND, so the current has no way back. Add a wire from it to GND.`,
        severity: 'warning',
        partId: led.id,
      });
  }
  return problems;
}
