#!/usr/bin/env node
/**
 * One status file (Ben, 29 November 2026): every status answer is read from this file, built by script from fixed
 * sources, so the same question gets the same answer. It holds no free text from Claude.
 *
 * Sources (each one's sha256 is recorded, so a reader can tell whether anything changed):
 *   manifest      D:\WoDX\book-text\MANIFEST.tsv               rows by reading-order grade, several-titles suspects
 *   intake        D:\WoDX\book-text\INTAKE-LOG.tsv             re-OCR books taken and refused
 *   overlap       D:\WoDX\reports\overlap\SUMMARY.tsv          the last book-overlap run
 *   pcStatus      origin/pc-status registry/pc-status/all.json each PC's runner, lanes, GPU, with its age
 *   prs           gh: open pull requests and their checks, wodx/gates and wodx/merge-rules results
 *   jobs          gh: open pc-job issues
 *   alerts        gh: open pc-alert issues
 *   nightly       gh: the newest nightly-gates issue
 *   proofs        D:\WoDX\proofs and <repo>/proofs: proof bundles and verifier verdicts (once they exist)
 * A source that cannot be read is reported as unreadable with the reason; it is never guessed or left out.
 *
 *   node tools/autonomy/status.mjs [--out D:\WoDX\status] [--offline] [--publish <clone dir>]
 *   --out       where STATUS.json, STATUS.md and STATUS-public.md go (default D:\WoDX\status)
 *   --offline   skip the gh and git sources (each reported as not read)
 *   --publish   commit STATUS-public.md to the autonomy-status branch from this clone (never forced)
 * Exit 0 when written, 2 on a usage fault.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "../..");
export const DEFAULTS = {
  manifest: "D:/WoDX/book-text/MANIFEST.tsv", intake: "D:/WoDX/book-text/INTAKE-LOG.tsv",
  overlap: "D:/WoDX/reports/overlap/SUMMARY.tsv", proofDirs: ["D:/WoDX/proofs", path.join(ROOT, "proofs")],
  out: "D:/WoDX/status", repo: "thebadman7824/wodx",
};
export const SCHEMA = 1;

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

/** all.json from the pc-status branch: each PC with the age of its reading at `now`. */
export function summarisePcs(all, now) {
  const pcs = all?.pcs ?? all?.hosts ?? all;
  const list = Array.isArray(pcs) ? pcs : Object.entries(pcs ?? {}).map(([k, v]) => ({host: k, ...v}));
  return list.filter(p => p && typeof p === "object" && (p.host || p.time)).map(p => {
    const lanes = Array.isArray(p.lanes) ? p.lanes : [];
    const busy = p.laneBusy ? Object.values(p.laneBusy).filter(Boolean).length : 0;
    const age = p.time ? Math.round((Date.parse(now) - Date.parse(p.time)) / 60000) : null;
    return {host: p.host ?? "?", time: p.time ?? null, ageMinutes: age, runnerUp: p.runnerUp ?? null,
      lanesUp: lanes.filter(l => l.up).length, lanes: lanes.length, lanesBusy: busy,
      gpuLoadPct: p.gpu?.loadPct ?? null, gpuHeld: p.gpu?.jobHeld ?? null,
      ocr: p.ocr ? {workers: p.ocr.workers ?? null, loopUp: p.ocr.loopUp ?? null, lastOutputMin: p.ocr.lastOutputMin ?? null} : null};
  }).sort((a, b) => a.host.localeCompare(b.host));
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

function sortKeys(o) { return Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b))); }

/** Reads one source; returns {ok, value, sha256} or {ok: false, why}. */
function readSource(fn) {
  try { const {value, raw} = fn(); return {ok: true, sha256: raw === undefined ? null : sha(raw), value}; }
  catch (e) { return {ok: false, why: String(e?.message ?? e).split("\n")[0].slice(0, 200)}; }
}

const gh = args => execFileSync("gh", args, {encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"]});

/** Collect every source. `env` lets tests swap paths and the gh and git readers. */
export function collect({paths = DEFAULTS, offline = false, now = new Date().toISOString(), ghRun = gh, gitShow} = {}) {
  const file = p => { const raw = fs.readFileSync(p); return raw; };
  const src = {};
  src.manifest = readSource(() => { const raw = file(paths.manifest); return {raw, value: summariseManifest(parseTsv(raw.toString("utf8")))}; });
  src.intake = readSource(() => { const raw = file(paths.intake); return {raw, value: summariseIntake(parseTsv(raw.toString("utf8")))}; });
  src.overlap = readSource(() => { const raw = file(paths.overlap); return {raw, value: summariseOverlap(raw.toString("utf8"))}; });
  src.proofs = readSource(() => ({value: summariseProofs(paths.proofDirs)}));
  if ( offline ) {
    for ( const k of ["pcStatus", "prs", "jobs", "alerts", "nightly"] ) src[k] = {ok: false, why: "not read (--offline)"};
  } else {
    const show = gitShow ?? (() => {
      execFileSync("git", ["-C", ROOT, "fetch", "-q", "origin", "pc-status"], {stdio: "ignore"});
      return execFileSync("git", ["-C", ROOT, "show", "origin/pc-status:registry/pc-status/all.json"], {encoding: "utf8"});
    });
    src.pcStatus = readSource(() => { const raw = show(); return {raw, value: summarisePcs(JSON.parse(raw), now)}; });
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

/** The status document. `contentHash` is taken over the sources' own hashes (or values, for the proofs count), so
 * the same inputs give the same hash whenever it is built; ages measured against `generated` are left out of it. */
export function build(src, now) {
  const body = {schema: SCHEMA, sources: Object.fromEntries(Object.entries(src).sort(([a], [b]) => a.localeCompare(b)))};
  const basis = Object.entries(body.sources).map(([k, x]) => [k, x.ok, x.sha256 ?? (x.ok ? x.value : x.why)]);
  const contentHash = sha(JSON.stringify([SCHEMA, basis]));
  return {...body, generated: now, contentHash};
}

/** Markdown for the Main PC. `pub` leaves out local paths and source reasons that could name them. */
export function render(doc, {pub = false} = {}) {
  const s = doc.sources, L = [];
  const v = (x, f) => x?.ok ? f(x.value) : pub ? "- not readable" : `- not readable: ${x?.why ?? "missing"}`;
  L.push(`# WoDX status`, ``, `Generated ${doc.generated} by tools/autonomy/status.mjs. Content hash ${doc.contentHash.slice(0, 16)}.`,
    `Every line below is read from a source file or GitHub; nothing is written by hand.`, ``);
  L.push(`## Book text (canonical copy on the Main PC)`);
  L.push(v(s.manifest, m => [`- Manifest rows: ${m.rows}`, `- Reading-order grades: not graded ${m.groups.notGraded}, ok ${m.groups.ok}, re-OCR passed ${m.groups.reocrPassed}, partly interleaved ${m.groups.partlyInterleaved}, interleaved ${m.groups.interleaved}, too little text ${m.groups.tooLittleText}, other ${m.groups.other}`,
    `- Same text under several titles: ${m.suspects}`, `- Ok or re-OCR passed and not a suspect: ${m.okOrReocrNotSuspect} (the strict clean rule, Ben's decision A, also needs an intake proof for a re-OCR grade and an unflagged page)`].join("\n")));
  L.push(v(s.intake, i => `- Re-OCR intake: ${i.taken} taken, ${i.refused} refused, ${i.notSwapped} not swapped; last entry ${i.last ?? "none"}; last refusal ${i.lastRefused ?? "none"}`), ``);
  L.push(`## Book overlap`);
  L.push(v(s.overlap, o => o.last ? `- Last run ${o.last.time} on main ${o.last.main}: exit ${o.last.exit}, failing runs ${o.last.failingRuns}, ${o.last.minutes} min (${o.runs} runs recorded)` : `- No run recorded`), ``);
  L.push(`## PCs`);
  L.push(v(s.pcStatus, pcs => pcs.map(p => `- ${p.host}: reading ${p.ageMinutes ?? "?"} min old, runner ${p.runnerUp ? "up" : "down"}, lanes ${p.lanesUp}/${p.lanes} up, ${p.lanesBusy} busy, GPU ${p.gpuLoadPct ?? "?"}%${p.ocr ? `, OCR workers ${p.ocr.workers}, last OCR output ${p.ocr.lastOutputMin} min ago` : ""}`).join("\n") || "- none listed"), ``);
  L.push(`## Pull requests and gates`);
  L.push(v(s.prs, prs => prs.length ? [`| PR | draft | checks | wodx/gates | wodx/merge-rules | labels |`, `|---|---|---|---|---|---|`,
    ...prs.map(p => `| #${p.number} | ${p.draft ? "yes" : "no"} | ${p.checks} | ${p["wodx/gates"]} | ${p["wodx/merge-rules"]} | ${p.labels.join(", ")} |`)].join("\n") : "- No open pull requests"));
  L.push(v(s.jobs, j => `- Open PC jobs: ${j.open}${j.oldest ? `, oldest opened ${j.oldest}` : ""}`));
  L.push(v(s.alerts, a => `- Open PC alerts: ${a.open}${a.numbers.length ? ` (${a.numbers.map(n => "#" + n).join(", ")})` : ""}`));
  L.push(v(s.nightly, n => n ? `- Newest nightly full gate run: #${n.number}, ${n.created}, ${n.result}, ${n.ageHours} h ago` : "- No nightly full gate run recorded"), ``);
  L.push(`## Proof bundles`);
  L.push(v(s.proofs, p => `- Bundles ${p.bundles}: pass ${p.pass}, fail ${p.fail}, not yet verified ${p.unverified}${pub ? "" : `; folders: ${p.dirs.map(d => `${d.dir} (${d.present ? "present" : "absent"})`).join(", ")}`}`), ``);
  L.push(`## Sources`);
  for ( const [k, x] of Object.entries(s) ) L.push(`- ${k}: ${x.ok ? `read${x.sha256 ? `, sha256 ${x.sha256.slice(0, 16)}` : ""}` : pub ? "not readable" : `not readable (${x.why})`}`);
  return L.join("\n") + "\n";
}

/** Commits the public copy to the autonomy-status branch from `clone`. Fetch, write, commit, push; never forced. */
export function publish(clone, publicMd) {
  const git = (...a) => execFileSync("git", ["-C", clone, ...a], {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]});
  for ( let i = 0; i < 3; i++ ) {
    try { git("fetch", "-q", "origin", "autonomy-status"); git("checkout", "-q", "-B", "autonomy-status", "origin/autonomy-status"); }
    catch { git("checkout", "-q", "--orphan", "autonomy-status"); try { git("rm", "-rqf", "."); } catch {} }
    fs.mkdirSync(path.join(clone, "status"), {recursive: true});
    fs.writeFileSync(path.join(clone, "status", "STATUS.md"), publicMd);
    git("add", "status/STATUS.md");
    if ( !git("status", "--porcelain").trim() ) return "unchanged";
    git("commit", "-q", "-m", "status file");
    try { git("push", "-q", "origin", "autonomy-status"); return "pushed"; } catch { /* someone else pushed: retry */ }
  }
  throw new Error("publish failed after 3 tries");
}

function main() {
  const args = process.argv.slice(2), opt = k => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : null; };
  const out = opt("out") ?? DEFAULTS.out, now = new Date().toISOString();
  const doc = build(collect({offline: args.includes("--offline"), now}), now);
  fs.mkdirSync(out, {recursive: true});
  fs.writeFileSync(path.join(out, "STATUS.json"), JSON.stringify(doc, null, 1) + "\n");
  fs.writeFileSync(path.join(out, "STATUS.md"), render(doc));
  const pubMd = render(doc, {pub: true});
  fs.writeFileSync(path.join(out, "STATUS-public.md"), pubMd);
  const unread = Object.entries(doc.sources).filter(([, x]) => !x.ok).map(([k]) => k);
  console.log(`status written to ${out}; content hash ${doc.contentHash.slice(0, 16)}; unreadable sources: ${unread.join(", ") || "none"}`);
  const clone = opt("publish");
  if ( clone ) console.log(`publish: ${publish(clone, pubMd)}`);
}

if ( process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) ) main();
