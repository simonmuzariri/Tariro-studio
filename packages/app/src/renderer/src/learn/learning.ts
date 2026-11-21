import { useSyncExternalStore } from 'react';
import { emptyProgress, parseProgress, recordEvent, resetLesson, startLesson, updateLesson, type LearningProgress, type Milestone } from '@tariro-studio/core';

const KEY = 'tariro.learning.v1';

export interface LearningSnapshot {
  progress: LearningProgress;
  /** The lesson open in the panel, if any. */
  open: string | null;
  /** The panel is shown. */
  shown: boolean;
  /** An achievement just earned, to celebrate once. */
  fresh: string | null;
}

/**
 * Lessons, progress and achievements (Phase 9a–9b), saved on this computer only (browser storage
 * of the app). If storage is not available the learner can still do the lessons; progress is then
 * kept until the app closes.
 */
class Learning {
  private listeners = new Set<() => void>();
  private snap: LearningSnapshot;

  constructor() {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(KEY);
    } catch {
      /* no storage: start afresh */
    }
    this.snap = { progress: parseProgress(saved), open: null, shown: false, fresh: null };
  }

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  get = (): LearningSnapshot => this.snap;

  private set(next: Partial<LearningSnapshot>): void {
    const before = this.snap.progress;
    this.snap = { ...this.snap, ...next };
    if (next.progress && next.progress !== before) {
      const earned = Object.keys(next.progress.achievements).find((id) => !before.achievements[id]);
      if (earned) this.snap = { ...this.snap, fresh: earned };
      try {
        localStorage.setItem(KEY, JSON.stringify(next.progress));
      } catch {
        /* kept in memory only */
      }
    }
    for (const l of this.listeners) l();
  }

  show(shown = true): void {
    this.set({ shown });
  }
  open(id: string | null): void {
    this.set({ open: id, shown: true, ...(id ? { progress: startLesson(this.snap.progress, id) } : {}) });
  }
  /** Something happened (it counts in the open lesson too). */
  record(event: Milestone): void {
    const next = recordEvent(this.snap.progress, event, this.snap.open);
    if (next !== this.snap.progress) this.set({ progress: next });
  }
  sync(id: string, done: number[], complete: boolean): void {
    const next = updateLesson(this.snap.progress, id, done, complete);
    if (next !== this.snap.progress) this.set({ progress: next });
  }
  restart(id: string): void {
    this.set({ progress: resetLesson(this.snap.progress, id) });
  }
  dismissFresh(): void {
    this.set({ fresh: null });
  }
  /** Forget all progress (tests, or a learner handing the computer on). */
  clearAll(): void {
    this.set({ progress: emptyProgress(), open: null });
  }
}

export const learning = new Learning();

export function useLearning(): LearningSnapshot {
  return useSyncExternalStore(learning.subscribe, learning.get);
}
