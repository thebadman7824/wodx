#!/usr/bin/env node
/**
 * PC health readings and the limits applied to them (4 Dec 2026 autonomy plan, step 6).
 *
 * A heartbeat on each PC (`node tools/autonomy/health.mjs reading`) writes one reading every few minutes to
 * <healthDir>/<pc>.json: free space per fixed drive, RAM in use, CPU, GPU memory and temperature, the job runner's
 * task, every WoDX scheduled task's state, last result and next run, the age of the newest OCR output (where the PC
 * has an OCR output folder), the wired link and Tailscale to each other PC (the same checks as D:\WoDX\net\
 * heartbeat.ps1: TCP 22 to the peer's wire address and Tailscale name, the peers read from that file), and the off
 * switches (runner-hold, runner-off, nightly-off) with their age. Only numbers, booleans, task names and times are
 * written: no paths, user names or log lines, so `--publish` can push the reading to the pc-health branch.
 *
 * The limits are registry/autonomy.yaml "health". evaluate() applies them, the same way on every PC:
 *   blocks (the runner will not start a job here): the reading is older than readingMaxMin or unreadable; a drive with
 *     less free space than its minimum; RAM in use over maxRamUsedPct; GPU memory in use over maxGpuMemPct or the GPU
 *     hotter than maxGpuTempC. A figure that was not read fails its limit; it is never taken as fine.
 *   alarms (shown in the status file; jobs still run): a WoDX task whose last result is a failure, a missed scheduled
 *     run, an off switch older than offSwitchMaxHours, OCR output older than its limit, a link down, the job runner's
 *     task not run within runnerMaxMin.
 *
 *   node tools/autonomy/health.mjs reading [--pc main] [--dir D:\WoDX\status\health] [--publish <clone>] [--fetch]
 *     --publish  push this PC's reading to the pc-health branch (never forced)
 *     --fetch    copy the other PCs' readings from origin/pc-health in <clone> into --dir
 *   node tools/autonomy/health.mjs check [--dir ...]     prints every PC's blocks and alarms
 */
import fs from "node:fs";
import path from "node:path";
import {spawnSync, execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "../..");
export const HEALTH_DIR = "D:/WoDX/status/health";
export const PCS = ["main", "new", "secondary"];
/** Task results that are not failures: 0, still running (0x41301), never run yet (0x41303), queued (0x41325). */
export const OK_RESULTS = new Set([0, 267009, 267011, 267045]);
const num = v => typeof v === "number" && Number.isFinite(v);
const minutes = (now, t) => (Date.parse(now) - Date.parse(t)) / 60000;

/** The health limits from registry/autonomy.yaml; throws when the block is missing a required limit. */
export function loadHealthLimits(rules) {
  const h = rules?.health;
  for ( const k of ["readingMaxMin", "maxRamUsedPct", "maxGpuMemPct", "maxGpuTempC", "offSwitchMaxHours", "missedRunGraceMin", "runnerMaxMin"] )
    if ( !num(h?.[k]) ) throw new Error(`registry/autonomy.yaml health has no ${k}`);
  if ( !num(h.minDriveFreeGb?.default) ) throw new Error("registry/autonomy.yaml health has no minDriveFreeGb.default");
  return h;
}

/** {stale, blocks, alarms} for one reading at `now`. `reading` null: no reading at all (stale, and that blocks). */
export function evaluate(reading, limits, now) {
  const blocks = [], alarms = [];
  if ( !reading ) return {stale: true, blocks: ["no reading"], alarms};
  const age = minutes(now, reading.at);
  const stale = !num(age) || age < -5 || age > limits.readingMaxMin;
  if ( stale ) blocks.push(num(age) && age >= -5 ? `the reading is ${Math.round(age)} min old, over ${limits.readingMaxMin}` : "the reading has no usable time");
  const pcMin = limits.minDriveFreeGb[reading.pc] ?? {};
  if ( !Array.isArray(reading.drives) || !reading.drives.length ) blocks.push("free disk not read");
  else for ( const d of reading.drives ) {
    const min = pcMin[d.drive] ?? limits.minDriveFreeGb[d.drive] ?? limits.minDriveFreeGb.default;
    if ( !num(d.freeGb) ) blocks.push(`${d.drive} free space not read`);
    else if ( d.freeGb < min ) blocks.push(`${d.drive} has ${d.freeGb} GB free, under ${min}`);
  }
  if ( !num(reading.ram?.usedPct) ) blocks.push("RAM in use not read");
  else if ( reading.ram.usedPct > limits.maxRamUsedPct ) blocks.push(`RAM ${reading.ram.usedPct}% in use, over ${limits.maxRamUsedPct}%`);
  if ( reading.gpu !== null ) {  // null: this PC has no GPU to read
    const g = reading.gpu ?? {};
    if ( !num(g.memUsedMb) || !num(g.memTotalMb) || !g.memTotalMb ) blocks.push("GPU memory not read");
    else { const pct = Math.round(100 * g.memUsedMb / g.memTotalMb); if ( pct > limits.maxGpuMemPct ) blocks.push(`GPU memory ${pct}% in use, over ${limits.maxGpuMemPct}%`); }
    if ( !num(g.tempC) ) blocks.push("GPU temperature not read");
    else if ( g.tempC > limits.maxGpuTempC ) blocks.push(`GPU at ${g.tempC} C, over ${limits.maxGpuTempC} C`);
  }
  for ( const t of reading.tasks ?? [] ) {
    if ( t.state === "Disabled" ) continue;
    if ( num(t.lastResult) && !OK_RESULTS.has(t.lastResult) ) alarms.push(`task "${t.name}" last result ${t.lastResult} (0x${t.lastResult.toString(16)})`);
    if ( t.nextRun && minutes(now, t.nextRun) > limits.missedRunGraceMin ) alarms.push(`task "${t.name}" missed its run due ${t.nextRun}`);
  }
  if ( !Array.isArray(reading.tasks) ) alarms.push("scheduled tasks not read");
  const runner = (reading.tasks ?? []).find(t => t.name === (limits.runnerTask ?? "WoDX job runner"));
  if ( !runner ) alarms.push(`the job runner's task "${limits.runnerTask ?? "WoDX job runner"}" is not installed`);
  else if ( !runner.lastRun || !(minutes(now, runner.lastRun) <= limits.runnerMaxMin) ) alarms.push(`the job runner last ran ${runner.lastRun ?? "never"}, over ${limits.runnerMaxMin} min ago`);
  for ( const s of reading.offSwitches ?? [] ) if ( num(s.ageHours) && s.ageHours > limits.offSwitchMaxHours ) alarms.push(`off switch ${s.name} has been on for ${s.ageHours} h, over ${limits.offSwitchMaxHours} h`);
  const ocrMax = limits.ocrOutputMaxMin?.[reading.pc];
  if ( num(ocrMax) ) {
    if ( !num(reading.ocr?.newestAgeMin) ) alarms.push("OCR output age not read");
    else if ( reading.ocr.newestAgeMin > ocrMax ) alarms.push(`newest OCR output is ${reading.ocr.newestAgeMin} min old, over ${ocrMax}`);
  }
  for ( const [peer, l] of Object.entries(reading.links ?? {}) ) {
    if ( l.wire === false ) alarms.push(`wired link to ${peer} down`);
    if ( l.tailscale === false ) alarms.push(`Tailscale to ${peer} down`);
  }
  return {stale, blocks, alarms};
}

/** The fresh-reading gate for one PC: {ok, why}. */
export function gate(reading, limits, now) {
  const e = evaluate(reading, limits, now);
  return {ok: !e.blocks.length, why: e.blocks.join("; "), ...e};
}

/** Every PC's reading from `dir`: {pc: reading or null}. A file that does not parse is null (no reading). */
export function readReadings(dir, pcs = PCS) {
  return Object.fromEntries(pcs.map(pc => { try { return [pc, JSON.parse(fs.readFileSync(path.join(dir, `${pc}.json`), "utf8"))]; } catch { return [pc, null]; } }));
}

/** Where a job of a class may run: the class's own pcs list, else Main only; a book-text class runs on Main only. */
export function allowedPcs(r) {
  if ( (r?.actions ?? []).includes("book-text") ) return ["main"];
  return Array.isArray(r?.pcs) && r.pcs.length ? r.pcs.filter(p => PCS.includes(p)) : ["main"];
}

/** The healthiest PC among `allowed` that passes its gate: shortest queue, then most free GPU memory, then the fixed
 * order. {pc: null, why} when none passes. */
export function healthiestAllowed(readings, allowed, limits, now) {
  const ok = [], blocked = [];
  for ( const pc of allowed ) { const g = gate(readings[pc] ?? null, limits, now); (g.ok ? ok : blocked).push({pc, why: g.why, r: readings[pc]}); }
  const free = r => num(r?.gpu?.memTotalMb) && num(r?.gpu?.memUsedMb) ? r.gpu.memTotalMb - r.gpu.memUsedMb : -1;
  ok.sort((a, b) => (a.r.queue ?? Infinity) - (b.r.queue ?? Infinity) || free(b.r) - free(a.r) || PCS.indexOf(a.pc) - PCS.indexOf(b.pc));
  if ( !ok.length ) return {pc: null, why: `no PC allowed for this class passes its health gate (${blocked.map(b => `${b.pc}: ${b.why}`).join("; ")})`};
  return {pc: ok[0].pc, why: `healthiest of ${allowed.join(", ")}`};
}

/** The peers from D:\WoDX\net\heartbeat.ps1 ({name, wire, ts}), so the link checks match that script. */
export function peersFrom(ps1Text) {
  return [...String(ps1Text).matchAll(/@\{n='([^']+)';wire='([^']+)';ts='([^']+)'\}/g)].map(m => ({name: m[1], wire: m[2], ts: m[3]}));
}

// ---- collecting a reading on this PC (Windows) ----
const PS = String.raw`
$ErrorActionPreference='SilentlyContinue'
$d = Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object { @{drive=$_.DeviceID; freeGb=[math]::Round($_.FreeSpace/1GB,1); totalGb=[math]::Round($_.Size/1GB,1)} }
$os = Get-CimInstance Win32_OperatingSystem
$cpu = (Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average
$t = Get-ScheduledTask -TaskName 'WoDX*' | ForEach-Object { $i = $_ | Get-ScheduledTaskInfo; @{name=$_.TaskName; state=[string]$_.State; lastResult=[int64]$i.LastTaskResult;
  lastRun=$(if($i.LastRunTime -and $i.LastRunTime.Year -gt 2000){$i.LastRunTime.ToUniversalTime().ToString('o')}else{$null});
  nextRun=$(if($i.NextRunTime){$i.NextRunTime.ToUniversalTime().ToString('o')}else{$null})} }
@{drives=@($d); ramUsedPct=[math]::Round(100*(1-$os.FreePhysicalMemory/$os.TotalVisibleMemorySize),1); ramFreeGb=[math]::Round($os.FreePhysicalMemory/1MB,1); cpuPct=$cpu; tasks=@($t)} | ConvertTo-Json -Depth 4 -Compress
`;
const tcp = (host, port, ms = 2000) => {
  const r = spawnSync(process.execPath, ["-e", `const s=require("net").connect(${port},${JSON.stringify(host)});s.setTimeout(${ms},()=>process.exit(1));s.on("connect",()=>process.exit(0));s.on("error",()=>process.exit(1))`], {timeout: ms + 1000, windowsHide: true});
  return r.status === 0;
};
function newestAgeMin(dir, now, depth = 2) {
  let best = 0, seen = 0;
  const walk = (d, left) => { let es = []; try { es = fs.readdirSync(d, {withFileTypes: true}); } catch { return; }
    for ( const e of es ) { if ( ++seen > 20000 ) return; const p = path.join(d, e.name); if ( e.isDirectory() ) { if ( left > 0 ) walk(p, left - 1); } else try { best = Math.max(best, fs.statSync(p).mtimeMs); } catch {} } };
  walk(dir, depth);
  return best ? Math.round((Date.parse(now) - best) / 60000) : null;
}

/** %VAR% in a path, from this process's environment; an unknown variable is left as it is. */
export const expandVars = (p, env = process.env) => String(p).replace(/%([A-Za-z_][A-Za-z0-9_]*)%/g, (m, k) => env[k] ?? m);

/** Collects this PC's reading. `local`: {ocrOutput, offSwitches: [paths], heartbeatPs1, queueDirs, pcNames} from the
 * runner config; queueDirs are the runner's inbox and queue/taken, where its unfinished jobs wait. */
export function collect(pc, local, now = new Date().toISOString()) {
  const ps = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", PS], {encoding: "utf8", timeout: 120000, windowsHide: true});
  let s = {}; try { s = JSON.parse(ps.stdout.trim()); } catch {}
  const g = spawnSync("nvidia-smi", ["--query-gpu=memory.used,memory.total,temperature.gpu", "--format=csv,noheader,nounits"], {encoding: "utf8", timeout: 20000, windowsHide: true});
  const gf = g.status === 0 ? g.stdout.trim().split(/\r?\n/)[0].split(",").map(Number) : null;
  const gpu = g.error?.code === "ENOENT" ? null : gf && gf.every(Number.isFinite) ? {memUsedMb: gf[0], memTotalMb: gf[1], tempC: gf[2]} : {};
  let peers = []; try { peers = peersFrom(fs.readFileSync(local.heartbeatPs1 ?? "D:/WoDX/net/heartbeat.ps1", "utf8")); } catch {}
  const me = (process.env.COMPUTERNAME ?? "").toUpperCase();
  // links are keyed by the PC's short name (local.pcNames: computer name -> main, new, secondary), never the computer name
  const short = n => local.pcNames?.[n.toUpperCase()] ?? "unnamed peer";
  const links = Object.fromEntries(peers.filter(p => p.name.toUpperCase() !== me).map(p => [short(p.name), {wire: tcp(p.wire, 22), tailscale: tcp(p.ts, 22)}]));
  const offSwitches = (local.offSwitches ?? []).map(expandVars).filter(f => fs.existsSync(f)).map(f => ({name: path.basename(f), ageHours: Math.round((Date.parse(now) - fs.statSync(f).mtimeMs) / 360000) / 10}));
  const queue = (local.queueDirs ?? []).filter(d => d && fs.existsSync(d)).reduce((n, d) => n + fs.readdirSync(d).filter(f => f.endsWith(".json")).length, 0);
  return {schema: 1, pc, at: now, drives: s.drives ?? [], ram: {usedPct: s.ramUsedPct ?? null, freeGb: s.ramFreeGb ?? null}, cpuPct: s.cpuPct ?? null,
    gpu, tasks: Array.isArray(s.tasks) ? s.tasks : null, ocr: local.ocrOutput ? {newestAgeMin: newestAgeMin(local.ocrOutput, now)} : null, links, offSwitches, queue};
}

/** Pushes `reading` as health/<pc>.json to the pc-health branch from `clone` (never forced). */
export function publishReading(clone, reading) {
  const git = (...a) => execFileSync("git", ["-C", clone, ...a], {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]});
  for ( let i = 0; i < 3; i++ ) {
    try { git("fetch", "-q", "origin", "pc-health"); git("checkout", "-q", "-B", "pc-health", "origin/pc-health"); }
    catch { git("checkout", "-q", "--orphan", "pc-health"); try { git("rm", "-rqf", "."); } catch {} }
    fs.mkdirSync(path.join(clone, "health"), {recursive: true});
    fs.writeFileSync(path.join(clone, "health", `${reading.pc}.json`), JSON.stringify(reading, null, 1) + "\n");
    git("add", `health/${reading.pc}.json`);
    if ( !git("status", "--porcelain").trim() ) return "unchanged";
    git("commit", "-q", "-m", `health reading ${reading.pc}`);
    try { git("push", "-q", "origin", "pc-health"); return "pushed"; } catch {}
  }
  throw new Error("publish failed after 3 tries");
}
/** Copies the other PCs' readings from origin/pc-health in `clone` into `dir`. */
export function fetchReadings(clone, dir, me) {
  const git = (...a) => execFileSync("git", ["-C", clone, ...a], {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]});
  git("fetch", "-q", "origin", "pc-health");
  const got = [];
  for ( const pc of PCS.filter(p => p !== me) ) { try { fs.writeFileSync(path.join(dir, `${pc}.json`), git("show", `origin/pc-health:health/${pc}.json`)); got.push(pc); } catch {} }
  return got;
}

function main() {
  const args = process.argv.slice(2), opt = k => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : null; };
  const cfg = (() => { try { return JSON.parse(fs.readFileSync(path.join(HERE, "runner", "config.json"), "utf8")); } catch { return {}; } })();
  const dir = opt("dir") ?? cfg.healthDir ?? HEALTH_DIR, pc = opt("pc") ?? cfg.pc ?? "main", now = new Date().toISOString();
  const limits = loadHealthLimits(JSON.parse(fs.readFileSync(path.join(ROOT, "registry", "autonomy.yaml"), "utf8")));
  if ( args[0] === "reading" ) {
    const r = collect(pc, {ocrOutput: cfg.ocrOutput ?? null, offSwitches: limits.offSwitchFiles ?? [], heartbeatPs1: cfg.heartbeatPs1, queueDirs: [cfg.inbox, cfg.queue ? path.join(cfg.queue, "taken") : null], pcNames: cfg.pcNames}, now);
    fs.mkdirSync(dir, {recursive: true});
    fs.writeFileSync(path.join(dir, `${pc}.json.tmp`), JSON.stringify(r, null, 1) + "\n"); fs.renameSync(path.join(dir, `${pc}.json.tmp`), path.join(dir, `${pc}.json`));
    const e = evaluate(r, limits, now);
    console.log(`${pc}: ${e.blocks.length ? `BLOCKS ${e.blocks.join("; ")}` : "within every limit"}${e.alarms.length ? `; alarms: ${e.alarms.join("; ")}` : ""}`);
    if ( opt("publish") ) { console.log(`publish: ${publishReading(opt("publish"), r)}`); if ( args.includes("--fetch") ) console.log(`fetched: ${fetchReadings(opt("publish"), dir, pc).join(", ") || "none"}`); }
    return;
  }
  if ( args[0] === "check" ) {
    for ( const [p, r] of Object.entries(readReadings(dir)) ) { const e = evaluate(r, limits, now); console.log(`${p}: ${e.blocks.length ? `BLOCKS ${e.blocks.join("; ")}` : "ok"}${e.alarms.length ? `; alarms: ${e.alarms.join("; ")}` : ""}`); }
    return;
  }
  console.error("give reading or check"); process.exit(2);
}

if ( process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) ) main();
