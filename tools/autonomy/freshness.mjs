#!/usr/bin/env node
/**
 * Freshness alarm (4 Dec 2026 autonomy plan, step 7). Runs on GitHub Actions (.github/workflows/freshness-alarm.yml),
 * so it works when every PC is off. It reads only what the PCs push to GitHub:
 *   - status/STATUS.md on the autonomy-status branch, and the time of that branch's newest commit (the status push);
 *   - each PC's own file on the pc-status branch, registry/pc-status/<pc>.json (all.json and the daily tallies left out);
 * and the limits in registry/autonomy.yaml "freshness". It raises a problem when:
 *   - the status push is older than statusPushMaxMin, or the branch or STATUS.md cannot be read;
 *   - a PC's reading ("time" in its file) is older than its limit (pcReadingMaxMin.<pc>, else .default), or its file
 *     has no usable time or does not parse;
 *   - STATUS.md's "- Job runner:" line shows runnable jobs and no job finished within runnerIdleMaxHours (or none ever),
 *     or the line is missing, or the ledger's signatures FAILED.
 * With problems it opens one issue labelled pc-alert, titled "Freshness alarm", or updates its body when the problems
 * changed. With none it closes that issue. A source it cannot read is a problem, never a pass.
 *
 *   node tools/autonomy/freshness.mjs [--issue]      prints the problems; --issue opens, updates or closes the issue
 * Needs gh with GH_TOKEN (the workflow's token). Exit 0 when it ran (whatever it found), 2 when it could not run.
 */
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "../..");
export const TITLE = "Freshness alarm", LABEL = "pc-alert";
const minutes = (now, t) => (Date.parse(now) - Date.parse(t)) / 60000;

/** The freshness limits from registry/autonomy.yaml; throws when the block is missing or incomplete. */
export function loadLimits(rules) {
  const f = rules?.freshness;
  const ok = f && Number.isFinite(f.statusPushMaxMin) && Number.isFinite(f.pcReadingMaxMin?.default) && Number.isFinite(f.runnerIdleMaxHours);
  if ( !ok ) throw new Error("registry/autonomy.yaml has no complete freshness block (statusPushMaxMin, pcReadingMaxMin.default, runnerIdleMaxHours)");
  return f;
}

/** Parses STATUS.md's fixed "- Job runner:" line (tools/autonomy/status.mjs runnerLine); null when it is not there. */
export function parseRunnerLine(md) {
  const m = String(md ?? "").match(/^- Job runner: last finished (\S+); runnable (\d+) \(ledger (\d+), queue (\d+)\); ledger lines (\d+), signatures (.+)$/m);
  if ( !m ) return null;
  return {lastFinished: m[1] === "none" ? null : m[1], runnable: Number(m[2]), signatures: m[6].trim()};
}

/** Every freshness problem, as plain sentences. Pure: takes what was read and the time now.
 * status: {md, pushedAt} or {error}; pcFiles: {name: raw JSON text} or {error}. */
export function problems({status, pcFiles, limits, now}) {
  const out = [];
  if ( status?.error ) out.push(`The status push could not be read: ${status.error}.`);
  else {
    const age = minutes(now, status.pushedAt);
    if ( !Number.isFinite(age) ) out.push("The status branch's newest commit has no usable time.");
    else if ( age > limits.statusPushMaxMin ) out.push(`The status push is ${Math.round(age)} min old, over its ${limits.statusPushMaxMin} min limit (newest commit on autonomy-status at ${status.pushedAt}).`);
    const r = parseRunnerLine(status.md);
    if ( !r ) out.push("STATUS.md has no \"- Job runner:\" line, so the job runner cannot be checked.");
    else {
      if ( /^FAILED/.test(r.signatures) ) out.push("The job ledger's signatures, chain or anchor FAILED to verify (STATUS.md).");
      const idle = r.lastFinished ? minutes(now, r.lastFinished) / 60 : Infinity;
      if ( r.runnable > 0 && !(idle <= limits.runnerIdleMaxHours) )
        out.push(`The job runner has ${r.runnable} runnable job(s) and ${r.lastFinished ? `no job finished since ${r.lastFinished} (${Math.round(idle * 10) / 10} h)` : "no job has ever finished"}, over its ${limits.runnerIdleMaxHours} h limit.`);
    }
  }
  if ( pcFiles?.error ) out.push(`The PC status files could not be read: ${pcFiles.error}.`);
  else if ( !Object.keys(pcFiles ?? {}).length ) out.push("No PC status files on the pc-status branch.");
  else for ( const name of Object.keys(pcFiles).sort() ) {
    const limit = limits.pcReadingMaxMin[name] ?? limits.pcReadingMaxMin.default;
    let p; try { p = JSON.parse(pcFiles[name]); } catch { out.push(`${name}: its status file does not parse.`); continue; }
    const age = p?.time ? minutes(now, p.time) : NaN;
    if ( !Number.isFinite(age) || age < -5 ) out.push(`${name}: its status file has no usable time.`);
    else if ( age > limit ) out.push(`${name}: its reading is ${Math.round(age)} min old, over its ${limit} min limit (time ${p.time}).`);
  }
  return out;
}

/** The issue body for a list of problems. Problems first, so an unchanged list gives an unchanged body. */
export const body = list => ["The freshness alarm (tools/autonomy/freshness.mjs) found:", "", ...list.map(p => `- ${p}`), "",
  "This issue is updated when the list changes and closed when everything is fresh again. Limits: registry/autonomy.yaml \"freshness\"."].join("\n");

/** What to do with the issue: {act: "open"|"update"|"close"|"none", number?}. `open`: the open alarm issue or null. */
export function decideIssue(list, open) {
  if ( list.length ) return !open ? {act: "open"} : open.body === body(list) ? {act: "none", number: open.number} : {act: "update", number: open.number};
  return open ? {act: "close", number: open.number} : {act: "none"};
}

const gh = args => execFileSync("gh", args, {encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"]});

/** Reads the two branches through the GitHub API. */
export function readRemote(repo, run = gh) {
  let status;
  try {
    const at = JSON.parse(run(["api", `repos/${repo}/commits?sha=autonomy-status&per_page=1`]))[0]?.commit?.committer?.date;
    const md = Buffer.from(JSON.parse(run(["api", `repos/${repo}/contents/status/STATUS.md?ref=autonomy-status`])).content, "base64").toString("utf8");
    status = {md, pushedAt: at};
  } catch (e) { status = {error: String(e.message).split("\n")[0]}; }
  let pcFiles;
  try {
    const list = JSON.parse(run(["api", `repos/${repo}/contents/registry/pc-status?ref=pc-status`]))
      .filter(f => f.type === "file" && /\.json$/.test(f.name) && f.name !== "all.json");
    pcFiles = Object.fromEntries(list.map(f => [path.basename(f.name, ".json"),
      Buffer.from(JSON.parse(run(["api", `repos/${repo}/contents/${f.path}?ref=pc-status`])).content, "base64").toString("utf8")]));
  } catch (e) { pcFiles = {error: String(e.message).split("\n")[0]}; }
  return {status, pcFiles};
}

function main() {
  const repo = process.env.GITHUB_REPOSITORY ?? "thebadman7824/wodx", now = new Date().toISOString();
  let limits;
  try { limits = loadLimits(JSON.parse(fs.readFileSync(path.join(ROOT, "registry", "autonomy.yaml"), "utf8"))); }
  catch (e) { console.error(e.message); process.exit(2); }
  const list = problems({...readRemote(repo), limits, now});
  console.log(list.length ? list.map(p => `PROBLEM ${p}`).join("\n") : "Everything is fresh.");
  if ( !process.argv.includes("--issue") ) return;
  const open = JSON.parse(gh(["api", `repos/${repo}/issues?labels=${LABEL}&state=open&per_page=100`])).find(i => i.title === TITLE) ?? null;
  const d = decideIssue(list, open);
  if ( d.act === "open" ) gh(["api", `repos/${repo}/issues`, "-f", `title=${TITLE}`, "-f", `labels[]=${LABEL}`, "-f", `body=${body(list)}`]);
  if ( d.act === "update" ) gh(["api", "-X", "PATCH", `repos/${repo}/issues/${d.number}`, "-f", `body=${body(list)}`]);
  if ( d.act === "close" ) gh(["api", "-X", "PATCH", `repos/${repo}/issues/${d.number}`, "-f", "state=closed", "-f", `body=Everything was fresh again at ${now}.`]);
  console.log(`issue: ${d.act}${d.number ? ` #${d.number}` : ""}`);
}

if ( process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) ) main();
