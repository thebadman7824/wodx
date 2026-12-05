#!/usr/bin/env node
/**
 * Removes one marker file for the job runner (4 Dec 2026 autonomy plan, step 1). Only in the fixed folders below, only
 * a name of the fixed form below (a .lock, .stale or .marker file: never a hold such as runner-hold, runner-off or
 * nightly-off, which only Ben's words may lift), only a regular file of 64 KB or less. The runner has put the file in
 * its store first (the snapshot), so a failed job puts it back. Writes {removed, sha256, bytes} to
 * $WODX_RUNNER_OUT/removed.json.
 *
 *   node remove-marker.mjs <folder> <name>          exit 0 removed, 1 refused or missing
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const FOLDERS = ["D:/WoDX/pcq", "D:/WoDX/status"];
export const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.(lock|stale|marker)$/;
export const MAX_BYTES = 64 * 1024;

const [dir, name] = process.argv.slice(2);
const fail = m => { console.error(m); process.exit(1); };
if ( !FOLDERS.includes(dir) ) fail(`folder ${dir} is not one of ${FOLDERS.join(", ")}`);
if ( !NAME.test(name ?? "") ) fail(`name ${name} is not a .lock, .stale or .marker file name`);
const file = path.join(dir, name);
let st; try { st = fs.lstatSync(file); } catch { fail(`${file} does not exist`); }
if ( !st.isFile() ) fail(`${file} is not a regular file`);
if ( st.size > MAX_BYTES ) fail(`${file} is ${st.size} bytes, over ${MAX_BYTES}`);
const sha = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
fs.rmSync(file);
const out = {removed: file, sha256: sha, bytes: st.size, at: new Date().toISOString()};
if ( process.env.WODX_RUNNER_OUT ) fs.writeFileSync(path.join(process.env.WODX_RUNNER_OUT, "removed.json"), JSON.stringify(out, null, 1) + "\n");
console.log(JSON.stringify(out));
