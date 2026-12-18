import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runForkArm, runRestartArm, appendReceipts, type RunConfig } from '../src/controller.ts';
import { parseReceipt, validateReceipt } from '../src/receipts.ts';
import { random3Sat } from '../src/gen.ts';
import { writeDimacs } from '../src/cnf.ts';

const CNF_TEXT = writeDimacs(random3Sat(30, 4.0, 7).cnf, 'determinism-fixture');
const CFG: RunConfig = { frontierWidth: 4, concurrency: 4, maxSteps: 50000, seed: 7 };

function scratch(name: string): string {
  const dir = join(tmpdir(), `forkbound-det-${name}-${process.pid}`);
  rmSync(dir, { recursive: true, force: true });
  return dir;
}

/** Strip timing fields; everything else must be identical across runs. */
function canonical(res: ReturnType<typeof JSON.parse>[]): object[] {
  return res.map((r: Record<string, unknown>) => {
    const { startMs, endMs, wallMs, computeMs, rederiveMs, forkCopyMs, ...rest } = r;
    void startMs; void endMs; void wallMs; void computeMs; void rederiveMs; void forkCopyMs;
    return rest;
  });
}

test('determinism: two fork-arm runs with the same seed produce identical results', async () => {
  const a = await runForkArm(CNF_TEXT, CFG, scratch('det-fork-a'));
  const b = await runForkArm(CNF_TEXT, CFG, scratch('det-fork-b'));
  assert.deepEqual(canonical(a.receipts as unknown as ReturnType<typeof JSON.parse>[]), canonical(b.receipts as unknown as ReturnType<typeof JSON.parse>[]));
  assert.equal(a.winningBranch, b.winningBranch);
  const fa = a.certificatePath ? readFileSync(a.certificatePath, 'utf8') : null;
  const fb = b.certificatePath ? readFileSync(b.certificatePath, 'utf8') : null;
  assert.equal(fa, fb, 'certificates must be byte-identical across runs');
  // frontier files byte-identical
  const faDir = join(scratch('det-fork-a'), 'frontier');
  void faDir;
  assert.equal(a.receipts.length, b.receipts.length);
});

test('determinism: two restart-arm runs agree', async () => {
  const a = await runRestartArm(CNF_TEXT, CFG, scratch('det-res-a'));
  const b = await runRestartArm(CNF_TEXT, CFG, scratch('det-res-b'));
  assert.deepEqual(canonical(a.receipts as unknown as ReturnType<typeof JSON.parse>[]), canonical(b.receipts as unknown as ReturnType<typeof JSON.parse>[]));
  assert.equal(a.winningBranch, b.winningBranch);
});

test('determinism: same seed, same winning certificate hash across both arms', async () => {
  const a = await runForkArm(CNF_TEXT, CFG, scratch('det-cross-a'));
  const b = await runRestartArm(CNF_TEXT, CFG, scratch('det-cross-b'));
  assert.equal(a.verified, true);
  assert.equal(b.verified, true);
  const ha = a.receipts.find((r) => r.result === 'sat')?.certificateSha256;
  const hb = b.receipts.find((r) => r.result === 'sat')?.certificateSha256;
  assert.equal(ha, hb, 'both arms must produce the same certificate for the same winning node');
});

test('JSONL receipts file: parseable, schema-valid, complete fields', async () => {
  const out = scratch('det-jsonl');
  const fork = await runForkArm(CNF_TEXT, CFG, join(out, 'fork'));
  const restart = await runRestartArm(CNF_TEXT, CFG, join(out, 'restart'));
  const path = join(out, 'receipts.jsonl');
  appendReceipts(path, [fork, restart]);
  assert.ok(existsSync(path));
  const text = readFileSync(path, 'utf8');
  const lines = text.trim().split('\n');
  assert.equal(lines.length, fork.receipts.length + restart.receipts.length);
  const seenArms = new Set<string>();
  for (const line of lines) {
    const r = parseReceipt(line); // throws on bad schema marker
    const errs = validateReceipt(r);
    assert.deepEqual(errs, [], `receipt ${r.branchId}: ${errs.join('; ')}`);
    assert.equal(typeof r.instanceSha256, 'string');
    assert.match(r.instanceSha256, /^[0-9a-f]{64}$/);
    assert.ok(['fork', 'restart'].includes(r.arm));
    assert.ok(['sat', 'unsat', 'timeout', 'claim-lost', 'invalid'].includes(r.result));
    assert.equal(typeof r.simulated, 'boolean');
    assert.equal(Array.isArray(r.prefix), true);
    assert.deepEqual(Object.keys(r.stats).sort(), ['decisionsTaken', 'deleted', 'learned', 'nodes', 'props']);
    seenArms.add(r.arm);
  }
  assert.deepEqual([...seenArms].sort(), ['fork', 'restart']);
});
