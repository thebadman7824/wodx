/**
 * A read-only LevelDB reader in plain JavaScript, enough for Foundry's compendium packs: it reads the table files
 * (.ldb, .sst; Snappy-compressed or plain blocks) and the write-ahead logs (.log) of one database folder, keeps the
 * newest entry for each key (by sequence number), and drops deleted keys. It opens files for reading only and never
 * writes LOG, LOCK or MANIFEST files, so it is safe on a copy; the converter still reads a copy, never the repository's
 * folder in place.
 *
 * Written for WoDX from the published LevelDB file-format notes (table_format, log_format) and the Snappy format
 * description; no Foundry source was used.
 */
import fs from "node:fs";
import path from "node:path";

/** Read an unsigned LEB128 varint at pos: [value, next pos]. */
function varint(buf, pos) {
  let result = 0, shift = 0, b;
  do {
    if ( pos >= buf.length ) throw new Error("LevelDB: a number runs past the end of its block");
    b = buf[pos++];
    result += (b & 0x7f) * 2 ** shift;
    shift += 7;
  } while ( b & 0x80 );
  return [result, pos];
}

/** Undo Snappy compression (the raw block format, as LevelDB stores it). */
export function snappyUncompress(src) {
  let [length, pos] = varint(src, 0);
  const out = Buffer.alloc(length);
  let op = 0;
  while ( pos < src.length ) {
    const tag = src[pos++];
    const kind = tag & 3;
    if ( kind === 0 ) {
      let len = tag >>> 2;
      if ( len >= 60 ) {
        const bytes = len - 59;
        len = 0;
        for ( let i = 0; i < bytes; i++ ) len |= src[pos + i] << (8 * i);
        pos += bytes;
      }
      len += 1;
      src.copy(out, op, pos, pos + len);
      pos += len; op += len;
      continue;
    }
    let len, offset;
    if ( kind === 1 ) { len = ((tag >>> 2) & 7) + 4; offset = ((tag >>> 5) << 8) | src[pos++]; }
    else if ( kind === 2 ) { len = (tag >>> 2) + 1; offset = src.readUInt16LE(pos); pos += 2; }
    else { len = (tag >>> 2) + 1; offset = src.readUInt32LE(pos); pos += 4; }
    if ( offset === 0 || offset > op ) throw new Error("LevelDB: a Snappy copy points outside what is written");
    // Byte by byte: a copy may overlap what it writes
    for ( let i = 0; i < len; i++, op++ ) out[op] = out[op - offset];
  }
  if ( op !== length ) throw new Error(`LevelDB: Snappy block gave ${op} bytes, not ${length}`);
  return out;
}

/** One block of a table file, uncompressed, by its handle. */
function readBlock(file, {offset, size}) {
  const raw = file.subarray(offset, offset + size);
  const type = file[offset + size];
  if ( type === 0 ) return raw;
  if ( type === 1 ) return snappyUncompress(raw);
  throw new Error(`LevelDB: block compression ${type} is not known`);
}

/** The key/value entries of a block (prefix-shared keys, restart points at the end). */
function* blockEntries(block) {
  const restarts = block.readUInt32LE(block.length - 4);
  const end = block.length - 4 - restarts * 4;
  let pos = 0;
  let key = Buffer.alloc(0);
  while ( pos < end ) {
    let shared, unshared, vlen;
    [shared, pos] = varint(block, pos);
    [unshared, pos] = varint(block, pos);
    [vlen, pos] = varint(block, pos);
    key = Buffer.concat([key.subarray(0, shared), block.subarray(pos, pos + unshared)]);
    pos += unshared;
    const value = block.subarray(pos, pos + vlen);
    pos += vlen;
    yield [key, value];
  }
}

/** Split an internal key: the user's key, the sequence number and the kind (1 put, 0 delete). */
function internalKey(k) {
  const user = k.subarray(0, k.length - 8);
  const lo = k.readUInt32LE(k.length - 8), hi = k.readUInt32LE(k.length - 4);
  const kind = lo & 0xff;
  const seq = hi * 2 ** 24 + (lo >>> 8);
  return {user, seq, kind};
}

/** Every entry of a table file (.ldb / .sst). */
export function* readTable(file) {
  const MAGIC = Buffer.from([0x57, 0xfb, 0x80, 0x8b, 0x24, 0x75, 0x47, 0xdb]);
  if ( file.length < 48 || !file.subarray(file.length - 8).equals(MAGIC) ) throw new Error("LevelDB: not a table file");
  const footer = file.subarray(file.length - 48);
  let p = 0, mo, ms, io, is;
  [mo, p] = varint(footer, p); [ms, p] = varint(footer, p);
  [io, p] = varint(footer, p); [is, p] = varint(footer, p);
  const index = readBlock(file, {offset: io, size: is});
  for ( const [, handle] of blockEntries(index) ) {
    let q = 0, offset, size;
    [offset, q] = varint(handle, q); [size, q] = varint(handle, q);
    for ( const [k, v] of blockEntries(readBlock(file, {offset, size})) ) yield {...internalKey(k), value: v};
  }
}

/** The records of a LevelDB log-format file (a .log write-ahead log or a MANIFEST), joined across blocks. */
export function* logRecords(file) {
  const BLOCK = 32768;
  let pos = 0;
  let pending = [];
  while ( pos + 7 <= file.length ) {
    const left = BLOCK - (pos % BLOCK);
    if ( left < 7 ) { pos += left; continue; }
    const len = file.readUInt16LE(pos + 4), type = file[pos + 6];
    if ( type === 0 && len === 0 ) { pos += left; continue; }
    const data = file.subarray(pos + 7, pos + 7 + len);
    pos += 7 + len;
    if ( type === 1 ) yield data;
    else if ( type === 2 ) pending = [data];
    else if ( type === 3 ) pending.push(data);
    else if ( type === 4 ) { pending.push(data); yield Buffer.concat(pending); pending = []; }
  }
}

/** Every entry of a write-ahead log (.log): its records hold write batches. */
export function* readLog(file) {
  for ( const rec of logRecords(file) ) yield* batch(rec);
}

/**
 * The live files of a database, read from the MANIFEST that CURRENT names (the LevelDB "version edit" records): the
 * table files added and not deleted since, and the log number (logs older than it are already in tables). Null when
 * the folder has no CURRENT or MANIFEST, so the caller falls back to every file. Table files a MANIFEST no longer
 * lists (left behind by a compaction, or by two branches' copies of one pack) are not read: their entries were
 * replaced or deleted.
 */
export function readManifest(dir) {
  let name;
  try { name = fs.readFileSync(path.join(dir, "CURRENT"), "utf8").trim(); } catch { return null; }
  let file;
  try { file = fs.readFileSync(path.join(dir, name)); } catch { return null; }
  const live = new Set();
  let logNumber = 0, prevLog = 0;
  const lenPrefixed = (b, p) => { let n; [n, p] = varint(b, p); return p + n; };
  for ( const rec of logRecords(file) ) {
    let p = 0;
    while ( p < rec.length ) {
      let tag; [tag, p] = varint(rec, p);
      switch ( tag ) {
        case 1: p = lenPrefixed(rec, p); break;                                   // comparator name
        case 2: [logNumber, p] = varint(rec, p); break;                             // log number
        case 3: case 4: [, p] = varint(rec, p); break;                              // next file number, last sequence
        case 5: [, p] = varint(rec, p); p = lenPrefixed(rec, p); break;              // compaction pointer: level, key
        case 6: { let n; [, p] = varint(rec, p); [n, p] = varint(rec, p); live.delete(n); break; } // deleted file
        case 7: { let n; [, p] = varint(rec, p); [n, p] = varint(rec, p); [, p] = varint(rec, p);  // new file
          p = lenPrefixed(rec, p); p = lenPrefixed(rec, p); live.add(n); break; }
        case 9: [prevLog, p] = varint(rec, p); break;                               // previous log number
        default: throw new Error(`LevelDB: unknown MANIFEST tag ${tag}`);
      }
    }
  }
  return {live, logNumber, prevLog};
}

function* batch(b) {
  if ( b.length < 12 ) return;
  const lo = b.readUInt32LE(0), hi = b.readUInt32LE(4);
  let seq = hi * 2 ** 32 + lo;
  const count = b.readUInt32LE(8);
  let pos = 12;
  for ( let i = 0; i < count && pos < b.length; i++, seq++ ) {
    const kind = b[pos++];
    let klen, vlen;
    [klen, pos] = varint(b, pos);
    const user = b.subarray(pos, pos + klen); pos += klen;
    let value = null;
    if ( kind === 1 ) { [vlen, pos] = varint(b, pos); value = b.subarray(pos, pos + vlen); pos += vlen; }
    yield {user, seq, kind, value};
  }
}

/**
 * Read a LevelDB folder: a Map of key to value (both text), the newest entry for each key, deleted keys left out.
 */
export function readLevelDB(dir) {
  const newest = new Map();
  const take = e => {
    const k = e.user.toString("utf8");
    const was = newest.get(k);
    if ( !was || e.seq > was.seq ) newest.set(k, {seq: e.seq, kind: e.kind, value: e.value});
  };
  const names = fs.readdirSync(dir);
  // With a MANIFEST, only the files it lists as live count (and logs not yet folded into tables)
  const m = readManifest(dir);
  const num = n => Number(n.split(".")[0]);
  const isLive = n => !m || m.live.has(num(n));
  const logLive = n => !m || num(n) >= Math.min(m.logNumber, m.prevLog || m.logNumber);
  for ( const n of names.filter(n => /\.(ldb|sst)$/.test(n) && isLive(n)) ) for ( const e of readTable(fs.readFileSync(path.join(dir, n))) ) take(e);
  for ( const n of names.filter(n => /\.log$/.test(n) && logLive(n)) ) for ( const e of readLog(fs.readFileSync(path.join(dir, n))) ) take(e);
  const out = new Map();
  for ( const [k, e] of [...newest].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)) ) {
    if ( e.kind === 1 ) out.set(k, e.value.toString("utf8"));
  }
  return out;
}
