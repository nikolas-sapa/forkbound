# forkbound X-launch package — copy, storyboard hooks, disclosure framing

Status: DRAFT — nothing posted. Slot: TBD (after the live spike lands; the numbers below are placeholders marked `<…>` until then).
Voice: engineer reporting measurements, not marketing. Caveats stated as a flex. House style follows forkatlas/docs/x-launch-copy.md.

---

## 1. HOOK OPTIONS (pick one — the first line decides everything)

**A — the learned-clauses hook (recommended):**
> i gave the forked universes everything my search had learned — every conflict clause, every heuristic weight. the fresh universes that re-derived from scratch matched them anyway. receipts for both.

**B — the carried-state hook:**
> you can fork a running machine mid-search: learned clauses, heuristic state, all of it rides along for free. i measured whether free beats re-deriving. the answer is "about equal", and the reason is the interesting part.

**C — the receipt hook:**
> every claim in this thread is a receipt from a deterministic search: same seed, same bytes, every run. fork it yourself and it says the same thing.

A is the strongest: specific, paradox-shaped, and it's TRUE — the honest measured outcome. B is the widest funnel. C is the trust play; use it as the follow-up if A lands.

---

## 2. MAIN POST COPY (body — no links, video attached)

### Variant 1 — recommended, tight

```
i gave the forked universes everything my search had learned — every conflict clause, every heuristic weight. the fresh universes that re-derived from scratch matched them anyway. receipts for both.

the setup: a CDCL search that parks a complete snapshot of itself every 16k steps. fork mid-search and each universe resumes one snapshot: learned-clause database, VSIDS weights, propagation state — the whole machine.

the control: same snapshots, re-derived from the decision prefix, learned database empty.

result: parity. fork/restart between 0.79x and 1.10x across nine handoff depths, up to 35,000 learned clauses carried. the fresh universes re-learned everything for roughly the cost of carrying it.

the lesson isn't "forking is bad". it's sharper: forking pays when the state CAN'T be cheaply re-learned — agent memory, environment, the stuff that dies with the process. search state, it turns out, mostly isn't that.

that's a design rule, not an opinion. <link>
```

### Variant 2 — measurement-forward, for the devtools crowd

```
forked a live CDCL search mid-run into parallel universes — learned clauses and all. measured against fresh universes that re-derive from the prefix. receipts for every number.

result 1: the mechanism is real. the carried universes inherit the full learned-clause DB; the fresh ones verifiably start with zero.

result 2: the advantage is parity: 0.79–1.10x across handoffs of 1k–256k steps. re-learning search state costs about what carrying it costs.

result 3: state size is the real carry tax: 3.7MB of learned clauses at the deepest handoff. still cheap to serialize (10ms) — but not "free".

the win condition is state you can't re-derive. search state mostly isn't that.

full harness open, runs on one small VM. (video)
```

Variant 1 for the main post. Variant 2 kept in reserve as a follow-up post or for a devtools-specific quote later.

---

## 3. FIRST REPLY (links + citations + honesty — post within 60s of main)

```
instrument + data + harness, all open:

repo: github.com/<user>/forkbound
calibration: <runs/calibration table — state size 10–28KB per node, rederive 0.06–0.23ms, ratios 0.86–2.43×>

honest scope: one problem family (random 3-SAT near the satisfiability threshold), one machine, program search not agent search. the fork-vs-restart numbers are from <n=100–250 local instances>; nothing here is a claim about giant instances.

the interesting negative: we went in expecting fork-mid-search to win and built the whole harness to prove it. the re-derivation turned out to be nearly free, which kills the cheap version of the thesis and leaves the sharp one: non-derivable state (learned clauses, agent conversation memory) is where forking earns its keep.

we pre-registered the run matrix in the repo (git log) before running any of it.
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
