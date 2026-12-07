# WoDX status

Generated 2026-12-07T00:16:36.839Z by tools/autonomy/status.mjs. Content hash f3b13f8aae72fe79.
Every line below is read from a source file or GitHub; nothing is written by hand.

## Failures
- FAILED: nightly full gates has not reported within twice its interval: last reported 2026-11-25T08:02:18Z, 11.7 days ago; due every 24 h.

## Book text (canonical copy on the Main PC)
- Manifest rows: 1672
- Reading-order grades: not graded 128, ok 429, re-OCR passed 555, partly interleaved 2, interleaved 74, too little text 41, other 443
- Same text under several titles: 306
- Ok or re-OCR passed and not a suspect: 737 (the strict clean rule, Ben's decision A, also needs an intake proof for a re-OCR grade and an unflagged page)
- Re-OCR intake: 1072 taken, 11007 refused, 8 not swapped; last entry 2026-12-06T23:29:54Z; last refusal 2026-12-06T21:02:15Z

## Book overlap
- Last run 2026-12-06T02:43:21.9566125Z on main fa765ed: exit 1, failing runs 263, 2.3 min (8 runs recorded)

## PCs
- laptop: no reading (the newest is 11655 min old, over 30)
- main: reading 0 min old, runner up, lanes 4/5 up, 0 busy, GPU 100%
- newpc: no reading (the newest is 6501 min old, over 30)
- secondary: reading 1 min old, runner up, lanes 1/1 up, 0 busy, GPU 0%, OCR workers 0, last OCR output 15757 min ago

## Pull requests and gates
| PR | draft | checks | wodx/gates | wodx/merge-rules | labels |
|---|---|---|---|---|---|
| #2671 | yes | failure | none | failure |  |
| #2693 | yes | failure | none | failure |  |
| #2765 | yes | failure | none | success |  |
| #2786 | yes | failure | none | failure |  |
| #2822 | yes | success | none | pending |  |
- Open PC jobs: 11, oldest opened 2026-11-28T05:00:04Z
- Open PC alerts: 23 (#1532, #2666, #2667, #2766, #2767, #2800, #2801, #2802, #2803, #2805, #2806, #2807, #2808, #2809, #2810, #2812, #2815, #2816, #2817, #2818, #2819, #2820, #2821)
- Newest nightly full gate run: #2458, 2026-11-25T08:02:18Z, failed, 280.2 h ago

## Proof bundles
- Bundles 27: pass 24, fail 2, not yet verified 1

## Job runner
- Job runner: last finished none; runnable 0 (ledger 0, queue 0); ledger lines 0, signatures nothing to check
- Job moves: 0 moved to another PC; waiting for a healthy PC: 0

## PC health
- main: jobs may run (reading 4 min old); alarms: task "WoDX job runner" last result 1 (0x1); task "WoDX stuck rows" last result 1 (0x1)
- new: BLOCKED (no job starts here): no reading
- secondary: BLOCKED (no job starts here): no reading

## Read receipts
- 0 receipts; chain head 0000000000000000; intact

## Spot audit
- Last run 2026-11-30T03:03:21.172Z: 10 of 16 done items re-done, 5 failed, hit rate 0.5
- Canaries: none in this report (an audit from before canaries)

## Sources
- alerts: read, sha256 c800de9ab3dc1b55
- health: read, sha256 4dd5e5ac984bf170
- intake: read, sha256 d3506641a86e1107
- jobs: read, sha256 46db8b8b129d7821
- manifest: read, sha256 e65d3df7aa157aba
- nightly: read, sha256 19b38b06d3404319
- overlap: read, sha256 165aecd1a56d22dd
- pcStatus: read, sha256 dbb1a4378f8038a6
- proofs: read
- prs: read, sha256 aeb533ff1dfa5c5a
- readLog: read, sha256 e3b0c44298fc1c14
- runner: read, sha256 e3b0c44298fc1c14
- spotAudit: read
