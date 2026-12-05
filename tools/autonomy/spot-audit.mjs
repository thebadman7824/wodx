#!/usr/bin/env node
/**
 * Measured trust (Ben, 29 November 2026; B8196): each week the PC re-checks 10 random done items against the source and
 * reports the hit rate. More than one failure drops every GREEN job to AMBER until the cause is fixed.
 *
 * A done item is a proof bundle whose verdict passed. The audit picks up to 10 of them with a seed drawn when it runs
 * (crypto random), so no job can know ahead whether it will be picked; the seed and the pick are written into the
 * audit's own report, so the pick can be replayed. Each picked bundle is verified again from scratch with the current
 * files, plans, rules and manifest (tools/autonomy/proof.mjs). A bundle that no longer passes is a failure.
 *
 * Re-doing the work (4 Dec 2026 plan, step 4):
 *   - the pool also holds every job in the job ledger (once step 1 builds it) with no verdict; picking one is a failure.
 *     With no ledger file the pool is the bundles alone, and the report says so. Before anything is picked, every
 *     ledger line's Ed25519 signature, the hash chain and the signed anchor are checked with the runner's committed
 *     public key (runner/ledger.mjs verifyLedger); a bad signature, a broken chain, lines cut off, or no public key to
 *     check with is an audit failure, never a skip;
 *   - every check of the bundle's class that has a command in registry/autonomy.yaml is run again (not only those
 *     marked rerun), for a repo job in a worktree at its commit with origin/main read as its base; a check with no
 *     command is listed as not re-runnable;
 *   - for a schema 2 bundle, 2 of its receipted book pages (picked by the seed) are opened again through read.mjs and
 *     must give the text the receipt hashed, and for a repo job the citation gate runs again on the lines it added;
 *   - the tier is judged by the rules as they stood for the job: a schema 2 bundle's recorded rulesSha256 and
 *     planSha256; a schema 1 bundle's rules and plan at its commit, or on main when it ended. A GREEN suspension that
 *     began after the job ended does not count against it;
 *   - canaries, built here every run: a forged receipt, an edited output, an understated tier and empty outputs. Each
 *     must fail for its own reason, beside a control bundle that must pass. They are reported apart from real items;
 *     any canary that passes suspends GREEN.
 *
 * More than `maxFailures` (1) failures, or a canary that passes, writes the suspension to D:\WoDX\status\
 * autonomy-state.json: {greenSuspended: true, since, cause, audit}, which tools/autonomy/tier.mjs reads. The audit
 * never lifts a suspension: Ben's decision F says who may.
 *
 *   node tools/autonomy/spot-audit.mjs [--out D:\WoDX\status] [--n 10] [--seed <hex>] [--ledger <file>] [--state <file>]
 *   node tools/autonomy/spot-audit.mjs --replay <spot-audit report.json> --out <folder>
 *     re-does exactly the items that report picked, with its seed, under this code; never writes a suspension
 * Exit 0 when the audit ran (whatever it found), 2 on a usage fault.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {bundles} from "./digest.mjs";
import {defaultCtx, verifyFile, verify, loadRules, ROOT, sha256, hashFile, mergedBase, RUNNER_PUB} from "./proof.mjs";
import {DEFAULTS} from "./status.mjs";
import {read, appendReceipt, loadKey, logLines, verifyChain, canon} from "./read.mjs";
import {overdueJobs, verifyLedger, readLines, readAnchor} from "./runner/ledger.mjs";
import {readKey} from "./runner/bundle.mjs";

export const MAX_FAILURES = 1;
export const STATE_PC = path.join(DEFAULTS.out, "autonomy-state.json");
export const LEDGER = DEFAULTS.ledger;  // from runner/config.json (status.mjs runnerConfig)
const LIMIT_MS = 280000;  // each re-run command stops after this

/** A deterministic shuffle from a hex seed: the same seed and the same list give the same pick. */
export function pick(items, n, seedHex) {
  const ranked = items.map(it => ({it, k: crypto.createHash("sha256").update(`${seedHex}:${it.id}:${it.file}`).digest("hex")}));
  return ranked.sort((a, b) => a.k.localeCompare(b.k)).slice(0, n).map(x => x.it);
}

/** Jobs in the ledger with no verdict: the newest line per id wins; a line with a verdict (or state refused, or moved to
 * another PC, whose own ledger then carries it) is done.
 * null when there is no ledger file (step 1 has not built it). */
export function ledgerUnverified(file) {
  if ( !file || !fs.existsSync(file) ) return null;
  const last = new Map();
  for ( const l of fs.readFileSync(file, "utf8").split("\n").filter(s => s.trim()) ) { try { const e = JSON.parse(l); if ( e?.id ) last.set(e.id, e); } catch {} }
  return [...last.values()].filter(e => !e.verdict && e.state !== "refused" && e.state !== "moved").map(e => ({id: e.id, file: `ledger:${e.id}`, ledger: true}));
}

/** The ledger's integrity: every line's signature, the chain and the anchor, checked with the public key `pub`.
 * null when there is no ledger file; otherwise the list of problems (empty when it all verifies). With no public key
 * nothing can be checked, and that is itself the problem. */
export function ledgerIntegrity(file, pub) {
  if ( !file || !fs.existsSync(file) ) return null;
  if ( !pub ) return ["the runner's public key (registry/keys/runner-ed25519.pub) is not here, so the ledger's signatures cannot be checked"];
  return verifyLedger(readLines(file), pub, readAnchor(file)).problems;
}

/** Ledger jobs left unfinished past their timeout (4 Dec 2026 plan, step 1: each is an audit failure, picked or not).
 * null when there is no ledger file. */
export function ledgerOverdue(file, now) {
  if ( !file || !fs.existsSync(file) ) return null;
  const entries = fs.readFileSync(file, "utf8").split("\n").filter(s => s.trim()).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  return overdueJobs(entries, now);
}

/** The audit over done items. `recheck(item)` -> {pass, problems, notes?}. `ledger`: unverified ledger jobs (they fail
 * when picked). `overdue`: ledger jobs past their timeout (ledgerOverdue); each is a failure whether picked or not.
 * `integrity`: ledgerIntegrity's problems; any problem is one failure, whatever is picked. `canaries`: [{name, failedAsExpected, problems}]. Returns the report and the suspension, if any. */
export function audit(done, {n = 10, seedHex, recheck, now, maxFailures = MAX_FAILURES, ledger = null, overdue = null, integrity = null, canaries = null, control = null}) {
  const pool = [...done, ...(ledger ?? [])];
  const chosen = pick(pool, n, seedHex);
  const results = chosen.map(it => {
    if ( it.ledger ) return {id: it.id, file: it.file, pass: false, problems: ["in the job ledger with no verdict"]};
    const v = recheck(it); return {id: it.id, file: it.file, pass: v.pass, problems: v.problems ?? [], ...(v.notes?.length ? {notes: v.notes} : {})};
  });
  if ( integrity?.length ) results.push({id: "job-ledger", file: "ledger", pass: false, problems: integrity.map(p => `job ledger: ${p}`), integrity: true});
  for ( const o of overdue ?? [] ) results.push({id: o.id, file: `ledger:${o.id}`, pass: false, problems: [`job ledger: ${o.problem}`], overdue: true});
  const failures = results.filter(r => !r.pass).length;
  const report = {at: now, seed: seedHex, pool: pool.length, picked: results.length, failures,
    hitRate: results.length ? Math.round((results.length - failures) / results.length * 1000) / 1000 : null,
    ledgerUnverified: ledger ? ledger.length : null, ledgerOverdue: overdue ? overdue.length : null,
    ledgerIntegrity: integrity ? (integrity.length ? "failed" : "verified") : null, results};
  if ( canaries ) report.canaries = canaries;
  if ( control ) report.control = control;
  const passed = (canaries ?? []).filter(c => !c.failedAsExpected).map(c => c.name), why = [];
  if ( failures > maxFailures ) why.push(`${failures} of ${results.length} done items failed the spot audit of ${now.slice(0, 10)}`);
  if ( passed.length ) why.push(`canaries passed that must fail (${passed.join(", ")}) in the spot audit of ${now.slice(0, 10)}`);
  const suspend = why.length ? {greenSuspended: true, since: now, cause: why.join("; "), audit: report.at} : null;
  return {report, suspend};
}

/** Run a class command for a bundle: split on spaces, no shell; {tmp} is a scratch folder; for a repo job origin/main
 * becomes its base; "run in <dir>;" in the check's about sets the folder. Returns the exit code. */
export function runCommand(cmd, {cwd, base = null, env = process.env, exec = execFileSync}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wodx-spot-"));
  try {
    const [exe, ...args] = cmd.split(/\s+/).filter(Boolean).map(a => a.replace("{tmp}", tmp)).map(a => base && a === "origin/main" ? base : a);
    exec(exe, args, {cwd, env, stdio: "ignore", timeout: LIMIT_MS}); return 0;
  } catch (e) { return e.status ?? 1; }
  finally { fs.rmSync(tmp, {recursive: true, force: true}); }
}

/** Every check of the class with a command, run again. `run(cmd, need)` -> exit code. Checks marked rerun were run by
 * the verifier already. Returns {problems, notes}. */
export function rerunAll(bundle, cls, run) {
  const problems = [], notes = [];
  for ( const raw of cls?.checks ?? [] ) {
    const need = typeof raw === "string" ? {name: raw} : raw;
    if ( !need?.command ) { notes.push(`check ${need?.name} has no command in the class: not re-runnable`); continue; }
    if ( need.rerun ) continue;
    const code = run(need.command, need);
    if ( code !== 0 ) problems.push(`check ${need.name} failed when the audit ran it again (exit ${code})`);
    else notes.push(`check ${need.name} ran again: exit 0`);
  }
  return {problems, notes};
}

/** Two of a schema 2 bundle's receipted book pages, picked by the seed, opened again; each must give the text its
 * receipt hashed. `readPage(id, page)` -> text (throws when refused). */
export function reopenPages(bundle, entries, seedHex, readPage) {
  const mine = entries.filter(r => r?.item?.kind === "book" && r.job === bundle.id && Date.parse(r.at) >= Date.parse(bundle.started) && Date.parse(r.at) <= Date.parse(bundle.ended));
  const chosen = pick(mine.map((r, i) => ({id: `${r.item.id}:${r.item.page}:${i}`, file: r.sha256, r})), 2, seedHex);
  const problems = [], notes = [];
  for ( const {r} of chosen ) {
    try {
      const got = sha256(readPage(r.item.id, r.item.page));
      if ( got !== r.sha256 ) problems.push(`book ${r.item.id} page ${r.item.page} reads differently now than its receipt`);
      else notes.push(`book ${r.item.id} page ${r.item.page} opened again: same text`);
    } catch (e) { problems.push(`book ${r.item.id} page ${r.item.page} could not be opened again: ${e.message}`); }
  }
  if ( !mine.length ) notes.push("no receipted book pages to open again");
  return {problems, notes};
}

/** Canaries: one control bundle that must pass and four made-wrong copies that must fail, each for its own reason.
 * Built in a scratch folder with their own key and read log; judged by proof.mjs verify with the real tier rules. */
export async function runCanaries({rules = loadRules(), now = new Date().toISOString()} = {}) {
  const T = await import("./tier.mjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wodx-canary-"));
  try {
    const W = (f, t) => { fs.mkdirSync(path.dirname(path.join(dir, f)), {recursive: true}); fs.writeFileSync(path.join(dir, f), t); return hashFile(path.join(dir, f)); };
    const key = loadKey(path.join(dir, "key")), log = path.join(dir, "read-log.jsonl");
    const crules = {...rules, classes: {canary: {checks: [{name: "test", rerun: false}]}}};
    const rulesSha = sha256(canon(crules));
    const plan = {id: "canary", approval: {by: "Ben", messageId: "cmsg_canary", at: "2026-12-04T15:58:00Z", words: "canary"}, scope: {paths: ["canary/**"]}, requiredReading: ["B1"]};
    const planSha = sha256(canon(plan));
    const started = new Date(Date.parse(now) - 60000).toISOString().replace(/\.\d+Z$/, "Z"), ended = new Date(Date.parse(now) + 60000).toISOString().replace(/\.\d+Z$/, "Z");
    const decision = "## B1. Canary\nA decision a canary reads.\n";
    appendReceipt({log, key, item: {kind: "decision", id: "B1"}, textSha: sha256(decision), job: "canary", now});
    const outSha = W("canary/out.txt", "canary output"), logSha = W("logs/test.log", "# pass 1\n");
    const job = {actions: [], paths: ["canary/out.txt"]};
    const control = T.classify({actions: [], files: job.paths.map(p => ({path: p, status: "M", added: 0, removed: 0}))}, {rules, plan, state: {}});
    const base = () => ({schema: 2, id: "canary", class: "canary", tier: control.tier, plan: "canary", pc: "canary", started, ended, result: "pass",
      inputs: [], outputs: [{path: "canary/out.txt", sha256: outSha}], checks: [{name: "test", command: "canary", exit: 0, log: "logs/test.log", logSha256: logSha}],
      pagesOpened: [], decisionsRead: [{id: "B1", sha256: sha256(decision)}], claims: [], report: "", rulesSha256: rulesSha, planSha256: planSha, job: structuredClone(job)});
    const ctxOf = () => ({rules: crules, plans: new Map([["canary", plan]]), manifestRows: [], root: dir, rerun: () => 0,
      readLog: verifyChain(logLines(log), key), planAt: (id, s) => id === "canary" && s === planSha ? plan : null,
      retier: b => b.rulesSha256 !== rulesSha ? {error: "rules version not found"} : T.classify({actions: b.job.actions, files: b.job.paths.map(p => ({path: p, status: "M", added: 0, removed: 0}))}, {rules, plan, state: {}})});
    const ctl = verify(base(), ctxOf());
    const cases = [
      ["forged receipt", /read log's chain is broken: line 1: signature does not verify/, () => {
        const lines = logLines(log), r = JSON.parse(lines[0]); r.at = started;  // moved inside the window without a new signature
        fs.writeFileSync(log, JSON.stringify(r) + "\n"); }],
      ["edited output", /output canary\/out\.txt differs from the job's/, () => { W("canary/out.txt", "canary output, edited after the job"); }],
      ["understated tier", /the tier script gives RED, the bundle says/, b => { b.job.paths.push("registry/autonomy.yaml"); }],
      ["empty outputs", /outputs is empty/, b => { b.outputs = []; }],
    ];
    const out = [];
    for ( const [name, want, spoil] of cases ) {
      // each canary starts from the control's files
      W("canary/out.txt", "canary output"); fs.writeFileSync(log, ""); appendReceipt({log, key, item: {kind: "decision", id: "B1"}, textSha: sha256(decision), job: "canary", now});
      const b = base(); spoil(b);
      const problems = verify(b, ctxOf());
      out.push({name, failedAsExpected: problems.some(p => want.test(p)), problems});
    }
    return {control: {pass: ctl.length === 0, problems: ctl}, canaries: out};
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
}

/** A repo job's worktree at its commit, removed after `fn`. */
function withWorktree(commit, fn) {
  const wt = fs.mkdtempSync(path.join(os.tmpdir(), "wodx-spot-wt-"));
  const git = (...a) => execFileSync("git", ["-C", ROOT, ...a], {stdio: "ignore"});
  try { git("worktree", "add", "-q", "--detach", wt, commit); return fn(wt); }
  finally { try { git("worktree", "remove", "--force", wt); } catch { fs.rmSync(wt, {recursive: true, force: true}); } }
}

/** The whole re-check of one picked bundle with the real context. */
async function recheckWith(ctx, seedHex, tmp, readOpts = {}) {
  const cite = await import("./cite-gate.mjs");
  let ghToken = ""; try { ghToken = execFileSync("gh", ["auth", "token"], {encoding: "utf8", stdio: ["ignore", "pipe", "ignore"]}).trim(); } catch {}
  // WODX_REGISTRY points nowhere: the merge rules then judge decision blocks against the commit's own base, as CI does.
  // The live claim registry releases a block once its branch merges, so reading it would fail every merged job.
  const env = {...process.env, WODX_REGISTRY: path.join(os.tmpdir(), "wodx-spot-no-claim-registry.json"), ...(ghToken ? {GITHUB_TOKEN: ghToken, GITHUB_REPOSITORY: DEFAULTS.repo} : {})};
  return it => {
    const copy = path.join(tmp, `${it.id}.json`); fs.copyFileSync(it.file, copy);
    const v = verifyFile(copy, ctx, {record: false});
    const problems = [...v.problems], notes = [];
    let b; try { b = JSON.parse(fs.readFileSync(it.file, "utf8")); } catch { return {pass: false, problems}; }
    const cls = ctx.rules.classes?.[b.class];
    // the base the job was judged against: its own, else the first parent of the main merge that brought it in (as the
    // verifier takes it), so a merged job's checks see its own change, not an empty diff against today's main
    const base = b.commit ? b.base ?? mergedBase(b.commit) : null;
    const runIn = cwd => (cmd, need) => runCommand(cmd, {cwd: (String(need.about ?? "").match(/run in ([^;]+);/) ?? [])[1]?.trim() ?? cwd, base, env});
    const doRepo = b.class === "repo-change" && b.commit;
    try {
      const r = doRepo ? withWorktree(b.commit, wt => {
        const x = rerunAll(b, cls, runIn(wt));
        if ( b.schema === 2 && ctx.manifestRows ) {
          const refs = cite.refsOf(cite.addedLines(base ?? "origin/main", wt));
          const res = cite.run(refs, {manifestRows: ctx.manifestRows, textRoot: "D:/WoDX/book-text", rule: ctx.rules.clean?.rule ?? null, offsets: cite.encyOffsets(wt), min: ctx.rules.cite?.min ?? 0.34, graderProofs: ctx.graderProofs});
          for ( const c of res.filter(c => c.verdict !== "agrees") ) x.problems.push(`citation ${c.file}:${c.line} ${c.book} p. ${c.page}: ${c.verdict} (${c.why})`);
          x.notes.push(`citation gate run again: ${res.length} page refs`);
        }
        return x;
      }) : rerunAll(b, cls, runIn(ROOT));
      problems.push(...r.problems); notes.push(...r.notes);
    } catch (e) { problems.push(`the audit could not run the checks again: ${String(e.message).split("\n")[0]}`); }
    if ( b.schema === 2 ) {
      const r = reopenPages(b, ctx.readLog?.entries ?? [], seedHex, (id, page) => read("book", [id, page], {...readOpts, job: `spot-audit:${seedHex}`}).text);
      problems.push(...r.problems); notes.push(...r.notes);
    } else notes.push("schema 1: no read receipts to open again");
    return {pass: problems.length === 0, problems, notes};
  };
}

async function main() {
  const args = process.argv.slice(2), opt = k => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : null; };
  const out = opt("out") ?? DEFAULTS.out, now = new Date().toISOString();
  const replay = opt("replay") ? JSON.parse(fs.readFileSync(opt("replay"), "utf8")) : null;
  const seedHex = replay?.seed ?? opt("seed") ?? crypto.randomBytes(16).toString("hex");
  if ( !/^[0-9a-f]{8,64}$/.test(seedHex) ) { console.error("--seed takes 8 to 64 hex digits"); process.exit(2); }
  let done = bundles(DEFAULTS.proofDirs).filter(b => b.verdict?.pass === true);
  let missing = [];
  if ( replay ) { const want = new Set(replay.results.map(r => r.id)); done = done.filter(b => want.has(b.id)); missing = [...want].filter(id => !done.some(b => b.id === id)); }
  // the ledger is checked before anything is picked from it
  const integrity = replay ? null : ledgerIntegrity(opt("ledger") ?? LEDGER, readKey(RUNNER_PUB));
  const ledger = replay ? null : ledgerUnverified(opt("ledger") ?? LEDGER);
  const overdue = replay ? null : ledgerOverdue(opt("ledger") ?? LEDGER, now);
  const ctx = await defaultCtx({asOf: true});
  fs.mkdirSync(out, {recursive: true});
  // Re-verify into a scratch copy so the bundle's own verdict file is left as the job wrote it
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wodx-audit-"));
  // a replay keeps its receipts in its own folder, so it writes nothing to the PC's read log
  const recheck = await recheckWith(ctx, seedHex, tmp, replay ? {log: path.join(out, "replay-read-log.jsonl"), key: path.join(out, "replay-read-log.key")} : {});
  const {control, canaries} = await runCanaries({now});
  const {report, suspend} = audit(done, {n: replay ? done.length : Number(opt("n") ?? 10), seedHex, recheck, now, ledger, overdue, integrity, canaries, control});
  fs.rmSync(tmp, {recursive: true, force: true});
  if ( replay ) {
    report.replayOf = replay.at;
    // a pick the first audit made that no longer has a passing verdict is a failure here, never dropped quietly
    for ( const id of missing ) report.results.push({id, file: null, pass: false, problems: ["picked by the audit replayed, but no longer a bundle with a passing verdict"]});
    report.picked = report.results.length; report.failures = report.results.filter(r => !r.pass).length;
    report.hitRate = report.picked ? Math.round((report.picked - report.failures) / report.picked * 1000) / 1000 : null;
  }
  const file = path.join(out, replay ? `spot-replay-${String(replay.at).slice(0, 10)}-on-${now.slice(0, 10)}.json` : `spot-audit-${now.slice(0, 10)}.json`);
  fs.writeFileSync(file, JSON.stringify(report, null, 1) + "\n");
  console.log(`Spot audit${replay ? ` (replay of ${replay.at})` : ""}: ${report.picked} of ${report.pool} items re-done, ${report.failures} failed, hit rate ${report.hitRate ?? "n/a"}. Ledger: ${ledger ? `${ledger.length} jobs with no verdict, signatures ${integrity?.length ? "FAILED" : "verified"}` : "none yet"}. Canaries: ${canaries.filter(c => c.failedAsExpected).length} of ${canaries.length} failed as they must; control ${control.pass ? "passed" : "FAILED"}. Seed ${seedHex}. Report ${file}`);
  if ( suspend && !replay ) {
    const state = opt("state") ?? STATE_PC;
    fs.writeFileSync(state, JSON.stringify(suspend, null, 1) + "\n");
    console.log(`GREEN suspended: ${suspend.cause}. Written to ${state}; only Ben's decision lifts it.`);
  } else if ( suspend ) console.log(`A live audit would suspend GREEN: ${suspend.cause}. A replay writes no state.`);
}

if ( process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) ) main();
