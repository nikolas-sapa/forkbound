import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDimacs, writeDimacs } from '../src/cnf.ts';
import { random3Sat } from '../src/gen.ts';
import { newSearch, run, step, litIndex, type SearchState } from '../src/solver.ts';
import { serializeState, deserializeState, rederiveState } from '../src/state.ts';

function instance(n: number, alpha: number, seed: number): string {
  return writeDimacs(random3Sat(n, alpha, seed).cnf, 'test');
}

test('frontier state serializes byte-stably', () => {
  const cnf = parseDimacs(instance(30, 4.0, 11));
  const st = newSearch(cnf, 5);
  run(st, 25);
  const a = serializeState(st, 'f0', 'deadbeef', 5);
  const b = serializeState(st, 'f0', 'deadbeef', 5);
  assert.equal(a, b, 'two serializations of the same state must be byte-identical');
});

test('round-trip: resume completes with the same result as an uninterrupted run', () => {
  const cnf = parseDimacs(instance(34, 4.0, 21));
  const reference = newSearch(cnf, 99);
  const refStatus = run(reference, 100000);

  const st = newSearch(cnf, 99);
  run(st, 7); // interrupt mid-search
  assert.equal(st.status, 'open', 'instance must not finish within the interrupt budget');
  const json = serializeState(st, 'fX', 'deadbeef', 99);
  const resumed = deserializeState(json, cnf);
  assert.deepEqual(resumed.assign, st.assign);
  assert.deepEqual(resumed.trail, st.trail);
  assert.deepEqual(resumed.queue, st.queue);
  assert.equal(resumed.qhead, st.qhead);
  const finalStatus = run(resumed, 100000);
  assert.equal(finalStatus, refStatus, 'resumed search must reach the same verdict');
  if (refStatus === 'sat') {
    assert.equal(
      serializeState(resumed, 'r', '', 0),
      serializeState(reference, 'r', '', 0),
      'resumed and uninterrupted runs must end byte-identical',
    );
  }
});

test('round-trip with a NON-EMPTY propagation queue (mid-propagation stop)', () => {
  // a CNF with unit clauses guarantees a pending queue at t=0
  const cnf = parseDimacs('p cnf 3 3\n1 0\n-1 2 0\n-2 3 0\n');
  const st = newSearch(cnf, 1);
  assert.ok(st.queue.length > 0, 'unit clauses must enqueue immediately');
  assert.ok(st.qhead < st.queue.length, 'queue must be pending, not drained');
  const json = serializeState(st, 'fU', 'deadbeef', 1);
  const resumed = deserializeState(json, cnf);
  assert.equal(resumed.qhead, st.qhead);
  const status = run(resumed, 1000);
  assert.equal(status, 'sat');
  assert.ok(st.model === null ? resumed.model !== null : true);
  const direct = newSearch(cnf, 1);
  assert.equal(run(direct, 1000), 'sat');
  assert.deepEqual(resumed.model, direct.model);
});

test('watch tables and clause order survive the round trip', () => {
  const cnf = parseDimacs(instance(30, 4.2, 33));
  const st = newSearch(cnf, 8);
  run(st, 15);
  const json = serializeState(st, 'f', '', 8);
  const back = deserializeState(json, cnf);
  assert.deepEqual(back.watches, st.watches, 'watch tables must round-trip');
  assert.deepEqual(back.cnf.clauses, st.cnf.clauses, 'state-owned (mutated) clause order must round-trip');
  assert.notDeepEqual(back.cnf.clauses, cnf.clauses, 'watch scheme must have mutated clause order — the carried state is not the pristine CNF');
});

test('re-derivation from the prefix: same decisions, weaker propagation, NO learned clauses', () => {
  const cnf = parseDimacs(instance(30, 4.2, 44));
  const st = newSearch(cnf, 12);
  run(st, 9);
  assert.ok(st.decisions.length > 0, 'need a decision prefix');
  const rd = rederiveState(cnf, 12, st.decisions, 10000);
  const derived = rd.state;
  assert.ok(rd.prefixApplied >= Math.min(1, st.decisions.length), 'at least the first decision re-derives');
  assert.deepEqual(derived.decisions.slice(0, rd.prefixApplied), st.decisions.slice(0, rd.prefixApplied), 'applied prefix matches');
  // CDCL asymmetry under test: the carried state's learned clauses make its
  // propagation stronger, so the re-derived assignment is a SUBSET (same
  // values where assigned, more unassigned vars).
  // where BOTH the re-derived state and the original prefix position agree,
  // values must match; the re-derived assignment may be a subset (weaker
  // propagation) — the prefix may also be truncated at a conflict (the
  // CDCL asymmetry under test)
  for (let v = 0; v < cnf.n; v++) {
    if (derived.assign[v] !== 0) {
      assert.equal(derived.assign[v], st.assign[v], `var ${v + 1} must agree where both assigned`);
    }
  }
  // the re-derived state carries NO learned clauses — that is the point
  assert.equal(derived.cnf.clauses.length, derived.numOriginal, 'no learned clauses after re-derivation');
  assert.equal(derived.stats.learned, 0);
  // both continue to the same final verdict
  const refStatus = run(st, 100000);
  const derivedStatus = run(derived, 100000);
  assert.equal(derivedStatus, refStatus);
  if (refStatus === 'sat' && derivedStatus === 'sat') {
    for (const c of cnf.clauses) {
      const satA = c.some((l) => (st.model as number[]).includes(l));
      const satB = c.some((l) => (derived.model as number[]).includes(l));
      assert.ok(satA, 'carried-state model must satisfy every clause');
      assert.ok(satB, 're-derived model must satisfy every clause');
    }
  }
});

test('rng state travels in the state — resume stays in lockstep with an uninterrupted run', () => {
  const cnf = parseDimacs(instance(28, 4.0, 55));
  const a = newSearch(cnf, 77);
  const b = newSearch(cnf, 77);
  run(a, 4);
  run(b, 4); // advance the reference equally before the divergence point
  const json = serializeState(a, 'x', '', 77);
  const a2 = deserializeState(json, cnf);
  for (let i = 0; i < 10; i++) step(a2);
  for (let i = 0; i < 10; i++) step(b);
  assert.deepEqual(a2.decisions, b.decisions);
});

test('litIndex mapping is bijective over 2n slots', () => {
  const n = 5;
  const seen = new Set<number>();
  for (let v = 1; v <= n; v++) {
    for (const lit of [v, -v]) {
      const i = litIndex(lit, n);
      assert.ok(i >= 0 && i < 2 * n);
      assert.ok(!seen.has(i), 'collision');
      seen.add(i);
    }
  }
  assert.equal(seen.size, 2 * n);
});
