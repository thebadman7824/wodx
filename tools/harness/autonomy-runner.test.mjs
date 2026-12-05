/* The job runner (4 Dec 2026 autonomy plan, step 1): job file check, classes, ledger, store, snapshot and rollback,
 * signed bundles, PC rules, and jobs run end to end in a temp folder with made-up classes and a temp key. */
import "./win-paths.mjs";
import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {validate, loadJobSchema} from "../autonomy/runner/schema.mjs";
import {classProblems, paramProblems, fill, runnerClasses, isAbs} from "../autonomy/runner/classes.mjs";
import {Ledger, verifyLedger, readLines, overdueJobs, latest} from "../autonomy/runner/ledger.mjs";
import {Store, cacheKey, saveVerdict, findVerdict, snapshot, changesSince, restore, inside} from "../autonomy/runner/store.mjs";
import {signBundle, signatureProblems, newKeyPair, verifyFields} from "../autonomy/runner/bundle.mjs";
const K1 = newKeyPair(), K2 = newKeyPair();
import {healthiestPc, otherWorkCanGoOn, everyLaneBlocked, limitProblems} from "../autonomy/runner/pcs.mjs";
import {runJob, drain, intake, INBOX_MAX_BYTES} from "../autonomy/runner/run.mjs";
import {spawnSync} from "node:child_process";
import * as V from "../autonomy/proof.mjs";
import * as A from "../autonomy/spot-audit.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "wodx-runner-"));
const W = (f, t) => { fs.mkdirSync(path.dirname(f), {recursive: true}); fs.writeFileSync(f, t); return f; };
const schema = loadJobSchema();
const realRules = V.loadRules();
const PLAN = "p-ok";

// ---------- job file check ----------
test("a good job file passes the schema; an unknown field is refused, not ignored", () => {
  const good = {schema: 1, id: "job-1", class: "grading", plan: PLAN, pc: "main"};
  assert.deepEqual(validate(good, schema), []);
  assert.match(validate({...good, shell: "rm -rf /"}, schema).join(), /unknown field "shell"/);
  assert.match(validate({...good, id: "Bad Id"}, schema).join(), /job\.id: does not match/);
  assert.match(validate({...good, pc: "laptop"}, schema).join(), /must be one of main, new, secondary/);
  assert.match(validate({...good, params: {a: 3}}, schema).join(), /job\.params\.a: must be string/);
  const {plan, ...noPlan} = good;
  assert.match(validate(noPlan, schema).join(), /"plan" is required/);
});
test("the validator refuses a schema keyword it does not enforce", () => {
  assert.match(validate({}, {type: "object", oneOf: []}).join(), /does not enforce/);
});

// ---------- classes ----------
test("every runner class in registry/autonomy.yaml is well formed, with two examples that pass the schema", () => {
  const list = runnerClasses(realRules);
  for ( const want of ["ocr-local-check", "grading", "status-push-restart", "gh-runner-restart", "wodx-task-enable", "wodx-task-disable", "wodx-task-start", "wodx-task-stop", "marker-remove"] )
    assert.ok(list.some(c => c.name === want), `class ${want} is listed`);
  for ( const c of list ) assert.deepEqual(classProblems(c.name, realRules.classes[c.name], {jobSchema: schema}), [], c.name);
  assert.equal(realRules.classes["gh-runner-restart"].runner.enabled, false);
});
test("a shell string, an unanchored pattern and a non-WoDX task name are refused", () => {
  const base = structuredClone(realRules.classes["wodx-task-start"]);
  const sh = structuredClone(base); sh.runner.argv = ["powershell.exe", "-Command", "Stop-Computer"];
  assert.match(classProblems("x", sh).join(), /shell string/);
  const cmd = structuredClone(base); cmd.runner.checks[0].argv = ["cmd", "/c", "del x"];
  assert.match(classProblems("x", cmd).join(), /shell string/);
  const loose = structuredClone(base); loose.runner.params.task.pattern = "WoDX.*";
  assert.match(classProblems("x", loose).join(), /anchored/);
  const notWodx = structuredClone(base); notWodx.runner.params.task.pattern = "^.*$";
  assert.match(classProblems("x", notWodx).join(), /must start with \^WoDX/);
  assert.match(paramProblems(base.runner, {task: "Microsoft Defender"}).join(), /does not match|not a WoDX task/);
  assert.deepEqual(paramProblems(base.runner, {task: "WoDX stuck rows"}), []);
  assert.match(paramProblems(base.runner, {task: "WoDX x", extra: "y"}).join(), /param extra is not one the class declares/);
  assert.throws(() => fill("{nope}", {}), /no value for \{nope\}/);
  assert.throws(() => fill("{constructor}", {}), /no value/);
  assert.match(paramProblems(base.runner, {task: "WoDX x", constructor: "y", toString: "z"}).join(), /param constructor is not one the class declares.*param toString/);
  for ( const argv of [["powershell.exe", "-enc", "AAA"], ["pwsh", "/c", "x"], ["powershell.exe", "-co", "x"], ["{node}", "-e", "1"], ["node.exe", "--eval", "1"], ["C:/Python315/python.exe", "-c", "1"], ["python3", "-Ic", "1"]] ) {
    const x = structuredClone(base); x.runner.argv = argv;
    assert.match(classProblems("x", x).join(), /shell string/, argv.join(" "));
  }
  const ok = structuredClone(base); ok.runner.argv = ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "D:/x.ps1"];
  assert.deepEqual(classProblems("wodx-task-start", ok), []);
});
test("write paths: a drive-letter or POSIX absolute path is accepted on any system, a relative one is not", () => {
  assert.equal(isAbs("D:/WoDX/pcq/grade-state"), true); assert.equal(isAbs(String.raw`D:\WoDX\status`), true);
  assert.equal(isAbs("/tmp/x"), true); assert.equal(isAbs("WoDX/status"), false); assert.equal(isAbs("D:WoDX"), false);
  const c = structuredClone(realRules.classes["grading"]);
  assert.deepEqual(classProblems("grading", c), []);
  c.runner.write = ["/srv/state"]; assert.deepEqual(classProblems("grading", c), []);
  c.runner.write = ["state/rel"]; assert.match(classProblems("grading", c).join(), /must be absolute/);
});
test("a cached class may not write outside {out}", () => {
  const c = structuredClone(realRules.classes["ocr-local-check"]); c.runner.cache = true; c.runner.write = ["D:/WoDX/status"];
  assert.match(classProblems("x", c).join(), /cached class may write only under \{out\}/);
});

// ---------- ledger ----------
test("the ledger allows only the state machine's moves and detects a changed line", () => {
  const d = tmp(), file = path.join(d, "ledger.jsonl"), L = new Ledger(file, K1);
  L.append("j1", "queued"); L.append("j1", "validated", {timeoutSec: 5});
  assert.throws(() => L.append("j1", "passed"), /validated > passed is not allowed/);
  assert.throws(() => L.append("j1", "checked"), /only for a cache hit/);
  L.append("j1", "running"); L.append("j1", "checked"); L.append("j1", "passed", {verdict: {pass: true}});
  assert.throws(() => L.append("j1", "running"), /passed > running is not allowed/);
  assert.throws(() => L.append("j2", "running"), /\(new\) > running/);
  assert.deepEqual(L.entries().entries.map(e => e.state), ["queued", "validated", "running", "checked", "passed"]);
  assert.equal(verifyLedger(readLines(file), K1.pub).ok, true);
  assert.equal(verifyLedger(readLines(file), K2.pub).ok, false);
  const lines = readLines(file); lines[1] = lines[1].replace('"timeoutSec":5', '"timeoutSec":9999');
  assert.match(verifyLedger(lines, K1.pub).problems.join(), /line 2: signature does not verify/);
  assert.match(verifyLedger([lines[0], lines[2]], K1.pub).problems.join(), /prev does not match/);
});
test("the ledger's signed anchor shows lines cut off its end; a stale lock is cleared", () => {
  const d = tmp(), file = path.join(d, "ledger.jsonl"), L = new Ledger(file, K1);
  L.append("j1", "queued"); L.append("j1", "refused", {reason: "x"}); L.append("j2", "queued");
  const lines = readLines(file);
  fs.writeFileSync(file, lines.slice(0, 2).join("\n") + "\n");
  assert.throws(() => L.entries(), /fewer than the 3 anchored: lines were cut off/);
  fs.writeFileSync(file, lines.join("\n") + "\n");
  assert.equal(L.entries().entries.length, 3);
  fs.rmSync(file + ".head");
  assert.throws(() => L.entries(), /anchor \(\.head\) is missing/);
  fs.writeFileSync(file + ".head", JSON.stringify({anchor: "wodx-job-ledger", count: 2, head: "0".repeat(64), sig: "AAAA"}));
  assert.throws(() => L.entries(), /anchor signature does not verify/);
  // fresh ledger: a lock left an hour ago by a dead runner does not stop the next append
  const f2 = path.join(d, "l2.jsonl"), L2 = new Ledger(f2, K1);
  fs.writeFileSync(f2 + ".lock", ""); const old = new Date(Date.now() - 3600e3); fs.utimesSync(f2 + ".lock", old, old);
  L2.append("a", "queued");
  assert.equal(L2.stateOf("a"), "queued");
});
test("an unfinished job older than its timeout is overdue; a finished one never is", () => {
  const e = [{id: "a", state: "queued", at: "2026-12-04T10:00:00Z"}, {id: "a", state: "validated", at: "2026-12-04T10:00:01Z", timeoutSec: 60},
    {id: "a", state: "running", at: "2026-12-04T10:00:02Z"},
    {id: "b", state: "queued", at: "2026-12-04T10:00:00Z"}, {id: "b", state: "validated", at: "2026-12-04T10:00:01Z", timeoutSec: 60}, {id: "b", state: "running", at: "2026-12-04T10:00:02Z"}, {id: "b", state: "checked", at: "2026-12-04T10:00:03Z"}, {id: "b", state: "passed", at: "2026-12-04T10:00:04Z"},
    {id: "c", state: "queued", at: "2026-12-04T10:04:30Z"}];
  assert.deepEqual(overdueJobs(e, "2026-12-04T10:01:30Z").map(x => x.id), []);
  assert.deepEqual(overdueJobs(e, "2026-12-04T10:02:30Z").map(x => x.id), ["a"]);
  assert.deepEqual(overdueJobs(e, "2026-12-04T11:10:00Z", {defaultSec: 3600}).map(x => x.id), ["a", "c"]);
  assert.equal(latest(e).get("b").state, "passed");
});
test("the spot audit counts every overdue ledger job as a failure, picked or not", () => {
  const r = A.audit([{id: "x", file: "fx"}], {n: 10, seedHex: "ab", now: "2026-12-07T03:00:00.000Z", recheck: () => ({pass: true}),
    overdue: [{id: "late", problem: "unfinished (running) 4000 s after it was queued, past its 3660 s limit"}]});
  assert.equal(r.report.failures, 1); assert.equal(r.report.ledgerOverdue, 1);
  assert.match(r.report.results.find(x => x.id === "late").problems[0], /job ledger: unfinished/);
  const d = tmp(), f = path.join(d, "l.jsonl");
  fs.writeFileSync(f, JSON.stringify({id: "q", state: "queued", at: "2026-12-07T00:00:00Z"}) + "\n");
  assert.deepEqual(A.ledgerOverdue(f, "2026-12-07T03:00:00Z").map(x => x.id), ["q"]);
  assert.equal(A.ledgerOverdue(path.join(d, "none.jsonl"), "2026-12-07T03:00:00Z"), null);
});

// ---------- store, cache, snapshot ----------
test("the store keeps each content once by its hash and notices damage", () => {
  const s = new Store(tmp()), h = s.put(Buffer.from("abc"));
  assert.equal(s.put(Buffer.from("abc")), h); assert.equal(s.get(h).toString(), "abc");
  fs.writeFileSync(s.pathOf(h), "abd"); assert.equal(s.get(h), null);
});
test("the cache key changes with the class version, the command and any input, not with input order", () => {
  const ins = [{path: "/a", sha256: "1".repeat(64)}, {path: "/b", sha256: "2".repeat(64)}];
  const k = cacheKey({classVersion: "c@1", argv: ["x"], inputs: ins});
  assert.equal(cacheKey({classVersion: "c@1", argv: ["x"], inputs: [...ins].reverse()}), k);
  assert.notEqual(cacheKey({classVersion: "c@2", argv: ["x"], inputs: ins}), k);
  assert.notEqual(cacheKey({classVersion: "c@1", argv: ["y"], inputs: ins}), k);
  assert.notEqual(cacheKey({classVersion: "c@1", argv: ["x"], inputs: [ins[0], {...ins[1], sha256: "3".repeat(64)}]}), k);
});
test("a cached verdict is used only when signed with the key, passing and with its outputs in the store", () => {
  const s = new Store(tmp()), k = "a".repeat(64), out = s.put(Buffer.from("o"));
  assert.equal(saveVerdict(s, k, {pass: false}, K1), null);
  saveVerdict(s, k, {pass: true, job: "j", outputs: [{path: "/o", sha256: out}]}, K1);
  assert.equal(findVerdict(s, k, K1.pub).verdict.job, "j");
  assert.match(findVerdict(s, k, K2.pub).why, /signature/);
  const f = s.cacheFile(k), v = JSON.parse(fs.readFileSync(f, "utf8")); v.job = "forged"; fs.writeFileSync(f, JSON.stringify(v));
  assert.match(findVerdict(s, k, K1.pub).why, /signature/);
  saveVerdict(s, k, {pass: true, job: "j", outputs: [{path: "/gone", sha256: "b".repeat(64)}]}, K1);
  assert.match(findVerdict(s, k, K1.pub).why, /missing from the store/);
});
test("a snapshot puts changed, new and removed files back exactly", () => {
  const d = tmp(), s = new Store(path.join(d, "store")), root = path.join(d, "w");
  W(path.join(root, "a.txt"), "A"); W(path.join(root, "sub", "b.txt"), "B");
  const snap = snapshot(s, [root]);
  fs.writeFileSync(path.join(root, "a.txt"), "changed"); fs.rmSync(path.join(root, "sub", "b.txt")); W(path.join(root, "new.txt"), "N");
  const c = changesSince(snap);
  assert.deepEqual(c.changed.map(x => [path.basename(x.path), x.status]).sort(), [["a.txt", "M"], ["new.txt", "A"]]);
  assert.deepEqual(c.deleted.map(p => path.basename(p)), ["b.txt"]);
  restore(s, snap);
  assert.equal(fs.readFileSync(path.join(root, "a.txt"), "utf8"), "A");
  assert.equal(fs.readFileSync(path.join(root, "sub", "b.txt"), "utf8"), "B");
  assert.equal(fs.existsSync(path.join(root, "new.txt")), false);
  assert.throws(() => snapshot(s, [root], {maxBytes: 1}), /more than the 1/);
  assert.equal(inside(path.join(root, "sub", "b.txt"), [root]), true);
  assert.equal(inside(root + "-other", [root]), false);
});

// ---------- signed bundles ----------
test("a runner signature verifies only unchanged, with the same key", () => {
  const b = signBundle({id: "j", report: "x"}, K1);
  assert.deepEqual(signatureProblems(b, K1.pub), []);
  assert.match(signatureProblems({...b, report: "y"}, K1.pub).join(), /changed after the runner wrote it/);
  assert.match(signatureProblems(b, K2.pub).join(), /different runner key/);
  assert.match(signatureProblems(b, null).join(), /is not here/);
  assert.match(signatureProblems({id: "j"}, K1.pub).join(), /no runner signature/);
  // a bundle from the earlier HMAC signing is refused with that reason, never checked against a secret
  assert.match(signatureProblems({id: "j", signature: {alg: "HMAC-SHA256", keyId: "x", hmac: "y"}}, K1.pub).join(), /HMAC bundles from before 4 Dec 19:00Z are no longer accepted/);
  // a signature made for one kind of record does not pass as another
  const {signature, ...fields} = b;
  assert.equal(verifyFields(K1.pub, "ledger", fields, signature.sig), false);
  assert.equal(verifyFields(K1.pub, "bundle", fields, signature.sig), true);
  // checking needs only the public key
  assert.equal(typeof K1.pub, "string"); assert.doesNotMatch(K1.pub, /PRIVATE/);
});

// ---------- PC rules ----------
const R = (pc, o = {}) => ({pc, online: true, cpuPct: 20, ramFreeGb: 32, diskFreeGb: 200, gpuFreeMb: 8000, queue: 0, ...o});
test("the healthiest PC passes every limit; ties go to the shortest queue, then free GPU memory, then the fixed order", () => {
  assert.equal(healthiestPc([R("secondary"), R("new"), R("main")]).pc, "main");
  assert.equal(healthiestPc([R("main", {queue: 2}), R("new", {queue: 1}), R("secondary", {queue: 1, gpuFreeMb: 9000})]).pc, "secondary");
  assert.equal(healthiestPc([R("main", {queue: 1}), R("new", {queue: 1}), R("secondary", {queue: 3})]).pc, "main");
  assert.equal(healthiestPc([R("main", {cpuPct: 99}), R("new", {queue: 5})]).pc, "new");
  const none = healthiestPc([R("main", {online: false}), R("new", {diskFreeGb: 3}), R("secondary", {ramFreeGb: undefined})]);
  assert.equal(none.pc, null);
  assert.deepEqual(none.blocked.map(b => b.problems[0]), ["offline", "3 GB disk free, under 50", "free RAM not read"]);
  assert.deepEqual(limitProblems(R("main", {gpuFreeMb: 100}), {minGpuFreeMb: 2000}), ["100 MB GPU memory free, under 2000"]);
});
test("other work can go on: only jobs that need a blocked item wait, and waiting carries through", () => {
  const jobs = [{id: "a"}, {id: "b", needs: ["desk-1"]}, {id: "c", needs: ["b"]}, {id: "d", needs: ["a"]}, {id: "e", needs: ["e2"]}, {id: "e2", needs: ["e"]}];
  const r = otherWorkCanGoOn(jobs, ["desk-1"]);
  assert.deepEqual(r.canRun, ["a", "d"]);
  assert.deepEqual(r.waiting.find(w => w.id === "c").on, ["desk-1"]);
  assert.match(r.waiting.find(w => w.id === "e").on.join(), /a loop/);
});
test("every lane blocked only when no lane is open", () => {
  const readings = [R("main"), R("new", {online: false})];
  const lanes = [{pc: "main", lane: 2, held: true}, {pc: "main", lane: 3}, {pc: "new", lane: 1}, {pc: "secondary", lane: 1}];
  const r = everyLaneBlocked(lanes, readings);
  assert.equal(r.blocked, false); assert.deepEqual(r.open, ["main/3"]);
  const all = everyLaneBlocked(lanes.filter(l => l.lane !== 3), readings);
  assert.equal(all.blocked, true);
  assert.deepEqual(all.reasons.map(x => x.why[0]), ["held", "offline", "no load reading for its PC"]);
  assert.equal(everyLaneBlocked([], readings).blocked, true);
});

// ---------- end to end ----------
function world() {
  const d = tmp(), keys = newKeyPair();
  const p = (...x) => path.join(d, ...x);
  W(p("key"), keys.priv); W(p("key.pub"), keys.pub);
  W(p("in", "data.txt"), "hello\n"); W(p("in", "extra.txt"), "more\n"); W(p("outside.txt"), "no");
  W(p("state", "a.txt"), "A"); W(p("state", "b.txt"), "B");
  W(p("bin", "copy.mjs"), `import fs from "node:fs"; const [out, ...ins] = process.argv.slice(2);
const text = ins.map(f => fs.readFileSync(f, "utf8")).join("");
fs.writeFileSync(out + "/copy.txt", text); fs.writeFileSync(out + "/result.json", JSON.stringify({score: text.length}));
fs.appendFileSync(${JSON.stringify(p("runs.txt"))}, process.env.WODX_JOB_ID + "\\n");`);
  W(p("bin", "check.mjs"), `import fs from "node:fs"; process.exit(JSON.parse(fs.readFileSync(process.argv[2], "utf8")).score > 0 ? 0 : 1);`);
  W(p("bin", "mess.mjs"), `import fs from "node:fs"; const s = process.argv[2];
fs.writeFileSync(s + "/a.txt", "changed"); fs.writeFileSync(s + "/new.txt", "N"); fs.rmSync(s + "/b.txt"); fs.writeFileSync(process.argv[3] + "/note.txt", "x");`);
  W(p("bin", "fail.mjs"), `process.exit(1);`);
  W(p("bin", "slow.mjs"), `setTimeout(() => {}, 20000);`);
  W(p("bin", "mess2.mjs"), `import fs from "node:fs"; fs.writeFileSync(process.argv[2] + "/a.txt", "half done"); fs.mkdirSync(process.argv[3] + "/t");`);
  W(p("bin", "parent.mjs"), `import {spawn} from "node:child_process"; spawn(process.execPath, [${JSON.stringify(p("bin", "child.mjs"))}], {stdio: "ignore"}); setTimeout(() => {}, 20000);`);
  W(p("bin", "child.mjs"), `import fs from "node:fs"; setTimeout(() => fs.writeFileSync(${JSON.stringify(p("state", "late.txt"))}, "late"), 4000); setTimeout(() => {}, 6000);`);
  const ex = (cls, extra = {}) => [1, 2].map(n => ({schema: 1, id: `ex-${cls}-${n}`, class: cls, plan: PLAN, pc: "main", ...extra}));
  const cls = (name, runner, checks = []) => ({about: name, checks: [{name: "command", rerun: false}, ...checks.map(c => ({name: c.name, rerun: false}))],
    runner: {version: 1, enabled: true, params: {}, read: [], write: [], inputs: [], checks, minOutputs: 1, threshold: {kind: "exit"}, timeoutSec: 30,
      cache: false, actions: [], plans: [PLAN], examples: ex(name), ...runner}});
  const rules = {...structuredClone(realRules), classes: {
    "t-copy": cls("t-copy", {argv: ["{node}", p("bin", "copy.mjs"), "{out}", p("in", "data.txt")], read: [p("in")], inputs: [p("in", "data.txt")],
      minOutputs: 2, threshold: {kind: "json", file: "{out}/result.json", field: "score", min: 1}, cache: true}, [{name: "check-result", argv: ["{node}", p("bin", "check.mjs"), "{out}/result.json"]}]),
    "t-mess": cls("t-mess", {argv: ["{node}", p("bin", "mess.mjs"), p("state"), "{out}"], write: [p("state")]}, [{name: "post", argv: ["{node}", p("bin", "fail.mjs")]}]),
    "t-slow": cls("t-slow", {argv: ["{node}", p("bin", "slow.mjs")], timeoutSec: 1}),
    "t-off": cls("t-off", {argv: ["{node}", p("bin", "fail.mjs")], enabled: false, why: "not yet"}),
    "t-red": cls("t-red", {argv: ["{node}", p("bin", "fail.mjs")], actions: ["reboot"]}),
    "t-broken": cls("t-broken", {argv: ["{node}", p("bin", "mess2.mjs"), p("state"), "{out}"], write: [p("state")], threshold: {kind: "regex", file: "{out}/t", pattern: "x"}}),
    "t-repo": cls("t-repo", {argv: ["{node}", p("bin", "fail.mjs")], write: [p("repo", "registry", "autonomy.yaml")]}),
    "t-tree": cls("t-tree", {argv: ["{node}", p("bin", "parent.mjs")], write: [p("state")], timeoutSec: 1}),
  }};
  W(p("rules.yaml"), JSON.stringify(rules, null, 1));
  const plan = {id: PLAN, approval: {by: "Ben", messageId: "cmsg_test", at: "2026-12-04T15:58:45Z", words: "Begin plan"}, scope: {paths: ["tools/autonomy/**"]}};
  W(p("plans", "p-ok.json"), JSON.stringify(plan));
  W(p("plans", "p-none.json"), JSON.stringify({id: "p-none", approval: {by: "Ben"}}));
  const cfg = {rulesFile: p("rules.yaml"), planDirs: [p("plans")], stateFiles: [p("no-state.json")], keyFile: p("key"), publicKeyFile: p("key.pub"), ledger: p("status", "ledger.jsonl"),
    store: p("status", "store"), proofs: p("proofs"), outputs: p("status", "out"), maxSnapshotBytes: 10_000_000, defaultTimeoutSec: 60,
    pc: "main", repoRoots: [p("repo")], inbox: p("inbox"), queue: p("queue"), verifyBundles: false};
  const job = (id, cls, extra = {}) => ({schema: 1, id, class: cls, plan: PLAN, pc: "main", ...extra});
  const states = id => new Ledger(cfg.ledger, keys).entries().entries.filter(e => e.id === id).map(e => e.state);
  const verifyCtx = () => ({rules, plans: new Map([[PLAN, plan]]), manifestRows: [], root: d, rerun: () => 0, readLog: {ok: true, problems: [], entries: []},
    planAt: () => plan, runnerKey: keys.pub});
  return {d, p, keys, cfg, rules, plan, job, states, verifyCtx, runs: () => fs.existsSync(p("runs.txt")) ? fs.readFileSync(p("runs.txt"), "utf8").split("\n").filter(Boolean) : []};
}

test("end to end: two example jobs pass, a refused job, a cache hit, a spot audit past the cache, a rollback and a timeout", () => {
  const w = world();
  // two example jobs (the class's own examples; the second adds an input of its own)
  const [ex1, ex2] = w.rules.classes["t-copy"].runner.examples;
  const a = runJob(ex1, w.cfg);
  assert.equal(a.state, "passed", JSON.stringify(a));
  const b = runJob({...ex2, inputs: [w.p("in", "extra.txt")]}, w.cfg);
  assert.equal(b.state, "passed", JSON.stringify(b));
  assert.deepEqual(w.states(ex1.id), ["queued", "validated", "running", "checked", "passed"]);
  assert.deepEqual(w.runs(), [ex1.id, ex2.id], "the command saw the job id from the runner");
  const bundle = JSON.parse(fs.readFileSync(a.bundleFile, "utf8"));
  assert.equal(bundle.schema, 2); assert.equal(bundle.writtenBy, "runner"); assert.equal(bundle.result, "pass");
  assert.equal(bundle.outputs.length, 2); assert.equal(typeof bundle.runner.queueToVerdictMs, "number");
  assert.deepEqual(bundle.checks.map(c => [c.name, c.exit]), [["command", 0], ["check-result", 0]]);
  assert.deepEqual(V.verify(bundle, w.verifyCtx()), [], "proof.mjs passes the runner's bundle");
  const last = new Ledger(w.cfg.ledger, w.keys).entries().entries.filter(e => e.id === ex1.id).at(-1);
  assert.equal(last.verdict.pass, true); assert.equal(typeof last.queueToVerdictMs, "number");
  assert.deepEqual(A.ledgerUnverified(w.cfg.ledger), [], "the spot audit sees every runner job as having a verdict");

  // proof.mjs: a changed bundle, one not written by the runner, and the wrong key all fail
  assert.match(V.verify({...bundle, report: bundle.report + "\nmore [V] x"}, w.verifyCtx()).join(), /changed after the runner wrote it/);
  const {signature, writtenBy, ...unsigned} = bundle;
  assert.match(V.verify(unsigned, w.verifyCtx()).join(), /runs only through the job runner/);
  assert.match(V.verify(bundle, {...w.verifyCtx(), runnerKey: K2.pub}).join(), /different runner key/);
  assert.match(V.verify(bundle, {...w.verifyCtx(), runnerKey: null}).join(), /public key \(registry\/keys\/runner-ed25519\.pub\) is not here/);

  // the spot audit checks the ledger's signatures, chain and anchor with the public key before it picks anything
  assert.deepEqual(A.ledgerIntegrity(w.cfg.ledger, w.keys.pub), [], "the runner's own ledger verifies");
  assert.equal(A.ledgerIntegrity(w.p("no-ledger.jsonl"), w.keys.pub), null);
  assert.match(A.ledgerIntegrity(w.cfg.ledger, null).join(), /public key .* is not here/, "no key to check with is a failure, not a skip");
  assert.match(A.ledgerIntegrity(w.cfg.ledger, K2.pub).join(), /signature does not verify/);
  const auditOf = integrity => A.audit([{id: "x", file: "fx"}], {n: 10, seedHex: "ab", now: "2026-12-07T03:00:00.000Z", recheck: () => ({pass: true}), integrity}).report;
  assert.equal(auditOf([]).failures, 0); assert.equal(auditOf([]).ledgerIntegrity, "verified");
  {
    const forged = w.p("forged.jsonl"), lines = readLines(w.cfg.ledger);
    const e = JSON.parse(lines[1]); e.state = "refused";  // an edited line: its signature no longer verifies
    fs.writeFileSync(forged, [lines[0], JSON.stringify(e), ...lines.slice(2)].join("\n") + "\n");
    fs.copyFileSync(`${w.cfg.ledger}.head`, `${forged}.head`);
    const bad = A.ledgerIntegrity(forged, w.keys.pub);
    assert.match(bad.join(), /line 2: signature does not verify/); assert.match(bad.join(), /line 3: prev does not match/);
    const r = auditOf(bad);
    assert.equal(r.failures, 1); assert.equal(r.ledgerIntegrity, "failed");
    assert.match(r.results.find(x => x.id === "job-ledger").problems[0], /^job ledger: line 2: signature does not verify/);
    const cut = w.p("cut.jsonl");  // lines cut off the end: the chain alone looks whole, the anchor says otherwise
    fs.writeFileSync(cut, lines.slice(0, -2).join("\n") + "\n"); fs.copyFileSync(`${w.cfg.ledger}.head`, `${cut}.head`);
    assert.match(A.ledgerIntegrity(cut, w.keys.pub).join(), /lines were cut off/);
    const noHead = w.p("nohead.jsonl"); fs.copyFileSync(w.cfg.ledger, noHead);
    assert.match(A.ledgerIntegrity(noHead, w.keys.pub).join(), /anchor \(\.head\) is missing/);
  }

  // refused jobs: each writes its reason, and nothing runs
  const refusals = [
    [w.job("r-unknown", "t-copy", {sudo: true}), /unknown field "sudo"/],
    [w.job("r-noclass", "t-nope"), /not in rules\.yaml/],
    [w.job("r-off", "t-off"), /disabled: not yet/],
    [w.job("r-plan", "t-copy", {plan: "p-none"}), /not one of class t-copy's plans/],
    [w.job("r-outside", "t-copy", {inputs: [w.p("outside.txt")]}), /outside the class's read paths/],
    [w.job("r-param", "t-copy", {params: {x: "1"}}), /param x is not one the class declares/],
    [w.job("r-red", "t-red"), /tier RED is not covered/],
  ];
  for ( const [j, why] of refusals ) {
    const r = runJob(j, w.cfg);
    assert.equal(r.state, "refused", j.id); assert.match(r.reason, why, j.id);
    assert.deepEqual(w.states(j.id), ["refused"], `${j.id}: one refused line, nothing before it`);
    const line = new Ledger(w.cfg.ledger, w.keys).entries().entries.filter(e => e.id === j.id).at(-1);
    assert.match(line.reason, why); assert.match(line.jobSha256, /^[0-9a-f]{64}$/);
  }
  const plansCfg = {...w.cfg}; W(w.p("rules2.yaml"), JSON.stringify({...w.rules, classes: {...w.rules.classes, "t-copy": {...w.rules.classes["t-copy"], runner: {...w.rules.classes["t-copy"].runner, plans: ["p-none"]}}}}));
  plansCfg.rulesFile = w.p("rules2.yaml");
  assert.match(runJob(w.job("r-approval", "t-copy", {plan: "p-none"}), plansCfg).reason, /no full approval record/);
  const dup = runJob(ex1, w.cfg);
  assert.equal(dup.state, "refused"); assert.match(dup.reason, /already in the ledger/);
  assert.match(fs.readFileSync(path.join(w.cfg.proofs, "refused.jsonl"), "utf8"), /already in the ledger/);
  // a fault of the runner, not of the job: the job is held (tried again on the next drain), never refused for good
  assert.equal(runJob(ex1, {...w.cfg, keyFile: w.p("no-key")}).state, "held");
  assert.equal(runJob(w.job("r-nopub2", "t-copy"), {...w.cfg, publicKeyFile: w.p("no-pub")}).state, "held");
  assert.match(runJob(w.job("r-nopub", "t-copy"), {...w.cfg, publicKeyFile: w.p("no-pub")}).reason, /no committed public key/);
  W(w.p("other.pub"), K2.pub);
  assert.match(runJob(w.job("r-otherpub", "t-copy"), {...w.cfg, publicKeyFile: w.p("other.pub")}).reason, /does not match the committed public key/);
  assert.deepEqual(w.runs(), [ex1.id, ex2.id], "no refused job ran");

  // a cache hit: same class version, command and inputs as ex1; the command does not run
  const c = runJob(w.job("cache-1", "t-copy"), w.cfg);
  assert.equal(c.state, "passed"); assert.equal(c.cacheHit, true);
  assert.deepEqual(w.states("cache-1"), ["queued", "validated", "checked", "passed"]);
  assert.deepEqual(w.runs(), [ex1.id, ex2.id]);
  const cb = JSON.parse(fs.readFileSync(c.bundleFile, "utf8"));
  assert.equal(cb.runner.from, ex1.id); assert.deepEqual(V.verify(cb, w.verifyCtx()), []);
  // a changed input misses the cache
  fs.writeFileSync(w.p("in", "data.txt"), "hello again\n");
  assert.equal(runJob(w.job("cache-2", "t-copy"), w.cfg).cacheHit, false);
  // a spot audit never reads the cache
  const s = runJob(w.job("spot-1", "t-copy", {spotAudit: true}), w.cfg);
  assert.equal(s.state, "passed"); assert.equal(s.cacheHit, false);
  assert.deepEqual(w.runs().slice(-2), ["cache-2", "spot-1"]);

  // rollback: the job changes, adds and removes files, then a post-check fails
  const m = runJob(w.job("mess-1", "t-mess"), w.cfg);
  assert.equal(m.state, "failed"); assert.match(m.problems.join(), /post exited 1/);
  assert.equal(fs.readFileSync(w.p("state", "a.txt"), "utf8"), "A");
  assert.equal(fs.readFileSync(w.p("state", "b.txt"), "utf8"), "B");
  assert.equal(fs.existsSync(w.p("state", "new.txt")), false);
  const mb = JSON.parse(fs.readFileSync(m.bundleFile, "utf8"));
  assert.equal(mb.result, "fail"); assert.equal(mb.runner.rolledBack.removed.length, 1); assert.equal(mb.runner.rolledBack.rewritten.length, 2);
  assert.match(V.verify(mb, w.verifyCtx()).join(), /result is "fail"/);
  assert.deepEqual(w.states("mess-1"), ["queued", "validated", "running", "checked", "failed"]);

  // timeout: killed at the class's limit and failed
  const t = runJob(w.job("slow-1", "t-slow"), w.cfg);
  assert.equal(t.state, "failed"); assert.match(t.problems.join(), /killed after the class timeout of 1 s/);
  assert.deepEqual(w.states("slow-1"), ["queued", "validated", "running", "failed"]);
  assert.deepEqual(overdueJobs(new Ledger(w.cfg.ledger, w.keys).entries().entries, new Date(Date.now() + 864e5).toISOString()), [], "nothing is left unfinished");
});

test("drain takes every inbox job file once, runs them in name order, and moves each to done or refused", () => {
  const w = world(), inbox = w.p("inbox"), q = w.p("queue");
  W(path.join(inbox, "002-b.json"), JSON.stringify(w.job("q-b", "t-copy", {inputs: [w.p("in", "extra.txt")]})));
  W(path.join(inbox, "001-a.json"), JSON.stringify(w.job("q-a", "t-copy")));
  W(path.join(inbox, "003-bad.json"), "{not json");
  const res = drain(w.cfg);
  assert.deepEqual(res.map(r => [r.file, r.state]), [["001-a.json", "passed"], ["002-b.json", "passed"], ["003-bad.json", "refused"]]);
  assert.deepEqual(fs.readdirSync(inbox), [], "the inbox copies are gone");
  assert.deepEqual(fs.readdirSync(path.join(q, "taken")), []);
  assert.deepEqual(fs.readdirSync(path.join(q, "done")).sort(), ["001-a.json", "002-b.json"]);
  assert.deepEqual(fs.readdirSync(path.join(q, "refused")), ["003-bad.json"]);
  assert.deepEqual(drain(w.cfg), [], "nothing runs twice");
  W(path.join(inbox, "001-a.json"), JSON.stringify(w.job("q-a", "t-copy")));
  const again = drain(w.cfg);
  assert.equal(again[0].state, "refused"); assert.match(again[0].reason, /already in the ledger/);
  assert.equal(fs.readdirSync(path.join(q, "refused")).length, 2, "both names kept");
});

test("lock-down intake: the taken copy is a new file with the taken folder's rights, and the inbox copy is gone", {skip: process.platform !== "win32" && "folder rights are Windows ACLs"}, () => {
  const w = world(), inbox = w.p("inbox"), src = W(path.join(inbox, "j.json"), JSON.stringify(w.job("acl-1", "t-copy")));
  // an explicit right on the inbox file that the taken folder does not give: Everyone may read it
  const g = spawnSync("icacls", [src, "/grant", "*S-1-1-0:(R)"], {encoding: "utf8"});
  assert.equal(g.status, 0, g.stdout + g.stderr);
  assert.match(spawnSync("icacls", [src], {encoding: "utf8"}).stdout, /Everyone:\(R\)/);
  const ino = fs.statSync(src).ino;
  assert.deepEqual(intake(w.cfg).map(x => x.state), ["taken"]);
  const taken = w.p("queue", "taken", "j.json");
  assert.ok(!fs.existsSync(src), "the inbox copy is deleted");
  assert.notEqual(fs.statSync(taken).ino, ino, "a new file, not the inbox file renamed");
  assert.doesNotMatch(spawnSync("icacls", [taken], {encoding: "utf8"}).stdout, /Everyone/, "the inbox file's own rights did not come along");
});

test("lock-down intake: links, hard links and big files are left in the inbox, noted once, and nothing is written to the ledger", () => {
  const w = world(), inbox = w.p("inbox");
  W(w.p("elsewhere", "real.json"), JSON.stringify(w.job("ln-1", "t-copy")));
  fs.mkdirSync(inbox, {recursive: true});
  fs.linkSync(w.p("elsewhere", "real.json"), path.join(inbox, "hard.json"));
  W(path.join(inbox, "big.json"), JSON.stringify({...w.job("big-1", "t-copy"), why: "x".repeat(INBOX_MAX_BYTES)}));
  let sym = false; try { fs.symlinkSync(w.p("elsewhere"), path.join(inbox, "dir.json"), "junction"); sym = true; } catch {}
  const r1 = intake(w.cfg);
  assert.deepEqual(r1.filter(x => x.state === "left").map(x => x.file).sort(), ["big.json", ...(sym ? ["dir.json"] : []), "hard.json"].sort());
  assert.match(r1.find(x => x.file === "hard.json").reason, /2 hard links/);
  assert.match(r1.find(x => x.file === "big.json").reason, /over the 65536 byte limit/);
  intake(w.cfg);
  const notes = readLines(w.p("proofs", "refused.jsonl")).map(l => JSON.parse(l));
  assert.equal(notes.length, sym ? 3 : 2, "each left file is noted once, not on every drain");
  assert.ok(fs.existsSync(path.join(inbox, "hard.json")) && fs.existsSync(path.join(inbox, "big.json")), "left where they are");
  assert.deepEqual(readLines(w.cfg.ledger), [], "no ledger line");
});

test("lock-down: a bad job writes nothing to the outbox and one refused line; a waiting job stays in taken; a job left unfinished by a crash is not run again", () => {
  const w = world(), at = "2026-12-05T12:00:00.000Z", clock = {now: () => at};
  // Main is unhealthy, so a good job would move to the outbox; the bad one must not
  const cfg = {...w.cfg, healthDir: w.p("health"), outbox: w.p("outbox"), waitingFile: w.p("waiting.json")};
  const reading = (pc, o = {}) => ({schema: 1, pc, at: new Date(Date.parse(at) - 30 * 60000).toISOString(), drives: [{drive: "D:", freeGb: 900}], ram: {usedPct: 40}, gpu: null, tasks: [], links: {}, offSwitches: [], queue: 0, ...o});
  W(w.p("health", "main.json"), JSON.stringify(reading("main")));
  W(w.p("inbox", "bad.json"), JSON.stringify(w.job("bad-1", "t-copy", {sudo: true})));
  W(w.p("inbox", "wait.json"), JSON.stringify(w.job("wait-1", "t-copy")));
  const d = drain(cfg, clock);
  assert.deepEqual(d.map(x => [x.file, x.state]), [["bad.json", "refused"], ["wait.json", "waiting"]]);
  assert.ok(!fs.existsSync(w.p("outbox")), "no outbox file");
  assert.deepEqual(w.states("bad-1"), ["refused"]);
  assert.deepEqual(w.states("wait-1"), [], "waiting writes no ledger line");
  assert.deepEqual(fs.readdirSync(w.p("queue", "taken")), ["wait.json"], "the waiting job stays in taken, never back in the inbox");
  assert.ok(!fs.existsSync(w.p("inbox", "wait.json")));
  // a crash: a queued line and no end line, and the file still in taken
  new Ledger(cfg.ledger, w.keys).append("crash-1", "queued", {jobSha256: "0".repeat(64), class: "t-copy"}, at);
  W(w.p("queue", "taken", "crash.json"), JSON.stringify(w.job("crash-1", "t-copy")));
  const d2 = drain({...cfg, healthDir: undefined}, clock);
  const c = d2.find(x => x.file === "crash.json");
  assert.equal(c.state, "unfinished"); assert.match(c.reason, /drain closes it once its time limit passes/);
  assert.deepEqual(w.states("crash-1"), ["queued"], "no refused line for it while it is inside its limit");
  assert.ok(fs.existsSync(w.p("queue", "done", "crash.json")));
  // two hours on, past its limit: the next drain closes it with one terminal line carrying a failed verdict
  drain({...cfg, healthDir: undefined}, {now: () => "2026-12-05T14:00:00.000Z"});
  assert.deepEqual(w.states("crash-1"), ["queued", "refused"]);
  const closed = new Ledger(cfg.ledger, w.keys).entries().entries.at(-1);
  assert.equal(closed.verdict.pass, false); assert.match(closed.reason, /closed by the runner: unfinished \(queued\)/);
  assert.equal(overdueJobs(new Ledger(cfg.ledger, w.keys).entries().entries, "2026-12-05T15:00:00.000Z", {defaultSec: 3600}).length, 0, "nothing stays open");
  assert.deepEqual(A.ledgerUnverified(cfg.ledger), [], "the spot audit sees no unverified job");
  // a runner fault holds a job in taken; it runs once the fault is gone
  W(w.p("inbox", "hold.json"), JSON.stringify(w.job("hold-1", "t-copy")));
  assert.deepEqual(drain({...cfg, healthDir: undefined, keyFile: w.p("no-key")}, clock).map(x => [x.file, x.state]), [["hold.json", "held"]]);
  assert.ok(fs.existsSync(w.p("queue", "taken", "hold.json")));
  assert.equal(drain({...cfg, healthDir: undefined}, clock).find(x => x.file === "hold.json").state, "passed");
});

test("every bundle the runner writes gets a verdict file from proof.mjs verify", () => {
  const w = world();
  const r = runJob(w.job("vf-1", "t-copy"), {...w.cfg, verifyBundles: true});
  assert.equal(r.state, "passed");
  const vf = r.bundleFile.replace(/\.json$/, ".verdict.json");
  assert.equal(r.verifier.verdictFile, vf);
  const v = JSON.parse(fs.readFileSync(vf, "utf8"));
  assert.equal(v.bundleSha256, crypto.createHash("sha256").update(fs.readFileSync(r.bundleFile)).digest("hex"), "the verdict is for this very bundle");
});

test("review fixes: duplicate plan ids, the wrong PC, a repo path's tier, an error mid-job and a forged cache bundle", () => {
  const w = world();
  // a second file with the same plan id is refused, never picked by file order
  W(w.p("plans", "0-shadow.json"), JSON.stringify({...w.plan, approval: {...w.plan.approval, allowsRed: ["action reboot"]}}));
  assert.match(runJob(w.job("dup-plan", "t-copy"), w.cfg).reason, /plan id p-ok is in more than one file/);
  fs.rmSync(w.p("plans", "0-shadow.json"));
  // a job for another PC
  assert.match(runJob(w.job("wrong-pc", "t-copy", {pc: "secondary"}), w.cfg).reason, /for the secondary PC, and this runner is on the main PC/);
  // a write inside a repo checkout is judged by the repo's own path rules: registry/autonomy.yaml is RED
  const rp = runJob(w.job("repo-write", "t-repo"), w.cfg);
  assert.equal(rp.state, "refused"); assert.match(rp.reason, /tier RED .*changes registry\/autonomy\.yaml/);
  // an error after the command ran (the threshold file is a folder) still rolls back and finishes the job
  const br = runJob(w.job("broken-1", "t-broken"), w.cfg);
  assert.equal(br.state, "failed"); assert.match(br.problems.join(), /runner error: .*EISDIR/);
  assert.equal(fs.readFileSync(w.p("state", "a.txt"), "utf8"), "A");
  assert.deepEqual(w.states("broken-1"), ["queued", "validated", "running", "failed"]);
  // a cached verdict whose bundle file was swapped is not reused: the command runs again
  const first = runJob(w.job("cache-a", "t-copy"), w.cfg);
  const other = runJob(w.job("cache-b", "t-copy", {spotAudit: true}), w.cfg);
  fs.copyFileSync(first.bundleFile, other.bundleFile);  // the spot audit's fresh run holds the newest verdict for the key
  const again = runJob(w.job("cache-c", "t-copy"), w.cfg);
  assert.equal(again.cacheHit, false); assert.equal(again.state, "passed");
  assert.deepEqual(w.runs().slice(-3), ["cache-a", "cache-b", "cache-c"]);
});

test("a timeout ends the command's own children too, before the rollback", {skip: process.platform !== "win32" && "the runner's process-tree kill is for Windows"}, async () => {
  const w = world();
  const t = runJob(w.job("tree-1", "t-tree"), w.cfg);
  assert.equal(t.state, "failed"); assert.match(t.problems.join(), /killed after the class timeout/);
  await new Promise(res => setTimeout(res, 5000));
  assert.equal(fs.existsSync(w.p("state", "late.txt")), false, "the grandchild was stopped and wrote nothing after the rollback");
});

test("make-key writes an Ed25519 pair the runner accepts, never overwrites one, and proof.mjs reads only the committed public key", async () => {
  const {makeKey} = await import("../autonomy/runner/ops/make-key.mjs");
  const {loadKeys, keyIdOf, readKey} = await import("../autonomy/runner/bundle.mjs");
  const d = tmp(), priv = path.join(d, "k", "runner.key"), pub = path.join(d, "runner-ed25519.pub");
  const id = makeKey(priv, pub);
  assert.match(id, /^[0-9a-f]{16}$/);
  const keys = loadKeys(priv);
  assert.equal(keyIdOf(keys.pub), keyIdOf(readKey(pub)), "the public key file belongs to the private key");
  assert.match(fs.readFileSync(priv, "utf8"), /BEGIN PRIVATE KEY/); assert.doesNotMatch(fs.readFileSync(pub, "utf8"), /PRIVATE/);
  const before = fs.readFileSync(priv, "utf8");
  assert.throws(() => makeKey(priv, path.join(d, "other.pub")), /already exists/);
  assert.equal(fs.readFileSync(priv, "utf8"), before, "an existing key is left as it was");
  assert.ok(!fs.existsSync(path.join(d, "other.pub")));
  assert.equal(V.RUNNER_PUB, path.join(V.ROOT, "registry", "keys", "runner-ed25519.pub"));
  const ctx = await V.defaultCtx();
  assert.equal(ctx.runnerKey, readKey(V.RUNNER_PUB), "proof.mjs checks with the committed public key and nothing else");
});

// ---------- step 6: the fresh-reading gate, moves and rejoin ----------
test("the health gate: no job starts on an unhealthy PC; it moves to the healthiest allowed PC, or waits and runs once the PC rejoins", async () => {
  const H = await import("../autonomy/health.mjs");
  const w = world(), at = "2026-12-05T12:00:00.000Z", clock = {now: () => at};
  const ago = min => new Date(Date.parse(at) - min * 60000).toISOString();
  const reading = (pc, o = {}) => ({schema: 1, pc, at: ago(2), drives: [{drive: "D:", freeGb: 900}], ram: {usedPct: 40}, gpu: null, tasks: [], links: {}, offSwitches: [], queue: 0, ...o});
  const put = (pc, r) => W(w.p("health", `${pc}.json`), JSON.stringify(r));
  // two more classes: one that may move to any PC, and a book-text one that may run only on Main
  const rules = JSON.parse(fs.readFileSync(w.cfg.rulesFile, "utf8"));
  rules.classes["t-move"] = structuredClone(rules.classes["t-copy"]); Object.assign(rules.classes["t-move"].runner, {pcs: ["main", "new", "secondary"], cache: false,
    examples: [1, 2].map(n => ({schema: 1, id: `ex-t-move-${n}`, class: "t-move", plan: PLAN, pc: "main"}))});
  rules.classes["t-book"] = structuredClone(rules.classes["t-move"]); Object.assign(rules.classes["t-book"].runner, {pcs: undefined, actions: ["book-text"],
    examples: [1, 2].map(n => ({schema: 1, id: `ex-t-book-${n}`, class: "t-book", plan: PLAN, pc: "main"}))});
  fs.writeFileSync(w.cfg.rulesFile, JSON.stringify(rules, null, 1));
  assert.deepEqual(classProblems("t-move", rules.classes["t-move"], {jobSchema: loadJobSchema()}), []);
  const bad = structuredClone(rules.classes["t-book"]); bad.runner.pcs = ["new"];
  assert.match(classProblems("t-book", bad, {jobSchema: loadJobSchema()}).join(), /book-text class runs on Main only/);
  const cfg = {...w.cfg, healthDir: w.p("health"), outbox: w.p("outbox"), waitingFile: w.p("status", "waiting.json")};

  // Main's reading is stale: the movable job goes to the healthiest allowed PC, with a "moved" ledger line
  put("main", reading("main", {at: ago(30)})); put("new", reading("new", {queue: 3})); put("secondary", reading("secondary", {queue: 1}));
  const m = runJob(w.job("mv-1", "t-move", {why: "test"}), cfg, clock);
  assert.equal(m.state, "moved"); assert.equal(m.to, "secondary");
  assert.deepEqual(w.states("mv-1"), ["queued", "moved"]);
  const last = new Ledger(cfg.ledger, w.keys).entries().entries.at(-1);
  assert.equal(last.from, "main"); assert.equal(last.to, "secondary"); assert.match(last.why, /reading is 30 min old, over 10/);
  const sent = JSON.parse(fs.readFileSync(w.p("outbox", "secondary", "mv-1.json"), "utf8"));
  assert.equal(sent.pc, "secondary"); assert.match(sent.why, /^test \| moved from main to secondary at /);
  assert.deepEqual(validate(sent, loadJobSchema()), [], "the moved job file is still a valid job, so the other PC's runner takes it");
  assert.deepEqual(w.runs(), [], "nothing ran on the unhealthy PC");
  assert.deepEqual(A.ledgerUnverified(cfg.ledger), [], "a moved job is finished here, not an unverified one");

  // the book-text job may not leave Main: it waits in the queue with no ledger line
  W(w.p("inbox", "bk-1.json"), JSON.stringify(w.job("bk-1", "t-book")));
  W(w.p("inbox", "mv-2.json"), JSON.stringify(w.job("mv-2", "t-move")));
  const d1 = drain(cfg, clock);
  assert.deepEqual(d1.map(x => [x.file, x.state]), [["bk-1.json", "waiting"], ["mv-2.json", "moved"]]);
  assert.match(d1[0].reason, /^main fails its health gate \(the reading is 30 min old, over 10\); its class may run only on main$/);
  assert.ok(fs.existsSync(w.p("queue", "taken", "bk-1.json")), "the waiting job stays in taken");
  assert.deepEqual(w.states("bk-1"), [], "waiting writes no ledger line, so the id is still free");
  assert.deepEqual(JSON.parse(fs.readFileSync(cfg.waitingFile, "utf8")).waiting.map(x => x.id), ["bk-1"]);

  // every other PC is unhealthy too: the movable job waits as well
  put("secondary", reading("secondary", {ram: {usedPct: 99}})); put("new", reading("new", {drives: [{drive: "D:", freeGb: 1}]}));
  assert.equal(runJob(w.job("mv-3", "t-move"), cfg, clock).state, "waiting");

  // Main comes back healthy: it rejoins on its own, and the waiting job runs on the next drain
  put("main", reading("main"));
  const d2 = drain(cfg, clock);
  assert.deepEqual(d2.map(x => [x.file, x.state]), [["bk-1.json", "passed"]], "it ran on Main once Main was healthy");
  assert.equal(w.states("bk-1")[0], "queued");
  assert.deepEqual(JSON.parse(fs.readFileSync(cfg.waitingFile, "utf8")).waiting, []);
  assert.equal(runJob(w.job("mv-4", "t-move"), cfg, clock).state, "passed", "a healthy Main runs a movable job itself");

  // a missing health block is refused with its reason, never treated as healthy
  const noHealth = {...rules}; delete noHealth.health; fs.writeFileSync(w.p("rules-nohealth.yaml"), JSON.stringify(noHealth));
  assert.match(runJob(w.job("mv-5", "t-move"), {...cfg, rulesFile: w.p("rules-nohealth.yaml")}, clock).reason, /health limits cannot be read/);
  assert.equal(H.allowedPcs(rules.classes["t-book"].runner)[0], "main");
});
