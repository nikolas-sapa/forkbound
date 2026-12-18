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

Deterministic DPLL, no clause learning, chronological backtracking, two-watched-literal unit propagation. Branching: static Jeroslow–Wang priority with a seeded, non-consuming deterministic jitter (hash of seed+var), ties broken by variable index. **The search loop consumes no randomness**: decision choice is a pure function of the assignment *set* and the CNF — this is load-bearing, because unit propagation is confluent (unique fixpoint set) but watch-list *order* carries machine history; making branching a function of the set (not the order) is what makes a fork-resumed state and a freshly re-derived state provably run the same search. (We found this the hard way: with rng-in-the-loop, per-node work diverged 2,234 vs 15,064 nodes between arms on the demo instance; after the fix, 18,559 vs 18,559, decision sequences identical.)

Between `step()` calls the state is coherent and serializable — including **mid-propagation**: the pending queue and its head index are part of the state.

## 3. Frontier state format (`src/state.ts`) — the artifact's core

`forkbound-frontier/1`, JSON, fixed key order (byte-stable). A frontier node carries:

- `assign`, `level`, `trail`, `trailLim` — assignment and decision stack
- `queue`, `qhead` — pending propagation queue (resume mid-propagation)
- `watches` — the two-watched-literal tables (the pruning state)
- `clauses` — the state-**owned** clause bodies, in the literal order the watch scheme has swapped them into (this is *not* the pristine CNF; the swap history is search state)
- `clauseState`, `decisions`, `flipped`, `order`, `stats`, `status`, `model`
- `prefix` — the decision literals from the root (redundant, carried so ARM-RESTART can re-derive and we can measure the re-derivation cost against the fork's free carry)

Writes are atomic (tmp + rename), so a sandbox that dies at any moment leaves a loadable newest state — this is what makes "stop at any moment" safe, and why the Boat protocol stops the sandbox **before** forking (a fork of a *stopped* sandbox has everything; a fork of a *running* one uses the last background snapshot, taken each minute, and can miss the last minute of writes — docs.boat.dev/snapshots/resume-and-fork).

## 4. The two arms (`src/controller.ts`)

**Parent phase (identical, deterministic):** expand breadth-first; each split takes a decision, propagates it, and parks the sibling polarity as a second full state; terminal nodes are resolved and recorded. Stop when exactly `frontierWidth` (W) open states exist. All W states are written atomically to `frontier/`. Forced frontier decisions are **pre-flipped**, so each universe explores exactly its own subtree — universe-UNSAT means subtree-UNSAT, never instance-UNSAT (documented in the receipt semantics).

**ARM-FORK (local sim):** "fork" = copying the parent directory (frontier states + instance) into k branch directories, simulating `boat fork` copying the disk. Copy time is measured as `forkCopyMs` — the local stand-in for the fork overhead. Each universe atomically claims one node (`O_EXCL` claim file — the race protocol that would work across processes on one disk), deserializes the **full state from its own disk copy**, and searches to completion. On Boat, the copy is replaced by `boat fork` of the stopped parent (docs say fork inherits the whole disk) and the claim is replaced by a per-fork index passed via the fork's env (forks accept their own env vars — docs.boat.dev/snapshots/resume-and-fork).

**ARM-RESTART:** fresh directory per universe containing ONLY the instance file. The universe re-derives its state from the prefix: force each decision, propagate from an empty queue, rebuild watch tables from scratch — then searches to completion. Its `rederiveMs` is exactly the work a fresh sandbox pays and a fork inherits for free. Tests enforce that a restart universe's disk contains no carried state and that both arms reach identical verdicts and byte-identical certificates per node.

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

### Honest negative result: re-derivation is NOT 5–10× slower — it is roughly free

The calibration goal was to find the n where re-derivation from the prefix is ≥5–10× slower than resuming the carried state. **We could not find one, and we believe none exists for this engine at any reachable scale.** Reason: `rederiveState()` costs O(m + depth) — rebuild watch tables (fast, single pass) plus depth forced propagations — and `deserializeState()` also costs O(state size) ≈ O(m). The constants are comparable (JSON.parse is native; the re-derivation loops are JS but m is small). Measured ratios: 0.86–2.43× across n=100–1000, never approaching 5×.

Consequence for the thesis (stated plainly): for **derivable** search state — state that is a pure function of (CNF, prefix) — fork-mid-search cannot win on re-derivation savings, because re-derivation is nearly free. The fork arm's remaining live costs (fork start-to-ready, seconds per docs) are strictly larger than the restart arm's re-derivation cost. **The state-carry advantage must come from state that cannot be re-derived from the prefix** — e.g., CDCL learned clauses (derived from global conflict analysis across the whole run, not from any prefix), phase/activity heuristics, or Boat-level environment state (installed packages, caches, agent conversation memory — docs.boat.dev/integrated-agents/conversations). The current DPLL learns nothing; that is the identified mechanism and the natural next step, stated here before any live measurement.

What the local sim DOES establish (all test-enforced): fork-resume and prefix-re-derivation run provably identical searches (byte-identical decision sequences, verdicts, certificates); the frontier machinery, claims, races, verification and receipts all work end-to-end; and the state files are small enough to ride along any fork for free.

## 8. Live-spike design (NOT yet executed — gate below)

**Gate:** the Boat account is blocked (`subscription_required`). Nothing creates, starts, forks or resumes a sandbox until the subscription is active. The live driver (`src/boat.ts`) enforces this with `assertLiveGate()`: it throws unless `FORKBOUND_LIVE=1` **and** a read-only `boat limits` confirms the account. Tests never set the flag. Read-only `boat --help` / `boat limits` are the only Boat commands this phase may run.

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

1. [ ] Subscription active; `boat limits` read-only shows account OK and `small` available (`machineTypes`).
2. [ ] `boat billing extra-starts fail` — overrun protection before any starts.
3. [ ] Calibration: single sandbox, n ∈ {100, 150, 200, 300}, α ∈ {4.1, 4.2}, pick (n, α, seed) where parent search takes ≥ 60 s and neither arm times out; record instance sha.
4. [ ] Run matrix above (ARM-FORK), pacing per `planRunMatrix`, TTL 1800, concurrency ≤ 8.
5. [ ] Run ARM-RESTART with the same instance/seed/width.
6. [ ] Verify every certificate with `node src/cli.ts check` (standalone checker) on the LOCAL machine, not just in-sandbox.
7. [ ] Emit `receipts.jsonl` (`simulated: false`), compute wall-clock/VM-seconds/state-carry tax; only measured numbers get published.
8. [ ] Kill criteria (any one triggers teardown): no verified certificate from either arm within TTL; fork overhead ≥ re-derivation time (thesis falsified — report the falsification); start-limit errors not resolvable by pacing; any sandbox billing anomaly.
9. [ ] Tear down all sandboxes; `boat limits` to confirm zero concurrency.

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
