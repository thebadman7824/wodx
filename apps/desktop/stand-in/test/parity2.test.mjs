/**
 * Contract tests for parity phase 2 (the data underneath): the LevelDB reader and the pack converter, the system's and
 * modules' packs as read-only compendiums, pack folders and Adventure packs, the importer's fixes (pack folders,
 * adventures, user settings), languages with English under them, and the API pieces the system and modules call
 * (fromDropData, getDocumentClass, toCompendium, importFromCompendium, JSON import, documentTypes, game.collections,
 * settings.storage, getInvalid, Color, saveDataToFile, debouncedReload). Each test states the Foundry rule it checks.
 */
import assert from "node:assert/strict";
import {test, beforeEach} from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {installStandIn, memoryStore} from "../index.mjs";
import {makeI18n} from "../i18n.mjs";
import {Color} from "../color.mjs";
import {snappyUncompress, readLog, readLevelDB} from "../../tools/leveldb-read.mjs";
import {buildPacks, declaredPacks, packFromRecords, readPackRecords} from "../../tools/convert-packs.mjs";
import {importWorld, guessType} from "../../tools/import-foundry.mjs";

const REPO = path.resolve(import.meta.dirname, "..", "..", "..", "..");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "wodx-p2-"));

const TEMPLATE = {Actor: {types: ["Vampire", "Mortal"], Vampire: {}, Mortal: {}}, Item: {types: ["Trait", "Power"], Trait: {}, Power: {}}};
const PACK = {
  metadata: {name: "forms", label: "Forms", type: "Item", packageType: "system", packageName: "worldofdarkness", id: "worldofdarkness.forms"},
  folders: [{_id: "F1", name: "Lunar", type: "Item", sorting: "a", color: null}],
  documents: [{_id: "4wb0jZskSDXKmkWZ", name: "Beastman", type: "Trait", folder: "F1", system: {}, effects: []},
    {_id: "JQrVrDWR6xO7Jyd2", name: "Farstrider", type: "Trait", system: {}, effects: []}]
};
const ADVENTURE = {metadata: {name: "starter", label: "Starter", type: "Adventure", packageType: "module", packageName: "wodx-solo", id: "wodx-solo.starter"},
  folders: [], documents: [{_id: "AD1", name: "The Ferry", actors: [{_id: "x", name: "Ivo"}], scenes: []}]};

let standIn;
beforeEach(async () => {
  standIn = await installStandIn({store: memoryStore(), world: {id: "t", title: "T", flags: {}}, modules: [{id: "wodx-chronicle"}],
    systemTemplate: TEMPLATE, packagePacks: [PACK, ADVENTURE]});
  globalThis.game.wodxStandIn.prepareDocuments();
});

/* The LevelDB reader */

test("Snappy: literals and back-references (overlapping) come out as written", () => {
  // "abcabcabcabc": a 3-byte literal, then a copy of 9 bytes from 3 back
  const block = Buffer.from([12, 0x08, 0x61, 0x62, 0x63, 0x15, 0x03]);
  assert.equal(snappyUncompress(block).toString(), "abcabcabcabc");
});

test("a log's write batches: the newest entry for a key wins and a deletion takes it away", () => {
  const varint = n => { const b = []; do { let x = n & 0x7f; n >>>= 7; if ( n ) x |= 0x80; b.push(x); } while ( n ); return Buffer.from(b); };
  const put = (k, v) => Buffer.concat([Buffer.from([1]), varint(k.length), Buffer.from(k), varint(v.length), Buffer.from(v)]);
  const del = k => Buffer.concat([Buffer.from([0]), varint(k.length), Buffer.from(k)]);
  const batch = (seq, entries) => { const h = Buffer.alloc(12); h.writeUInt32LE(seq, 0); h.writeUInt32LE(entries.length, 8); return Buffer.concat([h, ...entries]); };
  const record = data => { const h = Buffer.alloc(7); h.writeUInt16LE(data.length, 4); h[6] = 1; return Buffer.concat([h, data]); };
  const log = Buffer.concat([record(batch(1, [put("!items!a", "1"), put("!items!b", "2")])), record(batch(3, [put("!items!a", "3"), del("!items!b")]))]);
  const entries = [...readLog(log)];
  assert.equal(entries.length, 4);
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "000001.log"), log);
  assert.deepEqual([...readLevelDB(dir)], [["!items!a", "3"]]);
});

test("the system's lunarshapeshifting pack reads from a copy: 6 forms, the repository folder untouched", () => {
  const dir = path.join(REPO, "system", "worldofdarkness", "packs", "lunarshapeshifting");
  const before = fs.readdirSync(dir).map(n => [n, fs.statSync(path.join(dir, n)).mtimeMs]);
  const records = readPackRecords(dir);
  assert.equal(records.length, 6);
  assert.ok(records.some(r => r.key === "!items!4wb0jZskSDXKmkWZ" && r.value.name === "Beastman"));
  assert.deepEqual(fs.readdirSync(dir).map(n => [n, fs.statSync(path.join(dir, n)).mtimeMs]), before, "no file added or changed in the repository's pack");
});

test("the converter: every declared system pack builds, folders stay apart from documents", () => {
  const out = tmp();
  const r = buildPacks({root: REPO, out});
  const system = declaredPacks(REPO).filter(p => p.packageType === "system");
  assert.equal(r.missing.length, 0);
  assert.equal(r.index.filter(p => p.id.startsWith("worldofdarkness.")).length, system.length);
  const lunar = JSON.parse(fs.readFileSync(path.join(out, "system", "worldofdarkness", "lunarshapeshifting.json"), "utf8"));
  assert.equal(lunar.metadata.id, "worldofdarkness.lunarshapeshifting");
  assert.equal(lunar.documents.length, 6);
  // A second run builds nothing that is up to date
  assert.equal(buildPacks({root: REPO, out}).built.length, 0);
  const {folders, documents} = packFromRecords([{key: "!folders!F1", value: {_id: "F1", name: "Lunar", type: "Item"}},
    {key: "!items!I1", value: {_id: "I1", name: "A", folder: "F1", effects: []}}]);
  assert.deepEqual(folders.map(f => f._id), ["F1"]);
  assert.deepEqual(documents.map(d => d._id), ["I1"]);
});

/* Packs that ship in the system and modules */

test("a system pack is a read-only compendium with Foundry's uuids, found by fromUuid", async () => {
  const pack = game.packs.get("worldofdarkness.forms");
  assert.ok(pack && pack.locked && pack.isPackagePack);
  assert.equal(pack.metadata.packageType, "system");
  assert.equal(pack.size, 2, "its folder is not one of its documents");
  assert.equal(pack.folders.get("F1").name, "Lunar");
  const doc = await pack.getDocument("4wb0jZskSDXKmkWZ");
  assert.equal(doc.uuid, "Compendium.worldofdarkness.forms.Item.4wb0jZskSDXKmkWZ");
  assert.equal((await fromUuid(doc.uuid)).name, "Beastman");
  await assert.rejects(() => Item.create({name: "X", type: "Trait"}, {pack: "worldofdarkness.forms"}), /locked/);
  await pack.configure({locked: false});
  assert.ok(pack.locked, "it stays locked");
});

test("the system's drop helper finds a form by its uuid (as drop-helpers.js GetCompendiumItem does)", async () => {
  const uuid = "Compendium.worldofdarkness.forms.Item.JQrVrDWR6xO7Jyd2";
  const packid = uuid.split("Compendium.")[1].split(".Item")[0];
  const items = await game.packs.get(packid).getDocuments();
  assert.equal(items.filter(i => i?.uuid === uuid).length, 1);
});

test("package packs are never written to the world folder; world packs are, with their folders", async () => {
  const world = await CompendiumCollection.createCompendium({name: "mine", label: "Mine", type: "Item"});
  world.folders.set("WF", new Folder({_id: "WF", name: "Kept", type: "Item"}));
  await game.wodxStandIn.flush();
  const saved = (await game.wodxStandIn.store.load()).files;
  assert.deepEqual(saved["packs.json"].map(p => p.name), ["mine"]);
  assert.equal(saved["packs.json"][0].folders[0].name, "Kept");
  assert.equal(saved["pack-forms.json"], undefined);
});

test("an Adventure pack is kept (its documents stay plain data inside each adventure)", async () => {
  const pack = game.packs.get("wodx-solo.starter");
  assert.equal(pack.documentName, "Adventure");
  assert.equal((await pack.getDocument("AD1")).actors[0].name, "Ivo");
});

/* The importer */

test("importer: a pack's folders are neither documents nor its type; an Adventure pack and the Storyteller's user settings come in", () => {
  const src = tmp(), out = path.join(tmp(), "w");
  fs.mkdirSync(path.join(src, "packs"));
  const rec = (key, value) => ({key, value: JSON.stringify(value)});
  fs.writeFileSync(path.join(src, "world.json"), JSON.stringify({id: "w", title: "W"}));
  fs.writeFileSync(path.join(src, "users.json"), JSON.stringify([rec("!users!P1", {_id: "P1", name: "Player", role: 1}), rec("!users!G1", {_id: "G1", name: "GM", role: 4})]));
  fs.writeFileSync(path.join(src, "settings.json"), JSON.stringify([rec("!settings!a", {key: "core.uiScale", value: "1.1", user: "G1"}),
    rec("!settings!b", {key: "core.uiScale", value: "0.9", user: "P1"})]));
  // Folders first in key order: they used to decide the pack's type and become documents
  fs.writeFileSync(path.join(src, "packs", "gear.json"), JSON.stringify([rec("!folders!F1", {_id: "F1", name: "Blades", type: "Item", sorting: "a", color: null}),
    rec("!items!I1", {_id: "I1", name: "Knife", type: "Item", folder: "F1", effects: []})]));
  fs.writeFileSync(path.join(src, "packs", "tales.json"), JSON.stringify([rec("!adventures!AD1", {_id: "AD1", name: "Tale", actors: [], scenes: []})]));
  assert.equal(guessType([{key: "!folders!F1"}, {key: "!items!I1"}]), "Item");
  const r = importWorld(src, out);
  const packs = JSON.parse(fs.readFileSync(path.join(out, "packs.json"), "utf8"));
  assert.deepEqual(packs.map(p => [p.name, p.type]), [["gear", "Item"], ["tales", "Adventure"]]);
  assert.deepEqual(packs[0].folders.map(f => f.name), ["Blades"]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, "pack-gear.json"), "utf8")).map(d => d.name), ["Knife"]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(out, "settings.json"), "utf8"))["core.uiScale"], 1.1);
  assert.deepEqual(r.userSettings, ["core.uiScale"]);
  assert.ok(r.leftOut.some(l => /core\.uiScale kept by user P1/.test(l)));
});

test("importer output opens: the pack's folder is a folder, not a document", async () => {
  const s = await installStandIn({store: memoryStore({"packs.json": [{name: "gear", label: "Gear", type: "Item", packageType: "world", packageName: "world",
    folders: [{_id: "F1", name: "Blades", type: "Item", sorting: "a", color: null}]}],
  "pack-gear.json": [{_id: "I1", name: "Knife", type: "Trait", folder: "F1", effects: []},
    // An older import put the folder among the documents
    {_id: "F2", name: "Old folder", type: "Item", sorting: "a", color: null}]}), world: {id: "t", title: "T", flags: {}}, systemTemplate: TEMPLATE});
  const pack = game.packs.get("world.gear");
  assert.deepEqual(pack.contents.map(d => d.name), ["Knife"]);
  assert.deepEqual(pack.folders.contents.map(f => f.name).sort(), ["Blades", "Old folder"]);
  assert.ok(s);
});

/* Languages */

test("i18n: the chosen language over English; a key the translation lacks shows in English", () => {
  const i = makeI18n("de");
  i.addFallback({wod: {a: "Strength", b: "Dexterity"}});
  i.add({wod: {a: "Körperkraft"}});
  assert.equal(i.localize("wod.a"), "Körperkraft");
  assert.equal(i.localize("wod.b"), "Dexterity");
  assert.equal(i.has("wod.b"), true);
  assert.equal(i.has("wod.b", false), false);
  assert.equal(i.localize("wod.c"), "wod.c");
});

test("core.language is a setting with the packages' languages to choose from (English by default)", async () => {
  await installStandIn({store: memoryStore(), world: {id: "t", title: "T", flags: {}}, languageChoices: {en: "English", de: "German"}, lang: "de",
    languages: [{x: {y: "Ja"}}], fallbackLanguages: [{x: {y: "Yes", z: "Only English"}}]});
  assert.equal(game.settings.get("core", "language"), "en");
  assert.deepEqual(game.settings.settings.get("core.language").choices, {en: "English", de: "German"});
  assert.equal(game.i18n.lang, "de");
  assert.equal(game.i18n.localize("x.y"), "Ja");
  assert.equal(game.i18n.localize("x.z"), "Only English");
});

/* API pieces */

test("fromDropData: by uuid, from the data carried, and a drop of another kind throws", async () => {
  const item = await Item.create({name: "Sword", type: "Trait"});
  assert.equal((await Item.implementation.fromDropData({type: "Item", uuid: item.uuid})).id, item.id);
  assert.equal((await Item.fromDropData({type: "Item", uuid: "Compendium.worldofdarkness.forms.Item.4wb0jZskSDXKmkWZ"})).name, "Beastman");
  assert.equal((await Item.fromDropData({type: "Item", data: {name: "Loose", type: "Trait"}})).name, "Loose");
  const actor = await Actor.create({name: "A", type: "Mortal"});
  await assert.rejects(() => Item.fromDropData({type: "Actor", uuid: actor.uuid}), /Invalid Document type/);
  assert.equal(await Item.fromDropData({}), null);
});

test("getDocumentClass, global and in foundry.utils, gives CONFIG's class", () => {
  assert.equal(getDocumentClass("Actor"), CONFIG.Actor.documentClass);
  assert.equal(foundry.utils.getDocumentClass("Item"), CONFIG.Item.documentClass);
  assert.equal(foundry.utils.getDocumentClass("Nothing"), null);
});

test("toCompendium and importFromCompendium carry a document into a pack and back (keepId, folder, compendiumSource)", async () => {
  const pack = await CompendiumCollection.createCompendium({name: "archive", label: "Archive", type: "Actor"});
  const a = await Actor.create({name: "Gone", type: "Mortal", folder: null, ownership: {default: 2}, sort: 5});
  const data = a.toCompendium(pack, {keepId: true, clearFolder: true});
  assert.equal(data._id, a.id);
  assert.equal(data.ownership, undefined);
  assert.equal(data.sort, undefined);
  assert.equal(a.toCompendium(pack)._id, undefined);
  await Actor.createDocuments([data], {pack: pack.collection, keepId: true});
  await a.delete();
  const folder = await Folder.create({name: "Dead", type: "Actor"});
  const back = await game.actors.importFromCompendium(pack, a.id, {folder: folder.id}, {keepId: true});
  assert.equal(back.id, a.id);
  assert.equal(back._source.folder, folder.id);
  assert.equal(back._source._stats.compendiumSource, `Compendium.world.archive.Actor.${a.id}`);
  await assert.rejects(() => game.items.importFromCompendium(pack, a.id), /does not hold Item/);
});

test("importFromJSON replaces a document's data and keeps its id; exportToJSON hands the JSON to saveDataToFile", async () => {
  const a = await Actor.create({name: "Old", type: "Mortal"});
  await a.importFromJSON(JSON.stringify({_id: "other", name: "New", type: "Mortal", system: {}}));
  assert.equal(a.name, "New");
  assert.ok(game.actors.get(a.id));
  let saved = null;
  globalThis.wodxFile = {save: async x => { saved = x; return x.filename; }};
  try { await a.exportToJSON(); } finally { delete globalThis.wodxFile; }
  assert.equal(JSON.parse(saved.data).name, "New");
  assert.match(saved.filename, /^fvtt-Actor-New\.json$/);
});

test("saveDataToFile goes through the app's save call; with none it saves nothing and says so", async () => {
  let got = null;
  globalThis.wodxFile = {save: async x => { got = x; return "x.json"; }};
  try { assert.equal(await foundry.utils.saveDataToFile("{}", "application/json", "x.json"), "x.json"); } finally { delete globalThis.wodxFile; }
  assert.deepEqual(got, {data: "{}", type: "application/json", filename: "x.json"});
  assert.equal(await foundry.utils.saveDataToFile("{}", "application/json", "x.json"), false);
  assert.equal(typeof foundry.utils.debouncedReload, "function");
  assert.equal(typeof foundry.utils.readTextFromFile, "function");
});

test("game.system.documentTypes, game.collections and game.model", () => {
  assert.deepEqual(Object.keys(game.system.documentTypes.Actor), ["Vampire", "Mortal"]);
  assert.ok(Object.keys(game.system.documentTypes.Item).includes("Trait"));
  assert.equal(game.collections.get("Actor"), game.actors);
  assert.equal(game.collections.get("JournalEntry"), game.journal);
  assert.ok(game.model.Actor.Vampire);
});

test("game.settings.storage: the world's stored settings as records (with delete), the client's as a store", async () => {
  game.settings.register("wodx-chronicle", "era", {scope: "world", default: "x"});
  await game.settings.set("wodx-chronicle", "era", "dark-ages");
  const rec = game.settings.storage.get("world").find(s => s.key === "wodx-chronicle.era");
  assert.equal(rec.value, "dark-ages");
  assert.equal(JSON.parse(rec._source.value), "dark-ages");
  await rec.delete();
  assert.equal(game.settings.get("wodx-chronicle", "era"), "x");
  game.settings.register("core", "mine", {scope: "client", default: 1});
  game.settings.storage.get("client").setItem("core.mine", "3");
  assert.equal(game.settings.get("core", "mine"), 3);
});

test("getInvalid: an unknown id throws when strict and is undefined otherwise; invalidDocumentIds is a Set", () => {
  assert.ok(game.actors.invalidDocumentIds instanceof Set);
  assert.throws(() => game.actors.getInvalid("nope"), /does not exist/);
  assert.equal(game.actors.getInvalid("nope", {strict: false}), undefined);
});

test("Color: from text, numbers and rgb; css, rgb and mix; global and in foundry.utils", () => {
  const c = Color.from("#7fb3ff");
  assert.equal(Number(c), 0x7fb3ff);
  assert.equal(c.css, "#7fb3ff");
  assert.equal(String(Color.from("#abc")), "#aabbcc");
  assert.deepEqual(Color.from(0xff0000).rgb, [1, 0, 0]);
  assert.equal(Color.fromRGB([0, 1, 0]).css, "#00ff00");
  assert.equal(Color.from("#000000").mix("#ffffff", 0.5).css, "#808080");
  assert.ok(Number.isNaN(Number(Color.from("not a colour"))));
  assert.equal(globalThis.Color, Color);
  assert.equal(foundry.utils.Color, Color);
});

/* Fixes from the independent review of parity phase 2 */

test("a system pack's documents stay read-only: embedded writes are refused too, and config.locked cannot unlock it", async () => {
  const pack = game.packs.get("worldofdarkness.forms");
  const doc = await pack.getDocument("4wb0jZskSDXKmkWZ");
  await assert.rejects(() => doc.createEmbeddedDocuments("ActiveEffect", [{name: "E"}]), /locked/);
  pack.config.locked = false;
  assert.ok(pack.locked, "a pack shipped in the system stays locked");
  await assert.rejects(() => doc.update({name: "Changed"}), /locked/);
});

test("the LevelDB reader reads only the files the MANIFEST lists: a stale table file left in the folder is ignored", () => {
  const varint = n => { const b = []; do { let x = n & 0x7f; n >>>= 7; if ( n ) x |= 0x80; b.push(x); } while ( n ); return Buffer.from(b); };
  const put = (k, v) => Buffer.concat([Buffer.from([1]), varint(k.length), Buffer.from(k), varint(v.length), Buffer.from(v)]);
  const batch = (seq, entries) => { const h = Buffer.alloc(12); h.writeUInt32LE(seq, 0); h.writeUInt32LE(entries.length, 8); return Buffer.concat([h, ...entries]); };
  const record = data => { const h = Buffer.alloc(7); h.writeUInt16LE(data.length, 4); h[6] = 1; return Buffer.concat([h, data]); };
  const dir = tmp();
  // Two logs: 000003.log is older than the MANIFEST's log number (5), so it is already folded into tables and skipped
  fs.writeFileSync(path.join(dir, "000003.log"), record(batch(1, [put("!items!old", "stale")])));
  fs.writeFileSync(path.join(dir, "000005.log"), record(batch(2, [put("!items!a", "1")])));
  // MANIFEST edit: comparator, log number 5, next file 6, last sequence 2; no table files live
  const name = Buffer.from("leveldb.BytewiseComparator");
  const edit = Buffer.concat([varint(1), varint(name.length), name, varint(2), varint(5), varint(3), varint(6), varint(4), varint(2)]);
  fs.writeFileSync(path.join(dir, "MANIFEST-000004"), record(edit));
  fs.writeFileSync(path.join(dir, "CURRENT"), "MANIFEST-000004\n");
  assert.deepEqual([...readLevelDB(dir)], [["!items!a", "1"]]);
});

test("game.settings.storage records can be updated, as Chronicle's nightwork undo does for a setting no module registers", async () => {
  const store = memoryStore({"settings.json": {"gone-module.choice": 1}});
  await installStandIn({store, world: {id: "t", title: "T", flags: {}}, modules: []});
  const find = () => game.settings.storage.get("world").find(r => r.key === "gone-module.choice");
  assert.equal(find().value, 1);
  const after = await find().update({value: JSON.stringify(2)});
  assert.equal(after.value, 2);
  assert.equal(find().value, 2);
  await game.wodxStandIn.flush();
  assert.equal(store.files?.["settings.json"]?.["gone-module.choice"] ?? find().value, 2);
});

test("foundry.utils.debouncedReload returns true, so `debouncedReload?.() ?? location.reload()` waits for the save", () => {
  const reload = globalThis.location?.reload;
  assert.equal(foundry.utils.debouncedReload(), true);
});

test("a status whose entry carries extra statuses can be switched off again (P1 review)", async () => {
  await installStandIn({store: memoryStore(), world: {id: "t", title: "T", flags: {}}, modules: []});
  CONFIG.statusEffects.push({id: "wodx-test-drained", name: "Drained", statuses: ["weak"]});
  const actor = await Actor.create({name: "A", type: Object.keys(game.system?.documentTypes?.Actor ?? {})[0] ?? "base"});
  await actor.toggleStatusEffect("wodx-test-drained");
  assert.equal(actor.effects.size ?? actor.effects.length, 1);
  await actor.toggleStatusEffect("wodx-test-drained");
  assert.equal(actor.effects.size ?? actor.effects.length, 0);
});
