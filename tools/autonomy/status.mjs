#!/usr/bin/env node
/**
 * One status file (Ben, 29 November 2026): every status answer is read from this file, built by script from fixed
 * sources, so the same question gets the same answer. It holds no free text from Claude.
 *
 * Sources (each one's sha256 is recorded, so a reader can tell whether anything changed):
 *   manifest      D:\WoDX\book-text\MANIFEST.tsv               rows by reading-order grade, several-titles suspects
 *   intake        D:\WoDX\book-text\INTAKE-LOG.tsv             re-OCR books taken and refused
 *   overlap       D:\WoDX\reports\overlap\SUMMARY.tsv          the last book-overlap run
 *   pcStatus      origin/pc-status registry/pc-status/<pc>.json  each PC's own file (not the combined all.json, which
 *                 only the Main PC's status push rebuilds, so one dead process there made every PC look stale): runner,
 *                 lanes, GPU, with its age; a reading older than 30 minutes counts as no reading
 *   prs           gh: open pull requests and their checks, wodx/gates and wodx/merge-rules results
 *   jobs          gh: open pc-job issues
 *   alerts        gh: open pc-alert issues
 *   nightly       gh: the newest nightly-gates issue
 *   proofs        D:\WoDX\proofs, <repo>/proofs, runner proofs: proof bundles and verifier verdicts (once they exist)
 *   readLog       D:\WoDX\status\read-log.jsonl             read receipts (tools/autonomy/read.mjs): count, chain head,
 *                 and whether the chain is intact (4 Dec plan, step 2)
 *   spotAudit     D:\WoDX\status\spot-audit-*.json          the newest weekly spot audit: picks, failures, canaries (step 4)
 *   runner        ledger, inbox and queue\taken from runner/config.json   the job runner: when a job last finished, how many
 *                 are runnable (unfinished in the ledger, or waiting in the queue), and whether the ledger's signatures,
 *                 chain and anchor verify with the committed public key. The freshness alarm (tools/autonomy/
 *                 freshness.mjs) reads the "- Job runner:" line, so its form is fixed (step 7). A second line counts
 *                 the jobs moved to another PC (ledger state moved) and those waiting for a healthy PC (step 6)
 *   health        D:\WoDX\status\health\<pc>.json         each PC's health reading against registry/autonomy.yaml
 *                 health (tools/autonomy/health.mjs): what blocks jobs there, and its alarms (step 6)
 * A source that cannot be read is reported as unreadable with the reason; it is never guessed or left out.
 *
 * Scheduled checks (step 0 of the 4 Dec autonomy plan): the status file, the daily digest, the nightly full gates, the
 * book overlap and the weekly spot audit each have an interval (SCHEDULE). One that has not reported within twice its
 * interval, or whose last report cannot be found, is a failure line at the top of STATUS.md, not a health line.
 *
 *   node tools/autonomy/status.mjs [--out D:\WoDX\status] [--offline] [--publish <clone dir>]
 *   --out       where STATUS.json, STATUS.md and STATUS-public.md go (default D:\WoDX\status)
 *   --offline   skip the gh and git sources (each reported as not read)
 *   --publish   commit STATUS-public.md (as status/STATUS.md) and the signed done list (status/DONE.md, built by
 *               tools/autonomy/done-list.mjs) to the autonomy-status branch from this clone (never forced)
 * Exit 0 when written, 2 on a usage fault.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {verifyChain, logLines, loadKey} from "./read.mjs";
import {verifyLedger, readLines, readAnchor, latest, TERMINAL} from "./runner/ledger.mjs";
import {readKey} from "./runner/bundle.mjs";
import {buildDone} from "./done-list.mjs";
import {evaluate, loadHealthLimits, readReadings} from "./health.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "../..");
/** The job runner's own paths, from runner/config.json (or WODX_RUNNER_CONFIG): since the 5 Dec lock-down they live
 * under D:/WoDX/runner, and this file is where every reader takes them from (no reader hard-codes them). */
export function runnerConfig(file = process.env.WODX_RUNNER_CONFIG ?? path.join(HERE, "runner", "config.json")) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return {}; }
}
const RUNNER = runnerConfig();
export const DEFAULTS = {
  manifest: "D:/WoDX/book-text/MANIFEST.tsv", intake: "D:/WoDX/book-text/INTAKE-LOG.tsv",
  overlap: "D:/WoDX/reports/overlap/SUMMARY.tsv", proofDirs: ["D:/WoDX/proofs", path.join(ROOT, "proofs"), ...(RUNNER.proofs ? [RUNNER.proofs] : [])],
  out: "D:/WoDX/status", repo: "thebadman7824/wodx",
  readLog: "D:/WoDX/status/read-log.jsonl", readKey: "D:/WoDX/status/keys/read-log.key", spotDir: "D:/WoDX/status",
  // the jobs not yet finished wait in the inbox (not taken yet) and in queue/taken
  ledger: RUNNER.ledger ?? null, runnerQueue: [RUNNER.inbox, RUNNER.queue ? path.join(RUNNER.queue, "taken") : null].filter(Boolean),
  runnerPub: path.join(ROOT, "registry", "keys", "runner-ed25519.pub"), runnerWaiting: RUNNER.waitingFile ?? null,
  healthDir: "D:/WoDX/status/health", rulesFile: path.join(ROOT, "registry", "autonomy.yaml"),
};

/** Each PC's health at `now`: [{pc, ageMin, blocks, alarms}] from its reading and the limits. */
export function summariseHealth(readings, limits, now) {
  return Object.entries(readings).map(([pc, r]) => ({pc, ageMin: r?.at ? Math.round((Date.parse(now) - Date.parse(r.at)) / 60000) : null, ...evaluate(r, limits, now)}))
    .map(({stale, ...x}) => x);
}
const healthLine = h => `- ${h.pc}: ${h.blocks.length ? `BLOCKED (no job starts here): ${h.blocks.join("; ")}` : `jobs may run (reading ${h.ageMin} min old)`}${h.alarms.length ? `; alarms: ${h.alarms.join("; ")}` : ""}`;
/** Moves from the ledger lines and the waiting list: the second runner line. */
export function summariseMoves(lines, waiting) {
  const moved = lines.map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(e => e?.state === "moved");
  const last = moved.at(-1);
  return {moved: moved.length, last: last ? {id: last.id, from: last.from, to: last.to, at: last.at} : null, waiting: waiting?.waiting?.length ?? null, waitingIds: (waiting?.waiting ?? []).map(w => w.id)};
}
const movesLine = m => `- Job moves: ${m.moved} moved to another PC${m.last ? ` (last ${m.last.id}, ${m.last.from} to ${m.last.to}, ${m.last.at})` : ""}; waiting for a healthy PC: ${m.waiting ?? "not recorded yet"}${m.waitingIds.length ? ` (${m.waitingIds.join(", ")})` : ""}`;

/** The job runner from its ledger lines and queue file names: last finished job, runnable count, signature check.
 * `pub` null: the signatures are not checked, and the value says so. `anchor`: the ledger's .head (readAnchor), so lines
 * cut off the end fail the check too. */
export function summariseRunner(lines, queueFiles, pub, anchor) {
  const parsed = lines.map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(e => e?.id);
  const fin = parsed.filter(e => e.state === "passed" || e.state === "failed").map(e => e.at).filter(Boolean).sort();
  const unfinished = [...latest(parsed).values()].filter(e => !TERMINAL.has(e.state)).length;
  const signatures = !lines.length ? "nothing to check" : !pub ? "not checked: no public key"
    : verifyLedger(lines, pub, anchor).ok ? "verified" : "FAILED";
  return {lastFinished: fin.at(-1) ?? null, runnable: unfinished + queueFiles.length, ledgerUnfinished: unfinished, queued: queueFiles.length, lines: lines.length, signatures};
}
/** The fixed "- Job runner:" line the freshness alarm parses. */
export const runnerLine = r => `- Job runner: last finished ${r.lastFinished ?? "none"}; runnable ${r.runnable} (ledger ${r.ledgerUnfinished}, queue ${r.queued}); ledger lines ${r.lines}, signatures ${r.signatures}`;
export const SCHEMA = 1;
/** A PC reading older than this many minutes is no reading (4 Dec plan, step 0). */
export const STALE_MIN = 30;
/** Every scheduled check and how often it runs (minutes), from the Main PC's scheduled tasks as of 4 Dec 2026. */
export const SCHEDULE = [
  {key: "status", name: "status file", intervalMin: 15},
  {key: "digest", name: "daily digest", intervalMin: 24 * 60},
  {key: "nightly", name: "nightly full gates", intervalMin: 24 * 60},
  {key: "overlap", name: "book overlap", intervalMin: 24 * 60},
  {key: "spot", name: "weekly spot audit", intervalMin: 7 * 24 * 60},
];

export const sha = buf => crypto.createHash("sha256").update(buf).digest("hex");

/** Tab-separated text with a header line to row objects. A doubled byte-order mark on the first name is removed. */
export function parseTsv(text) {
  const lines = String(text).replace(/\r\n/g, "\n").split("\n").filter(l => l.length);
  if ( !lines.length ) return [];
  const head = lines[0].replace(/^(\uFEFF|\u00EF\u00BB\u00BF)+/, "").split("\t");
  return lines.slice(1).map(l => { const c = l.split("\t"); return Object.fromEntries(head.map((h, i) => [h, c[i] ?? ""])); });
}

/** The manifest's reading-order column sorted into fixed groups. The rule for "clean" waits on Ben (decision A), so
 * the clean rule itself (decision A, registry/autonomy.yaml) is applied per page by the gates and the verifier. */
export function gradeGroup(g) {
  const v = String(g ?? "").trim();
  if ( v === "" || v === "not graded" ) return "notGraded";
  if ( /^re-OCR passed/.test(v) ) return "reocrPassed";
  if ( /^ok\b/.test(v) ) return "ok";
  if ( /^partly interleaved/.test(v) ) return "partlyInterleaved";
  if ( /^interleaved/.test(v) ) return "interleaved";
  if ( /^too little text/.test(v) ) return "tooLittleText";
  return "other";
}

export function summariseManifest(rows) {
  const groups = {notGraded: 0, ok: 0, reocrPassed: 0, partlyInterleaved: 0, interleaved: 0, tooLittleText: 0, other: 0};
  let suspects = 0, okOrReocrNotSuspect = 0;
  for ( const r of rows ) {
    const g = gradeGroup(r.interleave); groups[g]++;
    const sus = String(r.suspect ?? "").trim() !== "";
    if ( sus ) suspects++;
    if ( (g === "ok" || g === "reocrPassed") && !sus ) okOrReocrNotSuspect++;
  }
  const bySource = {};
  for ( const r of rows ) bySource[r.source || "(none)"] = (bySource[r.source || "(none)"] ?? 0) + 1;
  return {rows: rows.length, groups, suspects, okOrReocrNotSuspect, bySource: sortKeys(bySource)};
}

export function summariseIntake(rows) {
  const out = {taken: 0, refused: 0, notSwapped: 0, other: 0, last: null, lastRefused: null};
  for ( const r of rows ) {
    const a = r.action ?? "";
    if ( /^(replaced|added)/.test(a) && !/\(dry\)/.test(a) ) out.taken++;
    else if ( /^refused/.test(a) ) { out.refused++; if ( !out.lastRefused || r.time > out.lastRefused ) out.lastRefused = r.time; }
    else if ( /^not swapped/.test(a) ) out.notSwapped++;
    else out.other++;
    if ( !out.last || r.time > out.last ) out.last = r.time;
  }
  return out;
}

/** The last line of the overlap SUMMARY.tsv (no header): time, "main <sha>", "exit N", "failing runs N", "minutes N". */
export function summariseOverlap(text) {
  const lines = String(text).replace(/\r\n/g, "\n").split("\n").filter(l => l.trim() && !/^time\t/.test(l));
  if ( !lines.length ) return {runs: 0, last: null};
  const c = lines.at(-1).split("\t"), num = (s, k) => { const m = String(s ?? "").match(new RegExp(`${k}\\s+(-?[\\d.]+)`)); return m ? Number(m[1]) : null; };
  return {runs: lines.length, last: {time: c[0], main: (c[1] ?? "").replace(/^main\s+/, ""), exit: num(c[2], "exit"),
    failingRuns: num(c[3], "failing runs"), minutes: num(c[4], "minutes")}};
}

/** PC readings at `now`: an all.json document, or a list of each PC's own reading. A reading more than STALE_MIN
 * minutes old, or with no time, is marked noReading. */
export function summarisePcs(all, now) {
  const pcs = all?.pcs ?? all?.hosts ?? all;
  const list = Array.isArray(pcs) ? pcs : Object.entries(pcs ?? {}).map(([k, v]) => ({host: k, ...v}));
  return list.filter(p => p && typeof p === "object" && (p.host || p.time)).map(p => {
    const lanes = Array.isArray(p.lanes) ? p.lanes : [];
    const busy = p.laneBusy ? Object.values(p.laneBusy).filter(Boolean).length : 0;
    // an unreadable time, or one more than 5 minutes in the future (clock skew), is no reading: never a live PC
    const t = p.time ? Date.parse(p.time) : NaN, raw = Number.isFinite(t) ? Math.round((Date.parse(now) - t) / 60000) : null;
    const age = raw !== null && raw >= -5 ? raw : null;
    return {host: p.host ?? "?", time: p.time ?? null, ageMinutes: age, noReading: age === null || age > STALE_MIN, runnerUp: p.runnerUp ?? null,
      lanesUp: lanes.filter(l => l.up).length, lanes: lanes.length, lanesBusy: busy,
      gpuLoadPct: p.gpu?.loadPct ?? null, gpuHeld: p.gpu?.jobHeld ?? null,
      ocr: p.ocr ? {workers: p.ocr.workers ?? null, loopUp: p.ocr.loopUp ?? null, lastOutputMin: p.ocr.lastOutputMin ?? null} : null};
  }).sort((a, b) => a.host.localeCompare(b.host));
}

/** Each PC's own file ({name: raw JSON text}) to readings. A file that does not parse is listed as no reading with the
 * reason, never left out. The file name stands in for a missing host. */
export function summarisePcFiles(files, now) {
  const good = [], bad = [];
  for ( const [name, raw] of Object.entries(files) ) {
    try { const p = JSON.parse(raw); good.push({...p, host: p.host ?? name}); }
    catch (e) { bad.push({host: name, time: null, ageMinutes: null, noReading: true, why: "not readable as JSON", runnerUp: null, lanesUp: 0, lanes: 0, lanesBusy: 0, gpuLoadPct: null, gpuHeld: null, ocr: null}); }
  }
  return [...summarisePcs(good, now), ...bad].sort((a, b) => a.host.localeCompare(b.host));
}

/** The last report time of each scheduled check: the nightly and overlap ones from their sources, the others from
 * `local` (status: the previous STATUS.json; digest: the previous DIGEST.md; spot: the newest spot-audit report).
 * undefined: the source could not be read; null: it was read and holds no report. */
export function lastRuns(src, local = {}) {
  const from = (k, f) => src[k]?.ok ? f(src[k].value) ?? null : undefined;
  return {status: local.status, digest: local.digest, spot: local.spot,
    nightly: from("nightly", n => n?.created), overlap: from("overlap", o => o?.last?.time)};
}

/** Scheduled checks that have not reported within twice their interval at `now`, each with the reason. */
export function overdue(runs, now, schedule = SCHEDULE) {
  const out = [];
  for ( const c of schedule ) {
    const last = runs[c.key], limit = 2 * c.intervalMin, every = fmtMin(c.intervalMin);
    if ( last === undefined ) { out.push({...c, last: null, ageMinutes: null, why: `its last report could not be read (due every ${every})`}); continue; }
    if ( last === null || Number.isNaN(Date.parse(last)) ) { out.push({...c, last: null, ageMinutes: null, why: `no report found (due every ${every})`}); continue; }
    const age = Math.round((Date.parse(now) - Date.parse(last)) / 60000);
    if ( age > limit ) out.push({...c, last, ageMinutes: age, why: `last reported ${last}, ${fmtMin(age)} ago; due every ${every}`});
  }
  return out;
}
export const fmtMin = m => m >= 2 * 24 * 60 ? `${Math.round(m / 144) / 10} days` : m >= 120 ? `${Math.round(m / 6) / 10} h` : `${m} min`;

/** The local last-report times: the previous STATUS.json in `out`, the "Built" time in `digestFile`, the newest
 * spot-audit-*.json in `out`. A file that is missing gives null; one that cannot be read gives undefined. */
export function readLocalRuns({out = DEFAULTS.out, digestFile = path.join(out, "DIGEST.md")} = {}) {
  const tryRead = (f, pick) => { if ( !fs.existsSync(f) ) return null; try { return pick(fs.readFileSync(f, "utf8")) ?? null; } catch { return undefined; } };
  const status = tryRead(path.join(out, "STATUS.json"), t => JSON.parse(t).generated);
  const digest = tryRead(digestFile, t => (t.match(/^Built (\S+) by tools\/autonomy\/digest\.mjs/m) ?? [])[1]);
  let spot = null;
  try {
    const reps = fs.existsSync(out) ? fs.readdirSync(out).filter(f => /^spot-audit-.*\.json$/.test(f)) : [];
    for ( const f of reps ) { const at = tryRead(path.join(out, f), t => JSON.parse(t).at); if ( at === undefined ) { spot = spot ?? undefined; continue; } if ( at && (!spot || at > spot) ) spot = at; }
  } catch { spot = undefined; }
  return {status, digest, spot};
}

const CONTEXTS = ["checks", "wodx/gates", "wodx/merge-rules"];
/** Open pull requests with the state of the three results that decide a merge. */
export function summarisePrs(prs) {
  return prs.map(p => {
    const roll = p.statusCheckRollup ?? [], res = {};
    for ( const c of CONTEXTS ) {
      const hit = roll.filter(x => (x.context ?? x.name) === c).at(-1);
      res[c] = hit ? String(hit.state ?? hit.conclusion ?? hit.status ?? "").toLowerCase() || "unknown" : "none";
    }
    return {number: p.number, draft: !!p.isDraft, labels: (p.labels ?? []).map(l => l.name).sort(), updated: p.updatedAt ?? null, ...res};
  }).sort((a, b) => a.number - b.number);
}

/** Proof bundles and their verdicts in the given folders. A bundle is <id>.json; its verdict is <id>.verdict.json. */
export function summariseProofs(dirs, fsx = fs) {
  const out = {bundles: 0, pass: 0, fail: 0, unverified: 0, dirs: []};
  for ( const d of dirs ) {
    if ( !fsx.existsSync(d) ) { out.dirs.push({dir: d, present: false}); continue; }
    out.dirs.push({dir: d, present: true});
    const walk = p => fsx.readdirSync(p, {withFileTypes: true}).flatMap(e => e.isDirectory() ? walk(path.join(p, e.name)) : [path.join(p, e.name)]);
    for ( const f of walk(d) ) {
      if ( !f.endsWith(".json") || f.endsWith(".verdict.json") ) continue;
      out.bundles++;
      const v = f.replace(/\.json$/, ".verdict.json");
      if ( !fsx.existsSync(v) ) { out.unverified++; continue; }
      try { JSON.parse(fsx.readFileSync(v, "utf8")).pass === true ? out.pass++ : out.fail++; } catch { out.fail++; }
    }
  }
  return out;
}

/** The read log: receipts, chain head and whether the chain is intact. A missing log is an empty, intact chain. */
export function summariseReadLog(lines, key) {
  const c = verifyChain(lines, key);
  return {receipts: c.count, head: c.head, intact: c.ok, problems: c.problems.slice(0, 3)};
}

/** The newest spot-audit-*.json in `dir` (by its own "at"), summarised; null when there is none. */
export function newestSpotAudit(dir, fsx = fs) {
  if ( !fsx.existsSync(dir) ) return null;
  let best = null;
  for ( const f of fsx.readdirSync(dir).filter(f => /^spot-audit-.*\.json$/.test(f)) ) {
    let r; try { r = JSON.parse(fsx.readFileSync(path.join(dir, f), "utf8")); } catch { continue; }  // one bad file never hides the rest
    if ( r && (!best || String(r.at) > String(best.at)) ) best = r;
  }
  if ( !best ) return null;
  const can = best.canaries ?? null;
  return {at: best.at, seed: best.seed, pool: best.pool, picked: best.picked, failures: best.failures, hitRate: best.hitRate,
    ledgerUnverified: best.ledgerUnverified ?? null,
    canaries: can ? {run: can.length, failedAsExpected: can.filter(c => c.failedAsExpected).length, passed: can.filter(c => !c.failedAsExpected).map(c => c.name)} : null,
    control: best.control ? {pass: !!best.control.pass, problems: (best.control.problems ?? []).slice(0, 3)} : null};
}

/** Every failure line the status file and the digest put at the top: overdue checks, a broken read-log chain, and a
 * spot-audit canary that passed (it should have failed). */
export function failureLines(doc) {
  const out = (doc.overdue ?? []).map(o => `- FAILED: ${o.name} has not reported within twice its interval: ${o.why}.`);
  const rl = doc.sources?.readLog;
  if ( rl?.ok && !rl.value.intact ) out.push(`- FAILED: the read log's chain is broken: ${rl.value.problems.join("; ")}.`);
  const sa = doc.sources?.spotAudit;
  if ( sa?.ok && sa.value?.canaries?.passed?.length ) out.push(`- FAILED: spot-audit canaries passed that must fail: ${sa.value.canaries.passed.join(", ")}.`);
  if ( sa?.ok && sa.value?.control && !sa.value.control.pass ) out.push(`- FAILED: the spot audit's control bundle did not pass, so its canaries prove nothing: ${sa.value.control.problems.join("; ")}.`);
  return out;
}

function sortKeys(o) { return Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b))); }

/** Reads one source; returns {ok, value, sha256} or {ok: false, why}. */
function readSource(fn) {
  try { const {value, raw} = fn(); return {ok: true, sha256: raw === undefined ? null : sha(raw), value}; }
  catch (e) { return {ok: false, why: String(e?.message ?? e).split("\n")[0].slice(0, 200)}; }
}

const gh = args => execFileSync("gh", args, {encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"]});

/** Collect every source. `env` lets tests swap paths and the gh and git readers. */
export function collect({paths = DEFAULTS, offline = false, now = new Date().toISOString(), ghRun = gh, gitShow, pcFiles} = {}) {
  const file = p => { const raw = fs.readFileSync(p); return raw; };
  const src = {};
  src.manifest = readSource(() => { const raw = file(paths.manifest); return {raw, value: summariseManifest(parseTsv(raw.toString("utf8")))}; });
  src.intake = readSource(() => { const raw = file(paths.intake); return {raw, value: summariseIntake(parseTsv(raw.toString("utf8")))}; });
  src.overlap = readSource(() => { const raw = file(paths.overlap); return {raw, value: summariseOverlap(raw.toString("utf8"))}; });
  src.proofs = readSource(() => ({value: summariseProofs(paths.proofDirs)}));
  // read before anything else is collected, so a test's own paths (without these) leave them out
  if ( paths.readLog ) src.readLog = readSource(() => { const lines = logLines(paths.readLog);
    return {raw: lines.join("\n"), value: summariseReadLog(lines, loadKey(paths.readKey, {create: false}))}; });
  if ( paths.spotDir ) src.spotAudit = readSource(() => ({value: newestSpotAudit(paths.spotDir)}));
  if ( paths.healthDir ) src.health = readSource(() => {
    const limits = loadHealthLimits(JSON.parse(fs.readFileSync(paths.rulesFile, "utf8"))), readings = readReadings(paths.healthDir);
    return {raw: JSON.stringify(readings), value: summariseHealth(readings, limits, now)}; });
  if ( paths.ledger ) src.runner = readSource(() => {
    const lines = readLines(paths.ledger);
    const queue = [paths.runnerQueue ?? []].flat().filter(d => fs.existsSync(d)).flatMap(d => fs.readdirSync(d).filter(f => f.endsWith(".json"))).sort();
    const r = summariseRunner(lines, queue, readKey(paths.runnerPub), readAnchor(paths.ledger));
    let waiting = null; try { waiting = JSON.parse(fs.readFileSync(paths.runnerWaiting, "utf8")); } catch {}
    r.moves = summariseMoves(lines, waiting);
    return {raw: [...lines, ...queue].join("\n"), value: r}; });
  if ( offline ) {
    for ( const k of ["pcStatus", "prs", "jobs", "alerts", "nightly"] ) src[k] = {ok: false, why: "not read (--offline)"};
  } else {
    // gitShow (tests, and the old way): the combined all.json. Otherwise each PC's own file.
    if ( gitShow ) src.pcStatus = readSource(() => { const raw = gitShow(); return {raw, value: summarisePcs(JSON.parse(raw), now)}; });
    else src.pcStatus = readSource(() => { const files = (pcFiles ?? readPcFiles)();
      if ( !Object.keys(files).length ) throw new Error("no PC files on the pc-status branch");
      const raw = Object.keys(files).sort().map(k => `${k}\n${files[k]}`).join("\n");
      return {raw, value: summarisePcFiles(files, now)}; });
    src.prs = readSource(() => { const raw = ghRun(["pr", "list", "--repo", paths.repo, "--state", "open", "--limit", "200",
      "--json", "number,isDraft,labels,updatedAt,statusCheckRollup"]); return {raw, value: summarisePrs(JSON.parse(raw))}; });
    const issues = (label, extra = []) => ghRun(["issue", "list", "--repo", paths.repo, "--label", label, ...extra, "--limit", "200", "--json", "number,title,createdAt,updatedAt"]);
    src.jobs = readSource(() => { const raw = issues("pc-job", ["--state", "open"]); const v = JSON.parse(raw);
      return {raw, value: {open: v.length, oldest: v.map(i => i.createdAt).sort()[0] ?? null}}; });
    src.alerts = readSource(() => { const raw = issues("pc-alert", ["--state", "open"]); const v = JSON.parse(raw);
      return {raw, value: {open: v.length, numbers: v.map(i => i.number).sort((a, b) => a - b)}}; });
    src.nightly = readSource(() => { const raw = issues("nightly-gates", ["--state", "all"]); const v = JSON.parse(raw).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const n = v[0]; return {raw, value: n ? {number: n.number, created: n.createdAt, result: /FAILED/.test(n.title) ? "failed" : /passed|PASSED/.test(n.title) ? "passed" : "unknown",
        ageHours: Math.round((Date.parse(now) - Date.parse(n.createdAt)) / 360000) / 10} : null}; });
  }
  return src;
}

/** Each PC's own file on the pc-status branch, {name: raw text}; all.json and the daily tallies are left out. */
export function readPcFiles() {
  const git = (...a) => execFileSync("git", ["-C", ROOT, ...a], {encoding: "utf8", maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"]});
  git("fetch", "-q", "origin", "pc-status");
  const names = git("ls-tree", "--name-only", "origin/pc-status", "registry/pc-status/").split("\n").map(s => s.trim())
    .filter(f => /^registry\/pc-status\/[^/]+\.json$/.test(f) && !f.endsWith("/all.json"));
  return Object.fromEntries(names.map(f => [path.basename(f, ".json"), git("show", `origin/pc-status:${f}`)]));
}

/** The status document. `contentHash` is taken over the sources' own hashes (or values, for the proofs count), so
 * the same inputs give the same hash whenever it is built; ages measured against `generated` are left out of it. */
export function build(src, now, {local = {}} = {}) {
  const body = {schema: SCHEMA, sources: Object.fromEntries(Object.entries(src).sort(([a], [b]) => a.localeCompare(b)))};
  const basis = Object.entries(body.sources).map(([k, x]) => [k, x.ok, x.sha256 ?? (x.ok ? x.value : x.why)]);
  const contentHash = sha(JSON.stringify([SCHEMA, basis]));
  // the run times and what is overdue depend on `now`, so they stay out of the content hash
  const runs = lastRuns(src, local);
  return {...body, generated: now, contentHash, runs, overdue: overdue(runs, now)};
}

/** Markdown for the Main PC. `pub` leaves out local paths and source reasons that could name them. */
export function render(doc, {pub = false} = {}) {
  const s = doc.sources, L = [];
  const v = (x, f) => x?.ok ? f(x.value) : pub ? "- not readable" : `- not readable: ${x?.why ?? "missing"}`;
  L.push(`# WoDX status`, ``, `Generated ${doc.generated} by tools/autonomy/status.mjs. Content hash ${doc.contentHash.slice(0, 16)}.`,
    `Every line below is read from a source file or GitHub; nothing is written by hand.`, ``);
  if ( doc.overdue ) {
    const f = failureLines(doc);
    L.push(`## Failures`);
    L.push(f.length ? f.join("\n") : `- None: every scheduled check reported within twice its interval, the read log is intact and no canary passed.`, ``);
  }
  L.push(`## Book text (canonical copy on the Main PC)`);
  L.push(v(s.manifest, m => [`- Manifest rows: ${m.rows}`, `- Reading-order grades: not graded ${m.groups.notGraded}, ok ${m.groups.ok}, re-OCR passed ${m.groups.reocrPassed}, partly interleaved ${m.groups.partlyInterleaved}, interleaved ${m.groups.interleaved}, too little text ${m.groups.tooLittleText}, other ${m.groups.other}`,
    `- Same text under several titles: ${m.suspects}`, `- Ok or re-OCR passed and not a suspect: ${m.okOrReocrNotSuspect} (the strict clean rule, Ben's decision A, also needs an intake proof for a re-OCR grade and an unflagged page)`].join("\n")));
  L.push(v(s.intake, i => `- Re-OCR intake: ${i.taken} taken, ${i.refused} refused, ${i.notSwapped} not swapped; last entry ${i.last ?? "none"}; last refusal ${i.lastRefused ?? "none"}`), ``);
  L.push(`## Book overlap`);
  L.push(v(s.overlap, o => o.last ? `- Last run ${o.last.time} on main ${o.last.main}: exit ${o.last.exit}, failing runs ${o.last.failingRuns}, ${o.last.minutes} min (${o.runs} runs recorded)` : `- No run recorded`), ``);
  L.push(`## PCs`);
  L.push(v(s.pcStatus, pcs => pcs.map(p => p.noReading ? `- ${p.host}: no reading (${p.why ?? (p.ageMinutes === null ? "no usable time in its file" : `the newest is ${p.ageMinutes} min old, over ${STALE_MIN}`)})` : `- ${p.host}: reading ${p.ageMinutes ?? "?"} min old, runner ${p.runnerUp ? "up" : "down"}, lanes ${p.lanesUp}/${p.lanes} up, ${p.lanesBusy} busy, GPU ${p.gpuLoadPct ?? "?"}%${p.ocr ? `, OCR workers ${p.ocr.workers}, last OCR output ${p.ocr.lastOutputMin} min ago` : ""}`).join("\n") || "- none listed"), ``);
  L.push(`## Pull requests and gates`);
  L.push(v(s.prs, prs => prs.length ? [`| PR | draft | checks | wodx/gates | wodx/merge-rules | labels |`, `|---|---|---|---|---|---|`,
    ...prs.map(p => `| #${p.number} | ${p.draft ? "yes" : "no"} | ${p.checks} | ${p["wodx/gates"]} | ${p["wodx/merge-rules"]} | ${p.labels.join(", ")} |`)].join("\n") : "- No open pull requests"));
  L.push(v(s.jobs, j => `- Open PC jobs: ${j.open}${j.oldest ? `, oldest opened ${j.oldest}` : ""}`));
  L.push(v(s.alerts, a => `- Open PC alerts: ${a.open}${a.numbers.length ? ` (${a.numbers.map(n => "#" + n).join(", ")})` : ""}`));
  L.push(v(s.nightly, n => n ? `- Newest nightly full gate run: #${n.number}, ${n.created}, ${n.result}, ${n.ageHours} h ago` : "- No nightly full gate run recorded"), ``);
  L.push(`## Proof bundles`);
  L.push(v(s.proofs, p => `- Bundles ${p.bundles}: pass ${p.pass}, fail ${p.fail}, not yet verified ${p.unverified}${pub ? "" : `; folders: ${p.dirs.map(d => `${d.dir} (${d.present ? "present" : "absent"})`).join(", ")}`}`), ``);
  if ( s.runner ) {
    L.push(`## Job runner`);
    L.push(v(s.runner, r => [runnerLine(r), ...(r.moves ? [movesLine(r.moves)] : [])].join("\n")), ``);
  }
  if ( s.health ) {
    L.push(`## PC health`);
    L.push(v(s.health, hs => hs.map(healthLine).join("\n")), ``);
  }
  if ( s.readLog ) {
    L.push(`## Read receipts`);
    L.push(v(s.readLog, r => `- ${r.receipts} receipts; chain head ${r.head.slice(0, 16)}; ${r.intact ? "intact" : `BROKEN: ${r.problems.join("; ")}`}`), ``);
  }
  if ( s.spotAudit ) {
    L.push(`## Spot audit`);
    L.push(v(s.spotAudit, a => !a ? "- No spot audit recorded" : [`- Last run ${a.at}: ${a.picked} of ${a.pool} done items re-done, ${a.failures} failed, hit rate ${a.hitRate ?? "n/a"}${a.ledgerUnverified != null ? `; ${a.ledgerUnverified} ledger jobs with no verdict in the pool` : ""}`,
      a.canaries ? `- Canaries: ${a.canaries.failedAsExpected} of ${a.canaries.run} failed as they must${a.canaries.passed.length ? `; PASSED (must fail): ${a.canaries.passed.join(", ")}` : ""}` : `- Canaries: none in this report (an audit from before canaries)`].join("\n")), ``);
  }
  L.push(`## Sources`);
  for ( const [k, x] of Object.entries(s) ) L.push(`- ${k}: ${x.ok ? `read${x.sha256 ? `, sha256 ${x.sha256.slice(0, 16)}` : ""}` : pub ? "not readable" : `not readable (${x.why})`}`);
  return L.join("\n") + "\n";
}

/** Commits the public copy, and any `extra` files ({name under status/: text}), to the autonomy-status branch from
 * `clone`. Fetch, write, commit, push; never forced. */
export function publish(clone, publicMd, extra = {}) {
  const git = (...a) => execFileSync("git", ["-C", clone, ...a], {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]});
  for ( let i = 0; i < 3; i++ ) {
    try { git("fetch", "-q", "origin", "autonomy-status"); git("checkout", "-q", "-B", "autonomy-status", "origin/autonomy-status"); }
    catch { git("checkout", "-q", "--orphan", "autonomy-status"); try { git("rm", "-rqf", "."); } catch {} }
    fs.mkdirSync(path.join(clone, "status"), {recursive: true});
    fs.writeFileSync(path.join(clone, "status", "STATUS.md"), publicMd);
    git("add", "status/STATUS.md");
    for ( const [name, text] of Object.entries(extra) ) { fs.writeFileSync(path.join(clone, "status", name), text); git("add", `status/${name}`); }
    if ( !git("status", "--porcelain").trim() ) return "unchanged";
    git("commit", "-q", "-m", "status file");
    try { git("push", "-q", "origin", "autonomy-status"); return "pushed"; } catch { /* someone else pushed: retry */ }
  }
  throw new Error("publish failed after 3 tries");
}

function main() {
  const args = process.argv.slice(2), opt = k => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : null; };
  const out = opt("out") ?? DEFAULTS.out, now = new Date().toISOString();
  const local = readLocalRuns({out});  // read before STATUS.json is overwritten: its time is the previous run's
  const doc = build(collect({offline: args.includes("--offline"), now}), now, {local});
  fs.mkdirSync(out, {recursive: true});
  fs.writeFileSync(path.join(out, "STATUS.json"), JSON.stringify(doc, null, 1) + "\n");
  fs.writeFileSync(path.join(out, "STATUS.md"), render(doc));
  const pubMd = render(doc, {pub: true});
  fs.writeFileSync(path.join(out, "STATUS-public.md"), pubMd);
  const doneMd = buildDone(now);
  fs.writeFileSync(path.join(out, "DONE.md"), doneMd);
  const unread = Object.entries(doc.sources).filter(([, x]) => !x.ok).map(([k]) => k);
  console.log(`status written to ${out}; content hash ${doc.contentHash.slice(0, 16)}; unreadable sources: ${unread.join(", ") || "none"}; overdue checks: ${doc.overdue.map(o => o.key).join(", ") || "none"}`);
  const clone = opt("publish");
  if ( clone ) console.log(`publish: ${publish(clone, pubMd, {"DONE.md": doneMd})}`);
}

if ( process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) ) main();
