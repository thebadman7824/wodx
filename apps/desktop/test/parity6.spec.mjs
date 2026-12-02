/**
 * Parity phase 6 (the map), run by Playwright's Electron driver:
 *  1. levels: on a scene with two levels the level bar shows them, the level on screen is the first, picking the other
 *     shows its picture and only the tile that belongs to it, and a controlled token's elevation chooses the level;
 *  2. drawings: a rectangle dragged out with the drawing tool is made and drawn; a double click opens its window,
 *     whose text is saved and shown; Delete takes it away; a freehand line and a text are made too;
 *  3. templates: a circle and a cone dragged out are made with their size and direction;
 *  4. tiles, sounds and notes: dragged out or clicked onto the map, each opens its own window; the sound's window
 *     saves its file and reach;
 *  5. a wall's window makes it a door;
 *  6. the ruler: a drag with the ruler tool shows the distance along the grid;
 *  7. fog: on a scene with token vision, the ground a token saw is saved with the world, and it is still there after
 *     the app is closed and started again;
 *  8. with WODX_PARITY6_SOURCE (a copy of a real world): its scenes with levels show the Penumbra's picture from the
 *     level bar, its drawings are drawn, and every kind of map document opens its window;
 *  9. no console errors and no page errors, apart from the 404s the phases allow and the offline app refusing web
 *     pictures.
 * Usage: node test/parity6.spec.mjs [runLabel]. Its folders go in ../../../parity6-test (WODX_PARITY6_DIR to change).
 */
import assert from "node:assert/strict";
import {_electron as electron} from "playwright";
import {fileURLToPath} from "node:url";
import {dirname, join, resolve} from "node:path";
import {rmSync, mkdirSync, writeFileSync, cpSync, readFileSync} from "node:fs";
import {deflateSync} from "node:zlib";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = process.env.WODX_PARITY6_DIR || resolve(APP, "..", "..", "..", "parity6-test");
const WORLD = join(ROOT, "world");
const SOURCE = process.env.WODX_PARITY6_SOURCE || null;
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
const id = n => `P6${String(n).padStart(14, "0")}`;
/** A plain one-colour PNG, made here, for a level's picture. */
function png(w, h, [r, g, b]) {
  const crcTable = Array.from({length: 256}, (_, n) => { let c = n; for ( let k = 0; k < 8; k++ ) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = buf => { let c = 0xffffffff; for ( const x of buf ) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({length: w}, () => [r, g, b]).flat())]);
  const raw = Buffer.concat(Array.from({length: h}, () => row));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
if ( SOURCE ) cpSync(SOURCE, WORLD, {recursive: true});
else {
  mkdirSync(join(WORLD, "maps"), {recursive: true});
  writeFileSync(join(WORLD, "maps", "ground.png"), png(100, 80, [122, 92, 58]));
  writeFileSync(join(WORLD, "maps", "upper.png"), png(100, 80, [58, 92, 122]));
  writeFileSync(join(WORLD, "world.json"), JSON.stringify({id: "parity6-test", title: "Parity 6 test", flags: {wodx: {phase: 7}}, activeModules: []}));
  writeFileSync(join(WORLD, "actors.json"), JSON.stringify([
    {_id: id(1), name: "Ivo", type: "Mortal", system: {}, items: [], effects: [], prototypeToken: {name: "Ivo", actorLink: true}}]));
  writeFileSync(join(WORLD, "journal.json"), JSON.stringify([{_id: id(2), name: "Ferry log", pages: [], folder: null}]));
  const ground = "lvGround00000000", upper = "lvUpper000000000";
  writeFileSync(join(WORLD, "scenes.json"), JSON.stringify([
    {_id: id(3), name: "Tower", active: true, navigation: true, width: 1000, height: 800, padding: 0, background: {src: null}, initialLevel: ground,
      grid: {size: 100, type: 1, distance: 1.5, units: "m"}, tokenVision: false, environment: {darknessLevel: 0},
      levels: [{_id: ground, name: "Ground", elevation: {bottom: 0, top: 9}, background: {src: "worlds/parity6-test/maps/ground.png"}},
        {_id: upper, name: "Upper floor", elevation: {bottom: 10, top: 19}, background: {src: "worlds/parity6-test/maps/upper.png"}}],
      tokens: [{_id: id(4), name: "Ivo", actorId: id(1), actorLink: true, x: 100, y: 100, width: 1, height: 1, elevation: 0, texture: {src: null}}],
      tiles: [{_id: id(5), x: 600, y: 100, width: 200, height: 200, texture: {src: null}, levels: [upper], hidden: false, alpha: 1},
        {_id: id(6), x: 600, y: 400, width: 200, height: 200, texture: {src: null}, levels: [ground], hidden: false, alpha: 1}],
      walls: [{_id: id(7), c: [400, 500, 400, 700], move: 20, sight: 20, light: 20, sound: 20, door: 0, ds: 0}],
      regions: [{_id: id(10), name: "Loft", color: "#88aaff", visibility: 2, levels: [upper], shapes: [{type: "rectangle", x: 100, y: 600, width: 200, height: 150}],
        elevation: {bottom: null, top: null}, behaviors: []}],
      lights: [], notes: [], sounds: [], drawings: [], templates: []},
    {_id: id(8), name: "Cellar", active: false, navigation: true, width: 1000, height: 800, padding: 0, background: {src: null},
      grid: {size: 100, type: 1, distance: 1.5, units: "m"}, tokenVision: true, environment: {darknessLevel: 0, globalLight: {enabled: true}},
      tokens: [{_id: id(9), name: "Ivo", actorId: id(1), actorLink: true, x: 100, y: 100, width: 1, height: 1, texture: {src: null}, sight: {enabled: true, range: 3}}],
      walls: [], lights: [], notes: [], sounds: [], regions: [], drawings: [], templates: [], tiles: []}]));
  writeFileSync(join(WORLD, "settings.json"), JSON.stringify({"worldofdarkness.worldVersion": "7.3.2", "worldofdarkness.readmessage01": true}));
}

async function launch() {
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
  return {app, page};
}

let {app, page} = await launch();
const shot = name => page.screenshot({path: join(ROOT, `${name}.png`)});
const onScreen = p => page.evaluate(({x, y}) => {
  const g = canvas.stage.toGlobal({x, y});
  const r = canvas.app.view.getBoundingClientRect();
  return {x: r.left + g.x, y: r.top + g.y};
}, p);
const drag = async (from, to, {steps = 8} = {}) => {
  const a = await onScreen(from), b = await onScreen(to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, {steps});
  await page.mouse.move(b.x, b.y, {steps});
  await page.mouse.up();
};
const tool = async (group, t) => {
  await page.click(`#controls [data-control="${group}"]`);
  await page.click(`#controls [data-tool="${t}"]`);
};
const closeAll = () => page.evaluate(async () => { for ( const a of [...foundry.applications.instances.values()] ) await a.close(); });

if ( !SOURCE ) {
  await page.evaluate(async () => { await canvas.draw(game.scenes.getName("Tower")); await new Promise(r => setTimeout(r, 500)); canvas.pan({x: 500, y: 400, scale: 0.8}); });

  /* 1. Levels */
  await page.waitForSelector("#level-bar .level.active");
  const lv = await page.evaluate(() => ({buttons: [...document.querySelectorAll("#level-bar .level")].map(b => b.textContent), level: canvas.level?.name,
    tiles: canvas.tiles.placeables.filter(t => t.visible).map(t => t.id)}));
  assert.deepEqual(lv.buttons, ["Upper floor", "Ground"], "the level bar lists the levels, highest first");
  assert.equal(lv.level, "Ground", "the scene starts on its initial level");
  assert.deepEqual(lv.tiles, [id(6)], "only the ground's tile shows");
  const pictureOf = () => page.evaluate(() => canvas.backgroundSprite?.texture?.baseTexture?.resource?.url ?? canvas.backgroundSprite?.texture?.baseTexture?.cacheId ?? null);
  const groundPic = await pictureOf();
  const regionDown = await page.evaluate(id => canvas.regions.get(id)?.visible, id(10));
  assert.equal(regionDown, false, "and not on the ground floor");
  await page.click('#level-bar .level:has-text("Upper floor")');
  await page.waitForFunction(() => canvas.level?.name === "Upper floor");
  await page.waitForFunction(id => canvas.tiles.placeables.filter(t => t.visible).map(t => t.id).join() === id, id(5));
  const upperPic = await pictureOf();
  assert.ok(groundPic && upperPic && groundPic !== upperPic, `the upper floor shows its own picture: ${groundPic} then ${upperPic}`);
  const tokenShown = await page.evaluate(id => canvas.tokens.get(id).visible, id(4));
  const regionUp = await page.evaluate(id => canvas.regions.get(id)?.visible, id(10));
  assert.equal(regionUp, true, "the upper floor's region shows on the upper floor");
  assert.equal(tokenShown, false, "a token on the ground floor is not shown on the upper floor");
  await shot("level-upper");
  // A controlled token's elevation chooses the level
  await page.evaluate(id => canvas.tokens.get(id).control({releaseOthers: true}), id(4));
  await page.waitForFunction(() => canvas.level?.name === "Ground");
  await page.evaluate(id => canvas.scene.tokens.get(id).update({elevation: 12}), id(4));
  await page.waitForFunction(() => canvas.level?.name === "Upper floor");
  const followed = await page.evaluate(id => ({level: canvas.level.name, shown: canvas.tokens.get(id).visible}), id(4));
  assert.equal(followed.shown, true, "the token is shown on the level it stands on");
  await page.evaluate(id => { canvas.scene.tokens.get(id).update({elevation: 0}); canvas.tokens.releaseAll(); }, id(4));
  result.levels = {...lv, followed, pictures: {groundPic, upperPic}};

  /* 2. Drawings */
  await page.evaluate(() => canvas.viewLevel(canvas.scene.levels.getName?.("Ground") ?? [...canvas.scene.levels].find(l => l.name === "Ground")));
  await tool("drawings", "rect");
  await drag({x: 150, y: 450}, {x: 350, y: 550});
  await page.waitForFunction(() => canvas.drawings.placeables.length === 1);
  const rect = await page.evaluate(() => { const d = canvas.drawings.placeables[0].document._source; return {x: d.x, y: d.y, w: d.shape.width, h: d.shape.height, type: d.shape.type, levels: d.levels}; });
  assert.ok(Math.abs(rect.w - 200) <= 2 && Math.abs(rect.h - 100) <= 2 && rect.type === "r", `the rectangle: ${JSON.stringify(rect)}`);
  assert.deepEqual(rect.levels, ["lvGround00000000"], "it belongs to the level it was drawn on");
  await tool("drawings", "select");
  const mid = await onScreen({x: 250, y: 500});
  await page.mouse.dblclick(mid.x, mid.y);
  await page.waitForSelector(".drawing-config");
  await page.fill('.drawing-config [name="text"]', "Well");
  await page.click('.drawing-config button[type="submit"]');
  await page.waitForFunction(() => canvas.drawings.placeables[0]?.label?.text === "Well");
  await shot("drawing");
  await page.mouse.click(mid.x, mid.y);
  await page.keyboard.press("Delete");
  await page.waitForFunction(() => canvas.drawings.placeables.length === 0);
  await tool("drawings", "freehand");
  await drag({x: 150, y: 650}, {x: 350, y: 720}, {steps: 12});
  await tool("drawings", "text");
  const tAt = await onScreen({x: 700, y: 650});
  await page.mouse.click(tAt.x, tAt.y);
  await page.waitForSelector(".drawing-config");
  await closeAll();
  await page.waitForFunction(() => canvas.drawings.placeables.length === 2);
  result.drawings = {rect, made: await page.evaluate(() => canvas.drawings.placeables.map(d => d.document._source.shape.type + (d.document._source.text ? `:${d.document._source.text}` : "")))};
  assert.deepEqual(result.drawings.made.sort(), ["f", "r:Text"]);

  /* 3. Templates */
  await tool("templates", "circle");
  await drag({x: 250, y: 250}, {x: 400, y: 250});
  await page.waitForFunction(() => canvas.templates.placeables.length === 1);
  await tool("templates", "cone");
  await drag({x: 250, y: 250}, {x: 250, y: 450});
  await page.waitForFunction(() => canvas.templates.placeables.length === 2);
  const tpl = await page.evaluate(() => canvas.templates.placeables.map(t => { const d = t.document._source; return {t: d.t, distance: d.distance, direction: d.direction}; }));
  assert.deepEqual(tpl[0], {t: "circle", distance: 2.25, direction: 0}, "150 pixels on a 1.5 m grid of 100: 2.25 m");
  assert.deepEqual(tpl[1], {t: "cone", distance: 3, direction: 90});
  await shot("templates");
  // A template picked and dragged is saved and drawn where it was let go
  await tool("templates", "select");
  await drag({x: 330, y: 250}, {x: 530, y: 250});
  await page.waitForFunction(() => canvas.templates.placeables.some(t => t.document._source.t === "circle" && t.document._source.x === 450));
  const placed = await page.evaluate(() => { const t = canvas.templates.placeables.find(x => x.document._source.t === "circle"); const b = t.area.getBounds(); const c = canvas.stage.toLocal({x: b.x + b.width / 2, y: b.y + b.height / 2}); return {x: Math.round(c.x), y: Math.round(c.y), pos: [t.position.x, t.position.y]}; });
  assert.ok(Math.abs(placed.x - 450) < 8 && Math.abs(placed.y - 250) < 8 && placed.pos[0] === 0, `drawn where it was left: ${JSON.stringify(placed)}`);
  result.templates = {tpl, placed};

  /* 4. Tiles, sounds and notes */
  // A tile dragged out from on top of the token: the tile tool takes the press, not the token
  const tokenBefore = await page.evaluate(id => ({x: canvas.scene.tokens.get(id)._source.x, controlled: canvas.tokens.controlled.length}), id(4));
  await tool("tiles", "tile");
  await drag({x: 150, y: 150}, {x: 350, y: 350});
  await page.waitForSelector(".tile-config");
  await closeAll();
  const tokenAfter = await page.evaluate(id => ({x: canvas.scene.tokens.get(id)._source.x, controlled: canvas.tokens.controlled.length}), id(4));
  assert.deepEqual(tokenAfter, tokenBefore, "the token was not picked or moved");
  await tool("sounds", "sound");
  await drag({x: 800, y: 700}, {x: 950, y: 700});
  await page.waitForSelector(".ambient-sound-config");
  await page.fill('.ambient-sound-config [name="path"]', "sounds/notify.wav");
  await page.fill('.ambient-sound-config [name="radius"]', "4");
  await page.click('.ambient-sound-config button[type="submit"]');
  await page.waitForFunction(() => canvas.scene.sounds.contents.some(s => s._source.path === "sounds/notify.wav" && s._source.radius === 4));
  await tool("notes", "note");
  const nAt = await onScreen({x: 850, y: 150});
  await page.mouse.click(nAt.x, nAt.y);
  await page.waitForSelector(".note-config");
  await page.selectOption('.note-config [name="entryId"]', id(2));
  await page.click('.note-config button[type="submit"]');
  await page.waitForFunction(id => canvas.scene.notes.contents.some(n => n._source.entryId === id), id(2));
  result.made = await page.evaluate(() => ({tiles: canvas.scene.tiles.size, sounds: canvas.scene.sounds.size, notes: canvas.scene.notes.size, noteLevels: canvas.scene.notes.contents[0]._source.levels}));
  assert.deepEqual({tiles: result.made.tiles, sounds: result.made.sounds, notes: result.made.notes}, {tiles: 3, sounds: 1, notes: 1});

  /* 5. A wall's window */
  await page.evaluate(id => canvas.scene.walls.get(id).sheet.render(true), id(7));
  await page.waitForSelector(".wall-config");
  await page.selectOption('.wall-config [name="door"]', "1");
  await page.click('.wall-config button[type="submit"]');
  await page.waitForFunction(id => canvas.scene.walls.get(id)._source.door === 1, id(7));

  /* 6. The ruler */
  await tool("tokens", "ruler");
  const r0 = await onScreen({x: 150, y: 150}), r1 = await onScreen({x: 450, y: 150});
  await page.mouse.move(r0.x, r0.y);
  await page.mouse.down();
  await page.mouse.move(r1.x, r1.y, {steps: 8});
  const ruler = await page.evaluate(() => ({text: canvas.controls.ruler.label?.text, d: canvas.controls.ruler.totalDistance}));
  await shot("ruler");
  await page.mouse.up();
  assert.equal(ruler.text, "4.5 m", "three squares of 1.5 m");
  result.ruler = ruler;
  await page.click('#controls [data-control="tokens"]');
  await page.click('#controls [data-tool="select"]').catch(() => null);

  /* Gap rows D1, D2, D5, D9 and D10, and the polygon tool */
  await page.evaluate(() => { window.__fired = []; for ( const h of ["renderTileConfig", "renderWallConfig", "renderTileHUD", "renderTokenConfig"] ) Hooks.on(h, () => window.__fired.push(h)); });
  // D1: the settings windows fire their render hooks
  await page.evaluate(async () => { const t = canvas.scene.tiles.contents[0]; await t.sheet.render(true); await new Promise(r => setTimeout(r, 200)); await t.sheet.close();
    const w = canvas.scene.walls.contents[0]; await w.sheet.render(true); await new Promise(r => setTimeout(r, 200)); await w.sheet.close(); });
  // D2: right-click a tile with the tile tools out: its HUD, and its eye hides it
  await page.click('#controls [data-control="tiles"]');
  await page.click('#controls [data-tool="select"]');
  const tileAt = await onScreen({x: 700, y: 500});
  await page.mouse.click(tileAt.x, tileAt.y, {button: "right"});
  await page.waitForSelector("#tile-hud [data-action=visibility]");
  await page.click("#tile-hud [data-action=visibility]");
  await page.waitForFunction(id => canvas.scene.tiles.get(id)._source.hidden === true, id(6));
  await shot("tile-hud");
  await page.evaluate(() => canvas.tiles.hud.close());
  // Polygon: three corners, then a press on the first closes it
  await tool("drawings", "polygon");
  const pg = [{x: 520, y: 120}, {x: 620, y: 120}, {x: 570, y: 220}];
  for ( const q of pg ) { const a = await onScreen(q); await page.mouse.click(a.x, a.y); await page.waitForTimeout(400); }
  const first = await onScreen(pg[0]);
  await page.mouse.click(first.x, first.y);
  await page.waitForFunction(() => canvas.drawings.placeables.some(d => d.document._source.shape.type === "p"));
  const poly = await page.evaluate(() => canvas.drawings.placeables.find(d => d.document._source.shape.type === "p").document._source.shape.points.length);
  assert.equal(poly, 8, "three corners and back to the first");
  // D5: dragging a token shows the distance to where it would land (the token tools, with select, not the ruler)
  await page.evaluate(() => ui.controls.activate({control: "tokens", tool: "select"}));
  await page.waitForFunction(() => ui.controls.activeTool === "select" && canvas.tokens.interactiveChildren);
  const tokAt = await onScreen({x: 150, y: 150}), tokTo = await onScreen({x: 450, y: 150});
  await page.mouse.move(tokAt.x, tokAt.y);
  await page.mouse.down();
  await page.mouse.move(tokTo.x, tokTo.y, {steps: 8});
  const dragRuler = await page.evaluate(() => canvas.controls.ruler.label?.text ?? null);
  await page.mouse.up();
  assert.equal(dragRuler, "4.5 m", "three squares while the token is dragged");
  await page.waitForFunction(id => canvas.scene.tokens.get(id)._source.x === 400, id(4));
  const rulerGone = await page.evaluate(() => !canvas.controls.ruler.active);
  assert.equal(rulerGone, true, "the measure goes when the token is let go");
  // D9: weather, an animated light, a ring flash
  await page.evaluate(async () => { await canvas.scene.update({weather: "snow", "environment.darknessLevel": 0.8}); });
  await page.waitForFunction(() => canvas.weather.weather === "snow" && canvas.weather.particles.length > 0);
  await page.evaluate(() => canvas.scene.createEmbeddedDocuments("AmbientLight", [{x: 300, y: 600, config: {dim: 3, bright: 1.5, color: "#ff9a3c", alpha: 0.6, animation: {type: "torch", speed: 5, intensity: 5}}}]));
  await page.waitForFunction(() => canvas.lightingManager.animatedLights.length > 0);
  const flicker = await page.evaluate(async () => { const g = canvas.lightingManager.animatedLights[0].g; const seen = new Set(); for ( let i = 0; i < 10; i++ ) { seen.add(Math.round(g.alpha * 1000)); await new Promise(r => setTimeout(r, 60)); } return seen.size; });
  assert.ok(flicker > 3, `the torch flickers (${flicker} strengths seen)`);
  const flashed = await page.evaluate(id => canvas.tokens.get(id).ring.flashColor(Color.from("#3a7d2c"), {duration: 400}), id(4));
  assert.equal(flashed, true);
  await shot("weather-light");
  // D10: the token window's tabs; its light animation is saved
  await page.evaluate(id => canvas.scene.tokens.get(id).sheet.render(true), id(4));
  await page.waitForSelector(".token-config .sheet-tabs [data-tab=light]");
  await page.click(".token-config .sheet-tabs [data-tab=light]");
  await page.fill('.token-config [name="light.dim"]', "4");
  await page.fill('.token-config [name="light.color"]', "#ffcc88");
  await page.selectOption('.token-config [name="light.animation.type"]', "pulse");
  await page.click('.token-config button[type="submit"]');
  await page.waitForFunction(id => canvas.scene.tokens.get(id)._source.light?.animation?.type === "pulse", id(4));
  const fired = await page.evaluate(() => [...new Set(window.__fired)].sort());
  assert.deepEqual(fired, ["renderTileConfig", "renderTileHUD", "renderTokenConfig", "renderWallConfig"]);
  await page.evaluate(() => canvas.scene.update({weather: "", "environment.darknessLevel": 0}));
  result.gaps = {poly, dragRuler, flicker, flashed, fired};

  /* 7. Fog kept across a restart */
  await page.evaluate(async () => { await canvas.draw(game.scenes.getName("Cellar")); await new Promise(r => setTimeout(r, 600)); });
  await page.evaluate(() => canvas.tokens.placeables[0].control({releaseOthers: true}));
  await page.evaluate(id => canvas.scene.tokens.get(id).update({x: 500, y: 400}, {animate: false}), id(9));
  await page.waitForTimeout(800);
  // Leaving the scene saves what was explored (it is not saved by hand here)
  const saved = await page.evaluate(async () => {
    const sid = canvas.scene.id;
    await canvas.draw(game.scenes.getName("Tower"));
    // The picture is written out in the background as the scene closes; with software drawing that takes over a second
    for ( let i = 0; i < 150 && !game.wodxStandIn.fog.get(sid, game.user.id); i++ ) await new Promise(r => setTimeout(r, 100));
    await game.wodxStandIn.flush();
    return {length: game.wodxStandIn.fog.get(sid, game.user.id)?.length ?? 0, scene: sid};
  });
  assert.ok(saved.length > 100, "the explored ground is saved when the scene is left");
  const onDisk = JSON.parse(readFileSync(join(WORLD, "fog.json"), "utf8"));
  assert.ok(Object.values(onDisk[saved.scene] ?? {})[0]?.startsWith("data:image/png"), "fog.json holds it");
  await app.close();
  ({app, page} = await launch());
  const back = await page.evaluate(async sid => {
    await canvas.draw(game.scenes.get(sid));
    await new Promise(r => setTimeout(r, 800));
    // No token is controlled, so nothing new is explored: what shows is only what was saved
    const pixels = async () => { const c = canvas.app.renderer.extract.pixels(canvas.lightingManager.exploredTexture); let n = 0; for ( let i = 3; i < c.length; i += 4 ) if ( c[i] > 0 ) n++; return n; };
    const loaded = await pixels();
    canvas.lightingManager.resetExplored();
    const empty = await pixels();
    const ok = await canvas.fog.load();
    const reloaded = await pixels();
    return {ok, loaded, empty, reloaded};
  }, saved.scene);
  assert.equal(back.ok, true, "the saved fog is read back after a restart");
  assert.ok(back.loaded > 50 && back.empty === 0 && back.reloaded > 50, `explored ground is there after the restart: ${JSON.stringify(back)}`);
  await page.evaluate(() => canvas.fog.reset());
  result.fog = {saved: saved.length, back};
}

/* 8. A copy of a real world */
if ( SOURCE ) {
  // WoDX Solo sets its preset and follows the player's scene a few seconds after the world is ready: wait that out
  await page.waitForTimeout(4000);
  const real = await page.evaluate(async () => {
    const out = {};
    const multi = game.scenes.find(s => s.levels.size > 1 && [...s.levels].some(l => /penumbra/i.test(l.name)));
    if ( multi ) {
      await canvas.draw(multi);
      await new Promise(r => setTimeout(r, 1200));
      const pen = [...multi.levels].find(l => /penumbra/i.test(l.name));
      const before = canvas.backgroundSprite?.texture?.baseTexture?.cacheId ?? null;
      document.querySelector(`#level-bar [data-level-id="${pen.id}"]`)?.click();
      const t0 = Date.now();
      while ( Date.now() - t0 < 5000 && canvas.level?.id !== pen.id ) await new Promise(r => setTimeout(r, 100));
      await new Promise(r => setTimeout(r, 800));
      out.levels = {scene: multi.name, level: canvas.level?.name, bar: document.querySelectorAll("#level-bar .level").length, picture: !!canvas.backgroundSprite,
        src: pen._source.background?.src, changed: (canvas.backgroundSprite?.texture?.baseTexture?.cacheId ?? null) !== before,
        tilesShown: canvas.tiles.placeables.filter(t => t.visible).length, tiles: canvas.tiles.placeables.length};
    }
    const ds = game.scenes.find(s => s.drawings.size);
    if ( ds ) {
      await canvas.draw(ds);
      await new Promise(r => setTimeout(r, 800));
      out.drawings = {scene: ds.name, count: ds.drawings.size, drawn: canvas.drawings.placeables.filter(d => d.visible).length};
    }
    out.windows = {};
    for ( const [k, coll] of [["Tile", "tiles"], ["Wall", "walls"], ["Note", "notes"], ["AmbientSound", "sounds"], ["Drawing", "drawings"]] ) {
      const d = game.scenes.find(s => s[coll].size)?.[coll].contents[0];
      if ( !d ) continue;
      const app = d.sheet;
      await app.render(true);
      await new Promise(r => setTimeout(r, 200));
      out.windows[k] = !!app.element?.isConnected;
      await app.close();
    }
    return out;
  });
  result.real = real;
  if ( real.levels ) {
    assert.ok(/penumbra/i.test(real.levels.level), `the Penumbra is on screen: ${JSON.stringify(real.levels)}`);
    assert.ok(real.levels.picture && real.levels.changed, "its own picture is shown");
  }
  if ( real.drawings ) assert.equal(real.drawings.drawn, real.drawings.count, "every drawing of the scene is drawn");
  for ( const [k, v] of Object.entries(real.windows) ) assert.equal(v, true, `${k} opens its window`);
  await shot("real-world");
}

await page.evaluate(() => game.wodxStandIn.flush());
await app.close();
assert.deepEqual(errors, [], `no console or page errors:\n${errors.join("\n")}`);
result.seconds = Math.round((Date.now() - started) / 1000);
console.log(JSON.stringify(result, null, 1));
console.log("parity6: PASS");
