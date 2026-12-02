/**
 * Parity phase 2 (the data underneath), run by Playwright's Electron driver:
 *  1. the app builds the system's packs as JSON when it starts and opens them as read-only compendiums: every pack the
 *     system declares is in game.packs, locked, with Foundry's uuids, and a document in one opens on its sheet;
 *  2. a shapeshift form from worldofdarkness.lunarshapeshifting dropped on a character sheet (a real drop event with
 *     {type: "Item", uuid}) lands on the character, through the system's own Item.fromDropData;
 *  3. the API pieces answer in the app: getDocumentClass, game.collections, game.system.documentTypes,
 *     game.settings.storage, Color, foundry.utils.saveDataToFile (to WODX_SAVE_DIR, no dialog) and core.language;
 *  4. Storyteller does not say it stays idle when Chronicle is on (a world with both modules on);
 *  5. no console errors and no page errors, apart from the 404s phase 4 allows.
 * Usage: node test/parity2.spec.mjs [runLabel]. Its folders go in ../../../parity2-test (WODX_PARITY2_DIR to change).
 * With WODX_PARITY2_SOURCE set to a world folder (and WODX_DATA_DIR to its Foundry data folder), a copy of that world
 * is played instead of the small made-up one; the source folder is only read.
 */
import assert from "node:assert/strict";
import {_electron as electron} from "playwright";
import {fileURLToPath} from "node:url";
import {dirname, join, resolve} from "node:path";
import {rmSync, mkdirSync, writeFileSync, readFileSync, cpSync, existsSync} from "node:fs";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = resolve(APP, "..", "..");
const ROOT = process.env.WODX_PARITY2_DIR || resolve(APP, "..", "..", "..", "parity2-test");
const WORLD = join(ROOT, "world"), SAVES = join(ROOT, "saves");
const SOURCE = process.env.WODX_PARITY2_SOURCE || null;
const label = process.argv[2] ?? "run";
const EXPECTED_404 = /\/worlds\/[^/]+\/wodx-sprites\/(manifest|request|status)\.json|^wodx:\/\/app\/wodx-assets\//;

const started = Date.now();
const errors = [], warnings = [];
process.on("exit", code => { if ( code && errors.length ) console.error(errors.join("\n")); });
const result = {label, root: ROOT, source: SOURCE ?? "made-up world"};

rmSync(ROOT, {recursive: true, force: true});
mkdirSync(SAVES, {recursive: true});
if ( SOURCE ) cpSync(SOURCE, WORLD, {recursive: true});
else {
  mkdirSync(WORLD, {recursive: true});
  // Chronicle and Storyteller on, as a played world has them
  writeFileSync(join(WORLD, "world.json"), JSON.stringify({id: "parity2-test", title: "Parity 2 test", flags: {wodx: {phase: 7}},
    activeModules: ["wodx-rules", "wodx-chronicle", "wodx-storyteller"]}));
  writeFileSync(join(WORLD, "actors.json"), JSON.stringify([{_id: "P2A0000000000001", name: "Ruth", type: "PC", system: {}, items: [], effects: []}]));
  writeFileSync(join(WORLD, "settings.json"), JSON.stringify({"worldofdarkness.worldVersion": "7.3.2", "worldofdarkness.readmessage01": true}));
}
const systemPacks = JSON.parse(readFileSync(join(REPO, "system", "worldofdarkness", "system.json"), "utf8")).packs.map(p => p.name);

const env = {...process.env, WODX_WORLD_DIR: WORLD, WODX_SAVE_DIR: SAVES};
if ( !SOURCE ) delete env.WODX_DATA_DIR;
const app = await electron.launch({args: [APP], env, timeout: 60000});
const page = await app.firstWindow();
await page.setViewportSize({width: 1400, height: 900}).catch(() => {});
let lastFailed = null;
page.on("response", r => { if ( r.status() >= 400 ) lastFailed = r.url(); });
page.on("console", msg => {
  const text = msg.text();
  if ( msg.type() === "warning" ) warnings.push(text.slice(0, 300));
  if ( msg.type() !== "error" ) return;
  const url = msg.location()?.url ?? lastFailed ?? "";
  if ( /Failed to load resource/.test(text) && EXPECTED_404.test(url) ) return;
  errors.push(`[console] ${text.slice(0, 400)} ${url}`);
});
page.on("pageerror", err => errors.push(`[pageerror] ${err.message}`));
await page.waitForFunction(() => window.wodxTrial && ("ready" in window.wodxTrial), null, {timeout: 180000});
const state = await page.evaluate(() => ({ready: window.wodxTrial.ready, error: window.wodxTrial.error ?? null}));
if ( !state.ready ) throw new Error(`The app did not start: ${state.error}`);
await page.evaluate(() => document.querySelectorAll("#notifications li").forEach(n => n.remove()));
assert.ok(existsSync(join(APP, "packs-built", "index.json")), "the packs were built at start");

/* 1. System packs */
const packs = await page.evaluate(async names => {
  const out = {missing: [], unlocked: [], counts: {}};
  for ( const n of names ) {
    const p = game.packs.get(`worldofdarkness.${n}`);
    if ( !p ) { out.missing.push(n); continue; }
    if ( !p.locked ) out.unlocked.push(n);
    out.counts[n] = p.size;
  }
  const lunar = game.packs.get("worldofdarkness.lunarshapeshifting");
  const doc = await lunar.getDocument("4wb0jZskSDXKmkWZ");
  await doc.sheet.render(true);
  await new Promise(r => setTimeout(r, 1500));
  out.sheet = {name: doc.name, uuid: doc.uuid, rendered: !!doc.sheet.rendered, cls: doc.sheet.constructor.name};
  out.total = Object.values(out.counts).reduce((a, b) => a + b, 0);
  await doc.sheet.close();
  return out;
}, systemPacks);
assert.deepEqual(packs.missing, [], "every system pack is there");
assert.deepEqual(packs.unlocked, [], "every system pack is read-only");
assert.equal(packs.counts.lunarshapeshifting, 6);
assert.equal(packs.sheet.uuid, "Compendium.worldofdarkness.lunarshapeshifting.Item.4wb0jZskSDXKmkWZ");
assert.ok(packs.sheet.rendered, "a system pack's document opens on its sheet");
result.packs = {count: Object.keys(packs.counts).length, documents: packs.total, sheet: packs.sheet};

/* 2. A shapeshift form dropped on a character sheet */
const drop = await page.evaluate(async () => {
  // A character on the system's own character sheet (a played world may have none: one is made in the copy)
  const a = game.actors.find(x => x.type === "PC") ?? await Actor.create({name: "Parity 2 drop test", type: "PC"});
  const before = a.items.size;
  await a.sheet.render(true);
  await new Promise(r => setTimeout(r, 2500));
  const el = a.sheet.element?.[0] ?? a.sheet.element;
  const target = el.querySelector("form, .window-content, .sheet-body") ?? el;
  const dt = new DataTransfer();
  dt.setData("text/plain", JSON.stringify({type: "Item", uuid: "Compendium.worldofdarkness.lunarshapeshifting.Item.4wb0jZskSDXKmkWZ"}));
  target.dispatchEvent(new DragEvent("dragover", {bubbles: true, cancelable: true, dataTransfer: dt}));
  target.dispatchEvent(new DragEvent("drop", {bubbles: true, cancelable: true, dataTransfer: dt}));
  await new Promise(r => setTimeout(r, 2500));
  const got = a.items.find(i => i.name === "Beastman");
  await a.sheet.close();
  return {actor: a.name, type: a.type, before, after: a.items.size, dropped: !!got, source: got?._source?._stats?.compendiumSource ?? null};
});
assert.ok(drop.dropped, `the form lands on ${drop.actor} (${drop.type})`);
result.drop = drop;

/* 3. API pieces */
const api = await page.evaluate(async () => {
  const saved = await foundry.utils.saveDataToFile(JSON.stringify({ok: true}), "application/json", "parity2.json");
  return {getDocumentClass: getDocumentClass("Actor") === CONFIG.Actor.documentClass, collections: game.collections.get("Actor") === game.actors,
    documentTypes: Object.keys(game.system.documentTypes.Actor).length, storage: game.settings.storage.get("world").contents.length > 0,
    color: Color.from("#7fb3ff").css, saved, language: game.settings.get("core", "language"),
    languages: Object.keys(game.settings.settings.get("core.language").choices), debouncedReload: typeof foundry.utils.debouncedReload};
});
assert.ok(api.getDocumentClass && api.collections && api.storage);
assert.equal(api.documentTypes, 14);
assert.equal(api.color, "#7fb3ff");
assert.equal(api.saved, "parity2.json");
assert.deepEqual(JSON.parse(readFileSync(join(SAVES, "parity2.json"), "utf8")), {ok: true}, "saveDataToFile wrote the file");
assert.ok(api.languages.includes("de") && api.languages.includes("en"));
result.api = api;

/* A played world: a scene draws and a character's sheet opens */
if ( SOURCE ) {
  const play = await page.evaluate(async () => {
    const s = game.scenes.find(x => x.name === "Market Street") ?? game.scenes.find(x => x !== canvas.scene) ?? canvas.scene;
    await canvas.draw(s);
    await new Promise(r => setTimeout(r, 2500));
    const a = game.actors.getName('"Sister" Marta') ?? game.actors.find(x => x.type === "Vampire");
    await a.sheet.render(true);
    await new Promise(r => setTimeout(r, 2500));
    const out = {scene: canvas.scene?.name, drawn: !!canvas.ready, actor: a.name, sheet: !!a.sheet.rendered};
    await a.sheet.close();
    return out;
  });
  assert.ok(play.drawn && play.scene, "a scene draws");
  assert.ok(play.sheet, "the character's sheet opens");
  result.play = play;
}

/* 4. Storyteller and Chronicle */
const idle = warnings.filter(w => /Storyteller needs WoDX Chronicle/.test(w));
const chronicleOn = await page.evaluate(() => !!game.modules.get("wodx-chronicle")?.active);
if ( chronicleOn ) assert.deepEqual(idle, [], "Storyteller does not say it stays idle with Chronicle on");
result.storytellerIdleLines = idle.length;

await page.evaluate(() => game.wodxStandIn.flush());
await app.close();
assert.deepEqual(errors, [], `no console or page errors:\n${errors.join("\n")}`);
result.seconds = Math.round((Date.now() - started) / 1000);
console.log(JSON.stringify(result, null, 1));
console.log("parity2: PASS");
