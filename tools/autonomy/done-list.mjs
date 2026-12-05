#!/usr/bin/env node
/**
 * The signed done list (4 Dec 2026 autonomy plan, step 7). Built only from proof bundles: a bundle whose runner
 * signature verifies with the committed public key (registry/keys/runner-ed25519.pub; runner/bundle.mjs
 * signatureProblems) is listed as done, with its job id, class, verdict, time and the sha256 of the bundle file.
 * Every other bundle (unsigned, signed the earlier HMAC way, signed with another key, changed after signing, or not
 * readable) is listed apart under "Claimed, not proven", with the reason. Nothing is written from memory or a message.
 *
 *   node tools/autonomy/done-list.mjs [--out <file>]     default D:\WoDX\status\DONE.md
 * The status job publishes the same list as status/DONE.md on the autonomy-status branch (tools/autonomy/status.mjs).
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {fileURLToPath} from "node:url";
import {signatureProblems, readKey} from "./runner/bundle.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "../..");
// the runner's proof folder comes from runner/config.json (since the 5 Dec lock-down it is outside D:/WoDX/proofs)
const runnerProofs = (() => { try { return JSON.parse(fs.readFileSync(process.env.WODX_RUNNER_CONFIG ?? path.join(HERE, "runner", "config.json"), "utf8")).proofs ?? null; } catch { return null; } })();
export const PROOF_DIRS = ["D:/WoDX/proofs", path.join(ROOT, "proofs"), ...(runnerProofs ? [runnerProofs] : [])];
export const RUNNER_PUB = path.join(ROOT, "registry", "keys", "runner-ed25519.pub");
const sha256 = buf => crypto.createHash("sha256").update(buf).digest("hex");
const walk = d => fs.existsSync(d) ? fs.readdirSync(d, {withFileTypes: true}).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]) : [];

/** {done: [...], claimed: [...]} from every bundle under `dirs`, checked with the public key `pub`. */
export function doneList(dirs, pub) {
  const done = [], claimed = [], seen = new Set();
  for ( const f of dirs.flatMap(walk) ) {
    if ( !f.endsWith(".json") || f.endsWith(".verdict.json") ) continue;
    const real = path.resolve(f).toLowerCase(); if ( seen.has(real) ) continue; seen.add(real);
    const buf = fs.readFileSync(f), hash = sha256(buf);
    let b; try { b = JSON.parse(buf.toString("utf8")); } catch { claimed.push({id: path.basename(f, ".json"), class: null, result: null, at: null, sha256: hash, why: "not readable as JSON"}); continue; }
    if ( ![1, 2].includes(b?.schema) ) continue;  // not a proof bundle
    const row = {id: b.id ?? path.basename(f, ".json"), class: b.class ?? null, result: b.result ?? null, at: b.ended ?? null, sha256: hash};
    const why = signatureProblems(b, pub);
    if ( why.length ) claimed.push({...row, why: why.join("; ")}); else done.push(row);
  }
  const order = (a, b) => String(b.at).localeCompare(String(a.at)) || String(a.id).localeCompare(String(b.id));
  return {done: done.sort(order), claimed: claimed.sort(order)};
}

const cell = s => String(s ?? "?").replace(/\|/g, "/");
/** The list as markdown. `now` is the time it was built. */
export function renderDone({done, claimed}, now, {pubPresent = true} = {}) {
  const L = [`# WoDX done list`, ``, `Built ${now} by tools/autonomy/done-list.mjs from proof bundles only. A job is listed as done only when its bundle's runner signature verifies with the committed public key (registry/keys/runner-ed25519.pub).`, ``];
  if ( !pubPresent ) L.push(`**The runner's public key is not committed yet, so no signature can be checked and nothing is listed as done.**`, ``);
  L.push(`## Done (signature verified): ${done.length}`, ``);
  if ( done.length ) { L.push(`| job | class | verdict | time | bundle sha256 |`, `|---|---|---|---|---|`); for ( const r of done ) L.push(`| ${cell(r.id)} | ${cell(r.class)} | ${cell(r.result)} | ${cell(r.at)} | ${r.sha256} |`); }
  else L.push(`- none`);
  L.push(``, `## Claimed, not proven: ${claimed.length}`, ``);
  if ( claimed.length ) { L.push(`| job | class | claimed | time | bundle sha256 | why not proven |`, `|---|---|---|---|---|---|`); for ( const r of claimed ) L.push(`| ${cell(r.id)} | ${cell(r.class)} | ${cell(r.result)} | ${cell(r.at)} | ${r.sha256} | ${cell(r.why)} |`); }
  else L.push(`- none`);
  return L.join("\n") + "\n";
}

/** The rendered list from the default folders and the committed key. */
export const buildDone = (now, {dirs = PROOF_DIRS, pubFile = RUNNER_PUB} = {}) => { const pub = readKey(pubFile); return renderDone(doneList(dirs, pub), now, {pubPresent: !!pub}); };

if ( process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) ) {
  const args = process.argv.slice(2), i = args.indexOf("--out"), out = i >= 0 ? args[i + 1] : "D:/WoDX/status/DONE.md";
  const md = buildDone(new Date().toISOString());
  fs.mkdirSync(path.dirname(out), {recursive: true}); fs.writeFileSync(out, md);
  console.log(`done list written to ${out}: ${md.match(/## Done \(signature verified\): (\d+)/)[1]} done, ${md.match(/## Claimed, not proven: (\d+)/)[1]} claimed, not proven`);
}
