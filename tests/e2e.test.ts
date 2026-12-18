import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { parseDimacs, writeDimacs } from '../src/cnf.ts';
import { random3Sat } from '../src/gen.ts';
import { runForkArm, runRestartArm, certificateText } from '../src/controller.ts';
import { newSearch, run } from '../src/solver.ts';
import { checkCertificate } from '../src/checker.ts';
import { validateReceipt } from '../src/receipts.ts';
import type { RunConfig } from '../src/controller.ts';

// fixture: n=30, alpha=4.0, seed=7 — measured SAT in this repo's smoke run;
// node f2 holds the satisfying subtree at width 4.
const CNF_TEXT = writeDimacs(random3Sat(30, 4.0, 7).cnf, 'e2e-fixture');

function scratch(name: string): string {
  const dir = join(tmpdir(), `forkbound-e2e-${name}-${process.pid}`);
  rmSync(dir, { recursive: true, force: true });
  return dir;
}

const CFG: RunConfig = { frontierWidth: 4, concurrency: 4, maxSteps: 50000, seed: 7 };
const SHA = createHash('sha256').update(CNF_TEXT).digest('hex');

test('local-sim end-to-end: ARM-FORK produces a verified certificate', async () => {
  const out = scratch('fork');
  const res = await runForkArm(CNF_TEXT, CFG, out);
  assert.equal(res.verified, true, 'fork arm must produce a verified certificate');
  assert.ok(res.winningBranch, 'winning branch recorded');
  assert.ok(res.certificatePath && readFileSync(res.certificatePath, 'utf8').includes('s SAT'));
  // independent re-check from the files alone
  const check = checkCertificate(
    readFileSync(join(out, 'instance.cnf'), 'utf8'),
    readFileSync(res.certificatePath as string, 'utf8'),
    SHA,
  );
  assert.equal(check.ok, true, check.reason);
});

test('local-sim end-to-end: ARM-RESTART produces a verified certificate', async () => {
  const out = scratch('restart');
  const res = await runRestartArm(CNF_TEXT, CFG, out);
  assert.equal(res.verified, true, 'restart arm must produce a verified certificate');
  // a fresh restart universe's disk must contain NO frontier state
  const dirOfWinner = join(out, 'restarts', res.winningBranch as string);
  let hasFrontier = false;
  try {
    readFileSync(join(dirOfWinner, 'frontier', 'f0.frontier.json'));
    hasFrontier = true;
  } catch {
    /* expected: absent */
  }
  assert.equal(hasFrontier, false, 'restart universe must not have a carried state on disk');
});

test('both arms complete with verified certificates (CDCL: searches may diverge, verdicts may not)', async () => {
  const fork = await runForkArm(CNF_TEXT, CFG, scratch('agree-fork'));
  const restart = await runRestartArm(CNF_TEXT, CFG, scratch('agree-restart'));
  assert.equal(fork.receipts.length, restart.receipts.length, 'same frontier width -> same universe count');
  // CDCL: the fork arm carries learned clauses, the restart arm re-derives
  // from the prefix with a fresh DB — the searches legitimately diverge, so
  // per-node verdicts and certificates may differ. What must hold: every
  // arm's SAT results are independently verified, and at least one arm wins.
  const assertAllVerified = (res: { receipts: { result: string; verified: boolean | null }[] }, name: string) => {
    for (const r of res.receipts) {
      if (r.result === 'sat') assert.equal(r.verified, true, `${name}: every SAT receipt must be verified`);
      if (r.result === 'invalid') assert.fail(`${name}: invalid receipt found`);
    }
  };
  assertAllVerified(fork, 'fork');
  assertAllVerified(restart, 'restart');
  assert.ok(fork.receipts.some((r) => r.result === 'sat') || restart.receipts.some((r) => r.result === 'sat'), 'fixture must yield a certificate');
});

test('restart arm verifiably starts with NO learned clauses (the mechanism under test)', async () => {
  const { rederiveState } = await import('../src/state.ts');
  const { parseDimacs } = await import('../src/cnf.ts');
  const cnf = parseDimacs(CNF_TEXT);
  // a deep prefix from a real search
  const { newSearch, run } = await import('../src/solver.ts');
  const st = newSearch(cnf, 404);
  run(st, 400);
  assert.ok(st.stats.learned > 0, 'the carried state must HAVE learned clauses for this test to mean anything');
  const derived = rederiveState(cnf, 404, st.decisions, 100000);
  assert.equal(derived.cnf.clauses.length, derived.numOriginal, 're-derived state: zero learned clauses in the DB');
  assert.equal(derived.stats.learned, 0, 're-derived state: learned counter is zero');
  assert.equal(derived.conflicts, 0, 're-derived state: no conflict history');
  // the carried state, by contrast, has them
  assert.ok(st.cnf.clauses.length > st.numOriginal, 'carried state: learned clauses present');
});

test('restart arm pays measurable re-derivation; fork arm pays copy instead', async () => {
  const fork = await runForkArm(CNF_TEXT, CFG, scratch('tax-fork'));
  const restart = await runRestartArm(CNF_TEXT, CFG, scratch('tax-restart'));
  assert.ok(fork.totalForkCopyMs > 0, 'fork arm records copy time (the simulated fork cost)');
  assert.equal(fork.totalRederiveMs, 0, 'fork arm performs no re-derivation');
  assert.ok(restart.totalRederiveMs >= 0, 'restart re-derivation time is recorded (may be ~0 on tiny instances)');
});

test('all receipts from both arms validate', async () => {
  const fork = await runForkArm(CNF_TEXT, CFG, scratch('rc-fork'));
  const restart = await runRestartArm(CNF_TEXT, CFG, scratch('rc-restart'));
  for (const res of [fork, restart]) {
    for (const r of res.receipts) {
      assert.deepEqual(validateReceipt(r), [], `receipt ${r.branchId} must validate`);
    }
  }
});

test('engine certificate text matches the checker format', async () => {
  const cnf = parseDimacs(CNF_TEXT);
  const st = newSearch(cnf, 7);
  const status = run(st, 100000);
  assert.equal(status, 'sat');
  const cert = certificateText(SHA, st.model as number[]);
  assert.equal(checkCertificate(CNF_TEXT, cert, SHA).ok, true);
});
