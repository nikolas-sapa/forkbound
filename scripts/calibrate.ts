/**
 * Local calibration v2 (CDCL engine) — the state-carry mechanism measurement.
 *
 * For each instance: run the parent search to a handoff point, then compare
 *   ARM-FORK:    continue from the carried state (learned-clause DB included)
 *   ARM-RESTART: re-derive from the decision prefix (fresh state, learned DB
 *                deliberately dropped — the mechanism under test)
 * reporting wall time and the fork/restart ratio, as a function of how much
 * learning was carried at the handoff.
 *
 * Run: node scripts/calibrate.ts   (writes runs/calibration-v2.tsv)
 */
import { random3Sat, instanceToDimacs } from '../src/gen.ts';
import { parseDimacs } from '../src/cnf.ts';
import { newSearch, run } from '../src/solver.ts';
import { serializeState, deserializeState, rederiveState } from '../src/state.ts';
import { writeFileSync, mkdirSync } from 'node:fs';

const CONTINUE_CAP = 1_500_000;
const HANDOFFS = [1000, 4000, 16000, 64000, 256000];
const SIZES = [100, 150];
const SEED = 2026;

function fmtMs(ms: number): string {
  return ms >= 100 ? String(Math.round(ms)) : ms.toFixed(1);
}

mkdirSync('runs', { recursive: true });
const rows: string[] = [
  'n seed handoffSteps learnedAtHandoff decisionsAtHandoff stateKB serializeMs forkMs restartMs rederiveMs forkOverRestart forkStatus restartStatus',
];
for (const n of SIZES) {
  const inst = random3Sat(n, 4.1, SEED);
  const cnf = parseDimacs(instanceToDimacs(inst));
  for (const handoff of HANDOFFS) {
    const st = newSearch(cnf, SEED);
    run(st, handoff);
    if (st.status !== 'open') {
      rows.push(`${n} ${SEED} ${handoff} - - - - - - - - parent-${st.status} -`);
      continue;
    }
    const tSer0 = performance.now();
    const json = serializeState(st, 'cal', 'calibration', SEED);
    const serMs = performance.now() - tSer0;
    const sizeKB = Buffer.byteLength(json) / 1024;

    const carried = deserializeState(json, cnf);
    const tF0 = performance.now();
    run(carried, CONTINUE_CAP);
    const forkMs = performance.now() - tF0;

    const tR0 = performance.now();
    const fresh = rederiveState(cnf, SEED, st.decisions, 100000);
    const rederiveMs = performance.now() - tR0;
    run(fresh, CONTINUE_CAP);
    const restartMs = performance.now() - tR0;

    rows.push(
      `${n} ${SEED} ${handoff} ${st.stats.learned} ${st.decisions.length} ${sizeKB.toFixed(1)} ${fmtMs(serMs)} ${fmtMs(forkMs)} ${fmtMs(restartMs)} ${fmtMs(rederiveMs)} ${(forkMs / restartMs).toFixed(2)} ${carried.status} ${fresh.status}`,
    );
    console.log(rows[rows.length - 1]);
  }
}
writeFileSync('runs/calibration-v2.tsv', rows.join('\n') + '\n');
console.log('written: runs/calibration-v2.tsv');
