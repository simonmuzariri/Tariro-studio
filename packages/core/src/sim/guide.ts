/**
 * The wiring guide (Phase 7i): how to build a circuit from the workbench on a real breadboard, step
 * by step, and what can differ between the simulator and the real thing. Written from the same
 * layout the simulator runs, so the two cannot drift apart.
 */
import type { BoardDefinition } from '../types.js';
import { analyseLayout, canonicalPin, formatOhms, isMotorTerminal, legHoles, motorTerminalName, PART_KINDS, type CircuitLayout } from './layout.js';
import { withoutFaults } from './check.js';

const COLOUR_NAMES: Record<string, string> = { '#e53935': 'red', '#212121': 'black', '#1e88e5': 'blue', '#43a047': 'green', '#fdd835': 'yellow', '#fb8c00': 'orange', '#8e24aa': 'purple', '#f5f5f5': 'white' };

/** "a5", "the top + rail", "pin 13", "Motor A terminal (A01)". */
export function placeName(id: string): string {
  if (id.startsWith('pin:')) {
    const pin = id.slice(4);
    return isMotorTerminal(pin) ? motorTerminalName(pin) : /^(5V|3V3|GND)/.test(pin) ? canonicalPin(pin) : `pin ${canonicalPin(pin)}`;
  }
  const rail = /^bb:(top|bot)([+-])\d+$/.exec(id);
  if (rail) return `the ${rail[1] === 'top' ? 'top' : 'bottom'} ${rail[2] === '+' ? '+' : '−'} rail`;
  return id.slice(3);
}

export interface GuideStep {
  title: string;
  how: string;
}

export interface WiringGuide {
  /** Check before you start: the board, its settings and its power. */
  before: string[];
  steps: GuideStep[];
  /** Ways the real circuit can behave differently from the simulator. */
  differences: string[];
}

export function wiringGuide(layout: CircuitLayout, board: BoardDefinition): WiringGuide {
  // Build it as designed: practice faults (7f) are not part of the instructions.
  const clean = withoutFaults(layout);
  const labels = new Map(analyseLayout(clean, board).circuit.parts.map((p) => [p.id, p.label]));
  const steps: GuideStep[] = [];
  for (const p of clean.parts) {
    if (p.kind === 'chassis') {
      steps.push({ title: 'Robot car', how: `Fix ${board.name} on the car's deck. The left motor is Motor A, the right one Motor B.${p.encoders ? ` Wheel encoders: left to pin ${p.encoders.left || '—'}, right to pin ${p.encoders.right || '—'} (with 5V and GND from the board).` : ''}${p.sonar ? ` Ultrasonic sensor on the front bumper: TRIG to pin ${p.sonar.trig || '—'}, ECHO to pin ${p.sonar.echo || '—'}, VCC to 5V and GND to GND.` : ''}${p.irPair ? ` IR distance sensors on the bumper's front corners, angled out: the left one's output to ${p.irPair.left || '—'}, the right one's to ${p.irPair.right || '—'}, each with 5V and GND.` : ''}` });
      continue;
    }
    const holes = legHoles(p) ?? [];
    const label = labels.get(p.id) ?? PART_KINDS[p.kind].name;
    const legs = PART_KINDS[p.kind].legs.map((leg, i) => `${leg.name} in ${holes[i] ? placeName(holes[i]!) : '?'}`).join(', ');
    const extra =
      p.kind === 'resistor' ? ` Its colour bands read ${formatOhms(p.ohms ?? 220)}.` : p.kind === 'led' ? ' The long leg is +.' : p.kind === 'rgb-led' ? ' The longest leg is the common one (−), for a common-cathode RGB LED.' : '';
    steps.push({ title: label, how: `${legs}.${extra}` });
  }
  for (const w of clean.wires) {
    const colour = COLOUR_NAMES[w.colour] ?? 'a';
    steps.push({ title: `${colour[0]!.toUpperCase()}${colour.slice(1)} wire`, how: `From ${placeName(w.from)} to ${placeName(w.to)}.` });
  }

  const has = (kind: string) => clean.parts.some((p) => p.kind === kind);
  const before = [
    `Under Board, the project is for ${board.name}. Plug in that board (or choose yours).`,
    'Build with the USB cable unplugged, then check each step against this list before plugging it in.',
  ];
  if (has('dc-motor') || has('chassis')) before.push('Motors take their power from the board’s battery: switch it on and check it is charged. USB alone often cannot turn them.');
  if (has('servo')) before.push('One small servo can take its power from the 5V pin. More than one (or a big one) needs its own 5 V supply, with its GND joined to the board’s GND.');

  const differences = [
    'The simulator’s 5 V supply never sags; a real USB port or battery does under load, and a flat battery can make the board restart.',
    'Wires and legs in the simulator always make contact; on a real breadboard a leg can sit loose or in the wrong row. If something does not work, push every part in firmly.',
    'Parts vary: a real LED, resistor or sensor can differ from the simulated one by 5–20 %, so readings (analog values, LED brightness) will not match exactly.',
  ];
  if (has('dc-motor') || has('chassis')) differences.push('Real motors take a burst of current to start and turn at a speed that depends on the load and the battery; the simulator’s motor speed follows the voltage only.');
  if (has('servo')) differences.push('A real servo takes time to reach its angle and may jitter; the simulated one is there at once.');
  if (has('button')) differences.push('A real button bounces for a few milliseconds when pressed; the simulated one switches cleanly.');
  if (has('ir-obstacle'))
    differences.push('A real IR obstacle sensor sees light-coloured things further away than dark ones (black absorbs infrared), and sunlight can blind it. Turn its trimmer to set the range, and test with the real object.');
  if (has('ultrasonic'))
    differences.push('A real ultrasonic sensor hears echoes in a cone of about 15°: soft or angled surfaces can send no echo back (it then reads 0), and it needs about 60 ms between measurements.');
  if (has('speed-sensor')) differences.push('A real slot sensor may count a slot edge twice if the disc wobbles; count on one edge (RISING) and keep the disc centred in the slot.');
  if (has('battery'))
    before.push('A 9 V battery goes to the board through the power jack or VIN (7–12 V), never to a pin or to the 5V pin. On the breadboard, give every LED its own resistor: 9 V needs about 470 Ω.');
  if (has('traffic-light')) differences.push('The traffic light module has a resistor for each LED on it already: wire R, Y and G straight to pins, and GND to GND.');
  if (has('lcd')) {
    before.push('The LCD’s I²C header: GND → GND, VCC → 5V, SDA → the board’s SDA pin, SCL → SCL. Its backpack is usually at address 0x27 (0x3F on PCF8574A boards).');
    differences.push('A real LCD’s contrast is set by the blue screw on its backpack: if the screen lights but shows nothing (or only boxes), turn it slowly until the characters appear.');
  }
  if (has('soil-moisture'))
    differences.push('A real soil probe’s reading depends on the soil and how deep the prongs go, and its bare prongs corrode if powered all the time: power it from a pin only while you read it. Turn the trimmer to set when DO switches.');
  if (has('water-pump')) {
    before.push('A pump needs more current than a pin can give: switch it with a transistor, a relay module or a motor driver, and keep it under water before switching it on.');
    differences.push('A real pump’s flow drops as it lifts the water higher and stops if the tube kinks; the simulated one pushes its rated flow whenever it has power.');
  }
  if (has('colour-sensor'))
    differences.push('A real colour sensor’s readings depend on the room’s light and how far the object is (about 1–2 cm is best): measure a white and a black card first and scale your readings between them.');
  if (has('ldr')) differences.push('A real light sensor’s reading depends on the room’s light; set the simulated light to what you expect, then check on the bench.');
  return { before, steps, differences };
}

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** The guide as a page to print or save as PDF (everything escaped; nothing loaded from outside). */
export function guideHtml(g: WiringGuide, projectName: string): string {
  const list = (items: string[]) => `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Wiring guide</title>
<style>body{font:11pt/1.45 'Nunito','Segoe UI',Arial,sans-serif;color:#1c2333}h1{font-size:18pt;margin:0 0 4px;border-bottom:3px solid #e50914;padding-bottom:6px}h2{font-size:13pt;margin:16px 0 4px}
ol{padding-left:22px}ol li{margin:4px 0}ol b{display:inline-block;min-width:130px}.muted{color:#6b7590}</style></head><body>
<h1>Wiring guide · ${esc(projectName)}</h1><p class="muted">From the circuit on the Tariro Studio workbench.</p>
<h2>Before you start</h2>${list(g.before)}
<h2>Build it</h2><ol>${g.steps.map((s) => `<li><b>${esc(s.title)}</b> ${esc(s.how)}</li>`).join('')}</ol>
<h2>How the real circuit can differ from the simulator</h2>${list(g.differences)}
</body></html>`;
}
