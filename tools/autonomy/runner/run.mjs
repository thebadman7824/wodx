#!/usr/bin/env node
/**
 * The WoDX job runner (4 Dec 2026 autonomy plan, step 1). It runs only job classes with a runner block in
 * registry/autonomy.yaml (see classes.mjs), each a fixed command with no shell, and writes the job's proof bundle
 * itself, signed with the runner's Ed25519 key (bundle.mjs), so a passing bundle for a runner class cannot come from
 * anyone else; it refuses every job until its key matches the public key committed at registry/keys/runner-ed25519.pub.
 *
 * One job, in order:
 *   1. queued: the job file is read and its id taken (a file with no usable id, or an id already in the ledger, is
 *      refused into <proofs>/refused.jsonl, since the ledger cannot hold it).
 *   2. validated or refused: the job file against job.schema.json (unknown fields refused); the class is listed, has a
 *      runner block, is enabled and well formed; the plan is in the class's plans, exists and carries a full approval
 *      record; params fit the class; every input is a file under the class's read paths; the tier the tier script
 *      gives (registry tiers, the plan, the GREEN suspension) is covered by the plan. Every refusal writes its reason.
 *   3. cache: when the class allows it (only a class that writes nothing outside {out}) and the job is not a spot audit,
 *      a passing signed verdict with the same key (class version, filled command, input hashes) whose bundle still
 *      verifies is reused: validated > checked > passed, no command runs and nothing on disk changes.
 *   4. running: every file under the write paths goes into the store (the snapshot); the command runs with
 *      WODX_JOB_ID set, killed at the class timeout.
 *   5. checked: every post-check runs; outputs are the files in the job's {out} folder and those new or changed under
 *      the write paths. It passes when every exit is 0, the outputs reach minOutputs and the threshold holds.
 *   6. passed, or failed: a failed job's write paths are put back from the snapshot (and the class's undo runs).
 *      Either way the runner writes the signed schema 2 bundle, and the ledger's last line carries the verdict and the
 *      time from queued to verdict.
 *
 *   node tools/autonomy/runner/run.mjs run <job.json>        exit 0 passed, 1 failed, 3 refused
 *   node tools/autonomy/runner/run.mjs drain [<queue folder>]  runs every *.json in the queue (config "queue") in name
 *                                                          order, moving each to <queue>/done/ (exit 1 when any failed)
 *   node tools/autonomy/runner/run.mjs classes               checks every runner class in the rules; exit 1 on a fault
 *   node tools/autonomy/runner/run.mjs overdue               unfinished jobs past their timeout; exit 1 when any
 */
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {validate, loadJobSchema} from "./schema.mjs";
import {classProblems, paramProblems, fill, fillAll} from "./classes.mjs";
import {Ledger, overdueJobs, readLines, verifyLedger, readAnchor} from "./ledger.mjs";
import {Store, cacheKey, saveVerdict, findVerdict, snapshot, changesSince, restore, filesUnder, inside, normal, sha256} from "./store.mjs";
import {signBundle, signatureProblems} from "./bundle.mjs";
import {loadKeys, readKey, keyIdOf} from "./bundle.mjs";
import {classify, loadState} from "../tier.mjs";
import {loadHealthLimits, readReadings, gate, healthiestAllowed, allowedPcs} from "../health.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../..");
export const RUNNER_VERSION = 1;
export const CONFIG_FILE = path.join(HERE, "config.json");

/** The runner's settings: config.json (or WODX_RUNNER_CONFIG), with WODX_RUNNER_KEY over keyFile, plus the rules file
 * and plan folders of this checkout. Tests pass their own. */
export function loadConfig(file = process.env.WODX_RUNNER_CONFIG ?? CONFIG_FILE) {
  const c = JSON.parse(fs.readFileSync(file, "utf8"));
  return {rulesFile: path.join(ROOT, "registry", "autonomy.yaml"), planDirs: [path.join(ROOT, "registry", "plans"), path.join(ROOT, "registry", "standing-plans")],
    publicKeyFile: path.join(ROOT, "registry", "keys", "runner-ed25519.pub"), stateFiles: undefined, ...c, keyFile: process.env.WODX_RUNNER_KEY ?? c.keyFile};
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/;
/** The plan with this id. Two files with the same id are refused, never resolved by file order. */
function findPlan(id, dirs) {
  const hits = [];
  for ( const d of dirs ) {
    if ( !fs.existsSync(d) ) continue;
    for ( const f of fs.readdirSync(d).filter(f => f.endsWith(".json")).sort() ) {
      const file = path.join(d, f);
      try { const buf = fs.readFileSync(file), p = JSON.parse(buf.toString("utf8")); if ( p.id === id ) hits.push({plan: p, file, sha: sha256(buf)}); } catch {}
    }
  }
  if ( hits.length > 1 ) return {duplicate: hits.map(h => h.file)};
  return hits[0] ?? null;
}

/** Windows: spawnSync's timeout ends only the direct child, so its children (a script's node or python) would keep
 * writing while the runner rolls back. This ends every process whose parent chain leads to `pid`. */
function killTree(pid) {
  if ( process.platform !== "win32" || !pid ) return;
  const ps = `$all = Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId; $kill = @(${Number(pid)}); $i = 0; while ($i -lt $kill.Count) { $p = $kill[$i]; $kill += @($all | Where-Object { $_.ParentProcessId -eq $p } | ForEach-Object { $_.ProcessId }); $i++ }; $kill | Select-Object -Skip 1 | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }`;
  spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], {windowsHide: true, timeout: 30000});
}

/** A write path as the tier rules see it: a path inside a checkout of the repo becomes repo-relative, so the RED and
 * AMBER path rules (registry/**, tools/autonomy/** ...) apply to it; any other path stays absolute. */
function tierPath(p, repoRoots) {
  const n = normal(p);
  for ( const r of repoRoots ) { const b = normal(r); if ( n.startsWith(b + "/") ) return path.relative(path.resolve(r), path.resolve(p)).replace(/\\/g, "/"); }
  return p.replace(/\\/g, "/");
}
const approvalProblem = p => { const a = p?.approval; return a?.by && /^cmsg_/.test(a.messageId ?? "") && ISO.test(a.at ?? "") && String(a.words ?? "").trim() ? null : "has no full approval record (by, messageId, at, words)"; };

function exec(argv, {cwd, env, timeoutSec, log, stdoutTo}) {
  const t0 = Date.now();
  const r = spawnSync(argv[0], argv.slice(1), {cwd, env, timeout: timeoutSec * 1000, windowsHide: true, maxBuffer: 256 * 1024 * 1024, shell: false});
  const timedOut = r.error?.code === "ETIMEDOUT" || (r.signal && Date.now() - t0 >= timeoutSec * 1000 - 50);
  if ( timedOut ) killTree(r.pid);
  const exit = timedOut ? 124 : r.error ? 127 : r.status ?? 1;
  const out = r.stdout ?? Buffer.alloc(0), err = r.stderr ?? Buffer.alloc(0);
  fs.mkdirSync(path.dirname(log), {recursive: true});
  fs.writeFileSync(log, Buffer.concat([Buffer.from(`$ ${JSON.stringify(argv)}\n# cwd ${cwd ?? "(runner's)"}\n# exit ${exit}${timedOut ? ` (killed after ${timeoutSec} s)` : ""}${r.error && !timedOut ? ` (${r.error.message})` : ""}\n--- stdout\n`), out, Buffer.from("\n--- stderr\n"), err]));
  if ( stdoutTo ) { fs.mkdirSync(path.dirname(stdoutTo), {recursive: true}); fs.writeFileSync(stdoutTo, out); }
  return {exit, timedOut, ms: Date.now() - t0};
}

function thresholdProblem(t, vars) {
  if ( t.kind === "exit" ) return null;
  const file = fill(t.file, vars);
  if ( !fs.existsSync(file) ) return `threshold file ${file} is missing`;
  const text = fs.readFileSync(file, "utf8");
  if ( t.kind === "regex" ) return new RegExp(t.pattern, "u").test(text) ? null : `threshold: ${file} does not match ${t.pattern}`;
  let v; try { v = t.field.split(".").reduce((o, k) => o?.[k], JSON.parse(text)); } catch { return `threshold file ${file} is not JSON`; }
  if ( typeof v !== "number" ) return `threshold: ${t.field} in ${file} is not a number`;
  if ( t.min !== undefined && v < t.min ) return `threshold: ${t.field} is ${v}, under ${t.min}`;
  if ( t.max !== undefined && v > t.max ) return `threshold: ${t.field} is ${v}, over ${t.max}`;
  return null;
}

/** Runs one job (a file path or a parsed job). Returns {id, state, reason?, bundleFile?, cacheHit?}. */
export function runJob(jobIn, cfg, {now = () => new Date().toISOString()} = {}) {
  const keys = loadKeys(cfg.keyFile), committed = readKey(cfg.publicKeyFile);
  const proofsRefused = path.join(cfg.proofs, "refused.jsonl");
  const early = (reason, id = null, raw = null) => {
    fs.mkdirSync(cfg.proofs, {recursive: true});
    fs.appendFileSync(proofsRefused, JSON.stringify({at: now(), id, jobSha256: raw ? sha256(raw) : null, reason}) + "\n");
    return {id, state: "refused", reason};
  };
  let raw = null, job;
  if ( typeof jobIn === "string" ) {
    try { raw = fs.readFileSync(jobIn); job = JSON.parse(raw.toString("utf8")); } catch (e) { return early(`the job file is not readable JSON: ${e.message}`, null, raw); }
  } else { job = jobIn; raw = Buffer.from(JSON.stringify(jobIn)); }
  if ( !keys ) return early(`no runner key at ${cfg.keyFile}; the runner signs nothing without it`, job?.id ?? null, raw);
  if ( !committed ) return early(`no committed public key at ${cfg.publicKeyFile}, so nobody could check what the runner signs`, job?.id ?? null, raw);
  if ( keyIdOf(committed) !== keyIdOf(keys.pub) ) return early(`the runner's key does not match the committed public key ${cfg.publicKeyFile}`, job?.id ?? null, raw);
  const id = job?.id;
  if ( typeof id !== "string" || !/^[a-z0-9][a-z0-9._-]{2,80}$/.test(id) ) return early("the job has no usable id", null, raw);
  const ledger = new Ledger(cfg.ledger, keys);
  let entries;
  try { entries = ledger.entries().entries; } catch (e) { return early(e.message, id, raw); }
  if ( entries.some(e => e.id === id) ) return early(`job id ${id} is already in the ledger; ids are never reused`, id, raw);

  // 1b. the fresh-reading gate (step 6): no job starts on a PC whose health reading is stale or over a limit. Its job
  // moves to the healthiest other PC allowed to run its class (written to <outbox>/<pc>/, a "moved" ledger line), or,
  // when none is allowed and healthy, waits in the queue with no ledger line, so it runs here once this PC is healthy
  if ( cfg.healthDir ) {
    let limits, rules0;
    try { rules0 = JSON.parse(fs.readFileSync(cfg.rulesFile, "utf8")); limits = loadHealthLimits(rules0); } catch (e) { return early(`the health limits cannot be read: ${e.message}`, id, raw); }
    const here = cfg.pc ?? "main", at = now(), readings = readReadings(cfg.healthDir);
    const g = gate(readings[here] ?? null, limits, at);
    if ( !g.ok ) {
      const r0 = rules0.classes?.[job.class]?.runner;
      const others = r0 ? allowedPcs(r0).filter(p => p !== here) : [];
      const t = !r0 ? {pc: null, why: "its class is not one the runner runs"} : !others.length ? {pc: null, why: `its class may run only on ${here}`}
        : healthiestAllowed(readings, others, limits, at);
      if ( !t.pc || !cfg.outbox ) return {id, state: "waiting", reason: `${here} fails its health gate (${g.why}); ${t.pc ? "no outbox is configured" : t.why}`};
      const q = ledger.append(id, "queued", {jobSha256: sha256(raw), class: job.class ?? null}, at);
      const why = `moved from ${here} to ${t.pc} at ${at}: ${g.why}`;
      const moved = {...job, pc: t.pc, why: `${job.why ? `${job.why} | ` : ""}${why}`.slice(-500)};
      const file = path.join(cfg.outbox, t.pc, `${id}.json`);
      fs.mkdirSync(path.dirname(file), {recursive: true});
      fs.writeFileSync(file, JSON.stringify(moved, null, 1) + "\n");
      ledger.append(id, "moved", {from: here, to: t.pc, why: g.why, outbox: file, verdictAt: now(), queueToVerdictMs: Date.parse(now()) - Date.parse(q.at)}, now());
      return {id, state: "moved", to: t.pc, reason: why};
    }
  }

  const queued = ledger.append(id, "queued", {jobSha256: sha256(raw), class: job.class ?? null}, now());
  const refuse = reason => { ledger.append(id, "refused", {reason, verdictAt: now(), queueToVerdictMs: Date.parse(now()) - Date.parse(queued.at)}, now()); return {id, state: "refused", reason}; };

  // 2. validation
  const schemaProblems = validate(job, loadJobSchema());
  if ( schemaProblems.length ) return refuse(`the job file fails job.schema.json: ${schemaProblems.join("; ")}`);
  const rulesBuf = fs.readFileSync(cfg.rulesFile), rules = JSON.parse(rulesBuf.toString("utf8"));
  const cls = rules.classes?.[job.class];
  if ( !cls ) return refuse(`job class ${job.class} is not in ${path.basename(cfg.rulesFile)}`);
  if ( !cls.runner ) return refuse(`job class ${job.class} has no runner block, so the runner does not run it`);
  const r = cls.runner;
  const cp = classProblems(job.class, cls, {jobSchema: loadJobSchema()});
  if ( cp.length ) return refuse(`the class definition is faulty: ${cp.join("; ")}`);
  if ( !r.enabled ) return refuse(`job class ${job.class} is disabled: ${r.why}`);
  if ( !r.plans.includes(job.plan) ) return refuse(`plan ${job.plan} is not one of class ${job.class}'s plans (${r.plans.join(", ")})`);
  const found = findPlan(job.plan, cfg.planDirs);
  if ( !found ) return refuse(`plan ${job.plan} is not in the plan folders`);
  if ( found.duplicate ) return refuse(`plan id ${job.plan} is in more than one file (${found.duplicate.join(", ")})`);
  const ap = approvalProblem(found.plan);
  if ( ap ) return refuse(`plan ${job.plan} ${ap}`);
  const here = cfg.pc ?? "main";
  if ( job.pc !== here ) return refuse(`the job is for the ${job.pc} PC, and this runner is on the ${here} PC`);
  const pp = paramProblems(r, job.params ?? {});
  if ( pp.length ) return refuse(pp.join("; "));
  const outDir = path.join(cfg.outputs, id, "out");
  const vars = {...(job.params ?? {}), node: process.execPath, out: outDir};
  let argv, readRoots, writeRoots, fixedInputs, cwd;
  try { argv = fillAll(r.argv, vars); readRoots = fillAll(r.read, vars); writeRoots = fillAll(r.write, vars); fixedInputs = fillAll(r.inputs, vars); cwd = r.cwd ? fill(r.cwd, vars) : undefined; }
  catch (e) { return refuse(e.message); }
  const inputPaths = [...fixedInputs, ...(job.inputs ?? [])].map(p => path.resolve(cwd ?? ".", p));
  for ( const p of job.inputs ?? [] ) if ( !inside(path.resolve(cwd ?? ".", p), readRoots) ) return refuse(`input ${p} is outside the class's read paths`);
  for ( const p of inputPaths ) if ( !fs.existsSync(p) || !fs.statSync(p).isFile() ) return refuse(`input ${p} is not a file`);
  const repoRoots = cfg.repoRoots ?? [ROOT, "D:/WoDX/pcq/repo"];
  const change = {actions: r.actions, files: writeRoots.map(p => ({path: tierPath(p, repoRoots), status: "M", added: 0, removed: 0}))};
  const tier = classify(change, {rules, plan: found.plan, state: loadState(cfg.stateFiles)});
  if ( !tier.covered ) return refuse(`tier ${tier.tier} is not covered by plan ${job.plan}: needs ${tier.needs} (${tier.rules.map(x => x.rule).join("; ")})`);

  const store = new Store(cfg.store);
  const inputs = inputPaths.map(p => ({path: p, sha256: store.putFile(p)}));
  // the key holds the command with {out} unfilled: each job has its own output folder, which must not split the key
  const ckey = cacheKey({classVersion: `${job.class}@${r.version}`, argv: fillAll(r.argv, {...vars, out: "{out}"}), inputs});
  // the whole job's limit: the command, each check and the undo each get the class timeout, plus a minute for the runner
  const jobLimit = r.timeoutSec * (1 + r.checks.length + (r.undo ? 1 : 0)) + 60;
  ledger.append(id, "validated", {class: job.class, plan: job.plan, tier: tier.tier, timeoutSec: jobLimit, cacheKey: ckey}, now());

  const month = now().slice(0, 7), bdir = path.join(cfg.proofs, month), logDir = path.join(bdir, "logs", id);
  const bundleFile = path.join(bdir, `${id}.json`);
  const base = {schema: 2, id, class: job.class, tier: tier.tier, plan: job.plan, pc: job.pc, decisionsRead: [], pagesOpened: [],
    rulesSha256: sha256(rulesBuf), planSha256: found.sha, job: {actions: r.actions, paths: change.files.map(f => f.path)}, writtenBy: "runner"};
  const finish = (bundle, state, extra = {}) => {
    const verdictAt = now(), ms = Date.parse(verdictAt) - Date.parse(queued.at);
    bundle.runner = {...bundle.runner, queuedAt: queued.at, verdictAt, queueToVerdictMs: ms};
    const signed = signBundle(bundle, keys);
    fs.mkdirSync(bdir, {recursive: true});
    const text = JSON.stringify(signed, null, 1) + "\n";
    fs.writeFileSync(bundleFile, text);
    const verdict = {pass: state === "passed", bundle: bundleFile, bundleSha256: sha256(text), problems: extra.problems ?? []};
    ledger.append(id, state, {verdict, queueToVerdictMs: ms, verdictAt}, verdictAt);
    if ( verdict.pass && r.cache && !extra.cacheHit ) saveVerdict(store, ckey, {pass: true, job: id, bundle: bundleFile, bundleSha256: verdict.bundleSha256, outputs: signed.outputs, at: verdictAt}, keys);
    return {id, state, bundleFile, cacheHit: !!extra.cacheHit, problems: verdict.problems, queueToVerdictMs: ms};
  };

  // 3. cache
  if ( r.cache && !job.spotAudit ) {
    const {verdict} = findVerdict(store, ckey, keys.pub);
    let earlier = null;
    // the bundle must be the very one the signed verdict names (its hash), for this job's key
    try { const text = verdict ? fs.readFileSync(verdict.bundle) : null; earlier = text && sha256(text) === verdict.bundleSha256 ? JSON.parse(text.toString("utf8")) : null; } catch {}
    if ( earlier && !signatureProblems(earlier, keys.pub).length && earlier.result === "pass" && earlier.id === verdict.job && earlier.runner?.cacheKey === ckey ) {
      ledger.append(id, "checked", {cache: ckey, from: earlier.id}, now());
      const {signature, ...prev} = earlier;
      const started = now();
      return finish({...prev, ...base, started, ended: now(), result: "pass", inputs: prev.inputs, outputs: prev.outputs, checks: prev.checks, claims: prev.claims,
        report: `${prev.report}\nReused the passing verdict of job ${earlier.id} (same cache key) [V] signed cache entry`,
        runner: {...prev.runner, version: RUNNER_VERSION, cacheHit: true, from: earlier.id, cacheKey: ckey}}, "passed", {cacheHit: true});
    }
  }

  // 4. snapshot and run
  let snap;
  try { snap = snapshot(store, writeRoots, {maxBytes: cfg.maxSnapshotBytes}); } catch (e) { return refuse(`no snapshot, so the job does not run: ${e.message}`); }
  fs.rmSync(outDir, {recursive: true, force: true}); fs.mkdirSync(outDir, {recursive: true});
  const started = now();
  ledger.append(id, "running", {argv, snapshotFiles: snap.files.length}, started);
  const env = {...process.env, WODX_JOB_ID: id, WODX_RUNNER_OUT: outDir};
  const checks = [], problems = [];
  let outputs = [], deleted = [], rolledBack = null, cmd = {exit: null};
  const run = (name, a, stdoutTo) => {
    const log = path.join(logDir, `${name}.log`);
    const x = exec(a, {cwd, env, timeoutSec: r.timeoutSec, log, stdoutTo: stdoutTo ? fill(stdoutTo, vars) : null});
    checks.push({name, command: a.join(" "), exit: x.exit, log, logSha256: sha256(fs.readFileSync(log))});
    if ( x.exit !== 0 ) problems.push(`${name} exited ${x.exit}${x.timedOut ? ` (killed after the class timeout of ${r.timeoutSec} s)` : ""}`);
    return x;
  };
  // Any error from here on (a file held open, a lock, an unreadable threshold file) fails the job the same way a
  // failed check does: rolled back, bundle written, ledger finished. It never leaves the job at "running".
  try {
    cmd = run("command", argv, r.stdoutTo);
    if ( !cmd.timedOut && cmd.exit !== 127 ) for ( const c of r.checks ) run(c.name, fillAll(c.argv, vars), c.stdoutTo);
    // 5. outputs and threshold
    const ch = changesSince(snap); deleted = ch.deleted;
    const outFiles = filesUnder(outDir).filter(f => !ch.changed.some(c => c.path === f));
    outputs = [...outFiles.map(f => ({path: f, sha256: store.putFile(f)})), ...ch.changed.map(c => ({path: c.path, sha256: store.putFile(c.path)}))];
    if ( outputs.length < r.minOutputs ) problems.push(`${outputs.length} outputs, under the class minimum of ${r.minOutputs}`);
    const tp = problems.length ? null : thresholdProblem(r.threshold, vars);
    if ( tp ) problems.push(tp);
    if ( !cmd.timedOut ) ledger.append(id, "checked", {pass: !problems.length, problems, outputs: outputs.length}, now());
  } catch (e) { problems.push(`runner error: ${e.message}`); }
  // 6. roll back on failure
  if ( problems.length ) {
    try { rolledBack = restore(store, snap); } catch (e) { problems.push(`rollback failed: ${e.message}`); }
    if ( r.undo ) { try { run("undo", fillAll(r.undo, vars)); } catch (e) { problems.push(`undo failed: ${e.message}`); } }
  }
  const pass = !problems.length;
  const n = (x, unit) => `${x} ${unit}`;
  const claims = [...(checks.length ? [{text: `the command exited ${cmd.exit}`, label: "verified", source: checks[0].log}] : []),
    ...checks.slice(1).map(c => ({text: `check ${c.name} exited ${c.exit}`, label: "verified", source: c.log})),
    {text: `${outputs.length} outputs (class minimum ${r.minOutputs})`, label: "verified", source: "the runner's listing of the output folder and write paths"}];
  const report = [`Job ${id}, class ${job.class} v${r.version}: ${pass ? "passed" : "failed"} [V] runner`,
    ...checks.map(c => `${c.name}: exit ${c.exit} [V] ${c.log}`),
    `${n(outputs.length, "outputs")}, ${n(deleted.length, "files removed")}, minimum ${r.minOutputs} [V] runner listing`,
    ...problems.map(p => `Problem: ${p} [V] runner`),
    ...(rolledBack ? [`Rolled back: ${rolledBack.rewritten.length} rewritten, ${rolledBack.removed.length} removed [V] snapshot`] : [])].join("\n");
  return finish({...base, started, ended: now(), result: pass ? "pass" : "fail", inputs, outputs, checks, claims, report,
    runner: {version: RUNNER_VERSION, classVersion: r.version, argv, cacheKey: ckey, cacheHit: false, spotAudit: !!job.spotAudit, deleted, rolledBack}},
    pass ? "passed" : "failed", {problems});
}

/** Runs every job file waiting in the queue folder, oldest name first; each file moves to done/ (with its outcome in
 * the ledger), so a file is never run twice. Returns the results. */
export function drain(cfg, dir = cfg.queue, opts = {}) {
  if ( !dir || !fs.existsSync(dir) ) return [];
  const done = path.join(dir, "done"), out = [];
  fs.mkdirSync(done, {recursive: true});
  const waiting = [];
  for ( const f of fs.readdirSync(dir).filter(f => f.endsWith(".json")).sort() ) {
    // a name seen before keeps both files; the ledger refuses a reused job id either way
    const src = path.join(dir, f), dst = fs.existsSync(path.join(done, f)) ? path.join(done, `${f.slice(0, -5)}.again-${Date.now()}.json`) : path.join(done, f);
    fs.renameSync(src, dst);
    // one job that throws (a broken ledger, a lock) is reported and the rest of the queue still runs
    let res; try { res = {file: f, ...runJob(dst, cfg, opts)}; } catch (e) { res = {file: f, state: "error", reason: e.message}; }
    // a job waiting for a healthy PC goes back in the queue untouched; it runs on a later drain once the PC rejoins
    if ( res.state === "waiting" ) { fs.renameSync(dst, src); waiting.push({file: f, id: res.id, why: res.reason}); }
    out.push(res);
  }
  // what waits, and why, for the status file (written every drain, so an empty list means nothing waits)
  if ( cfg.waitingFile ) { fs.mkdirSync(path.dirname(cfg.waitingFile), {recursive: true}); fs.writeFileSync(cfg.waitingFile, JSON.stringify({at: (opts.now ?? (() => new Date().toISOString()))(), waiting}, null, 1) + "\n"); }
  return out;
}

function main() {
  const [cmd, arg] = process.argv.slice(2);
  const cfg = loadConfig();
  if ( cmd === "run" && arg ) {
    const res = runJob(arg, cfg);
    console.log(`${res.state.toUpperCase()} ${res.id ?? "(no id)"}${res.reason ? `: ${res.reason}` : ""}${res.bundleFile ? ` bundle ${res.bundleFile}` : ""}${res.cacheHit ? " (cache hit)" : ""}`);
    for ( const p of res.problems ?? [] ) console.log(`  - ${p}`);
    process.exit(res.state === "passed" ? 0 : res.state === "refused" ? 3 : 1);
  }
  if ( cmd === "drain" ) {
    const res = drain(cfg, arg ?? cfg.queue);
    for ( const x of res ) console.log(`${x.state.toUpperCase()} ${x.file} ${x.id ?? ""}${x.reason ? `: ${x.reason}` : ""}${x.cacheHit ? " (cache hit)" : ""}`);
    process.exit(res.some(x => x.state !== "passed") ? 1 : 0);
  }
  if ( cmd === "classes" ) {
    const rules = JSON.parse(fs.readFileSync(arg ?? cfg.rulesFile, "utf8")), schema = loadJobSchema();
    let bad = 0;
    for ( const [name, cls] of Object.entries(rules.classes ?? {}).filter(([, c]) => c.runner) ) {
      const p = classProblems(name, cls, {jobSchema: schema});
      console.log(`${p.length ? "FAULT" : "ok   "} ${name}${cls.runner.enabled ? "" : ` (disabled: ${cls.runner.why})`}`); for ( const x of p ) console.log(`  - ${x}`);
      if ( p.length ) bad++;
    }
    process.exit(bad ? 1 : 0);
  }
  if ( cmd === "overdue" ) {
    const pub = readKey(cfg.publicKeyFile);
    const v = verifyLedger(readLines(cfg.ledger), pub, readAnchor(cfg.ledger));
    if ( !v.ok ) console.log(`ledger chain: ${v.problems.slice(0, 3).join("; ")}`);
    const late = overdueJobs(v.entries, new Date().toISOString(), {defaultSec: cfg.defaultTimeoutSec});
    for ( const j of late ) console.log(`OVERDUE ${j.id}: ${j.problem}`);
    console.log(`${late.length} overdue job(s) in ${cfg.ledger}`);
    process.exit(late.length || !v.ok ? 1 : 0);
  }
  console.error("usage: run.mjs run <job.json> | run.mjs drain [queue folder] | run.mjs classes [rules file] | run.mjs overdue"); process.exit(2);
}

if ( process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) ) main();
