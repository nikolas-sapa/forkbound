# forkbound

**A search that forks itself.** A backtracking SAT search whose decision-frontier states are complete, disk-resumable machine states — so instead of re-deriving state per branch, the sandbox itself is forked, and each fork explores one frontier node with the full search state (trail, propagation queue, watch tables, clause order) carried for free by Boat's fork.

## 20-second demo (what the live run will look like)

One sandbox descends a search tree on a hard random 3-SAT instance. At every decision it atomically writes the *other* branch's full state to disk. When 8 such states are parked, the machine is stopped and forked into 8 universes (`boat fork` on a stopped sandbox copies everything — docs.boat.dev/snapshots/resume-and-fork). Each universe resumes a different frontier node — not from a saved prefix, but from the machine's own disk, mid-search, propagation queue and all. A tree of universes hunts a certificate. The first universe to finish writes a satisfying assignment; the **independent checker** (`src/checker.ts`, zero shared code with the engine) accepts it only if every clause checks and the instance hash matches. Meanwhile a control arm re-derives each frontier state from scratch in a fresh sandbox — re-forcing the prefix, re-propagating, rebuilding watch tables — and we measure the difference.

Locally, the entire harness already runs with "fork" = directory copy:

```sh
node src/cli.ts gen --n 60 --alpha 4.1 --seed 2026 -o runs/demo.cnf
node src/cli.ts bench --instance runs/demo.cnf --width 8 --concurrency 4 --seed 2026 -o runs/demo
# [arm=fork]    WIN fork-u0 (143ms); compute=133ms rederive=0ms    forkCopy=4ms
# [arm=restart] WIN restart-u0 (127ms); compute=125ms rederive=0ms forkCopy=0ms
node src/cli.ts check runs/demo/fork/instance.cnf <winning.cert> --sha256 <instance-sha>
```

In the local sim above (n=60, ratio 4.1, frontier width 8), both arms agree on every frontier node's verdict and produce byte-identical certificates; per-node work is identical (e.g. node f1: 18,559 nodes on both arms). The per-branch receipts land in `runs/demo/receipts.jsonl`.

## What is measured (and what is not)

- **Primary metric (live spike, on Boat):** wall-clock to verified certificate, ARM-FORK vs ARM-RESTART, same instance, same seed, same frontier. Secondary: VM-seconds (small machine, $0.018/h per docs.boat.dev/machines) and the **state-carry tax** = fork overhead vs re-derivation time.
- **Honest limitations:**
  - This is **program search, not agent search** — a deterministic DPLL with zero LLM in the loop, by design: token cost zero, measurement clean.
  - One problem family wired end-to-end (random 3-SAT near the satisfiability threshold, α ≈ 4.267); a Ramsey 2-coloring encoder exists as a secondary family with the same checker (smoke-tested on K6/K7 only; **no Ramsey novelty claimed** — we only rely on the known lower bound R(5,5) ≥ 43, checked against public sources on 2026-12-18).
  - Locally, "fork" is a directory copy and re-derivation is cheap at n=60 — the fork-vs-restart claim is **measured on Boat in the live spike, not assumed**.
  - A universe's UNSAT means *its subtree* is UNSAT (frontier decisions are pre-flipped), not the whole instance; we hunt certificates, we do not prove instance-UNSAT.
  - Re-derivation reproduces the same *search*, not the same bytes: watch-list order carries parent history, so serialized states differ from freshly derived ones while decision sequences, verdicts and certificates match (test-enforced).

## Reproduce

```sh
npm install            # typescript + @types/node only (dev deps)
npx tsc --noEmit       # typecheck
npm test               # 38 tests, node:test, zero runtime deps
```

No LLM keys, no Boat account needed for the local sim. The Boat live driver exists (`src/boat.ts`) but is hard-gated; **nothing runs on Boat until the subscription is active** (see DESIGN.md for the run matrix, pacing, cost anchors and kill criteria).
