/**
 * The workbench's parts, laid out like a parts organiser: a section per kind of part (Basics,
 * Sensors, Motion…), each a grid of tiles with the part's picture and name. Parts that come in
 * colours (the 12 mm buttons, 5 mm LEDs) are one tile with a swatch per colour. A search filters
 * every section; a section's heading folds it away.
 */
import { useState } from 'react';
import { ChevronDown, type IconType } from '../ui/icons';

export interface PartVariant {
  key: string;
  /** What the swatch says (its colour's name). */
  label: string;
  /** The swatch's colour. */
  colour: string;
  testId: string;
  onAdd(): void;
}

export interface PartTile {
  key: string;
  name: string;
  group: string;
  /** Extra words the search matches (the part's keywords). */
  keywords?: string[];
  pic?: string | undefined;
  Icon?: IconType | undefined;
  tip: string;
  testId: string;
  disabled: boolean;
  /** Fitted (the arm's parts): shown pressed. */
  active?: boolean;
  /** A small mark in the corner: a step number, a tick. */
  badge?: string | undefined;
  onAdd(): void;
  variants?: PartVariant[];
}

/** Every word of the search in the tile's name, section or keywords (or one of its colours). */
export function tileMatches(t: PartTile, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = `${t.name} ${t.group} ${(t.keywords ?? []).join(' ')} ${(t.variants ?? []).map((v) => v.label).join(' ')}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

export function PartsDrawer({ tiles, groups, query, disabledAll }: { tiles: PartTile[]; groups: string[]; query: string; disabledAll: boolean }) {
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  const searching = query.trim() !== '';
  const shown = tiles.filter((t) => tileMatches(t, query));
  if (searching && !shown.length) return <p className="bench-search-none">No part called “{query.trim()}”.</p>;
  return (
    <>
      {groups.map((group) => {
        const list = shown.filter((t) => t.group === group);
        if (!list.length) return null;
        // While searching every section with a match is open.
        const open = searching || !folded.has(group);
        return (
          <section key={group} className="bench-drawer" aria-label={group}>
            <button
              type="button"
              className="bench-drawer-head"
              aria-expanded={open}
              onClick={() =>
                setFolded((f) => {
                  const next = new Set(f);
                  if (next.has(group)) next.delete(group);
                  else next.add(group);
                  return next;
                })
              }
              disabled={searching}
            >
              <ChevronDown className="icon bench-drawer-chev" aria-hidden="true" />
              <span>{group}</span>
              <span className="bench-drawer-count">{list.reduce((n, t) => n + Math.max(t.variants?.length ?? 1, 1), 0)}</span>
            </button>
            {open && (
              <div className="bench-tiles">
                {list.map((t) => (
                  <Tile key={t.key} tile={t} disabledAll={disabledAll} />
                ))}
              </div>
            )}
          </section>
        );
      })}
    </>
  );
}

function Tile({ tile: t, disabledAll }: { tile: PartTile; disabledAll: boolean }) {
  const [chosen, setChosen] = useState(0);
  const variant = t.variants?.[chosen];
  const Icon = t.Icon;
  const disabled = disabledAll || t.disabled;
  return (
    <div className={`bench-tile${t.active ? ' active' : ''}`}>
      <button
        type="button"
        className="bench-tile-add"
        onClick={() => (variant ? variant.onAdd() : t.onAdd())}
        disabled={disabled}
        aria-pressed={t.active === undefined ? undefined : t.active}
        data-tip={variant ? `${t.tip} (${variant.label.toLowerCase()})` : t.tip}
        data-testid={variant ? `bench-add-family-${t.key}` : t.testId}
      >
        <span className="bench-tile-pic">
          {t.pic ? <img src={t.pic} alt="" loading="lazy" draggable={false} /> : Icon ? <Icon className="icon" aria-hidden="true" /> : null}
          {t.badge && <span className="bench-tile-badge">{t.badge}</span>}
        </span>
        <span className="bench-tile-name">{t.name}</span>
      </button>
      {t.variants && (
        <div className="bench-swatches-row" role="radiogroup" aria-label={`${t.name} colour`}>
          {t.variants.map((v, i) => (
            <button
              key={v.key}
              type="button"
              role="radio"
              aria-checked={i === chosen}
              aria-label={v.label}
              data-tip={`${v.label}: put it on the bench`}
              className={`bench-swatch${i === chosen ? ' on' : ''}`}
              style={{ background: v.colour }}
              disabled={disabled}
              data-testid={v.testId}
              onClick={() => {
                setChosen(i);
                v.onAdd();
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
