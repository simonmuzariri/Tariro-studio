import { useEffect, useMemo } from 'react';
import { ACHIEVEMENTS, LESSON_TOPICS, LESSONS, lessonById, lessonProgress, type LessonState } from '@tariro-studio/core';
import { Check, ChevronDown, CircleCheck, FileOutput, GraduationCap, RotateCcw, X } from '../ui/icons';
import { learning, useLearning } from './learning';

interface Props {
  /** The open project as the lesson checks see it (events come from the learning store). */
  state: Omit<LessonState, 'events'>;
  /** Make a report (9c). */
  onReport(): void;
}

/**
 * Lessons (Phase 9a): the list, then one lesson with its steps ticked off by themselves from what
 * the learner does. A floating card over the editor, so the blocks stay usable while it is open.
 */
export function LearnPanel({ state, onReport }: Props) {
  const { progress, open, shown, fresh } = useLearning();
  const lesson = open ? lessonById(open) : undefined;
  const record = lesson ? progress.lessons[lesson.id] : undefined;
  const events = useMemo(() => new Set(record?.events ?? []), [record?.events]);
  const doneBefore = useMemo(() => new Set(record?.done ?? []), [record?.done]);
  const status = useMemo(() => (lesson ? lessonProgress(lesson, { ...state, events }, doneBefore) : null), [lesson, state, events, doneBefore]);

  // Keep what was done: steps stay ticked, and the lesson completes once.
  useEffect(() => {
    if (!lesson || !status) return;
    learning.sync(
      lesson.id,
      status.steps.flatMap((s, i) => (s.done ? [i] : [])),
      status.complete,
    );
  }, [lesson, status]);

  if (!shown) return null;
  const finished = LESSONS.filter((l) => progress.lessons[l.id]?.completedAt).length;
  const achievement = fresh ? ACHIEVEMENTS.find((a) => a.id === fresh) : undefined;
  return (
    <aside className="learn-panel" aria-label="Lessons" data-testid="learn-panel">
      <header className="learn-head">
        <GraduationCap className="icon" aria-hidden="true" />
        <b>{lesson ? lesson.title : 'Lessons'}</b>
        {lesson && (
          <button type="button" className="btn ghost small" onClick={() => learning.open(null)} data-testid="learn-back">
            All lessons
          </button>
        )}
        <button type="button" className="btn ghost icon-only small" onClick={() => learning.show(false)} aria-label="Close the lessons" data-testid="learn-close">
          <X className="icon sm" />
        </button>
      </header>

      {achievement && (
        <div className="learn-achievement" role="status" data-testid="learn-achievement">
          <GraduationCap className="icon learn-medal" aria-hidden="true" />
          <div>
            <b>{achievement.title}</b>
            <p>{achievement.text}</p>
          </div>
          <button type="button" className="btn ghost icon-only small" onClick={() => learning.dismissFresh()} aria-label="Close">
            <X className="icon sm" />
          </button>
        </div>
      )}

      {!lesson ? (
        <>
          <div className="learn-overall" data-testid="learn-overall">
            <span>
              <b>{finished}</b> of {LESSONS.length} lessons done
            </span>
            <progress value={finished} max={LESSONS.length} aria-label="Lessons done" />
          </div>
          <div className="learn-list" data-testid="learn-list">
            {LESSON_TOPICS.map((topic) => {
              const list = LESSONS.filter((l) => l.topic === topic);
              const done = list.filter((l) => progress.lessons[l.id]?.completedAt).length;
              return (
                <section key={topic} aria-label={topic}>
                  <h3>
                    {topic}
                    <small>
                      {done} of {list.length}
                    </small>
                  </h3>
                  <ul>
                    {list.map((l) => {
                      const r = progress.lessons[l.id];
                      return (
                        <li key={l.id}>
                          <button type="button" onClick={() => learning.open(l.id)} data-testid={`learn-open-${l.id}`}>
                            <span className="learn-state">{r?.completedAt ? <CircleCheck className="icon sm" aria-label="Done" /> : r ? `${r.done.length}/${l.steps.length}` : <ChevronDown className="icon sm learn-go" aria-hidden="true" />}</span>
                            <span>
                              <b>{l.title}</b>
                              <small>
                                {l.level === 'starter' ? 'Starter' : 'Next steps'} · about {l.minutes} min{l.boards.length ? ` · ${l.boards.includes('tariro') ? 'Tariro robot' : l.boards.join(', ')}` : ''}
                              </small>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>
          <div className="learn-foot">
            <span>
              {Object.keys(progress.achievements).length} of {ACHIEVEMENTS.length} achievements · saved on this computer
            </span>
            <button type="button" className="btn small" onClick={onReport} data-testid="learn-report">
              <FileOutput className="icon sm" />
              Report…
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="learn-summary">{lesson.summary}</p>
          <ol className="learn-steps" data-testid="learn-steps">
            {lesson.steps.map((step, i) => {
              const s = status!.steps[i]!;
              const current = i === status!.current;
              return (
                <li key={i} className={`${s.done ? 'done' : ''} ${current ? 'current' : ''}`} data-testid="learn-step" data-done={s.done ? 'yes' : 'no'}>
                  <div className="learn-step-head">
                    <span className="learn-num">{s.done ? <Check className="icon sm" /> : i + 1}</span>
                    <b>{step.title}</b>
                    {step.optional && <small> (optional)</small>}
                    {!current && !s.done && <ChevronDown className="icon sm" aria-hidden="true" />}
                  </div>
                  {current && (
                    <>
                      <p>{step.text}</p>
                      {step.hint && <p className="learn-hint">Tip: {step.hint}</p>}
                      <ul className="learn-checks">
                        {step.checks.map((c, j) => (
                          <li key={j} className={s.checks[j] ? 'ok' : ''}>
                            {s.checks[j] ? <Check className="icon sm" /> : <span className="learn-box" />}
                            {c.text}
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </li>
              );
            })}
          </ol>
          {status!.complete ? (
            <p className="learn-done" data-testid="learn-complete">
              <CircleCheck className="icon" aria-hidden="true" /> Lesson complete. Well done!
            </p>
          ) : null}
          <div className="learn-foot">
            <button type="button" className="btn small ghost" onClick={() => learning.restart(lesson.id)} data-testid="learn-restart">
              <RotateCcw className="icon sm" />
              Start again
            </button>
            <button type="button" className="btn small" onClick={onReport} data-testid="learn-report">
              <FileOutput className="icon sm" />
              Report…
            </button>
          </div>
        </>
      )}
    </aside>
  );
}
