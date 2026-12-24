# forkbound demo — 20-second storyboard

Purpose: one tight screen-capture video (≤20s) showing the fork tree racing and the independent checker verdict. Draft — nothing posted. Research body first; the internship ask is the end card only (per the 2026-12-17 decision). Updated 2026-12-22 to the LIVE run's actual outputs (the local-sim fallback note at the bottom is now moot — the live footage exists).

Beats (5 shots, timed to the actual harness — live-run footage where noted):

| # | time | shot | on screen | audio/caption line |
|---|---|---|---|---|
| 1 | 0:00–0:03 | the machine | terminal: parent phase on the live n=150 instance (`sha256 3fab5523…` on screen); the 8-park manifest prints (learned 1,858→17,423, state 0.2→1.9 MB) | "one search. eight parked snapshots — learned clauses included." |
| 2 | 0:03–0:08 | the fork tree | `boat list` going 1 → 9 (parent + 8 forks, all `small`); the 8 forks light up as each claims its park (`claims/fork-t{i}.claim`) | "the machine forks mid-search — every universe gets the full state, carried by the fork, not re-derived." |
| 3 | 0:08–0:13 | the race + the twist | the 8 sibling verdicts landing (`fork-u7 … verdict=sat verified=true wallMs=11512 nodes=755551` … `fork-u5 … wallMs=480922 nodes=3974553`) — eight DIFFERENT certificates, one branch 42x longer than another; punchline split-screen: the restart receipt for the same branch | "eight subtrees, eight different certificates. and the fresh ones that re-learned everything from zero? sometimes faster." |
| 4 | 0:13–0:18 | the money shot | the independent checker, run locally on the pulled certificates: `node src/cli.ts check runs/live/instance.cnf <cert> --sha256 3fab5523…` → **verified** — 16/16 counter on screen | "the certificate is checked by code that never saw the search. it says verified, or nothing counts." |
| 5 | 0:18–0:20 | end card | cream background, fork glyph, one line: **"fork-mid-search, measured. it lost — here's the boundary."** + small: repo link + small: **"open to research internships — DMs open"** | (silent) |

Caption block (for the post, not the video): the one-line result + honest scope: "the carry saved up to 23% of the remaining search and still lost on the clock — fork overhead is seconds, re-derivation is milliseconds. the boundary is the finding. harness open, 16 receipts in the repo."

Production notes:
- the internship ask lives ONLY on the end card, never in the body copy or the hook (2026-12-17 decision)
- capture the real harness, no mockups: `runs/live/` receipts and the pulled certificates are the actual artifacts; beat 3's numbers come from runs/live/receipts.jsonl (simulated:false)
- money shot is beat 4 — the VERIFIED line must be readable at 480p; render the checker output at ≥28pt equivalent; show the 16/16 count, not a single check
- no music bed; keyboard/cursor sound only (matches the engineer-reporting voice)
- beat 3 honesty rule: the split-screen must show a REAL restart receipt line, not an invented one — u0's is `restart-u0 verdict=sat verified=true wallMs=6338 nodes=789160` with `rederiveMs=4`
