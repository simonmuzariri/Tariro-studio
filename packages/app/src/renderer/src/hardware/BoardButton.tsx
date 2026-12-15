import { useEffect, useRef, useState } from 'react';
import type { BoardDefinition } from '@tariro-studio/core';
import { Check, ChevronDown, DevBoard, X } from '../ui/icons';

/** A picture of each board, from above (made from its 3D model on the workbench), by board id. */
const PICTURES: Record<string, string> = Object.fromEntries(
  Object.entries(import.meta.glob<string>('../assets/boards/thumbs/*.png', { eager: true, query: '?url', import: 'default' })).map(([path, url]) => [path.replace(/^.*\/(.+)\.png$/, '$1'), url]),
);
/** The board's picture (Select Board and the workbench's parts list use the same one). */
export const boardPicture = (id: string): string | undefined => PICTURES[id];

interface Props {
  boards: readonly BoardDefinition[];
  /** The board the project is for. */
  board: BoardDefinition;
  onChoose(boardId: string): void;
  disabled?: boolean;
}

/** Board: opens the Select Board window, a card with a picture for each board; the current one is marked. */
export function BoardButton({ boards, board, onChoose, disabled }: Props) {
  const [open, setOpen] = useState(false);
  const current = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    current.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open]);

  return (
    <>
      <button
        type="button"
        className="btn tb-btn"
        onClick={() => setOpen(true)}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        {...(open ? {} : { 'data-tip': `Board: ${board.name}. Click to choose another.` })}
        data-board={board.id}
        data-testid="board-button"
      >
        <DevBoard className="icon" aria-hidden="true" />
        <span>Board</span>
        <ChevronDown className="icon xs" aria-hidden="true" />
      </button>
      {open && (
        <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
          <section className="modal board-picker" role="dialog" aria-modal="true" aria-labelledby="board-picker-title" data-testid="board-menu">
            <header className="picker-head">
              <h2 id="board-picker-title">Select Board</h2>
              <button type="button" className="picker-close" onClick={() => setOpen(false)} aria-label="Close" data-testid="board-close">
                <X className="icon" />
              </button>
            </header>
            <div className="board-grid" role="radiogroup" aria-label="Boards">
              {boards.map((b) => {
                const on = b.id === board.id;
                return (
                  <button
                    key={b.id}
                    ref={on ? current : undefined}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    className={`board-card${on ? ' current' : ''}`}
                    onClick={() => {
                      setOpen(false);
                      if (!on) onChoose(b.id);
                    }}
                    data-testid={`board-${b.id}`}
                  >
                    <span className="board-card-pic">{PICTURES[b.id] ? <img className="board-pic" src={PICTURES[b.id]} alt="" draggable={false} /> : <DevBoard className="icon" aria-hidden="true" />}</span>
                    <b>{b.name}</b>
                    <small>{b.vendor}</small>
                    {on && <Check className="icon sm board-card-tick" aria-label="Current board" />}
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      )}
    </>
  );
}
