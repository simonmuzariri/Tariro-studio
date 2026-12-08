/**
 * The code agent: Claude helps a learner with the project that is open. It answers, explains, finds
 * problems and proposes changes. A proposal is a whole blocks workspace (Blockly's JSON) or a whole
 * program text, returned to the app, which checks it like any other edit and applies it only when the
 * learner says yes. Nothing the agent proposes runs on the server.
 *
 * Only the project (board, mode, blocks or code, problems) and the question go to Claude: never a
 * name, an age or anything about the class.
 *
 * Claude is reached with the official SDK (`@anthropic-ai/sdk`), installed on the server that hosts
 * Tariro Online, with the key in ANTHROPIC_API_KEY. Without either, the agent says it is not set up.
 */
import { StoreError } from './store.js';

export const AGENT_MODEL = 'claude-opus-5-5';
/** The largest project text sent with a question (characters). */
export const AGENT_MAX_INPUT = 60_000;
export const AGENT_MAX_QUESTION = 2_000;

/** What the app sends. */
export interface AgentRequest {
  question: string;
  board: string;
  mode: 'blocks' | 'code';
  language?: 'arduino' | 'micropython' | undefined;
  /** Blockly's JSON for the workspace (blocks mode). */
  workspace?: unknown;
  /** The program (code mode). */
  code?: string | undefined;
  /** Problems the app found (compile errors, warnings), as text. */
  problems?: string[] | undefined;
  /** The block types this board's toolbox has, so proposals use only those. */
  blockTypes?: string[] | undefined;
  /** Earlier turns in this conversation (text only). */
  history?: Array<{ role: 'user' | 'assistant'; text: string }> | undefined;
}
export type Proposal =
  | { kind: 'blocks'; summary: string; workspace: unknown }
  | { kind: 'code'; summary: string; language: 'arduino' | 'micropython'; code: string };
export interface AgentReply {
  text: string;
  proposals: Proposal[];
  usage: { input?: number; output?: number };
}

/** The part of the SDK client the agent uses (so tests can stand in for Claude). */
export interface ClaudeClient {
  beta: {
    messages: {
      create(body: Record<string, unknown>): Promise<{
        content: Array<{ type: string; text?: string; name?: string; input?: unknown }>;
        stop_reason: string | null;
        usage: { input_tokens?: number; output_tokens?: number };
      }>;
    };
  };
}

/** The SDK's client when it is installed and a key is set; otherwise why not. */
export async function claudeFromEnv(): Promise<ClaudeClient | string> {
  if (!process.env['ANTHROPIC_API_KEY']) return 'The code agent is not set up on this server yet (no Claude key). Ask the person who runs it.';
  try {
    const name = '@anthropic-ai/sdk';
    const mod = (await import(name)) as { default: new () => ClaudeClient };
    return new mod.default();
  } catch {
    return 'The code agent is not set up on this server yet (the Claude SDK is not installed). Ask the person who runs it.';
  }
}

const SYSTEM = `You are the code helper inside Tariro Studio, where learners (some of them children) program robots and Arduino-type boards with blocks, Arduino C++ or MicroPython, and try them in a simulator before uploading.

How to help:
- Answer the learner's question about the project they have open. Keep it short, warm and plain: short sentences, everyday words, no jargon without a one-line explanation.
- Teach rather than just do: say what the problem is and why, then what to change.
- When a change to the project would help, propose it with a tool. propose_blocks gives the whole new blocks workspace (Blockly JSON serialization, the same shape you were given, using only the block types listed). propose_code gives the whole new program. The learner sees your proposal and decides whether to apply it, so describe the change in the summary.
- Propose only when it helps; a question that only wants an explanation gets an explanation.
- Never ask for, guess or mention personal details. If the learner shares any, do not repeat them.
- Stay on the project: programming, electronics, robots, the simulator. For anything unsafe (mains electricity, batteries being damaged, anything that could hurt someone) say to ask a teacher or an adult.`;

const TOOLS = [
  {
    name: 'propose_blocks',
    description:
      "Propose a new blocks workspace for the learner's project. Give the whole workspace as Blockly JSON serialization (an object with a 'blocks' key, like the workspace you were given), using only the block types this board offers. The learner reviews it before it replaces their blocks.",
    strict: true,
    input_schema: {
      type: 'object',
      properties: {
        summary: { type: 'string', description: 'One or two plain sentences saying what changes and why.' },
        workspace_json: { type: 'string', description: 'The whole workspace, as a JSON string of Blockly serialization.' },
      },
      required: ['summary', 'workspace_json'],
      additionalProperties: false,
    },
  },
  {
    name: 'propose_code',
    description: "Propose a new program for the learner's project (code mode). Give the whole program, not a fragment. The learner reviews it before it replaces their code.",
    strict: true,
    input_schema: {
      type: 'object',
      properties: {
        summary: { type: 'string', description: 'One or two plain sentences saying what changes and why.' },
        language: { type: 'string', enum: ['arduino', 'micropython'] },
        code: { type: 'string', description: 'The whole program.' },
      },
      required: ['summary', 'language', 'code'],
      additionalProperties: false,
    },
  },
];

/** The project as Claude reads it (only what helps with the question). */
export function projectText(r: AgentRequest): string {
  const parts = [`Board: ${r.board}`, `Mode: ${r.mode}${r.mode === 'code' ? ` (${r.language ?? 'arduino'})` : ''}`];
  if (r.mode === 'blocks') {
    parts.push(`Blocks workspace (Blockly JSON):\n${JSON.stringify(r.workspace ?? {})}`);
    if (r.blockTypes?.length) parts.push(`Block types this board offers: ${r.blockTypes.slice(0, 600).join(', ')}`);
  } else parts.push(`Program:\n${r.code ?? ''}`);
  if (r.problems?.length) parts.push(`Problems the app found:\n${r.problems.slice(0, 30).join('\n')}`);
  return parts.join('\n\n');
}

/** Check what the app sent (sizes, shapes) before anything goes to Claude. */
export function checkRequest(b: unknown): AgentRequest {
  const r = (b ?? {}) as Partial<AgentRequest>;
  const question = String(r.question ?? '').trim();
  if (!question) throw new StoreError(400, 'Ask a question.');
  if (question.length > AGENT_MAX_QUESTION) throw new StoreError(413, `Ask in ${AGENT_MAX_QUESTION} characters or fewer.`);
  if (r.mode !== 'blocks' && r.mode !== 'code') throw new StoreError(400, 'Say whether the project is blocks or code.');
  const req: AgentRequest = {
    question,
    board: String(r.board ?? '').slice(0, 64),
    mode: r.mode,
    language: r.language === 'micropython' ? 'micropython' : r.language === 'arduino' ? 'arduino' : undefined,
    workspace: r.workspace,
    code: typeof r.code === 'string' ? r.code : undefined,
    problems: Array.isArray(r.problems) ? r.problems.map((p) => String(p).slice(0, 500)) : undefined,
    blockTypes: Array.isArray(r.blockTypes) ? r.blockTypes.map((t) => String(t).slice(0, 64)) : undefined,
    history: Array.isArray(r.history)
      ? r.history
          .filter((h) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.text === 'string')
          .slice(-10)
          .map((h) => ({ role: h.role, text: h.text.slice(0, 4000) }))
      : undefined,
  };
  if (projectText(req).length > AGENT_MAX_INPUT) throw new StoreError(413, 'This project is too big for the code agent. Ask about a smaller part of it.');
  return req;
}

/** Ask Claude. */
export async function askAgent(client: ClaudeClient, req: AgentRequest): Promise<AgentReply> {
  const history = (req.history ?? []).map((h) => ({ role: h.role, content: h.text }));
  // A conversation starts with the learner.
  while (history[0]?.role === 'assistant') history.shift();
  const res = await client.beta.messages.create({
    model: AGENT_MODEL,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'medium' },
    system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }],
    tools: TOOLS,
    tool_choice: { type: 'auto' },
    messages: [...history, { role: 'user', content: `${projectText(req)}\n\nQuestion: ${req.question}` }],
  });
  const usage = { input: res.usage.input_tokens, output: res.usage.output_tokens };
  if (res.stop_reason === 'refusal') return { text: 'I can’t help with that one. Try asking about your project in another way, or ask your teacher.', proposals: [], usage };
  const text: string[] = [];
  const proposals: Proposal[] = [];
  for (const block of res.content) {
    if (block.type === 'text' && block.text) text.push(block.text);
    if (block.type !== 'tool_use') continue;
    const input = (block.input ?? {}) as Record<string, unknown>;
    const summary = String(input['summary'] ?? '').slice(0, 1000);
    if (block.name === 'propose_blocks' && typeof input['workspace_json'] === 'string') {
      try {
        const workspace = JSON.parse(input['workspace_json']) as unknown;
        if (workspace && typeof workspace === 'object') proposals.push({ kind: 'blocks', summary, workspace });
      } catch {
        // A proposal that is not JSON is dropped; the explanation still stands.
      }
    }
    if (block.name === 'propose_code' && typeof input['code'] === 'string' && (input['language'] === 'arduino' || input['language'] === 'micropython'))
      proposals.push({ kind: 'code', summary, language: input['language'], code: input['code'] });
  }
  if (res.stop_reason === 'max_tokens' && !text.length && !proposals.length) return { text: 'That answer ran too long. Ask about a smaller part of the project.', proposals: [], usage };
  return { text: text.join('\n\n').trim() || (proposals.length ? 'Here is a change you could make.' : ''), proposals, usage };
}
