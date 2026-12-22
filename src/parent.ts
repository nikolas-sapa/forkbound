/**
 * The parent phase, run inside the calibration/parent sandbox:
 * generate (or reuse) the instance, run the search with trajectory parking,
 * write W frontier states + a manifest. The orchestrator then stops the
 * sandbox and forks.
 */
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { random3Sat, instanceToDimacs } from './gen.ts';
import { parseDimacs } from './cnf.ts';
import { newSearch, run, step } from './solver.ts';
import { serializeState, writeFrontierNode, type FrontierNode } from './state.ts';

export interface Manifest {
  instanceSha256: string;
  seed: number;
  n: number;
  alpha: number;
  parkEverySteps: number;
  width: number;
  parentSteps: number;
  learnedAtLastPark: number;
  nodes: { nodeId: string; prefix: number[]; depth: number; learned: number; stateBytes: number }[];
}

export function runParentCli(argv: string[]): number {
  const getArg = (name: string, def?: string): string | undefined => {
    const i = argv.indexOf(name);
    return i >= 0 && i + 1 < argv.length ? argv[i + 1] : def;
  };
  const dir = getArg('--dir', 'runs/live') as string;
  const n = Number(getArg('--n', '150'));
  const alpha = Number(getArg('--alpha', '4.1'));
  const seed = Number(getArg('--seed', '2026'));
  const parkEvery = Number(getArg('--park-steps', '16000'));
  const width = Number(getArg('--width', '8'));
  const maxSteps = Number(getArg('--max-steps', '2000000'));

  mkdirSync(join(dir, 'frontier'), { recursive: true });

  // instance: generate if absent, reuse if present (idempotent re-runs)
  const instancePath = join(dir, 'instance.cnf');
  let cnfText: string;
  if (existsSync(instancePath)) {
    cnfText = readFileSync(instancePath, 'utf8');
  } else {
    cnfText = instanceToDimacs(random3Sat(n, alpha, seed));
    writeFileSync(instancePath, cnfText);
  }
  const instanceSha256 = createHash('sha256').update(cnfText).digest('hex');
  const cnf = parseDimacs(cnfText);

  // trajectory parking
  const st = newSearch(cnf, seed);
  const nodes: Manifest['nodes'] = [];
  let parked = 0;
  let steps = 0;
  let learnedAtLastPark = 0;
  while (parked < width && steps < maxSteps && st.status === 'open') {
    step(st);
    steps++;
    if (steps % parkEvery === 0) {
      const nodeId = `t${parked}`;
      const json = serializeState(st, nodeId, instanceSha256, seed);
      writeFrontierNode(join(dir, 'frontier'), JSON.parse(json) as FrontierNode, json);
      nodes.push({
        nodeId,
        prefix: [...st.decisions],
        depth: st.decisions.length,
        learned: st.stats.learned,
        stateBytes: Buffer.byteLength(json),
      });
      learnedAtLastPark = st.stats.learned;
      parked++;
    }
  }

  const manifest: Manifest = {
    instanceSha256,
    seed,
    n: cnf.n,
    alpha,
    parkEverySteps: parkEvery,
    width: parked,
    parentSteps: steps,
    learnedAtLastPark,
    nodes,
  };
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(JSON.stringify(manifest));
  return parked === width ? 0 : 1;
}
