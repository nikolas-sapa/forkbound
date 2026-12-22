/**
 * Live-spike orchestrator — runs on the OPERATOR machine, drives the boat
 * CLI. Every subcommand passes assertLiveGate() (FORKBOUND_LIVE=1) and is a
 * no-op without it.
 *
 * Subcommands:
 *   stop-and-wait <id>        boat stop, then poll info until state=stopped
 *                             AND lastSnapshotStatus=completed. THE critical
 *                             sequencing rule from the B-1 spike: forking
 *                             while the stop is pending yields the PREVIOUS
 *                             snapshot (data-loss window).
 *   await-idle <id>           poll info until the sandbox leaves transient
 *                             states (provisioned/cloning) — for fresh forks
 *                             before exec.
 *   collect <id> <remote>     cat a file from a sandbox to stdout (small files)
 *
 * Everything else (gen/parent/universe) runs inside sandboxes via
 * `boat exec`; the orchestration loop itself lives in the operator's shell.
 */
import { assertLiveGate } from '../src/boat.ts';
import { execFileSync } from 'node:child_process';

function boat(args: string[], opts: { timeoutMs?: number } = {}): string {
  return execFileSync('boat', args, {
    encoding: 'utf8',
    timeout: opts.timeoutMs ?? 120_000,
  });
}

function info(id: string): { state: string; lastSnapshotStatus: string | null; ttlSeconds: number } {
  const raw = boat(['info', id, '--json']);
  const j = JSON.parse(raw) as { sandbox: { state: string; lastSnapshotStatus: string | null; ttlSeconds: number } } | { state: string; lastSnapshotStatus: string | null; ttlSeconds: number };
  const s = 'sandbox' in j ? j.sandbox : j;
  return { state: s.state, lastSnapshotStatus: s.lastSnapshotStatus, ttlSeconds: s.ttlSeconds };
}

const TRANSIENT = new Set(['provisioned', 'cloning']);

function main(): number {
  assertLiveGate();
  const [cmd, id, ...rest] = process.argv.slice(2);
  if (!cmd || !id) {
    console.error('usage: node scripts/live-orchestrate.ts stop-and-wait|await-idle|collect <id> [args]');
    return 2;
  }
  switch (cmd) {
    case 'stop-and-wait': {
      const t0 = Date.now();
      boat(['stop', id]);
      // poll until stopped AND the final snapshot is complete
      for (let i = 0; i < 120; i++) {
        const inf = info(id);
        if (inf.state === 'stopped' && inf.lastSnapshotStatus === 'completed') {
          console.log(JSON.stringify({ id, state: inf.state, lastSnapshotStatus: inf.lastSnapshotStatus, waitMs: Date.now() - t0 }));
          return 0;
        }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
      }
      console.error(`stop-and-wait: ${id} did not reach stopped+completed in 120s`);
      return 1;
    }
    case 'await-idle': {
      const t0 = Date.now();
      for (let i = 0; i < 120; i++) {
        const inf = info(id);
        if (!TRANSIENT.has(inf.state)) {
          console.log(JSON.stringify({ id, state: inf.state, waitMs: Date.now() - t0 }));
          return 0;
        }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
      }
      console.error(`await-idle: ${id} stuck in transient state`);
      return 1;
    }
    case 'collect': {
      const remotePath = rest[0];
      if (!remotePath) {
        console.error('collect needs a remote path');
        return 2;
      }
      process.stdout.write(boat(['exec', id, '--timeout', '30', 'cat', remotePath]));
      return 0;
    }
    default:
      console.error(`unknown subcommand: ${cmd}`);
      return 2;
  }
}

try {
  process.exit(main());
} catch (err) {
  console.error(String(err));
  process.exit(1);
}
