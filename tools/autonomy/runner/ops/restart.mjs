#!/usr/bin/env node
/**
 * Fixed restarts for the job runner (4 Dec 2026 autonomy plan, step 1): stops the processes of one named service and
 * starts it again by its fixed start command. The names, the process patterns and the start commands are written here
 * and nowhere else; a job can only pick a name. Writes {stopped, started, running} to $WODX_RUNNER_OUT/restart.json.
 *
 *   node restart.mjs status-push | gh-runner
 * Exit 0 when the service is running again, 1 when not, 2 when the name or its start command is not known.
 */
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";

export const SERVICES = {
  // the "WoDX pcq status push" task runs start-status-push-main.ps1, which runs node ...\gpu-tools\status-push.mjs
  "status-push": {match: String.raw`\\pcq\\gpu-tools\\status-push\.mjs`, start: ["schtasks.exe", "/Run", "/TN", String.raw`\WoDX pcq status push`]},
  // the Main PC's GitHub runner is started by the Startup entry WoDX-gh-runner.cmd as Ben's user, and the step 0
  // watchdog restarts it from that line; run from the job runner it would start as wodxrun, so there is no start here
  "gh-runner": {match: String.raw`\\gh-runner\\main-1\\bin\\Runner\.(Listener|Worker)`, start: null},
};

const ps = script => execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {encoding: "utf8", windowsHide: true});
export const pids = match => ps(`Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match '${match}' } | ForEach-Object { $_.ProcessId }`).split(/\s+/).filter(Boolean).map(Number);

export function main() {
  const name = process.argv[2], s = SERVICES[name];
  if ( !s ) { console.error(`unknown service "${name}"; known: ${Object.keys(SERVICES).join(", ")}`); process.exit(2); }
  if ( !s.start ) { console.error(`${name}: its start command is not confirmed, so it is not restarted`); process.exit(2); }
  const stopped = pids(s.match);
  for ( const p of stopped ) { try { process.kill(p); } catch {} }
  execFileSync(s.start[0], s.start.slice(1), {stdio: "inherit", windowsHide: true});
  let running = [];
  for ( let i = 0; i < 20 && !running.length; i++ ) { const end = Date.now() + 500; while ( Date.now() < end ) {} running = pids(s.match); }
  const out = {service: name, stopped, started: s.start, running, at: new Date().toISOString()};
  if ( process.env.WODX_RUNNER_OUT ) fs.writeFileSync(path.join(process.env.WODX_RUNNER_OUT, "restart.json"), JSON.stringify(out, null, 1) + "\n");
  console.log(JSON.stringify(out));
  process.exit(running.length ? 0 : 1);
}
if ( process.argv[1] && process.argv[1].endsWith("restart.mjs") ) main();
