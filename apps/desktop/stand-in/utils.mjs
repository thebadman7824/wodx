/**
 * Object helpers for the WoDX stand-in (exposed as foundry.utils). Written for WoDX from Foundry's documented
 * behaviour for update data; no Foundry source was used.
 */

const isPlainObject = v => v !== null && typeof v === "object" && !Array.isArray(v)
  && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);

export function getType(v) {
  if ( v === null ) return "null";
  if ( Array.isArray(v) ) return "Array";
  if ( isPlainObject(v) ) return "Object";
  if ( typeof v === "object" ) return v.constructor?.name ?? "Object";
  return typeof v;
}

/** Deep copy of plain data. Class instances and functions are kept by reference. */
export function deepClone(v) {
  if ( Array.isArray(v) ) return v.map(deepClone);
  if ( isPlainObject(v) ) {
    const out = {};
    for ( const [k, x] of Object.entries(v) ) out[k] = deepClone(x);
    return out;
  }
  if ( v instanceof Date ) return new Date(v);
  return v;
}
export const duplicate = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

const ID_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
export function randomID(length = 16) {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  let id = "";
  for ( const b of bytes ) id += ID_CHARS[b % ID_CHARS.length];
  return id;
}

export function getProperty(obj, key) {
  if ( !key || obj == null ) return undefined;
  if ( key in Object(obj) ) return obj[key];
  let o = obj;
  for ( const p of String(key).split(".") ) {
    if ( o == null || typeof o !== "object" ) return undefined;
    o = o[p];
  }
  return o;
}

export function hasProperty(obj, key) {
  if ( !key || obj == null ) return false;
  let o = obj;
  for ( const p of String(key).split(".") ) {
    if ( o == null || typeof o !== "object" || !(p in o) ) return false;
    o = o[p];
  }
  return true;
}

/** Set a dotted path, creating objects on the way. Returns true when the value changed. */
export function setProperty(obj, key, value) {
  const parts = String(key).split(".");
  let o = obj;
  for ( const p of parts.slice(0, -1) ) {
    if ( o[p] == null || typeof o[p] !== "object" ) o[p] = {};
    o = o[p];
  }
  const last = parts.at(-1);
  const changed = o[last] !== value;
  o[last] = value;
  return changed;
}

/** {"a.b": 1} becomes {a: {b: 1}}; nested values are expanded too. */
export function expandObject(obj) {
  const expand = v => (isPlainObject(v) ? expandObject(v) : Array.isArray(v) ? v.map(expand) : v);
  const out = {};
  for ( const [k, v] of Object.entries(obj ?? {}) ) {
    const val = expand(v);
    if ( !k.includes(".") ) {
      if ( isPlainObject(out[k]) && isPlainObject(val) ) mergeObject(out[k], val);
      else out[k] = val;
      continue;
    }
    const parts = k.split(".");
    let o = out;
    for ( const p of parts.slice(0, -1) ) {
      if ( !isPlainObject(o[p]) ) o[p] = {};
      o = o[p];
    }
    const last = parts.at(-1);
    if ( isPlainObject(o[last]) && isPlainObject(val) ) mergeObject(o[last], val);
    else o[last] = val;
  }
  return out;
}

/** {a: {b: 1}} becomes {"a.b": 1}. Arrays and empty objects are leaves. */
export function flattenObject(obj, _prefix = "", _out = {}) {
  for ( const [k, v] of Object.entries(obj ?? {}) ) {
    const key = _prefix ? `${_prefix}.${k}` : k;
    if ( isPlainObject(v) && Object.keys(v).length ) flattenObject(v, key, _out);
    else _out[key] = v;
  }
  return _out;
}

/**
 * Merge `other` into `original`. Nested objects merge; arrays and other values replace. Dotted keys are expanded.
 * With performDeletions, "-=key" deletes the key and "==key" replaces the value whole; without it they are kept as
 * keys, which is how update data carries them.
 */
export function mergeObject(original, other = {}, {insertKeys = true, insertValues = true, overwrite = true,
  recursive = true, inplace = true, performDeletions = false} = {}, _depth = 0) {
  if ( !inplace ) original = deepClone(original);
  if ( _depth === 0 ) {
    if ( Object.keys(original).some(k => k.includes(".")) ) {
      const ex = expandObject(original);
      for ( const k of Object.keys(original) ) delete original[k];
      Object.assign(original, ex);
    }
    if ( Object.keys(other ?? {}).some(k => k.includes(".")) ) other = expandObject(other);
  }
  const opts = {insertKeys, insertValues, overwrite, recursive, inplace: true, performDeletions};
  for ( const [k, v] of Object.entries(other ?? {}) ) {
    if ( performDeletions && k.startsWith("-=") ) { delete original[k.slice(2)]; continue; }
    if ( performDeletions && k.startsWith("==") ) { original[k.slice(2)] = deepClone(v); continue; }
    if ( k in original ) {
      const cur = original[k];
      if ( recursive && isPlainObject(cur) && isPlainObject(v) ) mergeObject(cur, v, opts, _depth + 1);
      else if ( overwrite ) original[k] = deepClone(v);
    }
    else if ( isPlainObject(v) ) {
      if ( insertKeys || insertValues ) original[k] = mergeObject({}, v, {...opts, insertKeys: true}, _depth + 1);
    }
    else if ( insertKeys ) original[k] = deepClone(v);
  }
  return original;
}

export function objectsEqual(a, b) {
  if ( a === b ) return true;
  if ( typeof a !== typeof b || a === null || b === null || typeof a !== "object" ) return false;
  if ( Array.isArray(a) !== Array.isArray(b) ) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  if ( ka.length !== kb.length ) return false;
  return ka.every(k => objectsEqual(a[k], b[k]));
}

/** The parts of `other` that differ from `original`. */
export function diffObject(original, other, {inner = false, deletionKeys = false} = {}) {
  const out = {};
  for ( const [k, v] of Object.entries(other ?? {}) ) {
    if ( k.startsWith("-=") ) {
      if ( deletionKeys && original && (k.slice(2) in original) ) out[k] = v;
      continue;
    }
    if ( k.startsWith("==") ) { out[k] = deepClone(v); continue; }
    if ( !(k in (original ?? {})) ) { if ( !inner ) out[k] = deepClone(v); continue; }
    const cur = original[k];
    if ( isPlainObject(cur) && isPlainObject(v) ) {
      const d = diffObject(cur, v, {inner, deletionKeys});
      if ( Object.keys(d).length ) out[k] = d;
    }
    else if ( !objectsEqual(cur, v) ) out[k] = deepClone(v);
  }
  return out;
}

export const isEmpty = v => v == null || (Array.isArray(v) ? !v.length : typeof v === "object" ? !Object.keys(v).length : v === "");

export function isSubclass(cls, parent) {
  return cls === parent || (typeof cls === "function" && cls.prototype instanceof parent);
}

export function debounce(fn, ms) {
  let t = null;
  return function debounced(...args) {
    clearTimeout(t);
    t = setTimeout(() => fn.apply(this, args), ms);
  };
}

/** Paths are served from the app's own origin. */
export const getRoute = path => `/${String(path).replace(/^\/+/, "")}`;

export function escapeHTML(s) {
  return String(s ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

export const sleep = ms => new Promise(r => setTimeout(r, ms));

export {isPlainObject};
