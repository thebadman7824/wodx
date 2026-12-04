/**
 * The job file check (4 Dec 2026 autonomy plan, step 1). A job file is checked against job.schema.json before anything
 * else happens; a field the schema does not name is refused, never ignored. This is a small validator for the JSON
 * Schema keywords that file uses (type, const, enum, pattern, required, properties, additionalProperties, items,
 * minLength, maxLength, maxItems), so the runner needs no package. A keyword it does not know is itself an error, so the
 * schema cannot quietly grow a rule nobody enforces.
 */
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

export const JOB_SCHEMA_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "job.schema.json");
export const loadJobSchema = (file = JOB_SCHEMA_FILE) => JSON.parse(fs.readFileSync(file, "utf8"));

const KNOWN = new Set(["$schema", "$id", "title", "about", "type", "const", "enum", "pattern", "required", "properties",
  "additionalProperties", "items", "minLength", "maxLength", "maxItems"]);
const typeOf = v => v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v;
const isType = (v, t) => t === "number" ? typeof v === "number" : t === "integer" ? Number.isInteger(v) : typeOf(v) === t;

/** Problems with `value` against `schema`, each "<where>: <what>". An empty list means it is valid. */
export function validate(value, schema, where = "job") {
  const out = [];
  for ( const k of Object.keys(schema) ) if ( !KNOWN.has(k) ) out.push(`${where}: the schema uses "${k}", which this validator does not enforce`);
  if ( out.length ) return out;
  if ( schema.type && !isType(value, schema.type) ) return [`${where}: must be ${schema.type}, is ${typeOf(value)}`];
  if ( "const" in schema && value !== schema.const ) out.push(`${where}: must be ${JSON.stringify(schema.const)}`);
  if ( schema.enum && !schema.enum.includes(value) ) out.push(`${where}: must be one of ${schema.enum.join(", ")}`);
  if ( typeof value === "string" ) {
    if ( schema.minLength !== undefined && value.length < schema.minLength ) out.push(`${where}: shorter than ${schema.minLength}`);
    if ( schema.maxLength !== undefined && value.length > schema.maxLength ) out.push(`${where}: longer than ${schema.maxLength}`);
    if ( schema.pattern && !new RegExp(schema.pattern, "u").test(value) ) out.push(`${where}: does not match ${schema.pattern}`);
  }
  if ( Array.isArray(value) ) {
    if ( schema.maxItems !== undefined && value.length > schema.maxItems ) out.push(`${where}: more than ${schema.maxItems} items`);
    if ( schema.items ) value.forEach((v, i) => out.push(...validate(v, schema.items, `${where}[${i}]`)));
  }
  if ( typeOf(value) === "object" ) {
    for ( const k of schema.required ?? [] ) if ( !(k in value) ) out.push(`${where}: "${k}" is required`);
    const props = schema.properties ?? {};
    for ( const [k, v] of Object.entries(value) ) {
      if ( props[k] ) out.push(...validate(v, props[k], `${where}.${k}`));
      else if ( schema.additionalProperties === false ) out.push(`${where}: unknown field "${k}" (refused, not ignored)`);
      else if ( schema.additionalProperties && typeof schema.additionalProperties === "object" ) out.push(...validate(v, schema.additionalProperties, `${where}.${k}`));
    }
  }
  return out;
}
