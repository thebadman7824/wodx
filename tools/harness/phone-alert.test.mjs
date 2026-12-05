// Tests for tools/pcq/phone-alert.mjs (pc-alert issues -> the watcher's alert folder). Temp folders only; no network.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {alertOf, plan, forward} from "../pcq/phone-alert.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "phone-"));
const NOW = Date.parse("2026-12-05T21:00:00Z");
const issue = (number, hoursAgo, title = `alert ${number}`) => ({number, title, created_at: new Date(NOW - hoursAgo * 3600000).toISOString(),
  body: `${title}\n\n\`\`\`\nline one\n\nline two\n\`\`\`\n\nRaised by x on main.\n\n<!-- pc-alert-key: main/k${number} -->`});

test("alertOf: number first, hidden mark and code fences out, capped at 900", () => {
  const a = alertOf(issue(12, 1, "Waiting on Ben for 61 min: run setup"));
  assert.equal(a.title, "Waiting on Ben for 61 min: run setup");
  assert.equal(a.text, "#12: Waiting on Ben for 61 min: run setup\nline one\nline two\nRaised by x on main.");
  assert.ok(!a.text.includes("pc-alert-key"));
  assert.equal(alertOf({number: 1, title: "t", body: "x".repeat(5000)}).text.length, 900);
});

test("plan: new recent issues dropped once; old ones only marked; closed ones leave the state", () => {
  const p = plan([issue(1, 1), issue(2, 30), issue(3, 2)], [3, 99], NOW);
  assert.deepEqual(p.drop.map(i => i.number), [1]);
  assert.deepEqual(p.seen, [1, 2, 3], "99 is closed: dropped from the state");
  assert.deepEqual(plan([issue(1, 1)], p.seen, NOW).drop, []);
});

test("forward: writes issue-<n>.json (no .part left), keeps state, no folder means nothing, dry run writes nothing", async () => {
  const dir = tmp(), state = path.join(tmp(), "st.json");
  const open = async () => [issue(5, 1), issue(6, 48)];
  assert.match((await forward({dir: path.join(dir, "missing"), stateFile: state, openIssues: open, now: NOW}))[0], /no alert folder/);
  assert.ok(!fs.existsSync(state));
  assert.match((await forward({dir, stateFile: state, openIssues: open, now: NOW, dry: true}))[0], /would drop: #5/);
  assert.deepEqual(fs.readdirSync(dir), []); assert.ok(!fs.existsSync(state));
  const l = await forward({dir, stateFile: state, openIssues: open, now: NOW});
  assert.deepEqual(l, ["dropped: #5 alert 5"]);
  assert.deepEqual(fs.readdirSync(dir), ["issue-5.json"]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, "issue-5.json"), "utf8")), alertOf(issue(5, 1)));
  assert.deepEqual(JSON.parse(fs.readFileSync(state, "utf8")).seen, [5, 6]);
  fs.rmSync(path.join(dir, "issue-5.json"));   // the watcher sent and removed it
  assert.deepEqual(await forward({dir, stateFile: state, openIssues: open, now: NOW + 600000}), [], "never twice");
});

test("forward: a file that cannot be written is tried again next pass", async () => {
  const dir = tmp(), state = path.join(tmp(), "st.json");
  fs.mkdirSync(path.join(dir, "issue-7.json.part"));   // a folder where the .part file must go: the write fails
  const open = async () => [issue(7, 1)];
  assert.match((await forward({dir, stateFile: state, openIssues: open, now: NOW}))[0], /#7 not dropped \(tried again next pass\)/);
  assert.deepEqual(JSON.parse(fs.readFileSync(state, "utf8")).seen, []);
  fs.rmdirSync(path.join(dir, "issue-7.json.part"));
  assert.deepEqual(await forward({dir, stateFile: state, openIssues: open, now: NOW}), ["dropped: #7 alert 7"]);
});
