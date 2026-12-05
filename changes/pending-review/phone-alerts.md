# Alerts to Ben's phone through the approval watcher (5 Dec 2026, Ben's pick "Through the Telegram watcher")

| Date | Question | Choice made | How to reverse |
|---|---|---|---|
| 2026-12-05 | How alerts from every PC reach the watcher, which only runs on the Main PC. | One forwarder on the Main PC (service watchdog step 4) turns each new open pc-alert issue into a file in D:\WoDX\pcq\alerts-out. Every PC already raises its alerts as pc-alert issues, so no PC needs a new route. | Create D:\WoDX\pcq\phone-alert-off, or remove step 4. |
| 2026-12-05 | A first run would send every old open alert. | Issues opened more than 24 hours before they are first seen are only marked as seen. | Change MAX_AGE_H in tools/pcq/phone-alert.mjs. |
| 2026-12-05 | The coordinator suggested a new alert-only kind in kinds.json. | No new kind: kinds give the run account write rights, and alerts need none. Watcher rev 6 reads the drop folder directly and runs nothing from it. The watcher files and the admin installer are in D:\WoDX\work\autonomy-v2-desk\telegram-alerts (not in the repo, as with the watcher bundle). | Copy watcher.ps1.bak-20261205 back over C:\ProgramData\WoDXWatch\watcher.ps1. |
| 2026-12-05 | tools/pcq/reader-watchdog.mjs: token() is needed by the forwarder. | It is exported; nothing else changed. | Unexport it. |
