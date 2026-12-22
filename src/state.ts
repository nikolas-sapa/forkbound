/**
 * Frontier state files: the serialized, fully resumable search state.
 *
 * A frontier node carries the complete search state: assignment trail,
 * decision levels, pending propagation queue with head index, the
 * two-watched-literal tables, the learned-clause database with per-clause
 * activity, VSIDS activities, saved phases, and counters. A machine that
 * reads this file continues the exact search an interrupted machine would
 * have continued — byte-for-byte.
 *
 * Format: forkbound-frontier/2 (JSON, fixed key order for byte-stable
 * round trips). Version 2 added the learned-clause DB and VSIDS state that
 * version 1 (DPLL engine) did not have.
 *
 * The RESTART arm deliberately drops the learned-clause DB (rederiveState):
 * learned clauses are derivable in principle but re-deriving them means
 * re-doing the search that discovered them. Dropping them is the mechanism
 * under test — see DESIGN.md.
 */
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { Cnf } from './cnf.ts';
import { type SearchState, newSearch, propagate, resolveConflict } from './solver.ts';

export const FRONTIER_FORMAT = 'forkbound-frontier/2';

export interface FrontierNode {
  format: typeof FRONTIER_FORMAT;
  nodeId: string;
  instanceSha256: string;
  seed: number;
  /** decisions from root to this node (the branch prefix) */
  prefix: number[];
  /** depth = prefix.length */
  depth: number;
  /** full resumable search state */
  state: SerializedState;
  createdAt: number; // deliberately not wall-clock: byte-stable serialization
}

interface SerializedState {
  assign: number[];
  level: number[];
  trail: number[];
  trailLim: number[];
  clauses: number[][]; // state-owned clause bodies (learned clauses included, in id order)
  numOriginal: number;
  watches: number[][];
  clauseDeleted: boolean[];
  queue: number[];
  qhead: number;
  decisions: number[];
  activities: number[];
  learnedActs: number[];
  phase: number[];
  reason: (number | null)[];
  conflicts: number;
  stats: SearchState['stats'];
  status: SearchState['status'];
  model: number[] | null;
}

export function serializeState(st: SearchState, nodeId: string, instanceSha256: string, seed: number): string {
  const node: FrontierNode = {
    format: FRONTIER_FORMAT,
    nodeId,
    instanceSha256,
    seed,
    prefix: [...st.decisions],
    depth: st.decisions.length,
    state: {
      assign: [...st.assign],
      level: [...st.level],
      trail: [...st.trail],
      trailLim: [...st.trailLim],
      clauses: st.cnf.clauses.map((c) => [...c]),
      numOriginal: st.numOriginal,
      watches: st.watches.map((w) => [...w]),
      clauseDeleted: [...st.clauseDeleted],
      queue: [...st.queue],
      qhead: st.qhead,
      decisions: [...st.decisions],
      activities: [...st.activities],
      learnedActs: [...st.learnedActs],
      phase: [...st.phase],
      reason: [...st.reason],
      conflicts: st.conflicts,
      stats: { ...st.stats },
      status: st.status,
      model: st.model ? [...st.model] : null,
    },
    createdAt: 0,
  };
  return JSON.stringify(node);
}

export function deserializeState(json: string, cnf: Cnf): SearchState {
  const node = JSON.parse(json) as FrontierNode;
  if (node.format !== FRONTIER_FORMAT) {
    throw new Error(`bad frontier format: ${node.format}`);
  }
  const s = node.state;
  return {
    cnf: { n: cnf.n, clauses: s.clauses.map((c) => [...c]) },
    assign: [...s.assign],
    level: [...s.level],
    trail: [...s.trail],
    trailLim: [...s.trailLim],
    watches: s.watches.map((w) => [...w]),
    clauseDeleted: [...s.clauseDeleted],
    queue: [...s.queue],
    qhead: s.qhead,
    decisions: [...s.decisions],
    activities: [...s.activities],
    learnedActs: [...s.learnedActs],
    phase: [...s.phase],
    reason: [...s.reason],
    conflicts: s.conflicts,
    numOriginal: s.numOriginal,
    stats: { ...s.stats },
    status: s.status,
    model: s.model ? [...s.model] : null,
  };
}

/** SHA-256 hex of a frontier file's content — determinism receipts. */
export function frontierSha256(json: string): string {
  return createHash('sha256').update(json).digest('hex');
}

export function writeFrontierNode(dir: string, node: FrontierNode, json: string): string {
  mkdirSync(dir, { recursive: true });
  const finalPath = join(dir, `${node.nodeId}.frontier.json`);
  const tmpPath = join(dir, `.${node.nodeId}.tmp`);
  writeFileSync(tmpPath, json);
  renameSync(tmpPath, finalPath);
  return finalPath;
}

export function readFrontierNode(path: string): FrontierNode {
  return JSON.parse(readFileSync(path, 'utf8')) as FrontierNode;
}

export function frontierNodeExists(dir: string, nodeId: string): boolean {
  return existsSync(join(dir, `${nodeId}.frontier.json`));
}

/**
 * Re-derive a search state from scratch, the way a fresh sandbox must:
 * start from a virgin state and force the decision prefix. The learned-clause
 * database is deliberately NOT carried — that is the mechanism under test.
 *
 * BEST-EFFORT BY NECESSITY (measured live, 2026-12-22): a CDCL decision path
 * is only consistent together with the learned-clause assertions made along
 * it. Strip the learned context and the same prefix can hit a DIFFERENT,
 * earlier conflict under original-clauses-only propagation. When that
 * happens, the re-derivation resolves the conflict exactly as the search
 * would (analyze/learn/backjump), DISCARDS the unreachable remainder of the
 * prefix, and returns the state mid-search — a fresh sandbox re-running from
 * the prefix would do the same. Returns { state, prefixApplied }.
 */
export function rederiveState(cnf: Cnf, seed: number, prefix: number[], maxSteps: number): { state: SearchState; prefixApplied: number } {
  const st = newSearch(cnf, seed);
  for (let k = 0; k < prefix.length; k++) {
    const lit = prefix[k];
    if (st.assign[Math.abs(lit) - 1] !== 0) {
      // the weak propagation already assigned this var (agreeing with the
      // decision or contradicting it) — skip forcing, the decision is moot
      if ((lit > 0 ? 1 : -1) === st.assign[Math.abs(lit) - 1]) continue;
      break; // contradicted: the rest of the prefix is unreachable
    }
    st.trailLim.push(st.trail.length);
    st.decisions.push(lit);
    st.assign[Math.abs(lit) - 1] = lit > 0 ? 1 : -1;
    st.level[Math.abs(lit) - 1] = st.trailLim.length;
    st.trail.push(lit);
    st.queue.push(lit);
    const c = propagate(st, st.trailLim.length);
    if (c >= 0) {
      // the prefix is inconsistent without the learned context: resolve the
      // conflict the way the search would and stop forcing
      resolveConflict(st, c);
      return { state: st, prefixApplied: k + 1 };
    }
  }
  return { state: st, prefixApplied: prefix.length };
}
