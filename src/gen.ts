/**
 * Instance generators.
 *
 * 1. Random 3-SAT (primary problem family): n variables, m = round(alpha*n)
 *    clauses, alpha near the satisfiability threshold (~4.267; see DESIGN.md).
 *    Deterministic for a given (n, alpha, seed). Tautologies and duplicate
 *    literals inside a clause are rejected and re-rolled, so every clause has
 *    exactly 3 distinct variables.
 *
 * 2. Ramsey 2-coloring (secondary family): "edge 2-coloring of K_n with no
 *    monochromatic K5" as CNF. Variable x_ij = edge {i,j} is red. For every
 *    5-subset of vertices and both colors: at least one of the 10 edges must
 *    be the other color. This is ONLY a demonstration family with a trivially
 *    checkable certificate (an edge coloring). NO Ramsey novelty is claimed
 *    anywhere; the known fact we rely on (checked via web sources on
 *    2026-12-18, see DESIGN.md) is that a valid coloring exists for n below
 *    the best known lower bound of R(5,5).
 */
import { mulberry32, randInt } from './rng.ts';
import type { Cnf } from './cnf.ts';
import { writeDimacs } from './cnf.ts';

export interface Instance {
  cnf: Cnf;
  /** human description of the family */
  family: string;
  /** generator parameters, echoed into receipts */
  params: Record<string, number>;
}

export function random3Sat(n: number, alpha: number, seed: number): Instance {
  const m = Math.round(alpha * n);
  const rng = mulberry32(seed);
  const clauses: number[][] = [];
  const seen = new Set<string>();
  let guard = 0;
  while (clauses.length < m) {
    guard++;
    if (guard > m * 1000) throw new Error('generator: cannot draw enough distinct 3-clauses');
    const a = randInt(rng, 1, n);
    let b = randInt(rng, 1, n);
    let c = randInt(rng, 1, n);
    if (b === a) b = ((b + 1 - 1 + randInt(rng, 1, n - 1)) % n) + 1;
    if (c === a || c === b) c = ((c - 1 + 1 + randInt(rng, 1, n - 1)) % n) + 1;
    if (a === b || b === c || a === c) continue;
    const clause = [a, b, c].map((x) => (rng() < 0.5 ? x : -x));
    clause.sort((x, y) => x - y);
    const key = clause.join(',');
    if (seen.has(key)) continue;
    // reject tautologies (x and -x in the same clause)
    const set = new Set(clause);
    let taut = false;
    for (const l of clause) if (set.has(-l)) taut = true;
    if (taut) continue;
    seen.add(key);
    clauses.push(clause);
  }
  return {
    cnf: { n, clauses },
    family: 'random-3sat',
    params: { n, alpha, m: clauses.length, seed },
  };
}

/** K_n edge-2-coloring CNF forbidding monochromatic K5s. */
export function ramseyK5(n: number): Instance {
  const edgeVar = new Map<string, number>();
  let next = 1;
  for (let i = 1; i <= n; i++) {
    for (let j = i + 1; j <= n; j++) {
      edgeVar.set(`${i},${j}`, next++);
    }
  }
  const numVars = next - 1;
  const clauses: number[][] = [];
  const subsets: number[][] = [];
  const pick = new Array(5);
  (function rec(start: number, depth: number): void {
    if (depth === 5) {
      subsets.push([...pick]);
      return;
    }
    for (let v = start; v <= n; v++) {
      pick[depth] = v;
      rec(v + 1, depth + 1);
    }
  })(1, 0);
  for (const s of subsets) {
    const edges: number[] = [];
    for (let a = 0; a < 5; a++) {
      for (let b = a + 1; b < 5; b++) {
        edges.push(edgeVar.get(`${s[a]},${s[b]}`) as number);
      }
    }
    // at least one red edge: OR of x_e
    clauses.push([...edges]);
    // at least one blue edge: OR of -x_e
    clauses.push(edges.map((e) => -e));
  }
  return {
    cnf: { n: numVars, clauses },
    family: 'ramsey-k5-2coloring',
    params: { n, edges: numVars, subsets: subsets.length, m: clauses.length },
  };
}

export function instanceToDimacs(inst: Instance): string {
  const params = Object.entries(inst.params)
    .map(([k, v]) => `${k}=${v}`)
    .join(' ');
  return writeDimacs(inst.cnf, `family: ${inst.family}\nparams: ${params}`);
}
