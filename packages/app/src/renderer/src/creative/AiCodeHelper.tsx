import { useState } from 'react';
import { Brain, Plus, X } from '../ui/icons';

/** What the sprite does when the AI sees a class. */
type Action = { kind: 'none' } | { kind: 'move'; group: string } | { kind: 'say'; text: string } | { kind: 'steps'; steps: number } | { kind: 'costume'; costume: string };

interface Props {
  /** The trained model's classes (empty: no trained model yet). */
  classes: string[];
  /** The selected sprite's movements (costume groups: wave, walk…) and costumes. */
  groups: string[];
  costumes: Array<{ id: string; name: string }>;
  spriteName: string;
  onInsert(script: Record<string, unknown>): void;
  onTrain(): void;
  onClose(): void;
}

type B = Record<string, unknown>;
const num = (v: number) => ({ shadow: { type: 'math_number', fields: { NUM: v } } });
const txt = (v: string) => ({ shadow: { type: 'text', fields: { TEXT: v } } });
function seq(...bs: B[]): B | undefined {
  for (let i = bs.length - 2; i >= 0; i--) bs[i]!['next'] = { block: bs[i + 1] };
  return bs[0];
}
function actionBlock(a: Action): B | undefined {
  switch (a.kind) {
    case 'move':
      return { type: 'cs_next_in_group', fields: { GROUP: a.group } };
    case 'say':
      return { type: 'cs_say', inputs: { TEXT: txt(a.text) } };
    case 'steps':
      return { type: 'cs_move', inputs: { STEPS: num(a.steps) } };
    case 'costume':
      return { type: 'cs_costume', fields: { COSTUME: a.costume } };
    default:
      return undefined;
  }
}

/**
 * The script for "when the AI sees …, do …": green flag, the camera picture on, then for ever
 * one branch per class and one for when it sees none of them (or is not sure).
 */
export function aiScript(rules: Array<{ cls: string; action: Action }>, otherwise: Action, video: 'ON' | 'FLIPPED' | 'OFF'): B {
  const used = rules.filter((r) => r.action.kind !== 'none');
  const inner: B[] = [];
  if (used.length) {
    const inputs: B = {};
    used.forEach((r, i) => {
      inputs[`IF${i}`] = { block: { type: 'ai_is', fields: { CLASS: r.cls } } };
      const act = actionBlock(r.action);
      if (act) inputs[`DO${i}`] = { block: act };
    });
    const other = actionBlock(otherwise);
    if (other) inputs['ELSE'] = { block: other };
    inner.push({ type: 'controls_if', extraState: { elseIfCount: used.length - 1, hasElse: !!other }, inputs });
  } else {
    const other = actionBlock(otherwise);
    if (other) inner.push(other);
  }
  // A short wait: the AI names a picture about eight times a second.
  inner.push({ type: 'cs_wait', inputs: { SECS: num(0.1) } });
  return {
    type: 'cs_when_flag',
    next: { block: seq({ type: 'ai_video', fields: { MODE: video } }, { type: 'cs_forever', inputs: { DO: { block: seq(...inner) } } })! },
  };
}

/**
 * "Use your AI model": pick what the sprite does for each thing the trained model recognises, and
 * the script is written into the sprite's code (it can be changed like any other blocks).
 */
export default function AiCodeHelper({ classes, groups, costumes, spriteName, onInsert, onTrain, onClose }: Props) {
  const firstMove = (i: number): Action => (groups.length ? { kind: 'move', group: groups[i % groups.length]! } : { kind: 'say', text: '' });
  const [rules, setRules] = useState(() => classes.map((cls, i) => ({ cls, action: i < classes.length - 1 || classes.length === 1 ? firstMove(i) : ({ kind: 'none' } as Action) })));
  const [otherwise, setOtherwise] = useState<Action>(groups.includes('idle') ? { kind: 'move', group: 'idle' } : { kind: 'none' });
  const [video, setVideo] = useState<'ON' | 'FLIPPED' | 'OFF'>('ON');

  const picker = (a: Action, set: (a: Action) => void, testId: string, cls?: string) => {
    const value = a.kind === 'move' ? `move:${a.group}` : a.kind === 'costume' ? `costume:${a.costume}` : a.kind;
    return (
      <span className="ai-helper-action">
        <select
          value={value}
          onChange={(e) => {
            const v = e.target.value;
            if (v.startsWith('move:')) set({ kind: 'move', group: v.slice(5) });
            else if (v.startsWith('costume:')) set({ kind: 'costume', costume: v.slice(8) });
            else if (v === 'say') set({ kind: 'say', text: cls ? `I see a ${cls}` : 'Hmm…' });
            else if (v === 'steps') set({ kind: 'steps', steps: 10 });
            else set({ kind: 'none' });
          }}
          aria-label="What the sprite does"
          data-testid={testId}
        >
          <option value="none">nothing</option>
          {groups.length > 0 && (
            <optgroup label="Movement">
              {groups.map((g) => (
                <option key={g} value={`move:${g}`}>
                  {g}
                </option>
              ))}
            </optgroup>
          )}
          <option value="say">say something</option>
          <option value="steps">move 10 steps</option>
          {costumes.length > 0 && (
            <optgroup label="Switch costume">
              {costumes.map((c) => (
                <option key={c.id} value={`costume:${c.id}`}>
                  {c.name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
        {a.kind === 'say' && <input value={a.text} maxLength={60} onChange={(e) => set({ kind: 'say', text: e.target.value })} aria-label="Words to say" />}
      </span>
    );
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="modal ai-helper" role="dialog" aria-label="Use your AI model" data-testid="ai-helper">
        <header className="ai-helper-head">
          <h2>
            <Brain className="icon" aria-hidden="true" />
            Use your AI model
          </h2>
          <button type="button" className="btn ghost icon-only small" onClick={onClose} aria-label="Close" data-testid="ai-helper-close">
            <X className="icon sm" />
          </button>
        </header>
        {classes.length < 2 ? (
          <div className="ai-helper-body">
            <p>Train a model first: show the camera a few examples of each thing (two or more), then come back here to choose what {spriteName} does when it sees each one.</p>
            <button type="button" className="btn primary small" onClick={onTrain} data-testid="ai-helper-train">
              Train a model
            </button>
          </div>
        ) : (
          <div className="ai-helper-body">
            <p className="ai-note">When the green flag is clicked, the camera turns on and {spriteName} keeps checking what the AI sees.</p>
            <table className="ai-helper-rules">
              <tbody>
                {rules.map((r, i) => (
                  <tr key={r.cls}>
                    <th>
                      When it sees <b>{r.cls}</b>
                    </th>
                    <td>{picker(r.action, (a) => setRules(rules.map((x, j) => (j === i ? { ...x, action: a } : x))), `ai-helper-do-${i}`, r.cls)}</td>
                  </tr>
                ))}
                <tr>
                  <th>Otherwise</th>
                  <td>{picker(otherwise, setOtherwise, 'ai-helper-otherwise')}</td>
                </tr>
              </tbody>
            </table>
            <label className="ai-helper-video">
              Camera picture on the stage
              <select value={video} onChange={(e) => setVideo(e.target.value as typeof video)} data-testid="ai-helper-video">
                <option value="ON">on (like a mirror)</option>
                <option value="FLIPPED">on, not mirrored</option>
                <option value="OFF">off (the AI still watches)</option>
              </select>
            </label>
            <div className="ai-helper-actions">
              <button type="button" className="btn ghost small" onClick={onTrain}>
                Retrain the model
              </button>
              <button type="button" className="btn primary small" onClick={() => onInsert(aiScript(rules, otherwise, video))} data-testid="ai-helper-insert">
                <Plus className="icon sm" aria-hidden="true" />
                Add the script to {spriteName}
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
