#!/usr/bin/env node
/**
 * Daily digest for Ben (29 November 2026; B8195): about five minutes to read. What ran, what passed, what failed, and
 * the AMBER plans waiting for him. It is built only from the status file (tools/autonomy/status.mjs), the proof bundles
 * and their verdicts, and the plan records, so it says nothing the scripts cannot show.
 *
 *   node tools/autonomy/digest.mjs [--status D:\WoDX\status\STATUS.json] [--hours 24] [--out <file.md>]
 *   --issue   also write it as the GitHub issue "Daily digest" (label autonomy-digest), rewritten each day
 */
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {loadPlans, PLAN_DIRS, ROOT} from "./proof.mjs";
/** Standing plan drafts (B8197) wait here, outside the registry, until Ben approves one; only then does it move to registry/standing-plans. */
export const DRAFT_DIR = path.join(ROOT, "docs", "autonomy", "standing-plan-drafts");
import {DEFAULTS} from "./status.mjs";

/** Bundles with their verdicts from the proof folders: [{id, class, tier, plan, ended, result, verdict}]. */
export function bundles(dirs) {
  const out = [];
  const walk = d => fs.existsSync(d) ? fs.readdirSync(d, {withFileTypes: true}).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]) : [];
  for ( const f of dirs.flatMap(walk) ) {
    if ( !f.endsWith(".json") || f.endsWith(".verdict.json") ) continue;
    let b; try { b = JSON.parse(fs.readFileSync(f, "utf8")); } catch { out.push({file: f, id: path.basename(f, ".json"), verdict: {pass: false, problems: ["not readable as JSON"]}}); continue; }
    if ( b?.schema !== 1 ) continue;
    const vf = f.replace(/\.json$/, ".verdict.json");
    let verdict = null; try { verdict = JSON.parse(fs.readFileSync(vf, "utf8")); } catch {}
    out.push({file: f, id: b.id, class: b.class, tier: b.tier, plan: b.plan, ended: b.ended, result: b.result, verdict});
  }
  return out.sort((a, b) => String(b.ended).localeCompare(String(a.ended)) || String(a.id).localeCompare(String(b.id)));
}

/** Plans with no full approval record: these wait for Ben. */
export const waitingPlans = plans => [...plans.values()].filter(p => !(p.approval?.messageId && String(p.approval?.words ?? "").trim())).sort((a, b) => a.id.localeCompare(b.id));

/** Every approval record in the plan files at or after `since`: the plan's approval, its RED words, its scheduled-task
 * words and its decision picks. */
export function approvalsIn(plans, since) {
  const out = [];
  for ( const p of plans.values() ) {
    const recs = [["approval", p.approval], ["RED words", p.approval?.red], ["scheduled tasks", p.scheduledTasks], ["decisions", p.decisions]];
    for ( const [kind, r] of recs ) if ( r?.messageId && r?.at && r.at >= since )
      out.push({plan: p.id, kind, at: r.at, messageId: r.messageId, words: r.words ?? Object.entries(r.picks ?? {}).map(([k, v]) => `${k}: ${v}`).join("; ")});
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

/** Pull requests auto-merge.mjs put on the merge train in the window (B8207): lines "time<TAB>number<TAB>title". */
export function autoQueued(text, since) {
  return String(text ?? "").split(String.fromCharCode(10)).map(l => l.replace(/\r$/, "")).filter(Boolean).map(l => l.split(String.fromCharCode(9))).filter(c => c[0] >= since).map(c => ({at: c[0], number: c[1], title: c[2] ?? ""}));
}

export function render({status, list, plans, now, hours, autoLog = ""}) {
  const since = new Date(Date.parse(now) - hours * 3600e3).toISOString();
  const recent = list.filter(b => b.ended && b.ended >= since);
  const pass = recent.filter(b => b.verdict?.pass), fail = recent.filter(b => b.verdict && !b.verdict.pass), unver = recent.filter(b => !b.verdict);
  const s = status?.sources ?? {}, L = [];
  L.push(`# Daily digest, ${now.slice(0, 10)}`, ``, `Built ${now} by tools/autonomy/digest.mjs from the status file${status ? ` (content hash ${status.contentHash.slice(0, 16)}, built ${status.generated})` : " (not readable)"} and the proof bundles. Nothing here is written by hand: every figure is verified, read by script from those sources.`, ``);
  L.push(`## Jobs in the last ${hours} hours`, `- Finished: ${recent.length}. Passed the verifier: ${pass.length}. Failed it: ${fail.length}. Not verified yet: ${unver.length}.`);
  for ( const b of fail ) L.push(`- FAILED ${b.id} (${b.class}, ${b.tier}): ${(b.verdict.problems ?? []).slice(0, 3).join("; ")}`);
  for ( const b of unver ) L.push(`- NOT VERIFIED ${b.id} (${b.class}, ${b.tier})`);
  for ( const b of pass ) L.push(`- passed ${b.id} (${b.class}, ${b.tier})`);
  // Decision C (Ben, 29 Nov): every approval recorded in a plan file in the window, so a false one can be caught
  L.push(``, `## Approvals recorded in the last ${hours} hours`);
  const appr = approvalsIn(plans, since);
  L.push(appr.length ? appr.map(a => `- ${a.at} plan ${a.plan} (${a.kind}), message ${a.messageId}: "${a.words}"`).join("\n") : `- None.`);
  L.push(``, `## Put on the merge train without being named (Ben's rule, 29 Nov 20:34 UTC)`);
  const aq = autoQueued(autoLog, since);
  L.push(aq.length ? aq.map(a => `- #${a.number} at ${a.at}: ${a.title}`).join(String.fromCharCode(10)) : "- None.");
  L.push(``, `## Waiting for you`);
  const w = waitingPlans(plans);
  L.push(w.length ? w.map(p => `- Plan ${p.id}: ${p.title ?? ""}${p.plan ? ` (${p.plan})` : ""}`).join("\n") : `- No plan is waiting for approval.`);
  const reds = recent.filter(b => (b.verdict?.problems ?? []).some(x => /needs Ben's own words/.test(x)));
  for ( const b of reds ) L.push(`- ${b.id} is RED and needs your own words naming the RED rules.`);
  L.push(``, `## Health`);
  const ok = k => s[k]?.ok;
  if ( ok("overlap") && s.overlap.value.last ) { const o = s.overlap.value.last; L.push(`- Book overlap: last run ${o.time}, ${o.failingRuns} failing runs.`); }
  if ( ok("nightly") && s.nightly.value ) L.push(`- Nightly full gates: last report ${s.nightly.value.created}, ${s.nightly.value.result}, ${s.nightly.value.ageHours} h ago.`);
  if ( ok("prs") ) { const red = s.prs.value.filter(p => p.checks === "failure" || p["wodx/merge-rules"] === "failure"); L.push(`- Open pull requests: ${s.prs.value.length}, ${red.length} with a failing check.`); }
  if ( ok("alerts") ) L.push(`- Open PC alerts: ${s.alerts.value.open}.`);
  if ( ok("pcStatus") ) for ( const p of s.pcStatus.value ) if ( (p.ageMinutes ?? 0) > 30 || p.runnerUp === false ) L.push(`- ${p.host}: reading ${p.ageMinutes} min old, runner ${p.runnerUp ? "up" : "down"}.`);
  if ( ok("manifest") ) L.push(`- Book text: ${s.manifest.value.groups.notGraded} of ${s.manifest.value.rows} manifest rows not graded.`);
  const unread = Object.entries(s).filter(([, x]) => !x.ok).map(([k]) => k);
  if ( unread.length ) L.push(`- Sources the status file could not read: ${unread.join(", ")}.`);
  return L.join("\n") + "\n";
}

function main() {
  const args = process.argv.slice(2), opt = k => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : null; };
  const statusFile = opt("status") ?? path.join(DEFAULTS.out, "STATUS.json");
  let status = null; try { status = JSON.parse(fs.readFileSync(statusFile, "utf8")); } catch {}
  const md = render({status, list: bundles(DEFAULTS.proofDirs), plans: loadPlans([...PLAN_DIRS, DRAFT_DIR]), autoLog: (() => { try { return fs.readFileSync("D:/WoDX/status/auto-merge.tsv", "utf8"); } catch { return ""; } })(), now: new Date().toISOString(), hours: Number(opt("hours") ?? 24)});
  if ( opt("out") ) fs.writeFileSync(opt("out"), md); else process.stdout.write(md);
  if ( args.includes("--issue") ) {
    const gh = a => execFileSync("gh", a, {encoding: "utf8", input: md, stdio: ["pipe", "pipe", "pipe"]});
    const found = JSON.parse(gh(["issue", "list", "--repo", DEFAULTS.repo, "--label", "autonomy-digest", "--state", "open", "--json", "number", "--limit", "5"]));
    if ( found[0] ) gh(["issue", "edit", String(found[0].number), "--repo", DEFAULTS.repo, "--title", `Daily digest ${new Date().toISOString().slice(0, 10)}`, "--body-file", "-"]);
    else gh(["issue", "create", "--repo", DEFAULTS.repo, "--title", `Daily digest ${new Date().toISOString().slice(0, 10)}`, "--label", "autonomy-digest", "--body-file", "-"]);
  }
}

if ( process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) ) main();
