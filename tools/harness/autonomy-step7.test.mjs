// Signed done list and the standing-plans desk (4 Dec 2026 autonomy plan, step 7).
import "./win-paths.mjs";
import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import * as D from "../autonomy/done-list.mjs";
import * as SD from "../autonomy/standing-desk.mjs";
import * as S from "../autonomy/status.mjs";
import {signBundle, newKeyPair} from "../autonomy/runner/bundle.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "wodx-step7-"));
const W = (f, v) => { fs.mkdirSync(path.dirname(f), {recursive: true}); const t = typeof v === "string" ? v : JSON.stringify(v, null, 1) + "\n"; fs.writeFileSync(f, t); return crypto.createHash("sha256").update(t).digest("hex"); };
const K = newKeyPair(), OTHER = newKeyPair();
const bundle = (id, ended, extra = {}) => ({schema: 2, id, class: "grading", tier: "GREEN", plan: "p", writtenBy: "runner", result: "pass", ended, ...extra});

test("only a bundle whose runner signature verifies with the public key is done; every other one is claimed, not proven, with its reason", () => {
  const d = tmp();
  const hGood = W(path.join(d, "runner", "2026-12", "good.json"), signBundle(bundle("good", "2026-12-05T10:00:00Z"), K));
  W(path.join(d, "runner", "2026-12", "good.verdict.json"), {pass: true});  // verdict files are not bundles
  const hFail = W(path.join(d, "runner", "2026-12", "failed.json"), signBundle(bundle("failed", "2026-12-05T09:00:00Z", {result: "fail"}), K));
  const changed = signBundle(bundle("changed", "2026-12-05T08:00:00Z"), K); changed.result = "pass"; changed.ended = "2026-12-05T08:30:00Z";
  W(path.join(d, "changed.json"), changed);
  W(path.join(d, "other-key.json"), signBundle(bundle("other-key", "2026-12-05T07:00:00Z"), OTHER));
  W(path.join(d, "hmac.json"), {...bundle("hmac", "2026-12-05T06:00:00Z"), signature: {alg: "HMAC-SHA256", keyId: "x", hmac: "y"}});
  W(path.join(d, "unsigned.json"), {schema: 1, id: "unsigned", class: "repo-change", result: "pass", ended: "2026-12-05T05:00:00Z"});
  W(path.join(d, "broken.json"), "{not json");
  W(path.join(d, "notes.json"), {hello: 1});  // not a proof bundle: left out
  const {done, claimed} = D.doneList([d, path.join(d, "runner")], K.pub);  // a folder inside another is read once
  assert.deepEqual(done, [{id: "good", class: "grading", result: "pass", at: "2026-12-05T10:00:00Z", sha256: hGood},
    {id: "failed", class: "grading", result: "fail", at: "2026-12-05T09:00:00Z", sha256: hFail}], "a signed fail is a proven fail");
  const why = Object.fromEntries(claimed.map(c => [c.id, c.why]));
  assert.deepEqual(Object.keys(why).sort(), ["broken", "changed", "hmac", "other-key", "unsigned"]);
  assert.match(why.changed, /changed after the runner wrote it/);
  assert.match(why["other-key"], /different runner key/);
  assert.match(why.hmac, /HMAC bundles .* no longer accepted/);
  assert.match(why.unsigned, /no runner signature/);
  assert.match(why.broken, /not readable as JSON/);

  const md = D.renderDone({done, claimed}, "2026-12-05T12:00:00Z");
  assert.match(md, /## Done \(signature verified\): 2\n\n\| job \| class \| verdict \| time \| bundle sha256 \|/);
  assert.match(md, new RegExp(`\\| good \\| grading \\| pass \\| 2026-12-05T10:00:00Z \\| ${hGood} \\|`));
  assert.match(md, /## Claimed, not proven: 5/);
  // with no public key nothing is done, and the list says why
  const none = D.doneList([d], null);
  assert.equal(none.done.length, 0); assert.equal(none.claimed.filter(c => /public key .* is not here/.test(c.why)).length, 4, "every Ed25519-signed bundle waits for the key");
  assert.match(D.buildDone("2026-12-05T12:00:00Z", {dirs: [d], pubFile: path.join(d, "no.pub")}), /public key is not committed yet/);
  const pubFile = path.join(d, "k.pub"); fs.writeFileSync(pubFile, K.pub);
  assert.match(D.buildDone("2026-12-05T12:00:00Z", {dirs: [d], pubFile}), /## Done \(signature verified\): 2/);
});

test("the status job publishes the done list beside STATUS.md on the status branch", () => {
  const remote = tmp(), clone = tmp();
  const git = (cwd, ...a) => { const r = require_("node:child_process").execFileSync("git", ["-C", cwd, ...a], {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]}); return r; };
  git(remote, "init", "-q", "--bare");
  git(clone, "init", "-q"); git(clone, "config", "user.email", "t@t"); git(clone, "config", "user.name", "t"); git(clone, "remote", "add", "origin", remote);
  assert.equal(S.publish(clone, "# s\n", {"DONE.md": "# WoDX done list\n"}), "pushed");
  assert.equal(git(clone, "show", "origin/autonomy-status:status/DONE.md"), "# WoDX done list\n");
  assert.equal(git(clone, "show", "origin/autonomy-status:status/STATUS.md"), "# s\n");
  assert.equal(S.publish(clone, "# s\n", {"DONE.md": "# WoDX done list\n"}), "unchanged");
});

test("the standing-plans desk lists drafts not yet in the registry and registry plans whose approval would be refused", () => {
  const d = tmp(), drafts = path.join(d, "drafts"), standing = path.join(d, "standing");
  W(path.join(drafts, "a.json"), {id: "a", standing: true, draft: true, approval: null, title: "Plan A", pc: "Main PC", class: "x", commands: ["node a"], checks: ["c"]});
  W(path.join(drafts, "b.json"), {id: "b", draft: true, title: "Plan B"});
  W(path.join(drafts, "bad.json"), "{nope");
  W(path.join(standing, "b.json"), {id: "b", title: "Plan B", approval: {by: "Ben", messageId: "cmsg_01X", at: "2026-12-04T16:39:59Z", words: "approve"}});
  W(path.join(standing, "c.json"), {id: "c", title: "Plan C", approval: {by: "Ben", messageId: "desk:88cz/picks/standing", at: "2026-12-04T16:39:59Z", words: "Approve all six"}});
  W(path.join(standing, "e.json"), {id: "e", title: "Plan E"});
  const items = SD.deskItems({drafts, standing});
  assert.deepEqual(items.map(i => [i.id, i.where]), [["a", "draft"], ["bad", "draft"], ["c", "registry"], ["e", "registry"]], "b is approved and in the registry: not listed");
  assert.match(items[0].why, /a draft, not in registry/); assert.deepEqual(items[0].commands, ["node a"]);
  assert.match(items[1].why, /not readable as JSON/);
  assert.match(items[2].why, /lacks a messageId of one of Ben's messages \(cmsg_\.\.\.\), not "desk:88cz\/picks\/standing"/);
  assert.match(items[3].why, /no approval record/);
  for ( const it of items ) { assert.deepEqual(it.options, SD.OPTIONS); assert.equal(it.recommended, null, "the generator never picks for Ben"); }
  const md = SD.renderDesk(items);
  assert.match(md, /^Standing plans waiting for Ben: 4/); assert.match(md, /## a: Plan A\n- Why listed: a draft/);
  assert.equal(SD.renderDesk([]), "No standing plans wait for Ben.\n");
  assert.equal(SD.approvalProblem({by: "Ben", messageId: "cmsg_1", at: "2026-12-04T16:39:59Z", words: "go"}), null);
});

import {createRequire} from "node:module";
const require_ = createRequire(import.meta.url);
