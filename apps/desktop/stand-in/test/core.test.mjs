/**
 * Contract tests for the stand-in's non-record parts: Hooks, settings, modules, the user, the socket, world time,
 * notifications and the application stubs.
 */
import assert from "node:assert/strict";
import {test, beforeEach} from "node:test";
import {installStandIn, memoryStore} from "../index.mjs";

let store;
beforeEach(async () => {
  store = memoryStore();
  await installStandIn({store, world: {id: "t", title: "T", flags: {wodx: {phase: 1}}},
    modules: [{id: "wodx-chronicle", title: "WoDX Chronicle"}, {id: "wodx-off", title: "Off", active: false}]});
});

test("Hooks.on returns an id; off by id or function stops the hook", () => {
  let n = 0;
  const fn = () => { n++; };
  const id = Hooks.on("x", fn);
  assert.equal(typeof id, "number");
  Hooks.callAll("x");
  Hooks.off("x", id);
  Hooks.callAll("x");
  Hooks.on("x", fn);
  Hooks.off("x", fn);
  Hooks.callAll("x");
  assert.equal(n, 1);
});

test("Hooks.once runs one time", () => {
  let n = 0;
  Hooks.once("y", () => { n++; });
  Hooks.callAll("y"); Hooks.callAll("y");
  assert.equal(n, 1);
});

test("Hooks.call stops at the first false and returns false; callAll runs every hook and returns true", () => {
  const seen = [];
  Hooks.on("z", () => { seen.push(1); return false; });
  Hooks.on("z", () => { seen.push(2); });
  assert.equal(Hooks.call("z"), false);
  assert.deepEqual(seen, [1]);
  assert.equal(Hooks.callAll("z"), true);
  assert.deepEqual(seen, [1, 1, 2]);
});

test("Hooks pass their arguments and an error in one hook does not stop the rest", () => {
  const got = [];
  const origErr = console.error; console.error = () => {};
  try {
    Hooks.on("w", () => { throw new Error("boom"); });
    Hooks.on("w", (a, b) => { got.push(a, b); });
    Hooks.callAll("w", 1, 2);
  } finally { console.error = origErr; }
  assert.deepEqual(got, [1, 2]);
});

test("settings: get returns the default until set; set saves, calls onChange, fires createSetting then updateSetting", async () => {
  let changed = null; const hooked = [];
  game.settings.register("wodx-chronicle", "mode", {scope: "world", config: false, type: String, default: "a", onChange: v => { changed = v; }});
  Hooks.on("createSetting", s => { hooked.push(["create", s.key, s.value]); });
  Hooks.on("updateSetting", s => { hooked.push(["update", s.key, s.value]); });
  assert.equal(game.settings.get("wodx-chronicle", "mode"), "a");
  await game.settings.set("wodx-chronicle", "mode", "b");
  assert.equal(game.settings.get("wodx-chronicle", "mode"), "b");
  assert.equal(changed, "b");
  await game.settings.set("wodx-chronicle", "mode", "c");
  assert.deepEqual(hooked, [["create", "wodx-chronicle.mode", "b"], ["update", "wodx-chronicle.mode", "c"]]);
});

test("settings: reading an unregistered setting throws", () => {
  assert.throws(() => game.settings.get("wodx-chronicle", "nope"), /not a registered game setting/);
});

test("settings: object values come back as copies", async () => {
  game.settings.register("wodx-chronicle", "obj", {scope: "world", type: Object, default: {a: 1}});
  const v = game.settings.get("wodx-chronicle", "obj");
  v.a = 2;
  assert.equal(game.settings.get("wodx-chronicle", "obj").a, 1);
});

test("settings: Number and Boolean types are cast on set", async () => {
  game.settings.register("wodx-chronicle", "n", {scope: "world", type: Number, default: 0});
  game.settings.register("wodx-chronicle", "b", {scope: "client", type: Boolean, default: false});
  await game.settings.set("wodx-chronicle", "n", "5");
  await game.settings.set("wodx-chronicle", "b", 1);
  assert.equal(game.settings.get("wodx-chronicle", "n"), 5);
  assert.equal(game.settings.get("wodx-chronicle", "b"), true);
});

test("settings are saved to the store and read back after a restart", async () => {
  game.settings.register("wodx-chronicle", "kept", {scope: "world", type: String, default: "a"});
  await game.settings.set("wodx-chronicle", "kept", "z");
  await game.wodxStandIn.flush();
  await installStandIn({store, world: {id: "t", title: "T", flags: {wodx: {phase: 1}}}});
  game.settings.register("wodx-chronicle", "kept", {scope: "world", type: String, default: "a"});
  assert.equal(game.settings.get("wodx-chronicle", "kept"), "z");
});

test("game.modules.get gives id, active and a writable api", () => {
  const m = game.modules.get("wodx-chronicle");
  assert.equal(m.id, "wodx-chronicle");
  assert.equal(m.active, true);
  m.api = {x: 1};
  assert.equal(game.modules.get("wodx-chronicle").api.x, 1);
  assert.equal(game.modules.get("wodx-off").active, false);
  assert.equal(game.modules.get("nothing"), undefined);
});

test("game.user is the one GM and is the active GM", () => {
  assert.equal(game.user.isGM, true);
  assert.equal(game.users.activeGM, game.user);
  assert.equal(game.userId, game.user.id);
  assert.equal(game.users.size, 1);
  assert.equal(game.user.isSelf, true);
});

test("socket: emit does not echo to the sender (as in Foundry); loopback delivers on request", async () => {
  const got = [];
  game.socket.on("module.wodx-chronicle", m => { got.push(m); });
  game.socket.emit("module.wodx-chronicle", {type: "t", payload: 1});
  await new Promise(r => setTimeout(r, 0));
  assert.equal(got.length, 0);
  assert.equal(game.socket.sent.length, 1);
  await game.socket.loopback();
  assert.deepEqual(got, [{type: "t", payload: 1}]);
  assert.equal(game.socket.sent.length, 0);
});

test("time: advance moves worldTime and fires updateWorldTime(worldTime, delta, options, userId)", async () => {
  const calls = [];
  Hooks.on("updateWorldTime", (...a) => calls.push(a));
  assert.equal(game.time.worldTime, 0);
  await game.time.advance(3600);
  assert.equal(game.time.worldTime, 3600);
  assert.equal(calls[0][0], 3600);
  assert.equal(calls[0][1], 3600);
  assert.equal(calls[0][3], game.user.id);
  await game.time.set(100);
  assert.equal(calls[1][1], -3500);
});

test("time: world time is saved and read back after a restart", async () => {
  await game.time.advance(7200);
  await game.wodxStandIn.flush();
  await installStandIn({store, world: {id: "t", title: "T", flags: {wodx: {phase: 1}}}});
  assert.equal(game.time.worldTime, 7200);
});

test("time: the calendar is built from CONFIG.time and formats a timestamp", async () => {
  game.time.initializeCalendar();
  assert.ok(game.time.calendar instanceof CONFIG.time.worldCalendarClass);
  assert.equal(typeof game.time.calendar.format(0), "string");
  assert.ok(game.time.components);
});

test("ui.notifications writes to the console and to the toast listener", () => {
  const seen = [];
  const orig = console.info; console.info = (...a) => seen.push(a.join(" "));
  const toasts = [];
  game.wodxStandIn.onToast = (kind, text) => toasts.push([kind, text]);
  try { ui.notifications.info("hello"); } finally { console.info = orig; }
  assert.ok(seen.some(s => /hello/.test(s)));
  assert.deepEqual(toasts, [["info", "hello"]]);
});

test("window classes can be extended and constructed, and merge their options down the class chain", () => {
  const {ApplicationV2, HandlebarsApplicationMixin, DialogV2} = foundry.applications.api;
  class A extends HandlebarsApplicationMixin(ApplicationV2) { static DEFAULT_OPTIONS = {id: "a", classes: ["one"], window: {title: "T"}}; }
  class B extends A { static DEFAULT_OPTIONS = {classes: ["two"], position: {width: 300}}; }
  const b = new B({x: 1, classes: ["three"]});
  assert.equal(b.options.x, 1);
  assert.equal(b.options.id, "a");
  assert.deepEqual(b.options.classes, ["one", "two", "three"]);
  assert.equal(b.options.window.title, "T");
  assert.equal(b.options.window.frame, true, "ApplicationV2's own defaults are kept");
  assert.equal(b.position.width, 300);
  assert.equal(b.rendered, false);
  assert.equal(typeof DialogV2.prompt, "function");
  assert.ok(new FormApplication({}));
  assert.ok(new Application({}));
  assert.equal(typeof DocumentSheetConfig.registerSheet, "function");
});

test("the stand-in reports the stubs it supplies", () => {
  assert.ok(Array.isArray(game.wodxStandIn.stubs));
  assert.ok(game.wodxStandIn.stubs.includes("ui.players"), "the players list is still a stub");
  assert.ok(!game.wodxStandIn.stubs.includes("FilePicker"), "the file picker is real now (parity phase 7)");
  assert.ok(!game.wodxStandIn.stubs.includes("TextEditor"), "rich text is real now (parity phase 7)");
  assert.ok(!game.wodxStandIn.stubs.includes("ApplicationV2"), "windows are real now, not stubs");
  assert.ok(!game.wodxStandIn.stubs.includes("canvas"), "the map is real now, not a stub");
});
