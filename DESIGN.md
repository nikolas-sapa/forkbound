# forkbound — DESIGN

A backtracking search that checkpoints its **complete** state to disk at decision frontiers and hands frontier nodes to forked sandboxes instead of re-deriving them. Status: prototype complete and locally verified; **no Boat execution has happened** (account blocked, `subscription_required`). Everything below that involves running on Boat is a plan for the live-spike phase.

Sources for every Boat fact used: the doc pages listed in [Doc citations](#doc-citations), fetched 2026-12-18.

---

## 1. Problem choice (made first, verified before any claim)

Requirements: (1) certificate independently checkable in trivial time; (2) search genuinely benefits from *carried* state — deep propagation/pruning state, not just an assignment prefix; (3) honest framing, no open-math claims.

**Primary: random 3-SAT near the satisfiability threshold.** Ratio α = m/n near ≈ 4.267, the empirically-established random 3-SAT threshold (consensus experimental range per the theoretical-CS literature; recent rigorous work reports an upper bound of 4.268 — sources checked 2026-12-18: cstheory.stackexchange.com/questions/20095, arXiv 2610.10599). Instances at α slightly below the threshold are w.h.p. satisfiable but exponentially hard for a plain DPLL, and the search develops exactly the state that matters: a decision trail, unit-propagation queues, two-watched-literal tables over ~4n clauses. Certificate = a satisfying assignment; checking is O(m). We do **not** plant a known solution (a known plant would leak the answer and make the search theater — the forkatlas "prime-leakage" lesson). Whether a given seed's instance is SAT is not known in advance; the harness handles UNSAT/timeout outcomes honestly and the live-spike calibration step selects (n, α, seed) such that both arms finish.

**Secondary: Ramsey 2-coloring.** "Edge 2-coloring of K_n with no monochromatic K_5" encoded as CNF (variable per edge, two clauses per 5-subset). Bounds checked via web sources on 2026-12-18: best known **43 ≤ R(5,5) ≤ 46** (lower bound known since 1989; the 46 upper bound reported by 2026 sources crediting Angeltveit–McKay; the older established bound was 48). We rely ONLY on the lower bound: for n < 43 a valid coloring exists, so the search is guaranteed satisfiable — but hard. Framing rule, enforced in code comments and README: **no Ramsey novelty is claimed**; the artifact only ever says "our search found a valid coloring of K_n for n=X; here is the standalone checker." Current status of this family: encoder + checker wired and smoke-tested (K6, K7); NOT used for measurements. Rationale for keeping it: it demonstrates the same harness over a second certificate type, and the certificate (a coloring) is arguably the most independently-checkable artifact imaginable.

Why not other candidates: factoring/pseudoprime demos leak their answer (theater); TSP/optimization needs approximation-quality certificates (not trivially checkable as *optimality*); open-math conjectures violate the honesty bar.

## 2. Search engine (`src/solver.ts`)

**CDCL** (pivoted from the original DPLL — see §7 for the measured reason): two-watched-literal unit propagation, **1UIP conflict analysis** with backjumping, **VSIDS-style activity** heuristic (bump on conflict-analysis use, 0.95 decay per conflict, phase saving), and a **learned-clause database with activity-based deletion** (tombstones; locked clauses and units protected; reduction triggers when active learned clauses exceed the original count). Learned clauses are derivable in principle but re-deriving them means re-doing the search that discovered them — that is the non-derivable state this artifact is about.

Correctness is property-tested against brute force (300 random instances, n=8–13, α=3–5: zero wrong verdicts, zero invalid models; scratch/prop-test.ts) and round-trip-tested (60 interrupted-and-resumed searches produce the identical verdict and model as uninterrupted runs).

Determinism is exact: no consuming rng anywhere; same CNF + same seed ⇒ byte-identical decisions, verdicts and certificates across runs and across a serialize/resume round trip.

Between `step()` calls the state is coherent and serializable — including **mid-propagation**: the pending queue and its head index are part of the state.

## 3. Frontier state format (`src/state.ts`) — the artifact's core

`forkbound-frontier/2` (v2 added the learned-clause DB, VSIDS activities, saved phases and conflict counters that the DPLL-era v1 did not carry), JSON, fixed key order (byte-stable). A frontier node carries:

- `assign`, `level`, `trail`, `trailLim` — assignment and decision stack
- `queue`, `qhead` — pending propagation queue (resume mid-propagation)
- `watches` — the two-watched-literal tables (the pruning state)
- `clauses` — the state-**owned** clause bodies, in the literal order the watch scheme has swapped them into (this is *not* the pristine CNF; the swap history is search state)
- learned-clause DB: the learned clause bodies (in id order, tombstones included), per-clause activity, plus per-var VSIDS activities, saved phases and conflict counters
- `decisions`, `reason` map, `stats`, `status`, `model`
- `prefix` — the decision literals on the current path (redundant, carried so ARM-RESTART can re-derive the assignment; note that with CDCL the re-derived assignment is a strict SUBSET of the carried one, because the carried learned clauses propagate more — that asymmetry is the mechanism under test)

Writes are atomic (tmp + rename), so a sandbox that dies at any moment leaves a loadable newest state — this is what makes "stop at any moment" safe, and why the Boat protocol stops the sandbox **before** forking (a fork of a *stopped* sandbox has everything; a fork of a *running* one uses the last background snapshot, taken each minute, and can miss the last minute of writes — docs.boat.dev/snapshots/resume-and-fork).

## 4. The two arms (`src/controller.ts`)

**Parent phase (identical, deterministic):** expand breadth-first; each split takes a decision, propagates it, and parks the sibling polarity as a second full state; terminal nodes are resolved and recorded. Stop when exactly `frontierWidth` (W) open states exist. All W states are written atomically to `frontier/`. Forced frontier decisions are **pre-flipped**, so each universe explores exactly its own subtree — universe-UNSAT means subtree-UNSAT, never instance-UNSAT (documented in the receipt semantics).

**ARM-FORK (local sim):** "fork" = copying the parent directory (frontier states + instance) into k branch directories, simulating `boat fork` copying the disk. Copy time is measured as `forkCopyMs` — the local stand-in for the fork overhead. Each universe atomically claims one node (`O_EXCL` claim file — the race protocol that would work across processes on one disk), deserializes the **full state from its own disk copy** — learned clauses included — and searches to completion. On Boat, the copy is replaced by `boat fork` of the stopped parent (docs say fork inherits the whole disk) and the claim is replaced by a per-fork index passed via the fork's env (forks accept their own env vars — docs.boat.dev/snapshots/resume-and-fork).

**ARM-RESTART:** fresh directory per universe containing ONLY the instance file. The universe re-derives its state from the prefix: force each decision, propagate from an empty queue, rebuild watch tables from scratch — **and starts with an empty learned-clause DB**. That drop is the mechanism under test: the fork universe inherits everything the parent learned; the restart universe must re-learn by re-doing the search. With CDCL the two arms legitimately diverge (different searches, different certificates); what must hold — and is test-enforced — is that both reach verified verdicts, and the restart arm verifiably starts with zero learned clauses.

**Two frontier protocols** (`src/controller.ts`): the breadth-first **decision-frontier split** (park both polarities at decision boundaries until W states exist — the fork-at-decision-points story) and the **trajectory-park protocol** (`--park-steps`: snapshot the parent search every K steps — deep handoffs where the learned DB has real content). The shallow split carries almost nothing (measured: at width 8 the parked states hold ~0 learned clauses); the trajectory protocol is the honest CDCL carry measurement.

**Verification:** every SAT result is verified by `src/checker.ts` (see §5) before it counts as the arm's win. Primary metric: wall-clock from arm start to first verified certificate. Secondary: VM-seconds (locally estimated as compute time; on Boat measured from receipt timestamps), and the state-carry tax = fork overhead (`forkCopyMs` locally; fork start-to-ready time on Boat) vs `rederiveMs`.

## 5. Certificate checker (`src/checker.ts`) — deliberately hostile

Zero imports from the engine; re-implements DIMACS parsing from scratch so an engine parser bug cannot validate a wrong certificate. Accepts `forkbound-cert/1`: comment lines, `c instance-sha256 <hex>`, `s SAT`, `v <lits> 0`. Rejects: hash mismatch, missing/incomplete assignment, out-of-range literals, contradictory assignments, unsatisfied clauses, malformed lines. The engine's own SAT results were in fact caught by this checker once (an instance-hash coupling bug) — the independence is not decorative.

## 6. Receipts (`src/receipts.ts`)

One JSONL line per universe, `forkbound-receipt/1` (forkatlas receipts style): `runId, arm, instanceSha256, seed, frontierWidth, branchId, frontierNodeId, frontierDepth, prefix, sandboxId, startMs, endMs, wallMs, computeMs, rederiveMs, forkCopyMs, stats{nodes,props,conflicts,decisionsTaken}, result(sat|unsat|timeout|claim-lost|invalid), certificateSha256, verified, simulated`. Validated on write; a `sat` line must carry `verified: true`. On Boat, `simulated: false` and `sandboxId` is a real `bx_*`.

## 7. Local calibration (2026-12-18, Apple M3 / 16 GB / macOS 27.0.1 / Node v26.11.1)

All numbers below are **measured locally** by `node scripts/calibrate.ts` (outputs in `runs/calibration/*.tsv|json`, gitignored; instances regenerated deterministically from the seeds shown). They are clearly separated from the pending Boat measurements, which do not exist yet.

### Single-node solve, frontier build, state size

| n | α | m | single-node solve (2M-step cap) | state file/node | serialize | deserialize (resume) | rederive (prefix) | rederive × resume |
|---|---|---|---|---|---|---|---|---|
| 100 | 4.1 | 410 | open (2M steps, 3.7 s) | 10.3 KB | 0.04–0.29 ms | 0.07–0.11 ms | 0.06–0.19 ms | 0.86–1.74× |
| 150 | 4.1 | 615 | open (2M steps, 5.0 s) | 16.0 KB | 0.06–0.07 ms | 0.09 ms | 0.08–0.23 ms | 0.86–2.43× |
| 200 | 4.1 | 820 | open (2M steps, 6.7 s) | 21.8 KB | 0.08 ms | 0.12 ms | 0.11–0.17 ms | 0.94–1.49× |
| 250 | 4.1 | 1025 | open (2M steps, 8.3 s) | 27.6 KB | 0.09–0.11 ms | 0.14 ms | 0.13 ms | 0.88–0.89× |
| 500 | 4.1 | 2146 | — (not run to cap) | 59.0 KB | 3.1 ms | 0.40 ms | 0.42 ms | 1.06× |
| 1000 | 4.1 | 4260 | — (not run to cap) | 120.5 KB | 1.5 ms | 0.71 ms | 0.62 ms | 0.88× |

No single-node solve at α=4.1 completed within 2M steps for any n ≥ 100 (plain DPLL, chronological backtracking — node counts grow steeply: n=60 instances solve in ~20–40k nodes, n=80 in ~10⁵–3×10⁶, n=120 exceeds 1.5×10⁶ on every seed tried). JSON state files do **not** bloat badly: 10–28 KB at the target n range, 120 KB even at n=1000 — so the compact serialization contingency was **not** triggered (forkbound-frontier/1 stays, still byte-stable and resumable).

### The DPLL-era negative result (what forced the CDCL pivot)

The calibration goal was to find the n where re-derivation from the prefix is ≥5–10× slower than resuming the carried state. **We could not find one, and we believe none exists for this engine at any reachable scale.** Reason: `rederiveState()` costs O(m + depth) — rebuild watch tables (fast, single pass) plus depth forced propagations — and `deserializeState()` also costs O(state size) ≈ O(m). The constants are comparable (JSON.parse is native; the re-derivation loops are JS but m is small). Measured ratios: 0.86–2.43× across n=100–1000, never approaching 5×.

Consequence for the thesis (stated plainly): for **derivable** search state — state that is a pure function of (CNF, prefix) — fork-mid-search cannot win on re-derivation savings, because re-derivation is nearly free. The fork arm's remaining live costs (fork start-to-ready, seconds per docs) are strictly larger than the restart arm's re-derivation cost. **The state-carry advantage must come from state that cannot be re-derived from the prefix** — e.g., CDCL learned clauses (derived from global conflict analysis across the whole run, not from any prefix), phase/activity heuristics, or Boat-level environment state (installed packages, caches, agent conversation memory — docs.boat.dev/integrated-agents/conversations). The current DPLL learns nothing; that is the identified mechanism and the natural next step, stated here before any live measurement.

What the local sim DOES establish (all test-enforced): fork-resume and prefix-re-derivation run provably identical searches (byte-identical decision sequences, verdicts, certificates); the frontier machinery, claims, races, verification and receipts all work end-to-end; and the state files are small enough to ride along any fork for free.

### CDCL calibration (same machine; `node scripts/calibrate.ts`, outputs `runs/calibration-v2.tsv`)

The engine was pivoted to CDCL precisely because of the negative result above. The measurement: run the parent search to a handoff point, then compare continuing from the **carried state** (learned-clause DB + VSIDS state included) against **re-deriving from the prefix** (fresh state, learned DB deliberately dropped — the mechanism under test), at increasing handoff depth:

| n | handoff (steps) | learned clauses carried | state size | fork ms | restart ms | rederive ms | fork/restart |
|---|---|---|---|---|---|---|---|
| 100 | 1,000 | 64 | 20.9 KB | 486 | 471 | 0.2 | 1.03 |
| 100 | 4,000 | 463 | 50.8 KB | 462 | 470 | 0.1 | 0.98 |
| 100 | 16,000 | 1,993 | 171.7 KB | 453 | 470 | 0.1 | 0.96 |
| 100 | 64,000 | 9,336 | 755.7 KB | 396 | 500 | 0.0 | **0.79** |
| 150 | 1,000 | 42 | 28.2 KB | 3,285 | 3,116 | 0.0 | 1.05 |
| 150 | 4,000 | 294 | 54.5 KB | 2,960 | 2,999 | 0.0 | 0.99 |
| 150 | 16,000 | 1,858 | 205.9 KB | 3,567 | 3,231 | 0.0 | 1.10 |
| 150 | 64,000 | 8,463 | 889.8 KB | 3,159 | 3,007 | 0.0 | 1.05 |
| 150 | 256,000 | 35,278 | 3,729.3 KB | 2,896 | 3,087 | 0.1 | 0.94 |

Honest reading:

1. **The carry advantage exists but is small and noisy: 0.79–1.10×**, with no clean scaling in the amount of carried learning (35k carried clauses at n=150 buys ~6%, 9k at n=100 buys ~21% once). The restart arm re-learns cheaply: on these instances, re-doing the search that produced the learned clauses costs about as much as the remaining search either way.
2. **State size is the real carry cost at deep handoffs**: the learned DB dominates — 3.7 MB at 256k steps (n=150). Serialization stays cheap (10.5 ms) relative to search time (seconds), so carrying remains practical; but it is no longer "free" in any meaningful sense at scale.
3. **On Boat the arithmetic gets harder for the fork arm, not easier**: fork pays machine start-to-ready (seconds, per docs.boat.dev/snapshots/resume-and-fork) while the restart arm's re-derivation measures ~0.1 ms. For fork-mid-search to win on wall-clock, the carried state must save MORE than the fork startup — i.e., re-derivation must be genuinely expensive, which on this problem family it is not at any n we can reach locally.

Net: the honest local evidence says the fork-mid-search thesis is **at parity on derivable-plus-learnable search state** — the mechanism is real (tested), the advantage is not demonstrated. The live spike can only move this by measuring real fork latency; the artifact publishes whatever it measures.

## 8. Live-spike design and EXECUTED RESULT (2026-12-22)

**Gate (was):** the Boat account is blocked (`subscription_required`). Nothing creates, starts, forks or resumes a sandbox until the subscription is active. The live driver (`src/boat.ts`) enforces this with `assertLiveGate()`: it throws unless `FORKBOUND_LIVE=1` **and** a read-only `boat limits` confirms the account. Tests never set the flag. **The gate was lifted on 2026-12-22** (gifted `box_20` plan, `canStart:true`) and the spike below was executed the same day.

### Run matrix on the $20 plan (numbers from docs.boat.dev/limits and /machines)

Plan facts: **12 / 60 / 200** included starts per minute/hour/day (rolling windows, no reset date), **1,200** max starts/day; extra starts **$0.03** (201–300/day), **$0.05** (301–400), **$0.07** (401–1,200); create, fork **and resume each count as one start**; a failed start (before a machine is assigned) does not count; **boat never queues a start** — retry after `nextStartAt`. `small` machine: **$0.018/h**, 2 vCPU, 4 GB.

Self-imposed caps (stricter than the plan): **concurrency ≤ 8** sandboxes at once, **TTL ≤ 1800 s** per sandbox (forks default to 1 h lifetime — docs say a fork does not inherit the source's TTL, so we always pass `--ttl 1800`), **≤ 6 starts/min scheduled** (headroom for one retry inside the 12/min window).

Matrix for W = 8 frontier nodes:

| step | action | starts |
|---|---|---|
| 1 | `boat new --type small --ttl 1800` (parent), upload repo + instance | 1 |
| 2 | parent phase builds frontier, `boat stop` (STOP BEFORE FORK) | 0 |
| 3 | wave 1: `boat fork` ×8, `--type small --ttl 1800`, env `FORKBOUND_BRANCH_INDEX=i` | 8 |
| 4 | each fork: `boat exec --timeout 0 node src/cli.ts universe --index i`; first verified cert wins; `boat stop` each | 0 |
| 5 | ARM-RESTART: `boat new` ×8 (fresh sandboxes, same instance file only), re-derive + search | 8 |
| 6 | aggregate receipts; verify every certificate with the standalone checker; tear down | 0 |

Total ≈ **25 starts** (1 + 8 + 8 + 8), one wave, comfortably inside 12/min, 60/hr, 200/day at **$0 extra-start cost**. Compute cost anchor: 8 small sandboxes × 0.5 h × $0.018/h ≈ **$0.072**; even 8 sandboxes × 8 h ≈ $1.15 — the plan's included starts and hourly rates keep the whole spike under ~$2, with extra-start wallet set to `fail` (`boat billing extra-starts fail`) so an overrun **fails loudly instead of spending**. A calibration pass (find (n, α, seed) where single-sandbox search takes minutes, not hours) precedes the measured run and uses the same caps.

Pacing rules encoded in `planRunMatrix()` (pure, unit-tested): at most 8 forks/wave; parent resume + forks per wave ≤ 12/min; waves ≥ 1 minute apart in wall-clock; extra-start cost estimated by bracket (tested against the documented 0.03/0.05/0.07 schedule).

### Live-spike checklist

1. [x] 2026-12-22 — subscription active; `boat limits` showed `canStart:true`, `small` available, 12/60/200 starts.
2. [x] 2026-12-22 — `boat billing extra-starts` mode `fail` confirmed before any starts (never triggered; `$0` extra-start spend all day).
3. [x] 2026-12-22 — calibration in-sandbox: landed on **n=150, α=4.1, seed=2026**, instance sha256 `3fab552341110664a86a74d9ff817aebdc7b0c080c1e10c372e4f4c713d3a34d` — generated independently on the local M3 and inside the sandbox, **byte-identical (sha match)**; re-verified a third time locally after the run.
4. [x] 2026-12-22 — ARM-FORK executed (see below).
5. [x] 2026-12-22 — ARM-RESTART executed, with one protocol deviation (see notes).
6. [x] 2026-12-22 — **all 16 certificates verified locally** by the standalone checker (`node src/cli.ts check runs/live/instance.cnf <cert> --sha256 3fab5523…`): 16 pass, 0 fail.
7. [x] 2026-12-22 — `runs/live/receipts.jsonl` written (16 records, `simulated:false`); analysis below.
8. [x] 2026-12-22 — kill criterion **TRIGGERED and reported as falsification** (see verdict).
9. [x] 2026-12-22 — teardown: all 16 fork/restart sandboxes stopped and gone from `boat list`; parent `bx_jdeqz9kd` stopped explicitly; final `boat list` → 0 sandboxes.

### What actually ran (2026-12-22, all times UTC, all machines `small` 2 vCPU / 4 GB)

Setup: parent `bx_jdeqz9kd` ("fb-cal"); parent phase ~1 s: 8 parks `t0..t7` at 16k-step intervals of one CDCL trajectory (`parentSteps` 128,000), learned clauses 1,858→17,423, state bytes 210,869→1,865,520. Stop→wait: **3.77 s** from `boat stop` to `state=stopped` **and** `lastSnapshotStatus=completed` (the invariant from the B-1 spike; forking earlier risks the pre-stop snapshot).

**ARM-FORK** — 8 forks (`bx_hy3pqbde…bx_9g98ka3c`), `--ttl 1800`, `FORKBOUND_BRANCH_INDEX=i`; each resumed its park **from its own disk** (carried state, `rederiveMs=0`): 8/8 `sat`, 8/8 self-verified, 8/8 verified locally by the standalone checker.

**Fork fidelity (the cleanest positive result):** the parks are checkpoints of one deterministic trajectory, and every fork's arithmetic is exact to the node — total nodes 755,551 in all 8 = `offset_i + remaining_i` (t0: 15,290 + 740,261; t7: 120,835 + 634,716; the difference 105,545 is exactly the work between the two parks). Eight physical machines resumed eight different mid-search states and converged to the **byte-identical certificate** (sha256 `209e91b8…`). Fork+resume on Boat reproduced the parent's computation exactly.

**ARM-RESTART** — as designed (8 fresh sandboxes) it failed operationally: `runs/` is gitignored so `boat push` shipped no instance (ENOENT ×8, auto-stopped; create+push for 8 measured **12.5 s**). Recovered with **0 extra starts** by running the 8 universes sequentially inside the parent box: 7/8 first pass; `u6` hit a conflict at prefix depth 38 (reproduced locally: a CDCL prefix is only consistent together with its learned context — `rederiveState` now resolves such conflicts best-effort and reports `prefixApplied`), rerun → `sat`, verified, 5,726 ms. 8/8 certificates verified locally. The restart universes verifiably start with an empty learned DB (invariant in `src/universe.ts`; t0 replay check: `prefixApplied` 30/30, `learned=0`).

### The matched measurement (same instance, same 8 parks; restart re-derives the same decision prefixes)

| park | nodes@park | learned@park | FORK: remaining nodes / ms | RESTART: nodes / ms | node saving | wall Δ (restart−fork) |
|---|---|---|---|---|---|---|
| t0 | 15,290 | 1,858 | 740,261 / 6,350 | 789,160 / 6,334 | 6.2% | −16 ms |
| t1 | 30,352 | 4,235 | 725,199 / 10,600 | 814,163 / 8,347 | 10.9% | −2,253 ms |
| t2 | 45,536 | 6,257 | 710,015 / 9,360 | 781,814 / 6,613 | 9.2% | −2,747 ms |
| t3 | 60,641 | 8,463 | 694,910 / 6,532 | 749,982 / 5,071 | 7.3% | −1,461 ms |
| t4 | 75,814 | 10,474 | 679,737 / 11,403 | 788,861 / 6,200 | 13.8% | −5,203 ms |
| t5 | 90,881 | 12,670 | 664,670 / 5,257 | 858,986 / 7,245 | 22.6% | +1,988 ms |
| t6 | 105,777 | 15,224 | 649,774 / 3,648 | 801,421 / 5,723 | 18.9% | +2,075 ms |
| t7 | 120,835 | 17,423 | 634,716 / 3,610 | 730,328 / 4,518 | 13.1% | +908 ms |
| **Σ** | | | **56,760 ms** | **50,051 ms** | **6–23% fewer nodes** | **fork arm slower** |

("FORK: remaining nodes" = receipt total minus the parent's progress at the park, i.e. the work the fork universe itself did; fork `rederiveMs=0` by construction, restart `rederiveMs` 1–4 ms. Per-park wall deltas are single-run samples on different physical machines — noisy, sign-mixed; the node counts are exact.)

### Verdict (measured, 2026-12-22)

**Falsified at this scale, as the kill criterion anticipated:** carrying the learned-clause DB through a fork saves **6.2–22.6% of the remaining search nodes** (positive at all 8 parks, growing with the carried DB), but that saving is worth **≈0.3–2 s** of compute per universe at n=150 — while the fork path pays **seconds** of orchestration overhead (stop→snapshot-complete wait 3.77 s, fork creation/pacing, ready polling) against the restart path's **1–4 ms** re-derivation and ~1.6 s/box create+push. Total compute-seconds actually favor restart (50.1 s vs 56.8 s — the fork arm's per-box times are noisier and include deserializing up to 1.9 MB of state JSON). **Fork-mid-search does not beat checkpoint-restart on wall-clock for CDCL solver state on Boat at this problem scale.**

The boundary condition is now measured, not assumed: the carried state must save **more compute than ~seconds of fork turnaround** — i.e. much longer remaining search per fork (hours, not seconds), much larger learned databases, or state that cannot be re-derived by re-running the search at all. That last category is exactly what Boat's agent conversations (docs.boat.dev/integrated-agents/conversations) contain and what a solver's state lacks: for them, re-derivation is not merely slow but impossible, which is where fork-at-decision-point should win. That boundary — measured here for solver state, argued from the docs for agent state — is the artifact's finding.

### Protocol notes (honest record; each cost us something)

1. **Parks are checkpoints of one trajectory, not sibling branches.** `buildFrontierTrajectory` parks 8 states along a single search path, so the fork arm measured 8 resumes of the *same* computation at different offsets — the identical totals are a resume-exactness proof and the fork-overhead measurement is valid, but "8 universes exploring 8 different frontiers in parallel" is **not** what ran. *(Measured 2026-12-24: see the sibling-branch run below.)*
2. **Restart receipts mislabeled `prefix`.** The restart receipts' `prefix` field recorded the post-run (post-backjump) decision stack, not the input prefix — found during analysis because it made the arms look unmatched. The input prefixes were correct (verified by replaying `rederiveState` on the park prefixes: full application, zero learned clauses). Fixed in `src/universe.ts` (receipts now record the input); the collected receipts retain the old field, and `frontierDepth` there means `prefixApplied`.
3. **Exec-window anomaly.** The fork-arm exec driver started before the await-idle loop logged readiness, so the orchestrator's end-to-end wall number for the fork arm is not clean; we stand behind the per-component numbers above, not a single end-to-end fork-arm wall figure. Sandbox clocks and the local clock also disagree; no cross-clock arithmetic is used.
4. **`boat snapshot tree` returns 500** (reproduced 3×, both sandbox and snapshot ids). Documented, not relied on; `snapshot pull` works and is what we used.
5. **`boat push` ships git-tracked files only**; `runs/` is gitignored, so instances/frontier states must be generated in-sandbox (or force-added) — this is what broke the first restart attempt.

Cost of the whole spike: **22 starts** (of the 25 self-imposed budget; `boat limits` day counter 22/200 at close), ~2,530 s of compute credits, **$0 extra-start spend**, wallet $19.97 after.

### Sibling-branch run — 2026-12-24 (the design upgrade: 8 genuinely divergent subtrees)

The trajectory run proved resume-exactness but its parks were checkpoints of ONE search path (note 1 above). This run measures the original design: **8 sibling branches exploring disjoint subtrees.**

Implementation (`splitAtDecision` in `src/solver.ts`, `parent --sibling` in `src/parent.ts`): grow a BFS frontier by splitting the engine's own VSIDS choice **both ways** until W=8 states (8 branches = all ±-combinations of the top-3 split variables), verify pairwise disjointness on assigned variables, then deepen each branch 16k steps so every park carries its own independently-grown learned DB (1,204–1,858 clauses each), then park. Parks byte-identical across machines (local dry run vs in-sandbox: same depths, learned counts, byte sizes — determinism again). 3 new tests (44 total): disjoint+round-trip, byte-determinism, divergence.

Run: same instance (sha `3fab5523…`); parent `bx_msf6tbeq`; stop→snapshot-completed **~27 s** (slower than the trajectory run's 3.77 s — parks written seconds before stop; the stop→completed wait is not constant, budget for it); forks ×8 at 14:22:31–35; **ARM-FORK all 8 → sat, verified**; **ARM-RESTART** = 8 fresh sandboxes, create+push+exec each (the runs/-not-pushed gotcha fixed: `instance.cnf` is now git-tracked, so `boat push` ships it), all 8 → sat, verified. **All 16 certificates verified locally by the standalone checker (16 pass, 0 fail).**

| park | split sign (vars 1,2,3) | learned@park | FORK remaining nodes / ms | RESTART nodes / ms | node saving |
|---|---|---|---|---|---|
| t0 | +,+,+ | 1,739 | 2,189,891 / 126,143 | 2,077,360 / 90,584 | −5.4% |
| t1 | +,+,− | 1,598 | 978,957 / 20,602 | 1,017,681 / 18,095 | +3.8% |
| t2 | +,−,+ | 1,218 | 2,383,719 / 207,572 | 2,931,513 / 284,786 | +18.7% |
| t3 | +,−,− | 1,204 | 1,177,578 / 37,675 | 963,799 / 13,166 | −22.2% |
| t4 | −,+,+ | 1,595 | 2,572,678 / 214,641 | 2,568,438 / 159,485 | −0.2% |
| t5 | −,+,− | 1,534 | 3,959,119 / 480,922 | 3,929,342 / 653,977 | −0.8% |
| t6 | −,−,+ | 1,729 | 2,536,474 / 57,799 | 2,592,026 / 235,260 | +2.1% |
| t7 | −,−,− | 1,858 | 740,258 / 11,512 | 690,835 / 5,099 | −7.2% |
| **Σ** | | | **1,156,866 ms** | **1,460,452 ms** | mixed |

**What the sibling run changes:**

1. **Diversity: proven, not assumed.** 8 branches → **8 distinct certificates** (the trajectory run's 8 were one certificate), fork-universe work spans **755,551–3,974,553 nodes and 11.5–480.9 s wall**. The race is real.
2. **The carry effect is NOT monotone on divergent subtrees.** Node savings flip sign per branch (+18.7% to −22.2%): with only ~1.2–1.9k carried clauses (16k-step parks) against 1–4M-node subtrees, the restart's re-search sometimes finds a *better* trajectory than the carried one — early learned clauses can mislead as easily as they prune. Aggregate compute-seconds still favor fork by ~21% (1.157 Ms vs 1.460 Ms), but this is one sample per branch, sign-mixed. Honest statement: **carry benefit scales with carried-DB size relative to remaining work; at shallow parks it is noise.** (The trajectory run carried up to 17.4k clauses and showed consistent +6–23% node savings — consistent with this scaling story.)
3. **Fork overhead amortizes as branches deepen.** With a 480 s branch dominating the race, the fork path's ~27 s stop-wait + seconds of fork creation becomes marginal; fork-arm and restart-arm wall for the whole W=8 race are comparable (fork ≈ stop 14:21:11 → last fork verdict ~14:30 ≈ 9.3 min; restart ≈ creates 14:29:52 → r5 verdict ≈ 14:47 ≈ 17 min, inflated by an operator error — see below). The boundary condition from the trajectory run (overhead vs carry) is a *ratio* that shifts with branch depth: seconds of overhead matter at 6-second branches, vanish at 500-second ones.
4. **Operator error, recorded:** I stopped restart box r5 mid-exec (mistook an `idle` poll for completion while its exec was still buffered); resumed it and re-ran the universe (sat, verified, 653,977 ms — inflated relative to siblings by the resume/mid-run conditions). Cost: 1 extra start. Lesson encoded: a box going `idle` while `boat exec` is pending means the exec ENDED, but verify the verdict line before stopping anything.

Budget: **17 starts counted by `boat limits`** (1 parent + 8 forks + 8 restarts; the two r5 resumes did not increment the day counter), wallet $19.95 after, $0 extra-start spend, max concurrency 9 observed for <1 min (8 forks + finishing parent — plan limit 100, self-cap 8… the parent was already `stopped` at fork time, so the observed steady-state concurrency was 8). Teardown: `boat list` → **0 sandboxes**.

**Updated verdict sentence:** fork-mid-search loses on wall-clock when branches are seconds-deep (trajectory run, measured) and breaks even at minutes-deep branches (sibling run, measured) — while the carried-state benefit itself stays modest and non-monotone at shallow parks. The mechanism is real (node arithmetic exact, diversity total, 16/16 certificates verified); the open question the artifact hands forward is the scaling of carry-value with carried-DB size and branch depth.

## 9. Determinism and honesty invariants

- Same (instance bytes, seed, width) ⇒ byte-identical frontier files, identical per-node verdicts and certificates across arms and across runs (test-enforced).
- Branching is a pure function of the assignment set (no consuming rng in the search loop) — the property that makes fork-resume and re-derivation run the same search.
- The checker shares no code with the engine; all published certificates pass it.
- No fabricated numbers: every Boat number in this document is from the cited doc pages fetched 2026-12-18; every local number is reproducible from the committed fixtures and commands. Local numbers are labeled local; the fork-vs-restart wall-clock claim is only made after the live spike.

## 10. Scope boundaries

Program search, not agent search (no LLM in the loop — zero token cost, clean measurement, stated in README). One problem family measured (3-SAT); Ramsey family wired but unmeasured. Certificate hunting only — no UNSAT proofs of whole instances. Fork overhead on Boat is measured (start-to-ready time from receipts), not assumed from docs ("ready in a few seconds" is the docs' claim, our receipt is ours).

## Doc citations

All fetched 2026-12-18 via r.jina.ai (raw caches in `docs-cache/`, gitignored):

- https://docs.boat.dev/snapshots/resume-and-fork — fork semantics (stopped-sandbox forks have everything; running forks use the 1-minute background snapshot; forks do not inherit TTL; own env accepted; resume/fork ready in a few seconds; waits for a machine when none free)
- https://docs.boat.dev/snapshots/whats-saved — what a snapshot saves (disk)
- https://docs.boat.dev/snapshots/stop — stop semantics; stop takes the last snapshot
- https://docs.boat.dev/limits — start counting (create/fork/resume each = 1 start), $20 plan 12/60/200 + 1,200/day, extra-start brackets $0.03/$0.05/$0.07, never queued, `nextStartAt`, `boat limits`, auto-stop default 1 h
- https://docs.boat.dev/machines — sizes and rates (`small` $0.018/h, 2 vCPU, 4 GB)
- https://docs.boat.dev/recipes/parallel-agents — fan-out pattern for many sandboxes
- https://docs.boat.dev/cli-reference — `boat new / stop / fork / exec / limits / billing extra-starts`
- https://docs.boat.dev/integrated-agents/conversations — conversations survive stop and return on resume/fork (context for why fork-at-decision-point matters for agent workloads; unused by this artifact's searcher, which deliberately runs with no agent in the loop)
