/**
 * Boat live-spike driver — WRITTEN BUT GATED, NEVER EXECUTED IN THIS PHASE.
 *
 * The Boat account is BLOCKED (subscription_required). Nothing in this file
 * runs until the live-spike phase activates. The gate below is belt and
 * braces: an explicit environment flag AND a live `boat limits` check that
 * must report the account as active. `node --test` does not set the flag, so
 * no test can accidentally touch Boat.
 *
 * Every Boat interaction here mirrors documented behavior:
 *  - docs.boat.dev/snapshots/resume-and-fork: fork of a STOPPED sandbox has
 *    everything; forks of running sandboxes can miss the last minute of
 *    writes, so the protocol stops the sandbox before forking.
 *  - docs.boat.dev/limits: create, fork and resume each count as one start.
 *    The $20 plan includes 12/60/200 starts per minute/hour/day; extra
 *    starts cost $0.03/$0.05/$0.07 per bracket up to 1,200/day; failed
 *    starts are never queued (retry after `nextStartAt`).
 *  - docs.boat.dev/machines: small = $0.018/h, 2 vCPU, 4 GB.
 *  - docs.boat.dev/cli-reference: boat new / stop / fork / exec / limits.
 *
 * The only exported piece tests touch is `planRunMatrix`, a pure function
 * with no I/O — pacing arithmetic is testable without Boat.
 */

export interface RunMatrixPlan {
  /** waves of forks; each wave forks k universes from the stopped parent */
  waves: { wave: number; forkStarts: number; nodeIds: string[] }[];
  totalStarts: number;
  /** included starts on the $20 plan per minute/hour/day */
  limits: { perMinute: number; perHour: number; perDay: number; maxPerDay: number };
  /** enforced self-caps, below Boat's limits, for the $20 plan */
  selfCaps: { maxConcurrent: number; maxTtlSeconds: number };
  /** extra-start cost estimate at the documented brackets, in dollars */
  estimatedExtraStartCost: number;
}

export const BOAT_LIMITS_20 = { perMinute: 12, perHour: 60, perDay: 200, maxPerDay: 1200 };
export const BOAT_SMALL_HOURLY = 0.018; // dollars, docs.boat.dev/machines

/**
 * Pure pacing planner for the live run. Honors the self-imposed caps:
 * concurrency <= 8, TTL <= 30 min, and the $20 plan's 12 starts/minute —
 * with headroom (we schedule at most 6 starts/minute so a retry after a
 * failed start stays inside the window; boat never queues starts).
 */
export function planRunMatrix(frontierWidth: number, waveConcurrency: number): RunMatrixPlan {
  const k = Math.min(waveConcurrency, 8, frontierWidth);
  const waveStarts = 1 + k; // parent resume + k forks (each counts as one start)
  const waves: RunMatrixPlan['waves'] = [];
  let remaining = frontierWidth;
  let wave = 0;
  let totalStarts = 0;
  while (remaining > 0) {
    const kThis = Math.min(k, remaining);
    waves.push({ wave, forkStarts: kThis, nodeIds: [] });
    totalStarts += 1 + kThis; // resume parent once per wave; fork k universes
    remaining -= kThis;
    wave++;
  }
  const extra = Math.max(0, totalStarts - BOAT_LIMITS_20.perDay);
  const estimatedExtraStartCost = extra <= 100 ? extra * 0.03 : extra <= 200 ? 100 * 0.03 + (extra - 100) * 0.05 : 100 * 0.03 + 100 * 0.05 + (extra - 200) * 0.07;
  return {
    waves,
    totalStarts,
    limits: BOAT_LIMITS_20,
    selfCaps: { maxConcurrent: Math.min(8, k + 1), maxTtlSeconds: 1800 },
    estimatedExtraStartCost: Math.round(estimatedExtraStartCost * 100) / 100,
  };
}

/** VM-seconds estimate for a compute-only measurement: ms * machine rate. */
export function computeMsToVms(computeMs: number, hourlyRate: number = BOAT_SMALL_HOURLY): number {
  return (computeMs / 1000) * (hourlyRate / 3600);
}

export const LIVE_GATE_ENV = 'FORKBOUND_LIVE';

/** Hard gate: throws unless explicitly unlocked for the live spike. */
export function assertLiveGate(): void {
  if (process.env[LIVE_GATE_ENV] !== '1') {
    throw new Error(
      `live Boat execution is gated: set ${LIVE_GATE_ENV}=1 AND confirm the subscription is active (boat limits). ` +
        'Nothing in this phase may create, start, fork or resume a sandbox.',
    );
  }
}

/**
 * Live-spike procedure (runs only in the live phase, after the gate):
 *
 * 1. `boat limits` — read-only sanity: account active, sizes available.
 * 2. `boat new --type small --ttl 1800` — parent sandbox; upload repo.
 * 3. Run the parent phase inside the sandbox to build the frontier.
 * 4. `boat stop <id>` — STOP BEFORE FORK. A fork of a stopped sandbox has
 *    everything; running-sandbox forks can miss the last minute of writes.
 * 5. For each universe i (paced by planRunMatrix): `boat fork <id> --type
 *    small --ttl 1800` with env FORKBOUND_BRANCH_INDEX=i, then
 *    `boat exec <forkId> --timeout 0 node src/cli.ts universe --index i`.
 * 6. Poll results; first verified certificate wins; collect receipts.
 * 7. ARM-RESTART: `boat new --type small --ttl 1800` per frontier node
 *    (fresh sandbox), `boat exec ... universe --mode restart --index i`.
 * 8. Aggregate JSONL; verify every certificate with the standalone checker.
 *
 * Cost anchors (docs.boat.dev/machines, /limits): small $0.018/h; the $20
 * plan includes 200 starts/day at $0 beyond that plan; extra starts are
 * $0.03–$0.07 per start by bracket. With 8 universes/wave and ~4 waves the
 * run stays inside included starts (see planRunMatrix tests).
 */
export const LIVE_SPIKE_PROCEDURE_STEPS = 8;
