# WoDX status

Generated 2026-12-13T21:45:04.735Z by tools/autonomy/status.mjs. Content hash 13a9b945a1cc4364.
Every line below is read from a source file or GitHub; nothing is written by hand.

## Failures
- FAILED: nightly full gates has not reported within twice its interval: last reported 2026-11-25T08:02:18Z, 18.6 days ago; due every 24 h.

## Book text (canonical copy on the Main PC)
- Manifest rows: 1672
- Reading-order grades: not graded 41, ok 431, re-OCR passed 663, partly interleaved 2, interleaved 62, too little text 41, other 432
- Same text under several titles: 306
- Ok or re-OCR passed and not a suspect: 825 (the strict clean rule, Ben's decision A, also needs an intake proof for a re-OCR grade and an unflagged page)
- Re-OCR intake: 1245 taken, 43183 refused, 8 not swapped; last entry 2026-12-13T21:40:53Z; last refusal 2026-12-13T21:40:53Z

## Book overlap
- Last run 2026-12-13T02:43:35.5561357Z on main 0a3ec58: exit 1, failing runs 357, 2.5 min (15 runs recorded)

## PCs
- laptop: reading 18 min old, runner up, lanes 1/1 up, 0 busy, GPU ?%
- main: reading 2 min old, runner up, lanes 4/5 up, 0 busy, GPU 3%
- newpc: reading 4 min old, runner up, lanes 4/4 up, 0 busy, GPU 1%
- secondary: reading 2 min old, runner up, lanes 1/1 up, 0 busy, GPU 3%, OCR workers 0, last OCR output 25685 min ago

## Pull requests and gates
| PR | draft | checks | wodx/gates | wodx/merge-rules | labels |
|---|---|---|---|---|---|
| #2671 | yes | failure | none | failure |  |
| #2693 | yes | failure | none | failure |  |
| #2765 | yes | failure | none | success |  |
| #2786 | yes | failure | none | failure |  |
- Open PC jobs: 17, oldest opened 2026-11-28T05:00:04Z
- Open PC alerts: 11 (#1532, #2666, #2667, #2766, #2767, #2810, #2847, #2848, #2849, #2850, #2851)
- Newest nightly full gate run: #2458, 2026-11-25T08:02:18Z, failed, 445.7 h ago

## Proof bundles
- Bundles 29: pass 26, fail 2, not yet verified 1

## Job runner
- Job runner: last finished 2026-12-07T00:21:26.327Z; runnable 0 (ledger 0, queue 0); ledger lines 5, signatures verified
- Job moves: 0 moved to another PC; waiting for a healthy PC: 0

## PC health
- main: jobs may run (reading 3 min old); alarms: task "WoDX pcq status push" last result 3221225786 (0xc000013a); task "WoDX stuck rows" last result 1 (0x1)
- new: BLOCKED (no job starts here): no reading
- secondary: BLOCKED (no job starts here): no reading

## Read receipts
- 0 receipts; chain head 0000000000000000; intact

## Spot audit
- Last run 2026-12-07T03:00:01.730Z: 10 of 25 done items re-done, 5 failed, hit rate 0.5; 0 ledger jobs with no verdict in the pool
- Canaries: 4 of 4 failed as they must

## Sources
- alerts: read, sha256 1bfc699432dfb1c3
- health: read, sha256 bb6b6ddfe8f3cec2
- intake: read, sha256 afc08e162ba78ec4
- jobs: read, sha256 8c84e12e5a2923f6
- manifest: read, sha256 587f5a9caa70c2ec
- nightly: read, sha256 19b38b06d3404319
- overlap: read, sha256 2d6c498419850280
- pcStatus: read, sha256 52181e70cec51fa8
- proofs: read
- prs: read, sha256 60b7873a1aa65fb1
- readLog: read, sha256 e3b0c44298fc1c14
- runner: read, sha256 dfa652636c7f3f42
- spotAudit: read
