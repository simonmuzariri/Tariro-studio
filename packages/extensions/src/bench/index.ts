/** "Build from blocks" and "Build from code": the circuit a project's program needs, on the bench and wired. */
import type { BoardDefinition, DataModel, Stage, WorkspaceJson } from '@tariro-studio/core';
import { buildBench, type BuiltBench } from './build.js';
import { needsFromCode } from './code.js';
import { needsFromBlocks, type BenchHints } from './needs.js';

export { buildBench, type BuiltBench } from './build.js';
export { needsFromCode } from './code.js';
export { needsFromBlocks, pinNotes, type BenchHints, type Need, type Program } from './needs.js';

export interface BenchSource {
  workspace?: WorkspaceJson | undefined;
  stage?: Stage | undefined;
  dataModels?: readonly DataModel[] | undefined;
  hints?: BenchHints | undefined;
  /** Typed code, when the project is written in code: its circuit is built from this. */
  code?: { text: string; language: 'arduino' | 'micropython' } | undefined;
}

export function buildFromProgram(source: BenchSource, board: BoardDefinition): BuiltBench {
  const blocks = needsFromBlocks(source.workspace, board, source);
  return buildBench(source.code ? needsFromCode(source.code.text, source.code.language, board, blocks) : blocks, board);
}
