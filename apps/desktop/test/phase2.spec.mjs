/**
 * Phase 2, run by Playwright's Electron driver, every step through the page as a player would do it:
 *  1. start on an empty world folder; the World of Darkness system and the WoDX modules load and ready runs;
 *  2. press "New Dark Ages vampire": the system makes the actor (Dark Ages era) and its own sheet opens, with the
 *     system's sheet-type question; answer "General vampire" and save;
 *  3. unlock the sheet and set Strength to 3 by its dots;
 *  4. click Strength: the system's roll window opens; roll; a chat message shows the dice and successes;
 *  5. click the first health box: the vampire takes one bashing level;
 *  6. quit, start again on the same folder, open the vampire from the character list: its sheet draws, and the era,
 *     type, Strength, damage and the chat message are all as left;
 *  7. no console errors and no page errors in either run.
 * Usage: node test/phase2.spec.mjs [runLabel]. The world folder is WODX_WORLD_DIR (default: ../../../world-phase2
 * from the repo); it is emptied at the start.
 */
import assert from "node:assert/strict";
import {_electron as electron} from "playwright";
import {fileURLToPath} from "node:url";
import {dirname, join, resolve} from "node:path";
import {rmSync, mkdirSync, writeFileSync, readdirSync} from "node:fs";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const WORLD = process.env.WODX_WORLD_DIR || resolve(APP, "..", "..", "..", "world-phase2");
const label = process.argv[2] ?? "run";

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

/** What the vampire holds, read from the actor the system prepared. */
const readVampire = page => page.evaluate(() => {
  const a = game.actors.find(x => x.type === "Vampire");
  if ( !a ) return null;
  return {id: a.id, name: a.name, era: a.system.settings.era, variant: a.system.settings.variant,
    strength: a.system.attributes.strength.value, damage: {...a.system.health.damage}, items: a.items.size};
});

const started = Date.now();
rmSync(WORLD, {recursive: true, force: true});
mkdirSync(WORLD, {recursive: true});
// This phase's checks run on the system with WoDX Rules and WoDX Chronicle only; phase4.spec runs every module
writeFileSync(join(WORLD, "world.json"), JSON.stringify({id: "wodx-desktop", title: "WoDX desktop", flags: {wodx: {phase: 2}},
  activeModules: ["wodx-rules", "wodx-chronicle"]}));
const errors = [];
const result = {label, world: WORLD};

/* First run */
let {app, page} = await launch(errors, "first");
const messagesAtStart = await page.evaluate(() => game.messages.size);

await page.click("#new-vampire");
const sheet = page.locator(".wodx-window[id^=VampireActorSheet]");
await sheet.waitFor();
const typeDialog = page.locator(".wodx-window.wod-dialog", {hasText: "Set sheet type"});
await typeDialog.waitFor();
await typeDialog.locator("button[data-value=general]").first().click();
await typeDialog.locator("#actionButton").click();
await page.waitForFunction(() => game.actors.find(a => a.type === "Vampire")?.system.settings.variant === "general");
await typeDialog.waitFor({state: "detached"});
let v = await readVampire(page);
assert.equal(v.era, "wod.era.darkages", "a new vampire is made for the Dark Ages");
result.created = v;

await sheet.locator(".lock-btn").first().click();
await sheet.locator(".resource-value[data-name='attributes.strength.value'] .resource-value-step[data-index='2']").click();
await page.waitForFunction(() => game.actors.find(a => a.type === "Vampire")?.system.attributes.strength.value === 3);

await sheet.locator("label.vrollable[data-key=strength]").click();
const rollDialog = page.locator(".wodx-window.general-dialog", {hasText: "Roll Strength"});
await rollDialog.waitFor();
assert.match(await rollDialog.innerText(), /Strength \(3\)/, "the roll window offers a pool of 3");
await rollDialog.locator("#actionButton").click();
await page.waitForFunction(n => game.messages.size > n && game.messages.contents.at(-1).rolls.length > 0, messagesAtStart);
const roll = await page.evaluate(() => {
  const m = game.messages.contents.at(-1);
  return {id: m.id, dice: m.rolls.map(r => r.total), text: document.querySelector(`#chat-log [data-message-id="${m.id}"]`)?.innerText ?? ""};
});
assert.equal(roll.dice.length, 3, "three dice were rolled");
assert.ok(roll.dice.every(d => d >= 1 && d <= 10), "each die is a d10");
assert.match(roll.text, /Strength/);
assert.match(roll.text, /Difficulty: 6/);
assert.match(roll.text, /Successes|Botch|Fail/i);
result.roll = roll;

await sheet.locator(".healthBox.bruised").first().click();
await page.waitForFunction(() => game.actors.find(a => a.type === "Vampire")?.system.health.damage.bashing === 1);
v = await readVampire(page);
assert.equal(v.damage.bashing, 1, "one bashing level taken");
assert.equal(v.damage.woundlevel, "wod.health.bruised");
result.beforeQuit = v;
result.messages = await page.evaluate(async () => { await window.wodxTrial.flush(); return game.messages.size; });
await app.close();
result.filesSaved = readdirSync(WORLD).sort();

/* Second run */
({app, page} = await launch(errors, "second"));
const back = await readVampire(page);
assert.deepEqual(back, v, "the vampire came back as left");
await page.click(`#actors button[data-actor-id="${back.id}"]`);
const sheet2 = page.locator(".wodx-window[id^=VampireActorSheet]");
await sheet2.waitFor();
assert.match(await sheet2.innerText(), /Attributes/, "the sheet draws again");
const strengthDots = await sheet2.locator(".resource-value[data-name='attributes.strength.value'] .resource-value-step.active").count();
assert.equal(strengthDots, 3, "three Strength dots show");
const again = await page.evaluate(id => ({n: game.messages.size, text: document.querySelector(`#chat-log [data-message-id="${id}"]`)?.innerText ?? ""}), roll.id);
assert.equal(again.n, result.messages, "every chat message came back");
assert.equal(again.text, roll.text, "the roll message shows the same");
result.reopened = back;
await page.screenshot({path: join(APP, "test-results", `phase2-${label}.png`)}).catch(() => {});
await app.close();

result.consoleErrors = errors;
result.seconds = Math.round((Date.now() - started) / 100) / 10;
mkdirSync(join(APP, "test-results"), {recursive: true});
writeFileSync(join(APP, "test-results", `phase2-${label}.json`), JSON.stringify(result, null, 1));
assert.deepEqual(errors, [], "no console errors");
console.log(`PASS ${label}: Dark Ages vampire made, Strength 3 rolled (${roll.dice.join(", ")}), one bashing level; all came back after a restart; ${result.seconds}s`);
