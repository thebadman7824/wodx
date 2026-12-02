/**
 * The Foundry world importer (tools/import-foundry.mjs), on a small export made here in Foundry's shape: embedded
 * documents put back in their parents in order (an actor's items and an item's effects, a scene's tokens and an
 * unlinked token's delta), settings parsed, the world time and active modules read, user passwords left out, the
 * world's files copied, a pack written, and the result opened by the stand-in with every record in place.
 */
import assert from "node:assert/strict";
import {test} from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {importWorld, rebuild} from "../../tools/import-foundry.mjs";
import {installStandIn, memoryStore} from "../index.mjs";

const rec = (key, value) => ({key, value: JSON.stringify(value)});

function makeExport(dir) {
  fs.mkdirSync(path.join(dir, "packs"), {recursive: true});
  fs.mkdirSync(path.join(dir, "files", "maps"), {recursive: true});
  fs.writeFileSync(path.join(dir, "files", "maps", "yard.webp"), "not really a picture");
  fs.writeFileSync(path.join(dir, "world.json"), JSON.stringify({id: "rothenstein-solo", title: "Rothenstein", flags: {wodx: {phase: 6}},
    packs: [{name: "npcs", label: "NPCs", type: "Actor"}]}));
  const w = (name, recs) => fs.writeFileSync(path.join(dir, name), JSON.stringify(recs));
  w("actors.json", [
    rec("!actors!A1", {_id: "A1", name: "Mikhal", type: "Vampire", img: "worlds/rothenstein-solo/maps/yard.webp", items: ["I2", "I1"], effects: []}),
    rec("!actors.items!A1.I1", {_id: "I1", name: "Dagger", type: "Weapon", effects: ["E1"]}),
    rec("!actors.items!A1.I2", {_id: "I2", name: "Cloak", type: "Item", effects: []}),
    rec("!actors.items.effects!A1.I1.E1", {_id: "E1", name: "Poisoned edge"}),
    rec("!actors.items!A1.I3", {_id: "I3", name: "Stray", type: "Item", effects: []}),
    rec("!actors.items!GONE.I9", {_id: "I9", name: "Orphan"})
  ]);
  w("scenes.json", [
    rec("!scenes!S1", {_id: "S1", name: "Yard", background: {src: "worlds/rothenstein-solo/maps/yard.webp"}, tokens: ["T1"], walls: [], lights: []}),
    rec("!scenes!S2", {_id: "S2", name: "Ferry", background: {src: "rothenstein-world/maps/ferry.webp"}, foreground: "worlds/old-world/thumb.webp", tokens: [], walls: [], lights: []}),
    rec("!scenes.tokens!S1.T1", {_id: "T1", name: "Guard", actorId: "A1", actorLink: false, delta: "D1", texture: {src: "icons/svg/mystery-man.svg"}}),
    rec("!scenes.tokens.delta!S1.T1.D1", {_id: "D1", name: "Guard", items: ["X1"]}),
    rec("!scenes.tokens.delta.items!S1.T1.D1.X1", {_id: "X1", name: "Halberd", type: "Weapon"})
  ]);
  w("settings.json", [
    rec("!settings!s1", {_id: "s1", key: "core.time", value: "12345"}),
    rec("!settings!s2", {_id: "s2", key: "core.moduleConfiguration", value: JSON.stringify({"wodx-chronicle": true, "wodx-gone": true, "wodx-npc": false})}),
    rec("!settings!s3", {_id: "s3", key: "wodx-chronicle.era", value: "\"dark-ages\""}),
    rec("!settings!s4", {_id: "s4", key: "core.uiScale", value: "1.2", user: "U1"}),
    rec("!settings!s5", {_id: "s5", key: "wodx-chronicle.era", value: "\"victorian\""}),
    rec("!settings!s6", {_id: "s6", key: "worldofdarkness.worldVersion", value: "\"7.3.2\""})
  ]);
  w("users.json", [rec("!users!U1", {_id: "U1", name: "Storyteller", role: 4, password: "secret", passwordSalt: "salt"})]);
  w("fog.json", [rec("!fog!F1", {_id: "F1"})]);
  w("packs/npcs.json", [rec("!actors!P1", {_id: "P1", name: "Watchman", type: "Mortal", items: []})]);
}

test("rebuild: children go into the parent's field in the parent's order; unlisted ones are kept after; orphans are reported", () => {
  const {top, orphans, unlisted} = rebuild([
    {key: "!actors!A", value: {_id: "A", items: ["b", "a"]}}, {key: "!actors.items!A.a", value: {_id: "a"}},
    {key: "!actors.items!A.b", value: {_id: "b"}}, {key: "!actors.items!A.c", value: {_id: "c"}}, {key: "!actors.items!Z.d", value: {_id: "d"}}]);
  assert.deepEqual(top[0].items.map(i => i._id), ["b", "a", "c"]);
  assert.deepEqual(orphans, ["!actors.items!Z.d"]);
  assert.deepEqual(unlisted, ["A.items.c"]);
});

test("importWorld: a Foundry export becomes an app world folder the stand-in opens with every record in place", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wodx-import-"));
  const src = path.join(tmp, "export"), out = path.join(tmp, "world");
  makeExport(src);
  const r = importWorld(src, out);
  assert.throws(() => importWorld(src, out), /not empty/, "it never writes into a folder that has things in it");
  const read = n => JSON.parse(fs.readFileSync(path.join(out, n), "utf8"));
  const actors = read("actors.json");
  assert.deepEqual(actors[0].items.map(i => i.name), ["Cloak", "Dagger", "Stray"]);
  assert.equal(actors[0].items[1].effects[0].name, "Poisoned edge");
  const token = read("scenes.json")[0].tokens[0];
  assert.equal(token.delta.items[0].name, "Halberd", "an unlinked token's delta and its items");
  assert.deepEqual(read("settings.json"), {"core.time": 12345, "core.moduleConfiguration": {"wodx-chronicle": true, "wodx-gone": true, "wodx-npc": false}, "wodx-chronicle.era": "dark-ages",
    "core.uiScale": 1.2, "worldofdarkness.worldVersion": "7.3.2", "worldofdarkness.readmessage01": true},
    "a world already on system 7 has its v6 welcome marked read; the Storyteller's own user setting comes with the world");
  assert.equal(r.settingsAdded.length, 1);
  assert.deepEqual(read("time.json"), {worldTime: 12345});
  assert.deepEqual(read("world.json").activeModules, ["wodx-chronicle"]);
  assert.deepEqual(r.modulesOnInFoundryNotInRepo, ["wodx-gone"]);
  assert.equal(read("users.json")[0].password, undefined, "no passwords");
  assert.ok(r.leftOut.some(l => /^fog/.test(l)));
  assert.deepEqual(r.userSettings, ["core.uiScale"], "the user setting of the Storyteller the app plays as (U1) is kept");
  assert.equal(r.orphanCount, 1);
  assert.equal(r.unlistedCount, 1);
  assert.ok(fs.existsSync(path.join(out, "maps", "yard.webp")), "the world's files are copied");
  assert.deepEqual(read("packs.json").map(p => [p.name, p.type]), [["npcs", "Actor"]]);
  assert.equal(r.media.unresolved["Foundry core icon (the app shows a plain placeholder)"].count, 1);
  assert.equal(r.media.unresolved["world file missing from the export's files folder"], undefined);
  assert.deepEqual(r.duplicateSettings, [{key: "wodx-chronicle.era", kept: "dark-ages", dropped: "victorian"}], "a setting with two records keeps the first and says so");
  assert.equal(r.media.unresolved["other folder of Foundry's data: rothenstein-world"].count, 1);
  assert.equal(r.media.unresolved["file of another world (old-world) not found"].count, 1);

  // The stand-in opens it
  const files = Object.fromEntries(fs.readdirSync(out).filter(f => /^[a-z0-9][a-z0-9_-]*\.json$/.test(f)).map(f => [f, read(f)]));
  await installStandIn({store: memoryStore(files), world: files["world.json"], modules: [], systemTemplate: {Actor: {types: ["Vampire", "Mortal"]}, Item: {types: ["Weapon", "Item"]}}});
  const a = game.actors.get("A1");
  assert.equal(a.items.size, 3);
  assert.equal(a.items.get("I1").effects.contents[0].name, "Poisoned edge");
  assert.equal(game.scenes.get("S1").tokens.get("T1").actor.items.contents[0].name, "Halberd", "the token's own actor has its delta's item");
  assert.equal(game.time.worldTime, 12345);
  assert.equal(game.packs.get("world.npcs").size, 1);
  fs.rmSync(tmp, {recursive: true, force: true});
});

test("importWorld --data: paths found in the Foundry data folder count as servable, the rest are named", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wodx-import-"));
  const src = path.join(tmp, "export"), out = path.join(tmp, "world"), data = path.join(tmp, "Data");
  makeExport(src);
  fs.mkdirSync(path.join(data, "rothenstein-world", "maps"), {recursive: true});
  fs.writeFileSync(path.join(data, "rothenstein-world", "maps", "ferry.webp"), "x");
  assert.throws(() => importWorld(src, out, {dataDir: path.join(tmp, "nowhere")}), /No data folder/);
  const r = importWorld(src, out, {dataDir: data});
  assert.equal(r.media.checkedAgainst, path.resolve(data));
  assert.equal(r.media.unresolved["other folder of Foundry's data: rothenstein-world"], undefined);
  assert.equal(r.media.unresolved["not in the data folder: rothenstein-world"], undefined, "the ferry map is in the data folder");
  assert.equal(r.media.unresolved["file of another world (old-world) not found"].count, 1);
  fs.rmSync(tmp, {recursive: true, force: true});
});
