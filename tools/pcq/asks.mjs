#!/usr/bin/env node
/**
 * "Waiting on Ben" asks (5 Dec 2026). A thread that needs Ben's answer before its work can go on records the ask
 * here, and clears it when he answers. On 4-5 Dec work stopped overnight because sessions sat idle waiting on him and
 * nothing told him; this makes the wait visible.
 *
 *   node tools/pcq/asks.mjs add <id> <thread> <text...>   record an open ask (an id already open is refused)
 *   node tools/pcq/asks.mjs clear <id>                    the ask was answered
 *   node tools/pcq/asks.mjs list                          the open asks, oldest first, with their age
 *   node tools/pcq/asks.mjs check [--dry-run]             one pass, run by tools/pcq/service-watchdog.ps1:
 *       - an ask open longer than 60 minutes raises ONE alert (never a second one for the same ask);
 *       - at 08:00 America/New_York or later, once a day, one morning summary lists every open ask (when nothing
 *         is open the day is only marked, and no issue is opened).
 *     An alert that could not be sent (no network, GitHub down) is not recorded as sent, so the next pass tries again.
 *
 * The file is D:\WoDX\status\asks.jsonl (WODX_ASKS_FILE or --file to change it): one JSON line per event, appended,
 * never rewritten: {at, op: "add", id, thread, text} | {at, op: "clear", id} | {at, op: "alerted", id, where} |
 * {at, op: "summary", day, where, ids}. The open asks are worked out from the events.
 *
 * Alerts go out as pc-alert issues on GitHub (raiseAlert in reader-watchdog.mjs, deduplicated by a mark per ask).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

export const ASKS_FILE = "D:/WoDX/status/asks.jsonl";
export const ALERT_AFTER_MIN = 60;
export const SUMMARY_HOUR = 8, SUMMARY_ZONE = "America/New_York";
const ID = /^[a-z0-9][a-z0-9._-]{0,60}$/;

export const readEvents = file => fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean).flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } }) : [];
const append = (file, e) => { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.appendFileSync(file, JSON.stringify(e) + "\n"); return e; };

/** {open: Map id -> {id, thread, text, at, alerted}, summaries: Set of days} from the events, in order. */
export function fold(events) {
  const open = new Map(), summaries = new Set();
  for ( const e of events ) {
    if ( e.op === "add" ) open.set(e.id, {id: e.id, thread: e.thread, text: e.text, at: e.at, alerted: false});
    else if ( e.op === "clear" ) open.delete(e.id);
    else if ( e.op === "alerted" && open.has(e.id) ) open.get(e.id).alerted = true;
    else if ( e.op === "summary" ) summaries.add(e.day);
  }
  return {open, summaries};
}

export function add(file, id, thread, text, at = new Date().toISOString()) {
  if ( !ID.test(String(id)) ) throw new Error(`ask id "${id}" must be 1 to 61 of a-z 0-9 . _ -, starting with a letter or digit`);
  if ( !String(thread ?? "").trim() || !String(text ?? "").trim() ) throw new Error("an ask needs a thread and a text");
  if ( fold(readEvents(file)).open.has(id) ) throw new Error(`ask ${id} is already open`);
  return append(file, {at, op: "add", id, thread: String(thread), text: String(text).slice(0, 1000)});
}

/** Marks an open ask as alerted, for a tool that raises (and retries) its own alert, so check() never sends a second. */
export function markAlerted(file, id, where, at = new Date().toISOString()) {
  if ( !fold(readEvents(file)).open.has(id) ) throw new Error(`no open ask ${id}`);
  return append(file, {at, op: "alerted", id, where: String(where)});
}

export function clear(file, id, at = new Date().toISOString()) {
  if ( !fold(readEvents(file)).open.has(id) ) throw new Error(`no open ask ${id}`);
  return append(file, {at, op: "clear", id});
}

/** The day (YYYY-MM-DD) and hour in `zone` at time `t` (ms). */
export function zoned(t, zone = SUMMARY_ZONE) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23"})
    .formatToParts(new Date(t)).map(x => [x.type, x.value]));
  return {day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour)};
}

const age = (at, now) => { const m = Math.round((now - Date.parse(at)) / 60000); return m < 120 ? `${m} min` : `${Math.round(m / 6) / 10} h`; };

/** What one pass should send: {alerts: [ask], summary: {day, asks} | null}. Pure. */
export function due(events, now) {
  const {open, summaries} = fold(events);
  const alerts = [...open.values()].filter(a => !a.alerted && now - Date.parse(a.at) > ALERT_AFTER_MIN * 60000);
  const z = zoned(now);
  const summary = z.hour >= SUMMARY_HOUR && !summaries.has(z.day) ? {day: z.day, asks: [...open.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))} : null;
  return {alerts, summary};
}

export const alertText = (a, now) => ({key: `ask/${a.id}`, title: `Waiting on Ben for ${age(a.at, now)}: ${a.text.slice(0, 120)}`,
  detail: `Ask ${a.id}, open since ${a.at} (${age(a.at, now)}).\nThread: ${a.thread}\n\n${a.text}`});
export const summaryText = (s, now) => ({key: `asks-summary/${s.day}`, title: `Morning summary ${s.day}: ${s.asks.length} ask(s) waiting on Ben`,
  detail: s.asks.length ? s.asks.map(a => `- ${a.id} (${age(a.at, now)}, thread ${a.thread}): ${a.text}`).join("\n") : "Nothing is waiting on Ben."});

/** One pass. `send(key, title, detail)` sends one alert and throws when it cannot; only sent ones are recorded. */
export async function check(file, {now = Date.now(), send, dry = false, where = "pc-alert issue"} = {}) {
  const lines = [], d = due(readEvents(file), now);
  for ( const a of d.alerts ) {
    const m = alertText(a, now);
    if ( dry ) { lines.push(`would alert: ${m.title}`); continue; }
    try { const r = await send(m.key, m.title, m.detail); append(file, {at: new Date(now).toISOString(), op: "alerted", id: a.id, where: `${where} ${r ?? ""}`.trim()}); lines.push(`alerted: ${m.title}`); }
    catch (e) { lines.push(`alert for ${a.id} not sent (tried again next pass): ${e.message}`); }
  }
  if ( d.summary ) {
    const m = summaryText(d.summary, now);
    if ( dry ) lines.push(d.summary.asks.length ? `would send: ${m.title}` : "nothing open: no morning summary needed");
    // nothing open: the day is marked, and no issue is opened just to say so
    else if ( !d.summary.asks.length ) { append(file, {at: new Date(now).toISOString(), op: "summary", day: d.summary.day, where: "none open, nothing sent", ids: []}); lines.push("nothing open: no morning summary needed"); }
    else {
      try { const r = await send(m.key, m.title, m.detail); append(file, {at: new Date(now).toISOString(), op: "summary", day: d.summary.day, where: `${where} ${r ?? ""}`.trim(), ids: d.summary.asks.map(a => a.id)}); lines.push(`sent: ${m.title}`); }
      catch (e) { lines.push(`morning summary not sent (tried again next pass): ${e.message}`); }
    }
  }
  return lines;
}

async function main() {
  const args = process.argv.slice(2), opt = k => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : null; };
  const file = opt("file") ?? process.env.WODX_ASKS_FILE ?? ASKS_FILE;
  const pos = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--file");
  const [cmd, id, thread, ...rest] = pos;
  try {
    if ( cmd === "add" ) { add(file, id, thread, rest.join(" ")); console.log(`open: ${id}`); return; }
    if ( cmd === "clear" ) { clear(file, id); console.log(`cleared: ${id}`); return; }
    if ( cmd === "list" ) {
      const now = Date.now(), open = [...fold(readEvents(file)).open.values()];
      for ( const a of open ) console.log(`${a.id}  ${age(a.at, now)}  ${a.thread}  ${a.text}${a.alerted ? "  (alerted)" : ""}`);
      console.log(`${open.length} open ask(s) in ${file}`); return;
    }
    if ( cmd === "check" ) {
      const {raiseAlert} = await import("./reader-watchdog.mjs");
      const host = os.hostname().toLowerCase();
      const send = (key, title, detail) => raiseAlert(host, key, title, detail, {by: "Waiting on Ben", source: "tools/pcq/asks.mjs", note: "Close this issue once it is answered; clear the ask with asks.mjs clear."});
      for ( const l of await check(file, {send, dry: args.includes("--dry-run")}) ) console.log(l);
      return;
    }
  } catch (e) { console.error(`asks: ${e.message}`); process.exit(1); }
  console.error("usage: asks.mjs add <id> <thread> <text...> | clear <id> | list | check [--dry-run]   [--file <asks.jsonl>]"); process.exit(2);
}

if ( process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) ) main();
