/**
 * Keeping work safe where it is saved over a network (projects kept online): the editors save by
 * themselves, the page asks before it is closed with unsaved work, and what could not be saved when
 * an editor was left is kept until that design is opened again.
 */
import { useEffect, useRef } from 'react';
import { isError, usePcbHost } from './ui';

/** Designs whose last save failed as their editor was left, by "project|file". */
const drafts = new Map<string, string>();

/** Save as an editor is left. If that fails, the design is kept for when the editor opens again. */
export function saveOnLeave(key: string, text: string, write: (text: string) => Promise<{ ok: true } | { error: string }>): void {
  drafts.set(key, text);
  void write(text).then(
    (r) => void (!isError(r) && drafts.get(key) === text && drafts.delete(key)),
    () => undefined,
  );
}

/** What could not be saved of this design, once: the editor has it from now on. */
export function takeDraft(key: string): string | undefined {
  const text = drafts.get(key);
  drafts.delete(key);
  return text;
}

const FIRST_WAIT = 3000;
const LONGEST_WAIT = 60_000;

/** Online: save a little after the last change (trying again, less and less often, if it fails). */
export function useAutosave({ doc, dirty, blocked, saving, save }: { doc: unknown; dirty: boolean; /** Something the person must decide first. */ blocked: boolean; saving: boolean; save(): Promise<boolean> }): void {
  const { online } = usePcbHost();
  const failed = useRef(0);
  useEffect(() => {
    if (!online || !dirty || blocked || saving) return;
    const t = setTimeout(() => void save().then((ok) => (failed.current = ok ? 0 : failed.current + 1)), Math.min(LONGEST_WAIT, FIRST_WAIT * 2 ** failed.current));
    return () => clearTimeout(t);
  }, [online, doc, dirty, blocked, saving, save]);
  useEffect(() => {
    if (!online) return;
    const ask = (e: BeforeUnloadEvent) => {
      if (dirty || drafts.size) e.preventDefault();
    };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [online, dirty]);
}
