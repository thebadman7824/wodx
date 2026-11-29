/* Status file (B8190): fixed sources in, the same file out; a source that cannot be read says so. Made-up inputs only. */
import "./win-paths.mjs";
import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as S from "../autonomy/status.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wodx-status-"));
const P = f => path.join(dir, f);
fs.writeFileSync(P("MANIFEST.tsv"), "id\tsource\tinterleave\tsuspect\n" +
  "a\tmain\tnot graded\t\nb\tsec\tok (pages 2)\t\nc\tsec\tok\tsame text under several titles\n" +
  "d\tsec-reocr\tre-OCR passed (score 0.9)\t\ne\tsec\tinterleaved (pages 3)\t\nf\tsec\tpartly interleaved\t\ng\tshared\ttoo little text to judge\t\n");
fs.writeFileSync(P("INTAKE-LOG.tsv"), "ï»¿time\tbook_id\taction\tpath\told_sha256\tnew_sha256\tpass\n" +
  "2026-11-29T15:32:47Z\tx\trefused (pass row below the bar)\t\t\t\t\n2026-11-29T15:34:14Z\ty\treplaced\tsec/y.txt\ta\tb\t\n" +
  "2026-11-29T15:34:15Z\tz\tadded (dry)\tsec/z.txt\t\tb\t\n");
fs.writeFileSync(P("SUMMARY.tsv"), "2026-11-28T02:41:00Z\tmain abc1234\texit 0\tfailing runs 0\tminutes 1.1\n2026-11-29T15:36:07Z\tmain 95a4121\texit 1\tfailing runs 108\tminutes 1.3\n");
const paths = {manifest: P("MANIFEST.tsv"), intake: P("INTAKE-LOG.tsv"), overlap: P("SUMMARY.tsv"), proofDirs: [P("proofs")], repo: "x/y"};
const NOW = "2026-11-29T16:40:00.000Z";
const all = JSON.stringify({main: {host: "main", time: "2026-11-29T16:38:00Z", runnerUp: true, lanes: [{id: 2, up: true}, {id: 6, up: false}], laneBusy: {2: true, 6: false}, gpu: {loadPct: 3}},
  laptop: {host: "laptop", time: "2026-11-28T22:02:00Z", runnerUp: true, lanes: [{id: 7, up: true}]}});
const prs = JSON.stringify([{number: 9, isDraft: false, labels: [{name: "merge-train"}], updatedAt: "x", statusCheckRollup: [
  {name: "checks", conclusion: "SUCCESS"}, {context: "wodx/gates", state: "PENDING"}]}, {number: 3, isDraft: true, labels: [], statusCheckRollup: []}]);
const ghRun = args => {
  if ( args[0] === "pr" ) return prs;
  const label = args[args.indexOf("--label") + 1];
  if ( label === "nightly-gates" ) return JSON.stringify([{number: 5, title: "Nightly full gates: FAILED", createdAt: "2026-11-25T08:00:00Z"}, {number: 4, title: "Nightly full gates: passed", createdAt: "2026-11-24T08:00:00Z"}]);
  return JSON.stringify(label === "pc-alert" ? [{number: 12, createdAt: "a"}, {number: 2, createdAt: "b"}] : [{number: 1, createdAt: "2026-11-28T05:00:04Z"}]);
};

test("manifest grades sort into fixed groups and no row is called clean", () => {
  const m = S.summariseManifest(S.parseTsv(fs.readFileSync(paths.manifest, "utf8")));
  assert.deepEqual(m.groups, {notGraded: 1, ok: 2, reocrPassed: 1, partlyInterleaved: 1, interleaved: 1, tooLittleText: 1, other: 0});
  assert.equal(m.suspects, 1);
  assert.equal(m.okOrReocrNotSuspect, 2);
  assert.ok(!("clean" in m));
});

test("a doubled byte-order mark on the first header is removed", () => {
  const rows = S.parseTsv(fs.readFileSync(paths.intake, "utf8"));
  assert.equal(rows[0].time, "2026-11-29T15:32:47Z");
  assert.deepEqual(S.summariseIntake(rows), {taken: 1, refused: 1, notSwapped: 0, other: 1, last: "2026-11-29T15:34:15Z", lastRefused: "2026-11-29T15:32:47Z"});
});

test("the overlap summary reports its last run", () => {
  const o = S.summariseOverlap(fs.readFileSync(paths.overlap, "utf8"));
  assert.deepEqual(o, {runs: 2, last: {time: "2026-11-29T15:36:07Z", main: "95a4121", exit: 1, failingRuns: 108, minutes: 1.3}});
});

test("every source is read, PRs carry their three results, PCs their reading age", () => {
  const src = S.collect({paths, now: NOW, ghRun, gitShow: () => all});
  assert.ok(Object.values(src).every(x => x.ok), JSON.stringify(src));
  assert.deepEqual(src.prs.value.map(p => [p.number, p.checks, p["wodx/gates"], p["wodx/merge-rules"]]), [[3, "none", "none", "none"], [9, "success", "pending", "none"]]);
  assert.deepEqual(src.pcStatus.value.map(p => [p.host, p.ageMinutes, p.lanesUp, p.lanesBusy]), [["laptop", 1118, 1, 0], ["main", 2, 1, 1]]);
  assert.deepEqual(src.alerts.value.numbers, [2, 12]);
  assert.equal(src.nightly.value.number, 5);
  assert.equal(src.nightly.value.result, "failed");
});

test("same inputs give the same content hash at any time; a changed input changes it", () => {
  const a = S.build(S.collect({paths, now: NOW, ghRun, gitShow: () => all}), NOW);
  const later = "2026-11-29T18:00:00.000Z";
  const b = S.build(S.collect({paths, now: later, ghRun, gitShow: () => all}), later);
  assert.equal(a.contentHash, b.contentHash);
  fs.appendFileSync(paths.overlap, "2026-11-30T02:41:00Z\tmain def5678\texit 0\tfailing runs 0\tminutes 1.2\n");
  const c = S.build(S.collect({paths, now: later, ghRun, gitShow: () => all}), later);
  assert.notEqual(a.contentHash, c.contentHash);
});

test("an unreadable source is reported, never filled in", () => {
  const src = S.collect({paths: {...paths, manifest: P("missing.tsv")}, offline: true, now: NOW});
  assert.equal(src.manifest.ok, false);
  assert.match(src.manifest.why, /ENOENT|no such file/i);
  assert.equal(src.prs.ok, false);
  const doc = S.build(src, NOW), md = S.render(doc), pub = S.render(doc, {pub: true});
  assert.match(md, /not readable: .*(ENOENT|no such file)/i);
  assert.ok(!pub.includes(dir), "the public copy names no local path");
  assert.match(pub, /manifest: not readable/);
});

test("proof bundles are counted by their verdicts", () => {
  const d = P("proofs/2026-11");
  fs.mkdirSync(d, {recursive: true});
  fs.writeFileSync(path.join(d, "j1.json"), "{}"); fs.writeFileSync(path.join(d, "j1.verdict.json"), JSON.stringify({pass: true}));
  fs.writeFileSync(path.join(d, "j2.json"), "{}"); fs.writeFileSync(path.join(d, "j2.verdict.json"), JSON.stringify({pass: false}));
  fs.writeFileSync(path.join(d, "j3.json"), "{}");
  const p = S.summariseProofs([P("proofs"), P("nowhere")]);
  assert.deepEqual([p.bundles, p.pass, p.fail, p.unverified], [3, 1, 1, 1]);
  assert.deepEqual(p.dirs.map(x => x.present), [true, false]);
});
