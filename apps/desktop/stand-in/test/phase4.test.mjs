/**
 * Contract tests for the phase 4 parts of the stand-in: module load order, game.model, compendium packs (made, filled,
 * indexed, saved and read back, UUIDs), documents made again in the configured class before ready, the tool bar's
 * getSceneControlButtons, and chat messages always having rolls. Each test states the Foundry rule it checks.
 */
import assert from "node:assert/strict";
import {test, beforeEach} from "node:test";
import {installStandIn, memoryStore, gameModel} from "../index.mjs";
import {loadOrder} from "../modules.mjs";

const TEMPLATE = {Actor: {types: ["Vampire"], Vampire: {generation: 13}}, Item: {types: ["Trait"], Trait: {value: 0}}};
let store;
const start = async (s = memoryStore()) => {
  store = s;
  await installStandIn({store, world: {id: "t", title: "T", flags: {}}, modules: [{id: "wodx-library"}], systemTemplate: TEMPLATE});
  return globalThis.game.wodxStandIn;
};
beforeEach(async () => { (await start()).prepareDocuments(); });

test("load order: each module after the modules it requires; a missing one is named and left out", () => {
  const m = (id, ...req) => ({id, relationships: {requires: req.map(r => ({id: r}))}});
  const all = [m("npc", "combat", "actions"), m("actions", "chronicle"), m("combat", "chronicle"), m("chronicle"), m("lost", "gone")];
  const {order, missing} = loadOrder(all, ["npc", "lost"]);
  const ids = order.map(x => x.id);
  assert.deepEqual(ids, ["chronicle", "combat", "actions", "npc"]);
  assert.deepEqual(missing, ["gone (needed by lost)"]);
});

test("game.model lists the system's types with their defaults and each module's documentTypes as <module>.<type>", () => {
  const model = gameModel(TEMPLATE, [{id: "wodx-npc", documentTypes: {RegionBehavior: {reaction: {}}}}, {id: "off", active: false, documentTypes: {Actor: {x: {}}}}]);
  assert.deepEqual(model.Actor, {Vampire: {generation: 13}});
  assert.deepEqual(Object.keys(model.RegionBehavior), ["wodx-npc.reaction"]);
  assert.ok(foundry.data.regionBehaviors.RegionBehaviorType.prototype instanceof foundry.abstract.TypeDataModel);
});

test("createCompendium makes a world pack; documents go in with {pack} and carry Compendium UUIDs", async () => {
  const pack = await CompendiumCollection.createCompendium({type: "Item", label: "Gear", name: "gear"});
  assert.equal(pack.collection, "world.gear");
  assert.equal(game.packs.get("world.gear"), pack);
  assert.equal(pack.metadata.packageType, "world");
  const [sword] = await Item.createDocuments([{name: "Sword", type: "Trait", flags: {"wodx-library": {source: "V20"}}}], {pack: pack.collection});
  assert.equal(game.items.size, 0, "nothing goes into the world's items");
  assert.equal(sword.pack, "world.gear");
  assert.equal(sword.uuid, `Compendium.world.gear.Item.${sword.id}`);
  assert.equal(fromUuidSync(sword.uuid), sword);
  assert.equal(fromUuidSync(`Compendium.world.gear.${sword.id}`), sword, "the older UUID form reads too");
  const idx = await pack.getIndex({fields: ["flags.wodx-library"]});
  assert.deepEqual(idx.get(sword.id).flags, {"wodx-library": {source: "V20"}});
  assert.equal((await pack.getDocuments({type: "Trait"})).length, 1);
  await sword.update({name: "Long sword"});
  assert.equal(pack.get(sword.id).name, "Long sword");
  await assert.rejects(() => CompendiumCollection.createCompendium({type: "Item", label: "Gear", name: "gear"}), /already has/);
  await assert.rejects(() => Actor.createDocuments([{name: "x", type: "Vampire"}], {pack: "world.gear"}), /holds Item/);
  await pack.configure({locked: true});
  await assert.rejects(() => Item.createDocuments([{name: "y", type: "Trait"}], {pack: "world.gear"}), /locked/);
});

test("packs are saved in the world folder and read back with their documents", async () => {
  const pack = await CompendiumCollection.createCompendium({type: "JournalEntry", label: "Shelf", name: "shelf"});
  await JournalEntry.createDocuments([{name: "Entry", pages: [{name: "P1", type: "text", text: {content: "<p>x</p>"}}]}], {pack: pack.collection});
  await game.wodxStandIn.flush();
  const {files} = await store.load();
  assert.deepEqual(files["packs.json"].map(p => p.id), ["world.shelf"]);
  assert.equal(files["pack-shelf.json"][0].pages.length, 1);
  (await start(store)).prepareDocuments();
  const back = game.packs.get("world.shelf");
  assert.equal(back.size, 1);
  const entry = back.contents[0];
  assert.equal(entry.pages.contents[0].uuid, `Compendium.world.shelf.JournalEntry.${entry.id}.JournalEntryPage.${entry.pages.contents[0].id}`);
  assert.equal(fromUuidSync(entry.pages.contents[0].uuid), entry.pages.contents[0]);
});

test("documents read from the world are made again in the class a module set in init, before ready", async () => {
  await Actor.create({name: "V", type: "Vampire"});
  await game.wodxStandIn.flush();
  const si = await start(store);
  class WoDActor extends Actor {}
  CONFIG.Actor.documentClass = WoDActor;
  si.prepareDocuments();
  assert.ok(game.actors.contents[0] instanceof WoDActor);
  CONFIG.Actor.documentClass = Actor;
});

test("tool bar: getSceneControlButtons gets the tokens group; tools are listed by order, hidden ones left out", () => {
  Hooks.on("getSceneControlButtons", c => {
    c.tokens.tools.b = {name: "b", title: "B", order: 2, button: true, onChange: () => {}};
    c.tokens.tools.a = {name: "a", title: "A", order: 1, button: true, onChange: () => {}};
    c.tokens.tools.h = {name: "h", title: "H", order: 0, visible: false};
  });
  ui.controls.render({reset: true});
  const tools = Object.values(ui.controls.controls.tokens.tools).filter(t => t.visible !== false).sort((x, y) => x.order - y.order).map(t => t.name);
  // (the ruler is Foundry's own token tool, added with the map in parity phase 6)
  assert.deepEqual(tools, ["a", "b", "ruler"]);
  assert.equal(ui.controls.control.name, "tokens");
});

test("a chat message made with no rolls still has rolls (an empty list)", async () => {
  const m = await ChatMessage.create({content: "hi"});
  assert.deepEqual(m.rolls, []);
  assert.equal(m.isRoll, false);
});
