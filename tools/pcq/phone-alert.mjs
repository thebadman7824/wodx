#!/usr/bin/env node
/**
 * Alerts to Ben's phone (5 Dec 2026, Ben's pick "Through the Telegram watcher"). Every PC already raises its alerts as
 * pc-alert issues on GitHub (reader watchdog, re-OCR pipeline events, asks waiting on Ben), but GitHub sends no
 * notification for issues opened with Ben's own token. The approval watcher on the Main PC holds the Telegram bot,
 * and from rev 6 it sends on, as plain text, each *.json file in D:\WoDX\pcq\alerts-out (at most 6 an hour, nothing
 * run from them, the token never leaves it).
 *
 * This forwards: one pass reads the open pc-alert issues and drops one file per issue it has not forwarded yet:
 *   {"title": "<issue title>", "text": "#<n>: <first lines of the body, marks and code fences taken out>"}
 * written as <name>.json.part and renamed, so the watcher never reads half a file. Issues opened more than 24 hours
 * before their first sight are only marked as seen (so the first run does not flood the phone with old alerts).
 * Run by tools/pcq/service-watchdog.ps1 (Main PC) every 5 minutes; does nothing when the alert folder is missing.
 *
 *   node tools/pcq/phone-alert.mjs forward [--dir <alerts-out>] [--state <file>] [--dry-run]
 * State: D:\WoDX\pcq\logs\phone-alert-state.json {seen: [issue numbers]}.
 */
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

export const ALERT_DIR = "D:/WoDX/pcq/alerts-out";
export const STATE_FILE = "D:/WoDX/pcq/logs/phone-alert-state.json";
export const MAX_AGE_H = 24;
const TEXT_MAX = 900;

/** The phone text of one issue: its number and body without the hidden mark, code fences and blank lines. */
export function alertOf(issue) {
  const body = String(issue.body ?? "").replace(/<!--[\s\S]*?-->/g, "").replace(/```/g, "").split(/\r?\n/).map(l => l.trim()).filter(Boolean).join("\n");
  return {title: String(issue.title ?? "").slice(0, 200), text: `#${issue.number}: ${body}`.slice(0, TEXT_MAX)};
}

/** What one pass should drop: {drop: [issue], seen: [numbers]}. Pure. `seen` = issue numbers already handled. */
export function plan(issues, seen, now = Date.now()) {
  const done = new Set(seen), drop = [], keep = [];
  for ( const i of issues ) {
    keep.push(i.number);
    if ( done.has(i.number) ) continue;
    if ( now - Date.parse(i.created_at) > MAX_AGE_H * 3600000 ) continue;   // old: marked as seen, not sent
    drop.push(i);
  }
  // only open issues are kept in the state, so it never grows past them
  return {drop, seen: keep};
}

/** Writes one alert file: <dir>/issue-<n>.json, through a .part file in the same folder. */
export function dropFile(dir, issue) {
  const f = path.join(dir, `issue-${issue.number}.json`), part = `${f}.part`;
  fs.writeFileSync(part, JSON.stringify(alertOf(issue)), {flag: "w"});
  fs.renameSync(part, f);
  return f;
}

export async function forward({dir = ALERT_DIR, stateFile = STATE_FILE, openIssues, now = Date.now(), dry = false}) {
  if ( !fs.existsSync(dir) ) return [`no alert folder ${dir}: nothing forwarded (install the watcher's rev 6 first)`];
  let st = {seen: []};
  try { st = JSON.parse(fs.readFileSync(stateFile, "utf8")); } catch {}
  const issues = await openIssues();
  const p = plan(issues, st.seen ?? [], now), lines = [];
  for ( const i of p.drop ) {
    if ( dry ) { lines.push(`would drop: #${i.number} ${i.title}`); continue; }
    try { dropFile(dir, i); lines.push(`dropped: #${i.number} ${i.title}`); }
    catch (e) { lines.push(`#${i.number} not dropped (tried again next pass): ${e.message}`); p.seen = p.seen.filter(n => n !== i.number); }
  }
  if ( !dry ) { fs.mkdirSync(path.dirname(stateFile), {recursive: true}); fs.writeFileSync(stateFile, JSON.stringify({seen: p.seen}, null, 1)); }
  return lines;
}

async function openAlertIssues() {
  const {token} = await import("./reader-watchdog.mjs");
  const {OWNER, REPO_NAME, LABEL} = await import("./jobs.mjs");
  const res = await fetch(`https://api.github.com/repos/${OWNER}/${REPO_NAME}/issues?state=open&labels=${LABEL.alert}&per_page=100`,
    {signal: AbortSignal.timeout(20000), headers: {Authorization: `token ${token()}`, "User-Agent": "wodx-phone-alert", Accept: "application/vnd.github+json"}});
  if ( !res.ok ) throw new Error(`GitHub ${res.status}`);
  return (await res.json()).filter(i => !i.pull_request);
}

if ( process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) ) {
  const a = process.argv.slice(2), opt = k => { const i = a.indexOf(`--${k}`); return i >= 0 ? a[i + 1] : null; };
  if ( a[0] !== "forward" ) { console.error("usage: phone-alert.mjs forward [--dir <alerts-out>] [--state <file>] [--dry-run]"); process.exit(2); }
  forward({dir: opt("dir") ?? ALERT_DIR, stateFile: opt("state") ?? STATE_FILE, openIssues: openAlertIssues, dry: a.includes("--dry-run")})
    .then(l => { for ( const x of l ) console.log(x); }, e => { console.error(`phone-alert: ${e.message}`); process.exit(1); });
}
