# Book text tools

`books.mjs` reads book pages and runs the 8-word overlap check (rule 5) against the OCR and text-layer texts.
Decision B3085.

The texts are Ben's own extracted copies of his books. **Since 29 November 2026 (Ben; B8199) the one canonical copy is
`D:\WoDX\book-text` on the Main PC, with its `MANIFEST.tsv`; use only text the manifest grades clean, and read it on the
Main PC, never from a cloud copy.** Pass `--text D:/WoDX/book-text` to every tool here. The copy in the project files
folder (`/mnt/project-files/book-text/`) and the old `wodx-repo\tools-env\text` folder are no longer used, and the sync
job below is retired. Book text never goes into this repository (it is public) or the shared folder, and nothing from
it is pasted into WoDX: page refs and own words only.

    node tools/books/books.mjs list --grep v20
    node tools/books/books.mjs page v20 266 --around 1
    node tools/books/books.mjs page v20 264 --offset 2          printed page 264 when pdf = printed + 2
    node tools/books/books.mjs find "blood bond" --book v20
    node tools/books/books.mjs overlap modules/wodx-npc docs/research
    node tools/books/books.mjs overlap modules --max 500 > /tmp/hits.txt
    node tools/books/books.mjs pack <folder>                     one <id>.txt per page folder, with "=== pNNNN" markers

One file per book (B3950). The shared folder holds at most 50,000 files, so it keeps each book as one
`<batch>/<id>.txt`, its pages marked by `=== pNNNN` lines, plus the optional `<id>.toc.txt` contents list. Page refs
stay exact: `page`, `find` and `overlap` read the markers and report the same pdf page numbers. The one-file-per-page
folders (`<id>/pNNNN.txt`) stay on the PC in tools-env\text, where OCR writes them; run `pack` on a batch before copying
it, and copy only the `.txt` files at the batch's top level.

`overlap` exits 1 when a WoDX file shares a run of 8 words with a book, and prints file, line, the words and the
book's pdf page. It reads the WoDX files first and then walks each book once, so a check of the whole modules folder
against every book takes a minute or two rather than needing the PC. On the PC the same tool runs with
`--text <wodx-repo>\tools-env\text`.

## Keeping the copy current (retired 29 November 2026)

This job is retired (B8199): book text no longer leaves the Main PC. The text below is kept as a record. A PC job packed each batch (`node tools/books/books.mjs pack <batch folder>`), zips the `<id>.txt` and `<id>.toc.txt` files of the batches changed since the last copy (never the page folders), hands the zips to a cloud session and unpacks them into
`/mnt/project-files/book-text/`. The job file is `/mnt/project-files/jobs/book-text-sync-2026-11-13.md`; run it again
after each OCR batch. `/mnt/project-files/book-text/SYNCED.md` says when each batch was last copied.

## The overlap gate (B8020-B8023)

`overlap-gate.mjs` turns the check into a pass or fail. A shared run passes when every word is a number or a game term
from `overlap-terms.json` (stat lines, trait lists), or when its hash is in `overlap-allow.json` (names and titles a
person checked). Everything else fails, with file, line, hash, book and pdf page; `--show` adds the words for the
thread doing the rewrite (never paste them anywhere). The Rothenstein scripts (`ownBooks`) are the owner's own work and
are not read.

    node tools/books/overlap-gate.mjs --changed origin/main      what a branch changed (tools/quality-check.sh runs this)
    node tools/books/overlap-gate.mjs                            every published folder (the daily 02:41 UTC run)
    node tools/books/overlap-gate.mjs <file> --show              the words, for rewording
    node tools/books/overlap-gate.mjs <file> --allow "power name, checked 2026-11-25"

Without book text (GitHub's runners) it says skipped and passes. A failing run is reworded in WoDX's own words with the
mechanics kept exact; only a name, title or list goes on the allowlist.
