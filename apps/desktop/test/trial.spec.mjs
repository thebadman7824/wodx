/**
 * The phase 1 trial, run by Playwright's Electron driver:
 *  1. start the app on an empty world folder; the stand-in, WoDX Rules and WoDX Chronicle load and init, setup and
 *     ready run; the page shows the chronicle date;
 *  2. press "Advance 1 hour" and check the date moves by one hour;
 *  3. quit, start again on the same folder, and check the date, world time and every setting are as left;
 *  4. no console errors and no page errors in either run.
 * Usage: node test/trial.spec.mjs [runLabel]. The world folder is WODX_WORLD_DIR (default: ../../../world from the
 * repo, the trial's own folder); it is emptied at the start of each run.
 */
import assert from "node:assert/strict";
import {_electron as electron} from "playwright";
import {fileURLToPath} from "node:url";
import {dirname, join, resolve} from "node:path";
import {rmSync, mkdirSync, readdirSync, writeFileSync} from "node:fs";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const WORLD = process.env.WODX_WORLD_DIR || resolve(APP, "..", "..", "..", "world");
const label = process.argv[2] ?? "run";

const warnings = [];
async function launch(errors, tag) {
  const app = await electron.launch({args: [APP], env: {...process.env, WODX_WORLD_DIR: WORLD}, timeout: 60000});
  const page = await app.firstWindow();
  page.on("console", msg => {
    if ( msg.type() === "error" ) errors.push(`[${tag} console] ${msg.text()}`);
    else if ( msg.type() === "warning" ) warnings.push(`[${tag}] ${msg.text()}`);
  });
  page.on("pageerror", err => errors.push(`[${tag} pageerror] ${err.message}`));
  await page.waitForFunction(() => window.wodxTrial && ("ready" in window.wodxTrial), null, {timeout: 60000});
  const state = await page.evaluate(() => ({ready: window.wodxTrial.ready, error: window.wodxTrial.error ?? null}));
  if ( !state.ready ) throw new Error(`The app did not start: ${state.error}`);
  return {app, page};
}

const snapshot = page => page.evaluate(async () => {
  await window.wodxTrial.flush();
  return {date: window.wodxTrial.date(), shown: document.getElementById("date").textContent,
    worldTime: window.wodxTrial.worldTime(), settings: window.wodxTrial.settings()};
});

const started = Date.now();
rmSync(WORLD, {recursive: true, force: true});
mkdirSync(WORLD, {recursive: true});
// The trial runs WoDX Rules and WoDX Chronicle only (with every module on, some settings record the time of each start)
writeFileSync(join(WORLD, "world.json"), JSON.stringify({id: "wodx-desktop", title: "WoDX desktop", flags: {wodx: {phase: 2}},
  activeModules: ["wodx-rules", "wodx-chronicle"]}));
const errors = [];
const result = {label, world: WORLD};

// First start
let {app, page} = await launch(errors, "first");
const first = await snapshot(page);
result.firstDate = first.date;
assert.equal(first.worldTime, 0, "a new world starts at world time 0");
assert.match(first.shown, /1197/, "the date shown is in 1197");
assert.equal(first.shown, first.date.text);
result.stubs = await page.evaluate(() => window.wodxTrial.stubs());
result.touched = await page.evaluate(() => window.wodxTrial.touched());
result.chronicleApi = await page.evaluate(() => window.wodxTrial.chronicleApi());
assert.equal(result.chronicleApi, true, "Chronicle's ready hook finished and set its api");

// Advance one hour through the page's button
await page.click("#advance");
await page.waitForFunction(() => window.wodxTrial.worldTime() === 3600, null, {timeout: 10000});
const after = await snapshot(page);
assert.equal(after.worldTime, 3600);
assert.notEqual(after.date.text, first.date.text, "the date moved");
assert.match(after.date.text, /01:00$/, "one hour later");
assert.equal(after.shown, after.date.text, "the page shows the new date");
result.afterAdvance = after.date;
await app.close();
result.filesSaved = readdirSync(WORLD).sort();

// Second start on the same folder
({app, page} = await launch(errors, "second"));
const back = await snapshot(page);
result.reopenedDate = back.date;
assert.equal(back.worldTime, 3600, "world time came back");
assert.deepEqual(back.date, after.date, "the date came back");
assert.deepEqual(back.settings, after.settings, "every setting came back");
result.settingsCompared = Object.keys(after.settings).length;
await app.close();

result.consoleErrors = errors;
result.consoleWarnings = warnings;
result.seconds = Math.round((Date.now() - started) / 100) / 10;
mkdirSync(join(APP, "test-results"), {recursive: true});
writeFileSync(join(APP, "test-results", `trial-${label}.json`), JSON.stringify(result, null, 1));
assert.deepEqual(errors, [], "no console errors");
console.log(`PASS ${label}: ${first.date.text} -> ${after.date.text}; reopened ${back.date.text}; ${result.settingsCompared} settings equal; ${result.seconds}s`);
