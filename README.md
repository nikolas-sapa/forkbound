# forkbound

**A search that forks itself.** A CDCL SAT search whose mid-search states are complete, disk-resumable machine states — and a measurement of what forking the whole sandbox (learned clauses, VSIDS state and all) actually buys over re-deriving from the decision prefix. Honest answer so far: **parity, not a win** — and the exact numbers that say so.

## The two arms

- **ARM-FORK** — the sandbox stops, forks into universes (`boat fork`), each universe resumes a parked state **with the full search state carried**: assignment trail, propagation queue, watch tables, the **learned-clause database**, VSIDS activities, saved phases.
- **ARM-RESTART** — each universe is a fresh sandbox that re-derives the assignment from the decision prefix — **and starts with an empty learned-clause DB**. That drop is the mechanism under test: learned clauses are derivable in principle, but re-deriving them means re-doing the search that discovered them.

Verification is independent: the checker (`src/checker.ts`) shares zero code with the engine.

## What is measured locally vs pending live

| claim | status | evidence |
|---|---|---|
| frontier machinery: serialize/resume/claims/races/receipts, learned DB round-trips | **measured, local** | 39 tests green; two W=8 dress rehearsals, 32 receipts, every certificate independently verified |
| CDCL correctness | **measured, local** | 300-instance property test vs brute force (zero wrong verdicts, zero invalid models); 60 round-trip searches with identical verdict+model |
| restart arm verifiably starts with zero learned clauses | **measured, local** | test-enforced (re-derived DB length == original clause count, learned counter 0) |
| DPLL-era carry advantage (re-derivation savings) | **measured: none** | rederive ≈ resume at every n (0.86–2.43×, never near 5×) → engine pivoted to CDCL |
| CDCL carry advantage (learned clauses + VSIDS, handoffs 1k–256k steps, up to 35k learned clauses carried) | **measured: parity, 0.79–1.10×** | calibration table in DESIGN.md §7; noisy, no clean scaling; state size grows to 3.7 MB at deep handoffs |
| fork-mid-search beats checkpoint-restart on wall-clock **on Boat** | **NOT established** | pending live spike. Locally the search work is at parity; on Boat the fork arm additionally pays machine start-to-ready (seconds) vs ~0.1 ms re-derivation — the live spike measures whether real fork latency and machine-level inheritance (environment, caches) change the picture |

**Kill criterion, stated plainly:** if fork-mid-search does not beat checkpoint-restart on wall-clock at the calibrated instances (and the local evidence says it may not), the artifact's result is the measured parity plus the mechanism analysis — why the carried learning re-earns itself too cheaply to matter. That is a published outcome, not a failure. Nothing is retrofitted to force a positive number.

## 20-second demo (what the live run will look like)

One sandbox searches; every 16k steps it parks a complete snapshot of itself (learned clauses included). When 8 snapshots are parked, the machine stops and forks into 8 universes — each resumes one snapshot mid-search. The same run replays with each universe re-derived from its prefix, learned DB empty. A tree of universes hunts a certificate; the first finisher hands its assignment to the **independent checker**.

```sh
node src/cli.ts gen --n 100 --alpha 4.1 --seed 2026 -o runs/demo.cnf
node src/cli.ts bench --instance runs/demo.cnf --width 8 --concurrency 8 --seed 2026 \
  --max-steps 1500000 --park-steps 16000 -o runs/demo
node src/cli.ts check runs/demo/fork/instance.cnf <winning.cert> --sha256 <instance-sha>
```

Deep-handoff dress rehearsal, exactly this command (local, M3): 16 receipts, 16 verified certificates; fork arm 3.15 s vs restart arm 3.61 s wall; per-node work differs in both directions (fork u7: 248 ms vs restart u7: 493 ms; fork u4: 360 ms vs restart u4: 331 ms) — parity with noise, matching the calibration.

## Honest limitations

- **Program search, not agent search** — deterministic CDCL, zero LLM in the loop: token cost zero, measurement clean.
- One problem family measured (random 3-SAT, α ≈ 4.1–4.2 near the ≈ 4.267 threshold); a Ramsey 2-coloring encoder exists as a secondary family with the same checker (smoke-tested K6/K7 only; **no Ramsey novelty claimed** — we rely only on the known lower bound R(5,5) ≥ 43, checked against public sources on 2026-12-18).
- A universe's UNSAT is a search-state outcome, not a whole-instance UNSAT proof.
- All published numbers are local runs on one machine (M3, 16 GB); the Boat live spike replaces the simulated fork with real forks and updates every number.
- The carry advantage measured here is parity — the interesting open question is whether Boat-level inheritance (environment, caches, agent conversation memory — docs.boat.dev/integrated-agents/conversations) or much larger learned DBs change it.

## Reproduce

```sh
npm install            # typescript + @types/node only (dev deps)
npx tsc --noEmit       # typecheck
npm test               # 39 tests, node:test, zero runtime deps
node scripts/calibrate.ts   # reproduce the CDCL calibration table locally
```

No LLM keys, no Boat account needed for the local sim.
