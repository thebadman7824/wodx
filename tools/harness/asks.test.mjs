// Tests for tools/pcq/asks.mjs ("waiting on Ben" asks). Temp folders only; nothing is sent anywhere.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {add, clear, readEvents, fold, due, check, zoned} from "../pcq/asks.mjs";

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../pcq/asks.mjs");
const file = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "asks-")), "asks.jsonl");
// 5 Dec 2026 is a winter day: New York is UTC-5, so 08:00 there is 13:00Z
const T = s => Date.parse(`2026-12-05T${s}Z`);

test("add, clear and list: an open ask, a repeated id refused, a clear that closes it", () => {
  const f = file();
  add(f, "runner-setup", "cmsg_x", "Run setup-runner-account.ps1 as admin", "2026-12-05T10:00:00Z");
  assert.throws(() => add(f, "runner-setup", "cmsg_x", "again"), /already open/);
  assert.throws(() => add(f, "Bad Id", "t", "x"), /must be/);
  assert.throws(() => add(f, "no-text", "t", " "), /needs a thread and a text/);
  assert.deepEqual([...fold(readEvents(f)).open.keys()], ["runner-setup"]);
  clear(f, "runner-setup");
  assert.equal(fold(readEvents(f)).open.size, 0);
  assert.throws(() => clear(f, "runner-setup"), /no open ask/);
  add(f, "runner-setup", "cmsg_y", "asked again later");
  assert.equal(fold(readEvents(f)).open.get("runner-setup").thread, "cmsg_y", "a cleared id may be used again");
});

test("the morning summary hour is 08:00 in New York, winter and summer", () => {
  assert.deepEqual(zoned(T("12:59:00")), {day: "2026-12-05", hour: 7});
  assert.deepEqual(zoned(T("13:00:00")), {day: "2026-12-05", hour: 8});
  assert.equal(zoned(Date.parse("2026-07-01T12:00:00Z")).hour, 8, "summer: UTC-4");
  assert.deepEqual(zoned(T("03:00:00")), {day: "2026-12-04", hour: 22}, "before midnight there, it is still the day before");
});

test("one alert per ask, only after 60 minutes; a failed send is tried again; a cleared ask is never alerted", async () => {
  const f = file(), sent = [];
  add(f, "a", "t1", "first", "2026-12-05T10:00:00Z");
  add(f, "b", "t2", "second", "2026-12-05T10:30:00Z");
  add(f, "c", "t3", "third", "2026-12-05T09:00:00Z"); clear(f, "c", "2026-12-05T09:10:00Z");
  const send = async (key, title) => { sent.push(key); return 7; };
  // 10:59: a is 59 minutes old, nothing yet (before the New York morning, no summary)
  assert.deepEqual(await check(f, {now: T("10:59:00"), send}), []);
  // 11:01: a is due, b is not
  let fail = true;
  const flaky = async (k, t) => { if ( fail ) throw new Error("offline"); return send(k, t); };
  assert.match((await check(f, {now: T("11:01:00"), send: flaky}))[0], /alert for a not sent \(tried again next pass\): offline/);
  fail = false;
  await check(f, {now: T("11:06:00"), send: flaky});
  assert.deepEqual(sent, ["ask/a"]);
  await check(f, {now: T("11:40:00"), send});
  assert.deepEqual(sent, ["ask/a", "ask/b"]);
  await check(f, {now: T("12:30:00"), send});
  assert.deepEqual(sent, ["ask/a", "ask/b"], "never a second alert for the same ask");
});

test("the morning summary: once a day at 08:00 New York, listing every open ask; nothing sent when none is open", async () => {
  const f = file(), sent = [];
  const send = async (key, title, detail) => { sent.push({key, title, detail}); return 9; };
  add(f, "a", "t1", "first", "2026-12-05T12:50:00Z");
  await check(f, {now: T("12:59:00"), send});
  assert.equal(sent.length, 0, "before 08:00 New York");
  await check(f, {now: T("13:02:00"), send});
  assert.equal(sent.length, 1);
  assert.equal(sent[0].key, "asks-summary/2026-12-05"); assert.match(sent[0].title, /1 ask\(s\) waiting on Ben/); assert.match(sent[0].detail, /- a \(\d+ min, thread t1\): first/);
  await check(f, {now: T("13:07:00"), send});
  assert.equal(sent.length, 1, "once a day");
  clear(f, "a");
  const quiet = [];
  await check(f, {now: Date.parse("2026-12-06T13:05:00Z"), send: async k => { quiet.push(k); }});
  assert.deepEqual(quiet, [], "nothing open: nothing sent");
  assert.ok(fold(readEvents(f)).summaries.has("2026-12-06"), "the day is still marked done");
});

test("due() is pure, and the command line adds, lists, clears and does a dry check", () => {
  const f = file();
  const run = (...a) => spawnSync(process.execPath, [SCRIPT, ...a, "--file", f], {encoding: "utf8"});
  assert.equal(run("add", "x-1", "cmsg_z", "Pick", "A", "or", "B").status, 0);
  assert.match(run("list").stdout, /x-1 .* cmsg_z {2}Pick A or B/);
  const ev = readEvents(f);
  assert.equal(due(ev, Date.parse(ev[0].at) + 61 * 60000).alerts.length, 1);
  assert.equal(readEvents(f).length, 1, "due() wrote nothing");
  assert.equal(run("clear", "x-1").status, 0);
  assert.match(run("list").stdout, /0 open ask/);
  assert.equal(run("clear", "x-1").status, 1);
  assert.equal(run("nonsense").status, 2);
});
