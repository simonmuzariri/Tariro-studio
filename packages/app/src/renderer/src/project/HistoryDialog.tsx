import { useEffect, useState } from 'react';
import type { ProjectVersion } from '@tariro-studio/core';
import { History, RotateCcw, X } from '../ui/icons';

/** "2026-11-21T10-05-33-120Z" (a version's file name) → a date the learner reads. */
export const versionDate = (at: string): string => new Date(at.replace(/T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/, 'T$1:$2:$3.$4Z')).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

interface Props {
  projectId: string;
  projectName: string;
  /** True when there are unsaved changes (restoring replaces them). */
  dirty: boolean;
  onRestore(at: string): void;
  onClose(): void;
}

/** Project history (Phase 9d): every save of this project is kept (the newest 30); open any of them again. */
export function HistoryDialog({ projectId, projectName, dirty, onRestore, onClose }: Props) {
  const [versions, setVersions] = useState<ProjectVersion[] | null>(null);
  useEffect(() => {
    let live = true;
    void window.studio.project.versions(projectId).then((v) => live && setVersions(v));
    return () => {
      live = false;
    };
  }, [projectId]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="modal history-dialog" role="dialog" aria-label="Project history" data-testid="history-dialog">
        <header className="modal-head">
          <h2>
            <History className="icon" aria-hidden="true" /> History of “{projectName}”
          </h2>
          <button type="button" className="btn ghost icon-only" onClick={onClose} aria-label="Close" data-testid="history-close">
            <X className="icon" />
          </button>
        </header>
        <p>Each time you save, a copy is kept on this computer (the newest 30). Open an earlier one to go back to it; it stays unsaved until you save.{dirty ? ' Your unsaved changes would be replaced.' : ''}</p>
        {versions === null ? (
          <p>Loading…</p>
        ) : versions.length === 0 ? (
          <p data-testid="history-empty">No saved versions yet. Save the project to start its history.</p>
        ) : (
          <ul className="history-list" data-testid="history-list">
            {versions.map((v, i) => (
              <li key={v.at} data-testid="history-item">
                <span>
                  <b>{versionDate(v.at)}</b>
                  {i === 0 ? ' (last saved)' : ''}
                  <small>
                    {v.name} · {v.blocks} blocks{v.parts ? ` · ${v.parts} parts on the workbench` : ''}
                  </small>
                </span>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => {
                    onRestore(v.at);
                    onClose();
                  }}
                  data-testid="history-restore"
                >
                  <RotateCcw className="icon sm" />
                  Open this version
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
