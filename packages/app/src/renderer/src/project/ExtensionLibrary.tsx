import { useEffect, useRef } from 'react';
import type { BoardDefinition, ExtensionManifest } from '@tariro-studio/core';
import { BUILT_IN_EXTENSIONS } from '@tariro-studio/extensions';
import { ArrowLeft, Check, Plus, Trash2, type IconType } from '../ui/icons';
import { registry } from '../registry';
import { categoryIcon } from '../ui/categories';
import { COLOURS } from '../blockly/theme';

interface Props {
  board: BoardDefinition;
  /** Extensions the project has turned on. */
  enabled: string[];
  /** Extensions whose blocks the program currently uses (cannot be removed). */
  inUse: string[];
  onChange(extensions: string[]): void;
  onClose(): void;
}

const works = (m: ExtensionManifest, board: BoardDefinition) => m.boards === '*' || m.boards.includes(board.id);

/**
 * A card's picture: the pack's colour, a pattern of its own icon tiled at an angle, and the icon
 * large on a white tile in the middle (original artwork, drawn here).
 */
function Banner({ colour, Icon, seed }: { colour: string; Icon: IconType; seed: number }) {
  const tiles: Array<[number, number, number]> = [];
  for (let row = 0; row < 4; row++) for (let col = 0; col < 7; col++) tiles.push([col * 46 + (row % 2) * 23 - 10, row * 40 - 6, ((row * 7 + col + seed) % 5) * 9 - 18]);
  return (
    <svg className="ext-banner" viewBox="0 0 300 140" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id={`g${seed}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={colour} />
          <stop offset="1" stopColor={colour} stopOpacity="0.72" />
        </linearGradient>
      </defs>
      <rect width="300" height="140" fill={`url(#g${seed})`} />
      {tiles.map(([x, y, r], i) => (
        <g key={i} transform={`translate(${x} ${y}) rotate(${r} 12 12)`} opacity="0.16" color="#fff">
          <Icon width={24} height={24} />
        </g>
      ))}
      <circle cx="150" cy="70" r="44" fill="#fff" opacity="0.18" />
      <rect x="115" y="35" width="70" height="70" rx="18" fill="#fff" />
      <g transform="translate(127 47)" color={colour}>
        <Icon width={46} height={46} />
      </g>
    </svg>
  );
}

/** The extension gallery: a page of cards, one per block pack, to add to the project or remove. */
export function ExtensionLibrary({ board, enabled, inUse, onChange, onClose }: Props) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector<HTMLButtonElement>('.ext-card button:not(:disabled)')?.focus();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  const packs = registry.all().filter((m) => !BUILT_IN_EXTENSIONS.has(m.id));
  const on = new Set(enabled);

  return (
    <div className="ext-page" role="dialog" aria-modal="true" aria-label="Choose an extension" ref={box} data-testid="ext-gallery">
      <header className="ext-head">
        <button type="button" className="ext-back" onClick={onClose} data-testid="ext-close">
          <ArrowLeft className="icon" aria-hidden="true" />
          Back
        </button>
        <h2>Choose an extension</h2>
        <span className="ext-head-note">Blocks for the parts in your kit; saved with the project.</span>
      </header>
      <ul className="ext-gallery">
        {packs.map((m, i) => {
          const active = on.has(m.id) || inUse.includes(m.id);
          const compatible = works(m, board);
          const locked = inUse.includes(m.id);
          // The pack's first toolbox category gives it its icon and colour.
          const category = m.toolbox[0]?.id ?? m.id;
          const Icon = categoryIcon(category);
          const colour = (COLOURS as Record<string, string>)[category] ?? (COLOURS as Record<string, string>)[m.id] ?? '#5a6bc4';
          return (
            <li key={m.id} className={`ext-card${active ? ' active' : ''}${compatible ? '' : ' unavailable'}`} data-testid={`ext-${m.id}`}>
              <button
                type="button"
                className="ext-card-main"
                disabled={!compatible || active}
                onClick={() => onChange([...enabled, m.id])}
                data-testid={`add-${m.id}`}
                aria-label={`Add ${m.name}`}
              >
                <Banner colour={colour} Icon={Icon} seed={i} />
                <span className="ext-card-text">
                  <span className="ext-badge" style={{ background: colour }} aria-hidden="true">
                    <Icon />
                  </span>
                  <span>
                    <b>{m.name}</b>
                    <small>{m.description}</small>
                  </span>
                </span>
                {!active && compatible && (
                  <span className="ext-add" aria-hidden="true">
                    <Plus className="icon sm" />
                    Add
                  </span>
                )}
              </button>
              <div className="ext-card-foot">
                {m.kits?.map((k) => (
                  <span key={k} className="kit-chip">
                    {k} kit
                  </span>
                ))}
                {!compatible && <span className="kit-chip warn">not for {board.name}</span>}
                {active && (
                  <>
                    <span className="ext-added">
                      <Check className="icon sm" aria-hidden="true" />
                      {locked ? 'In use' : 'Added'}
                    </span>
                    {!locked && (
                      <button type="button" className="btn plain small" onClick={() => onChange(enabled.filter((x) => x !== m.id))} data-testid={`remove-${m.id}`}>
                        <Trash2 className="icon sm" />
                        Remove
                      </button>
                    )}
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
