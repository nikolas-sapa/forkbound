# forkbound X-launch package — copy, storyboard hooks, disclosure framing

Status: DRAFT — nothing posted. Numbers below are the LIVE run of 2026-12-22 (n=150 on Boat, 16 verified receipts) unless marked local. Slot: still TBD — nothing ships until Nikolas says so.
Voice: engineer reporting measurements, not marketing. Caveats stated as a flex. House style follows forkatlas/docs/x-launch-copy.md.

---

## 1. HOOK OPTIONS (pick one — the first line decides everything)

**A — the learned-clauses hook (recommended):**
> i gave eight forked universes everything my search had learned — every conflict clause, every heuristic weight. all eight came back with the exact same certificate, byte for byte. then i measured whether carrying all that actually beats re-deriving it. it doesn't. receipts for both.

**B — the carried-state hook:**
> you can fork a running machine mid-search: learned clauses, heuristic state, all of it rides along for free. i measured whether free beats re-deriving. the carry saved up to 23% of the remaining search — and still lost on the clock. the reason is the interesting part.

**C — the receipt hook:**
> eight physical machines resumed eight mid-search states of the same deterministic search and produced byte-identical certificates. every claim in this thread is a receipt: same seed, same bytes, every run.

A is the strongest: specific, paradox-shaped, and it's TRUE — the honest measured outcome (the byte-identical certificates are the live fork-fidelity result). B is the widest funnel and now has a sharper paradox (real savings, still loses). C is the trust play.

---

## 2. MAIN POST COPY (body — no links, video attached)

### Variant 1 — recommended, tight

```
i gave eight forked universes everything my search had learned — every conflict clause, every heuristic weight. all eight came back with the exact same certificate. then i measured whether carrying all that beats re-deriving it from scratch.

the setup: a CDCL search that parks a complete snapshot of itself every 16k steps. the machine stops, forks into 8 universes, and each resumes one snapshot mid-search: learned-clause database, VSIDS weights, propagation state — carried by the fork itself, zero re-derivation.

the control: the same 8 snapshots, re-derive from the decision prefix, learned database empty. verified: the fresh ones start with zero learned clauses.

result: the carry is real — 6 to 23% fewer nodes to finish, at every one of the 8 handoff points, growing with the database size. and it still lost. the saved work was worth ~0.3–2 seconds; the fork path pays seconds of orchestration (stop, wait for the snapshot to seal, fork, boot) against ~4 milliseconds of re-derivation.

the lesson isn't "forking is bad". it's a measured boundary: forking pays when the state saves more compute than the fork turnaround costs — or when the state CAN'T be re-derived by re-running the search at all. agent memory, environment, the stuff that dies with the process. search state, it turns out, mostly isn't that — and now i have the numbers that say exactly where the line is.

that's a design rule, not an opinion. <link>
```

### Variant 2 — measurement-forward, for the devtools crowd

```
forked a live CDCL search mid-run into 8 universes on 8 physical VMs — learned clauses and all. measured against fresh universes that re-derive from the prefix. receipts for every number.

result 1: fork fidelity is exact. 8 machines, 8 different mid-search states, node arithmetic exact to the unit (755,551 = park offset + remaining, every universe), byte-identical certificates from all 8.

result 2: the carry is real but small: 6.2–22.6% fewer remaining nodes at every handoff (1.9k→17.4k learned clauses carried). total compute-seconds still favored the fresh universes (50.1s vs 56.8s — forked boxes carry the deserialize tax too).

result 3: the decisive cost is orchestration, not compute: 3.77s waiting for the stop's snapshot to seal (fork too early and you get the stale pre-stop snapshot — found that one the hard way), plus fork creation and boot, vs 1–4ms to re-derive the prefix.

falsified at this scale, with the boundary measured: hours-deep remaining search, or state you can't re-derive at all, flips it. search state isn't that.

full harness open, ran on 22 starts of a $20 plan, $0 overage. (video)
```

Variant 1 for the main post. Variant 2 kept in reserve as a follow-up post or for a devtools-specific quote later.

---

## 3. FIRST REPLY (links + citations + honesty — post within 60s of main)

```
instrument + data + harness, all open:

repo: github.com/<user>/forkbound
live run: n=150 random 3-SAT (sha 3fab5523…, byte-identical generated on two machines), 8 parks, 16 receipts (simulated:false), all 16 certificates verified by an independently-implemented checker on a separate machine
per-park table: <DESIGN.md §8 — fork 6.2–22.6% fewer nodes at every handoff, wall verdict against fork>

honest scope: one problem family (random 3-SAT near the satisfiability threshold), one instance size live, program search not agent search. the fork arm parked checkpoints of one trajectory, not 8 independent branches — so this measures fork-vs-restart cost at matched handoffs, not parallel exploration. nothing here is a claim about giant instances or agent workloads.

the interesting negative: we went in expecting fork-mid-search to win and built the whole harness to prove it. the carry is real (fewer nodes, every handoff) but re-derivation is nearly free, which kills the cheap version of the thesis and leaves the sharp one: non-derivable state — learned context you can't get back without redoing the search, agent conversation memory — is where forking earns its keep.

we pre-registered the run matrix and the kill criteria in the repo (git log) before running any of it. the kill criterion fired and we're reporting it.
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
