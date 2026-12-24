import { useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { reportHtml, type BoardDefinition, type Part, type ReportProject } from '@tariro-studio/core';
import { FileOutput, X } from '../ui/icons';
import { Schematic } from '../sim/Schematic';
import { useLearning } from './learning';

const NAME_KEY = 'tariro.learning.name';
const readName = () => {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
};

interface Props {
  project: ReportProject;
  board: BoardDefinition;
  /** The circuit for the diagram (the workbench's, or the one worked out from the blocks). */
  circuit: Part[];
  onClose(): void;
  onSaved(message: string, ok: boolean): void;
}

/** The learner report (Phase 9c): lessons, achievements and the open project, saved as a PDF. */
export function ReportDialog({ project, board, circuit, onClose, onSaved }: Props) {
  const { progress } = useLearning();
  const [name, setName] = useState(readName);
  const [withProject, setWithProject] = useState(true);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    try {
      localStorage.setItem(NAME_KEY, name);
    } catch {
      /* not remembered */
    }
    setBusy(true);
    const diagramSvg = withProject && circuit.length ? renderToStaticMarkup(<Schematic parts={circuit} state={{}} board={board} onInput={() => {}} />) : undefined;
    const html = reportHtml({ learner: name, date: new Date(), progress, project: withProject ? project : undefined, diagramSvg });
    const r = await window.studio.project.exportReport(html, `${name.trim() || 'Learner'} report`);
    setBusy(false);
    if (!r) return; // cancelled
    if ('error' in r) return onSaved(`The report could not be saved: ${r.error}`, false);
    onSaved(`Report saved: ${r.path}`, true);
    onClose();
  };
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="modal report-dialog" role="dialog" aria-label="Learning report" data-testid="report-dialog">
        <header className="modal-head">
          <h2>
            <FileOutput className="icon" aria-hidden="true" /> Learning report
          </h2>
          <button type="button" className="btn ghost icon-only" onClick={onClose} aria-label="Close">
            <X className="icon" />
          </button>
        </header>
        <p>Lessons done, achievements earned and, if you like, the project you are working on, as a PDF to print or hand in.</p>
        <label className="report-field">
          Your name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Name" data-testid="report-name" />
        </label>
        <label className="check report-check">
          <input type="checkbox" checked={withProject} onChange={(e) => setWithProject(e.target.checked)} data-testid="report-with-project" />
          Include “{project.name}”: its board, circuit, checks and program
        </label>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" onClick={() => void save()} disabled={busy} data-testid="report-save">
            <FileOutput className="icon sm" />
            {busy ? 'Saving…' : 'Save as PDF…'}
          </button>
        </div>
      </section>
    </div>
  );
}
