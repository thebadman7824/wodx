/* 4 Dec 2026 autonomy plan, steps 0 and 3: each PC's own status file, overdue scheduled checks as failures, the
 * service watchdog, and the verifier gaps (empty outputs, class checks, plan scope, a pull request's own files).
 * Made-up inputs only; nothing here reads or changes the real PC. */
import "./win-paths.mjs";
import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import * as S from "../autonomy/status.mjs";
import * as D from "../autonomy/digest.mjs";
import * as V from "../autonomy/proof.mjs";
import * as A from "../autonomy/auto-merge.mjs";

const NOW = "2026-12-04T16:00:00.000Z";
const ago = m => new Date(Date.parse(NOW) - m * 60000).toISOString();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wodx-watch-"));

// ---- step 0b: each PC's own file
const pcFiles = {
  main: JSON.stringify({host: "main", time: ago(7000), runnerUp: true, lanes: [{id: 2, up: true}]}),
  secondary: JSON.stringify({host: "secondary", time: ago(4), runnerUp: true, lanes: [{id: 8, up: true}]}),
  newpc: JSON.stringify({host: "newpc", time: ago(31), runnerUp: true, lanes: []}),
  laptop: "{not json",
};

test("each PC is read from its own file; one stale PC does not make the others stale", () => {
  const pcs = S.summarisePcFiles(pcFiles, NOW);
  assert.deepEqual(pcs.map(p => [p.host, p.noReading]), [["laptop", true], ["main", true], ["newpc", true], ["secondary", false]]);
  assert.equal(pcs.find(p => p.host === "secondary").ageMinutes, 4);
  assert.equal(pcs.find(p => p.host === "laptop").why, "not readable as JSON");
});

test("a reading of exactly 30 minutes still counts; 31 is no reading", () => {
  const pcs = S.summarisePcs([{host: "a", time: ago(30)}, {host: "b", time: ago(31)}, {host: "c"}], NOW);
  assert.deepEqual(pcs.map(p => p.noReading), [false, true, true]);
  // an unreadable time or one far in the future never counts as a live PC (review of 4 Dec)
  const odd = S.summarisePcs([{host: "d", time: "garbage", runnerUp: true}, {host: "e", time: "2099-01-01T00:00:00Z"}, {host: "f", time: new Date(Date.parse(NOW) + 3 * 60000).toISOString()}], NOW);
  assert.deepEqual(odd.map(p => [p.host, p.noReading, p.ageMinutes]), [["d", true, null], ["e", true, null], ["f", false, -3]]);
  assert.match(S.render(S.build({pcStatus: {ok: true, value: odd}}, NOW)), /- d: no reading \(no usable time in its file\)/);
});

test("collect reads the PC files, not all.json, and the status file says no reading", () => {
  const src = S.collect({paths: {manifest: path.join(dir, "none"), intake: path.join(dir, "none"), overlap: path.join(dir, "none"), proofDirs: [], repo: "x/y"},
    now: NOW, ghRun: () => "[]", pcFiles: () => pcFiles});
  assert.ok(src.pcStatus.ok, JSON.stringify(src.pcStatus));
  assert.equal(src.pcStatus.value.length, 4);
  const md = S.render(S.build(src, NOW));
  assert.match(md, /- secondary: reading 4 min old/);
  assert.match(md, /- main: no reading \(the newest is 7000 min old, over 30\)/);
  assert.match(md, /- laptop: no reading \(not readable as JSON\)/);
  const none = S.collect({paths: {manifest: "x", intake: "x", overlap: "x", proofDirs: [], repo: "x/y"}, now: NOW, ghRun: () => "[]", pcFiles: () => ({})});
  assert.equal(none.pcStatus.ok, false);
});

// ---- step 0c: overdue scheduled checks
const freshRuns = {status: ago(14), digest: ago(60 * 20), nightly: ago(60 * 30), overlap: ago(60 * 13), spot: ago(60 * 24 * 6)};

test("a check inside twice its interval is not a failure; past it, or with no report, it is", () => {
  assert.deepEqual(S.overdue(freshRuns, NOW), []);
  const late = S.overdue({...freshRuns, status: ago(31), nightly: ago(60 * 24 * 9), spot: null, digest: undefined}, NOW);
  assert.deepEqual(late.map(o => o.key).sort(), ["digest", "nightly", "spot", "status"]);
  assert.match(late.find(o => o.key === "status").why, /31 min ago; due every 15 min/);
  assert.match(late.find(o => o.key === "nightly").why, /9 days ago; due every 24 h/);
  assert.match(late.find(o => o.key === "spot").why, /no report found/);
  assert.match(late.find(o => o.key === "digest").why, /could not be read/);
  // exactly twice the interval is still on time
  assert.deepEqual(S.overdue({...freshRuns, status: ago(30)}, NOW), []);
});

test("the nightly and overlap times come from their sources; an unreadable source is not read as fine", () => {
  const src = {nightly: {ok: true, value: {created: ago(100)}}, overlap: {ok: false, why: "x"}};
  const r = S.lastRuns(src, {status: ago(1)});
  assert.equal(r.nightly, ago(100)); assert.equal(r.overlap, undefined); assert.equal(r.status, ago(1));
  assert.equal(S.lastRuns({nightly: {ok: true, value: null}}).nightly, null);
});

test("overdue checks are failure lines at the top of STATUS.md, and stay out of the content hash", () => {
  const src = {manifest: {ok: false, why: "x"}, nightly: {ok: true, sha256: "a", value: {created: ago(60 * 24 * 9), number: 5, result: "failed", ageHours: 216}}};
  const doc = S.build(src, NOW, {local: {status: ago(14), digest: ago(60), spot: ago(60)}});
  const md = S.render(doc), fail = md.indexOf("## Failures"), book = md.indexOf("## Book text");
  assert.ok(fail > 0 && fail < book, md);
  assert.match(md, /- FAILED: nightly full gates has not reported within twice its interval/);
  assert.match(md, /- FAILED: book overlap has not reported/);
  assert.equal(S.build(src, NOW).contentHash, S.build(src, "2027-01-01T00:00:00Z").contentHash);
});

test("the local run times come from the previous status file, the digest and the newest spot audit", () => {
  const out = path.join(dir, "status"); fs.mkdirSync(out, {recursive: true});
  assert.deepEqual(S.readLocalRuns({out}), {status: null, digest: null, spot: null});
  fs.writeFileSync(path.join(out, "STATUS.json"), JSON.stringify({generated: ago(15)}));
  fs.writeFileSync(path.join(out, "DIGEST.md"), `# Daily digest\n\nBuilt ${ago(600)} by tools/autonomy/digest.mjs from the status file\n`);
  fs.writeFileSync(path.join(out, "spot-audit-2026-11-23.json"), JSON.stringify({at: "2026-11-23T03:00:00Z"}));
  fs.writeFileSync(path.join(out, "spot-audit-2026-11-30.json"), JSON.stringify({at: "2026-11-30T03:03:21.172Z"}));
  assert.deepEqual(S.readLocalRuns({out}), {status: ago(15), digest: ago(600), spot: "2026-11-30T03:03:21.172Z"});
  assert.equal(S.overdue({...freshRuns, ...S.readLocalRuns({out})}, NOW).map(o => o.key).join(), "");
});

test("the digest puts overdue checks first as FAILED lines and no longer lists them as health", () => {
  const status = {generated: ago(10), contentHash: "c".repeat(64), runs: {...freshRuns, nightly: ago(60 * 24 * 9)},
    sources: {nightly: {ok: true, value: {created: ago(60 * 24 * 9), result: "failed", ageHours: 216}},
      pcStatus: {ok: true, value: [{host: "main", ageMinutes: 7000, noReading: true, runnerUp: true}, {host: "secondary", ageMinutes: 4, noReading: false, runnerUp: true}]}}};
  const md = D.render({status, list: [], plans: new Map(), now: NOW, hours: 24, prevDigest: ago(60 * 24)});
  assert.ok(md.indexOf("## Failures") < md.indexOf("## Jobs in the last"), md);
  assert.match(md, /- FAILED: nightly full gates has not reported within twice its interval/);
  assert.doesNotMatch(md, /- Nightly full gates: last report/);
  assert.match(md, /- main: no reading \(the newest is 7000 min old\)\./);
  assert.doesNotMatch(md, /secondary/);
  // the digest itself: no earlier digest is a failure only after the first one exists; a missing status file is one
  assert.match(D.render({status: null, list: [], plans: new Map(), now: NOW, hours: 24, prevDigest: ago(60)}), /- FAILED: status file has not reported/);
  const ok = D.render({status: {...status, runs: freshRuns}, list: [], plans: new Map(), now: NOW, hours: 24, prevDigest: ago(60 * 24)});
  assert.match(ok, /- None: every scheduled check reported within twice its interval, the read log is intact and no canary passed\./);
});

// ---- step 0a: the service watchdog
const ps = process.platform === "win32" ? spawnSync("powershell.exe", ["-NoProfile", "-Command", "1"], {encoding: "utf8"}) : null;
const WATCH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../pcq/service-watchdog.ps1");
const runWatch = (procs, extra = {}) => {
  const base = fs.mkdtempSync(path.join(dir, "pcq-"));
  for ( const f of extra.off ?? [] ) fs.writeFileSync(path.join(base, f), "");
  const runDir = path.join(base, "gh", "main-1"); fs.mkdirSync(runDir, {recursive: true}); fs.writeFileSync(path.join(runDir, "run.cmd"), "@echo off" + String.fromCharCode(10));
  const pj = path.join(base, "procs.json"); fs.writeFileSync(pj, JSON.stringify(typeof procs === "function" ? procs(runDir) : procs));
  const startup = path.join(base, "WoDX-gh-runner.cmd"), CRLF = String.fromCharCode(13, 10);
  fs.writeFileSync(startup, ["@echo off", "rem test", `start "WoDX gh runner main-1" /belownormal /min "${path.join(runDir, "run.cmd")}"`, ""].join(CRLF));
  const starter = path.join(base, "start-status-push-main.ps1"); fs.writeFileSync(starter, "# test");
  const r = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", WATCH, "-ProcessJson", pj, "-StartupFile", startup, "-Base", base, "-StatusStarter", starter], {encoding: "utf8"});
  return {out: r.stdout + r.stderr, code: r.status, runDir, starter};
};
const skip = !ps || ps.status !== 0 ? "needs Windows PowerShell" : false;

test("watchdog: with both running it starts nothing", {skip}, () => {
  const r = runWatch(runDir => [{Name: "node.exe", CommandLine: "node D:/WoDX/pcq/gpu-tools/status-push.mjs"},
    {Name: "Runner.Listener.exe", CommandLine: "x", ExecutablePath: path.join(runDir, "bin", "Runner.Listener.exe")}]);
  assert.equal(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /would start|no node process|no Runner/);
});

test("watchdog: a dead status push and a dead runner are each started the way they normally start", {skip}, () => {
  const r = runWatch([{Name: "node.exe", CommandLine: "node runner.mjs"}, {Name: "Runner.Listener.exe", ExecutablePath: "C:\\elsewhere\\bin\\Runner.Listener.exe"}]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /status push: no node process runs status-push\.mjs/);
  assert.ok(r.out.includes(`would start: powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "${r.starter}"`), r.out);
  assert.ok(r.out.includes(`would start: cmd.exe /c start "WoDX gh runner main-1" /belownormal /min "${path.join(r.runDir, "run.cmd")}"`), r.out);
});

test("watchdog: a listener whose path cannot be read is never doubled", {skip}, () => {
  const r = runWatch([{Name: "node.exe", CommandLine: "node status-push.mjs"}, {Name: "Runner.Listener.exe", CommandLine: null, ExecutablePath: null}]);
  assert.equal(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /would start/);
  assert.match(r.out, /unreadable path runs; counted as this runner/);
});

test("watchdog: the off switches are obeyed", {skip}, () => {
  assert.match(runWatch([], {off: ["service-watchdog-off"]}).out, /service-watchdog-off found; nothing checked/);
  const r = runWatch([], {off: ["status-push-off", "gh-runner-off"]});
  assert.doesNotMatch(r.out, /would start/);
  assert.match(r.out, /status-push-off found/); assert.match(r.out, /gh-runner-off found/);
});

// ---- step 3: verifier gaps
const vdir = fs.mkdtempSync(path.join(dir, "proof-"));
const W = (f, t) => { fs.mkdirSync(path.dirname(path.join(vdir, f)), {recursive: true}); fs.writeFileSync(path.join(vdir, f), t); return V.hashFile(path.join(vdir, f)); };
const outSha = W("out.txt", "output"), logSha = W("logs/tests.log", "# pass 1\n");
const rules = {labels: ["verified", "inferred", "not-checked"], clean: {rule: null}, classes: {
  "repo-change": {checks: [{name: "tests", rerun: false}, {name: "merge-rules", rerun: false}]},
  "by-name": {checks: ["tests"]}, "no-checks": {checks: []}}};
const approval = {by: "Ben", messageId: "cmsg_x", at: "2026-12-04T15:58:00Z", words: "Begin plan"};
const plans = new Map([["scoped", {id: "scoped", approval, scope: {paths: ["tools/**"]}}], ["open", {id: "open", approval}], ["blank", {id: "blank", approval, scope: {paths: [" "]}}]]);
const ctx = {rules, plans, manifestRows: [], root: vdir, rerun: () => 0};
const chk = name => ({name, command: "x", exit: 0, log: "logs/tests.log", logSha256: logSha});
const bundle = (o = {}) => ({schema: 1, id: "j", class: "repo-change", tier: "AMBER", plan: "scoped", pc: "main",
  started: "2026-12-04T16:00:00Z", ended: "2026-12-04T16:30:00Z", result: "pass", inputs: [],
  outputs: [{path: "out.txt", sha256: outSha}], checks: [chk("tests"), chk("merge-rules")], pagesOpened: [], claims: [], report: "", ...o});

test("a bundle with every class check, outputs and a scoped plan passes", () => assert.deepEqual(V.verify(bundle(), ctx), []));

test("a bundle with empty outputs is refused", () => {
  assert.ok(V.verify(bundle({outputs: []}), ctx).includes("outputs is empty: a bundle must list the files its job wrote"));
});

test("every check the class lists must be in the bundle; a class listing none is refused", () => {
  assert.ok(V.verify(bundle({checks: [chk("tests")]}), ctx).includes("required check merge-rules is not in the bundle"));
  assert.ok(V.verify(bundle({checks: [chk("merge-rules"), chk("other")]}), ctx).includes("required check tests is not in the bundle"));
  assert.deepEqual(V.verify(bundle({class: "by-name", checks: [chk("tests")]}), ctx), []);
  assert.ok(V.verify(bundle({class: "by-name", checks: []}), ctx).includes("required check tests is not in the bundle"));
  assert.ok(V.verify(bundle({class: "no-checks", checks: []}), ctx).includes(`job class "no-checks" lists no checks in registry/autonomy.yaml`));
});

test("a plan with no scope.paths is refused for bundles ending from the rule's start; older ones keep their rule", () => {
  const why = `plan "open" has no scope.paths, so the job cannot be held to the plan's scope`;
  assert.ok(V.verify(bundle({plan: "open"}), ctx).includes(why));
  assert.ok(V.verify(bundle({plan: "blank"}), ctx).some(x => /plan "blank" has no scope\.paths/.test(x)));
  assert.deepEqual(V.verify(bundle({plan: "open", started: "2026-11-29T16:00:00Z", ended: "2026-11-30T16:00:00Z"}), ctx), []);
  assert.ok(V.verify(bundle({plan: "open", started: "2026-12-03T23:00:00Z", ended: V.SCOPE_RULE_FROM}), ctx).includes(why));
});

test("auto-merge: a bundle's outputs must be the pull request's own changed files", () => {
  const changed = ["tools/autonomy/proof.mjs", "tools/harness/x.test.mjs", "docs/reviews/claude-x.jsonl", "changes/wodx-x/a.md",
    "modules/wodx-x/CHANGELOG.md", "proofs/2026-12/x.json", "proofs/2026-12/logs/x/tests.log"];
  const out = (...p) => p.map(path => ({path, sha256: "a".repeat(64)}));
  assert.deepEqual(A.outputsMatchPr([{file: "proofs/2026-12/x.json", outputs: out("tools/autonomy/proof.mjs", "tools/harness/x.test.mjs")}], changed), []);
  // two bundles may share the work between them
  assert.deepEqual(A.outputsMatchPr([{file: "a", outputs: out("tools/autonomy/proof.mjs")}, {file: "b", outputs: out("tools\\harness\\x.test.mjs", "D:/WoDX/status/x.log")}], changed), []);
  // a passing bundle about other work
  assert.match(A.outputsMatchPr([{file: "old.json", outputs: out("modules/wodx-y/a.js")}], changed).join(), /old\.json lists none of this pull request's changed files/);
  assert.match(A.outputsMatchPr([{file: "pc.json", outputs: out("D:/WoDX/audit/x.tsv")}], changed).join(), /pc\.json lists none/);
  assert.match(A.outputsMatchPr([{file: "e.json", outputs: []}], changed).join(), /e\.json lists none/);
  // one that mixes in files the pull request does not change
  assert.match(A.outputsMatchPr([{file: "m.json", outputs: out("tools/autonomy/proof.mjs", "tools/harness/x.test.mjs", "tools/other.mjs")}], changed).join(), /m\.json lists outputs this pull request does not change: tools\/other\.mjs/);
  // "./" in front of a path is the same file
  assert.deepEqual(A.outputsMatchPr([{file: "a", outputs: out("./tools/autonomy/proof.mjs", "tools/harness/x.test.mjs")}], changed), []);
  // a changed file no bundle lists
  assert.match(A.outputsMatchPr([{file: "p.json", outputs: out("tools/autonomy/proof.mjs")}], changed).join(), /changed files no proof bundle lists as an output: tools\/harness\/x\.test\.mjs$/);
});
