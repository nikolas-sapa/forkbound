/**
 * Run receipts: one JSONL line per branch attempt, forkatlas-style —
 * append-only, self-describing, machine-checkable.
 *
 * The Boat run writes the same shape; only `sandboxId` becomes a real
 * `bx_*` id and `simulated: false`.
 */
export interface RunReceipt {
  schema: 'forkbound-receipt/1';
  runId: string;
  arm: 'fork' | 'restart';
  instanceSha256: string;
  seed: number;
  frontierWidth: number;
  branchId: string; // e.g. "fork-u0" or "restart-n3"
  frontierNodeId: string;
  frontierDepth: number;
  prefix: number[];
  sandboxId: string; // sim id locally; bx_* on Boat
  /** wall-clock for this branch, ms */
  startMs: number;
  endMs: number;
  wallMs: number;
  /** compute time, ms — the local estimate of VM-seconds */
  computeMs: number;
  /** ms spent re-deriving state from the prefix (restart arm; 0 for fork) */
  rederiveMs: number;
  /** ms spent copying state (fork arm local sim; 0 for restart) */
  forkCopyMs: number;
  /** propagation/decision counters carried in the state */
  stats: { nodes: number; props: number; learned: number; deleted: number; decisionsTaken: number };
  result: 'sat' | 'unsat' | 'timeout' | 'claim-lost' | 'invalid';
  /** sha256 of the certificate file, when result === 'sat' */
  certificateSha256: string | null;
  /** checker verdict on this branch's own certificate, when present */
  verified: boolean | null;
  simulated: boolean;
}

export function receiptToJson(r: RunReceipt): string {
  return JSON.stringify(r);
}

export function parseReceipt(line: string): RunReceipt {
  const r = JSON.parse(line) as RunReceipt;
  if (r.schema !== 'forkbound-receipt/1') throw new Error(`bad receipt schema: ${String(r.schema)}`);
  return r;
}

/** Compile-time-ish validation used by tests and by the aggregator. */
export function validateReceipt(r: RunReceipt): string[] {
  const errs: string[] = [];
  const req: (keyof RunReceipt)[] = [
    'schema',
    'runId',
    'arm',
    'instanceSha256',
    'seed',
    'frontierWidth',
    'branchId',
    'frontierNodeId',
    'frontierDepth',
    'prefix',
    'sandboxId',
    'startMs',
    'endMs',
    'wallMs',
    'computeMs',
    'rederiveMs',
    'forkCopyMs',
    'stats',
    'result',
    'certificateSha256',
    'verified',
    'simulated',
  ];
  for (const k of req) {
    if (r[k] === undefined) errs.push(`missing field: ${k}`);
  }
  if (r.schema !== 'forkbound-receipt/1') errs.push(`bad schema: ${String(r.schema)}`);
  if (r.arm !== 'fork' && r.arm !== 'restart') errs.push(`bad arm: ${String(r.arm)}`);
  if (r.wallMs !== r.endMs - r.startMs) errs.push('wallMs != endMs - startMs');
  if (r.result === 'sat' && typeof r.certificateSha256 !== 'string') errs.push('sat result must carry certificateSha256');
  if (r.result === 'sat' && r.verified !== true) errs.push('sat result must be verified');
  if (!/^[0-9a-f]{64}$/.test(r.instanceSha256)) errs.push('instanceSha256 not sha256 hex');
  return errs;
}
