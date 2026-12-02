#!/usr/bin/env node
/**
 * Import a world exported from Foundry (phase 0: each LevelDB collection as a JSON array of {key, value}, with
 * world.json, packs/<pack>.json and files/ beside them) into a folder the desktop app opens as its world.
 *
 *   node tools/import-foundry.mjs <export world folder> <new app world folder> [--world-id <id>] [--data <dir>]
 *
 * --data names the Foundry data folder the world came from: picture and sound paths found there count as servable,
 * since the app serves them from that folder (WODX_DATA_DIR).
 *
 * What it does:
 * - Rebuilds each document with its embedded documents. Foundry keeps an embedded document under its own key
 *   ("!actors.items!<actor id>.<item id>") and lists its id in the parent's field; the importer puts the document itself
 *   in that field, in the parent's order. Embedded documents the parent does not list are kept and reported.
 * - Writes <collection>.json for each world collection the app reads (actors, items, journal, scenes, folders, messages,
 *   combats, tables, macros, playlists, cards, users), settings.json from Foundry's settings (values parsed),
 *   time.json from core.time, world.json (id, title, flags and the active modules from core.moduleConfiguration), and
 *   packs.json with a pack-<name>.json for each of the world's compendium packs.
 * - Copies files/ (the world's own pictures and sounds) into the new folder, so a path "worlds/<id>/..." still works.
 * - Leaves out what the app has no use for (user passwords, the fog of war collection) and says so.
 * - Writes IMPORT-REPORT.json: counts per collection, what was left out, and every picture or sound path the world
 *   names that the app cannot serve, grouped by where it points.
 * It never changes the export folder, and refuses to write into a folder that is not empty.
 * Written for WoDX; no Foundry source was used.
 */
import fs from "node:fs";
import path from "node:path";

const WORLD_COLLECTIONS = ["actors", "items", "journal", "scenes", "folders", "messages", "combats", "tables", "macros",
  "playlists", "cards", "users"];
/** Foundry's collection names where the app's file name differs. */
const ALIAS = {chat: "messages"};
const LEFT_OUT = {fog: "the fog of war is not saved by the app yet"};
const SECRET_USER_FIELDS = ["password", "passwordSalt"];
const MEDIA = /\.(webp|png|jpe?g|gif|svg|avif|ogg|oga|mp3|wav|flac|m4a|webm|mp4)(\?.*)?$/i;

/** Read one exported collection: an array of {key, value}, the value a JSON string or an object. */
export function readRecords(file) {
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  if ( !Array.isArray(raw) ) throw new Error(`${file} is not an array of {key, value}`);
  return raw.map(r => ({key: String(r.key), value: typeof r.value === "string" ? JSON.parse(r.value) : r.value}));
}

/**
 * Rebuild documents from their keys. "!a!id" is a top document of collection a; "!a.f!id1.id2" is a document in
 * field f of document id1 of a; "!a.f.g!id1.id2.id3" is one in field g of that, and so on.
 * Returns {top: [docs in key order], orphans: [keys whose parent is missing], unlisted: [keys the parent did not list]}.
 */
export function rebuild(records) {
  const byPath = new Map();
  const parsed = [];
  for ( const {key, value} of records ) {
    const m = key.match(/^!([^!]+)!(.+)$/);
    if ( !m ) continue;
    const fields = m[1].split("."), ids = m[2].split(".");
    if ( fields.length !== ids.length ) continue;
    parsed.push({key, fields, ids, doc: value});
    byPath.set(ids.join("."), value);
  }
  const top = [], orphans = [], unlisted = [];
  // Children grouped by parent and field, in key order
  const children = new Map();
  for ( const p of parsed ) {
    if ( p.ids.length === 1 ) { top.push(p.doc); continue; }
    const parentId = p.ids.slice(0, -1).join(".");
    if ( !byPath.has(parentId) ) { orphans.push(p.key); continue; }
    const k = `${parentId}|${p.fields.at(-1)}`;
    if ( !children.has(k) ) children.set(k, []);
    children.get(k).push(p);
  }
  for ( const [k, list] of children ) {
    const [parentId, field] = k.split("|");
    const parent = byPath.get(parentId);
    const listed = parent[field];
    if ( Array.isArray(listed) ) {
      const byId = new Map(list.map(p => [p.ids.at(-1), p.doc]));
      const out = [];
      for ( const entry of listed ) {
        const id = typeof entry === "string" ? entry : entry?._id;
        if ( byId.has(id) ) { out.push(byId.get(id)); byId.delete(id); }
        else if ( entry && typeof entry === "object" ) out.push(entry);
      }
      for ( const [id, doc] of byId ) { out.push(doc); unlisted.push(`${parentId}.${field}.${id}`); }
      parent[field] = out;
    } else {
      // A single embedded document (an unlinked token's delta)
      parent[field] = list.at(-1).doc;
    }
  }
  return {top, orphans, unlisted};
}

/** Every string in a value that names a picture or sound. */
function mediaPaths(value, out) {
  if ( typeof value === "string" ) { if ( MEDIA.test(value) && !/^(data|blob):/.test(value) ) out.add(value.replace(/\?.*$/, "")); return out; }
  if ( Array.isArray(value) ) { for ( const v of value ) mediaPaths(v, out); return out; }
  if ( value && typeof value === "object" ) for ( const v of Object.values(value) ) mediaPaths(v, out);
  // HTML in journal pages and chat names pictures inside src="..."
  return out;
}
function htmlMedia(value, out) {
  const s = JSON.stringify(value);
  for ( const m of s.matchAll(/src=\\"([^"\\]+)\\"/g) ) if ( MEDIA.test(m[1]) ) out.add(m[1].replace(/\?.*$/, ""));
  return out;
}

/** Where a path points, as the app serves it. */
function classify(p, {worldId, outDir, repo, dataDir}) {
  if ( /^https?:/i.test(p) ) return "web address (the app is offline)";
  const clean = decodeURIComponent(p.replace(/^\/+/, ""));
  // The app serves the rest from the Foundry data folder it is given (WODX_DATA_DIR), as here with --data
  const inData = () => !!dataDir && fs.existsSync(path.join(dataDir, clean));
  let m;
  if ( (m = clean.match(/^worlds\/([^/]+)\/(.+)$/)) ) {
    if ( m[1] === worldId && fs.existsSync(path.join(outDir, m[2])) ) return null;
    if ( inData() ) return null;
    return m[1] === worldId ? "world file missing from the export's files folder" : `file of another world (${m[1]}) not found`;
  }
  if ( (m = clean.match(/^modules\/(.+)$/)) ) return fs.existsSync(path.join(repo, "modules", m[1])) ? null : "module file not in the repository";
  if ( (m = clean.match(/^systems\/worldofdarkness\/(.+)$/)) ) return fs.existsSync(path.join(repo, "system", "worldofdarkness", m[1])) ? null : "system file not in the repository";
  if ( clean.startsWith("icons/") ) return "Foundry core icon (the app shows a plain placeholder)";
  if ( inData() ) return null;
  if ( clean.startsWith("wodx-assets/") ) return dataDir ? "wodx-assets file not in the data folder" : "wodx-assets (served from the art folder on the PC; not checked here)";
  return `${dataDir ? "not in the data folder" : "other folder of Foundry's data"}: ${clean.split("/")[0]}`;
}

export function importWorld(src, out, {worldId = null, dataDir = null, repo = path.resolve(import.meta.dirname, "..", "..", "..")} = {}) {
  if ( dataDir && !fs.existsSync(dataDir) ) throw new Error(`No data folder at ${dataDir}`);
  if ( !fs.existsSync(src) ) throw new Error(`No export folder at ${src}`);
  if ( fs.existsSync(out) && fs.readdirSync(out).length ) throw new Error(`${out} is not empty: give a new folder`);
  fs.mkdirSync(out, {recursive: true});
  const report = {source: path.resolve(src), made: new Date().toISOString(), collections: {}, packs: {}, leftOut: [], orphans: [], unlisted: [],
    skippedFiles: [], media: {total: 0, unresolved: {}}};
  const files = {};
  const media = new Set();

  // The world's own description
  const fworld = fs.existsSync(path.join(src, "world.json")) ? JSON.parse(fs.readFileSync(path.join(src, "world.json"), "utf8")) : {};
  const id = worldId ?? fworld.id ?? path.basename(src);

  // The user the app plays as: the first Storyteller (role 3 or more) in the world's users, as the app picks
  const usersFile = path.join(src, "users.json");
  const appUser = fs.existsSync(usersFile) ? readRecords(usersFile).map(r => r.value).find(u => (u?.role ?? 0) >= 3)?._id ?? null : null;

  // World collections
  const settings = {};
  let worldTime = 0, moduleConfiguration = null;
  for ( const name of fs.readdirSync(src).filter(f => f.endsWith(".json") && f !== "world.json") ) {
    const coll = ALIAS[name.slice(0, -5)] ?? name.slice(0, -5);
    const records = readRecords(path.join(src, name));
    if ( coll === "settings" ) {
      for ( const {value: s} of records ) {
        if ( !s?.key ) continue;
        let v = s.value;
        try { v = typeof v === "string" ? JSON.parse(v) : v; } catch { /* kept as text */ }
        // User-scope settings: the app plays as one Storyteller, so that user's own settings come with the world (in
        // settings.json, where the app keeps every setting); other users' settings are left out and listed
        if ( s.user ) {
          if ( s.user !== appUser ) { report.leftOut.push(`setting ${s.key} kept by user ${s.user} (only the Storyteller the app plays as, ${appUser ?? "none"}, keeps user settings)`); continue; }
          if ( s.key in settings ) { (report.duplicateSettings ??= []).push({key: s.key, kept: settings[s.key], dropped: v, user: s.user}); continue; }
          settings[s.key] = v;
          (report.userSettings ??= []).push(s.key);
          continue;
        }
        // Two records for one setting: the first in the export is kept (the one a lookup by key finds first), and both
        // are reported
        if ( s.key in settings ) { (report.duplicateSettings ??= []).push({key: s.key, kept: settings[s.key], dropped: v}); continue; }
        if ( s.key === "core.time" ) worldTime = Number(v) || 0;
        if ( s.key === "core.moduleConfiguration" ) moduleConfiguration = v;
        settings[s.key] = v;
      }
      // The system's v6 welcome pages are for a world moving up to v6: a world already on a later version has seen
      // that move, so they are marked read (the setting is only ever set when a GM ticks the last page)
      const major = Number(String(settings["worldofdarkness.worldVersion"] ?? "").split(".")[0]);
      if ( major >= 6 && settings["worldofdarkness.readmessage01"] === undefined ) {
        settings["worldofdarkness.readmessage01"] = true;
        (report.settingsAdded ??= []).push("worldofdarkness.readmessage01 = true (the world is on system " + settings["worldofdarkness.worldVersion"] + ")");
      }
      report.collections.settings = {records: records.length, written: Object.keys(settings).length};
      continue;
    }
    if ( LEFT_OUT[coll] ) { report.leftOut.push(`${coll} (${records.length} records): ${LEFT_OUT[coll]}`); continue; }
    if ( !WORLD_COLLECTIONS.includes(coll) ) { report.leftOut.push(`${coll} (${records.length} records): the app has no such collection`); continue; }
    const {top, orphans, unlisted} = rebuild(records);
    if ( coll === "users" ) for ( const u of top ) for ( const k of SECRET_USER_FIELDS ) delete u[k];
    files[`${coll}.json`] = top;
    report.collections[coll] = {records: records.length, documents: top.length, embedded: records.length - top.length - orphans.length};
    report.orphans.push(...orphans.map(k => `${coll}: ${k}`));
    report.unlisted.push(...unlisted.map(k => `${coll}: ${k}`));
    for ( const d of top ) { mediaPaths(d, media); htmlMedia(d, media); }
  }
  files["settings.json"] = settings;
  files["time.json"] = {worldTime};

  // The world's compendium packs
  const packsDir = path.join(src, "packs");
  const packs = [];
  const declared = new Map((fworld.packs ?? []).map(p => [p.name, p]));
  if ( fs.existsSync(packsDir) ) for ( const name of fs.readdirSync(packsDir).filter(f => f.endsWith(".json")) ) {
    const pname = name.slice(0, -5).toLowerCase().replace(/[^a-z0-9_-]+/g, "-");
    const records = readRecords(path.join(packsDir, name));
    // A pack's folders ("!folders!<id>") are not documents of the pack and never decide its type
    const folders = records.filter(r => isFolderKey(r.key)).map(r => r.value);
    const {top, orphans} = rebuild(records.filter(r => !isFolderKey(r.key)));
    const meta = declared.get(name.slice(0, -5)) ?? {};
    const type = meta.type ?? meta.entity ?? guessType(records);
    if ( !type ) { report.leftOut.push(`pack ${name}: its document type is not known (${records.length} records)`); continue; }
    packs.push({name: pname, label: meta.label ?? pname, type, packageType: "world", packageName: "world", system: meta.system ?? "worldofdarkness", config: {},
      ...(folders.length ? {folders} : {})});
    files[`pack-${pname}.json`] = top;
    report.packs[pname] = {type, records: records.length, documents: top.length, folders: folders.length};
    report.orphans.push(...orphans.map(k => `pack ${pname}: ${k}`));
    for ( const d of top ) { mediaPaths(d, media); htmlMedia(d, media); }
  }
  files["packs.json"] = packs;

  // The world description the app reads; the active modules are those the world had on that the repository has
  const repoModules = new Set(fs.existsSync(path.join(repo, "modules")) ? fs.readdirSync(path.join(repo, "modules")) : []);
  const activeModules = moduleConfiguration && typeof moduleConfiguration === "object"
    ? Object.entries(moduleConfiguration).filter(([m, on]) => on && repoModules.has(m)).map(([m]) => m) : undefined;
  if ( moduleConfiguration ) report.modulesOnInFoundryNotInRepo = Object.entries(moduleConfiguration).filter(([m, on]) => on && !repoModules.has(m)).map(([m]) => m);
  files["world.json"] = {id, title: fworld.title ?? id, description: fworld.description ?? "", flags: fworld.flags ?? {}, ...(activeModules ? {activeModules} : {}),
    importedFrom: {foundryVersion: fworld.compatibility?.verified ?? fworld.coreVersion ?? null, systemVersion: fworld.systemVersion ?? null}};

  // The world's own files, beside the records
  const filesDir = path.join(src, "files");
  if ( fs.existsSync(filesDir) ) {
    for ( const entry of fs.readdirSync(filesDir, {withFileTypes: true}) ) {
      if ( entry.isFile() && (entry.name.endsWith(".json") || entry.name.endsWith(".tmp")) && files[entry.name] !== undefined ) { report.skippedFiles.push(entry.name); continue; }
      if ( entry.isDirectory() && ["data", "packs"].includes(entry.name) ) { report.skippedFiles.push(`${entry.name}/ (Foundry's database)`); continue; }
      if ( entry.isFile() && entry.name === "world.json" ) { report.skippedFiles.push(entry.name); continue; }
      fs.cpSync(path.join(filesDir, entry.name), path.join(out, entry.name), {recursive: true});
    }
  }
  for ( const [name, data] of Object.entries(files) ) fs.writeFileSync(path.join(out, name), JSON.stringify(data, null, 1));

  // Picture and sound paths the app cannot serve
  report.media.total = media.size;
  report.media.checkedAgainst = dataDir ? path.resolve(dataDir) : null;
  for ( const p of media ) {
    const why = classify(p, {worldId: id, outDir: out, repo, dataDir});
    if ( !why ) continue;
    (report.media.unresolved[why] ??= {count: 0, examples: []}).count++;
    const r = report.media.unresolved[why];
    if ( r.examples.length < 15 ) r.examples.push(p);
  }
  report.orphanCount = report.orphans.length; report.orphans = report.orphans.slice(0, 50);
  report.unlistedCount = report.unlisted.length; report.unlisted = report.unlisted.slice(0, 50);
  fs.writeFileSync(path.join(out, "IMPORT-REPORT.json"), JSON.stringify(report, null, 1));
  return report;
}

/** Whether a record is one of a pack's folders. */
export const isFolderKey = key => /^!folders!/.test(key);

/** A pack's document type from its keys ("!actors!..." holds actors); its folders do not count. */
export function guessType(records) {
  const TYPES = {actors: "Actor", items: "Item", journal: "JournalEntry", scenes: "Scene", tables: "RollTable", macros: "Macro",
    playlists: "Playlist", cards: "Cards", adventures: "Adventure"};
  const top = records.filter(r => !isFolderKey(r.key)).map(r => r.key.match(/^!([^.!]+)!/)?.[1]).find(Boolean);
  return TYPES[top] ?? null;
}

if ( import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("import-foundry.mjs") ) {
  const args = process.argv.slice(2);
  const wi = args.indexOf("--world-id");
  const worldId = wi >= 0 ? args.splice(wi, 2)[1] : null;
  const di = args.indexOf("--data");
  const dataDir = di >= 0 ? args.splice(di, 2)[1] : null;
  const [src, out] = args;
  if ( !src || !out ) { console.error("Usage: node tools/import-foundry.mjs <export world folder> <new app world folder> [--world-id <id>] [--data <Foundry data folder>]"); process.exit(2); }
  try {
    const r = importWorld(src, out, {worldId, dataDir});
    const counts = Object.entries(r.collections).map(([c, v]) => `${c} ${v.documents ?? v.written}`).join(", ");
    console.log(`Imported to ${out}: ${counts}; packs ${Object.keys(r.packs).length}; left out ${r.leftOut.length}; settings with two records ${r.duplicateSettings?.length ?? 0}; orphans ${r.orphanCount}; unlisted ${r.unlistedCount}`);
    console.log(`Pictures and sounds named: ${r.media.total}; not servable: ${Object.values(r.media.unresolved).reduce((a, v) => a + v.count, 0)} (see IMPORT-REPORT.json)`);
  } catch (err) { console.error(`Import failed: ${err.message}`); process.exit(1); }
}
