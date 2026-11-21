/** Phase 7i: the wiring guide, written from the workbench circuit. */
import { describe, expect, it } from 'vitest';
import { getBoard, guideHtml, wiringGuide } from '@tariro-studio/core';
import { EXAMPLES } from '../src/index.js';

const uno = getBoard('arduino-uno');

describe('wiring guide', () => {
  it('says where every leg and wire goes, and leaves practice faults out', () => {
    const ex = EXAMPLES.find((e) => e.name === 'find-the-fault')!;
    const g = wiringGuide(ex.layout!, uno);
    expect(g.steps).toEqual([
      { title: 'Red LED 1', how: 'long leg (+) in b5, short leg (−) in b6. The long leg is +.' },
      { title: '220 Ω resistor 1', how: 'end 1 in c6, end 2 in c10. Its colour bands read 220 Ω.' },
      { title: 'Red wire', how: 'From pin 13 to a5.' },
      { title: 'Black wire', how: 'From a10 to GND.' },
    ]);
    expect(JSON.stringify(g.steps)).not.toMatch(/loose/i); // the practice fault is not in the instructions
    expect(g.before[0]).toContain('Arduino Uno');
    expect(g.differences.length).toBeGreaterThanOrEqual(3);
  });

  it('adds what matters for servos and motors, and prints safely', () => {
    const g = wiringGuide({ version: 1, parts: [{ id: 's', kind: 'servo', row: 0, col: 2, rotation: 0 }, { id: 'm', kind: 'dc-motor', row: 9, col: 20, rotation: 0 }], wires: [] }, uno);
    expect(g.before.join(' ')).toMatch(/own 5 V supply/);
    expect(g.before.join(' ')).toMatch(/battery/);
    expect(g.differences.join(' ')).toMatch(/servo takes time/);
    expect(g.steps[0]).toEqual({ title: 'Servo 1', how: 'signal (orange) in a2, +5V (red) in a3, GND (brown) in a4.' });
    const html = guideHtml(g, 'My <robot>');
    expect(html).toContain('Wiring guide · My &lt;robot&gt;');
    expect(html).toContain("default-src 'none'");
  });
});
