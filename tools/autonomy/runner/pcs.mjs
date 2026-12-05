/**
 * Fixed rules for where work runs and whether it can (4 Dec 2026 autonomy plan, step 1). Pure functions over load
 * readings, so the same readings always give the same answer.
 *
 * A reading: {pc, online, cpuPct, ramFreeGb, diskFreeGb, gpuFreeMb, queue}. Limits: {maxCpuPct, minRamFreeGb,
 * minDiskFreeGb, minGpuFreeMb}; a limit left out is not applied. A reading with a missing number fails the limit that
 * needs it (an unread figure is never taken as fine).
 */
export const PC_ORDER = ["main", "new", "secondary"];
export const DEFAULT_LIMITS = {maxCpuPct: 85, minRamFreeGb: 8, minDiskFreeGb: 50};

const num = v => typeof v === "number" && Number.isFinite(v);

/** Why a PC fails the limits; empty when it passes every one. */
export function limitProblems(r, limits = DEFAULT_LIMITS) {
  const out = [];
  if ( !r?.online ) return ["offline"];
  if ( limits.maxCpuPct !== undefined && !(num(r.cpuPct) && r.cpuPct <= limits.maxCpuPct) ) out.push(num(r.cpuPct) ? `CPU ${r.cpuPct}% is over ${limits.maxCpuPct}%` : "CPU not read");
  if ( limits.minRamFreeGb !== undefined && !(num(r.ramFreeGb) && r.ramFreeGb >= limits.minRamFreeGb) ) out.push(num(r.ramFreeGb) ? `${r.ramFreeGb} GB RAM free, under ${limits.minRamFreeGb}` : "free RAM not read");
  if ( limits.minDiskFreeGb !== undefined && !(num(r.diskFreeGb) && r.diskFreeGb >= limits.minDiskFreeGb) ) out.push(num(r.diskFreeGb) ? `${r.diskFreeGb} GB disk free, under ${limits.minDiskFreeGb}` : "free disk not read");
  if ( limits.minGpuFreeMb !== undefined && !(num(r.gpuFreeMb) && r.gpuFreeMb >= limits.minGpuFreeMb) ) out.push(num(r.gpuFreeMb) ? `${r.gpuFreeMb} MB GPU memory free, under ${limits.minGpuFreeMb}` : "free GPU memory not read");
  return out;
}

/** The healthiest PC: it must pass every limit; ties go to the shortest queue, then the most free GPU memory, then the
 * fixed order main, new, secondary. {pc: null} with every PC's reasons when none passes. */
export function healthiestPc(readings, limits = DEFAULT_LIMITS, order = PC_ORDER) {
  const rank = r => { const i = order.indexOf(r.pc); return i < 0 ? order.length : i; };
  const blocked = [], ok = [];
  for ( const r of readings ) { const p = limitProblems(r, limits); (p.length ? blocked.push({pc: r.pc, problems: p}) : ok.push(r)); }
  ok.sort((a, b) => (a.queue ?? Infinity) - (b.queue ?? Infinity) || (b.gpuFreeMb ?? -1) - (a.gpuFreeMb ?? -1) || rank(a) - rank(b) || (a.pc < b.pc ? -1 : 1));
  if ( !ok.length ) return {pc: null, ranked: [], blocked, why: "no PC passes every limit"};
  const best = ok[0];
  return {pc: best.pc, ranked: ok.map(r => r.pc), blocked, why: `passes every limit; queue ${best.queue ?? "?"}, ${best.gpuFreeMb ?? "?"} MB GPU free`};
}

/** Other work can go on: given jobs [{id, needs: [ids]}] and the ids that are blocked (a decision waiting on Ben, a
 * failed job, a PC that is off), which jobs can still run and which wait, and on what. Waiting is transitive. */
export function otherWorkCanGoOn(jobs, blocked) {
  const byId = new Map(jobs.map(j => [j.id, j])), memo = new Map();
  const waitsOn = (id, seen = new Set()) => {
    if ( memo.has(id) ) return memo.get(id);
    if ( blocked.includes(id) ) return [id];
    if ( seen.has(id) ) return [`a loop through ${id}`];
    seen.add(id);
    const j = byId.get(id);
    const on = j ? [...new Set((j.needs ?? []).flatMap(n => waitsOn(n, seen)))] : [];
    memo.set(id, on);
    return on;
  };
  const canRun = [], waiting = [];
  for ( const j of jobs ) { const on = waitsOn(j.id); on.length ? waiting.push({id: j.id, on}) : canRun.push(j.id); }
  return {canRun, waiting};
}

/** Every lane blocked: lanes [{pc, lane, held?, broken?}] against the PCs' readings. A lane is blocked when it is held,
 * broken, has no reading, or its PC fails a limit. {blocked: true} only when every lane is; no lanes counts as blocked. */
export function everyLaneBlocked(lanes, readings, limits = DEFAULT_LIMITS) {
  const byPc = new Map(readings.map(r => [r.pc, r])), reasons = [];
  for ( const l of lanes ) {
    const why = [];
    if ( l.held ) why.push("held");
    if ( l.broken ) why.push("broken");
    const r = byPc.get(l.pc);
    if ( !r ) why.push("no load reading for its PC");
    else why.push(...limitProblems(r, limits));
    reasons.push({lane: `${l.pc}/${l.lane}`, blocked: why.length > 0, why});
  }
  return {blocked: reasons.every(x => x.blocked), open: reasons.filter(x => !x.blocked).map(x => x.lane), reasons};
}
