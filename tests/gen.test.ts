import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDimacs, writeDimacs, DimacsError } from '../src/cnf.ts';
import { random3Sat, ramseyK5, instanceToDimacs } from '../src/gen.ts';
import { newSearch, run } from '../src/solver.ts';
import { checkCertificate } from '../src/checker.ts';
import { certificateText } from '../src/controller.ts';
import { createHash } from 'node:crypto';

test('generator: every clause has 3 distinct, non-tautological literals in range', () => {
  const inst = random3Sat(50, 4.2, 123);
  assert.equal(inst.cnf.clauses.length, Math.round(4.2 * 50));
  for (const c of inst.cnf.clauses) {
    assert.equal(c.length, 3);
    const set = new Set(c);
    assert.equal(set.size, 3, 'no duplicate literals');
    for (const l of c) {
      assert.ok(Math.abs(l) >= 1 && Math.abs(l) <= 50);
      assert.ok(!set.has(-l), 'no tautologies');
    }
  }
});

test('generator: deterministic for the same seed', () => {
  const a = instanceToDimacs(random3Sat(40, 4.1, 9));
  const b = instanceToDimacs(random3Sat(40, 4.1, 9));
  assert.equal(a, b);
  assert.notEqual(a, instanceToDimacs(random3Sat(40, 4.1, 10)));
});

test('DIMACS parser round-trips its own output', () => {
  const inst = random3Sat(25, 4.0, 5);
  const text = instanceToDimacs(inst);
  const parsed = parseDimacs(text);
  assert.equal(parsed.n, 25);
  assert.deepEqual(parsed.clauses, inst.cnf.clauses);
});

test('DIMACS parser rejects malformed input', () => {
  assert.throws(() => parseDimacs('p cnf\n1 0\n'), DimacsError);
  assert.throws(() => parseDimacs('1 0\n'), DimacsError); // no header
  assert.throws(() => parseDimacs('p cnf 2 1\n1 5 0\n'), DimacsError); // out of range
  assert.throws(() => parseDimacs('p cnf 3 2\n1 2 0\n'), DimacsError); // count mismatch
});

test('ramsey-k5 encoder: K6 coloring instance parses and is small enough to smoke', () => {
  // K6: 15 edges, C(6,5)=6 subsets, 12 clauses. Known: R(5,5) > 6 trivially.
  const inst = ramseyK5(6);
  assert.equal(inst.cnf.n, 15);
  assert.equal(inst.cnf.clauses.length, 12);
  const text = instanceToDimacs(inst);
  const cnf = parseDimacs(text);
  const st = newSearch(cnf, 1);
  assert.equal(run(st, 100000), 'sat');
  const sha = createHash('sha256').update(text).digest('hex');
  const cert = certificateText(sha, st.model as number[]);
  const check = checkCertificate(text, cert, sha);
  assert.equal(check.ok, true, check.reason);
});

test('ramsey-k5 encoder: K7 instance is satisfiable with a checkable certificate', () => {
  // K7: 21 edges, C(7,5)=21 subsets, 42 clauses. A coloring exists (R(5,5) > 7).
  const inst = ramseyK5(7);
  const text = instanceToDimacs(inst);
  const cnf = parseDimacs(text);
  const st = newSearch(cnf, 2);
  const status = run(st, 200000);
  assert.equal(status, 'sat', 'K7 must admit a valid 2-coloring');
  const sha = createHash('sha256').update(text).digest('hex');
  const check = checkCertificate(text, certificateText(sha, st.model as number[]), sha);
  assert.equal(check.ok, true, check.reason);
});
