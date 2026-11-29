#!/usr/bin/env node
/**
 * Measured trust (Ben, 29 November 2026; B8196): each week the PC re-checks 10 random done items against the source and
 * reports the hit rate. More than one failure drops every GREEN job to AMBER until the cause is fixed.
 *
 * A done item is a proof bundle whose verdict passed. The audit picks up to 10 of them with a seed drawn when it runs
 * (crypto random), so no job can know ahead whether it will be picked; the seed and the pick are written into the
 * audit's own report, so the pick can be replayed. Each picked bundle is verified again from scratch with the current
 * files, plans, rules and manifest (tools/autonomy/proof.mjs). A bundle that no longer passes is a failure.
 *
 * More than `maxFailures` (1) failures writes the suspension to D:\WoDX\status\autonomy-state.json:
 *   {greenSuspended: true, since, cause, audit}
 * which tools/autonomy/tier.mjs reads. The audit never lifts a suspension: Ben's decision F says who may.
 *
 *   node tools/autonomy/spot-audit.mjs [--out D:\WoDX\status] [--n 10] [--seed <hex>]     --seed replays a pick
 * Exit 0 when the audit ran (whatever it found), 2 on a usage fault.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {fileURLToPath} from "node:url";
import {bundles} from "./digest.mjs";
import {defaultCtx, verifyFile} from "./proof.mjs";
import {DEFAULTS} from "./status.mjs";

export const MAX_FAILURES = 1;
export const STATE_PC = path.join(DEFAULTS.out, "autonomy-state.json");

/** A deterministic shuffle from a hex seed: the same seed and the same list give the same pick. */
export function pick(items, n, seedHex) {
  const ranked = items.map(it => ({it, k: crypto.createHash("sha256").update(`${seedHex}:${it.id}:${it.file}`).digest("hex")}));
  return ranked.sort((a, b) => a.k.localeCompare(b.k)).slice(0, n).map(x => x.it);
}

/** The audit over done items. `recheck(item)` -> {pass, problems}. Returns the report and the suspension, if any. */
export function audit(done, {n = 10, seedHex, recheck, now, maxFailures = MAX_FAILURES}) {
  const chosen = pick(done, n, seedHex);
  const results = chosen.map(it => { const v = recheck(it); return {id: it.id, file: it.file, pass: v.pass, problems: v.problems ?? []}; });
  const failures = results.filter(r => !r.pass).length;
  const report = {at: now, seed: seedHex, pool: done.length, picked: results.length, failures,
    hitRate: results.length ? Math.round((results.length - failures) / results.length * 1000) / 1000 : null, results};
  const suspend = failures > maxFailures ? {greenSuspended: true, since: now, cause: `${failures} of ${results.length} done items failed the spot audit of ${now.slice(0, 10)}`, audit: report.at} : null;
  return {report, suspend};
}

async function main() {
  const args = process.argv.slice(2), opt = k => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : null; };
  const out = opt("out") ?? DEFAULTS.out, now = new Date().toISOString();
  const seedHex = opt("seed") ?? crypto.randomBytes(16).toString("hex");
  if ( !/^[0-9a-f]{8,64}$/.test(seedHex) ) { console.error("--seed takes 8 to 64 hex digits"); process.exit(2); }
  const done = bundles(DEFAULTS.proofDirs).filter(b => b.verdict?.pass === true);
  const ctx = await defaultCtx();
  // Re-verify into a scratch copy so the bundle's own verdict file is left as the job wrote it
  const tmp = fs.mkdtempSync(path.join(out, "audit-"));
  const recheck = it => { const copy = path.join(tmp, `${it.id}.json`); fs.copyFileSync(it.file, copy); return verifyFile(copy, ctx); };
  fs.mkdirSync(out, {recursive: true});
  const {report, suspend} = audit(done, {n: Number(opt("n") ?? 10), seedHex, recheck, now});
  fs.rmSync(tmp, {recursive: true, force: true});
  const file = path.join(out, `spot-audit-${now.slice(0, 10)}.json`);
  fs.writeFileSync(file, JSON.stringify(report, null, 1) + "\n");
  console.log(`Spot audit: ${report.picked} of ${report.pool} done items re-checked, ${report.failures} failed, hit rate ${report.hitRate ?? "n/a"}. Seed ${seedHex}. Report ${file}`);
  if ( suspend ) {
    fs.writeFileSync(STATE_PC, JSON.stringify(suspend, null, 1) + "\n");
    console.log(`GREEN suspended: ${suspend.cause}. Written to ${STATE_PC}; only Ben's decision lifts it.`);
  }
}

if ( process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) ) main();
