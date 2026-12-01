import "./win-paths.mjs";
import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {dirname, join} from "node:path";

/* Adopt a generated map (Interactables 0.19.0): the sidecar the farmstead generator writes, read and applied */

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const A = await import(join(root, "modules/wodx-rules/interactables/adopt-rules.mjs"));
const R = await import(join(root, "modules/wodx-rules/interactables/interact-rules.mjs"));
const SAMPLE = readFileSync(join(root, "tools/mapgen/samples/kessler-steading.wodx.json"), "utf8");
const MOD = "wodx-interactables";
const FRAME = {sceneX: 280, sceneY: 210, size: 140, distance: 5, sceneWidth: 0, sceneHeight: 0};
const sample = () => A.parseSidecar(SAMPLE).data;

/** The door walls an import would make: one at each opening, nudged a little, plus the plain building walls. */
function importedWalls(sc, fr, {skip = []} = {}) {
  const walls = [];
  sc.openings.forEach((o, i) => {
    if ( skip.includes(o.id) ) return;
    const c = [...A.px(fr, o.c[0], o.c[1]), ...A.px(fr, o.c[2], o.c[3])].map(v => v + 6);
    walls.push({id: `door${i}`, c, door: 1, flags: {}});
  });
  walls.push({id: "plain", c: [...A.px(fr, 13, 15), ...A.px(fr, 25, 15)], door: 0, flags: {}});
  return walls;
}

test("adopt: the farmstead's sidecar reads cleanly", () => {
  const got = A.parseSidecar(SAMPLE);
  assert.equal(got.ok, true);
  assert.deepEqual(got.errors, []);
  assert.equal(got.data.openings.length, 10);
  assert.equal(got.data.features.length, 13);   // 8, and the byre's and barn's stores (B4670)
  assert.equal(got.data.regions.length, 4);
  assert.deepEqual(got.data.cells, [50, 36]);
});

test("adopt: every feature and opening is something Interactables knows", () => {
  const sc = sample();
  for ( const o of sc.openings ) {
    assert.ok(R.KINDS[o.flags.kind], o.id);
    assert.ok(R.MATERIALS[o.flags.material], o.id);
    assert.ok(R.LOCKS[o.flags.lock], o.id);
  }
  for ( const f of sc.features ) {
    const k = A.TILE_KINDS.filter(x => f.flags[x] === true);
    assert.equal(k.length, 1, f.id);
    if ( f.flags.container ) { assert.ok(["home", "workshop"].includes(f.flags.fillPlace), f.id); assert.ok(R.CONTAINERS[f.flags.kind]); assert.ok(R.LOCKS[f.flags.lock]); assert.equal(R.describeContainer(f.flags).ds, f.flags.ds ?? (f.flags.lock === "none" ? "closed" : "locked")); }
    if ( f.flags.hide ) assert.equal(R.describeHide(f.flags).kind, f.flags.hideKind, f.id);
    if ( f.flags.climb ) { const o = R.describeClimb(f.flags); assert.equal(o.kind, "rope"); assert.equal(o.height, 25); }
    if ( f.flags.light ) { assert.ok(R.LIGHTS[f.flags.lightKind]); assert.ok(f.light); }
  }
});

test("adopt: a bad file is refused in plain words, and bad parts are left out", () => {
  assert.equal(A.parseSidecar("{nope").ok, false);
  assert.match(A.parseSidecar({format: "other"}).errors[0], /not a WoDX map file/);
  assert.match(A.parseSidecar({format: "wodx-map", version: 9, cells: [10, 10]}).errors[0], /version 9/);
  assert.match(A.parseSidecar({format: "wodx-map", version: 1}).errors[0], /size in squares/);
  const got = A.parseSidecar({format: "wodx-map", version: 1, cells: [10, 10],
    openings: [{id: "a", c: [1, 1, 2, 1], flags: {kind: "door", evil: "x"}}, {id: "a", c: [3, 3, 4, 3]}, {id: "far", c: [50, 1, 51, 1]}],
    features: [{id: "two", rect: [1, 1, 1, 1], flags: {hide: true, container: true}}, {id: "ok", rect: [1, 1, 1, 1], flags: {hide: true, hideKind: "bed", bad: {x: 1}}}],
    regions: [{id: "r", rect: [0, 0, 2, 2], behaviors: [{type: "explode"}]}]});
  assert.equal(got.ok, true);
  assert.deepEqual(got.data.openings.map(o => o.id), ["a"]);
  assert.deepEqual(got.data.openings[0].flags, {kind: "door"});
  assert.deepEqual(got.data.features.map(f => f.id), ["ok"]);
  assert.equal("bad" in got.data.features[0].flags, false);
  assert.equal(got.data.regions.length, 0);
  assert.ok(got.errors.some(e => /share the id a/.test(e)));
  assert.ok(got.errors.some(e => /far: its position/.test(e)));
  assert.ok(got.errors.some(e => /exactly one kind/.test(e)));
  assert.ok(got.errors.some(e => /unknown type/.test(e)));
});

test("adopt: cells become pixels from the scene's corner, inside the padding", () => {
  const fr = A.frameOf({dimensions: FRAME});
  assert.deepEqual(A.px(fr, 0, 0), [280, 210]);
  assert.deepEqual(A.px(fr, 2, 1.5), [560, 420]);
  const t = A.tileData(sample().features.find(f => f.id === "well"), fr);
  assert.deepEqual([t.x, t.y, t.width, t.height], [280 + 24 * 140, 210 + 17 * 140, 140, 140]);
  assert.equal(t.flags[MOD].climb, true);
  assert.equal(t.flags[MOD].adoptId, "well");
  assert.equal(t.texture.src, null);
  assert.equal(t.hidden, false);
});

test("adopt: a scene of the wrong size gets a warning", () => {
  const sc = sample();
  assert.equal(A.sizeWarning(sc, A.frameOf({...FRAME, sceneWidth: 50 * 140, sceneHeight: 36 * 140})), null);
  assert.match(A.sizeWarning(sc, A.frameOf({...FRAME, sceneWidth: 30 * 140, sceneHeight: 36 * 140})), /50 by 36 squares.*30 by 36/);
});

test("adopt: each opening finds the door wall the import made there; a missing one is drawn new", () => {
  const sc = sample(), fr = A.frameOf(FRAME);
  const walls = importedWalls(sc, fr, {skip: ["house-window-5"]});
  const {pairs, missing} = A.matchOpenings(sc.openings, walls, fr);
  assert.equal(pairs.length, 9);
  assert.deepEqual(missing.map(m => m.opening.id), ["house-window-5"]);
  assert.ok(pairs.every(p => p.wall.id !== "plain"), "a plain wall is never taken when a door wall is there");
  assert.equal(new Set(pairs.map(p => p.wall.id)).size, 9, "a wall serves one opening");
  // A wall that runs the other way is not the opening
  const turned = [{id: "x", door: 1, flags: {}, c: [...A.px(fr, 14.5, 14.5), ...A.px(fr, 14.5, 15.5)]}];
  assert.equal(A.matchOpenings([sc.openings.find(o => o.id === "house-window-5")], turned, fr).pairs.length, 0);
});

test("adopt: the bar goes on the inside of the building", () => {
  const sc = sample(), fr = A.frameOf(FRAME);
  for ( const o of sc.openings.filter(x => x.barInside) ) {
    const c = [...A.px(fr, o.c[0], o.c[1]), ...A.px(fr, o.c[2], o.c[3])];
    const f = A.openingFlags(o, c, fr);
    const [ix, iy] = A.px(fr, ...o.inside);
    assert.equal(f.barSide, R.sideOf(c, {x: ix, y: iy}), o.id);
    assert.equal(f.barred, undefined, "barred only when the Storyteller says so");
  }
});

test("adopt: the plan sets up every opening, thing, light and region, and adopting again does nothing", () => {
  const sc = sample(), fr = A.frameOf(FRAME);
  const types = new Set(Object.values(A.BEHAVIORS));
  const scene = {walls: importedWalls(sc, fr), tiles: [], lights: [], regions: []};
  const p = A.plan(sc, scene, fr, types);
  assert.equal(p.wallUpdates.length, 10);
  assert.equal(p.wallCreates.length, 0);
  assert.equal(p.tiles.length, 13);
  assert.equal(p.lights.length, 1);
  assert.equal(p.regions.length, 4);
  const home = p.regions.find(r => r.name === "Longhouse");
  assert.deepEqual(home.flags["wodx-npc"].place, {kind: "home", owner: "", private: false});
  const trig = p.regions.find(r => r.name === "Track into the steading");
  assert.equal(trig.behaviors[0].type, "wodx-npc.trigger");
  assert.equal(trig.behaviors[0].system.does, "note");
  assert.equal(p.lights[0].data.config.dim, 15, "3 squares of 5 feet");
  const lines = A.summary(p);
  assert.ok(lines.some(l => /10 doors and windows/.test(l)));
  assert.ok(lines.some(l => /13 things made interactable \(containers, lights, hiding places, climbs\)/.test(l)), lines.join(" | "));
  // Once adopted, every piece carries its id and nothing is made twice
  const after = {walls: scene.walls.map(w => { const u = p.wallUpdates.find(x => x._id === w.id); return u ? {...w, flags: u.flags} : w; }),
    tiles: p.tiles.map((t, i) => ({id: `t${i}`, flags: t.flags})), lights: p.lights.map((l, i) => ({id: `l${i}`, flags: l.data.flags})), regions: p.regions.map((r, i) => ({id: `r${i}`, flags: r.flags}))};
  const again = A.plan(sc, after, fr, types);
  assert.deepEqual(A.summary(again), []);
  assert.ok(again.notes.some(n => /adopted before/.test(n)));
});

test("adopt: without WoDX NPC, places are still drawn and trigger regions are left out with a note", () => {
  const sc = sample(), fr = A.frameOf(FRAME);
  const p = A.plan(sc, {walls: [], tiles: [], lights: [], regions: []}, fr, new Set());
  assert.deepEqual(p.regions.map(r => r.name), ["Longhouse", "Barn"]);
  assert.ok(p.notes.some(n => /Footbridge: left out/.test(n)));
  assert.equal(p.wallCreates.length, 10, "no walls on the scene: every door is drawn new");
  assert.ok(p.notes.some(n => /No wall was found at 10 doors or windows/.test(n)));
});

/* ---------------- the runtime, on a stand-in scene ---------------- */

function collection(name, docs) {
  const m = new Map(docs.map(d => [d.id, d]));
  return {name, get: id => m.get(id), get contents() { return [...m.values()]; }, values: () => m.values(), _m: m};
}
function setPath(obj, path, v) {
  const keys = path.split("."); let o = obj;
  for ( const k of keys.slice(0, -1) ) o = o[k] ??= {};
  const last = keys.at(-1);
  if ( last.startsWith("-=") ) delete o[last.slice(2)]; else o[last] = v;
}
function applyChanges(doc, ch) {
  for ( const [k, v] of Object.entries(ch) ) {
    if ( k === "_id" ) continue;
    if ( k.includes(".") ) setPath(doc, k, v);
    else if ( k === "flags" ) { doc.flags ??= {}; for ( const [s, f] of Object.entries(v) ) doc.flags[s] = {...(doc.flags[s] ?? {}), ...f}; }
    else doc[k] = v;
  }
}
function mockScene(walls) {
  let n = 0;
  const mk = d => { const doc = {id: `new${++n}`, flags: {}, ...structuredClone(d)}; doc.update = async ch => applyChanges(doc, ch); return doc; };
  const wallDocs = walls.map(w => { const d = {...structuredClone(w)}; d.update = async ch => applyChanges(d, ch); return d; });
  const scene = {name: "Steading", flags: {}, dimensions: FRAME, background: {src: "maps/kessler-steading.webp"},
    walls: collection("Wall", wallDocs), tiles: collection("Tile", []), lights: collection("AmbientLight", []), regions: collection("Region", [])};
  const coll = t => ({Wall: scene.walls, Tile: scene.tiles, AmbientLight: scene.lights, Region: scene.regions})[t];
  scene.createEmbeddedDocuments = async (t, data) => data.map(d => { const doc = mk(d); coll(t)._m.set(doc.id, doc); return doc; });
  scene.updateEmbeddedDocuments = async (t, ups) => ups.map(u => { const d = coll(t).get(u._id); applyChanges(d, u); return d; });
  scene.deleteEmbeddedDocuments = async (t, ids) => ids.forEach(id => coll(t)._m.delete(id));
  scene.update = async ch => applyChanges(scene, ch);
  return scene;
}

test("adopt: the runtime applies the plan, links the oven's light, and Undo puts it all back", async () => {
  globalThis.foundry = {data: {operators: {}}};
  globalThis.CONFIG = {RegionBehavior: {dataModels: Object.fromEntries(Object.values(A.BEHAVIORS).map(t => [t, {}]))}};
  globalThis.Hooks = {on() {}};
  const Ad = await import(join(root, "modules/wodx-interactables/scripts/adopt.mjs"));
  const sc = sample(), fr = A.frameOf(FRAME);
  const walls = importedWalls(sc, fr, {skip: ["barn-window-1"]});
  walls[0].flags = {[MOD]: {material: "glass"}};
  walls.find(w => w.id === "plain").door = 0;
  const scene = mockScene(walls);
  const got = await Ad.planFor(scene, SAMPLE);
  const rec = await Ad.applyPlan(scene, got.p);
  assert.equal(rec.made.Wall.length, 1, "the barn window had no wall: one drawn");
  assert.equal(scene.tiles.contents.length, 13);
  const oven = scene.tiles.contents.find(t => t.flags[MOD].light);
  assert.equal(oven.flags[MOD].lightIds, scene.lights.contents[0].id);
  assert.equal(scene.regions.contents.length, 4);
  assert.equal(scene.walls.get("door0").flags[MOD].kind, "door");
  assert.equal(scene.walls.get("door0").flags[MOD].adoptId, "house-door-0");
  assert.ok(scene.flags[MOD].adopted);
  // A second adoption finds nothing new
  const again = await Ad.planFor(scene, SAMPLE);
  assert.deepEqual(A.summary(again.p), []);
  // Undo
  assert.equal(await Ad.undoAdoption(scene), true);
  assert.equal(scene.tiles.contents.length, 0);
  assert.equal(scene.lights.contents.length, 0);
  assert.equal(scene.regions.contents.length, 0);
  assert.equal(scene.walls.contents.length, walls.length);
  assert.deepEqual(scene.walls.get("door0").flags[MOD], {material: "glass"}, "the wall's own settings come back");
  assert.equal(scene.walls.get("door1").flags[MOD], undefined);
  assert.equal(scene.flags[MOD].adopted, undefined);
  assert.equal(await Ad.undoAdoption(scene), false);
});

test("adopt: wired into Interactables, Storyteller only, short lists marked", () => {
  const m = readFileSync(join(root, "modules/wodx-interactables/scripts/main.mjs"), "utf8");
  const a = readFileSync(join(root, "modules/wodx-interactables/scripts/adopt.mjs"), "utf8");
  assert.ok(m.includes("setupAdopt()"));
  assert.ok(a.includes("game.user.isGM"));
  assert.equal((a.match(/<ul(?![^>]*data-fixed)/g) ?? []).length, 0);
});

/* Town generator sidecars (tools/mapgen/ddtown.py; Interactables 0.21.0 keeps households on their buildings) */
const F = await import(join(root, "modules/wodx-rules/interactables/fill-rules.mjs"));
const TOWNS = ["hohenhausen", "birbach", "rotheim-a2", "schondorf"].map(n => [n, readFileSync(join(root, `tools/mapgen/samples/${n}.wodx.json`), "utf8")]);

test("adopt: the village and town sidecars read cleanly, households and all", () => {
  for ( const [n, text] of TOWNS ) {
    const raw = JSON.parse(text);
    const got = A.parseSidecar(text);
    assert.equal(got.ok, true, n);
    assert.deepEqual(got.errors, [], n);
    assert.equal(got.data.openings.length, raw.openings.length, n);
    assert.equal(got.data.features.length, raw.features.length, n);
    assert.equal(got.data.regions.length, raw.regions.length, n);
    assert.equal(got.data.households.length, raw.households.length, n);
    assert.ok(raw.households.length >= 10, n);
    for ( const h of got.data.households ) assert.ok(got.data.regions.find(r => r.household === h && r.place), h.id);
    const kinds = new Set(got.data.regions.map(r => r.place?.kind).filter(Boolean));
    for ( const k of ["home", "workplace", "church", "tavern", "market", "street"] ) assert.ok(kinds.has(k), `${n}: no ${k}`);
  }
});

test("adopt: every town feature is something Interactables knows, and its fill place is real", () => {
  for ( const [n, text] of TOWNS ) {
    const sc = A.parseSidecar(text).data;
    for ( const o of sc.openings ) { assert.ok(R.KINDS[o.flags.kind], o.id); assert.ok(R.MATERIALS[o.flags.material], o.id); }
    for ( const f of sc.features ) {
      assert.equal(A.TILE_KINDS.filter(x => f.flags[x] === true).length, 1, f.id);
      if ( f.flags.container ) { assert.ok(F.PLACES[f.flags.fillPlace], `${f.id}: ${f.flags.fillPlace}`); assert.ok(R.CONTAINERS[f.flags.kind]); }
      if ( f.flags.hide ) assert.equal(R.describeHide(f.flags).kind, f.flags.hideKind, f.id);
      if ( f.flags.light ) assert.ok(R.LIGHTS[f.flags.lightKind], f.id);
    }
    assert.ok(sc.features.some(f => f.flags.container && f.flags.fillPlace === "church"), `${n}: no church chest`);
  }
});

test("adopt: a town's plan sets up every door, and the summary stays short", () => {
  for ( const [n, text] of TOWNS ) {
    const sc = A.parseSidecar(text).data;
    const p = A.plan(sc, {walls: importedWalls(sc, FRAME), tiles: [], lights: [], regions: []}, FRAME, new Set(Object.values(A.BEHAVIORS)));
    assert.equal(p.wallUpdates.length, sc.openings.length, n);
    assert.equal(p.wallCreates.length, 0, n);
    assert.equal(p.regions.length, sc.regions.length, n);
    const hh = p.regions.filter(r => r.flags[MOD].household);
    assert.equal(hh.length, sc.households.length, n);
    const lines = A.summary(p);
    assert.ok(lines.some(l => /households of \d+ people/.test(l)), n);
    assert.ok(lines.every(l => l.length < 260), n);
  }
});

test("adopt: a household whose building is not on the map is left out in plain words", () => {
  const got = A.parseSidecar({format: "wodx-map", version: 1, cells: [10, 10], regions: [{id: "h", label: "House", rect: [1, 1, 3, 3], place: {kind: "home"}}],
    households: [{id: "a", building: "h", people: [{role: "smith"}]}, {id: "b", building: "nowhere", people: [{role: "baker"}]}, {id: "c", building: "h", people: []}]});
  assert.equal(got.data.households.length, 1);
  assert.equal(got.data.regions[0].household.people[0].role, "smith");
  assert.equal(got.errors.length, 2);
  assert.match(got.errors[0], /not a place on the map/);
});

test("adopt: a turned thing keeps its turn, and an outlined region becomes a polygon", () => {
  const sc = A.parseSidecar({format: "wodx-map", version: 1, cells: [20, 20],
    features: [{id: "c", label: "Chest", rect: [4, 4, 1, 1], rotation: 405, flags: {container: true, kind: "chest"}}],
    regions: [{id: "h", label: "House", rect: [2, 2, 6, 6], points: [2, 4, 6, 2, 8, 6, 4, 8], place: {kind: "home"}},
      {id: "bad", label: "Bad", rect: [1, 1, 2, 2], points: [1, 1, 900, 1, 2, 2], place: {kind: "home"}}]});
  assert.equal(sc.data.features[0].rotation, 45);
  const fr = {x0: 100, y0: 50, size: 100, distance: 5};
  assert.equal(A.tileData(sc.data.features[0], fr).rotation, 45);
  const r = A.regionData(sc.data.regions[0], fr).data.shapes[0];
  assert.equal(r.type, "polygon");
  assert.deepEqual(r.points, [300, 450, 700, 250, 900, 650, 500, 850]);
  assert.equal(A.regionData(sc.data.regions[1], fr).data.shapes[0].type, "rectangle");
  assert.match(sc.errors.join(" "), /bad: its outline is not a shape on the map/);
});

/* ---------------- B8240: site plans (tools/mapgen/siteplan.py): plain walls, ways in and out, notes, light kinds ---------------- */

const SITE = (site, exits) => ({format: "wodx-map", version: 1, name: site, cells: [10, 10], site, openings: [], features: [
    {id: "lamp-1", label: "Lamp", rect: [1, 1, 1, 1], flags: {light: true}, light: {kind: "lamp", bright: 1, dim: 3, color: "#ffeeaa"}},
    {id: "eerie-1", label: "Eerie light", rect: [3, 3, 1, 1], flags: {light: true}, light: {kind: "eerie", bright: 1, dim: 2, color: "#88ccff"}}],
  regions: [], households: [],
  walls: [{c: [0, 0, 10, 0], kind: "solid"}, {c: [0, 0, 0, 10], kind: "window"}, {c: [10, 0, 10, 10], kind: "fence"}, {c: [0, 10, 10, 10], kind: "hedge"}, {c: [0, 0, 99, 0], kind: "solid"}],
  exits, notes: [{x: 5, y: 5, text: "the well, rope frayed"}, {x: 5, y: 6, text: ""}]});

test("adopt: a site plan's walls, ways in and out, notes and light kinds are read and planned", () => {
  const got = A.parseSidecar(SITE("a-road", [{kind: "exit", name: "to-b-yard", to: "b-yard", rect: [9, 4, 1, 2]}, {kind: "arrive", name: "from-b-yard", rect: [8, 4, 1, 2]},
    {kind: "exit", name: "nowhere", rect: [1, 1, 1, 1]}]));
  assert.ok(got.ok);
  assert.equal(got.data.site, "a-road");
  assert.equal(got.data.walls.length, 4, "the wall off the map is left out");
  assert.equal(got.data.exits.length, 2, "an exit that names no map is left out");
  assert.equal(got.data.notes.length, 1, "an empty note is left out");
  const fr = A.frameOf(FRAME);
  const p = A.plan(got.data, {walls: [], tiles: [], lights: [], regions: [], notes: []}, fr);
  assert.deepEqual(p.plainWalls.map(w => [w.flags[MOD].wallKind, w.move, w.sight, w.light, w.sound]),
    [["solid", 20, 20, 20, 20], ["window", 20, 0, 0, 10], ["fence", 20, 0, 0, 0], ["hedge", 20, 10, 10, 0]]);
  assert.deepEqual(p.regions.map(r => r.name), ["Exit: to-b-yard → b-yard", "Arrive: from-b-yard"]);
  assert.equal(p.mapNotes[0].text, "the well, rope frayed");
  assert.equal(p.lights.find(l => l.featureId === "lamp-1").data.config.animation.type, null, "a lamp burns steady");
  assert.equal(p.lights.find(l => l.featureId === "eerie-1").data.config.animation.type, "ghost");
  assert.equal(p.site, "a-road");
  assert.ok(A.summary(p).some(l => /4 walls drawn/.test(l)) && A.summary(p).some(l => /1 note put on the map/.test(l)));
  // a scene that already has walls keeps them, and the plan's walls are left out
  const q = A.plan(got.data, {walls: [{id: "w1", c: [0, 0, 100, 0], door: 0, flags: {}}], tiles: [], lights: [], regions: [], notes: []}, fr);
  assert.equal(q.plainWalls.length, 0);
  assert.ok(q.notes.some(n => /has walls already/.test(n)));
});

test("adopt: exits link to the arrival named for the map they come from, and only that", () => {
  const reg = (uuid, kind, name, to = null, hasTeleport = false) => ({uuid, hasTeleport, flags: {[MOD]: {exit: {kind, name, to}}}});
  const {links, unlinked} = A.linkExits([
    {site: "a-road", regions: [reg("A1", "exit", "to-b-yard", "b-yard"), reg("A2", "arrive", "from-b-yard"), reg("A3", "exit", "to-c-hill", "c-hill")]},
    {site: "b-yard", regions: [reg("B1", "exit", "to-a-road", "a-road"), reg("B2", "arrive", "from-a-road"), reg("B3", "exit", "to-a-road-2", "a-road", true)]},
    {site: null, regions: [reg("X1", "exit", "to-a-road", "a-road")]}]);
  assert.deepEqual(links, [{from: "A1", to: "B2"}, {from: "B1", to: "A2"}]);
  assert.deepEqual(unlinked, [{site: "a-road", name: "to-c-hill", to: "c-hill"}]);
});

test("adopt: a stair names the arrival it lands on; an off-map exit is neither linked nor listed (B8263)", () => {
  const reg = (uuid, exit) => ({uuid, hasTeleport: false, flags: {[MOD]: {exit}}});
  const sc = A.parseSidecar(SITE("a-hall", [{kind: "exit", name: "stair-inn-ground", to: "b-floors", arrive: "inn-up", rect: [2, 2, 1, 1]},
    {kind: "exit", name: "to-the-march", to: "the-march", off_map: true, rect: [0, 0, 1, 1]}, {kind: "arrive", name: "inn-ground", rect: [3, 2, 1, 1]}]));
  assert.ok(sc.ok);
  assert.equal(sc.data.exits[0].arrive, "inn-up");
  assert.equal(sc.data.exits[1].offMap, true);
  const fr = {size: 100, x0: 0, y0: 0};
  const r0 = A.exitRegionData(sc.data.exits[0], fr);
  assert.equal(r0.flags[MOD].exit.arrive, "inn-up");
  const {links, unlinked} = A.linkExits([
    {site: "a-hall", regions: [reg("A1", r0.flags[MOD].exit), reg("A2", A.exitRegionData(sc.data.exits[1], fr).flags[MOD].exit), reg("A3", {kind: "arrive", name: "inn-ground"})]},
    {site: "b-floors", regions: [reg("B1", {kind: "exit", name: "stair-inn-up", to: "a-hall", arrive: "inn-ground"}), reg("B2", {kind: "arrive", name: "inn-up"})]}]);
  assert.deepEqual(links, [{from: "A1", to: "B2"}, {from: "B1", to: "A3"}]);
  assert.deepEqual(unlinked, []);
});

test("adopt: the runtime draws a site plan's walls and notes, links its exits both ways, and Undo takes it all back", async () => {
  globalThis.foundry = {data: {operators: {}}};
  globalThis.CONFIG = {RegionBehavior: {dataModels: Object.fromEntries(Object.values(A.BEHAVIORS).map(t => [t, {}]))}};
  globalThis.Hooks = {on() {}};
  const Ad = await import(join(root, "modules/wodx-interactables/scripts/adopt.mjs"));
  let n = 0;
  const mkScene = name => {
    const s = mockScene([]);
    s.name = name; s.notes = collection("Note", []);
    const base = s.createEmbeddedDocuments;
    s.createEmbeddedDocuments = async (t, data) => {
      if ( t === "Note" ) return data.map(d => { const doc = {id: `note${++n}`, flags: {}, ...structuredClone(d)}; s.notes._m.set(doc.id, doc); return doc; });
      const docs = await base(t, data);
      if ( t === "Region" ) for ( const r of docs ) {
        r.uuid = `Scene.${name}.Region.${r.id}`; r.behaviors = collection("RegionBehavior", []);
        r.createEmbeddedDocuments = async (bt, bs) => bs.map(b => { const doc = {id: `beh${++n}`, ...structuredClone(b)}; r.behaviors._m.set(doc.id, doc); return doc; });
        r.deleteEmbeddedDocuments = async (bt, ids) => ids.forEach(id => r.behaviors._m.delete(id));
      }
      return docs;
    };
    const del = s.deleteEmbeddedDocuments;
    s.deleteEmbeddedDocuments = async (t, ids) => (t === "Note" ? ids.forEach(id => s.notes._m.delete(id)) : del(t, ids));
    return s;
  };
  const a = mkScene("a"), b = mkScene("b");
  globalThis.game = {scenes: collection("Scene", [a, b].map((s, i) => Object.assign(s, {id: `s${i}`})))};
  try {
    const ga = await Ad.planFor(a, JSON.stringify(SITE("a-road", [{kind: "exit", name: "to-b-yard", to: "b-yard", rect: [9, 4, 1, 2]}, {kind: "arrive", name: "from-b-yard", rect: [8, 4, 1, 2]}])));
    const ra = await Ad.applyPlan(a, ga.p);
    assert.equal(ra.linked, 0, "the other map is not adopted yet");
    assert.equal(a.walls.contents.length, 4);
    assert.equal(a.notes.contents.length, 1);
    assert.equal(a.flags[MOD].site, "a-road");
    const gb = await Ad.planFor(b, JSON.stringify(SITE("b-yard", [{kind: "exit", name: "to-a-road", to: "a-road", rect: [0, 4, 1, 2]}, {kind: "arrive", name: "from-a-road", rect: [1, 4, 1, 2]}])));
    const rb = await Ad.applyPlan(b, gb.p);
    assert.equal(rb.linked, 2, "both ways link once both maps are adopted");
    const exitA = a.regions.contents.find(r => r.name.startsWith("Exit"));
    const arriveB = b.regions.contents.find(r => r.name.startsWith("Arrive"));
    assert.deepEqual(exitA.behaviors.contents[0].system.destinations, [arriveB.uuid]);
    assert.equal(await Ad.linkAllExits(), 0, "linked exits are not linked twice");
    // Undo on b takes its own things back and the link from a into b
    assert.equal(await Ad.undoAdoption(b), true);
    assert.equal(b.walls.contents.length + b.notes.contents.length + b.regions.contents.length, 0);
    assert.equal(b.flags[MOD].site, undefined);
    assert.equal(exitA.behaviors.contents.length, 0, "the way from a into b is gone with b's adoption");
    assert.equal(a.walls.contents.length, 4, "a keeps its own adoption");
  } finally { delete globalThis.game; }
});
