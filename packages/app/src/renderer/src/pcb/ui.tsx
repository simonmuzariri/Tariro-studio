/** Small pieces the PCB Designer's views share: notes, a busy line, the IPC error check. */
import { createContext, useContext, type ReactNode } from 'react';
import { PanelLeftOpen, CircleAlert, CircleCheck, Info, LoaderCircle, TriangleAlert } from '../ui/icons';

/** Where the projects are: `online` in the person's account (no PCB engine, but drawing, libraries and quick checks), else on this computer. */
export const PcbHost = createContext<{ online: boolean }>({ online: false });
export const usePcbHost = () => useContext(PcbHost);

/** Another copy of the design was saved while this one was being changed: choose. */
export function Conflict({ what, onLoad, onKeep }: { what: 'schematic' | 'board'; onLoad(): void; onKeep(): void }) {
  const { online } = usePcbHost();
  return (
    <Note kind="warn">
      <span data-testid="pcb-conflict">The {what} was saved {online ? 'in another tab or on another device' : 'by the full editor'} while you had unsaved changes here.</span>{' '}
      <button type="button" className="pcb-link" onClick={onLoad} data-testid="pcb-conflict-load">
        Load the saved version
      </button>{' '}
      or{' '}
      <button type="button" className="pcb-link" onClick={onKeep} data-testid="pcb-conflict-keep">
        keep mine
      </button>{' '}
      (saving then replaces it{online ? '; the other version stays in History' : ''}).
    </Note>
  );
}

export const isError = <T extends object>(r: T | { error: string }): r is { error: string } => 'error' in r;

export function Busy({ text }: { text: string }) {
  return (
    <p className="pcb-busy" role="status">
      <LoaderCircle className="icon sm spin" aria-hidden="true" />
      {text}
    </p>
  );
}

export function Note({ kind, children }: { kind: 'error' | 'warn' | 'info' | 'ok'; children: ReactNode }) {
  const I = kind === 'error' ? CircleAlert : kind === 'warn' ? TriangleAlert : kind === 'ok' ? CircleCheck : Info;
  return (
    <div className={`pcb-note ${kind}`} role={kind === 'error' ? 'alert' : undefined}>
      <I className="icon sm" aria-hidden="true" />
      <div>{children}</div>
    </div>
  );
}

/** Folds the details beside a drawing away, and back. */
export function DetailsButton({ open, onDetails, testid }: { open: boolean; onDetails(on: boolean): void; testid: string }) {
  return (
    <button type="button" className={`btn small icon-only sch-details-btn${open ? ' on' : ''}`} onClick={() => onDetails(!open)} aria-pressed={open} aria-label={open ? 'Fold the details away' : 'Show the details'} data-tip={open ? 'Fold the details away' : 'Show the details'} data-keys="]" data-testid={testid}>
      <PanelLeftOpen className="icon sm" />
    </button>
  );
}
