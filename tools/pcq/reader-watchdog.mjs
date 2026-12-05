#!/usr/bin/env node
/**
 * Reader watchdog (5 Dec 2026). On the night of 4-5 Dec the Secondary's GLM server (:11435) died about 05:00Z and the
 * New PC's Ollama (:11434) about 04:02Z, and nothing brought them back until a person looked at 13:00Z. This keeps the
 * long-running readers in tools/pcq/readers.json alive. One pass per run, so a scheduled task runs it every 5 minutes.
 *
 * Each pass, for each reader of this PC:
 *   - alive "endpoint": GET url; alive when it answers (and lists model, when one is named).
 *   - alive "process+log": a process whose command line holds every string in match, and its log still moving: the
 *     file grew since the last pass, or its newest line (matching pattern, when given) is younger than staleMinutes.
 *   - alive "none": never checked and never restarted (qwen-run, a child of the workers).
 * Down for missPasses passes in a row (process gone, or endpoint not answering) -> restarted with its exact command
 * through Win32_Process Create (WMI), so it does not belong to this script or to an SSH session. A worker whose log
 * ends in its doneMarker ("ALL DONE") finished and is never restarted. A process that runs but whose log stopped moving
 * only raises an alert: the watchdog never stops or kills anything. A reader with an idleFlag file that exists is idle
 * by design (it finished a batch and waits for the next), so a still log is not called stale; a dead process is still restarted.
 * After an endpoint reader is restarted, the files its sideMove globs name that were written since it was last seen
 * alive go to a side folder (so the pages they hold are read again).
 * More than maxRestartsPerHour restarts of one reader in an hour -> no more restarts; it raises a pc-alert issue and
 * waits for a person. Alerts that cannot reach GitHub (no internet) wait in the state file and are sent next pass.
 *
 *   node tools/pcq/reader-watchdog.mjs [--host <name>] [--config <readers.json>] [--base <pcq folder>] [--dry-run]
 * Re-OCR pipeline events (--events <file>, default D:\WoDX\net\pipeline-events.tsv when it exists): one alert per
 * READY-TO-SEND / prep failed / vote failed / chain finished line and per stall (tools/pcq/pipeline-events.mjs), each
 * also recorded as an ask in asks.jsonl (already alerted, so asks.mjs never alerts it twice). On that PC the pass then
 * runs asks.mjs check, because it has no service watchdog to send the asks' morning summary.
 * Off switch: <base>/reader-watchdog-off. State: <base>/logs/reader-watchdog-state.json. Log: <base>/logs/reader-watchdog.log.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {OWNER, REPO_NAME, LABEL, alertMark} from "./jobs.mjs";
import * as pipe from "./pipeline-events.mjs";
import * as asks from "./asks.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const HOUR = 3600000;

/** This PC's readers with defaults filled in and {python} expanded. */
export function readersFor(cfg, host) {
  const h = cfg.hosts?.[String(host).toLowerCase()];
  if ( !h ) return [];
  return h.readers.map(r => ({...cfg.defaults, restart: true, ...r,
    command: r.command ? r.command.replaceAll("{python}", h.python ?? "python") : r.command}));
}

/** Does any process's command line hold every string in match (case ignored)? */
export function running(procs, match = []) {
  if ( !match.length ) return false;
  const m = match.map(s => s.toLowerCase());
  return procs.some(p => { const c = String(p.CommandLine ?? "").toLowerCase(); return m.every(s => c.includes(s)); });
}

const STAMP = /^(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2})/;
/** A log's size, its newest line (matching pattern when given) and that line's time (read as this PC's local time). */
export function readLog(file, pattern = null) {
  let size, text;
  try { size = fs.statSync(file).size; } catch { return null; }
  const fd = fs.openSync(file, "r");
  try { const n = Math.min(size, 65536), buf = Buffer.alloc(n); fs.readSync(fd, buf, 0, n, size - n); text = buf.toString("utf8"); }
  finally { fs.closeSync(fd); }
  const lines = text.split(/\r?\n/).filter(Boolean);
  const last = lines.at(-1) ?? "";
  const hit = pattern ? lines.filter(l => l.includes(pattern)).at(-1) ?? null : last;
  const t = hit && STAMP.exec(hit) ? new Date(STAMP.exec(hit)[1].replace(" ", "T")).getTime() : null;
  return {size, last, line: hit, time: Number.isFinite(t) ? t : null};
}

/**
 * The decision for one reader on one pass. obs: {procs, endpoint (true/false/undefined), log (readLog result)}.
 * st: this reader's saved state {misses, lastSize, lastAlive, restarts[]}. Returns {action, reason, st} where action is
 * ok | done | skip | restart | stale | giveup; st is the new state (the caller saves it). Pure: no files, no processes.
 */
export function decide(r, obs, st0 = {}, now = Date.now()) {
  const st = {misses: 0, restarts: [], ...st0};
  st.restarts = st.restarts.filter(t => now - t < HOUR);
  if ( r.alive === "none" ) return {action: "skip", reason: "not watched", st};
  if ( r.doneMarker && obs.log?.last?.includes(r.doneMarker) ) return {action: "done", reason: `log ends in ${r.doneMarker}`, st: {...st, misses: 0}};
  let up, why;
  if ( r.alive === "endpoint" ) { up = obs.endpoint === true; why = up ? "endpoint answers" : "endpoint does not answer"; }
  else { up = running(obs.procs, r.match); why = up ? "process running" : "process not running"; }
  if ( up ) {
    st.misses = 0;
    if ( r.alive === "process+log" ) {
      const grew = obs.log && st.lastSize !== undefined && obs.log.size > st.lastSize;
      const recent = obs.log?.time !== null && obs.log?.time !== undefined && now - obs.log.time < r.staleMinutes * 60000;
      st.lastSize = obs.log?.size;
      if ( obs.idle ) { st.lastAlive = now; return {action: "ok", reason: `idle: ${r.idleFlag} exists`, st}; }
      if ( !grew && !recent ) return {action: "stale", reason: `running but ${r.log} has not moved for ${r.staleMinutes} minutes`, st};
    }
    st.lastAlive = now;
    return {action: "ok", reason: why, st};
  }
  st.misses += 1;
  if ( st.misses < r.missPasses ) return {action: "ok", reason: `${why} (${st.misses} of ${r.missPasses} passes)`, st};
  if ( r.restart === false ) return {action: "stale", reason: `${why}; never restarted alone`, st};
  if ( st.restarts.length >= r.maxRestartsPerHour ) return {action: "giveup", reason: `${why}; ${st.restarts.length} restarts in the last hour already`, st};
  return {action: "restart", reason: why, st: {...st, misses: 0, restarts: [...st.restarts, now]}};
}

/** Files under root matching a glob ("a/**\/*.x", "check-*.tsv") written at or after since. Paths relative to root. */
export function matchFiles(root, glob, since) {
  const parts = glob.split("/"), out = [];
  const re = s => new RegExp(`^${s.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`, "i");
  const walk = (dir, i, rel) => {
    let ents; try { ents = fs.readdirSync(dir, {withFileTypes: true}); } catch { return; }
    const p = parts[i], last = i === parts.length - 1;
    if ( p === "**" ) { walk(dir, i + 1, rel); for ( const e of ents ) if ( e.isDirectory() ) walk(path.join(dir, e.name), i, path.join(rel, e.name)); return; }
    for ( const e of ents ) {
      if ( !re(p).test(e.name) ) continue;
      const full = path.join(dir, e.name), r2 = path.join(rel, e.name);
      if ( last && e.isFile() ) { if ( fs.statSync(full).mtimeMs >= since ) out.push(r2); }
      else if ( !last && e.isDirectory() ) walk(full, i + 1, r2);
    }
  };
  walk(root, 0, "");
  return out;
}

/** Moves the files written during an outage to <root>/<to>/, keeping their paths. Returns the moved paths. */
export function sideMove(sm, since, now = Date.now(), dry = false) {
  const stamp = new Date(now).toISOString().replace(/[-:]/g, "").slice(0, 13) + "Z";
  const dest = path.join(sm.root, sm.to.replace("{stamp}", stamp));
  const files = [...new Set(sm.globs.flatMap(g => matchFiles(sm.root, g, since)))];
  if ( !dry ) for ( const f of files ) {
    const to = path.join(dest, f);
    fs.mkdirSync(path.dirname(to), {recursive: true});
    fs.renameSync(path.join(sm.root, f), to);
  }
  return {dest, files};
}

// ---- the parts that touch the PC ----
export function processes() {
  const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    "Get-CimInstance Win32_Process | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress"], {encoding: "utf8", windowsHide: true, timeout: 60000, maxBuffer: 64 << 20});
  if ( r.status !== 0 ) throw new Error(`process list failed: ${r.stderr?.slice(0, 300)}`);
  const j = JSON.parse(r.stdout || "[]");
  return Array.isArray(j) ? j : [j];
}

export async function endpointUp(url, model = null) {
  try {
    const res = await fetch(url, {signal: AbortSignal.timeout(10000)});
    if ( !res.ok ) return false;
    if ( !model ) return true;
    const j = await res.json();
    return (j.models ?? []).some(m => m.name === model || m.model === model);
  } catch { return false; }
}

/** Starts a command line apart from this script (Win32_Process Create through WMI). Returns the new process id. */
export function startDetached(command, cwd) {
  const esc = s => String(s).replaceAll("'", "''");
  const ps = `$r = Invoke-CimMethod Win32_Process -MethodName Create -Arguments @{CommandLine='${esc(command)}'; CurrentDirectory='${esc(cwd)}'}; if ($r.ReturnValue -ne 0) { Write-Error "WMI $($r.ReturnValue)"; exit 1 }; $r.ProcessId`;
  const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], {encoding: "utf8", windowsHide: true, timeout: 60000});
  if ( r.status !== 0 ) throw new Error(`could not start: ${(r.stderr || r.stdout).trim().slice(0, 300)}`);
  return Number(r.stdout.trim());
}

export function token() {
  if ( process.env.WODX_PCQ_TOKEN ) return process.env.WODX_PCQ_TOKEN;
  const r = spawnSync("git", ["credential", "fill"], {input: "protocol=https\nhost=github.com\n\n", encoding: "utf8", windowsHide: true, timeout: 30000});
  const t = /^password=(.+)$/m.exec(r.stdout ?? "")?.[1];
  if ( !t ) throw new Error("no GitHub token from git credential fill");
  return t.trim();
}

/** Opens one pc-alert issue for host/key, unless one with its mark is already open. Throws when GitHub cannot be reached.
 * `by` names the tool in the title and body (tools/pcq/asks.mjs uses it too); `note` replaces the closing sentence. */
export async function raiseAlert(host, key, title, detail, {by = "Reader watchdog", source = "tools/pcq/reader-watchdog.mjs",
  note = "It does not restart this reader again until a person looks."} = {}) {
  const tk = token();
  const api = (u, o = {}) => fetch(`https://api.github.com/repos/${OWNER}/${REPO_NAME}${u}`, {...o, signal: AbortSignal.timeout(20000),
    headers: {Authorization: `token ${tk}`, "User-Agent": `wodx-${by.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, Accept: "application/vnd.github+json", "Content-Type": "application/json"}});
  const mark = alertMark(host, key);
  const open = await (await api(`/issues?state=open&labels=${LABEL.alert}&per_page=100`)).json();
  const have = (Array.isArray(open) ? open : []).find(i => String(i.body ?? "").includes(mark));
  if ( have ) return have.number;
  const res = await api("/issues", {method: "POST", body: JSON.stringify({title: `${by} (${host}): ${title}`, labels: [LABEL.alert],
    body: `${title}\n\n\`\`\`\n${String(detail).slice(-3000)}\n\`\`\`\n\nRaised by ${source} on ${host}.${note ? ` ${note}` : ""}\n\n${mark}`})});
  if ( !res.ok ) throw new Error(`GitHub ${res.status}`);
  return (await res.json()).number;
}

export async function pass({host, cfg, base, dry = false, now = Date.now(), io = {}, events = null, asksFile = asks.ASKS_FILE}) {
  const {procs = processes, endpoint = endpointUp, start = startDetached, alert = raiseAlert, move = sideMove} = io;
  const logs = path.join(base, "logs"), stateFile = path.join(logs, "reader-watchdog-state.json"), logFile = path.join(logs, "reader-watchdog.log");
  const lines = [];
  const log = m => { const l = `${new Date(now).toISOString()} ${m}`; lines.push(l); console.log(l); };
  if ( fs.existsSync(path.join(base, "reader-watchdog-off")) ) { log("reader-watchdog-off found; nothing checked"); return {lines}; }
  let state = {};
  try { state = JSON.parse(fs.readFileSync(stateFile, "utf8")); } catch {}
  state.readers ??= {}; state.pending ??= [];
  const list = procs();
  for ( const r of readersFor(cfg, host) ) {
    const obs = {procs: list, log: r.log ? readLog(r.log, r.pattern ?? null) : null, idle: r.idleFlag ? fs.existsSync(r.idleFlag) : false};
    if ( r.alive === "endpoint" ) obs.endpoint = await endpoint(r.url, r.model ?? null);
    const d = decide(r, obs, state.readers[r.id], now);
    state.readers[r.id] = d.st;
    if ( d.action === "ok" || d.action === "skip" || d.action === "done" ) { if ( d.action !== "skip" && d.reason.includes("passes") ) log(`${r.id}: ${d.reason}`); continue; }
    if ( d.action === "restart" ) {
      const since = state.readers[r.id].lastAlive ?? now - HOUR;
      try {
        const pid = dry ? 0 : start(r.command, r.cwd);
        log(`${r.id}: ${d.reason}; ${dry ? "would restart" : `restarted (process ${pid})`}: ${r.command}`);
        if ( r.sideMove ) { const m = move(r.sideMove, since, now, dry); log(`${r.id}: ${m.files.length} file(s) written since ${new Date(since).toISOString()} ${dry ? "would go" : "moved"} to ${m.dest}`); }
      } catch (e) { log(`${r.id}: restart failed: ${e.message}`); state.pending.push({key: r.id, title: `${r.id} could not be restarted`, detail: e.message}); }
      continue;
    }
    log(`${r.id}: ${d.action}: ${d.reason}`);
    const st = state.readers[r.id];
    if ( !st.alerted ) { state.pending.push({key: r.id, title: d.action === "giveup" ? `${r.id} keeps dying; restarts stopped` : `${r.id}: ${d.reason}`, detail: lines.join("\n")}); st.alerted = true; }
  }
  for ( const r of readersFor(cfg, host) ) { const st = state.readers[r.id]; if ( st?.alerted && st.misses === 0 && st.lastAlive === now ) st.alerted = false; }
  const piped = events && fs.existsSync(events);
  if ( piped ) {
    state.pipeline ??= {seen: []};
    const seen = new Set(state.pipeline.seen);
    for ( const a of pipe.due(pipe.readEvents(events), seen, now) ) {
      log(`pipeline: ${a.title}`);
      if ( dry ) { log(`would raise alert and record ask ${a.ask}`); continue; }
      try { if ( !asks.fold(asks.readEvents(asksFile)).open.has(a.ask) ) { asks.add(asksFile, a.ask, "re-OCR pipeline (" + host + ")", a.title, new Date(now).toISOString()); asks.markAlerted(asksFile, a.ask, "reader watchdog pending queue", new Date(now).toISOString()); } }
      catch (e) { log(`pipeline: ask ${a.ask} not recorded: ${e.message}`); }
      state.pending.push({key: `pipe/${a.key}`, title: a.title, detail: a.detail, by: "Re-OCR pipeline"});
      seen.add(a.key);
    }
    state.pipeline.seen = [...seen].slice(-1000);
  }
  const left = [];
  for ( const a of state.pending ) {
    if ( dry ) { log(`would raise alert: ${a.title}`); continue; }
    try { const n = a.by ? await alert(host, a.key, a.title, a.detail, {by: a.by, source: "tools/pcq/pipeline-events.mjs", note: "Recorded as an ask too: clear it with asks.mjs clear once handled."}) : await alert(host, a.key, a.title, a.detail); log(`alert #${n}: ${a.title}`); }
    catch (e) { log(`alert waits (GitHub not reached: ${e.message}): ${a.title}`); left.push(a); }
  }
  state.pending = left;
  if ( piped ) {
    const send = (key, title, detail) => alert(host, key, title, detail, {by: "Waiting on Ben", source: "tools/pcq/asks.mjs", note: "Close this issue once it is answered; clear the ask with asks.mjs clear."});
    try { for ( const l of await asks.check(asksFile, {now, send, dry}) ) log(`asks: ${l}`); } catch (e) { log(`asks: check failed: ${e.message}`); }
  }
  if ( !dry ) { fs.mkdirSync(logs, {recursive: true}); fs.writeFileSync(stateFile, JSON.stringify(state, null, 1)); if ( lines.length ) fs.appendFileSync(logFile, lines.join("\n") + "\n"); }
  return {lines, state};
}

if ( process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) ) {
  const a = process.argv.slice(2), opt = k => { const i = a.indexOf(`--${k}`); return i >= 0 ? a[i + 1] : null; };
  const host = (opt("host") ?? os.hostname()).toLowerCase();
  const cfg = JSON.parse(fs.readFileSync(opt("config") ?? path.join(HERE, "readers.json"), "utf8"));
  const base = opt("base") ?? (fs.existsSync("D:/WoDX/pcq") ? "D:/WoDX/pcq" : process.env.WODX_PCQ_HOME ?? "C:/WoDX/pcq");
  const events = opt("events") ?? pipe.EVENTS_FILE, asksFile = opt("asks") ?? process.env.WODX_ASKS_FILE ?? asks.ASKS_FILE;
  pass({host, cfg, base, dry: a.includes("--dry-run"), events, asksFile}).then(() => process.exit(0), e => { console.error(e.message); process.exit(1); });
}
