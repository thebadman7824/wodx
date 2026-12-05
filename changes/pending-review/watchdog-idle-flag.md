# Reader watchdog: idle flag for local-check (5 Dec 2026)

| Date | Question | Choice made | How to reverse |
|---|---|---|---|
| 2026-12-05 | local-check is idle by design between batches, so its still log raised false "not moving" alerts (#2797). | A reader may name an `idleFlag` file. While it exists, a still log is "idle", not stale; a dead process is still restarted. local-check's flag is `D:\WoDX\overlap\localcheck\idle.flag` (local-check writes it after a batch and deletes it when work starts; that part belongs to the OCR thread). Chosen over a longer staleMinutes, which would hide real stalls. | Remove `idleFlag` from readers.json. |
| 2026-12-05 | settle is also idle by design when it has nothing to settle. | settle gets `idleFlag` `D:\WoDX\overlap\localcheck\settle-idle.flag`; settle.py writes it after an empty pass and deletes it when it starts a book (OCR thread, live 21:35Z). | Remove settle's `idleFlag` from readers.json. |
