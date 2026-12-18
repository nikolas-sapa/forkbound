/**
 * Frontier state files: the serialized, fully resumable search state.
 *
 * A frontier node is NOT an assignment prefix. It is the complete search
 * state at a decision frontier: trail, levels, pending propagation queue with
 * head index, two-watched-literal tables, per-clause state (including the
 * clause literal order the watch scheme mutates), branching order, PRNG state
 * and counters. A machine that reads this file continues the exact search an
 * interrupted machine would have continued — byte-for-byte.
 *
 * Format: forkbound-frontier/1 (JSON, fixed key order for byte-stable
 * round trips). The branch prefix (`decisions`) is carried redundantly so an
 * ARM-RESTART universe can re-derive the state from scratch and we can
 * measure the re-derivation cost against the fork's free carry.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Cnf } from './cnf.ts';
import { type SearchState, type Status, newSearch, cloneState, propagate } from './solver.ts';

export const FRONTIER_FORMAT = 'forkbound-frontier/1';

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
  createdAt: number;
}

interface SerializedState {
  assign: number[];
  level: number[];
  trail: number[];
  trailLim: number[];
  clauses: number[][]; // state-owned clause bodies (watch-order mutated)
  watches: number[][];
  clauseState: number[];
  queue: number[];
  qhead: number;
  decisions: number[];
  flipped: boolean[];
  order: number[];
  stats: SearchState['stats'];
  status: Status;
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
      watches: st.watches.map((w) => [...w]),
      clauseState: [...st.clauseState],
      queue: [...st.queue],
      qhead: st.qhead,
      decisions: [...st.decisions],
      flipped: [...st.flipped],
      order: [...st.order],
      stats: { ...st.stats },
      status: st.status,
      model: st.model ? [...st.model] : null,
    },
    createdAt: 0, // deliberately not wall-clock: byte-stable serialization
  };
  return JSON.stringify(node);
}

export function deserializeState(json: string, cnf: Cnf): SearchState {
  const node = JSON.parse(json) as FrontierNode;
  if (node.format !== FRONTIER_FORMAT) {
    throw new Error(`bad frontier format: ${node.format}`);
  }
  const s = node.state;
  // Reconstruct the state with its OWN clause order (not the pristine CNF).
  const owned: Cnf = { n: cnf.n, clauses: s.clauses.map((c) => [...c]) };
  return {
    cnf: owned,
    assign: [...s.assign],
    level: [...s.level],
    trail: [...s.trail],
    trailLim: [...s.trailLim],
    watches: s.watches.map((w) => [...w]),
    clauseState: [...s.clauseState],
    queue: [...s.queue],
    qhead: s.qhead,
    decisions: [...s.decisions],
    flipped: [...s.flipped],
    order: [...s.order],
    stats: { ...s.stats },
    status: s.status,
    model: s.model ? [...s.model] : null,
  };
}

/** SHA-256 of a frontier file — used for the determinism receipt. */
export function frontierSha256(json: string): string {
  return createHash('sha256').update(json).digest('hex');
}

/**
 * Write a frontier node atomically: tmp file + rename, so a machine dying
 * mid-write never leaves a partial state file behind. This is what makes
 * "sandbox stops at any moment" safe: the newest complete state on disk is
 * always loadable.
 */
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
 * start from a virgin state and force the decision prefix, propagating each
 * decision from an empty queue and rebuilding watch tables by scanning all
 * clauses. Returns the derived state — it should be search-equivalent to the
 * checkpointed one (same frontier), but every byte of propagation work is
 * recomputed. This function is what ARM-RESTART pays and ARM-FORK skips.
 */
export function rederiveState(cnf: Cnf, seed: number, prefix: number[], maxSteps: number): SearchState {
  const st = newSearch(cnf, seed);
  for (const lit of prefix) {
    // force the decision exactly as the frontier builder did: pushed as a
    // decision level, propagated from an empty queue, and marked PRE-FLIPPED
    // so this universe explores exactly its own subtree — the same space the
    // fork arm's carried state explores. Without pre-flipping, a restart
    // universe could flip a prefix decision and wander into sibling
    // subtrees, making the two arms incomparable.
    st.trailLim.push(st.trail.length);
    st.decisions.push(lit);
    st.flipped.push(true);
    st.stats.nodes++;
    st.stats.decisionsTaken++;
    st.assign[Math.abs(lit) - 1] = lit > 0 ? 1 : -1;
    st.level[Math.abs(lit) - 1] = st.trailLim.length;
    st.trail.push(lit);
    st.queue.push(lit);
    const c = propagate(st, st.trailLim.length);
    if (c >= 0) {
      throw new Error(`re-derivation hit a conflict at prefix depth ${st.decisions.length} — prefix is inconsistent`);
    }
  }
  void maxSteps;
  return st;
}

/** Convenience for tests and callers that want an independent copy. */
export function copyOf(st: SearchState): SearchState {
  return cloneState(st);
}
