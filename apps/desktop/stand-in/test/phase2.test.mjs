/**
 * Contract tests for the phase 2 parts of the stand-in: data models and fields, default system data from
 * template.json, prepared data kept apart from stored data, preparation order, embedded arrays in an update,
 * active effects, dice and the language files. Each test states the Foundry rule it checks.
 */
import assert from "node:assert/strict";
import {test, beforeEach} from "node:test";
import {installStandIn, memoryStore} from "../index.mjs";
import {templateDefaults, TypeDataModel, fields as f} from "../data.mjs";
import {Roll} from "../dice.mjs";
import {makeI18n} from "../i18n.mjs";

const TEMPLATE = {
  Actor: {
    types: ["Vampire", "PC"],
    templates: {base: {health: {damage: {bashing: 0, lethal: 0}}, notes: ""}, vampire: {generation: 13, health: {damage: {aggravated: 0}}}},
    Vampire: {templates: ["base", "vampire"], bloodpool: {max: 10}}
  },
  Item: {types: ["Trait"], Trait: {value: 0}}
};

let store;
beforeEach(async () => {
  store = memoryStore();
  await installStandIn({store, world: {id: "t", title: "T", flags: {}}, modules: [{id: "wodx-chronicle"}], systemTemplate: TEMPLATE,
    languages: [{wod: {sheet: {vampire: "Vampire"}}, "wod.flat.key": "Flat", "wod.hello": "Hello {name}"}]});
  globalThis.game.wodxStandIn.prepareDocuments();
});

/* Default system data */

test("template.json: a type's templates merge in order, then its own fields", () => {
  assert.deepEqual(templateDefaults(TEMPLATE, "Actor", "Vampire"),
    {health: {damage: {bashing: 0, lethal: 0, aggravated: 0}}, notes: "", generation: 13, bloodpool: {max: 10}});
  assert.deepEqual(templateDefaults(TEMPLATE, "Actor", "Nothing"), {});
});

test("a new actor's stored system data is filled from template.json; given values win", async () => {
  const a = await Actor.create({name: "V", type: "Vampire", system: {generation: 9}});
  assert.equal(a._source.system.generation, 9);
  assert.equal(a._source.system.bloodpool.max, 10);
  assert.equal(a._source.system.health.damage.aggravated, 0);
});

/* Data models */

class Health extends TypeDataModel {
  static defineSchema() {
    return {
      damage: new f.SchemaField({bashing: new f.NumberField({required: true, nullable: false, integer: true, initial: 0, min: 0})}),
      label: new f.StringField({required: true, nullable: false, initial: "wod.health.bruised"}),
      dead: new f.BooleanField({initial: false}),
      tags: new f.ArrayField(new f.StringField())
    };
  }
  prepareDerivedData() { this.total = this.damage.bashing * 2; }
}

test("a data model fills missing fields with their initial values and casts what it is given", () => {
  const m = new Health({damage: {bashing: "2.6"}, dead: 1});
  assert.equal(m.damage.bashing, 3, "integer fields round");
  assert.equal(m.label, "wod.health.bruised");
  assert.equal(m.dead, true);
  assert.deepEqual(m.tags, []);
  assert.deepEqual(m.toObject(), {damage: {bashing: 3}, label: "wod.health.bruised", dead: true, tags: []});
});

test("a type registered in CONFIG.<Document>.dataModels gives the document's system as that model, prepared", async () => {
  CONFIG.Actor.dataModels.PC = Health;
  const a = await Actor.create({name: "P", type: "PC", system: {damage: {bashing: 2}}});
  assert.ok(a.system instanceof Health);
  assert.equal(a.system.total, 4, "the model's prepareDerivedData ran");
  assert.equal(a._source.system.label, "wod.health.bruised", "stored data was filled with the initial values");
  assert.equal(a.toObject().system.total, undefined, "derived values are not stored");
  assert.equal(a.toObject(false).system.total, 4, "toObject(false) gives the prepared values");
});

/* Prepared data */

test("changing a document's shown values does not change what is stored; the next update starts from stored data", async () => {
  const a = await Actor.create({name: "V", type: "Vampire"});
  a.system.generation = 4;
  assert.equal(a._source.system.generation, 13);
  await a.update({name: "W"});
  assert.equal(a.system.generation, 13, "an update prepares the document again from stored data");
});

test("prepareData runs base, embedded, derived in that order, after each change, once the world is ready", async () => {
  const order = [];
  class V extends Actor {
    prepareBaseData() { order.push("base"); }
    prepareEmbeddedDocuments() { order.push("embedded"); super.prepareEmbeddedDocuments(); }
    prepareDerivedData() { order.push("derived"); this.system.derivedHere = true; }
  }
  CONFIG.Actor.documentClass = V;
  const a = await Actor.create({name: "V", type: "Vampire"});
  assert.ok(a instanceof V, "Actor.create makes the configured document class");
  assert.deepEqual(order.slice(0, 3), ["base", "embedded", "derived"]);
  assert.equal(a.system.derivedHere, true);
  order.length = 0;
  await a.createEmbeddedDocuments("Item", [{name: "T", type: "Trait"}]);
  assert.deepEqual(order.slice(0, 3), ["base", "embedded", "derived"], "a new embedded item prepares its actor again");
  CONFIG.Actor.documentClass = Actor;
});

test("an update holding an embedded array (a duplicated actor) updates those embedded documents by _id", async () => {
  const a = await Actor.create({name: "V", type: "Vampire", items: [{name: "T", type: "Trait", system: {value: 1}}]});
  const copy = foundry.utils.duplicate(a);
  copy.items[0].system.value = 4;
  copy.system.generation = 10;
  await a.update(copy);
  assert.equal(a.system.generation, 10);
  assert.equal(a.items.size, 1, "no item was added");
  assert.equal(a.items.contents[0].system.value, 4);
  assert.equal(a._source.items, undefined, "items are not stored inside the actor's own fields");
});

test("active effects change the prepared values and list what they changed in overrides", async () => {
  const a = await Actor.create({name: "V", type: "Vampire", effects: [{name: "Blood", changes: [{key: "system.generation", mode: 2, value: "-1"}]}]});
  assert.equal(a.system.generation, 12);
  assert.equal(a._source.system.generation, 13);
  assert.deepEqual(a.overrides, {system: {generation: 12}});
});

/* Dice */

test("a roll of NdX makes N results between 1 and X, and the total adds the numbers", async () => {
  const r = await new Roll("3d10 + 2").evaluate();
  assert.equal(r.dice[0].results.length, 3);
  assert.ok(r.dice[0].results.every(x => x.result >= 1 && x.result <= 10 && x.active));
  assert.equal(r.total, r.dice[0].results.reduce((s, x) => s + x.result, 0) + 2);
});

test("@paths in a formula read the roll data; * and / come before + and -", async () => {
  const r = await new Roll("@a + @b.c * 2 - 1", {a: 3, b: {c: 4}}).evaluate();
  assert.equal(r.total, 10);
  assert.equal(r.formula, "3 + 4 * 2 - 1");
});

test("a roll survives JSON and back with the same dice", async () => {
  const r = await new Roll("2d10").evaluate();
  const back = Roll.fromData(JSON.parse(JSON.stringify(r)));
  assert.equal(back.total, r.total);
  assert.deepEqual(back.terms[0].results, r.terms[0].results);
  await assert.rejects(() => r.evaluate(), /already been evaluated/);
});

test("ChatMessage stores its rolls as JSON text and shows them as Roll objects", async () => {
  const r = await new Roll("1d10").evaluate();
  const m = await ChatMessage.create({content: "x", rolls: [r]});
  assert.equal(typeof m._source.rolls[0], "string");
  assert.ok(m.rolls[0] instanceof Roll);
  assert.equal(m.rolls[0].total, r.total);
});

/* Languages */

test("game.i18n reads nested and flat keys, formats {names} and returns an unknown key unchanged", () => {
  assert.equal(game.i18n.localize("wod.sheet.vampire"), "Vampire");
  assert.equal(game.i18n.localize("wod.flat.key"), "Flat");
  assert.equal(game.i18n.format("wod.hello", {name: "Ana"}), "Hello Ana");
  assert.equal(game.i18n.localize("wod.missing"), "wod.missing");
  assert.equal(game.i18n.has("wod.sheet.vampire"), true);
  const i = makeI18n();
  i.add({a: {b: "1"}});
  i.add({a: {b: "2"}});
  assert.equal(i.localize("a.b"), "2", "a later file wins");
});
