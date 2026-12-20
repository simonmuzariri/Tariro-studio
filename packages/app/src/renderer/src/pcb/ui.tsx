/** Small pieces the PCB Designer's views share: notes, a busy line, the IPC error check. */
import type { ReactNode } from 'react';
import { CircleAlert, CircleCheck, Info, LoaderCircle, TriangleAlert } from '../ui/icons';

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
