/* Merge without naming (B8207): only an owner claude/ pull request, not held, with every result success, may go. */
import "./win-paths.mjs";
import {test} from "node:test";
import assert from "node:assert/strict";
import * as A from "../autonomy/auto-merge.mjs";

const ok = {checks: "success", "wodx/merge-rules": "success", "wodx/books": "success"};
const pr = (o = {}) => ({number: 9, title: "A fix", author: "thebadman7824", headRefName: "claude/x", labels: [], ...o});

test("a clean pull request with every result success may go", () => assert.deepEqual(A.eligibility(pr(), ok), []));

test("held, HOLD, handoff, outside, labelled or already queued pull requests stay off", () => {
  assert.match(A.eligibility(pr(), ok, [9]).join(), /held by Ben/);
  assert.match(A.eligibility(pr({title: "HOLD: x"}), ok).join(), /HOLD or handoff/);
  assert.match(A.eligibility(pr({headRefName: "handoff/x"}), ok).join(), /not a claude\/ branch/);
  assert.match(A.eligibility(pr({author: "someone"}), ok).join(), /not opened by the owner/);
  assert.match(A.eligibility(pr({labels: ["hold"]}), ok).join(), /labelled hold/);
  assert.match(A.eligibility(pr({labels: ["merge-train"]}), ok).join(), /already on the merge train/);
});

test("any result other than success keeps it off", () => {
  for ( const k of A.NEED ) assert.match(A.eligibility(pr(), {...ok, [k]: "pending"}).join(), new RegExp(`${k} is pending`));
  assert.match(A.eligibility(pr(), {checks: "success", "wodx/merge-rules": "success"}).join(), /wodx\/books is missing/);
});
