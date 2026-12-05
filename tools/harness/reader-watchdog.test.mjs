// Tests for tools/pcq/reader-watchdog.mjs. Temp folders only; no process is started, no network is used.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {readersFor, running, readLog, decide, matchFiles, sideMove, pass, HOUR} from "../pcq/reader-watchdog.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CFG = JSON.parse(fs.readFileSync(path.join(ROOT, "tools/pcq/readers.json"), "utf8"));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "rwd-"));
const T0 = new Date("2026-12-05T12:00:00").getTime();
const stamp = t => { const d = new Date(t), p = n => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };

test("readers.json: every reader is complete, and the facts from the OCR thread are kept exactly", () => {
  const sec = readersFor(CFG, "BENJAMIN-PC"), np = readersFor(CFG, "new_pc_lebrun");
  assert.deepEqual(sec.map(r => r.id), ["glm-11435", "local-check", "prefetch-glm", "settle", "drive-local", "drive-main", "drive-newpc", "qwen-run"]);
  for ( const r of [...sec, ...np] ) {
    if ( r.alive === "none" ) { assert.equal(r.restart, false); continue; }
    assert.ok(r.command && r.cwd, `${r.id} needs command and cwd`);
    assert.ok(!r.command.includes("{python}"), `${r.id}: python expanded`);
  }
  const glm = sec[0];
  assert.equal(glm.command, "cmd /c set OLLAMA_HOST=127.0.0.1:11435&& set OLLAMA_MODELS=D:\\WoDX\\ollama\\models&& D:\\WoDX\\tools\\Ollama\\ollama.exe serve");
  assert.equal(glm.model, "glm-ocr:latest");
  assert.equal(sec.find(r => r.id === "drive-main").command, "C:\\Users\\Benjamin\\AppData\\Local\\Programs\\Python\\Python312\\python.exe -I -W ignore D:\\WoDX\\overlap\\q392\\drive.py main");
  assert.equal(sec.find(r => r.id === "drive-main").cwd, "D:\\WoDX\\overlap\\q392");
  assert.equal(np[0].command, "C:\\Users\\blebr\\AppData\\Local\\Programs\\Ollama\\ollama.exe serve");
  assert.deepEqual(readersFor(CFG, "desktop-mrkcmrg"), []);
});

test("running: every match string must be in one command line, case ignored", () => {
  const procs = [{CommandLine: "C:\\py.exe -I -W ignore D:\\WoDX\\overlap\\q392\\drive.py MAIN"}];
  assert.equal(running(procs, ["q392\\drive.py", " main"]), true);
  assert.equal(running(procs, ["q392\\drive.py", " local"]), false);
  assert.equal(running(procs, []), false);
});

test("readLog: newest line, newest line matching a pattern, and its local time", () => {
  const d = tmp(), f = path.join(d, "x.log");
  fs.writeFileSync(f, `${stamp(T0 - 600000)} prefetch: q-a 1 pages\n${stamp(T0 - 60000)} q-b p2 ds try 1 failed\n`);
  const all = readLog(f), pre = readLog(f, "prefetch:");
  assert.equal(all.time, T0 - 60000);
  assert.equal(pre.time, T0 - 600000);
  assert.equal(readLog(path.join(d, "missing.log")), null);
});

test("decide: a process gone for two passes is restarted; one miss is not", () => {
  const r = readersFor(CFG, "benjamin-pc").find(x => x.id === "settle");
  const one = decide(r, {procs: [], log: null}, {}, T0);
  assert.equal(one.action, "ok"); assert.equal(one.st.misses, 1);
  const two = decide(r, {procs: [], log: null}, one.st, T0 + 300000);
  assert.equal(two.action, "restart"); assert.deepEqual(two.st.restarts, [T0 + 300000]);
});

test("decide: a worker whose log ends in ALL DONE is never restarted", () => {
  const r = readersFor(CFG, "benjamin-pc").find(x => x.id === "drive-local");
  const d = decide(r, {procs: [], log: {size: 10, last: "2026-12-05 08:00:00 ALL DONE", time: T0}}, {misses: 5}, T0);
  assert.equal(d.action, "done");
});

test("decide: qwen-run is never watched or restarted", () => {
  const r = readersFor(CFG, "benjamin-pc").find(x => x.id === "qwen-run");
  assert.equal(decide(r, {procs: [], log: null}, {misses: 9}, T0).action, "skip");
});

test("decide: a running process with a stale log only raises stale, never restart; a growing log is fine", () => {
  const r = readersFor(CFG, "benjamin-pc").find(x => x.id === "local-check");
  const procs = [{CommandLine: "py -I -W ignore D:\\WoDX\\overlap\\local-check.py"}];
  const old = {size: 100, last: "x", time: T0 - 2 * HOUR};
  assert.equal(decide(r, {procs, log: old}, {lastSize: 100}, T0).action, "stale");
  assert.equal(decide(r, {procs, log: {...old, size: 120}}, {lastSize: 100}, T0).action, "ok");
  assert.equal(decide(r, {procs, log: {...old, time: T0 - 60000}}, {lastSize: 100}, T0).action, "ok");
});

test("decide: after 3 restarts in an hour it gives up; restarts older than an hour do not count", () => {
  const r = readersFor(CFG, "benjamin-pc")[0];
  const st = {misses: 1, restarts: [T0 - 50 * 60000, T0 - 30 * 60000, T0 - 10 * 60000]};
  assert.equal(decide(r, {procs: [], endpoint: false}, st, T0).action, "giveup");
  const old = {misses: 1, restarts: [T0 - 2 * HOUR, T0 - 30 * 60000, T0 - 10 * 60000]};
  assert.equal(decide(r, {procs: [], endpoint: false}, old, T0).action, "restart");
});

test("matchFiles and sideMove: only files written since the outage began move, keeping their paths", () => {
  const d = tmp();
  fs.mkdirSync(path.join(d, "reads", "q-a"), {recursive: true});
  const put = (rel, t) => { const f = path.join(d, rel); fs.writeFileSync(f, "x"); fs.utimesSync(f, t / 1000, t / 1000); };
  put("check-a.tsv", T0); put("check-b.tsv", T0 - 2 * HOUR); put("reads/q-a/p1.fail", T0); put("reads/q-a/p2.txt", T0); put("other.tsv", T0);
  assert.deepEqual(matchFiles(d, "reads/**/*.fail", T0 - HOUR), [path.join("reads", "q-a", "p1.fail")]);
  const m = sideMove({root: d, globs: ["check-*.tsv", "reads/**/*.fail"], to: "fail-outage-{stamp}"}, T0 - HOUR, T0);
  assert.deepEqual(m.files.sort(), ["check-a.tsv", path.join("reads", "q-a", "p1.fail")].sort());
  assert.ok(fs.existsSync(path.join(m.dest, "reads", "q-a", "p1.fail")));
  assert.ok(fs.existsSync(path.join(d, "check-b.tsv")) && !fs.existsSync(path.join(d, "check-a.tsv")));
});

test("pass: restarts with the exact command, side-moves after an endpoint restart, and holds an alert while GitHub is unreachable", async () => {
  const base = tmp(), started = [], moved = [];
  const cfg = {defaults: {missPasses: 1, staleMinutes: 30, maxRestartsPerHour: 1}, hosts: {pc: {readers: [
    {id: "srv", alive: "endpoint", url: "http://x", command: "srv.exe serve", cwd: "C:\\", sideMove: {root: base, globs: ["*.fail"], to: "side-{stamp}"}}]}}};
  const io = {procs: () => [], endpoint: async () => false, start: (c, w) => { started.push([c, w]); return 42; },
    move: (sm, since) => { moved.push(since); return {dest: "side", files: []}; }, alert: async () => { throw new Error("offline"); }};
  await pass({host: "pc", cfg, base, now: T0, io});
  assert.deepEqual(started, [["srv.exe serve", "C:\\"]]);
  assert.equal(moved.length, 1);
  const r2 = await pass({host: "pc", cfg, base, now: T0 + 300000, io});
  assert.equal(started.length, 1, "no second restart inside the hour");
  assert.equal(r2.state.pending.length, 1, "the give-up alert waits for GitHub");
  let sent = 0;
  const r3 = await pass({host: "pc", cfg, base, now: T0 + 600000, io: {...io, alert: async () => ++sent}});
  assert.equal(sent, 1); assert.equal(r3.state.pending.length, 0);
  assert.match(fs.readFileSync(path.join(base, "logs", "reader-watchdog.log"), "utf8"), /restarted \(process 42\)/);
});

test("pass: the off switch stops everything", async () => {
  const base = tmp(); fs.writeFileSync(path.join(base, "reader-watchdog-off"), "");
  let called = false;
  const r = await pass({host: "benjamin-pc", cfg: CFG, base, now: T0, io: {procs: () => { called = true; return []; }}});
  assert.equal(called, false); assert.match(r.lines[0], /off found/);
});

test("decide: idleFlag present means a still log is idle, not stale; a dead process is still restarted", () => {
  const r = readersFor(CFG, "benjamin-pc").find(x => x.id === "local-check");
  assert.equal(r.idleFlag, "D:\\WoDX\\overlap\\localcheck\\idle.flag");
  assert.equal(readersFor(CFG, "benjamin-pc").find(x => x.id === "settle").idleFlag, "D:\\WoDX\\overlap\\localcheck\\settle-idle.flag");
  const procs = [{CommandLine: "py -I -W ignore D:\\WoDX\\overlap\\local-check.py"}];
  const old = {size: 100, last: "x", time: T0 - 2 * HOUR};
  const d = decide(r, {procs, log: old, idle: true}, {lastSize: 100}, T0);
  assert.equal(d.action, "ok"); assert.match(d.reason, /idle/); assert.equal(d.st.lastAlive, T0);
  assert.equal(decide(r, {procs, log: old, idle: false}, {lastSize: 100}, T0).action, "stale");
  assert.equal(decide(r, {procs: [], log: old, idle: true}, {misses: 5}, T0).action, "restart");
});

test("pass: reads the idleFlag file, so an idle local-check raises no alert", async () => {
  const dir = tmp(), base = path.join(dir, "pcq"), lc = path.join(dir, "lc.log"), flag = path.join(dir, "idle.flag");
  fs.mkdirSync(base); fs.writeFileSync(lc, "old line\n"); const t = new Date(T0 - 2 * HOUR); fs.utimesSync(lc, t, t);
  const cfg = {defaults: CFG.defaults, hosts: {h: {readers: [{id: "local-check", alive: "process+log", match: ["local-check.py"], log: lc, idleFlag: flag, command: "x", cwd: dir}]}}};
  const io = {procs: () => [{CommandLine: "python local-check.py"}], alert: async () => { throw new Error("no alert expected"); }, start: () => { throw new Error("no start expected"); }};
  fs.writeFileSync(path.join(base, "x"), "");
  const st = {readers: {"local-check": {lastSize: fs.statSync(lc).size}}, pending: []};
  fs.mkdirSync(path.join(base, "logs")); fs.writeFileSync(path.join(base, "logs", "reader-watchdog-state.json"), JSON.stringify(st));
  fs.writeFileSync(flag, "");
  const a = await pass({host: "h", cfg, base, now: T0, io});
  assert.equal(a.state.pending.length, 0);
  fs.rmSync(flag);
  const b = await pass({host: "h", cfg, base, now: T0 + 300000, io, dry: true});
  assert.ok(b.lines.some(l => l.includes("stale")));
});
