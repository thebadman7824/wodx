/* Proof verifier (B8191): a bundle passes only when its files, checks, plan, pages and labels all hold. Made-up jobs. */
import "./win-paths.mjs";
import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as V from "../autonomy/proof.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wodx-proof-"));
const W = (f, t) => { fs.mkdirSync(path.dirname(path.join(dir, f)), {recursive: true}); fs.writeFileSync(path.join(dir, f), t); return V.hashFile(path.join(dir, f)); };
const inSha = W("in.txt", "input"), outSha = W("out.txt", "output"), logSha = W("logs/tests.log", "# pass 7\n# fail 0\n"), stLog = W("logs/status.log", "ok\n");
const rules = {labels: ["verified", "inferred", "not-checked"], clean: {rule: null}, classes: {
  "repo-change": {checks: [{name: "tests", rerun: false}]},
  "status-build": {checks: [{name: "status", command: "node tools/autonomy/status.mjs --offline --out {tmp}", rerun: true}]}}};
const plans = new Map([["p1", {id: "p1", approval: {by: "Ben", messageId: "cmsg_x", at: "2026-11-29T16:35:55Z", words: "You have my approval."}}],
  ["p2", {id: "p2", approval: {by: "Ben"}}]]);
const rows = [{id: "v20", sha256: "a".repeat(64), interleave: "not graded", suspect: ""},
  {id: "wtda", sha256: "b".repeat(64), interleave: "ok (pages 2,5-7)", suspect: ""},
  {id: "w20", sha256: "c".repeat(64), interleave: "ok", suspect: "same text under several titles"}];
const ctx = (over = {}) => ({rules, plans, manifestRows: rows, root: dir, rerun: () => 0, ...over});
const good = () => ({schema: 1, id: "job1", class: "repo-change", tier: "GREEN", plan: "p1", pc: "main",
  started: "2026-11-29T16:40:00Z", ended: "2026-11-29T16:50:00Z", result: "pass",
  inputs: [{path: "in.txt", sha256: inSha}], outputs: [{path: "out.txt", sha256: outSha}],
  checks: [{name: "tests", command: "node --test x", exit: 0, log: "logs/tests.log", logSha256: logSha}],
  pagesOpened: [], claims: [{text: "7 of 7 tests pass", label: "verified", source: "logs/tests.log"}],
  report: "Tests: 7 of 7 pass [V] logs/tests.log\nPR #2694 opened 2026-11-29T16:45Z"});

test("a complete bundle passes", () => assert.deepEqual(V.verify(good(), ctx()), []));

test("a changed input, a missing output and a changed log fail", () => {
  const b = good(); b.inputs[0].sha256 = "0".repeat(64); b.outputs[0].path = "gone.txt"; b.checks[0].logSha256 = "1".repeat(64);
  const p = V.verify(b, ctx());
  assert.ok(p.some(x => /input in.txt differs from the job's/.test(x)));
  assert.ok(p.some(x => /output gone.txt is missing/.test(x)));
  assert.ok(p.some(x => /log logs\/tests.log changed/.test(x)));
});

test("a failed check, a missing required check and a result other than pass fail", () => {
  const b = good(); b.checks[0].exit = 1; b.result = "fail";
  assert.ok(V.verify(b, ctx()).some(x => /check tests exited 1/.test(x)));
  assert.ok(V.verify(b, ctx()).some(x => /result is "fail"/.test(x)));
  const c = good(); c.checks = [];
  assert.ok(V.verify(c, ctx()).some(x => /required check tests is not in the bundle/.test(x)));
});

test("a rerun check runs the class's command, not the bundle's, and its failure fails the bundle", () => {
  const ran = [];
  const b = good(); b.class = "status-build";
  b.checks = [{name: "status", command: "rm -rf /", exit: 0, log: "logs/status.log", logSha256: stLog}];
  const p = V.verify(b, ctx({rerun: c => { ran.push(c); return 3; }}));
  assert.deepEqual(ran, ["node tools/autonomy/status.mjs --offline --out {tmp}"]);
  assert.ok(p.some(x => /not the class's command/.test(x)));
  assert.ok(p.some(x => /failed when run again \(exit 3\)/.test(x)));
});

test("an unknown plan or one with no full approval record fails", () => {
  const a = good(); a.plan = "nope";
  assert.ok(V.verify(a, ctx()).some(x => /plan "nope" is not in/.test(x)));
  const b = good(); b.plan = "p2";
  assert.ok(V.verify(b, ctx()).some(x => /no full approval record/.test(x)));
});

test("opened pages fail while the clean rule waits on decision A, and pass once it is met", () => {
  const b = good(); b.pagesOpened = [{book: "wtda", page: 9, bookSha256: "b".repeat(64)}];
  assert.ok(V.verify(b, ctx()).some(x => /waits on Ben's decision A/.test(x)));
  const rule = {grades: ["ok", "re-OCR passed"], noSuspects: true, flaggedPagesFail: true};
  const r2 = {...rules, clean: {rule}};
  assert.deepEqual(V.verify(b, ctx({rules: r2})), []);
  b.pagesOpened = [{book: "wtda", page: 6, bookSha256: "b".repeat(64)}, {book: "w20", page: 1, bookSha256: "c".repeat(64)},
    {book: "v20", page: 1, bookSha256: "a".repeat(64)}, {book: "wtda", page: 1, bookSha256: "f".repeat(64)}, {book: "nobook", page: 1}];
  const p = V.verify(b, ctx({rules: r2}));
  assert.ok(p.some(x => /page 6 is flagged/.test(x)));
  assert.ok(p.some(x => /w20 page 1: same text under several titles/.test(x)));
  assert.ok(p.some(x => /v20 page 1: grade "not graded" is not clean/.test(x)));
  assert.ok(p.some(x => /wtda changed since the job/.test(x)));
  assert.ok(p.some(x => /nobook is not in the manifest/.test(x)));
  assert.ok(V.verify(b, ctx({rules: r2, manifestRows: null})).some(x => /manifest is not readable/.test(x)));
});

test("decision A: a re-OCR grade is clean only with an intake proof of the grader's output", () => {
  const rule = {grades: ["ok", "re-OCR passed"], noSuspects: true, flaggedPagesFail: true, reocrNeedsGraderProof: true};
  const row = {id: "bk", interleave: "re-OCR passed (score 0.9)", suspect: ""};
  assert.match(V.isClean(rule, row, 3).why, /no intake proof with the grader's own output/);
  assert.equal(V.isClean(rule, row, 3, new Set(["bk"])).ok, true);
  assert.equal(V.isClean(rule, {...row, interleave: "ok"}, 3).ok, true);
});

test("every claim needs a label, verified claims a source, and report numbers a label", () => {
  const b = good();
  b.claims = [{text: "done", label: "probably"}, {text: "12 files", label: "verified"}];
  b.report = "It took 30 hours\nGate run 142 min [V] issue #2458\nAbout 5 books (inferred)\nB8190 on 2026-11-29 for PR #12, sha e1a61469";
  const p = V.verify(b, ctx());
  assert.ok(p.some(x => /claim 1 has no label/.test(x)));
  assert.ok(p.some(x => /claim 2 is marked verified but names no source/.test(x)));
  assert.ok(p.some(x => x === "report lines 1 hold a number with no label"), p.join("\n"));
});

test("a broken bundle file gets a failing verdict written beside it", () => {
  fs.writeFileSync(path.join(dir, "bad.json"), "{not json");
  const v = V.verifyFile(path.join(dir, "bad.json"), ctx());
  assert.equal(v.pass, false);
  assert.ok(fs.existsSync(path.join(dir, "bad.verdict.json")));
  fs.writeFileSync(path.join(dir, "job1.json"), JSON.stringify(good()));
  assert.equal(V.verifyFile(path.join(dir, "job1.json"), ctx()).pass, true);
});

test("the tier is worked out again: a different or uncovered tier fails", () => {
  assert.deepEqual(V.verify(good(), ctx({retier: () => ({tier: "GREEN", covered: true})})), []);
  assert.ok(V.verify(good(), ctx({retier: () => ({tier: "AMBER", covered: true})})).some(x => /tier script gives AMBER, the bundle says GREEN/.test(x)));
  const b = good(); b.tier = "RED";
  assert.ok(V.verify(b, ctx({retier: () => ({tier: "RED", covered: false, needs: "Ben's own words naming each RED rule"})})).some(x => /not covered by plan "p1": needs Ben's own words/.test(x)));
  assert.ok(V.verify(good(), ctx({retier: () => ({error: "no commit"})})).some(x => /could not be worked out again: no commit/.test(x)));
});

test("B8206: a re-check with record off leaves the job's own verdict as it was", () => {
  fs.writeFileSync(path.join(dir, "job9.json"), JSON.stringify(good()));
  assert.equal(V.verifyFile(path.join(dir, "job9.json"), ctx()).pass, true);
  const before = fs.readFileSync(path.join(dir, "job9.verdict.json"), "utf8");
  const b = good(); b.result = "fail"; fs.writeFileSync(path.join(dir, "job9.json"), JSON.stringify(b));
  assert.equal(V.verifyFile(path.join(dir, "job9.json"), ctx(), {record: false}).pass, false);
  assert.equal(fs.readFileSync(path.join(dir, "job9.verdict.json"), "utf8"), before);
});

test("the repo's own rules file and plan records load and are well formed", () => {
  const r = V.loadRules();
  assert.equal(r.schema, 1);
  assert.deepEqual(r.labels, ["verified", "inferred", "not-checked"]);
  assert.deepEqual(r.clean.rule, {grades: ["ok", "re-OCR passed"], noSuspects: true, flaggedPagesFail: true, reocrNeedsGraderProof: true}, "Ben's decision A: strict");
  for ( const c of Object.values(r.classes) ) for ( const k of c.checks ) assert.ok(k.name);
  const p = V.loadPlans().get("autonomy-framework");
  assert.match(p.approval.messageId, /^cmsg_/);
  assert.ok(p.approval.words.length > 10);
});
