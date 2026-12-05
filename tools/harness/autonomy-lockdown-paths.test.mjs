/* Lock-down plan v3.1 (5 Dec 2026), commit B2: every reader takes the job runner's paths from runner/config.json
 * (WODX_RUNNER_CONFIG in these tests), so none of them looks in the old D:/WoDX/status places. Each check runs in a
 * child node, because the readers read the config once, when they are first imported. */
import "./win-paths.mjs";
import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath, pathToFileURL} from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const mod = rel => pathToFileURL(path.join(ROOT, rel)).href;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "wodx-lockdown-"));

/** Runs `code` (an async function body that returns a value) in a child node with WODX_RUNNER_CONFIG set. */
function inChild(cfgFile, code) {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", `const out = await (async () => { ${code} })(); console.log(JSON.stringify(out));`],
    {env: {...process.env, WODX_RUNNER_CONFIG: cfgFile}, encoding: "utf8", timeout: 180000});
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split("\n").at(-1));
}

function runnerHome() {
  const d = tmp(), p = (...x) => path.join(d, ...x);
  const cfg = {pc: "main", keyFile: p("keys", "runner.key"), ledger: p("ledger", "job-ledger.jsonl"), store: p("store"), proofs: p("proofs"), outputs: p("out"),
    inbox: p("inbox"), queue: p("queue"), outbox: p("outbox"), waitingFile: p("waiting.json"), healthDir: p("health")};
  fs.writeFileSync(p("config.json"), JSON.stringify(cfg));
  return {d, p, cfg, file: p("config.json")};
}

test("status.mjs takes the ledger, inbox, queue/taken, waiting file and runner proofs from the runner config", () => {
  const h = runnerHome();
  const got = inChild(h.file, `const S = await import(${JSON.stringify(mod("tools/autonomy/status.mjs"))}); return S.DEFAULTS;`);
  assert.equal(got.ledger, h.cfg.ledger);
  assert.deepEqual(got.runnerQueue, [h.cfg.inbox, path.join(h.cfg.queue, "taken")]);
  assert.equal(got.runnerWaiting, h.cfg.waitingFile);
  assert.ok(got.proofDirs.includes(h.cfg.proofs), "the runner proof folder is read");
  for ( const v of [got.ledger, ...got.runnerQueue, got.runnerWaiting] ) assert.doesNotMatch(v, /WoDX[\\/]status/, "no old status path");
});

test("the status file counts unfinished jobs in both the inbox and queue/taken", () => {
  const h = runnerHome();
  for ( const [dir, f] of [["inbox", "a.json"], ["inbox", "b.json"], [path.join("queue", "taken"), "c.json"], [path.join("queue", "done"), "d.json"]] ) {
    fs.mkdirSync(h.p(dir), {recursive: true}); fs.writeFileSync(h.p(dir, f), "{}");
  }
  const r = inChild(h.file, `const S = await import(${JSON.stringify(mod("tools/autonomy/status.mjs"))});
    const src = S.collect({paths: {...S.DEFAULTS, manifest: "x", intake: "x", overlap: "x", proofDirs: [], readLog: null, spotDir: null, healthDir: null}, offline: true});
    return src.runner.value;`);
  assert.equal(r.queued, 3, "a.json and b.json in the inbox, c.json in taken; done/ is not counted");
});

test("the spot audit reads the ledger named in the runner config", () => {
  const h = runnerHome();
  const ledger = inChild(h.file, `return (await import(${JSON.stringify(mod("tools/autonomy/spot-audit.mjs"))})).LEDGER;`);
  assert.equal(ledger, h.cfg.ledger);
});

test("the done list and the grader-proof check read the runner proof folder", () => {
  const h = runnerHome();
  const got = inChild(h.file, `const D = await import(${JSON.stringify(mod("tools/autonomy/done-list.mjs"))}), V = await import(${JSON.stringify(mod("tools/autonomy/proof.mjs"))});
    return {done: D.PROOF_DIRS, proof: V.runnerProofsDir()};`);
  assert.ok(got.done.includes(h.cfg.proofs));
  assert.equal(got.proof, h.cfg.proofs);
});

test("the health reading's queue counts the inbox and queue/taken", async () => {
  const H = await import("../autonomy/health.mjs");
  const h = runnerHome();
  fs.mkdirSync(h.p("inbox"), {recursive: true}); fs.writeFileSync(h.p("inbox", "a.json"), "{}");
  fs.mkdirSync(h.p("queue", "taken"), {recursive: true}); fs.writeFileSync(h.p("queue", "taken", "b.json"), "{}"); fs.writeFileSync(h.p("queue", "taken", "note.txt"), "x");
  const r = H.collect("main", {queueDirs: [h.cfg.inbox, path.join(h.cfg.queue, "taken"), h.p("missing")], heartbeatPs1: h.p("none.ps1")});
  assert.equal(r.queue, 2);
});
