/**
 * Job classes the runner may run (4 Dec 2026 autonomy plan, step 1). A class is runnable only when it sits in the rules
 * file's "classes" with a "runner" block of this form:
 *
 *   version      whole number; part of the cache key, so a changed class never reuses an old verdict
 *   enabled      false keeps the class listed but refuses its jobs (with "why")
 *   pcs          optional: the PCs a job of the class may move to when its own PC fails its health gate (step 6;
 *                main, new, secondary). Left out: Main only. A class with the book-text action runs on Main only.
 *   argv         the fixed command, one string per argument; never run through a shell. Placeholders: {node} (this
 *                Node), {out} (the job's own output folder) and {<param>} for a param the class declares
 *   cwd          optional folder to run in
 *   params       {name: {pattern} | {enum}}: what a job may fill in; anything else is refused
 *   inputs       fixed files the job reads (hashed into the cache key); a job may add its own under "read"
 *   read, write  folders (or files) the job may read and change; placeholders allowed. Write paths are snapshot first
 *   checks       [{name, argv, stdoutTo?}] post-checks, run in order after the command
 *   stdoutTo     optional file for the command's output (normally under {out}); counted as an output
 *   minOutputs   least number of files the job must leave (new or changed under write, or in {out})
 *   threshold    {kind: "exit"} every exit is 0; {kind: "json", file, field, min?, max?}; {kind: "regex", file, pattern}
 *   timeoutSec   the job is killed and fails after this
 *   cache        true lets a passing verdict with the same key be reused; false for jobs with side effects
 *   actions      tier actions (registry tiers) the job counts as; the runner refuses a tier the plan does not cover
 *   plans        plan or standing plan ids whose jobs may use this class
 *   undo         optional argv run when a post-check fails, for state that is not in files (a task's enabled flag)
 *   examples     two (or more) job files that use the class
 * The class's own "checks" list (what proof.mjs reads) must name "command" and every runner check.
 */
import path from "node:path";
import {validate} from "./schema.mjs";

/** Interpreters that take a command string: running one of these with its string flag is a shell, which is refused. */
// PowerShell takes any unambiguous prefix of -Command / -EncodedCommand, with - or /; node runs a string with -e, -p and
// their long forms; python with -c
const SHELL_FLAGS = [[/^(cmd|cmd\.exe)$/i, /^\/[ck]$/i],
  [/^(powershell|powershell\.exe|pwsh|pwsh\.exe)$/i, /^[-/](c|co|com|comm|comma|comman|command|e|ec|en|enc|enco|encod|encode|encoded|encodedc\w*)$/i],
  [/^(bash|sh|bash\.exe|sh\.exe)$/i, /^-c$/],
  [/^(\{node\}|node|node\.exe)$/i, /^(-e|-p|--eval|--print|-pe)$/],
  [/^(py|py\.exe|python[\d.]*|python[\d.]*\.exe)$/i, /^-[A-Za-z]*c$/]];
const PLACE = /\{([A-Za-z][\w-]*)\}/g;
export const BUILTIN = new Set(["node", "out"]);

export const runnerClasses = rules => Object.entries(rules?.classes ?? {}).filter(([, c]) => c?.runner).map(([name, c]) => ({name, ...c}));

/** Absolute on either system: the classes name Windows paths (D:/...), and CI checks them on Linux. */
export const isAbs = p => path.posix.isAbsolute(p) || path.win32.isAbsolute(p);
const isArgv = a => Array.isArray(a) && a.length > 0 && a.every(s => typeof s === "string" && s.length > 0);
function shellProblem(argv) {
  const exe = path.basename(argv[0] ?? "");
  for ( const [e, f] of SHELL_FLAGS ) if ( e.test(exe) && argv.slice(1).some(a => f.test(a)) ) return `runs ${exe} with a command string (${argv.find((a, i) => i && f.test(a))}): a shell string, refused`;
  return null;
}
const placeholders = list => [...new Set(list.flatMap(s => [...String(s).matchAll(PLACE)].map(m => m[1])))];

/** Problems with one class definition; empty when the runner may use it. */
export function classProblems(name, cls, {jobSchema} = {}) {
  const r = cls?.runner, P = [], add = m => P.push(`class ${name}: ${m}`);
  if ( !r ) return [`class ${name}: no runner block`];
  if ( !Number.isInteger(r.version) || r.version < 1 ) add("version must be a whole number from 1");
  if ( typeof r.enabled !== "boolean" ) add("enabled must be true or false");
  if ( r.enabled === false && !String(r.why ?? "").trim() ) add("a disabled class must say why");
  if ( r.pcs !== undefined && !(Array.isArray(r.pcs) && r.pcs.length && r.pcs.every(p => ["main", "new", "secondary"].includes(p))) ) add("pcs must be a list of main, new and secondary");
  if ( Array.isArray(r.pcs) && (r.actions ?? []).includes("book-text") && r.pcs.some(p => p !== "main") ) add("a book-text class runs on Main only, where the book text is");
  if ( !isArgv(r.argv) ) add("argv must be a list of non-empty strings");
  for ( const [what, a] of [["argv", r.argv], ["undo", r.undo], ...(r.checks ?? []).map(c => [`check ${c?.name}`, c?.argv])] ) {
    if ( a === undefined && what === "undo" ) continue;
    if ( !isArgv(a) ) { add(`${what} must be a list of non-empty strings`); continue; }
    const s = shellProblem(a); if ( s ) add(`${what} ${s}`);
  }
  const params = r.params ?? {};
  for ( const [k, p] of Object.entries(params) ) {
    if ( BUILTIN.has(k) ) add(`param ${k} has a reserved name`);
    if ( !p || (!p.pattern && !Array.isArray(p.enum)) ) add(`param ${k} needs a pattern or an enum`);
    if ( p?.pattern ) { try { new RegExp(p.pattern, "u"); } catch { add(`param ${k}'s pattern is not a regular expression`); } if ( !/^\^/.test(p.pattern) || !/\$$/.test(p.pattern) ) add(`param ${k}'s pattern must be anchored with ^ and $`); }
    if ( p?.wodxTask && !(p.pattern ?? "").startsWith("^WoDX") ) add(`param ${k} names a scheduled task, so its pattern must start with ^WoDX`);
  }
  const used = placeholders([...(r.argv ?? []), ...(r.undo ?? []), ...(r.read ?? []), ...(r.write ?? []), ...(r.inputs ?? []), r.cwd ?? "", r.stdoutTo ?? "",
    ...(r.checks ?? []).flatMap(c => [...(c?.argv ?? []), c?.stdoutTo ?? ""]), r.threshold?.file ?? ""]);
  for ( const u of used ) if ( !BUILTIN.has(u) && !Object.hasOwn(params, u) ) add(`placeholder {${u}} is not a declared param`);
  for ( const k of ["read", "write", "inputs"] ) if ( !Array.isArray(r[k] ?? []) ) add(`${k} must be a list`);
  // a write path must be absolute once filled: {out} is, and so is a param whose every allowed value is
  const absParam = k => k === "out" || (Array.isArray(params[k]?.enum) && params[k].enum.every(isAbs));
  for ( const w of r.write ?? [] ) {
    const lead = String(w).match(/^\{([A-Za-z][\w-]*)\}/);
    if ( lead ? !absParam(lead[1]) : !isAbs(w.replace(PLACE, "x")) ) add(`write path ${w} must be absolute (or start with {out} or a param whose values all are)`);
  }
  if ( !Array.isArray(r.checks) ) add("checks must be a list (it may be empty)");
  const names = ["command", ...(r.checks ?? []).map(c => c?.name)];
  if ( new Set(names).size !== names.length ) add("check names must be unique and not \"command\"");
  const listed = (cls.checks ?? []).map(c => typeof c === "string" ? c : c?.name);
  for ( const n of names ) if ( !listed.includes(n) ) add(`its checks list (read by proof.mjs) does not name ${n}`);
  if ( !Number.isInteger(r.minOutputs) || r.minOutputs < 0 ) add("minOutputs must be a whole number from 0");
  const t = r.threshold;
  if ( !t || !["exit", "json", "regex"].includes(t.kind) ) add("threshold must be {kind: exit | json | regex}");
  else if ( t.kind === "json" && (!t.file || !t.field || (t.min === undefined && t.max === undefined)) ) add("a json threshold needs file, field and min or max");
  else if ( t.kind === "regex" ) { if ( !t.file || !t.pattern ) add("a regex threshold needs file and pattern"); else try { new RegExp(t.pattern, "u"); } catch { add("the threshold pattern is not a regular expression"); } }
  if ( !Number.isInteger(r.timeoutSec) || r.timeoutSec < 1 || r.timeoutSec > 86400 ) add("timeoutSec must be 1 to 86400");
  if ( typeof r.cache !== "boolean" ) add("cache must be true or false");
  // a reused verdict changes nothing on disk, so only a class that writes nothing outside its own {out} may be cached
  if ( r.cache === true && (r.write ?? []).some(w => !/^\{out\}/.test(w)) ) add("a cached class may write only under {out}");
  if ( !Array.isArray(r.actions) ) add("actions must be a list (it may be empty)");
  if ( !Array.isArray(r.plans) || !r.plans.length ) add("plans must name at least one plan");
  if ( !Array.isArray(r.examples) || r.examples.length < 2 ) add("examples must hold two job files at least");
  else for ( const [i, ex] of r.examples.entries() ) {
    if ( jobSchema ) for ( const p of validate(ex, jobSchema, `example ${i + 1}`) ) add(p);
    if ( ex?.class !== name ) add(`example ${i + 1} is for class ${ex?.class}, not ${name}`);
    for ( const p of paramProblems(r, ex?.params ?? {}) ) add(`example ${i + 1}: ${p}`);
  }
  return P;
}

/** Problems with a job's params against the class: every declared param filled, nothing undeclared, each value fits. */
export function paramProblems(r, given) {
  const out = [], decl = r.params ?? {};
  for ( const k of Object.keys(given) ) if ( !Object.hasOwn(decl, k) ) out.push(`param ${k} is not one the class declares`);
  for ( const [k, p] of Object.entries(decl) ) {
    const v = given[k];
    if ( typeof v !== "string" ) { out.push(`param ${k} is required`); continue; }
    if ( p.enum && !p.enum.includes(v) ) out.push(`param ${k} must be one of ${p.enum.join(", ")}`);
    if ( p.pattern && !new RegExp(p.pattern, "u").test(v) ) out.push(`param ${k} "${v}" does not match ${p.pattern}`);
    if ( p.wodxTask && !v.startsWith("WoDX") ) out.push(`param ${k} "${v}" is not a WoDX task (names must start with WoDX)`);
    if ( /[\r\n\0]/.test(v) ) out.push(`param ${k} holds a control character`);
  }
  return out;
}

/** Fills placeholders. Throws on one with no value (never leaves a brace in a command). */
export function fill(s, vars) {
  return String(s).replace(PLACE, (m, k) => { if ( !Object.hasOwn(vars, k) ) throw new Error(`no value for ${m}`); return vars[k]; });
}
export const fillAll = (list, vars) => (list ?? []).map(s => fill(s, vars));
