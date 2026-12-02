/**
 * Parity phase 7 (text, media and files), run by Playwright's Electron driver:
 *  1. rich text in a journal page: a link to an actor opens its sheet, a roll button rolls into chat, a rolled formula
 *     shows its total, the Storyteller sees secret text, an embedded image page shows its picture;
 *  2. a chat message's link is a content link that opens;
 *  3. showing to players: the journal's "Show Players" control and an image page's picture popped out and shown;
 *  4. the file picker: browse, choose a file for a field, make a folder, and upload; uploads land in the world folder
 *     or the app's own files folder, never in the Foundry data folder; a module-style FilePicker.upload too;
 *  5. the app's own core icons are served, and an SVG token picture is drawn;
 *  6. the CSS names the system's styles use are defined;
 *  7. a tour runs: its step shows, Next and Exit work;
 *  8. with WODX_PARITY7_SOURCE (a copy of a real world): its journal links resolve where their documents exist, the
 *     wodx-chronicle enricher is registered, a WoDX tour starts, and a module-style upload leaves the data folder
 *     untouched;
 *  9. no console errors and no page errors, apart from the 404s the phases allow and the offline app refusing web
 *     pictures.
 * Usage: node test/parity7.spec.mjs [runLabel]. Its folders go in ../../../parity7-test (WODX_PARITY7_DIR to change).
 */
import assert from "node:assert/strict";
import {_electron as electron} from "playwright";
import {fileURLToPath} from "node:url";
import {dirname, join, resolve} from "node:path";
import {rmSync, mkdirSync, writeFileSync, cpSync, existsSync, readdirSync, statSync, readFileSync} from "node:fs";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = process.env.WODX_PARITY7_DIR || resolve(APP, "..", "..", "..", "parity7-test");
const WORLD = join(ROOT, "world");
const FILES = join(ROOT, "app-files");
const DATA = join(ROOT, "data");
const SOURCE = process.env.WODX_PARITY7_SOURCE || null;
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
const id = n => `P7${String(n).padStart(14, "0")}`;
/** Every file under a folder with its size and time: to show a folder was not written. */
const snapshot = dir => {
  const out = {};
  const walk = d => { for ( const e of readdirSync(d, {withFileTypes: true}) ) { const p = join(d, e.name); if ( e.isDirectory() ) walk(p); else { const s = statSync(p); out[p] = `${s.size}:${s.mtimeMs}`; } } };
  if ( existsSync(dir) ) walk(dir);
  return out;
};
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
if ( SOURCE ) cpSync(SOURCE, WORLD, {recursive: true});
else {
  mkdirSync(join(WORLD, "art"), {recursive: true});
  writeFileSync(join(WORLD, "art", "map.png"), PNG);
  // A small Foundry data folder of its own, to show it is only read
  mkdirSync(join(DATA, "wodx-assets", "faces"), {recursive: true});
  writeFileSync(join(DATA, "wodx-assets", "faces", "old.png"), PNG);
  writeFileSync(join(WORLD, "world.json"), JSON.stringify({id: "parity7-test", title: "Parity 7 test", flags: {wodx: {phase: 7}}, activeModules: []}));
  writeFileSync(join(WORLD, "actors.json"), JSON.stringify([{_id: id(1), name: "Ivo", type: "Mortal", system: {grit: 4}, items: [], effects: [], prototypeToken: {name: "Ivo", actorLink: true}}]));
  const text = `<p>Ivo is @UUID[Actor.${id(1)}]{the ferryman}. Roll [[/r 1d10]]{the crossing} or see [[1d1 + 2]].</p>`
    + `<section class="secret" id="secret-1"><p>He owes the abbot money.</p></section>`
    + `<p>@Embed[JournalEntry.${id(2)}.JournalEntryPage.${id(4)}]</p><p>A lost link: @UUID[Actor.nobodyAtAll0000]{gone}.</p>`;
  writeFileSync(join(WORLD, "journal.json"), JSON.stringify([{_id: id(2), name: "Ferry log", folder: null, ownership: {default: 0},
    pages: [{_id: id(3), name: "Notes", type: "text", sort: 1, text: {content: text, format: 1}, title: {show: true}},
      {_id: id(4), name: "The river map", type: "image", sort: 2, src: "worlds/parity7-test/art/map.png", image: {caption: "The river at the ferry"}, title: {show: true}}]}]));
  writeFileSync(join(WORLD, "scenes.json"), JSON.stringify([{_id: id(5), name: "Ferry", active: true, navigation: true, width: 800, height: 600, padding: 0, background: {src: null},
    grid: {size: 100, type: 1}, tokenVision: false, environment: {darknessLevel: 0},
    tokens: [{_id: id(6), name: "Ivo", actorId: id(1), actorLink: true, x: 100, y: 100, width: 1, height: 1, texture: {src: "icons/svg/book.svg"}}],
    walls: [], lights: [], notes: [], sounds: [], regions: [], drawings: [], templates: [], tiles: []}]));
  writeFileSync(join(WORLD, "settings.json"), JSON.stringify({"worldofdarkness.worldVersion": "7.3.2", "worldofdarkness.readmessage01": true}));
}

const env = {...process.env, WODX_WORLD_DIR: WORLD, WODX_FILES_DIR: FILES};
if ( !SOURCE ) env.WODX_DATA_DIR = DATA;
const dataRoot = env.WODX_DATA_DIR ? resolve(env.WODX_DATA_DIR) : null;
const dataBefore = SOURCE ? null : snapshot(DATA);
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
const closeAll = () => page.evaluate(async () => {
  for ( const a of [...foundry.applications.instances.values()] ) if ( !/clock|sidebar|^chat$|combat|playlists/i.test(a.id) ) await a.close();
  for ( const w of Object.values(ui.windows ?? {}) ) await w.close?.();
});

if ( !SOURCE ) {
  /* 1. Rich text in a journal page */
  await page.evaluate(id => game.journal.get(id).sheet.render(true), id(2));
  const sheet = page.locator(".journal-sheet").first();
  await sheet.locator("a.content-link").first().waitFor();
  const rich = await page.evaluate(() => {
    const el = document.querySelector(".journal-sheet .journal-page-content");
    return {links: [...el.querySelectorAll("a.content-link")].map(a => `${a.textContent}${a.classList.contains("broken") ? " (broken)" : ""}`),
      button: el.querySelector("a.inline-roll.roll")?.textContent, total: el.querySelector("a.inline-roll.inline-result")?.textContent,
      secret: !!el.querySelector("section.secret"), embed: el.querySelector("figure.content-embed img")?.getAttribute("src"), raw: /@UUID|\[\[/.test(el.textContent)};
  });
  assert.deepEqual(rich.links, ["the ferryman", "gone (broken)"]);
  assert.equal(rich.button, "the crossing");
  assert.equal(rich.total, "3", "1d1 + 2 is rolled at once");
  assert.equal(rich.secret, true, "the Storyteller sees the secret text");
  assert.equal(rich.embed, "worlds/parity7-test/art/map.png");
  assert.equal(rich.raw, false, "nothing is left unmade");
  await shot("journal-rich");
  await sheet.locator("a.content-link", {hasText: "the ferryman"}).click();
  await page.waitForFunction(id => game.actors.get(id).sheet.rendered, id(1));
  // (the system may ask which sheet type a new actor is: those windows go before the roll)
  await page.waitForTimeout(500);
  await closeAll();
  await page.evaluate(id => game.journal.get(id).sheet.render(true), id(2));
  await sheet.locator("a.inline-roll.roll").waitFor();
  const before = await page.evaluate(() => game.messages.size);
  await sheet.locator("a.inline-roll.roll").click();
  await page.waitForFunction(n => game.messages.size === n + 1 && game.messages.contents.at(-1).rolls?.length === 1, before);
  result.rich = rich;
  await closeAll();

  // A click on a link inside an embedded page opens only that link
  const opened = await page.evaluate(async id => {
    const seen = [];
    const was = game.journal.get(id).sheet.render.bind(game.journal.get(id).sheet);
    const sheet = game.journal.get(id).sheet;
    await sheet.render(true);
    await new Promise(r => setTimeout(r, 300));
    const fig = sheet.element.querySelector("figure.content-embed");
    Hooks.once("renderJournalEntrySheet", () => seen.push("journal again"));
    fig?.click();
    await new Promise(r => setTimeout(r, 400));
    return {fig: !!fig, seen};
  }, id(2));
  assert.deepEqual(opened, {fig: true, seen: []}, "a click on an embed does not open its page");

  /* 2. A link in a chat message */
  await page.evaluate(id => ChatMessage.create({content: `<p>See @UUID[JournalEntry.${id}]{the log}.</p>`}), id(2));
  const chatLink = page.locator("#chat-log a.content-link", {hasText: "the log"}).last();
  await chatLink.waitFor();
  await chatLink.click();
  await page.waitForFunction(id => game.journal.get(id).sheet.rendered, id(2));
  await closeAll();

  // An immediate inline roll in a message is rolled when it is made, with the speaker's numbers, and kept; a deferred
  // one stays a button; nothing else in the text is touched
  const made = await page.evaluate(async id => {
    const odd = `<table><tr><td>[[not a roll in code]]</td></tr></table><code>[[2d6]]</code><br/>`;
    const m = await ChatMessage.create({content: `<p>Now [[1d1 + @grit]], later [[/r 1d1 + @grit]]{his grit}. @UUID[Actor.${id}]{Ivo}</p><section class="secret"><p>Quiet.</p></section>` + odd,
      speaker: {actor: id, alias: "Ivo"}});
    const plain = `<tr><td>Cell</td></tr><br/>`;
    const p = await ChatMessage.create({content: plain});
    return {stored: m._source.content, odd, plainKept: p._source.content === plain};
  }, id(1));
  assert.match(made.stored, /class="inline-roll inline-result"[^>]*>.*?5<\/a>/, "rolled at once with his grit (1 + 4) and kept");
  assert.match(made.stored, /\[\[\/r 1d1 \+ @grit\]\]\{his grit\}/, "the deferred roll is left to be made a button when shown");
  assert.ok(made.stored.endsWith(made.odd) && made.stored.includes(`<section class="secret">`), "the rest of the text, code and secret, as it was");
  assert.equal(made.plainKept, true, "a message with no roll is stored exactly as given");
  await page.waitForFunction(id => [...document.querySelectorAll("#chat-log a.content-link")].some(a => a.dataset.uuid === `Actor.${id}`), id(1));
  // Clicking the button rolls with the clicking person's numbers, as Foundry does: here, the token they control
  await page.evaluate(id => canvas.tokens.get(id)?.control({releaseOthers: true}), id(6));
  const before2 = await page.evaluate(() => game.messages.size);
  await page.locator("#chat-log a.inline-roll.roll", {hasText: "his grit"}).last().click();
  await page.waitForFunction(n => game.messages.size === n + 1, before2);
  const rolled = await page.evaluate(() => { const m = game.messages.contents.at(-1); return {total: m.rolls[0]?.total, speaker: m._source.speaker?.actor}; });
  assert.deepEqual(rolled, {total: 5, speaker: id(1)}, "the controlled token's numbers, spoken as him");
  await page.evaluate(() => canvas.tokens.releaseAll());
  result.inline = {rolled};

  /* 3. Showing to players */
  await page.evaluate(id => game.journal.get(id).sheet.render(true), id(2));
  await page.locator(".journal-sheet [data-action=toggleControls]").first().click();
  await page.locator(".controls-dropdown [data-action=showPlayers] button").click();
  await page.waitForFunction(() => [...document.querySelectorAll("#notifications li")].some(li => /Shown to the players: Ferry log/.test(li.textContent)));
  await page.waitForFunction(() => !!document.querySelector(".journal-sheet .journal-page-content") && !document.querySelector(".journal-sheet .journal-page-content section.secret"));
  // (shown to the players, the secret text is left out, also for the Storyteller's screen)
  await page.locator(".journal-sheet .journal-page-link", {hasText: "The river map"}).click();
  await page.locator(".journal-sheet article.journal-page > img").click();
  await page.locator(".image-popout img").waitFor();
  const shared = await page.evaluate(async () => {
    let seen = null; Hooks.once("shareImage", d => { seen = d; });
    const p = [...foundry.applications.instances.values()].find(a => a instanceof foundry.applications.apps.ImagePopout);
    await p.shareImage();
    return seen;
  });
  assert.equal(shared?.image, "worlds/parity7-test/art/map.png");
  await shot("image-popout");
  await closeAll();

  /* 4. The file picker */
  await page.evaluate(async () => { window.__picked = null; const fp = new FilePicker({type: "image", current: "worlds/parity7-test/art/map.png", callback: p => { window.__picked = p; }}); await fp.render({force: true}); });
  await page.locator(".filepicker li.file", {hasText: "map.png"}).waitFor();
  await page.locator(".filepicker li.file", {hasText: "map.png"}).click();
  await page.locator(".filepicker [data-action=choose]").click();
  await page.waitForFunction(() => window.__picked !== null);
  assert.equal(await page.evaluate(() => window.__picked), "worlds/parity7-test/art/map.png", "the chosen file goes to the callback");
  await page.waitForFunction(() => document.querySelectorAll(".filepicker").length === 0, null, {timeout: 5000});  // choosing closes the picker
  // New folder and upload, in the world folder
  await page.evaluate(async () => { const fp = new FilePicker({type: "image", current: "worlds/parity7-test/art/"}); await fp.render({force: true}); });
  await page.locator(".filepicker [data-action=newFolder]").click();
  await page.locator(".dialog input[name=name]").fill("uploads");
  await page.locator(".dialog button[type=submit], .dialog button[data-action=ok]").first().click();
  await page.locator(".filepicker .filepicker-path a", {hasText: "uploads"}).waitFor();
  await page.locator(".filepicker input[name=upload]").setInputFiles({name: "portrait.png", mimeType: "image/png", buffer: PNG});
  await page.locator(".filepicker li.file", {hasText: "portrait.png"}).waitFor();
  assert.ok(existsSync(join(WORLD, "art", "uploads", "portrait.png")), "uploaded into the world folder");
  await shot("filepicker");
  await closeAll();
  // A module-style upload into a Foundry data path: it lands in the app's files folder, the data folder is untouched
  const mod = await page.evaluate(async () => {
    try { await FilePicker.createDirectory("data", "wodx-assets/faces", {notify: false}); } catch (e) { /* there already in the data folder: made in ours */ }
    const r = await FilePicker.upload("data", "wodx-assets/faces", new File([new Uint8Array([137, 80, 78, 71])], "new.png", {type: "image/png"}), {}, {notify: false});
    const list = await FilePicker.browse("data", "wodx-assets/faces");
    const bad = await FilePicker.upload("data", "../outside", new File([new Uint8Array([1])], "x.png"), {}, {notify: false});
    const kind = await FilePicker.upload("data", "wodx-assets/faces", new File([new Uint8Array([1])], "run.exe"), {}, {notify: false});
    const up = name => new File([new Uint8Array([137, 80, 78, 71])], name, {type: "image/png"});
    const refused = {
      encoded: (await FilePicker.upload("data", "wodx-assets/%2E%2E/%2E%2E/escape", up("x.png"), {}, {notify: false}))?.status,
      backslash: (await FilePicker.upload("data", String.raw`wodx-assets\..\..\escape`, up("x.png"), {}, {notify: false}))?.status,
      program: (await FilePicker.upload("data", "modules/wodx-npc/art", up("x.png"), {}, {notify: false}))?.status,
      otherWorld: (await FilePicker.upload("data", "worlds/another-world/art", up("x.png"), {}, {notify: false}))?.status,
      svg: (await FilePicker.upload("data", "wodx-assets/faces", new File(["<svg/>"], "x.svg"), {}, {notify: false}))?.status,
      stream: (await FilePicker.upload("data", "wodx-assets/faces", up("a.txt:b.png"), {}, {notify: false}))?.status,
      reserved: (await FilePicker.upload("data", "wodx-assets/faces", up("CON.png"), {}, {notify: false}))?.status
    };
    // A module that makes its folder each time, as five WoDX modules do: the second time is "there already", by its own test
    let again = null;
    try { await FilePicker.createDirectory("data", "wodx-assets/faces"); } catch (e) { again = /exists/i.test(e.message); }
    return {r, files: list.files, bad: bad?.status, kind: kind?.status, refused, again};
  });
  assert.equal(mod.r.status, "success");
  assert.ok(existsSync(join(FILES, "wodx-assets", "faces", "new.png")), "in the app's own files folder");
  assert.deepEqual(mod.files.sort(), ["wodx-assets/faces/new.png", "wodx-assets/faces/old.png"], "both folders are listed together");
  assert.equal(mod.bad, "error", "a path that climbs out is refused");
  assert.equal(mod.kind, "error", "a kind of file that is not taken is refused");
  assert.deepEqual(mod.refused, {encoded: "error", backslash: "error", program: "error", otherWorld: "error", svg: "error", stream: "error", reserved: "error"});
  assert.equal(mod.again, true, "a folder there already is reported the way modules expect");
  assert.ok(!existsSync(join(ROOT, "escape")) && !existsSync(join(FILES, "..", "escape")), "nothing was written outside");
  assert.deepEqual(snapshot(DATA), dataBefore, "the Foundry data folder was not written");
  const served = await page.evaluate(async () => (await fetch("/wodx-assets/faces/new.png")).status);
  assert.equal(served, 200, "an uploaded file is served at its path");
  result.files = {mod};

  /* 5. Icons, and an SVG token picture */
  const icon = await page.evaluate(async () => { const r = await fetch("/icons/svg/sword.svg"); return {status: r.status, ours: (await r.text()).includes("#2a221c")}; });
  assert.deepEqual(icon, {status: 200, ours: true});
  await page.waitForFunction(id => { const t = canvas.tokens.get(id); return !!t?.mesh && t.mesh.texture?.valid && t.mesh.texture.width >= 64; }, id(6), {timeout: 10000});
  result.icons = icon;

  /* 6. CSS names */
  const css = await page.evaluate(() => ["--color-active", "--color-text-dark-secondary", "--color-border-light-highlight", "--wod-border-color", "--wod-bg-secondary",
    "--wod-bg-hover", "--wod-font-total-experience-value"].map(n => getComputedStyle(document.documentElement).getPropertyValue(n).trim()));
  assert.ok(css.every(Boolean), `every name has a value: ${css.join(", ")}`);

  /* 7. A tour */
  await page.evaluate(async () => {
    const T = foundry.nue.Tour;
    const tour = new T({id: "p7", namespace: "parity7", title: "Two steps", steps: [{id: "a", selector: "#chat-log", title: "The chat", content: "Messages."},
      {id: "b", selector: "#controls", title: "The tools", content: "Tools."}]});
    game.tours.register("parity7", "p7", tour);
    await tour.start();
  });
  await page.locator(".tour", {hasText: "The chat"}).waitFor();
  await page.locator(".tour [data-action=next]").click();
  await page.locator(".tour", {hasText: "The tools"}).waitFor();
  await page.locator(".tour [data-action=exit]").click();
  await page.waitForFunction(() => !document.querySelector(".tour"));
}

/* 8. A copy of a real world */
if ( SOURCE ) {
  await page.waitForTimeout(4000);
  const before = dataRoot ? snapshot(join(dataRoot, "wodx-assets", "parity7")) : {};
  const real = await page.evaluate(async () => {
    const out = {enrichers: (CONFIG.TextEditor.enrichers ?? []).map(e => e.id)};
    let ok = 0, broken = 0;
    for ( const e of game.journal ) for ( const p of e.pages ) {
      const t = p._source.text?.content ?? "";
      if ( !/@UUID\[/.test(t) ) continue;
      // An inert template: the page's pictures are not fetched (some are not on this PC)
      const tpl = document.createElement("template");
      tpl.innerHTML = await TextEditor.enrichHTML(t, {secrets: true, rolls: false});
      const d = tpl.content;
      ok += d.querySelectorAll("a.content-link:not(.broken)").length;
      broken += d.querySelectorAll("a.content-link.broken").length;
      // Every broken link is one whose document is not in this world
      for ( const a of d.querySelectorAll("a.content-link.broken") ) if ( fromUuidSync(a.dataset.uuid) ) out.wronglyBroken = (out.wronglyBroken ?? 0) + 1;
    }
    out.links = {ok, broken};
    const tour = game.tours.get("wodx-chronicle.wodx-players") ?? [...game.tours.values()][0];
    if ( tour ) { await tour.start(); await new Promise(r => setTimeout(r, 800)); out.tour = {id: tour.id, shown: !!document.querySelector(".tour")}; await tour.exit?.(); }
    const r = await FilePicker.upload("data", "wodx-assets/parity7", new File([new Uint8Array([137, 80, 78, 71])], "probe.png", {type: "image/png"}), {}, {notify: false});
    out.upload = r?.status;
    return out;
  });
  result.real = real;
  assert.ok(real.enrichers.includes("wodx-chronicle.know"), "wodx-chronicle's enricher is there");
  assert.ok(real.links.ok > 1000, `links made: ${JSON.stringify(real.links)}`);
  assert.equal(real.wronglyBroken ?? 0, 0, "a link is broken only when its document is not in the world");
  if ( real.tour ) assert.equal(real.tour.shown, true, "a WoDX tour starts");
  assert.equal(real.upload, "success");
  assert.ok(existsSync(join(FILES, "wodx-assets", "parity7", "probe.png")), "the module's upload is in the app's files folder");
  if ( dataRoot ) assert.deepEqual(snapshot(join(dataRoot, "wodx-assets", "parity7")), before, "and not in the Foundry data folder");
  await shot("real-world");
}

await page.evaluate(() => game.wodxStandIn.flush());
await app.close();
assert.deepEqual(errors, [], `no console or page errors:\n${errors.join("\n")}`);
result.seconds = Math.round((Date.now() - started) / 1000);
console.log(JSON.stringify(result, null, 1));
console.log("parity7: PASS");
