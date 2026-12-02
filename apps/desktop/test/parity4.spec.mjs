/**
 * Parity phase 4 (combat, macros, roll tables, chat commands and pop-outs, region behaviours), run by Playwright's
 * Electron driver:
 *  1. combat: two tokens put into combat from the token HUD, the tracker tab rolls initiative for all (the system's
 *     formula), begins combat, steps through turns and into round 2, and ends the encounter;
 *  2. macros: a macro dragged from the macros directory onto the hotbar runs from its slot and from the number key,
 *     and opens on its own sheet from the directory;
 *  3. roll tables: a table's sheet rolls it into a chat card, and a world macro's draw({displayChat: false}) works;
 *  4. chat: /r 5d10cs>=6 counts successes into a card, /gmr whispers it to the Storyteller, /me emotes; a message
 *     pops out into its own window from its right-click menu; a sidebar tab pops out into a window;
 *  5. regions: a token moving into a region with displayScrollingText shows its words (once), one with pauseGame
 *     pauses the game, and adjustDarknessLevel redraws the darkness;
 *  6. no console errors and no page errors, apart from the 404s phase 4 allows and the offline app refusing web
 *     pictures.
 * Usage: node test/parity4.spec.mjs [runLabel]. Its folders go in ../../../parity4-test (WODX_PARITY4_DIR to change).
 * With WODX_PARITY4_SOURCE set to a world folder (and WODX_DATA_DIR to its Foundry data folder), a copy of that world
 * is played instead (its own macros, tables and region behaviours are used too); the source folder is only read.
 */
import assert from "node:assert/strict";
import {_electron as electron} from "playwright";
import {fileURLToPath} from "node:url";
import {dirname, join, resolve} from "node:path";
import {rmSync, mkdirSync, writeFileSync, cpSync} from "node:fs";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = process.env.WODX_PARITY4_DIR || resolve(APP, "..", "..", "..", "parity4-test");
const WORLD = join(ROOT, "world");
const SOURCE = process.env.WODX_PARITY4_SOURCE || null;
const label = process.argv[2] ?? "run";
// (wodx-kits: optional sound kits a module checks for with a HEAD request; this PC may not have them)
const EXPECTED_404 = /\/worlds\/[^/]+\/wodx-sprites\/(manifest|request|status)\.json|^wodx:\/\/app\/wodx-assets\/|^wodx:\/\/app\/wodx-kits\//;
const OFFLINE_PICTURE = /Loading the image 'https?:\/\/[^']+' violates the following Content Security Policy directive: "img-src/;

const started = Date.now();
const errors = [];
process.on("exit", code => { if ( code && errors.length ) console.error(errors.join("\n")); });
const result = {label, root: ROOT, source: SOURCE ?? "made-up world"};

rmSync(ROOT, {recursive: true, force: true});
mkdirSync(ROOT, {recursive: true});
const id = n => `P4${String(n).padStart(14, "0")}`;
if ( SOURCE ) cpSync(SOURCE, WORLD, {recursive: true});
else {
  mkdirSync(WORLD, {recursive: true});
  writeFileSync(join(WORLD, "world.json"), JSON.stringify({id: "parity4-test", title: "Parity 4 test", flags: {wodx: {phase: 7}}, activeModules: []}));
  writeFileSync(join(WORLD, "actors.json"), JSON.stringify([
    {_id: id(1), name: "Ivo", type: "Mortal", system: {}, items: [], effects: [], prototypeToken: {name: "Ivo", actorLink: true}},
    {_id: id(2), name: "Ruth", type: "Mortal", system: {}, items: [], effects: [], prototypeToken: {name: "Ruth", actorLink: true}}]));
  writeFileSync(join(WORLD, "tables.json"), JSON.stringify([{_id: id(5), name: "Weather", formula: "1d2", replacement: true,
    results: [{_id: id(6), text: "Rain", range: [1, 1]}, {_id: id(7), text: "Fog", range: [2, 2]}]}]));
  writeFileSync(join(WORLD, "scenes.json"), JSON.stringify([{_id: id(4), name: "Ferry", active: true, navigation: true, width: 1600, height: 1000, padding: 0,
    background: {src: null}, grid: {size: 100, type: 1}, tokenVision: false, environment: {darknessLevel: 0.6},
    tokens: [{_id: id(8), name: "Ivo", actorId: id(1), actorLink: true, x: 100, y: 100, width: 1, height: 1, texture: {src: null}},
      {_id: id(9), name: "Ruth", actorId: id(2), actorLink: true, x: 300, y: 100, width: 1, height: 1, texture: {src: null}}],
    regions: [
      {_id: id(10), name: "Bed", shapes: [{type: "rectangle", x: 800, y: 0, width: 300, height: 300}], elevation: {bottom: null, top: null},
        behaviors: [{_id: id(11), type: "displayScrollingText", name: "", disabled: false, system: {events: ["tokenAnimateIn"], text: "A narrow bed.", color: "#e8d9b0", visibility: 2, once: true}}]},
      {_id: id(12), name: "Gate", shapes: [{type: "rectangle", x: 800, y: 500, width: 300, height: 300}], elevation: {bottom: null, top: null},
        behaviors: [{_id: id(13), type: "pauseGame", name: "", disabled: false, system: {once: false}}]},
      {_id: id(14), name: "Cellar", shapes: [{type: "rectangle", x: 0, y: 500, width: 300, height: 300}], elevation: {bottom: null, top: null},
        behaviors: [{_id: id(15), type: "adjustDarknessLevel", name: "", disabled: false, system: {mode: 2, modifier: 0.5}}]}],
    walls: [], lights: [], notes: [], sounds: [], drawings: [], templates: [], tiles: []}]));
  writeFileSync(join(WORLD, "settings.json"), JSON.stringify({"worldofdarkness.worldVersion": "7.3.2", "worldofdarkness.readmessage01": true}));
}

const env = {...process.env, WODX_WORLD_DIR: WORLD};
if ( !SOURCE ) delete env.WODX_DATA_DIR;
const app = await electron.launch({args: [APP], env, timeout: 60000});
const page = await app.firstWindow();
await page.setViewportSize({width: 1500, height: 950}).catch(() => {});
let lastFailed = null;
page.on("response", r => { if ( r.status() >= 400 ) lastFailed = r.url(); });
page.on("console", msg => {
  if ( msg.type() !== "error" ) return;
  const text = msg.text();
  const url = msg.location()?.url ?? lastFailed ?? "";
  if ( /Failed to load resource/.test(text) && EXPECTED_404.test(url) ) return;
  if ( OFFLINE_PICTURE.test(text) ) return;
  errors.push(`[console] ${text.slice(0, 400)} ${url}`);
});
page.on("pageerror", err => errors.push(`[pageerror] ${err.message}`));
await page.waitForFunction(() => window.wodxTrial && ("ready" in window.wodxTrial), null, {timeout: 180000});
const state = await page.evaluate(() => ({ready: window.wodxTrial.ready, error: window.wodxTrial.error ?? null}));
if ( !state.ready ) throw new Error(`The app did not start: ${state.error}`);
await page.evaluate(() => document.querySelectorAll("#notifications li").forEach(n => n.remove()));
const shot = name => page.screenshot({path: join(ROOT, `${name}.png`)});
const closeAll = () => page.evaluate(async () => { for ( const a of [...foundry.applications.instances.values()] ) await a.close(); for ( const w of Object.values(ui.windows) ) await w.close(); });

/* 1. Combat */
// A world with WoDX Combat's turn conductor on moves turns on by itself (a Storyteller's character acts and ends its
// turn): it is set off on this copy while the tracker's own buttons are checked, and back after
// (WoDX Solo sets its solo preset again 3 seconds after the world is ready, the conductor with it: that is waited out)
const conductorWas = await page.evaluate(async () => {
  if ( !game.settings.settings.has("wodx-combat.turnConductor") ) return null;
  if ( game.modules.get("wodx-solo")?.active ) await new Promise(r => setTimeout(r, 4000));
  const was = game.settings.get("wodx-combat", "turnConductor");
  await game.settings.set("wodx-combat", "turnConductor", "off");
  return was;
});
// A scene with two actor tokens, on screen
const where = await page.evaluate(async () => {
  const s = (canvas.scene?.tokens?.filter(t => t.actor).length >= 2 ? canvas.scene : null) ?? game.scenes.find(x => x.tokens.filter(t => t.actor).length >= 2);
  if ( canvas.scene !== s ) await canvas.draw(s);
  await new Promise(r => setTimeout(r, 1500));
  for ( const c of [...game.combats] ) await c.delete();
  return {scene: s.name, tokens: s.tokens.filter(t => t.actor).slice(0, 2).map(t => t.id)};
});
for ( const tid of where.tokens ) {
  const p = await page.evaluate(async id => {
    const t = canvas.tokens.get(id);
    // A token on another level of the scene (a twin in the Penumbra) is clicked on its own level
    const lv = t.document._source.level;
    if ( !t.visible && lv && canvas.viewLevel ) { await canvas.viewLevel(lv); await new Promise(r => setTimeout(r, 300)); }
    const cx = t.document._source.x + t.w / 2, cy = t.document._source.y + t.h / 2;
    canvas.pan({x: cx, y: cy, scale: 1});
    const r = canvas.app.view.getBoundingClientRect(), g = canvas.stage.toGlobal({x: cx, y: cy});
    return {x: r.left + g.x, y: r.top + g.y};
  }, tid);
  await page.waitForTimeout(200);
  await page.mouse.click(p.x, p.y, {button: "right"});
  await page.waitForSelector("#token-hud [data-action=combat]");
  await page.click("#token-hud [data-action=combat]");
  await page.waitForFunction(id => !!canvas.tokens.get(id)?.document?.inCombat, tid);
  await page.keyboard.press("Escape");
  await page.evaluate(() => canvas.tokens.hud.close());
}
await page.click("#sidebar-tabs [data-tab=combat]");
await page.waitForSelector("#combat .combatant");
const tracked = await page.evaluate(() => [...document.querySelectorAll("#combat .combatant .name")].map(e => e.textContent));
assert.equal(tracked.length, 2, "both tokens are in the tracker");
await page.click("#combat [data-action=rollAll]");
await page.waitForFunction(() => game.combat.combatants.contents.every(c => c.initiative !== null));
await page.click("#combat [data-action=startCombat]");
await page.waitForFunction(() => game.combat.started);
await page.waitForSelector("#combat .combatant.active");
const first = await page.evaluate(() => ({round: game.combat.round, current: game.combat.combatant.name, highest: game.combat.turns[0].name,
  shown: document.querySelector("#combat .combatant.active .name")?.textContent}));
assert.equal(first.current, first.highest, "the highest initiative acts first");
assert.equal(first.shown, first.current, "the tracker marks whose turn it is");
// (in a real world a module may move a Storyteller's character on by itself as well, so there "at least" is checked)
const exact = !SOURCE;
await page.click("#combat [data-action=nextTurn]");
await page.waitForFunction(exact => exact ? game.combat.turn === 1 && game.combat.round === 1 : game.combat.turn === 1 || game.combat.round > 1, exact);
await page.click("#combat [data-action=nextTurn]");
await page.waitForFunction(exact => exact ? game.combat.round === 2 && game.combat.turn === 0 : game.combat.round >= 2, exact);
await shot("combat-tracker");
const combatResult = await page.evaluate(() => ({round: game.combat.round, turn: game.combat.turn, inits: game.combat.turns.map(c => c.initiative)}));
await page.click('#combat button[data-action=endCombat]');
await page.click(".dialog button[data-action=yes]");
await page.waitForFunction(() => !game.combat);
result.combat = {...where, tracked, first, after: combatResult};
if ( conductorWas !== null ) await page.evaluate(was => game.settings.set("wodx-combat", "turnConductor", was), conductorWas);
result.combat.conductorWas = conductorWas;

// A click straight after the map moves, before PixiJS draws a frame, still finds the token (the drawing is held back
// here so the click always comes first; the phase 5 check missed one in seven)
const unrendered = await page.evaluate(async id => {
  const t = canvas.tokens.get(id);
  const lv = t.document._source.level;
  if ( !t.visible && lv && canvas.viewLevel ) { await canvas.viewLevel(lv); await new Promise(r => setTimeout(r, 300)); }
  const cx = t.document._source.x + t.w / 2, cy = t.document._source.y + t.h / 2;
  // The last frame drawn shows the map well away from the token (so its old place on screen cannot be where it is now)
  canvas.pan({x: cx + 2000, y: cy + 2000, scale: 1});
  canvas.app.render();
  canvas.app.ticker.stop();
  canvas.tokens.releaseAll();
  canvas.pan({x: cx - 250, y: cy - 150, scale: 1});
  const r = canvas.app.view.getBoundingClientRect(), g = canvas.stage.toGlobal({x: cx, y: cy});
  return {x: r.left + g.x, y: r.top + g.y};
}, where.tokens[0]);
let controlledNow = false;
try {
  await page.mouse.click(unrendered.x, unrendered.y);
  controlledNow = await page.evaluate(id => canvas.tokens.controlled.map(t => t.id).includes(id), where.tokens[0]);
} finally {
  await page.evaluate(() => canvas.app.ticker.start());
}
assert.equal(controlledNow, true, "a click before the next frame controls the token");
await page.waitForTimeout(400);
result.combat.clickBeforeFrame = controlledNow;

// Review 12: a popped-out tracker follows the encounter
const popTracker = await page.evaluate(async () => {
  const c = await Combat.implementation.create({scene: canvas.scene.id, active: true});
  const t = canvas.scene.tokens.find(x => x.actor);
  await c.createEmbeddedDocuments("Combatant", [{tokenId: t.id, sceneId: canvas.scene.id, actorId: t._source.actorId}]);
  const app = foundry.applications.sidebar.AbstractSidebarTab.popOut("combat");
  await new Promise(r => setTimeout(r, 800));
  await c.combatants.contents[0].update({initiative: 17});
  await new Promise(r => setTimeout(r, 600));
  const shown = document.querySelector("#combat-popout .token-initiative")?.textContent.trim();
  await app.close();
  await c.delete();
  return shown;
});
assert.equal(popTracker, "17", "the popped-out tracker shows the new initiative");
result.popTracker = popTracker;

/* 2. Macros and the hotbar */
const macroId = await page.evaluate(async () => {
  const m = await Macro.create({name: "Parity 4 macro", type: "script", command: "window.__p4m = (window.__p4m ?? 0) + 1; return window.__p4m;"});
  await ui.sidebar.changeTab("macros", "primary");
  return m.id;
});
await page.waitForSelector(`#macros [data-entry-id="${macroId}"]`);
await page.evaluate(async mid => {
  const li = document.querySelector(`#macros [data-entry-id="${mid}"]`);
  const dt = new DataTransfer();
  li.dispatchEvent(new DragEvent("dragstart", {bubbles: true, cancelable: true, dataTransfer: dt}));
  const slot = document.querySelector('#hotbar [data-slot="2"]');
  slot.dispatchEvent(new DragEvent("dragover", {bubbles: true, cancelable: true, dataTransfer: dt}));
  slot.dispatchEvent(new DragEvent("drop", {bubbles: true, cancelable: true, dataTransfer: dt}));
}, macroId);
await page.waitForFunction(mid => game.user.hotbar[2] === mid, macroId);
await page.waitForSelector('#hotbar [data-slot="2"].full');
await page.click('#hotbar [data-slot="2"]');
await page.waitForFunction(() => window.__p4m === 1);
await page.mouse.click(700, 400);
await page.keyboard.press("Digit2");
await page.waitForFunction(() => window.__p4m === 2);
await page.click(`#macros [data-entry-id="${macroId}"] .entry-name`);
await page.waitForSelector(".macro-config textarea[name=command]");
await shot("hotbar-and-macro");
await closeAll();
result.macros = {slot: 2, ranFromSlot: true, ranFromKey: true, sheet: "MacroConfig"};

/* 3. Roll tables */
const tableId = await page.evaluate(async () => { await ui.sidebar.changeTab("tables", "primary"); return game.tables.contents[0].id; });
// From the directory when the table is in view (a world keeps most tables in folders), else from its sheet
const tableVisible = await page.evaluate(id => !!document.querySelector(`#tables [data-entry-id="${id}"]`)?.offsetParent, tableId);
if ( tableVisible ) await page.click(`#tables [data-entry-id="${tableId}"] .entry-name`);
else await page.evaluate(id => game.tables.get(id).sheet.render(true), tableId);
await page.waitForSelector(".roll-table-sheet button[data-action=draw]");
const before = await page.evaluate(() => game.messages.size);
await page.click(".roll-table-sheet button[data-action=draw]");
await page.waitForFunction(b => game.messages.size > b, before);
const tableCard = await page.evaluate(() => ({flavor: game.messages.contents.at(-1)._source.flavor, results: document.querySelectorAll("#chat-log .chat-message:last-child .table-result").length}));
assert.match(tableCard.flavor, /from the .* table/);
assert.ok(tableCard.results >= 1, "the card shows the result");
const quietDraw = await page.evaluate(async id => { const r = await game.tables.get(id).draw({displayChat: false}); return {n: r.results.length, words: r.results[0]?.description || r.results[0]?.text || r.results[0]?.name}; }, tableId);
assert.ok(quietDraw.n >= 1 && quietDraw.words, "a macro's quiet draw gets the result's words");
await closeAll();
result.tables = {card: tableCard, quietDraw};

/* 4. Chat commands and pop-outs */
await page.evaluate(() => ui.sidebar.changeTab("chat", "primary"));
const sendLine = async text => { await page.fill("#chat-message", text); await page.press("#chat-message", "Enter"); await page.waitForTimeout(500); };
const n0 = await page.evaluate(() => game.messages.size);
await sendLine("/r 5d10cs>=6 # Parity 4 roll");
await sendLine("/gmr 1d10");
await sendLine("/me stretches");
const chat = await page.evaluate(n => game.messages.contents.slice(n).map(m => ({rolls: m.rolls?.length ?? 0, total: m.rolls?.[0]?.total ?? null,
  faces: m.rolls?.[0]?.dice?.[0]?.results?.map(r => r.result) ?? [], whisper: (m._source.whisper ?? []).length, flavor: m._source.flavor ?? null, content: m._source.content})), n0);
assert.equal(chat.length, 3, "three lines, three messages");
assert.equal(chat[0].total, chat[0].faces.filter(f => f >= 6).length, "/r counts successes");
assert.match(chat[0].flavor, /Parity 4 roll/);
assert.ok(chat[1].rolls === 1 && chat[1].whisper > 0, "/gmr whispers to the Storyteller");
assert.match(chat[2].content, /stretches/);
// Review 13: a whisper with no words is refused, not posted to everyone
const n1 = await page.evaluate(() => game.messages.size);
await sendLine("/w Somebody");
assert.equal(await page.evaluate(() => game.messages.size), n1, "a whisper with nothing to say posts nothing");
// A message pops out from its menu
await page.click("#chat-log .chat-message:last-child", {button: "right"});
await page.waitForSelector("#context-menu");
await page.click('#context-menu .context-item:has-text("Pop Out")');
await page.waitForSelector(".chat-popout .chat-message");
// A sidebar tab pops out
await page.click("#sidebar-tabs [data-tab=actors]", {button: "right"});
await page.waitForSelector("#context-menu");
await page.click('#context-menu .context-item:has-text("Pop Out")');
await page.waitForSelector("#actors-popout .directory-item");
const popped = await page.evaluate(() => ({chat: !!document.querySelector(".chat-popout"), actors: document.querySelectorAll("#actors-popout .directory-item").length}));
await shot("pop-outs");
await closeAll();
// The sidebar's own Actors tab still opens where it was (it draws the first time it is shown)
const stillSidebar = await page.evaluate(async () => { await ui.sidebar.changeTab("actors", "primary"); return !!document.querySelector("#sidebar-content > #actors.active .directory-item"); });
assert.ok(stillSidebar, "closing the pop-out leaves the sidebar's own tab");
result.chat = {commands: chat.map(c => ({rolls: c.rolls, whisper: c.whisper})), popped};

/* 5. Regions */
const regions = await page.evaluate(async () => {
  const out = {};
  const scene = canvas.scene;
  const byType = type => scene.regions.find(r => r.behaviors.some(b => b._source.type === type && !b._source.disabled));
  const tok = scene.tokens.find(t => t.actor);
  const centreTo = async (region, extra = {}) => {
    const b = region.bounds, size = scene._source.grid?.size ?? 100;
    await tok.update({x: Math.round(b.x + b.width / 2 - size / 2), y: Math.round(b.y + b.height / 2 - size / 2), ...extra});
    await new Promise(r => setTimeout(r, 600));
  };
  // Scrolling text: the words float up, once
  const text = byType("displayScrollingText");
  if ( text ) {
    const said = [];
    const was = canvas.interface.createScrollingText;
    canvas.interface.createScrollingText = (o, c, opts) => { said.push(String(c)); return was(o, c, opts); };
    const b = text.behaviors.find(x => x._source.type === "displayScrollingText");
    const events = b._source.system?.events ?? [];
    const away = {x: 0, y: 0};
    await tok.update(away); await new Promise(r => setTimeout(r, 300));
    await centreTo(text);
    canvas.interface.createScrollingText = was;
    out.scrollingText = {events, said, once: !!b._source.system?.once, disabledAfter: !!b._source.disabled};
  }
  // Pause: a token that moves in pauses the game (the Storyteller's own NPC excepted)
  const pause = byType("pauseGame");
  if ( pause ) {
    game.paused = false;
    const owned = tok.actor.hasPlayerOwner;
    await tok.update({x: 0, y: 0}); await new Promise(r => setTimeout(r, 300));
    await centreTo(pause);
    out.pause = {paused: game.paused, playerToken: owned};
    game.togglePause(false);
  }
  // Darkness: the region's adjustment is drawn with the map's darkness
  const dark = byType("adjustDarknessLevel");
  if ( dark ) {
    let refreshed = 0;
    const L = canvas.lightingManager, was = L.refresh.bind(L);
    L.refresh = (...a) => { refreshed++; return was(...a); };
    const b = dark.behaviors.find(x => x._source.type === "adjustDarknessLevel");
    await b.update({disabled: true}); await b.update({disabled: false});
    await new Promise(r => setTimeout(r, 300));
    L.refresh = was;
    out.darkness = {refreshed, mode: b._source.system?.mode, modifier: b._source.system?.modifier};
  }
  return out;
});
if ( regions.scrollingText ) {
  if ( regions.scrollingText.events.some(e => ["tokenAnimateIn", "tokenMoveIn", "tokenEnter"].includes(e)) ) assert.ok(regions.scrollingText.said.length >= 1, `the region's words show: ${JSON.stringify(regions.scrollingText)}`);
  if ( regions.scrollingText.once && regions.scrollingText.said.length ) assert.ok(regions.scrollingText.disabledAfter, "once: switched off after it showed");
}
if ( regions.pause && regions.pause.playerToken ) assert.equal(regions.pause.paused, true, "a player's token moving in pauses the game");
if ( regions.pause && !regions.pause.playerToken ) assert.equal(regions.pause.paused, false, "the Storyteller's own token does not pause it");
if ( regions.darkness ) assert.ok(regions.darkness.refreshed >= 2, "the darkness is drawn again when the behaviour is switched");
result.regions = regions;
if ( !SOURCE ) assert.ok(regions.scrollingText && regions.pause && regions.darkness, "the made-up world has all three");

/* A played world: its own table macro and the module's initiative */
if ( SOURCE ) {
  const played = await page.evaluate(async () => {
    const out = {};
    const herd = game.macros.find(m => m.name === "Rothenstein: Herd Donor");
    if ( herd ) { const before = game.messages.size; await herd.execute(); await new Promise(r => setTimeout(r, 500)); out.herdDonor = game.messages.size - before; }
    out.types = Object.keys(CONFIG.RegionBehavior.dataModels).length;
    // One of the world's own scrolling-text regions, on its own scene: its behaviour shows its words for its event
    const scene = game.scenes.find(x => x.regions.some(r => r.behaviors.some(b => b._source.type === "displayScrollingText" && !b._source.disabled)));
    if ( scene ) {
      if ( canvas.scene !== scene ) await canvas.draw(scene);
      await new Promise(r => setTimeout(r, 1500));
      const region = scene.regions.find(r => r.behaviors.some(b => b._source.type === "displayScrollingText" && !b._source.disabled));
      const b = region.behaviors.find(x => x._source.type === "displayScrollingText" && !x._source.disabled);
      const said = [];
      const was = canvas.interface.createScrollingText;
      canvas.interface.createScrollingText = (o, c, opts) => { said.push(String(c)); return was(o, c, opts); };
      const name = (b._source.system?.events ?? [])[0];
      await b.system._handleRegionEvent({name, data: {token: scene.tokens.contents[0] ?? null}, region, behavior: b, user: game.user});
      canvas.interface.createScrollingText = was;
      out.worldScrollingText = {scene: scene.name, region: region.name, event: name, said, text: b._source.system?.text?.slice(0, 60)};
    }
    out.textRegions = game.scenes.contents.reduce((n, s) => n + s.regions.filter(r => r.behaviors.some(b => b._source.type === "displayScrollingText")).length, 0);
    return out;
  });
  result.played = played;
  if ( played.worldScrollingText?.text ) assert.ok(played.worldScrollingText.said.length === 1, `the world's region shows its words: ${JSON.stringify(played.worldScrollingText)}`);
}

await page.evaluate(() => game.wodxStandIn.flush());
await app.close();
assert.deepEqual(errors, [], `no console or page errors:\n${errors.join("\n")}`);
result.seconds = Math.round((Date.now() - started) / 1000);
console.log(JSON.stringify(result, null, 1));
console.log("parity4: PASS");
