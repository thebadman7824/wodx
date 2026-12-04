/**
 * The job ledger (4 Dec 2026 autonomy plan, step 1): one append-only JSONL file, one line per state a job enters.
 *
 *   queued > validated > running > checked > passed | failed        and refused from queued or validated
 *   validated > checked is allowed only for a cache hit (the line names the cache key)
 *
 * A line is {v, id, state, at, ...details, prev, hmac}: prev is the sha256 of the line before (64 zeros for the first),
 * hmac is HMAC-SHA256 over the other fields with the runner's key (the same canonical JSON as the read log). Editing,
 * dropping or reordering a line breaks the chain. A move the state machine does not allow is refused and not written.
 * Terminal lines (passed, failed) carry the verdict, which is what the spot audit's ledgerUnverified looks for.
 * One runner writes the ledger at a time: appends take a lock file (<ledger>.lock, created exclusively).
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {hmacOf, ZERO} from "../read.mjs";

export const NEXT = {"": ["queued"], queued: ["validated", "refused"], validated: ["running", "checked", "refused"], running: ["checked", "failed"], checked: ["passed", "failed"]};
export const TERMINAL = new Set(["passed", "failed", "refused"]);
const sha = t => crypto.createHash("sha256").update(t).digest("hex");

export const readLines = file => fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").map(l => l.replace(/\r$/, "")).filter(Boolean) : [];

/** The signed anchor beside the ledger (<ledger>.head): how many lines it held and the hash of the last, after the
 * last append. A chain alone cannot show lines cut off its end; the anchor can, and only the key can move it. */
export const anchorFields = (count, head) => ({anchor: "wodx-job-ledger", count, head});
export const readAnchor = file => { try { return JSON.parse(fs.readFileSync(`${file}.head`, "utf8")); } catch { return null; } };

/** Every line checked: it parses, links to the line before and its signature verifies. With `anchor` (undefined: not
 * checked), the ledger must hold at least the anchored count of lines and the anchored line must be the one there:
 * lines cut off the end, or a missing anchor beside a ledger with lines, are problems. A line past the anchor is
 * allowed (a runner stopped between writing the line and the anchor); its own signature still has to verify. */
export function verifyLedger(lines, key, anchor) {
  const problems = [], entries = [], hashes = [];
  let prev = ZERO;
  for ( const [i, line] of lines.entries() ) {
    let e; try { e = JSON.parse(line); } catch { e = null; }
    if ( !e || typeof e !== "object" ) { problems.push(`line ${i + 1} is not a ledger entry`); prev = sha(line); continue; }
    const {hmac, ...fields} = e;
    if ( e.prev !== prev ) problems.push(`line ${i + 1}: prev does not match line ${i}'s hash`);
    if ( !key || hmac !== hmacOf(key, fields) ) problems.push(`line ${i + 1}: signature does not verify`);
    entries.push(e); prev = sha(line); hashes.push(prev);
  }
  if ( anchor !== undefined ) {
    if ( !anchor ) { if ( lines.length ) problems.push("the ledger's anchor (.head) is missing"); }
    else {
      const {hmac, ...f} = anchor;
      if ( !key || hmac !== hmacOf(key, anchorFields(f.count, f.head)) ) problems.push("the ledger's anchor signature does not verify");
      else if ( lines.length < f.count ) problems.push(`the ledger holds ${lines.length} lines, fewer than the ${f.count} anchored: lines were cut off`);
      else if ( f.count && hashes[f.count - 1] !== f.head ) problems.push(`line ${f.count} is not the anchored line`);
    }
  }
  return {ok: !problems.length, problems, entries, head: prev};
}

/** The newest entry per job id. */
export function latest(entries) {
  const m = new Map();
  for ( const e of entries ) if ( e?.id ) m.set(e.id, {...(m.get(e.id) ?? {}), ...e});
  return m;
}

/** Jobs that are not finished and have outlived their timeout: each counts as an audit failure (plan, step 1). A job's
 * clock starts when it was queued; its timeout is the one written when it was validated, else `defaultSec`. */
export function overdueJobs(entries, now, {defaultSec = 3600, graceSec = 60} = {}) {
  const first = new Map(), last = new Map(), limit = new Map();
  for ( const e of entries ) {
    if ( !e?.id ) continue;
    if ( !first.has(e.id) ) first.set(e.id, e);
    last.set(e.id, e);
    if ( e.timeoutSec ) limit.set(e.id, e.timeoutSec);
  }
  const t = Date.parse(now), out = [];
  for ( const [id, e] of last ) {
    if ( TERMINAL.has(e.state) ) continue;
    const age = (t - Date.parse(first.get(id).at)) / 1000, max = (limit.get(id) ?? defaultSec) + graceSec;
    if ( age > max ) out.push({id, state: e.state, ageSec: Math.round(age), limitSec: max, problem: `unfinished (${e.state}) ${Math.round(age)} s after it was queued, past its ${max} s limit`});
  }
  return out;
}

export class Ledger {
  constructor(file, key) { this.file = file; this.key = key; }
  entries() {
    const v = verifyLedger(readLines(this.file), this.key, readAnchor(this.file));
    if ( !v.ok ) throw new Error(`the job ledger ${this.file} is broken: ${v.problems.slice(0, 3).join("; ")}`);
    return v;
  }
  stateOf(id) { return latest(this.entries().entries).get(id)?.state ?? ""; }
  /** Appends one state for a job. Throws, writing nothing, when the move is not allowed. */
  append(id, state, details = {}, at = new Date().toISOString()) {
    fs.mkdirSync(path.dirname(this.file), {recursive: true});
    const lock = `${this.file}.lock`;
    // a lock older than ten minutes is a runner that died mid-append (an append takes milliseconds): clear it
    try { if ( Date.now() - fs.statSync(lock).mtimeMs > 10 * 60 * 1000 ) fs.rmSync(lock, {force: true}); } catch {}
    let fd = null;
    for ( let i = 0; i < 50 && fd === null; i++ ) { try { fd = fs.openSync(lock, "wx"); } catch { const end = Date.now() + 100; while ( Date.now() < end ) {} } }
    if ( fd === null ) throw new Error(`the job ledger is locked (${lock}); another runner holds it`);
    try {
      const {entries, head} = this.entries();
      const cur = latest(entries).get(id)?.state ?? "";
      if ( !(NEXT[cur] ?? []).includes(state) ) throw new Error(`job ${id}: ${cur || "(new)"} > ${state} is not allowed`);
      if ( cur === "validated" && state === "checked" && !details.cache ) throw new Error(`job ${id}: validated > checked is only for a cache hit`);
      const fields = {v: 1, id, state, at, ...details, prev: head};
      const line = JSON.stringify({...fields, hmac: hmacOf(this.key, fields)});
      fs.appendFileSync(this.file, line + "\n");
      const count = readLines(this.file).length, a = anchorFields(count, sha(line));
      fs.writeFileSync(`${this.file}.head.tmp`, JSON.stringify({...a, hmac: hmacOf(this.key, a)}) + "\n");
      fs.renameSync(`${this.file}.head.tmp`, `${this.file}.head`);
      return fields;
    } finally { fs.closeSync(fd); fs.rmSync(lock, {force: true}); }
  }
}
