/**
 * Parity phase 8 (the world picker and snapshots), run by Playwright's Electron driver, on scratch worlds only:
 *  1. with no world set, the start screen opens and lists the worlds in the worlds folder; a new world is made;
 *  2. a snapshot of a world is taken from the start screen, with its label;
 *  3. the world opens from the start screen; a change is made; a second snapshot is taken from inside it;
 *  4. restoring always asks first: a "Cancel" changes nothing; a "Restore" brings the first snapshot back, and the
 *     world as it was (with the change) is kept as a snapshot of its own, whole;
 *  5. "Choose another world" goes back to the start screen, and another world opens;
 *  6. no world folder was ever removed;
 *  7. the launcher's WODX_WORLD_DIR still opens its world straight away, with no start screen (the portable world is
 *     checked by phase7.spec.mjs, which builds and runs the portable folder);
 *  8. no console errors and no page errors.
 * Usage: node test/parity8.spec.mjs [runLabel]. Its folders go in ../../../parity8-test (WODX_PARITY8_DIR to change).
 */
import assert from "node:assert/strict";
import {_electron as electron} from "playwright";
import {fileURLToPath} from "node:url";
import {dirname, join, resolve, basename} from "node:path";
import {rmSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync} from "node:fs";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = process.env.WODX_PARITY8_DIR || resolve(APP, "..", "..", "..", "parity8-test");
const WORLDS = join(ROOT, "worlds");
const SNAPS = join(ROOT, "snapshots");
const label = process.argv[2] ?? "run";
const SOURCE = process.env.WODX_PARITY8_SOURCE || null;
const EXPECTED_404 = /\/worlds\/[^/]+\/wodx-sprites\/(manifest|request|status)\.json|^wodx:\/\/app\/wodx-assets\/|^wodx:\/\/app\/wodx-kits\//;

const started = Date.now();
const errors = [];
process.on("exit", code => { if ( code && errors.length ) console.error(errors.join("\n")); });
const result = {label, root: ROOT};

// A scratch folder only: a mis-set WODX_PARITY8_DIR is refused rather than emptied
if ( !/parity8/i.test(basename(ROOT)) ) throw new Error(`Refusing to clear ${ROOT}: its name must contain "parity8"`);
rmSync(ROOT, {recursive: true, force: true});
const id = n => `P8${String(n).padStart(14, "0")}`;
const makeWorld = (folder, title, actorName) => {
  const dir = join(WORLDS, folder);
  mkdirSync(dir, {recursive: true});
  writeFileSync(join(dir, "world.json"), JSON.stringify({id: folder, title, flags: {wodx: {phase: 7}}, activeModules: []}));
  writeFileSync(join(dir, "actors.json"), JSON.stringify([{_id: id(1), name: actorName, type: "Mortal", system: {}, items: [], effects: [], prototypeToken: {name: actorName}}]));
  writeFileSync(join(dir, "settings.json"), JSON.stringify({"worldofdarkness.worldVersion": "7.3.2", "worldofdarkness.readmessage01": true}));
};
makeWorld("ferry", "The Ferry", "Ivo");
makeWorld("abbey", "The Abbey", "Brother Anselm");
const folders = () => readdirSync(WORLDS).sort();

async function launch(env) {
  const app = await electron.launch({args: [APP], env: {...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("WODX_"))), ...env}, timeout: 60000});
  const page = await app.firstWindow();
  await page.setViewportSize({width: 1400, height: 900}).catch(() => {});
  let lastFailed = null;
  page.on("response", r => { if ( r.status() >= 400 ) lastFailed = r.url(); });
  page.on("console", msg => {
    if ( msg.type() !== "error" ) return;
    const url = msg.location()?.url ?? lastFailed ?? "";
    if ( /Failed to load resource/.test(msg.text()) && EXPECTED_404.test(url) ) return;
    errors.push(`[console] ${msg.text().slice(0, 400)} ${url}`);
  });
  page.on("pageerror", err => errors.push(`[pageerror] ${err.message}`));
  return {app, page};
}
/** The answer the restore question gets: the system's dialog is stood in for in the main process. */
const answer = (app, response) => app.evaluate(({dialog}, r) => {
  globalThis.__asked = (globalThis.__asked ?? 0);
  dialog.showMessageBox = async (win, opts) => { globalThis.__asked++; globalThis.__opts = {window: !!win, defaultId: opts?.defaultId, cancelId: opts?.cancelId, buttons: opts?.buttons}; return {response: r}; };
}, response);
const asked = app => app.evaluate(() => globalThis.__asked ?? 0);
const askedWith = app => app.evaluate(() => globalThis.__opts ?? null);
const worldReady = page => page.waitForFunction(() => window.wodxTrial && ("ready" in window.wodxTrial) && window.wodxTrial.ready, null, {timeout: 180000});

/* With WODX_PARITY8_SOURCE: a copy of a real world, snapshotted, opened, changed and restored (the copy only) */
if ( SOURCE ) {
  const {cpSync} = await import("node:fs");
  cpSync(SOURCE, join(WORLDS, "real-copy"), {recursive: true});
  const {app: a2, page: p2} = await launch({WODX_WORLDS_DIR: WORLDS, WODX_SNAPSHOTS_DIR: SNAPS, WODX_DATA_DIR: process.env.WODX_DATA_DIR ?? ""});
  await p2.waitForFunction(() => window.wodxStart?.ready, null, {timeout: 60000});
  await p2.locator('#world-list .world[data-folder="real-copy"] [data-action=snapshots]').click();
  await p2.click("#take-snapshot button[type=submit]");
  await p2.locator("#snapshot-list .snapshot").first().waitFor({timeout: 120000});
  const snapId = readdirSync(join(SNAPS, "real-copy"))[0];
  await p2.locator('#world-list .world[data-folder="real-copy"] [data-action=open]').click();
  await worldReady(p2);
  const actorsBefore = await p2.evaluate(() => game.actors.size);
  await p2.evaluate(async () => { await Actor.create({name: "Parity 8 visitor", type: Object.keys(game.model.Actor)[0]}); await game.wodxStandIn.flush(); });
  await answer(a2, 0);
  await p2.evaluate(async () => { await new foundry.applications.sidebar.apps.WorldsApp().render({force: true}); });
  await p2.locator(`.worlds-app .snapshot[data-snapshot="${snapId}"] [data-action=restore]`).click();
  // (the world's own modules may add things as it opens: the visitor is the change looked for)
  await p2.waitForFunction(() => window.wodxTrial?.ready && game.actors && !game.actors.getName("Parity 8 visitor") && game.world?.title, null, {timeout: 180000});
  const keptReal = readdirSync(join(SNAPS, "real-copy")).find(n => /before-restore/.test(n));
  assert.ok(keptReal && readFileSync(join(SNAPS, "real-copy", keptReal, "actors.json"), "utf8").includes("Parity 8 visitor"), "the real world as it was is kept");
  result.real = {actors: actorsBefore, title: await p2.evaluate(() => game.world.title), snapshots: readdirSync(join(SNAPS, "real-copy"))};
  await a2.close();
}

let {app, page} = await launch({WODX_WORLDS_DIR: WORLDS, WODX_SNAPSHOTS_DIR: SNAPS});

/* 1. The start screen */
await page.waitForFunction(() => window.wodxStart?.ready, null, {timeout: 60000});
const listed = await page.evaluate(() => [...document.querySelectorAll("#world-list .world")].map(li => li.dataset.folder));
assert.deepEqual(listed.filter(f => f !== "real-copy").sort(), ["abbey", "ferry"], "the worlds in the worlds folder");
await page.fill("#new-world-name", "Test Haven");
await page.click("#make-world button[type=submit]");
await page.locator("#world-list .world", {hasText: "Test Haven"}).waitFor();
assert.ok(existsSync(join(WORLDS, "test-haven", "world.json")), "the new world's folder");
assert.equal(JSON.parse(readFileSync(join(WORLDS, "test-haven", "world.json"), "utf8")).title, "Test Haven");
await page.screenshot({path: join(ROOT, "start-screen.png")});

/* 2. A snapshot from the start screen */
await page.locator('#world-list .world[data-folder="ferry"] [data-action=snapshots]').click();
await page.locator("#snapshots:not([hidden])").waitFor();
await page.fill("#take-snapshot input[name=label]", "first");
await page.click("#take-snapshot button[type=submit]");
await page.locator("#snapshot-list .snapshot", {hasText: "first"}).waitFor();
const firstId = readdirSync(join(SNAPS, "ferry"))[0];
assert.match(firstId, /^\d{8}-\d{6}-first$/);
assert.ok(existsSync(join(SNAPS, "ferry", firstId, "actors.json")) && existsSync(join(SNAPS, "ferry", firstId, "snapshot.json")), "a whole copy, with a note");

/* 3. Open the world, change it, snapshot from inside */
await page.locator('#world-list .world[data-folder="ferry"] [data-action=open]').click();
await worldReady(page);
assert.equal(await page.evaluate(() => game.world.title), "The Ferry");
await page.evaluate(async () => { await Actor.create({name: "Ruth the boatwoman", type: "Mortal"}); await game.wodxStandIn.flush(); });
await page.evaluate(async () => { await new foundry.applications.sidebar.apps.WorldsApp().render({force: true}); });
await page.locator(".worlds-app .take-snapshot input").fill("second");
await page.locator(".worlds-app .take-snapshot button").click();
await page.locator(".worlds-app .snapshot", {hasText: "second"}).waitFor();
assert.ok(readdirSync(join(SNAPS, "ferry")).some(n => /-second$/.test(n) && existsSync(join(SNAPS, "ferry", n, "actors.json"))), "the second snapshot on disk");
// Two snapshots asked for at once: one is taken, the other is told to wait; nothing half-made is left or listed
const twice = await page.evaluate(async () => Promise.all([window.wodxWorlds.snapshot({label: "a"}), window.wodxWorlds.snapshot({label: "b"})]));
assert.equal(twice.filter(r => r.ok).length, 1);
assert.ok(twice.some(r => r.busy));
assert.ok(!readdirSync(join(SNAPS, "ferry")).some(n => n.endsWith(".partial")));
// Names that leave their folder, or that Windows reads as another folder, are refused
const odd = await page.evaluate(async first => ({
  dotted: await window.wodxWorlds.restore({folder: "ferry.", snapshot: first}),
  climb: await window.wodxWorlds.snapshot({folder: "../ferry"}),
  snapClimb: await window.wodxWorlds.restore({folder: null, snapshot: "../../worlds/ferry"}),
  open: await window.wodxWorlds.open("..")
}), firstId);
assert.deepEqual([odd.dotted.ok, odd.climb.ok, odd.snapClimb.ok, odd.open.ok], [false, false, false, false]);

/* 4. Restore: Cancel changes nothing; Restore brings "first" back and keeps the world as it was */
await answer(app, 1);
await page.locator(`.worlds-app .snapshot[data-snapshot="${firstId}"] [data-action=restore]`).click();
await (async () => { for ( let i = 0; i < 50 && (await asked(app)) < 1; i++ ) await page.waitForTimeout(100); })();
assert.equal(await asked(app), 1, "it asked");
assert.deepEqual(await askedWith(app), {window: true, defaultId: 1, cancelId: 1, buttons: ["Restore", "Cancel"]}, "in the system's dialog, Cancel the default");
await page.waitForTimeout(400);
assert.ok(readFileSync(join(WORLDS, "ferry", "actors.json"), "utf8").includes("Ruth the boatwoman"), "a Cancel changes nothing");
await answer(app, 0);
await page.locator(`.worlds-app .snapshot[data-snapshot="${firstId}"] [data-action=restore]`).click();
await page.waitForFunction(() => !window.wodxTrial || !window.wodxTrial.ready, null, {timeout: 10000}).catch(() => null);
await worldReady(page);
assert.equal(await asked(app), 2, "it asked again: every restore asks");
const after = await page.evaluate(() => game.actors.contents.map(a => a.name).sort());
assert.deepEqual(after, ["Ivo"], "the first snapshot is back");
// and it stays back on disk: the page that was open before the restore wrote nothing over it
await page.waitForTimeout(1500);
assert.ok(!readFileSync(join(WORLDS, "ferry", "actors.json"), "utf8").includes("Ruth the boatwoman"), "the restored world on disk has no later change");
const kept = readdirSync(join(SNAPS, "ferry")).find(n => /before-restore/.test(n));
assert.ok(kept, "the world as it was is kept as a snapshot");
assert.ok(readFileSync(join(SNAPS, "ferry", kept, "actors.json"), "utf8").includes("Ruth the boatwoman"), "whole, with the change in it");
assert.ok(existsSync(join(SNAPS, "ferry", firstId, "actors.json")), "the restored snapshot is still there");
result.snapshots = readdirSync(join(SNAPS, "ferry"));

/* 5. Back to the start screen, open another world */
await page.evaluate(async () => { await new foundry.applications.sidebar.apps.WorldsApp().render({force: true}); });
await page.locator(".worlds-app [data-action=start]").click();
await page.waitForFunction(() => window.wodxStart?.ready, null, {timeout: 60000});
await page.locator('#world-list .world[data-folder="abbey"] [data-action=open]').click();
await worldReady(page);
assert.equal(await page.evaluate(() => game.world.title), "The Abbey");
await page.evaluate(() => game.wodxStandIn.flush());
await app.close();

/* 6. No world folder was removed, no snapshot either */
assert.deepEqual(folders().filter(f => f !== "real-copy"), ["abbey", "ferry", "test-haven"]);
assert.ok(readdirSync(join(SNAPS, "ferry")).length >= 4, "first, second, the one taken at once, and the world before the restore");
assert.ok(!readdirSync(WORLDS).some(n => /\.restoring-/.test(n)), "no copy left beside the worlds");
if ( SOURCE ) assert.ok(folders().includes("real-copy"));

/* 7. The launcher's world opens straight away */
({app, page} = await launch({WODX_WORLD_DIR: join(WORLDS, "ferry"), WODX_WORLDS_DIR: WORLDS, WODX_SNAPSHOTS_DIR: SNAPS}));
await worldReady(page);
const direct = await page.evaluate(() => ({title: game.world.title, start: !!document.querySelector("#start")}));
assert.deepEqual(direct, {title: "The Ferry", start: false}, "no start screen");
// From the launcher's world, the start screen lists the worlds beside it
const listedFromLauncher = await page.evaluate(async () => (await window.wodxWorlds.list()).map(w => w.folder).sort());
assert.deepEqual(listedFromLauncher.filter(f => f !== "real-copy"), ["abbey", "ferry", "test-haven"]);
await app.close();

assert.deepEqual(errors, [], `no console or page errors:\n${errors.join("\n")}`);
result.seconds = Math.round((Date.now() - started) / 1000);
console.log(JSON.stringify(result, null, 1));
console.log("parity8: PASS");
