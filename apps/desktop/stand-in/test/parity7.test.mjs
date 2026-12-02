/**
 * Contract tests for parity phase 7: text, media and files. Secret text, the file picker's upload and new-folder
 * calls (and that they go only where main.js allows), the picture pop-out and showing to players, the app's own
 * core icons, and the CSS names the system's styles use. The page parts (links, inline rolls and embeds made in a
 * journal, the file picker window, uploads on disk, pictures drawn) are checked in test/parity7.spec.mjs.
 */
import assert from "node:assert/strict";
import {test, beforeEach} from "node:test";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {installStandIn, memoryStore} from "../index.mjs";
import {TextEditor} from "../texteditor.mjs";
import {FilePicker} from "../filepicker.mjs";
import {ICONS} from "../../tools/make-icons.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const APP = path.join(here, "..", "..");

beforeEach(async () => {
  await installStandIn({store: memoryStore(), world: {id: "t", title: "T", flags: {}}, modules: [],
    system: {id: "worldofdarkness", title: "WoD", version: "7"}, systemTemplate: {Actor: {types: ["Mortal"], Mortal: {}}}});
  globalThis.game.wodxStandIn.prepareDocuments();
});

/* Rich text */

test("TextEditor is the real one now, at both of Foundry's names", () => {
  assert.equal(globalThis.TextEditor, TextEditor);
  assert.equal(foundry.applications.ux.TextEditor.implementation, TextEditor);
  assert.ok(!game.wodxStandIn.stubs.includes("TextEditor"));
});

test("secret text is kept only for those allowed to see it", async () => {
  const html = `<p>Open.</p><section class="secret" id="s1"><p>Hidden.</p></section><p>After.</p>`;
  assert.equal(await TextEditor.enrichHTML(html, {secrets: false}), `<p>Open.</p><p>After.</p>`);
  assert.equal(await TextEditor.enrichHTML(html, {secrets: true}), html);
});

test("a module's enricher is kept in CONFIG.TextEditor.enrichers, as wodx-chronicle adds its own", () => {
  assert.ok(Array.isArray(CONFIG.TextEditor.enrichers));
});

test("previewHTML strips the HTML and keeps the first words", () => {
  assert.equal(TextEditor.previewHTML("<p>One <b>two</b> three</p>", 9), "One two t…");
});

/* The file picker */

function fakeFiles() {
  const calls = [];
  globalThis.wodxFile = {
    list: async t => ({target: t, files: [`${t}/a.webp`, `${t}/b.ogg`, `${t}/c.png`], dirs: [`${t}/sub`]}),
    upload: async a => { calls.push(["upload", a.target, a.name, a.data.length]); return {status: "success", path: `${a.target}/${a.name}`, message: "saved"}; },
    mkdir: async t => { calls.push(["mkdir", t]); return t === "there/already" ? {status: "exists"} : {status: "success", path: t}; }
  };
  return calls;
}

test("FilePicker is real now; browse narrows files to the extensions asked for", async () => {
  fakeFiles();
  try {
    assert.equal(foundry.applications.apps.FilePicker, FilePicker);
    assert.ok(!game.wodxStandIn.stubs.includes("FilePicker"));
    const r = await FilePicker.browse("data", "maps", {extensions: [".webp", ".png"]});
    assert.deepEqual(r.files, ["maps/a.webp", "maps/c.png"]);
    assert.deepEqual(r.dirs, ["maps/sub"]);
  } finally { delete globalThis.wodxFile; }
});

test("FilePicker.upload sends the file's bytes and gives back Foundry's {status, path}", async () => {
  const calls = fakeFiles();
  try {
    const file = new File([new Uint8Array([1, 2, 3, 4])], "face.webp", {type: "image/webp"});
    const r = await FilePicker.upload("data", "wodx-assets/faces", file, {}, {notify: false});
    assert.deepEqual(r, {status: "success", path: "wodx-assets/faces/face.webp", message: "saved"});
    assert.deepEqual(calls[0], ["upload", "wodx-assets/faces", "face.webp", 4]);
  } finally { delete globalThis.wodxFile; }
});

test("FilePicker.createDirectory makes a folder, and fails as Foundry's does when it is there already", async () => {
  const calls = fakeFiles();
  try {
    assert.equal(await FilePicker.createDirectory("data", "new/folder"), "new/folder");
    // Worded as Foundry's own error: the modules that make a folder each time test the message for "exists"
    await assert.rejects(FilePicker.createDirectory("data", "there/already"), err => /exists/i.test(err.message) && /EEXIST/.test(err.message));
    assert.deepEqual(calls.map(c => c[1]), ["new/folder", "there/already"]);
  } finally { delete globalThis.wodxFile; }
});

test("main.js writes only into the world folder or the app's own files folder (the code that decides, read)", () => {
  const src = fs.readFileSync(path.join(APP, "main.js"), "utf8");
  const fn = src.slice(src.indexOf("function writableDir"), src.indexOf("const UPLOAD_OK"));
  assert.match(fn, /worldDir\(\)/);
  assert.match(fn, /filesDir\(\)/);
  assert.doesNotMatch(fn, /dataDir\(\)/, "the Foundry data folder is never a place to write");
  assert.match(fn, /seg === "\.\."/, "a path that climbs out is refused");
});

/* Showing to players */

test("the picture pop-out and showing to players are there, at Foundry's names", () => {
  const Popout = foundry.applications.apps.ImagePopout;
  assert.equal(typeof Popout, "function");
  assert.equal(typeof Popout.shareImage, "function");
  const p = new Popout({src: "maps/a.webp", caption: "A map", window: {title: "Map"}});
  assert.equal(p.src, "maps/a.webp");
  assert.equal(p.title, "Map");
  assert.equal(typeof JournalEntry.prototype.show, "function");
  assert.equal(typeof JournalEntryPage.prototype.show, "function");
});

/* Icons */

test("the app's own core icons: one for every icons/svg name the world and modules use, made by tools/make-icons.mjs", () => {
  const dir = path.join(APP, "renderer", "icons", "svg");
  const needed = ["angel", "aura", "axe", "biohazard", "blind", "blood", "bones", "book", "bow", "cancel", "claw", "clockwork", "combat", "d10-grey", "d20-black",
    "d20-grey", "d20-highlight", "d6-grey", "dagger", "daze", "degen", "dice-target", "direction", "door-exit", "downgrade", "explosion", "eye", "falling", "fire",
    "frozen", "hammer", "holy-shield", "house", "invisible", "item-bag", "jar", "lightning", "mace", "mystery-man", "net", "padlock", "pawprint", "poison", "portal",
    "possession", "regen", "shield", "skull", "sleep", "sound", "statue", "stone-path", "stoned", "sun", "sword", "tankard", "target", "terror", "tombstone",
    "unconscious", "upgrade", "waterfall", "windmill", "wing"];
  for ( const n of needed ) assert.ok(fs.existsSync(path.join(dir, `${n}.svg`)), `${n}.svg`);
  for ( const [n, text] of Object.entries(ICONS) ) assert.equal(fs.readFileSync(path.join(dir, `${n}.svg`), "utf8"), text, `${n}.svg matches what the tool makes`);
});

/* CSS names */

test("the seven CSS names the system's styles use without defining are defined in the app's styles", () => {
  const css = fs.readFileSync(path.join(APP, "renderer", "app.css"), "utf8");
  for ( const n of ["--color-active", "--color-text-dark-secondary", "--color-border-light-highlight", "--wod-border-color", "--wod-bg-secondary", "--wod-bg-hover",
    "--wod-font-total-experience-value"] ) assert.match(css, new RegExp(`${n}\\s*:`), n);
});
