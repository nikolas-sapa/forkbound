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
import { newSearch, run, step, splitAtDecision, type SearchState } from './solver.ts';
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
  mode?: 'trajectory' | 'sibling';
  siblingDisjoint?: boolean;
  siblingSteps?: number;
  nodes: { nodeId: string; prefix: number[]; depth: number; learned: number; stateBytes: number; splitPath?: number[] }[];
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
  const sibling = argv.includes('--sibling');
  const siblingSteps = Number(getArg('--sibling-steps', String(parkEvery)));
  const st = newSearch(cnf, seed);
  const nodes: Manifest['nodes'] = [];
  let parked = 0;
  let steps = 0;
  let learnedAtLastPark = 0;
  let siblingDisjoint = true;

  if (sibling) {
    // SIBLING-BRANCH frontier (DESIGN.md §8, sibling run): grow a BFS frontier
    // by splitting the engine's own VSIDS choice both ways until W states,
    // then let each branch search `siblingSteps` more steps so every park
    // carries its own independently-grown learned DB. Branches are pairwise
    // DISJOINT by construction (they disagree on split variables); verified
    // below, pairwise, on assigned variables.
    let states: SearchState[] = [st];
    while (states.length < width && steps < maxSteps) {
      // BFS: split the shallowest open state — keeps subtree sizes balanced
      // and split decisions near the top, so the 8 subtrees diverge early.
      states.sort((a, b) => a.decisions.length - b.decisions.length);
      const s = states.shift() as SearchState;
      const [a, b] = splitAtDecision(s);
      steps += a.stats.decisionsTaken - s.stats.decisionsTaken; // split decisions count as steps
      states.push(a, b);
    }
    if (states.length < width) {
      console.error(`sibling parent: frontier only grew to ${states.length}/${width} within maxSteps`);
      return 1;
    }
    // pairwise disjointness: every pair must disagree on some assigned variable
    for (let i = 0; i < states.length; i++) {
      for (let j = i + 1; j < states.length; j++) {
        const ai = states[i].assign;
        const aj = states[j].assign;
        let disagree = false;
        for (let v = 0; v < ai.length; v++) {
          if (ai[v] !== 0 && aj[v] !== 0 && ai[v] !== aj[v]) { disagree = true; break; }
        }
        if (!disagree) siblingDisjoint = false;
      }
    }
    // deepen each branch independently, then park
    for (let i = 0; i < states.length; i++) {
      const s = states[i];
      const mark = s.stats.decisionsTaken;
      run(s, siblingSteps);
      steps += s.stats.decisionsTaken - mark;
      const nodeId = `t${parked}`;
      const json = serializeState(s, nodeId, instanceSha256, seed);
      writeFrontierNode(join(dir, 'frontier'), JSON.parse(json) as FrontierNode, json);
      nodes.push({
        nodeId,
        prefix: [...s.decisions], // full decision prefix — split decisions included
        depth: s.decisions.length,
        learned: s.stats.learned,
        stateBytes: Buffer.byteLength(json),
      });
      learnedAtLastPark = s.stats.learned;
      parked++;
    }
    if (states.some((s) => s.status !== 'open')) {
      console.error('sibling parent: a branch resolved during parking — answer leaked, rerun with deeper parks');
      return 2;
    }
  } else {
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
    ...(sibling ? { mode: 'sibling' as const, siblingDisjoint, siblingSteps } : { mode: 'trajectory' as const }),
    nodes,
  };
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(JSON.stringify(manifest));
  return parked === width ? 0 : 1;
}
