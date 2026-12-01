/**
 * Empty classes the WoDX modules need in order to load: they can be extended and constructed, and "render" without
 * drawing anything. Every name supplied here is listed in STUB_NAMES so the trial can report what was stubbed.
 */
import {deepClone, mergeObject} from "./utils.mjs";

export function makeStubs() {
  const names = [];
  const stub = (name, value) => { names.push(name); return value; };
  const instances = new Map();

  /** Merge static DEFAULT_OPTIONS down the class chain, as application options inherit. */
  const inheritedOptions = cls => {
    const chain = [];
    for ( let c = cls; c && c !== Function.prototype; c = Object.getPrototypeOf(c) ) {
      if ( Object.prototype.hasOwnProperty.call(c, "DEFAULT_OPTIONS") ) chain.unshift(c.DEFAULT_OPTIONS);
    }
    return chain.reduce((acc, o) => mergeObject(acc, deepClone(o ?? {})), {});
  };

  let appIds = 0;
  const ApplicationV2 = stub("ApplicationV2", class ApplicationV2 {
    static DEFAULT_OPTIONS = {id: "app-{id}", classes: [], tag: "div", window: {title: ""}, position: {}, actions: {}};
    static PARTS = {};
    static RENDER_STATES = {ERROR: -3, CLOSING: -2, CLOSED: -1, NONE: 0, RENDERING: 1, RENDERED: 2};
    constructor(options = {}) {
      this.options = mergeObject(inheritedOptions(this.constructor), options, {inplace: false});
      this.id = String(this.options.id ?? "app-{id}").replace("{id}", String(++appIds));
      this.rendered = false;
      this.element = null;
      this.state = 0;
      this.position = {...(this.options.position ?? {})};
    }
    get title() { return this.options.window?.title ?? ""; }
    get window() { return {title: this.title}; }
    async render() { this.rendered = true; this.state = 2; instances.set(this.id, this); return this; }
    async close() { this.rendered = false; this.state = -1; instances.delete(this.id); return this; }
    bringToFront() {}
    setPosition(p = {}) { Object.assign(this.position, p); return this.position; }
    minimize() {}
    maximize() {}
    toggleControls() {}
    addEventListener() {}
    removeEventListener() {}
  });
  const HandlebarsApplicationMixin = stub("HandlebarsApplicationMixin", Base => class HandlebarsApplication extends Base {
    static PARTS = {};
  });
  const DialogV2 = stub("DialogV2", class DialogV2 extends ApplicationV2 {
    static async prompt(cfg = {}) { console.info(`WoDX stand-in | a dialog was asked for and not shown: ${cfg.window?.title ?? ""}`); return null; }
    static async confirm(cfg = {}) { console.info(`WoDX stand-in | a confirm was asked for and not shown: ${cfg.window?.title ?? ""}`); return false; }
    static async wait(cfg = {}) { console.info(`WoDX stand-in | a dialog was asked for and not shown: ${cfg.window?.title ?? ""}`); return null; }
    static async input(cfg = {}) { return this.prompt(cfg); }
    static async query() { return null; }
  });
  const DocumentSheetV2 = stub("DocumentSheetV2", class DocumentSheetV2 extends ApplicationV2 {
    constructor(options = {}) { super(options); this.document = options.document ?? null; }
  });
  const ActorSheetV2 = stub("ActorSheetV2", class ActorSheetV2 extends DocumentSheetV2 {});
  const ItemSheetV2 = stub("ItemSheetV2", class ItemSheetV2 extends DocumentSheetV2 {});

  const Application = stub("Application", class Application {
    static get defaultOptions() { return {id: "", classes: [], title: "", template: null, width: 400, height: "auto"}; }
    constructor(options = {}) { this.options = {...this.constructor.defaultOptions, ...options}; this.rendered = false; this._element = null; }
    get element() { return this._element; }
    get title() { return this.options.title; }
    render() { this.rendered = true; return this; }
    async close() { this.rendered = false; }
    setPosition() {}
    bringToFront() {}
    activateListeners() {}
    getData() { return {}; }
  });
  const FormApplication = stub("FormApplication", class FormApplication extends Application {
    constructor(object = {}, options = {}) { super(options); this.object = object; }
    async submit() { return this; }
    async _updateObject() {}
  });
  const Dialog = stub("Dialog", class Dialog extends Application {
    constructor(data = {}, options = {}) { super(options); this.data = data; }
    static async confirm() { return false; }
    static async prompt() { return null; }
    static async wait() { return null; }
  });
  const DocumentSheetConfig = stub("DocumentSheetConfig", class DocumentSheetConfig {
    static registerSheet() {}
    static unregisterSheet() {}
    static getSheetClasses() { return []; }
  });
  const FilePicker = stub("FilePicker", class FilePicker extends ApplicationV2 {
    static implementation = FilePicker;
    static async browse() { return {files: [], dirs: []}; }
    static async upload() { return null; }
  });
  const SettingsConfig = stub("SettingsConfig", class SettingsConfig extends ApplicationV2 {});
  const Tour = stub("Tour", class Tour {
    constructor(config = {}, {id, namespace} = {}) { this.config = config; this.id = id ?? config.id; this.namespace = namespace ?? config.namespace; }
    async start() {}
    async reset() {}
    get status() { return "unstarted"; }
  });
  const tours = stub("game.tours", {
    registry: new Map(),
    register(ns, id, tour) { this.registry.set(`${ns}.${id}`, tour); },
    get(key) { return this.registry.get(key); }
  });
  const TextEditor = stub("TextEditor", class TextEditor {
    static async enrichHTML(html) { return String(html ?? ""); }
    static getDragEventData() { return {}; }
  });
  const Roll = stub("Roll", class Roll {
    constructor(formula = "", data = {}) { this.formula = String(formula); this.data = data; this._evaluated = false; this.terms = []; this.dice = []; }
    async evaluate() { throw new Error("WoDX stand-in | dice rolling is not part of this trial"); }
    evaluateSync() { throw new Error("WoDX stand-in | dice rolling is not part of this trial"); }
  });
  const canvas = stub("canvas", {ready: false, scene: null, tokens: {placeables: [], controlled: []}, tiles: {placeables: []},
    ping() {}, animatePan() {}});
  const uiParts = {};
  for ( const k of ["sidebar", "controls", "chat", "settings", "players", "hotbar", "nav", "combat"] ) {
    uiParts[k] = stub(`ui.${k}`, {render() {}, rendered: false, element: null});
  }

  return {
    names,
    applications: {
      api: {ApplicationV2, HandlebarsApplicationMixin, DialogV2, DocumentSheetV2},
      sheets: {ActorSheetV2, ItemSheetV2},
      apps: {FilePicker, DocumentSheetConfig},
      settings: {SettingsConfig},
      ux: {TextEditor: {implementation: TextEditor}},
      instances
    },
    globals: {Application, FormApplication, Dialog, DocumentSheetConfig, FilePicker, Tour, TextEditor, Roll},
    ui: uiParts,
    canvas,
    tours
  };
}
