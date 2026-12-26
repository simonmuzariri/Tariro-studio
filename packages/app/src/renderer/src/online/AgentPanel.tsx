import { useEffect, useRef, useState, type FormEvent } from 'react';
import * as Blockly from 'blockly';
import type { BoardDefinition, Project } from '@tariro-studio/core';
import { registry } from '../registry';
import { Agent, Check, SendHorizontal, X } from '../ui/icons';
import { api, OnlineError } from './api';

interface Proposal {
  kind: 'blocks' | 'code';
  summary: string;
  workspace?: unknown;
  language?: 'arduino' | 'micropython';
  code?: string;
}
interface Turn {
  role: 'user' | 'assistant';
  text: string;
  proposals?: Proposal[];
  applied?: number[];
}

/** Every block type a workspace uses (blocks inside blocks, inputs and next blocks included). */
export function blockTypes(ws: unknown): string[] {
  const out = new Set<string>();
  const walk = (v: unknown) => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== 'object') return;
    const o = v as Record<string, unknown>;
    if (typeof o['type'] === 'string') out.add(o['type']);
    // Field values are not blocks.
    for (const [k, x] of Object.entries(o)) if (k !== 'type' && k !== 'fields' && k !== 'extraState') walk(x);
  };
  walk((ws as { blocks?: unknown })?.blocks ?? ws);
  return [...out];
}

/**
 * The code agent, beside the editor: ask about the open project; a proposed change is shown with a
 * summary and applied only when the learner presses Apply (and only if it is a change this project
 * can take: blocks this app knows, code in the project's language). Applying is like any edit: Undo
 * in the File menu's history, or close without saving.
 */
export function AgentPanel({ project, board, code, problems, onApply, onClose }: { project: Project; board: BoardDefinition; code: string; problems: string[]; onApply: (p: Project) => void; onClose: () => void }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ allowed: boolean; why?: string; left: number; setUp: boolean } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void api<{ allowed: boolean; why?: string; left: number; setUp: boolean }>('GET', '/api/agent').then(setStatus, (e: Error) => setNote(e.message));
  }, []);
  useEffect(() => {
    void end.current?.scrollIntoView({ block: 'end' });
  }, [turns, busy]);
  const codeMode = project.mode === 'code';
  const known = () => {
    const types = JSON.stringify(registry.toolboxFor(board, project.extensions, 'advanced')).match(/"type":"([A-Za-z0-9_]+)"/g) ?? [];
    return [...new Set(types.map((t) => t.slice(8, -1)))].filter((t) => Blockly.Blocks[t]);
  };
  const ask = async (e: FormEvent) => {
    e.preventDefault();
    const q = question.trim();
    if (!q || busy) return;
    setBusy(true);
    setNote(null);
    const history = turns.slice(-8).map((t) => ({ role: t.role, text: t.text }));
    setTurns((t) => [...t, { role: 'user', text: q }]);
    setQuestion('');
    try {
      const r = await api<{ text: string; proposals: Proposal[]; left: number }>('POST', '/api/agent', {
        question: q,
        board: project.board,
        mode: codeMode ? 'code' : 'blocks',
        ...(codeMode ? { language: project.language ?? 'arduino', code: project.code ?? code } : { workspace: project.workspace ?? {}, blockTypes: known() }),
        problems,
        history,
      });
      setTurns((t) => [...t, { role: 'assistant', text: r.text, proposals: r.proposals }]);
      setStatus((s) => s && { ...s, left: r.left, allowed: r.left > 0 });
    } catch (err) {
      setNote(err instanceof OnlineError ? err.message : 'The code agent could not answer.');
      setTurns((t) => t.slice(0, -1));
      setQuestion(q);
    } finally {
      setBusy(false);
    }
  };
  /** Check a proposal against this project, then apply it. */
  const apply = (turn: number, i: number, p: Proposal) => {
    if (p.kind === 'blocks') {
      if (codeMode) return setNote('This project is code now, so blocks cannot be applied. Ask again for code.');
      const unknown = blockTypes(p.workspace).filter((t) => !Blockly.Blocks[t]);
      if (unknown.length) return setNote(`This change uses blocks this board does not have (${unknown.slice(0, 3).join(', ')}). Ask again, or make the change yourself.`);
      // Load it into a hidden workspace first: anything Blockly refuses is refused here, not in the editor.
      const probe = new Blockly.Workspace();
      try {
        Blockly.serialization.workspaces.load(p.workspace as Record<string, unknown>, probe);
      } catch {
        return setNote('That change could not be read as blocks. Ask again.');
      } finally {
        probe.dispose();
      }
      onApply({ ...project, workspace: p.workspace as Record<string, unknown> });
    } else {
      if (!codeMode) return setNote('This project is blocks. Use “Edit as code” first to apply code, or ask for blocks.');
      if ((project.language ?? 'arduino') !== p.language) return setNote(`That code is ${p.language === 'micropython' ? 'MicroPython' : 'Arduino C++'}, but this project is not. Ask again.`);
      onApply({ ...project, code: p.code ?? '' });
    }
    setTurns((t) => t.map((x, j) => (j === turn ? { ...x, applied: [...(x.applied ?? []), i] } : x)));
    setNote('Applied. It is unsaved until you save; close without saving to undo it.');
  };
  return (
    <aside className="agent-panel" aria-label="Code agent" data-testid="agent-panel">
      <header>
        <Agent className="icon" aria-hidden="true" />
        <b>Code agent</b>
        {status?.setUp && status.allowed && <small data-testid="agent-left">{status.left} questions left today</small>}
        <span className="ol-spacer" />
        <button type="button" className="btn small ghost icon-only" onClick={onClose} aria-label="Close the code agent" data-testid="agent-close">
          <X className="icon sm" />
        </button>
      </header>
      <div className="agent-turns">
        {!turns.length && (
          <p className="ol-lead">
            Ask about this project: why it does not work, what a block does, how to add something. Changes are only suggested: you choose whether to apply them. Your teacher can see what you ask.
          </p>
        )}
        {turns.map((t, ti) => (
          <div key={ti} className={`agent-turn ${t.role}`} data-testid={`agent-${t.role}`}>
            <p>{t.text}</p>
            {t.proposals?.map((p, i) => (
              <div key={i} className="agent-proposal" data-testid="agent-proposal">
                <b>Suggested change</b>
                <p>{p.summary}</p>
                {p.kind === 'code' && <pre>{p.code}</pre>}
                {p.kind === 'blocks' && <small>{blockTypes(p.workspace).length === 1 ? '1 kind of block' : `${blockTypes(p.workspace).length} kinds of block`}</small>}
                <button type="button" className="btn small primary" disabled={t.applied?.includes(i)} onClick={() => apply(ti, i, p)} data-testid="agent-apply">
                  {t.applied?.includes(i) ? (
                    <>
                      <Check className="icon sm" aria-hidden="true" /> Applied
                    </>
                  ) : (
                    'Apply to my project'
                  )}
                </button>
              </div>
            ))}
          </div>
        ))}
        {busy && <p className="agent-turn assistant thinking">Thinking…</p>}
        <div ref={end} />
      </div>
      {note && (
        <p className="pc-note" role="status" data-testid="agent-note">
          {note}
        </p>
      )}
      {status && (!status.setUp || !status.allowed) ? (
        <p className="pc-note bad" data-testid="agent-off">
          {status.why ?? 'The code agent is not available.'}
        </p>
      ) : (
        <form className="agent-ask" onSubmit={(e) => void ask(e)}>
          <textarea
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), void ask(e))}
            placeholder="Ask about your project"
            rows={2}
            maxLength={2000}
            data-testid="agent-question"
          />
          <button type="submit" className="btn primary icon-only" disabled={busy || !question.trim()} aria-label="Ask" data-testid="agent-ask">
            <SendHorizontal className="icon sm" />
          </button>
        </form>
      )}
    </aside>
  );
}
