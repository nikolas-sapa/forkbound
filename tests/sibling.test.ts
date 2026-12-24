/**
 * Sibling-branch frontier tests (the upgrade from same-trajectory checkpoints
 * to genuinely divergent subtrees — DESIGN.md §8, sibling run).
 *
 * What each test pins down:
 *  1. the sibling parent phase produces W parks that are pairwise DISJOINT
 *     (every pair disagrees on an assigned variable) and internally coherent
 *     (each park round-trips through serialize/deserialize);
 *  2. the sibling parent phase is deterministic: two runs, byte-identical
 *     manifests and park files;
 *  3. sibling branches are genuinely DIVERGENT: fork universes resumed from
 *     two different sibling parks do different amounts of work (the
 *     trajectory parks could never show this — they are the same computation
 *     at different offsets).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { deserializeState } from '../src/state.ts';
import { parseDimacs } from '../src/cnf.ts';

const CLI = fileURLToPath(new URL('../src/cli.ts', import.meta.url));

function scratch(name: string): string {
  const dir = join(tmpdir(), `forkbound-sibling-${name}-${process.pid}`);
  rmSync(dir, { recursive: true, force: true });
  return dir;
}

function runParent(dir: string, extra: string[] = []): unknown {
  execFileSync(process.execPath, [CLI, 'parent', '--sibling', '--dir', dir, '--n', '60', '--alpha', '4.1', '--seed', '11', '--sibling-steps', '500', ...extra], { stdio: 'pipe' });
  return JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
}

test('sibling parent phase: 8 pairwise-disjoint, round-trippable parks', () => {
  const dir = scratch('disjoint');
  const m = runParent(dir) as { mode: string; siblingDisjoint: boolean; width: number; nodes: { nodeId: string; prefix: number[]; depth: number; learned: number }[] };
  assert.equal(m.mode, 'sibling');
  assert.equal(m.siblingDisjoint, true, 'parks must be pairwise disjoint (verified pairwise by the parent phase)');
  assert.equal(m.width, 8);
  const cnf = parseDimacs(readFileSync(join(dir, 'instance.cnf'), 'utf8'));
  const seenPrefixes = new Set<string>();
  for (const nd of m.nodes) {
    const st = deserializeState(readFileSync(join(dir, 'frontier', `${nd.nodeId}.frontier.json`), 'utf8'), cnf);
    assert.equal(st.decisions.length, nd.depth, `round-trip preserves decision depth for ${nd.nodeId}`);
    assert.equal(st.stats.learned, nd.learned, `round-trip preserves learned count for ${nd.nodeId}`);
    seenPrefixes.add(nd.prefix.join(','));
  }
  assert.equal(seenPrefixes.size, 8, 'all 8 decision prefixes distinct');
});

test('sibling parent phase is deterministic: byte-identical parks across runs', () => {
  const d1 = scratch('det1');
  const d2 = scratch('det2');
  runParent(d1);
  runParent(d2);
  const m1 = readFileSync(join(d1, 'manifest.json'), 'utf8');
  const m2 = readFileSync(join(d2, 'manifest.json'), 'utf8');
  assert.equal(m1, m2, 'manifests byte-identical');
  for (let i = 0; i < 8; i++) {
    const p1 = readFileSync(join(d1, 'frontier', `t${i}.frontier.json`));
    const p2 = readFileSync(join(d2, 'frontier', `t${i}.frontier.json`));
    assert.deepEqual(p1, p2, `park t${i} byte-identical across runs`);
  }
});

test('sibling branches diverge: fork universes from two parks do different work', () => {
  const dir = scratch('diverge');
  runParent(dir);
  const env = (i: number) => ({
    ...process.env,
    FORKBOUND_ROLE: 'universe',
    FORKBOUND_SANDBOX_ID: 'local-sim',
    FORKBOUND_RUN_ID: 'sibling-test',
    FORKBOUND_SEED: '11',
    FORKBOUND_WIDTH: '8',
    FORKBOUND_BRANCH_INDEX: String(i),
  });
  const results: { i: number; nodes: number; verdict: string }[] = [];
  for (const i of [0, 7]) {
    const out = execFileSync(process.execPath, [
      '--max-old-space-size=2048',
      CLI, 'universe', 'fork', '--dir', dir, '--max-steps', '2000000',
    ], { env: env(i), stdio: 'pipe', cwd: dir });
    const line = out.toString().trim().split('\n').pop() as string;
    const nodes = Number(line.match(/nodes=(\d+)/)?.[1]);
    const verdict = line.match(/verdict=(\w+)/)?.[1] as string;
    results.push({ i, nodes, verdict });
  }
  // both must complete and verify; and their work must differ — the property
  // the same-trajectory parks mathematically cannot exhibit
  for (const r of results) assert.equal(r.verdict, 'sat', `branch t${r.i} must reach sat`);
  assert.notEqual(results[0].nodes, results[1].nodes, 'different subtrees must do different work');
});
