/**
 * Local calibration (no Boat, no network): measures, per instance size,
 *  - single-node solve time of the DPLL (step-budgeted, wall-time capped),
 *  - frontier build cost and per-node state file size (forkbound-frontier/1),
 *  - serialize time, deserialize (resume) time, rederive-from-prefix time,
 *  - resume-vs-rederive at INCREASING frontier depth — the local lower bound
 *    of the state-carry advantage.
 *
 * All numbers printed as a table; every number is locally measured, never
 * estimated. Machine: recorded in DESIGN.md alongside the table.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { random3Sat, instanceToDimacs } from '../src/gen.ts';
import { parseDimacs } from '../src/cnf.ts';
import { serializeState, deserializeState, rederiveState } from '../src/state.ts';
import { newSearch, run, step, type SearchState } from '../src/solver.ts';

const OUT = 'runs/calibration';
const ALPHAS = [4.1];
const SIZES = [100, 150, 200, 250];
const SEEDS = [2026, 2027];
const SOLVE_WALL_CAP_MS = 30_000;
const STEP_CHUNK = 2000;

function timed<T>(fn: () => T): { ms: number; value: T } {
  const t0 = performance.now();
  const value = fn();
  return { ms: performance.now() - t0, value };
}

/** Solve with a wall-clock cap; returns status + elapsed + steps used. */
function solveCapped(st: SearchState, maxSteps: number): { status: string; ms: number; steps: number } {
  const t0 = performance.now();
  let steps = 0;
  while (st.status === 'open' && steps < maxSteps) {
    for (let i = 0; i < STEP_CHUNK && st.status === 'open' && steps < maxSteps; i++) {
      step(st);
      steps++;
    }
    if (performance.now() - t0 > SOLVE_WALL_CAP_MS) break;
  }
  return { status: st.status, ms: performance.now() - t0, steps };
}

/** Take `k` real decisions via step() — the natural way a frontier deepens. */
function deepenViaSteps(st: SearchState, k: number): SearchState {
  for (let i = 0; i < k && st.status === 'open'; i++) step(st);
  return st;
}

function fmt(x: number): string {
  return x >= 100 ? String(Math.round(x)) : x >= 10 ? x.toFixed(1) : x.toFixed(2);
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const rows: string[] = [];
  const detail: object[] = [];
  rows.push('n alpha seed m solveMs solveSteps solveStatus parentMs frontierDepth stateKB serializeMs deserializeMs rederiveMs rederiveX_resume');
  const deepRows: string[] = [];
  deepRows.push('n seed depth stateKB serializeMs deserializeMs rederiveMs ratio_rederive_vs_resume');

  for (const n of SIZES) {
    for (const alpha of ALPHAS) {
      for (const seed of SEEDS) {
        const inst = random3Sat(n, alpha, seed);
        const text = instanceToDimacs(inst);
        writeFileSync(join(OUT, `n${n}-s${seed}.cnf`), text);
        const cnf = parseDimacs(text);

        // --- single-node solve (capped) ---
        const solver = newSearch(cnf, seed);
        const solve = solveCapped(solver, 2_000_000);
        if (solve.status === 'open') {
          console.log(`n=${n} seed=${seed}: single-node solve did NOT finish in ${fmt(solve.ms)}ms (${solve.steps} steps) — capping calibration here`);
        }

        // --- frontier build W=8 ---
        const { buildFrontier } = await import('../src/controller.ts');
        const W = 8;
        const fb = timed(() => buildFrontier(cnf, seed, W, 2_000_000));
        const built = fb.value;
        const f0 = built.frontier[0];
        if (!f0) {
          console.log(`n=${n} seed=${seed}: frontier collapsed to terminals at W=${W}; skipping state metrics`);
          rows.push(`${n} ${alpha} ${seed} ${cnf.clauses.length} ${fmt(solve.ms)} ${solve.steps} ${solve.status} - - - - - - -`);
          continue;
        }
        const ser = timed(() => serializeState(f0.state, f0.nodeId, 'calibration', seed));
        const sizeKB = Buffer.byteLength(ser.value) / 1024;
        const de = timed(() => deserializeState(ser.value, cnf));
        const rd = timed(() => rederiveState(cnf, seed, f0.prefix, 2_000_000));
        rows.push(
          `${n} ${alpha} ${seed} ${cnf.clauses.length} ${fmt(solve.ms)} ${solve.steps} ${solve.status} ${fmt(fb.ms)} ${f0.depth} ${sizeKB.toFixed(1)} ${fmt(ser.ms)} ${fmt(de.ms)} ${fmt(rd.ms)} ${(rd.ms / de.ms).toFixed(2)}`,
        );
        detail.push({ n, alpha, seed, m: cnf.clauses.length, solve, parentMs: fb.ms, parentSteps: built.parentSteps, resolved: built.resolved.length, depth: f0.depth, stateKB: Number(sizeKB.toFixed(1)), serializeMs: ser.ms, deserializeMs: de.ms, rederiveMs: rd.ms, ratio: Number((rd.ms / de.ms).toFixed(2)) });

        // --- depth sweep on a fresh descent from the root (same instance) ---
        const base = newSearch(cnf, seed);
        for (const depth of [5, 10, 20, 40]) {
          const st = newSearch(cnf, seed);
          deepenViaSteps(st, depth);
          if (st.status !== 'open' || st.decisions.length < depth) {
            deepRows.push(`${n} ${seed} ${depth} - - - - terminal@${st.decisions.length}`);
            continue;
          }
          const s2 = timed(() => serializeState(st, 'deep', 'calibration', seed));
          const kb = Buffer.byteLength(s2.value) / 1024;
          const d2 = timed(() => deserializeState(s2.value, cnf));
          const r2 = timed(() => rederiveState(cnf, seed, st.decisions, 2_000_000));
          void base;
          deepRows.push(`${n} ${seed} ${st.decisions.length} ${kb.toFixed(1)} ${fmt(s2.ms)} ${fmt(d2.ms)} ${fmt(r2.ms)} ${(r2.ms / d2.ms).toFixed(2)}`);
        }
      }
    }
  }
  writeFileSync(join(OUT, 'calibration.tsv'), rows.join('\n') + '\n');
  writeFileSync(join(OUT, 'depth-sweep.tsv'), deepRows.join('\n') + '\n');
  writeFileSync(join(OUT, 'calibration-detail.json'), JSON.stringify(detail, null, 2) + '\n');
  console.log('\n=== main table (runs/calibration/calibration.tsv) ===');
  console.log(rows.join('\n'));
  console.log('\n=== depth sweep (runs/calibration/depth-sweep.tsv) ===');
  console.log(deepRows.join('\n'));
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
