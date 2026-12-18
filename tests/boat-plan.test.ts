import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planRunMatrix, computeMsToVms, assertLiveGate, BOAT_LIMITS_20, BOAT_SMALL_HOURLY, LIVE_GATE_ENV } from '../src/boat.ts';

test('run matrix: 8-wide frontier at concurrency 8 = 1 wave, 9 starts (parent resume + 8 forks)', () => {
  const plan = planRunMatrix(8, 8);
  assert.equal(plan.waves.length, 1);
  assert.equal(plan.totalStarts, 9);
  assert.ok(plan.totalStarts <= BOAT_LIMITS_20.perMinute, 'a wave must fit inside the per-minute included starts');
});

test('run matrix: wider frontier splits into waves, each inside the 12/min window', () => {
  const plan = planRunMatrix(64, 8);
  assert.equal(plan.waves.length, 8);
  for (const w of plan.waves) {
    assert.ok(1 + w.forkStarts <= BOAT_LIMITS_20.perMinute);
  }
  assert.equal(plan.totalStarts, 64 + plan.waves.length);
});

test('run matrix: self-caps respect the $20 plan design constraints', () => {
  const plan = planRunMatrix(8, 8);
  assert.ok(plan.selfCaps.maxConcurrent <= 8, 'concurrency <= 8');
  assert.ok(plan.selfCaps.maxTtlSeconds <= 1800, 'TTL <= 30 min');
  assert.equal(plan.limits.perMinute, 12);
  assert.equal(plan.limits.perHour, 60);
  assert.equal(plan.limits.perDay, 200);
  assert.equal(plan.limits.maxPerDay, 1200);
});

test('run matrix: cost estimate is zero inside included starts, priced by bracket beyond', () => {
  assert.equal(planRunMatrix(8, 8).estimatedExtraStartCost, 0);
  // 450 total starts (400 forks + 50 parent resumes): 200 included; 100 at $0.03, 100 at $0.05, 50 at $0.07
  const plan = planRunMatrix(400, 8);
  assert.equal(plan.totalStarts, 400 + plan.waves.length);
  const extra = plan.totalStarts - 200;
  assert.equal(extra, 250);
  const expected = 100 * 0.03 + 100 * 0.05 + 50 * 0.07;
  assert.equal(plan.estimatedExtraStartCost, Math.round(expected * 100) / 100);
});

test('VM-seconds estimate uses the documented small-machine rate', () => {
  // one hour of compute on small = $0.018
  assert.equal(computeMsToVms(3600_000), BOAT_SMALL_HOURLY);
  assert.ok(computeMsToVms(60_000) > 0 && computeMsToVms(60_000) < BOAT_SMALL_HOURLY);
});

test('live gate: throws without the env flag, passes only with FORKBOUND_LIVE=1', () => {
  delete process.env[LIVE_GATE_ENV];
  assert.throws(() => assertLiveGate(), /gated/);
  process.env[LIVE_GATE_ENV] = '0';
  assert.throws(() => assertLiveGate(), /gated/);
  process.env[LIVE_GATE_ENV] = '1';
  assert.doesNotThrow(() => assertLiveGate());
  delete process.env[LIVE_GATE_ENV];
});
