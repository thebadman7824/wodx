/**
 * Phase 7 (packaging), run by Playwright's Electron driver against the packaged program, not the repository:
 *  1. tools/package.mjs makes the portable folder: the program renamed WoDX, the app, the system and every module in
 *     it, the browser libraries with their licences, BUILD.json and README.txt; no tests and no repository files;
 *  2. a world imported into "world" beside the program, with its pictures in "Data" beside it, opens with no WODX_
 *     variables set: every module loads, the scene's map is drawn from Data, and the app's settings go to
 *     "user-data" beside the program;
 *  3. a change is saved into that world folder;
 *  4. the whole folder moved somewhere else opens again with the change kept (it is portable);
 *  5. no console errors and no page errors, apart from the 404s phase 4 allows.
 * Usage: node test/phase7.spec.mjs [runLabel]. Its folders go in ../../../phase7-test (WODX_PHASE7_DIR to change).
 */
import assert from "node:assert/strict";
import {_electron as electron} from "playwright";
import {fileURLToPath} from "node:url";
import {dirname, join, resolve} from "node:path";
import {rmSync, mkdirSync, writeFileSync, readFileSync, existsSync, renameSync, readdirSync} from "node:fs";
import {deflateSync} from "node:zlib";
import {importWorld} from "../tools/import-foundry.mjs";
import {packageApp} from "../tools/package.mjs";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = process.env.WODX_PHASE7_DIR || resolve(APP, "..", "..", "..", "phase7-test");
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

/** The packaged program, started as a player would: none of the WODX_ variables set. */
async function launch(exe, errors, tag) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("WODX_")));
  const app = await electron.launch({executablePath: exe, args: [], env, timeout: 60000});
  const page = await app.firstWindow();
  await page.setViewportSize({width: 1400, height: 900}).catch(() => {});
  let lastFailed = null;
  page.on("response", r => { if ( r.status() >= 400 ) lastFailed = r.url(); });
  page.on("requestfailed", r => { lastFailed = r.url(); });
  page.on("console", msg => {
    if ( msg.type() !== "error" ) return;
    const text = msg.text();
    const url = msg.location()?.url ?? lastFailed ?? "";
    if ( /Failed to load resource/.test(text) && EXPECTED_404.test(url) ) return;
    errors.push(`[${tag} console] ${text.slice(0, 400)} ${url}`);
  });
  page.on("pageerror", err => errors.push(`[${tag} pageerror] ${err.message}`));
  await page.waitForFunction(() => window.wodxTrial && ("ready" in window.wodxTrial), null, {timeout: 120000});
  const state = await page.evaluate(() => ({ready: window.wodxTrial.ready, error: window.wodxTrial.error ?? null}));
  if ( !state.ready ) throw new Error(`The packaged app did not start: ${state.error}`);
  return {app, page};
}

const started = Date.now();
const errors = [];
process.on("exit", code => { if ( code && errors.length ) console.error(errors.join("\n")); });
const result = {label, root: ROOT};
rmSync(ROOT, {recursive: true, force: true});
mkdirSync(ROOT, {recursive: true});

/* 1. The portable folder */
const built = packageApp({out: join(ROOT, "build")});
const box = built.root;
assert.ok(existsSync(built.exe), "the program is there under its own name");
const appDir = join(box, ...(process.platform === "darwin" ? [built.build.program, "Contents", "Resources"] : ["resources"]), "app");
assert.equal(JSON.parse(readFileSync(join(appDir, "package.json"), "utf8")).main, "apps/desktop/main.js");
const repoModules = readdirSync(resolve(APP, "..", "..", "modules"), {withFileTypes: true}).filter(d => d.isDirectory()).map(d => d.name).sort();
assert.deepEqual(built.build.modules, repoModules, "every module is in it");
for ( const f of ["apps/desktop/node_modules/handlebars/LICENSE", "apps/desktop/node_modules/jquery/LICENSE.txt", "apps/desktop/node_modules/pixi.js/LICENSE",
  "apps/desktop/node_modules/@fortawesome/fontawesome-free/LICENSE.txt", "system/worldofdarkness/system.json"] ) assert.ok(existsSync(join(appDir, f)), `${f} is in it`);
assert.equal(existsSync(join(appDir, "apps", "desktop", "stand-in", "test")), false, "no tests");
assert.equal(existsSync(join(appDir, "apps", "desktop", "tools")), false, "no tools");
assert.equal(existsSync(join(appDir, "apps", "desktop", "node_modules", "electron")), false, "no second Electron");
assert.equal(existsSync(join(appDir, ".git")), false);
assert.ok(existsSync(join(box, "README.txt")) && existsSync(join(box, "BUILD.json")));
assert.throws(() => packageApp({out: join(ROOT, "build")}), /already exists/, "it never builds over an earlier folder");
result.build = built.build;

/* 2. A world and its pictures beside the program */
const EXPORT = join(ROOT, "export"), DATA = join(box, "Data");
mkdirSync(join(EXPORT, "files"), {recursive: true});
mkdirSync(join(DATA, "rothenstein-world", "maps"), {recursive: true});
writeFileSync(join(DATA, "rothenstein-world", "maps", "ferry.png"), testPicture(1500, 1000));
const rec = (key, value) => ({key, value});
writeFileSync(join(EXPORT, "world.json"), JSON.stringify({id: "phase7-test", title: "Phase 7 test", flags: {wodx: {phase: 7}}}));
writeFileSync(join(EXPORT, "scenes.json"), JSON.stringify([
  rec("!scenes!S000000000000001", {_id: "S000000000000001", name: "The ferry", active: true, navigation: true, width: 1500, height: 1000, padding: 0,
    background: {src: null}, grid: {size: 100, type: 1}, levels: ["defaultLevel0000"], tokens: [], walls: [], lights: [], notes: [], sounds: [], regions: [], drawings: [], templates: [], tiles: []}),
  rec("!scenes.levels!S000000000000001.defaultLevel0000", {_id: "defaultLevel0000", name: "Ground", elevation: {bottom: 0}, background: {src: "rothenstein-world/maps/ferry.png"}})
]));
writeFileSync(join(EXPORT, "settings.json"), JSON.stringify([rec("!settings!s1", {_id: "s1", key: "core.time", value: "1000"}),
  rec("!settings!s2", {_id: "s2", key: "worldofdarkness.worldVersion", value: "\"7.3.2\""})]));
const report = importWorld(EXPORT, join(box, "world"), {dataDir: DATA});
assert.deepEqual(report.media.unresolved, {});

let {app, page} = await launch(built.exe, errors, "first");
await page.waitForFunction(() => canvas.ready && canvas.scene?.name === "The ferry", null, {timeout: 30000});
await page.waitForFunction(() => { const s = []; const w = o => { if ( o.texture?.baseTexture?.valid ) s.push(o.texture.baseTexture.width); for ( const c of o.children ?? [] ) w(c); }; w(canvas.stage); return s.includes(1500); }, null, {timeout: 30000});
const first = await page.evaluate(() => ({modules: [...game.modules.values()].filter(m => m.active).map(m => m.id).sort(), worldTime: game.time.worldTime}));
assert.deepEqual(first.modules, repoModules, "every module loads");
assert.equal(first.worldTime, 1000);
result.first = first;

/* 3. A change is saved into the world beside the program */
await page.evaluate(() => game.time.advance(3600));
await page.waitForFunction(() => game.time.worldTime === 4600);
// The app writes a moment after a change
const timeFile = join(box, "world", "time.json");
for ( let i = 0; i < 50 && JSON.parse(readFileSync(timeFile, "utf8")).worldTime !== 4600; i++ ) await page.waitForTimeout(100);
await app.close();
const saved = JSON.parse(readFileSync(join(box, "world", "time.json"), "utf8"));
assert.equal(saved.worldTime, 4600, "the world folder beside the program holds the change");
assert.ok(existsSync(join(box, "user-data")), "the app's settings are beside the program");

/* 4. Moved elsewhere, it still opens with the change */
const moved = join(ROOT, "moved", "WoDX");
mkdirSync(dirname(moved), {recursive: true});
renameSync(box, moved);
({app, page} = await launch(join(moved, built.build.program), errors, "moved"));
await page.waitForFunction(() => canvas.ready && canvas.scene?.name === "The ferry", null, {timeout: 30000});
const back = await page.evaluate(() => ({worldTime: game.time.worldTime, map: !!canvas.stage}));
assert.equal(back.worldTime, 4600, "the moved folder kept the world");
await app.close();
result.moved = back;

result.consoleErrors = errors;
result.seconds = Math.round((Date.now() - started) / 100) / 10;
mkdirSync(join(APP, "test-results"), {recursive: true});
writeFileSync(join(APP, "test-results", `phase7-${label}.json`), JSON.stringify(result, null, 1));
assert.deepEqual(errors, [], "no console errors");
console.log(`PASS ${label}: packaged ${built.build.program} (Electron ${built.build.electron}, ${built.build.modules.length} modules), opened with no variables set, ${first.modules.length} modules on, map drawn from Data, a change saved beside the program, the moved folder opened with it; ${result.seconds}s`);
