// Tests for tools/pcq/pipeline-events.mjs and its use in the reader watchdog. Temp folders only; nothing is sent.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {readEvents, due, askId, STALL_MIN} from "../pcq/pipeline-events.mjs";
import {pass} from "../pcq/reader-watchdog.mjs";
import * as asks from "../pcq/asks.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "pipe-"));
const T = s => Date.parse(`2026-12-05T${s}Z`);
// the header and first line as pipeline-chain.py wrote them on the Secondary (5 Dec 19:41Z); later lines use its stage spellings
const HEAD = "utc\tpc\tbatch\tstage\tdetail\n2026-12-05T19:41:43Z\tBenjamin-PC\t-\tchain started\tpid 4228\n";
const line = (t, batch, stage, detail = "") => `2026-12-05T${t}Z\tBenjamin-PC\t${batch}\t${stage}\t${detail}\n`;
const write = (lines) => { const f = path.join(tmp(), "pipeline-events.tsv"); fs.writeFileSync(f, HEAD + lines.join("")); return f; };

test("readEvents skips the header, blank lines and CRLF; askId fits the asks id rule", () => {
  const f = path.join(tmp(), "e.tsv");
  fs.writeFileSync(f, HEAD.replace(/\n/g, "\r\n") + "\r\n" + line("20:00:00", "light", "reads done"));
  const ev = readEvents(f);
  assert.deepEqual(ev.map(e => e.stage), ["chain started", "reads done"]);
  assert.equal(readEvents(path.join(tmp(), "missing.tsv")).length, 0);
  const id = askId("READY-TO-SEND", ev[1]);
  assert.equal(id, "pipe-light-ready-to-send-20261205200000");
  assert.match(id, /^[a-z0-9][a-z0-9._-]{0,60}$/);
  assert.equal(askId("chain finished", ev[0]), "pipe-chain-chain-finished-20261205194143");
});

test("one alert per alert stage, deduplicated by utc + batch + stage; other stages never alert", () => {
  const f = write([line("19:50:00", "light", "reads done"), line("19:51:00", "light", "merge started"),
    line("20:10:00", "heavy", "prep failed", "12 vtm-x exit 1"), line("20:40:00", "light", "vote failed", "settle exit 1, build exit -1"),
    line("21:00:00", "light", "READY-TO-SEND", "40 books built in localcheck\\voted\\send"), line("23:00:00", "-", "chain finished")]);
  const ev = readEvents(f), seen = new Set();
  const a = due(ev, seen, T("23:01:00"));
  assert.deepEqual(a.map(x => x.key), ["2026-12-05T20:10:00Z|heavy|prep failed", "2026-12-05T20:40:00Z|light|vote failed",
    "2026-12-05T21:00:00Z|light|READY-TO-SEND", "2026-12-05T23:00:00Z|-|chain finished"]);
  assert.match(a[0].title, /batch heavy: prep failed \(12 vtm-x exit 1\)/);
  for ( const x of a ) seen.add(x.key);
  assert.deepEqual(due(ev, seen, T("23:30:00")), [], "never twice");
});

test("stall: a running batch whose newest line is a checking line older than 70 min, once per stall", () => {
  const ev = readEvents(write([line("18:00:00", "light", "merge done", "exit 0"), line("18:01:00", "light", "checking", "3 of 40 books checked"),
    line("18:05:00", "heavy", "prep started")]));
  const seen = new Set();
  assert.deepEqual(due(ev, seen, T("19:11:00")), [], "70 min exactly is not yet a stall; heavy in prep is never a stall");
  const a = due(ev, seen, T("19:12:00"));
  assert.equal(a.length, 1); assert.equal(a[0].key, "stall|light|2026-12-05T18:01:00Z"); assert.match(a[0].title, /stalled: no "checking" line for 71 min/);
  seen.add(a[0].key);
  assert.deepEqual(due(ev, seen, T("20:30:00")), [], "one alert per stall");
  // a new checking line, then silence again: a new stall
  const ev2 = readEvents(write([line("18:01:00", "light", "checking", "3 of 40"), line("19:30:00", "light", "checking", "9 of 40")]));
  assert.equal(due(ev2, seen, T(`${19 + 1}:${String(41).padStart(2, "0")}:00`)).length, 1);
  // finished batches are not running
  const ev3 = readEvents(write([line("10:00:00", "light", "checking", "1 of 2"), line("10:30:00", "light", "READY-TO-SEND")]));
  assert.deepEqual(due(ev3, new Set([ "2026-12-05T10:30:00Z|light|READY-TO-SEND" ]), T("23:00:00")), []);
  const ev4 = readEvents(write([line("10:00:00", "heavy", "checking", "1 of 2"), line("10:30:00", "-", "chain finished")]));
  assert.deepEqual(due(ev4, new Set(["2026-12-05T10:30:00Z|-|chain finished"]), T("23:00:00")), []);
  assert.equal(STALL_MIN, 70);
});

test("the watchdog pass: alerts through the pending queue, records each as an already-alerted ask, then runs the asks check", async () => {
  const base = tmp(), asksFile = path.join(tmp(), "asks.jsonl");
  const events = write([line("19:50:00", "light", "READY-TO-SEND", "40 books")]);
  const sent = [];
  let up = false;
  const io = {procs: () => [], alert: async (host, key, title, detail, o) => { if ( !up ) throw new Error("offline"); sent.push({key, by: o?.by ?? "Reader watchdog"}); return 5; }};
  const cfg = {readers: []};
  const r1 = await pass({host: "benjamin-pc", cfg, base, now: T("19:55:00"), io, events, asksFile});
  assert.equal(r1.state.pending.length, 1, "GitHub down: the alert waits");
  const open = asks.fold(asks.readEvents(asksFile)).open;
  assert.equal(open.get("pipe-light-ready-to-send-20261205195000").alerted, true, "the ask is recorded and already counts as alerted");
  up = true;
  await pass({host: "benjamin-pc", cfg, base, now: T("20:00:00"), io, events, asksFile});
  // 20:00Z is 15:00 in New York: that day's summary was not sent yet, so it goes now and lists the ask
  assert.deepEqual(sent, [{key: "pipe/2026-12-05T19:50:00Z|light|READY-TO-SEND", by: "Re-OCR pipeline"}, {key: "asks-summary/2026-12-05", by: "Waiting on Ben"}]);
  // 90 min later: no second alert, either from the events or from the asks check; next morning the summary lists it again
  await pass({host: "benjamin-pc", cfg, base, now: T("21:30:00"), io, events, asksFile});
  assert.equal(sent.length, 2);
  await pass({host: "benjamin-pc", cfg, base, now: Date.parse("2026-12-06T13:05:00Z"), io, events, asksFile});
  assert.deepEqual(sent.map(s => s.key).slice(2), ["asks-summary/2026-12-06"]);
});

test("no events file: the pass touches no asks file; a dry run writes nothing", async () => {
  const base = tmp(), asksFile = path.join(tmp(), "asks.jsonl");
  await pass({host: "pc", cfg: {readers: []}, base, now: T("12:00:00"), io: {procs: () => []}, events: path.join(base, "none.tsv"), asksFile});
  assert.equal(fs.existsSync(asksFile), false);
  const events = write([line("19:50:00", "heavy", "vote failed", "x")]);
  const r = await pass({host: "pc", cfg: {readers: []}, base, dry: true, now: T("20:00:00"), io: {procs: () => [], alert: async () => { throw new Error("dry must not send"); }}, events, asksFile});
  assert.ok(r.lines.some(l => /would raise alert and record ask pipe-heavy-vote-failed-20261205195000/.test(l)));
  assert.equal(fs.existsSync(asksFile), false);
});
