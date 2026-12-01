/**
 * Contract tests for the records engine: documents, collections, flags, embedded documents, UUIDs,
 * update semantics and the document hooks. Each test states the Foundry rule it checks.
 */
import assert from "node:assert/strict";
import {test, beforeEach} from "node:test";
import {installStandIn, memoryStore} from "../index.mjs";

let store;
beforeEach(async () => {
  store = memoryStore();
  await installStandIn({store, world: {id: "t", title: "T", flags: {wodx: {phase: 1}}}, modules: [{id: "wodx-chronicle"}]});
});

/** Record every call of the named hooks. */
function spy(...names) {
  const calls = [];
  for ( const n of names ) Hooks.on(n, (...args) => { calls.push([n, ...args]); });
  return calls;
}

test("world collections exist for the core document types", () => {
  for ( const c of ["actors", "items", "journal", "scenes", "folders", "messages", "combats", "tables", "macros", "playlists", "users"] ) {
    assert.ok(game[c], `game.${c}`);
    assert.equal(typeof game[c].get, "function");
  }
});

test("Actor.create adds the document to game.actors with a 16-character id", async () => {
  const a = await Actor.create({name: "Watchman", type: "Vampire", system: {health: {value: 7}}});
  assert.match(a.id, /^[A-Za-z0-9]{16}$/);
  assert.equal(a._id, a.id);
  assert.equal(game.actors.get(a.id), a);
  assert.equal(game.actors.getName("Watchman"), a);
  assert.equal(a.system.health.value, 7);
  assert.equal(a.documentName, "Actor");
});

test("create keeps a given _id only with keepId", async () => {
  const a = await Actor.create({_id: "abcdefghijklmnop", name: "A", type: "Mortal"}, {keepId: true});
  assert.equal(a.id, "abcdefghijklmnop");
  const b = await Actor.create({_id: "abcdefghijklmnoq", name: "B", type: "Mortal"});
  assert.notEqual(b.id, "abcdefghijklmnoq");
});

test("collections iterate their documents, not [id, doc] pairs", async () => {
  await Actor.create({name: "A", type: "Mortal"});
  await Actor.create({name: "B", type: "Mortal"});
  const names = [...game.actors].map(a => a.name).sort();
  assert.deepEqual(names, ["A", "B"]);
  assert.equal(game.actors.size, 2);
  assert.equal(game.actors.contents.length, 2);
  assert.equal(game.actors.filter(a => a.name === "A").length, 1);
  assert.equal(game.actors.find(a => a.name === "B").name, "B");
  assert.deepEqual(game.actors.map(a => a.name).sort(), ["A", "B"]);
  assert.equal(game.actors.some(a => a.name === "B"), true);
});

test("createDocuments creates many and fires the hooks once per document", async () => {
  const calls = spy("preCreateItem", "createItem");
  const list = await Item.createDocuments([{name: "Sword", type: "Melee"}, {name: "Cloak", type: "Gear"}]);
  assert.equal(list.length, 2);
  assert.equal(calls.filter(c => c[0] === "preCreateItem").length, 2);
  assert.equal(calls.filter(c => c[0] === "createItem").length, 2);
});

test("preCreateX gets (document, data, options, userId) and createX gets (document, options, userId)", async () => {
  const calls = spy("preCreateActor", "createActor");
  const a = await Actor.create({name: "A", type: "Mortal"}, {marker: 1});
  const [pre, post] = calls;
  assert.equal(pre[0], "preCreateActor");
  assert.equal(pre[1].name, "A");
  assert.equal(pre[2].name, "A");
  assert.equal(pre[3].marker, 1);
  assert.equal(pre[4], game.user.id);
  assert.equal(post[0], "createActor");
  assert.equal(post[1], a);
  assert.equal(post[2].marker, 1);
  assert.equal(post[3], game.user.id);
});

test("a preCreateX hook returning false stops the create", async () => {
  Hooks.once("preCreateActor", () => false);
  const a = await Actor.create({name: "Nope", type: "Mortal"});
  assert.equal(a, undefined);
  assert.equal(game.actors.getName("Nope"), undefined);
});

test("a preCreateX hook can change the new document with updateSource", async () => {
  Hooks.once("preCreateActor", doc => { doc.updateSource({"system.added": true}); });
  const a = await Actor.create({name: "A", type: "Mortal"});
  assert.equal(a.system.added, true);
});

test("update with dotted keys changes only that value", async () => {
  const a = await Actor.create({name: "A", type: "Mortal", system: {health: {value: 7, max: 7}, willpower: 5}});
  await a.update({"system.health.value": 3});
  assert.deepEqual(a.system.health, {value: 3, max: 7});
  assert.equal(a.system.willpower, 5);
});

test("update merges nested objects rather than replacing them", async () => {
  const a = await Actor.create({name: "A", type: "Mortal", system: {health: {value: 7, max: 7}}});
  await a.update({system: {health: {value: 2}}});
  assert.deepEqual(a.system.health, {value: 2, max: 7});
});

test("update with recursive: false replaces top-level objects whole", async () => {
  const a = await Actor.create({name: "A", type: "Mortal", system: {health: {value: 7, max: 7}, other: 1}});
  await a.update({system: {health: {value: 2}}}, {recursive: false});
  assert.deepEqual(a.system, {health: {value: 2}});
});

test("update with -=key deletes that key", async () => {
  const a = await Actor.create({name: "A", type: "Mortal", system: {notes: {a: 1, b: 2}}});
  await a.update({"system.notes.-=a": null});
  assert.deepEqual(a.system.notes, {b: 2});
});

test("updateX hooks receive only the difference by default", async () => {
  const a = await Actor.create({name: "A", type: "Mortal", system: {x: 1, y: 2}});
  const calls = spy("preUpdateActor", "updateActor");
  await a.update({system: {x: 1, y: 3}});
  const [pre, post] = calls;
  assert.deepEqual(pre[2], {system: {y: 3}, _id: a.id});
  assert.equal(pre[3].diff, true);
  assert.equal(pre[4], game.user.id);
  assert.equal(post[1], a);
  assert.deepEqual(post[2], {system: {y: 3}, _id: a.id});
  assert.equal(post[4], game.user.id);
});

test("an update that changes nothing fires no hooks and returns undefined", async () => {
  const a = await Actor.create({name: "A", type: "Mortal", system: {x: 1}});
  const calls = spy("preUpdateActor", "updateActor");
  const r = await a.update({"system.x": 1});
  assert.equal(r, undefined);
  assert.equal(calls.length, 0);
});

test("{diff: false} sends the whole change even when nothing differs", async () => {
  const a = await Actor.create({name: "A", type: "Mortal", system: {x: 1}});
  const calls = spy("updateActor");
  const r = await a.update({"system.x": 1}, {diff: false});
  assert.equal(r, a);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0][2], {system: {x: 1}, _id: a.id});
  assert.equal(calls[0][3].diff, false);
});

test("a preUpdateX hook returning false stops the update", async () => {
  const a = await Actor.create({name: "A", type: "Mortal", system: {x: 1}});
  Hooks.once("preUpdateActor", () => false);
  await a.update({"system.x": 5});
  assert.equal(a.system.x, 1);
});

test("a preUpdateX hook may change the update data", async () => {
  const a = await Actor.create({name: "A", type: "Mortal", system: {x: 1}});
  Hooks.once("preUpdateActor", (doc, changes) => { changes.system.x = 9; });
  await a.update({"system.x": 5});
  assert.equal(a.system.x, 9);
});

test("updateDocuments updates many by _id", async () => {
  const [a, b] = await Actor.createDocuments([{name: "A", type: "Mortal"}, {name: "B", type: "Mortal"}]);
  await Actor.updateDocuments([{_id: a.id, name: "A2"}, {_id: b.id, "system.z": 1}]);
  assert.equal(a.name, "A2");
  assert.equal(b.system.z, 1);
});

test("delete removes the document and fires preDeleteX(doc, options, userId) and deleteX", async () => {
  const a = await Actor.create({name: "A", type: "Mortal"});
  const calls = spy("preDeleteActor", "deleteActor");
  const r = await a.delete({why: "test"});
  assert.equal(r, a);
  assert.equal(game.actors.get(a.id), undefined);
  assert.equal(calls[0][0], "preDeleteActor");
  assert.equal(calls[0][2].why, "test");
  assert.equal(calls[0][3], game.user.id);
  assert.equal(calls[1][0], "deleteActor");
  assert.equal(calls[1][1], a);
});

test("a preDeleteX hook returning false keeps the document", async () => {
  const a = await Actor.create({name: "A", type: "Mortal"});
  Hooks.once("preDeleteActor", () => false);
  await a.delete();
  assert.equal(game.actors.get(a.id), a);
});

test("deleteDocuments deletes many by id", async () => {
  const [a, b] = await Actor.createDocuments([{name: "A", type: "Mortal"}, {name: "B", type: "Mortal"}]);
  await Actor.deleteDocuments([a.id, b.id]);
  assert.equal(game.actors.size, 0);
});

test("getFlag reads flags.scope.key, including dotted keys", async () => {
  const a = await Actor.create({name: "A", type: "Mortal", flags: {"wodx-chronicle": {kind: "x", deep: {v: 2}}}});
  assert.equal(a.getFlag("wodx-chronicle", "kind"), "x");
  assert.equal(a.getFlag("wodx-chronicle", "deep.v"), 2);
  assert.equal(a.getFlag("wodx-chronicle", "missing"), undefined);
});

test("setFlag writes through update and fires the update hooks", async () => {
  const a = await Actor.create({name: "A", type: "Mortal"});
  const calls = spy("updateActor");
  await a.setFlag("wodx-chronicle", "kind", "rules");
  assert.equal(a.getFlag("wodx-chronicle", "kind"), "rules");
  assert.deepEqual(calls[0][2], {flags: {"wodx-chronicle": {kind: "rules"}}, _id: a.id});
});

test("setFlag with an object merges into the stored object", async () => {
  const a = await Actor.create({name: "A", type: "Mortal", flags: {world: {o: {a: 1, b: 2}}}});
  await a.setFlag("world", "o", {b: 3});
  assert.deepEqual(a.getFlag("world", "o"), {a: 1, b: 3});
});

test("unsetFlag removes the key", async () => {
  const a = await Actor.create({name: "A", type: "Mortal", flags: {world: {k: 1, j: 2}}});
  await a.unsetFlag("world", "k");
  assert.deepEqual(a.flags.world, {j: 2});
});

test("flags of an unregistered scope are refused, as in Foundry", async () => {
  const a = await Actor.create({name: "A", type: "Mortal"});
  await assert.rejects(() => a.setFlag("no-such-module", "k", 1), /not a valid scope|Flag scope/);
});

test("embedded documents: create, read, update, delete on an Actor's items", async () => {
  const a = await Actor.create({name: "A", type: "Mortal"});
  const calls = spy("preCreateItem", "createItem", "updateItem", "deleteItem");
  const [sword] = await a.createEmbeddedDocuments("Item", [{name: "Sword", type: "Melee", system: {dmg: 2}}]);
  assert.equal(sword.parent, a);
  assert.equal(a.items.get(sword.id), sword);
  assert.equal(a.getEmbeddedDocument("Item", sword.id), sword);
  assert.equal(game.items.get(sword.id), undefined, "embedded items are not world items");
  assert.equal(calls[1][0], "createItem");
  await a.updateEmbeddedDocuments("Item", [{_id: sword.id, "system.dmg": 3}]);
  assert.equal(sword.system.dmg, 3);
  assert.equal(calls.at(-1)[0], "updateItem");
  await sword.update({name: "Blade"});
  assert.equal(a.items.get(sword.id).name, "Blade");
  await a.deleteEmbeddedDocuments("Item", [sword.id]);
  assert.equal(a.items.size, 0);
  assert.equal(calls.at(-1)[0], "deleteItem");
});

test("embedded documents given at create time become an embedded collection", async () => {
  const j = await JournalEntry.create({name: "J", pages: [{name: "P1", type: "text", text: {content: "x"}}]});
  assert.equal(j.pages.size, 1);
  assert.equal(j.pages.getName("P1").text.content, "x");
  assert.equal(j.pages.getName("P1").parent, j);
});

test("toObject returns plain data with embedded arrays and no live references", async () => {
  const a = await Actor.create({name: "A", type: "Mortal", system: {v: 1}, items: [{name: "I", type: "Gear"}]});
  const o = a.toObject();
  assert.equal(o._id, a.id);
  assert.equal(o.items.length, 1);
  assert.equal(o.items[0].name, "I");
  o.system.v = 5;
  assert.equal(a.system.v, 1);
});

test("uuids: world and embedded documents resolve with fromUuid and fromUuidSync", async () => {
  const a = await Actor.create({name: "A", type: "Mortal", items: [{name: "I", type: "Gear"}]});
  const item = a.items.contents[0];
  assert.equal(a.uuid, `Actor.${a.id}`);
  assert.equal(item.uuid, `Actor.${a.id}.Item.${item.id}`);
  assert.equal(fromUuidSync(a.uuid), a);
  assert.equal(fromUuidSync(item.uuid), item);
  assert.equal(await fromUuid(item.uuid), item);
  assert.equal(await fromUuid("Actor.nothere00000000"), null);
  assert.equal(fromUuidSync("Compendium.x.y.Actor.z"), null);
});

test("folders: a document's folder reads as the Folder document", async () => {
  const f = await Folder.create({name: "NPCs", type: "Actor"});
  const a = await Actor.create({name: "A", type: "Mortal", folder: f.id});
  assert.equal(a.folder, f);
  assert.equal(a.toObject().folder, f.id);
  assert.ok(f.contents.includes(a));
});

test("ownership: the GM owns everything", async () => {
  const a = await Actor.create({name: "A", type: "Mortal"});
  assert.equal(a.isOwner, true);
  assert.equal(a.testUserPermission(game.user, "OWNER"), true);
});

test("documents persist to the store and load back the same", async () => {
  const a = await Actor.create({name: "Kept", type: "Mortal", system: {v: 4}, items: [{name: "I", type: "Gear"}]});
  await a.setFlag("wodx-chronicle", "k", 1);
  await game.wodxStandIn.flush();
  await installStandIn({store, world: {id: "t", title: "T", flags: {wodx: {phase: 1}}}, modules: [{id: "wodx-chronicle"}]});
  const back = game.actors.get(a.id);
  assert.ok(back, "actor came back");
  assert.equal(back.system.v, 4);
  assert.equal(back.items.contents[0].name, "I");
  assert.equal(back.getFlag("wodx-chronicle", "k"), 1);
});
