#!/usr/bin/env node
/**
 * Standing plans waiting for Ben, for the check-in desk (4 Dec 2026 autonomy plan, step 7).
 *
 * A standing plan is unapproved when:
 *   - it is a draft in docs/autonomy/standing-plan-drafts with no copy of the same id in registry/standing-plans; or
 *   - it is in registry/standing-plans but its approval record is not one the verifier and the runner accept: by,
 *     a messageId that starts with cmsg_ (one of Ben's own messages), an ISO time and the words (the same rule as
 *     tools/autonomy/proof.mjs rule 4 and runner/run.mjs). Jobs under such a plan are refused or fail their proof.
 * Each item carries the plan's own fields and the reason it is listed. The generator decides nothing on a plan's
 * merits: every item's recommended option is left for the desk's author to mark, as the desk format requires.
 *
 *   node tools/autonomy/standing-desk.mjs [--json <file>]     prints the items as markdown; --json also writes them
 */
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "../..");
export const DRAFTS = path.join(ROOT, "docs", "autonomy", "standing-plan-drafts");
export const STANDING = path.join(ROOT, "registry", "standing-plans");
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/;
export const OPTIONS = ["Approve as written", "Approve with changes (say which in the text box)", "Do not approve"];

/** Why an approval record would be refused, or null when it is full. Same rule as proof.mjs and run.mjs. */
export function approvalProblem(a) {
  if ( !a ) return "no approval record";
  const miss = [];
  if ( !a.by ) miss.push("by");
  if ( !/^cmsg_/.test(a.messageId ?? "") ) miss.push(`a messageId of one of Ben's messages (cmsg_...)${a.messageId ? `, not "${a.messageId}"` : ""}`);
  if ( !ISO.test(a.at ?? "") ) miss.push("an ISO time");
  if ( !String(a.words ?? "").trim() ) miss.push("the words");
  return miss.length ? `the approval record lacks ${miss.join(", ")}` : null;
}

const readDir = d => !fs.existsSync(d) ? [] : fs.readdirSync(d).filter(f => f.endsWith(".json")).sort().map(f => {
  const file = path.join(d, f);
  try { return {file, plan: JSON.parse(fs.readFileSync(file, "utf8"))}; } catch (e) { return {file, plan: null, error: "not readable as JSON"}; }
});

/** The desk items, drafts first, then registry plans whose approval would be refused. */
export function deskItems({drafts = DRAFTS, standing = STANDING} = {}) {
  const inRegistry = readDir(standing), have = new Set(inRegistry.map(x => x.plan?.id).filter(Boolean));
  const item = (x, where, why) => ({id: x.plan?.id ?? path.basename(x.file, ".json"), where, file: path.relative(ROOT, x.file).replace(/\\/g, "/"), why,
    title: x.plan?.title ?? null, pc: x.plan?.pc ?? null, class: x.plan?.class ?? null, schedule: x.plan?.schedule ?? null,
    commands: x.plan?.commands ?? [], checks: x.plan?.checks ?? [], note: x.plan?.note ?? null,
    options: OPTIONS, recommended: null});
  const out = [];
  for ( const x of readDir(drafts) ) {
    if ( !x.plan ) { out.push(item(x, "draft", `the draft is ${x.error}`)); continue; }
    if ( !have.has(x.plan.id) ) out.push(item(x, "draft", "a draft, not in registry/standing-plans"));
  }
  for ( const x of inRegistry ) {
    if ( !x.plan ) { out.push(item(x, "registry", `the plan file is ${x.error}`)); continue; }
    const why = approvalProblem(x.plan.approval);
    if ( why ) out.push(item(x, "registry", `in registry/standing-plans, but ${why}, so the verifier and the runner refuse it`));
  }
  return out;
}

export function renderDesk(items) {
  if ( !items.length ) return "No standing plans wait for Ben.\n";
  const L = [`Standing plans waiting for Ben: ${items.length}`, ``];
  for ( const it of items ) {
    L.push(`## ${it.id}${it.title ? `: ${it.title}` : ""}`, `- Why listed: ${it.why}`, `- File: ${it.file}`);
    if ( it.pc || it.class ) L.push(`- PC ${it.pc ?? "?"}, class ${it.class ?? "?"}${it.schedule ? `, ${it.schedule}` : ""}`);
    if ( it.commands.length ) L.push(`- Commands: ${it.commands.map(c => `\`${c}\``).join("; ")}`);
    if ( it.checks.length ) L.push(`- Checks: ${it.checks.join(", ")}`);
    if ( it.note ) L.push(`- Note: ${it.note}`);
    L.push(`- Options: ${it.options.join(" / ")} (recommendation: for the desk's author to mark)`, ``);
  }
  return L.join("\n");
}

if ( process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) ) {
  const args = process.argv.slice(2), i = args.indexOf("--json"), items = deskItems();
  if ( i >= 0 ) fs.writeFileSync(args[i + 1], JSON.stringify(items, null, 1) + "\n");
  process.stdout.write(renderDesk(items));
}
