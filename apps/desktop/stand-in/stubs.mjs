/**
 * The parts of Foundry the stand-in does not build yet: they exist so the WoDX code that names them loads, and they
 * do nothing (or say in the console that they did nothing). Every name supplied here is listed so the app can
 * report what is still stubbed. Windows, dice, chat and the map are real now (apps.mjs, dice.mjs, chat.mjs, canvas.mjs).
 */
export function makeStubs({ApplicationV2}) {
  const names = [];
  const stub = (name, value) => { names.push(name); return value; };

  const FilePicker = stub("FilePicker", class FilePicker extends ApplicationV2 {
    static implementation = FilePicker;
    constructor(options = {}) { super(options); this.callback = options.callback; this.request = options.current ?? ""; }
    async browse(target = this.request) { return FilePicker.browse("data", target); }
    /** The files and folders in a folder the app serves (the system's and modules' folders, the world's, the data folder). */
    static async browse(source = "data", target = "", options = {}) {
      const list = globalThis.wodxFile?.list ?? globalThis.window?.wodxFile?.list;
      if ( !list ) return {target, files: [], dirs: []};
      const r = await list(String(target ?? ""));
      const ext = options.extensions;
      return {...r, files: ext?.length ? r.files.filter(f => ext.some(e => f.toLowerCase().endsWith(e.toLowerCase()))) : r.files};
    }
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
    static getDragEventData(event) {
      try { return JSON.parse(event?.dataTransfer?.getData("text/plain") || "{}"); } catch { return {}; }
    }
  });
  const uiParts = {};
  for ( const k of ["sidebar", "settings", "players", "hotbar", "combat", "actors", "items"] ) {
    uiParts[k] = stub(`ui.${k}`, {render() {}, rendered: false, element: null});
  }

  return {names, FilePicker, SettingsConfig, Tour, tours, TextEditor, ui: uiParts};
}
