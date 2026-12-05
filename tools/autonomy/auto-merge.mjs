#!/usr/bin/env node
/**
 * Merge without naming (Ben, 29 November 2026, 20:34 UTC: "Apply to all PRs: if it passes every gate and proof, they can
 * merge on their own."; B8207). This script puts an open pull request on the merge train only when every one of these
 * holds, read fresh from GitHub and the branch each time; the merge train then merges it as before:
 *   1. it is an owner pull request from a claude/ branch, not a HOLD or handoff, not on registry/autonomy.yaml
 *      merge.held, and not labelled hold;
 *   2. checks, wodx/merge-rules and wodx/books are success on its head (wodx/merge-rules already needs wodx/gates when
 *      the change needs gates);
 *   3. the branch carries at least one proof bundle (proofs/<yyyy-mm>/*.json added on the branch) made at its head or
 *      at a commit whose changes the head keeps, and every such bundle passes `proof.mjs check`, tier and plan
 *      included; a RED tier passes only with Ben's words for each RED rule (the verifier's own rule);
 *   4. the tier script, run on the whole branch, gives no RED rule outside the plan's allowsRed, and no Live action;
 *   5. (4 Dec plan, step 3) each bundle's outputs are this pull request's own changed files: every repo path a bundle
 *      lists as an output is changed by the pull request, each bundle lists at least one, and together the bundles
 *      list every changed file except those merge-stamp writes or that hold notes, reviews and proofs. A passing
 *      bundle about other work no longer carries a pull request onto the train.
 * Anything that fails one stays off the train; the reason is printed. Nothing else is changed.
 *
 *   node tools/autonomy/auto-merge.mjs [--dry]       every open pull request; --dry only reports
 *   node tools/autonomy/auto-merge.mjs --pr <n> [--dry]
 * Each pull request it queues gets a comment naming this rule, and the digest lists it.
 */
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {ROOT, loadRules, loadPlans} from "./proof.mjs";
import {isStamped} from "../release/merge-rules.mjs";

const REPO = "thebadman7824/wodx";
const gh = a => execFileSync("gh", a, {encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"]});
const git = (...a) => execFileSync("git", ["-C", ROOT, ...a], {encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"]});
export const LOG = "D:/WoDX/status/auto-merge.tsv";
export const NEED = ["checks", "wodx/merge-rules", "wodx/books"];

/** Rule 1 and 2, pure: the pull request and its head's results. Returns the reasons it may not go (empty: it may). */
export function eligibility(pr, results, held = []) {
  const why = [];
  if ( pr.author !== "thebadman7824" ) why.push("not opened by the owner's account");
  if ( !String(pr.headRefName).startsWith("claude/") ) why.push("not a claude/ branch");
  if ( /^\s*HOLD\b/i.test(pr.title) || /handoff/i.test(pr.headRefName) ) why.push("a HOLD or handoff pull request");
  if ( held.includes(pr.number) ) why.push("held by Ben (registry/autonomy.yaml merge.held)");
  if ( (pr.labels ?? []).includes("hold") ) why.push("labelled hold");
  if ( (pr.labels ?? []).includes("merge-train") ) why.push("already on the merge train");
  for ( const c of NEED ) if ( results[c] !== "success" ) why.push(`${c} is ${results[c] ?? "missing"}`);
  return why;
}

/** Rule 5, pure. bundles: [{file, outputs}] read from the head; changed: the files the pull request changes. Returns
 * the reasons the bundles do not match (empty: they do). Absolute output paths (files on a PC) are not repo files and
 * are not matched; a bundle with only those lists none of the pull request's files. */
export function outputsMatchPr(bundles, changed) {
  const slash = f => String(f ?? "").replace(/\\/g, "/").replace(/^(\.\/)+/, "");
  const why = [], ch = new Set(changed.map(slash)), listed = new Set();
  const isAbs = f => /^([A-Za-z]:)?\//.test(f);
  for ( const b of bundles ) {
    const outs = (Array.isArray(b.outputs) ? b.outputs : []).map(o => slash(o?.path)).filter(Boolean);
    const repo = outs.filter(f => !isAbs(f)), mine = repo.filter(f => ch.has(f)), other = repo.filter(f => !ch.has(f));
    if ( !mine.length ) { why.push(`${b.file} lists none of this pull request's changed files as outputs`); continue; }
    if ( other.length ) why.push(`${b.file} lists outputs this pull request does not change: ${other.slice(0, 5).join(", ")}${other.length > 5 ? " ..." : ""}`);
    for ( const f of mine ) listed.add(f);
  }
  const need = [...ch].filter(f => !isStamped(f) && !/^proofs\//.test(f)), missing = need.filter(f => !listed.has(f));
  if ( missing.length ) why.push(`changed files no proof bundle lists as an output: ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? ` and ${missing.length - 5} more` : ""}`);
  return why;
}

function headResults(pr) {
  const out = {};
  for ( const c of pr.statusCheckRollup ?? [] ) { const k = c.context ?? c.name; const v = String(c.state ?? c.conclusion ?? "").toLowerCase(); if ( NEED.includes(k) ) out[k] = v; }
  return out;
}

/** Rule 3 and 4: the proof bundles the branch adds, each checked read-only. */
function proofsOk(pr) {
  const why = [];
  git("fetch", "-q", "origin", "main", `+pull/${pr.number}/head:refs/autonomy/pr-${pr.number}`);
  const head = `refs/autonomy/pr-${pr.number}`, mb = git("merge-base", "origin/main", head).trim();
  const added = git("diff", "--name-only", "--diff-filter=A", mb, head, "--", "proofs").split("\n").filter(f => /^proofs\/\d{4}-\d{2}\/[^/]+\.json$/.test(f) && !f.endsWith(".verdict.json"));
  if ( !added.length ) return ["no proof bundle on the branch"];
  const wt = fs.mkdtempSync(path.join(ROOT, ".auto-merge-"));
  try {
    git("worktree", "add", "-q", "--detach", wt, head);
    for ( const f of added ) {
      let out = "";
      try { out = execFileSync("node", [path.join(wt, "tools/autonomy/proof.mjs"), "check", path.join(wt, f)], {cwd: wt, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]}); }
      catch (e) { out = String(e.stdout ?? "") || String(e.message); }
      if ( !/^PASS/m.test(out) ) why.push(`${f} does not pass: ${out.split("\n").slice(1, 3).join(" ").trim()}`);
    }
    // rule 5: the bundles' outputs against the pull request's own changed files
    // deleted files are left out (a bundle cannot hash a file that is gone); quotepath off keeps non-ASCII names plain
    const changed = execFileSync("git", ["-C", ROOT, "-c", "core.quotepath=off", "diff", "--name-only", "--diff-filter=d", mb, head], {encoding: "utf8", maxBuffer: 64 * 1024 * 1024}).split("\n").map(f => f.trim()).filter(Boolean);
    const read = added.map(f => { try { return {file: f, outputs: JSON.parse(fs.readFileSync(path.join(wt, f), "utf8")).outputs}; } catch { return {file: f, outputs: []}; } });
    why.push(...outputsMatchPr(read, changed));
    let tier = "";
    try { tier = execFileSync("node", [path.join(wt, "tools/autonomy/tier.mjs"), "--base", mb, "--head", head, "--plan", "autonomy-framework", "--json"], {cwd: wt, encoding: "utf8"}); } catch (e) { tier = String(e.stdout ?? ""); }
    try { const t = JSON.parse(tier); if ( !t.covered ) why.push(`tier ${t.tier} not covered: ${t.needs}`); if ( t.rules.some(r => /live-change/.test(r.rule)) ) why.push("touches the Live world"); }
    catch { why.push("the tier script gave no result"); }
  } finally { try { git("worktree", "remove", "--force", wt); } catch { fs.rmSync(wt, {recursive: true, force: true}); } }
  return why;
}

function main() {
  const args = process.argv.slice(2), opt = k => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : null; };
  const dry = args.includes("--dry"), held = loadRules().merge?.held ?? [];
  if ( loadRules().merge?.auto !== true ) { console.log("auto-merge is off in registry/autonomy.yaml"); return; }
  const fields = "number,title,author,headRefName,labels,statusCheckRollup,isDraft";
  const prs = (opt("pr") ? [JSON.parse(gh(["pr", "view", opt("pr"), "--repo", REPO, "--json", fields]))] : JSON.parse(gh(["pr", "list", "--repo", REPO, "--state", "open", "--limit", "100", "--json", fields])))
    .map(p => ({...p, author: p.author?.login, labels: (p.labels ?? []).map(l => l.name)}));
  for ( const pr of prs ) {
    let why = eligibility(pr, headResults(pr), held);
    if ( !why.length ) why = proofsOk(pr);
    if ( why.length ) { console.log(`#${pr.number}: stays off the train: ${why.join("; ")}`); continue; }
    if ( dry ) { console.log(`#${pr.number}: would go on the merge train`); continue; }
    gh(["pr", "edit", String(pr.number), "--repo", REPO, "--add-label", "merge-train"]);
    gh(["pr", "comment", String(pr.number), "--repo", REPO, "--body", "Put on the merge train by tools/autonomy/auto-merge.mjs under Ben's rule of 29 Nov 2026 20:34 UTC (every gate and proof passes; B8207): checks, wodx/merge-rules and wodx/books are success on this head, and every proof bundle on the branch passes proof.mjs check with its tier covered."]);
    console.log(`#${pr.number}: put on the merge train`);
    // the daily digest lists every pull request this queued (Ben's rule, via the coordinator)
    try { fs.mkdirSync(path.dirname(LOG), {recursive: true}); fs.appendFileSync(LOG, `${new Date().toISOString()}	${pr.number}	${pr.title.replace(/	/g, " ")}
`); } catch {}
  }
}

if ( process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) ) main();
