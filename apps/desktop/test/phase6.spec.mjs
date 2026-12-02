/**
 * Phase 6 (a world brought over from Foundry), run by Playwright's Electron driver:
 *  1. a made-up Foundry export with 60 scenes, a map picture kept in a Foundry data folder and a portrait in another
 *     world's folder there is imported with --data: every picture counts as servable;
 *  2. the app opens the imported world with WODX_DATA_DIR set: the active scene is drawn with its map picture, kept on
 *     the scene's level as Foundry 14 keeps it and served from the data folder; the portrait is served too; the
 *     system's v6 welcome pages stay shut, the world being on system 7 already;
 *  3. the data folder never stands in for the app's own code: a module path is served from the repository, and a path
 *     that climbs out of the data folder is refused;
 *  4. the scene bar keeps the 60 scenes on one row that scrolls sideways, so the map stays in view; it folds away to
 *     the scene on screen, and stays folded after a restart;
 *  5. no console errors and no page errors, apart from the 404s phase 4 allows.
 * Usage: node test/phase6.spec.mjs [runLabel]. Its folders go in ../../../phase6-test (WODX_PHASE6_DIR to change).
 */
import assert from "node:assert/strict";
import {_electron as electron} from "playwright";
import {fileURLToPath} from "node:url";
import {dirname, join, resolve} from "node:path";
import {rmSync, mkdirSync, writeFileSync} from "node:fs";
import {deflateSync} from "node:zlib";
import {importWorld} from "../tools/import-foundry.mjs";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = process.env.WODX_PHASE6_DIR || resolve(APP, "..", "..", "..", "phase6-test");
const EXPORT = join(ROOT, "export"), DATA = join(ROOT, "Data"), WORLD = join(ROOT, "world");
const label = process.argv[2] ?? "run";
const EXPECTED_404 = /\/worlds\/[^/]+\/wodx-sprites\/(manifest|request|status)\.json|^wodx:\/\/app\/wodx-assets\//;

/** A PNG of w x h in two browns. */
function testPicture(w, h) {
  const crc = buf => { let c, crc = 0xffffffff; for ( const b of buf ) { c = (crc ^ b) & 0xff; for ( let k = 0; k < 8; k++ ) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for ( let y = 0; y < h; y++ ) for ( let x = 0; x < w; x++ ) {
    const light = ((Math.floor(x / 100) + Math.floor(y / 100)) % 2) === 0;
    const o = y * (w * 3 + 1) + 1 + x * 3;
    raw[o] = light ? 96 : 70; raw[o + 1] = light ? 80 : 56; raw[o + 2] = light ? 64 : 44;
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

async function launch(errors, tag) {
  const app = await electron.launch({args: [APP], env: {...process.env, WODX_WORLD_DIR: WORLD, WODX_DATA_DIR: DATA}, timeout: 60000});
  const page = await app.firstWindow();
  await page.setViewportSize({width: 1400, height: 900}).catch(() => {});
  let lastFailed = null;
  page.on("response", r => { if ( r.status() >= 400 ) lastFailed = r.url(); });
  page.on("requestfailed", r => { lastFailed = r.url(); });
  page.on("console", msg => {
    if ( msg.type() !== "error" ) return;
    const text = msg.text();
    const url = msg.location()?.url ?? lastFailed ?? "";
    if ( /Failed to load resource/.test(text) && (EXPECTED_404.test(url) || /\/refused-on-purpose|\/outside\.txt$/.test(url)) ) return;
    errors.push(`[${tag} console] ${text.slice(0, 400)} ${url}`);
  });
  page.on("pageerror", err => errors.push(`[${tag} pageerror] ${err.message}`));
  await page.waitForFunction(() => window.wodxTrial && ("ready" in window.wodxTrial), null, {timeout: 120000});
  const state = await page.evaluate(() => ({ready: window.wodxTrial.ready, error: window.wodxTrial.error ?? null}));
  if ( !state.ready ) throw new Error(`The app did not start: ${state.error}`);
  return {app, page};
}

const started = Date.now();
const errors = [];
process.on("exit", code => { if ( code && errors.length ) console.error(errors.join("\n")); });
const result = {label, root: ROOT};

/* 1. A made-up export and its data folder */
rmSync(ROOT, {recursive: true, force: true});
mkdirSync(join(EXPORT, "files"), {recursive: true});
mkdirSync(join(DATA, "rothenstein-world", "maps"), {recursive: true});
mkdirSync(join(DATA, "worlds", "old-world"), {recursive: true});
mkdirSync(join(DATA, "modules", "wodx-chronicle"), {recursive: true});
writeFileSync(join(DATA, "rothenstein-world", "maps", "ferry.png"), testPicture(1500, 1000));
writeFileSync(join(DATA, "worlds", "old-world", "portrait.png"), testPicture(100, 100));
// A stale copy of a module in the data folder: the app must serve its own from the repository
writeFileSync(join(DATA, "modules", "wodx-chronicle", "module.json"), JSON.stringify({id: "stale-copy"}));
writeFileSync(join(ROOT, "outside.txt"), "outside the data folder");
const rec = (key, value) => ({key, value});
writeFileSync(join(EXPORT, "world.json"), JSON.stringify({id: "phase6-test", title: "Phase 6 test", flags: {wodx: {phase: 6}}}));
const scenes = [];
for ( let i = 0; i < 60; i++ ) {
  const id = `S${String(i).padStart(15, "0")}`;
  const first = i === 0;
  scenes.push(rec(`!scenes!${id}`, {_id: id, name: first ? "Toll-post and the ferry" : `A long scene name number ${i}`, active: first, navigation: true, navOrder: i,
    width: 1500, height: 1000, padding: 0, background: {src: null}, grid: {size: 100, type: 1},
    // As Foundry 14 keeps it: the map picture on the scene's level, not on the scene
    levels: first ? ["defaultLevel0000"] : [],
    tokens: [], walls: [], lights: [], notes: [], sounds: [], regions: [], drawings: [], templates: [], tiles: []}));
}
scenes.push(rec("!scenes.levels!S000000000000000.defaultLevel0000", {_id: "defaultLevel0000", name: "Ground", elevation: {bottom: 0, top: 20}, background: {src: "rothenstein-world/maps/ferry.png"}}));
writeFileSync(join(EXPORT, "scenes.json"), JSON.stringify(scenes));
writeFileSync(join(EXPORT, "actors.json"), JSON.stringify([rec("!actors!A000000000000001", {_id: "A000000000000001", name: "Ivo the ferryman", type: "Mortal", img: "worlds/old-world/portrait.png", items: [], effects: []})]));
writeFileSync(join(EXPORT, "settings.json"), JSON.stringify([rec("!settings!s1", {_id: "s1", key: "core.time", value: "115765200"}),
  rec("!settings!s2", {_id: "s2", key: "worldofdarkness.worldVersion", value: "\"7.3.2\""})]));
const report = importWorld(EXPORT, WORLD, {dataDir: DATA});
assert.deepEqual(report.media.unresolved, {}, "every picture the world names is in its folder or the data folder");
assert.deepEqual(report.settingsAdded, ["worldofdarkness.readmessage01 = true (the world is on system 7.3.2)"]);
result.import = {collections: report.collections, media: report.media};

/* 2. The app opens it */
let {app, page} = await launch(errors, "first");
await page.waitForFunction(() => canvas.ready && canvas.scene?.name === "Toll-post and the ferry", null, {timeout: 30000});
await page.waitForFunction(() => canvas.primary?.background?.texture?.baseTexture?.width === 1500 || canvas.scene?.background?.src && [...canvas.primary.children].some(c => c.texture?.baseTexture?.width === 1500), null, {timeout: 30000})
  .catch(() => null);
const drawn = await page.evaluate(async () => {
  const welcome = [...document.querySelectorAll("body *")].some(e => e.children.length === 0 && /Welcome to WoD20 v6/.test(e.textContent));
  const sizes = [];
  const walk = o => { if ( o.texture?.baseTexture?.valid ) sizes.push(o.texture.baseTexture.width); for ( const c of o.children ?? [] ) walk(c); };
  walk(canvas.stage);
  const ok = async u => (await fetch(u)).status;
  return {welcome, scenes: game.scenes.size, worldTime: game.time.worldTime, mapSizes: sizes,
    map: await ok("/rothenstein-world/maps/ferry.png"), portrait: await ok("/worlds/old-world/portrait.png")};
});
assert.equal(drawn.scenes, 60);
assert.equal(drawn.welcome, false, "the system's v6 welcome pages do not open for a world already past v6");
assert.equal(drawn.worldTime, 115765200);
assert.equal(drawn.map, 200, "the map picture is served from the data folder");
assert.equal(drawn.portrait, 200, "another world's file is served from the data folder");
assert.ok(drawn.mapSizes.includes(1500), `the map picture is drawn (textures on the map: ${drawn.mapSizes.join(", ")})`);
result.drawn = drawn;

/* 3. The data folder never stands in for the app's own code */
const guard = await page.evaluate(async () => ({
  module: (await (await fetch("/modules/wodx-chronicle/module.json")).json()).id,
  climb: (await fetch("/refused-on-purpose/..%2F..%2Foutside.txt")).status,
  climb2: (await fetch("/%2E%2E/outside.txt")).status
}));
assert.equal(guard.module, "wodx-chronicle", "the module comes from the repository, not the data folder");
assert.equal(guard.climb, 404);
assert.equal(guard.climb2, 404);
result.guard = guard;

/* 4. The scene bar */
const bar = () => page.evaluate(() => {
  const nav = document.getElementById("navigation"), list = nav.querySelector(".scene-list");
  const r = nav.getBoundingClientRect();
  return {height: Math.round(r.height), bottom: Math.round(r.bottom), items: nav.querySelectorAll(".scene").length,
    scrolls: list.scrollWidth > list.clientWidth, listShown: getComputedStyle(list).display !== "none",
    collapsed: nav.classList.contains("collapsed"), current: nav.querySelector(".scene-current")?.textContent ?? null,
    viewInSight: (() => { const v = nav.querySelector(".scene.view"); if ( !v ) return false; const a = v.getBoundingClientRect(), b = list.getBoundingClientRect(); return a.right > b.left && a.left < b.right; })()};
});
// The fold is kept per app, not per world: a bar left folded by an earlier run is opened first
if ( await page.evaluate(() => document.getElementById("navigation").classList.contains("collapsed")) ) await page.click("#navigation .scene-toggle");
let b = await bar();
assert.equal(b.items, 60);
assert.ok(b.height < 60, `the scene bar is one row (${b.height}px high)`);
assert.ok(b.scrolls, "the row scrolls sideways");
assert.ok(b.viewInSight, "the scene on screen is in sight in the row");
// Notices sit over the top of the page until read; they are noted and cleared, as a player would
result.notices = await page.evaluate(() => { const t = [...document.querySelectorAll("#notifications .notification")].map(n => n.textContent.trim().slice(0, 200)); ui.notifications.clear(); return t; });
const spot = await page.evaluate(() => { const r = document.querySelector("#navigation .scene-list").getBoundingClientRect(); const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2);
  const e = document.elementFromPoint(x, y); return {x, y, hit: e?.closest(".scene-list") ? "list" : `${e?.tagName}.${e?.className} in ${e?.parentElement?.tagName}#${e?.parentElement?.id}.${e?.parentElement?.className} / ${e?.closest("[id]")?.id}`}; });
assert.equal(spot.hit, "list", "the row is on top where the mouse is");
await page.mouse.move(spot.x, spot.y);
const before = await page.evaluate(() => document.querySelector("#navigation .scene-list").scrollLeft);
await page.mouse.wheel(0, 400);
await page.waitForFunction(x => document.querySelector("#navigation .scene-list").scrollLeft !== x, before, {timeout: 5000});
// A click on a scene in the row shows it
await page.evaluate(() => document.querySelector('#navigation .scene:not(.view)').click());
await page.waitForFunction(() => canvas.ready && canvas.scene?.name !== "Toll-post and the ferry", null, {timeout: 30000});
await page.evaluate(() => game.scenes.find(s => s.active).view());
await page.waitForFunction(() => canvas.ready && canvas.scene?.name === "Toll-post and the ferry", null, {timeout: 30000});
await page.click("#navigation .scene-toggle");
b = await bar();
assert.equal(b.collapsed, true);
assert.equal(b.listShown, false, "folded away");
assert.equal(b.current, "Toll-post and the ferry", "the folded bar names the scene on screen");
result.bar = b;
await app.close();

/* After a restart the bar is still folded; it is opened again for the next run */
({app, page} = await launch(errors, "second"));
await page.waitForFunction(() => document.getElementById("navigation")?.querySelector(".scene-toggle"), null, {timeout: 30000});
b = await bar();
assert.equal(b.collapsed, true, "the fold is remembered");
await page.click("#navigation .scene-toggle");
b = await bar();
assert.equal(b.listShown, true);
await app.close();

result.consoleErrors = errors;
result.seconds = Math.round((Date.now() - started) / 100) / 10;
mkdirSync(join(APP, "test-results"), {recursive: true});
writeFileSync(join(APP, "test-results", `phase6-${label}.json`), JSON.stringify(result, null, 1));
assert.deepEqual(errors, [], "no console errors");
console.log(`PASS ${label}: imported with every picture servable, map picture drawn from the data folder, module and climb guards, scene bar of ${drawn.scenes} scenes on one row, folded and remembered; ${result.seconds}s`);
