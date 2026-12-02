#!/usr/bin/env node
/**
 * Build the app's copies of the compendium packs that ship inside the system and the modules. Foundry keeps each pack
 * as a LevelDB folder (system/worldofdarkness/packs/<name>, modules/<id>/packs/<name>); the app reads JSON. For each
 * pack a manifest declares, this copies the LevelDB folder to a temporary folder (the repository's folders are never
 * opened in place: a LevelDB library may write LOG or MANIFEST files into a folder it opens), reads the copy, rebuilds
 * each document with its embedded documents, keeps the pack's folders apart from its documents, and writes
 *   <out>/<packageType>/<packageName>/<pack>.json  {metadata, folders, documents, records, source}
 * and <out>/index.json listing every pack built.
 *
 * The JSON is built, not committed: the LevelDB folders in the repository stay the one copy people edit (in Foundry),
 * and a build takes about a second. The app builds what is missing or older than its LevelDB folder when it starts,
 * and tools/package.mjs builds them into the portable folder.
 *
 *   node tools/convert-packs.mjs [--out <folder>] [--force]
 * Written for WoDX; no Foundry source was used.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {readLevelDB} from "./leveldb-read.mjs";
import {rebuild} from "./import-foundry.mjs";

const APP = path.resolve(import.meta.dirname, "..");
export const DEFAULT_OUT = path.join(APP, "packs-built");

/** The newest change time of the files in a folder (0 when it has none). */
function newest(dir) {
  let t = 0;
  for ( const n of fs.readdirSync(dir) ) {
    const s = fs.statSync(path.join(dir, n));
    if ( s.isFile() ) t = Math.max(t, s.mtimeMs);
  }
  return t;
}

/** The packs every package in a root (system/<id>, modules/<id>) declares: [{packageType, packageName, entry, dir}]. */
export function declaredPacks(root) {
  const out = [];
  const read = (packageType, base, file) => {
    if ( !fs.existsSync(file) ) return;
    const m = JSON.parse(fs.readFileSync(file, "utf8"));
    for ( const p of m.packs ?? [] ) {
      if ( !p?.name || !p.path ) continue;
      out.push({packageType, packageName: m.id, entry: p, dir: path.join(base, p.path)});
    }
  };
  const sys = path.join(root, "system");
  if ( fs.existsSync(sys) ) for ( const id of fs.readdirSync(sys) ) read("system", path.join(sys, id), path.join(sys, id, "system.json"));
  const mods = path.join(root, "modules");
  if ( fs.existsSync(mods) ) for ( const id of fs.readdirSync(mods) ) read("module", path.join(mods, id), path.join(mods, id, "module.json"));
  return out;
}

/** Records of a LevelDB pack, read from a temporary copy: [{key, value}], values parsed. */
export function readPackRecords(dir) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wodx-pack-"));
  try {
    fs.cpSync(dir, tmp, {recursive: true});
    const map = readLevelDB(tmp);
    return [...map].map(([key, value]) => ({key, value: JSON.parse(value)}));
  } finally {
    fs.rmSync(tmp, {recursive: true, force: true});
  }
}

/**
 * A pack's records as the app keeps them: its folders apart (they are not documents and never decide the pack's
 * type), its documents rebuilt with their embedded documents.
 */
export function packFromRecords(records) {
  const folders = records.filter(r => /^!folders!/.test(r.key)).map(r => r.value);
  const rest = records.filter(r => !/^!folders!/.test(r.key));
  const {top, orphans} = rebuild(rest);
  return {folders, documents: top, orphans};
}

/** Build one pack: the output file's contents. */
export function buildPack({packageType, packageName, entry, dir}) {
  const records = readPackRecords(dir);
  const {folders, documents, orphans} = packFromRecords(records);
  const {path: _p, ...meta} = entry;
  const metadata = {...meta, type: entry.type ?? entry.entity, packageType, packageName, id: `${packageName}.${entry.name}`,
    label: entry.label ?? entry.name};
  return {metadata, folders, documents, records: records.length, orphans, source: path.relative(path.resolve(APP, "..", ".."), dir).split(path.sep).join("/")};
}

/**
 * Build every declared pack that is missing or older than its LevelDB folder (all of them with force).
 * Returns {built: [ids], kept: [ids], missing: [ids whose folder is not there], index}.
 */
export function buildPacks({root = path.resolve(APP, "..", ".."), out = DEFAULT_OUT, force = false} = {}) {
  const result = {built: [], kept: [], missing: [], index: []};
  for ( const p of declaredPacks(root) ) {
    const id = `${p.packageName}.${p.entry.name}`;
    const file = path.join(out, p.packageType, p.packageName, `${p.entry.name}.json`);
    const rel = `${p.packageType}/${p.packageName}/${p.entry.name}.json`;
    if ( !fs.existsSync(p.dir) ) { result.missing.push(id); continue; }
    const stale = force || !fs.existsSync(file) || fs.statSync(file).mtimeMs < newest(p.dir);
    if ( stale ) {
      const data = buildPack(p);
      fs.mkdirSync(path.dirname(file), {recursive: true});
      fs.writeFileSync(file, JSON.stringify(data));
      result.built.push(id);
      result.index.push({id, file: rel, type: data.metadata.type, documents: data.documents.length, records: data.records});
    } else {
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      result.kept.push(id);
      result.index.push({id, file: rel, type: data.metadata.type, documents: data.documents.length, records: data.records});
    }
  }
  fs.mkdirSync(out, {recursive: true});
  fs.writeFileSync(path.join(out, "index.json"), JSON.stringify(result.index, null, 1));
  return result;
}

if ( process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename) ) {
  const args = process.argv.slice(2);
  const oi = args.indexOf("--out");
  const out = oi >= 0 ? path.resolve(args[oi + 1]) : DEFAULT_OUT;
  const r = buildPacks({out, force: args.includes("--force")});
  const records = r.index.reduce((s, p) => s + p.records, 0), docs = r.index.reduce((s, p) => s + p.documents, 0);
  console.log(`Packs: ${r.index.length} (${r.built.length} built, ${r.kept.length} up to date${r.missing.length ? `, ${r.missing.length} missing: ${r.missing.join(", ")}` : ""}); ${records} records, ${docs} documents; in ${out}`);
}
