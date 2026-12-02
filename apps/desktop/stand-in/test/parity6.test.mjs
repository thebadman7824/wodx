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
  assert.deepEqual(Object.keys(c.drawings.tools), ["select", "rect", "ellipse", "freehand", "text"]);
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
