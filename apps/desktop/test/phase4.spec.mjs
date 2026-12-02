/**
 * Phase 4, run by Playwright's Electron driver on an empty world folder, with every WoDX module on (a new world's
 * default):
 *  1. all 18 modules load, each after the modules it requires;
 *  2. WoDX Library makes its compendium packs (gear and the shelves) in the world folder;
 *  3. a new Dark Ages vampire opens on the WoDX vampire sheet; Strength set to 3 by its dots and rolled gives a chat
 *     message with three d10s;
 *  4. every tool on the tool bar opens without an error (the X-card's pause screen is taken down when it shows);
 *  5. the glossary opens on the journal sheet, and a click on another page shows that page;
 *  6. every actor and item sheet opens (the WoDX vehicle is left out: the system's renderActorSheetV2 hook reads
 *     settings a vehicle does not have, which would fail the same way in Foundry);
 *  7. after a restart the vampire is the system's own actor class again, the packs come back without being made twice,
 *     and the roll message is in the log;
 *  8. no console errors and no page errors, apart from the 404s of WoDX Paperdoll's sprite files, which only the PC
 *     sprite batch writes, and of the art folder, which stays on the PCs.
 * Usage: node test/phase4.spec.mjs [runLabel]. The world folder is WODX_WORLD_DIR (default: ../../../world-phase4
 * from the repo); it is emptied at the start.
 */
import assert from "node:assert/strict";
import {_electron as electron} from "playwright";
import {fileURLToPath} from "node:url";
import {dirname, join, resolve} from "node:path";
import {rmSync, mkdirSync, writeFileSync, readdirSync, existsSync} from "node:fs";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const WORLD = process.env.WODX_WORLD_DIR || resolve(APP, "..", "..", "..", "world-phase4");
const MODULES = readdirSync(resolve(APP, "..", "..", "modules")).filter(d => existsSync(resolve(APP, "..", "..", "modules", d, "module.json")));
const label = process.argv[2] ?? "run";
/**
 * Requests that may fail here: the sprite batch's files, which exist only once the PC has drawn sprites for this world,
 * and the art folder (wodx-assets), which is kept on the PCs and never in the repository.
 */
const EXPECTED_404 = /\/worlds\/[^/]+\/wodx-sprites\/(manifest|request|status)\.json|^wodx:\/\/app\/wodx-assets\//;

const ACTOR_TYPES = ["Mortal", "Vampire", "Werewolf", "Mage", "Changeling", "Hunter", "Demon", "Wraith", "Mummy", "Exalted", "Changing Breed", "Creature", "PC", "Group"];
const ITEM_TYPES = ["Splat", "Ability", "Advantage", "Sphere", "Realm", "Armor", "Bonus", "Experience", "Feature", "Fetish", "Item", "Melee Weapon", "Ranged Weapon", "Power", "Rote", "Trait"];

async function launch(errors, tag) {
  const app = await electron.launch({args: [APP], env: {...process.env, WODX_WORLD_DIR: WORLD}, timeout: 60000});
  const page = await app.firstWindow();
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
  if ( !state.ready ) throw new Error(`The app did not start: ${state.error}`);
  await page.evaluate(() => ui.notifications.clear());
  return {app, page};
}

const closeAll = page => page.evaluate(async () => {
  const shut = async w => { try { await w.close(); } catch {} };
  for ( const a of [...foundry.applications.instances.values()] ) if ( !/clock/i.test(a.id) ) await shut(a);
  for ( const w of Object.values(ui.windows) ) await shut(w);
  document.getElementById("wodx-xcard")?.remove();
  ui.notifications.clear();
});

const started = Date.now();
rmSync(WORLD, {recursive: true, force: true});
mkdirSync(WORLD, {recursive: true});
const errors = [];
const result = {label, world: WORLD};
let {app, page} = await launch(errors, "first");

/* 1. Modules */
result.modules = await page.evaluate(() => window.wodxTrial.activeModules());
assert.deepEqual([...result.modules].sort(), [...MODULES].sort(), "every module is on");
assert.ok(result.modules.indexOf("wodx-chronicle") < result.modules.indexOf("wodx-actions"), "a module loads after those it requires");
assert.ok(result.modules.indexOf("wodx-actions") < result.modules.indexOf("wodx-npc"));

/* 2. Packs */
await page.waitForFunction(() => game.packs.size >= 6, null, {timeout: 60000});
await page.evaluate(() => window.wodxTrial.flush());
result.packs = await page.evaluate(() => game.packs.contents.map(p => ({id: p.collection, type: p.documentName, size: p.size})));
assert.ok(result.packs.some(p => p.id === "world.wodx-gear" && p.type === "Item" && p.size > 0), "the gear pack is made and filled");
assert.ok(result.packs.filter(p => p.id.startsWith("world.wodx-shelf-")).every(p => p.size > 0), "the shelves are filled");
const packFiles = readdirSync(WORLD).filter(f => f.startsWith("pack-"));
// The system's own packs (read-only, from the repository) are never written to the world folder
assert.equal(packFiles.length, result.packs.filter(p => p.id.startsWith("world.")).length, "each world pack has its file in the world folder");

/* 3. A vampire on the WoDX sheet, rolled */
const messagesAtStart = await page.evaluate(() => game.messages.size);
await page.click("#new-vampire");
const sheet = page.locator(".wodx-window[id^=WodxVampireSheet]");
await sheet.waitFor();
const typeDialog = page.locator(".wodx-window.wod-dialog", {hasText: "Set sheet type"});
if ( await typeDialog.count() ) {
  await typeDialog.locator("button.actionbutton[data-value=general]").first().click();
  await typeDialog.locator("#actionButton").click();
  await typeDialog.waitFor({state: "detached"});
}
await sheet.locator(".lock-btn").first().click();
await sheet.locator(".resource-value[data-name='attributes.strength.value'] .resource-value-step[data-index='2']").click();
await page.waitForFunction(() => game.actors.find(a => a.type === "Vampire")?.system.attributes.strength.value === 3);
await sheet.locator("label.vrollable[data-key=strength]").first().click();
const rollDialog = page.locator(".wodx-window.general-dialog", {hasText: "Strength"});
await rollDialog.waitFor();
await rollDialog.locator("#actionButton").click();
await page.waitForFunction(n => game.messages.contents.slice(n).some(m => m.rolls.length > 0), messagesAtStart);
const roll = await page.evaluate(n => {
  const m = game.messages.contents.slice(n).find(x => x.rolls.length > 0);
  return {id: m.id, dice: m.rolls.map(r => r.total)};
}, messagesAtStart);
assert.equal(roll.dice.length, 3, "three dice were rolled");
assert.ok(roll.dice.every(d => d >= 1 && d <= 10));
result.roll = roll;
const vampireId = await page.evaluate(() => game.actors.find(a => a.type === "Vampire").id);
await closeAll(page);

/* 4. Every tool */
const tools = await page.locator("#controls [data-tool]").evaluateAll(els => els.map(e => e.dataset.tool));
assert.ok(tools.length >= 60, `the tool bar has the modules' tools (${tools.length})`);
const toolErrors = [];
for ( const name of tools ) {
  const before = errors.length;
  await page.locator(`#controls [data-tool="${name}"]`).click({timeout: 5000});
  await page.waitForTimeout(400);
  if ( errors.length > before ) toolErrors.push(`${name}: ${errors.slice(before).join(" / ")}`);
  await closeAll(page);
}
result.tools = tools.length;
assert.deepEqual(toolErrors, [], "no tool raised an error");

/* 5. The glossary on the journal sheet */
await page.locator('#controls [data-tool="wodxGlossary"]').click();
const journal = page.locator(".wodx-window.journal-sheet");
await journal.waitFor();
const links = journal.locator(".journal-page-link");
assert.ok(await links.count() > 1, "the glossary lists its pages");
const second = links.nth(1);
const secondName = (await second.innerText()).trim();
await second.click();
await page.waitForFunction(n => document.querySelector(".journal-sheet .journal-page-title")?.textContent === n, secondName);
result.glossary = {pages: await links.count(), opened: secondName};
await closeAll(page);

/* 6. Every sheet */
const sheets = {};
for ( const [doc, types] of [["Actor", ACTOR_TYPES], ["Item", ITEM_TYPES]] ) {
  for ( const type of types ) {
    sheets[`${doc}:${type}`] = await page.evaluate(async ({doc, type}) => {
      const d = await globalThis[doc].create({name: `Test ${type}`, type});
      await d.sheet.render(true);
      for ( let i = 0; i < 60 && !d.sheet.rendered; i++ ) await new Promise(r => setTimeout(r, 50));
      return d.sheet.rendered ? "open" : `not open (${d.sheet.constructor.name})`;
    }, {doc, type});
    await closeAll(page);
  }
}
result.sheets = sheets;
assert.deepEqual(Object.entries(sheets).filter(([, v]) => v !== "open"), [], "every sheet opens");

const saved = await page.evaluate(async () => { await window.wodxTrial.flush(); return {messages: game.messages.contents.map(m => m.id), packs: game.packs.contents.map(p => [p.collection, p.size])}; });
await app.close();

/* 7. Restart */
({app, page} = await launch(errors, "second"));
const back = await page.evaluate(id => ({cls: game.actors.get(id)?.constructor.name, want: CONFIG.Actor.documentClass.name,
  packs: game.packs.contents.map(p => [p.collection, p.size]), messages: game.messages.contents.map(m => m.id)}), vampireId);
assert.equal(back.cls, back.want, "the vampire is the system's own actor class after a restart");
await page.waitForTimeout(3000);
const packsAfter = await page.evaluate(() => game.packs.contents.map(p => [p.collection, p.size]));
assert.deepEqual(packsAfter, saved.packs, "the packs came back as left and were not made again");
assert.ok(back.messages.includes(roll.id), "the roll message came back");
await page.screenshot({path: join(APP, "test-results", `phase4-${label}.png`)}).catch(() => {});
await app.close();

result.consoleErrors = errors;
result.seconds = Math.round((Date.now() - started) / 100) / 10;
mkdirSync(join(APP, "test-results"), {recursive: true});
writeFileSync(join(APP, "test-results", `phase4-${label}.json`), JSON.stringify(result, null, 1));
assert.deepEqual(errors, [], "no console errors");
console.log(`PASS ${label}: ${result.modules.length} modules, ${result.packs.length} packs, vampire rolled (${roll.dice.join(", ")}), ${result.tools} tools, glossary, ${Object.keys(sheets).length} sheets, restart; ${result.seconds}s`);
