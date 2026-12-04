/* 4 Dec 2026 autonomy plan, steps 2 and 4: read receipts (read.mjs), schema 2 bundles in the verifier, the read log in
 * the status file, and the spot audit that re-does the work with canaries. Made-up files only, in a scratch folder. */
import "./win-paths.mjs";
import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import * as R from "../autonomy/read.mjs";
import * as V from "../autonomy/proof.mjs";
import * as S from "../autonomy/status.mjs";
import * as A from "../autonomy/spot-audit.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wodx-receipts-"));
const P = (...f) => path.join(dir, ...f);
const sha = t => crypto.createHash("sha256").update(t).digest("hex");
const NL = String.fromCharCode(10);

// fixtures: a decisions file, a desk page, a two-book text folder with its manifest
fs.writeFileSync(P("DECISIONS.md"), ["# Decisions", "", "## B10. First", "Text of ten.", "", "## B11. Second", "Text of eleven.", "## B12. Third", ""].join(NL));
fs.mkdirSync(P("desks"), {recursive: true}); fs.writeFileSync(P("desks", "desk.html"), "<p>desk</p>");
fs.writeFileSync(P("outside.txt"), "not canonical");
fs.mkdirSync(P("text", "main"), {recursive: true});
const bookA = ["=== p1", "page one of A", "=== p2", "page two of A", "=== p3", "page three of A", ""].join(NL);
fs.writeFileSync(P("text", "main", "a.txt"), bookA);
fs.writeFileSync(P("text", "main", "b.txt"), "anything");
const rows = [{id: "a", path: "main/a.txt", sha256: sha(bookA), interleave: "ok (pages 3)", suspect: ""},
  {id: "b", path: "main/b.txt", sha256: "0".repeat(64), interleave: "ok", suspect: ""},
  {id: "c", path: "main/a.txt", sha256: sha(bookA), interleave: "interleaved", suspect: ""}];
const rule = {grades: ["ok", "re-OCR passed"], noSuspects: true, flaggedPagesFail: true, reocrNeedsGraderProof: true};
const opts = (o = {}) => ({log: P("read-log.jsonl"), key: P("keys", "read.key"), text: P("text"), decisions: P("DECISIONS.md"),
  pageRoots: [P("desks")], manifestRows: rows, rule, graderProofs: new Set(), job: "job-1", ...o});

test("read.mjs serves a decision, a desk page and a clean book page, each with a receipt", () => {
  const d = R.read("decision", ["B11"], opts({now: "2026-12-04T17:00:01.000Z"}));
  assert.equal(d.text, "## B11. Second" + NL + "Text of eleven." + NL);
  assert.deepEqual(d.item, {kind: "decision", id: "B11"});
  assert.equal(d.receipt.sha256, sha(d.text));
  assert.equal(d.receipt.prev, R.ZERO);
  const pg = R.read("page", [P("desks", "desk.html")], opts({now: "2026-12-04T17:00:02.000Z"}));
  assert.equal(pg.text, "<p>desk</p>");
  const bk = R.read("book", ["a", "2"], opts({now: "2026-12-04T17:00:03.000Z"}));
  assert.equal(bk.text.trim(), "page two of A");
  assert.deepEqual(bk.item, {kind: "book", id: "a", page: 2});
  const lines = R.logLines(P("read-log.jsonl"));
  assert.equal(lines.length, 3);
  assert.equal(JSON.parse(lines[1]).prev, sha(lines[0]));
  const c = R.verifyChain(lines, R.loadKey(P("keys", "read.key"), {create: false}));
  assert.equal(c.ok, true, c.problems.join());
  assert.equal(c.head, sha(lines[2]));
  assert.match(fs.readFileSync(P("keys", "read.key"), "utf8"), /^[0-9a-f]{64}\n$/);
});

test("read.mjs refuses anything outside the canonical places, unclean pages and changed books", () => {
  const n = R.logLines(P("read-log.jsonl")).length;
  assert.throws(() => R.read("decision", ["B99"], opts()), /B99 is not in docs\/DECISIONS\.md/);
  assert.throws(() => R.read("decision", ["x"], opts()), /not a B number/);
  assert.throws(() => R.read("page", [P("outside.txt")], opts()), /not under a canonical page folder/);
  assert.throws(() => R.read("book", ["a", "3"], opts()), /page 3 is flagged/);
  assert.throws(() => R.read("book", ["b", "1"], opts()), /differs from the manifest/);
  assert.throws(() => R.read("book", ["c", "1"], opts()), /is not clean/);
  assert.throws(() => R.read("book", ["zz", "1"], opts()), /not in the manifest/);
  assert.throws(() => R.read("book", ["a", "9"], opts()), /has no page 9/);
  assert.throws(() => R.read("book", ["a", "1"], opts({rule: null})), /decision A/);
  assert.equal(R.logLines(P("read-log.jsonl")).length, n, "a refusal writes no receipt");
});

test("an edited, removed or unsigned line breaks the chain", () => {
  const key = R.loadKey(P("keys", "read.key")), lines = R.logLines(P("read-log.jsonl"));
  const edited = [...lines]; const r = JSON.parse(edited[1]); r.sha256 = "f".repeat(64); edited[1] = JSON.stringify(r);
  assert.match(R.verifyChain(edited, key).problems.join(), /line 2: signature does not verify/);
  assert.match(R.verifyChain([lines[0], lines[2]], key).problems.join(), /line 2: prev does not match/);
  assert.match(R.verifyChain(lines, "another key").problems.join(), /signature does not verify/);
  assert.match(R.verifyChain(lines, null).problems.join(), /no key/);
  assert.deepEqual(R.verifyChain([], key), {ok: true, count: 0, head: R.ZERO, problems: [], entries: []});
});

test("required reading entries name decisions, book pages and desk pages", () => {
  assert.deepEqual(R.requiredItem("B10"), {kind: "decision", id: "B10"});
  assert.deepEqual(R.requiredItem("8191"), {kind: "decision", id: "B8191"});
  assert.deepEqual(R.requiredItem("book:a:2"), {kind: "book", id: "a", page: 2});
  assert.equal(R.requiredItem(`page:${P("desks", "desk.html")}`).kind, "page");
  assert.deepEqual(R.requiredItem({kind: "decision", id: "10"}), {kind: "decision", id: "B10"});
  assert.equal(R.requiredItem("something").kind, "unknown");
});

// ---- schema 2 in the verifier
const vdir = fs.mkdtempSync(P("v-"));
const W = (f, t) => { fs.mkdirSync(path.dirname(path.join(vdir, f)), {recursive: true}); fs.writeFileSync(path.join(vdir, f), t); return V.hashFile(path.join(vdir, f)); };
const outSha = W("out.txt", "output"), logSha = W("logs/t.log", "# pass 1" + NL);
const rules = {labels: ["verified"], clean: {rule}, classes: {"repo-change": {checks: [{name: "tests", rerun: false}]}}};
const approval = {by: "Ben", messageId: "cmsg_x", at: "2026-12-04T15:58:00Z", words: "Begin plan"};
const planNow = {id: "p", approval, scope: {paths: ["tools/**"]}, requiredReading: ["B10", "book:a:2"]};
const planThen = {...planNow, requiredReading: ["B10"]};
const PSHA = "1".repeat(64), RSHA = "2".repeat(64);
const logFile = P("read-log.jsonl");
const receipts = () => R.verifyChain(R.logLines(logFile), R.loadKey(P("keys", "read.key")));
const v2 = (o = {}) => ({schema: 2, id: "job-1", class: "repo-change", tier: "AMBER", plan: "p", pc: "main",
  started: "2026-12-04T17:00:00Z", ended: "2026-12-04T17:10:00Z", result: "pass", inputs: [],
  outputs: [{path: "out.txt", sha256: outSha}], checks: [{name: "tests", command: "x", exit: 0, log: "logs/t.log", logSha256: logSha}],
  pagesOpened: [{book: "a", page: 2, bookSha256: sha(bookA)}], decisionsRead: [{id: "B11", sha256: sha("## B11. Second" + NL + "Text of eleven." + NL)}],
  claims: [], report: "", rulesSha256: RSHA, planSha256: PSHA, ...o});
const seen = [];
const ctx = (o = {}) => ({rules, plans: new Map([["p", planNow]]), manifestRows: rows, graderProofs: new Set(), root: vdir, rerun: () => 0,
  readLog: receipts(), planAt: (id, s) => id === "p" && s === PSHA ? planThen : null,
  retier: (b, plan) => { seen.push([b.rulesSha256, plan?.requiredReading?.length]); return b.rulesSha256 === RSHA ? {tier: "AMBER", covered: true} : {error: "rules version not found"}; }, ...o});

test("schema 2: a bundle whose reading has receipts inside its times passes", () => {
  R.read("decision", ["B10"], opts({now: "2026-12-04T17:00:04.000Z"}));
  seen.length = 0;
  assert.deepEqual(V.verify(v2(), ctx()), []);
  // the plan judged is the one with the recorded hash, and the tier comes from the recorded rules
  assert.deepEqual(seen, [[RSHA, 1]]);
});

test("schema 2: reading with no receipt, out of the job's times or by another job fails", () => {
  assert.ok(V.verify(v2({pagesOpened: [{book: "a", page: 1, bookSha256: sha(bookA)}]}), ctx()).includes("no receipt for book a page 1 from this job"));
  assert.ok(V.verify(v2({decisionsRead: [{id: "B12"}]}), ctx()).includes("no receipt for decision B12 from this job"));
  assert.ok(V.verify(v2({decisionsRead: [{id: "B11", sha256: "9".repeat(64)}]}), ctx()).includes("no receipt for decision B11 from this job"));
  assert.ok(V.verify(v2({id: "job-2"}), ctx()).some(p => /no receipt for book a page 2/.test(p)));
  assert.ok(V.verify(v2({started: "2026-12-04T17:05:00Z"}), ctx()).some(p => /no receipt/.test(p)));
});

test("schema 2: every required reading item needs a receipt", () => {
  const then = {...planNow, requiredReading: ["B10", "B12", "book:a:2", "nonsense"]};
  const p = V.verify(v2(), ctx({planAt: () => then}));
  assert.ok(p.includes("required reading decision B12 has no receipt from this job"), p.join());
  assert.ok(p.some(x => /requiredReading item "nonsense"/.test(x)));
  assert.ok(!p.some(x => /B10|book a page 2/.test(x)));
});

test("schema 2: a broken chain, a missing log, unknown rules or plan versions, and missing fields fail", () => {
  assert.ok(V.verify(v2(), ctx({readLog: {ok: false, problems: ["line 2: signature does not verify"], entries: receipts().entries}})).some(p => /chain is broken: line 2/.test(p)));
  assert.ok(V.verify(v2(), ctx({readLog: null})).includes("the read log is not readable here"));
  assert.ok(V.verify(v2({rulesSha256: "3".repeat(64)}), ctx()).some(p => /tier could not be worked out again: rules version not found/.test(p)));
  assert.ok(V.verify(v2({planSha256: "4".repeat(64)}), ctx()).some(p => /plan "p" with sha256 444444444444 is not in the plan file's history/.test(p)));
  const p = V.verify(v2({decisionsRead: undefined, rulesSha256: "x", planSha256: undefined}), ctx());
  assert.ok(p.includes("decisionsRead must be a list (schema 2)") && p.includes("rulesSha256 must be a sha256 (schema 2)") && p.includes("planSha256 must be a sha256 (schema 2)"), p.join());
  assert.ok(V.verify(v2({schema: 3}), ctx()).includes("schema must be 1 or 2"));
});

test("schema 1 bundles keep the old rules: no receipts needed", () => {
  const b = v2({schema: 1}); delete b.decisionsRead; delete b.rulesSha256; delete b.planSha256;
  b.pagesOpened = [];
  assert.deepEqual(V.verify(b, ctx({readLog: null, retier: () => ({tier: "AMBER", covered: true})})), []);
});

test("versionsOf finds every version of a repo file on main by sha256; a shallow clone fails closed with its reason", async () => {
  // its own small repo with history, so the test never depends on how deep the checkout is (CI clones shallow)
  const {execFileSync} = await import("node:child_process");
  const repo = fs.mkdtempSync(P("git-")), g = (cwd, ...a) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a], {stdio: ["ignore", "pipe", "ignore"]}).toString().trim();
  g(repo, "init", "-q", "-b", "main");
  const texts = ['{"v":1}', '{"v":2}', '{"v":3}'];
  fs.mkdirSync(path.join(repo, "registry"));
  for ( const t of texts ) { fs.writeFileSync(path.join(repo, "registry", "autonomy.yaml"), t); g(repo, "add", "."); g(repo, "commit", "-q", "-m", t); }
  g(repo, "update-ref", "refs/remotes/origin/main", "HEAD");
  // a version only on a side branch or in the working copy never counts
  g(repo, "checkout", "-q", "-b", "side"); fs.writeFileSync(path.join(repo, "registry", "autonomy.yaml"), '{"v":"side"}'); g(repo, "commit", "-qam", "side");
  fs.writeFileSync(path.join(repo, "registry", "autonomy.yaml"), '{"v":"working"}');
  assert.equal(V.historyProblem(repo), null);
  const vs = V.versionsOf("registry/autonomy.yaml", repo);
  assert.deepEqual([...vs.keys()].sort(), texts.map(sha).sort());
  for ( const [h, buf] of vs ) assert.equal(V.sha256(buf), h);
  const shallow = P("shallow"); execFileSync("git", ["clone", "-q", "--depth", "1", "-b", "main", `file://${repo.replace(/\\/g, "/")}`, shallow], {stdio: "ignore"});
  assert.match(V.historyProblem(shallow), /checkout is shallow/);
  assert.equal(V.versionsOf("registry/autonomy.yaml", shallow).size, 0);
  assert.match(V.historyProblem(P("desks")), /not a git checkout|shallow|origin\/main/);
  // the verifier names the reason when the plan's version cannot be found
  const r = V.verify({schema: 2, id: "s", class: "repo-change", tier: "AMBER", plan: "p", pc: "main", started: "2026-12-04T17:00:00Z", ended: "2026-12-04T17:10:00Z",
    result: "pass", inputs: [], outputs: [{path: "x", sha256: "0".repeat(64)}], checks: [], pagesOpened: [], decisionsRead: [], claims: [], report: "",
    rulesSha256: "2".repeat(64), planSha256: "1".repeat(64)}, {rules: {labels: [], classes: {}}, plans: new Map([["p", {id: "p"}]]), root: repo,
    readLog: {ok: true, problems: [], entries: []}, planAt: () => null, historyProblem: () => V.historyProblem(shallow), retier: () => ({error: "x"})});
  assert.match(r.join(NL), /not in the plan file's history: this checkout is shallow/);
  assert.equal(V.planPath("autonomy-framework"), "registry/plans/autonomy-framework.json");
});

// ---- status
test("the status file shows the read log's chain head, and a broken chain is a failure line", () => {
  const lines = R.logLines(logFile), key = R.loadKey(P("keys", "read.key"));
  const ok = S.summariseReadLog(lines, key);
  assert.equal(ok.intact, true); assert.equal(ok.receipts, lines.length); assert.equal(ok.head, sha(lines.at(-1)));
  const src = S.collect({paths: {manifest: "x", intake: "x", overlap: "x", proofDirs: [], repo: "x/y", readLog: logFile, readKey: P("keys", "read.key"), spotDir: P("none")}, offline: true});
  assert.equal(src.readLog.value.intact, true);
  const md = S.render(S.build(src, "2026-12-04T17:30:00.000Z"));
  assert.match(md, new RegExp(`- ${lines.length} receipts; chain head ${ok.head.slice(0, 16)}; intact`));
  const bad = S.summariseReadLog(lines.slice(1), key);
  assert.equal(bad.intact, false);
  const doc = {overdue: [], sources: {readLog: {ok: true, value: bad}, spotAudit: {ok: true, value: {canaries: {run: 4, failedAsExpected: 3, passed: ["edited output"]}}}}};
  const f = S.failureLines(doc).join(NL);
  assert.match(f, /FAILED: the read log's chain is broken/);
  assert.match(f, /FAILED: spot-audit canaries passed that must fail: edited output/);
});

test("the status file reads the newest spot audit with its canaries", () => {
  const d = P("spot"); fs.mkdirSync(d, {recursive: true});
  fs.writeFileSync(path.join(d, "spot-audit-2026-11-30.json"), JSON.stringify({at: "2026-11-30T03:03:21Z", pool: 16, picked: 10, failures: 5, hitRate: 0.5}));
  fs.writeFileSync(path.join(d, "spot-audit-2026-12-07.json"), JSON.stringify({at: "2026-12-07T03:00:00Z", pool: 20, picked: 10, failures: 0, hitRate: 1, ledgerUnverified: null,
    canaries: [{name: "a", failedAsExpected: true}, {name: "b", failedAsExpected: false}]}));
  fs.writeFileSync(path.join(d, "spot-replay-2026-11-30-on-2026-12-04.json"), JSON.stringify({at: "2099-01-01T00:00:00Z"}));
  const a = S.newestSpotAudit(d);
  assert.equal(a.at, "2026-12-07T03:00:00Z");
  assert.deepEqual(a.canaries, {run: 2, failedAsExpected: 1, passed: ["b"]});
  assert.equal(S.newestSpotAudit(P("nothing-here")), null);
});

// ---- spot audit
test("a ledger job with no verdict is in the pool and fails when picked; no ledger file means none", () => {
  const lf = P("ledger.jsonl");
  fs.writeFileSync(lf, [{id: "x", state: "queued"}, {id: "x", state: "verified", verdict: {pass: true}}, {id: "y", state: "running"}, {id: "z", state: "refused"}].map(e => JSON.stringify(e)).join(NL) + NL);
  assert.deepEqual(A.ledgerUnverified(lf).map(e => e.id), ["y"]);
  assert.equal(A.ledgerUnverified(P("no-ledger.jsonl")), null);
  const r = A.audit([{id: "a", file: "fa"}], {n: 10, seedHex: "ab", now: "2026-12-07T03:00:00.000Z", recheck: () => ({pass: true}), ledger: A.ledgerUnverified(lf)});
  assert.equal(r.report.pool, 2); assert.equal(r.report.ledgerUnverified, 1);
  assert.deepEqual(r.report.results.find(x => x.id === "y").problems, ["in the job ledger with no verdict"]);
  assert.equal(A.audit([], {n: 10, seedHex: "ab", now: "x", recheck: () => ({pass: true})}).report.ledgerUnverified, null);
});

test("any canary that passes suspends GREEN; canaries are counted apart from real items", () => {
  const items = [{id: "a", file: "fa"}];
  const good = A.audit(items, {n: 10, seedHex: "ab", now: "2026-12-07T03:00:00.000Z", recheck: () => ({pass: true}), canaries: [{name: "c1", failedAsExpected: true}]});
  assert.equal(good.suspend, null); assert.equal(good.report.picked, 1); assert.equal(good.report.failures, 0);
  const bad = A.audit(items, {n: 10, seedHex: "ab", now: "2026-12-07T03:00:00.000Z", recheck: () => ({pass: true}), canaries: [{name: "c1", failedAsExpected: false}]});
  assert.equal(bad.suspend.greenSuspended, true); assert.match(bad.suspend.cause, /canaries passed that must fail \(c1\)/);
  assert.equal(bad.report.failures, 0);
});

test("the built-in canaries all fail for their own reason, and the control passes", async () => {
  const {control, canaries} = await A.runCanaries({now: "2026-12-07T03:00:00.000Z"});
  assert.equal(control.pass, true, control.problems.join());
  assert.deepEqual(canaries.map(c => [c.name, c.failedAsExpected]), [["forged receipt", true], ["edited output", true], ["understated tier", true], ["empty outputs", true]]);
});

test("every class check with a command runs again; one without is listed, one marked rerun is left to the verifier", () => {
  const cls = {checks: [{name: "a", command: "x a"}, {name: "b"}, {name: "c", command: "x c", rerun: true}, "d", {name: "e", command: "x e"}]};
  const ran = [];
  const r = A.rerunAll({}, cls, (cmd) => { ran.push(cmd); return cmd === "x e" ? 4 : 0; });
  assert.deepEqual(ran, ["x a", "x e"]);
  assert.deepEqual(r.problems, ["check e failed when the audit ran it again (exit 4)"]);
  assert.ok(r.notes.includes("check b has no command in the class: not re-runnable") && r.notes.includes("check d has no command in the class: not re-runnable"));
});

test("a command runs with no shell, {tmp} filled in and origin/main read as the job's base", () => {
  const calls = [];
  const code = A.runCommand("node tools/release/merge-rules.mjs --base origin/main --out {tmp}", {cwd: "w", base: "abc123", exec: (exe, args, o) => { calls.push([exe, args, o.cwd, o.timeout]); }});
  assert.equal(code, 0);
  assert.equal(calls[0][0], "node"); assert.deepEqual(calls[0][1].slice(0, 3), ["tools/release/merge-rules.mjs", "--base", "abc123"]);
  assert.match(calls[0][1][4], /wodx-spot-/); assert.equal(calls[0][2], "w"); assert.equal(calls[0][3], 280000);
  assert.equal(A.runCommand("x", {cwd: "w", exec: () => { const e = new Error("no"); e.status = 3; throw e; }}), 3);
});

test("two receipted pages are opened again and must read the same", () => {
  const b = {id: "job-1", started: "2026-12-04T17:00:00Z", ended: "2026-12-04T17:10:00Z"};
  const entries = receipts().entries;
  const same = A.reopenPages(b, entries, "ab", (id, page) => R.bookPageText(id, page, {textRoot: P("text"), manifestRows: rows, rule, graderProofs: new Set()}));
  assert.deepEqual(same.problems, []); assert.match(same.notes.join(), /book a page 2 opened again: same text/);
  assert.match(A.reopenPages(b, entries, "ab", () => "different").problems.join(), /book a page 2 reads differently now/);
  assert.match(A.reopenPages(b, entries, "ab", () => { throw new Error("gone"); }).problems.join(), /could not be opened again: gone/);
  assert.match(A.reopenPages({...b, id: "other"}, entries, "ab", () => "").notes.join(), /no receipted book pages/);
});

// ---- review fixes (4 Dec): each was found by the independent review of steps 2 and 4
test("review fixes: a null log line, a book with no page, relative page ids, a bad spot file, a failed control, schema 2 in the digest", async () => {
  const key = R.loadKey(P("keys", "read.key")), lines = R.logLines(P("read-log.jsonl"));
  assert.match(R.verifyChain([lines[0], "null"], key).problems.join(), /line 2 is not a receipt/);
  assert.equal(R.requiredItem({kind: "book", id: "a"}).kind, "unknown");
  assert.equal(R.pageId("docs/x.md"), R.pageId(path.join(path.resolve(import.meta.dirname, "../.."), "docs", "x.md")));
  const d = P("spot2"); fs.mkdirSync(d, {recursive: true});
  fs.writeFileSync(path.join(d, "spot-audit-2026-12-07.json"), JSON.stringify({at: "2026-12-07T03:00:00Z", picked: 1, failures: 0,
    canaries: [{name: "a", failedAsExpected: true}], control: {pass: false, problems: ["control broke"]}}));
  fs.writeFileSync(path.join(d, "spot-audit-2026-12-14.json"), "{not json");
  const a = S.newestSpotAudit(d);
  assert.equal(a.at, "2026-12-07T03:00:00Z", "a bad file never hides the others");
  assert.deepEqual(a.control, {pass: false, problems: ["control broke"]});
  assert.match(S.failureLines({overdue: [], sources: {spotAudit: {ok: true, value: a}}}).join(NL), /FAILED: the spot audit's control bundle did not pass/);
  const D = await import("../autonomy/digest.mjs");
  const pd = P("proofs2"); fs.mkdirSync(pd, {recursive: true});
  fs.writeFileSync(path.join(pd, "j2.json"), JSON.stringify({schema: 2, id: "j2", ended: "2026-12-04T17:00:00Z"}));
  assert.deepEqual(D.bundles([pd]).map(b => b.id), ["j2"]);
});
