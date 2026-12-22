/**
 * The run controller: frontier construction and the two arms.
 *
 * Parent phase (identical for both arms, deterministic): run the search in
 * frontier-collection mode until `frontierWidth` fully-resumable states sit
 * on disk. Each frontier node is a full search state at a decision frontier —
 * trail, propagation queue, watch tables, clause order, PRNG state.
 *
 * ARM-FORK (local sim of Boat): "fork" = copying the frontier-state directory
 * into k branch directories, mimicking a Boat fork copying the disk
 * (docs.boat.dev/snapshots/resume-and-fork: a fork of a STOPPED sandbox has
 * everything). The parent counts as stopped: the parent phase finished and
 * wrote every state atomically (tmp + rename) before any fork. Each branch
 * universe claims one frontier node (atomic O_EXCL claim file — the protocol
 * a real sandbox would run against its own disk copy) and resumes the FULL
 * carried state to completion.
 *
 * ARM-RESTART: a fresh directory per branch holds ONLY the CNF. The universe
 * re-derives the state from the decision prefix (forces each decision, re-runs
 * propagation from an empty queue, rebuilds watch tables by scanning all
 * clauses) and then searches to completion. That re-derivation is exactly the
 * work a fresh sandbox pays and a fork inherits for free.
 *
 * Certificates found in any universe are verified by the standalone checker
 * (src/checker.ts) before they count. A result is a claim until VERIFIED.
 */
import { mkdirSync, writeFileSync, openSync, closeSync, existsSync, readFileSync, readdirSync, copyFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { Cnf } from './cnf.ts';
import { parseDimacs } from './cnf.ts';
import { newSearch, step, run, cloneState, propagate, type SearchState, type Status } from './solver.ts';
import {
  serializeState,
  deserializeState,
  writeFrontierNode,
  rederiveState,
  type FrontierNode,
} from './state.ts';
import { checkCertificate } from './checker.ts';
import { validateReceipt, type RunReceipt } from './receipts.ts';
import { fnv1a } from './rng.ts';

export interface RunConfig {
  /** number of open frontier states to collect before forking */
  frontierWidth: number;
  /** if set: park a snapshot every `parkEverySteps` search steps along the
   *  parent trajectory (deep handoffs, learned DB carried) instead of the
   *  breadth-first decision-frontier split */
  parkEverySteps?: number;
  /** universes per fork wave (Boat run matrix caps concurrency <= 8) */
  concurrency: number;
  /** step budget per universe */
  maxSteps: number;
  seed: number;
}

/**
 * Trajectory-park variant: instead of parking at decision-frontier breadth,
 * run the parent search and park a full state snapshot every `parkEvery`
 * search steps, until `width` snapshots exist. This measures the REAL carry:
 * each snapshot carries everything learned up to that point (VSIDS
 * activities, learned-clause DB), and the restart arm re-derives the same
 * prefix without it.
 */
export function buildFrontierTrajectory(cnf: Cnf, seed: number, width: number, parkEvery: number, maxSteps: number): { parked: { nodeId: string; state: SearchState }[]; parentSteps: number } {
  const st = newSearch(cnf, seed);
  const parked: { nodeId: string; state: SearchState }[] = [];
  let steps = 0;
  while (parked.length < width && steps < maxSteps) {
    // advance until the next park point or terminal
    if (st.status !== 'open') break;
    step(st);
    steps++;
    if (steps % parkEvery === 0) {
      parked.push({ nodeId: `t${parked.length}`, state: cloneState(st) });
    }
  }
  void maxSteps;
  return { parked, parentSteps: steps };
}

export interface ArmResult {
  runId: string;
  arm: 'fork' | 'restart';
  wallMs: number;
  receipts: RunReceipt[];
  winningBranch: string | null;
  certificatePath: string | null;
  verified: boolean;
  totalComputeMs: number;
  totalRederiveMs: number;
  totalForkCopyMs: number;
}

export interface FrontierBuildResult {
  frontier: { nodeId: string; depth: number; prefix: number[]; state: SearchState }[];
  resolved: { status: Status; depth: number; prefix: number[] }[];
  parentSteps: number;
  parentFoundSat: boolean;
}

/**
 * Parent phase: each split turns one open search state into two (the two
 * polarities of the chosen decision, both taken AND propagated, both
 * restricted to their own subtree); terminal states are resolved and
 * recorded. Repeat until exactly `width` open states remain: that is the
 * frontier. Every state is a full, resumable search state — trail, levels,
 * watch tables, clause order, PRNG state — not an assignment prefix.
 */
export function buildFrontier(cnf: Cnf, seed: number, width: number, maxSteps: number): FrontierBuildResult {
  const root = newSearch(cnf, seed);
  const work: SearchState[] = [root];
  const frontier: FrontierBuildResult['frontier'] = [];
  const resolved: FrontierBuildResult['resolved'] = [];
  let parentSteps = 0;
  let counter = 0;
  let parentFoundSat = false;

  while (work.length < width && work.length > 0) {
    const st = work.shift() as SearchState;
    let steps = 0;
    let split = false;
    while (st.status === 'open' && steps < maxSteps) {
      const before = st.decisions.length;
      step(st);
      steps++;
      parentSteps++;
      if (st.status !== 'open') break;
      if (st.decisions.length > before) {
        // decision taken and propagated: `st` is the "+" child; build the
        // "-" sibling (same state, opposite polarity forced) as an
        // independent universe state.
        const lit = st.decisions[st.decisions.length - 1];
        const sib = beforeDecision(st);
        forceDecision(sib, -lit);
        propagate(sib, sib.trailLim.length);
        if (sib.status === 'open') {
          work.push(st);
          work.push(sib);
        } else {
          resolved.push({ status: sib.status, depth: sib.decisions.length, prefix: [...sib.decisions] });
          if (sib.status === 'sat') parentFoundSat = true;
          work.push(st);
        }
        split = true;
        break;
      }
    }
    if (split) continue;
    if (st.status === 'open' && steps >= maxSteps) {
      // budget spent without a decision boundary: park it as frontier anyway
      frontier.push({ nodeId: `f${counter++}`, depth: st.decisions.length, prefix: [...st.decisions], state: st });
    } else if (st.status !== 'open') {
      resolved.push({ status: st.status, depth: st.decisions.length, prefix: [...st.decisions] });
      if (st.status === 'sat') parentFoundSat = true;
    }
  }
  // remaining open states are the frontier
  for (const st of work) {
    if (st.status === 'open') {
      frontier.push({ nodeId: `f${counter++}`, depth: st.decisions.length, prefix: [...st.decisions], state: st });
    }
  }
  return { frontier, resolved, parentSteps, parentFoundSat };
}

/** State with the last decision and its effects rolled back (for the sibling). */
function beforeDecision(st: SearchState): SearchState {
  const copy = cloneState(st);
  const lim = copy.trailLim[copy.trailLim.length - 1];
  for (let i = lim; i < copy.trail.length; i++) {
    copy.assign[Math.abs(copy.trail[i]) - 1] = 0;
    copy.level[Math.abs(copy.trail[i]) - 1] = -1;
  }
  copy.trail.length = lim;
  copy.trailLim.pop();
  copy.decisions.pop();
  copy.queue.length = copy.qhead = 0;
  copy.stats.nodes--;
  copy.stats.decisionsTaken--;
  return copy;
}

/** Force a decision (as a fresh machine re-deriving, or a fork claiming its node). */
function forceDecision(st: SearchState, lit: number): void {
  st.trailLim.push(st.trail.length);
  st.decisions.push(lit);
  st.stats.nodes++;
  st.stats.decisionsTaken++;
  st.assign[Math.abs(lit) - 1] = lit > 0 ? 1 : -1;
  st.level[Math.abs(lit) - 1] = st.trailLim.length;
  st.trail.push(lit);
  st.queue.push(lit);
}

/** Atomic claim file (O_EXCL): the cross-universe race protocol. */
export function claimNode(claimsDir: string, nodeId: string, owner: string): boolean {
  mkdirSync(claimsDir, { recursive: true });
  const path = join(claimsDir, `${nodeId}.claim`);
  try {
    const fd = openSync(path, 'wx');
    writeFileSync(fd, owner);
    closeSync(fd);
    return true;
  } catch {
    return false;
  }
}

export function certificateText(instanceSha256: string, model: number[]): string {
  const lits = [...model].sort((a, b) => Math.abs(a) - Math.abs(b));
  return `c forkbound certificate\nc instance-sha256 ${instanceSha256}\ns SAT\nv ${lits.join(' ')} 0\n`;
}

interface UniverseOutcome {
  receipt: RunReceipt;
  certPath: string | null;
}

/**
 * One universe's work. mode 'fork' resumes a full serialized state from its
 * own disk (a fork's copy of the parent disk); mode 'restart' gets only the
 * CNF + prefix and re-derives.
 */
function runUniverse(
  mode: 'fork' | 'restart',
  cnf: Cnf,
  instanceSha256: string,
  cfg: RunConfig,
  runId: string,
  dir: string,
  node: { nodeId: string; depth: number; prefix: number[] },
  branchIndex: number,
): UniverseOutcome {
  const t0 = performance.now();
  const branchId = `${mode}-u${branchIndex}`;
  const sandboxId = `sim-${runId}-${branchId}`;
  const startMs = Date.now();
  mkdirSync(join(dir, 'results'), { recursive: true });

  const claimOk = claimNode(join(dir, 'claims'), node.nodeId, sandboxId);
  if (!claimOk) {
    const endMs = Date.now();
    return {
      receipt: baseReceipt(runId, mode, cfg, instanceSha256, branchId, node, sandboxId, startMs, endMs, performance.now() - t0, 0, 0, 'claim-lost'),
      certPath: null,
    };
  }

  let rederiveMs = 0;
  let prefixApplied = node.prefix.length;
  let st: SearchState;
  if (mode === 'fork') {
    const frontierPath = join(dir, 'frontier', `${node.nodeId}.frontier.json`);
    if (!existsSync(frontierPath)) {
      const endMs = Date.now();
      return {
        receipt: baseReceipt(runId, mode, cfg, instanceSha256, branchId, node, sandboxId, startMs, endMs, performance.now() - t0, 0, 0, 'invalid'),
        certPath: null,
      };
    }
    st = deserializeState(readFileSync(frontierPath, 'utf8'), cnf);
  } else {
    const r0 = performance.now();
    const rd = rederiveState(cnf, cfg.seed, node.prefix, cfg.maxSteps);
    st = rd.state;
    prefixApplied = rd.prefixApplied;
    rederiveMs = performance.now() - r0;
  }

  const status = run(st, cfg.maxSteps);
  const endMs = Date.now();
  const wall = performance.now() - t0;

  let result: RunReceipt['result'];
  let certPath: string | null = null;
  let certificateSha256: string | null = null;
  let verified: boolean | null = null;
  if (status === 'sat') {
    result = 'sat';
    const cert = certificateText(instanceSha256, st.model as number[]);
    certPath = join(dir, 'results', `${branchId}-${node.nodeId}.cert`);
    writeFileSync(certPath, cert);
    certificateSha256 = createHash('sha256').update(cert).digest('hex');
    // independent verification — the only judge that counts
    const cnfText = readFileSync(join(dir, 'instance.cnf'), 'utf8');
    const check = checkCertificate(cnfText, cert, instanceSha256);
    verified = check.ok;
    if (!check.ok) result = 'invalid';
  } else if (status === 'unsat') {
    result = 'unsat'; // universe-local: subtree UNSAT (pre-flipped frontier)
  } else {
    result = 'timeout';
  }

  if (mode === 'restart') node = { ...node, prefix: node.prefix.slice(0, prefixApplied) };
  const receipt = baseReceipt(runId, mode, cfg, instanceSha256, branchId, node, sandboxId, startMs, endMs, wall, rederiveMs, 0, result);
  receipt.certificateSha256 = certificateSha256;
  receipt.verified = verified;
  receipt.stats = { ...st.stats };
  return { receipt, certPath };
}

function baseReceipt(
  runId: string,
  arm: 'fork' | 'restart',
  cfg: RunConfig,
  instanceSha256: string,
  branchId: string,
  node: { nodeId: string; depth: number; prefix: number[] },
  sandboxId: string,
  startMs: number,
  endMs: number,
  wall: number,
  rederiveMs: number,
  forkCopyMs: number,
  result: RunReceipt['result'],
): RunReceipt {
  return {
    schema: 'forkbound-receipt/1',
    runId,
    arm,
    instanceSha256,
    seed: cfg.seed,
    frontierWidth: cfg.frontierWidth,
    branchId,
    frontierNodeId: node.nodeId,
    frontierDepth: node.depth,
    prefix: [...node.prefix],
    sandboxId,
    startMs,
    endMs,
    wallMs: Math.round(endMs - startMs),
    computeMs: Math.max(0, Math.round(wall - rederiveMs - forkCopyMs)),
    rederiveMs: Math.round(rederiveMs),
    forkCopyMs: Math.round(forkCopyMs),
    stats: { nodes: 0, props: 0, learned: 0, deleted: 0, decisionsTaken: 0 },
    result,
    certificateSha256: null,
    verified: null,
    simulated: true,
  };
}

/**
 * Copy the parent "disk" (frontier dir + CNF) into k universe dirs — the
 * local simulation of `boat fork` copying a stopped sandbox's disk.
 */
function forkDisk(srcDir: string, k: number): { dirs: string[]; copyMs: number[] } {
  const dirs: string[] = [];
  const copyMs: number[] = [];
  for (let i = 0; i < k; i++) {
    const dst = join(srcDir, 'forks', `fork-u${i}`);
    const t0 = performance.now();
    mkdirSync(join(dst, 'frontier'), { recursive: true });
    copyFileSync(join(srcDir, 'instance.cnf'), join(dst, 'instance.cnf'));
    for (const name of readdirSync(join(srcDir, 'frontier'))) {
      copyFileSync(join(srcDir, 'frontier', name), join(dst, 'frontier', name));
    }
    dirs.push(dst);
    copyMs.push(performance.now() - t0);
  }
  return { dirs, copyMs };
}

/** ARM-FORK, local simulation. */
export async function runForkArm(
  cnfText: string,
  cfg: RunConfig,
  outDir: string,
): Promise<ArmResult> {
  const cnf = parseDimacs(cnfText);
  const instanceSha256 = createHash('sha256').update(cnfText).digest('hex');
  const runId = `fork-${fnv1a(`${instanceSha256}:${cfg.seed}:${cfg.frontierWidth}`)}`;
  mkdirSync(join(outDir, 'frontier'), { recursive: true });
  const built = cfg.parkEverySteps !== undefined
    ? (() => { const t = buildFrontierTrajectory(cnf, cfg.seed, cfg.frontierWidth, cfg.parkEverySteps, cfg.maxSteps); return { frontier: t.parked.map((p) => ({ nodeId: p.nodeId, depth: p.state.decisions.length, prefix: [...p.state.decisions], state: p.state })), resolved: [], parentSteps: t.parentSteps }; })()
    : buildFrontier(cnf, cfg.seed, cfg.frontierWidth, cfg.maxSteps);
  for (const f of built.frontier) {
    const json = serializeState(f.state, f.nodeId, instanceSha256, cfg.seed);
    writeFrontierNode(join(outDir, 'frontier'), JSON.parse(json) as FrontierNode, json);
  }
  // verbatim bytes: every universe and the checker must see the exact CNF
  // whose sha256 is embedded in the certificates
  writeFileSync(join(outDir, 'instance.cnf'), cnfText);

  const k = Math.min(cfg.concurrency, built.frontier.length);
  const t0 = performance.now();
  const { dirs, copyMs } = forkDisk(outDir, k);
  const outcomes = await Promise.all(
    dirs.map((dir, i) =>
      Promise.resolve().then(() => runUniverse('fork', cnf, instanceSha256, cfg, runId, dir, built.frontier[i], i)),
    ),
  );
  const wallMs = performance.now() - t0;
  return summarize(runId, 'fork', wallMs, outcomes, copyMs);
}

/** ARM-RESTART, local simulation: fresh disk per branch, CNF only. */
export async function runRestartArm(
  cnfText: string,
  cfg: RunConfig,
  outDir: string,
): Promise<ArmResult> {
  const cnf = parseDimacs(cnfText);
  const instanceSha256 = createHash('sha256').update(cnfText).digest('hex');
  const runId = `restart-${fnv1a(`${instanceSha256}:${cfg.seed}:${cfg.frontierWidth}`)}`;
  const built = cfg.parkEverySteps !== undefined
    ? (() => { const t = buildFrontierTrajectory(cnf, cfg.seed, cfg.frontierWidth, cfg.parkEverySteps, cfg.maxSteps); return { frontier: t.parked.map((p) => ({ nodeId: p.nodeId, depth: p.state.decisions.length, prefix: [...p.state.decisions], state: p.state })), resolved: [], parentSteps: t.parentSteps }; })()
    : buildFrontier(cnf, cfg.seed, cfg.frontierWidth, cfg.maxSteps);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'instance.cnf'), cnfText);

  const k = Math.min(cfg.concurrency, built.frontier.length);
  const t0 = performance.now();
  const dirs: string[] = [];
  for (let i = 0; i < k; i++) {
    const d = join(outDir, 'restarts', `restart-u${i}`);
    mkdirSync(join(d, 'results'), { recursive: true });
    // fresh sandbox: ONLY the instance file. No frontier, no state to resume.
    copyFileSync(join(outDir, 'instance.cnf'), join(d, 'instance.cnf'));
    dirs.push(d);
  }
  const outcomes = await Promise.all(
    dirs.map((dir, i) =>
      Promise.resolve().then(() => runUniverse('restart', cnf, instanceSha256, cfg, runId, dir, built.frontier[i], i)),
    ),
  );
  const wallMs = performance.now() - t0;
  return summarize(runId, 'restart', wallMs, outcomes, dirs.map(() => 0));
}

function summarize(
  runId: string,
  arm: 'fork' | 'restart',
  wallMs: number,
  outcomes: UniverseOutcome[],
  copyMs: number[],
): ArmResult {
  const receipts = outcomes.map((o, i) => {
    o.receipt.forkCopyMs = Math.round(copyMs[i] ?? 0);
    o.receipt.computeMs = Math.max(0, o.receipt.wallMs - o.receipt.rederiveMs - o.receipt.forkCopyMs);
    return o.receipt;
  });
  const win = outcomes.find((o) => o.receipt.result === 'sat' && o.receipt.verified === true);
  return {
    runId,
    arm,
    wallMs: Math.round(wallMs),
    receipts,
    winningBranch: win ? win.receipt.branchId : null,
    certificatePath: win ? win.certPath : null,
    verified: Boolean(win),
    totalComputeMs: receipts.reduce((a, r) => a + r.computeMs, 0),
    totalRederiveMs: receipts.reduce((a, r) => a + r.rederiveMs, 0),
    totalForkCopyMs: receipts.reduce((a, r) => a + r.forkCopyMs, 0),
  };
}

/** Append receipts as JSONL, validating each line first. */
export function appendReceipts(path: string, results: ArmResult[]): void {
  const lines: string[] = [];
  for (const res of results) {
    for (const r of res.receipts) {
      const errs = validateReceipt(r);
      if (errs.length > 0) throw new Error(`receipt validation failed for ${r.branchId}: ${errs.join('; ')}`);
      lines.push(JSON.stringify(r));
    }
  }
  if (existsSync(path)) {
    const prev = readFileSync(path, 'utf8').trimEnd();
    if (prev !== '') lines.unshift(prev);
  }
  writeFileSync(path, lines.join('\n') + '\n');
}
