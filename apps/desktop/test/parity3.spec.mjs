/**
 * Parity phase 3 (windows and the sidebar), run by Playwright's Electron driver:
 *  1. the sidebar: its tabs, changeSidebarTab, a directory's folders (made, nested, folded), search, a document made,
 *     duplicated and deleted from the right-click menu, and an actor dragged from the directory onto the map;
 *  2. right-click menus: a directory entry's and the scene bar's, with entries added through getActorContextOptions,
 *     getActorDirectoryEntryContext (once, not twice) and getSceneContextOptions;
 *  3. window header controls: an ApplicationV2 sheet's controls menu with a getHeaderControlsActorSheetV2 entry, and a v1
 *     sheet's title bar button from get<Class>HeaderButtons;
 *  4. the settings window lists the config settings by module with their types and the module menus; a setting changed
 *     there is saved and survives a restart; a module switched off in Manage Modules is off after a restart;
 *  5. ui.chat is a ChatLog: renderChatLog fires with the chat box in it, and chat works as before;
 *  6. key actions: a registered key fires its action, and a key set in Configure Controls is saved and fires;
 *  7. the sheet choice window sets flags.core.sheetClass;
 *  8. a tour runs step by step and is saved as done;
 *  9. no console errors and no page errors, apart from the 404s phase 4 allows and the offline app refusing web
 *     pictures (the system's settings tab names one).
 * Usage: node test/parity3.spec.mjs [runLabel]. Its folders go in ../../../parity3-test (WODX_PARITY3_DIR to change).
 * With WODX_PARITY3_SOURCE set to a world folder (and WODX_DATA_DIR to its Foundry data folder), a copy of that world
 * is played instead of the small made-up one, and the WoDX modules' own menu entries and header controls are looked
 * for too; the source folder is only read.
 */
import assert from "node:assert/strict";
import {_electron as electron} from "playwright";
import {fileURLToPath} from "node:url";
import {dirname, join, resolve} from "node:path";
import {rmSync, mkdirSync, writeFileSync, readFileSync, cpSync} from "node:fs";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = process.env.WODX_PARITY3_DIR || resolve(APP, "..", "..", "..", "parity3-test");
const WORLD = join(ROOT, "world");
const SOURCE = process.env.WODX_PARITY3_SOURCE || null;
const label = process.argv[2] ?? "run";
const EXPECTED_404 = /\/worlds\/[^/]+\/wodx-sprites\/(manifest|request|status)\.json|^wodx:\/\/app\/wodx-assets\//;
// The app is offline: a web picture a package names is refused by the page's content rules, and says so
const OFFLINE_PICTURE = /Loading the image 'https?:\/\/[^']+' violates the following Content Security Policy directive: "img-src/;

const started = Date.now();
const errors = [];
process.on("exit", code => { if ( code && errors.length ) console.error(errors.join("\n")); });
const result = {label, root: ROOT, source: SOURCE ?? "made-up world"};

rmSync(ROOT, {recursive: true, force: true});
mkdirSync(ROOT, {recursive: true});
if ( SOURCE ) cpSync(SOURCE, WORLD, {recursive: true});
else {
  mkdirSync(WORLD, {recursive: true});
  const id = n => `P3${String(n).padStart(14, "0")}`;
  writeFileSync(join(WORLD, "world.json"), JSON.stringify({id: "parity3-test", title: "Parity 3 test", flags: {wodx: {phase: 7}},
    activeModules: ["wodx-rules", "wodx-chronicle", "wodx-voices"]}));
  writeFileSync(join(WORLD, "actors.json"), JSON.stringify([
    {_id: id(1), name: "Ivo the ferryman", type: "Mortal", system: {}, items: [], effects: [], prototypeToken: {name: "Ivo the ferryman", actorLink: true}},
    {_id: id(2), name: "Ruth", type: "PC", system: {}, items: [{_id: id(9), name: "Lantern", type: "Item", system: {}, effects: []}], effects: []}]));
  writeFileSync(join(WORLD, "items.json"), JSON.stringify([{_id: id(3), name: "Rope", type: "Item", system: {}, effects: []}]));
  writeFileSync(join(WORLD, "scenes.json"), JSON.stringify([{_id: id(4), name: "Ferry", active: true, navigation: true, width: 1200, height: 800, padding: 0,
    background: {src: null}, grid: {size: 100, type: 1}, tokenVision: false, tokens: [], walls: [], lights: [], notes: [], sounds: [], regions: [], drawings: [], templates: [], tiles: []}]));
  writeFileSync(join(WORLD, "settings.json"), JSON.stringify({"worldofdarkness.worldVersion": "7.3.2", "worldofdarkness.readmessage01": true}));
}
// A file with a space in its name, for the file listing (review 15)
writeFileSync(join(WORLD, "p3 notes.txt"), "a note");

async function launch(tag) {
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
    // The error the review 11 check asks for on purpose (a pack name used twice)
    if ( /The pack could not be made: The world already has a compendium pack named/.test(text) ) return;
    errors.push(`[${tag} console] ${text.slice(0, 400)} ${url}`);
  });
  page.on("pageerror", err => errors.push(`[${tag} pageerror] ${err.message}`));
  await page.waitForFunction(() => window.wodxTrial && ("ready" in window.wodxTrial), null, {timeout: 180000});
  const state = await page.evaluate(() => ({ready: window.wodxTrial.ready, error: window.wodxTrial.error ?? null}));
  if ( !state.ready ) throw new Error(`The app did not start: ${state.error}`);
  await page.evaluate(() => document.querySelectorAll("#notifications li").forEach(n => n.remove()));
  return {app, page};
}
const shot = (page, name) => page.screenshot({path: join(ROOT, `${name}.png`)});
// A selector, with an optional :has-text("...") at the end as Playwright writes it, read in the page
const visible = (page, sel) => page.evaluate(full => {
  const m = full.match(/^(.*):has-text\("(.*)"\)$/);
  const s = m ? m[1] : full, text = m ? m[2] : null;
  const e = [...document.querySelectorAll(s)].find(x => x.offsetParent && (!text || x.textContent.trim() === text || x.textContent.includes(text))); if ( !e ) return null; e.scrollIntoView({block: "nearest"}); const r = e.getBoundingClientRect(); return {x: r.x + Math.min(30, r.width / 2), y: r.y + r.height / 2};
}, sel);
const rightClick = async (page, sel) => { const p = await visible(page, sel); assert.ok(p, `${sel} is on the page`); await page.mouse.click(p.x, p.y, {button: "right"});
  try { await page.waitForSelector("#context-menu", {timeout: 5000}); }
  catch (err) { await shot(page, "fail-context-menu"); console.error("right-click at", p, await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.outerHTML?.slice(0, 300), [p.x, p.y])); throw err; } return page.evaluate(() => [...document.querySelectorAll("#context-menu .context-item")].map(e => e.textContent.trim())); };
const menuClick = async (page, name) => { await page.click(`#context-menu .context-item:has-text("${name}")`); };

let {app, page} = await launch("first");

/* 1. The sidebar */
const tabs = await page.evaluate(async () => {
  const changed = [];
  Hooks.on("changeSidebarTab", a => changed.push(a.tabName ?? a.id));
  const ids = [...document.querySelectorAll("#sidebar-tabs [data-tab]")].map(b => b.dataset.tab);
  for ( const t of ["actors", "items", "journal", "scenes", "tables", "cards", "macros", "playlists", "compendium", "settings", "chat"] ) await ui.sidebar.changeTab(t, "primary");
  return {ids, active: ui.sidebar.activeTab, changed, chatInside: !!document.querySelector("#sidebar #chat #chat-log"), apps: ["actors", "items", "journal", "scenes", "tables", "cards", "macros", "playlists", "compendium", "settings"].every(t => ui[t]?.rendered)};
});
assert.deepEqual(tabs.ids, ["chat", "combat", "scenes", "actors", "items", "journal", "tables", "cards", "macros", "playlists", "compendium", "settings"]);
assert.equal(tabs.changed.length, 11, "changeSidebarTab fires for each tab change");
assert.ok(tabs.chatInside && tabs.apps, "every tab draws, and the chat is the chat tab");
result.tabs = tabs.ids;

// Folders: made from the button, nested from the folder's own button, folded and opened
await page.click("#sidebar-tabs [data-tab=actors]");
await page.click("#actors [data-action=createFolder]");
await page.fill(".dialog input[name=name]", "Ferry folk");
await page.click(".dialog button[data-action=ok]");
await page.waitForFunction(() => game.folders.some(f => f.name === "Ferry folk"));
await page.waitForSelector('#actors .folder:has-text("Ferry folk")');
await page.click('#actors .folder:has-text("Ferry folk") [data-action=createSubfolder]');
await page.fill(".dialog input[name=name]", "Boatmen");
await page.click(".dialog button[data-action=ok]");
await page.waitForFunction(() => game.folders.find(f => f.name === "Boatmen")?._source.folder === game.folders.find(f => f.name === "Ferry folk")?.id);
const folderId = await page.evaluate(() => game.folders.find(f => f.name === "Ferry folk").id);
// A document dropped on the folder moves into it
await page.evaluate(async fid => {
  const a = game.actors.contents[0];
  const dt = new DataTransfer();
  dt.setData("text/plain", JSON.stringify({type: "Actor", uuid: a.uuid}));
  const target = document.querySelector(`#actors .folder[data-folder-id="${fid}"]`);
  target.dispatchEvent(new DragEvent("drop", {bubbles: true, cancelable: true, dataTransfer: dt}));
  await new Promise(r => setTimeout(r, 500));
}, folderId);
const moved = await page.evaluate(fid => game.actors.contents[0]._source.folder === fid, folderId);
assert.ok(moved, "an actor dropped on a folder moves into it");
await page.waitForTimeout(200);
const folded = await page.evaluate(fid => {
  const head = () => document.querySelector(`#actors .folder[data-folder-id="${fid}"]`);
  return {open: !head().classList.contains("collapsed")};
}, folderId);
await page.click(`#actors .folder[data-folder-id="${folderId}"] > .folder-header .folder-name`);
await page.waitForTimeout(200);
const foldedAfter = await page.evaluate(fid => document.querySelector(`#actors .folder[data-folder-id="${fid}"]`).classList.contains("collapsed"), folderId);
assert.notEqual(folded.open, !foldedAfter, "a click on a folder folds or opens it");
// Search
const firstName = await page.evaluate(() => game.actors.contents.find(a => !a._source.folder)?.name ?? game.actors.contents[0].name);
await page.fill("#actors input[name=search]", firstName.slice(0, 4));
await page.waitForTimeout(400);
const searched = await page.evaluate(q => [...document.querySelectorAll("#actors .directory-item.document")].map(e => e.textContent.trim()).every(n => n.toLowerCase().includes(q.toLowerCase())), firstName.slice(0, 4));
assert.ok(searched, "the search box keeps only what matches");
await page.fill("#actors input[name=search]", "");
await page.waitForTimeout(400);
// A new document from the button
await page.click("#sidebar-tabs [data-tab=items]");
await page.click("#items [data-action=createEntry]");
await page.fill(".dialog input[name=name]", "Parity 3 cloak");
await page.click(".dialog button[data-action=ok]");
await page.waitForFunction(() => !!game.items.getName("Parity 3 cloak"));
// The new item opens on its sheet: wait for it, then shut it
await page.waitForFunction(() => !!game.items.getName("Parity 3 cloak")?.sheet?.rendered, null, {timeout: 5000}).catch(() => null);
await page.waitForTimeout(300);
await page.evaluate(async () => { for ( const a of [...foundry.applications.instances.values()] ) await a.close(); for ( const w of Object.values(ui.windows) ) await w.close(); });
await page.waitForSelector('#items .document:has-text("Parity 3 cloak")');
// Duplicate and delete from the right-click menu
let menu = await rightClick(page, '#items .document:has-text("Parity 3 cloak")');
assert.ok(menu.includes("Duplicate") && menu.includes("Delete"));
await menuClick(page, "Duplicate");
await page.waitForFunction(() => !!game.items.getName("Parity 3 cloak (Copy)"));
// The system opens a new item's sheet: wait for it, then shut it so the list is in view
await page.waitForFunction(() => [...foundry.applications.instances.values(), ...Object.values(ui.windows)].some(a => a.document?.name === "Parity 3 cloak (Copy)" || a.object?.name === "Parity 3 cloak (Copy)"), null, {timeout: 5000}).catch(() => null);
await page.evaluate(async () => { for ( const a of [...foundry.applications.instances.values()] ) await a.close(); for ( const w of Object.values(ui.windows) ) await w.close(); });
await page.waitForSelector('#items .document:has-text("Parity 3 cloak (Copy)")');
await rightClick(page, '#items .document:has-text("Parity 3 cloak (Copy)")');
await menuClick(page, "Delete");
await page.click(".dialog button[data-action=yes]");
await page.waitForFunction(() => !game.items.getName("Parity 3 cloak (Copy)"));
result.directory = {folders: ["Ferry folk", "Boatmen"], created: "Parity 3 cloak", duplicatedAndDeleted: true};
await shot(page, "sidebar-items");

// An actor dragged from the directory onto the map becomes a token
const dropped = await page.evaluate(async () => {
  await ui.sidebar.changeTab("actors", "primary");
  const a = game.actors.contents.find(x => x.type === "Mortal") ?? game.actors.contents[0];
  const before = canvas.scene?.tokens?.size ?? 0;
  const li = document.querySelector(`#actors [data-entry-id="${a.id}"]`);
  const dt = new DataTransfer();
  li.dispatchEvent(new DragEvent("dragstart", {bubbles: true, cancelable: true, dataTransfer: dt}));
  const view = canvas.app.view, r = view.getBoundingClientRect();
  const at = {clientX: r.left + r.width / 2, clientY: r.top + r.height / 2};
  view.dispatchEvent(new DragEvent("dragover", {bubbles: true, cancelable: true, dataTransfer: dt, ...at}));
  view.dispatchEvent(new DragEvent("drop", {bubbles: true, cancelable: true, dataTransfer: dt, ...at}));
  await new Promise(res => setTimeout(res, 1500));
  return {payload: dt.getData("text/plain"), before, after: canvas.scene?.tokens?.size ?? 0};
});
assert.match(dropped.payload, /"type":"Actor"/);
assert.equal(dropped.after, dropped.before + 1, "the dragged actor is a token on the map");
result.dragToMap = dropped;

/* 2. Right-click menus with module entries */
await page.evaluate(() => {
  Hooks.on("getActorContextOptions", (app, options) => options.push({name: "Parity 3 actor entry", icon: '<i class="fa-solid fa-star"></i>', callback: li => { window.__p3 = li.dataset.entryId; }}));
  // A module answering both hooks with the same entry must show it once
  const twice = (app, options) => options.push({name: "Parity 3 twice", icon: '<i class="fa-solid fa-2"></i>', callback: () => {}});
  Hooks.on("getActorContextOptions", twice);
  Hooks.on("getActorDirectoryEntryContext", twice);
  Hooks.on("getSceneContextOptions", (app, options) => options.push({name: "Parity 3 scene entry", icon: '<i class="fa-solid fa-map"></i>', callback: li => { window.__p3s = li.dataset.entryId ?? li.dataset.sceneId; }}));
});
await page.evaluate(() => ui.actors.render());
await page.waitForTimeout(300);
menu = await rightClick(page, "#actors .directory-item.document");
assert.ok(menu.includes("Parity 3 actor entry"), `the module entry is in the actor menu: ${menu.join(", ")}`);
assert.equal(menu.filter(n => n === "Parity 3 twice").length, 1, "an entry added through both hooks shows once");
await menuClick(page, "Parity 3 actor entry");
assert.ok(await page.evaluate(() => !!game.actors.get(window.__p3)), "the entry's callback gets the right-clicked row");
const navMenu = await rightClick(page, "#navigation [data-scene-id]");
assert.ok(navMenu.includes("Parity 3 scene entry") && navMenu.includes("Configure"), `the scene bar menu: ${navMenu.join(", ")}`);
await page.keyboard.press("Escape");
result.menus = {actor: menu, sceneBar: navMenu};
if ( SOURCE ) {
  // The WoDX modules' own entries
  assert.ok(navMenu.includes("Print the map"), "wodx-atmosphere's scene entry");
  result.moduleSceneEntries = navMenu.filter(n => !["View Scene", "Activate", "Configure", "Toggle Navigation", "Parity 3 scene entry"].includes(n));
}

/* 3. Header controls (V2) and header buttons (v1) */
const headers = await page.evaluate(async () => {
  Hooks.on("getHeaderControlsActorSheetV2", (app, controls) => controls.push({action: "p3", label: "Parity 3 control", icon: "fa-solid fa-star", onClick: () => { window.__p3c = true; }}));
  Hooks.on("getActorSheetHeaderButtons", (sheet, buttons) => buttons.unshift({label: "Parity 3 button", class: "p3-button", icon: "fa-solid fa-star", onclick: () => { window.__p3b = true; }}));
  Hooks.on("getItemSheetHeaderButtons", (sheet, buttons) => buttons.unshift({label: "Parity 3 item button", class: "p3-item-button", icon: "fa-solid fa-star", onclick: () => { window.__p3i = true; }}));
  const out = {};
  const actor = game.actors.find(a => a.type === "PC") ?? game.actors.find(a => a.type === "Vampire") ?? game.actors.contents[0];
  await actor.sheet.render(true);
  await new Promise(r => setTimeout(r, 2500));
  const el = actor.sheet.element instanceof HTMLElement ? actor.sheet.element : actor.sheet.element?.[0];
  out.actorSheet = {cls: actor.sheet.constructor.name, v2: actor.sheet instanceof foundry.applications.api.ApplicationV2,
    buttons: [...el.querySelectorAll(".window-header a.header-button, .window-header button.header-control")].map(b => b.dataset.tooltip || b.getAttribute("aria-label") || b.textContent.trim())};
  const item = game.items.contents[0];
  await item.sheet.render(true);
  await new Promise(r => setTimeout(r, 1500));
  const iel = item.sheet.element instanceof HTMLElement ? item.sheet.element : item.sheet.element?.[0];
  out.itemSheet = {cls: item.sheet.constructor.name, v2: item.sheet instanceof foundry.applications.api.ApplicationV2,
    buttons: [...iel.querySelectorAll(".window-header a.header-button, .window-header button.header-control")].map(b => b.dataset.tooltip || b.getAttribute("aria-label") || b.textContent.trim())};
  out.actorId = actor.id; out.itemId = item.id;
  return out;
});
result.headers = headers;
// Whichever engine each sheet runs on, its module button shows: in the controls menu (V2) or the title bar (v1)
for ( const [which, sheet] of [["actor", headers.actorSheet], ["item", headers.itemSheet]] ) {
  if ( sheet.v2 ) {
    await page.click(`[id$="${which === "actor" ? headers.actorId : headers.itemId}"].application .window-header [data-action=toggleControls]`);
    const items = await page.evaluate(() => [...document.querySelectorAll("menu.controls-dropdown .control-label")].map(e => e.textContent.trim()));
    assert.ok(which === "item" || items.includes("Parity 3 control"), `the ${which} sheet's controls menu has the module control: ${items.join(", ")}`);
    if ( which === "actor" ) { await page.click('menu.controls-dropdown button:has-text("Parity 3 control")'); assert.ok(await page.evaluate(() => window.__p3c)); }
    else await page.keyboard.press("Escape");
  } else {
    const want = which === "actor" ? "Parity 3 button" : "Parity 3 item button";
    assert.ok(sheet.buttons.includes(want), `the ${which} sheet's title bar has the module button: ${sheet.buttons.join(", ")}`);
    // The other sheet may lie over it: the button is clicked where it is
    await page.evaluate(c => document.querySelector(`.window-header a.${c}`).click(), which === "actor" ? "p3-button" : "p3-item-button");
    assert.ok(await page.evaluate(w => (w === "actor" ? window.__p3b : window.__p3i), which));
  }
}
await shot(page, "header-controls");
if ( SOURCE ) {
  const marta = await page.evaluate(async () => {
    const a = game.actors.getName('"Sister" Marta') ?? game.actors.find(x => x.type === "Vampire");
    return [...a.sheet._headerControlButtons()].map(c => c.label);
  });
  for ( const want of ["History", "Print", "Lifepath", "Lasting changes"] ) assert.ok(marta.includes(want), `the WoDX header control ${want} is on the sheet: ${marta.join(", ")}`);
  result.moduleHeaderControls = marta;
}
await page.evaluate(async () => { for ( const a of [...foundry.applications.instances.values()] ) await a.close(); for ( const w of Object.values(ui.windows) ) await w.close(); });

/* 4. The settings window: change a setting; Manage Modules: switch a module off */
const settingsWin = await page.evaluate(async () => {
  await ui.sidebar.changeTab("settings", "primary");
  let fired = 0;
  Hooks.on("renderSettingsConfig", () => fired++);
  document.querySelector("#settings [data-app=configure]").click();
  await new Promise(r => setTimeout(r, 1200));
  const el = document.getElementById("settings-config");
  const kinds = {};
  for ( const g of el.querySelectorAll("[data-kind]") ) kinds[g.dataset.kind] = (kinds[g.dataset.kind] ?? 0) + 1;
  const config = [...game.settings.settings.values()].filter(s => s.config).length;
  // A world setting that takes a box to tick (and needs no reload), changed in the window
  const target = [...game.settings.settings.values()].find(s => s.config && s.scope === "world" && s.type === Boolean && !s.requiresReload && s.namespace !== "core");
  return {fired, sections: [...el.querySelectorAll("section.category h2")].map(h => h.textContent.trim()), rows: el.querySelectorAll("[data-setting-id]").length,
    config, menus: el.querySelectorAll("[data-menu]").length, registeredMenus: game.settings.menus.size, kinds, target: target?.id, before: target ? game.settings.get(target.namespace, target.key) : null};
});
assert.equal(settingsWin.fired, 1, "renderSettingsConfig fires");
assert.equal(settingsWin.rows, settingsWin.config, "every config setting is listed");
assert.equal(settingsWin.menus, settingsWin.registeredMenus, "every module menu is a button");
assert.ok(settingsWin.kinds.boolean && settingsWin.kinds.choices, "boxes and choices are drawn");
assert.ok(settingsWin.target, "a setting to change");
await page.click(`#settings-config [data-setting-id="${settingsWin.target}"] input[type=checkbox]`);
await page.click("#settings-config button[type=submit]");
await page.waitForFunction(([id, before]) => { const [ns, ...k] = id.split("."); return game.settings.get(ns, k.join(".")) === !before; }, [settingsWin.target, settingsWin.before]);
await shot(page, "settings");
// A module menu opens its window
if ( settingsWin.registeredMenus ) {
  const menuOpens = await page.evaluate(async () => {
    const app = new foundry.applications.settings.SettingsConfig();
    await app.render({force: true});
    await new Promise(r => setTimeout(r, 600));
    const before = foundry.applications.instances.size + Object.keys(ui.windows).length;
    app.element.querySelector("[data-action=openMenu]").click();
    await new Promise(r => setTimeout(r, 1500));
    return {before, after: foundry.applications.instances.size + Object.keys(ui.windows).length};
  });
  assert.ok(menuOpens.after > menuOpens.before, "a module menu opens its window");
  await page.evaluate(async () => { for ( const a of [...foundry.applications.instances.values()] ) await a.close(); for ( const w of Object.values(ui.windows) ) await w.close(); });
}
result.settings = settingsWin;

// Manage Modules: wodx-voices off
const voicesOn = await page.evaluate(() => !!game.modules.get("wodx-voices")?.active);
if ( voicesOn ) {
  await page.evaluate(() => document.querySelector("#settings [data-app=modules]").click());
  await page.waitForSelector("#module-management [data-module-id=wodx-voices] input");
  await page.click("#module-management [data-module-id=wodx-voices] input");
  await page.click("#module-management button[type=submit]");
  await page.click('.dialog button[data-action=no]');
  const saved = JSON.parse(readFileSync(join(WORLD, "world.json"), "utf8"));
  assert.ok(!saved.activeModules.includes("wodx-voices"), "world.json no longer lists wodx-voices");
}

/* 5. The chat log */
const chat = await page.evaluate(async () => {
  let n = 0, hadBox = false;
  Hooks.on("renderChatLog", (app, html) => { n++; hadBox = !!(html instanceof HTMLElement ? html : html?.[0])?.querySelector("#chat-message"); });
  await ui.chat.render();
  const before = game.messages.size;
  await ui.chat.processMessage("Parity 3 says hello");
  return {cls: ui.chat.constructor.name, fired: n, hadBox, posted: game.messages.size - before, shown: document.querySelector("#chat #chat-log")?.innerText.includes("Parity 3 says hello")};
});
assert.equal(chat.cls, "ChatLog");
assert.ok(chat.fired >= 1 && chat.hadBox, "renderChatLog fires with the chat box in it");
assert.ok(chat.posted === 1 && chat.shown, "chat works as before");
result.chat = chat;

/* 6. Key actions */
const keys = await page.evaluate(() => {
  window.__keys = [];
  const kb = game.keybindings;
  // A test action with a default key, and a WoDX action with none (to be set in Configure Controls)
  kb.register("parity3", "ping", {name: "Parity 3 ping", editable: [{key: "KeyP", modifiers: ["Control", "Alt"]}], onDown: () => { window.__keys.push("ping"); return true; }});
  const clock = kb.actions.get("wodx-chronicle.clock");
  if ( clock ) { const was = clock.onDown; clock.onDown = ctx => { window.__keys.push("clock"); try { was?.(ctx); } catch (e) { /* the window may need more */ } return true; }; }
  return {registered: [...kb.actions.keys()].length, clock: !!clock};
});
await page.mouse.click(700, 500);
await page.keyboard.press("Control+Alt+KeyP");
await page.waitForFunction(() => window.__keys.includes("ping"), null, {timeout: 5000});
if ( keys.clock ) {
  await page.evaluate(() => document.querySelector("#settings [data-app=controls]")?.click() ?? new foundry.applications.sidebar.apps.ControlsConfig().render({force: true}));
  await page.waitForSelector('#controls-config [data-action=record][data-id="wodx-chronicle.clock"]');
  await page.click('#controls-config [data-action=record][data-id="wodx-chronicle.clock"]');
  await page.waitForTimeout(300);
  await page.keyboard.press("Alt+KeyL");
  await page.waitForFunction(() => game.settings.get("core", "keybindings")?.["wodx-chronicle.clock"]?.[0]?.key === "KeyL");
  await page.evaluate(async () => { for ( const a of [...foundry.applications.instances.values()] ) await a.close(); });
  await page.mouse.click(700, 500);
  await page.keyboard.press("Alt+KeyL");
  await page.waitForFunction(() => window.__keys.includes("clock"), null, {timeout: 5000});
}
// Typing in the chat box runs nothing
await page.evaluate(async () => { for ( const a of [...foundry.applications.instances.values()] ) await a.close(); await ui.sidebar.changeTab("chat", "primary"); });
await page.click("#chat-message");
await page.keyboard.press("Control+Alt+KeyP");
const typed = await page.evaluate(() => window.__keys.filter(k => k === "ping").length);
assert.equal(typed, 1, "a key action does not run while typing");
result.keys = {...keys, fired: await page.evaluate(() => window.__keys)};
await page.evaluate(async () => { for ( const a of [...foundry.applications.instances.values()] ) await a.close(); for ( const w of Object.values(ui.windows) ) await w.close(); });

/* Fixes from the independent review of P3 (each check names the finding) */
const review = {};
// 1: a folder dropped into a folder inside it stays where it was
review.folderLoop = await page.evaluate(async () => {
  await ui.sidebar.changeTab("actors", "primary");
  const outer = game.folders.find(f => f.name === "Ferry folk"), inner = game.folders.find(f => f.name === "Boatmen");
  const dt = new DataTransfer();
  dt.setData("text/plain", JSON.stringify({type: "Folder", uuid: outer.uuid}));
  document.querySelector(`#actors .folder[data-folder-id="${inner.id}"]`).dispatchEvent(new DragEvent("drop", {bubbles: true, cancelable: true, dataTransfer: dt}));
  await new Promise(r => setTimeout(r, 400));
  return {outerParent: outer._source.folder ?? null, listed: !!document.querySelector(`#actors .folder[data-folder-id="${outer.id}"]`)};
});
assert.equal(review.folderLoop.outerParent, null, "review 1: the outer folder did not move into its own subfolder");
assert.ok(review.folderLoop.listed);
// 14: folding every folder in one directory leaves the others as they are
review.foldPerDirectory = await page.evaluate(async () => {
  const f = game.folders.find(x => x.name === "Ferry folk");
  const open = () => !document.querySelector(`#actors .folder[data-folder-id="${f.id}"]`)?.classList.contains("collapsed");
  if ( !open() ) { document.querySelector(`#actors .folder[data-folder-id="${f.id}"] > .folder-header .folder-name`).click(); await new Promise(r => setTimeout(r, 300)); }
  await ui.sidebar.changeTab("items", "primary");
  document.querySelector("#items [data-action=collapseFolders]").click();
  await new Promise(r => setTimeout(r, 300));
  await ui.sidebar.changeTab("actors", "primary");
  await ui.actors.render();
  return open();
});
assert.ok(review.foldPerDirectory, "review 14: Fold every folder in Items leaves the Actors folders open");
// 4: a click in the sidebar does not raise it over a window
review.sidebarUnder = await page.evaluate(async () => {
  const a = game.actors.contents[0];
  await a.sheet.render(true);
  await new Promise(r => setTimeout(r, 1500));
  const el = a.sheet.element instanceof HTMLElement ? a.sheet.element : a.sheet.element?.[0];
  document.querySelector("#sidebar-tabs").dispatchEvent(new PointerEvent("pointerdown", {bubbles: true}));
  const z = e => Number(getComputedStyle(e).zIndex) || 0;
  const out = {sheet: z(el), sidebar: z(document.getElementById("sidebar"))};
  await a.sheet.close();
  return out;
});
assert.ok(review.sidebarUnder.sidebar < review.sidebarUnder.sheet, `review 4: the sidebar stays under windows (${JSON.stringify(review.sidebarUnder)})`);
// 6 and 7: the header controls hooks fire when the menu opens, not on drawing; the menu closes cleanly each way
review.controls = await page.evaluate(async () => {
  let n = 0;
  Hooks.on("getHeaderControlsDocumentSheetV2", () => n++);
  const a = game.actors.contents[0];
  await a.sheet.render(true);
  await new Promise(r => setTimeout(r, 1500));
  const el = a.sheet.element instanceof HTMLElement ? a.sheet.element : a.sheet.element?.[0];
  const afterRender = n;
  const toggle = el.querySelector(".window-header [data-action=toggleControls]");
  toggle?.click(); await new Promise(r => setTimeout(r, 50));
  const openOnce = !!el.querySelector("menu.controls-dropdown");
  toggle?.click(); await new Promise(r => setTimeout(r, 50));
  const shut = !el.querySelector("menu.controls-dropdown") && !a.sheet._closeControls;
  await a.sheet.close();
  return {afterRender, afterOpen: n, openOnce, shut, v2: a.sheet instanceof foundry.applications.api.ApplicationV2};
});
if ( review.controls.v2 ) {
  assert.equal(review.controls.afterRender, 0, "review 6: no header-controls hook on drawing");
  assert.equal(review.controls.afterOpen, 1, "review 6: one hook call per menu opening");
  assert.ok(review.controls.openOnce && review.controls.shut, "review 7: the menu opens and shuts, and its click-away listener goes with it");
}
// 8: Enter in a search box searches, and the window stays open
review.enterInSearch = await page.evaluate(async () => {
  const app = new foundry.applications.settings.SettingsConfig();
  await app.render({force: true});
  await new Promise(r => setTimeout(r, 500));
  const box = app.element.querySelector("input[name=__search]");
  box.focus();
  const ev = new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true});
  box.dispatchEvent(ev);
  await new Promise(r => setTimeout(r, 400));
  const open = app.rendered;
  await app.close();
  return {prevented: ev.defaultPrevented, open};
});
assert.ok(review.enterInSearch.prevented && review.enterInSearch.open, "review 8: Enter in the settings search does not save and close");
// 2: closing Configure Controls while it waits for a key stops it waiting
review.recorder = await page.evaluate(async () => {
  const app = new foundry.applications.sidebar.apps.ControlsConfig();
  await app.render({force: true});
  await app._record("wodx-chronicle.referee");
  await app.close();
  await new Promise(r => setTimeout(r, 100));
  window.dispatchEvent(new KeyboardEvent("keydown", {code: "KeyQ", key: "q", bubbles: true, cancelable: true}));
  await new Promise(r => setTimeout(r, 300));
  return game.settings.get("core", "keybindings")?.["wodx-chronicle.referee"] ?? null;
});
assert.equal(review.recorder, null, "review 2: a key pressed after the window is shut is not taken as a binding");
// 9: drawing the sidebar again at start does not fire changeSidebarTab
review.startTab = await page.evaluate(async () => {
  let n = 0;
  Hooks.on("changeSidebarTab", () => n++);
  await game.wodxStandIn.sidebar.render();
  return n;
});
assert.equal(review.startTab, 0, "review 9: no changeSidebarTab without a tab change by the person");
// 10: a compendium menu entry a module adds late shows; the lock icon redraws
review.packMenu = await page.evaluate(async () => {
  await ui.sidebar.changeTab("compendium", "primary");
  Hooks.on("getCompendiumContextOptions", (app, o) => o.push({name: "Parity 3 pack entry", icon: '<i class="fa-solid fa-star"></i>', callback: () => {}}));
  return true;
});
const packMenu = await rightClick(page, "#compendium [data-pack]");
await page.keyboard.press("Escape");
assert.ok(packMenu.includes("Parity 3 pack entry"), `review 10: a late compendium menu entry shows: ${packMenu.join(", ")}`);
// 11: a pack name used twice says why, with no unhandled error
review.packTwice = await page.evaluate(async () => {
  // What the error notification says (a busy world may queue notifications behind others on the page)
  const said = [];
  const wasError = ui.notifications.error;
  ui.notifications.error = (msg, o) => { said.push(String(msg)); return wasError.call(ui.notifications, msg, o); };
  // A label that makes the same name as a world pack has (the name is made from the label)
  const name = game.packs.find(p => p.metadata.packageType === "world")?.metadata.name ?? null;
  if ( !name ) return {skipped: true};
  const D = foundry.applications.api.DialogV2;
  const was = D.input;
  D.input = async () => ({label: name, type: "Item"});
  try { document.querySelector("#compendium [data-action=createPack]").click(); await new Promise(r => setTimeout(r, 600)); }
  finally { D.input = was; ui.notifications.error = wasError; }
  return {notes: said};
});
if ( !review.packTwice.skipped ) assert.ok(review.packTwice.notes.some(t => /could not be made/.test(t)), `review 11: the error is shown: ${JSON.stringify(review.packTwice)}`);
// 15: the file listing gives paths URL-encoded, as Foundry does
review.listing = await page.evaluate(async () => (await FilePicker.browse("data", `worlds/${game.world.id}`)).files.filter(f => /notes/.test(f)));
assert.ok(review.listing.some(f => f.endsWith("/p3%20notes.txt")), `review 15: the listed path is encoded: ${review.listing.join(", ")}`);
// 16: chatMessage gets ui.chat (the ChatLog)
review.chatHookApp = await page.evaluate(async () => {
  let got = null;
  const id = Hooks.on("chatMessage", app => { got = app === ui.chat; });
  await ui.chat.processMessage("Parity 3 hook check");
  Hooks.off("chatMessage", id);
  return got;
});
assert.equal(review.chatHookApp, true, "review 16: chatMessage receives ui.chat");
// 17: a key an action handles does not reach the page's own key listeners
review.keyStops = await page.evaluate(() => {
  let reached = 0;
  const l = ev => { if ( ev.code === "KeyP" ) reached++; };
  document.addEventListener("keydown", l);
  window.dispatchEvent(new KeyboardEvent("keydown", {code: "KeyP", key: "p", ctrlKey: true, altKey: true, bubbles: true, cancelable: true}));
  document.body.dispatchEvent(new KeyboardEvent("keydown", {code: "KeyP", key: "p", ctrlKey: true, altKey: true, bubbles: true, cancelable: true}));
  document.removeEventListener("keydown", l);
  return {reached, pings: window.__keys.filter(k => k === "ping").length};
});
assert.equal(review.keyStops.reached, 0, "review 17: the handled key is stopped before the document's listeners");
await page.evaluate(async () => { for ( const a of [...foundry.applications.instances.values()] ) await a.close(); for ( const w of Object.values(ui.windows) ) await w.close(); });
result.review = review;

/* 7. The sheet choice */
const sheetChoice = await page.evaluate(async () => {
  const a = game.actors.contents[0];
  const app = new foundry.applications.apps.DocumentSheetConfig({document: a});
  await app.render({force: true});
  await new Promise(r => setTimeout(r, 500));
  const sel = app.element.querySelector("select[name=sheetClass]");
  const options = [...sel.options].map(o => o.value).filter(Boolean);
  sel.value = options.at(-1);
  app.element.querySelector("button[type=submit]").click();
  await new Promise(r => setTimeout(r, 1000));
  return {options: options.length, chosen: options.at(-1), flag: a._source.flags?.core?.sheetClass ?? null};
});
assert.ok(sheetChoice.options >= 1 && sheetChoice.flag === sheetChoice.chosen, "the sheet choice is saved in flags.core.sheetClass");
result.sheetChoice = sheetChoice;

/* 8. A tour */
const tour = await page.evaluate(async () => {
  const t = new foundry.nue.Tour({id: "parity3", namespace: "core", title: "Parity 3 tour", steps: [
    {id: "tabs", selector: "#sidebar-tabs", title: "The sidebar", content: "<p>Tabs.</p>"},
    {id: "chat", selector: "#chat-message", title: "The chat box", content: "<p>Type here.</p>"}]});
  game.tours.register("core", "parity3", t);
  await t.start();
  const first = {box: !!document.querySelector(".wodx-tour"), lit: !!document.querySelector("#sidebar-tabs.tour-highlight"), title: document.querySelector(".wodx-tour .step-title")?.textContent};
  return {first, keys: [...game.tours.keys()]};
});
assert.ok(tour.first.box && tour.first.lit, "the first step shows, its element lit");
// Review 5: a step that lights a window leaves the window fixed in its place
const tourOnWindow = await page.evaluate(async () => {
  const a = game.actors.contents[0];
  await a.sheet.render(true);
  await new Promise(r => setTimeout(r, 1200));
  const el = a.sheet.element instanceof HTMLElement ? a.sheet.element : a.sheet.element?.[0];
  const t = new foundry.nue.Tour({id: "parity3w", namespace: "core", title: "Window", steps: [{id: "w", selector: `#${CSS.escape(el.id)}`, title: "A sheet", content: "<p>This.</p>"}]});
  game.tours.register("core", "parity3w", t);
  const before = getComputedStyle(el).position;
  await t.start();
  const during = getComputedStyle(el).position, lit = el.classList.contains("tour-highlight");
  await t.exit();
  await a.sheet.close();
  // Back to the first tour, at the step it reached
  await game.tours.get("core.parity3").start();
  return {before, during, lit};
});
assert.equal(tourOnWindow.during, tourOnWindow.before, `review 5: the lit window keeps its position (${JSON.stringify(tourOnWindow)})`);
assert.ok(tourOnWindow.lit);
await shot(page, "tour-step");
await page.click(".wodx-tour button[data-action=next]");
await page.waitForFunction(() => document.querySelector(".wodx-tour .step-title")?.textContent === "The chat box");
await page.click(".wodx-tour button[data-action=next]");
const done = await page.evaluate(() => ({status: game.tours.get("core.parity3").status, gone: !document.querySelector(".wodx-tour")}));
assert.equal(done.status, "completed");
assert.ok(done.gone);
result.tour = {...tour, done};
// The tours the system and Chronicle register are listed and can start
const listed = await page.evaluate(async () => {
  const t = [...game.tours.values()].find(x => x.namespace !== "core");
  if ( !t ) return {count: game.tours.size};
  await t.start();
  const shown = !!document.querySelector(".wodx-tour");
  await t.exit();
  return {count: game.tours.size, started: t.key, shown};
});
result.packageTours = listed;

await page.evaluate(() => game.wodxStandIn.flush());
await app.close();

/* Restart: the setting and the module choice are kept */
({app, page} = await launch("second"));
const after = await page.evaluate(([id, before]) => {
  const [ns, ...k] = id.split(".");
  return {setting: game.settings.get(ns, k.join(".")), expected: !before, voices: game.modules.get("wodx-voices")?.active ?? null,
    folders: game.folders.filter(f => ["Ferry folk", "Boatmen"].includes(f.name)).length, key: game.settings.get("core", "keybindings")?.["wodx-chronicle.clock"]?.[0]?.key ?? null};
}, [settingsWin.target, settingsWin.before]);
assert.equal(after.setting, after.expected, "the setting changed in the window is kept after a restart");
if ( voicesOn ) assert.equal(after.voices, false, "the module switched off is off after a restart");
assert.equal(after.folders, 2, "the folders are kept");
result.afterRestart = after;
await app.close();

assert.deepEqual(errors, [], `no console or page errors:\n${errors.join("\n")}`);
result.seconds = Math.round((Date.now() - started) / 1000);
console.log(JSON.stringify(result, null, 1));
console.log("parity3: PASS");
