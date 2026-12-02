/**
 * Contract tests for the map's documents and grid (phase 5): the square grid's offsets, snapping and measured paths, a
 * scene's dimensions with its padding, token defaults, a linked token's actor, an unlinked token's own actor (its
 * changes kept as the token's delta and read back), the move hooks, an actor's token document and the scene
 * collection's active scene. Each test states the Foundry rule it checks.
 */
import assert from "node:assert/strict";
import {test, beforeEach} from "node:test";
import {installStandIn, memoryStore} from "../index.mjs";
import {makeGrid, GRID_TYPES} from "../grid.mjs";
import {sceneDimensions, mapPicture} from "../scene-docs.mjs";

const TEMPLATE = {Actor: {types: ["Vampire"], Vampire: {health: {value: 7}, attributes: {strength: {value: 1}}}}};
let store;
const start = async (s = memoryStore()) => {
  store = s;
  const si = await installStandIn({store, world: {id: "t", title: "T", flags: {}}, modules: [], systemTemplate: TEMPLATE});
  si.prepareDocuments();
  return si;
};
beforeEach(async () => { await start(); });

test("square grid: a point's cell, the cell's centre and corner, snapping to a corner, and the eight cells round it", () => {
  const g = makeGrid({type: GRID_TYPES.SQUARE, size: 100, distance: 1.5, units: "m"});
  assert.deepEqual(g.getOffset({x: 250, y: 120}), {i: 1, j: 2});
  assert.deepEqual(g.getCenterPoint({i: 1, j: 2}), {x: 250, y: 150});
  assert.deepEqual(g.getTopLeftPoint({i: 1, j: 2}), {x: 200, y: 100});
  assert.deepEqual(g.getSnappedPoint({x: 262, y: 138}, {mode: 16}), {x: 300, y: 100});
  assert.deepEqual(g.getSnappedPoint({x: 262, y: 138}, {mode: 1}), {x: 250, y: 150});
  assert.equal(g.getAdjacentOffsets({i: 0, j: 0}).length, 8);
});

test("measurePath: a diagonal counts one space on a square grid (equidistant); gridless measures the straight line", () => {
  const g = makeGrid({type: GRID_TYPES.SQUARE, size: 100, distance: 1.5});
  const m = g.measurePath([{x: 50, y: 50}, {x: 550, y: 350}, {x: 550, y: 550}]);
  assert.equal(m.spaces, 7);
  assert.equal(m.distance, 10.5);
  assert.equal(m.segments.length, 2);
  const free = makeGrid({type: GRID_TYPES.GRIDLESS, size: 100, distance: 5});
  assert.equal(free.measurePath([{x: 0, y: 0}, {x: 300, y: 400}]).distance, 25);
});

test("scene dimensions: the padding is rounded up to whole grid spaces on each side", () => {
  const d = sceneDimensions({width: 1500, height: 1000, padding: 0.1, grid: {size: 100, distance: 1.5}});
  assert.deepEqual([d.sceneX, d.sceneY, d.width, d.height], [200, 100, 1900, 1200]);
  assert.equal(d.sceneRect.right, 1700);
  assert.equal(d.distancePixels, 100 / 1.5);
});

test("a new token takes the defaults Foundry gives it; a texture given in part keeps the rest", async () => {
  const scene = await Scene.create({name: "S"});
  const [t] = await scene.createEmbeddedDocuments("Token", [{name: "T", texture: {src: "a.webp"}}]);
  assert.equal(t.width, 1);
  assert.equal(t.disposition, -1);
  assert.equal(t.texture.src, "a.webp");
  assert.equal(t.texture.scaleX, 1, "the texture's other defaults are kept");
  assert.equal(scene.grid.size, 100);
});

test("a linked token's actor is the world actor; an unlinked token's actor is its own copy, saved as the token's delta", async () => {
  const actor = await Actor.create({name: "Vasek", type: "Vampire"});
  const scene = await Scene.create({name: "S"});
  const linked = await actor.getTokenDocument({actorLink: true});
  const unlinked = await actor.getTokenDocument();
  const [a, b] = await scene.createEmbeddedDocuments("Token", [linked.toObject(), unlinked.toObject()]);
  assert.equal(a.actor, actor);
  assert.equal(a.name, "Vasek", "the token takes the actor's name");
  assert.notEqual(b.actor, actor);
  assert.equal(b.actor.isToken, true);
  assert.equal(b.actor.token, b);
  assert.equal(b.actor.uuid, `Scene.${scene.id}.Token.${b.id}.Actor.${actor.id}`);
  assert.equal(fromUuidSync(b.actor.uuid), b.actor);
  await b.actor.update({"system.health.value": 3});
  assert.equal(b.actor.system.health.value, 3);
  assert.equal(actor.system.health.value, 7, "the world actor is untouched");
  await game.wodxStandIn.flush();
  const saved = store.files["scenes.json"][0].tokens.find(t => t._id === b.id);
  assert.deepEqual(saved.delta.system, {health: {value: 3}}, "only the change is kept");
  await start(store);
  const back = game.scenes.contents[0].tokens.get(b.id);
  assert.equal(back.actor.system.health.value, 3);
  assert.equal(game.actors.contents[0].system.health.value, 7);
});

test("move: preMoveToken may stop a move; moveToken follows with where the token went", async () => {
  const scene = await Scene.create({name: "S"});
  const [t] = await scene.createEmbeddedDocuments("Token", [{name: "T", x: 0, y: 0}]);
  let stop = true;
  const seen = [];
  Hooks.on("preMoveToken", (doc, movement) => { seen.push(["pre", movement.destination.x]); return !stop; });
  Hooks.on("moveToken", (doc, movement) => seen.push(["move", movement.destination.x, movement.method]));
  await t.move([{x: 100, y: 0}], {method: "dragging"});
  assert.equal(t.x, 0, "the move was stopped");
  stop = false;
  await t.move([{x: 200, y: 0}], {method: "dragging"});
  await new Promise(r => setTimeout(r, 5));
  assert.equal(t.x, 200);
  assert.deepEqual(seen, [["pre", 100], ["pre", 200], ["move", 200, "dragging"]]);
});

test("game.scenes.active is the scene marked active; activate() unmarks the others", async () => {
  const [a, b] = await Scene.create([{name: "A", active: true}, {name: "B"}]);
  assert.equal(game.scenes.active, a);
  await b.activate();
  assert.equal(game.scenes.active, b);
  assert.equal(a.active, false);
});

test("walls: testCollision by Foundry's modes; an open door stops nothing; two limited walls stop sight where one does not", async () => {
  const scene = await Scene.create({name: "S"});
  const be = CONFIG.Canvas.polygonBackends;
  const walls = await scene.createEmbeddedDocuments("Wall", [
    {c: [200, 0, 200, 400]},
    {c: [400, 0, 400, 400], door: 1, ds: 1},
    {c: [600, 0, 600, 400], sight: 10, light: 10, sound: 10},
    {c: [700, 0, 700, 400], sight: 10, light: 10, sound: 10, move: 0}
  ]);
  const list = scene.walls.contents;
  const at = (x0, x1, type, mode) => be[type].testCollision({x: x0, y: 200}, {x: x1, y: 200}, {type, mode, walls: list});
  assert.equal(at(100, 300, "move", "any"), true, "a plain wall stops a move");
  assert.equal(at(300, 500, "move", "any"), false, "an open door stops nothing");
  assert.equal(at(500, 650, "sight", "any"), false, "one limited wall lets sight through");
  assert.equal(at(500, 750, "sight", "any"), true, "a second limited wall stops it");
  assert.equal(at(650, 750, "move", "any"), false, "a wall that does not stop moves lets a token through");
  assert.deepEqual(at(100, 800, "move", "all").map(p => p.x), [200, 600]);
  assert.equal(at(100, 800, "move", "closest").x, 200);
  assert.equal(be.sight.testCollision({x: 200, y: 200}, {x: 100, y: 200}, {type: "sight", mode: "any", walls: list}), false, "a line that starts on a wall leaves it");
  await walls[1].update({ds: 0});
  assert.equal(at(300, 500, "move", "any"), true, "a shut door stops a move");
  assert.equal(CONFIG.Canvas.doorControlClass.name, "DoorControl");
});

test("walls: a one-way wall stops only what comes from the side it faces; a proximity wall lets through what starts near it", async () => {
  const scene = await Scene.create({name: "S", grid: {size: 100, distance: 1}});
  const [w] = await scene.createEmbeddedDocuments("Wall", [{c: [200, 0, 200, 400], dir: 1}]);
  const be = CONFIG.Canvas.polygonBackends.move;
  const list = scene.walls.contents;
  const ltr = be.testCollision({x: 100, y: 200}, {x: 300, y: 200}, {type: "move", mode: "any", walls: list});
  const rtl = be.testCollision({x: 300, y: 200}, {x: 100, y: 200}, {type: "move", mode: "any", walls: list});
  assert.notEqual(ltr, rtl, "one side stops, the other does not");
  await w.update({dir: 0, sight: 30, threshold: {sight: 2}});
  const s = CONFIG.Canvas.polygonBackends.sight;
  globalThis.canvas.dimensions = {distancePixels: 100};
  assert.equal(s.testCollision({x: 150, y: 200}, {x: 300, y: 200}, {type: "sight", mode: "any", walls: scene.walls.contents}), false, "within the threshold the wall is clear");
  assert.equal(s.testCollision({x: -100, y: 200}, {x: 300, y: 200}, {type: "sight", mode: "any", walls: scene.walls.contents}), true, "beyond it the wall stops sight");
});

test("regions: shapes and holes; a token's regions are those its centre is in; elevation bounds count", async () => {
  const scene = await Scene.create({name: "S"});
  const [r] = await scene.createEmbeddedDocuments("Region", [{name: "Yard", shapes: [
    {type: "rectangle", x: 0, y: 0, width: 400, height: 400}, {type: "circle", x: 200, y: 200, radius: 50, hole: true}],
    elevation: {bottom: null, top: 10}}]);
  assert.equal(r.testPoint({x: 50, y: 50}, 0), true);
  assert.equal(r.testPoint({x: 200, y: 200}, 0), false, "the hole is cut out");
  assert.equal(r.testPoint({x: 50, y: 50}, 20), false, "above the top");
  const [t] = await scene.createEmbeddedDocuments("Token", [{name: "T", x: 0, y: 0}]);
  assert.deepEqual([...t.regions].map(x => x.name), ["Yard"]);
  await t.update({x: 500});
  assert.equal(t.regions.size, 0);
  const [poly] = await scene.createEmbeddedDocuments("Region", [{name: "Tri", shapes: [{type: "polygon", points: [0, 0, 300, 0, 0, 300]}]}]);
  assert.equal(poly.testPoint({x: 50, y: 50}), true);
  assert.equal(poly.testPoint({x: 250, y: 250}), false);
});

test("regions: a behaviour's events table gets tokenEnter and tokenExit as the token moves, and behaviorActivated", async () => {
  const seen = [];
  class Probe extends foundry.data.regionBehaviors.RegionBehaviorType {
    static defineSchema() { return {tag: new foundry.data.fields.StringField({initial: "x"})}; }
    static events = {
      tokenEnter: async function(e) { seen.push(["enter", this.tag, e.data.token.name, e.region.name]); },
      tokenExit: async function(e) { seen.push(["exit", this.tag, e.data.token.name]); },
      behaviorActivated: async function(e) { seen.push(["on", this.tag]); }
    };
  }
  CONFIG.RegionBehavior.dataModels["wodx-test.probe"] = Probe;
  const scene = await Scene.create({name: "S"});
  const [r] = await scene.createEmbeddedDocuments("Region", [{name: "Crypt", shapes: [{type: "rectangle", x: 200, y: 0, width: 200, height: 200}]}]);
  await r.createEmbeddedDocuments("RegionBehavior", [{type: "wodx-test.probe", system: {tag: "p"}}]);
  assert.equal(r.behaviors.contents[0].system.tag, "p");
  assert.equal(r.behaviors.contents[0].system.region, r);
  const [t] = await scene.createEmbeddedDocuments("Token", [{name: "Vasek", x: 0, y: 0}]);
  await t.move([{x: 200, y: 0}]);
  await t.move([{x: 0, y: 0}]);
  await new Promise(res => setTimeout(res, 10));
  assert.deepEqual(seen, [["on", "p"], ["enter", "p", "Vasek", "Crypt"], ["exit", "p", "Vasek"]]);
  delete CONFIG.RegionBehavior.dataModels["wodx-test.probe"];
});

test("teleportToken: a token that walks into the region is sent to a free cell of the destination region", async () => {
  const scene = await Scene.create({name: "S"});
  const [a, b] = await scene.createEmbeddedDocuments("Region", [
    {name: "Gate", shapes: [{type: "rectangle", x: 0, y: 0, width: 100, height: 100}]},
    {name: "Far side", shapes: [{type: "rectangle", x: 1000, y: 1000, width: 200, height: 100}]}]);
  await a.createEmbeddedDocuments("RegionBehavior", [{type: "teleportToken", system: {destinations: [b.uuid], choice: false}}]);
  await b.createEmbeddedDocuments("RegionBehavior", [{type: "teleportToken", system: {destinations: [a.uuid], choice: false}}]);
  const [t] = await scene.createEmbeddedDocuments("Token", [{name: "T", x: 300, y: 0}]);
  await t.move([{x: 0, y: 0}]);
  await new Promise(res => setTimeout(res, 20));
  assert.ok(t.y === 1000 && (t.x === 1000 || t.x === 1100), `the token is in the far region (${t.x}, ${t.y}), and did not bounce back`);
});

test("lighting: a light's area stops at walls and its radius; bright and dim parts; a token sees by its range, by light, or by the global light", async () => {
  const {Lighting, castPolygon} = await import("../lighting.mjs");
  const scene = await Scene.create({name: "L", width: 1000, height: 1000, padding: 0, grid: {size: 100, distance: 5}, tokenVision: true,
    environment: {darknessLevel: 1, globalLight: {enabled: false}}});
  await scene.createEmbeddedDocuments("Wall", [{c: [500, 100, 500, 900]}]);
  await scene.createEmbeddedDocuments("AmbientLight", [{x: 300, y: 500, config: {dim: 20, bright: 5}}, {x: 900, y: 900, hidden: true, config: {dim: 20}}]);
  const was = globalThis.canvas.dimensions;
  globalThis.canvas.dimensions = sceneDimensions(scene._source);
  try {
    // A polygon cast from a point: walls cut it, and so does the radius
    const p = castPolygon({x: 300, y: 500}, {type: "light", radius: 400, walls: scene.walls.contents});
    assert.equal(p.contains(450, 500), true);
    assert.equal(p.contains(650, 500), false, "the wall stops the light");
    assert.equal(p.contains(300, 850), true);
    assert.equal(p.contains(300, 950), false, "beyond the radius");
    const open = castPolygon({x: 300, y: 500}, {type: "light", walls: scene.walls.contents});
    assert.equal(open.contains(520, 50), true, "round the end of the wall");
    assert.equal(open.contains(520, 150), false);
    const token = {id: "tok", controlled: true, w: 100, h: 100, position: {x: 650, y: 450},
      document: {isOwner: true, _source: {x: 650, y: 450, sight: {enabled: true, range: 5, visionMode: "basic"}, light: {}}}};
    const fake = {scene, ready: true, tokens: {placeables: [token]}, lighting: {get: () => null}};
    const L = new Lighting(fake);
    L.initializeSources();
    assert.equal(L.lightSources.size, 1, "a hidden light is off");
    const [light] = L.lightSources;
    assert.equal(light.lightAt(350, 500), true, "bright within 5 units (100 pixels)");
    assert.equal(light.lightAt(300, 750), "dim", "dim within 20 units");
    assert.equal(L.isLit(650, 500), false, "behind the wall it is dark");
    // The token stands right of the wall with five units of sight in the dark
    const vision = L.visionSources.get("Token.tok");
    assert.equal(L.sees(vision, 780, 500), true, "within its range");
    assert.equal(L.sees(vision, 950, 500), false, "the dark beyond it");
    assert.equal(L.sees(vision, 300, 500), false, "behind the wall, lit or not");
    assert.equal(L.testVisibility({x: 780, y: 500}), true);
    assert.equal(L.testVisibility({x: 300, y: 500}), false);
    // A light the token can see to shows what it lights, however far
    await scene.createEmbeddedDocuments("AmbientLight", [{x: 900, y: 200, config: {dim: 10, bright: 5}}]);
    L.initializeSources();
    assert.equal(L.testVisibility({x: 900, y: 250}), true, "lit, in line of sight");
    // The global light lights everything while the darkness is under its limit
    await scene.update({"environment.darknessLevel": 0.4, "environment.globalLight.enabled": true});
    L.initializeSources();
    assert.equal(L.environment.globalLightSource.active, true);
    assert.equal(L.testVisibility({x: 950, y: 700}), true);
    assert.equal(L.testVisibility({x: 300, y: 500}), false, "walls still stop sight");
    await scene.update({tokenVision: false});
    assert.equal(L.testVisibility({x: 300, y: 500}), true, "without token vision everything shows");
    assert.equal(CONFIG.Canvas.polygonBackends.sight.create({x: 300, y: 500}, {type: "sight", walls: scene.walls.contents}).contains(650, 500), false);
  } finally { globalThis.canvas.dimensions = was; }
});

test("mapPicture: the scene's own background, else its initial level's, else its lowest level's", () => {
  assert.equal(mapPicture({background: {src: "a.webp"}, levels: [{_id: "L1", background: {src: "b.webp"}}]}), "a.webp");
  const levels = [{_id: "up", elevation: {bottom: 10}, background: {src: "upper.webp"}}, {_id: "defaultLevel0000", elevation: {bottom: 0}, background: {src: "ferry.webp"}}];
  assert.equal(mapPicture({background: {src: null}, levels}), "ferry.webp", "the lowest level");
  assert.equal(mapPicture({background: {}, levels, initialLevel: "up"}), "upper.webp", "the initial level");
  assert.equal(mapPicture({levels: [{_id: "x", background: {src: ""}}, {_id: "y", elevation: {bottom: 5}, background: {src: "y.webp"}}]}), "y.webp", "a level with a picture");
  assert.equal(mapPicture({}), null);
});
