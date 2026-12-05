// Freshness alarm and the status file's job runner line (4 Dec 2026 autonomy plan, step 7).
import "./win-paths.mjs";
import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import * as F from "../autonomy/freshness.mjs";
import * as S from "../autonomy/status.mjs";
import {Ledger} from "../autonomy/runner/ledger.mjs";
import {newKeyPair} from "../autonomy/runner/bundle.mjs";

const NOW = "2026-12-05T12:00:00.000Z";
const limits = {statusPushMaxMin: 30, pcReadingMaxMin: {default: 30, laptop: 600}, runnerIdleMaxHours: 6};
const pc = (min, extra = {}) => JSON.stringify({host: "x", time: new Date(Date.parse(NOW) - min * 60000).toISOString(), ...extra});
const md = line => `# WoDX status\n\n## Job runner\n${line}\n`;
const fresh = {status: {md: md("- Job runner: last finished 2026-12-05T11:00:00.000Z; runnable 2 (ledger 1, queue 1); ledger lines 9, signatures verified"), pushedAt: "2026-12-05T11:50:00Z"},
  pcFiles: {main: pc(5), newpc: pc(10), laptop: pc(500)}};

test("everything within its limit gives no problem", () => {
  assert.deepEqual(F.problems({...fresh, limits, now: NOW}), []);
});

test("a stale status push, a stale PC and an unreadable PC file are each a problem; a PC's own limit wins over the default", () => {
  const list = F.problems({status: {...fresh.status, pushedAt: "2026-12-05T11:00:00Z"}, pcFiles: {main: pc(45), newpc: "{nope", laptop: pc(500), secondary: JSON.stringify({host: "secondary"})}, limits, now: NOW});
  assert.equal(list.length, 4, list.join("\n"));
  assert.match(list[0], /status push is 60 min old, over its 30 min limit/);
  assert.match(list.join(), /main: its reading is 45 min old, over its 30 min limit/);
  assert.match(list.join(), /newpc: its status file does not parse/);
  assert.match(list.join(), /secondary: its status file has no usable time/);
  assert.doesNotMatch(list.join(), /laptop/, "laptop's own 600 min limit applies");
});

test("an idle job runner with runnable jobs is a problem; an idle one with nothing to run is not", () => {
  const at = (line) => F.problems({status: {md: md(line), pushedAt: "2026-12-05T11:50:00Z"}, pcFiles: {main: pc(1)}, limits, now: NOW});
  assert.match(at("- Job runner: last finished 2026-12-05T05:00:00.000Z; runnable 3 (ledger 0, queue 3); ledger lines 4, signatures verified").join(), /3 runnable job\(s\) and no job finished since 2026-12-05T05:00:00.000Z \(7 h\), over its 6 h limit/);
  assert.match(at("- Job runner: last finished none; runnable 1 (ledger 0, queue 1); ledger lines 0, signatures nothing to check").join(), /no job has ever finished/);
  assert.deepEqual(at("- Job runner: last finished 2026-12-04T00:00:00.000Z; runnable 0 (ledger 0, queue 0); ledger lines 4, signatures verified"), []);
  assert.match(at("- Job runner: last finished 2026-12-05T11:00:00.000Z; runnable 0 (ledger 0, queue 0); ledger lines 4, signatures FAILED").join(), /signatures, chain or anchor FAILED/);
  assert.match(F.problems({status: {md: "# WoDX status\n", pushedAt: "2026-12-05T11:50:00Z"}, pcFiles: {main: pc(1)}, limits, now: NOW}).join(), /no "- Job runner:" line/);
});

test("a source that cannot be read is a problem, never a pass", () => {
  const list = F.problems({status: {error: "HTTP 404"}, pcFiles: {error: "HTTP 502"}, limits, now: NOW});
  assert.deepEqual(list, ["The status push could not be read: HTTP 404.", "The PC status files could not be read: HTTP 502."]);
  assert.match(F.problems({...fresh, pcFiles: {}, limits, now: NOW}).join(), /No PC status files/);
});

test("the issue is opened, updated only when the list changes, and closed when everything is fresh", () => {
  assert.deepEqual(F.decideIssue(["a"], null), {act: "open"});
  assert.deepEqual(F.decideIssue(["a"], {number: 7, body: F.body(["a"])}), {act: "none", number: 7});
  assert.deepEqual(F.decideIssue(["a", "b"], {number: 7, body: F.body(["a"])}), {act: "update", number: 7});
  assert.deepEqual(F.decideIssue([], {number: 7, body: "x"}), {act: "close", number: 7});
  assert.deepEqual(F.decideIssue([], null), {act: "none"});
});

test("the limits come from registry/autonomy.yaml and a missing block stops the alarm with its reason", () => {
  const rules = JSON.parse(fs.readFileSync(fileURLToPath(new URL("../../registry/autonomy.yaml", import.meta.url)), "utf8"));
  const l = F.loadLimits(rules);
  assert.equal(l.statusPushMaxMin, 30); assert.equal(l.pcReadingMaxMin.default, 30); assert.equal(typeof l.runnerIdleMaxHours, "number");
  assert.throws(() => F.loadLimits({}), /no complete freshness block/);
});

test("readRemote reads both branches through the API and reports what it could not read", () => {
  const b64 = s => Buffer.from(s).toString("base64");
  const api = {
    "repos/r/commits?sha=autonomy-status&per_page=1": [{commit: {committer: {date: "2026-12-05T11:50:00Z"}}}],
    "repos/r/contents/status/STATUS.md?ref=autonomy-status": {content: b64("# s\n")},
    "repos/r/contents/registry/pc-status?ref=pc-status": [{type: "file", name: "main.json", path: "registry/pc-status/main.json"}, {type: "file", name: "all.json", path: "registry/pc-status/all.json"}, {type: "dir", name: "daily", path: "registry/pc-status/daily"}],
    "repos/r/contents/registry/pc-status/main.json?ref=pc-status": {content: b64(pc(1))},
  };
  const r = F.readRemote("r", args => { const v = api[args[1]]; if ( !v ) throw new Error(`HTTP 404 ${args[1]}`); return JSON.stringify(v); });
  assert.deepEqual(r.status, {md: "# s\n", pushedAt: "2026-12-05T11:50:00Z"});
  assert.deepEqual(Object.keys(r.pcFiles), ["main"], "all.json and folders are left out");
  const bad = F.readRemote("q", () => { throw new Error("HTTP 502\nmore"); });
  assert.deepEqual(bad, {status: {error: "HTTP 502"}, pcFiles: {error: "HTTP 502"}});
});

test("the status file's job runner line: what the freshness alarm parses is what status.mjs writes", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "wodx-fresh-")), keys = newKeyPair();
  const ledger = path.join(d, "job-ledger.jsonl"), queue = path.join(d, "queue"), pubFile = path.join(d, "runner.pub");
  fs.mkdirSync(queue); fs.writeFileSync(path.join(queue, "j3.json"), "{}"); fs.writeFileSync(pubFile, keys.pub);
  const L = new Ledger(ledger, keys);
  L.append("j1", "queued", {}, "2026-12-05T10:00:00.000Z"); L.append("j1", "refused", {reason: "x"}, "2026-12-05T10:00:01.000Z");
  L.append("j2", "queued", {}, "2026-12-05T10:01:00.000Z"); L.append("j2", "validated", {}, "2026-12-05T10:01:01.000Z");
  L.append("j2", "running", {}, "2026-12-05T10:01:02.000Z"); L.append("j2", "checked", {}, "2026-12-05T10:01:03.000Z");
  L.append("j2", "passed", {}, "2026-12-05T10:01:04.000Z"); L.append("j4", "queued", {}, "2026-12-05T10:02:00.000Z");
  const src = S.collect({paths: {...S.DEFAULTS, manifest: path.join(d, "none"), intake: path.join(d, "none"), overlap: path.join(d, "none"), proofDirs: [d],
    readLog: null, spotDir: null, ledger, runnerQueue: queue, runnerPub: pubFile}, offline: true, now: NOW});
  assert.equal(src.runner.ok, true, src.runner.why);
  const {moves, ...runner} = src.runner.value;
  assert.deepEqual(moves, {moved: 0, last: null, waiting: null, waitingIds: []});
  assert.deepEqual(runner, {lastFinished: "2026-12-05T10:01:04.000Z", runnable: 2, ledgerUnfinished: 1, queued: 1, lines: 8, signatures: "verified"});
  const out = S.render(S.build(src, NOW));
  assert.match(out, /## Job runner\n- Job runner: last finished 2026-12-05T10:01:04.000Z; runnable 2 \(ledger 1, queue 1\); ledger lines 8, signatures verified/);
  assert.deepEqual(F.parseRunnerLine(out), {lastFinished: "2026-12-05T10:01:04.000Z", runnable: 2, signatures: "verified"});
  // lines cut off the end: the anchor says so, and the line says FAILED
  fs.writeFileSync(ledger, fs.readFileSync(ledger, "utf8").split("\n").slice(0, 5).join("\n") + "\n");
  assert.equal(S.collect({paths: {ledger, runnerQueue: queue, runnerPub: pubFile, proofDirs: [d], manifest: "x", intake: "x", overlap: "x"}, offline: true, now: NOW}).runner.value.signatures, "FAILED");
  // no public key: not checked, and the line says so
  assert.equal(S.summariseRunner(["{}"], [], null, null).signatures, "not checked: no public key");
});
