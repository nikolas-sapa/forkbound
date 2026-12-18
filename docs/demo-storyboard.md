# forkbound demo — 20-second storyboard

Purpose: one tight screen-capture video (≤20s) showing the fork tree racing and the independent checker verdict. Draft — nothing posted. Research body first; the internship ask is the end card only (per the 2026-12-17 decision).

Beats (5 shots, timed to the actual harness):

| # | time | shot | on screen | audio/caption line |
|---|---|---|---|---|
| 1 | 0:00–0:03 | the machine | terminal: `node src/cli.ts bench --instance … --width 8 --park-steps 16000` starting (CDCL, deep handoffs — learned clauses ride along); the frontier line appears | "one search. eight parked snapshots. one command." |
| 2 | 0:03–0:08 | the fork tree | ASCII/tree render of the frontier: root node splitting, 8 branches lighting up one by one as universes claim nodes (`claims/f*.claim` appearing) | "the machine forks mid-search — every universe gets the full state, not a copy of a prompt." |
| 3 | 0:08–0:13 | the race | receipts.jsonl lines streaming in live: `fork-u3 … result=unsat`, `fork-u0 … result=sat` — the winner stamped | "same seed, same bytes, every run. no LLM in the loop — the search is the search." |
| 4 | 0:13–0:18 | the money shot | the checker run: `node src/cli.ts check … --sha256 …` → **`VERIFIED: all N clauses satisfied by M assigned variables`** — zoom/hit that line | "the certificate is checked by code that never saw the search. it says verified, or nothing counts." |
| 5 | 0:18–0:20 | end card | cream background, fork glyph, one line: **"fork-mid-search, measured."** + small: repo link + small: **"open to research internships — DMs open"** | (silent) |

Caption block (for the post, not the video): the one-line result + honest scope: "re-derivation turned out nearly free — the interesting part is why. harness open, receipts in the repo."

Production notes:
- the internship ask lives ONLY on the end card, never in the body copy or the hook (2026-12-17 decision)
- capture the real harness, no mockups: `runs/` receipts are the actual artifacts
- money shot is beat 4 — the VERIFIED line must be readable at 480p; render the checker output at ≥28pt equivalent
- no music bed; keyboard/cursor sound only (matches the engineer-reporting voice)
- if the live spike hasn't landed, this storyboard runs on the LOCAL sim unchanged — the shots are identical; note "local sim" on the end card only if posting before the live numbers exist
