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
