/**
 * Contract tests for parity phase 3 (windows and the sidebar) that run without a page: key actions (register, keys,
 * precedence, modifiers, restricted, onUp, saved keys), tours (steps, progress saved, done state), header controls and
 * header buttons from their hooks, the sheet choice (flags.core.sheetClass and the default per type), the settings
 * window's reading of setting types, the module choice written to world.json, and the stubs that are gone. Each test
 * states the Foundry rule it checks. The page parts (sidebar, menus, windows) are checked in test/parity3.spec.mjs.
 */
import assert from "node:assert/strict";
import {test, beforeEach} from "node:test";
import {installStandIn, memoryStore} from "../index.mjs";
import {ClientKeybindings, bindingLabel} from "../keybindings.mjs";
import {Tour, ToursCollection} from "../tours.mjs";
import {ApplicationV2, Application, DocumentSheetConfig, sheetFor} from "../apps.mjs";
import {settingKind, ModuleManagement} from "../settings-ui.mjs";

let store;
beforeEach(async () => {
  store = memoryStore({"world.json": {id: "t", title: "T", activeModules: ["wodx-chronicle", "wodx-voices"]}});
  await installStandIn({store, world: {id: "t", title: "T", flags: {}, activeModules: ["wodx-chronicle", "wodx-voices"]},
    modules: [{id: "wodx-chronicle", title: "Chronicle", active: true}, {id: "wodx-voices", title: "Voices", active: true, relationships: {requires: [{id: "wodx-chronicle"}]}}],
    systemTemplate: {Actor: {types: ["Vampire", "Mortal"], Vampire: {}, Mortal: {}}}});
  globalThis.game.wodxStandIn.prepareDocuments();
});

const key = (code, mods = {}, type = "keydown", extra = {}) => ({type, code, key: code, ctrlKey: !!mods.ctrl, shiftKey: !!mods.shift, altKey: !!mods.alt, metaKey: !!mods.meta, repeat: false, ...extra});

/* Key actions */

test("keybindings: a registered action's default keys fire its onDown; other modifiers do not", () => {
  const kb = game.keybindings;
  let n = 0;
  kb.register("wodx-chronicle", "xcard", {name: "X-Card", editable: [{key: "KeyX", modifiers: ["Control", "Shift"]}], onDown: () => { n++; return true; }});
  assert.equal(kb._handle(key("KeyX", {ctrl: true, shift: true})), true);
  assert.equal(n, 1);
  assert.equal(kb._handle(key("KeyX", {ctrl: true})), false, "Shift missing");
  assert.equal(kb._handle(key("KeyX", {ctrl: true, shift: true, alt: true})), false, "Alt extra");
  assert.equal(kb._handle(key("KeyX", {meta: true, shift: true})), true, "Meta counts as Control");
  assert.equal(bindingLabel(kb.get("wodx-chronicle", "xcard")[0]), "Control + Shift + X");
});

test("keybindings: precedence orders the actions on one key; the first that handles it stops the rest", () => {
  const kb = new ClientKeybindings();
  const ran = [];
  kb.register("a", "normal", {editable: [{key: "KeyQ"}], onDown: () => { ran.push("normal"); return true; }});
  kb.register("b", "priority", {editable: [{key: "KeyQ"}], precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY, onDown: () => { ran.push("priority"); return false; }});
  kb.register("c", "deferred", {editable: [{key: "KeyQ"}], precedence: 2, onDown: () => { ran.push("deferred"); return true; }});
  kb._handle(key("KeyQ"));
  assert.deepEqual(ran, ["priority", "normal"]);
});

test("keybindings: nothing fires while typing in a text box; restricted actions are the Storyteller's; onUp follows its onDown", () => {
  const kb = game.keybindings;
  let up = 0, down = 0;
  kb.register("x", "hold", {editable: [{key: "KeyH"}], onDown: () => { down++; return true; }, onUp: () => { up++; return true; }, restricted: true});
  Object.defineProperty(game.keyboard, "hasFocus", {configurable: true, get: () => true});
  assert.equal(kb._handle(key("KeyH")), false);
  delete game.keyboard.hasFocus;
  Object.defineProperty(game.keyboard, "hasFocus", {configurable: true, get: () => false});
  assert.equal(kb._handle(key("KeyH")), true);
  kb._handle(key("KeyH", {}, "keyup"));
  assert.deepEqual([down, up], [1, 1]);
  game.user._source.role = 1;
  assert.equal(kb._handle(key("KeyH")), false, "a player cannot run a restricted action");
  game.user._source.role = 4;
});

test("keybindings: the person's own keys are saved in core.keybindings and replace the defaults; reset puts them back", async () => {
  const kb = game.keybindings;
  let n = 0;
  kb.register("wodx-chronicle", "clock", {name: "Clock", editable: [], onDown: () => { n++; return true; }});
  assert.equal(kb._handle(key("KeyL", {alt: true})), false);
  await kb.set("wodx-chronicle", "clock", [{key: "KeyL", modifiers: ["Alt"]}]);
  assert.deepEqual(game.settings.get("core", "keybindings")["wodx-chronicle.clock"], [{key: "KeyL", modifiers: ["Alt"]}]);
  assert.equal(kb._handle(key("KeyL", {alt: true})), true);
  assert.equal(n, 1);
  await kb.resetDefaults("wodx-chronicle", "clock");
  assert.equal(kb._handle(key("KeyL", {alt: true})), false);
});

/* Tours */

test("tours: register, run step by step (no page: steps advance), and the done state is saved", async () => {
  const t = new Tour({id: "intro", namespace: "wodx-chronicle", title: "Intro", steps: [{id: "a", title: "A", content: "one"}, {id: "b", title: "B", content: "two"}]});
  game.tours.register("wodx-chronicle", "intro", t);
  assert.ok(game.tours instanceof ToursCollection);
  assert.equal(game.tours.get("wodx-chronicle.intro"), t);
  assert.equal(t.status, Tour.STATUS.UNSTARTED);
  // _renderStep needs a page; in Node the steps still advance
  t._renderStep = async () => {};
  await t.start();
  assert.equal(t.currentStep.id, "a");
  assert.equal(Tour.activeTour, t);
  await t.next();
  assert.equal(t.currentStep.id, "b");
  assert.equal(t.hasNext, false);
  await t.previous();
  assert.equal(t.currentStep.id, "a");
  await t.next();
  await t.next();
  assert.equal(t.status, Tour.STATUS.COMPLETED);
  assert.equal(game.settings.get("core", "tourProgress")["wodx-chronicle"].intro, 2);
  await t.reset();
  assert.equal(t.status, Tour.STATUS.UNSTARTED);
});

/* Header controls and header buttons */

test("ApplicationV2 header controls: the app's own, then each getHeaderControls<Class> hook from ApplicationV2 down; hidden ones left out", () => {
  class MySheet extends ApplicationV2 { static DEFAULT_OPTIONS = {window: {controls: [{action: "mine", label: "Mine", icon: "fa-solid fa-a"}]}}; }
  const seen = [];
  Hooks.on("getHeaderControlsApplicationV2", (app, c) => { seen.push("base"); c.push({action: "base", label: "Base"}); });
  Hooks.on("getHeaderControlsMySheet", (app, c) => { seen.push("mine"); c.push({action: "mod", label: "Module button", onClick: () => {}}, {action: "hid", label: "Hidden", visible: false}); });
  const labels = [...new MySheet()._headerControlButtons()].map(c => c.label);
  assert.deepEqual(seen, ["base", "mine"]);
  assert.deepEqual(labels, ["Mine", "Base", "Module button"]);
});

test("v1 header buttons: the window's own start with Close (the hooks that add to them fire as the window is drawn: parity3 spec)", () => {
  class ItemSheet2 extends Application {}
  const buttons = new ItemSheet2()._getHeaderButtons();
  assert.deepEqual(buttons.map(b => [b.label, b.class]), [["Close", "close"]]);
});

/* Sheet choice */

test("sheet choice: flags.core.sheetClass wins, then the default chosen per type (core.sheetClasses), then the registered default", async () => {
  class SheetA extends ApplicationV2 { constructor(o) { super(o); this.document = o.document; } }
  class SheetB extends ApplicationV2 { constructor(o) { super(o); this.document = o.document; } }
  DocumentSheetConfig.registerSheet("Actor", "t", SheetA, {types: ["Vampire"], makeDefault: true});
  DocumentSheetConfig.registerSheet("Actor", "t", SheetB, {types: ["Vampire"]});
  const a = await Actor.create({name: "V", type: "Vampire"});
  assert.ok(sheetFor(a) instanceof SheetA);
  await DocumentSheetConfig.updateDefaultSheets({Actor: {Vampire: "t.SheetB"}});
  assert.ok(sheetFor(a) instanceof SheetB);
  await a.update({"flags.core.sheetClass": "t.SheetA"});
  assert.ok(sheetFor(a) instanceof SheetA);
  const app = new DocumentSheetConfig({document: a});
  assert.equal(app.constructor.name, "DocumentSheetConfigApp");
});

/* Settings */

test("the settings window reads each setting's type: box, number, range, choice, text, file, colour", () => {
  const f = foundry.data.fields;
  assert.equal(settingKind({type: Boolean}), "boolean");
  assert.equal(settingKind({type: Number}), "number");
  assert.equal(settingKind({type: Number, range: {min: 0, max: 10, step: 1}}), "range");
  assert.equal(settingKind({type: String, choices: {a: "A"}}), "choices");
  assert.equal(settingKind({type: String}), "string");
  assert.equal(settingKind({type: String, filePicker: "image"}), "file");
  assert.equal(settingKind({type: new f.ColorField()}), "color");
  assert.equal(settingKind({type: new f.StringField()}), "string");
  assert.equal(settingKind({type: Object}), "other");
});

test("module choice: written to world.json activeModules (applied on the next start)", async () => {
  await ModuleManagement.saveActive(["wodx-chronicle"]);
  const {files} = await store.load();
  assert.deepEqual(files["world.json"].activeModules, ["wodx-chronicle"]);
  assert.equal(files["world.json"].title, "T", "the rest of world.json is kept");
  assert.deepEqual(game.world.activeModules, ["wodx-chronicle"]);
});

test("the parts built in this phase are no longer listed as stubs; ContextMenu, Tour and the windows are where Foundry puts them", () => {
  const stubs = game.wodxStandIn.stubs;
  for ( const n of ["SettingsConfig", "Tour", "game.tours", "ui.sidebar", "ui.settings", "ui.actors", "ui.items"] ) assert.ok(!stubs.includes(n), n);
  assert.equal(typeof foundry.applications.ux.ContextMenu, "function");
  assert.equal(typeof ContextMenu, "function");
  assert.equal(foundry.nue.Tour, Tour);
  for ( const k of ["ModuleManagement", "ControlsConfig", "ToursManagement"] ) assert.equal(typeof foundry.applications.sidebar.apps[k], "function", k);
  assert.equal(typeof foundry.applications.settings.SettingsConfig, "function");
  for ( const k of ["ChatLog", "ActorDirectory", "ItemDirectory", "JournalDirectory", "SceneDirectory", "RollTableDirectory", "CardsDirectory", "MacroDirectory", "PlaylistDirectory", "CompendiumDirectory", "Settings"] ) {
    assert.equal(typeof foundry.applications.sidebar.tabs[k], "function", k);
  }
});

/* Fixes from the independent review of P3 (each test names the finding) */

test("review 1: a folder cannot be dropped into a folder inside it (isWithin sees the whole chain)", async () => {
  const {isWithin} = await import("../sidebar.mjs");
  const a = await Folder.create({name: "A", type: "Actor"});
  const b = await Folder.create({name: "B", type: "Actor", folder: a.id});
  const c = await Folder.create({name: "C", type: "Actor", folder: b.id});
  assert.equal(isWithin(c.id, a.id), true);
  assert.equal(isWithin(b.id, a.id), true);
  assert.equal(isWithin(a.id, c.id), false);
  assert.equal(isWithin(a.id, a.id), true, "a folder is within itself");
});

test("review 3: Manage Modules starts from the saved choice (world.json), not the running modules", async () => {
  await ModuleManagement.saveActive(["wodx-chronicle"]);
  const app = new ModuleManagement();
  const html = await app._renderHTML();
  assert.equal(app._chosen["wodx-voices"], false, "the module saved off shows off, though it still runs");
  assert.equal(app._chosen["wodx-chronicle"], true);
  assert.match(html, /data-module-id="wodx-voices"><label class="package-title"><input type="checkbox" name="wodx-voices">/);
});

test("review 12: ContextMenu.create fires get<Class><hookName> for each class from the base down, and every listener runs", async () => {
  const {ContextMenu} = await import("../context-menu.mjs");
  class BaseDir {}
  class MyDir extends BaseDir {}
  const seen = [];
  Hooks.on("getBaseDirEntryContext", (app, items) => { seen.push("base"); items.push({name: "a"}); return false; });
  Hooks.on("getMyDirEntryContext", (app, items) => { seen.push("mine"); items.push({name: "b"}); });
  const items = [];
  ContextMenu.create(new MyDir(), null, "li", items);
  assert.deepEqual(seen, ["base", "mine"]);
  assert.deepEqual(items.map(i => i.name), ["a", "b"]);
});

test("review 13: a new default sheet for a type is used by every document of it not showing a sheet now", async () => {
  class SheetA extends ApplicationV2 { constructor(o) { super(o); this.document = o.document; } }
  class SheetB extends ApplicationV2 { constructor(o) { super(o); this.document = o.document; } }
  DocumentSheetConfig.registerSheet("Actor", "t2", SheetA, {types: ["Mortal"], makeDefault: true});
  DocumentSheetConfig.registerSheet("Actor", "t2", SheetB, {types: ["Mortal"]});
  const one = await Actor.create({name: "One", type: "Mortal"});
  const two = await Actor.create({name: "Two", type: "Mortal"});
  assert.ok(one.sheet instanceof SheetA && two.sheet instanceof SheetA);
  await DocumentSheetConfig.updateDefaultSheets({Actor: {Mortal: "t2.SheetB"}});
  assert.ok(one.sheet instanceof SheetB, "the first document's sheet is made again");
  assert.ok(two.sheet instanceof SheetB, "and so is the second's");
});
