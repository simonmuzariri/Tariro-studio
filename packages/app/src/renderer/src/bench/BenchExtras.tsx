import { useState } from 'react';
import { shoppingList, type BenchNote, type BoardDefinition, type CircuitLayout } from '@tariro-studio/core';
import { online } from '../online/api';
import { Schematic } from '../sim/Schematic';
import type { Simulation } from '../sim/useSimulation';
import { Droplet, ShoppingCart, StickyNote, Sun, Trash2, X } from '../ui/icons';

/** The room the bench is in: light and the soil's wetness, read by every light and soil sensor. */
export function RoomPanel({ room, onChange, onClose }: { room: { light: number; soil: number } | undefined; onChange(room: { light: number; soil: number } | undefined): void; onClose(): void }) {
  const r = room ?? { light: 1, soil: 0.3 };
  const pct = (v: number) => `${Math.round(v * 100)} %`;
  return (
    <section className="bench-float bench-room" aria-label="Room" data-testid="bench-room">
      <header>
        <b>Room</b>
        <button type="button" className="btn ghost icon-only small" onClick={onClose} aria-label="Close">
          <X className="icon sm" />
        </button>
      </header>
      <p className="bench-muted">Every light sensor and soil sensor on the bench reads these. The lamps dim with the light.</p>
      <label className="bench-field">
        <span>
          <Sun className="icon sm" aria-hidden="true" /> Light <span className="bench-value">{pct(r.light)}</span>
        </span>
        <input type="range" min={0} max={1} step={0.01} value={r.light} onChange={(e) => onChange({ ...r, light: Number(e.target.value) })} data-testid="bench-room-light" />
        <small>Dark room · daylight</small>
      </label>
      <label className="bench-field">
        <span>
          <Droplet className="icon sm" aria-hidden="true" /> Soil <span className="bench-value">{pct(r.soil)}</span>
        </span>
        <input type="range" min={0} max={1} step={0.01} value={r.soil} onChange={(e) => onChange({ ...r, soil: Number(e.target.value) })} data-testid="bench-room-soil" />
        <small>Dry · soaked</small>
      </label>
      {room && (
        <button type="button" className="btn small ghost" onClick={() => onChange(undefined)} data-testid="bench-room-reset">
          Back to each sensor’s own slider
        </button>
      )}
    </section>
  );
}

/** Notes pinned to the bench: the one being written, and the ones there are. */
export function NotesPanel({
  notes,
  pending,
  onAdd,
  onRemove,
  onClose,
}: {
  notes: BenchNote[];
  pending: { x: number; y: number; z: number } | null;
  onAdd(text: string): void;
  onRemove(id: string): void;
  onClose(): void;
}) {
  const [text, setText] = useState('');
  return (
    <section className="bench-float bench-notes" aria-label="Notes" data-testid="bench-notes">
      <header>
        <b>
          <StickyNote className="icon sm" aria-hidden="true" /> Notes
        </b>
        <button type="button" className="btn ghost icon-only small" onClick={onClose} aria-label="Close">
          <X className="icon sm" />
        </button>
      </header>
      {pending ? (
        <form
          className="bench-note-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!text.trim()) return;
            onAdd(text.trim());
            setText('');
          }}
        >
          <input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="Connect GND here" maxLength={200} aria-label="Note text" data-testid="bench-note-text" />
          <button type="submit" className="btn small primary" data-testid="bench-note-add">
            Pin it
          </button>
        </form>
      ) : (
        <p className="bench-muted">Click the bench where the note goes.</p>
      )}
      {notes.length > 0 && (
        <ul className="bench-note-list">
          {notes.map((n) => (
            <li key={n.id} data-testid="bench-note">
              <span>{n.text}</span>
              <button type="button" className="btn ghost icon-only small" onClick={() => onRemove(n.id)} aria-label={`Remove the note ${n.text}`} data-testid="bench-note-remove">
                <Trash2 className="icon sm" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The bench's circuit as a schematic, beside the 3D view (the Simulator tab's diagram). */
export function SchematicPanel({ sim, board, onClose }: { sim: Simulation; board: BoardDefinition; onClose(): void }) {
  return (
    <section className="bench-float bench-schematic" aria-label="Schematic" data-testid="bench-schematic">
      <header>
        <b>Schematic</b>
        <button type="button" className="btn ghost icon-only small" onClick={onClose} aria-label="Close the schematic">
          <X className="icon sm" />
        </button>
      </header>
      <div className="bench-schematic-body">
        {sim.sim.circuit.parts.length ? <Schematic parts={sim.sim.circuit.parts} state={sim.state.parts} board={board} onInput={(id, v) => sim.sim.setInput(id, v)} /> : <p className="bench-muted">Put parts on the breadboard and wire them: the diagram draws itself.</p>}
      </div>
    </section>
  );
}

/** "Build it for real": the parts on the bench, and the Tariro kits that have them. */
export function ShoppingDialog({ layout, board, onClose }: { layout: CircuitLayout; board: BoardDefinition; onClose(): void }) {
  const list = shoppingList(layout, board.id, board.name);
  const { mode, server } = online.get();
  const shop = mode === 'app' && server ? server : mode === 'here' ? location.origin : '';
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="modal bench-shop" role="dialog" aria-label="Build it for real" data-testid="bench-shop">
        <header>
          <h2>
            <ShoppingCart className="icon" aria-hidden="true" /> Build it for real
          </h2>
          <button type="button" className="btn ghost icon-only" onClick={onClose} aria-label="Close">
            <X className="icon" />
          </button>
        </header>
        {!list.items.length ? (
          <p className="bench-muted">The bench is empty. Put a board and parts on it first.</p>
        ) : (
          <>
            <h3>On your bench</h3>
            <table className="bench-shop-table">
              <tbody>
                {list.items.map((i) => (
                  <tr key={i.name} data-testid="bench-shop-item">
                    <td className="num">{i.count}×</td>
                    <td>{i.name}</td>
                    <td className="bench-muted">{i.inKits.length ? `in the ${i.inKits.join(', ')}` : 'bought on its own'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {list.kits.length > 0 && (
              <>
                <h3>The Tariro kits that have them</h3>
                <ul className="bench-shop-kits">
                  {list.kits.map((k) => (
                    <li key={k.id} data-testid="bench-shop-kit">
                      <b>{k.name}</b>
                      <small>{k.covers.join(', ')}</small>
                      {shop && (
                        <a className="btn small" href={`${shop}/shop/${k.id}`} target="_blank" rel="noopener" data-testid="bench-shop-link">
                          See it in the shop
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {list.notInKits.length > 0 && <p className="bench-muted">Not in a Tariro kit yet: {list.notInKits.join(', ')}. Electronics shops sell them.</p>}
            {!shop && <p className="bench-muted">The kits are in the Tariro shop on the Tariro Studio website.</p>}
          </>
        )}
      </section>
    </div>
  );
}

/** Parts that burnt out (Safety mode off): what happened, and new ones in. */
export function BurntBanner({ sim, inline }: { sim: Simulation; inline?: boolean }) {
  const burnt = Object.entries(sim.state.parts).filter(([, s]) => s.burnt);
  if (!burnt.length) return null;
  const why = burnt.map(([, s]) => s.problem).filter(Boolean);
  return (
    <div className={`bench-burnt${inline ? ' inline' : ''}`} role="alert" data-testid="bench-burnt">
      <span>{why[0] ?? 'A part burnt out.'}</span>
      <button type="button" className="btn small" onClick={() => sim.sim.replaceBurnt()} data-testid="bench-replace-burnt">
        Replace burnt part{burnt.length > 1 ? 's' : ''}
      </button>
    </div>
  );
}
