/**
 * Parity phase 1 (rule bugs), run by Playwright's Electron driver:
 *  1. the roll formulas WoDX builds, and Foundry's modifiers, roll in the app: "5d10cs>=6" gives the number of
 *     successes, and the rest give totals in range;
 *  2. a dice card is posted with sound: CONFIG.sounds.dice, and shows in the chat log;
 *  3. right-clicking a token opens the HUD; its Conditions button opens the palette; clicking "prone" there turns
 *     the condition on (actor.statuses, TokenDocument#hasStatusEffect, the effect saved in the world folder) and
 *     clicking it again turns it off;
 *  4. every status the modules turn on by name ("dead", "prone", "invisible", "wodx-drained", "wodx-dazed" and the
 *     rest) toggles when it is registered, and is listed when it is not;
 *  5. game.keyboard sees Shift held down and let go;
 *  6. no console errors and no page errors, apart from the 404s phase 4 allows.
 * Usage: node test/parity1.spec.mjs [runLabel]. Its folders go in ../../../parity1-test (WODX_PARITY1_DIR to change).
 * With WODX_PARITY1_SOURCE set to a world folder (and WODX_DATA_DIR to its Foundry data folder), a copy of that world
 * is played instead of the small made-up one; the source folder is only read.
 */
import assert from "node:assert/strict";
import {_electron as electron} from "playwright";
import {fileURLToPath} from "node:url";
import {dirname, join, resolve} from "node:path";
import {rmSync, mkdirSync, writeFileSync, readFileSync, cpSync} from "node:fs";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = process.env.WODX_PARITY1_DIR || resolve(APP, "..", "..", "..", "parity1-test");
const WORLD = join(ROOT, "world");
const SOURCE = process.env.WODX_PARITY1_SOURCE || null;
const label = process.argv[2] ?? "run";
const EXPECTED_404 = /\/worlds\/[^/]+\/wodx-sprites\/(manifest|request|status)\.json|^wodx:\/\/app\/wodx-assets\//;

const started = Date.now();
const errors = [];
const failed = [];
process.on("exit", code => { if ( code && errors.length ) console.error(errors.join("\n")); });
const result = {label, root: ROOT, source: SOURCE ?? "made-up world"};

/* The world: a copy of the source, or a small one made here */
rmSync(ROOT, {recursive: true, force: true});
mkdirSync(ROOT, {recursive: true});
if ( SOURCE ) cpSync(SOURCE, WORLD, {recursive: true});
else {
  mkdirSync(WORLD, {recursive: true});
  const id = n => `P1${String(n).padStart(14, "0")}`;
  writeFileSync(join(WORLD, "world.json"), JSON.stringify({id: "parity1-test", title: "Parity 1 test", flags: {wodx: {phase: 7}}, activeModules: []}));
  writeFileSync(join(WORLD, "actors.json"), JSON.stringify([{_id: id(1), name: "Ivo the ferryman", type: "Mortal", system: {}, items: [], effects: [],
    prototypeToken: {name: "Ivo the ferryman", actorLink: true}}]));
  writeFileSync(join(WORLD, "scenes.json"), JSON.stringify([{_id: id(2), name: "Ferry", active: true, navigation: true, width: 1200, height: 800, padding: 0,
    background: {src: null}, grid: {size: 100, type: 1}, tokenVision: false,
    tokens: [{_id: id(3), name: "Ivo the ferryman", actorId: id(1), actorLink: true, x: 500, y: 300, width: 1, height: 1, texture: {src: null}}],
    walls: [], lights: [], notes: [], sounds: [], regions: [], drawings: [], templates: [], tiles: []}]));
  writeFileSync(join(WORLD, "settings.json"), JSON.stringify({"worldofdarkness.worldVersion": "7.3.2", "worldofdarkness.readmessage01": true}));
}

async function launch(tag) {
  const env = {...process.env, WODX_WORLD_DIR: WORLD};
  if ( !SOURCE ) delete env.WODX_DATA_DIR;
  const app = await electron.launch({args: [APP], env, timeout: 60000});
  const page = await app.firstWindow();
  await page.setViewportSize({width: 1400, height: 900}).catch(() => {});
  let lastFailed = null;
  page.on("response", r => { if ( r.status() >= 400 ) { lastFailed = r.url(); failed.push(`${r.status()} ${r.url()}`); } });
  page.on("requestfailed", r => { lastFailed = r.url(); failed.push(`failed ${r.url()}`); });
  page.on("console", msg => {
    if ( msg.type() !== "error" ) return;
    const text = msg.text();
    const url = msg.location()?.url ?? lastFailed ?? "";
    if ( /Failed to load resource/.test(text) && EXPECTED_404.test(url) ) return;
    errors.push(`[${tag} console] ${text.slice(0, 400)} ${url}`);
  });
  page.on("pageerror", err => errors.push(`[${tag} pageerror] ${err.message}`));
  await page.waitForFunction(() => window.wodxTrial && ("ready" in window.wodxTrial), null, {timeout: 180000});
  const state = await page.evaluate(() => ({ready: window.wodxTrial.ready, error: window.wodxTrial.error ?? null}));
  if ( !state.ready ) throw new Error(`The app did not start: ${state.error}`);
  return {app, page};
}

const {app, page} = await launch("parity1");
await page.evaluate(() => document.querySelectorAll("#notifications li").forEach(n => n.remove()));

/* 1. Formulas */
const rolls = await page.evaluate(async () => {
  const out = {};
  const formulas = ["5d10cs>=6", "5d10cs>=7", "5d10cs>=6df=1", "1d10 + 3 + 2 + 0 + -1 + 2", "3", "1d6+1", "1d100", "(2+3)d10",
    "{1d10, 1d10}kh", "4d10kh2", "2d10x", "3d10r1", "2d10cf", "1d10min5"];
  for ( const f of formulas ) {
    const r = await new Roll(f).evaluate();
    out[f] = {total: r.total, faces: r.dice.flatMap(d => d.results.filter(x => x.active).map(x => x.result)), successes: r.dice[0]?.results.filter(x => x.success).length ?? null};
  }
  return out;
});
for ( const f of ["5d10cs>=6", "5d10cs>=7"] ) {
  const r = rolls[f], d = Number(f.match(/>=(\d+)/)[1]);
  assert.equal(r.faces.length, 5);
  assert.equal(r.total, r.faces.filter(x => x >= d).length, `${f} counts the dice of ${d} or more`);
}
{ const r = rolls["5d10cs>=6df=1"]; assert.equal(r.total, r.faces.filter(x => x >= 6).length - r.faces.filter(x => x === 1).length); }
assert.ok(rolls["1d10 + 3 + 2 + 0 + -1 + 2"].total >= 7 && rolls["1d10 + 3 + 2 + 0 + -1 + 2"].total <= 16);
assert.equal(rolls["3"].total, 3);
assert.ok(rolls["1d6+1"].total >= 2 && rolls["1d6+1"].total <= 7);
assert.equal(rolls["(2+3)d10"].faces.length, 5);
assert.equal(rolls["4d10kh2"].faces.length, 2);
assert.ok(rolls["1d10min5"].total >= 5);
assert.equal(rolls["2d10cf"].total, rolls["2d10cf"].faces.filter(x => x === 1).length);
result.rolls = Object.fromEntries(Object.entries(rolls).map(([f, r]) => [f, r.total]));

/* 2. A dice card */
const card = await page.evaluate(async () => {
  const before = document.querySelectorAll("#chat .chat-message, #chat li.message, #chat [data-message-id]").length;
  const r = await new Roll("5d10cs>=6").evaluate();
  const m = await ChatMessage.create({content: `<p>Parity 1: ${r.total} successes</p>`, rolls: [r], sound: CONFIG.sounds.dice, speaker: {alias: "Parity 1"}});
  await new Promise(res => setTimeout(res, 500));
  const after = document.querySelectorAll("#chat .chat-message, #chat li.message, #chat [data-message-id]").length;
  return {id: m?.id ?? null, sound: m?.sound ?? null, shown: after > before || !!document.querySelector(`#chat [data-message-id="${m?.id}"]`),
    text: document.querySelector("#chat")?.innerText.includes("Parity 1:") ?? false, soundsKeys: Object.keys(CONFIG.sounds)};
});
assert.ok(card.id, "the dice card is made");
assert.ok(card.shown && card.text, "the dice card shows in the chat log");
assert.deepEqual(["combat", "dice", "lock", "notification"].filter(k => card.soundsKeys.includes(k)), ["combat", "dice", "lock", "notification"]);
result.card = card;

/* 3. The HUD's conditions */
const where = await page.evaluate(async () => {
  // A token linked to its actor, so the condition lands on the actor in actors.json
  const linked = t => t.actor && t._source.actorLink;
  const s = (canvas.scene?.tokens?.some(linked) ? canvas.scene : null) ?? game.scenes.find(x => x.tokens?.some(linked));
  if ( canvas.scene !== s ) await canvas.draw(s);
  await new Promise(res => setTimeout(res, 1500));
  const t = canvas.tokens.placeables.find(p => linked(p.document));
  for ( const e of [...t.actor.effects].filter(e => e.statuses?.has?.("prone")) ) await e.delete();
  // Put the token in the middle of the map, clear of the panels, then aim at its centre
  const cx = t.document._source.x + t.w / 2, cy = t.document._source.y + t.h / 2;
  canvas.pan({x: cx, y: cy, scale: 1});
  await new Promise(res => setTimeout(res, 300));
  const rect = canvas.app.view.getBoundingClientRect();
  const g = canvas.stage.toGlobal({x: cx, y: cy});
  return {scene: s.name, token: t.name, actor: t.actor.id, x: rect.left + g.x, y: rect.top + g.y};
});
await page.mouse.click(where.x, where.y, {button: "right"});
await page.waitForTimeout(500);
await page.screenshot({path: join(ROOT, "hud-open.png")});
await page.waitForSelector("#token-hud [data-action=effects]", {timeout: 10000});
await page.click("#token-hud [data-action=effects]");
await page.waitForSelector("#token-hud .status-effects.active [data-status-id=prone]", {timeout: 10000});
await page.screenshot({path: join(ROOT, "hud-palette.png")});
await page.click("#token-hud [data-status-id=prone]");
await page.waitForFunction(id => game.actors.get(id)?.statuses?.has("prone"), where.actor, {timeout: 10000});
const on = await page.evaluate(async id => {
  const a = game.actors.get(id), t = canvas.tokens.placeables.find(p => p.actor?.id === id);
  await game.wodxStandIn.flush();
  return {statuses: [...a.statuses], has: t.document.hasStatusEffect("prone"), shown: !!document.querySelector("#token-hud [data-status-id=prone].active")};
}, where.actor);
assert.ok(on.has, "the token's actor is prone");
assert.ok(on.shown, "the palette shows prone as on");
const saved = JSON.parse(readFileSync(join(WORLD, "actors.json"), "utf8")).find(a => a._id === where.actor);
assert.ok(saved.effects.some(e => (e.statuses ?? []).includes("prone")), "the condition is saved in the world folder");
await page.screenshot({path: join(ROOT, "hud-prone-on.png")});
await page.click("#token-hud [data-status-id=prone]");
await page.waitForFunction(id => !game.actors.get(id)?.statuses?.has("prone"), where.actor, {timeout: 10000});
result.hud = {scene: where.scene, token: where.token, on: on.statuses};

/* 4. The statuses the modules turn on by name */
const named = await page.evaluate(async id => {
  const ids = ["dead", "prone", "invisible", "unconscious", "sleep", "disease", "wodx-drained", "wodx-dazed", "wodx-branded", "net-deck-dead"];
  const a = game.actors.get(id), out = {};
  for ( const s of ids ) {
    if ( !CONFIG.statusEffects.some(e => e.id === s) ) { out[s] = "not registered"; continue; }
    await a.toggleStatusEffect(s, {active: true, overlay: s === "dead"});
    const set = a.statuses.has(s);
    await a.toggleStatusEffect(s, {active: false});
    out[s] = set && !a.statuses.has(s) ? "toggles" : "did not apply";
  }
  return out;
}, where.actor);
for ( const s of ["dead", "prone", "invisible", "unconscious", "sleep", "disease"] ) assert.equal(named[s], "toggles", s);
for ( const [s, v] of Object.entries(named) ) assert.notEqual(v, "did not apply", s);
result.named = named;

/* 5. The keyboard */
await page.mouse.click(5, 450);
await page.keyboard.down("Shift");
const held = await page.evaluate(() => game.keyboard.isModifierActive(KeyboardManager.MODIFIER_KEYS.SHIFT));
await page.keyboard.up("Shift");
const let_ = await page.evaluate(() => game.keyboard.isModifierActive("Shift"));
assert.equal(held, true, "Shift held is seen");
assert.equal(let_, false, "Shift let go is seen");
result.keyboard = {held, letGo: let_};

await game_flush();
async function game_flush() { await page.evaluate(() => game.wodxStandIn.flush()); }
await app.close();

result.failedRequests = [...new Set(failed)];
assert.deepEqual(errors, [], `no console or page errors:\n${errors.join("\n")}`);
result.seconds = Math.round((Date.now() - started) / 1000);
console.log(JSON.stringify(result, null, 1));
console.log("parity1: PASS");
