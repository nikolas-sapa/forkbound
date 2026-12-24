# forkbound

[![CI](https://github.com/nikolas-sapa/forkbound/actions/workflows/ci.yml/badge.svg)](https://github.com/nikolas-sapa/forkbound/actions/workflows/ci.yml)

**A search that forks itself.** A CDCL SAT search whose mid-search states are complete, disk-resumable machine states — and a measurement of what forking the whole sandbox (learned clauses, VSIDS state and all) actually buys over re-deriving from the decision prefix. We ran it live on Boat. Honest answer: **the carry is real (6–23% fewer nodes, every park) but fork-mid-search loses on wall-clock at this scale — falsified, with numbers** — and the measured boundary condition is exactly where Boat's agent workloads live.

## The two arms

- **ARM-FORK** — the sandbox stops, forks into universes (`boat fork`), each universe resumes a parked state **with the full search state carried**: assignment trail, propagation queue, watch tables, the **learned-clause database**, VSIDS activities, saved phases.
- **ARM-RESTART** — each universe is a fresh sandbox that re-derives the assignment from the decision prefix — **and starts with an empty learned-clause DB**. That drop is the mechanism under test: learned clauses are derivable in principle, but re-deriving them means re-doing the search that discovered them.

Verification is independent: the checker (`src/checker.ts`) shares zero code with the engine.

## What is measured locally vs live on Boat

| claim | status | evidence |
|---|---|---|
| frontier machinery: serialize/resume/claims/races/receipts, learned DB round-trips | **measured, local** | 39 tests green; two W=8 dress rehearsals, 32 receipts, every certificate independently verified |
| CDCL correctness | **measured, local** | 300-instance property test vs brute force (zero wrong verdicts, zero invalid models); 60 round-trip searches with identical verdict+model |
| restart arm verifiably starts with zero learned clauses | **measured, local + live** | test-enforced locally; live t0 replay: prefix applied 30/30, learned=0 |
| DPLL-era carry advantage | **measured: none** | rederive ≈ resume at every n (0.86–2.43×) → engine pivoted to CDCL |
| CDCL carry advantage, local | **measured: parity, 0.79–1.10×** | calibration table in DESIGN.md §7; noisy, no clean scaling |
| fork+resume fidelity on real Boat VMs | **measured, live** | 8 forks resumed 8 different mid-search states on 8 physical machines; node arithmetic exact to the node (755,551 = offset+remaining in all 8); byte-identical certificate from all 8 |
| carried learned clauses reduce remaining search | **measured, live: 6.2–22.6% fewer nodes** | positive at all 8 parks, grows with the carried DB (1.9k→17.4k clauses); table in DESIGN.md §8 |
| fork-mid-search beats checkpoint-restart on wall-clock | **measured, live: NO — falsified at this scale** | carry saves ≈0.3–2 s compute per universe; fork path pays seconds of orchestration (stop→snapshot wait 3.77 s, fork creation, ready) vs 1–4 ms re-derivation; total compute-seconds also favor restart (50.1 s vs 56.8 s) |

**Kill criterion, stated plainly — and it fired:** fork-mid-search did not beat checkpoint-restart on wall-clock at n=150, so the artifact's result is the measured falsification plus the mechanism: the carried learning is real but re-earns itself too slowly to pay for fork turnaround. The boundary condition is measured, not assumed: carried state wins only when it saves more compute than ~seconds of fork overhead — hours-deep remaining search, much larger learned DBs, or state that cannot be re-derived by re-running the search at all. That last category is what Boat's agent conversations have and solver state lacks. Nothing was retrofitted to force a positive number.

## The live run (2026-12-22, what actually happened)

One parent sandbox searched a 150-variable random 3-SAT instance (sha256 `3fab5523…`, byte-identical when generated on two machines) and parked 8 complete snapshots of itself — learned clauses included — at 16k-step intervals. It stopped; we waited for `state=stopped` **and** `lastSnapshotStatus=completed` (3.77 s; forking earlier risks the stale pre-stop snapshot); it forked into 8 universes, each resuming a different mid-search state **carried by the fork itself** — no re-derivation. All 8 converged, byte-identically, to the same certificate. The same 8 parks were replayed as restarts: same decision prefixes, empty learned DBs. **All 16 certificates verified by the independent checker on a separate machine.** Full receipts (`simulated:false`), per-park table, protocol notes (including two mistakes we made and what they cost): DESIGN.md §8.

Cost: 22 starts (of a 25 budget), ~2,530 compute-seconds, $0 extra-start spend, everything `small`/TTL 1800, zero sandboxes left running.

## Honest limitations

- **Program search, not agent search** — deterministic CDCL, zero LLM in the loop: token cost zero, measurement clean.
- One problem family measured (random 3-SAT, α = 4.1); a Ramsey 2-coloring encoder exists as a secondary family with the same checker (smoke-tested K6/K7 only; **no Ramsey novelty claimed** — we rely only on the known lower bound R(5,5) ≥ 43, checked against public sources on 2026-12-18).
- A universe's UNSAT is a search-state outcome, not a whole-instance UNSAT proof.
- **The live fork arm parked checkpoints of one trajectory, not 8 sibling branches** — so the live run measures fork-vs-restart cost at matched handoff points, not parallel exploration of 8 different frontiers (that's the obvious follow-up; DESIGN.md §8, note 1).
- Per-park wall-clock deltas are single-run samples on different physical machines — noisy; the node counts and certificate checks are exact.
- The falsification is at n=150 with ≤17k carried clauses and seconds-scale remaining work per fork. It does not tell you what happens at hours-deep remaining search or with state that cannot be re-derived at all — that boundary is stated, not measured.

## Reproduce

```sh
npm install            # typescript + @types/node only (dev deps)
npx tsc --noEmit       # typecheck
npm test               # 39 tests, node:test, zero runtime deps
node scripts/calibrate.ts   # reproduce the CDCL calibration table locally
```

No LLM keys, no Boat account needed for the local sim. The live-run artifacts (receipts, certificates, per-park table) are in `runs/live/` and DESIGN.md §8.
