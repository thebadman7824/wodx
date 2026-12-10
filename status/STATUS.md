# WoDX status

Generated 2026-12-10T19:46:46.804Z by tools/autonomy/status.mjs. Content hash a9bd1f0f61699c42.
Every line below is read from a source file or GitHub; nothing is written by hand.

## Failures
- FAILED: nightly full gates has not reported within twice its interval: last reported 2026-11-25T08:02:18Z, 15.5 days ago; due every 24 h.

## Book text (canonical copy on the Main PC)
- Manifest rows: 1672
- Reading-order grades: not graded 41, ok 431, re-OCR passed 662, partly interleaved 2, interleaved 63, too little text 41, other 432
- Same text under several titles: 306
- Ok or re-OCR passed and not a suspect: 824 (the strict clean rule, Ben's decision A, also needs an intake proof for a re-OCR grade and an unflagged page)
- Re-OCR intake: 1244 taken, 11224 refused, 8 not swapped; last entry 2026-12-07T22:52:35Z; last refusal 2026-12-07T21:15:03Z

## Book overlap
- Last run 2026-12-10T02:43:56.3776023Z on main 65e143b: exit 1, failing runs 357, 2.3 min (12 runs recorded)

## PCs
- laptop: no reading (the newest is 17145 min old, over 30)
- main: reading 1 min old, runner up, lanes 4/5 up, 0 busy, GPU 0%
- newpc: reading 5 min old, runner up, lanes 4/4 up, 0 busy, GPU 0%
- secondary: reading 1 min old, runner up, lanes 1/1 up, 0 busy, GPU 0%, OCR workers 0, last OCR output 21247 min ago

## Pull requests and gates
| PR | draft | checks | wodx/gates | wodx/merge-rules | labels |
|---|---|---|---|---|---|
| #2671 | yes | failure | none | failure |  |
| #2693 | yes | failure | none | failure |  |
| #2765 | yes | failure | none | success |  |
| #2786 | yes | failure | none | failure |  |
| #2844 | no | success | none | pending |  |
- Open PC jobs: 15, oldest opened 2026-11-28T05:00:04Z
- Open PC alerts: 34 (#1532, #2666, #2667, #2766, #2767, #2800, #2801, #2802, #2803, #2805, #2806, #2807, #2808, #2809, #2810, #2812, #2815, #2816, #2817, #2818, #2819, #2820, #2821, #2826, #2828, #2829, #2830, #2832, #2833, #2834, #2835, #2841, #2842, #2843)
- Newest nightly full gate run: #2458, 2026-11-25T08:02:18Z, failed, 371.7 h ago

## Proof bundles
- Bundles 29: pass 25, fail 3, not yet verified 1

## Job runner
- Job runner: last finished 2026-12-07T00:21:26.327Z; runnable 0 (ledger 0, queue 0); ledger lines 5, signatures verified
- Job moves: 0 moved to another PC; waiting for a healthy PC: 0

## PC health
- main: jobs may run (reading 4 min old); alarms: task "WoDX pcq status push" last result 3221225786 (0xc000013a); task "WoDX stuck rows" last result 1 (0x1)
- new: BLOCKED (no job starts here): no reading
- secondary: BLOCKED (no job starts here): no reading

## Read receipts
- 0 receipts; chain head 0000000000000000; intact

## Spot audit
- Last run 2026-12-07T03:00:01.730Z: 10 of 25 done items re-done, 5 failed, hit rate 0.5; 0 ledger jobs with no verdict in the pool
- Canaries: 4 of 4 failed as they must

## Sources
- alerts: read, sha256 d561b9bf44f16e53
- health: read, sha256 03ca751734d24bd5
- intake: read, sha256 472cfd9b26f2e70e
- jobs: read, sha256 662bb3ded22d5f43
- manifest: read, sha256 e54e3bdfe9544d66
- nightly: read, sha256 19b38b06d3404319
- overlap: read, sha256 e9c8c71aff4cc3d2
- pcStatus: read, sha256 f8f4adb7d863c5ac
- proofs: read
- prs: read, sha256 bda0e17f5245308c
- readLog: read, sha256 e3b0c44298fc1c14
- runner: read, sha256 dfa652636c7f3f42
- spotAudit: read
