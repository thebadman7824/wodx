#!/usr/bin/env node
/**
 * The WoDX job runner (4 Dec 2026 autonomy plan, step 1). It runs only job classes with a runner block in
 * registry/autonomy.yaml (see classes.mjs), each a fixed command with no shell, and writes the job's proof bundle
 * itself, signed with the runner's Ed25519 key (bundle.mjs), so a passing bundle for a runner class cannot come from
 * anyone else; it refuses every job until its key matches the public key committed at registry/keys/runner-ed25519.pub.
 *
 * One job, in order:
 *   0. taken: drain copies the job file out of the inbox into <queue>/taken as a new file (see intake()).
 *   1. read: the job file is read and its id taken (a file with no usable id, or an id already in the ledger, is
 *      refused into <proofs>/refused.jsonl, since the ledger cannot hold it; an id a stopped runner left unfinished
 *      is reported as unfinished and not run again).
 *   1b. checked before any ledger line, health-gate move or outbox file: the job file against job.schema.json
 *      (unknown fields refused); the class is listed, has a runner block, is enabled and well formed; the plan is in
 *      the class's plans, exists and carries a full approval record; params fit the class; every input is a file under
 *      the class's read paths; the tier the tier script gives (registry tiers, the plan, the GREEN suspension) is
 *      covered by the plan. A job that fails gets exactly one signed "refused" line with its sha256 and the reason.
 *   2. health gate, then queued and validated: a job on an unhealthy PC moves to another PC (queued, moved) or waits
 *      with no ledger line; otherwise "queued" and "validated" are written.
 *   3. cache: when the class allows it (only a class that writes nothing outside {out}) and the job is not a spot audit,
 *      a passing signed verdict with the same key (class version, filled command, input hashes) whose bundle still
 *      verifies is reused: validated > checked > passed, no command runs and nothing on disk changes.
 *   4. running: every file under the write paths goes into the store (the snapshot); the command runs with
 *      WODX_JOB_ID set, killed at the class timeout.
 *   5. checked: every post-check runs; outputs are the files in the job's {out} folder and those new or changed under
 *      the write paths. It passes when every exit is 0, the outputs reach minOutputs and the threshold holds.
 *   6. passed, or failed: a failed job's write paths are put back from the snapshot (and the class's undo runs).
 *      Either way the runner writes the signed schema 2 bundle, and the ledger's last line carries the verdict and the
 *      time from queued to verdict. Then proof.mjs verify (a separate script) writes the bundle's verdict file.
 *
 *   node tools/autonomy/runner/run.mjs run <job.json>        exit 0 passed, 1 failed, 3 refused
 *   node tools/autonomy/runner/run.mjs drain                 takes the inbox (config "inbox") into <queue>/taken, then
 *                                                          runs every job there in name order, moving each to done/ or
 *                                                          refused/ (exit 1 when any did not pass)
 *   node tools/autonomy/runner/run.mjs classes               checks every runner class in the rules; exit 1 on a fault
 *   node tools/autonomy/runner/run.mjs overdue               unfinished jobs past their timeout; exit 1 when any
 */
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {validate, loadJobSchema} from "./schema.mjs";
import {classProblems, paramProblems, fill, fillAll} from "./classes.mjs";
import {Ledger, overdueJobs, readLines, verifyLedger, readAnchor, latest, TERMINAL} from "./ledger.mjs";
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

export const PROOF_SCRIPT = path.join(ROOT, "tools", "autonomy", "proof.mjs");
/** Runs `proof.mjs verify <bundle>`, which writes <bundle>.verdict.json. Returns its exit and the verdict file (null
 * when none was written). */
export function verifyBundle(bundleFile, script = PROOF_SCRIPT) {
  const r = spawnSync(process.execPath, [script, "verify", bundleFile], {cwd: path.resolve(path.dirname(script), "../.."), windowsHide: true, timeout: 10 * 60 * 1000, encoding: "utf8", maxBuffer: 16 * 1024 * 1024});
  const verdictFile = bundleFile.replace(/\.json$/, ".verdict.json");
  return {exit: r.status ?? null, verdictFile: fs.existsSync(verdictFile) ? verdictFile : null, said: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim().split("\n").slice(0, 5).join(" | ")};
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
  // a fault of the runner, not of the job (no key, a key that does not match, a broken ledger, unreadable health
  // limits): the job is held in queue/taken and tried again on the next drain, never refused for good
  const hold = (reason, id = null) => ({id, state: "held", reason});
  let raw = null, job;
  if ( typeof jobIn === "string" ) {
    try { raw = fs.readFileSync(jobIn); job = JSON.parse(raw.toString("utf8")); } catch (e) { return early(`the job file is not readable JSON: ${e.message}`, null, raw); }
  } else { job = jobIn; raw = Buffer.from(JSON.stringify(jobIn)); }
  if ( !keys ) return hold(`no runner key at ${cfg.keyFile}; the runner signs nothing without it`, job?.id ?? null);
  if ( !committed ) return hold(`no committed public key at ${cfg.publicKeyFile}, so nobody could check what the runner signs`, job?.id ?? null);
  if ( keyIdOf(committed) !== keyIdOf(keys.pub) ) return hold(`the runner's key does not match the committed public key ${cfg.publicKeyFile}`, job?.id ?? null);
  const id = job?.id;
  if ( typeof id !== "string" || !/^[a-z0-9][a-z0-9._-]{2,80}$/.test(id) ) return early("the job has no usable id", null, raw);
  const ledger = new Ledger(cfg.ledger, keys);
  let entries;
  try { entries = ledger.entries().entries; } catch (e) { return hold(e.message, id); }
  const before = latest(entries).get(id);
  // a job a stopped runner left unfinished (its file still in queue/taken) is not run again and not refused as a reused
  // id: the ledger's overdue check closes it as failed once its time limit passes, and reports it (lock-down plan v3.1)
  if ( before && !TERMINAL.has(before.state) ) return {id, state: "unfinished", reason: `job ${id} was left at ${before.state} by a runner that stopped; it is not run again; drain closes it once its time limit passes`};
  if ( before ) return early(`job id ${id} is already in the ledger; ids are never reused`, id, raw);

  // 1. validation, before any other ledger line, health-gate move or outbox file (lock-down plan v3.1): a job that
  // fails it gets exactly one signed "refused" line, carrying the job file's sha256 and the reason
  const jobSha256 = sha256(raw);
  let queued = null;
  const refuse = reason => {
    const at = now();
    ledger.append(id, "refused", {...(queued ? {} : {jobSha256, class: job.class ?? null}), reason, verdictAt: at, ...(queued ? {queueToVerdictMs: Date.parse(at) - Date.parse(queued.at)} : {})}, at);
    return {id, state: "refused", reason};
  };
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
  const repoRoots = cfg.repoRoots ?? [ROOT, "D:/WoDX/runner/code"];
  const change = {actions: r.actions, files: writeRoots.map(p => ({path: tierPath(p, repoRoots), status: "M", added: 0, removed: 0}))};
  const tier = classify(change, {rules, plan: found.plan, state: loadState(cfg.stateFiles)});
  if ( !tier.covered ) return refuse(`tier ${tier.tier} is not covered by plan ${job.plan}: needs ${tier.needs} (${tier.rules.map(x => x.rule).join("; ")})`);

  // 2. the fresh-reading gate (step 6): no job starts on a PC whose health reading is stale or over a limit. Its job
  // moves to the healthiest other PC allowed to run its class (written to <outbox>/<pc>/, a "moved" ledger line), or,
  // when none is allowed and healthy, waits in queue/taken with no ledger line, so it runs here once this PC is healthy
  if ( cfg.healthDir ) {
    let limits;
    try { limits = loadHealthLimits(rules); } catch (e) { return hold(`the health limits cannot be read: ${e.message}`, id); }
    const at = now(), readings = readReadings(cfg.healthDir);
    const g = gate(readings[here] ?? null, limits, at);
    if ( !g.ok ) {
      const others = allowedPcs(r).filter(p => p !== here);
      const t = !others.length ? {pc: null, why: `its class may run only on ${here}`} : healthiestAllowed(readings, others, limits, at);
      if ( !t.pc || !cfg.outbox ) return {id, state: "waiting", reason: `${here} fails its health gate (${g.why}); ${t.pc ? "no outbox is configured" : t.why}`};
      const q = ledger.append(id, "queued", {jobSha256, class: job.class}, at);
      const why = `moved from ${here} to ${t.pc} at ${at}: ${g.why}`;
      const moved = {...job, pc: t.pc, why: `${job.why ? `${job.why} | ` : ""}${why}`.slice(-500)};
      const file = path.join(cfg.outbox, t.pc, `${id}.json`);
      fs.mkdirSync(path.dirname(file), {recursive: true});
      fs.writeFileSync(file, JSON.stringify(moved, null, 1) + "\n");
      ledger.append(id, "moved", {from: here, to: t.pc, why: g.why, outbox: file, verdictAt: now(), queueToVerdictMs: Date.parse(now()) - Date.parse(q.at)}, now());
      return {id, state: "moved", to: t.pc, reason: why};
    }
  }
  queued = ledger.append(id, "queued", {jobSha256, class: job.class}, now());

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
    // the verifier's own verdict file, written by the runner's account (lock-down plan v3.1); the verifier stays a
    // separate script, so the runner never judges its own bundle
    const checkedBy = cfg.verifyBundles === false ? null : verifyBundle(bundleFile, cfg.proofScript);
    return {id, state, bundleFile, cacheHit: !!extra.cacheHit, problems: verdict.problems, queueToVerdictMs: ms, ...(checkedBy ? {verifier: checkedBy} : {})};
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

export const INBOX_MAX_BYTES = 64 * 1024;
/** A free name for `f` in `dir`: a name seen before keeps both files (the ledger refuses a reused job id either way). */
const freeName = (dir, f) => fs.existsSync(path.join(dir, f)) ? path.join(dir, `${f.slice(0, -5)}.again-${Date.now()}.json`) : path.join(dir, f);
function readAll(fd, size) { const b = Buffer.alloc(size); let n = 0; while ( n < size ) { const k = fs.readSync(fd, b, n, size - n, n); if ( !k ) break; n += k; } return b.subarray(0, n); }

/** Why an inbox entry cannot be taken (null when it can), and its bytes. Only a plain file with a single link, at most
 * INBOX_MAX_BYTES, is taken; the file read is checked to be the one looked at, so a swap between the two is refused. */
function inboxBytes(src) {
  let st; try { st = fs.lstatSync(src, {bigint: true}); } catch { return {gone: true}; }
  if ( !st.isFile() ) return {st, problem: "it is not a plain file (a folder, junction or link)"};
  if ( st.nlink !== 1n ) return {st, problem: `it has ${st.nlink} hard links`};
  if ( st.size > BigInt(INBOX_MAX_BYTES) ) return {st, problem: `it is ${st.size} bytes, over the ${INBOX_MAX_BYTES} byte limit`};
  let fd;
  try {
    fd = fs.openSync(src, "r");
    const s2 = fs.fstatSync(fd, {bigint: true});
    if ( s2.ino !== st.ino || s2.dev !== st.dev || s2.nlink !== 1n || !s2.isFile() || s2.size > BigInt(INBOX_MAX_BYTES) ) return {st, problem: "it changed while it was being taken"};
    return {st, bytes: readAll(fd, Number(s2.size))};
  } catch (e) { return {st, problem: `it cannot be read: ${e.message}`}; }
  finally { if ( fd !== undefined ) fs.closeSync(fd); }
}

/** Takes every *.json job file out of the inbox (the one folder blebr can write; lock-down plan v3.1). Its bytes are
 * read once and written as a NEW file in <queue>/taken, so it gets that folder's rights and owner (a rename would keep
 * the inbox file's), and only then is the inbox copy deleted. A file that cannot be taken is left where it is, with one
 * line in <proofs>/refused.jsonl. Nothing here reads the job; the checks run later, from the taken copy. */
export function intake(cfg, {now = () => new Date().toISOString()} = {}) {
  if ( !cfg.inbox || !cfg.queue || !fs.existsSync(cfg.inbox) ) return [];
  const taken = path.join(cfg.queue, "taken"), log = path.join(cfg.proofs, "refused.jsonl"), out = [];
  fs.mkdirSync(taken, {recursive: true});
  const noted = new Set(readLines(log).map(l => { try { return JSON.parse(l).inboxFingerprint; } catch { return null; } }).filter(Boolean));
  const note = (f, st, problem) => {
    const fp = `${f}|${st?.size}|${st?.ino}`;
    out.push({file: f, state: "left", reason: problem});
    if ( noted.has(fp) ) return;
    fs.mkdirSync(cfg.proofs, {recursive: true});
    fs.appendFileSync(log, JSON.stringify({at: now(), id: null, inboxFile: f, inboxFingerprint: fp, reason: `inbox file ${f} is refused and left where it is: ${problem}`}) + "\n");
    noted.add(fp);
  };
  for ( const f of fs.readdirSync(cfg.inbox).filter(f => f.endsWith(".json")).sort() ) {
    const src = path.join(cfg.inbox, f), got = inboxBytes(src);
    if ( got.gone ) continue;
    if ( got.problem ) { note(f, got.st, got.problem); continue; }
    const dst = freeName(taken, f);
    fs.writeFileSync(dst, got.bytes, {flag: "wx"});
    // the inbox copy must go, or the next drain would take it again; when it cannot be deleted the taken copy goes instead
    try { fs.rmSync(src); } catch (e) { fs.rmSync(dst, {force: true}); note(f, got.st, `its inbox copy cannot be deleted (${e.code ?? e.message}), so it was not taken`); continue; }
    out.push({file: f, state: "taken", to: dst});
  }
  return out;
}

/** Closes every job a stopped runner left unfinished past its time limit (overdueJobs): one terminal ledger line, "failed"
 * from running or checked, "refused" from queued or validated (the moves the ledger allows), with the reason. Without
 * it such a job stays open for good and fails every spot audit. Its write paths are not put back: the snapshot of a
 * job that never finished is not trusted. Returns the ids closed. */
export function closeOverdue(cfg, {now = () => new Date().toISOString()} = {}) {
  const keys = loadKeys(cfg.keyFile);
  if ( !keys || !fs.existsSync(cfg.ledger) ) return [];
  const ledger = new Ledger(cfg.ledger, keys);
  let entries; try { entries = ledger.entries().entries; } catch { return []; }
  const closed = [];
  for ( const j of overdueJobs(entries, now(), {defaultSec: cfg.defaultTimeoutSec}) ) {
    const state = ["running", "checked"].includes(j.state) ? "failed" : "refused", at = now();
    ledger.append(j.id, state, {reason: `closed by the runner: ${j.problem}`, verdict: {pass: false, problems: [j.problem]}, verdictAt: at}, at);
    closed.push(j.id);
  }
  return closed;
}

/** One drain: the inbox is taken into <queue>/taken, then every job file in taken/ runs, oldest name first. A finished
 * job's file moves to <queue>/done, a refused one's to <queue>/refused (with its outcome in the ledger), so a file is
 * never run twice; a job waiting for a healthy PC, or held by a fault of the runner itself, stays in taken/ and is
 * looked at again on every drain. Jobs a stopped runner left unfinished past their limit are closed first. */
export function drain(cfg, opts = {}) {
  if ( !cfg.queue ) return [];
  closeOverdue(cfg, opts);
  intake(cfg, opts);
  const taken = path.join(cfg.queue, "taken"), done = path.join(cfg.queue, "done"), refusedDir = path.join(cfg.queue, "refused"), out = [];
  for ( const d of [taken, done, refusedDir] ) fs.mkdirSync(d, {recursive: true});
  const waiting = [];
  for ( const f of fs.readdirSync(taken).filter(f => f.endsWith(".json")).sort() ) {
    const src = path.join(taken, f);
    // one job that throws (a broken ledger, a lock) is reported, its file stays in taken/, and the rest still run
    let res; try { res = {file: f, ...runJob(src, cfg, opts)}; } catch (e) { res = {file: f, state: "error", reason: e.message}; }
    if ( res.state === "waiting" || res.state === "held" ) waiting.push({file: f, id: res.id, why: res.reason});
    else if ( res.state !== "error" ) fs.renameSync(src, freeName(res.state === "refused" ? refusedDir : done, f));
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
    const res = drain(cfg);
    for ( const x of res ) console.log(`${x.state.toUpperCase()} ${x.file} ${x.id ?? ""}${x.reason ? `: ${x.reason}` : ""}${x.cacheHit ? " (cache hit)" : ""}${x.verifier ? ` verifier exit ${x.verifier.exit}${x.verifier.verdictFile ? "" : " (no verdict file)"}` : ""}`);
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
  console.error("usage: run.mjs run <job.json> | run.mjs drain | run.mjs classes [rules file] | run.mjs overdue"); process.exit(2);
}

if ( process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) ) main();
