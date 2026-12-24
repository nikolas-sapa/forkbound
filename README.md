# forkbound

[![CI](https://github.com/nikolas-sapa/forkbound/actions/workflows/ci.yml/badge.svg)](https://github.com/nikolas-sapa/forkbound/actions/workflows/ci.yml)

**A search that forks itself.** A CDCL SAT search whose mid-search states are complete, disk-resumable machine states — and a measurement of what forking the whole sandbox (learned clauses, VSIDS state and all) actually buys over re-deriving from the decision prefix. Two live runs on Boat (2026-12-22 and 2026-12-24). Honest answer: **fork-mid-search loses on wall-clock when branches are seconds-deep and breaks even when they're minutes-deep; the carried learned clauses are real but non-monotone at shallow parks — and the exact numbers that say so are in the receipts.**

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
| fork-mid-search beats checkpoint-restart on wall-clock | **measured, live: NO at seconds-deep branches — break-even at minutes-deep** | trajectory run: carry saves ≈0.3–2 s compute; fork orchestration is seconds (stop→snapshot wait 3.77–27 s, fork creation, boot) vs 1–4 ms re-derivation. Sibling run: with a 480 s branch dominating the race, fork-arm and restart-arm wall are comparable and fork-arm aggregate compute is 21% lower (1.157 vs 1.460 Ms) |
| 8 sibling branches explore disjoint subtrees | **measured, live: yes** | 8 parks = all ±-combinations of the top-3 split variables, pairwise disjoint (parent-verified); 8 distinct certificates; fork work spans 755,551–3,974,553 nodes and 11.5–480.9 s |
| carried learned clauses reduce remaining search | **measured, live: consistent at deep parks (6.2–22.6% fewer nodes), sign-mixed at shallow parks** | trajectory run: positive at all 8 parks (1.9k→17.4k clauses carried). Sibling run (only ~1.2–1.9k clauses per park): −22.2% to +18.7% per branch — the restart's re-search sometimes finds a better trajectory than the carried one. Carry benefit scales with carried-DB size relative to remaining work |

**Kill criterion, stated plainly — and it fired:** fork-mid-search did not beat checkpoint-restart on wall-clock at n=150, so the artifact's result is the measured falsification plus the mechanism: the carried learning is real but re-earns itself too slowly to pay for fork turnaround. The boundary condition is measured, not assumed: carried state wins only when it saves more compute than ~seconds of fork overhead — hours-deep remaining search, much larger learned DBs, or state that cannot be re-derived by re-running the search at all. That last category is what Boat's agent conversations have and solver state lacks. Nothing was retrofitted to force a positive number.

## The live runs (2026-12-22 trajectory, 2026-12-24 sibling — what actually happened)

**Trajectory run:** one parent sandbox searched a 150-variable random 3-SAT instance (sha256 `3fab5523…`, byte-identical when generated on two machines) and parked 8 complete snapshots of itself — learned clauses included — at 16k-step intervals. It stopped; we waited for `state=stopped` **and** `lastSnapshotStatus=completed` (3.77 s; forking earlier risks the stale pre-stop snapshot); it forked into 8 universes, each resuming a different mid-search state **carried by the fork itself** — no re-derivation. All 8 converged, byte-identically, to the same certificate. The same 8 parks were replayed as restarts: same decision prefixes, empty learned DBs.

**Sibling run (the design upgrade):** the parent instead grew a BFS frontier of 8 **disjoint subtrees** — all ±-combinations of the top-3 split variables, each deepened 16k steps with its own learned DB — then the same two arms ran on fresh sandboxes. This time the race was real: **8 distinct certificates**, work spanning 755k–3.97M nodes (11.5 s–480.9 s), and the fork arm's aggregate compute was 21% lower than restart's.

**All 32 certificates across both runs verified by the independent checker on a separate machine.** Full receipts (`simulated:false`), per-park tables, and protocol notes — including two mistakes we made and what they cost — in DESIGN.md §8.

Cost: 39 starts total across both days (22 + 17, inside the 25/day self-cap each day), $0 extra-start spend, everything `small`/TTL 1800, zero sandboxes left running.

## Honest limitations

- **Program search, not agent search** — deterministic CDCL, zero LLM in the loop: token cost zero, measurement clean.
- One problem family measured (random 3-SAT, α = 4.1); a Ramsey 2-coloring encoder exists as a secondary family with the same checker (smoke-tested K6/K7 only; **no Ramsey novelty claimed** — we rely only on the known lower bound R(5,5) ≥ 43, checked against public sources on 2026-12-18).
- A universe's UNSAT is a search-state outcome, not a whole-instance UNSAT proof.
- **The live fork arm parked checkpoints of one trajectory, not 8 sibling branches — corrected on 2026-12-24.** The trajectory run measured fork-vs-restart cost at matched handoff points; the sibling run (8 disjoint subtrees, 8 distinct certificates, DESIGN.md §8) measured the divergent race. Both tables are in DESIGN.md §8.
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
