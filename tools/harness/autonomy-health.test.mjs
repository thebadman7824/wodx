// PC health readings and their limits (4 Dec 2026 autonomy plan, step 6).
import "./win-paths.mjs";
import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import * as H from "../autonomy/health.mjs";

const NOW = "2026-12-05T12:00:00.000Z";
const rules = JSON.parse(fs.readFileSync(fileURLToPath(new URL("../../registry/autonomy.yaml", import.meta.url)), "utf8"));
const L = H.loadHealthLimits(rules);
const ago = min => new Date(Date.parse(NOW) - min * 60000).toISOString();
const task = (name, o = {}) => ({name, state: "Ready", lastResult: 0, lastRun: ago(1), nextRun: ago(-5), ...o});
/** A reading inside every limit. */
const good = (pc = "main", o = {}) => ({schema: 1, pc, at: ago(2), drives: [{drive: "C:", freeGb: 100}, {drive: "D:", freeGb: 900}], ram: {usedPct: 50, freeGb: 30}, cpuPct: 5,
  gpu: {memUsedMb: 2000, memTotalMb: 12288, tempC: 60}, tasks: [task("WoDX job runner"), task("WoDX auto grading")], ocr: null,
  links: {new: {wire: true, tailscale: true}}, offSwitches: [], queue: 0, ...o});

test("the limits come from registry/autonomy.yaml, and a missing limit stops with its name", () => {
  assert.equal(L.readingMaxMin, 10); assert.equal(L.minDriveFreeGb.default, 20); assert.equal(L.minDriveFreeGb["D:"], 50);
  assert.throws(() => H.loadHealthLimits({health: {...L, maxGpuTempC: undefined}}), /no maxGpuTempC/);
  assert.throws(() => H.loadHealthLimits({}), /no readingMaxMin/);
});

test("a reading inside every limit passes the gate with no alarm", () => {
  assert.deepEqual(H.evaluate(good(), L, NOW), {stale: false, blocks: [], alarms: []});
  assert.equal(H.gate(good(), L, NOW).ok, true);
});

test("each blocking limit: stale or missing reading, drive space, RAM, GPU memory, GPU heat, and a figure not read", () => {
  const blocks = o => H.evaluate(good("main", o), L, NOW).blocks.join("; ");
  assert.match(blocks({at: ago(11)}), /reading is 11 min old, over 10/);
  assert.match(blocks({at: "soon"}), /no usable time/);
  assert.match(blocks({at: ago(-30)}), /no usable time/, "a reading from the future is not fresh");
  assert.deepEqual(H.evaluate(null, L, NOW).blocks, ["no reading"]);
  assert.match(blocks({drives: [{drive: "C:", freeGb: 19}]}), /C: has 19 GB free, under 20/);
  assert.match(blocks({drives: [{drive: "D:", freeGb: 49}]}), /D: has 49 GB free, under 50/);
  assert.match(blocks({drives: [{drive: "D:", freeGb: null}]}), /D: free space not read/);
  assert.match(blocks({drives: []}), /free disk not read/);
  assert.match(blocks({ram: {usedPct: 91}}), /RAM 91% in use, over 90%/);
  assert.match(blocks({ram: {}}), /RAM in use not read/);
  assert.match(blocks({gpu: {memUsedMb: 12000, memTotalMb: 12288, tempC: 60}}), /GPU memory 98% in use, over 95%/);
  assert.match(blocks({gpu: {memUsedMb: 1, memTotalMb: 12288, tempC: 86}}), /GPU at 86 C, over 85 C/);
  assert.match(blocks({gpu: {}}), /GPU memory not read.*GPU temperature not read/);
  assert.equal(blocks({gpu: null}), "", "a PC with no GPU has nothing to read");
  // a PC's own drive minimum wins over the default
  assert.equal(H.evaluate(good("new", {drives: [{drive: "D:", freeGb: 30}]}), {...L, minDriveFreeGb: {...L.minDriveFreeGb, new: {"D:": 25}}}, NOW).blocks.length, 0);
});

test("each alarm: failed task, missed run, off switch over a day, OCR output, links, and the runner's task; none blocks", () => {
  const e = o => H.evaluate(good("main", o), L, NOW);
  const failed = e({tasks: [task("WoDX job runner"), task("WoDX stuck rows", {lastResult: 1}), task("WoDX status file", {lastResult: 2147946720}), task("WoDX x", {lastResult: 267009})]});
  assert.deepEqual(failed.blocks, []);
  assert.deepEqual(failed.alarms, ['task "WoDX stuck rows" last result 1 (0x1)', 'task "WoDX status file" last result 2147946720 (0x800710e0)']);
  assert.match(e({tasks: [task("WoDX job runner"), task("WoDX nightly", {nextRun: ago(20)})]}).alarms.join(), /missed its run due/);
  assert.deepEqual(e({tasks: [task("WoDX job runner"), task("WoDX nightly", {nextRun: ago(14)})]}).alarms, [], "within the grace");
  assert.deepEqual(e({tasks: [task("WoDX job runner"), task("WoDX off", {state: "Disabled", lastResult: 5, nextRun: ago(500)})]}).alarms, [], "a disabled task is not watched");
  assert.match(e({tasks: [task("WoDX auto grading")]}).alarms.join(), /"WoDX job runner" is not installed/);
  assert.match(e({tasks: [task("WoDX job runner", {lastRun: ago(11)})]}).alarms.join(), /job runner last ran .* over 10 min ago/);
  assert.match(e({tasks: null}).alarms.join(), /scheduled tasks not read/);
  assert.deepEqual(e({offSwitches: [{name: "runner-hold", ageHours: 23}]}).alarms, []);
  assert.match(e({offSwitches: [{name: "nightly-off", ageHours: 400}]}).alarms.join(), /off switch nightly-off has been on for 400 h, over 24 h/);
  assert.match(e({links: {new: {wire: false, tailscale: true}, secondary: {wire: true, tailscale: false}}}).alarms.join(), /wired link to new down.*Tailscale to secondary down/);
  const ocrL = {...L, ocrOutputMaxMin: {secondary: 240}};
  assert.match(H.evaluate(good("secondary", {ocr: {newestAgeMin: 300}}), ocrL, NOW).alarms.join(), /newest OCR output is 300 min old, over 240/);
  assert.match(H.evaluate(good("secondary", {ocr: null}), ocrL, NOW).alarms.join(), /OCR output age not read/);
  assert.deepEqual(H.evaluate(good("main", {ocr: null}), ocrL, NOW).alarms, [], "no OCR limit for Main");
});

test("the healthiest allowed PC: only allowed PCs that pass their gate; shortest queue, most free GPU memory, then the fixed order", () => {
  const rs = {main: good("main", {ram: {usedPct: 99}}), new: good("new", {queue: 2}), secondary: good("secondary", {queue: 2, gpu: {memUsedMb: 100, memTotalMb: 12288, tempC: 50}})};
  assert.deepEqual(H.healthiestAllowed(rs, ["main", "new", "secondary"], L, NOW).pc, "secondary");
  assert.equal(H.healthiestAllowed({...rs, secondary: good("secondary", {queue: 2})}, ["new", "secondary"], L, NOW).pc, "new");
  assert.equal(H.healthiestAllowed(rs, ["new"], L, NOW).pc, "new");
  const none = H.healthiestAllowed({main: null, new: good("new", {at: ago(60)})}, ["main", "new"], L, NOW);
  assert.equal(none.pc, null); assert.match(none.why, /main: no reading; new: the reading is 60 min old/);
});

test("where a class may run: its pcs list, else Main only; book text only on Main", () => {
  assert.deepEqual(H.allowedPcs({}), ["main"]);
  assert.deepEqual(H.allowedPcs({pcs: ["new", "secondary", "laptop"]}), ["new", "secondary"]);
  assert.deepEqual(H.allowedPcs({pcs: ["new"], actions: ["book-text"]}), ["main"]);
});

test("readings are read per PC from the health folder; an unreadable file is no reading", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "wodx-health-"));
  fs.writeFileSync(path.join(d, "main.json"), JSON.stringify(good())); fs.writeFileSync(path.join(d, "new.json"), "{nope");
  const r = H.readReadings(d);
  assert.equal(r.main.pc, "main"); assert.equal(r.new, null); assert.equal(r.secondary, null);
});

test("the link checks read their peers from the heartbeat script, and off-switch paths expand %VAR%", () => {
  const ps1 = `$pcs=@(@{n='PC-A';wire='10.0.0.1';ts='pc-a'},@{n='PC-B';wire='10.0.0.2';ts='pc-b'})`;
  assert.deepEqual(H.peersFrom(ps1), [{name: "PC-A", wire: "10.0.0.1", ts: "pc-a"}, {name: "PC-B", wire: "10.0.0.2", ts: "pc-b"}]);
  assert.equal(H.expandVars("%LOCALAPPDATA%/x/%NOPE%", {LOCALAPPDATA: "C:/L"}), "C:/L/x/%NOPE%");
});

test("the status file shows each PC's health, the jobs moved and the jobs waiting", async () => {
  const S = await import("../autonomy/status.mjs");
  const {Ledger} = await import("../autonomy/runner/ledger.mjs");
  const {newKeyPair} = await import("../autonomy/runner/bundle.mjs");
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "wodx-health-st-")), keys = newKeyPair();
  fs.mkdirSync(path.join(d, "health"));
  fs.writeFileSync(path.join(d, "health", "main.json"), JSON.stringify(good("main", {ram: {usedPct: 95}, tasks: [task("WoDX job runner"), task("WoDX stuck rows", {lastResult: 1})]})));
  fs.writeFileSync(path.join(d, "health", "new.json"), JSON.stringify(good("new")));
  const ledger = path.join(d, "ledger.jsonl"), L2 = new Ledger(ledger, keys);
  L2.append("mv-1", "queued", {}, ago(5)); L2.append("mv-1", "moved", {from: "main", to: "new", why: "x"}, ago(4));
  fs.writeFileSync(path.join(d, "waiting.json"), JSON.stringify({at: ago(1), waiting: [{file: "bk-1.json", id: "bk-1", why: "y"}]}));
  const src = S.collect({paths: {proofDirs: [d], manifest: "x", intake: "x", overlap: "x", healthDir: path.join(d, "health"), rulesFile: fileURLToPath(new URL("../../registry/autonomy.yaml", import.meta.url)),
    ledger, runnerQueue: path.join(d, "q"), runnerPub: path.join(d, "none.pub"), runnerWaiting: path.join(d, "waiting.json")}, offline: true, now: NOW});
  assert.equal(src.health.ok, true, src.health.why);
  const md = S.render(S.build(src, NOW));
  assert.match(md, /## PC health\n- main: BLOCKED \(no job starts here\): RAM 95% in use, over 90%; alarms: task "WoDX stuck rows" last result 1 \(0x1\)\n- new: jobs may run \(reading 2 min old\)\n- secondary: BLOCKED \(no job starts here\): no reading/);
  assert.ok(md.includes(`- Job moves: 1 moved to another PC (last mv-1, main to new, ${ago(4)}); waiting for a healthy PC: 1 (bk-1)`), md);
  // the freshness alarm still reads the first runner line
  const F = await import("../autonomy/freshness.mjs");
  assert.equal(F.parseRunnerLine(md).runnable, 0);
});
