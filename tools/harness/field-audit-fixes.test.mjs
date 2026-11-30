// 30 Nov 2026 field audit (V20 and W20 rules tables against the books): the Gift cost and difficulty codes it added
// or fixed. Pure rules functions, no Foundry mock needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as G from "../../modules/wodx-rules/actions/garou-rules.js";
import * as K from "../../modules/wodx-rules/actions/kindred-rules.js";

const lib = f => JSON.parse(fs.readFileSync(new URL(`../../modules/wodx-actions/data/${f}`, import.meta.url), "utf8"));

test("a per-unit Gift cost counts no Rage from its unit (Gift of Salt, Semblance, Gate of the Moon)", () => {
  assert.deepEqual(G.giftCost("g1per20lb"), {gnosis: 1, rage: 0, willpower: 0, variable: false, per: "per20lb", optional: false});
  assert.equal(G.giftCost("g1per10cuft").rage, 0);
  assert.equal(G.giftCost("g1per100mi").rage, 0);
  assert.equal(G.giftCost("w1each").willpower, 1);
  assert.equal(G.giftCost("r1w1").rage, 1);
  // every per-unit code in the Gift libraries costs at most 3 points of anything
  for ( const f of ["gifts-daw.json", "gifts-w20.json", "gifts-fera.json"] ) for ( const g of lib(f).gifts ?? [] ) {
    if ( !/per/.test(g.c ?? "") ) continue;
    const c = G.giftCost(g.c);
    assert.ok(c.gnosis + c.rage + c.willpower <= 3, `${f} ${g.n}: ${g.c}`);
  }
  // and no Gift in any library parses to more than 10 points of anything
  for ( const f of ["gifts-daw.json", "gifts-w20.json", "gifts-fera.json"] ) for ( const g of lib(f).gifts ?? [] ) {
    const c = G.giftCost(g.c);
    assert.ok(c.gnosis <= 10 && c.rage <= 10 && c.willpower <= 10, `${f} ${g.n}: ${g.c}`);
  }
});

test("Gift difficulties from the target's traits: t: sums, tMax and tMin", () => {
  const t = {wits: 3, enigmas: 2, alertness: 4, melee: 1, intelligence: 2, streetwise: 3, rage: 5, willpower: 7, stamina: 4, athletics: 2};
  assert.equal(G.giftDifficulty("t:wits+3", {t}), 6);
  assert.equal(G.giftDifficulty("t:wits+enigmas", {t}), 5);
  assert.equal(G.giftDifficulty("t:wits+alertness", {t}), 7);
  assert.equal(G.giftDifficulty("t:wits+melee", {t}), 4);
  assert.equal(G.giftDifficulty("t:intelligence+streetwise", {t}), 5);
  assert.equal(G.giftDifficulty("tMax:rage|willpower", {t}), 7);
  assert.equal(G.giftDifficulty("tMin:rage|willpower-3", {t}), 2);
  assert.equal(G.giftDifficulty("t:willpower+alertness", {t}), 10, "held to 10");
  assert.equal(G.giftDifficulty("t:wits+3"), null, "no target: the dialog asks");
  assert.equal(G.giftDifficulty("t:totem", {t}), null, "a trait the target lacks: the dialog asks, not 2");
  assert.equal(G.giftDifficulty("tMax:rage|totem", {t}), null);
  // the codes that were there before keep their results
  assert.equal(G.giftDifficulty("tSta+3", {t}), 7);
  assert.equal(G.giftDifficulty("tWp", {t}), 7);
  assert.equal(G.giftDifficulty("tWits+Subterfuge", {t: {...t, subterfuge: 2}}), 5);
  assert.equal(G.giftDifficulty("4-9"), 4);
  assert.equal(G.giftDifficulty(7), 7);
  assert.equal(G.giftDifficulty(""), 6);
  assert.equal(G.giftDifficulty("var", {t}), null);
});

test("every W20 Gift difficulty code reads to a number with a full target, or is var/gauntlet/opposed", () => {
  const t = new Proxy({}, {get: () => 3});
  for ( const g of lib("gifts-w20.json").gifts ) {
    if ( g.d === undefined || g.d === "" ) continue;
    const d = G.giftDifficulty(g.d, {t, own: {willpower: 5, rage: 4}, gauntlet: 6});
    assert.ok(Number.isFinite(d) || ["var", "opposed"].includes(g.d), `${g.n}: ${g.d}`);
  }
});

test("V20 Discipline difficulties set by the target's traits read with Fortitude and Self-Control or Instinct", () => {
  const t = {stamina: 3, fortitude: 2, perception: 3, selfcontrol: 4, instinct: 1, willpower: 6};
  assert.equal(K.discDifficulty("t:stamina+fortitude", {t}), 5);
  assert.equal(K.discDifficulty("t:stamina+3", {t}), 6);
  assert.equal(K.discDifficulty("t:perception+selfcontrol|instinct", {t}), 7);
  assert.equal(K.discDifficulty("t:willpower", {t}), 6);
});
