/**
 * The settings windows for the WoDX stand-in, as Foundry's documented ones:
 *  - SettingsConfig: every setting registered with config: true, grouped by the core, the system and each module, each
 *    shown by its type (a box to tick, a number or a slider for a range, a choice, a text, a file path, a colour), with
 *    the module menus (registerMenu) as buttons that open their windows; saving asks to reload when a changed setting
 *    requires it;
 *  - ModuleManagement: each module on or off, with what it needs, written to the world's activeModules and applied
 *    on the next start;
 *  - ControlsConfig: every key action with its keys, which can be changed or put back;
 *  - ToursManagement: the tours, to start or start again.
 * Written for WoDX from Foundry's documented API; no Foundry source, styles or art were used.
 */
import {ApplicationV2, DialogV2} from "./apps.mjs";
import {escapeHTML, deepClone} from "./utils.mjs";
import {bindingLabel} from "./keybindings.mjs";

const localize = s => globalThis.game?.i18n?.localize?.(s) ?? s;
const isGM = () => !!globalThis.game?.user?.isGM;

/** What kind of input a setting takes, from its type (a class, a data field, or a data field class). */
export function settingKind(cfg) {
  const t = cfg.type;
  const name = typeof t === "function" ? t.name : t?.constructor?.name ?? "";
  if ( cfg.choices || t?.choices ) return "choices";
  if ( t === Boolean || name === "BooleanField" ) return "boolean";
  if ( t === Number || name === "NumberField" ) return cfg.range || (t?.min !== undefined && t?.max !== undefined) ? "range" : "number";
  if ( name === "ColorField" ) return "color";
  if ( cfg.filePicker || name === "FilePathField" ) return "file";
  if ( t === String || name === "StringField" || name === "HTMLField" ) return "string";
  return "other";
}

/** The settings a person can see in the window: config: true, and world ones only for the Storyteller. */
function configSettings() {
  const out = [];
  for ( const cfg of globalThis.game?.settings?.settings?.values?.() ?? [] ) {
    if ( !cfg.config ) continue;
    if ( cfg.scope === "world" && !isGM() ) continue;
    out.push(cfg);
  }
  return out;
}

/** The heading a namespace's settings sit under. */
function groupLabel(ns) {
  const g = globalThis.game;
  if ( ns === "core" ) return "Core";
  if ( ns === g?.system?.id ) return g.system.title ?? ns;
  return g?.modules?.get(ns)?.title ?? ns;
}

/** Enter in a window's search box searches; it does not save and close the form. */
function searchEnterStays(el) {
  el.addEventListener("keydown", ev => { if ( ev.key === "Enter" && ev.target?.name === "__search" ) ev.preventDefault(); });
}

export class SettingsConfig extends ApplicationV2 {
  static DEFAULT_OPTIONS = {id: "settings-config", classes: ["settings-config", "wodx-form"], tag: "form",
    window: {title: "Configure Settings", icon: "fa-solid fa-gears", resizable: true}, position: {width: 640, height: 680},
    form: {handler: SettingsConfig.#onSubmit, closeOnSubmit: true}};

  async _renderHTML() {
    const s = globalThis.game.settings;
    const groups = new Map();
    for ( const cfg of configSettings() ) {
      if ( !groups.has(cfg.namespace) ) groups.set(cfg.namespace, {settings: [], menus: []});
      groups.get(cfg.namespace).settings.push(cfg);
    }
    for ( const [key, menu] of s.menus ?? [] ) {
      const ns = key.split(".")[0];
      if ( menu.restricted && !isGM() ) continue;
      if ( !groups.has(ns) ) groups.set(ns, {settings: [], menus: []});
      groups.get(ns).menus.push({key, ...menu});
    }
    const order = [...groups.keys()].sort((a, b) => (a === "core" ? -1 : b === "core" ? 1 : a === globalThis.game.system.id ? -1 : b === globalThis.game.system.id ? 1 : groupLabel(a).localeCompare(groupLabel(b))));
    const q = (this._query ?? "").trim().toLowerCase();
    const matches = cfg => !q || `${localize(cfg.name ?? "")} ${localize(cfg.hint ?? "")} ${cfg.id}`.toLowerCase().includes(q);
    const field = cfg => {
      const value = s.get(cfg.namespace, cfg.key);
      const id = `${this.id}-${cfg.id.replace(/[^a-z0-9_-]/gi, "_")}`;
      const name = escapeHTML(cfg.id);
      const kind = settingKind(cfg);
      const t = cfg.type;
      let input;
      switch ( kind ) {
        case "boolean": input = `<input type="checkbox" id="${id}" name="${name}" data-dtype="Boolean"${value ? " checked" : ""}>`; break;
        case "range": {
          const r = cfg.range ?? {min: t.min, max: t.max, step: t.step};
          input = `<input type="range" id="${id}" name="${name}" data-dtype="Number" min="${r.min}" max="${r.max}" step="${r.step ?? 1}" value="${escapeHTML(value)}"><output for="${id}">${escapeHTML(value)}</output>`;
          break;
        }
        case "number": input = `<input type="number" id="${id}" name="${name}" data-dtype="Number" value="${escapeHTML(value ?? "")}">`; break;
        case "choices": {
          const choices = typeof cfg.choices === "function" ? cfg.choices() : (cfg.choices ?? t?.choices ?? {});
          const list = Array.isArray(choices) ? Object.fromEntries(choices.map(c => [c, c])) : choices;
          input = `<select id="${id}" name="${name}">${Object.entries(list).map(([k, v]) => `<option value="${escapeHTML(k)}"${String(k) === String(value) ? " selected" : ""}>${escapeHTML(localize(v?.label ?? v))}</option>`).join("")}</select>`;
          break;
        }
        case "color": input = `<input type="color" id="${id}" name="${name}" value="${escapeHTML(value || "#000000")}">`; break;
        case "file": input = `<input type="text" id="${id}" name="${name}" value="${escapeHTML(value ?? "")}" data-file-picker="${escapeHTML(cfg.filePicker ?? "any")}" placeholder="A path in the data folder">`; break;
        case "string": input = `<input type="text" id="${id}" name="${name}" value="${escapeHTML(value ?? "")}">`; break;
        default: input = `<input type="text" id="${id}" name="${name}" value="${escapeHTML(typeof value === "object" ? JSON.stringify(value) : value ?? "")}" data-dtype="JSON" readonly>`;
      }
      return `<div class="form-group setting" data-setting-id="${name}" data-kind="${kind}"><label for="${id}">${escapeHTML(localize(cfg.name ?? cfg.key))}${cfg.requiresReload ? ' <i class="fa-solid fa-rotate" data-tooltip="Needs a reload" aria-label="needs a reload"></i>' : ""}</label>
        <div class="form-fields">${input}</div>${cfg.hint ? `<p class="hint">${escapeHTML(localize(cfg.hint))}</p>` : ""}</div>`;
    };
    const menu = m => `<div class="form-group submenu" data-menu="${escapeHTML(m.key)}"><label>${escapeHTML(localize(m.name ?? ""))}</label>
      <button type="button" data-action="openMenu" data-key="${escapeHTML(m.key)}"><i class="${escapeHTML(m.icon ?? "fa-solid fa-bars")}"></i> ${escapeHTML(localize(m.label ?? m.name ?? "Open"))}</button>
      ${m.hint ? `<p class="hint">${escapeHTML(localize(m.hint))}</p>` : ""}</div>`;
    const sections = order.map(ns => {
      const g = groups.get(ns);
      const settings = g.settings.filter(matches), menus = g.menus.filter(m => !q || `${localize(m.name ?? "")} ${localize(m.label ?? "")}`.toLowerCase().includes(q));
      if ( !settings.length && !menus.length ) return "";
      return `<section class="category" data-category="${escapeHTML(ns)}"><h2 class="border">${escapeHTML(groupLabel(ns))}</h2>${menus.map(menu).join("")}${settings.map(field).join("")}</section>`;
    }).join("");
    const count = configSettings().length;
    return `<div class="settings-search flexrow"><input type="search" name="__search" value="${escapeHTML(this._query ?? "")}" placeholder="Search ${count} settings" aria-label="Search settings"></div>
      <div class="settings-list scrollable">${sections || "<p class='empty'>Nothing matches.</p>"}</div>
      <footer class="form-footer"><button type="button" data-action="resetDefaults"><i class="fa-solid fa-rotate-left"></i> Reset Defaults</button>
        <button type="submit" class="default"><i class="fa-solid fa-floppy-disk"></i> Save Changes</button></footer>`;
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const el = this._element;
    // Older modules listen for renderSettingsConfig with the form; the hook fires from the render cycle already
    if ( el.dataset.wired ) return;
    el.dataset.wired = "1";
    searchEnterStays(el);
    el.addEventListener("input", ev => {
      if ( ev.target.type === "range" ) { const out = ev.target.parentElement.querySelector("output"); if ( out ) out.textContent = ev.target.value; }
      if ( ev.target.name !== "__search" ) return;
      this._query = ev.target.value;
      clearTimeout(this._t);
      this._t = setTimeout(async () => {
        // Keep what was typed in the boxes while the list is filtered
        this._pending = {...(this._pending ?? {}), ...this._readForm()};
        await this.render();
        for ( const [k, v] of Object.entries(this._pending) ) {
          const input = this._element?.querySelector(`[name="${CSS.escape(k)}"]`);
          if ( !input ) continue;
          if ( input.type === "checkbox" ) input.checked = !!v; else input.value = v;
        }
        this._element?.querySelector("input[name=__search]")?.focus();
      }, 200);
    });
  }

  async _onClickAction(event, target) {
    const a = target.dataset.action;
    if ( a === "openMenu" ) {
      event.preventDefault();
      const m = globalThis.game.settings.menus.get(target.dataset.key);
      if ( !m?.type ) return;
      const app = new m.type();
      return app.render?.(true);
    }
    if ( a === "resetDefaults" ) {
      event.preventDefault();
      for ( const input of this._element.querySelectorAll("[data-setting-id] [name]") ) {
        const cfg = globalThis.game.settings.settings.get(input.name);
        if ( !cfg ) continue;
        const d = cfg.default;
        if ( input.type === "checkbox" ) input.checked = !!d; else input.value = d ?? "";
      }
      return;
    }
    return super._onClickAction(event, target);
  }

  /** The values in the form now, by setting id. */
  _readForm() {
    const out = {};
    for ( const input of this._element?.querySelectorAll("[data-setting-id] [name]") ?? [] ) {
      if ( input.name === "__search" || input.readOnly ) continue;
      out[input.name] = input.type === "checkbox" ? input.checked : input.value;
    }
    return out;
  }

  static async #onSubmit(event, form) {
    const s = globalThis.game.settings;
    const values = {...(this._pending ?? {}), ...this._readForm()};
    let reload = false, world = false;
    for ( const [id, raw] of Object.entries(values) ) {
      const cfg = s.settings.get(id);
      if ( !cfg ) continue;
      const kind = settingKind(cfg);
      let v = raw;
      if ( kind === "number" || kind === "range" ) v = raw === "" ? null : Number(raw);
      else if ( cfg.type === Number && kind === "choices" ) v = Number(raw);
      const before = s.get(cfg.namespace, cfg.key);
      if ( JSON.stringify(before) === JSON.stringify(v) ) continue;
      await s.set(cfg.namespace, cfg.key, v);
      if ( cfg.requiresReload ) { reload = true; world ||= cfg.scope === "world"; }
    }
    if ( reload ) await SettingsConfig.reloadConfirm({world});
  }

  /** Ask to reload now, as Foundry does after a change that needs one. */
  static async reloadConfirm({world = false} = {}) {
    const ok = await DialogV2.confirm({window: {title: "Reload Application?"}, rejectClose: false,
      content: `<p>Some of the changed settings take effect only after the app reloads${world ? " (they are the world's, for everyone)" : ""}. Reload now?</p>`});
    if ( ok ) globalThis.foundry.utils.debouncedReload();
    return ok;
  }
}

/* ------------------------------------------------------------------ */
/*  Modules                                                            */
/* ------------------------------------------------------------------ */

export class ModuleManagement extends ApplicationV2 {
  static DEFAULT_OPTIONS = {id: "module-management", classes: ["module-management", "wodx-form"], tag: "form",
    window: {title: "Manage Modules", icon: "fa-solid fa-cubes", resizable: true}, position: {width: 560, height: 640},
    form: {handler: ModuleManagement.#onSubmit, closeOnSubmit: true}};

  /** The modules the app has, with the state chosen in this window (not saved yet). */
  get modules() { return [...(globalThis.game?.modules?.values?.() ?? [])].sort((a, b) => String(a.title ?? a.id).localeCompare(String(b.title ?? b.id))); }

  async _renderHTML() {
    // What is saved for the next start (world.json activeModules), which may differ from what runs now
    const saved = globalThis.game?.world?.activeModules;
    const chosen = this._chosen ??= Object.fromEntries(this.modules.map(m => [m.id, Array.isArray(saved) ? saved.includes(m.id) : !!m.active]));
    const q = (this._query ?? "").trim().toLowerCase();
    const row = m => {
      const req = (m.relationships?.requires ?? []).map(r => r.id ?? r);
      const missing = req.filter(r => !chosen[r]);
      const neededBy = this.modules.filter(o => chosen[o.id] && (o.relationships?.requires ?? []).some(r => (r.id ?? r) === m.id)).map(o => o.title ?? o.id);
      const warn = chosen[m.id] && missing.length ? `<p class="warning"><i class="fa-solid fa-triangle-exclamation"></i> Needs ${missing.map(id => escapeHTML(globalThis.game.modules.get(id)?.title ?? id)).join(", ")}, which is off.</p>` : "";
      const warn2 = !chosen[m.id] && neededBy.length ? `<p class="warning"><i class="fa-solid fa-triangle-exclamation"></i> ${neededBy.map(escapeHTML).join(", ")} need${neededBy.length === 1 ? "s" : ""} this module.</p>` : "";
      return `<li class="package" data-module-id="${escapeHTML(m.id)}"><label class="package-title"><input type="checkbox" name="${escapeHTML(m.id)}"${chosen[m.id] ? " checked" : ""}> ${escapeHTML(m.title ?? m.id)} <span class="version">${escapeHTML(m.version ?? "")}</span></label>
        ${req.length ? `<p class="hint">Needs: ${req.map(id => escapeHTML(globalThis.game.modules.get(id)?.title ?? id)).join(", ")}</p>` : ""}${warn}${warn2}</li>`;
    };
    const list = this.modules.filter(m => !q || `${m.title ?? ""} ${m.id}`.toLowerCase().includes(q));
    const savedList = Array.isArray(saved) ? saved : this.modules.filter(m => m.active).map(m => m.id);
    const changed = this.modules.filter(m => savedList.includes(m.id) !== !!chosen[m.id]).length;
    return `<div class="flexrow"><input type="search" name="__search" value="${escapeHTML(this._query ?? "")}" placeholder="Search modules" aria-label="Search modules">
        <button type="button" data-action="allOn">All on</button><button type="button" data-action="allOff">All off</button></div>
      <ol class="package-list scrollable">${list.map(row).join("")}</ol>
      <p class="hint">${changed ? `${changed} change${changed === 1 ? "" : "s"} not saved yet. ` : ""}The modules on or off apply when the app starts again.</p>
      <footer class="form-footer"><button type="submit" class="default"><i class="fa-solid fa-floppy-disk"></i> Save Module Settings</button></footer>`;
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const el = this._element;
    if ( el.dataset.wired ) return;
    el.dataset.wired = "1";
    searchEnterStays(el);
    el.addEventListener("change", ev => {
      if ( ev.target.type !== "checkbox" ) return;
      this._chosen[ev.target.name] = ev.target.checked;
      this.render();
    });
    el.addEventListener("input", ev => {
      if ( ev.target.name !== "__search" ) return;
      this._query = ev.target.value;
      clearTimeout(this._t);
      this._t = setTimeout(async () => { await this.render(); this._element?.querySelector("input[name=__search]")?.focus(); }, 150);
    });
  }

  async _onClickAction(event, target) {
    const a = target.dataset.action;
    if ( a === "allOn" || a === "allOff" ) {
      event.preventDefault();
      for ( const m of this.modules ) this._chosen[m.id] = a === "allOn";
      return this.render();
    }
    return super._onClickAction(event, target);
  }

  /** Save the choice in the world's activeModules (world.json); it applies on the next start. */
  static async #onSubmit() {
    const on = this.modules.filter(m => this._chosen[m.id]).map(m => m.id);
    const saved = globalThis.game?.world?.activeModules;
    const savedList = Array.isArray(saved) ? saved : this.modules.filter(m => m.active).map(m => m.id);
    const changed = this.modules.some(m => savedList.includes(m.id) !== !!this._chosen[m.id]);
    if ( !changed ) return;
    // Every module a module on needs: warn, but save as chosen (Foundry asks the same)
    const missing = [];
    for ( const id of on ) for ( const r of globalThis.game.modules.get(id)?.relationships?.requires ?? [] ) if ( !on.includes(r.id ?? r) ) missing.push(`${id} needs ${r.id ?? r}`);
    if ( missing.length ) {
      const go = await DialogV2.confirm({window: {title: "Modules that need others"}, rejectClose: false,
        content: `<p>Some modules on need a module that is off:</p><ul>${missing.map(m => `<li>${escapeHTML(m)}</li>`).join("")}</ul><p>Save anyway? They stay idle without it.</p>`});
      if ( !go ) return;
    }
    await ModuleManagement.saveActive(on);
    const reload = await DialogV2.confirm({window: {title: "Reload Application?"}, rejectClose: false,
      content: "<p>The module choice is saved and applies when the app starts again. Reload now?</p>"});
    if ( reload ) globalThis.foundry.utils.debouncedReload();
  }

  /** Write the active modules into world.json, in the app's world folder. */
  static async saveActive(ids) {
    const g = globalThis.game;
    const world = {...deepClone(g.world), activeModules: [...ids]};
    delete world.system;
    await g.wodxStandIn.flush();
    const store = g.wodxStandIn.store;
    const {files} = (await store.load()) ?? {};
    const saved = {...(files?.["world.json"] ?? {}), activeModules: [...ids]};
    await store.save({"world.json": saved});
    g.world.activeModules = [...ids];
    globalThis.Hooks?.callAll?.("wodxModulesSaved", ids, world);
    return saved;
  }
}

/* ------------------------------------------------------------------ */
/*  Controls                                                           */
/* ------------------------------------------------------------------ */

export class ControlsConfig extends ApplicationV2 {
  static DEFAULT_OPTIONS = {id: "controls-config", classes: ["controls-config", "wodx-form"], window: {title: "Configure Controls", icon: "fa-solid fa-gamepad", resizable: true},
    position: {width: 560, height: 600}};

  async _renderHTML() {
    const kb = globalThis.game.keybindings;
    const groups = new Map();
    for ( const cfg of kb.actions.values() ) {
      if ( cfg.restricted && !isGM() ) continue;
      if ( !groups.has(cfg.namespace) ) groups.set(cfg.namespace, []);
      groups.get(cfg.namespace).push(cfg);
    }
    const row = cfg => {
      const keys = kb.get(cfg.namespace, cfg.action);
      const id = `${cfg.namespace}.${cfg.action}`;
      return `<li class="action" data-action-id="${escapeHTML(id)}"><div class="action-name">${escapeHTML(localize(cfg.name))}${cfg.hint ? `<p class="hint">${escapeHTML(localize(cfg.hint))}</p>` : ""}</div>
        <div class="action-keys">${keys.length ? keys.map(b => `<kbd>${escapeHTML(bindingLabel(b))}</kbd>`).join(" ") : '<span class="hint">no key</span>'}
          <button type="button" data-action="record" data-id="${escapeHTML(id)}" data-tooltip="Press the keys to use" aria-label="Set keys"><i class="fa-solid fa-keyboard"></i></button>
          <button type="button" data-action="clear" data-id="${escapeHTML(id)}" data-tooltip="Back to the default" aria-label="Default keys"><i class="fa-solid fa-rotate-left"></i></button></div></li>`;
    };
    return `<p class="hint">${this._recording ? `<strong>Press the keys for ${escapeHTML(this._recording)}</strong> (Escape to stop).` : "Set an action's keys with the keyboard button."}</p>
      <div class="scrollable">${[...groups].map(([ns, list]) => `<section><h2 class="border">${escapeHTML(groupLabel(ns))}</h2><ol class="action-list">${list.map(row).join("")}</ol></section>`).join("") || "<p>No key actions.</p>"}</div>`;
  }

  async _onClickAction(event, target) {
    const a = target.dataset.action, id = target.dataset.id;
    if ( a === "record" ) { event.preventDefault(); return this._record(id); }
    if ( a === "clear" ) {
      event.preventDefault();
      const [ns, ...rest] = id.split(".");
      await globalThis.game.keybindings.resetDefaults(ns, rest.join("."));
      return this.render();
    }
    return super._onClickAction(event, target);
  }

  /** The next key pressed (with its modifiers) becomes the action's key. */
  async _record(id) {
    // One recording at a time, and none once the window is shut (_onClose stops it)
    this._stopRecording();
    this._recording = id;
    await this.render();
    const MOD_CODES = ["ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight", "AltLeft", "AltRight", "MetaLeft", "MetaRight"];
    const on = async ev => {
      if ( MOD_CODES.includes(ev.code) ) return;
      ev.preventDefault(); ev.stopPropagation();
      this._stopRecording();
      if ( ev.code !== "Escape" ) {
        const modifiers = [ev.ctrlKey || ev.metaKey ? "Control" : null, ev.shiftKey ? "Shift" : null, ev.altKey ? "Alt" : null].filter(Boolean);
        const [ns, ...rest] = id.split(".");
        await globalThis.game.keybindings.set(ns, rest.join("."), [{key: ev.code, modifiers}]);
      }
      if ( this.rendered ) this.render();
    };
    window.addEventListener("keydown", on, true);
    this._recorder = on;
  }

  _stopRecording() {
    if ( this._recorder ) window.removeEventListener("keydown", this._recorder, true);
    this._recorder = null;
    this._recording = null;
  }

  _onClose(options) {
    this._stopRecording();
    super._onClose(options);
  }
}

/* ------------------------------------------------------------------ */
/*  Tours                                                              */
/* ------------------------------------------------------------------ */

export class ToursManagement extends ApplicationV2 {
  static DEFAULT_OPTIONS = {id: "tours-management", classes: ["tours-management", "wodx-form"], window: {title: "Tours", icon: "fa-solid fa-person-hiking"},
    position: {width: 460}};
  async _renderHTML() {
    const tours = [...(globalThis.game?.tours?.values?.() ?? [])];
    const label = {unstarted: "Not started", "in-progress": "Under way", completed: "Done"};
    return `<ol class="tour-list">${tours.map(t => `<li class="tour" data-tour="${escapeHTML(t.key)}"><div><strong>${escapeHTML(t.title)}</strong>${t.description ? `<p class="hint">${escapeHTML(t.description)}</p>` : ""}</div>
      <span class="status ${escapeHTML(t.status)}">${label[t.status] ?? t.status}</span>
      <button type="button" data-action="play" data-tour="${escapeHTML(t.key)}"><i class="fa-solid fa-play"></i> ${t.status === "completed" ? "Again" : "Start"}</button></li>`).join("") || "<li>No tours.</li>"}</ol>`;
  }
  async _onClickAction(event, target) {
    if ( target.dataset.action === "play" ) {
      event.preventDefault();
      const t = globalThis.game.tours.get(target.dataset.tour);
      await this.close();
      if ( t?.status === "completed" ) await t.reset();
      return t?.start();
    }
    return super._onClickAction(event, target);
  }
}
