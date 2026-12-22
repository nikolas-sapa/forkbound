/**
 * Rebuild the DESIGN.md §8 matched per-park table from the live-run evidence:
 *   runs/live/receipts.jsonl          — 16 receipts (8 fork + 8 restart), simulated:false
 *   runs/live/instance.cnf            — the n=150 instance (sha256 3fab5523…)
 *   runs/live/parent-pull/.../frontier/t*.frontier.json — the 8 parked states
 *
 * "FORK: remaining nodes" = receipt total minus the parent's progress at the
 * park (the work the fork universe itself did, state carried by the fork).
 * "RESTART: nodes" = the restart universe's own nodes (re-derive + search,
 * learned DB empty at start — invariant-enforced in src/universe.ts).
 *
 * Usage: node scripts/live-verdict.ts   (no network, no Boat, reads local files)
 */
import { readFileSync } from 'node:fs';
import { deserializeState } from '../src/state.ts';
import { parseDimacs } from '../src/cnf.ts';

const ROOT = 'runs/live';
const FRONTIER_DIR = `${ROOT}/parent-pull/home_user/forkbound/runs/live/frontier`;

const recs = readFileSync(`${ROOT}/receipts.jsonl`, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const fork = recs.filter((r) => r.arm === 'fork');
const restart = recs.filter((r) => r.arm === 'restart');
if (fork.length !== 8 || restart.length !== 8) {
  throw new Error(`expected 8+8 receipts, got ${fork.length}+${restart.length}`);
}

const cnf = parseDimacs(readFileSync(`${ROOT}/instance.cnf`, 'utf8'));
let fSum = 0;
let rSum = 0;
let fNodes = 0;
let rNodes = 0;
console.log('park | nodes@park | learned@park | FORK remaining-nodes/ms | RESTART nodes/ms | node saving | wall delta (restart-fork) ms');
for (let i = 0; i < 8; i++) {
  const st = deserializeState(readFileSync(`${FRONTIER_DIR}/t${i}.frontier.json`, 'utf8'), cnf);
  const off = st.stats.nodes;
  const lp = st.stats.learned;
  const fRem = fork[i].stats.nodes - off;
  const fMs = fork[i].computeMs;
  const rN = restart[i].stats.nodes;
  const rMs = restart[i].computeMs;
  fSum += fMs;
  rSum += rMs;
  fNodes += fRem;
  rNodes += rN;
  const saving = (100 * (1 - fRem / rN)).toFixed(1);
  console.log(`t${i} | ${off} | ${lp} | ${fRem} / ${fMs} | ${rN} / ${rMs} | ${saving}% | ${rMs - fMs}`);
}
console.log(`totals | fork compute ${fSum} ms / ${fNodes} nodes | restart compute ${rSum} ms / ${rNodes} nodes`);
const allVerified = recs.every((r) => r.verified === true && r.result === 'sat' && r.simulated === false);
console.log(`all 16 receipts sat+verified+simulated:false: ${allVerified}`);
console.log(`fork-arm certificates all identical: ${new Set(fork.map((r) => r.certificateSha256)).size === 1}`);
