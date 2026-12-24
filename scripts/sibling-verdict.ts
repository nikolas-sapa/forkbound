/**
 * Rebuild the DESIGN.md §8 SIBLING-run table from the live-run evidence:
 *   runs/live/sib-receipts.jsonl                                          — 16 receipts (simulated:false)
 *   runs/live/instance.cnf                                                — sha256 3fab5523…
 *   runs/live/sib-parent-pull/.../frontier/t*.frontier.json               — the 8 disjoint sibling parks
 *
 * Sibling run (2026-12-24): the parent grew a W=8 BFS frontier by splitting
 * the engine's own VSIDS choice both ways (8 branches = all ±-combinations of
 * the top-3 split variables, pairwise disjoint — verified by the parent), then
 * deepened each branch 16k steps before parking. ARM-FORK resumed each park
 * with full carried state; ARM-RESTART re-derived each branch's decision
 * prefix with an empty learned DB on a fresh sandbox (create + push + exec).
 *
 * Usage: node scripts/sibling-verdict.ts
 */
import { readFileSync } from 'node:fs';
import { deserializeState } from '../src/state.ts';
import { parseDimacs } from '../src/cnf.ts';

const ROOT = 'runs/live';
const FRONTIER_DIR = `${ROOT}/sib-parent-pull/home_user/forkbound/runs/live/frontier`;

const recs = readFileSync(`${ROOT}/sib-receipts.jsonl`, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const fork = recs.filter((r) => r.arm === 'fork');
const restart = recs.filter((r) => r.arm === 'restart');
if (fork.length !== 8 || restart.length !== 8) throw new Error(`expected 8+8 receipts, got ${fork.length}+${restart.length}`);

const cnf = parseDimacs(readFileSync(`${ROOT}/instance.cnf`, 'utf8'));
let fSum = 0;
let rSum = 0;
console.log('park | nodes@park | learned@park | FORK remaining-nodes/ms | RESTART nodes/ms | node saving | wall delta (restart-fork) ms');
for (let i = 0; i < 8; i++) {
  const st = deserializeState(readFileSync(`${FRONTIER_DIR}/t${i}.frontier.json`, 'utf8'), cnf);
  const off = st.stats.nodes;
  const lp = st.stats.learned;
  const fRem = fork[i].stats.nodes - off; // work the fork universe itself did (state carried by the fork)
  const fMs = fork[i].computeMs;
  const rN = restart[i].stats.nodes;
  const rMs = restart[i].computeMs;
  fSum += fMs;
  rSum += rMs;
  console.log(`t${i} | ${off} | ${lp} | ${fRem} / ${fMs} | ${rN} / ${rMs} | ${(100 * (1 - fRem / rN)).toFixed(1)}% | ${rMs - fMs}`);
}
console.log(`totals: fork compute ${fSum} ms | restart compute ${rSum} ms`);
console.log('diversity (fork receipts): nodes', Math.min(...fork.map((r) => r.stats.nodes)), '-', Math.max(...fork.map((r) => r.stats.nodes)),
  '| wallMs', Math.min(...fork.map((r) => r.wallMs)), '-', Math.max(...fork.map((r) => r.wallMs)),
  '| distinct certificates', new Set(fork.map((r) => r.certificateSha256)).size, 'of 8');
console.log('all 16 receipts sat+verified+simulated:false:', recs.every((r) => r.verified && r.result === 'sat' && r.simulated === false));
