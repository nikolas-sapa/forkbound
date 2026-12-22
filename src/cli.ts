/**
 * forkbound CLI.
 *
 *   node src/cli.ts gen --n 50 --alpha 4.1 --seed 7 -o runs/instance.cnf
 *   node src/cli.ts bench --instance runs/instance.cnf --width 4 --concurrency 4 --seed 7 -o runs/
 *   node src/cli.ts search   ... alias for bench --arm fork
 *   node src/cli.ts restart  ... alias for bench --arm restart
 *   node src/cli.ts check <instance.cnf> <cert> [--sha256 <hex>]
 *   node src/cli.ts plan --width 8 --concurrency 8
 *
 * There is NO `boat` command wired to execution here: live Boat paths live in
 * src/boat.ts behind a hard gate (src/boat.ts: assertLiveGate) and run only
 * in the live-spike phase.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseDimacs, sha256Hex } from './cnf.ts';
import { random3Sat, ramseyK5, instanceToDimacs } from './gen.ts';
import { runForkArm, runRestartArm, appendReceipts, type RunConfig } from './controller.ts';
import { planRunMatrix } from './boat.ts';

function arg(names: string[], fallback?: string): string | undefined {
  for (const n of names) {
    const j = process.argv.indexOf(n);
    if (j >= 0 && j + 1 < process.argv.length) return process.argv[j + 1];
  }
  return fallback;
}

async function main(): Promise<number> {
  const cmd = process.argv[2];
  switch (cmd) {
    case 'gen': {
      const n = Number(arg(['--n'], '50'));
      const alpha = Number(arg(['--alpha'], '4.1'));
      const seed = Number(arg(['--seed'], '7'));
      const family = arg(['--family'], 'random-3sat');
      const out = arg(['-o', '--out'], 'runs/instance.cnf') as string;
      const inst = family === 'ramsey-k5' ? ramseyK5(n) : random3Sat(n, alpha, seed);
      const text = instanceToDimacs(inst);
      const sha = await sha256Hex(text);
      mkdirSync(out.replace(/[/\\][^/\\]+$/, '') || '.', { recursive: true });
      writeFileSync(out, text);
      console.log(`wrote ${out}: ${inst.family} ${JSON.stringify(inst.params)}`);
      console.log(`instance-sha256 ${sha}`);
      return 0;
    }
    case 'bench':
    case 'search':
    case 'restart': {
      const instance = arg(['--instance', '-i']);
      if (!instance || !existsSync(instance)) {
        console.error('usage: bench --instance <cnf> [--width 4] [--concurrency 4] [--seed 7] [--max-steps 200000] [-o outdir]');
        return 2;
      }
      const text = readFileSync(instance, 'utf8');
      const parkSteps = arg(['--park-steps']);
      const cfg: RunConfig = {
        frontierWidth: Number(arg(['--width'], '4')),
        concurrency: Number(arg(['--concurrency'], '4')),
        maxSteps: Number(arg(['--max-steps'], '200000')),
        seed: Number(arg(['--seed'], '7')),
        ...(parkSteps !== undefined ? { parkEverySteps: Number(parkSteps) } : {}),
      };
      const outDir = arg(['-o', '--out'], 'runs/bench') as string;
      const which = cmd === 'bench' ? ['fork', 'restart'] : [cmd === 'search' ? 'fork' : 'restart'];
      const results = [];
      for (const arm of which) {
        const dir = join(outDir, arm);
        const res = arm === 'fork' ? await runForkArm(text, cfg, dir) : await runRestartArm(text, cfg, dir);
        results.push(res);
        const win = res.winningBranch ? `WIN ${res.winningBranch} (${res.wallMs}ms)` : `no verified certificate (${res.wallMs}ms)`;
        console.log(`[arm=${res.arm}] ${win}; compute=${res.totalComputeMs}ms rederive=${res.totalRederiveMs}ms forkCopy=${res.totalForkCopyMs}ms`);
      }
      appendReceipts(join(outDir, 'receipts.jsonl'), results);
      console.log(`receipts: ${join(outDir, 'receipts.jsonl')}`);
      return 0;
    }
    case 'check': {
      const cnfPath = process.argv[3];
      const certPath = process.argv[4];
      const shaArg = arg(['--sha256']);
      if (!cnfPath || !certPath || !existsSync(cnfPath) || !existsSync(certPath)) {
        console.error('usage: check <instance.cnf> <cert> [--sha256 <hex>]');
        return 2;
      }
      const { checkCertificate } = await import('./checker.ts');
      const sha = shaArg ?? (await sha256Hex(readFileSync(cnfPath)));
      const r = checkCertificate(readFileSync(cnfPath, 'utf8'), readFileSync(certPath, 'utf8'), sha);
      console.log(r.ok ? `VERIFIED: ${r.reason}` : `REJECTED: ${r.reason}`);
      return r.ok ? 0 : 1;
    }
    case 'plan': {
      const width = Number(arg(['--width'], '8'));
      const conc = Number(arg(['--concurrency'], '8'));
      const plan = planRunMatrix(width, conc);
      console.log(JSON.stringify(plan, null, 2));
      return 0;
    }
    case 'universe': {
      const { runUniverseCli } = await import('./universe.ts');
      return runUniverseCli(process.argv.slice(3));
    }
    case 'parent': {
      const { runParentCli } = await import('./parent.ts');
      return runParentCli(process.argv.slice(3));
    }
    default:
      console.log(
        'forkbound — a search that forks itself\n' +
          '  gen | bench | search | restart | check | plan\n' +
          '  (live Boat paths are gated in src/boat.ts; nothing runs on Boat in this phase)',
      );
      return cmd ? 2 : 0;
  }
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(String(err));
    process.exit(1);
  },
);
