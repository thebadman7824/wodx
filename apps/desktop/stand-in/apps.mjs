/**
 * Windows for the WoDX stand-in: ApplicationV2 with the Handlebars mixin, DocumentSheetV2 / ActorSheetV2 /
 * ItemSheetV2 and DialogV2, the older Application / FormApplication / Dialog / DocumentSheet classes, tabs, drag and
 * drop, form reading (FormDataExtended), the <prose-mirror> text editor element and the sheet registry. Windows are
 * plain DOM inside the page, each with a title bar that drags and a close button. Written for WoDX from Foundry's
 * documented API (render cycle, options, actions, parts); no Foundry source or CSS was used.
 */
import {deepClone, mergeObject, expandObject, getProperty, escapeHTML} from "./utils.mjs";
import {renderTemplate, loadTemplates} from "./templates.mjs";

const jq = el => (globalThis.jQuery ? globalThis.jQuery(el) : el);
const unjq = el => (el && el.jquery ? el[0] : el);
const localize = s => globalThis.game?.i18n?.localize(s) ?? s;
const hooks = () => globalThis.Hooks;

let zTop = 100;
const nextZ = () => ++zTop;

/** The page element windows are drawn into. */
function layer() {
  let el = document.getElementById("wodx-windows");
  if ( !el ) {
    el = document.createElement("div");
    el.id = "wodx-windows";
    document.body.append(el);
  }
  return el;
}

/** Make a window's title bar drag the window. */
function makeDraggable(app, handle) {
  handle.addEventListener("pointerdown", ev => {
    if ( ev.button !== 0 || ev.target.closest("button, a, [data-action]") ) return;
    const start = {x: ev.clientX, y: ev.clientY, left: app.position.left ?? 0, top: app.position.top ?? 0};
    const move = e => app.setPosition({left: start.left + e.clientX - start.x, top: start.top + e.clientY - start.y});
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    app.bringToFront?.() ?? app.bringToTop?.();
  });
}

const MIN_SIZE = {width: 200, height: 120};

/** Keep a window inside the page: never larger than the page, and moved back in when any edge would leave it. */
export function keepOnScreen(p, el = null) {
  const vw = window.innerWidth, vh = window.innerHeight;
  if ( typeof p.width === "number" ) p.width = Math.min(Math.max(p.width, MIN_SIZE.width), vw);
  if ( typeof p.height === "number" ) p.height = Math.min(Math.max(p.height, MIN_SIZE.height), vh);
  const r = el?.getBoundingClientRect?.();
  const w = typeof p.width === "number" ? p.width : (r?.width ?? 0);
  const h = typeof p.height === "number" ? p.height : (r?.height ?? 0);
  if ( typeof p.left === "number" ) p.left = Math.round(Math.min(Math.max(p.left, 0), Math.max(0, vw - w)));
  if ( typeof p.top === "number" ) p.top = Math.round(Math.min(Math.max(p.top, 0), Math.max(0, vh - h)));
  return p;
}

/** A corner handle that resizes the window by dragging. */
function makeResizable(app, el) {
  const handle = document.createElement("div");
  handle.className = "window-resize-handle";
  handle.setAttribute("aria-hidden", "true");
  handle.addEventListener("pointerdown", ev => {
    if ( ev.button !== 0 ) return;
    ev.preventDefault();
    ev.stopPropagation();
    const r = el.getBoundingClientRect();
    const start = {x: ev.clientX, y: ev.clientY, width: r.width, height: r.height};
    const move = e => app.setPosition({width: Math.round(start.width + e.clientX - start.x), height: Math.round(start.height + e.clientY - start.y)});
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  });
  el.append(handle);
}

/** Double-clicking a title bar folds the window to its title bar and back, as in Foundry. */
function makeMinimizable(app, header) {
  header.addEventListener("dblclick", ev => {
    if ( ev.target.closest("button, a, [data-action]") ) return;
    return app.minimized ? app.maximize() : app.minimize();
  });
}

/** Fold a window to its title bar, or open it again. */
async function fold(app, el, minimize) {
  if ( !el || app._minimized === minimize ) return;
  app._minimized = minimize;
  el.classList.toggle("minimized", minimize);
  if ( minimize ) {
    app._unfolded = {width: app.position.width, height: app.position.height};
    el.style.height = "";
    el.style.width = `${Math.min(el.getBoundingClientRect().width, 300)}px`;
  } else {
    el.style.width = "";
    app.setPosition(app._unfolded ?? {});
  }
}

/* Windows stay reachable when the app window shrinks */
let watchingScreen = false;
function watchScreen() {
  if ( watchingScreen || typeof window === "undefined" ) return;
  watchingScreen = true;
  window.addEventListener("resize", () => {
    for ( const app of [...instances.values(), ...Object.values(v1Windows)] ) if ( app.rendered && !app.minimized ) app.setPosition({});
  });
}

/** Turn an HTML string into one element (the first element when there are several roots). */
function htmlToElement(html) {
  const t = document.createElement("template");
  t.innerHTML = String(html).trim();
  const els = [...t.content.children];
  if ( els.length === 1 ) return els[0];
  const div = document.createElement("div");
  div.append(...t.content.childNodes);
  return div;
}

/* Form reading */

/** The named values of a form, typed as Foundry types them: numbers, booleans, editors, data-dtype. */
export class FormDataExtended extends FormData {
  constructor(form, {editors = {}, dtypes = {}, disabled = false, readonly = true} = {}) {
    super();
    this.form = form;
    this.object = {};
    this.dtypes = {...dtypes};
    const els = form ? [...(form.elements ?? []), ...form.querySelectorAll("prose-mirror[name]")] : [];
    const seen = new Set();
    for ( const el of els ) {
      const name = el.name ?? el.getAttribute?.("name");
      if ( !name || seen.has(el) ) continue;
      seen.add(el);
      if ( el.disabled && !disabled ) continue;
      if ( el.tagName === "BUTTON" || el.type === "submit" || el.type === "button" || el.type === "file" ) continue;
      const dtype = el.dataset?.dtype;
      let value;
      if ( el.type === "checkbox" ) {
        if ( el.hasAttribute("value") && el.value !== "on" && dtype !== "Boolean" ) { if ( !el.checked ) continue; value = el.value; }
        else value = el.checked;
      } else if ( el.type === "radio" ) {
        if ( !el.checked ) continue;
        value = el.value;
      } else if ( el.tagName === "SELECT" && el.multiple ) {
        value = [...el.selectedOptions].map(o => o.value);
      } else if ( el.tagName === "PROSE-MIRROR" ) {
        value = el.value;
      } else {
        value = el.value;
        if ( el.type === "number" || el.type === "range" ) value = value === "" ? null : Number(value);
      }
      if ( dtype === "Number" ) value = value === "" || value === null ? null : Number(value);
      else if ( dtype === "Boolean" ) value = value === true || value === "true";
      else if ( dtype === "JSON" ) { try { value = JSON.parse(value); } catch {} }
      if ( dtype ) this.dtypes[name] = dtype;
      this.object[name] = value;
      try { this.set(name, typeof value === "object" && value !== null ? JSON.stringify(value) : String(value)); } catch {}
    }
    for ( const [name, ed] of Object.entries(editors) ) if ( ed?.instance || ed?.mce ) this.object[name] = ed.instance?.getContent?.() ?? this.object[name];
  }
}

/* Text editor element */

/** <prose-mirror>: an always-editable rich text box holding the HTML of one field. */
export class HTMLProseMirrorElement extends (globalThis.HTMLElement ?? class {}) {
  static tagName = "prose-mirror";
  static create({name, value = "", enriched, toggled = false, collaborate = false, documentUUID} = {}) {
    const el = document.createElement(this.tagName);
    el.setAttribute("name", name);
    el._value = String(value ?? "");
    el._initial = el._value;
    el._enriched = enriched ?? el._value;
    return el;
  }
  connectedCallback() {
    if ( this._box ) return;
    this._value ??= this.getAttribute("value") ?? "";
    this._initial ??= this._value;
    this._box = document.createElement("div");
    this._box.className = "editor-content prose-mirror-box";
    this._box.contentEditable = this.disabled ? "false" : "true";
    this._box.innerHTML = this._value;
    this._box.addEventListener("input", () => { this._value = this._box.innerHTML; });
    this.append(this._box);
  }
  get name() { return this.getAttribute("name"); }
  get value() { return this._value ?? ""; }
  set value(v) { this._value = String(v ?? ""); if ( this._box ) this._box.innerHTML = this._value; }
  get disabled() { return this.hasAttribute("disabled"); }
  set disabled(v) { this.toggleAttribute("disabled", !!v); if ( this._box ) this._box.contentEditable = v ? "false" : "true"; }
  isDirty() { return this._value !== this._initial; }
}
if ( globalThis.customElements && !customElements.get("prose-mirror") ) customElements.define("prose-mirror", HTMLProseMirrorElement);

/* Tabs and drag and drop */

export class Tabs {
  constructor({navSelector, contentSelector, initial, group, callback} = {}) {
    Object.assign(this, {_navSelector: navSelector, _contentSelector: contentSelector, active: initial, group, callback});
    this._nav = null;
    this._content = null;
  }
  bind(html) {
    const root = unjq(html);
    this._nav = root?.querySelector?.(this._navSelector) ?? (root?.matches?.(this._navSelector) ? root : null);
    this._content = this._contentSelector ? (root?.querySelector?.(this._contentSelector) ?? null) : root;
    if ( !this._nav ) return;
    this._nav.addEventListener("click", ev => {
      const item = ev.target.closest("[data-tab]");
      if ( !item || !this._nav.contains(item) ) return;
      ev.preventDefault();
      this.activate(item.dataset.tab, {triggerCallback: true, event: ev});
    });
    if ( !this.active ) this.active = this._nav.querySelector("[data-tab]")?.dataset.tab;
    this.activate(this.active);
  }
  activate(tabName, {triggerCallback = false, event = null} = {}) {
    this.active = tabName;
    for ( const el of this._nav?.querySelectorAll("[data-tab]") ?? [] ) el.classList.toggle("active", el.dataset.tab === tabName);
    const scope = this._content ?? this._nav?.parentElement;
    for ( const el of scope?.querySelectorAll(".tab[data-tab]") ?? [] ) {
      if ( this.group && el.dataset.group && el.dataset.group !== this.group ) continue;
      if ( el.closest("nav") ) continue;
      el.classList.toggle("active", el.dataset.tab === tabName);
    }
    if ( triggerCallback ) this.callback?.(event, this, tabName);
  }
}

export class DragDrop {
  constructor({dragSelector = null, dropSelector = null, permissions = {}, callbacks = {}} = {}) {
    Object.assign(this, {dragSelector, dropSelector, permissions, callbacks});
  }
  static implementation = DragDrop;
  can(action, selector) { const fn = this.permissions[action]; return fn ? fn(selector) : true; }
  bind(html) {
    const root = unjq(html);
    if ( !root ) return this;
    if ( this.dragSelector && this.can("dragstart", this.dragSelector) ) {
      for ( const el of root.querySelectorAll(this.dragSelector) ) {
        el.setAttribute("draggable", "true");
        el.addEventListener("dragstart", ev => this.callbacks.dragstart?.(ev));
      }
    }
    if ( this.can("drop", this.dropSelector) ) {
      const targets = this.dropSelector ? root.querySelectorAll(this.dropSelector) : [root];
      for ( const el of targets ) {
        el.addEventListener("dragover", ev => { ev.preventDefault(); this.callbacks.dragover?.(ev); });
        el.addEventListener("drop", ev => this.callbacks.drop?.(ev));
      }
    }
    return this;
  }
}

/* ApplicationV2 */

const RENDER_STATES = Object.freeze({ERROR: -3, CLOSING: -2, CLOSED: -1, NONE: 0, RENDERING: 1, RENDERED: 2});
export const instances = new Map();
let appIds = 0;

export class ApplicationV2 {
  static BASE_APPLICATION = ApplicationV2;
  static RENDER_STATES = RENDER_STATES;
  static DEFAULT_OPTIONS = {
    id: "app-{id}", classes: [], tag: "div",
    window: {frame: true, positioned: true, title: "", icon: false, controls: [], minimizable: true, resizable: false, contentTag: "section", contentClasses: []},
    actions: {}, form: undefined, position: {}
  };
  static emittedEvents = Object.freeze(["render", "close", "position"]);

  /** This class and its parents up to ApplicationV2, child first. */
  static *inheritanceChain() {
    for ( let c = this; c && c !== Object && c !== Function.prototype; c = Object.getPrototypeOf(c) ) {
      yield c;
      if ( c === ApplicationV2 ) return;
    }
  }

  constructor(options = {}) {
    this.options = this._initializeApplicationOptions(options);
    this._id = String(this.options.id).replace("{id}", String(++appIds));
    this._state = RENDER_STATES.NONE;
    this._element = null;
    this._content = null;
    this.position = {top: null, left: null, width: "auto", height: "auto", scale: 1, zIndex: 0, ...(this.options.position ?? {})};
    this.tabGroups = {};
    for ( const [group, cfg] of Object.entries(this.constructor.TABS ?? {}) ) this.tabGroups[group] = cfg.initial ?? cfg.tabs?.[0]?.id ?? null;
  }

  /** Each class's DEFAULT_OPTIONS merged from ApplicationV2 down, then the options given. */
  _initializeApplicationOptions(options) {
    const chain = [...this.constructor.inheritanceChain()].reverse();
    const out = {};
    for ( const c of chain ) {
      if ( !Object.hasOwn(c, "DEFAULT_OPTIONS") ) continue;
      const d = c.DEFAULT_OPTIONS;
      const classes = [...(out.classes ?? []), ...(d.classes ?? [])];
      mergeObject(out, deepClone({...d, classes: undefined}), {insertKeys: true, insertValues: true});
      out.classes = classes;
    }
    const given = deepClone({...options});
    const classes = [...(out.classes ?? []), ...(options.classes ?? [])];
    delete given.classes;
    mergeObject(out, given);
    out.classes = [...new Set(classes.filter(Boolean))];
    return out;
  }

  get id() { return this._id; }
  get element() { return this._element; }
  get form() { return this._element?.tagName === "FORM" ? this._element : this._element?.querySelector("form") ?? null; }
  get classList() { return this._element?.classList; }
  get state() { return this._state; }
  get rendered() { return this._state === RENDER_STATES.RENDERED; }
  get minimized() { return !!this._minimized; }
  get title() { return localize(this.options.window?.title ?? ""); }
  get window() {
    const el = this._element;
    return {title: el?.querySelector(":scope > .window-header .window-title"), header: el?.querySelector(":scope > .window-header"),
      content: this._content, close: el?.querySelector(":scope > .window-header [data-action=close]"), icon: null, controls: null, resize: null};
  }
  get hasFrame() { return this.options.window?.frame !== false; }

  async render(options = {}, _options = {}) {
    if ( typeof options === "boolean" ) options = {..._options, force: options};
    options = {...options};
    if ( !options.force && this._state <= RENDER_STATES.NONE ) return this;
    if ( this._state === RENDER_STATES.CLOSING ) return this;
    // One draw at a time: a request while drawing waits for that draw, then draws again
    if ( this._drawing ) { await this._drawing.catch(() => {}); }
    this._drawing = this._draw(options);
    try { await this._drawing; }
    catch (err) {
      this._state = this._element ? RENDER_STATES.RENDERED : RENDER_STATES.ERROR;
      console.error(`WoDX stand-in | ${this.constructor.name} failed to render`, err);
      throw err;
    } finally { this._drawing = null; }
    return this;
  }

  /** The render cycle (private in Foundry; named so it does not clash with a sheet's own _render). */
  async _draw(options) {
    const isFirstRender = this._state <= RENDER_STATES.NONE;
    options.isFirstRender = isFirstRender;
    this._configureRenderOptions(options);
    this._state = RENDER_STATES.RENDERING;
    const context = await this._prepareContext(options);
    if ( isFirstRender ) await this._preFirstRender(context, options);
    await this._preRender(context, options);
    const result = await this._renderHTML(context, options);
    if ( isFirstRender ) {
      this._element = await this._renderFrame(options);
      this._content = this.hasFrame ? this._element.querySelector(":scope > .window-content") : this._element;
      this._attachFrameListeners();
      this._insertElement(this._element);
      instances.set(this.id, this);
    }
    this._replaceHTML(result, this._content, options);
    this._state = RENDER_STATES.RENDERED;
    if ( isFirstRender ) {
      this.setPosition(this.position);
      this.bringToFront();
      await this._onFirstRender(context, options);
    }
    await this._onRender(context, options);
    for ( const cls of [...this.constructor.inheritanceChain()].reverse() ) {
      hooks()?.callAll(`render${cls.name}`, this, this._element, context, options);
    }
    // _onRender and render hooks can add content after the first placing: keep the grown window on the page
    if ( isFirstRender ) this.setPosition({});
  }

  _configureRenderOptions(options) {
    if ( options.isFirstRender ) {
      options.window ??= {};
      options.position = {...this.position, ...(options.position ?? {})};
    }
  }
  async _prepareContext(options) { return {}; }
  async _preFirstRender(context, options) {}
  async _preRender(context, options) {}
  async _renderHTML(context, options) { return ""; }
  _replaceHTML(result, content, options) {
    if ( typeof result === "string" ) content.innerHTML = result;
    else if ( result instanceof HTMLElement ) content.replaceChildren(result);
  }
  async _onFirstRender(context, options) {}
  async _onRender(context, options) {}

  async _renderFrame(options) {
    const el = document.createElement(this.options.tag ?? "div");
    el.id = this.id;
    el.classList.add("application", ...this.options.classes);
    if ( el.tagName === "FORM" ) el.setAttribute("novalidate", "");
    if ( !this.hasFrame ) return el;
    el.classList.add("wodx-window");
    const header = document.createElement("header");
    header.className = "window-header";
    const icon = this.options.window?.icon ? `<i class="window-icon ${escapeHTML(this.options.window.icon)}"></i>` : "";
    // The window's controls menu (the three dots): on a document's window (modules add their controls there) or when
    // the app has controls of its own. The getHeaderControls<Class> hooks fire when the menu opens, not here.
    let hasControls = !!this.document;
    try { hasControls ||= this._getHeaderControls().length > 0; } catch (err) { console.error("WoDX stand-in | header controls failed", err); }
    const toggle = hasControls ? `<button type="button" class="header-control icon fa-solid fa-ellipsis-vertical" data-action="toggleControls" data-tooltip="Controls" aria-label="Controls"></button>` : "";
    header.innerHTML = `${icon}<h1 class="window-title">${escapeHTML(this.title)}</h1>${toggle}<button type="button" class="header-control" data-action="close" aria-label="Close">&times;</button>`;
    const content = document.createElement(this.options.window?.contentTag ?? "section");
    content.className = ["window-content", ...(this.options.window?.contentClasses ?? [])].join(" ");
    el.append(header, content);
    makeDraggable(this, header);
    if ( this.options.window?.minimizable ) makeMinimizable(this, header);
    if ( this.options.window?.resizable ) { el.classList.add("resizable"); makeResizable(this, el); }
    watchScreen();
    return el;
  }

  _insertElement(element) {
    const existing = document.getElementById(element.id);
    if ( existing && existing !== element ) existing.replaceWith(element);
    else layer().append(element);
  }

  _attachFrameListeners() {
    const el = this._element;
    el.addEventListener("click", ev => {
      const target = ev.target.closest("[data-action]");
      if ( !target || !el.contains(target) ) return;
      this._onClickAction(ev, target);
    });
    el.addEventListener("pointerdown", () => this.bringToFront(), {capture: true});
    const form = this.options.form;
    if ( el.tagName === "FORM" || form ) {
      const formEl = () => this.form;
      el.addEventListener("submit", ev => { ev.preventDefault(); this._onSubmitForm(this.options.form ?? {}, ev); });
      el.addEventListener("change", ev => { if ( formEl()?.contains(ev.target) ) this._onChangeForm(this.options.form ?? {}, ev); });
    }
  }

  async _onClickAction(event, target) {
    const action = target.dataset.action;
    if ( action === "close" ) { event.preventDefault(); return this.close(); }
    if ( action === "toggleControls" ) { event.preventDefault(); return this.toggleControls(); }
    const entry = this.options.actions?.[action];
    if ( !entry ) return;
    const fn = typeof entry === "function" ? entry : entry.handler;
    const buttons = entry.buttons ?? [0];
    if ( !buttons.includes(event.button ?? 0) ) return;
    try { await fn?.call(this, event, target); }
    catch (err) { console.error(`WoDX stand-in | action "${action}" failed`, err); }
  }

  _onChangeForm(formConfig, event) {
    if ( formConfig.submitOnChange ) this._onSubmitForm(formConfig, event);
  }

  async _onSubmitForm(formConfig, event) {
    event?.preventDefault?.();
    const form = this.form;
    if ( !form || !formConfig.handler ) return;
    const formData = new FormDataExtended(form);
    try { await formConfig.handler.call(this, event, form, formData); }
    catch (err) { console.error(`WoDX stand-in | ${this.constructor.name} could not save its form`, err); throw err; }
    if ( formConfig.closeOnSubmit && event?.type === "submit" ) await this.close({submitted: true});
  }

  /** Save the form now, as a submit would. */
  async submit(submitOptions = {}) {
    return this._onSubmitForm({...(this.options.form ?? {}), closeOnSubmit: false}, null);
  }

  async close(options = {}) {
    if ( this._state <= RENDER_STATES.NONE || this._state === RENDER_STATES.CLOSING ) return this;
    this._state = RENDER_STATES.CLOSING;
    try { await this._preClose(options); } catch (err) { console.error(err); }
    for ( const cls of [...this.constructor.inheritanceChain()].reverse() ) hooks()?.callAll(`close${cls.name}`, this, this._element);
    await new Promise(r => setTimeout(r, 0));
    this._element?.remove();
    this._element = null;
    this._content = null;
    this._state = RENDER_STATES.CLOSED;
    instances.delete(this.id);
    try { this._onClose(options); } catch (err) { console.error(err); }
    return this;
  }
  async _preClose(options) {}
  _onClose(options) {}

  setPosition(position = {}) {
    Object.assign(this.position, Object.fromEntries(Object.entries(position ?? {}).filter(([, v]) => v !== undefined)));
    const el = this._element;
    if ( !el || this.options.window?.positioned === false ) return this.position;
    const p = this.position;
    if ( p.left === null || p.left === undefined ) p.left = Math.max(20, Math.round((window.innerWidth - (Number(p.width) || 480)) / 2));
    if ( p.top === null || p.top === undefined ) p.top = Math.max(20, Math.round((window.innerHeight - (Number(p.height) || 400)) / 3));
    keepOnScreen(p, el);
    el.style.left = `${p.left}px`;
    el.style.top = `${p.top}px`;
    if ( this._minimized ) return this.position;
    el.style.width = typeof p.width === "number" ? `${p.width}px` : "";
    el.style.height = typeof p.height === "number" ? `${p.height}px` : "";
    return this.position;
  }

  bringToFront() {
    if ( !this._element ) return;
    this.position.zIndex = nextZ();
    this._element.style.zIndex = String(this.position.zIndex);
  }
  async minimize() { if ( this.options.window?.minimizable !== false ) return fold(this, this._element, true); }
  async maximize() { return fold(this, this._element, false); }
  /** The window's own controls (options.window.controls), before modules add theirs. */
  _getHeaderControls() { return (this.options.window?.controls ?? []).map(c => ({...c})); }

  /**
   * The controls the menu shows: the app's own, then what each getHeaderControls<Class> hook adds (from
   * ApplicationV2 down to this class, as Foundry calls them), less those not visible or not owned enough.
   */
  *_headerControlButtons() {
    const controls = this._getHeaderControls();
    for ( const cls of [...this.constructor.inheritanceChain()].reverse() ) hooks()?.callAll(`getHeaderControls${cls.name}`, this, controls);
    const user = globalThis.game?.user;
    for ( const c of controls ) {
      if ( !c ) continue;
      const visible = typeof c.visible === "function" ? c.visible.call(this) : (c.visible ?? true);
      if ( !visible ) continue;
      if ( c.ownership && this.document?.testUserPermission && user && !this.document.testUserPermission(user, c.ownership) ) continue;
      yield c;
    }
  }

  /** Open or shut the controls menu under the three dots. */
  toggleControls(expanded) {
    const header = this.window.header;
    if ( !header ) return;
    let menu = header.querySelector(":scope > menu.controls-dropdown");
    const open = expanded ?? !menu?.classList.contains("expanded");
    // Shutting the menu, whichever way, also stops listening for a click away from it
    this._closeControls?.();
    if ( !open ) return;
    menu = document.createElement("menu");
    menu.className = "controls-dropdown expanded";
    for ( const c of this._headerControlButtons() ) {
      const li = document.createElement("li");
      li.className = "header-control";
      if ( c.action ) li.dataset.action = c.action;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "control";
      btn.innerHTML = `<i class="control-icon fa-fw ${escapeHTML(c.icon ?? "")}"></i><span class="control-label">${escapeHTML(localize(c.label ?? c.action ?? ""))}</span>`;
      btn.addEventListener("click", async ev => {
        ev.preventDefault(); ev.stopPropagation();
        this._closeControls?.();
        try {
          if ( typeof c.onClick === "function" ) return await c.onClick.call(this, ev);
          const entry = this.options.actions?.[c.action];
          const fn = typeof entry === "function" ? entry : entry?.handler;
          await fn?.call(this, ev, li);
        } catch (err) { console.error(`WoDX stand-in | the control "${c.label ?? c.action}" failed`, err); }
      });
      li.append(btn);
      menu.append(li);
    }
    if ( !menu.children.length ) menu.innerHTML = `<li class="header-control empty"><span class="control-label">No controls</span></li>`;
    const toggle = header.querySelector("[data-action=toggleControls]");
    toggle ? toggle.after(menu) : header.append(menu);
    const away = ev => { if ( !menu.contains(ev.target) && !toggle?.contains(ev.target) ) this._closeControls?.(); };
    const timer = setTimeout(() => document.addEventListener("pointerdown", away, true), 0);
    this._closeControls = () => {
      clearTimeout(timer);
      document.removeEventListener("pointerdown", away, true);
      menu.remove();
      this._closeControls = null;
    };
  }
  changeTab(tab, group, {force = false} = {}) {
    this.tabGroups[group] = tab;
    for ( const el of this._element?.querySelectorAll(`[data-group="${group}"][data-tab]`) ?? [] ) el.classList.toggle("active", el.dataset.tab === tab);
  }
  addEventListener(type, fn, opts) { (this._listeners ??= new EventTarget()).addEventListener(type, fn, opts); }
  removeEventListener(type, fn) { this._listeners?.removeEventListener(type, fn); }
  _canRender() { return true; }

  /** The tabs of a group as Foundry's TABS describe them, for templates. */
  _prepareTabs(group) {
    const cfg = this.constructor.TABS?.[group];
    if ( !cfg ) return {};
    const active = this.tabGroups[group];
    return Object.fromEntries(cfg.tabs.map(t => [t.id, {...t, group, active: t.id === active, cssClass: t.id === active ? "active" : "",
      label: localize(t.label ?? `${cfg.labelPrefix ?? ""}.${t.id}`)}]));
  }

  static async waitForElement() { return null; }
}

/** Parts drawn from Handlebars templates (Foundry's HandlebarsApplicationMixin). */
export function HandlebarsApplicationMixin(Base) {
  return class HandlebarsApplication extends Base {
    static PARTS = {};

    _configureRenderOptions(options) {
      super._configureRenderOptions(options);
      const all = Object.keys(this.constructor.PARTS ?? {});
      options.parts = options.isFirstRender || !options.parts ? all : options.parts.filter(p => all.includes(p));
    }

    async _preFirstRender(context, options) {
      await super._preFirstRender(context, options);
      const paths = new Set();
      for ( const p of Object.values(this.constructor.PARTS ?? {}) ) {
        if ( p.template ) paths.add(p.template);
        for ( const t of p.templates ?? [] ) paths.add(t);
      }
      if ( paths.size ) await loadTemplates([...paths]);
    }

    async _preparePartContext(partId, context, options) { return context; }

    async _renderHTML(context, options) {
      const out = {};
      const parts = this.constructor.PARTS ?? {};
      for ( const partId of options.parts ?? Object.keys(parts) ) {
        const part = parts[partId];
        if ( !part?.template ) continue;
        const partContext = await this._preparePartContext(partId, {...context, partId: `${this.id}-${partId}`}, options);
        const html = await renderTemplate(part.template, partContext);
        const el = htmlToElement(html);
        el.dataset.applicationPart = partId;
        if ( part.id ) el.id = `${this.id}-${part.id}`;
        if ( part.classes ) el.classList.add(...part.classes);
        out[partId] = el;
      }
      return out;
    }

    _replaceHTML(result, content, options) {
      if ( !result || typeof result !== "object" || result instanceof HTMLElement ) return super._replaceHTML(result, content, options);
      for ( const [partId, el] of Object.entries(result) ) {
        const prior = content.querySelector(`:scope > [data-application-part="${partId}"]`);
        if ( prior ) {
          const scroll = this._readPartScroll(prior, partId);
          prior.replaceWith(el);
          this._writePartScroll(el, scroll);
        } else content.append(el);
      }
    }

    _readPartScroll(el, partId) {
      const out = [];
      for ( const sel of this.constructor.PARTS?.[partId]?.scrollable ?? [] ) {
        const target = sel === "" ? el : el.querySelector(sel);
        if ( target ) out.push([sel, target.scrollTop, target.scrollLeft]);
      }
      return out;
    }
    _writePartScroll(el, list) {
      for ( const [sel, top, left] of list ) {
        const target = sel === "" ? el : el.querySelector(sel);
        if ( target ) { target.scrollTop = top; target.scrollLeft = left; }
      }
    }
  };
}

/* Document sheets */

export class DocumentSheetV2 extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "{id}", classes: ["sheet"], tag: "form", document: null, viewPermission: 1, editPermission: 3, canCreate: false, sheetConfig: true,
    actions: {}, form: {handler: DocumentSheetV2.#onSubmitDocumentForm, submitOnChange: false, closeOnSubmit: false},
    window: {resizable: true}
  };

  constructor(options = {}) {
    const document = options.document;
    if ( !document ) throw new Error("A DocumentSheetV2 needs a document");
    super(options);
    Object.defineProperty(this, "_document", {value: document, writable: true});
    if ( String(this.options.id).includes("{id}") || this.options.id === this._id ) {
      this._id = `${this.constructor.name}-${document.uuid.replace(/\./g, "-")}`;
    }
  }

  _initializeApplicationOptions(options) {
    const opts = super._initializeApplicationOptions({...options, document: undefined});
    opts.document = options.document;
    return opts;
  }

  get document() { return this._document; }
  get title() { return `${localize(this.document.documentName)}: ${this.document.name}`; }
  get isVisible() { return this.document.testUserPermission(globalThis.game.user, this.options.viewPermission ?? 1); }
  get isEditable() { return !!this.document.isOwner && !this.document.compendium?.locked; }

  /** As in Foundry, a document sheet's controls offer the sheet choice (for the Storyteller, when sheetConfig is on). */
  _getHeaderControls() {
    const controls = super._getHeaderControls();
    if ( this.options.sheetConfig && globalThis.game?.user?.isGM && !this.document.compendium?.locked ) {
      controls.push({action: "configureSheet", icon: "fa-solid fa-gear", label: "Configure Sheet",
        onClick: () => new DocumentSheetConfigApp({document: this.document}).render({force: true})});
    }
    return controls;
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    return Object.assign(context, {document: this.document, source: this.document._source, editable: this.isEditable,
      user: globalThis.game.user, rootId: this.id, fields: {}});
  }

  async _draw(options) {
    const first = this._state <= ApplicationV2.RENDER_STATES.NONE;
    if ( first ) this.document.apps[this.id] = this;
    return super._draw(options);
  }

  _onClose(options) {
    super._onClose(options);
    delete this.document.apps[this.id];
  }

  _prepareSubmitData(event, form, formData) { return expandObject(formData.object); }

  async _processSubmitData(event, form, submitData) { await this.document.update(submitData); }

  static async #onSubmitDocumentForm(event, form, formData) {
    const submitData = this._prepareSubmitData(event, form, formData);
    await this._processSubmitData(event, form, submitData);
  }
}

export class ActorSheetV2 extends DocumentSheetV2 {
  static DEFAULT_OPTIONS = {classes: ["actor"], window: {}};
  get actor() { return this.document; }
  get token() { return this.document.token ?? null; }
}

export class ItemSheetV2 extends DocumentSheetV2 {
  static DEFAULT_OPTIONS = {classes: ["item"]};
  get item() { return this.document; }
  get actor() { return this.document.actor; }
}

/* DialogV2 */

export class DialogV2 extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "dialog-{id}", classes: ["dialog"], tag: "div", window: {minimizable: false, resizable: false},
    buttons: [], content: "", submit: null, modal: false, rejectClose: false, position: {width: 400}
  };

  async _renderHTML(context, options) {
    const content = typeof this.options.content === "string" ? this.options.content : (this.options.content?.outerHTML ?? "");
    const buttons = (this.options.buttons ?? []).map(b => `<button type="${b.type ?? "submit"}" data-action="${escapeHTML(b.action)}" class="${b.default ? "default " : ""}${escapeHTML(b.class ?? "")}"${b.disabled ? " disabled" : ""}${b.default ? " autofocus" : ""}>${b.icon ? `<i class="${escapeHTML(b.icon)}"></i> ` : ""}${escapeHTML(localize(b.label ?? b.action))}</button>`).join("");
    return `<form class="dialog-form standard-form" autocomplete="off"><div class="dialog-content">${content}</div><footer class="form-footer">${buttons}</footer></form>`;
  }

  _attachFrameListeners() {
    super._attachFrameListeners();
    this._element.addEventListener("submit", ev => {
      ev.preventDefault();
      const btn = ev.submitter?.dataset?.action ? ev.submitter : this._element.querySelector("button.default") ?? this._element.querySelector("footer button");
      if ( btn ) this._onButton(ev, btn);
    });
  }

  async _onClickAction(event, target) {
    const action = target.dataset.action;
    if ( action === "close" ) return super._onClickAction(event, target);
    const button = (this.options.buttons ?? []).find(b => b.action === action);
    if ( !button ) return super._onClickAction(event, target);
    event.preventDefault();
    return this._onButton(event, target);
  }

  async _onButton(event, target) {
    const button = (this.options.buttons ?? []).find(b => b.action === target.dataset.action);
    if ( !button ) return;
    let result;
    try { result = button.callback ? await button.callback(event, target, this) : button.action; }
    catch (err) { console.error("WoDX stand-in | dialog button failed", err); return; }
    this._result = {value: result};
    await this.options.submit?.(result, this);
    return this.close({submitted: true});
  }

  _onClose(options) {
    super._onClose(options);
    if ( !this._result ) this.options._onDismiss?.();
  }

  static async wait({rejectClose = false, close, render, ...options} = {}) {
    return new Promise((resolve, reject) => {
      const userSubmit = options.submit;
      const dialog = new this({...options, rejectClose,
        submit: async (result, dlg) => { await userSubmit?.(result, dlg); resolve(result); },
        _onDismiss: () => {
          try { close?.(null, dialog); } catch {}
          if ( rejectClose ) reject(new Error("The Dialog was closed without a choice being made.")); else resolve(null);
        }});
      if ( render ) globalThis.Hooks?.once?.(`render${this.name}`, (app, el) => { if ( app === dialog ) render(null, dialog); });
      dialog.render({force: true}).catch(reject);
    });
  }

  static async confirm({yes = {}, no = {}, ...options} = {}) {
    options.buttons ??= [];
    options.buttons.unshift({action: "yes", label: "Yes", icon: "fa-solid fa-check", callback: () => true, ...yes},
      {action: "no", label: "No", icon: "fa-solid fa-xmark", default: true, callback: () => false, ...no});
    return this.wait(options);
  }

  static async prompt({ok = {}, ...options} = {}) {
    options.buttons ??= [];
    options.buttons.unshift({action: "ok", label: "Confirm", icon: "fa-solid fa-check", default: true, ...ok});
    return this.wait(options);
  }

  static async input({ok, ...options} = {}) {
    return this.prompt({...options, ok: {...ok, callback: (event, button, dialog) => {
      const data = new FormDataExtended(button.form).object;
      return ok?.callback ? ok.callback(event, button, dialog) : expandObject(data);
    }}});
  }

  static async query() { return null; }
}

/* The older window classes (Foundry's appv1) */

let v1Ids = 0;
export const v1Windows = {};

export class Application {
  static get defaultOptions() {
    return {baseApplication: null, width: null, height: null, top: null, left: null, scale: null, popOut: true, minimizable: true,
      resizable: false, id: "", classes: [], dragDrop: [], tabs: [], filters: [], title: "", template: null, scrollY: []};
  }
  static RENDER_STATES = RENDER_STATES;

  constructor(options = {}) {
    this.options = mergeObject(deepClone(this.constructor.defaultOptions), options, {inplace: false});
    this.appId = ++v1Ids;
    this._element = null;
    this._state = RENDER_STATES.NONE;
    this.position = {width: this.options.width, height: this.options.height, left: this.options.left, top: this.options.top, scale: this.options.scale, zIndex: 0};
    this._tabs = (this.options.tabs ?? []).map(t => new Tabs({...t, callback: this._onChangeTab.bind(this)}));
    this._dragDrop = (this.options.dragDrop ?? []).map(d => new DragDrop({...d,
      permissions: {dragstart: this._canDragStart.bind(this), drop: this._canDragDrop.bind(this)},
      callbacks: {dragstart: this._onDragStart.bind(this), dragover: this._onDragOver.bind(this), drop: this._onDrop.bind(this)}}));
  }

  get id() { return this.options.id ? this.options.id : `app-${this.appId}`; }
  get element() { return jq(this._element); }
  get template() { return this.options.template; }
  get popOut() { return this.options.popOut !== false; }
  get rendered() { return this._state === RENDER_STATES.RENDERED; }
  get title() { return localize(this.options.title); }
  get _priorState() { return this._state; }

  render(force = false, options = {}) {
    this._render(force, options).catch(err => {
      this._state = RENDER_STATES.ERROR;
      console.error(`WoDX stand-in | ${this.constructor.name} failed to render`, err);
    });
    return this;
  }

  async _render(force = false, options = {}) {
    if ( !force && !this.rendered ) return;
    if ( this._state === RENDER_STATES.RENDERING ) return;
    const first = !this._element;
    this._state = RENDER_STATES.RENDERING;
    const data = await this.getData(this.options);
    const inner = await this._renderInner(data);
    if ( first ) {
      this._element = this.popOut ? await this._renderOuter() : unjq(inner);
      if ( this.popOut ) this._element.querySelector(":scope > .window-content").append(...jq(inner).toArray());
      layer().append(this._element);
      v1Windows[this.appId] = this;
      if ( globalThis.ui ) globalThis.ui.windows = v1Windows;
    } else if ( this.popOut ) {
      this._element.querySelector(":scope > .window-content").replaceChildren(...jq(inner).toArray());
    }
    const html = jq(inner);
    this._activateCoreListeners(html);
    this.activateListeners(html);
    this._state = RENDER_STATES.RENDERED;
    if ( first ) { this.setPosition(this.position); this.bringToTop(); }
    const chain = [];
    for ( let c = this.constructor; c && c !== Object && c !== Function.prototype; c = Object.getPrototypeOf(c) ) { chain.push(c); if ( c === Application ) break; }
    for ( const c of chain.reverse() ) hooks()?.callAll(`render${c.name}`, this, html, data);
  }

  async _renderInner(data) {
    const html = await renderTemplate(this.template, data);
    if ( html === "" ) throw new Error(`No data was returned from template ${this.template}`);
    return jq(htmlToElement(html));
  }

  async _renderOuter() {
    const el = document.createElement("div");
    el.id = this.id;
    el.className = ["app", "window-app", "wodx-window", ...this.options.classes].join(" ");
    el.dataset.appid = String(this.appId);
    const header = document.createElement("header");
    header.className = "window-header flexrow";
    header.innerHTML = `<h4 class="window-title">${escapeHTML(this.title)}</h4>`;
    // The title bar buttons: the window's own (Close, Sheet), then what each get<Class>HeaderButtons hook adds,
    // from Application down to this class as Foundry calls them
    const buttons = this._getHeaderButtons();
    const chain = [];
    for ( let c = this.constructor; c && c !== Object && c !== Function.prototype; c = Object.getPrototypeOf(c) ) { chain.push(c); if ( c === Application ) break; }
    for ( const c of chain.reverse() ) hooks()?.callAll(`get${c.name}HeaderButtons`, this, buttons);
    for ( const b of buttons ) {
      if ( !b ) continue;
      const a = document.createElement("a");
      a.className = `header-button control ${b.class ?? ""}`.trim();
      const label = localize(b.label ?? "");
      if ( label ) { a.dataset.tooltip = label; a.setAttribute("aria-label", label); }
      a.innerHTML = `<i class="${escapeHTML(b.icon ?? "")}"></i>${escapeHTML(label)}`;
      a.addEventListener("click", ev => { ev.preventDefault(); try { b.onclick?.(ev); } catch (err) { console.error(`WoDX stand-in | the "${label}" button failed`, err); } });
      header.append(a);
    }
    const content = document.createElement("section");
    content.className = "window-content";
    el.append(header, content);
    makeDraggable(this, header);
    if ( this.options.minimizable ) makeMinimizable(this, header);
    if ( this.options.resizable ) { el.classList.add("resizable"); makeResizable(this, el); }
    watchScreen();
    el.addEventListener("pointerdown", () => this.bringToTop(), {capture: true});
    return el;
  }

  _activateCoreListeners(html) {
    const root = this._element;
    for ( const t of this._tabs ) t.bind(root);
    for ( const d of this._dragDrop ) d.bind(root);
  }

  activateListeners(html) {}
  /** The window's own title bar buttons (Foundry's _getHeaderButtons): Close. */
  _getHeaderButtons() {
    return [{label: "Close", class: "close", icon: "fa-solid fa-times", onclick: () => this.close()}];
  }
  getData(options = {}) { return {cssClass: this.options.classes.join(" "), options: this.options}; }
  _onChangeTab(event, tabs, active) {}
  _canDragStart(selector) { return true; }
  _canDragDrop(selector) { return true; }
  _onDragStart(event) {}
  _onDragOver(event) {}
  _onDrop(event) {}
  activateTab(tabName, {group, triggerCallback = false} = {}) {
    const t = group ? this._tabs.find(x => x.group === group) : this._tabs[0];
    t?.activate(tabName, {triggerCallback});
  }

  async close(options = {}) {
    if ( !this._element ) return;
    this._state = RENDER_STATES.CLOSING;
    const chain = [];
    for ( let c = this.constructor; c && c !== Object && c !== Function.prototype; c = Object.getPrototypeOf(c) ) { chain.push(c); if ( c === Application ) break; }
    for ( const c of chain.reverse() ) hooks()?.callAll(`close${c.name}`, this, jq(this._element));
    // As in Foundry, the window goes a moment later (Foundry animates it), so a click that closes it can still submit its form
    await new Promise(r => setTimeout(r, 0));
    if ( !this._element ) return;
    this._element.remove();
    this._element = null;
    delete v1Windows[this.appId];
    this._state = RENDER_STATES.CLOSED;
  }

  setPosition({left, top, width, height, scale} = {}) {
    const p = this.position;
    for ( const [k, v] of Object.entries({left, top, width, height, scale}) ) if ( v !== undefined && v !== null ) p[k] = v;
    const el = this._element;
    if ( !el || !this.popOut ) return p;
    if ( p.left === null || p.left === undefined ) p.left = Math.max(20, Math.round((window.innerWidth - (Number(p.width) || 480)) / 2));
    if ( p.top === null || p.top === undefined ) p.top = Math.max(20, Math.round((window.innerHeight - (Number(p.height) || 400)) / 3));
    keepOnScreen(p, el);
    el.style.left = `${p.left}px`;
    el.style.top = `${p.top}px`;
    if ( this._minimized ) return p;
    if ( typeof p.width === "number" ) el.style.width = `${p.width}px`;
    if ( typeof p.height === "number" ) el.style.height = `${p.height}px`;
    return p;
  }

  bringToTop() {
    if ( !this._element ) return;
    this.position.zIndex = nextZ();
    this._element.style.zIndex = String(this.position.zIndex);
  }
  bringToFront() { return this.bringToTop(); }
  get minimized() { return !!this._minimized; }
  async minimize() { if ( this.popOut && this.options.minimizable ) return fold(this, this._element, true); }
  async maximize() { return fold(this, this._element, false); }
}

export class FormApplication extends Application {
  static get defaultOptions() {
    return mergeObject(super.defaultOptions, {classes: ["form"], closeOnSubmit: true, editable: true, sheetConfig: false,
      submitOnChange: false, submitOnClose: false});
  }
  constructor(object = {}, options = {}) {
    super(options);
    this.object = object;
    this.form = null;
    this.filepickers = [];
    this.editors = {};
  }
  get isEditable() { return this.options.editable; }

  getData(options = {}) { return {object: this.object, options: this.options, title: this.title}; }

  _activateCoreListeners(html) {
    super._activateCoreListeners(html);
    const root = unjq(html);
    this.form = root?.tagName === "FORM" ? root : (root?.querySelector?.("form") ?? null);
    if ( !this.form ) return;
    this.form.addEventListener("submit", ev => this._onSubmit(ev));
    if ( !this.isEditable ) return;
    this.form.addEventListener("change", ev => this._onChangeInput(ev));
  }

  async _onChangeInput(event) {
    if ( this.options.submitOnChange ) return this._onSubmit(event, {preventClose: true});
  }

  _getSubmitData(updateData = {}) {
    if ( !this.form ) throw new Error("The FormApplication subclass has no registered form element");
    const fd = new FormDataExtended(this.form, {editors: this.editors});
    const data = fd.object;
    if ( updateData ) mergeObject(data, updateData);
    return data;
  }

  async _onSubmit(event, {updateData = null, preventClose = false, preventRender = false} = {}) {
    event?.preventDefault?.();
    if ( this._submitting ) return false;
    this._submitting = true;
    let formData;
    try {
      formData = this._getSubmitData(updateData);
      await this._updateObject(event, formData);
    } catch (err) {
      console.error(`WoDX stand-in | ${this.constructor.name} could not save its form`, err);
    } finally { this._submitting = false; }
    if ( this.options.closeOnSubmit && !preventClose ) await this.close({submit: false});
    return formData;
  }

  async _updateObject(event, formData) { throw new Error("A subclass of the FormApplication must implement the _updateObject method."); }

  async submit(options = {}) {
    if ( !this.rendered ) return this;
    await this._onSubmit(new Event("submit"), options);
    return this;
  }

  async close(options = {}) {
    // A read-only form (a document in a locked pack, one the user cannot edit) has nothing to save on closing
    if ( this.options.submitOnClose && options.submit !== false && this.rendered && this.isEditable ) await this._onSubmit(new Event("submit"), {preventClose: true});
    return super.close(options);
  }
}

export class DocumentSheet extends FormApplication {
  static get defaultOptions() {
    return mergeObject(super.defaultOptions, {classes: ["sheet"], template: null, viewPermission: 1, sheetConfig: true,
      closeOnSubmit: false, submitOnClose: true, submitOnChange: true});
  }
  get id() { return `${this.constructor.name}-${this.document.uuid.replace(/\./g, "-")}`; }
  get document() { return this.object; }
  get title() { return this.document.name; }
  /** Close, and the sheet choice for the Storyteller when sheetConfig is on (as Foundry's DocumentSheet adds it). */
  _getHeaderButtons() {
    const buttons = super._getHeaderButtons();
    if ( this.options.sheetConfig && globalThis.game?.user?.isGM && !this.document.compendium?.locked ) {
      buttons.unshift({label: "Sheet", class: "configure-sheet", icon: "fa-solid fa-cog",
        onclick: () => new DocumentSheetConfigApp({document: this.document}).render({force: true})});
    }
    return buttons;
  }
  // As in Foundry, a document in a locked compendium pack (the system's packs always) shows read-only
  get isEditable() { return this.options.editable && !!this.document.isOwner && !this.document.compendium?.locked; }
  getData(options = {}) {
    const data = this.document.toObject(false);
    return {cssClass: this.isEditable ? "editable" : "locked", editable: this.isEditable, document: this.document, data,
      limited: this.document.limited, options: this.options, owner: this.document.isOwner, title: this.title};
  }
  async _render(force, options) {
    if ( !this._element ) this.document.apps[this.appId] = this;
    return super._render(force, options);
  }
  async close(options = {}) {
    delete this.document.apps[this.appId];
    return super.close(options);
  }
  async _updateObject(event, formData) { return this.document.update(formData); }
}

export class ActorSheet extends DocumentSheet {
  get actor() { return this.object; }
  /** As Foundry's v1 actor sheet: the actor itself, and its items and effects as plain data. */
  getData(options = {}) {
    const data = super.getData(options);
    data.actor = this.actor;
    data.items = data.data.items ?? this.actor.items.map(i => i.toObject(false));
    data.effects = data.data.effects ?? this.actor.effects.map(e => e.toObject(false));
    return data;
  }
}

export class ItemSheet extends DocumentSheet {
  get item() { return this.object; }
  get actor() { return this.item.actor; }
  /** As Foundry's v1 item sheet: the item itself under "item". */
  getData(options = {}) {
    const data = super.getData(options);
    data.item = this.item;
    return data;
  }
}

export class Dialog extends Application {
  static get defaultOptions() {
    return mergeObject(super.defaultOptions, {template: null, focus: true, classes: ["dialog"], width: 400, jQuery: true});
  }
  constructor(data = {}, options = {}) { super(options); this.data = data; }
  get title() { return this.data.title || "Dialog"; }

  async _renderInner(data) {
    const buttons = Object.entries(this.data.buttons ?? {}).map(([k, b]) =>
      `<button type="button" class="dialog-button ${k}${k === this.data.default ? " default" : ""}" data-button="${escapeHTML(k)}">${b.icon ?? ""} ${b.label ?? ""}</button>`).join("");
    const content = typeof this.data.content === "string" ? this.data.content : (this.data.content?.outerHTML ?? "");
    return jq(htmlToElement(`<div class="dialog-content-wrap"><div class="dialog-content">${content}</div><div class="dialog-buttons">${buttons}</div></div>`));
  }

  activateListeners(html) {
    const root = unjq(html);
    for ( const btn of root.querySelectorAll("[data-button]") ) btn.addEventListener("click", ev => { ev.preventDefault(); this.submit(this.data.buttons[btn.dataset.button]); });
    this.data.render?.(this.options.jQuery ? html : root);
  }

  async submit(button) {
    try {
      const html = this.options.jQuery ? this.element : this._element;
      if ( button?.callback ) await button.callback(html);
      this._submitted = true;
      await this.close({submitted: true});
    } catch (err) { console.error("WoDX stand-in | dialog button failed", err); }
  }

  async close(options = {}) {
    if ( !options.submitted ) this.data.close?.(this.options.jQuery ? this.element : this._element);
    return super.close(options);
  }

  static async confirm({title, content, yes, no, render, defaultYes = true, rejectClose = false, options = {}} = {}) {
    return this.wait({title, content, render, focus: true, default: defaultYes ? "yes" : "no",
      close: () => { if ( rejectClose ) return; return null; },
      buttons: {
        yes: {icon: '<i class="fa-solid fa-check"></i>', label: "Yes", callback: html => (yes ? yes(html) : true)},
        no: {icon: '<i class="fa-solid fa-times"></i>', label: "No", callback: html => (no ? no(html) : false)}
      }}, options);
  }

  static async prompt({title, content, label, callback, render, rejectClose = true, options = {}} = {}) {
    return this.wait({title, content, render, default: "ok",
      close: () => { if ( rejectClose ) throw new Error("The Dialog was closed without a choice being made."); return null; },
      buttons: {ok: {icon: '<i class="fa-solid fa-check"></i>', label, callback}}}, options);
  }

  static async wait(data = {}, options = {}, renderOptions = {}) {
    return new Promise((resolve, reject) => {
      const buttons = {};
      for ( const [k, b] of Object.entries(data.buttons ?? {}) ) {
        buttons[k] = {...b, callback: async html => {
          try { resolve(b.callback ? await b.callback(html) : k); } catch (err) { reject(err); }
        }};
      }
      const dlg = new this({...data, buttons, close: html => {
        try { resolve(data.close ? data.close(html) : null); } catch (err) { reject(err); }
      }}, options);
      dlg.render(true, renderOptions);
    });
  }
}

/* Sheet registry (DocumentSheetConfig) */

const sheets = {};

export class DocumentSheetConfig {
  /** As an application (new DocumentSheetConfig({document}) or, the older way, new DocumentSheetConfig(document)), the sheet choice window. */
  constructor(options = {}) {
    const opts = options?.documentName ? {document: options} : options;
    return new DocumentSheetConfigApp(opts);
  }
  /** Set the default sheet for a document type (stored in core.sheetClasses). */
  static async updateDefaultSheets(setting = {}) {
    const all = deepClone(chosenDefaults());
    for ( const [doc, types] of Object.entries(setting ?? {}) ) Object.assign(all[doc] ??= {}, types);
    const r = await globalThis.game?.settings?.set("core", "sheetClasses", all);
    for ( const [doc, types] of Object.entries(setting ?? {}) ) forgetSheets(doc, Object.keys(types ?? {}));
    return r;
  }
  static registerSheet(documentClass, scope, sheetClass, {label, types, makeDefault = false} = {}) {
    const name = typeof documentClass === "string" ? documentClass : documentClass.documentName;
    const id = `${scope}.${sheetClass.name}`;
    const list = types ?? ["base"];
    sheets[name] ??= {};
    for ( const t of list ) {
      const entries = sheets[name][t] ??= [];
      const prior = entries.findIndex(e => e.id === id);
      if ( prior >= 0 ) entries.splice(prior, 1);
      if ( makeDefault ) for ( const e of entries ) e.default = false;
      entries.push({id, cls: sheetClass, label: label ?? sheetClass.name, default: makeDefault});
    }
  }
  static unregisterSheet(documentClass, scope, sheetClass, {types} = {}) {
    const name = typeof documentClass === "string" ? documentClass : documentClass.documentName;
    const id = `${scope}.${sheetClass?.name}`;
    for ( const [t, entries] of Object.entries(sheets[name] ?? {}) ) {
      if ( types && !types.includes(t) ) continue;
      const i = entries.findIndex(e => e.id === id);
      if ( i >= 0 ) entries.splice(i, 1);
    }
  }
  static getSheetClasses(documentName, type) {
    return Object.fromEntries((sheets[documentName]?.[type] ?? []).map(e => [e.id, e.cls]));
  }
  static get registered() { return sheets; }
}

/** The collections' registerSheet calls (foundry.documents.collections.Actors.registerSheet and the rest). */
export function sheetCollection(documentName) {
  return {
    registerSheet: (scope, cls, opts) => DocumentSheetConfig.registerSheet(documentName, scope, cls, opts),
    unregisterSheet: (scope, cls, opts) => DocumentSheetConfig.unregisterSheet(documentName, scope, cls, opts)
  };
}

/** The sheets a document can open with: those for its type, then those for every type. */
export function sheetEntries(documentName, type) {
  const seen = new Set();
  return [...(sheets[documentName]?.[type ?? "base"] ?? []), ...(type ? (sheets[documentName]?.base ?? []) : [])]
    .filter(e => !seen.has(e.id) && seen.add(e.id));
}

/**
 * A new default sheet for some types: documents of those types that are not showing a sheet now open on the new one
 * next time (their sheet is made again).
 */
export function forgetSheets(documentName, types = []) {
  const coll = globalThis.game?.collections?.get?.(documentName);
  for ( const d of coll?.contents ?? [] ) {
    if ( types.length && !types.includes(d.type ?? "base") ) continue;
    if ( d._sheet && !d._sheet.rendered ) Object.defineProperty(d, "_sheet", {value: null, writable: true, enumerable: false});
  }
}

/** The Storyteller's chosen default sheets, {Actor: {Vampire: "<scope>.<Class>"}} (the core.sheetClasses setting). */
function chosenDefaults() {
  try { return globalThis.game?.settings?.get("core", "sheetClasses") ?? {}; } catch { return {}; }
}

/**
 * Make the sheet a document opens with: the one its flags name (flags.core.sheetClass), else the default the
 * Storyteller chose for its type, else the registered default, else the first.
 */
export function sheetFor(doc) {
  const entries = sheetEntries(doc.documentName, doc.type);
  if ( !entries.length ) return null;
  const chosen = getProperty(doc._source, "flags.core.sheetClass");
  const preferred = chosenDefaults()?.[doc.documentName]?.[doc.type ?? "base"];
  const entry = entries.find(e => e.id === chosen) ?? entries.find(e => e.id === preferred) ?? entries.find(e => e.default) ?? entries[0];
  const Cls = entry.cls;
  return (Cls.prototype instanceof ApplicationV2) ? new Cls({document: doc}) : new Cls(doc, {});
}

/**
 * The window to choose which sheet a document opens with (Foundry's DocumentSheetConfig application): this document's
 * own choice (flags.core.sheetClass) and, for the Storyteller, the default for every document of its type.
 */
export class DocumentSheetConfigApp extends ApplicationV2 {
  static DEFAULT_OPTIONS = {id: "sheet-config-{id}", classes: ["sheet-config", "wodx-form"], tag: "form", window: {title: "Configure Sheet", icon: "fa-solid fa-gear"},
    position: {width: 420}, form: {handler: DocumentSheetConfigApp.#onSubmit, closeOnSubmit: true}};

  get document() { return this.options.document; }
  get title() { return `Configure Sheet: ${this.document?.name ?? ""}`; }

  async _renderHTML() {
    const doc = this.document, type = doc.type ?? "base";
    const entries = sheetEntries(doc.documentName, doc.type);
    const own = getProperty(doc._source, "flags.core.sheetClass") ?? "";
    const def = chosenDefaults()?.[doc.documentName]?.[type] ?? entries.find(e => e.default)?.id ?? entries[0]?.id ?? "";
    const opt = (sel, blank) => `${blank ? `<option value="">${escapeHTML(blank)}</option>` : ""}${entries.map(e => `<option value="${escapeHTML(e.id)}"${e.id === sel ? " selected" : ""}>${escapeHTML(localize(e.label))}</option>`).join("")}`;
    const gm = !!globalThis.game?.user?.isGM;
    return `<p class="hint">Which sheet this ${escapeHTML(localize(doc.documentName))} opens with.</p>
      <div class="form-group"><label for="${this.id}-sheet">This document's sheet</label><select id="${this.id}-sheet" name="sheetClass">${opt(own, "The default for its type")}</select></div>
      ${gm ? `<div class="form-group"><label for="${this.id}-default">Default for every ${escapeHTML(localize(type))}</label><select id="${this.id}-default" name="defaultClass">${opt(def)}</select></div>` : ""}
      <footer class="form-footer"><button type="submit" class="default"><i class="fa-solid fa-floppy-disk"></i> Save sheet choice</button></footer>`;
  }

  static async #onSubmit(event, form, formData) {
    const doc = this.document, type = doc.type ?? "base";
    const data = formData.object;
    const before = doc.sheet;
    const wasOpen = !!before?.rendered;
    if ( data.defaultClass !== undefined && globalThis.game?.user?.isGM ) {
      const all = deepClone(chosenDefaults());
      (all[doc.documentName] ??= {})[type] = data.defaultClass;
      await globalThis.game.settings.set("core", "sheetClasses", all);
      forgetSheets(doc.documentName, [type]);
    }
    const own = data.sheetClass || null;
    if ( (getProperty(doc._source, "flags.core.sheetClass") ?? null) !== own ) await doc.update({"flags.core.sheetClass": own});
    // The document opens again on its new sheet
    await before?.close?.();
    Object.defineProperty(doc, "_sheet", {value: null, writable: true, enumerable: false});
    if ( wasOpen ) doc.sheet.render(true);
  }
}

export {RENDER_STATES, htmlToElement};
