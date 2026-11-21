/** Phase 9b: progress and achievements kept on this computer. */
import { describe, expect, it } from 'vitest';
import { ACHIEVEMENTS, emptyProgress, LESSONS, parseProgress, recordEvent, resetLesson, startLesson, updateLesson } from '../src/index.js';

const t = (n: number) => new Date(Date.UTC(2026, 10, 21, 10, n));

describe('learning progress', () => {
  it('records milestones once, in the open lesson too, and earns achievements', () => {
    let p = startLesson(emptyProgress(), 'blink', t(0));
    p = recordEvent(p, 'ledLit', 'blink', t(1));
    expect(p.seen.ledLit).toBe(t(1).toISOString());
    expect(p.lessons['blink']!.events).toEqual(['ledLit']);
    expect(Object.keys(p.achievements)).toEqual(['first-light']);
    // The same again changes nothing (the same object).
    expect(recordEvent(p, 'ledLit', 'blink', t(2))).toBe(p);
    // Out of a lesson it is a milestone only.
    p = recordEvent(p, 'verified', null, t(3));
    expect(p.lessons['blink']!.events).toEqual(['ledLit']);
    expect(p.achievements['first-compile']).toBe(t(3).toISOString());
  });

  it('keeps steps done, completes a lesson once, and can start it again', () => {
    let p = startLesson(emptyProgress(), 'blink', t(0));
    p = updateLesson(p, 'blink', [0, 1], false, t(1));
    p = updateLesson(p, 'blink', [2], false, t(2));
    expect(p.lessons['blink']!.done).toEqual([0, 1, 2]);
    p = updateLesson(p, 'blink', [3], true, t(3));
    expect(p.lessons['blink']!.completedAt).toBe(t(3).toISOString());
    expect(p.achievements['first-lesson']).toBe(t(3).toISOString());
    expect(updateLesson(p, 'blink', [3], true, t(4))).toBe(p); // completed once
    expect(startLesson(p, 'blink', t(5))).toBe(p); // reopening keeps it
    expect(resetLesson(p, 'blink', t(6)).lessons['blink']).toEqual({ done: [], events: [], startedAt: t(6).toISOString() });
  });

  it('finishing every starter lesson earns "Starter complete"', () => {
    let p = emptyProgress();
    for (const l of LESSONS.filter((x) => x.level === 'starter')) {
      p = startLesson(p, l.id, t(0));
      p = updateLesson(p, l.id, l.steps.map((_, i) => i), true, t(1));
    }
    expect(p.achievements['starter-done']).toBeTruthy();
    expect(p.achievements['all-lessons']).toBeUndefined();
    expect(ACHIEVEMENTS.map((a) => a.id)).toContain('bug-hunter');
  });

  it('reads saved progress back, and starts afresh from anything damaged', () => {
    const p = recordEvent(emptyProgress(), 'verified', null, t(0));
    expect(parseProgress(JSON.stringify(p))).toEqual(p);
    expect(parseProgress('not json')).toEqual(emptyProgress());
    expect(parseProgress(null)).toEqual(emptyProgress());
    expect(parseProgress('{"version":2}')).toEqual(emptyProgress());
  });
});
