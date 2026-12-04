/* Daily digest (B8195) and weekly spot audit (B8196): built only from bundles, verdicts, plans and the status file. */
import "./win-paths.mjs";
import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as D from "../autonomy/digest.mjs";
import * as A from "../autonomy/spot-audit.mjs";
import * as T from "../autonomy/tier.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wodx-digest-"));
const put = (id, ended, verdict) => {
  fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({schema: 1, id, class: "repo-change", tier: "AMBER", plan: "p", ended, result: "pass"}));
  if ( verdict ) fs.writeFileSync(path.join(dir, `${id}.verdict.json`), JSON.stringify(verdict));
};
put("a", "2026-11-29T10:00:00Z", {pass: true, problems: []});
put("b", "2026-11-29T11:00:00Z", {pass: false, problems: ["check tests exited 1", "tier RED is not covered by plan \"p\": needs Ben's own words naming each RED rule"]});
put("c", "2026-11-29T12:00:00Z", null);
put("old", "2026-11-20T12:00:00Z", {pass: true, problems: []});
const NOW = "2026-11-29T13:00:00.000Z";

test("bundles carry their verdicts, newest first", () => {
  const l = D.bundles([dir]);
  assert.deepEqual(l.map(b => [b.id, b.verdict?.pass ?? null]), [["c", null], ["b", false], ["a", true], ["old", true]]);
});

test("the digest counts the last day's jobs and lists what waits for Ben", () => {
  const plans = new Map([["p", {id: "p", approval: {messageId: "cmsg_x", words: "Go."}}], ["q", {id: "q", title: "Nightly overlap", approval: null}]]);
  const status = {contentHash: "f".repeat(64), generated: NOW, sources: {nightly: {ok: true, value: {created: "2026-11-25T08:00:00Z", result: "failed", ageHours: 101}}, prs: {ok: false, why: "x"}}};
  const md = D.render({status, list: D.bundles([dir]), plans, now: NOW, hours: 24});
  assert.match(md, /Finished: 3\. Passed the verifier: 1\. Failed it: 1\. Not verified yet: 1\./);
  assert.match(md, /FAILED b .*check tests exited 1/);
  assert.match(md, /Plan q: Nightly overlap/);
  assert.match(md, /b is RED and needs your own words/);
  // 4 Dec plan, step 0: four days without a nightly report is a failure line at the top, not a health line
  assert.match(md, /- FAILED: nightly full gates has not reported within twice its interval: last reported 2026-11-25T08:00:00Z/);
  assert.doesNotMatch(md, /Nightly full gates: last report/);
  assert.match(md, /could not read: prs/);
  assert.ok(!/old/.test(md), "a job older than the window is left out");
});

test("the audit pick is fixed by its seed and changes with it", () => {
  const items = Array.from({length: 30}, (_, i) => ({id: `j${i}`, file: `f${i}`}));
  assert.deepEqual(A.pick(items, 10, "abcd1234"), A.pick(items, 10, "abcd1234"));
  assert.notDeepEqual(A.pick(items, 10, "abcd1234").map(x => x.id), A.pick(items, 10, "ffff0000").map(x => x.id));
  assert.equal(A.pick(items.slice(0, 4), 10, "abcd1234").length, 4);
});

test("one failure in ten is reported; two suspend GREEN", () => {
  const items = Array.from({length: 10}, (_, i) => ({id: `j${i}`, file: `f${i}`}));
  const one = A.audit(items, {n: 10, seedHex: "aa", now: NOW, recheck: it => ({pass: it.id !== "j3", problems: it.id === "j3" ? ["x"] : []})});
  assert.equal(one.report.failures, 1);
  assert.equal(one.report.hitRate, 0.9);
  assert.equal(one.suspend, null);
  const two = A.audit(items, {n: 10, seedHex: "aa", now: NOW, recheck: it => ({pass: !["j3", "j7"].includes(it.id)})});
  assert.equal(two.suspend.greenSuspended, true);
  assert.match(two.suspend.cause, /2 of 10 done items failed/);
});

test("the tier script reads a suspension from either state file", () => {
  const s1 = path.join(dir, "s1.json"), s2 = path.join(dir, "s2.json");
  fs.writeFileSync(s1, "{}"); fs.writeFileSync(s2, JSON.stringify({greenSuspended: true, cause: "audit"}));
  assert.equal(T.loadState([s1, s2]).greenSuspended, true);
  assert.deepEqual(T.loadState([s1, path.join(dir, "none.json")]), {});
});

test("decision C: the digest lists every approval recorded in the window", () => {
  const plans = new Map([["p", {id: "p", approval: {messageId: "cmsg_a", at: "2026-11-29T12:00:00Z", words: "Go.", red: {messageId: "cmsg_b", at: "2026-11-29T12:30:00Z", words: "I allow x."}},
    decisions: {messageId: "cmsg_c", at: "2026-11-20T00:00:00Z", picks: {A: "strict"}}}]]);
  const a = D.approvalsIn(plans, "2026-11-28T13:00:00Z");
  assert.deepEqual(a.map(x => [x.kind, x.messageId]), [["approval", "cmsg_a"], ["RED words", "cmsg_b"]]);
  assert.match(D.render({status: null, list: [], plans, now: NOW, hours: 24}), /plan p \(RED words\), message cmsg_b: "I allow x\."/);
});

test("B8207: the digest lists pull requests queued without being named", () => {
  const log = "2026-11-29T20:40:00Z\t2704\tProof verifier fixes\n2026-11-20T00:00:00Z\t1\told\n";
  assert.deepEqual(D.autoQueued(log, "2026-11-28T21:00:00Z").map(a => a.number), ["2704"]);
  assert.match(D.render({status: null, list: [], plans: new Map(), now: NOW, hours: 24, autoLog: "2026-11-29T12:30:00Z\t2704\tProof verifier fixes\n"}), /#2704 at 2026-11-29T12:30:00Z: Proof verifier fixes/);
});
