import "./win-paths.mjs";
import assert from "node:assert/strict";
import {test} from "node:test";
import {existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";
import {dirname, join} from "node:path";

/* The map generators (tools/mapgen): building types, the farmstead, villages, towns and cities, whole or in parts. They need Python 3 and the
   Forgotten Adventures asset list; set WODX_FA_ASSETS to its path, else these tests are skipped. */

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const gen = join(root, "tools/mapgen");
const ASSETS = process.env.WODX_FA_ASSETS ?? "/mnt/project-files/maps/farmstead-dd/fa-asset-paths.txt";
const NEW_ASSETS = process.env.WODX_NEW_ASSETS ?? "/mnt/project-files/dd-assets-new-paths.txt";   // modern and sci-fi packs, for later eras
const ERA_ASSETS = existsSync(NEW_ASSETS) ? `${ASSETS},${NEW_ASSETS}` : ASSETS;
const SAMPLE_MAP = "/mnt/project-files/maps-ref/scripts/sample-walls-cottage inside.dungeondraft_map";
const py = (() => { for ( const p of ["python3", "python"] ) { try { execFileSync(p, ["--version"]); return p; } catch (e) { /* next */ } } return null; })();
const skip = !py || !existsSync(ASSETS) || !existsSync(SAMPLE_MAP) ? "needs Python 3, the asset list and the sample map" : false;
const A = await import(join(root, "modules/wodx-rules/interactables/adopt-rules.mjs"));
const run = (args, cwd) => execFileSync(py, args, {cwd, encoding: "utf8", timeout: 300000});

test("mapgen: every building type furnishes facing every way, under many seeds", {skip}, () => {
  const out = run([join(gen, "check_buildings.py"), ASSETS, "12"], mkdtempSync(join(tmpdir(), "wodx-b-")));
  assert.match(out, /ok: \d+ types/);
});

test("mapgen: the farmstead still comes out the same from its seed", {skip}, () => {
  const dir = mkdtempSync(join(tmpdir(), "wodx-f-"));
  run([join(gen, "ddfarm.py"), "1197", ASSETS], dir);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "kessler-steading.wodx.json"), "utf8")), JSON.parse(readFileSync(join(gen, "samples/kessler-steading.wodx.json"), "utf8")));
  // Dungeondraft crashes on load (World.LoadEmbedded) unless "embedded" is an object
  const map = JSON.parse(readFileSync(join(dir, readdirSync(dir).find(f => f.endsWith(".dungeondraft_map"))), "utf8"));
  assert.ok(map.world.embedded && typeof map.world.embedded === "object" && !Array.isArray(map.world.embedded), "world.embedded must be {}");
  // looked at as Dungeondraft draws it: no bare room, no piece across a wall, in a doorway, askew or on another piece
  const check = run([join(gen, "check_map.py"), join(dir, "kessler-steading.dungeondraft_map")], dir);
  assert.match(check, /: \d+ rooms, 0 problems/, check);
});

const slug = s => s.toLowerCase().replace(/ü/g, "u").replace(/ö/g, "o").replace(/ä/g, "a").replace(/[^a-z0-9]+/g, "-");

test("mapgen: villages and towns come out whole, and the samples match their seeds", {skip}, () => {
  const dir = mkdtempSync(join(tmpdir(), "wodx-t-"));
  for ( const [size, seed, name] of [["village", 1197, "hohenhausen"], ["town", 1199, "birbach"], ["village", 3, null], ["town", 8, null]] ) {
    const out = run([join(gen, "ddtown.py"), "--layout", "grid", "--size", size, "--seed", String(seed), "--part", "0", "--assets", ASSETS, "--out", dir], dir);
    const base = out.match(/^ok: ([^,]+),/m)?.[1];
    assert.ok(base, out);
    const sc = JSON.parse(readFileSync(join(dir, `${slug(base)}.wodx.json`), "utf8"));
    const got = A.parseSidecar(sc);
    assert.deepEqual(got.errors, [], `${size} ${seed}`);
    assert.equal(sc.part, undefined);
    assert.ok(sc.households.length >= (size === "town" ? 30 : 12), `${size} ${seed}: ${sc.households.length} households`);
    if ( name ) assert.deepEqual(sc, JSON.parse(readFileSync(join(gen, `samples/${name}.wodx.json`), "utf8")), `${name} changed: run ddtown.py again into samples`);
  }
});

/* A split place: every building and household in exactly one part, parts that tile the whole, neighbours that agree. */
function checkParts(dir, base, size) {
  const idx = JSON.parse(readFileSync(join(dir, `${base}-parts.json`), "utf8"));
  assert.equal(idx.format, "wodx-map-parts");
  assert.ok(idx.parts.length > 1, `${base}: one part`);
  const [W, H] = idx.whole;
  let cutArea = 0, hh = 0, pop = 0;
  const seen = new Set();
  for ( const p of idx.parts ) {
    const sc = JSON.parse(readFileSync(join(dir, p.sidecar), "utf8"));
    assert.ok(existsSync(join(dir, p.map)), p.map);
    assert.deepEqual(A.parseSidecar(sc).errors, [], p.id);
    assert.equal(sc.part.id, p.id);
    assert.deepEqual(sc.cells, p.cells);
    assert.ok(p.cells[0] <= 72 && p.cells[1] <= 72, `${p.id} is ${p.cells}`);
    const [cx, cy, cw, ch] = p.cut;
    assert.ok(cx >= p.origin[0] && cy >= p.origin[1] && cx + cw <= p.origin[0] + p.cells[0] && cy + ch <= p.origin[1] + p.cells[1], `${p.id}: cut outside its map`);
    cutArea += cw * ch;
    for ( const h of sc.households ) { assert.ok(!seen.has(h.building), `${h.building} twice`); seen.add(h.building); }
    for ( const r of sc.regions ) {
      const [x, y, w, h] = r.rect;
      assert.ok(x >= 0 && y >= 0 && x + w <= p.cells[0] + 1e-6 && y + h <= p.cells[1] + 1e-6, `${p.id} ${r.id} off the map`);
    }
    for ( const [side, other] of Object.entries(p.neighbours) ) {
      const back = {north: "south", south: "north", east: "west", west: "east"}[side];
      assert.equal(idx.parts.find(q => q.id === other)?.neighbours[back], p.id, `${p.id} ${side}`);
      assert.ok(sc.regions.some(r => r.id === `edge-${side}` && r.behaviors?.[0]?.type === "trigger"), `${p.id}: no way ${side}`);
    }
    hh += sc.households.length; pop += sc.population;
  }
  assert.equal(cutArea, W * H, `${base}: the cuts do not tile the whole`);
  assert.equal(pop, idx.population);
  assert.ok(hh >= (size === "city" ? 90 : 25), `${base}: ${hh} households`);   // even parts keep houses off the lines, at some cost (B653)
  return idx;
}

test("mapgen: a town and a city split into parts that fit together", {skip}, () => {
  const dir = mkdtempSync(join(tmpdir(), "wodx-p-"));
  for ( const [size, seed, name] of [["town", 8, null], ["city", 5, "rotheim"], ["city", 9, null]] ) {
    const out = run([join(gen, "ddtown.py"), "--layout", "grid", "--size", size, "--seed", String(seed), "--assets", ASSETS, "--out", dir], dir);
    const base = slug(out.match(/^ok: ([^,]+),/m)?.[1] ?? "");
    assert.match(out, /in \d+ parts/, out);
    const idx = checkParts(dir, base, size);
    if ( name ) {
      assert.deepEqual(idx, JSON.parse(readFileSync(join(gen, `samples/${name}-parts.json`), "utf8")), `${name} changed: run ddtown.py again into samples`);
      assert.deepEqual(JSON.parse(readFileSync(join(dir, `${name}-b2.wodx.json`), "utf8")), JSON.parse(readFileSync(join(gen, `samples/${name}-b2.wodx.json`), "utf8")));
    }
  }
  // a smaller --part makes more, smaller maps
  const d2 = mkdtempSync(join(tmpdir(), "wodx-q-"));
  run([join(gen, "ddtown.py"), "--layout", "grid", "--size", "town", "--seed", "8", "--part", "32", "--assets", ASSETS, "--out", d2], d2);
  const base = readdirSync(d2).find(f => f.endsWith("-parts.json")).replace("-parts.json", "");
  assert.ok(checkParts(d2, base, "town").parts.length >= 6);
});

/* The organic layout (organic.py, on layout.py's port of the Medieval Fantasy City Generator's steps): winding
   streets, wards, a wall with gates, buildings turned to face their streets. */
test("mapgen: organic villages, towns and cities come out whole, and the samples match their seeds", {skip}, () => {
  const dir = mkdtempSync(join(tmpdir(), "wodx-o-"));
  const out = run([join(gen, "ddtown.py"), "--size", "village", "--seed", "2", "--part", "0", "--name", "Schöndorf", "--assets", ASSETS, "--out", dir], dir);
  assert.match(out, /^ok: Schöndorf, village/m);
  const sc = JSON.parse(readFileSync(join(dir, "schondorf.wodx.json"), "utf8"));
  assert.deepEqual(sc, JSON.parse(readFileSync(join(gen, "samples/schondorf.wodx.json"), "utf8")), "schondorf changed: run ddtown.py again into samples");
  for ( const [size, seeds, least] of [["village", [1, 3, 4], 8], ["town", [1, 2, 4, 6], 30], ["city", [9], 120]] ) {
    for ( const seed of seeds ) {
      const d = mkdtempSync(join(tmpdir(), "wodx-o-"));
      const o = run([join(gen, "ddtown.py"), "--size", size, "--seed", String(seed), "--part", "0", "--assets", ASSETS, "--out", d], d);
      const base = slug(o.match(/^ok: ([^,]+),/m)?.[1] ?? "");
      const s = JSON.parse(readFileSync(join(d, `${base}.wodx.json`), "utf8"));
      const got = A.parseSidecar(s);
      assert.deepEqual(got.errors, [], `${size} ${seed}`);
      assert.equal(s.layout, "organic");
      assert.ok(s.households.length >= least, `${size} ${seed}: ${s.households.length} households`);
      const kinds = new Set(got.data.regions.map(r => r.place?.kind).filter(Boolean));
      for ( const k of ["home", "church", "tavern", "market", "street"] ) assert.ok(kinds.has(k), `${size} ${seed}: no ${k}`);
      // turned buildings: their outlines are kept, and some things are turned with them
      assert.ok(got.data.regions.some(r => r.points && r.place?.kind === "home"), `${size} ${seed}: no outlines`);
      // varied shapes: some homes have wings or lean-tos, so their outlines have more than four corners
      assert.ok(got.data.regions.some(r => r.points?.length > 4 && r.place?.kind === "home"), `${size} ${seed}: every home a plain box`);
      assert.ok(got.data.features.some(f => f.rotation % 90 !== 0), `${size} ${seed}: nothing turned off the square`);
    }
  }
});

test("mapgen: a town on a river has its banks clear, bridges, water gates, a mill and a washing place", {skip}, () => {
  const dir = mkdtempSync(join(tmpdir(), "wodx-r-"));
  run([join(gen, "ddtown.py"), "--size", "town", "--seed", "2", "--part", "0", "--river", "yes", "--walls", "yes", "--assets", ASSETS, "--out", dir], dir);
  const s = JSON.parse(readFileSync(join(dir, "schondorf.wodx.json"), "utf8"));   // seed 1's river crosses no way, so it needs no bridge
  assert.deepEqual(A.parseSidecar(s).errors, []);
  const ids = s.regions.map(r => r.id);
  assert.ok(ids.includes("river-1"), "no river");
  assert.ok(ids.some(i => i.startsWith("bridge-")), "no bridge");
  assert.ok(ids.includes("washing-place"), "no washing place");
  assert.ok(ids.filter(i => i.startsWith("water-gate-")).length >= 2, "the river passes the wall with no water gate");
  assert.ok(JSON.stringify(s.households).includes("miller"), "no miller");
  // and a town told to have none has none
  const d2 = mkdtempSync(join(tmpdir(), "wodx-r-"));
  run([join(gen, "ddtown.py"), "--size", "town", "--seed", "1", "--part", "0", "--river", "no", "--assets", ASSETS, "--out", d2], d2);
  assert.ok(!JSON.parse(readFileSync(join(d2, "haselberg.wodx.json"), "utf8")).regions.some(r => r.id.startsWith("river")));
});

test("mapgen: a town grown to a later year has that era's layers and era id", {skip}, () => {
  const dir = mkdtempSync(join(tmpdir(), "wodx-y-"));
  const out = run([join(gen, "ddtown.py"), "--size", "town", "--seed", "1", "--part", "0", "--walls", "yes", "--river", "yes", "--year", "1950", "--assets", ERA_ASSETS, "--out", dir], dir);
  assert.match(out, /Railway station/);
  const s = JSON.parse(readFileSync(join(dir, "haselberg.wodx.json"), "utf8"));
  assert.deepEqual(A.parseSidecar(s).errors, []);
  assert.equal(s.era, "mid-century");
  const areas = new Set(s.regions.map(r => r.area).filter(Boolean));
  for ( const a of ["railway", "station", "ring-road", "quay", "suburb"] ) assert.ok(areas.has(a), `no ${a}`);
  assert.ok(!s.regions.some(r => r.id.startsWith("water-gate-")), "the wall came down, so no water gate");
  // the medieval town keeps its own era and none of the later layers
  const d2 = mkdtempSync(join(tmpdir(), "wodx-y-"));
  run([join(gen, "ddtown.py"), "--size", "town", "--seed", "1", "--part", "0", "--walls", "yes", "--river", "yes", "--assets", ASSETS, "--out", d2], d2);
  const m = JSON.parse(readFileSync(join(d2, "haselberg.wodx.json"), "utf8"));
  assert.equal(m.era, "dark-ages");
  assert.ok(!m.regions.some(r => r.area && !["brook", "sinkhole", "oxbow", "old-loop"].includes(r.area)));   // the land's own areas are not era layers
});

test("mapgen: an organic town splits into parts that fit together, and its sample matches", {skip}, () => {
  const dir = mkdtempSync(join(tmpdir(), "wodx-op-"));
  const out = run([join(gen, "ddtown.py"), "--size", "town", "--seed", "3", "--assets", ASSETS, "--out", dir], dir);
  assert.match(out, /^ok: Linberg, walled small town/m);
  const idx = checkParts(dir, "linberg", "town");
  assert.deepEqual(idx, JSON.parse(readFileSync(join(gen, "samples/linberg-parts.json"), "utf8")), "linberg changed: run ddtown.py again into samples");
  const gates = idx.parts.flatMap(p => JSON.parse(readFileSync(join(dir, p.sidecar), "utf8")).regions.filter(r => r.id.startsWith("gate-")));
  assert.ok(gates.length >= 2, "a walled town has gates");
  // even parts: widths and heights differ by at most one square, and every house stands wholly inside its own part
  const ws = new Set(idx.parts.map(p => p.cut[2])), hs = new Set(idx.parts.map(p => p.cut[3]));
  assert.ok(Math.max(...ws) - Math.min(...ws) <= 1 && Math.max(...hs) - Math.min(...hs) <= 1, `uneven parts ${[...ws]} ${[...hs]}`);
  for ( const p of idx.parts ) {
    const sc = JSON.parse(readFileSync(join(dir, p.sidecar), "utf8"));
    const [cx, cy, cw, ch] = p.cut;
    for ( const h of sc.households ) {
      const r = sc.regions.find(q => q.id === h.building);
      const [x, y, w, hh] = r.rect, X = x + p.origin[0], Y = y + p.origin[1];
      assert.ok(X >= cx - 1e-6 && Y >= cy - 1e-6 && X + w <= cx + cw + 1e-6 && Y + hh <= cy + ch + 1e-6, `${p.id} ${h.building} crosses a part line`);
    }
  }
});

test("mapgen: castle, mine and arcology deck sites come out whole, and their sidecars adopt", {skip}, () => {
  const dir = mkdtempSync(join(tmpdir(), "wodx-s-"));
  for ( const kind of ["castle", "mine", "arcology"] ) for ( const seed of [1, 3, 1197] ) {
    const out = run([join(gen, "ddsite.py"), "--kind", kind, "--seed", String(seed), "--assets", ASSETS, "--out", dir], dir);
    const base = out.match(/^ok: ([^,]+),/m)?.[1];
    assert.ok(base, out);
    const f = readdirSync(dir).find(n => n.endsWith(".wodx.json") && n.startsWith(slug(base).replace(/-+$/, "")));
    const sc = JSON.parse(readFileSync(join(dir, f), "utf8"));
    assert.equal(sc.kind, kind);
    assert.deepEqual(A.parseSidecar(sc).errors, [], `${kind} ${seed}`);
    assert.ok(sc.households.length >= (kind === "arcology" ? 20 : 3), `${kind} ${seed} households`);
    if ( kind === "castle" ) for ( const id of ["keep-1", "hall-1", "gatehouse-1", "bailey", "moat", "drawbridge"] ) assert.ok(sc.regions.some(r => r.id === id), id);
    if ( kind === "mine" ) for ( const a of ["gallery", "stope", "shaft", "sump"] ) assert.ok(sc.regions.some(r => r.area === a), a);
    if ( kind === "arcology" ) { assert.equal(sc.era, "future-darkness"); for ( const a of ["park", "corridor", "transit"] ) assert.ok(sc.regions.some(r => r.area === a), a); }
  }
});

test("mapgen: a metropolis is organic only", {skip}, () => {
  assert.throws(() => run([join(gen, "ddtown.py"), "--layout", "grid", "--size", "metropolis", "--assets", ASSETS], mkdtempSync(join(tmpdir(), "wodx-m-"))), /organic layout/);
});

test("mapgen: a river bends like a real one: bends about 11 widths apart, never touching itself", {skip}, () => {
  const code = `
import math, random, sys
sys.path.insert(0, ${JSON.stringify(gen)})
from organic import meander
for seed in range(12):
    R = random.Random(seed); B = 6.0
    pts, ox = meander(R, R.uniform(0, math.pi), 400, B, 1.6)
    L = sum(math.dist(a, b) for a, b in zip(pts, pts[1:])); K = L / math.dist(pts[0], pts[-1])
    assert 1.15 < K < 2.6, (seed, K)
    gap = int(4 * B / 2)
    for i in range(len(pts)):
        for j in range(i + gap, len(pts)):
            assert math.dist(pts[i], pts[j]) >= 2 * B - 1e-6, (seed, i, j)
print("ok")`;
  assert.match(execFileSync(py, ["-c", code], {encoding: "utf8"}), /ok/);
});

test("mapgen: towns stand in real landforms: worn by water, brooks run downhill, the town's ground is buildable, bridges are few", {skip}, () => {
  const code = `
import math, sys
sys.path.insert(0, ${JSON.stringify(gen)})
import ddcore as C, organic as O, land as LAND
for kind, seed, river in (("hills", 3, True), ("upland", 3, True), ("mountain", 3, True), ("karst", 4, False), ("plain", 2, True)):
    C.R.seed(seed)
    t = O.OrganicTown(seed, "town", river=river, land=kind)
    L = t.land
    assert L.kind == kind and L.z, kind
    assert 0 <= min(L.z) and L.zmax <= LAND.KINDS[kind]["relief"] * 1.05, (kind, L.zmax)
    for st in t.streams:                                  # water never runs uphill
        a, b = st["line"][0], st["line"][-1]
        assert L.z_at(*a) >= L.z_at(*b) - 1.0, (kind, a, b)
        assert not any(t.in_town(q) for q in st["line"]), kind
    xs = [L.slope(i, j) for j in range(0, t.rows, 3) for i in range(0, t.cols, 3) if t.in_town((i, j))]
    assert sum(x > O.SLOPE_MAX + .08 for x in xs) / len(xs) < .2, (kind, "too steep in town")
    if kind == "karst": assert t.sinks, "karst without sinkholes"
    if river and t.bridges:
        ps = [b["at"] for b in t.bridges]                 # no two bridges close together: each one is needed
        assert all(math.dist(p, q) > 60 * .5 for i, p in enumerate(ps) for q in ps[i + 1:]), (kind, ps)
print("ok")`;
  assert.match(execFileSync(py, ["-c", code], {encoding: "utf8"}), /ok/);
});

test("mapgen: every era building type furnishes, and a 1950 town is rebuilt with era types", {skip: skip || (!existsSync(NEW_ASSETS) && "needs the new asset list")}, () => {
  const code = `
import sys, collections
sys.path.insert(0, ${JSON.stringify(gen)})
import ddcore as C, buildings as B, eratypes as E, organic as O
C.init(1, ${JSON.stringify(ASSETS + "," + NEW_ASSETS)})
for k, v in E.ERA_TYPES.items():
    assert v["model"] and v["built"][0] <= v["built"][1], k
    for s in range(8):
        C.R.seed(s); B.Angled("x", k, 50, 50, 0).furnish()
C.R.seed(3)
t = O.OrganicTown(3, "town", year=1950).make()
n = collections.Counter(b.type for b in t.blds)
era = [k for k in n if k in E.ERA_TYPES]
assert len(era) >= 6, n
assert sum(n[k] for k in n if k == "ghetto-house") == 0 or t.quarter, n
print("ok")`;
  assert.match(execFileSync(py, ["-c", code], {encoding: "utf8", timeout: 300000}), /ok/);
});

test("mapgen: the layouts adapted from Cataclysm keep their credit, furnish, have doors on walls, and stand in a 2005 town", {skip: skip || (!existsSync(NEW_ASSETS) && "needs the new asset list")}, () => {
  const code = `
import sys, json, collections
sys.path.insert(0, ${JSON.stringify(gen)})
import ddcore as C, buildings as B, cddatypes as CD, organic as O
C.init(1, ${JSON.stringify(ASSETS + "," + NEW_ASSETS)})
doc = json.load(open(${JSON.stringify(gen + "/cdda_types.json")}))
assert "Cataclysm" in doc["credit"] and "CC BY-SA 3.0" in doc["credit"]
assert len(CD.CDDA_TYPES) >= 20, len(CD.CDDA_TYPES)
def on(o, a, b):
    if o[3] == "h": return abs(a[1] - b[1]) < .01 and abs(o[2] - a[1]) < .05 and min(a[0], b[0]) - .05 <= o[1] <= max(a[0], b[0]) + .05
    return abs(a[0] - b[0]) < .01 and abs(o[1] - a[0]) < .05 and min(a[1], b[1]) - .05 <= o[2] <= max(a[1], b[1]) + .05
for k, v in CD.CDDA_TYPES.items():
    assert v["credit"] == doc["credit"] and "Cataclysm" in v["model"], k
    ol = v["outline"]; segs = list(zip(ol, ol[1:] + ol[:1])) + list(v["partitions"])
    assert all(any(on(o, a, b) for a, b in segs) for o in v["openings"]), k
    for s in range(3):
        C.R.seed(s); B.Angled("x", k, 80, 80, 0).furnish()
C.R.seed(7)
t = O.OrganicTown(7, "town", year=2005).make()
n = collections.Counter(b.type for b in t.blds)
assert sum(n[k] for k in n if k.startswith("cdda-")) >= 6, n
print("ok")`;
  assert.match(execFileSync(py, ["-c", code], {encoding: "utf8", timeout: 600000}), /ok/);
});

test("mapgen: the older forms of hospitals, gaols, banks, libraries and the rest furnish, and a 1900 town has them", {skip: skip || (!existsSync(NEW_ASSETS) && "needs the new asset list")}, () => {
  const code = `
import sys, collections
sys.path.insert(0, ${JSON.stringify(gen)})
import ddcore as C, buildings as B, firstgroup as FG, organic as O
C.init(1, ${JSON.stringify(ASSETS + "," + NEW_ASSETS)})
assert len(FG.TYPES) >= 19 and {k for k, _, _ in FG.PLACES} <= set(FG.TYPES)
for k, v in FG.TYPES.items():
    assert v["model"] and v["built"][0] <= v["built"][1] and B.TYPES[k] is v, k
    for s in range(6):
        C.R.seed(s); B.Angled("x", k, 50, 50, 0).furnish()
C.R.seed(7)
t = O.OrganicTown(7, "town", year=1900).make()
n = collections.Counter(b.type for b in t.blds)
assert sum(n[k] for k in FG.TYPES) >= 8, n
assert not any(n[k] for k in FG.TYPES if FG.TYPES[k]["built"][0] > 1900), n
print("ok")`;
  assert.match(execFileSync(py, ["-c", code], {encoding: "utf8", timeout: 600000}), /ok/);
});

test("mapgen: every building's cellar and upper floors furnish with the stair in one spot, and a hospital and a palace get maps of their own", {skip: skip || (!existsSync(NEW_ASSETS) && "needs the new asset list")}, () => {
  const out = mkdtempSync(join(tmpdir(), "wodx-floors-"));
  const code = `
import sys, json, subprocess
sys.path.insert(0, ${JSON.stringify(gen)})
import ddcore as C, buildings as B, eratypes, cddatypes, firstgroup, floors as FL, ddsite as S
C.init(1, ${JSON.stringify(ASSETS + "," + NEW_ASSETS)})
for k in [k for k in B.TYPES if "--" not in k]:
    lv, spot = FL.levels(k)
    names = [n for n, _ in lv]
    assert names[0] == "ground" and len(set(names)) == len(names), k
    for name, t in lv:
        assert t["size"] == B.TYPES[k]["size"] and [r[1:5] for r in t["rooms"]] == [r[1:5] for r in B.TYPES[k]["rooms"]], (k, name)
        if name != "ground": assert not any(o[0] in ("door", "double") and FL.on_outline(t, o) for o in t["openings"]), (k, name)
        B.TYPES["t--" + name] = t
        b = S.furnish_safely(S.Placed("x", "t--" + name, 2, 2, "S", None, None, t))
        if spot: assert any("Stair" in i["asset"] for r in b.rooms for i in r.items), (k, name)
for kind, tk in (("floors", "burgher-palace"), ("building", "cdda-hospital")):
    subprocess.run([sys.executable, ${JSON.stringify(gen + "/ddsite.py")}, "--kind", kind, "--type", tk, "--assets", ${JSON.stringify(ASSETS + "," + NEW_ASSETS)},
                    "--out", ${JSON.stringify(out)}], check=True, capture_output=True)
idx = json.load(open(${JSON.stringify(out)} + "/burgher-palace-levels.json"))
assert [l["level"] for l in idx["levels"]] == ["ground", "floor-2", "floor-3", "cellar"], idx
spots = set()
for l in idx["levels"]:
    sc = json.load(open(${JSON.stringify(out)} + "/" + l["sidecar"]))
    st = [f for f in sc["features"] if f["id"] == "stair"]
    assert st and st[0]["flags"]["climb"], l
    spots.add(tuple(st[0]["rect"][2:]))
assert len(spots) == 1
h = json.load(open(${JSON.stringify(out)} + "/hospital.wodx.json"))
assert any(r["id"] == "road" for r in h["regions"]) and any(r["id"] == "cdda-hospital" for r in h["regions"])
print("ok")`;
  assert.match(execFileSync(py, ["-c", code], {encoding: "utf8", timeout: 600000}), /ok/);
});

test("mapgen: the twelve base building types (no built years) get floors maps, with an index", {skip}, () => {
  const out = mkdtempSync(join(tmpdir(), "wodx-basefloors-"));
  const base = ["byre-house", "barn", "coop", "cottage", "smithy", "tavern", "chapel", "townhouse", "workshop", "bakehouse", "storehouse", "guardhouse"];
  for ( const tk of base ) {
    const r = run([join(gen, "ddsite.py"), "--kind", "floors", "--type", tk, "--seed", "7", "--assets", ASSETS, "--out", out], out);
    assert.match(r, /levels: ground/, tk);
  }
  assert.equal(readdirSync(out).filter(f => f.endsWith("-levels.json")).length, base.length);
});

test("mapgen: the five Rothenstein building kinds furnish facing every way and get floors maps (B8250)", {skip}, () => {
  const out = mkdtempSync(join(tmpdir(), "wodx-medtypes-"));
  const r = run(["-c", `
import ddcore as C, buildings as B, medtypes
bad = []
for seed in range(1, 11):
    C.init(seed, ${JSON.stringify(ASSETS)})
    for key in medtypes.TYPES:
        for f in "SWNE":
            b = B.place(f"{key}-{f}", key, 1 + seed * .5, 1 + seed * 1.5, f).furnish()
            for kind, ox, oy, al in b.openings:
                if not any(abs(ox - r.x) < .01 or abs(ox - r.x - r.w) < .01 or abs(oy - r.y) < .01 or abs(oy - r.y - r.h) < .01 for r in b.rooms): bad.append((key, f, kind))
print(sorted(medtypes.TYPES), bad)`], gen);
  assert.match(r, /\['barracks', 'castle-kitchen', 'ruin', 'watermill', 'wellhouse'\] \[\]/);
  for ( const tk of ["watermill", "barracks", "castle-kitchen", "wellhouse", "ruin"] )
    assert.match(run([join(gen, "ddsite.py"), "--kind", "floors", "--type", tk, "--seed", "3", "--assets", ASSETS, "--out", out], out), /levels: ground/, tk);
  assert.match(readFileSync(join(out, "wellhouse-levels.json"), "utf8"), /"ground"/);
  assert.doesNotMatch(readFileSync(join(out, "wellhouse-levels.json"), "utf8"), /cellar/, "a wellhouse has a well shaft, not a cellar");
});

test("mapgen: a site plan building can set its storeys, cellar and book room names per level; an unknown room or level stops the run (B8251)", {skip}, () => {
  const out = mkdtempSync(join(tmpdir(), "wodx-floornames-"));
  writeFileSync(join(out, "names.json"), JSON.stringify({"floor-2": {"Guest room 1": "The common sleeping room"}, cellar: {"Cellar 1": "Ale cellar"}}));
  const r = run([join(gen, "ddsite.py"), "--kind", "floors", "--type", "tavern", "--storeys", "2", "--rooms", join(out, "names.json"), "--seed", "3", "--assets", ASSETS, "--out", out], out);
  assert.match(r, /levels: ground, floor-2, cellar/);
  assert.match(readFileSync(join(out, "tavern-floor-2.wodx.json"), "utf8"), /The common sleeping room/);
  assert.match(readFileSync(join(out, "tavern-cellar.wodx.json"), "utf8"), /Ale cellar/);
  assert.match(run([join(gen, "ddsite.py"), "--kind", "floors", "--type", "cottage", "--cellar", "yes", "--assets", ASSETS, "--out", out], out), /levels: ground, cellar/);
  for ( const bad of [{"floor-3": {}}, {"floor-2": {"Solar": "x"}}] ) {
    writeFileSync(join(out, "bad.json"), JSON.stringify(bad));
    assert.throws(() => execFileSync(py, [join(gen, "ddsite.py"), "--kind", "floors", "--type", "tavern", "--storeys", "2", "--rooms", join(out, "bad.json"), "--assets", ASSETS, "--out", out], {cwd: out, encoding: "utf8", stdio: "pipe"}), /no (level|room)/);
  }
});

/* Site plans (siteplan.py, B8220): the map blueprints in the map generator's own format */

test("mapgen: every map blueprint converts to a site plan and back with nothing lost, keeps the rules, and adopts with nothing dropped", {skip: !py && "needs Python 3"}, () => {
  const out = mkdtempSync(join(tmpdir(), "wodx-site-"));
  const code = `
import sys, json, glob, os
sys.path.insert(0, ${JSON.stringify(gen)})
import siteplan as SP
types = SP._types(); n = 0
for f in sorted(glob.glob(${JSON.stringify(join(root, "tools/blueprint/plans/rothenstein"))} + "/*.json")):
    bp = json.load(open(f, encoding="utf-8")); s = SP.from_blueprint(bp)
    assert SP.to_blueprint(s) == bp, bp["id"]
    assert SP.check(s, types) == [], (bp["id"], SP.check(s, types))
    assert s["square_m"] == 1.5 or bp["id"] == "valley", bp["id"]
    SP.draw(s, ${JSON.stringify(out)}); n += 1
print("ok", n)`;
  assert.match(execFileSync(py, ["-c", code], {encoding: "utf8", timeout: 300000}), /ok 63/);
  const offMap = {};
  for ( const f of readdirSync(out).filter(f => f.endsWith(".wodx.json")) ) {
    const d = JSON.parse(readFileSync(join(out, f), "utf8"));
    const r = A.parseSidecar(d);
    assert.ok(r.ok, f);
    // B8240: the only thing a plan loses is a wall drawn past the map's edge; silver-adit's traced cave has 6 (a plan fault, kept to be fixed)
    assert.deepEqual(r.errors.filter(e => !/^A wall is not a line on the map/.test(e)), [], f);
    if ( d.walls.length !== r.data.walls.length ) offMap[f] = d.walls.length - r.data.walls.length;
    assert.equal(r.data.exits.length, d.exits.length, f);
    assert.equal(r.data.notes.length, d.notes.filter(n => "x" in n && String(n.text ?? "").trim()).length, f);
    assert.equal(r.data.regions.length, d.regions.length, f);
    assert.equal(r.data.openings.length, d.openings.length, f);
    assert.equal(r.data.features.length, d.features.length, f);
  }
  assert.deepEqual(offMap, {"silver-adit.wodx.json": 6});
});

const SCENES = process.env.WODX_SCENES_EXPORT ?? "/mnt/project-files/maps-ref/scenes-export";
test("mapgen: the Rothenstein site plans are what the migration writes from the blueprints and the desks, every one keeps the rules, and the Umbra exits sit apart in the sidecar (B8260)", {skip: (!py && "needs Python 3") || (!existsSync(SCENES) && "needs the 15 Nov scene export")}, () => {
  const sites = join(gen, "sites", "rothenstein");
  assert.match(run([join(gen, "migrate_rothenstein.py"), SCENES, join(sites, "bookcheck.json"), "--check"], gen), /63 plans checked, 248 Umbra exits recovered, 207 exits paired, 0 left for the desk/);
  const code = `
import sys, json, glob
sys.path.insert(0, ${JSON.stringify(gen)})
import siteplan as SP
types = SP._types(); n = typed = hand = layer = 0
for f in sorted(glob.glob(${JSON.stringify(sites)} + "/*.json")):
    s = json.load(open(f, encoding="utf-8"))
    if s.get("format") != "wodx-site": continue
    assert SP.check(s, types) == [], (s["id"], SP.check(s, types))
    assert all(b["type"] in types for b in s.get("buildings", [])), s["id"]
    sc = SP.sidecar(s); n += 1; typed += bool(s.get("type")); hand += bool(s.get("hand_drawn")); layer += len(sc["layer_exits"])
    assert not any(e.get("layer") for e in sc["exits"]), s["id"]
print("ok", n, typed, hand, layer)`;
  // four hand-drawn: three inside plans with no type, and the pattern farmhouse (Inside Plans desk, B8294)
  assert.match(execFileSync(py, ["-c", code], {encoding: "utf8", timeout: 300000}), /ok 63 28 4 248/);
});

test("mapgen: every Rothenstein street building fits the walls under its roof, faces the nearest road or Ben's pick, and every way out lands and has a way back (B8270-B8274)", {skip: !py && "needs Python 3"}, () => {
  const sites = join(gen, "sites", "rothenstein");
  const code = `
import sys, json, glob
sys.path.insert(0, ${JSON.stringify(gen)})
import buildings as B, eratypes, cddatypes, firstgroup, medtypes, ddsite, rothtypes, fit as FT, sitelinks as SL  # sizes come from asset names; no asset list needed
T = dict(B.TYPES); T.update(ddsite.CASTLE); T.update(rothtypes.TYPES)
assert "halvard-tower" not in B.TYPES                      # no generator may pick a chronicle's own type
plans = {}
for f in sorted(glob.glob(${JSON.stringify(sites)} + "/*.json")):
    s = json.load(open(f, encoding="utf-8"))
    if s.get("format") == "wodx-site": plans[s["id"]] = s
D = lambda n: json.load(open(${JSON.stringify(sites)} + "/" + n, encoding="utf-8"))
fronts, fitted = D("fronts.json"), D("fitted.json")
PENDING = set()   # the Church Close cottages b02, b04, b05 take roof-size walls and a one-square bed gap (B8275)
n = ruled = left = moved = 0; pend = []
for s in plans.values():
    for b in s.get("buildings", []):
        f = FT.front(s, b)
        want = fitted["facing"].get(s["id"], {}).get(b["id"]) or f or fronts["facing"][s["id"]][b["id"]]
        assert b["facing"] == want, (s["id"], b["id"])
        ruled += f is not None
        x, y, w, h = tuple(b["rect"]) if b.get("walls") == "out to the roof edge" else FT.outline(s, b)
        assert (s["id"], b["id"], b.get("bed_fire_gap")) in {("lt-church", k, 1) for k in ("b02", "b04", "b05")} or not b.get("walls"), (s["id"], b["id"])
        assert x >= b["rect"][0] - .01 and x + w <= b["rect"][0] + b["rect"][2] + .01, (s["id"], b["id"])
        try: bl, out = FT.building(s, b, T)
        except SystemExit as e:
            assert (s["id"], b["id"]) in PENDING and "cannot furnish Cottage: Single_Bed" in str(e), (s["id"], b["id"], str(e)); pend.append(b["id"]); continue
        assert abs(bl.w - w) < 1e-6 and abs(bl.h - h) < 1e-6, (s["id"], b["id"])
        assert not out or b.get("fit"), (s["id"], b["id"], out)
        n += 1; left += bool(out); moved += bool(bl.moved)
bad = [(p, e["name"]) for p, s in plans.items() for e in s["exits"] if e["kind"] == "exit" and not e.get("off_map") and not e.get("arrive")]
print("ok", n, ruled, left, moved, sorted(pend), bad, SL.returns(plans))
try:
    FT.fit(T["cottage"], 1.2, 1.2); print("no stop")
except SystemExit as e: print("stops:", e)`;
  const r = execFileSync(py, ["-c", code], {encoding: "utf8", timeout: 300000});
  // 106: the church's bell tower, chancel and porch are now part of the one church building (B8295)
  assert.match(r, /ok 106 77 4 \d+ \[\] \[\] \[\]/);
  assert.match(r, /stops: .*under 1.5/);
});

test("mapgen: the Rothenstein plan view and Foundry sidecar draw each street building's fitted walls and doors in place of the old ones under its roof (B8290)", {skip: !py && "needs Python 3"}, () => {
  const sites = join(gen, "sites", "rothenstein");
  const code = `
import sys, json, glob
sys.path.insert(0, ${JSON.stringify(gen)})
import siteplan as SP
from ddcore import PORTALS
n = 0
for f in sorted(glob.glob(${JSON.stringify(sites)} + "/*.json")):
    s = json.load(open(f, encoding="utf-8"))
    if s.get("format") != "wodx-site": continue
    walls, doors, fb = SP.drawn(s)
    car = SP.sidecar(s)
    assert car["walls"] == [{"c": w["c"], "kind": w["kind"]} for w in walls] and len(car["openings"]) == len(doors), s["id"]
    def edges(bl):                                     # the outer walls: a box, or a type's own outline (B8295)
        ol = bl.outline
        return list(zip(ol, ol[1:] + ol[:1]))
    def lines(bl):
        return [("h" if abs(a[1] - c[1]) < 1e-6 else "v", a[1] if abs(a[1] - c[1]) < 1e-6 else a[0]) for a, c in edges(bl) + list(bl.partitions)]
    for b, bl, _ in fb:
        # the old walls are gone: every wall under a roof lies on the outline or a partition of a fitted building there
        # (two roofs may overlap, as the kitchen's and the great hall's do in the keep ward)
        for m in [w for w in walls if SP._inside(w["c"], b["rect"]) and w["kind"] not in ("fence", "hedge")]:
            hz = abs(m["c"][1] - m["c"][3]) < 1e-6
            assert any(k == ("h" if hz else "v") and abs(v - (m["c"][1] if hz else m["c"][0])) < 1e-3
                       for b2, bl2, _ in fb if SP._inside(m["c"], bl2.rect) for k, v in lines(bl2)), (s["id"], b["id"], m)
        # the outline is closed: walls, windows and openings together cover each outer side end to end
        for (ax, ay), (cx, cy) in edges(bl):
            side = (min(ax, cx), min(ay, cy), max(ax, cx), max(ay, cy))
            hz = side[1] == side[3]
            spans = sorted((min(c["c"][0], c["c"][2]), max(c["c"][0], c["c"][2])) if hz else (min(c["c"][1], c["c"][3]), max(c["c"][1], c["c"][3]))
                           for c in walls + doors if (abs(c["c"][1] - side[1]) < 1e-3 and abs(c["c"][3] - side[1]) < 1e-3 if hz else abs(c["c"][0] - side[0]) < 1e-3 and abs(c["c"][2] - side[0]) < 1e-3))
            spans += sorted((o[1 if hz else 2] - PORTALS[o[0]][1] / 2, o[1 if hz else 2] + PORTALS[o[0]][1] / 2) for o in bl.openings
                            if o[0] in ("doorway", "arch") and (o[3] == "h") == hz and abs(o[2 if hz else 1] - (side[1] if hz else side[0])) < 1e-3)
            u = side[0] if hz else side[1]
            for a, c in sorted(spans):
                if a <= u + 1e-3: u = max(u, c)
            assert u >= (side[2] if hz else side[3]) - 1e-3, (s["id"], b["id"], side)
        assert any(SP._inside(d["c"], bl.rect) for d in doors) or any(o[0] in ("doorway", "arch") for o in bl.openings), (s["id"], b["id"])
        n += 1
    if s["id"] == "lt-church":
        b = {b["id"]: bl for b, bl, _ in fb}
        for k in ("b02", "b04"):                        # b05 is now the church's porch (B8295)
            assert b[k].rect == tuple(next(x for x in s["buildings"] if x["id"] == k)["rect"]), k
print("drawn", n)`;
  assert.match(execFileSync(py, ["-c", code], {encoding: "utf8", timeout: 300000}), /drawn 106/);
});

test("mapgen: the Rothenstein notes the blueprint seeding shortened have their full text, with no gendered pronoun or long dash (B8291)", () => {
  const notes = JSON.parse(readFileSync(join(gen, "sites", "rothenstein", "notes.json"), "utf8"));
  let n = 0;
  for ( const kind of ["restore", "rewrite"] ) for ( const [pid, list] of Object.entries(notes[kind]) ) {
    const plan = JSON.parse(readFileSync(join(gen, "sites", "rothenstein", pid + ".json"), "utf8"));
    for ( const x of list ) {
      assert.ok(!/\b(he|she|him|her|his|hers|himself|herself)\b|\u2014|\u2013/i.test(x.text), `${pid}: ${x.text}`);
      assert.ok(x.text.length > x.short.replace(/\.+$/, "").length, `${pid}: ${x.short}`);
      // an inside plan redrawn at its building's size (B8296) has its notes moved with the drawing: matched by text
      assert.equal(plan.labels.filter(l => (plan.redrawn || (l.x === x.x && l.y === x.y)) && l.text === x.text).length, 1, `${pid}: ${x.text}`);
      n++;
    }
  }
  assert.equal(n, 73);
});

test("mapgen: the cross-map checker finds only the inside plans still to be redrawn at their street building's size (B8292, B8294)", {skip: !py && "needs Python 3"}, () => {
  const code = `
import sys
sys.path.insert(0, ${JSON.stringify(gen)})
import sitecheck as K
f = K.faults(K.load(${JSON.stringify(join(gen, "sites", "rothenstein"))}))
other = [x for x in f if not (x[0] == "inside" and "larger than" in x[2])]
print("faults", len(f), "other", other)`;
  // every exit lands and has a way back, every plan is on 1.5 m squares (the travel map to its own scale), every
  // building has a type and every plan its migration record; every inside plan names its building (B8294), and the
  // 27 linked ones are drawn at their building's size (B8296)
  assert.match(execFileSync(py, ["-c", code], {encoding: "utf8", timeout: 300000}), /faults 0 other \[\]/);
});

test("mapgen: the Church Close church is one Rothenstein-only building drawn on the plan's own walls (B8295)", {skip: !py && "needs Python 3"}, () => {
  const code = `
import json, sys
sys.path.insert(0, ${JSON.stringify(gen)})
import siteplan as SP, buildings as B, rothtypes
assert "rothenstein-church" not in B.TYPES                 # no generator can pick it
s = json.load(open(${JSON.stringify(join(gen, "sites", "rothenstein", "lt-church.json"))}, encoding="utf-8"))
ids = [b["id"] for b in s["buildings"]]
assert not {"b01", "b05", "b06"} & set(ids), ids
walls, doors, fb = SP.drawn(s)
bl, out = next((bl, out) for b, bl, out in fb if b["id"] == "b08")
assert bl.type == "rothenstein-church" and not out and not bl.moved
assert bl.outline[:3] == [(16.0, 8.0), (34.0, 8.0), (34.0, 10.0)] and len(bl.outline) == 16
assert sorted(r.name for r in bl.rooms) == ["Bell tower", "Chancel", "Nave", "Porch"]
assert all(any("Altar" in i["asset"] for i in r.items) for r in bl.rooms if r.name in ("Nave", "Chancel"))
box = (10.7, 7.3, 31.1, 16)
assert sorted(d["c"] for d in doors if SP._inside(d["c"], box)) == [[11.6, 13.5, 11.6, 14.5], [16.0, 13.5, 16.0, 14.5], [22.9, 20.0, 23.9, 20.0], [30.5, 8.0, 31.5, 8.0]]
assert sum(1 for w in walls if w["kind"] == "window" and SP._inside(w["c"], box)) == 9
print("church ok")`;
  assert.match(execFileSync(py, ["-c", code], {encoding: "utf8", timeout: 300000}), /church ok/);
});

test("mapgen: each inside plan is its own drawing turned and stretched onto its street building's walls, with what the stretch makes doubtful on a list (B8296)", {skip: !py && "needs Python 3"}, () => {
  const sites = join(gen, "sites", "rothenstein");
  const code = `
import json, sys, math
sys.path.insert(0, ${JSON.stringify(gen)})
import sitecheck as K, fit as FT, redraw as RD
P = K.load(${JSON.stringify(sites)})
n = 0
for pid, s in P.items():
    if not s.get("on") or s.get("hand_drawn"): continue
    host = P[s["on"]]; b = next(x for x in host["buildings"] if x["id"] == s["building"])
    ox, oy, bw, bh = FT.outline(host, b)
    r = s["redrawn"]
    assert r["to"] == [round(bw, 3), round(bh, 3)] and s["cells"][:2] == [math.ceil(bw - 1e-6), math.ceil(bh - 1e-6)], pid
    x0, y0, x1, y1 = RD._box(s)
    assert abs((x1 - x0) - bw) < .26 and abs((y1 - y0) - bh) < .26, (pid, x1 - x0, y1 - y0, bw, bh)
    # the side with the outer door now faces the way the street building faces
    sides = {k: 0 for k in "NESW"}
    for d in s["doors"]:
        c = d["c"]
        side = "N" if c[1] == c[3] == y0 else "S" if c[1] == c[3] == y1 else "W" if c[0] == c[2] == x0 else "E" if c[0] == c[2] == x1 else None
        if side: sides[side] += 1
    assert sides[b["facing"]] == max(sides.values()), (pid, sides, b["facing"])
    n += 1
f = json.load(open(${JSON.stringify(join(sites, "redraw-faults.json"))}, encoding="utf-8"))["faults"]
print("redrawn", n, "faults", len(f), sorted({x["kind"] for x in f}))`;
  assert.match(execFileSync(py, ["-c", code], {encoding: "utf8", timeout: 300000}), /redrawn 27 faults 26 \['outside', 'slot', 'yard'\]/);
});

test("mapgen: the Inside Plan Redraw desk's picks: no slot crosses a wall or another, and outdoor parts sit on the street map clear of every building, dry parts off roads and rivers and wet parts on the water, and the tannery's narrow yard (B8297, B8298)", {skip: !py && "needs Python 3"}, () => {
  const sites = join(gen, "sites", "rothenstein");
  const code = `
import json, sys
sys.path.insert(0, ${JSON.stringify(gen)})
import sitecheck as K, redraw as RD
P = K.load(${JSON.stringify(sites)})
desk = json.load(open(${JSON.stringify(join(sites, "redraw.json"))}, encoding="utf-8"))
for pid in desk["nudge"]:
    s = P[pid]; walls = [w for w in s["walls"] if w["kind"] not in ("fence", "hedge")] + s["doors"]
    sl = s["slots"]
    assert not [x for x in sl if RD._crosses(x["rect"], walls)], pid
    assert not [(a["label"], b["label"]) for i, a in enumerate(sl) for b in sl[i + 1:] if RD.FT_overlap(a["rect"], b["rect"])], pid
moved = 0
for pid in desk["move_out"]:
    s = P[pid]; host = P[s["on"]]; cw, ch = host["cells"][:2]
    for k in ("rooms", "slots"):
        for r in host[k]:
            if r.get("from_inside") != pid: continue
            x, y, w, h = r["rect"]
            assert 0 <= x and 0 <= y and x + w <= cw and y + h <= ch, (pid, r["id"])
            assert not [b["id"] for b in host["buildings"] if RD.FT_overlap(r["rect"], b["rect"])], (pid, r["id"])
            # B8298: dry parts keep off roads, rivers and the street plan's own rooms; wet parts touch a river
            if pid in desk["wet"]:
                assert any(RD.ground_gap(r["rect"], g) < 1e-6 for g in host.get("ground", []) if g["kind"] == "river"), (pid, r["id"])
                assert not [g["label"] for g in host.get("ground", []) if g["kind"] != "river" and RD.ground_gap(r["rect"], g) < 1e-6], (pid, r["id"])
            elif k == "rooms":
                assert not [g["label"] for g in host.get("ground", []) if RD.ground_gap(r["rect"], g) < 1e-6], (pid, r["id"])
                assert not [o["id"] for o in host["rooms"] if not o.get("from_inside") and RD.FT_overlap(r["rect"], o["rect"])], (pid, r["id"])
            moved += 1
# B8298: the tannery's yard, squeezed along its north side: on dry land, touching the building, slots in their rooms
sq = 0
for pid, side in desk["squeeze"].items():
    s = P[pid]; host = P[s["on"]]; b = next(o for o in host["buildings"] if o["id"] == s["building"])
    assert side == "N" and "stream" not in json.dumps(s["rooms"]).lower(), pid
    parts = [r for k in ("rooms", "slots") for r in host[k] if r.get("from_inside") == pid]
    rooms = [r for r in parts if r in host["rooms"]]
    for r in parts:
        x, y, w, h = r["rect"]
        assert not [g["label"] for g in host.get("ground", []) if RD.ground_gap(r["rect"], g) < 1e-6], (pid, r["id"])
        assert not [o["id"] for o in host["buildings"] if RD.FT_overlap(r["rect"], o["rect"])], (pid, r["id"])
        assert r in rooms or any(RD.FT_overlap(r["rect"], o["rect"]) and x >= o["rect"][0] and x + w <= o["rect"][0] + o["rect"][2] for o in rooms), (pid, r["id"])
    for r in rooms: assert abs(r["rect"][1] + r["rect"][3] - b["rect"][1]) < 1e-3, (pid, r["id"])
    assert not [r for k in ("rooms", "slots") for r in s[k] if r["rect"][1] < 0], pid
    sq += len(parts) + sum(1 for w in host["walls"] if w.get("from_inside") == pid)
left = json.load(open(${JSON.stringify(join(sites, "redraw-faults.json"))}, encoding="utf-8"))["left"]
print("moved", moved, "left", [x.split(":")[0] for x in left], "squeezed", sq)`;
  assert.match(execFileSync(py, ["-c", code], {encoding: "utf8", timeout: 300000}), /moved 5 left \[\] squeezed 9/);
});

/* The later ages' building types (latertypes.py) and the settlement record (settle.py, ddsettle.py), 2026-11-12 */

test("mapgen: the later ages' sixteen building types furnish in every facing, with every door and window on a wall", {skip: skip || (!existsSync(NEW_ASSETS) && "needs the new asset list")}, () => {
  const code = `
import sys
sys.path.insert(0, ${JSON.stringify(gen)})
import ddcore as C, buildings as B, eratypes as E, latertypes
keys = list(latertypes.types(E.M, E.SF, E.MODERN, E.FUTURE))
assert len(keys) == 16 and all(k in B.TYPES for k in keys), keys
for seed in (1, 2, 3):
    C.init(seed, ${JSON.stringify(ERA_ASSETS)})
    for key in keys:
        for facing in "SWNE":
            b = B.place(f"{key}-{facing}", key, 1 + seed * .5, 1 + seed * 1.5, facing).furnish()
            for r in b.rooms: assert r.x >= b.x - 1e-6 and r.y >= b.y - 1e-6 and r.x + r.w <= b.x + b.w + 1e-6 and r.y + r.h <= b.y + b.h + 1e-6, (key, facing, r.name)
            for kind, ox, oy, along in b.openings:
                assert any(abs(ox - r.x) < .01 or abs(ox - r.x - r.w) < .01 or abs(oy - r.y) < .01 or abs(oy - r.y - r.h) < .01 for r in b.rooms), (key, facing, kind)
# every age from 1650 has a house, a shop and an inn of its own being built
import eras
for year in (1700, 1800, 1880, 1930, 1970, 1995, 2050):
    for role in ("home", "shop", "inn"):
        assert [k for k, v in E.ERA_TYPES.items() if v["role"] == role and v["built"][0] <= year <= v["built"][1]], (year, role)
print("ok")`;
  assert.match(execFileSync(py, ["-c", code], {encoding: "utf8", timeout: 600000}), /ok/);
});

test("mapgen: one command makes a settlement for a year; the same seed gives the same record and map", {skip: skip || (!existsSync(NEW_ASSETS) && "needs the new asset list")}, () => {
  for ( const year of [1197, 1995] ) {
    const dir = mkdtempSync(join(tmpdir(), "wodx-settle-"));
    const out = execFileSync(py, [join(gen, "ddsettle.py"), "--size", "village", "--seed", "7", "--year", String(year), "--part", "0", "--out", dir],
      {encoding: "utf8", timeout: 600000, env: {...process.env, WODX_FA_ASSETS: ASSETS, WODX_NEW_ASSETS: NEW_ASSETS}});
    assert.match(out, /settlement: steinfeld-\d+-7/);
    const rec = JSON.parse(readFileSync(join(dir, "steinfeld.settlement.json"), "utf8"));
    assert.deepEqual(rec, JSON.parse(readFileSync(join(gen, `samples/steinfeld-${year}.settlement.json`), "utf8")), `steinfeld ${year} changed: run ddsettle.py and copy the new sample if it is meant`);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, "steinfeld.wodx.json"), "utf8")), JSON.parse(readFileSync(join(gen, `samples/steinfeld-${year}.wodx.json`), "utf8")));
    // every household stands in a building on the map, and every tie joins two households of the record
    const ids = new Set(rec.households.map(h => h.id));
    assert.ok(rec.ties.every(t => ids.has(t.a) && (t.kind === "works-at" ? typeof t.place === "string" : ids.has(t.b))));
    assert.equal(rec.population, rec.households.reduce((s, h) => s + h.people.length, 0));
  }
});

test("mapgen: from 1781 the households follow the year, in every age, and a year out of range is refused", {skip: skip || (!existsSync(NEW_ASSETS) && "needs the new asset list")}, () => {
  const code = `
import sys, re
sys.path.insert(0, ${JSON.stringify(gen)})
import ddcore as C, organic as O, buildings as B, settle as S
assert [S.age_of(y) for y in (1197, 1449, 1450, 1780, 1781, 1850, 1851, 1918, 1919, 1947, 1948, 1989, 1990, 2029, 2030, 2099)] == \\
    ["medieval", "medieval", "early", "early", "reform", "reform", "industrial", "industrial", "republic", "republic", "socialist", "socialist", "modern", "modern", "future", "future"]
OLD = re.compile(r"^(herder|cottager|alehouse keeper|cooper|wheelwright|chandler|spicer|mercer|salter|glover|cutler|fishmonger|turner|dyer)$")
NEW = re.compile(r"programmer|office worker|contract worker|television|computer|car mechanic|phone|drone")
sizes = {}
for year in (1790, 1880, 1930, 1970, 2000, 2050):
    C.init(3, ${JSON.stringify(ERA_ASSETS)})
    t = O.OrganicTown(3, "town", None, True, None, None, year, 0, None).make()
    age = S.age_of(year)
    trades = [h["trade"] for h in t.households]
    assert trades and all(tr and len(tr) <= 40 for tr in trades), year
    if year >= 1851: assert not [tr for tr in trades if OLD.match(tr)], (year, [tr for tr in trades if OLD.match(tr)])
    if year < 1948: assert not [tr for tr in trades if NEW.search(tr)], (year, [tr for tr in trades if NEW.search(tr)])
    assert all(1 <= len(h["people"]) <= 20 and h["people"][0]["role"] == h["trade"] for h in t.households), year
    assert all(len(p["role"]) <= 40 for h in t.households for p in h["people"]), year
    homes = [h for h in t.households if "staff" not in [p["role"] for p in h["people"]]]
    sizes[year] = sum(len(h["people"]) for h in homes) / len(homes)
    offices = {n["role"] for n in t.notables}
    assert offices, year
    assert ("mayor" in offices) == (age in ("industrial", "republic", "modern")), (year, offices)
    assert ("national committee chairman" in offices) == (age == "socialist"), (year, offices)
    ties = S.ties(t, B.TYPES)
    ids = {h["id"] for h in t.households}
    keys = {b.key for b in t.blds}
    assert ties and all(x["a"] in ids and (x["place"] in keys if x["kind"] == "works-at" else x["b"] in ids and x["a"] != x["b"]) for x in ties), year
    assert S.ties(t, B.TYPES) == ties, "the ties are the same each time"
assert sizes[1880] > sizes[2000] > sizes[2050], sizes
print("ok")`;
  assert.match(execFileSync(py, ["-c", code], {encoding: "utf8", timeout: 900000}), /ok/);
  assert.throws(() => execFileSync(py, [join(gen, "ddsettle.py"), "--year", "1100"], {encoding: "utf8", stdio: "pipe"}));
});
