# wodx-rules changelog

Newest first. Add each new release at the top.

- 0.4.2 (Sheet rules: defaultVariant and VARIANT_DEFAULTS name the lines (Vampire, Mortal, Wraith, Changeling) whose empty sheet variant makes the system ask, so the WoDX sheet never shows the system's sheet-type window (#2498, B8281))
- 0.4.1 (Adopted maps link stairs and renamed roads: an exit links to the arrival its site plan names for it, and an exit off the map's edge is no longer listed as unlinked (B8263))
- 0.4.0 (Adoption rules for site plans: walls by kind, exits and their links, notes, light kinds (B8240))
- 0.3.2 (giftDifficulty reads trait sums ("t:wits+3"), the higher or lower of two traits ("tMax:", "tMin:"), and giftCost no longer counts the unit of a per-unit cost as Rage (Gift of Salt, Semblance and Gate of the Moon charged 20, 10 and 100 Rage))
- 0.3.1 (giftCost reads an "opt" cost as optional: Use a Gift charges it only when the player ticks it, instead of always)
- 0.3.0 (Sprite rules: SCALE, scaleOf(name) and rectOf(frame, k) for sheets drawn finer than 96 by 112)
- 0.2.2 (The book tables and helpers the rules package reads (the outside list: Creation, Chronicle, Library, NPC, Storyteller, Otherworlds and Actions data) moved into modules/wodx-rules, and every import points at their new place (B8069). Nothing changes in play)
- 0.2.1 (The core's terms.mjs no longer names Chronicle's old copy, which went in B8068)
- 0.2.0 (Plain words (B8180, #2503): the action descriptions in actions/theme-rules.js, moved here from WoDX Actions, are one plain line each saying what happens when the action is used)
- 0.1.1 (Off-screen lives: a skip of 360 days or more counts as a year (isLongJump, LONG_JUMP_DAYS), so a one-year Pass the years brings the Off-screen lives card (B8161, #2627))
- 0.1.0 (The rules core (B8060-B8065): a new library module, modules/wodx-rules, with the shared terms (terms.mjs), the calendar maths and the pure half of the calendar (the date engine and the clock reading) moved in from WoDX Chronicle, and 347 rules files from 14 modules moved in, one folder per module. A guard test fails any file in it, or any rules file still in its module, that names a Foundry global, imports outside the package unlisted, or does not load in plain Node. The release bundler bundles a rules core file into the one module that uses it, so loading stays as it was)
- 0.0.0 (The rules core folder is made, empty; B8060)
