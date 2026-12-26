/**
 * Lessons (Phase 9a): step-by-step lessons that work offline. Each step is a short checklist the app
 * ticks off by itself from what the learner has done: blocks in the program, parts and wires on the
 * workbench, the circuit check, and things that happened (the program compiled, an LED lit in the
 * simulator). Nothing is sent anywhere; checks only read the open project.
 */
import type { BoardDefinition, PinUse } from '../types.js';
import type { BlockJson, WorkspaceJson } from '../codegen/workspace.js';
import { nodeOfPinField } from '../sim/circuit.js';
import type { WiringProblem } from '../sim/check.js';
import { analyseLayout, canonicalPin, type CircuitLayout, type PlaceableKind } from '../sim/layout.js';

/** Things that happen while the learner works (the app reports them). */
export type LessonEvent = 'verified' | 'uploaded' | 'simulated' | 'ledLit' | 'live';

export type LessonCheck =
  /** A block of this type (with these field values), optionally inside a block of another type. */
  | { kind: 'block'; type: string; fields?: Record<string, string>; inside?: string; atLeast?: number; text: string }
  /** Any one of these. */
  | { kind: 'any'; of: LessonCheck[]; text: string }
  /** The project is for one of these boards. */
  | { kind: 'board'; ids: string[]; text: string }
  /** At least this many of each part on the workbench. */
  | { kind: 'bench'; parts: Partial<Record<PlaceableKind, number>>; text: string }
  /** Any one of these on the workbench: a part, a kit, or a catalogue part by its id. */
  | { kind: 'onBench'; any: string[]; text: string }
  /** A wire from the board's pin (or 5V / GND) to the breadboard. */
  | { kind: 'wire'; pin: string; text: string }
  /** The circuit check and the workbench find nothing wrong. */
  | { kind: 'clean'; text: string }
  /** The other way round: it has found a fault (a lesson in finding them). */
  | { kind: 'broken'; text: string }
  /** Something happened. */
  | { kind: 'event'; event: LessonEvent; text: string }
  /** Blocks use these pins as outputs (at least `count` different ones). */
  | { kind: 'outputs'; count: number; text: string };

export interface LessonStep {
  title: string;
  /** What to do, in a few sentences. */
  text: string;
  hint?: string;
  checks: LessonCheck[];
  /** Needs hardware the learner may not have: the lesson completes without it. */
  optional?: boolean;
}

/** What a lesson is about: the headings of the list, in this order. */
export const LESSON_TOPICS = ['First steps', 'Light and sound', 'Sensors', 'Moving things', 'Thinking in code', 'Robots'] as const;
export type LessonTopic = (typeof LESSON_TOPICS)[number];

export interface Lesson {
  id: string;
  topic: LessonTopic;
  title: string;
  summary: string;
  level: 'starter' | 'intermediate';
  minutes: number;
  /** The board it is written for (any board when empty). */
  boards: string[];
  steps: LessonStep[];
}

/** What a lesson can see of the open project. */
export interface LessonState {
  board: BoardDefinition;
  workspace: WorkspaceJson;
  /** From the code generator. */
  pins: PinUse[];
  layout?: CircuitLayout | undefined;
  /** From the circuit check. */
  wiring: WiringProblem[];
  /** What has happened since the lesson started. */
  events: ReadonlySet<LessonEvent>;
}

/** Every enabled block with the types of the blocks it sits inside. */
function blocksOf(ws: WorkspaceJson): Array<{ b: BlockJson; inside: string[] }> {
  const out: Array<{ b: BlockJson; inside: string[] }> = [];
  const visit = (b: BlockJson | undefined, inside: string[]) => {
    for (let cur = b; cur; cur = cur.next?.block) {
      if (cur.enabled === false || (cur.disabledReasons?.length ?? 0) > 0) continue;
      out.push({ b: cur, inside });
      for (const input of Object.values(cur.inputs ?? {})) visit(input.block ?? input.shadow, [...inside, cur.type]);
    }
  };
  for (const top of ws.blocks?.blocks ?? []) visit(top, []);
  return out;
}

const fieldText = (v: unknown) => (v && typeof v === 'object' && 'id' in v ? String((v as { id: unknown }).id) : String(v ?? ''));

export function checkPasses(c: LessonCheck, s: LessonState): boolean {
  switch (c.kind) {
    case 'block': {
      const n = blocksOf(s.workspace).filter(
        ({ b, inside }) => b.type === c.type && (!c.inside || inside.includes(c.inside)) && Object.entries(c.fields ?? {}).every(([k, v]) => fieldText(b.fields?.[k]) === v),
      ).length;
      return n >= (c.atLeast ?? 1);
    }
    case 'any':
      return c.of.some((x) => checkPasses(x, s));
    case 'board':
      return c.ids.includes(s.board.id);
    case 'bench':
      return Object.entries(c.parts).every(([kind, n]) => (s.layout?.parts.filter((p) => p.kind === kind).length ?? 0) >= (n ?? 1));
    case 'onBench': {
      const there = [...(s.layout?.parts ?? []).flatMap((p) => [p.kind as string, ...(p.sonar ? ['sonar'] : [])]), ...(s.layout?.fixtures ?? []).map((f) => (f.kind === 'custom' ? (f.part ?? '') : f.kind))];
      return c.any.some((k) => there.includes(k));
    }
    case 'wire': {
      const want = c.pin === '5V' || c.pin === 'GND' ? c.pin : nodeOfPinField(s.board, c.pin);
      return (s.layout?.wires ?? []).some((w) =>
        [w.from, w.to].some((end) => {
          if (!end.startsWith('pin:')) return false;
          const pin = canonicalPin(end.slice(4));
          return pin === c.pin || (want !== undefined && nodeOfPinField(s.board, pin) === want);
        }),
      );
    }
    case 'clean': {
      if (!s.layout?.parts.length && !s.layout?.fixtures?.length) return false;
      return s.wiring.length === 0 && !analyseLayout(s.layout, s.board).problems.some((p) => p.severity === 'error');
    }
    case 'broken':
      return !!s.layout?.parts.length && (s.wiring.length > 0 || analyseLayout(s.layout, s.board).problems.length > 0);
    case 'event':
      return s.events.has(c.event);
    case 'outputs':
      return new Set(s.pins.filter((p) => p.mode === 'OUTPUT').map((p) => p.pin)).size >= c.count;
  }
}

export interface StepProgress {
  /** Each check: passing now. */
  checks: boolean[];
  done: boolean;
}

/**
 * Where the learner is in a lesson. A step stays done once done (`doneBefore`), so changing the
 * program later in the lesson does not undo earlier ticks; the current step is the first one not done.
 */
export function lessonProgress(lesson: Lesson, s: LessonState, doneBefore: ReadonlySet<number> = new Set()): { steps: StepProgress[]; current: number; complete: boolean } {
  const steps = lesson.steps.map((step, i) => {
    const checks = step.checks.map((c) => checkPasses(c, s));
    return { checks, done: doneBefore.has(i) || checks.every(Boolean) };
  });
  const current = steps.findIndex((p) => !p.done);
  const complete = lesson.steps.every((step, i) => steps[i]!.done || step.optional);
  return { steps, current: current < 0 ? lesson.steps.length : current, complete };
}
