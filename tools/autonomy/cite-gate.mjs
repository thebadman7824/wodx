#!/usr/bin/env node
/**
 * Citation gate (Ben, 29 November 2026; B8193): a page a change cites must be in clean book text and must be about what
 * the citing line says. Runs on the Main PC only, against the canonical copy D:\WoDX\book-text and its MANIFEST.tsv.
 *
 * For every page reference on a line the change adds (git diff against --changed), found with the same rules as the
 * page-reference audit (tools/audit/ref-rules.mjs), it gives one verdict:
 *   agrees     the book is in the manifest, passes the clean rule, the page is known, and at least `min` of the line's
 *              keywords are on the cited page (one page either side), on the one page reading that applies
 *   no-book    the book named is not one the manifest holds (its id is listed in cite-books.json when it differs)
 *   unclean    the book fails the clean rule, or the rule is not set yet (Ben's decision A)
 *   check      a person must read the page: no offset known for a printed page, blank OCR there, too few words on
 *              the line to judge, or under `min`
 * The gate passes only when every verdict is agrees. What it proves: the cited page is in clean text and shares the
 * line's subject words. What it does not prove: that every number on the line matches the book; rule rows with numbers
 * also need the book-number check.
 *
 *   node tools/autonomy/cite-gate.mjs --changed origin/main [--enforce] [--json <file>]
 *   node tools/autonomy/cite-gate.mjs <file> [...]        every line of those files
 *   --enforce   exit 1 unless every ref agrees (left off until Ben takes decisions A, B and E)
 *   --text <dir> book text (default D:/WoDX/book-text)
 *   --root <dir> check another repository's lines (step 5 of the 4 Dec plan: the Godot repository); --changed and
 *                file paths are then taken in that folder
 *   --folders a,b  the folders --changed reads (default modules, docs, system, worlds, registry; with --root, every
 *                top-level folder of it)
 * Output: file, line, book, page and verdict only, never the book's words.
 */
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import * as R from "../audit/ref-rules.mjs";
import {splitPages} from "../books/books.mjs";
import {parseTsv} from "./status.mjs";
import {isClean, loadRules, graderProofBooks, ROOT} from "./proof.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const BOOK_MAP = JSON.parse(fs.readFileSync(path.join(HERE, "cite-books.json"), "utf8"));

/** Encyclopaedia refs, for the usual pdf-minus-printed offset of each book (as the page-reference audit takes it). */
export function encyOffsets(root = ROOT) {
  const ency = path.join(root, "modules/wodx-library/data/encyclopedia"), refs = [];
  const idx = JSON.parse(fs.readFileSync(path.join(ency, "index.json"), "utf8"));
  for ( const f of idx.files ) {
    const data = JSON.parse(fs.readFileSync(path.join(ency, f), "utf8"));
    for ( const e of Array.isArray(data) ? data : data.entries ?? [] ) {
      const add = c => { for ( const r of c.refs ?? [] ) refs.push({book: r.book, page: r.page, pdf: r.pdf ?? null}); };
      for ( const c of e.claims ?? [] ) { add(c); for ( const v of c.versions ?? [] ) add(v); }
      for ( const ed of e.editions ?? [] ) add(ed);
    }
  }
  return R.offsetsFrom(refs);
}

export const FOLDERS = ["modules", "docs", "system", "worlds", "registry"];
/** Text files whose lines are read: this repository's, and the Godot repository's code, scenes and resources. */
export const TEXT_EXT = /\.(m?js|json|md|hbs|html|txt|cs|gd|tscn|tres)$/i;
/** Lines a change adds: [{file, line, text}], from git diff -U0. Only text files under `folders`. */
export function addedLines(base, root = ROOT, folders = FOLDERS) {
  const out = execFileSync("git", ["-C", root, "diff", "-U0", "--no-color", `${base}...HEAD`, "--", ...folders],
    {encoding: "utf8", maxBuffer: 256 * 1024 * 1024});
  const lines = []; let file = null, n = 0;
  for ( const l of out.split("\n") ) {
    if ( l.startsWith("+++ ") ) { file = l.slice(4).replace(/^b\//, ""); if ( file === "/dev/null" ) file = null; continue; }
    const h = l.match(/^@@ -\d+(?:,\d+)? \+(\d+)/); if ( h ) { n = Number(h[1]); continue; }
    if ( file && l.startsWith("+") && !l.startsWith("+++") ) { lines.push({file, line: n, text: l.slice(1)}); n++; }
  }
  return lines.filter(x => TEXT_EXT.test(x.file) && !/encyclopedia\/index\.json$/.test(x.file));
}

/** Every line of the files; with `root`, each path is read in that folder and reported as given. */
export const allLines = (files, root = null) => files.flatMap(f => fs.readFileSync(root ? path.resolve(root, f) : f, "utf8").split(/\r?\n/).map((text, i) => ({file: f, line: i + 1, text})));

/** Page refs on the given lines; a book carries from line to line within a file as the audit does. */
export function refsOf(lines) {
  const out = []; let carry = null, last = null;
  for ( const x of lines ) {
    if ( x.file !== last || !x.text.trim() || /^\s*(\/\*\*|#|\|---)/.test(x.text) ) carry = null;
    last = x.file;
    const {refs, last: c} = R.refsInLine(x.text, carry); carry = c;
    for ( const r of refs ) out.push({...r, file: x.file, line: x.line, text: x.text});
  }
  return out;
}

/** One ref's verdict. `book` = {row, pages: Map(n -> text)} or null. */
export function judgeRef(ref, book, {rule, offset, min, graderProofs = null}) {
  if ( !ref.book || !book ) return {verdict: "no-book", why: ref.book ? `${ref.book} is not in the manifest` : "no book named"};
  const page = ref.pdf ?? (ref.kind === "pdf" ? ref.page : offset != null ? ref.page + offset : null);
  const c = isClean(rule, book.row, page ?? ref.page, graderProofs);
  if ( !c.ok ) return {verdict: "unclean", why: c.why};
  const words = R.keywords(ref.text);
  if ( words.length < 3 ) return {verdict: "check", why: "too few words on the line to judge"};
  // A bare "p. N" may be printed or pdf: it agrees only when exactly one reading reaches min, so nothing is chosen for it
  const readings = [];
  if ( ref.pdf != null ) readings.push(["pdf given", ref.pdf, ref.pdf + (ref.to - ref.page)]);
  else {
    if ( ref.kind !== "pdf" && offset != null ) readings.push(["printed", ref.page + offset, ref.to + offset]);
    if ( ref.kind !== "printed" ) readings.push(["pdf", ref.page, ref.to]);
  }
  if ( !readings.length ) return {verdict: "check", why: `printed page with no known offset for ${ref.book}`};
  const scored = readings.map(([k, a, b]) => ({k, a, b, s: R.support(words, book.pages, a, b), blank: R.blankPages(book.pages, a, b)}));
  if ( scored.every(x => x.blank) ) return {verdict: "check", why: "blank OCR on the cited page"};
  const ok = scored.filter(x => x.s != null && x.s >= min);
  if ( ok.length === 1 ) return {verdict: "agrees", reading: ok[0].k, pdfPage: ok[0].a, score: Math.round(ok[0].s * 100) / 100};
  // Readings whose windows (one page either side) overlap read the same text: only readings more than 2 pages apart
  // are a real choice the line has to pin
  if ( ok.length > 1 && Math.max(...ok.map(x => x.a)) - Math.min(...ok.map(x => x.a)) > 2 ) return {verdict: "check", why: "both page readings fit: pin it as pdf or printed"};
  if ( ok.length > 1 ) return {verdict: "agrees", reading: ok[0].k, pdfPage: ok[0].a, score: Math.round(ok[0].s * 100) / 100};
  const best = Math.max(...scored.map(x => x.s ?? 0));
  return {verdict: "check", why: `only ${Math.round(best * 100)}% of the line's keywords are on the cited page (needs ${Math.round(min * 100)}%)`};
}

/** Run the gate over refs. Books are read once each from the manifest's paths. */
export function run(refs, {manifestRows, textRoot, rule, offsets, min, graderProofs = null}) {
  const byId = new Map(manifestRows.map(r => [r.id, r])), cache = new Map();
  const bookOf = id => {
    const mid = BOOK_MAP.ids[id] ?? id, row = byId.get(mid);
    if ( !row ) return null;
    if ( !cache.has(mid) ) {
      const file = path.join(textRoot, row.path);
      const pages = fs.existsSync(file) ? new Map(splitPages(fs.readFileSync(file, "utf8")).map(p => [p.n, p.text])) : new Map();
      cache.set(mid, {row, pages, id: mid});
    }
    return cache.get(mid);
  };
  return refs.map(r => { const b = bookOf(r.book);
    return {file: r.file, line: r.line, book: r.book, manifestId: b?.id ?? null, page: r.page, pdf: r.pdf ?? null, kind: r.kind,
      ...judgeRef(r, b, {rule, offset: offsets[r.book] ?? null, min, graderProofs})}; });
}

function main() {
  const args = process.argv.slice(2), opt = k => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : null; };
  const textRoot = opt("text") ?? "D:/WoDX/book-text";
  const valued = new Set(["--changed", "--json", "--text", "--preview", "--files-from", "--root", "--folders"]);
  const files = args.filter((a, i) => !a.startsWith("--") && !valued.has(args[i - 1]));
  if ( opt("files-from") ) files.push(...fs.readFileSync(opt("files-from"), "utf8").split("\n").map(s => s.trim()).filter(Boolean));
  const root = opt("root") ? path.resolve(opt("root")) : null;
  if ( root && !fs.existsSync(root) ) { console.error(`--root ${root} does not exist`); process.exit(2); }
  const folders = opt("folders") ? opt("folders").split(",").map(s => s.trim()).filter(Boolean)
    : root ? fs.readdirSync(root).filter(e => !e.startsWith(".") && !["node_modules", "bin", "obj"].includes(e)).sort() : FOLDERS;
  const lines = opt("changed") ? addedLines(opt("changed"), root ?? ROOT, folders) : allLines(files, root);
  const rules = loadRules();
  let manifestRows;
  try { manifestRows = parseTsv(fs.readFileSync(path.join(textRoot, "MANIFEST.tsv"), "utf8")); }
  catch { console.error(`no MANIFEST.tsv in ${textRoot}: the citation gate runs on the Main PC only`); process.exit(2); }
  // --preview <strict|loose|none>: try a clean rule that is not set yet, to show what a choice on decision A would do.
  // A preview never enforces.
  const PREVIEW = {strict: {grades: ["ok", "re-OCR passed"], noSuspects: true, flaggedPagesFail: true}, loose: {grades: ["ok", "re-OCR passed"]}, none: {grades: [""]}};
  const preview = opt("preview");
  if ( preview && !PREVIEW[preview] ) { console.error("--preview takes strict, loose or none"); process.exit(2); }
  const rule = preview ? PREVIEW[preview] : rules.clean?.rule ?? null;
  const res = run(refsOf(lines), {manifestRows, textRoot, rule, offsets: {...encyOffsets(), ...Object.fromEntries(Object.entries(BOOK_MAP.offsets ?? {}).filter(([k, v]) => typeof v === "number"))}, min: rules.cite?.min ?? 0.34, graderProofs: graderProofBooks()});
  if ( preview ) { console.log(`PREVIEW of clean rule "${preview}" (not Ben's decision; nothing enforced)`); args.splice(args.indexOf("--enforce") >>> 0, args.includes("--enforce") ? 1 : 0); }
  const count = {}; for ( const r of res ) count[r.verdict] = (count[r.verdict] ?? 0) + 1;
  for ( const r of res.filter(x => x.verdict !== "agrees") ) console.log(`${r.verdict.padEnd(8)} ${r.file}:${r.line}  ${r.book ?? "?"} ${r.pdf != null ? `pdf ${r.pdf}` : `${r.kind ?? "p."} ${r.page}`}  ${r.why}`);
  console.log(`Citation gate: ${res.length} page ref(s) on ${lines.length} line(s): ${Object.entries(count).map(([k, v]) => `${v} ${k}`).join(", ") || "none"}.`);
  if ( opt("json") ) fs.writeFileSync(opt("json"), JSON.stringify(res, null, 1) + "\n");
  if ( args.includes("--enforce") && res.some(r => r.verdict !== "agrees") ) process.exit(1);
}

if ( process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) ) main();
