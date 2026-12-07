# WoDX status

Generated 2026-12-07T03:01:38.004Z by tools/autonomy/status.mjs. Content hash 3575d0baaf8defa3.
Every line below is read from a source file or GitHub; nothing is written by hand.

## Failures
- FAILED: nightly full gates has not reported within twice its interval: last reported 2026-11-25T08:02:18Z, 11.8 days ago; due every 24 h.

## Book text (canonical copy on the Main PC)
- Manifest rows: 1672
- Reading-order grades: not graded 128, ok 429, re-OCR passed 555, partly interleaved 2, interleaved 74, too little text 41, other 443
- Same text under several titles: 306
- Ok or re-OCR passed and not a suspect: 737 (the strict clean rule, Ben's decision A, also needs an intake proof for a re-OCR grade and an unflagged page)
- Re-OCR intake: 1072 taken, 11007 refused, 8 not swapped; last entry 2026-12-06T23:29:54Z; last refusal 2026-12-06T21:02:15Z

## Book overlap
- Last run 2026-12-07T02:43:22.4724183Z on main 2b0b496: exit 1, failing runs 335, 2.3 min (9 runs recorded)

## PCs
- laptop: no reading (the newest is 11820 min old, over 30)
- main: reading 3 min old, runner up, lanes 4/5 up, 0 busy, GPU 100%
- newpc: no reading (the newest is 6666 min old, over 30)
- secondary: reading 4 min old, runner up, lanes 1/1 up, 0 busy, GPU 91%, OCR workers 0, last OCR output 15919 min ago

## Pull requests and gates
| PR | draft | checks | wodx/gates | wodx/merge-rules | labels |
|---|---|---|---|---|---|
| #2671 | yes | failure | none | failure |  |
| #2693 | yes | failure | none | failure |  |
| #2765 | yes | failure | none | success |  |
| #2786 | yes | failure | none | failure |  |
| #2823 | yes | success | none | pending |  |
- Open PC jobs: 11, oldest opened 2026-11-28T05:00:04Z
- Open PC alerts: 23 (#1532, #2666, #2667, #2766, #2767, #2800, #2801, #2802, #2803, #2805, #2806, #2807, #2808, #2809, #2810, #2812, #2815, #2816, #2817, #2818, #2819, #2820, #2821)
- Newest nightly full gate run: #2458, 2026-11-25T08:02:18Z, failed, 283 h ago

## Proof bundles
- Bundles 28: pass 25, fail 2, not yet verified 1

## Job runner
- Job runner: last finished 2026-12-07T00:21:26.327Z; runnable 0 (ledger 0, queue 0); ledger lines 5, signatures verified
- Job moves: 0 moved to another PC; waiting for a healthy PC: 0

## PC health
- main: jobs may run (reading 4 min old); alarms: task "WoDX stuck rows" last result 1 (0x1)
- new: BLOCKED (no job starts here): no reading
- secondary: BLOCKED (no job starts here): no reading

## Read receipts
- 0 receipts; chain head 0000000000000000; intact

## Spot audit
- Last run 2026-11-30T03:03:21.172Z: 10 of 16 done items re-done, 5 failed, hit rate 0.5
- Canaries: none in this report (an audit from before canaries)

## Sources
- alerts: read, sha256 5dc7aea005e1911f
- health: read, sha256 d6058c263d45a8b8
- intake: read, sha256 d3506641a86e1107
- jobs: read, sha256 46db8b8b129d7821
- manifest: read, sha256 65827b4e4fd12505
- nightly: read, sha256 19b38b06d3404319
- overlap: read, sha256 94bab0a17984cf39
- pcStatus: read, sha256 cf719ccbe4253fd2
- proofs: read
- prs: read, sha256 c8ab1ad1704024f7
- readLog: read, sha256 e3b0c44298fc1c14
- runner: read, sha256 dfa652636c7f3f42
- spotAudit: read
