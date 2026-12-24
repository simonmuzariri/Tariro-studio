/** Phase 9c: the learner report page. */
import { describe, expect, it } from 'vitest';
import { emptyProgress, LESSONS, recordEvent, reportHtml, startLesson, updateLesson } from '../src/index.js';

describe('learner report', () => {
  it('lists the lessons, achievements and project, escaping what the learner typed', () => {
    let p = startLesson(emptyProgress(), 'blink', new Date('2026-11-21T10:00:00Z'));
    p = updateLesson(p, 'blink', [0, 1, 2, 3], true, new Date('2026-11-21T10:20:00Z'));
    p = recordEvent(p, 'ledLit', null, new Date('2026-11-21T10:19:00Z'));
    p = startLesson(p, 'button');
    p = updateLesson(p, 'button', [0], false);
    const html = reportHtml({
      learner: 'Tendai <script>alert(1)</script>',
      date: new Date('2026-11-21T12:00:00Z'),
      progress: p,
      project: { name: 'Blink & more', board: 'Arduino Uno', blocks: 7, parts: ['Red LED 1', '220 Ω resistor 1'], wires: 2, problems: [], code: 'if (a < b) {}', language: 'Arduino C++' },
      diagramSvg: '<svg class="schematic"></svg>',
    });
    expect(html).not.toContain('<script>');
    expect(html).toContain('Tendai &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain(`Lessons: 1 of ${LESSONS.length} completed`);
    expect(html).toContain('Completed 21 November 2026');
    expect(html).toContain('1 of 4 steps');
    expect(html).toContain('Not started');
    expect(html).toContain('First steps');
    expect(html).toContain('Let there be light');
    expect(html).toContain('Project: Blink &amp; more');
    expect(html).toContain('if (a &lt; b) {}');
    expect(html).toContain('No problems found');
    expect(html).toContain('<svg class="schematic"></svg>');
    // Nothing is loaded from outside the page.
    expect(html).toContain("default-src 'none'");
    expect(html).not.toMatch(/src="http|href="http/);
  });

  it('leaves the project out when asked, and says when there are no achievements yet', () => {
    const html = reportHtml({ learner: '', date: new Date(), progress: emptyProgress() });
    expect(html).toContain('No achievements yet.');
    expect(html).not.toContain('Project:');
    expect(html).toContain('<b>Learner</b>');
  });
});
