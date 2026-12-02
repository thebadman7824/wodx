/**
 * Contract tests for the phase 3 parts of the stand-in: notifications (Foundry's documented ui.notifications
 * options), keeping windows on screen, the v1 sheets' getData keys, and chat roll modes. Each test states the rule.
 */
import assert from "node:assert/strict";
import {test, beforeEach} from "node:test";
import {installStandIn, memoryStore} from "../index.mjs";
import {makeNotifications} from "../notifications.mjs";
import {keepOnScreen, ItemSheet, ActorSheet} from "../apps.mjs";

beforeEach(async () => {
  await installStandIn({store: memoryStore(), world: {id: "t", title: "T", flags: {}}, modules: [],
    systemTemplate: {Actor: {types: ["Vampire"], Vampire: {}}, Item: {types: ["Trait"], Trait: {}}},
    languages: [{wod: {hi: "Hello", hiName: "Hello {name}"}}]});
  globalThis.game.wodxStandIn.prepareDocuments();
});

const quiet = fn => { const o = [console.info, console.warn, console.error]; console.info = console.warn = console.error = () => {}; try { return fn(); } finally { [console.info, console.warn, console.error] = o; } };

test("notifications: localize and format read the language files; warn is the 'warning' type", () => {
  const a = quiet(() => ui.notifications.info("wod.hi", {localize: true}));
  assert.equal(a.message, "Hello");
  const b = quiet(() => ui.notifications.warn("wod.hiName", {format: {name: "Ana"}}));
  assert.equal(b.message, "Hello Ana");
  assert.equal(b.type, "warning");
  assert.equal(quiet(() => ui.notifications.info("wod.hi")).message, "wod.hi", "without localize the text is shown as given");
});

test("notifications: console false keeps a note out of the console", () => {
  const seen = [];
  const o = console.info; console.info = (...a) => seen.push(a.join(" "));
  try { ui.notifications.info("quiet one", {console: false}); ui.notifications.info("loud one"); } finally { console.info = o; }
  assert.equal(seen.some(s => s.includes("quiet one")), false);
  assert.equal(seen.some(s => s.includes("loud one")), true);
});

test("notifications: at most five show at once; removing one lets the next in; clear empties both", () => {
  const n = makeNotifications();
  const notes = quiet(() => Array.from({length: 7}, (_, i) => n.info(`note ${i}`, {permanent: true})));
  assert.equal(n.active.length, 5);
  assert.equal(n.queue.length, 2);
  assert.equal(notes[6].active, false);
  n.remove(notes[0].id);
  assert.equal(notes[0].active, false);
  assert.equal(n.active.length, 5);
  assert.equal(notes[5].active, true, "the first waiting note now shows");
  notes[1].remove();
  assert.equal(n.has(notes[6].id), true);
  n.clear();
  assert.equal(n.active.length + n.queue.length, 0);
});

test("windows stay on screen: moved back inside the page and never larger than it", () => {
  globalThis.window ??= {};
  const saved = {w: globalThis.window.innerWidth, h: globalThis.window.innerHeight};
  Object.assign(globalThis.window, {innerWidth: 1000, innerHeight: 700});
  try {
    assert.deepEqual(keepOnScreen({left: -500, top: -50, width: 400, height: 300}), {left: 0, top: 0, width: 400, height: 300});
    assert.deepEqual(keepOnScreen({left: 900, top: 650, width: 400, height: 300}), {left: 600, top: 400, width: 400, height: 300});
    assert.deepEqual(keepOnScreen({left: 10, top: 10, width: 5000, height: 50}), {left: 0, top: 10, width: 1000, height: 120},
      "too wide is cut to the page; too small grows to the least size");
  } finally { Object.assign(globalThis.window, {innerWidth: saved.w, innerHeight: saved.h}); }
});

test("v1 sheets: getData gives the item or actor under its own name, with the plain data beside it", async () => {
  const a = await Actor.create({name: "V", type: "Vampire", items: [{name: "T", type: "Trait"}]});
  const ad = new ActorSheet(a).getData();
  assert.equal(ad.actor, a);
  assert.equal(ad.document, a);
  assert.equal(ad.items.length, 1);
  assert.equal(ad.data.name, "V");
  const item = a.items.contents[0];
  const s = new ItemSheet(item);
  const d = s.getData();
  assert.equal(d.item, item);
  assert.equal(s.actor, a, "an owned item's sheet knows its actor");
});

test("chat roll modes: gm and blind rolls whisper the GMs, self whispers the user, public whispers no one", () => {
  const gms = game.users.filter(u => u.isGM).map(u => u.id);
  assert.deepEqual(ChatMessage.applyMode({}, "gmroll").whisper, gms);
  const blind = ChatMessage.applyMode({}, "blindroll");
  assert.deepEqual([blind.whisper, blind.blind], [gms, true]);
  assert.deepEqual(ChatMessage.applyMode({}, "selfroll").whisper, [game.user.id]);
  assert.deepEqual(ChatMessage.applyMode({}, "publicroll").whisper, []);
});
