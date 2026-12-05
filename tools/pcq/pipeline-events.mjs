/**
 * Re-OCR pipeline events (5 Dec 2026). pipeline-chain.py on the Secondary (D:\WoDX\overlap\q392) writes one line per
 * step to D:\WoDX\net\pipeline-events.tsv: utc, pc, batch, stage, detail (header line first). The reader watchdog reads
 * it each pass (see pass() in reader-watchdog.mjs) and raises:
 *   - ONE alert per event whose stage is READY-TO-SEND, prep failed, vote failed or chain finished, deduplicated by
 *     utc + batch + stage;
 *   - ONE stall alert per stall: a batch still running whose newest line is a "checking" line older than 70 minutes.
 *     pipeline-chain.py writes "checking" once an hour while it waits for the local checks, so a gap over 70 minutes
 *     means the chain stopped writing. Prep and merge write no lines while they run (they are single long steps), so a
 *     quiet batch in those steps is not counted as stalled.
 * A batch is running from its first line until its READY-TO-SEND, or until a "chain finished" line after it.
 * Stage spellings are copied from pipeline-chain.py (event(...) calls), read 5 Dec 19:50Z.
 */
import fs from "node:fs";

export const EVENTS_FILE = "D:/WoDX/net/pipeline-events.tsv";
export const ALERT_STAGES = ["READY-TO-SEND", "prep failed", "vote failed", "chain finished"];
export const STALL_MIN = 70;

/** The event lines of the file (header skipped, CRLF and blank lines tolerated). [] when the file is missing. */
export function readEvents(file) {
  if ( !fs.existsSync(file) ) return [];
  const rows = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/).filter(l => l.trim());
  const out = [];
  for ( const l of rows ) {
    const [utc, pc, batch, stage, ...rest] = l.split("\t");
    if ( utc === "utc" || !stage || Number.isNaN(Date.parse(utc)) ) continue;
    out.push({utc, pc, batch, stage, detail: rest.join("\t")});
  }
  return out;
}

export const eventKey = e => `${e.utc}|${e.batch}|${e.stage}`;

/** The id an ask gets in asks.jsonl: pipe-<batch>-<stage>-<utc digits>, within asks.mjs's id rule. */
export function askId(kind, e) {
  const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `pipe-${slug(e.batch === "-" ? "chain" : e.batch)}-${slug(kind)}-${e.utc.replace(/\D/g, "").slice(0, 14)}`.slice(0, 61);
}

/** What to alert for now. Pure: `seen` is the set of keys already alerted (event keys and "stall|..." keys). */
export function due(events, seen, now = Date.now()) {
  const alerts = [];
  for ( const e of events ) {
    if ( !ALERT_STAGES.includes(e.stage) ) continue;
    const key = eventKey(e);
    if ( seen.has(key) ) continue;
    alerts.push({key, ask: askId(e.stage, e), title: `Re-OCR ${e.batch === "-" ? "chain" : `batch ${e.batch}`}: ${e.stage}${e.detail ? ` (${e.detail})` : ""}`,
      detail: `${e.utc} ${e.pc} batch=${e.batch} stage=${e.stage}\n${e.detail}`});
  }
  // the newest line of each batch still running
  const newest = new Map();
  for ( const e of events ) {
    if ( e.stage === "chain finished" ) { newest.clear(); continue; }
    if ( e.batch === "-" ) continue;
    if ( e.stage === "READY-TO-SEND" ) { newest.delete(e.batch); continue; }
    newest.set(e.batch, e);
  }
  for ( const [batch, e] of newest ) {
    if ( e.stage !== "checking" || now - Date.parse(e.utc) <= STALL_MIN * 60000 ) continue;
    const key = `stall|${batch}|${e.utc}`;
    if ( seen.has(key) ) continue;
    const min = Math.round((now - Date.parse(e.utc)) / 60000);
    alerts.push({key, ask: askId("stall", e), title: `Re-OCR batch ${batch} stalled: no "checking" line for ${min} min (last: ${e.detail})`,
      detail: `Last line ${e.utc} ${e.pc}: ${e.stage} ${e.detail}\npipeline-chain.py writes "checking" hourly while it waits; none since.`});
  }
  return alerts;
}
