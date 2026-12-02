/**
 * Handlebars for the WoDX stand-in: loadTemplates, getTemplate and renderTemplate (templates are fetched by their
 * package path, compiled once and registered as partials under that path), and the helpers Foundry provides to
 * every template (localize, selectOptions, editor, checked and the rest). Handlebars itself is the npm package,
 * loaded as a global script. Written for WoDX from Foundry's documented API; no Foundry source was used.
 */
import {escapeHTML, getProperty} from "./utils.mjs";

const cache = new Map();
const H = () => globalThis.Handlebars;
const RUNTIME_OPTIONS = {allowProtoMethodsByDefault: true, allowProtoPropertiesByDefault: true};

const urlFor = path => (/^[a-z]+:/i.test(path) || path.startsWith("/") ? path : `/${path}`);

/** Fetch, compile and register one template (as a partial named by its path, and by `id` when given). */
export async function getTemplate(path, id) {
  if ( !cache.has(path) ) {
    cache.set(path, (async () => {
      const res = await fetch(urlFor(path));
      if ( !res.ok ) throw new Error(`Failed to load template ${path}: ${res.status}`);
      const src = await res.text();
      const compiled = H().compile(src, {preventIndent: true});
      H().registerPartial(path, compiled);
      return compiled;
    })());
  }
  try {
    const compiled = await cache.get(path);
    if ( id ) H().registerPartial(id, compiled);
    return compiled;
  } catch (err) {
    cache.delete(path);
    throw err;
  }
}

/** Load many templates: a list of paths, or {partialName: path}. */
export async function loadTemplates(paths) {
  if ( Array.isArray(paths) ) return Promise.all(paths.map(p => getTemplate(p)));
  return Promise.all(Object.entries(paths ?? {}).map(([id, p]) => getTemplate(p, id)));
}

export async function renderTemplate(path, data = {}) {
  const t = await getTemplate(path);
  return t(data ?? {}, RUNTIME_OPTIONS);
}

/* Foundry's built-in helpers */

const hashOf = options => options?.hash ?? {};
const localize = s => globalThis.game?.i18n?.localize(s) ?? s;

/** The <option> list for a <select>. */
export function selectOptions(choices, options) {
  const {selected = null, blank = null, sort = false, nameAttr, valueAttr, labelAttr, inverted = false, localize: loc = false} = hashOf(options);
  const sel = new Set((Array.isArray(selected) ? selected : [selected]).map(v => String(v)));
  const vKey = valueAttr ?? nameAttr ?? "value";
  const lKey = labelAttr ?? "label";
  let list = [];
  if ( Array.isArray(choices) ) {
    for ( const c of choices ) {
      if ( c !== null && typeof c === "object" ) list.push({value: c[vKey], label: c[lKey], group: c.group, disabled: c.disabled, selected: c.selected});
      else list.push({value: c, label: c});
    }
  } else if ( choices && typeof choices === "object" ) {
    for ( const [k, v] of Object.entries(choices) ) {
      if ( v !== null && typeof v === "object" ) list.push({value: v[vKey] ?? k, label: v[lKey], group: v.group, disabled: v.disabled, selected: v.selected});
      else if ( inverted ) list.push({value: v, label: k});
      else list.push({value: k, label: v});
    }
  }
  for ( const o of list ) o.label = loc ? localize(String(o.label ?? "")) : String(o.label ?? "");
  if ( sort ) list.sort((a, b) => a.label.localeCompare(b.label));
  const opt = o => `<option value="${escapeHTML(String(o.value ?? ""))}"${o.selected || sel.has(String(o.value)) ? " selected" : ""}${o.disabled ? " disabled" : ""}>${escapeHTML(o.label)}</option>`;
  let html = "";
  if ( blank !== null && blank !== undefined && blank !== false ) html += `<option value="">${escapeHTML(loc ? localize(String(blank)) : String(blank))}</option>`;
  const groups = new Map();
  for ( const o of list ) {
    if ( !o.group ) { html += opt(o); continue; }
    if ( !groups.has(o.group) ) groups.set(o.group, []);
    groups.get(o.group).push(o);
  }
  for ( const [g, os] of groups ) html += `<optgroup label="${escapeHTML(loc ? localize(g) : g)}">${os.map(opt).join("")}</optgroup>`;
  return new (H().SafeString)(html);
}

function editor(content, options) {
  const {target, button = false, editable = true, owner, class: cls = ""} = hashOf(options);
  const canEdit = editable !== false;
  let html = `<div class="editor${cls ? ` ${cls}` : ""}"><div class="editor-content" data-edit="${escapeHTML(String(target ?? ""))}">${content ?? ""}</div>`;
  if ( button && canEdit ) html += `<a class="editor-edit"><i class="fa-solid fa-edit"></i></a>`;
  html += "</div>";
  return new (H().SafeString)(html);
}

export function registerFoundryHelpers() {
  const hb = H();
  const helpers = {
    localize(key, options) {
      const data = hashOf(options);
      return Object.keys(data).length ? globalThis.game.i18n.format(key, data) : localize(key);
    },
    selectOptions,
    editor,
    checked: v => (v ? "checked" : ""),
    disabled: v => (v ? "disabled" : ""),
    concat: (...args) => args.slice(0, -1).join(""),
    eq: (a, b) => a === b,
    ne: (a, b) => a !== b,
    lt: (a, b) => a < b,
    lte: (a, b) => a <= b,
    gt: (a, b) => a > b,
    gte: (a, b) => a >= b,
    and: (...args) => args.slice(0, -1).every(Boolean),
    or: (...args) => args.slice(0, -1).some(Boolean),
    not: v => !v,
    ifThen: (cond, a, b) => (cond ? a : b),
    json: v => JSON.stringify(v),
    object: options => hashOf(options),
    numberFormat(value, options) {
      const {decimals = 0, sign = false} = hashOf(options);
      const n = Number(value ?? 0);
      const s = n.toFixed(decimals);
      return sign && n >= 0 ? `+${s}` : s;
    },
    timeSince: t => {
      const s = Math.round((Date.now() - new Date(t).getTime()) / 1000);
      return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : `${Math.round(s / 3600)}h ago`;
    },
    select(selected, options) {
      const html = options.fn(this);
      const v = escapeHTML(String(selected ?? ""));
      return html.replace(new RegExp(`(value=["']${v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'])`), "$1 selected");
    },
    radioBoxes(name, choices, options) {
      const {checked = null, localize: loc = false} = hashOf(options);
      let html = "";
      for ( const [k, label] of Object.entries(choices ?? {}) ) {
        const l = loc ? localize(label) : label;
        html += `<label class="checkbox"><input type="radio" name="${escapeHTML(name)}" value="${escapeHTML(k)}"${String(checked) === k ? " checked" : ""}> ${escapeHTML(l)}</label>`;
      }
      return new (hb.SafeString)(html);
    },
    filePicker(options) {
      const {type, target} = hashOf(options);
      return new (hb.SafeString)(`<button type="button" class="file-picker" data-type="${escapeHTML(type ?? "")}" data-target="${escapeHTML(target ?? "")}" title="Browse Files" tabindex="-1"><i class="fa-solid fa-file-import fa-fw"></i></button>`);
    },
    numberInput(value, options) {
      const {name, step = "any", min, max, class: cls = ""} = hashOf(options);
      return new (hb.SafeString)(`<input type="number" name="${escapeHTML(name ?? "")}" value="${escapeHTML(String(value ?? ""))}" step="${step}"${min !== undefined ? ` min="${min}"` : ""}${max !== undefined ? ` max="${max}"` : ""} class="${escapeHTML(cls)}">`);
    },
    getProperty: (obj, key) => getProperty(obj, key)
  };
  for ( const [name, fn] of Object.entries(helpers) ) hb.registerHelper(name, fn);
}
