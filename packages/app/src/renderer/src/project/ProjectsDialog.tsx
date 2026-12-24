import { useCallback, useEffect, useState } from 'react';
import type { StoredProject } from '@tariro-studio/core';
import { FolderOpen, Trash2, X } from '../ui/icons';

interface Props {
  /** The open project's place (it cannot be deleted while it is open). */
  openPath: string | null;
  onOpen(path: string): void;
  onClose(): void;
}

const kb = (n: number) => (n < 1_000_000 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1_000_000).toFixed(1)} MB`);
const when = (iso: string) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'unknown date');

/**
 * The projects kept inside the app (Android, browser): open one, or delete it with its saved history,
 * so they do not pile up on the device. On the desktop projects are files, and this is not shown.
 */
export function ProjectsDialog({ openPath, onOpen, onClose }: Props) {
  const [list, setList] = useState<StoredProject[] | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const load = useCallback(() => void window.studio.project.stored?.().then(setList, () => setList([])), []);
  useEffect(load, [load]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  const remove = async (p: StoredProject) => {
    const r = await window.studio.project.remove?.(p.path);
    setConfirming(null);
    if (!r || 'error' in r) return setNote({ text: r ? r.error : 'Deleting projects is not available here.', bad: true });
    setNote({ text: `Deleted “${p.name}”${p.versions ? ` and its ${p.versions} saved version${p.versions > 1 ? 's' : ''}` : ''}.` });
    load();
  };
  const total = (list ?? []).reduce((n, p) => n + p.bytes + p.historyBytes, 0);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="modal history-dialog projects-dialog" role="dialog" aria-label="Projects on this device" data-testid="projects-dialog">
        <header className="modal-head">
          <h2>Projects on this device</h2>
          <button type="button" className="btn ghost icon-only" onClick={onClose} aria-label="Close" data-testid="projects-close">
            <X className="icon" />
          </button>
        </header>
        <p>
          {list?.length ? `${list.length} project${list.length > 1 ? 's' : ''}, ${kb(total)} with their saved versions. ` : ''}
          Deleting a project also deletes its saved versions. It cannot be undone, so export a copy first (File → Save as) if you may want it later.
        </p>
        {note && (
          <p className={`pc-note${note.bad ? ' bad' : ''}`} role="status" data-testid="projects-note">
            {note.text}
          </p>
        )}
        {list === null ? (
          <p>Loading…</p>
        ) : list.length === 0 ? (
          <p data-testid="projects-empty">No projects saved on this device yet.</p>
        ) : (
          <ul className="history-list" data-testid="projects-list">
            {list.map((p) => (
              <li key={p.path} data-testid="projects-item">
                <span>
                  <b>{p.name}</b>
                  {p.path === openPath ? ' (open now)' : ''}
                  <small>
                    {when(p.modifiedAt)} · {kb(p.bytes + p.historyBytes)}
                    {p.versions ? ` · ${p.versions} saved version${p.versions > 1 ? 's' : ''}` : ''}
                  </small>
                </span>
                {confirming === p.path ? (
                  <span className="projects-confirm" role="group" aria-label={`Delete ${p.name}?`}>
                    <button type="button" className="btn small danger" onClick={() => void remove(p)} data-testid="projects-confirm-delete">
                      Delete for good
                    </button>
                    <button type="button" className="btn small ghost" onClick={() => setConfirming(null)}>
                      Keep
                    </button>
                  </span>
                ) : (
                  <span className="projects-actions">
                    {p.path !== openPath && (
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => {
                          onOpen(p.path);
                          onClose();
                        }}
                        data-testid="projects-open"
                      >
                        <FolderOpen className="icon sm" aria-hidden="true" />
                        Open
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn small ghost icon-only"
                      onClick={() => setConfirming(p.path)}
                      disabled={p.path === openPath}
                      aria-label={`Delete ${p.name}`}
                      data-tip={p.path === openPath ? 'Open another project to delete this one' : 'Delete it and its saved versions'}
                      data-testid="projects-delete"
                    >
                      <Trash2 className="icon sm" />
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
