/* Book gates on every pull request (B8198): only new overlap runs fail, citations fail only when enforced. */
import "./win-paths.mjs";
import {test} from "node:test";
import assert from "node:assert/strict";
import * as B from "../autonomy/books-gate.mjs";

test("only overlap runs that are new against the merge base count", () => {
  const head = [{hash: "a", file: "x", line: 1}, {hash: "b", file: "x", line: 9}], base = [{hash: "a", file: "x", line: 3}];
  assert.deepEqual(B.newRuns(head, base).map(f => f.hash), ["b"]);
  assert.deepEqual(B.newRuns(base, base), []);
});

test("the status fails on new overlap; citations fail it only when enforced", () => {
  const cite = [{verdict: "agrees"}, {verdict: "unclean"}, {verdict: "check"}];
  const off = B.decide({overlapNew: [], cite, enforceCite: false});
  assert.equal(off.state, "success");
  assert.match(off.description, /citations 1 agrees, 1 unclean, 1 check \(not enforced yet\)/);
  assert.equal(B.decide({overlapNew: [], cite, enforceCite: true}).state, "failure");
  const ov = B.decide({overlapNew: [{hash: "z"}, {hash: "z"}], cite: [], enforceCite: false});
  assert.equal(ov.state, "failure");
  assert.match(ov.description, /^Failed: 1 new book-overlap run\(s\)\. no page refs added/);
  assert.ok(ov.description.length <= 140);
});

// Moved lines (Ben's pick, 30 Nov 2026, "Fix gate to skip moved lines"; decision E: only new or changed citations)
const file = (name, ...lines) => [name, lines.join("\n")];
const refsAt = (files, picks) => {
  const texts = new Map(files);
  return B.refsInContext(picks.map(([f, line]) => ({file: f, line, text: texts.get(f).split("\n")[line - 1]})), f => texts.get(f) ?? null);
};

test("a ref moved word for word to another file is not gated again", () => {
  const base = [file("docs/a.md", "intro", "", "| row | Blood use follows V20 p. 131 for every clan |")];
  const head = [file("docs/b.md", "archive", "", "| row | Blood use follows V20 p. 131 for every clan |")];
  const added = refsAt(head, [["docs/b.md", 3]]), removed = refsAt(base, [["docs/a.md", 3]]);
  assert.equal(added.length, 1);
  assert.deepEqual(B.notMoved(added, removed), []);
});

test("a moved line with one word changed is still gated", () => {
  const base = [file("docs/a.md", "| row | Blood use follows V20 p. 131 for every clan |")];
  const head = [file("docs/b.md", "| row | Blood use follows V20 p. 131 for most clans |")];
  assert.equal(B.notMoved(refsAt(head, [["docs/b.md", 1]]), refsAt(base, [["docs/a.md", 1]])).length, 1);
});

test("a line added twice but removed once keeps one ref", () => {
  const line = "Frenzy rolls follow V20 p. 298 at difficulty six.";
  const base = [file("docs/a.md", line)];
  const head = [file("docs/b.md", line, "", line)];
  const left = B.notMoved(refsAt(head, [["docs/b.md", 1], ["docs/b.md", 3]]), refsAt(base, [["docs/a.md", 1]]));
  assert.equal(left.length, 1);
});

test("a removed ref with no matching addition changes nothing", () => {
  const base = [file("docs/a.md", "Frenzy rolls follow V20 p. 298 at difficulty six.")];
  const head = [file("docs/b.md", "Hunger rolls follow V20 p. 300 at difficulty six.")];
  assert.equal(B.notMoved(refsAt(head, [["docs/b.md", 1]]), refsAt(base, [["docs/a.md", 1]])).length, 1);
});

test("a bookless page line moved under another book is still gated; its book comes from its own file", () => {
  const base = [file("docs/a.md", "Disciplines are in V20 p. 131.", "and the costs on p. 176 for every clan here.")];
  const head = [file("docs/b.md", "Spheres are in V20 Dark Ages p. 338.", "and the costs on p. 176 for every clan here.")];
  const added = refsAt(head, [["docs/b.md", 2]]), removed = refsAt(base, [["docs/a.md", 2]]);
  assert.equal(added.length, 1);
  assert.equal(removed.length, 1);
  assert.equal(added[0].book, "v20da");
  assert.equal(removed[0].book, "v20");
  assert.equal(B.notMoved(added, removed).length, 1);
});

test("a ref taken out of a file type the gate never reads is still gated where it lands", () => {
  // diffLines keeps only citeFile types on both sides, so a .yaml or .css line never cancels a .md one
  assert.deepEqual(["registry/x.yaml", "docs/a.md", "modules/m/x.mjs", "system/s.css"].filter(B.citeFile), ["docs/a.md", "modules/m/x.mjs"]);
});
