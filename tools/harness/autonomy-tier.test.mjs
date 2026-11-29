/* Tier script (B8192): fixed rules give GREEN, AMBER or RED, the highest wins, and GREEN needs an approved plan. */
import "./win-paths.mjs";
import {test} from "node:test";
import assert from "node:assert/strict";
import * as T from "../autonomy/tier.mjs";
import {loadRules} from "../autonomy/proof.mjs";

const rules = loadRules();
const F = (p, status = "M", added = 5, removed = 1) => ({path: p, status, added, removed});
const plan = {id: "p", approval: {by: "Ben", messageId: "cmsg_x", at: "2026-11-29T16:35:55Z", words: "Go."}, scope: {paths: ["modules/wodx-npc/scripts/**", "changes/**", "docs/reviews/**"]}};
const tierOf = (files, o = {}) => T.classify({files, actions: o.actions ?? []}, {rules, plan: o.plan === undefined ? plan : o.plan, state: o.state ?? {}});

test("globs: * stays in one folder, ** crosses folders", () => {
  assert.ok(T.matches("modules/wodx-npc/data/a.json", ["modules/*/data/**"]));
  assert.ok(!T.matches("modules/wodx-npc/x/data/a.json", ["modules/*/data/**"]));
  assert.ok(T.matches("registry/plans/a.json", ["registry/plans/**"]));
  assert.ok(T.matches(".github/workflows/checks.yml", [".github/**"]));
  assert.ok(!T.matches("registry/autonomy.yaml.bak", ["registry/autonomy.yaml"]));
});

test("a small change inside an approved plan's scope is GREEN and covered", () => {
  const r = tierOf([F("modules/wodx-npc/scripts/a.mjs"), F("changes/wodx-npc/a.md")]);
  assert.equal(r.tier, "GREEN");
  assert.equal(r.covered, true);
});

test("no plan, an unapproved plan or a path outside the scope is AMBER", () => {
  assert.equal(tierOf([F("modules/wodx-npc/scripts/a.mjs")], {plan: null}).tier, "AMBER");
  assert.equal(tierOf([F("modules/wodx-npc/scripts/a.mjs")], {plan: {id: "q", approval: {}}}).tier, "AMBER");
  const r = tierOf([F("modules/wodx-npc/scripts/a.mjs"), F("modules/wodx-sheets/scripts/b.mjs")]);
  assert.equal(r.tier, "AMBER");
  assert.ok(r.rules.some(x => /outside plan p's scope: modules\/wodx-sheets/.test(x.rule)));
  assert.equal(r.covered, true, "the plan is approved, so the AMBER change is covered");
});

test("gates, CI, world data, book-derived data, deletes, new modules and size make it AMBER", () => {
  const big = {paths: ["**"]};
  const p = {...plan, scope: big};
  for ( const f of [F(".github/workflows/checks.yml"), F("tools/release/merge-rules.mjs"), F("worlds/rothenstein-wodx/data/x.db"),
    F("modules/wodx-actions/data/disciplines-v20.json"), F("modules/wodx-npc/scripts/a.mjs", "D"), F("modules/wodx-new/module.json", "A")] )
    assert.equal(tierOf([f], {plan: p}).tier, "AMBER", f.path);
  assert.equal(tierOf(Array.from({length: 16}, (_, i) => F(`modules/wodx-npc/scripts/f${i}.mjs`, "M", 1, 0)), {plan: p}).tier, "AMBER");
  assert.equal(tierOf([F("modules/wodx-npc/scripts/a.mjs", "M", 300, 101)], {plan: p}).tier, "AMBER");
  assert.equal(tierOf([F("modules/wodx-npc/scripts/a.mjs", "M", 300, 100)], {plan: p}).tier, "GREEN");
});

test("the rules, plans and allowlists themselves, and RED actions, are RED and need Ben's words naming them", () => {
  for ( const p of ["registry/autonomy.yaml", "registry/plans/x.json", "registry/standing-plans/x.json", "tools/books/overlap-allow.json", "registry/autonomy-state.json"] ) {
    const r = tierOf([F(p)]);
    assert.equal(r.tier, "RED", p);
    assert.equal(r.covered, false, p);
  }
  for ( const a of ["live-change", "install", "reboot", "scheduled-task", "lora-off-pc", "delete-outside-rule"] ) assert.equal(tierOf([], {actions: [a]}).tier, "RED", a);
  const allow = {...plan, approval: {...plan.approval, allowsRed: ["action scheduled-task"]}};
  assert.equal(tierOf([], {actions: ["scheduled-task"], plan: allow}).covered, true);
  assert.equal(tierOf([], {actions: ["reboot"], plan: allow}).covered, false);
  assert.equal(tierOf([], {actions: ["something-new"]}).tier, "AMBER", "an unknown action is never GREEN");
});

test("a spot-audit suspension turns GREEN into AMBER and names the cause", () => {
  const r = tierOf([F("modules/wodx-npc/scripts/a.mjs")], {state: {greenSuspended: true, cause: "2 of 10 failed"}});
  assert.equal(r.tier, "AMBER");
  assert.ok(r.rules.some(x => /suspended by the spot audit \(2 of 10 failed\)/.test(x.rule)));
});

test("the same change always gets the same tier", () => {
  const files = [F("tools/pcq/runner.mjs"), F("modules/wodx-npc/scripts/a.mjs")];
  assert.deepEqual(tierOf(files), tierOf(files));
});
