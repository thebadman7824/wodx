// The overlap and citation gates run on another repository's content with --root (4 Dec 2026 autonomy plan, step 5).
// Made-up book text only.
import "./win-paths.mjs";
import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {execFileSync, spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import * as G from "../books/overlap-gate.mjs";
import * as C from "../autonomy/cite-gate.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const W = (f, t) => { fs.mkdirSync(path.dirname(f), {recursive: true}); fs.writeFileSync(f, t); };
const git = (cwd, ...a) => execFileSync("git", ["-C", cwd, ...a], {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]});

/** A small Godot-like repository: content/ and src/, a base commit and a change on top. */
function godotRepo() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "wodx-godot-"));
  git(d, "init", "-q"); git(d, "config", "user.email", "t@t"); git(d, "config", "user.name", "t");
  W(path.join(d, "content", "clans.json"), JSON.stringify({clan: "made up"}) + "\n");
  W(path.join(d, "src", "Dice.cs"), "public static class Dice { }\n");
  W(path.join(d, ".godot", "cache.txt"), "the lantern keeper climbs the tower each night before the ferry crosses\n");
  git(d, "add", "-A"); git(d, "commit", "-qm", "base"); git(d, "branch", "-q", "base");
  W(path.join(d, "src", "Lore.cs"), "// The lantern keeper climbs the tower each night before the ferry crosses the river.\npublic class Lore { }\n");
  W(path.join(d, "content", "terms.tres"), "Strength 3 Dexterity 2 Stamina 4 Charisma 1 Manipulation 2 Appearance 3\n");
  git(d, "add", "-A"); git(d, "commit", "-qm", "change");
  return d;
}
function bookText() {
  const t = fs.mkdtempSync(path.join(os.tmpdir(), "wodx-gtext-"));
  W(path.join(t, "batch1", "made.txt"), "=== p0001\nStrength 3 Dexterity 2 Stamina 4 Charisma 1 Manipulation 2 Appearance 3\n" +
    "=== p0002\nThe lantern keeper climbs the tower each night before the ferry crosses the river.\n");
  return t;
}
const overlapCli = (...args) => spawnSync(process.execPath, [path.join(ROOT, "tools", "books", "overlap-gate.mjs"), ...args], {encoding: "utf8"});

test("the overlap gate checks another repository's folders with --root, and its .cs, .tres and .json files", () => {
  const d = godotRepo(), t = bookText();
  assert.deepEqual(G.defaultFolders(d), ["content", "src"], "dot folders are left out");
  assert.equal(G.defaultFolders(ROOT), G.PUBLIC, "this repository keeps its published folders");
  for ( const f of ["a.cs", "a.gd", "a.tscn", "a.tres", "a.json"] ) assert.match(f, G.EXT);
  const all = overlapCli("--root", d, "--text", t);
  assert.equal(all.status, 1, all.stdout + all.stderr);
  assert.match(all.stdout, /^src\/Lore\.cs:1 /m);
  assert.doesNotMatch(all.stdout, /cache\.txt|terms\.tres:/, "the .godot folder is not read, and a stat line passes as terms");
  const changed = overlapCli("--root", d, "--text", t, "--changed", "base");
  assert.match(changed.stdout, /Book overlap: 2 file\(s\)/, changed.stdout);
  const only = overlapCli("--root", d, "--text", t, "content");
  assert.equal(only.status, 0, only.stdout); assert.match(only.stdout, /0 failing/);
  const allow = overlapCli("--root", d, "--text", t, "--allow", "x");
  assert.equal(allow.status, 2); assert.match(allow.stderr, /allowlist; run it without --root/, "another repository never writes this one's allowlist");
  assert.equal(overlapCli("--root", path.join(d, "nope"), "--text", t).status, 2);
});

test("the citation gate reads another repository's added lines with --root and --folders", () => {
  const d = godotRepo();
  const lines = C.addedLines("base", d, ["content", "src"]);
  assert.deepEqual(lines.map(l => `${l.file}:${l.line}`), ["content/terms.tres:1", "src/Lore.cs:1", "src/Lore.cs:2"]);
  assert.deepEqual(C.addedLines("base", d, ["content"]).map(l => l.file), ["content/terms.tres"]);
  const all = C.allLines(["src/Dice.cs"], d);
  assert.deepEqual(all, [{file: "src/Dice.cs", line: 1, text: "public static class Dice { }"}, {file: "src/Dice.cs", line: 2, text: ""}]);
  // the CLI: an empty manifest, so the run reaches the end with no refs, reading only the named folders
  const text = fs.mkdtempSync(path.join(os.tmpdir(), "wodx-ctext-")); W(path.join(text, "MANIFEST.tsv"), "id\tfile\n");
  const r = spawnSync(process.execPath, [path.join(ROOT, "tools", "autonomy", "cite-gate.mjs"), "--root", d, "--changed", "base", "--text", text], {encoding: "utf8"});
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /Citation gate: 0 page ref\(s\) on 3 line\(s\)/);
  const bad = spawnSync(process.execPath, [path.join(ROOT, "tools", "autonomy", "cite-gate.mjs"), "--root", path.join(d, "nope"), "--changed", "base", "--text", text], {encoding: "utf8"});
  assert.equal(bad.status, 2);
});
