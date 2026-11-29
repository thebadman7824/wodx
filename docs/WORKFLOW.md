# How work reaches main

The rules threads follow so that work flows to main without clashes or waits (Ben's speed-up list, 13 November 2026,
decisions B3080 to B3085).

## 0. Before anything: read TOOLS.md and ROUTING.md

Every thread reads [TOOLS.md](TOOLS.md) (what each machine has, how to reach it) and [ROUTING.md](ROUTING.md) (where each
kind of work goes) before it starts (B7004). Mechanical edits stay with the thread (the local coding agents are paused; see ROUTING.md), gates to the PC runner,
OCR and conversions to the Secondary PC, art to ComfyUI. A thread that does such work by hand says why
(`routed-by-hand: <reason>`); the merge rules warn when it does not.

## 1. Starting a thread: claim a decision block

    node tools/decisions/claim.mjs --thread <thread id> --feature "what the work is"

It prints a block such as B3090-B3099 and records it in `/mnt/project-files/registry/decision-blocks.json`, which every
thread sees at once. A claim takes about 12 seconds: it is read back after a pause and moves up a block if another
thread took the same one a moment earlier (B3088). Use only numbers from that block. `--size 30` claims a bigger one; `--list` shows every claim.
The coordinator claims the block when it starts a thread and names it in the first message; a thread that finds none
there claims its own. The fragment's front matter names the block and the thread that claimed it (`block:` and
`thread:`, printed by the claim); the merge rules check both (rule 4 below).

## 2. While working: fragments, not hand edits

Do not bump module.json, a module's VERSION, its CHANGELOG.md, docs/MODULES.md or docs/DECISIONS.md by hand. Add:
- `changes/<module-id>/<feature-name>.md`: the bump (`patch`, `minor`, `major`) and a one-paragraph release note;
- `changes/decisions/<B-start>.md`: the block, feature, modules and the decision sections.

The format is in [changes/README.md](../changes/README.md). In code comments cite decision numbers, not the coming
version. Gates check for the feature or use an at-least version.

## 3. Keep pull requests small: one module per PR where the work allows

A pull request that holds work for several modules waits for the slowest part, and every hour it stays open makes
clashes with other branches more likely. So:
- Split work by module. A change to WoDX NPC and an unrelated change to WoDX Sheets go in two PRs, each with its own
  fragment, gated and merged on its own.
- Work that truly needs two modules at once (one calls the other's new api) goes in one PR, or the providing module
  first and the caller after it merges.
- Put display-only fixes, docs and tools in PRs of their own, not on top of a large feature branch.
- When one part of an open PR waits (on Ben, a desk, a PC gate), move the parts that are ready to a new branch from
  main and merge them; leave the waiting part behind.
- Aim for a PR that can be gated in one PC run. A PR open for more than a day, or touching more than three modules,
  should be split unless the work cannot be.

## 4. Gates: only what the change touches

Queue PC gate runs yourself through the PC job queue, not through the coordinator (B4100-B4109,
[tools/pcq/README.md](../tools/pcq/README.md)):

    node tools/pcq/submit.mjs gates --touched --lanes 3 --ref claude/<branch> --thread <id>   then open the printed issue

The runner on the PC takes it within a minute when a lane is free (lanes 2 to 6), and the result comes back as a
comment on the issue. Gate the branch before merging and main after it. What the runner runs, by hand:

    node tools/lanes/run-gate.mjs --touched --lanes 2,3   the gates the branch's changes need, split over lanes 2 and 3
    node tools/lanes/gate-map.mjs --touched           just the list, to put in a PC job

A Paperdoll-only change runs the Paperdoll gates, not the Relationships ones. A change to WoDX Chronicle or the system
still runs nearly every gate. The nightly full run is an all-gates PC job
(`tools/pcq/nightly-gates.mjs`, B7020, B7460) on lane 8; while lane 8 is held, it waits. If a gate covers
a module the map misses, add it in `tools/lanes/gate-map-extra.json` (`"add": {"gatex": ["wodx-npc"]}`).

### Gate rules (Ben, 14 November 2026)

Every gate follows these, and the guard test `tools/harness/gate-rules.test.mjs` fails a gate that breaks one. The
older gates that still do are listed in `tools/harness/gate-rules-baseline.json`, and that list may only shrink.
`tools/gate/kit.mjs` does the work for all four:

1. Find documents a gate made by name or by the gate's flag (`G.make` returns them in the order asked, and `inOrder`,
   `named` and `byFlag` do the rest), never by their place in a list (`made[0]`, `game.actors.contents[0]`).
2. Make your own scratch scene and actors (`G.scene()`, `G.make`, `G.tokens`) and clean them up (`G.finish()`). Never
   lean on what an earlier gate or the lane left: the viewed scene, a named actor, a setting.
3. Check what the feature does, not a count of rows, an exact version or an old window's markup.
4. Bring your own fixtures (a small map, a sample journal) in `tools/gate/fixtures/` (`G.fixture`, `G.fixtureScene`).

Gotchas that have broken gates more than once:

- Versions: compare with `foundry.utils.isNewerVersion` or the kit's helpers, never a regular expression. A pattern
  such as `/^3\.([5-9]|\d\d)\./` stops matching once a module reaches 3.100.0.
- State after an Undo: compare objects with their keys sorted. An Undo can give back the same state with its keys
  in another order, so a plain `JSON.stringify` comparison fails.
- Foundry 14: pass a fresh options object to each document update or create (`{...OPTS}`). Reusing one object makes
  the second call fail with "Cannot redefine property".
- Standing rules: the world's automation level may approve a kind of proposal on sight. A step that tests the
  approval queue sets that kind's rule aside first (run-gate puts world settings back afterwards).

A PR that changes a feature updates the gate that covers it in the same PR. `node tools/release/merge-stamp.mjs
--check` warns when a branch changes a module's scripts and no gate covering that module.

### Everything added has an effect in play (Ben, 14 November 2026)

Whenever something is added to the game (an item, a power, a trait, a setting, a rule, a place), it must have a
tangible effect in play: a roll it changes, a card, a sheet row, a map or token change, a sound, a line an NPC says.
Data that only sits in a list is not done. The one exception is something that is impossible to render; say so and
why. Each new feature's release note carries an `effect:` line (changes/README.md), and its gate checks that effect
happens (rule 3 above). `merge-stamp.mjs --check` warns when a minor or major note has no `effect:` line.

### Show, don't tell (Ben, 14 November 2026)

Whatever happens in the game world must show, wherever it can, not just be told. It is not enough for a card to say a
demon flooded a town: the rain forms over the scene and the water rises through the town on the map. This holds for
everything with a tangible effect on the world, not only powers: weather, fire, a building going up or coming down, a
crowd gathering, a ward taking hold. Each new feature's release note carries a `visible:` line saying what players see
on the map or screen (changes/README.md), and its gate checks that it shows. `merge-stamp.mjs` refuses to stamp, and
`--check` reports not ready, while a minor or major note has no `visible:` line. Where nothing can be shown, say `visible: none,` and why.

## 5. Book checks: in the cloud where the text is there

    node tools/books/books.mjs page v20 266 --around 1
    node tools/books/books.mjs find "words in order" --book v20
    node tools/books/books.mjs overlap modules/wodx-npc

The texts are in `/mnt/project-files/book-text`, one file per book (see [tools/books/README.md](../tools/books/README.md)). A book not
there yet (no OCR, or not copied) goes to the PC job queue as a `books-find` job (book and page back, no text),
and Trove file name searches as `trove-find`.

## 6. Merging

A pull request merges only when it meets the merge rules (B7000-B7009). CI's "merge rules" job checks them on every
pull request, including handoff/ HOLD pull requests and local-agent drafts, and its result is part of the one required
"checks" result. Work whose every commit is the owner's own (no Claude or agent trailer) is reported, never blocked,
and since B8200 only when every commit is signed with a key GitHub verifies for Ben.

Merging without being named (Ben, 29 November 2026, 20:34 UTC; B8207): a pull request that passes every gate and proof
merges on its own. `tools/autonomy/auto-merge.mjs` puts it on the merge train only when checks, wodx/merge-rules and
wodx/books are success on its head, every proof bundle the branch adds passes `proof.mjs check` with its tier covered,
and it is not a HOLD or handoff pull request or on `merge.held` in registry/autonomy.yaml. The daily digest lists every
pull request it queued. A pull request with no proof bundle is never queued this way. Live changes stay RED.

1. **Release note.** Every module with a changed file has a note in `changes/<module>/`, in the form of
   changes/README.md, with `effect:` and `visible:` when it is minor or major. A missing `effect:` now blocks, as a
   missing `visible:` already did.
2. **Gate result.** When the change needs gates, queue the touched list on the branch once the code is final:

       node tools/pcq/submit.mjs gates --touched --ref claude/<branch> --lanes 2 --thread <thread id>

   The PC runner sets the `wodx/gates` status on the commit it ran, and runs the pull request's merge rules job
   again so it picks it up. Until then the `wodx/merge-rules` status (required on main, like `checks`) shows
   "waiting for the PC gates": the pull request reads as pending, not failed, and cannot merge (B7006). The result holds while the module, system and gate files stay as they were (a stamp
   only moves version strings, so stamping after the run keeps it). A hand-picked gate list does not count, and a
   gate that the recheck finds failing on main too does not hold the pull request back.
3. **File review.** Every changed file has a verdict made on it as it is now:

       node tools/release/review.mjs todo
       node tools/release/review.mjs add <file> [<file> ...] --how "read in full; ran merge-rules.test.mjs"

   It writes `docs/reviews/<branch>.jsonl`; commit it with the change. Only `working` (or `dead` for a deleted file)
   merges, `how` says what was done to check the file, and a file changed after its review needs a new one. A glob
   (`--glob "modules/wodx-x/assets/**"`) may cover images and other data, never a script.

4. **Feature registry.** In a module whose `registry/features/<module>.json` says `"seeded": true`, every changed
   script file is owned by a row, and one of its rows changes on the branch (its steps, open list, faults or prs), or
   a commit says `registry: no change <reason>`. Changed registry rows pass `node tools/registry/registry.mjs check`,
   and the module's half-built count does not grow (the ratchet) unless a commit cites Ben's go-ahead with
   `ratchet-override: <link>`. Modules not seeded yet get a warning only, until each is seeded (Ben, Finish-Line
   Desk, 17 November 2026; B7144, B7146). A decision fragment may not reuse a number main's docs/DECISIONS.md has
   (B7145).
5. **Decision numbers (B7067).** Decisions go only in a `changes/decisions/` fragment whose `block:` came from
   `node tools/decisions/claim.mjs --thread <thread id> --feature "..."` (section 1), with a `thread:` line naming
   that thread. CI fails a fragment with no `block:` or `thread:`, a section numbered outside its block, a block that
   overlaps numbers already written on main, and any B number added to docs/DECISIONS.md by hand outside the
   branch's block. CI cannot read the claim registry, so a run of `merge-rules.mjs` in a thread (which can) also
   fails a block that is not claimed, is claimed by another thread, or overlaps another claim. Run it before asking
   for a merge.

Main is guarded by a branch ruleset the owner set up on 17 November 2026: the required status checks `checks` and
`wodx/merge-rules` must pass, force pushes are blocked and main cannot be deleted. Nothing lands on main except
through a pull request whose checks pass, so routines and tools that used to push to main directly must open a pull
request instead. On 18 November the owner gave the Repository admin role a bypass for pull requests, for the owner's
own one-time go-aheads only. Threads, the runner and the watcher all act on GitHub as the owner's account, which holds
that role, so GitHub may let them merge past red or missing checks instead of refusing: never rely on GitHub to
refuse, and never use the bypass without the owner's one-time go-ahead for that pull request.

`node tools/release/merge-rules.mjs` runs the same check on a checkout (it reads the gate result only with a
GITHUB_TOKEN), and `merge-stamp.mjs --check` includes it.

**The merge train (B7202, Ben, 17 November 2026).** Pull requests merge one at a time. When rules 1, 3 and 4 hold
(notes, reviews, registry) and the code is final, add the label `merge-train` to the pull request and stop pushing to
it. Label only once `checks` is green on the head and `node tools/release/merge-stamp.mjs --check` lists no problem
but the fragments waiting to be stamped (B8133: 2 pull requests left the train on red checks, 17 to 25 November).
Do not merge main in, stamp or merge it yourself: the Main PC's runner works on the pull request at the front of
the line (oldest label first). It marks a draft ready, merges main in (a merge, never a rebase), runs merge-stamp,
pushes, lets pc-gates.yml gate the new head (that gate job runs before other gate jobs) and merges when `checks` and
`wodx/merge-rules` are green. A conflict, a red result or no result within 3 hours takes the pull request out of the
train with a comment saying why; fix it, push, and add the label again. Pull requests further back are not brought up
to date or gated again while they wait, and the hourly sweep no longer merges main into open pull requests. The
runner's status issue shows the line. `node tools/pcq/train.mjs` prints what the train would do now.

**The push guard (B8130).** A clone's git refuses a push to a branch whose open pull request is labelled `merge-train`
(tools/git-hooks/pre-push.mjs), since that push would take it out of the train. Take the label off, push, and add it
again. review.mjs, claim.mjs and merge-stamp.mjs point the clone's `core.hooksPath` at tools/git-hooks the first time
they run; `node tools/git-hooks/install.mjs` does it by hand. The train's own commits (trailer `Merge-Train: yes`) go
through, `WODX_PUSH_GUARD=off` lets one push through, and a push goes through unchecked when GitHub cannot be asked.

**Batches (B7445, 18 November 2026; five at most since B8170, 26 November 2026).** When the front needs main and a
stamp anyway, the train takes up to four
green pull requests behind it that change other files into one batch pull request ("Merge train batch: #a, #b"),
stamped and gated once. Its merge puts each member's head on main, and GitHub shows each as merged. A red batch is
closed and tried again with half as many (5, 3, 2, then 1), so the pull request at fault leaves the train with its own
reason. Nothing changes for the thread: label it and stop pushing. A push to a batched pull request takes it out of
the train as before and closes the batch.

**Urgent pull requests (B7420, Ben, 18 November 2026).** A fix that other work is stuck behind gets the label `urgent`
as well as `merge-train`. It goes to the front of the line at the runner's next step, ahead of older labels (urgent
ones keep label order among themselves), and its gate job then runs as the train front. The pull request it passes
waits behind it and is brought up to date again when its turn comes; its running gate job is not stopped. Use it
only for real unblocking fixes (registry/priorities.json rank R2), since each one costs the pull request it passes a
fresh gate run.

**Fixes to the runner or the train itself (B7422, Ben, 18 November 2026).** The train cannot be trusted to merge a fix
for itself, so a pull request whose fix is to `tools/pcq/runner.mjs`, `tools/pcq/train.mjs`, the gate recheck,
`pc-gates.yml` or anything else the train needs in order to merge, and that the train is stuck without, is merged by
the cloud thread that made it. A cloud thread can merge through the GitHub tools (tested 18 November 2026 on #2060).
A Claude session on a PC cannot: its safety check refuses a merge without the owner's words in that session.

1. Leave out the `merge-train` label, and finish rules 1, 3 and 4 as usual. Bring the branch up to date with main
   and run merge-stamp yourself (the old way, below), then queue the touched gates.
2. Before merging, read the head commit yourself: the newest `checks` check run is completed with success and the
   newest `wodx/merge-rules` status is success, both on that exact commit. Then merge with `expectedHeadSha` set to
   that commit, merge method `merge`. If either is not green, wait; never merge on the strength of GitHub accepting
   the call (see the bypass above).
3. If the merge call is refused, or the fix is still not green 15 minutes after the thread expected it to be, tell
   the owner at once, in the thread and with a push notification, saying exactly what is needed (a merge, a one-time
   go-ahead, a look at a failing gate). Do not wait to be asked.
4. Say in the thread and on the pull request that it merged outside the train, since the train front is then behind
   main and gets a fresh gate run.

**Watching for stalls (B7421).** The laptop watcher (tools/pcq/watcher.mjs) lists every open pull request that has
been green on `checks` and `wodx/merge-rules` for over 15 minutes. One outside the train, or a green train front that
has not merged, goes on the "PC watcher alert" issue (label pc-alert) right away; one waiting its turn in the train is
a note on the report. A title starting HOLD is left out. The watcher only reports; it never merges.

Without the train (the owner, or the train is off), the old way still works:

    git fetch origin main && git merge origin/main
    node tools/release/merge-stamp.mjs --commit
    git push

Wait for the GitHub check, then merge with the head you pushed (`expectedHeadSha`). If main moved first, repeat from
the top. `node tools/release/merge-stamp.mjs --check` says whether a branch is ready: nothing left in changes/, the
newest main held, any hand-made version above main's. On a push to main the harness fails if a fragment was left.

## 7. The shared folder holds at most 50,000 files (Ben, 14 November 2026)

`/mnt/project-files` refuses every new file once it holds 50,000, and a refused write looks saved but is not kept. It
filled on 14 November 2026 (31,400 map furniture pictures and 11,600 book pages). Four rules keep it clear
(B3950-B3953):

1. **Large picture sets stay on the PC.** A set of more than 200 images (map packs, sprite sheets cut into frames,
   portrait runs) is never copied whole. Copy a sample of a dozen or so, or one contact sheet:
   `python tools/storage/contact-sheet.py <folder> --out <sheet.png> --max 120` (on the PC, below-normal priority).
   Review desks link the sheet and name the PC folder.
2. **Books are one file per book, never one per page.** `<batch>/<id>.txt` with `=== pNNNN` page markers, made by
   `node tools/books/books.mjs pack <batch folder>`. Page refs stay exact. OCR keeps writing page files on the PC; only
   the joined files are copied (tools/books/README.md).
3. **Gate reports and finished jobs are swept each week.** Every Sunday at 03:41 UTC
   `node tools/storage/files.mjs sweep --apply` puts every file in `gates/` and `jobs/` unchanged for 7 days into one
   `archive/sweep-<date>.zip`, checks the zip, then removes the originals. A job still open says `Status: open` (or
   `KEEP`) in its first lines and is left alone. To get a file back: `unzip archive/sweep-<date>.zip <path>`.
4. **A daily count warns at 45,000.** Every day at 01:27 UTC `node tools/storage/files.mjs count` writes
   `registry/file-count.md` and tells the coordinator when the folder is at 45,000 or more, with the largest folders,
   picture sets and page-per-file books to clear.

Before a job that writes many files (more than 1,000), check `registry/file-count.md`, write to a zip instead, or keep
the output on the PC.

For maps and picture packs in particular (Ben, 14 November 2026, after the map threads filled the folder):

- **A picture set that code reads is one `.tar`, never a folder of images.** The map preview reads
  `map-furnishing/preview/pictures.tar` and unpacks it once into a local cache (`tools/mapgen/render_preview.py`,
  `WODX_PICTURE_CACHE`). The same goes for any new pack copy: pack it on the PC, copy the one file.
- **No per-image writes into the shared folder.** A review of a pack or a Trove folder works from contact sheets
  (`maps-sheets/`, one sheet for each subfolder) and pulls single pictures only for detail. Generated maps, previews and
  check images go to the thread's own scratch space. Only the deliverable (a sample map, one preview) goes to the
  shared folder.

## 8. The feature registry: what exists and how far along it is (Ben, 17 November 2026)

Every feature a player or the Storyteller uses has one row in `registry/features/<module>.json`, with proof for each
step it has reached: built, wired (the code that reads it in play), shown, gated (a gate step that drives the real
trigger and checks the effect), book (the page, V20 first), verified (confirmed by a session other than the builder).
Done means verified. The format is in [registry/features/README.md](../registry/features/README.md), and
[FEATURES.md](FEATURES.md) is the generated view (B7140-B7149, the Finish-Line Desk).

- **Status lives here and nowhere else.** Audits, the Monday review, handoff notes and memory point to row ids and
  start from `node tools/registry/registry.mjs changed --since <last check>`. The Master Plan keeps the design and links
  FEATURES.md for status.
- **Change the row with the code**, in the same pull request. A fault from the solo world's Report a problem button or
  an audit goes in the row's `faults`; deferred work in its `open` or `deferred` list, never only in a desk or a shared
  JSON file.
- **Each bug has a GitHub issue (B7480).** A bug that is not fixed in the pull request that found it gets one issue in
  this repo, labelled `bug`: a gate that fails on main, a fault a thread finds and leaves, a Report a problem entry, an
  audit finding. Search the `bug` issues, open and closed, before filing. The title names what goes wrong; the body
  says where it was seen (job or issue number, file and line), what happened, and what should have happened. The PR
  that fixes it says `Fixes #N` in its description, so the merge closes the issue. When only a later run on main can
  prove the fix (a gate that failed in long runs only), the PR says `Refs #N` and the issue is closed when that run
  passes. The bug's entry in a row's `faults` (or in `_inbox.json`) carries `"issue": N`. The issue holds the
  discussion; the row holds the status.
- **Finish before starting (the ratchet).** A module's half-built count (built but not gated, or an open fault) may not
  grow. New work in a module starts by finishing a row there; bug fixes are exempt; Ben can override.
- **The core first.** Rows with `"core": true` (V20 Dark Ages Vampire in Rothenstein, 1197, with mortals and ghouls)
  go first in seeding and fixes.
- **Gate strength.** `node tools/registry/strength.mjs <gate>` grades each step effect, marker, direct-call or none.
  A row is gated only through an effect step. Gates without one are listed in tools/registry/strength-baseline.json,
  which may only shrink: a new gate needs at least one step that drives the real trigger.
- **Art by id.** Code that shows a portrait, sprite or object loads it by its id from the art tables
  (registry/art-assets/ in the shared folder, kept by the art thread), never by a file path, so the locked style
  swaps in without code changes. Rows list the ids they use in `art`.
- **Dates by canon.** A date more than one module uses (a founding, a war, a plague) lives once in
  modules/wodx-chronicle/data/canon/index.mjs with its book pages, and code reads `canon("<id>")`. tools/harness/
  canon.test.mjs fails on a typed year that disagrees with the canon, and its list of agreeing copies only shrinks
  (B7170).
- **Verified by someone else.** The Monday review re-checks a sample of 20 rows that reached gated that week and sets
  verified, or drops a row back. A builder never marks its own row verified.

