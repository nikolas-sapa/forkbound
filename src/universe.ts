/**
 * The universe worker: runs INSIDE a sandbox (fork or fresh), claims one
 * frontier node, and drives it to a verdict.
 *
 * ARM-FORK  (`--mode fork`):    this sandbox is a fork of the stopped parent;
 *                               the frontier state file is on its own disk.
 * ARM-RESTART (`--mode restart`): this sandbox is fresh; it receives ONLY the
 *                               decision prefix (env FORKBOUND_PREFIX) and the
 *                               instance file, and re-derives from scratch —
 *                               the learned-clause DB deliberately starts empty.
 *
 * Environment contract (set by the orchestrator):
 *   FORKBOUND_ROLE=universe          required — refuses to run without it
 *   FORKBOUND_BRANCH_INDEX=i         which frontier node this universe owns
 *   FORKBOUND_PREFIX=1,-2,3,...      restart mode only: the decision prefix
 *   FORKBOUND_SANDBOX_ID=bx_...      recorded into the receipt
 *
 * Outputs (under --dir):
 *   results/<mode>-u<index>.cert         the certificate (when SAT)
 *   results/<mode>-u<index>.receipt.json the receipt (simulated: false)
 *   claims/<nodeId>.claim                atomic O_EXCL claim (race protocol)
 *
 * This command never talks to the Boat API — the orchestrator drives the
 * sandbox lifecycle. It is gated on FORKBOUND_ROLE so it cannot run by
 * accident, but it spends nothing by itself.
 */
import { mkdirSync, writeFileSync, existsSync, readFileSync, openSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { hostname } from 'node:os';
import { parseDimacs } from './cnf.ts';
import { run, type SearchState } from './solver.ts';
import { deserializeState, rederiveState } from './state.ts';
import { checkCertificate } from './checker.ts';
import type { RunReceipt } from './receipts.ts';
import { createHash } from 'node:crypto';

export function runUniverseCli(argv: string[]): number {
  if (process.env.FORKBOUND_ROLE !== 'universe') {
    console.error('refusing: FORKBOUND_ROLE=universe not set (this command runs inside a sandbox, driven by the orchestrator)');
    return 3;
  }
  const idx = Number(process.env.FORKBOUND_BRANCH_INDEX ?? '-1');
  if (!Number.isInteger(idx) || idx < 0) {
    console.error('refusing: FORKBOUND_BRANCH_INDEX missing');
    return 3;
  }
  const mode = argv[0] === 'restart' ? 'restart' : argv[0] === 'fork' ? 'fork' : null;
  if (!mode) {
    console.error('usage: universe fork|restart --dir <dir> [--max-steps N]');
    return 2;
  }
  const getArg = (name: string, def?: string): string | undefined => {
    const i = argv.indexOf(name);
    return i >= 0 && i + 1 < argv.length ? argv[i + 1] : def;
  };
  const dir = getArg('--dir', '.') as string;
  const maxSteps = Number(getArg('--max-steps', '1500000'));
  const nodeId = `t${idx}`;
  const branchId = `${mode}-u${idx}`;
  const sandboxId = process.env.FORKBOUND_SANDBOX_ID ?? `unknown-${hostname()}`;

  const t0 = performance.now();
  const startMs = Date.now();
  mkdirSync(join(dir, 'results'), { recursive: true });
  mkdirSync(join(dir, 'claims'), { recursive: true });

  // atomic claim (race protocol); namespaced by mode so a fork universe and
  // a restart universe parked on the same disk (tests, dry runs) don't collide
  const claimPath = join(dir, 'claims', `${mode}-${nodeId}.claim`);
  try {
    const fd = openSync(claimPath, 'wx');
    writeFileSync(fd, `${sandboxId} ${new Date().toISOString()}`);
    closeSync(fd);
  } catch {
    console.error(`claim lost for ${nodeId} — another universe owns it`);
    return 4;
  }

  const cnfText = readFileSync(join(dir, 'instance.cnf'), 'utf8');
  const instanceSha256 = createHash('sha256').update(cnfText).digest('hex');

  let rederiveMs = 0;
  let prefixApplied = 0;
  let inputPrefix: number[] | null = null; // the prefix AS GIVEN (receipts must record the input, not post-run state)
  let st: SearchState;
  if (mode === 'fork') {
    const frontierPath = join(dir, 'frontier', `${nodeId}.frontier.json`);
    if (!existsSync(frontierPath)) {
      console.error(`fork universe: no frontier state at ${frontierPath}`);
      return 5;
    }
    st = deserializeState(readFileSync(frontierPath, 'utf8'), parseDimacs(cnfText));
  } else {
    const prefixEnv = process.env.FORKBOUND_PREFIX;
    if (!prefixEnv) {
      console.error('restart universe: FORKBOUND_PREFIX missing');
      return 5;
    }
    const prefix = prefixEnv.split(',').map((s) => parseInt(s.trim(), 10));
    inputPrefix = [...prefix];
    if (prefix.some((x) => !Number.isInteger(x) || x === 0)) {
      console.error('restart universe: bad FORKBOUND_PREFIX');
      return 5;
    }
    const r0 = performance.now();
    const rd = rederiveState(parseDimacs(cnfText), 0, prefix, maxSteps);
    st = rd.state;
    prefixApplied = rd.prefixApplied;
    rederiveMs = performance.now() - r0;
    // Invariant: the restart universe CARRIES no learned clauses. It may have
    // learned at most ONE clause itself — from resolving a conflict hit while
    // forcing the prefix (a CDCL prefix is only consistent together with the
    // learned context; see DESIGN.md). Anything more means carried state
    // leaked in.
    if (st.stats.learned > 1 || (st.stats.learned === 1 && rd.prefixApplied === prefix.length)) {
      console.error('restart universe invariant violated: carried learned clauses detected');
      return 6;
    }
  }

  const handoffDepth = mode === 'restart' ? prefixApplied : st.decisions.length;
  const status = run(st, maxSteps);
  const endMs = Date.now();
  const wallMs = Math.round(performance.now() - t0);

  let result: RunReceipt['result'];
  let certificateSha256: string | null = null;
  let verified: boolean | null = null;
  let certPath: string | null = null;
  if (status === 'sat') {
    result = 'sat';
    const model = (st.model as number[]).slice().sort((a, b) => Math.abs(a) - Math.abs(b));
    const cert = `c forkbound certificate\nc instance-sha256 ${instanceSha256}\ns SAT\nv ${model.join(' ')} 0\n`;
    certPath = join(dir, 'results', `${branchId}.cert`);
    writeFileSync(certPath, cert);
    certificateSha256 = createHash('sha256').update(cert).digest('hex');
    const check = checkCertificate(cnfText, cert, instanceSha256);
    verified = check.ok;
    if (!check.ok) {
      result = 'invalid';
      console.error(`SELF-CHECK FAILED: ${check.reason}`);
    }
  } else if (status === 'unsat') {
    result = 'unsat';
  } else {
    result = 'timeout';
  }

  const receipt: RunReceipt = {
    schema: 'forkbound-receipt/1',
    runId: process.env.FORKBOUND_RUN_ID ?? 'live',
    arm: mode,
    instanceSha256,
    seed: Number(process.env.FORKBOUND_SEED ?? '0'),
    frontierWidth: Number(process.env.FORKBOUND_WIDTH ?? '0'),
    branchId,
    frontierNodeId: nodeId,
    frontierDepth: handoffDepth,
    // For restart, record the prefix AS GIVEN. (st.decisions after the run is
    // the post-backjump decision stack — recording that here was a bug found
    // in the 2026-12-22 live run: it made receipts look like the restart arm
    // used different prefixes than the fork arm, when it did not.)
    prefix: mode === 'restart' ? (inputPrefix ?? []) : JSON.parse(readFileSync(join(dir, 'frontier', `${nodeId}.frontier.json`), 'utf8')).prefix,
    sandboxId,
    startMs,
    endMs,
    wallMs,
    computeMs: Math.max(0, wallMs - Math.round(rederiveMs)),
    rederiveMs: Math.round(rederiveMs),
    forkCopyMs: 0, // measured by the orchestrator (stop->fork->ready), not by the universe
    stats: { ...st.stats },
    result,
    certificateSha256,
    verified,
    simulated: false,
  };
  writeFileSync(join(dir, 'results', `${branchId}.receipt.json`), JSON.stringify(receipt, null, 2));
  console.log(`${branchId} verdict=${result} verified=${verified} wallMs=${wallMs} nodes=${st.stats.nodes} learned=${st.stats.learned}${certPath ? ' cert=' + certPath : ''}`);
  return result === 'invalid' ? 7 : 0;
}
