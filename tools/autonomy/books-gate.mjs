#!/usr/bin/env node
/**
 * Book gates on every pull request (Ben, 29 November 2026; B8198), run on the Main PC, where the canonical book text is.
 * For a pull request's head it runs:
 *   overlap      the 8-word overlap gate on the changed published files, counting only failing runs that are NEW
 *                against the merge base, so the runs already on main (the reword pass's list) do not block every branch
 *   citations    the citation gate (tools/autonomy/cite-gate.mjs) on the refs the branch adds or changes: a ref
 *                on an added line, read in its whole file, is skipped when a removed line carried the same ref on the
 *                same text (a moved line, decision E); a ref that is not
 *                "agrees" fails it only once registry/autonomy.yaml cite.enforce is true (Ben's decisions A, B and E)
 *   reading order is part of the clean rule the citation gate applies: a page counts only when the manifest's
 *                reading-order grade for its book passes and the page is not on the grade's flagged list
 * and posts one commit status, "wodx/books", on the head: success, or failure with what failed. It never posts book
 * words: the description names counts only, and the details stay in the local report.
 *
 *   node tools/autonomy/books-gate.mjs --pr <n> [--post]         one pull request
 *   node tools/autonomy/books-gate.mjs --open [--post]           every open claude/ pull request whose head has no wodx/books yet
 *   --out <dir>   where the reports go (default D:\WoDX\status\books)
 */
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {overlap, SHINGLE} from "../books/books.mjs";
import {loadLists, judge, readableBooks, PUBLIC} from "../books/overlap-gate.mjs";
import {refsOf, run as citeRun, encyOffsets} from "./cite-gate.mjs";
import {parseTsv} from "./status.mjs";
import {loadRules, graderProofBooks, ROOT} from "./proof.mjs";

export const CONTEXT = "wodx/books";
const TEXT = "D:/WoDX/book-text", REPO = "thebadman7824/wodx";
const EXT = /\.(m?js|json|md|hbs|html|txt|csv|ya?ml|css)$/i;
const git = (...a) => execFileSync("git", ["-C", ROOT, ...a], {encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"]});
const show = (ref, f) => { try { return git("show", `${ref}:${f}`); } catch { return null; } };

/** Failing overlap runs at head that are not failing at base, by run hash. Pure: takes the two failure lists. */
export function newRuns(headFail, baseFail) {
  const old = new Set(baseFail.map(f => f.hash));
  return headFail.filter(f => !old.has(f.hash));
}

/** The file types the citation gate reads, the same on the added and the removed side. */
export const citeFile = f => /\.(m?js|json|md|hbs|html|txt)$/i.test(f);

/** Lines the diff base..head adds and removes, each {file, line, text}: added lines numbered at head, removed lines at
 * base. Only text files under the published folders, the same filter on both sides. Pure apart from git. */
export function diffLines(base, head) {
  const out = git("diff", "-U0", "--no-color", base, head, "--", "modules", "docs", "system", "worlds", "registry");
  const added = [], removed = []; let oldFile = null, newFile = null, o = 0, n = 0, header = false;
  for ( const l of out.split("\n") ) {
    // file names come only from a file's header (between "diff --git" and its first hunk), so a removed line that
    // reads "-- x" or an added one that reads "++ x" is never taken for one
    if ( l.startsWith("diff --git ") ) { header = true; oldFile = newFile = null; continue; }
    if ( header && l.startsWith("--- ") ) { oldFile = l.slice(4).replace(/^a\//, ""); if ( oldFile === "/dev/null" ) oldFile = null; continue; }
    if ( header && l.startsWith("+++ ") ) { newFile = l.slice(4).replace(/^b\//, ""); if ( newFile === "/dev/null" ) newFile = null; continue; }
    const h = l.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)/); if ( h ) { header = false; o = Number(h[1]); n = Number(h[2]); continue; }
    if ( header ) continue;
    if ( newFile && l.startsWith("+") ) { added.push({file: newFile, line: n, text: l.slice(1)}); n++; }
    else if ( oldFile && l.startsWith("-") ) { removed.push({file: oldFile, line: o, text: l.slice(1)}); o++; }
  }
  const keep = x => citeFile(x.file);
  return {added: added.filter(keep), removed: removed.filter(keep)};
}

/** Lines the head adds against base, as cite-gate wants them. */
export const addedBetween = (base, head) => diffLines(base, head).added;

/** Page refs on `lines`, each read in its whole file (fileText(file) gives the text, or null), so a ref that takes its
 * book from the line above it gets that book even when the line above did not change. */
export function refsInContext(lines, fileText) {
  const want = new Map();
  for ( const x of lines ) { if ( !want.has(x.file) ) want.set(x.file, new Set()); want.get(x.file).add(x.line); }
  const out = [];
  for ( const [file, nums] of want ) {
    const text = fileText(file);
    if ( text == null ) continue;
    const all = text.split(/\r?\n/).map((t, i) => ({file, line: i + 1, text: t}));
    out.push(...refsOf(all).filter(r => nums.has(r.line)));
  }
  return out;
}

/** What a ref says, without where it stands: its line's text and the book, pages and kind it resolves to. */
export const refKey = r => { const {file, line, ...rest} = r; return JSON.stringify(Object.keys(rest).sort().map(k => [k, rest[k] ?? null])); };

/** Refs on added lines that are not just moved: an added ref is dropped when a removed line carried the same ref on the
 * same text (refKey), one removed ref for one added ref, so a second copy is still gated (decision E: only new or
 * changed citations are gated). Pure. */
export function notMoved(addedRefs, removedRefs) {
  const left = new Map();
  for ( const r of removedRefs ) { const k = refKey(r); left.set(k, (left.get(k) ?? 0) + 1); }
  return addedRefs.filter(r => { const k = refKey(r), c = left.get(k) ?? 0; if ( c > 0 ) { left.set(k, c - 1); return false; } return true; });
}

/** The refs a branch adds or changes, against the merge base. */
export function newRefs(base, head) {
  const {added, removed} = diffLines(base, head);
  return notMoved(refsInContext(added, f => show(head, f)), refsInContext(removed, f => show(base, f)));
}

/** The verdict for one head. Returns {state, description, overlapNew, cite: {counts, failing}, report}. */
export function decide({overlapNew, cite, enforceCite}) {
  const counts = {}; for ( const r of cite ) counts[r.verdict] = (counts[r.verdict] ?? 0) + 1;
  const citeBad = cite.filter(r => r.verdict !== "agrees");
  const fails = [];
  if ( overlapNew.length ) fails.push(`${new Set(overlapNew.map(f => f.hash)).size} new book-overlap run(s)`);
  if ( enforceCite && citeBad.length ) fails.push(`${citeBad.length} page ref(s) not agreeing`);
  const citeNote = cite.length ? `citations ${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(", ")}${enforceCite ? "" : " (not enforced yet)"}` : "no page refs added";
  const description = (fails.length ? `Failed: ${fails.join("; ")}. ` : "No new book overlap. ") + citeNote;
  return {state: fails.length ? "failure" : "success", description: description.slice(0, 140), counts, citeBad: citeBad.length};
}

export function gateHead(head, {base = "origin/main", books, lists, manifestRows, rules, offsets}) {
  const mb = git("merge-base", base, head).trim();
  const changed = git("diff", "--name-only", "--diff-filter=d", mb, head).split("\n").filter(Boolean)
    .filter(f => PUBLIC.some(p => f === p || f.startsWith(`${p}/`)) && EXT.test(f) && !/overlap-(allow|terms)\.json$/.test(f));
  const at = ref => changed.map(f => ({file: f, text: show(ref, f)})).filter(x => x.text !== null);
  const fail = files => judge(overlap(files, books, {n: SHINGLE}), lists).fail;
  const overlapNew = newRuns(fail(at(head)), fail(at(mb)));
  const cite = citeRun(newRefs(mb, head), {manifestRows, textRoot: TEXT, rule: rules.clean?.rule ?? null, offsets, min: rules.cite?.min ?? 0.34, graderProofs: graderProofBooks()});
  const verdict = decide({overlapNew, cite, enforceCite: rules.cite?.enforce === true});
  return {head, base: mb, files: changed.length, ...verdict,
    overlapNew: overlapNew.map(({run, ...f}) => f), cite: cite.filter(r => r.verdict !== "agrees")};
}

const gh = args => execFileSync("gh", args, {encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"]});

function main() {
  const args = process.argv.slice(2), opt = k => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : null; };
  const out = opt("out") ?? "D:/WoDX/status/books";
  let manifestRows;
  try { manifestRows = parseTsv(fs.readFileSync(path.join(TEXT, "MANIFEST.tsv"), "utf8")); }
  catch { console.error(`no MANIFEST.tsv in ${TEXT}: the book gates run on the Main PC only`); process.exit(2); }
  const lists = loadLists(), books = readableBooks(TEXT, lists.ownBooks), rules = loadRules(), offsets = encyOffsets();
  let prs;
  if ( opt("pr") ) prs = [Number(opt("pr"))];
  else if ( args.includes("--open") ) {
    const list = JSON.parse(gh(["pr", "list", "--repo", REPO, "--state", "open", "--limit", "100", "--json", "number,headRefName,headRefOid,author"]));
    prs = list.filter(p => p.headRefName.startsWith("claude/") && p.author?.login === "thebadman7824").filter(p => {
      const st = JSON.parse(gh(["api", `repos/${REPO}/commits/${p.headRefOid}/statuses?per_page=100`]));
      return !st.some(s => s.context === CONTEXT);
    }).map(p => p.number);
  } else { console.error("give --pr <n> or --open"); process.exit(2); }
  fs.mkdirSync(out, {recursive: true});
  for ( const n of prs ) {
    git("fetch", "-q", "origin", "main", `+pull/${n}/head:refs/autonomy/pr-${n}`);
    const head = git("rev-parse", `refs/autonomy/pr-${n}`).trim();
    const r = gateHead(head, {books, lists, manifestRows, rules, offsets});
    fs.writeFileSync(path.join(out, `pr-${n}-${head.slice(0, 8)}.json`), JSON.stringify(r, null, 1) + "\n");
    console.log(`#${n} ${head.slice(0, 8)}: ${r.state}: ${r.description}`);
    if ( args.includes("--post") ) {
      gh(["api", "-X", "POST", `repos/${REPO}/statuses/${head}`, "-f", `state=${r.state}`, "-f", `context=${CONTEXT}`, "-f", `description=${r.description}`]);
      // B8203: the merge rules read wodx/books when they run, so run them again on the branch now that it is in, the
      // same way the PC runner does when wodx/gates lands; otherwise wodx/merge-rules would stay pending
      const ref = JSON.parse(gh(["pr", "view", String(n), "--repo", REPO, "--json", "headRefName"])).headRefName;
      try { gh(["workflow", "run", "checks.yml", "--repo", REPO, "--ref", ref]); } catch (e) { console.log(`#${n}: could not start the checks again: ${String(e.message).split(String.fromCharCode(10))[0]}`); }
    }
  }
}

if ( process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) ) main();
