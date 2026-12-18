# forkbound

**A search that forks itself.** A backtracking SAT search whose decision-frontier states are complete, disk-resumable machine states — and a measurement of what forking the whole sandbox actually buys over re-deriving the state: the honest answer turns out to be *less than we expected, and the reason why is the interesting part*.

## The two arms

- **ARM-FORK** — the sandbox stops, forks into universes (`boat fork`), each universe resumes a **different frontier node with the full search state carried for free** (trail, propagation queue, watch tables, clause order — not an assignment prefix).
- **ARM-RESTART** — each universe is a fresh sandbox that re-derives the state from the decision prefix: force the decisions, re-propagate from scratch, rebuild the watch tables.

Primary metric: wall-clock to verified certificate per arm. Secondary: VM-seconds and the **state-carry tax** (fork overhead vs re-derivation time). Verification is independent: the checker (`src/checker.ts`) shares zero code with the engine.

## What is measured locally vs pending live

| claim | status | evidence |
|---|---|---|
| frontier machinery: serialize/resume/claims/races/receipts | **measured, local** | 38 tests green; dress rehearsal W=8, both arms, 16 receipts, all certificates independently verified |
| fork-resume and prefix-re-derivation run the same search | **measured, local** | byte-identical decision sequences, verdicts and certificates across arms (test-enforced) |
| re-derivation is cheap relative to fork overhead | **measured, local** | rederive ≈ resume ≈ 0.1 ms at n≤250; ratios 0.86–2.43×, never near 5× (calibration table in DESIGN.md) |
| fork-mid-search beats checkpoint-restart on wall-clock | **NOT established** | pending live spike. The local evidence points the other way for derivable state: if re-derivation is ~free, forking buys nothing but overhead. The open question is whether non-derivable state (learned clauses, agent memory) flips it — that is what the live spike measures |
| state files small enough to carry | **measured, local** | 10–28 KB per node at n=100–250 (59 KB at n=500, 120 KB at n=1000) |

**Kill criterion, stated plainly:** if fork-mid-search does not beat checkpoint-restart on wall-clock at the calibrated instance (and the calibration says it may not), the artifact's result is the measured *falsification* plus the precise reason — that is a published outcome, not a failure. Nothing is retrofitted to force a positive number.

## 20-second demo (what the live run will look like)

One sandbox descends a search tree. At every decision it atomically writes the *other* branch's full state to disk. When 8 such states are parked, the machine is stopped and forked into 8 universes — each resumes a different frontier node mid-search. A tree of universes hunts a certificate. The first universe to finish hands its satisfying assignment to the **independent checker**; the receipt shows the verdict.

```sh
node src/cli.ts gen --n 80 --alpha 4.0 --seed 22 -o runs/demo.cnf
node src/cli.ts bench --instance runs/demo.cnf --width 8 --concurrency 8 --seed 22 -o runs/demo
node src/cli.ts check runs/demo/fork/instance.cnf <winning.cert> --sha256 <instance-sha>
```

Dress-rehearsal numbers for exactly this run (local, M3): both arms complete, 8 verified SAT branches, per-node work identical between arms (e.g. node f0: 1,575,266 nodes on both), fork arm 10.5 s vs restart arm 11.1 s wall — parity inside noise, as the calibration predicts for derivable state.

## Honest limitations

- This is **program search, not agent search** — a deterministic DPLL with zero LLM in the loop, by design: token cost zero, measurement clean.
- One problem family wired end-to-end (random 3-SAT near the satisfiability threshold, α ≈ 4.267); a Ramsey 2-coloring encoder exists as a secondary family with the same checker (smoke-tested on K6/K7 only; **no Ramsey novelty claimed** — we rely only on the known lower bound R(5,5) ≥ 43, checked against public sources on 2026-12-18).
- A universe's UNSAT means *its subtree* is UNSAT (frontier decisions are pre-flipped), not the whole instance.
- All published numbers come from local runs on one machine (M3, 16 GB); the Boat live spike replaces the local fork simulation with real forks and updates every number.

## Reproduce

```sh
npm install            # typescript + @types/node only (dev deps)
npx tsc --noEmit       # typecheck
npm test               # 38 tests, node:test, zero runtime deps
node scripts/calibrate.ts   # reproduce the calibration table locally
```

No LLM keys, no Boat account needed for the local sim.
