/**
 * The search engine: deterministic DPLL (backtracking + two-watched-literal
 * unit propagation), with a fully resumable state that can be serialized to
 * disk at ANY point — including mid-propagation with a non-empty queue.
 *
 * The resumable state is the point of the whole artifact: it is NOT just an
 * assignment prefix. It carries the trail, decision levels, the pending
 * propagation queue with its head index, the two-watched-literal tables,
 * per-clause state (including the clause literal order the watch scheme
 * mutates) and the PRNG state of the branching heuristic. A fork of the
 * machine that holds this state on disk inherits all of it for free; a fresh
 * machine must re-derive it.
 *
 * Determinism: same CNF + same seed => same search, same result,
 * byte-identical certificates — including across a serialize/resume round
 * trip. No LLM anywhere in the loop — a deliberate choice, so the measurement
 * carries zero token cost and no model nondeterminism.
 */
import type { Cnf } from './cnf.ts';
import { fnv1a } from './rng.ts';

export type Status = 'open' | 'sat' | 'unsat';

export interface SearchState {
  cnf: Cnf;
  /** clause bodies, owned by this state: the watch scheme swaps literal
   *  positions in place, so this copy (not the pristine CNF file) is the
   *  authoritative clause state and must travel with the state. */
  assign: number[]; // per var (0-indexed): 0 = unassigned, 1 = true, -1 = false
  level: number[]; // decision level at which var was assigned
  trail: number[]; // assigned literals in assignment order (DIMACS lits)
  trailLim: number[]; // trail.length at the start of each decision level
  watches: number[][]; // watches[litIndex] = clause ids watching that literal
  clauseState: number[]; // per clause: 0 = active, 1 = satisfied
  queue: number[]; // pending propagation queue (unprocessed implications)
  qhead: number;
  decisions: number[]; // decision literals taken so far, in order — the branch prefix
  flipped: boolean[]; // per decision: already tried both polarities
  order: number[]; // var indices in branching priority order (seeded)
  stats: { nodes: number; props: number; conflicts: number; decisionsTaken: number };
  status: Status;
  /** SAT model when status === 'sat': trail (DIMACS literals) */
  model: number[] | null;
}

export class StateError extends Error {}

/** literal index: positive lit v -> v-1 ; negative lit -v -> n + v - 1 */
export function litIndex(lit: number, n: number): number {
  return lit > 0 ? lit - 1 : n - lit - 1;
}

export function newSearch(cnf: Cnf, seed: number): SearchState {
  const n = cnf.n;
  // deep-copy clauses: the watch scheme mutates literal order in place
  const clauses = cnf.clauses.map((c) => [...c]);
  const owned: Cnf = { n, clauses };
  const st: SearchState = {
    cnf: owned,
    assign: new Array(n).fill(0),
    level: new Array(n).fill(-1),
    trail: [],
    trailLim: [],
    watches: [],
    clauseState: new Array(clauses.length).fill(0),
    queue: [],
    qhead: 0,
    decisions: [],
    flipped: [],
    order: [],
    stats: { nodes: 0, props: 0, conflicts: 0, decisionsTaken: 0 },
    status: 'open',
    model: null,
  };
  for (let i = 0; i < 2 * n; i++) st.watches.push([]);
  // Jeroslow-Wang priority with deterministic seeded jitter
  const scores = new Array(n).fill(0);
  for (const c of clauses) {
    for (const lit of c) {
      const w = 1 / Math.pow(2, c.length - 1);
      scores[Math.abs(lit) - 1] += w;
    }
  }
  // deterministic seeded jitter: hash of (seed, var) — no consuming stream,
  // so the branching order is a pure function of (cnf, seed), identical in
  // any universe that rebuilds the state from the same seed.
  const jittered = scores.map((s, i) => ({ i, s: s + (fnv1a(`${seed}:${i}`) % 1000000) * 1e-9 }));
  jittered.sort((a, b) => b.s - a.s || a.i - b.i);
  st.order = jittered.map((x) => x.i);
  // initial watches; unit clauses go straight to the queue
  for (let ci = 0; ci < clauses.length; ci++) {
    const c = clauses[ci];
    if (c.length === 1) {
      st.queue.push(c[0]);
    } else {
      st.watches[litIndex(c[0], n)].push(ci);
      st.watches[litIndex(c[1], n)].push(ci);
    }
  }
  return st;
}

function valueOf(st: SearchState, lit: number): number {
  const v = st.assign[Math.abs(lit) - 1];
  if (v === 0) return 0;
  return (lit > 0 ? 1 : -1) === v ? 1 : -1;
}

function enqueue(st: SearchState, lit: number, lvl: number): void {
  st.assign[Math.abs(lit) - 1] = lit > 0 ? 1 : -1;
  st.level[Math.abs(lit) - 1] = lvl;
  st.trail.push(lit);
  st.queue.push(lit);
}

function unassignAllFrom(st: SearchState, from: number): void {
  for (let i = from; i < st.trail.length; i++) {
    const v = Math.abs(st.trail[i]) - 1;
    st.assign[v] = 0;
    st.level[v] = -1;
  }
  st.trail.length = from;
}

/**
 * Unit propagation with two watched literals. Returns the first conflict
 * clause id, or -1. Resumable by construction: continues from st.qhead.
 */
export function propagate(st: SearchState, lvl: number): number {
  const n = st.cnf.n;
  while (st.qhead < st.queue.length) {
    const p = st.queue[st.qhead++]; // p is now TRUE; -p is FALSE
    st.stats.props++;
    const falseLit = -p;
    const wi = litIndex(falseLit, n);
    const watching = st.watches[wi];
    st.watches[wi] = [];
    let w = 0;
    for (let k = 0; k < watching.length; k++) {
      const ci = watching[k];
      const c = st.cnf.clauses[ci];
      if (litIndex(c[0], n) !== wi) {
        // ensure the false literal sits in c[0]
        if (litIndex(c[1], n) === wi) {
          const t = c[0];
          c[0] = c[1];
          c[1] = t;
        } else {
          // clause no longer watches this literal (stale entry); drop it
          continue;
        }
      }
      if (valueOf(st, c[1]) === 1) {
        watching[w++] = ci; // clause satisfied: keep watching the false literal
        continue;
      }
      let moved = false;
      for (let k2 = 2; k2 < c.length; k2++) {
        if (valueOf(st, c[k2]) !== -1) {
          const t = c[1];
          c[1] = c[k2];
          c[k2] = t;
          st.watches[litIndex(c[1], n)].push(ci);
          moved = true;
          break;
        }
      }
      if (moved) continue;
      const v1 = valueOf(st, c[1]);
      if (v1 === 0) {
        enqueue(st, c[1], lvl);
        watching[w++] = ci;
      } else {
        // conflict: both watches false
        for (let j = k; j < watching.length; j++) watching[w++] = watching[j];
        watching.length = w;
        st.watches[wi] = watching;
        st.stats.conflicts++;
        return ci;
      }
    }
    watching.length = w;
    st.watches[wi] = watching;
  }
  return -1;
}

/** Deep-copy a search state (used when a frontier node fans out). */
export function cloneState(st: SearchState): SearchState {
  return {
    cnf: { n: st.cnf.n, clauses: st.cnf.clauses.map((c) => [...c]) },
    assign: [...st.assign],
    level: [...st.level],
    trail: [...st.trail],
    trailLim: [...st.trailLim],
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
  };
}

/** Choose the branching literal at the current decision point. */
function pickLiteral(st: SearchState): number {
  let best = -1;
  let bestScore = -1;
  for (const v of st.order) {
    if (st.assign[v] !== 0) continue;
    const s = scoresOf(st)[v];
    if (s > bestScore || (s === bestScore && v < best)) {
      bestScore = s;
      best = v;
    }
  }
  if (best < 0) throw new StateError('pickLiteral called with all vars assigned');
  const varNum = best + 1;
  let pos = 0;
  let neg = 0;
  for (const c of st.cnf.clauses) {
    for (const lit of c) {
      if (Math.abs(lit) === varNum) {
        if (lit > 0) pos++;
        else neg++;
      }
    }
  }
  return pos >= neg ? varNum : -varNum;
}

// JW scores are recomputed from the (order-stable) original clause multiset;
// watch-order swaps do not change scores, so caching per state is safe.
const scoreCache = new WeakMap<SearchState, number[]>();
function scoresOf(st: SearchState): number[] {
  let s = scoreCache.get(st);
  if (!s) {
    s = new Array(st.cnf.n).fill(0);
    for (const c of st.cnf.clauses) {
      for (const lit of c) s[Math.abs(lit) - 1] += 1 / Math.pow(2, c.length - 1);
    }
    scoreCache.set(st, s);
  }
  return s;
}

export type StepResult = 'sat' | 'unsat' | 'decided' | 'backtracked';

/**
 * One search step: finish pending propagation, take a decision and propagate
 * it (or backtrack). States between steps are coherent and serializable.
 */
export function step(st: SearchState): StepResult {
  if (st.status !== 'open') return st.status as StepResult;

  const lvl = st.trailLim.length;
  const conflict = propagate(st, lvl);
  if (conflict >= 0) {
    return backtrack(st) ? 'backtracked' : 'unsat';
  }
  if (st.trail.length === st.cnf.n) {
    st.status = 'sat';
    st.model = [...st.trail];
    return 'sat';
  }
  // need a decision
  const lit = pickLiteral(st);
  st.trailLim.push(st.trail.length);
  st.decisions.push(lit);
  st.flipped.push(false);
  st.stats.nodes++;
  st.stats.decisionsTaken++;
  enqueue(st, lit, st.trailLim.length);
  const c2 = propagate(st, st.trailLim.length);
  if (c2 >= 0) {
    return backtrack(st) ? 'backtracked' : 'unsat';
  }
  if (st.trail.length === st.cnf.n) {
    st.status = 'sat';
    st.model = [...st.trail];
    return 'sat';
  }
  return 'decided';
}

/** Backtrack: flip the most recent decision not yet flipped. False = exhausted. */
function backtrack(st: SearchState): boolean {
  while (st.decisions.length > 0) {
    const last = st.decisions.length - 1;
    const lim = st.trailLim[last];
    unassignAllFrom(st, lim);
    st.queue.length = st.qhead = 0;
    if (st.flipped[last]) {
      st.trailLim.pop();
      st.decisions.pop();
      st.flipped.pop();
      continue;
    }
    const lit = st.decisions[last];
    st.decisions[last] = -lit;
    st.flipped[last] = true;
    st.stats.nodes++;
    enqueue(st, -lit, st.trailLim.length);
    return true;
  }
  st.status = 'unsat';
  return false;
}

/** Run until terminal or step budget exhausted. */
export function run(st: SearchState, maxSteps: number): Status {
  let steps = 0;
  while (st.status === 'open' && steps++ < maxSteps) {
    step(st);
  }
  return st.status;
}
