/**
 * The parts of Foundry the stand-in does not build yet: they exist so the WoDX code that names them loads, and they
 * do nothing (or say in the console that they did nothing). Every name supplied here is listed so the app can
 * report what is still stubbed. Windows, dice and chat are real now (apps.mjs, dice.mjs, chat.mjs); the map
 * (canvas) is phase 5.
 */
export function makeStubs({ApplicationV2}) {
  const names = [];
  const stub = (name, value) => { names.push(name); return value; };

  const FilePicker = stub("FilePicker", class FilePicker extends ApplicationV2 {
    static implementation = FilePicker;
    constructor(options = {}) { super(options); this.callback = options.callback; this.request = options.current ?? ""; }
    async browse() { console.info("WoDX stand-in | the file picker is not built yet"); return {files: [], dirs: []}; }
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
    static getDragEventData(event) {
      try { return JSON.parse(event?.dataTransfer?.getData("text/plain") || "{}"); } catch { return {}; }
    }
  });
  const canvas = stub("canvas", {ready: false, scene: null, tokens: {placeables: [], controlled: []}, tiles: {placeables: []},
    ping() {}, animatePan() {}});
  const uiParts = {};
  for ( const k of ["sidebar", "controls", "settings", "players", "hotbar", "nav", "combat", "actors", "items"] ) {
    uiParts[k] = stub(`ui.${k}`, {render() {}, rendered: false, element: null});
  }

  return {names, FilePicker, SettingsConfig, Tour, tours, TextEditor, canvas, ui: uiParts};
}
