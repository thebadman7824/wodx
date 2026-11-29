#!/usr/bin/env node
/**
 * Tiers (Ben, 29 November 2026; B8192): a script, not Claude's judgment, sorts every job into GREEN, AMBER or RED by
 * the fixed rules in registry/autonomy.yaml ("tiers").
 *   RED    always needs Ben's own words: a listed action (deletes outside the delete rule, any Live change, installs,
 *          reboots, scheduled-task changes, private LoRAs leaving a PC, security settings) or a change to the rules,
 *          plans, spot-audit state or the overlap allowlists themselves.
 *   AMBER  needs a written plan Ben approves first: a listed action or path (gates, CI, the PC tools, world data, book-
 *          derived data, the system), deleted files, a new module, more than maxFiles files or maxChangedLines lines.
 *   GREEN  everything else, and only inside an approved plan or standing plan whose scope covers every changed path.
 * Without a plan the floor is AMBER. When registry/autonomy-state.json says greenSuspended (the weekly spot audit
 * found more than one failure), GREEN becomes AMBER.
 * A job can sit at AMBER or RED and still run: the tier says what approval it needs, and the approval record in the
 * plan is what --plan checks. RED is covered only by a plan record whose approval names the RED rules it allows
 * ("allowsRed"), written from Ben's own words.
 *
 *   node tools/autonomy/tier.mjs [--base origin/main] [--head HEAD] [--plan <id>] [--job <job.json>] [--json]
 *   --job   a job file {actions: [...], paths: [...]} for work that is not a git diff (PC jobs)
 * Prints the tier and every rule that decided it. Exit 0 always (the tier is a report; the train and the merge rules
 * act on it), 2 on a usage fault.
 */
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {loadRules, loadPlans, ROOT} from "./proof.mjs";

export const STATE_FILE = path.join(ROOT, "registry", "autonomy-state.json");
const RANK = {GREEN: 0, AMBER: 1, RED: 2};

/** A glob with * (one path part) and ** (any depth) to a RegExp over forward-slash paths. */
export function globRe(g) {
  let re = "";
  for ( let i = 0; i < g.length; i++ ) {
    const c = g[i];
    if ( c === "*" && g[i + 1] === "*" ) { re += g[i + 2] === "/" ? "(?:.*/)?" : ".*"; i += g[i + 2] === "/" ? 2 : 1; }
    else if ( c === "*" ) re += "[^/]*";
    else re += c.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}
export const matches = (p, globs) => (globs ?? []).some(g => globRe(g).test(p));

/** The change between base and head: [{path, status, added, removed}]. */
export function diffOf(base, head, root = ROOT) {
  const git = (...a) => execFileSync("git", ["-C", root, ...a], {encoding: "utf8", maxBuffer: 64 * 1024 * 1024});
  const mb = git("merge-base", base, head).trim();
  const status = new Map(git("diff", "--name-status", "--no-renames", mb, head).split("\n").filter(Boolean).map(l => { const [s, p] = l.split("\t"); return [p, s[0]]; }));
  return git("diff", "--numstat", "--no-renames", mb, head).split("\n").filter(Boolean).map(l => {
    const [a, r, p] = l.split("\t");
    return {path: p, status: status.get(p) ?? "M", added: a === "-" ? 0 : Number(a), removed: r === "-" ? 0 : Number(r)};
  });
}

/**
 * The tier for a change. `change` = {files: [{path, status, added, removed}], actions: [...]}; `plan` = a plan record or
 * null; `state` = the spot-audit state. Returns {tier, needs, rules: [{tier, rule}]}.
 */
export function classify(change, {rules, plan = null, state = {}} = {}) {
  const t = rules.tiers, found = [];
  const hit = (tier, rule) => found.push({tier, rule});
  const files = change.files ?? [], actions = change.actions ?? [];
  for ( const a of actions ) {
    if ( t.red.actions.includes(a) ) hit("RED", `action ${a}`);
    else if ( t.amber.actions.includes(a) ) hit("AMBER", `action ${a}`);
    else hit("AMBER", `action ${a} is not a known action`);
  }
  for ( const f of files ) {
    if ( matches(f.path, t.red.paths) ) hit("RED", `changes ${f.path} (the rules, plans or allowlists)`);
    else if ( matches(f.path, t.amber.paths) ) hit("AMBER", `changes ${f.path}`);
    if ( t.amber.deletedFiles && f.status === "D" ) hit("AMBER", `deletes ${f.path}`);
    if ( t.amber.newModule && f.status === "A" && /^modules\/[^/]+\/module\.json$/.test(f.path) ) hit("AMBER", `adds a new module (${f.path})`);
  }
  const lines = files.reduce((s, f) => s + f.added + f.removed, 0);
  if ( files.length > t.amber.maxFiles ) hit("AMBER", `${files.length} files changed (more than ${t.amber.maxFiles})`);
  if ( lines > t.amber.maxChangedLines ) hit("AMBER", `${lines} lines changed (more than ${t.amber.maxChangedLines})`);
  // The plan: GREEN needs one whose scope covers every path; without one the floor is AMBER.
  if ( !plan ) hit("AMBER", "no approved plan or standing plan named");
  else if ( !plan.approval?.messageId || !String(plan.approval?.words ?? "").trim() ) hit("AMBER", `plan ${plan.id} has no approval record`);
  else if ( plan.scope?.paths ) {
    const out = files.filter(f => !matches(f.path, plan.scope.paths));
    if ( out.length ) hit("AMBER", `outside plan ${plan.id}'s scope: ${out.map(f => f.path).slice(0, 5).join(", ")}${out.length > 5 ? " ..." : ""}`);
  }
  let tier = found.reduce((m, x) => RANK[x.tier] > RANK[m] ? x.tier : m, "GREEN");
  if ( tier === "GREEN" && state.greenSuspended ) { tier = "AMBER"; found.push({tier: "AMBER", rule: `GREEN suspended by the spot audit (${state.cause ?? "no cause given"})`}); }
  // What approval the change needs, and whether the named plan gives it.
  const approved = !!(plan?.approval?.messageId && String(plan.approval.words ?? "").trim());
  const redRules = found.filter(x => x.tier === "RED").map(x => x.rule);
  const redAllowed = redRules.every(r => (plan?.approval?.allowsRed ?? []).some(a => r.includes(a)));
  const covered = tier === "GREEN" ? true : tier === "AMBER" ? approved : approved && redAllowed;
  return {tier, covered, rules: found, needs: covered ? "nothing more" : tier === "RED" ? "Ben's own words naming each RED rule" : "a plan Ben approves"};
}

/** The PC's own copy, written by the weekly spot audit (B8196); read beside the repository's. */
export const STATE_PC = "D:/WoDX/status/autonomy-state.json";
/** The spot-audit state: suspended when either the repository's file or the PC's says so. */
export function loadState(files = [STATE_FILE, STATE_PC]) {
  const read = f => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return {}; } };
  const all = [files].flat().map(read);
  const hit = all.find(s => s.greenSuspended);
  return hit ?? all[0] ?? {};
}

function main() {
  const args = process.argv.slice(2), opt = k => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : null; };
  const rules = loadRules(), planId = opt("plan");
  const plan = planId ? loadPlans().get(planId) ?? null : null;
  if ( planId && !plan ) { console.error(`no plan "${planId}" in registry/plans or registry/standing-plans`); process.exit(2); }
  let change;
  if ( opt("job") ) { const j = JSON.parse(fs.readFileSync(opt("job"), "utf8")); change = {actions: j.actions ?? [], files: (j.paths ?? []).map(p => ({path: p, status: "M", added: 0, removed: 0}))}; }
  else change = {files: diffOf(opt("base") ?? "origin/main", opt("head") ?? "HEAD"), actions: []};
  const r = classify(change, {rules, plan, state: loadState()});
  if ( args.includes("--json") ) { console.log(JSON.stringify(r, null, 1)); return; }
  console.log(`Tier ${r.tier}${plan ? ` (plan ${plan.id})` : ""}: ${r.covered ? "covered" : `needs ${r.needs}`}`);
  for ( const x of r.rules ) console.log(`  ${x.tier.padEnd(5)} ${x.rule}`);
}

if ( process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) ) main();
