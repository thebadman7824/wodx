# Re-OCR pipeline events in the reader watchdog (5 Dec 2026)

| Date | Question | Choice made | How to reverse |
|---|---|---|---|
| 2026-12-05 | Stall rule: the brief said "a start/prep line without chain finished, no checking line for >70 min". pipeline-chain.py writes no line while prep or merge runs (each is one long step), and "checking" only while it waits on local checks. | A stall is a running batch whose newest line is a "checking" line older than 70 min. A batch in prep or merge is never called stalled, so long preps raise no false alarms. A chain process that dies during prep is not caught by this. | Change `due()` in tools/pcq/pipeline-events.mjs. |
| 2026-12-05 | The asks morning summary runs from the service watchdog, which only the Main PC has; the events file is on the Secondary. | The reader watchdog runs `asks.mjs check` itself on a PC that has an events file, so the Secondary's asks get their own morning summary issue. | Remove the `asks.check` block in pass(). |
| 2026-12-05 | Each pipeline alert also becomes an ask in asks.jsonl; asks.mjs would alert it again after 60 min. | The ask is recorded already marked alerted (new `markAlerted` in asks.mjs); the watchdog's pending queue owns the retry. | Drop the markAlerted call. |
| 2026-12-05 | The branch needs asks.mjs, which is in open PR #2793. | Branch built on claude/asks-alert-20261205; PR targets that branch. Merge #2793 first. | Rebase onto main after #2793 merges. |
