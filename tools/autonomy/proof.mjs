#!/usr/bin/env node
/**
 * Proof of done (Ben, 29 November 2026; B8191): every job writes a proof bundle, and a job is done only when this
 * verifier passes it. Whatever any message says, a job whose bundle fails is not done.
 *
 * A bundle is one JSON file, <id>.json (repo jobs in proofs/<yyyy-mm>/, PC-only jobs in D:\WoDX\proofs\):
 *   schema 1, id, class (a job class in registry/autonomy.yaml), tier, plan (an id in registry/plans or
 *   registry/standing-plans), pc, started, ended (ISO times), result ("pass" or "fail"),
 *   inputs, outputs: [{path, sha256}]            files the job read and wrote, hashed when it ended
 *   checks: [{name, command, exit, log, logSha256}] every check run; log is a file path
 *   pagesOpened: [{book, page, bookSha256}]       book pages opened (manifest id, pdf page, the book file's hash)
 *   claims: [{text, label, source}]               each claim the job's report makes; label verified, inferred or
 *                                                 not-checked; a verified claim names its source
 *   report: "..."                                 optional free text; every line holding a number must carry a label
 *
 * The verifier passes a bundle only when all of these hold:
 *   1. every field above is present and well formed, result is "pass", and outputs is not empty (a job that wrote
 *      nothing has nothing to prove; 4 Dec plan, step 3);
 *   2. every input, output and check log still exists with the hash written in the bundle;
 *   3. the class exists and lists its checks, and every check the class lists is in the bundle with exit 0 and the
 *      class's own command (a check listed by name only counts the same);
 *      a check the class marks rerun is run again from the class's command (never the bundle's) and must exit 0;
 *   4. the plan exists and carries an approval record (who, message id, time, words), and, for a bundle that ended at
 *      or after SCOPE_RULE_FROM, a scope.paths list (without one the tier script cannot hold the job to the plan's
 *      scope; 4 Dec plan, step 3; older bundles are judged without this rule so the spot audit does not fail them);
 *   5. every page opened is in a manifest book whose sha256 still matches, and the clean rule (decision A) is set
 *      and passes;
 *   6. every claim has a known label, every verified claim names a source, and every number in the report has a label
 *      (Ben, 29 November 2026: any figure without a verified or inferred label fails);
 *   7. the tier script, run again on the job's commit (repo jobs: commit, optional base) or its job {actions, paths},
 *      gives the bundle's tier, and the plan covers that tier (B8192).
 * Schema 2 (4 Dec 2026 plan, step 2) adds decisionsRead: [{id, sha256}], rulesSha256 (registry/autonomy.yaml as it
 * stood when the job ran) and planSha256 (the plan file then), and four more rules:
 *   8. every page opened and every decision read has a receipt in the read log (tools/autonomy/read.mjs) made by this
 *      job (its id) between its start and end;
 *   9. every item in the plan's requiredReading has such a receipt;
 *  10. the read log's chain is intact (every line links to the one before and its signature verifies);
 *  11. the tier and plan cover are judged by the rules and plan with the recorded hashes, found in git history, not by
 *      today's files. Schema 1 bundles keep rules 1 to 7.
 * Runner bundles (4 Dec 2026 plan, step 1) add one rule:
 *  12. a bundle for a class with a runner block in registry/autonomy.yaml, or one that says writtenBy "runner" or carries
 *      a signature, must say writtenBy "runner" and carry an Ed25519 signature that verifies with the runner's public
 *      key committed at registry/keys/runner-ed25519.pub (tools/autonomy/runner/bundle.mjs). Checking needs only that
 *      public key, never the private key or an environment variable, so nobody can verify against a key of their own.
 *      A bundle for such a class written any other way fails, so only the runner can make one pass; a bundle signed
 *      the earlier HMAC way is refused with that reason.
 * It writes <id>.verdict.json beside the bundle: {pass, problems, bundleSha256, verifierSha256, at}.
 *
 *   node tools/autonomy/proof.mjs verify <bundle.json> [...]      exit 0 when every bundle passes, 1 when one fails
 *   node tools/autonomy/proof.mjs hash <file>                     the sha256 to write into a bundle
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {parseTsv} from "./status.mjs";
import {verifyChain, receiptFor, requiredItem, logLines, loadKey, READ_DEFAULTS} from "./read.mjs";
import {signatureProblems, readKey} from "./runner/bundle.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, "../..");
/** The runner's committed public key: the only key runner signatures are checked with. */
export const RUNNER_PUB = path.join(ROOT, "registry", "keys", "runner-ed25519.pub");
export const RULES_FILE = path.join(ROOT, "registry", "autonomy.yaml");
export const PLAN_DIRS = [path.join(ROOT, "registry", "plans"), path.join(ROOT, "registry", "standing-plans")];
export const MANIFEST = "D:/WoDX/book-text/MANIFEST.tsv";
/** Bundles that ended at or after this time need a plan with scope.paths (4 Dec plan, step 3). 17 of the 21 passing
 * bundles on the Main PC on 4 Dec cite a plan with none (autonomy-framework, re-ocr-zip-intake); they keep their rule. */
export const SCOPE_RULE_FROM = "2026-12-04T00:00:00Z";

export const sha256 = buf => crypto.createHash("sha256").update(buf).digest("hex");
export const hashFile = p => sha256(fs.readFileSync(p));
export const loadRules = (file = RULES_FILE) => JSON.parse(fs.readFileSync(file, "utf8"));

/** Plan records by id from the plan folders. A file that does not parse is skipped and reported by the caller. */
export function loadPlans(dirs = PLAN_DIRS) {
  const plans = new Map();
  for ( const d of dirs ) {
    if ( !fs.existsSync(d) ) continue;
    for ( const f of fs.readdirSync(d).filter(f => f.endsWith(".json")).sort() ) {
      try { const p = JSON.parse(fs.readFileSync(path.join(d, f), "utf8")); if ( p.id ) plans.set(p.id, p); } catch {}
    }
  }
  return plans;
}

const LABEL_TAG = /\[(V|I|N)\]|\b(verified|inferred|not checked|not-checked|unmeasured guess)\b/i;
/** Lines of a report that hold a number but no label. Dates, times, PR and issue numbers, versions, hashes and
 * decision numbers are references, not figures, and are left out before looking for a number. */
export function unlabelledNumbers(text) {
  const out = [];
  for ( const [i, raw] of String(text ?? "").split(/\r?\n/).entries() ) {
    const line = raw.replace(/\b\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?\b/g, " ").replace(/\b\d{1,2}:\d{2}(:\d{2})?Z?\b/g, " ")
      .replace(/#\d+/g, " ").replace(/\bB\d{3,5}\b/g, " ").replace(/\bv?\d+\.\d+\.\d+\b/g, " ").replace(/\b[0-9a-f]{7,64}\b/g, " ");
    if ( /\d/.test(line) && !LABEL_TAG.test(raw) ) out.push(i + 1);
  }
  return out;
}

/** The clean rule from autonomy.yaml applied to one manifest row and pdf page. null rule: not set yet (decision A). */
export function isClean(rule, row, page, graderProofs = null) {
  if ( !rule ) return {ok: false, why: "the clean rule waits on Ben's decision A"};
  const g = String(row.interleave ?? "");
  if ( !(rule.grades ?? []).some(p => g.startsWith(p)) ) return {ok: false, why: `grade "${g.split(" (")[0]}" is not clean`};
  if ( rule.noSuspects && String(row.suspect ?? "").trim() ) return {ok: false, why: "same text under several titles"};
  // Decision A: a re-OCR grade counts only with the grader's own output, recorded by an intake proof for this book
  if ( rule.reocrNeedsGraderProof && g.startsWith("re-OCR passed") && !(graderProofs?.has(row.id)) ) return {ok: false, why: "re-OCR grade has no intake proof with the grader's own output (decision A)"};
  if ( rule.flaggedPagesFail ) {
    const m = g.match(/\(pages ([\d,\-]+)\)/);
    if ( m && pageInList(m[1], page) ) return {ok: false, why: `page ${page} is flagged in the grade`};
  }
  return {ok: true};
}
export function pageInList(list, page) {
  return String(list).split(",").some(part => { const [a, b] = part.split("-").map(Number); return b ? page >= a && page <= b : page === a; });
}

/** The job runner's proof folder, from runner/config.json (or WODX_RUNNER_CONFIG). Since the 5 Dec lock-down it is
 * D:/WoDX/runner/proofs, outside D:/WoDX/proofs, so it is named here rather than found under that folder. */
export function runnerProofsDir() {
  try { return JSON.parse(fs.readFileSync(process.env.WODX_RUNNER_CONFIG ?? path.join(HERE, "runner", "config.json"), "utf8")).proofs ?? null; } catch { return null; }
}

/** Books whose re-OCR grade is backed by the grader's own output (decision A): every book listed in a passed
 * book-intake bundle that carries a passing grader-output check. */
export function graderProofBooks(dirs = ["D:/WoDX/proofs", path.join(ROOT, "proofs"), runnerProofsDir()].filter(Boolean)) {
  const out = new Set();
  const walk = d => fs.existsSync(d) ? fs.readdirSync(d, {withFileTypes: true}).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]) : [];
  for ( const f of dirs.flatMap(walk) ) {
    if ( !f.endsWith(".json") || f.endsWith(".verdict.json") ) continue;
    try {
      const b = JSON.parse(fs.readFileSync(f, "utf8")), v = JSON.parse(fs.readFileSync(f.replace(/.json$/, ".verdict.json"), "utf8"));
      if ( b.class === "book-intake" && v.pass && (b.checks ?? []).some(c => c.name === "grader-output" && c.exit === 0) ) for ( const id of b.books ?? [] ) out.add(id);
    } catch {}
  }
  return out;
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/;
const HEX = /^[0-9a-f]{64}$/;

/**
 * Verify one bundle. Everything outside the bundle comes in through `ctx`, so tests can swap it:
 *   rules, plans (Map), manifestRows (array or null when unreadable), root (folder relative paths start from),
 *   rerun(command) -> exit code
 *   schema 2: readLog ({ok, problems, entries} from read.mjs verifyChain), planAt(id, sha256) -> the plan with that
 *   hash or null; retier(bundle, plan) is given that plan and judges by the bundle's rulesSha256
 */
export function verify(bundle, ctx) {
  const P = [], add = m => P.push(m);
  const {rules, plans, root = ROOT} = ctx;
  const abs = p => path.isAbsolute(p) ? p : path.join(root, p);
  // 1. form
  if ( ![1, 2].includes(bundle?.schema) ) add("schema must be 1 or 2");
  const v2 = bundle?.schema === 2;
  if ( v2 ) {
    if ( !Array.isArray(bundle.decisionsRead) ) add("decisionsRead must be a list (schema 2)");
    for ( const k of ["rulesSha256", "planSha256"] ) if ( !HEX.test(bundle[k] ?? "") ) add(`${k} must be a sha256 (schema 2)`);
  }
  for ( const k of ["id", "class", "tier", "plan", "pc", "started", "ended", "result"] ) if ( typeof bundle?.[k] !== "string" || !bundle[k] ) add(`${k} is missing`);
  for ( const k of ["inputs", "outputs", "checks", "pagesOpened", "claims"] ) if ( !Array.isArray(bundle?.[k]) ) add(`${k} must be a list`);
  if ( P.length ) return P;
  if ( !ISO.test(bundle.started) || !ISO.test(bundle.ended) ) add("started and ended must be UTC ISO times");
  else if ( bundle.ended < bundle.started ) add("ended is before started");
  if ( !["GREEN", "AMBER", "RED"].includes(bundle.tier) ) add(`tier "${bundle.tier}" is not GREEN, AMBER or RED`);
  if ( bundle.result !== "pass" ) add(`result is "${bundle.result}", not pass`);
  if ( !bundle.outputs.length ) add("outputs is empty: a bundle must list the files its job wrote");
  // 2. files: a repo job's inputs and outputs are read as they stand at its commit, anything else from disk
  const at = p => {
    if ( bundle.commit && ctx.readAt && !path.isAbsolute(p) ) return ctx.readAt(bundle.commit, p);
    return fs.existsSync(abs(p)) ? fs.readFileSync(abs(p)) : null;
  };
  for ( const [kind, list] of [["input", bundle.inputs], ["output", bundle.outputs]] ) for ( const f of list ) {
    if ( !f?.path || !HEX.test(f?.sha256 ?? "") ) { add(`${kind} entry needs path and sha256`); continue; }
    const buf = at(f.path);
    if ( !buf ) add(`${kind} ${f.path} is missing${bundle.commit && ctx.readAt ? ` at ${bundle.commit}` : ""}`);
    else if ( sha256(buf) !== f.sha256 ) add(`${kind} ${f.path} differs from the job's (hash differs)`);
  }
  // 3. checks
  const cls = rules.classes?.[bundle.class];
  if ( !cls ) add(`job class "${bundle.class}" is not in registry/autonomy.yaml`);
  else if ( !Array.isArray(cls.checks) || !cls.checks.length ) add(`job class "${bundle.class}" lists no checks in registry/autonomy.yaml`);
  for ( const c of bundle.checks ) {
    if ( !c?.name || typeof c.exit !== "number" ) { add("check entry needs name and exit"); continue; }
    if ( c.exit !== 0 ) add(`check ${c.name} exited ${c.exit}`);
    if ( !c.log || !HEX.test(c.logSha256 ?? "") ) add(`check ${c.name} has no log with a hash`);
    else if ( !fs.existsSync(abs(c.log)) ) add(`check ${c.name}: log ${c.log} is missing`);
    else if ( hashFile(abs(c.log)) !== c.logSha256 ) add(`check ${c.name}: log ${c.log} changed since the job`);
  }
  for ( const raw of Array.isArray(cls?.checks) ? cls.checks : [] ) {
    const need = typeof raw === "string" ? {name: raw} : raw ?? {};
    if ( !need.name ) { add(`job class "${bundle.class}" has a check with no name`); continue; }
    const got = bundle.checks.find(c => c?.name === need.name);
    if ( !got ) { add(`required check ${need.name} is not in the bundle`); continue; }
    if ( need.command && got.command !== need.command ) add(`check ${need.name} ran "${got.command}", not the class's command`);
    if ( need.rerun && need.command ) {
      const code = ctx.rerun ? ctx.rerun(need.command) : 1;
      if ( code !== 0 ) add(`check ${need.name} failed when run again (exit ${code})`);
    }
  }
  // 4. plan; schema 2 judges by the plan as it stood when the job ran (its recorded hash)
  let plan = plans.get(bundle.plan);
  if ( v2 && plan ) {
    const then = ctx.planAt ? ctx.planAt(bundle.plan, bundle.planSha256) : null;
    const why = !then && ctx.historyProblem ? ctx.historyProblem() : null;
    if ( !then ) add(`plan "${bundle.plan}" with sha256 ${bundle.planSha256.slice(0, 12)} is not in the plan file's history${why ? `: ${why}` : ""}`);
    else plan = then;
  }
  const ap = plan?.approval;
  if ( !plan ) add(`plan "${bundle.plan}" is not in registry/plans or registry/standing-plans`);
  else {
    if ( !ap?.by || !/^cmsg_/.test(ap.messageId ?? "") || !ISO.test(ap.at ?? "") || !String(ap.words ?? "").trim() ) add(`plan "${bundle.plan}" has no full approval record (by, messageId, at, words)`);
    const paths = plan.scope?.paths;
    if ( String(bundle.ended) >= SCOPE_RULE_FROM && !(Array.isArray(paths) && paths.some(x => String(x ?? "").trim())) ) add(`plan "${bundle.plan}" has no scope.paths, so the job cannot be held to the plan's scope`);
  }
  // 5. pages
  if ( bundle.pagesOpened.length ) {
    if ( !ctx.manifestRows ) add("pages were opened but the manifest is not readable here");
    else {
      const byId = new Map(ctx.manifestRows.map(r => [r.id, r]));
      for ( const pg of bundle.pagesOpened ) {
        const row = byId.get(pg?.book);
        if ( !row ) { add(`book ${pg?.book} is not in the manifest`); continue; }
        if ( row.sha256 !== pg.bookSha256 ) add(`book ${pg.book} changed since the job (manifest hash differs)`);
        const c = isClean(rules.clean?.rule, row, Number(pg.page), ctx.graderProofs ?? null);
        if ( !c.ok ) add(`book ${pg.book} page ${pg.page}: ${c.why}`);
      }
    }
  }
  // 8 to 10 (schema 2): receipts in the read log
  if ( v2 ) {
    const log = ctx.readLog;
    if ( !log ) add("the read log is not readable here");
    else {
      if ( !log.ok ) add(`the read log's chain is broken: ${log.problems.slice(0, 3).join("; ")}`);
      const when = {job: bundle.id, started: bundle.started, ended: bundle.ended};
      for ( const pg of bundle.pagesOpened ) if ( !receiptFor(log.entries, {kind: "book", id: pg?.book, page: Number(pg?.page)}, when) ) add(`no receipt for book ${pg?.book} page ${pg?.page} from this job`);
      for ( const d of bundle.decisionsRead ?? [] ) {
        const id = `B${String(d?.id ?? "").replace(/^B/i, "")}`;
        if ( !receiptFor(log.entries, {kind: "decision", id, ...(d?.sha256 ? {sha256: d.sha256} : {})}, when) ) add(`no receipt for decision ${id} from this job`);
      }
      for ( const x of plan?.requiredReading ?? [] ) {
        const it = requiredItem(x);
        if ( it.kind === "unknown" ) { add(`plan "${bundle.plan}" requiredReading item "${it.id}" is not a decision, book or page`); continue; }
        if ( !receiptFor(log.entries, it, when) ) add(`required reading ${it.kind} ${it.id}${it.page !== undefined ? ` page ${it.page}` : ""} has no receipt from this job`);
      }
    }
  }
  // 12. runner bundles: written and signed by the job runner
  if ( cls?.runner || bundle.writtenBy === "runner" || bundle.signature ) {
    if ( bundle.writtenBy !== "runner" ) add(`class "${bundle.class}" runs only through the job runner, and this bundle was not written by it`);
    else for ( const p of signatureProblems(bundle, ctx.runnerKey ?? null) ) add(p);
  }
  // 6. labels
  const labels = new Set(rules.labels ?? []);
  for ( const [i, c] of bundle.claims.entries() ) {
    if ( !labels.has(c?.label) ) add(`claim ${i + 1} has no label from ${[...labels].join(", ")}`);
    else if ( c.label === "verified" && !String(c.source ?? "").trim() ) add(`claim ${i + 1} is marked verified but names no source`);
  }
  const bare = unlabelledNumbers(bundle.report);
  if ( bare.length ) add(`report lines ${bare.join(", ")} hold a number with no label`);
  // 7. the tier, worked out again by the tier script (B8192): it must match the bundle's and be covered by the plan
  if ( ctx.retier ) {
    const t = ctx.retier(bundle, plan ?? null);
    if ( t.error ) add(`tier could not be worked out again: ${t.error}`);
    else {
      if ( t.tier !== bundle.tier ) add(`the tier script gives ${t.tier}, the bundle says ${bundle.tier}`);
      if ( !t.covered ) add(`tier ${t.tier} is not covered by plan "${bundle.plan}": needs ${t.needs}`);
    }
  }
  return P;
}

/** Verify a bundle file. The verdict is written beside it only when `record` is true (B8206: a re-check must never
 * overwrite the verdict a job was given; the 29 Nov sign-off check did that by accident). */
export function verifyFile(file, ctx, {record = true} = {}) {
  const raw = fs.readFileSync(file);
  let bundle = null, problems;
  try { bundle = JSON.parse(raw.toString("utf8")); problems = verify(bundle, ctx); } catch (e) { problems = [`not readable as JSON: ${e.message}`]; }
  const verdict = {pass: problems.length === 0, problems, bundleSha256: sha256(raw), verifierSha256: hashFile(fileURLToPath(import.meta.url)), at: new Date().toISOString()};
  if ( record ) fs.writeFileSync(file.replace(/\.json$/, ".verdict.json"), JSON.stringify(verdict, null, 1) + "\n");
  return verdict;
}

/** B8206: the base a merged repo bundle was judged against, when the bundle does not name one: the first parent of the
 * main merge that brought its commit in (so the diff is the branch's own change, not an empty one). */
export function mergedBase(commit, main = "origin/main") {
  const git = (...a) => execFileSync("git", ["-C", ROOT, ...a], {encoding: "utf8", stdio: ["ignore", "pipe", "ignore"]}).trim();
  try { git("merge-base", "--is-ancestor", commit, main); } catch { return null; }
  // main's own line, newest first: the oldest commit on it that holds `commit` is the merge that brought it in
  const line = git("rev-list", "--first-parent", "--max-count=2000", main).split("\n").filter(Boolean);
  const holds = x => { try { git("merge-base", "--is-ancestor", commit, x); return true; } catch { return false; } };
  let lo = 0, hi = line.length - 1;  // line[0] holds it; find the last index that still holds it
  if ( !holds(line[0]) ) return null;
  while ( lo < hi ) { const mid = Math.ceil((lo + hi) / 2); if ( holds(line[mid]) ) lo = mid; else hi = mid - 1; }
  return lo + 1 < line.length ? line[lo + 1] : null;
}

/** Every version of a repo file, by its sha256: the working copy and the file at every commit that changed it, on
 * main (origin/main). Used to judge a schema 2 bundle by the rules and plan it recorded. */
const versionCache = new Map();
/** Why main's history cannot be searched here, or null: a shallow clone (as CI checks out) or no origin/main. A
 * schema 2 bundle then fails with this reason, never passes. */
const historyCache = new Map();
export function historyProblem(root = ROOT) {
  if ( historyCache.has(root) ) return historyCache.get(root);
  const git = (...a) => execFileSync("git", ["-C", root, ...a], {stdio: ["ignore", "pipe", "ignore"]}).toString().trim();
  let why = null;
  try { if ( git("rev-parse", "--is-shallow-repository") === "true" ) why = "this checkout is shallow, so main's history cannot be searched (fetch it in full: git fetch --unshallow origin main)"; }
  catch { why = "this folder is not a git checkout, so main's history cannot be searched"; }
  if ( !why ) { try { git("rev-parse", "--verify", "--quiet", "origin/main"); } catch { why = "origin/main is not in this checkout, so main's history cannot be searched (git fetch origin main)"; } }
  historyCache.set(root, why);
  return why;
}
export function versionsOf(rel, root = ROOT) {
  const k = `${root}|${rel}`;
  if ( versionCache.has(k) ) return versionCache.get(k);
  if ( historyProblem(root) ) return new Map();
  const out = new Map(), git = (...a) => execFileSync("git", ["-C", root, ...a], {maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"]});
  // only versions that were on main: an unmerged branch or a working copy could hold looser rules or plans
  try {
    for ( const c of git("log", "--format=%H", "-n", "500", "origin/main", "--", rel).toString().split("\n").filter(Boolean) ) {
      try { const buf = git("show", `${c}:${rel}`); if ( !out.has(sha256(buf)) ) out.set(sha256(buf), buf); } catch {}
    }
  } catch {}
  versionCache.set(k, out);
  return out;
}
/** The repo path of a plan's file: the file in the plan folders whose id is `id`, else <id>.json in registry/plans. */
export function planPath(id, dirs = PLAN_DIRS) {
  for ( const d of dirs ) {
    if ( !fs.existsSync(d) ) continue;
    for ( const f of fs.readdirSync(d).filter(f => f.endsWith(".json")) ) { try { if ( JSON.parse(fs.readFileSync(path.join(d, f), "utf8")).id === id ) return path.relative(ROOT, path.join(d, f)).replace(/\\/g, "/"); } catch {} }
  }
  return `registry/plans/${id}.json`;
}
/** A repo file as it stood for a schema 1 job, never from the job's own change (a job that edits the rules must not
 * be judged by its own edit): a repo job's base (its own, else the merge's first parent), anything else main at the
 * last change before it ended. `at` "ended" takes main before it ended for a repo job too (used for the plan, whose
 * approval words may have been added after the job). */
export function fileAsOf(rel, b, root = ROOT, {at = "base"} = {}) {
  const git = (...a) => execFileSync("git", ["-C", root, ...a], {maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"]});
  try {
    const c = at === "base" && b.commit ? b.base ?? mergedBase(b.commit) : git("log", "-1", "--format=%H", `--before=${b.ended}`, "origin/main", "--", rel).toString().trim();
    return c ? git("show", `${c}:${rel}`) : null;
  } catch { return null; }
}

/** The verifier's context. asOf (the spot audit): a schema 1 bundle's tier is judged by the rules and plan as they
 * stood at its commit (or on main when it ended), and a GREEN suspension that began after it ended does not count;
 * so a later rule change is not counted as a fault in the work (4 Dec plan, step 4). */
export async function defaultCtx({asOf = false} = {}) {
  let manifestRows = null;
  try { manifestRows = parseTsv(fs.readFileSync(MANIFEST, "utf8")); } catch {}
  const T = await import("./tier.mjs"), rules = loadRules();
  const parse = buf => { try { return buf ? JSON.parse(buf.toString("utf8")) : null; } catch { return null; } };
  const rulesFor = b => {
    if ( b.schema === 2 ) return parse(versionsOf("registry/autonomy.yaml").get(b.rulesSha256));
    return asOf ? parse(fileAsOf("registry/autonomy.yaml", b)) ?? rules : rules;
  };
  const stateFor = b => { const s = T.loadState(); return asOf && s.greenSuspended && s.since && Date.parse(s.since) > Date.parse(b.ended) ? {} : s; };
  const planAt = (id, sha) => parse(versionsOf(planPath(id)).get(sha));
  // A repo job names its commit (and optionally its base, default origin/main); the tier is worked out from that diff.
  const retier = (b, planNow) => {
    const r = rulesFor(b);
    if ( !r ) { const why = historyProblem(); return {error: `registry/autonomy.yaml with sha256 ${String(b.rulesSha256).slice(0, 12)} is not in its history${why ? `: ${why}` : ""}`}; }
    const plan = b.schema !== 2 && asOf && planNow ? parse(fileAsOf(planPath(planNow.id), b, ROOT, {at: "ended"})) ?? planNow : planNow;
    if ( b.class !== "repo-change" ) return b.job ? T.classify({actions: b.job.actions ?? [], files: (b.job.paths ?? []).map(p => ({path: p, status: "M", added: 0, removed: 0}))}, {rules: r, plan, state: stateFor(b)}) : {error: "a PC job bundle needs a job {actions, paths}"};
    if ( !b.commit ) return {error: "a repo-change bundle needs its commit"};
    try { return T.classify({files: T.diffOf(b.base ?? mergedBase(b.commit) ?? "origin/main", b.commit), actions: []}, {rules: r, plan, state: stateFor(b)}); }
    catch (e) { return {error: String(e.message).split("\n")[0]}; }
  };
  let readLog = null;
  try { readLog = verifyChain(logLines(process.env.WODX_READ_LOG ?? READ_DEFAULTS.log), loadKey(process.env.WODX_READ_KEY ?? READ_DEFAULTS.key, {create: false})); } catch {}
  const runnerKey = readKey(RUNNER_PUB);
  const readAt = (commit, p) => { try { return execFileSync("git", ["-C", ROOT, "show", `${commit}:${p}`], {maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"]}); } catch { return null; } };
  return {rules, plans: loadPlans(), manifestRows, root: ROOT, retier, readAt, readLog, planAt, historyProblem: () => historyProblem(), graderProofs: graderProofBooks(), runnerKey,
    // Only a command written in registry/autonomy.yaml reaches here. It is split on spaces and run with no shell.
    rerun: cmd => { const tmp = fs.mkdtempSync(path.join(ROOT, ".proof-rerun-"));
      const [exe, ...args] = cmd.split(/\s+/).filter(Boolean).map(a => a.replace("{tmp}", tmp));
      try { execFileSync(exe, args, {cwd: ROOT, stdio: "ignore"}); return 0; } catch (e) { return e.status ?? 1; }
      finally { fs.rmSync(tmp, {recursive: true, force: true}); } }};
}

async function main() {
  const [cmd, ...files] = process.argv.slice(2);
  if ( cmd === "hash" && files.length ) { for ( const f of files ) console.log(`${hashFile(f)}  ${f}`); return; }
  // verify: a job's own first verification, which records its verdict (refused when one exists, unless --again);
  // check: a re-check that prints only and never writes (B8206)
  if ( !["verify", "check"].includes(cmd) || !files.length ) { console.error("usage: proof.mjs verify|check <bundle.json> [...] [--again] | proof.mjs hash <file>"); process.exit(2); }
  // a glob such as proofs/*.json also matches the verdict files: those are never bundles
  const again = files.includes("--again"), list = files.filter(f => f !== "--again" && !f.endsWith(".verdict.json"));
  const ctx = await defaultCtx(); let bad = 0;
  for ( const f of list ) {
    const exists = fs.existsSync(f.replace(/\.json$/, ".verdict.json"));
    if ( cmd === "verify" && exists && !again ) { console.log(`SKIP ${f}: it already has a verdict; use check to re-check it, or --again to record a new one`); continue; }
    const v = verifyFile(f, ctx, {record: cmd === "verify"});
    console.log(`${v.pass ? "PASS" : "FAIL"} ${f}`); for ( const p of v.problems ) console.log(`  - ${p}`);
    if ( !v.pass ) bad++;
  }
  process.exit(bad ? 1 : 0);
}

if ( process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) ) main();
