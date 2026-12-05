#!/usr/bin/env node
/**
 * Read receipts (4 Dec 2026 autonomy plan, step 2): the one way a job reads what its plan requires. It serves three
 * kinds of item from their canonical places only, prints the text, and appends a receipt to a hash-chained,
 * HMAC-signed log, so a proof bundle's claim to have read something can be checked against the log.
 *
 *   decision   a decision entry from docs/DECISIONS.md, by B number ("## B8191. ..." up to the next "## ")
 *   page       a desk or plan page, from a local copy under one of PAGE_ROOTS
 *   book       one page of a book in D:/WoDX/book-text: the book must be in MANIFEST.tsv with its sha256 still
 *              matching, and the page must pass the clean rule (registry/autonomy.yaml, decision A)
 *
 * A receipt is one JSON line: {v, item: {kind, id, page?}, sha256 (of the text served), at, job, prev, hmac}.
 * job comes from the WODX_JOB_ID environment variable; prev is the sha256 of the previous line (64 zeros for the
 * first); hmac is HMAC-SHA256 over the line's other fields, with the key in the key file. The chain head is the
 * sha256 of the last line. Editing, removing or reordering any line breaks the chain.
 *
 * The key file is created (32 random bytes, hex) when missing. For now it lives under D:/WoDX/status/keys/; step 1 of
 * the plan moves it to the runner account, which closes the gap that a session running as the owner can read it.
 *
 *   node tools/autonomy/read.mjs decision B8191
 *   node tools/autonomy/read.mjs page <path>
 *   node tools/autonomy/read.mjs book <manifest id> <pdf page>
 *   node tools/autonomy/read.mjs chain                  checks the whole log; exit 1 when it is broken
 *   env WODX_JOB_ID (the job's bundle id), WODX_READ_LOG, WODX_READ_KEY, WODX_BOOK_TEXT override the defaults
 * Exit 0 when served (or the chain is intact), 1 when refused or broken, 2 on a usage fault.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {fileURLToPath} from "node:url";
import {parseTsv} from "./status.mjs";
import {isClean, loadRules, graderProofBooks} from "./proof.mjs";
import {splitPages} from "../books/books.mjs";

// ROOT is worked out here, not imported: proof.mjs imports this file, so its constants are not set yet when this runs
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const READ_DEFAULTS = {
  log: "D:/WoDX/status/read-log.jsonl", key: "D:/WoDX/status/keys/read-log.key", text: "D:/WoDX/book-text",
  decisions: path.join(ROOT, "docs", "DECISIONS.md"),
  pageRoots: [path.join(ROOT, "docs"), path.join(ROOT, "registry", "plans"), path.join(ROOT, "registry", "standing-plans"), "D:/WoDX/handoff", "D:/WoDX/desks"],
};
export const ZERO = "0".repeat(64);
const sha = t => crypto.createHash("sha256").update(t).digest("hex");

/** JSON with keys sorted at every level, so the same receipt always hashes the same. */
export function canon(v) {
  if ( Array.isArray(v) ) return `[${v.map(canon).join(",")}]`;
  if ( v && typeof v === "object" ) return `{${Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => `${JSON.stringify(k)}:${canon(v[k])}`).join(",")}}`;
  return JSON.stringify(v);
}
export const hmacOf = (key, fields) => crypto.createHmac("sha256", key).update(canon(fields)).digest("hex");

/** The key, created when missing (create false: null when missing). */
export function loadKey(file, {create = true} = {}) {
  if ( !fs.existsSync(file) ) {
    if ( !create ) return null;
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, crypto.randomBytes(32).toString("hex") + "\n", {flag: "wx"});
  }
  return fs.readFileSync(file, "utf8").trim();
}

/** The log's lines, as written (no trailing empty line). */
export const logLines = file => fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").map(l => l.replace(/\r$/, "")).filter(Boolean) : [];

/** Checks every line: it parses, its prev is the previous line's hash, and its hmac verifies. */
export function verifyChain(lines, key) {
  const problems = [], entries = [];
  let prev = ZERO;
  for ( const [i, line] of lines.entries() ) {
    let r; try { r = JSON.parse(line); } catch { r = undefined; }
    if ( !r || typeof r !== "object" || Array.isArray(r) ) { problems.push(`line ${i + 1} is not a receipt`); prev = sha(line); continue; }
    const {hmac, ...fields} = r;
    if ( r.prev !== prev ) problems.push(`line ${i + 1}: prev does not match line ${i}'s hash`);
    if ( !key ) { if ( !problems.includes("no key to check the signatures") ) problems.push("no key to check the signatures"); }
    else if ( hmac !== hmacOf(key, fields) ) problems.push(`line ${i + 1}: signature does not verify`);
    entries.push(r); prev = sha(line);
  }
  return {ok: problems.length === 0, count: lines.length, head: lines.length ? prev : ZERO, problems, entries};
}

/** Appends one receipt under a lock file, so two readers never take the same prev. Returns the receipt. */
export function appendReceipt({log, key, item, textSha, job, now = new Date().toISOString()}) {
  fs.mkdirSync(path.dirname(log), {recursive: true});
  const lock = log + ".lock", until = Date.now() + 10000;
  let fd = null;
  while ( fd === null ) {
    try { fd = fs.openSync(lock, "wx"); }
    catch (e) {
      if ( e.code !== "EEXIST" ) throw e;
      // a lock older than a minute is left from a reader that died
      try { if ( Date.now() - fs.statSync(lock).mtimeMs > 60000 ) { fs.unlinkSync(lock); continue; } } catch {}
      if ( Date.now() > until ) throw new Error(`read log is locked (${lock})`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  try {
    const lines = logLines(log), prev = lines.length ? sha(lines.at(-1)) : ZERO;
    const fields = {v: 1, item, sha256: textSha, at: now, job: job ?? null, prev};
    const r = {...fields, hmac: hmacOf(key, fields)};
    fs.appendFileSync(log, JSON.stringify(r) + "\n");
    return r;
  } finally { fs.closeSync(fd); fs.unlinkSync(lock); }
}

/** The text of decision `id` ("B8191" or "8191"): from its "## B<n>." heading to the next "## " heading. */
export function decisionText(text, id) {
  const n = String(id).replace(/^B/i, "");
  if ( !/^\d+$/.test(n) ) throw new Error(`"${id}" is not a B number`);
  const lines = String(text).replace(/\r\n/g, "\n").split("\n"), at = lines.findIndex(l => l.startsWith(`## B${n}.`));
  if ( at < 0 ) throw new Error(`B${n} is not in docs/DECISIONS.md`);
  let end = at + 1; while ( end < lines.length && !lines[end].startsWith("## ") ) end++;
  return lines.slice(at, end).join("\n").replace(/\n+$/, "") + "\n";
}

/** A local page copy, only from under one of `roots`. Returns {id, text}: id is the absolute path, forward slashes. */
export function pageText(p, roots) {
  const abs = path.resolve(p);
  if ( !fs.existsSync(abs) || !fs.statSync(abs).isFile() ) throw new Error(`${p} does not exist`);
  // real paths on both sides, so a junction or link inside a root cannot reach a file outside it
  const real = s => { try { return fs.realpathSync.native(s); } catch { return path.resolve(s); } };
  const norm = s => real(s).replace(/\\/g, "/").toLowerCase();
  if ( !roots.some(r => (norm(abs) + "/").startsWith(norm(r) + "/")) ) throw new Error(`${p} is not under a canonical page folder (${roots.join(", ")})`);
  return {id: abs.replace(/\\/g, "/"), text: fs.readFileSync(abs, "utf8")};
}

/** One page of a manifest book, refused unless the book's sha256 matches the manifest and the page is clean. */
export function bookPageText(id, page, {textRoot, manifestRows, rule, graderProofs = null}) {
  const row = manifestRows.find(r => r.id === id);
  if ( !row ) throw new Error(`book ${id} is not in the manifest`);
  const file = path.join(textRoot, row.path), raw = fs.existsSync(file) ? fs.readFileSync(file) : null;
  if ( !raw ) throw new Error(`book ${id}: ${row.path} is missing`);
  if ( sha(raw) !== row.sha256 ) throw new Error(`book ${id} differs from the manifest (hash differs)`);
  const n = Number(page);
  const c = isClean(rule, row, n, graderProofs);
  if ( !c.ok ) throw new Error(`book ${id} page ${n}: ${c.why}`);
  const pg = splitPages(raw.toString("utf8")).find(p => p.n === n);
  if ( !pg ) throw new Error(`book ${id} has no page ${n}`);
  return pg.text;
}

/** Serve one item and write its receipt. `o` overrides READ_DEFAULTS and supplies manifestRows, rule, graderProofs. */
export function read(kind, args, o = {}) {
  // the environment's log and key count for every caller, not only the command line (the spot audit reads through here)
  const env = process.env, opt = {...READ_DEFAULTS, ...(env.WODX_READ_LOG ? {log: env.WODX_READ_LOG} : {}), ...(env.WODX_READ_KEY ? {key: env.WODX_READ_KEY} : {}), ...(env.WODX_BOOK_TEXT ? {text: env.WODX_BOOK_TEXT} : {}), ...o};
  let item, text;
  if ( kind === "decision" ) { text = decisionText(fs.readFileSync(opt.decisions, "utf8"), args[0]); item = {kind, id: `B${String(args[0]).replace(/^B/i, "")}`}; }
  else if ( kind === "page" ) { const p = pageText(path.isAbsolute(args[0]) ? args[0] : path.resolve(args[0]), opt.pageRoots); text = p.text; item = {kind, id: pageId(p.id)}; }
  else if ( kind === "book" ) {
    const rows = opt.manifestRows ?? parseTsv(fs.readFileSync(path.join(opt.text, "MANIFEST.tsv"), "utf8"));
    const rule = opt.rule !== undefined ? opt.rule : loadRules().clean?.rule ?? null;
    text = bookPageText(args[0], args[1], {textRoot: opt.text, manifestRows: rows, rule, graderProofs: opt.graderProofs ?? graderProofBooks()});
    item = {kind, id: args[0], page: Number(args[1])};
  } else throw new Error(`unknown kind "${kind}": decision, page or book`);
  const receipt = appendReceipt({log: opt.log, key: loadKey(opt.key), item, textSha: sha(text), job: opt.job ?? process.env.WODX_JOB_ID ?? null, now: opt.now});
  return {item, text, receipt};
}

/** Does a receipt for `item` exist for this job inside its start and end times? */
export function receiptFor(entries, item, {job, started, ended}) {
  const a = Date.parse(started), b = Date.parse(ended);
  return entries.find(r => r?.item?.kind === item.kind && String(r.item.id) === String(item.id)
    && (item.page === undefined || Number(r.item.page) === Number(item.page))
    && (item.sha256 === undefined || r.sha256 === item.sha256)
    && r.job === job && Date.parse(r.at) >= a && Date.parse(r.at) <= b) ?? null;
}

/** A page's receipt id: its absolute path with forward slashes; a relative path is taken from the repository root. */
export const pageId = p => (path.isAbsolute(p) ? path.resolve(p) : path.resolve(ROOT, p)).replace(/\\/g, "/");

/** A plan's requiredReading entry to an item: "B8191", "book:<id>:<page>", "page:<path>", or {kind, id, page}. */
export function requiredItem(x) {
  if ( x && typeof x === "object" ) {
    // a book needs its page: without one any page's receipt would match
    if ( x.kind === "book" && !Number.isInteger(Number(x.page)) ) return {kind: "unknown", id: `book ${x.id} with no page`};
    return {kind: x.kind, id: x.kind === "decision" ? `B${String(x.id).replace(/^B/i, "")}` : x.kind === "page" ? pageId(x.id) : x.id, ...(x.page !== undefined ? {page: Number(x.page)} : {})};
  }
  const s = String(x);
  if ( /^B?\d+$/i.test(s) ) return {kind: "decision", id: `B${s.replace(/^B/i, "")}`};
  let m = s.match(/^book:([^:]+):(\d+)$/); if ( m ) return {kind: "book", id: m[1], page: Number(m[2])};
  m = s.match(/^page:(.+)$/); if ( m ) return {kind: "page", id: pageId(m[1])};
  return {kind: "unknown", id: s};
}

function main() {
  const [kind, ...args] = process.argv.slice(2), env = process.env;
  const o = {log: env.WODX_READ_LOG ?? READ_DEFAULTS.log, key: env.WODX_READ_KEY ?? READ_DEFAULTS.key, text: env.WODX_BOOK_TEXT ?? READ_DEFAULTS.text};
  if ( kind === "chain" ) {
    const c = verifyChain(logLines(o.log), loadKey(o.key, {create: false}));
    console.log(`${c.ok ? "intact" : "BROKEN"}: ${c.count} receipts, head ${c.head}`); for ( const p of c.problems ) console.log(`  - ${p}`);
    process.exit(c.ok ? 0 : 1);
  }
  const need = {decision: 1, page: 1, book: 2}[kind];
  if ( !need || args.length < need ) { console.error("usage: read.mjs decision <B n> | page <path> | book <manifest id> <page> | chain"); process.exit(2); }
  try { const r = read(kind, args, o); process.stdout.write(r.text.endsWith("\n") ? r.text : r.text + "\n"); console.error(`receipt ${r.receipt.sha256.slice(0, 16)} at ${r.receipt.at} for job ${r.receipt.job ?? "(none: set WODX_JOB_ID)"}`); }
  catch (e) { console.error(`refused: ${e.message}`); process.exit(1); }
}

if ( process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) ) main();
