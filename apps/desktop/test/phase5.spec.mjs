/**
 * Phase 5 (the map), run by Playwright's Electron driver on an empty world folder, every WoDX module on:
 *  1. a scene made from the scene bar, given a test picture (drawn here, kept in the world folder) and fitted to it,
 *     is drawn on the map: canvasInit and canvasReady fire, the grid matches the scene, the picture shows;
 *  2. a vampire dragged from the character list onto the map becomes a token in the cell it was dropped on;
 *  3. a click controls the token; a mouse drag moves it to the cell it is dropped in (preMoveToken and moveToken fire);
 *     an arrow key moves it one space; the grid measures the path;
 *  4. a right click opens the token HUD with the modules' own buttons in it; a double click opens the vampire's sheet;
 *  4b. the wall tools draw a wall and a door from grid corner to grid corner; the door's control is WoDX Interactables'
 *     own class; walls stop moves and sight; a click opens and shuts the door, a right click locks it;
 *  4c. the region tools draw two regions; a double click opens one, a WoDX Atmosphere mood is added from its list and
 *     its own fields are edited; with a two-way teleport between them the token dragged into one ends in the other;
 *  4d. WoDX Paperdoll gives the token a sprite: the figure is drawn in the map's primary group by the token's texture
 *     settings (anchor, contain fit, double scale); a move is shown as a walk, the figure facing its way in the sheet's
 *     row and stepping through its frames;
 *  4e. the lighting tools make night and place a light by dragging out its reach; the light clears the darkness where
 *     it reaches and walls stop it; a double click opens its settings; a token with sight, controlled, sees what is lit
 *     in its line of sight and nothing behind the wall, and the rest of the map is hidden;
 *  5. an unlinked token's own actor takes damage without the world actor changing, and keeps it after a restart;
 *  6. every tool on the tool bar is pressed with the token controlled, with no error;
 *  7. after a restart the active scene is drawn again with its token where it was left;
 *  8. no console errors and no page errors, apart from the 404s phase 4 allows.
 * Usage: node test/phase5.spec.mjs [runLabel]. The world folder is WODX_WORLD_DIR (default: ../../../world-phase5).
 */
import assert from "node:assert/strict";
import {_electron as electron} from "playwright";
import {fileURLToPath} from "node:url";
import {dirname, join, resolve} from "node:path";
import {rmSync, mkdirSync, writeFileSync} from "node:fs";
import {deflateSync} from "node:zlib";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const WORLD = process.env.WODX_WORLD_DIR || resolve(APP, "..", "..", "..", "world-phase5");
const WORLD_ID = "phase5-test";
const label = process.argv[2] ?? "run";
const EXPECTED_404 = /\/worlds\/[^/]+\/wodx-sprites\/(manifest|request|status)\.json|^wodx:\/\/app\/wodx-assets\//;

/** A PNG of w x h: flagstones in two browns, so the picture can be seen under the grid. */
function testPicture(w, h) {
  const crc = buf => { let c, crc = 0xffffffff; for ( const b of buf ) { c = (crc ^ b) & 0xff; for ( let k = 0; k < 8; k++ ) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for ( let y = 0; y < h; y++ ) {
    raw[y * (w * 3 + 1)] = 0;
    for ( let x = 0; x < w; x++ ) {
      const light = ((Math.floor(x / 100) + Math.floor(y / 100)) % 2) === 0;
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = light ? 96 : 70; raw[o + 1] = light ? 80 : 56; raw[o + 2] = light ? 64 : 44;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

async function launch(errors, tag) {
  const app = await electron.launch({args: [APP], env: {...process.env, WODX_WORLD_DIR: WORLD}, timeout: 60000});
  const page = await app.firstWindow();
  await page.setViewportSize({width: 1400, height: 900}).catch(() => {});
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
  // The Chronicle clock is a window like any other: folded, so it does not sit over the tokens the test clicks
  await page.evaluate(async () => {
    ui.notifications.clear();
    for ( const a of foundry.applications.instances.values() ) if ( /clock/i.test(a.id) ) { await a.minimize?.(); a.setPosition?.({left: 640, top: 860}); }
  });
  return {app, page};
}

const closeAll = page => page.evaluate(async () => {
  const shut = async w => { try { await w.close(); } catch {} };
  for ( const a of [...foundry.applications.instances.values()] ) if ( !/clock/i.test(a.id) ) await shut(a);
  for ( const w of Object.values(ui.windows) ) await shut(w);
  document.getElementById("wodx-xcard")?.remove();
  ui.notifications.clear();
});

/** Where a map point is on the page. */
const onScreen = (page, p) => page.evaluate(({x, y}) => {
  const g = canvas.stage.toGlobal({x, y});
  const r = canvas.app.view.getBoundingClientRect();
  return {x: r.left + g.x, y: r.top + g.y};
}, p);

const started = Date.now();
rmSync(WORLD, {recursive: true, force: true});
mkdirSync(join(WORLD, "maps"), {recursive: true});
writeFileSync(join(WORLD, "world.json"), JSON.stringify({id: WORLD_ID, title: "Phase 5 test", flags: {wodx: {phase: 5}}}));
writeFileSync(join(WORLD, "maps", "flagstones.png"), testPicture(1500, 1000));
const errors = [];
process.on("exit", code => { if ( code && errors.length ) console.error(errors.join("\n")); });
const result = {label, world: WORLD};
let {app, page} = await launch(errors, "first");

/* 1. A scene from the scene bar */
await page.evaluate(() => {
  window.__fired = [];
  for ( const h of ["canvasInit", "canvasReady", "preMoveToken", "moveToken", "controlToken", "renderTokenHUD"] ) Hooks.on(h, () => window.__fired.push(h));
});
await page.click("#navigation .scene-new");
const cfg = page.locator(".wodx-window.scene-config");
await cfg.waitFor();
await cfg.locator('[name="name"]').fill("Flagstone yard");
await cfg.locator('[name="background.src"]').fill(`worlds/${WORLD_ID}/maps/flagstones.png`);
await cfg.locator(".fit-picture").click();
await page.waitForFunction(() => document.querySelector('.scene-config [name="width"]').value === "1500");
await cfg.locator('[name="padding"]').fill("0.1");
await cfg.locator('[name="grid.distance"]').fill("1.5");
await cfg.locator('[name="grid.units"]').fill("m");
await cfg.locator('button[type="submit"]').click();
await cfg.waitFor({state: "detached"});
await page.click("#navigation .scene");
await page.waitForFunction(() => canvas.ready && canvas.scene?.name === "Flagstone yard");
await page.click("#navigation .scene-activate");
await page.waitForFunction(() => game.scenes.active?.name === "Flagstone yard");
result.scene = await page.evaluate(() => ({fired: [...window.__fired], dims: {w: canvas.dimensions.sceneWidth, h: canvas.dimensions.sceneHeight, x: canvas.dimensions.sceneX},
  grid: {size: canvas.grid.size, distance: canvas.grid.distance, units: canvas.grid.units}, background: canvas.background.children.length}));
assert.ok(result.scene.fired.includes("canvasInit") && result.scene.fired.includes("canvasReady"), "canvasInit and canvasReady fire");
assert.deepEqual(result.scene.dims, {w: 1500, h: 1000, x: 200}, "the scene is fitted to its picture, with its padding");
assert.deepEqual(result.scene.grid, {size: 100, distance: 1.5, units: "m"});
assert.equal(result.scene.background, 2, "the picture is drawn over the scene's colour");

/* 2. A vampire dragged onto the map */
await page.click("#new-vampire");
await page.locator(".wodx-window[id^=WodxVampireSheet]").waitFor();
const typeDialog = page.locator(".wodx-window.wod-dialog", {hasText: "Set sheet type"});
if ( await typeDialog.count() ) {
  await typeDialog.locator("button.actionbutton[data-value=general]").first().click();
  await typeDialog.locator("#actionButton").click();
  await typeDialog.waitFor({state: "detached"});
}
await closeAll(page);
// Look at the middle of the yard at full size, clear of the page's own panel
await page.evaluate(() => canvas.pan({x: 800, y: 500, scale: 1}));
const cellCentre = await onScreen(page, {x: 200 + 3 * 100 + 50, y: 100 + 2 * 100 + 50});
const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
await page.dispatchEvent("#actors .actor-open", "dragstart", {dataTransfer});
await page.dispatchEvent("#board", "dragover", {dataTransfer, clientX: cellCentre.x, clientY: cellCentre.y});
await page.dispatchEvent("#board", "drop", {dataTransfer, clientX: cellCentre.x, clientY: cellCentre.y});
await page.waitForFunction(() => canvas.tokens.placeables.length === 1 && canvas.tokens.placeables[0].mesh);
const placed = await page.evaluate(() => { const t = canvas.tokens.placeables[0]; return {x: t.document.x, y: t.document.y, name: t.name, link: t.document.actorLink, actor: t.actor?.name}; });
assert.deepEqual({x: placed.x, y: placed.y}, {x: 500, y: 300}, "the token is in the cell it was dropped on");
assert.equal(placed.actor, "New vampire");
result.placed = placed;

/* 3. Control, drag, keys, measure */
let at = await onScreen(page, {x: 550, y: 350});
await page.mouse.click(at.x, at.y);
assert.equal(await page.evaluate(() => canvas.tokens.controlled.length), 1, "a click controls the token");
// (a second press straight after the click would be a double click)
await page.waitForTimeout(500);
await page.mouse.move(at.x, at.y);
await page.mouse.down();
const to = await onScreen(page, {x: 850, y: 550});
await page.mouse.move((at.x + to.x) / 2, (at.y + to.y) / 2, {steps: 5});
await page.mouse.move(to.x, to.y, {steps: 5});
await page.mouse.up();
await page.waitForFunction(() => canvas.tokens.placeables[0].document.x === 800 && canvas.tokens.placeables[0].document.y === 500);
await page.waitForFunction(() => window.__fired.includes("moveToken"));
await page.keyboard.press("ArrowLeft");
await page.waitForFunction(() => canvas.tokens.placeables[0].document.x === 700);
result.moved = await page.evaluate(() => ({x: canvas.tokens.placeables[0].document.x, y: canvas.tokens.placeables[0].document.y,
  fired: window.__fired.filter(h => /Move/.test(h)), measure: canvas.grid.measurePath([{x: 250, y: 150}, {x: 750, y: 550}])}));
assert.ok(result.moved.fired.includes("preMoveToken"));
assert.equal(result.moved.measure.spaces, 5, "a diagonal counts one space");
assert.equal(result.moved.measure.distance, 7.5);

/* 4. HUD and sheet */
await page.waitForFunction(() => !canvas.tokens.placeables[0].movementAnimationPromise);
at = await onScreen(page, {x: 750, y: 550});
await page.mouse.click(at.x, at.y, {button: "right"});
const hud = page.locator("#token-hud");
await hud.waitFor();
result.hud = await hud.locator(".control-icon").evaluateAll(els => els.map(e => e.className));
assert.ok(result.hud.some(c => /wix-hud/.test(c)), "WoDX Interactables adds its button to the token HUD");
await hud.locator('[data-action="target"]').click();
assert.equal(await page.evaluate(() => game.user.targets.size), 1, "the HUD targets the token");
await page.mouse.click(at.x, at.y, {button: "right"});
await hud.waitFor({state: "detached"});
await page.mouse.dblclick(at.x, at.y);
await page.locator(".wodx-window[id*=WodxVampireSheet]").first().waitFor();
await closeAll(page);

/* 4b. Walls and doors, drawn with the wall tools */
const drag = async (a, b) => {
  const p = await onScreen(page, a), q = await onScreen(page, b);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(q.x, q.y, {steps: 6});
  await page.mouse.up();
};
await page.click('#controls [data-control="walls"]');
await page.click('#controls [data-tool="walls"]');
await drag({x: 1000, y: 300}, {x: 1000, y: 800});
await page.click('#controls [data-tool="doors"]');
await drag({x: 1100, y: 300}, {x: 1100, y: 400});
await page.waitForFunction(() => canvas.scene.walls.size === 2 && canvas.walls.placeables.length === 2);
result.walls = await page.evaluate(() => {
  const be = CONFIG.Canvas.polygonBackends;
  const door = canvas.walls.placeables.find(w => w.isDoor);
  return {coords: canvas.scene.walls.contents.map(w => w.c), doorClass: door.doorControl?.constructor.name,
    blocked: be.move.testCollision({x: 950, y: 550}, {x: 1050, y: 550}, {type: "move", mode: "any"}),
    sight: be.sight.testCollision({x: 1050, y: 350}, {x: 1150, y: 350}, {type: "sight", mode: "any"})};
});
assert.deepEqual(result.walls.coords, [[1000, 300, 1000, 800], [1100, 300, 1100, 400]], "the walls are drawn from grid corner to grid corner");
assert.equal(result.walls.doorClass, "WodxDoorControl", "the door control is WoDX Interactables' own class");
assert.equal(result.walls.blocked, true);
assert.equal(result.walls.sight, true, "a shut door stops sight");
await page.click('#controls [data-control="tokens"]');
const doorAt = await onScreen(page, {x: 1100, y: 350});
await page.mouse.click(doorAt.x, doorAt.y);
await page.waitForFunction(() => canvas.scene.walls.find(w => w.door === 1)?.ds === 1);
assert.equal(await page.evaluate(() => CONFIG.Canvas.polygonBackends.sight.testCollision({x: 1050, y: 350}, {x: 1150, y: 350}, {type: "sight", mode: "any"})), false, "a click opens the door, and sight goes through");
await page.mouse.click(doorAt.x, doorAt.y, {button: "right"});
await page.waitForTimeout(300);
assert.equal(await page.evaluate(() => canvas.scene.walls.find(w => w.door === 1)?.ds), 1, "an open door cannot be locked");
await page.mouse.click(doorAt.x, doorAt.y);
await page.waitForFunction(() => canvas.scene.walls.find(w => w.door === 1)?.ds === 0);
await page.mouse.click(doorAt.x, doorAt.y, {button: "right"});
await page.waitForFunction(() => canvas.scene.walls.find(w => w.door === 1)?.ds === 2);
await page.mouse.click(doorAt.x, doorAt.y);
await page.waitForTimeout(300);
assert.equal(await page.evaluate(() => canvas.scene.walls.find(w => w.door === 1)?.ds), 2, "a locked door stays shut");
await closeAll(page);

/* 4c. Regions: drawn with the region tools, given behaviours, and a token sent through a teleport */
await page.click('#controls [data-control="regions"]');
await page.click('#controls [data-tool="rectangle"]');
await drag({x: 500, y: 100}, {x: 700, y: 300});
await drag({x: 1300, y: 600}, {x: 1500, y: 800});
await page.waitForFunction(() => canvas.scene.regions.size === 2 && canvas.regions.placeables.length === 2);
result.regions = await page.evaluate(() => ({shapes: canvas.scene.regions.contents.map(r => r.shapes[0]).map(s => [s.type, s.x, s.y, s.width, s.height]),
  types: Object.keys(CONFIG.RegionBehavior.dataModels)}));
assert.deepEqual(result.regions.shapes, [["rectangle", 500, 100, 200, 200], ["rectangle", 1300, 600, 200, 200]], "the regions are drawn grid corner to grid corner");
assert.ok(result.regions.types.includes("teleportToken") && result.regions.types.filter(t => t.startsWith("wodx-")).length >= 4,
  `the modules' behaviours are registered (${result.regions.types.join(", ")})`);
// A double click opens the region; a WoDX behaviour is added from its list and opened on its own sheet
await page.click('#controls [data-tool="select"]');
const inA = await onScreen(page, {x: 600, y: 200});
await page.mouse.dblclick(inA.x, inA.y);
const rcfg = page.locator(".wodx-window.region-config");
await rcfg.waitFor();
const moodType = result.regions.types.find(t => /atmosphere\.mood/.test(t));
await rcfg.locator(".new-behavior-type").selectOption(moodType);
await rcfg.locator('[data-do="add"]').click();
const bcfg = page.locator(".wodx-window.region-behavior-config");
await bcfg.waitFor();
assert.ok(await bcfg.locator('[name="system.gauntlet"]').count() === 1, "the behaviour's own fields are drawn");
await bcfg.locator('[name="system.gauntlet"]').fill("-1");
await bcfg.locator('button[type="submit"]').click();
await bcfg.waitFor({state: "detached"});
assert.equal(await page.evaluate(t => canvas.scene.regions.contents[0].behaviors.find(b => b.type === t)?.system.gauntlet, moodType), -1);
await closeAll(page);
// Two-way teleport between the regions, as WoDX's Umbral paths make them; the token walks into the first
await page.evaluate(async () => {
  const [a, b] = canvas.scene.regions.contents;
  const tp = to => ({type: "teleportToken", name: "Path", system: {destinations: [to.uuid], placement: "random", snap: true, choice: false}});
  await a.createEmbeddedDocuments("RegionBehavior", [tp(b)]);
  await b.createEmbeddedDocuments("RegionBehavior", [tp(a)]);
});
await page.click('#controls [data-control="tokens"]');
const tokAt = await page.evaluate(() => { const t = canvas.tokens.placeables[0].document; return {x: t.x + 50, y: t.y + 50}; });
await page.waitForTimeout(500);
await drag(tokAt, {x: 550, y: 150});
await page.waitForFunction(() => { const t = canvas.tokens.placeables[0].document; return t.x >= 1300 && t.x < 1500 && t.y >= 600 && t.y < 800; }, null, {timeout: 10000});
result.teleported = await page.evaluate(() => { const t = canvas.tokens.placeables[0].document; return {x: t.x, y: t.y, regions: [...t.regions].map(r => r.name)}; });
await page.waitForTimeout(500);
assert.deepEqual(await page.evaluate(() => { const t = canvas.tokens.placeables[0].document; return {x: t.x, y: t.y}; }), {x: result.teleported.x, y: result.teleported.y}, "it stays at the far end and does not bounce back");
await closeAll(page);

/* 4d. A sprite, and a move shown as a walk */
await page.evaluate(() => game.modules.get("wodx-paperdoll").api.sprites.give(canvas.tokens.placeables[0].document, "garou-homid"));
await page.waitForFunction(() => { const m = canvas.tokens.placeables[0]?.mesh; return m?.texture?.baseTexture?.width === 864; }, null, {timeout: 15000});
result.sprite = await page.evaluate(() => { const t = canvas.tokens.placeables[0], m = t.mesh, f = m.texture.frame;
  return {inPrimary: m.parent === canvas.primary, anchor: [m.anchor.x, m.anchor.y], scale: [m.scale.x, m.scale.y].map(v => Math.round(v * 1000) / 1000),
    frame: [f.x, f.y, f.width, f.height], at: [m.position.x - t.position.x, m.position.y - t.position.y]}; });
assert.equal(result.sprite.inPrimary, true, "the figure is drawn in the primary group");
assert.deepEqual(result.sprite.anchor, [0.5, 0.745]);
assert.deepEqual(result.sprite.scale, [1.786, 1.786], "contain fit in one square (100 / 112), doubled");
assert.deepEqual(result.sprite.frame.slice(2), [96, 112], "one frame of the sheet");
assert.deepEqual(result.sprite.at, [50, 50], "on the token's centre");
result.walk = await page.evaluate(async () => {
  const t = canvas.tokens.placeables[0], samples = [];
  const x0 = t.document.x;
  const done = t.document.update({x: x0 - 300});
  const end = performance.now() + 1200;
  while ( performance.now() < end ) {
    samples.push({anim: !!t.movementAnimationPromise, x: Math.round(t.position.x), fx: t.mesh.texture.frame.x, fy: t.mesh.texture.frame.y});
    await new Promise(r => requestAnimationFrame(r));
  }
  await done;
  return {samples, x0, x: t.document.x, shown: t.position.x};
});
{
  const moving = result.walk.samples.filter(s => s.anim);
  assert.ok(moving.length >= 5, `the move is shown over several frames (${moving.length})`);
  assert.ok(new Set(moving.map(s => s.x)).size >= 5, "the token walks, it does not jump");
  assert.ok(moving.every((s, k) => k === 0 || s.x <= moving[k - 1].x), "always toward its new place");
  assert.ok(moving.some(s => s.fy === 112), "the figure faces left (row 1)");
  assert.ok(new Set(moving.map(s => s.fx)).size >= 2, "and steps through its frames");
  assert.equal(result.walk.shown, result.walk.x, "it ends where the token is");
  result.walk = {frames: moving.length, columns: [...new Set(moving.map(s => s.fx / 96))]};
}

/* 4e. Lighting and vision */
// The brightness of the map at a point, as drawn on the page (0 to 255)
const shade = p => page.evaluate(({x, y}) => {
  canvas.app.renderer.render(canvas.app.stage);
  const g = canvas.stage.toGlobal({x, y});
  const px = canvas.app.renderer.extract.pixels(canvas.app.stage, new PIXI.Rectangle(Math.round(g.x), Math.round(g.y), 1, 1));
  return Math.round((px[0] + px[1] + px[2]) / 3);
}, p);
await page.waitForFunction(() => !canvas.tokens.placeables[0].movementAnimationPromise);
const dayShade = await shade({x: 1360, y: 450});
await page.click('#controls [data-control="lighting"]');
await page.click('#controls [data-tool="night"]');
await page.waitForFunction(() => canvas.scene.environment.darknessLevel === 1 && canvas.environment.darknessLevel === 1);
await page.click('#controls [data-tool="light"]');
await drag({x: 1300, y: 450}, {x: 1500, y: 450});
await page.waitForFunction(() => canvas.scene.lights.size === 1 && canvas.effects.lightSources.size === 1);
await page.waitForTimeout(300);
result.light = await page.evaluate(() => { const l = canvas.scene.lights.contents[0], s = [...canvas.effects.lightSources][0];
  return {x: l.x, y: l.y, dim: l.config.dim, bright: l.config.bright, reach: Math.round(s.radius),
    stopped: s.shape.contains(950, 450), inside: s.shape.contains(1400, 450)}; });
assert.deepEqual([result.light.x, result.light.y, result.light.dim, result.light.bright, result.light.reach], [1300, 450, 3, 1.5, 200],
  "a light of 3 m (200 pixels at 1.5 m a space) where the drag began");
assert.equal(result.light.inside, true);
result.shades = {day: dayShade, lit: await shade({x: 1360, y: 450}), dark: await shade({x: 850, y: 550})};
assert.ok(result.shades.dark < result.shades.day / 3, `night darkens the map (${JSON.stringify(result.shades)})`);
assert.ok(result.shades.lit > result.shades.dark * 2, "the light clears it where it reaches");
// A double click on the lamp opens its settings
await page.click('#controls [data-tool="select"]');
const lamp = await onScreen(page, {x: 1300, y: 450});
await page.mouse.dblclick(lamp.x, lamp.y);
const lcfg = page.locator(".wodx-window.ambient-light-config");
await lcfg.waitFor();
await lcfg.locator('[name="config.dim"]').fill("4");
await lcfg.locator('button[type="submit"]').click();
await page.waitForFunction(() => canvas.scene.lights.contents[0].config.dim === 4 && Math.round([...canvas.effects.lightSources][0].radius) === 267);
// A token with sight, controlled, sees through its own eyes
await page.evaluate(async () => { const t = canvas.tokens.placeables[0]; await t.document.update({sight: {enabled: true, range: 0}}); t.control(); });
await page.waitForFunction(() => canvas.effects.visionSources.size === 1);
await page.waitForTimeout(300);
result.vision = await page.evaluate(() => { const v = canvas.visibility, t = canvas.tokens.placeables[0];
  return {tokenVision: v.tokenVision, at: [t.document.x, t.document.y], lit: v.testVisibility({x: 1360, y: 450}), behindWall: v.testVisibility({x: 850, y: 550}),
    unlit: v.testVisibility({x: 1450, y: 850})}; });
assert.deepEqual([result.vision.tokenVision, result.vision.lit, result.vision.behindWall, result.vision.unlit], [true, true, false, false],
  `it sees the lit ground in its line of sight, not behind the wall nor in the dark (${JSON.stringify(result.vision)})`);
result.shades.unseen = await shade({x: 850, y: 550});
result.shades.seen = await shade({x: 1360, y: 450});
assert.ok(result.shades.unseen <= 3, "what it cannot see is hidden");
assert.ok(Math.abs(result.shades.seen - result.shades.lit) <= 8, "what it sees shows as it is lit");
// Back to day for the steps that follow; the light stays
await page.evaluate(async () => { const t = canvas.tokens.placeables[0]; t.release(); await t.document.update({sight: {enabled: false}}); });
await page.click('#controls [data-tool="day"]');
await page.waitForFunction(() => canvas.environment.darknessLevel === 0);
await page.click('#controls [data-control="tokens"]');
await closeAll(page);

/* 5. The token's own actor */
const own = await page.evaluate(async () => {
  const tok = canvas.tokens.placeables[0];
  const before = game.actors.contents[0].system.attributes.strength.value;
  await tok.actor.update({"system.attributes.strength.value": 4});
  return {isToken: tok.actor.isToken, tokenStr: tok.actor.system.attributes.strength.value, worldStr: game.actors.contents[0].system.attributes.strength.value, before,
    uuid: tok.actor.uuid};
});
assert.equal(own.isToken, true);
assert.equal(own.tokenStr, 4);
assert.equal(own.worldStr, own.before, "the world actor is untouched");
result.own = own;
await closeAll(page);

/* 6. Every tool, with the token controlled */
await page.evaluate(() => canvas.tokens.placeables[0].control());
const tools = await page.locator("#controls [data-tool]").evaluateAll(els => els.map(e => e.dataset.tool));
const toolErrors = [];
for ( const name of tools ) {
  const before = errors.length;
  await page.evaluate(() => canvas.tokens.placeables[0]?.control());
  await page.locator(`#controls [data-tool="${name}"]`).click({timeout: 5000});
  await page.waitForTimeout(400);
  if ( errors.length > before ) toolErrors.push(`${name}: ${errors.slice(before).join(" / ")}`);
  await closeAll(page);
}
result.tools = tools.length;
assert.deepEqual(toolErrors, [], "no tool raised an error with a token controlled");

const saved = await page.evaluate(async () => { await window.wodxTrial.flush(); const t = canvas.scene.tokens.contents[0]; return {x: t.x, y: t.y, id: t.id}; });
const savedWalls = await page.evaluate(() => canvas.scene.walls.contents.map(w => [w.c, w.door, w.ds]));
await page.screenshot({path: join(APP, "test-results", `phase5-${label}-map.png`)}).catch(() => {});
await app.close();

/* 7. Restart */
({app, page} = await launch(errors, "second"));
const back = await page.evaluate(() => ({ready: canvas.ready, scene: canvas.scene?.name, tokens: canvas.tokens.placeables.map(t => ({id: t.id, x: t.document.x, y: t.document.y})),
  str: canvas.tokens.placeables[0]?.actor?.system.attributes.strength.value, worldStr: game.actors.contents[0].system.attributes.strength.value}));
assert.equal(back.ready, true, "the active scene is drawn at start");
assert.equal(back.scene, "Flagstone yard");
assert.deepEqual(back.tokens, [saved], "the token is where it was left");
assert.equal(back.str, 4, "the token's own actor kept its change");
await page.waitForFunction(() => canvas.tokens.placeables[0]?.mesh?.texture?.baseTexture?.width === 864, null, {timeout: 15000});
assert.equal(await page.evaluate(() => canvas.tokens.placeables[0].document.flags["wodx-paperdoll"]?.sprite), "garou-homid", "the sprite comes back");
assert.equal(back.worldStr, own.before);
result.back = back;
assert.deepEqual(await page.evaluate(() => canvas.scene.walls.contents.map(w => [w.c, w.door, w.ds])), savedWalls, "the walls and the locked door come back");
assert.equal(await page.evaluate(() => canvas.walls.placeables.filter(w => w.doorControl).length), 1);
assert.deepEqual(await page.evaluate(() => [canvas.scene.lights.size, canvas.effects.lightSources.size, canvas.scene.lights.contents[0]?.config.dim]), [1, 1, 4], "the light comes back");
await app.close();

result.consoleErrors = errors;
result.seconds = Math.round((Date.now() - started) / 100) / 10;
mkdirSync(join(APP, "test-results"), {recursive: true});
writeFileSync(join(APP, "test-results", `phase5-${label}.json`), JSON.stringify(result, null, 1));
assert.deepEqual(errors, [], "no console errors");
console.log(`PASS ${label}: scene drawn, token dropped, dragged, moved by key, HUD (${result.hud.length} buttons), sheet, walls and a door, regions and a teleport, a walking sprite (${result.walk.frames} frames), a light and token vision, own actor, ${result.tools} tools, restart; ${result.seconds}s`);
