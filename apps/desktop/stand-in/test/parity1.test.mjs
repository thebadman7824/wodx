/**
 * Contract tests for parity phase 1: dice modifiers, CONFIG.sounds, Actor#toggleStatusEffect with
 * TokenDocument#hasStatusEffect, the token HUD's conditions and game.keyboard. Each test states the Foundry rule it
 * checks. Dice faces are fixed by setting CONFIG.Dice.randomUniform, as Foundry lets a test do.
 */
import assert from "node:assert/strict";
import {test, beforeEach} from "node:test";
import {installStandIn, memoryStore} from "../index.mjs";
import {Roll, compare, splitModifiers, MAX_EXTRA_DICE} from "../dice.mjs";
import {KeyboardManager} from "../keyboard.mjs";

beforeEach(async () => {
  await installStandIn({store: memoryStore(), world: {id: "t", title: "T", flags: {}}, modules: [{id: "wodx-chronicle"}]});
  globalThis.game.wodxStandIn.prepareDocuments();
});

/** Make the next dice come up as these faces (on dice of `faces` sides), in order; afterwards, 1s. */
function fix(faces, sides = 10) {
  const queue = [...faces];
  CONFIG.Dice.randomUniform = () => {
    const f = queue.length ? queue.shift() : 1;
    return 1 - (f - 0.5) / sides;
  };
}
const faces = r => r.dice[0].results.map(x => x.result);
const roll = async (formula, f, sides) => { if ( f ) fix(f, sides); return new Roll(formula).evaluate(); };

/* Comparisons and parsing */

test("compare: = > >= < <= read as written", () => {
  assert.ok(compare(6, "=", 6) && !compare(5, "=", 6));
  assert.ok(compare(7, ">", 6) && !compare(6, ">", 6));
  assert.ok(compare(6, ">=", 6) && !compare(5, ">=", 6));
  assert.ok(compare(5, "<", 6) && !compare(6, "<", 6));
  assert.ok(compare(6, "<=", 6) && !compare(7, "<=", 6));
});

test("a run of modifiers splits into its parts; df is not read as d then f", () => {
  assert.deepEqual(splitModifiers("cs>=6df=1"), ["cs>=6", "df=1"]);
  assert.deepEqual(splitModifiers("kh2x10"), ["kh2", "x10"]);
  assert.equal(splitModifiers("q3"), null);
  assert.equal(Roll.validate("5d10cs>=6"), true);
  assert.equal(Roll.validate("5d10zz"), false);
});

/* Counting successes and failures: the WoDX pools */

test("cs>=6 counts each die of 6 or more as 1; the total is the count (Foundry's count successes)", async () => {
  const r = await roll("5d10cs>=6", [1, 6, 9, 5, 10]);
  assert.equal(r.total, 3);
  assert.deepEqual(r.dice[0].results.map(x => x.success), [false, true, true, false, true]);
  assert.equal(r.formula, "5d10cs>=6");
});

test("cs with every comparison, and a bare csN meaning =N, and bare cs meaning the highest face", async () => {
  assert.equal((await roll("4d10cs>5", [5, 6, 7, 2])).total, 2);
  assert.equal((await roll("4d10cs<3", [1, 2, 3, 9])).total, 2);
  assert.equal((await roll("4d10cs<=3", [1, 2, 3, 9])).total, 3);
  assert.equal((await roll("4d10cs=7", [7, 7, 6, 8])).total, 2);
  assert.equal((await roll("4d10cs7", [7, 7, 6, 8])).total, 2);
  assert.equal((await roll("3d10cs", [10, 9, 10])).total, 2);
});

test("cf counts failures as 1 each (bare: 1s); df deducts 1 per failure from the successes (V20's ones cancel)", async () => {
  assert.equal((await roll("4d10cf", [1, 1, 5, 9])).total, 2);
  assert.equal((await roll("4d10cf<4", [1, 3, 5, 9])).total, 2);
  const r = await roll("5d10cs>=6df=1", [1, 1, 7, 8, 3]);
  assert.equal(r.total, 0);
  assert.deepEqual(r.dice[0].results.map(x => x.count), [-1, -1, 1, 1, 0]);
  assert.equal((await roll("5d10cs>=6df", [1, 9, 9, 9, 3])).total, 2);
});

test("sf subtracts each failure's face; ms gives the margin over (or under) the target", async () => {
  assert.equal((await roll("3d10sf<3", [1, 2, 9])).total, 9 - 1 - 2);
  assert.equal((await roll("2d10ms>=10", [7, 8])).total, 5);
  assert.equal((await roll("2d10ms<=20", [7, 8])).total, 5);
});

test("even and odd count even or odd faces", async () => {
  assert.equal((await roll("4d10even", [2, 3, 4, 10])).total, 3);
  assert.equal((await roll("4d10odd", [2, 3, 4, 9])).total, 2);
});

/* Exploding and rerolling */

test("x explodes on the highest face by default and the new dice explode too; x>=N sets the trigger", async () => {
  const r = await roll("2d10x", [10, 3, 10, 4]);
  assert.deepEqual(faces(r), [10, 3, 10, 4]);
  assert.equal(r.total, 27);
  assert.ok(r.dice[0].results[0].exploded && r.dice[0].results[2].exploded);
  assert.deepEqual(faces(await roll("2d10x>=9", [9, 2, 4])), [9, 2, 4]);
  assert.deepEqual(faces(await roll("1d10x10", [10, 10, 1])), [10, 10, 1]);
});

test("xo explodes only the first dice, once", async () => {
  const r = await roll("2d10xo", [10, 10, 10, 10]);
  assert.deepEqual(faces(r), [10, 10, 10, 10]);
  const r2 = await roll("1d10xo", [10, 10, 10]);
  assert.deepEqual(faces(r2), [10, 10]);
});

test("an explosion that always triggers stops after the limit", async () => {
  CONFIG.Dice.randomUniform = () => 0;
  const r = await new Roll("1d10x>=1").evaluate();
  assert.equal(r.dice[0].results.length, 1 + MAX_EXTRA_DICE);
});

test("r rerolls 1s once (the old die is set aside); rr keeps rerolling", async () => {
  const r = await roll("3d10r", [1, 5, 6, 1]);
  assert.deepEqual(faces(r), [1, 5, 6, 1]);
  assert.deepEqual(r.dice[0].results.map(x => x.active), [false, true, true, true]);
  assert.equal(r.total, 12);
  const rr = await roll("2d10rr<3", [1, 5, 2, 1, 7]);
  assert.deepEqual(rr.dice[0].results.filter(x => x.active).map(x => x.result), [5, 7]);
  assert.equal(rr.total, 12);
});

/* Keep and drop */

test("kh/kl keep the highest or lowest N (default 1; k is kh), dh/dl drop them (d is dl)", async () => {
  assert.equal((await roll("4d10kh2", [3, 9, 5, 7])).total, 16);
  assert.equal((await roll("4d10k", [3, 9, 5, 7])).total, 9);
  assert.equal((await roll("4d10kl2", [3, 9, 5, 7])).total, 8);
  assert.equal((await roll("4d10dh", [3, 9, 5, 7])).total, 15);
  assert.equal((await roll("4d10dl2", [3, 9, 5, 7])).total, 16);
  assert.equal((await roll("4d10d1", [3, 9, 5, 7])).total, 21);
  const r = await roll("3d10kh", [2, 8, 5]);
  assert.deepEqual(r.dice[0].results.map(x => !!x.discarded), [true, false, true]);
});

test("min and max hold results inside a range", async () => {
  assert.deepEqual(faces(await roll("3d10min3", [1, 2, 7])), [3, 3, 7]);
  assert.deepEqual(faces(await roll("3d10max8", [10, 9, 2])), [8, 8, 2]);
});

/* Parentheses, pools and plain arithmetic */

test("parentheses: as a dice count, a face count, or an expression", async () => {
  const r = await roll("(2+3)d10", [1, 2, 3, 4, 5]);
  assert.equal(r.dice[0].number, 5);
  assert.equal(r.total, 15);
  assert.equal((await roll("2d(4+6)", [10, 10])).total, 20);
  assert.equal((await new Roll("(1 + 2) * 3").evaluate()).total, 9);
  assert.equal((await new Roll("2 * (3 + 4) - 1").evaluate()).total, 13);
  assert.equal((await roll("(1d10 + 1)d10cs>=6", [2, 6, 7, 1])).total, 2);
});

test("dice pools: each roll's total is one result; keep and count work over the pool", async () => {
  const r = await roll("{1d10, 1d10 + 5}kh", [9, 2]);
  assert.equal(r.total, 9);
  assert.equal(r.dice.length, 2);
  assert.equal((await roll("{1d10,1d10,1d10}cs>=6", [6, 2, 8])).total, 2);
  assert.equal((await new Roll("{3, 7}kl").evaluate()).total, 3);
});

test("the formulas WoDX builds roll: N d10, 1d10 with added numbers (some negative), a bare number, data formulas", async () => {
  assert.equal((await roll("1d10 + 3 + 2 + 0 + -1 + 2", [4])).total, 10);
  assert.equal((await new Roll("3").evaluate()).total, 3);
  assert.equal((await roll("1d6+1", [4], 6)).total, 5);
  assert.equal((await roll("1d108", [100], 108)).total, 100);
  assert.equal((await roll("d%", [42], 100)).total, 42);
  assert.equal((await new Roll("-2 + 5").evaluate()).total, 3);
});

test("a roll with modifiers and pools survives JSON and back", async () => {
  const r = await roll("5d10cs>=6df=1 + {1d10, 2}kh + (1+1)d10", [6, 1, 9, 9, 2, 3, 4, 5]);
  const back = Roll.fromData(JSON.parse(JSON.stringify(r)));
  assert.equal(back.total, r.total);
  assert.deepEqual(back.dice.map(d => d.results.map(x => x.result)), r.dice.map(d => d.results.map(x => x.result)));
  assert.equal(back.dice[0].results[1].count, -1);
});

/* CONFIG.sounds */

test("CONFIG.sounds names dice, lock, notification and combat, so a message's sound: CONFIG.sounds.dice reads", () => {
  for ( const k of ["dice", "lock", "notification", "combat"] ) assert.ok(k in CONFIG.sounds, k);
  assert.equal(typeof CONFIG.sounds.dice, "string");
});

/* Conditions */

test("the core status effects are there by Foundry's ids (dead, prone, invisible, ...), and the special ones name them", () => {
  const ids = CONFIG.statusEffects.map(s => s.id);
  for ( const id of ["dead", "unconscious", "prone", "invisible", "sleep", "disease", "blind"] ) assert.ok(ids.includes(id), id);
  assert.equal(CONFIG.specialStatusEffects.DEFEATED, "dead");
});

test("toggleStatusEffect makes an effect carrying the status, then takes it off; actor.statuses keeps in step", async () => {
  const a = await Actor.create({name: "A", type: "Mortal"});
  const made = await a.toggleStatusEffect("prone");
  assert.ok(made && made.documentName === "ActiveEffect");
  assert.ok(a.statuses.has("prone"));
  assert.ok(a.effects.contents[0].statuses instanceof Set);
  assert.deepEqual(a.effects.contents[0]._source.statuses, ["prone"]);
  assert.equal(a.effects.contents[0].name, "Prone");
  assert.equal(await a.toggleStatusEffect("prone"), false);
  assert.ok(!a.statuses.has("prone"));
  assert.equal(a.effects.size, 0);
});

test("active: true only turns on and false only off; overlay is kept in the effect's flags", async () => {
  const a = await Actor.create({name: "A", type: "Mortal"});
  await a.toggleStatusEffect("dead", {active: true, overlay: true});
  assert.equal(await a.toggleStatusEffect("dead", {active: true}), true);
  assert.equal(a.effects.size, 1);
  assert.equal(a.effects.contents[0].flags.core.overlay, true);
  await a.toggleStatusEffect("dead", {active: false});
  assert.equal(await a.toggleStatusEffect("dead", {active: false}), true);
  assert.equal(a.effects.size, 0);
});

test("a status id not in CONFIG.statusEffects throws, as Foundry's does", async () => {
  const a = await Actor.create({name: "A", type: "Mortal"});
  await assert.rejects(() => a.toggleStatusEffect("no-such-status"), /Invalid status ID/);
});

test("a module's own status (pushed in init) toggles too, with its extra statuses", async () => {
  CONFIG.statusEffects.push({id: "wodx-drained", name: "Drained", img: "x.svg", statuses: ["weak"]});
  const a = await Actor.create({name: "A", type: "Mortal"});
  await a.toggleStatusEffect("wodx-drained", {active: true});
  assert.ok(a.statuses.has("wodx-drained") && a.statuses.has("weak"));
});

test("the change is saved with the actor (the stored effect keeps a list of statuses)", async () => {
  const a = await Actor.create({name: "A", type: "Mortal"});
  await a.toggleStatusEffect("invisible");
  const plain = a.toObject();
  assert.deepEqual(plain.effects[0].statuses, ["invisible"]);
});

test("TokenDocument#hasStatusEffect reads the token's actor", async () => {
  const a = await Actor.create({name: "A", type: "Mortal"});
  const s = await Scene.create({name: "S"});
  const [t] = await s.createEmbeddedDocuments("Token", [{name: "A", actorId: a.id, actorLink: true}]);
  assert.equal(t.hasStatusEffect("prone"), false);
  await a.toggleStatusEffect("prone");
  assert.equal(t.hasStatusEffect("prone"), true);
});

/* Keyboard */

test("game.keyboard: a held modifier key counts until it comes up; Meta counts as Control", () => {
  const k = new KeyboardManager();
  assert.deepEqual(KeyboardManager.MODIFIER_KEYS, {CONTROL: "Control", SHIFT: "Shift", ALT: "Alt"});
  assert.ok(KeyboardManager.MODIFIER_CODES.Shift.includes("ShiftLeft"));
  k.handleEvent({type: "keydown", code: "ShiftLeft", shiftKey: true});
  assert.ok(k.isModifierActive("Shift"));
  assert.ok(k.isModifierActive(KeyboardManager.MODIFIER_KEYS.SHIFT));
  assert.ok(k.isModifierActive("SHIFT"), "the key name is read too, as one module passes it");
  assert.ok(!k.isModifierActive("Alt"));
  k.handleEvent({type: "keyup", code: "ShiftLeft", shiftKey: false});
  assert.ok(!k.isModifierActive("Shift"));
  k.handleEvent({type: "keydown", code: "MetaLeft", metaKey: true});
  assert.ok(k.isModifierActive("Control"));
  k.releaseKeys();
  assert.ok(!k.isModifierActive("Control"));
  assert.equal(k.isModifierActive("Hyper"), false);
});

test("a key event with a modifier flag off lets go of that modifier (a missed keyup)", () => {
  const k = new KeyboardManager();
  k.handleEvent({type: "keydown", code: "AltLeft", altKey: true});
  k.handleEvent({type: "keydown", code: "KeyA", altKey: false});
  assert.ok(!k.isModifierActive("Alt"));
  assert.ok(k.downKeys.has("KeyA"));
});

test("game.keyboard and KeyboardManager are where Foundry puts them", () => {
  assert.ok(game.keyboard instanceof KeyboardManager);
  assert.equal(foundry.helpers.interaction.KeyboardManager, KeyboardManager);
  assert.equal(game.keyboard.isModifierActive("Alt"), false);
});
