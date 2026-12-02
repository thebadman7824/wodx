/**
 * Phase 3, run by Playwright's Electron driver on an empty world folder:
 *  1. every actor and item type the system draws opens on its own sheet (Group's sheet belongs to WoDX Creation,
 *     which joins in phase 4, so it is left out);
 *  2. every icon on a vampire sheet draws from Font Awesome Free;
 *  3. windows: a title bar dragged off the page stops at its edge, the corner handle resizes, a double-click folds
 *     the window to its title bar and back, and a smaller app window pulls windows back inside;
 *  4. chat: a typed line (escaped), a line spoken as a character (name and picture), "/w Name text" whispers,
 *     an unknown command is refused, the chatMessage hook can stop a line, a roll card shows its flavor and dice,
 *     and the delete control removes a message; after a restart the log is as left;
 *  5. notifications show at the top, a permanent one stays until clicked;
 *  6. no console errors and no page errors.
 * Usage: node test/phase3.spec.mjs [runLabel]. The world folder is WODX_WORLD_DIR (default: ../../../world-phase3
 * from the repo); it is emptied at the start.
 */
import assert from "node:assert/strict";
import {_electron as electron} from "playwright";
import {fileURLToPath} from "node:url";
import {dirname, join, resolve} from "node:path";
import {rmSync, mkdirSync, writeFileSync} from "node:fs";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const WORLD = process.env.WODX_WORLD_DIR || resolve(APP, "..", "..", "..", "world-phase3");
const label = process.argv[2] ?? "run";

const ACTOR_TYPES = ["Mortal", "Vampire", "Werewolf", "Mage", "Changeling", "Hunter", "Demon", "Wraith", "Mummy", "Exalted", "Changing Breed", "Creature", "PC"];
const ITEM_TYPES = ["Splat", "Ability", "Advantage", "Sphere", "Realm", "Armor", "Bonus", "Experience", "Feature", "Fetish", "Item", "Melee Weapon", "Ranged Weapon", "Power", "Rote", "Trait"];

async function launch(errors, tag) {
  const app = await electron.launch({args: [APP], env: {...process.env, WODX_WORLD_DIR: WORLD}, timeout: 60000});
  const page = await app.firstWindow();
  page.on("console", msg => { if ( msg.type() === "error" ) errors.push(`[${tag} console] ${msg.text()}`); });
  page.on("pageerror", err => errors.push(`[${tag} pageerror] ${err.message}`));
  await page.waitForFunction(() => window.wodxTrial && ("ready" in window.wodxTrial), null, {timeout: 60000});
  const state = await page.evaluate(() => ({ready: window.wodxTrial.ready, error: window.wodxTrial.error ?? null}));
  if ( !state.ready ) throw new Error(`The app did not start: ${state.error}`);
  return {app, page};
}

/** Every open window of either kind. */
const closeAll = page => page.evaluate(async () => {
  for ( const a of [...foundry.applications.instances.values()] ) if ( !/clock/i.test(a.id) ) await a.close();
  for ( const w of Object.values(ui.windows) ) await w.close();
});

const started = Date.now();
rmSync(WORLD, {recursive: true, force: true});
mkdirSync(WORLD, {recursive: true});
// This phase's checks run on the system with WoDX Rules and WoDX Chronicle only; phase4.spec runs every module
writeFileSync(join(WORLD, "world.json"), JSON.stringify({id: "wodx-desktop", title: "WoDX desktop", flags: {wodx: {phase: 2}},
  activeModules: ["wodx-rules", "wodx-chronicle"]}));
const errors = [];
const result = {label, world: WORLD};
let {app, page} = await launch(errors, "first");

/* 1. Every sheet opens */
const sheets = {};
for ( const [doc, types] of [["Actor", ACTOR_TYPES], ["Item", ITEM_TYPES]] ) {
  for ( const type of types ) {
    sheets[`${doc}:${type}`] = await page.evaluate(async ({doc, type}) => {
      const d = await globalThis[doc].create({name: `Test ${type}`, type});
      await d.sheet.render(true);
      for ( let i = 0; i < 40 && !d.sheet.rendered; i++ ) await new Promise(r => setTimeout(r, 50));
      return d.sheet.rendered ? "open" : `not open (${d.sheet.constructor.name})`;
    }, {doc, type});
    await closeAll(page);
  }
}
result.sheets = sheets;
assert.deepEqual(Object.entries(sheets).filter(([, v]) => v !== "open"), [], "every sheet opens");

/* 2. Icons */
await page.click("#new-vampire");
const typeDialog = page.locator(".wodx-window.wod-dialog", {hasText: "Set sheet type"});
await typeDialog.waitFor();
await typeDialog.locator("button.actionbutton[data-value=general]").first().click();
await typeDialog.locator("#actionButton").click();
await typeDialog.waitFor({state: "detached"});
const sheet = page.locator(".wodx-window[id^=VampireActorSheet]");
await sheet.waitFor();
result.icons = await page.evaluate(async () => {
  await document.fonts.ready;
  const icons = [...document.querySelectorAll("[id^=VampireActorSheet] i[class*='fa-']")];
  const blank = icons.filter(i => ["", "none", "normal", '""'].includes(getComputedStyle(i, "::before").content)).map(i => i.className);
  return {count: icons.length, blank, font: document.fonts.check('900 16px "Font Awesome 7 Free"')};
});
assert.ok(result.icons.count > 20, "the sheet has its icons");
assert.deepEqual(result.icons.blank, [], "every icon has a glyph");
assert.ok(result.icons.font, "the Font Awesome Free font loaded");

/* 3. Windows */
const box = () => sheet.boundingBox();
const header = sheet.locator(":scope > .window-header");
let hb = await header.boundingBox();
await page.mouse.move(hb.x + 60, hb.y + 10);
await page.mouse.down();
await page.mouse.move(-2000, -2000, {steps: 5});
await page.mouse.up();
const dragged = await box();
assert.deepEqual([dragged.x, dragged.y], [0, 0], "a window dragged off the page stops at its top left");
const handle = sheet.locator(":scope > .window-resize-handle");
const before = await box();
const hh = await handle.boundingBox();
await page.mouse.move(hh.x + 5, hh.y + 5);
await page.mouse.down();
await page.mouse.move(hh.x + 5, hh.y - 95, {steps: 5});
await page.mouse.up();
const resized = await box();
assert.ok(Math.abs(resized.height - (before.height - 100)) <= 2, "the corner handle resizes the window");
await sheet.locator(":scope > .window-header .window-title").dblclick();
const folded = await box();
assert.ok(folded.height < 60, "a double-click folds the window to its title bar");
await sheet.locator(":scope > .window-header .window-title").dblclick();
const unfolded = await box();
assert.ok(Math.abs(unfolded.height - resized.height) <= 2, "a second double-click opens it at its size again");
await page.evaluate(() => [...foundry.applications.instances.values()].find(a => a.id.startsWith("VampireActorSheet")).setPosition({left: 5000, top: 5000}));
const pushed = await box();
const vp = page.viewportSize() ?? await page.evaluate(() => ({width: innerWidth, height: innerHeight}));
assert.ok(pushed.x + pushed.width <= vp.width + 2 && pushed.y + pushed.height <= vp.height + 2, "a window placed off the page is moved back in");
await page.setViewportSize({width: 1000, height: 640});
await page.waitForTimeout(300);
const shrunk = await box();
assert.ok(shrunk.y + shrunk.height <= 642 && shrunk.y >= 0, "a smaller app window pulls the window back inside");
result.windows = {dragged, resized, folded, unfolded, shrunk};
await page.setViewportSize({width: 1400, height: 900});
await closeAll(page);

/* 4. Chat */
const lastMessage = () => page.evaluate(() => {
  const m = game.messages.contents.at(-1);
  const li = document.querySelector(`#chat-log [data-message-id="${m.id}"]`);
  return {id: m.id, content: m.content, whisper: m._source.whisper, alias: m._source.speaker?.alias, actor: m._source.speaker?.actor,
    classes: li?.className ?? "", text: li?.innerText.replace(/\s+/g, " ") ?? "", avatar: !!li?.querySelector(".message-avatar")};
});
// Wait for the start-up cards to settle, so the next message is the one typed
await page.evaluate(() => window.wodxTrial.flush());
await page.waitForTimeout(500);
const say = async text => {
  const n = await page.evaluate(() => game.messages.size);
  await page.fill("#chat-message", text);
  await page.press("#chat-message", "Enter");
  await page.waitForTimeout(300);
  return (await page.evaluate(() => game.messages.size)) - n;
};
assert.equal(await say("Hello <b>there</b>"), 1);
const plain = await lastMessage();
assert.equal(plain.content, "<p>Hello &lt;b&gt;there&lt;/b&gt;</p>", "typed text is escaped");
assert.match(plain.text, /Hello <b>there<\/b>/);
await page.selectOption("#chat-form select[name=speaker]", {label: "Test Mortal"});
assert.equal(await say("I speak"), 1);
const spoken = await lastMessage();
assert.equal(spoken.alias, "Test Mortal");
assert.ok(spoken.actor, "the line names its character");
assert.ok(spoken.avatar, "the character's picture shows");
await page.selectOption("#chat-form select[name=speaker]", {index: 0});
const me = await page.evaluate(() => ({id: game.user.id, name: game.user.name}));
assert.equal(await say(`/w ${me.name} a secret`), 1);
const whisper = await lastMessage();
assert.deepEqual(whisper.whisper, [me.id]);
assert.match(whisper.classes, /\bwhisper\b/);
assert.match(whisper.text, new RegExp(`To: ${me.name} a secret`));
assert.equal(await say("/nonsense x"), 0, "an unknown command sends nothing");
await page.evaluate(() => Hooks.once("chatMessage", () => false));
assert.equal(await say("stopped"), 0, "a chatMessage hook that returns false stops the line");
await page.evaluate(async () => {
  const r = await new Roll("2d10").evaluate();
  await ChatMessage.create({flavor: "Two dice", rolls: [r], speaker: ChatMessage.getSpeaker()});
});
await page.waitForTimeout(300);
const roll = await lastMessage();
assert.match(roll.classes, /\broll\b/);
assert.match(roll.text, /Two dice 2d10( \d+){2}/, "the roll card shows its flavor and both dice");
const count = await page.evaluate(() => game.messages.size);
await page.locator(`#chat-log [data-message-id="${roll.id}"] .message-delete`).click();
await page.waitForFunction(n => game.messages.size === n - 1, count);
assert.equal(await page.locator(`#chat-log [data-message-id="${roll.id}"]`).count(), 0, "the deleted message leaves the log");
result.chat = {plain, spoken, whisper, roll};

/* 5. Notifications */
const note = await page.evaluate(() => { ui.notifications.warn("A passing note"); return ui.notifications.info("A note that stays", {permanent: true}).id; });
const notes = page.locator("#notifications .notification");
await page.waitForFunction(() => document.querySelectorAll("#notifications .notification").length >= 2);
assert.match(await notes.filter({hasText: "A passing note"}).getAttribute("class"), /warning/);
await page.waitForFunction(() => ![...document.querySelectorAll("#notifications .notification")].some(n => n.textContent === "A passing note"), null, {timeout: 10000});
assert.equal(await notes.filter({hasText: "A note that stays"}).count(), 1, "a permanent note stays");
await notes.filter({hasText: "A note that stays"}).click();
assert.equal(await page.evaluate(id => ui.notifications.has(id), note), false, "a click removes it");

const saved = await page.evaluate(async () => { await window.wodxTrial.flush(); return game.messages.contents.map(m => m.id); });
await app.close();

/* Restart: the log is as left */
({app, page} = await launch(errors, "second"));
const back = await page.evaluate(() => game.messages.contents.map(m => m.id));
assert.deepEqual(back.slice(0, saved.length), saved, "every message came back, and the deleted one stayed gone");
assert.equal(await page.locator(`#chat-log [data-message-id="${whisper.id}"] .whisper-to`).count(), 1, "the whisper still shows who it went to");
await page.screenshot({path: join(APP, "test-results", `phase3-${label}.png`)}).catch(() => {});
await app.close();

result.consoleErrors = errors;
result.seconds = Math.round((Date.now() - started) / 100) / 10;
mkdirSync(join(APP, "test-results"), {recursive: true});
writeFileSync(join(APP, "test-results", `phase3-${label}.json`), JSON.stringify(result, null, 1));
assert.deepEqual(errors, [], "no console errors");
console.log(`PASS ${label}: ${Object.keys(sheets).length} sheets open, ${result.icons.count} icons draw, windows move, resize, fold and stay on screen, chat and notes work; ${result.seconds}s`);
