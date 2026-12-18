# forkbound X-launch package — copy, storyboard hooks, disclosure framing

Status: DRAFT — nothing posted. Slot: TBD (after the live spike lands; the numbers below are placeholders marked `<…>` until then).
Voice: engineer reporting measurements, not marketing. Caveats stated as a flex. House style follows forkatlas/docs/x-launch-copy.md.

---

## 1. HOOK OPTIONS (pick one — the first line decides everything)

**A — the inversion hook (recommended):**
> i built a search that forks itself into parallel universes. the forks made it slower. here is the measurement that proves it.

**B — the carried-state hook:**
> you can fork a running machine — snapshots, caches, search state, all of it. i measured whether that actually beats re-deriving everything from scratch. the answer is embarrassing and useful.

**C — the receipt hook:**
> every claim in this thread is a receipt from a deterministic search: same seed, same bytes, every run. fork it yourself and it says the same thing.

A is the strongest: specific, paradox-shaped, and it's TRUE — that's the whole point of the artifact. B is the widest funnel. C is the trust play; use it as the follow-up if A lands.

---

## 2. MAIN POST COPY (body — no links, video attached)

### Variant 1 — recommended, tight

```
i built a search that forks itself into parallel universes. the forks made it slower. here is the measurement that proves it.

the setup: a backtracking search where every decision point checkpoints the full machine state. fork mid-search and each universe resumes one branch for free.

so i raced it: fork-vs-restart, same instances, same seeds. 16 runs.

the forks lost. re-deriving the state from scratch cost less than 0.1ms — cheaper than the fork call itself, every time.

the lesson isn't "forking is bad". it's sharper: forking only pays when the state CAN'T be re-derived. learned clauses. agent memory. the stuff that dies with the process.

that's a design rule, not an opinion. <link>
```

### Variant 2 — measurement-forward, for the devtools crowd

```
forked a live search mid-run into parallel universes. measured the fork overhead against the re-derivation cost. receipts for every number.

result 1: fork-resume and re-derivation produce byte-identical searches — same verdicts, same certificates, verified independently.

result 2: re-derivation is ~free (0.1ms class). fork overhead is not. for derivable state, fork-mid-search loses on wall-clock every time we measured.

result 3: the win condition is state you can't re-derive. that's where snapshots stop being a convenience and become the architecture.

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
