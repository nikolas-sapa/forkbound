# forkbound X-launch package — copy, storyboard hooks, disclosure framing

Status: DRAFT — nothing posted. Numbers below are the TWO live runs (trajectory 2026-12-22, sibling-branch 2026-12-24; same n=150 instance, 32 verified receipts) unless marked local. Slot: still TBD — nothing ships until Nikolas says so.
Voice: engineer reporting measurements, not marketing. Caveats stated as a flex. House style follows forkatlas/docs/x-launch-copy.md.

---

## 1. HOOK OPTIONS (pick one — the first line decides everything)

**A — the divergence hook (recommended, now backed by the sibling run):**
> i forked a running SAT search into 8 universes, each mid-subtree. eight branches, eight different certificates, work spanning 11 seconds to 8 minutes. then i measured whether carrying all their learned state beats re-deriving it from scratch. the answer depends on one number, and i can tell you the exact crossover.

**B — the learned-clauses hook:**
> i gave eight forked universes everything my search had learned. all eight came back with different certificates and one of them ran 42x longer than the others. then i measured whether carrying the learning beat re-deriving it. mostly no — and the branch where it flipped is the interesting part.

**C — the receipt hook:**
> eight physical machines resumed eight mid-search states of the same deterministic search. every receipt, node count and certificate reproduces byte-for-byte on any machine. every claim in this thread is one of those receipts.

A is the strongest now: it has scale (divergence), surprise (one branch 42x), and a measured boundary instead of a flat negative.

---

## 2. MAIN POST COPY (body — no links, video attached)

### Variant 1 — recommended, tight

```
i forked a running SAT search into 8 universes, each one resuming a different subtree mid-search — learned clauses, heuristic weights, the whole machine state, carried by the fork itself. eight branches came back with eight different certificates. one ran 11 seconds. one ran 8 minutes.

the control: the same 8 branches, restarted fresh — re-derive the decision prefix, empty learned database, re-learn everything from zero.

result: carrying the learning did NOT reliably win. at shallow parks (a few thousand carried clauses against millions of remaining nodes) the fresh universes sometimes found a BETTER trajectory than the carried one — carried clauses prune, but they also mislead. across both runs, carrying only paid when the carried database was large relative to the work left.

and the fork overhead itself? seconds. it decided the race when branches were 6 seconds deep. it vanished when a branch was 8 minutes deep.

that's the whole design rule, measured twice: forking mid-search pays when the state can't be re-derived — and the overhead only matters at small scale. agent memory, environment, the stuff that dies with the process: that's the state worth forking for. solver state mostly isn't, and now i know exactly why.

that's a design rule, not an opinion. <link>
```

### Variant 2 — measurement-forward, for the devtools crowd

```
two live runs, same 150-var instance, 16 universes on real VMs. receipts for every number.

run 1 (trajectory parks): 8 forks of one search path. node arithmetic exact to the unit on all 8 physical machines, byte-identical certificates. carry saved 6–23% of remaining nodes at every handoff. still lost on the clock: 3.77s waiting for the stop's snapshot to seal vs 4ms to re-derive.

run 2 (sibling parks — the real race): 8 DISJOINT subtrees (all ±-combos of the top-3 split variables, disjointness machine-verified). 8 distinct certificates, 755k–3.97M nodes, 11.5s–480.9s per branch. carry effect flipped SIGN per branch (−22% to +19% of remaining nodes): shallow parks carry too little learning to beat a fresh re-search. aggregate: fork arm did 21% less total compute.

falsified at small scale, break-even at large — with the crossover measured. full harness open, 39 starts of a $20 plan, $0 overage. (video)
```

Variant 1 for the main post. Variant 2 kept in reserve as a follow-up post or for a devtools-specific quote later.

---

## 3. FIRST REPLY (links + citations + honesty — post within 60s of main)

```
instrument + data + harness, all open:

repo: github.com/<user>/forkbound
live runs: n=150 random 3-SAT (sha 3fab5523…, byte-identical generated on two machines); trajectory run 2026-12-22 (8 parks of one path), sibling run 2026-12-24 (8 disjoint subtrees); 32 receipts (simulated:false), all 32 certificates verified by an independently-implemented checker on a separate machine
per-park tables: <DESIGN.md §8 — trajectory: +6.2–22.6% node savings every park; sibling: −22.2% to +18.7% per branch, fork arm 21% less aggregate compute>

honest scope: one problem family (random 3-SAT near the satisfiability threshold), one instance size, program search not agent search. the carry was ~1.2–17.4k clauses per park against millions of nodes — the scaling question (bigger DBs, deeper branches) is open and stated as open. nothing here is a claim about agent workloads; that boundary is argued from the mechanism, not measured.

the interesting negative: we went in expecting fork-mid-search to win and built the whole harness to prove it. it lost on wall-clock at seconds-deep branches and broke even at minutes-deep — and the carried learning itself was non-monotone, which is the part nobody's intuition gets right.

we pre-registered the run matrix and the kill criteria in the repo (git log) before running any of it. the kill criterion fired on day one and we're reporting it.
```

---

## 4. DISCLOSURE / INDEPENDENCE FRAMING — the honest position, verifiable

Facts (all git-verifiable):
- Harness, run matrix, and kill criteria committed **before** the live spike runs (this repo, commit history)
- Calibration numbers are regenerable: `node scripts/calibrate.ts` from a clean checkout
- Every SAT result passes an independently-implemented checker (`src/checker.ts`, zero shared code with the engine) — the checker caught a real bug during development, which is why it exists

The honest sentence (use in reply and anywhere challenged):
> "the harness is open and the numbers regenerate from a clean checkout. we report the run where forking lost, because that's what the measurement said. the fork tree still ships — it's the fastest way to see which state is worth carrying."

Never write: "first", "novel", "breakthrough", "10x". Always write: "measured", "the fork overhead dominated", "consistent with", "we could not detect an advantage at this scale".

---

## 5. PRODUCTION CHECKLIST (launch eve + day-of)

eve:
- [ ] capture demo (storyboard in docs/demo-storyboard.md) — beats 1:1
- [ ] edit: real cursor, native mp4 ≤90s; 20s cut exists separately for the storyboard version
- [ ] final read of main post copy aloud — cut anything that sounds like marketing

day-of:
- [ ] post native video + variant 1 copy in the chosen window
- [ ] within 60s: first reply with links + calibration numbers
- [ ] reply window: every substantive comment; log engagement
- [ ] +24h: decide on ≤60s cutdown
