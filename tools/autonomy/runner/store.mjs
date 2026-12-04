/**
 * Content-addressed store, result cache and snapshots (4 Dec 2026 autonomy plan, step 1).
 *
 * Store: every input and output a job touches is kept once, by its sha256, under <store>/objects/<2 hex>/<sha256>.
 * Cache: the key is sha256 of the canonical JSON of {classVersion, argv, inputs: [{path, sha256}] sorted}. A job whose
 *   key has a passing verdict signed with the runner's Ed25519 key, and whose outputs are all in the store, is not run again:
 *   the verdict is reused. A spot-audit job never reads the cache (the caller enforces that; see run.mjs).
 * Snapshot: before a job runs, every file under its write paths is put in the store and listed; when a post-check fails
 *   the write paths are put back exactly (changed files rewritten, new files removed, removed files restored).
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {canon} from "../read.mjs";
import {signFields, verifyFields} from "./bundle.mjs";

export const sha256 = buf => crypto.createHash("sha256").update(buf).digest("hex");
const HEX = /^[0-9a-f]{64}$/;

export class Store {
  constructor(dir) { this.dir = dir; }
  pathOf(h) { if ( !HEX.test(h) ) throw new Error(`not a sha256: ${h}`); return path.join(this.dir, "objects", h.slice(0, 2), h); }
  has(h) { return fs.existsSync(this.pathOf(h)); }
  put(buf) {
    const h = sha256(buf), p = this.pathOf(h);
    if ( !fs.existsSync(p) ) {
      fs.mkdirSync(path.dirname(p), {recursive: true});
      const tmp = `${p}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, buf); fs.renameSync(tmp, p);
    }
    return h;
  }
  putFile(file) { return this.put(fs.readFileSync(file)); }
  /** The bytes for a hash, checked against it; null when missing or damaged. */
  get(h) {
    const p = this.pathOf(h);
    if ( !fs.existsSync(p) ) return null;
    const buf = fs.readFileSync(p);
    return sha256(buf) === h ? buf : null;
  }
  cacheFile(key) { if ( !HEX.test(key) ) throw new Error(`not a cache key: ${key}`); return path.join(this.dir, "cache", `${key}.json`); }
}

export function cacheKey({classVersion, argv, inputs}) {
  const ins = [...inputs].map(i => ({path: normal(i.path), sha256: i.sha256})).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  return sha256(canon({classVersion, argv, inputs: ins}));
}

/** Writes a signed verdict for a cache key. Only a passing verdict is ever written. */
export function saveVerdict(store, key, verdict, keys) {
  if ( !verdict.pass ) return null;
  const fields = {...verdict, key};
  const file = store.cacheFile(key);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, JSON.stringify({...fields, sig: signFields(keys.priv, "verdict", fields)}, null, 1) + "\n");
  return file;
}

/** A reusable verdict for the key, or {verdict: null, why}. */
export function findVerdict(store, key, pub) {
  const file = store.cacheFile(key);
  if ( !fs.existsSync(file) ) return {verdict: null, why: "no verdict for this key"};
  let v; try { v = JSON.parse(fs.readFileSync(file, "utf8")); } catch { return {verdict: null, why: "the cached verdict is not readable"}; }
  const {sig, ...fields} = v;
  if ( !verifyFields(pub, "verdict", fields, sig) ) return {verdict: null, why: "the cached verdict's signature does not verify"};
  if ( fields.key !== key || fields.pass !== true ) return {verdict: null, why: "the cached verdict is not a pass for this key"};
  const gone = (fields.outputs ?? []).filter(o => !store.has(o.sha256));
  if ( gone.length ) return {verdict: null, why: `outputs missing from the store: ${gone.map(o => o.path).join(", ")}`};
  return {verdict: fields};
}

/** Forward slashes; lower case on Windows, where paths are not case sensitive. */
export const normal = p => { const s = path.resolve(p).replace(/\\/g, "/"); return process.platform === "win32" ? s.toLowerCase() : s; };
/** Is `p` the same as, or under, one of `roots`? */
export const inside = (p, roots) => roots.some(r => { const a = normal(p), b = normal(r); return a === b || a.startsWith(b.endsWith("/") ? b : `${b}/`); });

/** Every file under a write path (a file or a folder); a path that does not exist gives none. */
export function filesUnder(target) {
  if ( !fs.existsSync(target) ) return [];
  const st = fs.statSync(target);
  if ( st.isFile() ) return [path.resolve(target)];
  return fs.readdirSync(target, {withFileTypes: true}).flatMap(e => e.isDirectory() ? filesUnder(path.join(target, e.name)) : e.isFile() ? [path.resolve(target, e.name)] : []);
}

/** Puts every file under `roots` in the store. Refuses (throws) past `maxBytes`, before storing anything. */
export function snapshot(store, roots, {maxBytes = 512 * 1024 * 1024} = {}) {
  const all = roots.flatMap(filesUnder);
  const bytes = all.reduce((s, f) => s + fs.statSync(f).size, 0);
  if ( bytes > maxBytes ) throw new Error(`the write paths hold ${bytes} bytes, more than the ${maxBytes} a snapshot may take`);
  return {roots: roots.map(r => path.resolve(r)), files: all.map(f => ({path: f, sha256: store.putFile(f)}))};
}

/** What changed under the snapshot's roots since it was taken. */
export function changesSince(snap) {
  const before = new Map(snap.files.map(f => [normal(f.path), f]));
  const now = snap.roots.flatMap(filesUnder);
  const seen = new Set(), changed = [];
  for ( const f of now ) {
    const k = normal(f), h = sha256(fs.readFileSync(f)); seen.add(k);
    const b = before.get(k);
    if ( !b ) changed.push({path: f, sha256: h, status: "A"});
    else if ( b.sha256 !== h ) changed.push({path: f, sha256: h, status: "M"});
  }
  const deleted = snap.files.filter(f => !seen.has(normal(f.path))).map(f => f.path);
  return {changed, deleted};
}

/** Puts the snapshot's roots back as they were. Returns what it did. */
export function restore(store, snap) {
  const {changed, deleted} = changesSince(snap), done = {removed: [], rewritten: []};
  const before = new Map(snap.files.map(f => [normal(f.path), f]));
  for ( const c of changed ) {
    if ( c.status === "A" ) { fs.rmSync(c.path, {force: true}); done.removed.push(c.path); continue; }
    const buf = store.get(before.get(normal(c.path)).sha256);
    if ( !buf ) throw new Error(`cannot restore ${c.path}: its snapshot copy is missing from the store`);
    fs.writeFileSync(c.path, buf); done.rewritten.push(c.path);
  }
  for ( const p of deleted ) {
    const buf = store.get(before.get(normal(p)).sha256);
    if ( !buf ) throw new Error(`cannot restore ${p}: its snapshot copy is missing from the store`);
    fs.mkdirSync(path.dirname(p), {recursive: true}); fs.writeFileSync(p, buf); done.rewritten.push(p);
  }
  return done;
}
