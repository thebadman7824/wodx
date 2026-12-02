/**
 * Contract tests for parity phase 6: the map. Scene levels and which level a thing belongs to, template shapes, the
 * tool groups Foundry has, the settings windows of map documents and what their forms save, and explored fog kept
 * with the world. The page parts (drawing on the map, the ruler, the level bar, fog across a restart) are checked in
 * test/parity6.spec.mjs.
 */
import assert from "node:assert/strict";
import {test, beforeEach} from "node:test";
import {installStandIn, memoryStore} from "../index.mjs";
import {levelsOf, initialLevelOf, levelAt, templateShape, mapControls, MAP_SHEETS, Drawing, MeasuredTemplate} from "../map.mjs";

let store;
beforeEach(async () => {
  store = memoryStore();
  await installStandIn({store, world: {id: "t", title: "T", flags: {}}, modules: [],
    system: {id: "worldofdarkness", title: "WoD", version: "7"}, systemTemplate: {Actor: {types: ["Mortal"], Mortal: {}}}});
  globalThis.game.wodxStandIn.prepareDocuments();
});

const levelled = () => Scene.create({name: "Church", initialLevel: "lv0000000000000a", levels: [
  {_id: "lv0000000000000b", name: "Penumbra", elevation: {bottom: 1000, top: 1008}, background: {src: "pen.webp"}},
  {_id: "lv0000000000000a", name: "Level", elevation: {bottom: 0, top: 8}, background: {src: "day.webp"}},
  {_id: "lv0000000000000c", name: "Shadowlands", elevation: {bottom: 2000, top: 2008}, background: {src: "shadow.webp"}}]});

/* Levels */

test("a scene's levels are documents, lowest first; the initial level is the one it names", async () => {
  const s = await levelled();
  assert.equal(s.levels.size, 3);
  assert.deepEqual(levelsOf(s).map(l => l.name), ["Level", "Penumbra", "Shadowlands"]);
  assert.equal(initialLevelOf(s).name, "Level");
  assert.equal(s.levels.get("lv0000000000000b").background.src, "pen.webp");
});

test("a level can be changed (as wodx-otherworlds changes a level's picture)", async () => {
  const s = await levelled();
  const l = s.levels.get("lv0000000000000b");
  await l.update({"background.src": "pen2.webp"});
  assert.equal(s.levels.get("lv0000000000000b")._source.background.src, "pen2.webp");
});

test("the level an elevation is in: the band that holds it, else the one below, else the lowest", async () => {
  const s = await levelled();
  assert.equal(levelAt(s, 0).name, "Level");
  assert.equal(levelAt(s, 8).name, "Level");
  assert.equal(levelAt(s, 1004).name, "Penumbra");
  assert.equal(levelAt(s, 30).name, "Level", "above a band, the level below");
  assert.equal(levelAt(s, 2500).name, "Shadowlands");
  assert.equal(levelAt(s, -5).name, "Level");
});

/* Templates */

test("template shapes: a circle of its size, a cone of its angle, a square by its diagonal, a ray of its width", () => {
  const per = 100;
  const circle = templateShape({t: "circle", x: 0, y: 0, distance: 2}, per);
  for ( let i = 0; i < circle.length; i += 2 ) assert.ok(Math.abs(Math.hypot(circle[i], circle[i + 1]) - 200) < 1e-6);
  const cone = templateShape({t: "cone", x: 0, y: 0, distance: 1, direction: 0, angle: 90}, per);
  assert.deepEqual(cone.slice(0, 2), [0, 0], "a cone starts at its point");
  const ys = cone.filter((v, i) => i % 2 === 1);
  assert.ok(Math.abs(Math.max(...ys) - 70.71) < 0.1 && Math.abs(Math.min(...ys) + 70.71) < 0.1, "45 degrees each side");
  assert.deepEqual(templateShape({t: "rect", x: 0, y: 0, distance: Math.SQRT2, direction: 45}, per).map(v => Math.round(v)), [0, 0, 100, 0, 100, 100, 0, 100]);
  const ray = templateShape({t: "ray", x: 0, y: 0, distance: 3, direction: 0, width: 1}, per).map(v => Math.round(v));
  assert.deepEqual(ray, [0, 50, 300, 50, 300, -50, 0, -50]);
});

test("drawings and templates are drawn by their own classes", () => {
  assert.equal(foundry.canvas.placeables.Drawing, Drawing);
  assert.equal(foundry.canvas.placeables.MeasuredTemplate, MeasuredTemplate);
  assert.equal(canvas.drawings.ObjectClass, Drawing);
  assert.equal(canvas.templates.ObjectClass, MeasuredTemplate);
});

/* Tools */

test("the tool groups Foundry has: templates, tiles, drawings, notes and sounds, and the ruler with the token tools", () => {
  ui.controls.render({reset: true});
  const c = ui.controls.controls;
  for ( const g of ["templates", "tiles", "drawings", "notes", "sounds"] ) assert.ok(c[g], `${g} group`);
  assert.deepEqual(Object.keys(c.templates.tools), ["select", "circle", "cone", "rect", "ray"]);
  assert.deepEqual(Object.keys(c.drawings.tools), ["select", "rect", "ellipse", "polygon", "freehand", "text"]);
  assert.ok(c.tokens.tools.ruler);
  assert.equal(c.tiles.layer, "tiles");
  // A module's hook sees them, to add its own tools
  let seen = null;
  Hooks.once("getSceneControlButtons", controls => { seen = Object.keys(controls); });
  ui.controls.render({reset: true});
  assert.ok(seen.includes("drawings"));
});

test("mapControls on its own adds the groups to what it is given", () => {
  const got = mapControls({tokens: {tools: {}}});
  assert.ok(got.tokens.tools.ruler && got.sounds && got.notes);
});

/* Settings windows */

test("every map document has its settings window: tile, wall, note, ambient sound, drawing, template", async () => {
  const s = await Scene.create({name: "Map"});
  const made = {
    Tile: (await s.createEmbeddedDocuments("Tile", [{x: 0, y: 0, width: 100, height: 100, texture: {src: null}}]))[0],
    Wall: (await s.createEmbeddedDocuments("Wall", [{c: [0, 0, 100, 0]}]))[0],
    Note: (await s.createEmbeddedDocuments("Note", [{x: 5, y: 5}]))[0],
    AmbientSound: (await s.createEmbeddedDocuments("AmbientSound", [{x: 5, y: 5, radius: 3}]))[0],
    Drawing: (await s.createEmbeddedDocuments("Drawing", [{x: 0, y: 0, shape: {type: "r", width: 10, height: 10}}]))[0],
    MeasuredTemplate: (await s.createEmbeddedDocuments("MeasuredTemplate", [{t: "circle", x: 0, y: 0, distance: 2}]))[0]
  };
  for ( const [name, doc] of Object.entries(made) ) assert.ok(doc.sheet instanceof MAP_SHEETS[name], `${name}: ${doc.sheet?.constructor?.name}`);
});

test("the ambient sound window saves numbers as numbers, its ticks as true or false, and an empty file as none", async () => {
  const s = await Scene.create({name: "Map"});
  const [snd] = await s.createEmbeddedDocuments("AmbientSound", [{x: 5, y: 5, radius: 3}]);
  // The form's own flat names and text values, as the page hands them over
  const formData = {object: {x: "10", y: "20", radius: "4.5", volume: "2", path: "", "darkness.min": "0.2", "darkness.max": "0.8"}};
  const form = {querySelector: sel => ({checked: /repeat|walls/.test(sel)})};
  const d = snd.sheet._prepareSubmitData(null, form, formData);
  assert.deepEqual({x: d.x, y: d.y, radius: d.radius, volume: d.volume, path: d.path, darkness: d.darkness, repeat: d.repeat, walls: d.walls, easing: d.easing, hidden: d.hidden},
    {x: 10, y: 20, radius: 4.5, volume: 1, path: null, darkness: {min: 0.2, max: 0.8}, repeat: true, walls: true, easing: false, hidden: false});
});

test("a note's tick means what Foundry's does: everyone sees it, wherever their tokens are", async () => {
  const s = await Scene.create({name: "Map"});
  const [note] = await s.createEmbeddedDocuments("Note", [{x: 5, y: 5}]);
  const d = note.sheet._prepareSubmitData(null, {querySelector: sel => ({checked: /global/.test(sel)})}, {object: {entryId: "", x: "5", y: "5", iconSize: "40", text: ""}});
  assert.equal(d.global, true);
  assert.equal(d.entryId, null);
});

/* Level fields as Foundry 14 has them */

test("a thing's levels are a Set of level ids; a scene's initialLevel is the level and firstLevel the lowest", async () => {
  const s = await levelled();
  const [tile] = await s.createEmbeddedDocuments("Tile", [{x: 0, y: 0, width: 10, height: 10, levels: ["lv0000000000000b"]}]);
  assert.ok(tile.levels instanceof Set);
  assert.equal(tile.levels.size, 1);
  assert.ok(tile.levels.has("lv0000000000000b"));
  assert.equal(s.initialLevel.name, "Level");
  assert.equal(s.firstLevel.name, "Level");
  assert.equal(s._source.initialLevel, "lv0000000000000a", "what is stored stays the id");
});

test("which level a thing is on: a token by the level it names, else its elevation; others by their levels", async () => {
  const {tokenLevel, onViewedLevel} = await import("../map.mjs");
  const s = await levelled();
  const [named, high, plain] = await s.createEmbeddedDocuments("Token", [{name: "A", level: "lv0000000000000b", elevation: 0}, {name: "B", elevation: 1003}, {name: "C", elevation: 0}]);
  assert.equal(tokenLevel(s, named).name, "Penumbra", "the level it names wins over its elevation");
  assert.equal(tokenLevel(s, high).name, "Penumbra");
  const [onPen, everywhere] = await s.createEmbeddedDocuments("Tile", [{x: 0, y: 0, width: 1, height: 1, levels: ["lv0000000000000b"]}, {x: 0, y: 0, width: 1, height: 1}]);
  const was = Object.getOwnPropertyDescriptor(canvas, "level"), wasScene = canvas.scene;
  canvas.scene = s;
  Object.defineProperty(canvas, "level", {configurable: true, get: () => s.levels.get("lv0000000000000b")});
  try {
    assert.equal(onViewedLevel(named), true);
    assert.equal(onViewedLevel(plain), false, "a token on the ground floor is not on the Penumbra");
    assert.equal(onViewedLevel(onPen), true);
    assert.equal(onViewedLevel(everywhere), true, "a thing with no levels is on every level");
  } finally {
    canvas.scene = wasScene;
    if ( was ) Object.defineProperty(canvas, "level", was); else delete canvas.level;
  }
});

test("the tokens take presses only while no other map layer is out and the ruler is not the tool", async () => {
  const {syncTokenPresses} = await import("../map.mjs");
  canvas.tiles.activate();
  assert.equal(canvas.tokens.interactiveChildren, false);
  canvas.drawings.deactivate();
  assert.equal(canvas.tokens.interactiveChildren, false, "another layer letting go does not give the tokens back their presses");
  canvas.tiles.deactivate();
  assert.equal(canvas.tokens.interactiveChildren, true);
  syncTokenPresses(canvas);
  assert.equal(canvas.tokens.interactiveChildren, true);
});

/* Fog kept with the world */

test("explored fog is kept with the world in fog.json, per scene and user, and a reset forgets it", async () => {
  const fog = game.wodxStandIn.fog;
  fog.set("scene1", "user1", "data:image/png;base64,AAAA");
  assert.equal(fog.get("scene1", "user1"), "data:image/png;base64,AAAA");
  await game.wodxStandIn.flush();
  assert.deepEqual(store.files["fog.json"], {scene1: {user1: "data:image/png;base64,AAAA"}});
  fog.delete("scene1", "user1");
  await game.wodxStandIn.flush();
  assert.deepEqual(store.files["fog.json"], {scene1: {}});
  assert.equal(fog.get("scene1", "user1"), null);
});

test("a scene without levels has no level on screen, so its own picture is kept", async () => {
  const s = await Scene.create({name: "Plain", background: {src: "plain.webp"}});
  assert.equal(initialLevelOf(s), null);
  assert.equal(levelsOf(s).length, 0);
});

/* The gap rows D2, D5, D9, D10, D11 and regions on levels */

test("light animations: a torch flickers over time within its strength; a stronger one dips further", async () => {
  const {lightAnimationFactor} = await import("../lighting.mjs");
  const seen = new Set();
  for ( let t = 0; t < 3; t += 0.05 ) {
    const f = lightAnimationFactor({type: "torch", speed: 5, intensity: 5}, t);
    assert.ok(f > 0 && f <= 1, `factor ${f}`);
    seen.add(Math.round(f * 100));
  }
  assert.ok(seen.size > 10, "it changes");
  let weakMin = 1, strongMin = 1;
  for ( let t = 0; t < 6; t += 0.05 ) {
    weakMin = Math.min(weakMin, lightAnimationFactor({type: "torch", intensity: 1}, t));
    strongMin = Math.min(strongMin, lightAnimationFactor({type: "torch", intensity: 10}, t));
  }
  assert.ok(strongMin < weakMin - 0.3, `a stronger animation dips further (${strongMin} against ${weakMin})`);
  for ( const type of ["pulse", "flame", "ghost", "sunburst", "chroma"] ) assert.ok(lightAnimationFactor({type}, 2) > 0);
});

test("weather: CONFIG.weatherEffects names Foundry's kinds (and only those); without a page there is nothing to draw and nothing breaks", async () => {
  assert.deepEqual(Object.keys(CONFIG.weatherEffects).sort(), ["blizzard", "fog", "leaves", "rain", "rainStorm", "snow"]);
  for ( const k of Object.keys(CONFIG.weatherEffects) ) assert.ok(CONFIG.weatherEffects[k].label, k);
  assert.doesNotThrow(() => canvas.weather.draw());
  assert.equal(canvas.weather.particles.length, 0);
});

test("wildcard pictures: the files a path with * matches", async () => {
  const {wildcardMatch} = await import("../map-extras.mjs");
  const files = ["tokens/guard-1.webp", "tokens/guard-2.webp", "tokens/guard%20old.webp", "tokens/monk.webp", "tokens/guard-1.png"];
  assert.deepEqual(wildcardMatch("tokens/guard*.webp", files), ["tokens/guard-1.webp", "tokens/guard-2.webp", "tokens/guard%20old.webp"]);
  assert.deepEqual(wildcardMatch("tokens/*", files).length, 5);
  // A path kept URL-encoded (as the file picker gives paths) matches the same files
  assert.deepEqual(wildcardMatch("tokens/guard%20o*.webp", files), ["tokens/guard%20old.webp"]);
});

test("the token window saves its vision, light and animation, and the random picture tick", async () => {
  const s = await Scene.create({name: "Map"});
  const [tok] = await s.createEmbeddedDocuments("Token", [{name: "Ivo"}]);
  assert.equal(tok.sheet.constructor.name, "TokenConfig");
  const form = {querySelector: sel => ({checked: /randomImg|sight.enabled|ring.enabled/.test(sel)})};
  const d = tok.sheet._prepareSubmitData(null, form, {object: {name: "Ivo", "texture.src": "tokens/guard*.webp", width: "1", height: "1", disposition: "0", elevation: "0",
    "sight.range": "12", "sight.angle": "90", "sight.visionMode": "darkvision", "light.dim": "6", "light.bright": "3", "light.angle": "360", "light.color": "#ffaa55", "light.alpha": "0.4",
    "light.animation.type": "torch", "light.animation.speed": "4", "light.animation.intensity": "7"}});
  assert.equal(d.randomImg, true);
  assert.deepEqual(d.sight, {range: 12, angle: 90, visionMode: "darkvision", enabled: true});
  assert.deepEqual(d.light.animation, {type: "torch", speed: 4, intensity: 7});
  assert.equal(d.ring.enabled, true);
  // An empty angle box keeps the usual 360, it does not become 0 (a token that sees nothing)
  const e = tok.sheet._prepareSubmitData(null, {querySelector: () => ({checked: false})}, {object: {name: "Ivo", "sight.angle": "", "light.angle": "", "light.animation.speed": ""}});
  assert.equal(e.sight.angle, 360);
  assert.equal(e.light.angle, 360);
  assert.equal(e.light.animation.speed, 5);
});

test("the random picture tick on a token's window is saved on its actor's prototype token (it applies to new tokens)", async () => {
  const a = await Actor.create({name: "Guard", type: "Mortal"});
  const s = await Scene.create({name: "Map"});
  const [tok] = await s.createEmbeddedDocuments("Token", [{name: "Guard", actorId: a.id, actorLink: true, texture: {src: "tokens/guard-1.webp"}}]);
  await tok.sheet._processSubmitData(null, null, {name: "Guard", randomImg: true, texture: {src: "tokens/guard*.webp"}});
  assert.equal(a._source.prototypeToken.randomImg, true);
  assert.equal(a._source.prototypeToken.texture.src, "tokens/guard*.webp");
});

test("a prototype token with a random picture gets one of the files its path matches when it is placed", async () => {
  globalThis.wodxFile = {list: async dir => ({files: [`${dir}/guard-1.webp`, `${dir}/guard-2.webp`, `${dir}/monk.webp`]})};
  try {
    const a = await Actor.create({name: "Guard", type: "Mortal", prototypeToken: {randomImg: true, texture: {src: "tokens/guard*.webp"}}});
    const picks = new Set();
    for ( let i = 0; i < 20; i++ ) picks.add((await a.getTokenDocument())._source.texture.src);
    assert.ok([...picks].every(p => /^tokens\/guard-[12]\.webp$/.test(p)), [...picks].join());
    const b = await Actor.create({name: "Monk", type: "Mortal", prototypeToken: {randomImg: false, texture: {src: "tokens/monk*.webp"}}});
    assert.equal((await b.getTokenDocument())._source.texture.src, "tokens/monk*.webp", "without the tick the path is kept");
  } finally { delete globalThis.wodxFile; }
});

test("map helpers modules call: snapping, the grid spaces a token covers, its dependent tokens, collisions, text style", async () => {
  const s = await Scene.create({name: "Map", grid: {size: 100}});
  const a = await Actor.create({name: "Ivo", type: "Mortal"});
  const [t1, t2] = await s.createEmbeddedDocuments("Token", [{name: "Ivo", actorId: a.id, actorLink: true, x: 200, y: 300, width: 2, height: 1}, {name: "Ivo 2", actorId: a.id, actorLink: false, x: 0, y: 0}]);
  assert.deepEqual(t1.getOccupiedGridSpaceOffsets(), [{i: 3, j: 2}, {i: 3, j: 3}]);
  assert.equal(a.getDependentTokens().length, 2);
  assert.deepEqual(a.getDependentTokens({linked: true}).map(t => t.id), [t1.id]);
  assert.deepEqual(t1.getSnappedPosition({x: 133, y: 177}), {x: 100, y: 200}, "the nearest grid corner");
  assert.equal(typeof canvas.canvasCoordinatesFromClient, "function");
  // A token's line to a point meets a wall between them
  await s.createEmbeddedDocuments("Wall", [{c: [500, 0, 500, 1000], move: 20, sight: 20, light: 20, sound: 20}]);
  const was = canvas.scene;
  canvas.scene = s;
  try {
    const obj = Object.create(foundry.canvas.placeables.Token.prototype);
    Object.defineProperty(obj, "center", {value: {x: 300, y: 350}});
    assert.equal(obj.checkCollision({x: 700, y: 350}), true);
    assert.equal(obj.checkCollision({x: 450, y: 350}), false);
  } finally { canvas.scene = was; }
  assert.ok(foundry.canvas.containers.PreciseText);
  assert.equal(foundry.canvas.groups.PrimaryCanvasGroup.SORT_LAYERS.TOKENS, 700);
  assert.equal(typeof CONFIG.canvasTextStyle.clone, "function", "wodx-interactables clones it for its labels");
  assert.equal(t2.parent, s);
});

test("regions on levels: a region that names a level holds only tokens on that level", async () => {
  const s = await levelled();
  const [region] = await s.createEmbeddedDocuments("Region", [{name: "Crypt", levels: ["lv0000000000000b"], shapes: [{type: "rectangle", x: 0, y: 0, width: 1000, height: 1000}], elevation: {bottom: null, top: null}}]);
  const [here, there] = await s.createEmbeddedDocuments("Token", [{name: "Wraith", x: 100, y: 100, level: "lv0000000000000b", elevation: 1000}, {name: "Monk", x: 100, y: 100, elevation: 0}]);
  assert.ok(here.regions.has(region), "the token on the Penumbra is in it");
  assert.ok(!there.regions.has(region), "the token on the ground floor is not");
});

test("a scene stored with a hex grid is read as square (no WoDX world uses one): wodx-npc's check finds a square grid", async () => {
  const s = await Scene.create({name: "Hex", grid: {type: 2, size: 100}});
  const {makeGrid} = await import("../grid.mjs");
  const g = makeGrid(s._source.grid);
  assert.equal(g.isHexagonal, false);
  assert.doesNotThrow(() => g.getSnappedPoint({x: 130, y: 170}, {mode: 1}));
});

test("the polygon tool: a half-drawn polygon is dropped, not added to, when a press comes with another tool out", async () => {
  const {polygon} = await import("../map.mjs");
  polygon.points = [{x: 0, y: 0}, {x: 10, y: 0}]; polygon.base = {};
  ui.controls.render({reset: true});
  ui.controls.activate({control: "tokens"});
  for ( const h of canvas.pressHandlers ) h({button: 0}, {x: 50, y: 50});
  assert.equal(polygon.points, null);
});
