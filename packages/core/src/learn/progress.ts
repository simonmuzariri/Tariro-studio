/**
 * Progress and achievements (Phase 9b), kept on this computer only. Plain data: the app saves it,
 * the report reads it. Nothing here is sent anywhere.
 */
import { LESSONS } from './catalog.js';
import type { LessonEvent } from './lessons.js';

/** Things worth noticing the first time they happen, in or out of a lesson. */
export type Milestone = LessonEvent | 'benchLit' | 'paused' | 'trained';

export interface LessonRecord {
  /** Steps done (they stay done). */
  done: number[];
  /** What has happened since the lesson started. */
  events: LessonEvent[];
  startedAt: string;
  completedAt?: string;
}

export interface LearningProgress {
  version: 1;
  lessons: Record<string, LessonRecord>;
  /** When each milestone first happened. */
  seen: Partial<Record<Milestone, string>>;
  /** When each achievement was earned. */
  achievements: Record<string, string>;
}

export const emptyProgress = (): LearningProgress => ({ version: 1, lessons: {}, seen: {}, achievements: {} });

export interface Achievement {
  id: string;
  title: string;
  /** How it is earned, said to the learner. */
  text: string;
  earned(p: LearningProgress): boolean;
}

const completed = (p: LearningProgress, id: string) => !!p.lessons[id]?.completedAt;

export const ACHIEVEMENTS: Achievement[] = [
  { id: 'first-lesson', title: 'First steps', text: 'Finish a lesson.', earned: (p) => LESSONS.some((l) => completed(p, l.id)) },
  { id: 'first-compile', title: 'It compiles!', text: 'Verify a program without errors.', earned: (p) => !!p.seen.verified },
  { id: 'first-light', title: 'Let there be light', text: 'Light an LED in the simulator.', earned: (p) => !!p.seen.ledLit },
  { id: 'circuit-builder', title: 'Circuit builder', text: 'Light an LED on a circuit you built on the workbench.', earned: (p) => !!p.seen.benchLit },
  { id: 'on-the-board', title: 'On the board', text: 'Upload a program to a real board.', earned: (p) => !!p.seen.uploaded },
  { id: 'live-wire', title: 'Live wire', text: 'Run a program live on a board.', earned: (p) => !!p.seen.live },
  { id: 'bug-hunter', title: 'Bug hunter', text: 'Stop a program with the debugger.', earned: (p) => !!p.seen.paused },
  { id: 'ai-trainer', title: 'AI trainer', text: 'Train an AI model on this computer.', earned: (p) => !!p.seen.trained },
  { id: 'starter-done', title: 'Starter complete', text: 'Finish every starter lesson.', earned: (p) => LESSONS.filter((l) => l.level === 'starter').every((l) => completed(p, l.id)) },
  { id: 'all-lessons', title: 'Top of the class', text: 'Finish every lesson.', earned: (p) => LESSONS.every((l) => completed(p, l.id)) },
];

/** Record a milestone (the first time only), and in the open lesson too. Returns the same object when nothing changed. */
export function recordEvent(p: LearningProgress, event: Milestone, openLesson: string | null, now = new Date()): LearningProgress {
  const at = now.toISOString();
  const lesson = openLesson ? p.lessons[openLesson] : undefined;
  const lessonEvent = lesson && isLessonEvent(event) && !lesson.events.includes(event);
  if (p.seen[event] && !lessonEvent) return p;
  return awardAchievements(
    {
      ...p,
      seen: p.seen[event] ? p.seen : { ...p.seen, [event]: at },
      lessons: lessonEvent ? { ...p.lessons, [openLesson!]: { ...lesson, events: [...lesson.events, event as LessonEvent] } } : p.lessons,
    },
    now,
  );
}

const LESSON_EVENTS: readonly string[] = ['verified', 'uploaded', 'simulated', 'ledLit', 'live'];
const isLessonEvent = (e: Milestone): e is LessonEvent => LESSON_EVENTS.includes(e);

/** Start a lesson (or go back to one): its record, kept if it exists. */
export function startLesson(p: LearningProgress, id: string, now = new Date()): LearningProgress {
  if (p.lessons[id]) return p;
  return { ...p, lessons: { ...p.lessons, [id]: { done: [], events: [], startedAt: now.toISOString() } } };
}

/** Steps now done, and whether the lesson is complete. Returns the same object when nothing changed. */
export function updateLesson(p: LearningProgress, id: string, done: number[], complete: boolean, now = new Date()): LearningProgress {
  const r = p.lessons[id];
  if (!r) return p;
  const merged = [...new Set([...r.done, ...done])].sort((a, b) => a - b);
  const finish = complete && !r.completedAt;
  if (merged.length === r.done.length && !finish) return p;
  return awardAchievements({ ...p, lessons: { ...p.lessons, [id]: { ...r, done: merged, ...(finish ? { completedAt: now.toISOString() } : {}) } } }, now);
}

/** Start a lesson again from the beginning. */
export function resetLesson(p: LearningProgress, id: string, now = new Date()): LearningProgress {
  return { ...p, lessons: { ...p.lessons, [id]: { done: [], events: [], startedAt: now.toISOString() } } };
}

function awardAchievements(p: LearningProgress, now: Date): LearningProgress {
  const fresh = ACHIEVEMENTS.filter((a) => !p.achievements[a.id] && a.earned(p));
  if (!fresh.length) return p;
  return { ...p, achievements: { ...p.achievements, ...Object.fromEntries(fresh.map((a) => [a.id, now.toISOString()])) } };
}

/** Read saved progress, tolerating anything damaged or from another version. */
export function parseProgress(text: string | null): LearningProgress {
  try {
    const v = JSON.parse(text ?? '') as Partial<LearningProgress>;
    if (v?.version !== 1 || typeof v.lessons !== 'object' || !v.lessons) return emptyProgress();
    return { version: 1, lessons: v.lessons, seen: v.seen ?? {}, achievements: v.achievements ?? {} };
  } catch {
    return emptyProgress();
  }
}
