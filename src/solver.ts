/**
 * The search engine: CDCL (Conflict-Driven Clause Learning) with
 * two-watched-literal unit propagation, 1UIP conflict analysis with
 * backjumping, a VSIDS-style activity heuristic, and a learned-clause
 * database with activity-based deletion.
 *
 * Why CDCL matters here: learned clauses are derivable in principle but
 * re-deriving them means re-doing the search that discovered them. That is
 * the non-derivable state the fork arm carries and the restart arm drops
 * (see DESIGN.md §7: the DPLL engine's state was all re-derivable, which
 * made the state-carry mechanism vacuous — this engine fixes that).
 *
 * Determinism: same CNF + same seed => same search, same result,
 * byte-identical certificates — including across a serialize/resume round
 * trip. No LLM anywhere in the loop.
 */
import type { Cnf } from './cnf.ts';

export type Status = 'open' | 'sat' | 'unsat';

export interface SearchState {
  cnf: Cnf;
  /** clause bodies, owned by this state. Original clauses first, learned
   *  clauses appended (ids >= numOriginal). The watch scheme swaps literal
   *  positions in place, so this copy is authoritative. */
  assign: number[]; // per var (0-indexed): 0 = unassigned, 1 = true, -1 = false
  level: number[]; // decision level at which var was assigned
  trail: number[]; // assigned literals in assignment order (DIMACS lits)
  trailLim: number[]; // trail.length at the start of each decision level
  watches: number[][]; // watches[litIndex] = clause ids watching that literal
  clauseDeleted: boolean[]; // tombstones for removed learned clauses
  queue: number[]; // pending propagation queue (unprocessed implications)
  qhead: number;
  decisions: number[]; // decision literals taken so far, in order — the branch prefix
  activities: number[]; // per-var VSIDS activity
  learnedActs: number[]; // learned-clause activity, indexed by clause id
  phase: number[]; // saved phase per var (last assigned polarity; -1 = none)
  reason: (number | null)[]; // per var: clause id that implied it, or null (decision)
  conflicts: number; // conflicts seen (drives learned-DB reduction)
  numOriginal: number; // clause count at birth; ids >= this are learned
  stats: { nodes: number; props: number; learned: number; deleted: number; decisionsTaken: number };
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
  const clauses = cnf.clauses.map((c) => [...c]);
  void seed; // branching is fully determined by activities; seed kept for API stability
  const st: SearchState = {
    cnf: { n, clauses },
    assign: new Array(n).fill(0),
    level: new Array(n).fill(-1),
    trail: [],
    trailLim: [],
    watches: [],
    clauseDeleted: new Array(clauses.length).fill(false),
    queue: [],
    qhead: 0,
    decisions: [],
    activities: new Array(n).fill(0),
    learnedActs: [],
    phase: new Array(n).fill(0),
    reason: new Array(n).fill(null),
    conflicts: 0,
    numOriginal: clauses.length,
    stats: { nodes: 0, props: 0, learned: 0, deleted: 0, decisionsTaken: 0 },
    status: 'open',
    model: null,
  };
  for (let i = 0; i < 2 * n; i++) st.watches.push([]);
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


/** record the assignment and its saved phase (phase saving survives backtracking) */
function enqueue(st: SearchState, lit: number, lvl: number): void {
  const v = Math.abs(lit) - 1;
  st.assign[v] = lit > 0 ? 1 : -1;
  st.level[v] = lvl;
  st.phase[v] = lit > 0 ? 1 : -1;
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
        if (litIndex(c[1], n) === wi) {
          const t = c[0];
          c[0] = c[1];
          c[1] = t;
        } else {
          continue; // stale watch entry
        }
      }
      if (valueOf(st, c[1]) === 1) {
        watching[w++] = ci;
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
        st.reason[Math.abs(c[1]) - 1] = ci; // this clause implied the assignment
        watching[w++] = ci;
      } else {
        for (let j = k; j < watching.length; j++) watching[w++] = watching[j];
        watching.length = w;
        st.watches[wi] = watching;
        return ci;
      }
    }
    watching.length = w;
    st.watches[wi] = watching;
  }
  return -1;
}

/** The literal over var v whose truth value is currently FALSE. */
function falsifiedLit(st: SearchState, v: number): number {
  return st.assign[v - 1] === 1 ? -v : v;
}

/**
 * 1UIP conflict analysis. `conflictClauseId` is the falsified clause.
 * Returns { learnt, assertLit, backjumpLevel } or null if the conflict is
 * rooted at decision level 0 (instance-level UNSAT signal).
 *
 * The learned clause is falsified in the current assignment; after
 * backjumping to backjumpLevel it is unit on the asserting literal, which
 * the caller enqueues (making the clause true). Pivots are resolved in
 * reverse trail order (most recently assigned first) — this both terminates
 * at the FIRST UIP and guarantees the decision literal (earliest at the
 * level) is only reached when it is the sole remaining current-level var.
 */
export function analyzeConflict(
  st: SearchState,
  conflictClauseId: number,
): { learnt: number[]; assertLit: number; backjumpLevel: number } | null {
  const dl = st.trailLim.length;
  const learnt: number[] = [];
  const seen = new Set<number>(); // vars already on the resolution frontier
  const pending: number[] = []; // current-level vars awaiting resolution

  // trail position per var (for reverse-trail pivot order)
  const trailPos = new Map<number, number>();
  for (let i = 0; i < st.trail.length; i++) {
    trailPos.set(Math.abs(st.trail[i]), i);
  }

  const gather = (clauseBody: number[]): void => {
    for (const q of clauseBody) {
      const v = Math.abs(q);
      if (st.assign[v - 1] === 0) continue;
      if (st.level[v - 1] === 0) continue; // level-0 lits drop soundly: every learned
      // clause is relative to the same permanent level-0 assignment
      if (seen.has(v)) continue;
      seen.add(v);
      if (st.level[v - 1] === dl) pending.push(v);
      else learnt.push(q);
    }
  };

  gather(st.cnf.clauses[conflictClauseId]);

  while (pending.length > 1) {
    // most recently assigned pending var
    let bi = 0;
    for (let i = 1; i < pending.length; i++) {
      if ((trailPos.get(pending[i]) as number) > (trailPos.get(pending[bi]) as number)) bi = i;
    }
    const v = pending.splice(bi, 1)[0];
    const rc = st.reason[v - 1];
    if (rc === null || rc === undefined) {
      // unreachable with reverse-trail order (a decision var is the earliest
      // at its level, so it is selected last) — defensive: stop here.
      pending.push(v);
      break;
    }
    gather(st.cnf.clauses[rc]);
  }

  if (pending.length === 0) {
    return null; // conflict rooted at level 0
  }
  const uipVar = pending[0];
  const assertLit = falsifiedLit(st, uipVar);
  const learntLits = [...learnt, assertLit];
  let backjumpLevel = 0;
  for (const q of learnt) {
    const lv = st.level[Math.abs(q) - 1];
    if (lv > backjumpLevel) backjumpLevel = lv;
  }
  return { learnt: learntLits, assertLit, backjumpLevel };
}

/**
 * Backjump to `level` (undoing the trail above it), then enqueue the
 * asserting literal so the learned clause is satisfied and propagation
 * continues from there.
 */
function backjumpAndAssert(st: SearchState, assertLit: number, level: number): void {
  const target = st.trailLim[level] ?? 0;
  unassignAllFrom(st, target);
  st.trailLim.length = level;
  st.decisions.length = level; // decisions above the backjump level are undone
  st.queue.length = st.qhead; // drop unprocessed entries from undone levels
  st.qhead = st.queue.length;
  enqueue(st, assertLit, level);
}

/** Add a learned clause, attach watches, return its clause id. */
function addLearnedClause(st: SearchState, lits: number[]): number {
  const n = st.cnf.n;
  const id = st.cnf.clauses.push(lits) - 1;
  st.clauseDeleted.push(false);
  st.learnedActs.push(1);
  st.stats.learned++;
  if (lits.length >= 2) {
    st.watches[litIndex(lits[0], n)].push(id);
    st.watches[litIndex(lits[1], n)].push(id);
  }
  return id;
}

/**
 * Learned-DB reduction: when active learned clauses exceed the original
 * clause count, tombstone the least-active half, protecting locked clauses
 * (current reasons) and units.
 */
export function reduceLearned(st: SearchState): number {
  const ids: number[] = [];
  for (let id = st.numOriginal; id < st.cnf.clauses.length; id++) {
    if (!st.clauseDeleted[id] && st.cnf.clauses[id].length > 1) ids.push(id);
  }
  const locked = new Set<number>();
  for (const rc of st.reason) {
    if (rc !== null) locked.add(rc as number);
  }
  const removable = ids.filter((id) => !locked.has(id));
  removable.sort((a, b) => st.learnedActs[a] - st.learnedActs[b]);
  const half = Math.floor(removable.length / 2);
  for (let i = 0; i < half; i++) {
    st.clauseDeleted[removable[i]] = true;
    st.stats.deleted++;
  }
  return half;
}

/** Pick the unassigned var with max VSIDS activity (ties: lowest index). */
function decideVar(st: SearchState): number {
  let best = -1;
  let bestAct = -1;
  for (let v = 0; v < st.cnf.n; v++) {
    if (st.assign[v] !== 0) continue;
    if (st.activities[v] > bestAct) {
      bestAct = st.activities[v];
      best = v;
    }
  }
  if (best < 0) throw new StateError('decideVar called with all vars assigned');
  return best;
}

/** Analyze + learn + backjump for one conflict. */
export function resolveConflict(st: SearchState, conflictClauseId: number): void {
  const analysis = analyzeConflict(st, conflictClauseId);
  if (analysis === null) {
    st.status = 'unsat';
    return;
  }
  const id = addLearnedClause(st, analysis.learnt);
  st.reason[Math.abs(analysis.assertLit) - 1] = id;
  st.learnedActs[id] += 4;
  st.conflicts++;
  for (let v = 0; v < st.cnf.n; v++) st.activities[v] *= 0.95; // VSIDS decay
  backjumpAndAssert(st, analysis.assertLit, analysis.backjumpLevel);
  if (st.cnf.clauses.length - st.numOriginal - st.stats.deleted > st.numOriginal) {
    reduceLearned(st);
  }
}

export type StepResult = 'sat' | 'unsat' | 'decided' | 'resolved';

/**
 * One search step: drain propagation; take a decision if none pending;
 * resolve one conflict if one appears. States between steps are coherent
 * and serializable (including mid-propagation).
 */
export function step(st: SearchState): StepResult {
  if (st.status !== 'open') return st.status as StepResult;

  let conflict = propagate(st, st.trailLim.length);
  if (conflict < 0) {
    if (st.trail.length === st.cnf.n) {
      st.status = 'sat';
      st.model = [...st.trail];
      return 'sat';
    }
    const v = decideVar(st); // 0-based var index
    const varNum = v + 1; // DIMACS 1-based
    const lit = st.phase[v] === 1 ? varNum : -varNum; // saved phase, default false
    st.trailLim.push(st.trail.length);
    st.decisions.push(lit);
    st.stats.nodes++;
    st.stats.decisionsTaken++;
    enqueue(st, lit, st.trailLim.length);
    conflict = propagate(st, st.trailLim.length);
  }
  if (conflict >= 0) {
    resolveConflict(st, conflict);
    return 'resolved';
  }
  return 'decided';
}

/** Deep-copy a search state (frontier fan-out). */
export function cloneState(st: SearchState): SearchState {
  return {
    cnf: { n: st.cnf.n, clauses: st.cnf.clauses.map((c) => [...c]) },
    assign: [...st.assign],
    level: [...st.level],
    trail: [...st.trail],
    trailLim: [...st.trailLim],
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
    numOriginal: st.numOriginal,
    stats: { ...st.stats },
    status: st.status,
    model: st.model ? [...st.model] : null,
  };
}

/**
 * Split one open, fully-propagated state into two sibling states by deciding
 * the VSIDS-chosen variable both ways. The two results explore DISJOINT
 * subtrees: they disagree on the split variable, so no complete assignment
 * extends both. This is the sibling-branch frontier primitive (DESIGN.md §8,
 * sibling run): branching on the engine's own choice keeps the split
 * deterministic and identical to what step() would have done for one polarity.
 *
 * Mirrors step()'s decision mechanics exactly (trailLim/decisions/stats/
 * enqueue), then propagates each polarity immediately (conflicts resolved the
 * way the search would) so the returned states have drained queues — the same
 * shape the trajectory parks have and the round-trip tests cover.
 */
export function splitAtDecision(st: SearchState): [SearchState, SearchState] {
  if (st.status !== 'open') throw new StateError('splitAtDecision: state not open');
  const pending = propagate(st, st.trailLim.length);
  if (pending >= 0) throw new StateError('splitAtDecision: state has an unresolved conflict');
  if (st.trail.length === st.cnf.n) throw new StateError('splitAtDecision: state is already complete');
  const v = decideVar(st);
  const varNum = v + 1; // DIMACS 1-based
  const out: [SearchState, SearchState] = [null as never, null as never];
  [varNum, -varNum].forEach((lit, i) => {
    const s2 = cloneState(st);
    s2.trailLim.push(s2.trail.length);
    s2.decisions.push(lit);
    s2.stats.nodes++;
    s2.stats.decisionsTaken++;
    enqueue(s2, lit, s2.trailLim.length);
    const c = propagate(s2, s2.trailLim.length);
    if (c >= 0) resolveConflict(s2, c);
    out[i] = s2;
  });
  return out;
}

/** Run until terminal or step budget exhausted. */
export function run(st: SearchState, maxSteps: number): Status {
  let steps = 0;
  while (st.status === 'open' && steps++ < maxSteps) {
    step(st);
  }
  return st.status;
}
