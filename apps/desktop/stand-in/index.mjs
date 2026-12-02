/**
 * The WoDX stand-in for the Foundry client globals the WoDX modules use: Hooks, game (settings, modules, user,
 * socket, time, world collections), ui.notifications, CONFIG, CONST, foundry.utils, the records engine and empty
 * application classes. Written for WoDX from Foundry's documented API; no Foundry source was used.
 *
 * installStandIn({store, world, modules}) builds everything on globalThis and reads the saved world from `store`
 * (load() -> {files: {"<name>.json": data}}, save(files)). Calling it again starts afresh from the store.
 */
import * as utils from "./utils.mjs";
import * as records from "./records.mjs";
import {makeStubs} from "./stubs.mjs";
import {ContextMenu} from "./context-menu.mjs";
import * as sidebarParts from "./sidebar.mjs";
import * as settingsUI from "./settings-ui.mjs";
import {ClientKeybindings, KEYBINDING_PRECEDENCE} from "./keybindings.mjs";
import {Tour, ToursCollection} from "./tours.mjs";
import {installTokenCombat, sortCombatants, wireCombatTurns} from "./combat.mjs";
import {CombatTracker, wireCombatTracker} from "./combat-tracker.mjs";
import {Hotbar, MacroConfig, registerHotbarKeys} from "./macros.mjs";
import {RollTableSheet} from "./tables.mjs";
import {makeMoreCoreBehaviors, CORE_BEHAVIOR_LABELS, DARKNESS_MODES} from "./region-behaviors.mjs";
import {CalendarData, SIMPLIFIED_GREGORIAN_CALENDAR_CONFIG} from "./calendar.mjs";
import * as data from "./data.mjs";
import * as dice from "./dice.mjs";
import * as apps from "./apps.mjs";
import {makeI18n} from "./i18n.mjs";
import {renderTemplate, loadTemplates, getTemplate, registerFoundryHelpers} from "./templates.mjs";
import {installChat} from "./chat.mjs";
import {makeNotifications} from "./notifications.mjs";
import {CompendiumCollection, installPacks} from "./packs.mjs";
import {makeControls} from "./controls.mjs";
import {JournalEntrySheet, JournalEntryPageSheet} from "./journal.mjs";
import {addSceneCollectionAccessors} from "./scene-docs.mjs";
import * as canvasParts from "./canvas.mjs";
import {makeGrid, BaseGrid, SquareGrid, GridlessGrid, GRID_TYPES, GRID_DIAGONALS} from "./grid.mjs";
import {SceneConfig, RegionConfig, RegionBehaviorConfig, AmbientLightConfig, makeNav} from "./scene-ui.mjs";
import * as lighting from "./lighting.mjs";
import {RegionBehaviorType, wireRegions, makeCoreBehaviors} from "./regions.mjs";
import {KeyboardManager} from "./keyboard.mjs";
import {Color} from "./color.mjs";
import * as audio from "./audio.mjs";
import * as map from "./map.mjs";
import * as mapExtras from "./map-extras.mjs";
import {TextEditor as RichText, wireRichText} from "./texteditor.mjs";
import {openUuid, ImagePopout, showJournal} from "./journal.mjs";
import {FilePicker, wireFilePickerButtons} from "./filepicker.mjs";
import {WorldsApp} from "./worlds-ui.mjs";
import {PlaylistDirectory, wirePlaylistDirectory} from "./playlists-ui.mjs";

const {deepClone} = utils;

/** A store that keeps the world in memory (tests). */
export function memoryStore(initial = {}) {
  let files = deepClone(initial);
  return {
    async load() { return {files: deepClone(files)}; },
    async save(changed) { files = {...files, ...deepClone(changed)}; },
    get files() { return files; }
  };
}

/** Hooks: on, once, off, call (stops at false), callAll (runs every hook). */
function makeHooks() {
  const events = new Map();
  let nextId = 1;
  const listFor = name => { if ( !events.has(name) ) events.set(name, []); return events.get(name); };
  const run = (h, name, args) => {
    if ( h.once ) Hooks.off(name, h.id);
    try { return h.fn(...args); }
    catch (err) { console.error(`Error thrown in hooked function for hook "${name}"`, err); return undefined; }
  };
  const Hooks = {
    get events() { return Object.fromEntries(events); },
    on(name, fn, {once = false} = {}) { const id = nextId++; listFor(name).push({id, fn, once}); return id; },
    once(name, fn) { return Hooks.on(name, fn, {once: true}); },
    off(name, fnOrId) {
      const list = events.get(name);
      if ( !list ) return;
      const i = list.findIndex(h => (typeof fnOrId === "number" ? h.id === fnOrId : h.fn === fnOrId));
      if ( i >= 0 ) list.splice(i, 1);
    },
    call(name, ...args) {
      for ( const h of [...(events.get(name) ?? [])] ) if ( run(h, name, args) === false ) return false;
      return true;
    },
    callAll(name, ...args) {
      for ( const h of [...(events.get(name) ?? [])] ) run(h, name, args);
      return true;
    },
    /** Stand-in only: run every hook and wait for the async ones (used to start the app). */
    async callAllAsync(name, ...args) {
      const results = [...(events.get(name) ?? [])].map(h => run(h, name, args));
      const settled = await Promise.allSettled(results.map(r => Promise.resolve(r)));
      for ( const s of settled ) if ( s.status === "rejected" ) console.error(`Error thrown in hooked function for hook "${name}"`, s.reason);
      return true;
    },
    onError(location, err) { console.error(location, err); }
  };
  return Hooks;
}

const CONST = Object.freeze({
  REGION_DARKNESS_MODES: Object.freeze({OVERRIDE: 0, BRIGHTEN: 1, DARKEN: 2}),
  KEYBINDING_PRECEDENCE,
  DOCUMENT_OWNERSHIP_LEVELS: Object.freeze({INHERIT: -1, NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3}),
  USER_ROLES: Object.freeze({NONE: 0, PLAYER: 1, TRUSTED: 2, ASSISTANT: 3, GAMEMASTER: 4}),
  TEXT_ANCHOR_POINTS: Object.freeze({CENTER: 0, BOTTOM: 1, TOP: 2, LEFT: 3, RIGHT: 4}),
  TABLE_RESULT_TYPES: Object.freeze({TEXT: "text", DOCUMENT: "document"}),
  CHAT_MESSAGE_STYLES: Object.freeze({OTHER: 0, OOC: 1, IC: 2, EMOTE: 3}),
  TOKEN_DISPOSITIONS: Object.freeze({SECRET: -2, HOSTILE: -1, NEUTRAL: 0, FRIENDLY: 1}),
  SETTING_SCOPES: Object.freeze({CLIENT: "client", WORLD: "world", USER: "user"}),
  REGION_EVENTS: Object.freeze({BEHAVIOR_ACTIVATED: "behaviorActivated", BEHAVIOR_DEACTIVATED: "behaviorDeactivated",
    REGION_BOUNDARY: "regionBoundary", TOKEN_ENTER: "tokenEnter", TOKEN_EXIT: "tokenExit", TOKEN_MOVE_IN: "tokenMoveIn",
    TOKEN_MOVE_OUT: "tokenMoveOut", TOKEN_MOVE_WITHIN: "tokenMoveWithin", TOKEN_ANIMATE_IN: "tokenAnimateIn",
    TOKEN_ANIMATE_OUT: "tokenAnimateOut", TOKEN_TURN_START: "tokenTurnStart", TOKEN_TURN_END: "tokenTurnEnd",
    TOKEN_ROUND_START: "tokenRoundStart", TOKEN_ROUND_END: "tokenRoundEnd"}),
  GRID_TYPES,
  GRID_DIAGONALS,
  GRID_SNAPPING_MODES: BaseGrid.SNAPPING_MODES,
  TOKEN_DISPLAY_MODES: Object.freeze({NONE: 0, CONTROL: 10, OWNER_HOVER: 20, HOVER: 30, OWNER: 40, ALWAYS: 50}),
  WALL_SENSE_TYPES: Object.freeze({NONE: 0, LIMITED: 10, NORMAL: 20, PROXIMITY: 30, DISTANCE: 40}),
  WALL_MOVEMENT_TYPES: Object.freeze({NONE: 0, NORMAL: 20}),
  WALL_DOOR_TYPES: Object.freeze({NONE: 0, DOOR: 1, SECRET: 2}),
  WALL_DOOR_STATES: Object.freeze({CLOSED: 0, OPEN: 1, LOCKED: 2}),
  WALL_DIRECTIONS: Object.freeze({BOTH: 0, LEFT: 1, RIGHT: 2}),
  EDGE_SENSE_TYPES: Object.freeze({NONE: 0, LIMITED: 10, NORMAL: 20, PROXIMITY: 30, DISTANCE: 40}),
  REGION_VISIBILITY: Object.freeze({LAYER: 0, GAMEMASTER: 1, ALWAYS: 2}),
  ACTIVE_EFFECT_SHOW_ICON: Object.freeze({NONE: 0, CONDITIONAL: 1, ALWAYS: 2}),
  ACTIVE_EFFECT_MODES: Object.freeze({CUSTOM: 0, MULTIPLY: 1, ADD: 2, DOWNGRADE: 3, UPGRADE: 4, OVERRIDE: 5}),
  PLAYLIST_MODES: Object.freeze({DISABLED: -1, SEQUENTIAL: 0, SHUFFLE: 1, SIMULTANEOUS: 2})
});

const COLLECTIONS = {Actor: "actors", Item: "items", JournalEntry: "journal", Scene: "scenes", Folder: "folders",
  ChatMessage: "messages", Combat: "combats", RollTable: "tables", Macro: "macros", Playlist: "playlists", Cards: "cards", User: "users"};

/**
 * game.model, as Foundry builds it: for each document name, each sub-type the system's template.json lists, and each
 * type a module declares in its manifest's documentTypes (named "<module id>.<type>"), with its default system data.
 */
export function gameModel(systemTemplate = {}, modules = []) {
  const model = {};
  for ( const [doc, def] of Object.entries(systemTemplate ?? {}) ) {
    for ( const type of def?.types ?? [] ) (model[doc] ??= {})[type] = data.templateDefaults(systemTemplate, doc, type);
  }
  for ( const m of modules ) {
    if ( m.active === false ) continue;
    for ( const [doc, types] of Object.entries(m.documentTypes ?? {}) ) {
      for ( const type of Object.keys(types ?? {}) ) (model[doc] ??= {})[`${m.id}.${type}`] = {};
    }
  }
  return model;
}

/**
 * The status effects a Foundry world starts with (CONFIG.statusEffects), by Foundry's documented ids, so the modules'
 * calls for "dead", "prone", "invisible" and the others find them. The names are the app's own words; the pictures
 * are the app's placeholder icon until it has its own.
 */
const CORE_STATUS_EFFECTS = [
  ["dead", "Dead"], ["unconscious", "Unconscious"], ["sleep", "Asleep"], ["stun", "Stunned"], ["prone", "Prone"],
  ["restrain", "Restrained"], ["paralysis", "Paralysed"], ["fly", "Flying"], ["blind", "Blind"], ["deaf", "Deaf"],
  ["silence", "Silenced"], ["fear", "Afraid"], ["burning", "Burning"], ["frozen", "Frozen"], ["shock", "Shocked"],
  ["corrode", "Corroding"], ["bleeding", "Bleeding"], ["disease", "Diseased"], ["poison", "Poisoned"], ["curse", "Cursed"],
  ["regen", "Regenerating"], ["degen", "Wasting"], ["hover", "Hovering"], ["burrow", "Burrowing"], ["upgrade", "Strengthened"],
  ["downgrade", "Weakened"], ["invisible", "Invisible"], ["target", "Targeted"], ["eye", "Watched"], ["bless", "Blessed"],
  ["fireShield", "Fire shield"], ["coldShield", "Cold shield"], ["magicShield", "Magic shield"], ["holyShield", "Holy shield"]
].map(([id, name]) => ({id, name, img: `icons/svg/${id}.svg`}));

export async function installStandIn({store = memoryStore(), world = {id: "world", title: "World", flags: {}},
  modules = [], system = {id: "worldofdarkness", title: "World of Darkness", version: "0.0.0"}, systemTemplate = {}, languages = [], fallbackLanguages = [], languageChoices = {en: "English"}, lang = "en", packagePacks = []} = {}) {
  const g = globalThis;
  const {files = {}} = (await store.load()) ?? {};

  const Hooks = makeHooks();
  g.Hooks = Hooks;

  /* Saving: changed collections, settings and time are written together, a moment after the change */
  const dirty = new Set();
  let timer = null;
  let saving = Promise.resolve();
  const settingValues = new Map(Object.entries(files["settings.json"] ?? {}));
  const savedTime = files["time.json"] ?? {worldTime: 0};
  // Explored fog, by scene then user (Foundry keeps it per user and scene): a picture of the ground seen
  const fogStore = (files["fog.json"] && typeof files["fog.json"] === "object") ? files["fog.json"] : {};
  const flush = async () => {
    clearTimeout(timer); timer = null;
    const out = {};
    Object.assign(out, packFiles?.filesFor([...dirty].filter(c => c === "packs" || c.startsWith("pack:"))) ?? {});
    for ( const c of dirty ) {
      if ( c === "packs" || c.startsWith("pack:") ) continue;
      if ( c === "settings" ) out["settings.json"] = Object.fromEntries(settingValues);
      else if ( c === "time" ) out["time.json"] = {worldTime: game.time.worldTime};
      else if ( c === "fog" ) out["fog.json"] = fogStore;
      else out[`${c}.json`] = game[c].contents.map(d => d.toObject());
    }
    dirty.clear();
    if ( Object.keys(out).length ) saving = saving.then(() => store.save(out));
    await saving;
  };
  let packFiles = null;
  const markDirtyName = name => { dirty.add(name); if ( !timer ) timer = setTimeout(() => { flush().catch(err => console.error("WoDX stand-in | saving failed", err)); }, 50); };
  /** The explored fog kept with the world (fog.json). */
  const fogFiles = {
    get: (sceneId, userId) => fogStore[sceneId]?.[userId] ?? null,
    set(sceneId, userId, data) { (fogStore[sceneId] ??= {})[userId] = data; markDirtyName("fog"); },
    delete(sceneId, userId) {
      if ( !fogStore[sceneId] ) return;
      if ( userId ) delete fogStore[sceneId][userId]; else delete fogStore[sceneId];
      markDirtyName("fog");
    }
  };

  /* Records engine wiring */
  const worldColls = {};
  for ( const [doc, coll] of Object.entries(COLLECTIONS) ) worldColls[doc] = new records.WorldCollection(doc);
  records.runtime.hooks = Hooks;
  records.runtime.worldCollection = name => worldColls[name] ?? null;
  records.runtime.markDirty = doc => {
    let root = doc;
    while ( root.parent ) root = root.parent;
    if ( root.pack ) return markDirtyName(`pack:${root.pack}`);
    const c = root.constructor.collectionName;
    if ( c ) markDirtyName(c);
  };
  const moduleList = modules.map(m => ({id: m.id, title: m.title ?? m.id, active: m.active !== false, version: m.version ?? "0.0.0", api: undefined, flags: m.flags ?? {}}));
  records.runtime.flagScopes = () => new Set(["core", "world", system.id, ...moduleList.map(m => m.id)]);
  records.runtime.documentsReady = false;
  records.runtime.systemDefaults = (documentName, type) => {
    const Model = records.runtime.dataModel(documentName, type);
    if ( Model?.schema ) return Model.schema.getInitialValue();
    return data.templateDefaults(systemTemplate, documentName, type);
  };
  records.runtime.sheetFor = apps.sheetFor;

  /* CONFIG and foundry */
  const stubs = makeStubs({ApplicationV2: apps.ApplicationV2});
  // Built now (parity phase 3): no longer stubs
  for ( const n of ["SettingsConfig", "Tour", "game.tours", "ui.sidebar", "ui.settings", "ui.actors", "ui.items", "ui.combat", "ui.hotbar", "TextEditor", "FilePicker"] ) {
    const i = stubs.names.indexOf(n);
    if ( i >= 0 ) stubs.names.splice(i, 1);
  }
  const CONFIG = {
    time: {worldCalendarClass: CalendarData, worldCalendarConfig: deepClone(SIMPLIFIED_GREGORIAN_CALENDAR_CONFIG),
      formatters: {timestamp: (cal, c, o) => cal.constructor.formatTimestamp(cal, c, o)}, roundTime: 6, turnTime: 0},
    TextEditor: {enrichers: []},
    ChatMessage: {}, statusEffects: CORE_STATUS_EFFECTS.map(e => ({...e})), weatherEffects: {}, debug: {hooks: false},
    specialStatusEffects: {DEFEATED: "dead", INVISIBLE: "invisible", BLIND: "blind", BURROW: "burrow", HOVER: "hover", FLY: "fly"},
    // The sounds Foundry names (dice, lock, notification, combat): the app's own, made for WoDX
    sounds: {...audio.CORE_SOUNDS},
    Dice: {rolls: [dice.Roll], terms: {d: dice.Die}, randomUniform: dice.randomUniform},
    ui: {},
    RegionBehavior: {dataModels: {}, typeLabels: {}, typeHints: {}, typeIcons: {}},
    Canvas: {polygonBackends: {...canvasParts.polygonBackends}, doorControlClass: canvasParts.DoorControl}
  };
  for ( const [name, cls] of Object.entries(records.documentClasses) ) {
    CONFIG[name] = {...(CONFIG[name] ?? {}), documentClass: cls, collection: worldColls[name] ? records.WorldCollection : records.EmbeddedCollection,
      dataModels: {}, typeLabels: {}, sheetClasses: {}};
  }
  // The core region behaviours (teleportToken); the modules add theirs in init
  for ( const [type, Model] of Object.entries(makeCoreBehaviors()) ) {
    CONFIG.RegionBehavior.dataModels[type] = Model;
    CONFIG.RegionBehavior.typeLabels[type] = "Teleport token";
    CONFIG.RegionBehavior.typeIcons[type] = "fa-solid fa-person-walking-arrow-right";
  }
  // The other core behaviours Foundry documents (scrolling text, pause, darkness, macros, scripts, toggles...)
  for ( const [type, Model] of Object.entries(makeMoreCoreBehaviors()) ) {
    CONFIG.RegionBehavior.dataModels[type] = Model;
    CONFIG.RegionBehavior.typeLabels[type] = CORE_BEHAVIOR_LABELS[type]?.[0] ?? type;
    CONFIG.RegionBehavior.typeIcons[type] = CORE_BEHAVIOR_LABELS[type]?.[1] ?? "fa-solid fa-cube";
  }
  // Combat: the initiative roll the system names in its manifest (Foundry's default otherwise)
  CONFIG.Combat.initiative = {formula: system.initiative ?? null, decimals: 2};
  installTokenCombat(records.documentClasses.Token);
  wireCombatTurns();
  g.CONFIG = CONFIG;
  g.CONST = CONST;
  const COLLECTION_CLASSES = {Actors: "Actor", Items: "Item", Journal: "JournalEntry", Scenes: "Scene", Folders: "Folder",
    ChatMessages: "ChatMessage", CombatEncounters: "Combat", RollTables: "RollTable", Macros: "Macro", Playlists: "Playlist",
    CardStacks: "Cards", Users: "User"};
  const collections = Object.fromEntries(Object.entries(COLLECTION_CLASSES).map(([k, doc]) => [k, apps.sheetCollection(doc)]));
  // Rich text: links, inline rolls, embeds, secret text and the modules' enrichers (texteditor.mjs)
  const TextEditor = RichText;
  wireRichText({openUuid});
  wireFilePickerButtons();
  // Showing an entry or a picture to the players (journal.mjs)
  g.ImagePopout = ImagePopout;
  for ( const name of ["JournalEntry", "JournalEntryPage"] ) records.documentClasses[name].prototype.show = function(_mode, force = true) { return showJournal(this, {force}); };
  g.foundry = {
    utils: {...utils, Collection: records.Collection, Color,
      fetchJsonWithTimeout: async (url, init = {}) => (await fetch(url, init)).json(),
      /** The document class for a document name ("Actor"), as CONFIG sets it. */
      getDocumentClass: name => g.CONFIG?.[name]?.documentClass ?? null,
      /**
       * Save text as a file: the app asks where with the system's save dialog (through the main process); a page
       * without that (a test in Node) gets nothing saved and false back.
       */
      saveDataToFile: (data, type = "text/plain", filename = "data.txt") => {
        const fileApi = g.wodxFile ?? g.window?.wodxFile;
        if ( fileApi?.save ) return fileApi.save({data: String(data), type, filename});
        console.warn("WoDX stand-in | there is no way to save a file here");
        return Promise.resolve(false);
      },
      /** The text of a File the person picked. */
      readTextFromFile: file => file.text(),
      /** Ask for a text file with the system's open dialog: its text, or null when none is picked. */
      openTextFile: ({title = "Open a file", extensions = ["json"]} = {}) => {
        const fileApi = g.wodxFile ?? g.window?.wodxFile;
        return fileApi?.open ? fileApi.open({title, extensions}) : Promise.resolve(null);
      },
      /**
       * Reload the page once, a moment after the last call, with every change saved first. It returns true so a
       * caller's `debouncedReload?.() ?? location.reload()` takes this path and does not reload before the save.
       */
      debouncedReload: (() => {
        const later = utils.debounce(async () => {
          try { await g.game?.wodxStandIn?.flush?.(); } finally { g.location?.reload?.(); }
        }, 250);
        return (...args) => { later(...args); return true; };
      })()},
    data: {CalendarData, SIMPLIFIED_GREGORIAN_CALENDAR_CONFIG: deepClone(SIMPLIFIED_GREGORIAN_CALENDAR_CONFIG), fields: data.fields, regionBehaviors: {RegionBehaviorType}},
    documents: {...records.documentClasses, BaseDocument: records.Document, collections: {...collections, CompendiumCollection}},
    abstract: {Document: records.Document, DataModel: data.DataModel, TypeDataModel: data.TypeDataModel},
    dice: {Roll: dice.Roll, terms: {Die: dice.Die, DiceTerm: dice.DiceTerm, NumericTerm: dice.NumericTerm, OperatorTerm: dice.OperatorTerm, RollTerm: dice.RollTerm}},
    applications: {
      api: {ApplicationV2: apps.ApplicationV2, HandlebarsApplicationMixin: apps.HandlebarsApplicationMixin, DialogV2: apps.DialogV2, DocumentSheetV2: apps.DocumentSheetV2},
      sheets: {ActorSheetV2: apps.ActorSheetV2, ItemSheetV2: apps.ItemSheetV2},
      apps: {FilePicker, DocumentSheetConfig: apps.DocumentSheetConfig, ImagePopout},
      settings: {SettingsConfig: settingsUI.SettingsConfig},
      sidebar: {Sidebar: sidebarParts.Sidebar, AbstractSidebarTab: sidebarParts.AbstractSidebarTab, DocumentDirectory: sidebarParts.DocumentDirectory,
        tabs: {ChatLog: sidebarParts.ChatLog, ActorDirectory: sidebarParts.ActorDirectory, ItemDirectory: sidebarParts.ItemDirectory,
          JournalDirectory: sidebarParts.JournalDirectory, SceneDirectory: sidebarParts.SceneDirectory, RollTableDirectory: sidebarParts.RollTableDirectory,
          CardsDirectory: sidebarParts.CardsDirectory, MacroDirectory: sidebarParts.MacroDirectory, PlaylistDirectory,
          CompendiumDirectory: sidebarParts.CompendiumDirectory, Settings: sidebarParts.Settings},
        apps: {ModuleManagement: settingsUI.ModuleManagement, ControlsConfig: settingsUI.ControlsConfig, ToursManagement: settingsUI.ToursManagement, WorldsApp,
          Compendium: sidebarParts.CompendiumApp}},
      handlebars: {renderTemplate, loadTemplates, getTemplate},
      ux: {TextEditor: {implementation: TextEditor}, Tabs: apps.Tabs, DragDrop: apps.DragDrop, FormDataExtended: apps.FormDataExtended, ContextMenu},
      elements: {HTMLProseMirrorElement: apps.HTMLProseMirrorElement},
      instances: apps.instances
    },
    appv1: {
      api: {Application: apps.Application, FormApplication: apps.FormApplication, Dialog: apps.Dialog, DocumentSheet: apps.DocumentSheet},
      sheets: {ActorSheet: apps.ActorSheet, ItemSheet: apps.ItemSheet}
    },
    nue: {Tour},
    canvas: {Canvas: canvasParts.Canvas, placeables: {Token: canvasParts.Token, Tile: canvasParts.Tile, Note: canvasParts.Note, Wall: canvasParts.Wall, AmbientLight: canvasParts.AmbientLight, AmbientSound: audio.AmbientSoundObject,
        Drawing: map.Drawing, MeasuredTemplate: map.MeasuredTemplate},
      sources: {PointLightSource: lighting.PointLightSource, PointDarknessSource: lighting.PointDarknessSource, PointVisionSource: lighting.PointVisionSource,
        GlobalLightSource: lighting.GlobalLightSource},
      containers: {DoorControl: canvasParts.DoorControl},
      TextureLoader: canvasParts.TextureLoader, loadTexture: canvasParts.loadTexture},
    grid: {BaseGrid, SquareGrid, GridlessGrid},
    audio: {Sound: audio.Sound, AudioHelper: audio.AudioHelper}
  };
  g.foundry.helpers = {interaction: {KeyboardManager}};
  g.KeyboardManager = KeyboardManager;
  g.Color = Color;
  g.getDocumentClass = name => g.CONFIG?.[name]?.documentClass ?? null;
  for ( const [name, cls] of Object.entries(records.documentClasses) ) g[name] = cls;
  g.TokenDocument = records.documentClasses.Token;
  g.TileDocument = records.documentClasses.Tile;
  g.SceneDocument = records.documentClasses.Scene;
  // As in Foundry, the bare names Token, Tile and Note are the objects on the map; their documents are TokenDocument...
  g.Token = canvasParts.Token;
  g.Tile = canvasParts.Tile;
  g.Note = canvasParts.Note;
  g.TextureLoader = canvasParts.TextureLoader;
  g.loadTexture = canvasParts.loadTexture;
  CONFIG.Token.objectClass = canvasParts.Token;
  CONFIG.Tile.objectClass = canvasParts.Tile;
  CONFIG.Note.objectClass = canvasParts.Note;
  if ( CONFIG.AmbientLight ) CONFIG.AmbientLight.objectClass = canvasParts.AmbientLight;
  g.Collection = records.Collection;
  g.CompendiumCollection = CompendiumCollection;
  g.fromUuid = records.fromUuid;
  g.fromUuidSync = records.fromUuidSync;
  Object.assign(g, {Application: apps.Application, FormApplication: apps.FormApplication, Dialog: apps.Dialog,
    DocumentSheetConfig: apps.DocumentSheetConfig, FilePicker, Tour, TextEditor, ContextMenu,
    Roll: dice.Roll, Die: dice.Die, renderTemplate, loadTemplates, getTemplate, FormDataExtended: apps.FormDataExtended});
  if ( g.Handlebars ) registerFoundryHelpers();

  /* Notifications: to the console, the page and any listener (onToast) */
  const standIn = {
    stubs: stubs.names,
    flush,
    onToast: null,
    store
  };
  g.ui = {
    windows: apps.v1Windows,
    notifications: makeNotifications({i18n: () => g.game?.i18n ?? null, listener: () => standIn.onToast}),
    ...stubs.ui
  };
  g.ui.controls = makeControls({hooks: Hooks});
  // The core sheets: what a journal entry opens on unless a module registers its own
  apps.DocumentSheetConfig.registerSheet("JournalEntry", "core", JournalEntrySheet, {label: "Journal entry"});
  apps.DocumentSheetConfig.registerSheet("JournalEntryPage", "core", JournalEntryPageSheet, {label: "Journal page"});
  // The map: a scene is drawn when it is viewed (scene.view()), and redrawn as its documents change
  const canvas = new canvasParts.Canvas();
  canvasParts.wireCanvas(canvas, Hooks);
  wireRegions(Hooks);
  // Sound: ambient sounds heard from the controlled tokens, a sound played at a place, playlists and chat sounds
  canvas.sounds.playAtPosition = audio.playAtPosition;
  canvas.sounds.ObjectClass = audio.AmbientSoundObject;
  canvas.sounds.options.objectClass = audio.AmbientSoundObject;
  standIn.fog = fogFiles;
  // The rest of the map: drawings, templates, the other layers' tools and windows, the ruler, levels and kept fog
  map.installMap({canvas, hooks: Hooks, fogStore: fogFiles, AmbientSoundClass: audio.AmbientSoundObject, DocumentSheetConfig: apps.DocumentSheetConfig});
  map.addLevelFields(records.documentClasses);
  // Weather, token rings, the tile HUD, the token window with its tabs, map helpers, regions on levels
  mapExtras.installMapExtras({canvas, hooks: Hooks, classes: records.documentClasses, foundry: g.foundry, CONFIG, DocumentSheetConfig: apps.DocumentSheetConfig});
  records.runtime.regionLevelTest = mapExtras.regionHasTokenLevel;
  canvas.onTokenDrag = (token, at, event) => mapExtras.measureTokenDrag(canvas, token, at, event);
  canvas.onTokenDragEnd = () => canvas.controls.ruler?.clear?.();
  audio.setAmbientFilter(map.onViewedLevel);
  canvas.sounds.refresh = (options = {}) => audio.refreshAmbient(options);
  g.AudioHelper = audio.AudioHelper;
  audio.wireAudio(Hooks);
  g.canvas = canvas;
  g.ui.nav = makeNav();
  for ( const h of ["createScene", "updateScene", "deleteScene"] ) Hooks.on(h, () => g.ui.nav.render());
  apps.DocumentSheetConfig.registerSheet("Scene", "core", SceneConfig, {label: "Scene settings"});
  apps.DocumentSheetConfig.registerSheet("Region", "core", RegionConfig, {label: "Region settings"});
  apps.DocumentSheetConfig.registerSheet("RegionBehavior", "core", RegionBehaviorConfig, {label: "Behaviour settings"});
  apps.DocumentSheetConfig.registerSheet("AmbientLight", "core", AmbientLightConfig, {label: "Light settings"});
  apps.DocumentSheetConfig.registerSheet("Macro", "core", MacroConfig, {label: "Macro"});
  apps.DocumentSheetConfig.registerSheet("RollTable", "core", RollTableSheet, {label: "Roll table"});
  g.ui.chat = installChat({records, Roll: dice.Roll, hooks: Hooks, withPanel: !!g.document?.body});
  // The sidebar (on a page only): its tabs, with the chat panel as the chat tab
  if ( g.document?.body ) {
    standIn.sidebar = sidebarParts.installSidebar({chatPanel: g.ui.chat, extra: {combat: wireCombatTracker(new CombatTracker()), playlists: wirePlaylistDirectory(new PlaylistDirectory())}});
    // The hotbar along the foot of the map, drawn again when the user's slots or a macro change
    g.ui.hotbar = new Hotbar();
    const redrawBar = () => { if ( g.ui.hotbar.rendered ) g.ui.hotbar.render(); };
    Hooks.on("updateUser", (u, changes) => { if ( u.id === g.game?.user?.id && "hotbar" in (changes ?? {}) ) redrawBar(); });
    for ( const h of ["updateMacro", "deleteMacro"] ) Hooks.on(h, redrawBar);
  }

  /* Settings */
  const registered = new Map();
  const cast = (cfg, v) => {
    if ( v === null || v === undefined ) return v;
    if ( cfg.type === Number ) return Number(v);
    if ( cfg.type === Boolean ) return !!v;
    if ( cfg.type === String ) return String(v);
    return v;
  };
  /**
   * The stored settings, as Foundry's game.settings.storage gives them: "world" a list of setting records (key, value,
   * _source with the value as JSON text, delete()), "client" a store with getItem and setItem. Both read the same
   * values the app keeps in settings.json.
   */
  const settingRecord = key => {
    const value = settingValues.get(key);
    return {key, value: deepClone(value), user: null, _source: {key, value: JSON.stringify(value ?? null)},
      async delete() { settingValues.delete(key); markDirtyName("settings"); return this; },
      /** Change the stored value (given as JSON text, as Foundry stores it, or as the value itself). */
      async update(changes = {}) {
        if ( !("value" in changes) ) return this;
        let v = changes.value;
        if ( typeof v === "string" ) { try { v = JSON.parse(v); } catch { /* plain text stays text */ } }
        settingValues.set(key, v);
        markDirtyName("settings");
        return settingRecord(key);
      }};
  };
  const scopeOf = key => registered.get(key)?.scope ?? "world";
  const storage = new Map([
    ["world", {
      get contents() { return [...settingValues.keys()].filter(k => scopeOf(k) !== "client").map(settingRecord); },
      find(fn) { return this.contents.find(fn); },
      filter(fn) { return this.contents.filter(fn); },
      get(id) { return this.contents.find(r => r.key === id) ?? null; },
      getSetting(key) { return settingValues.has(key) ? settingRecord(key) : null; },
      [Symbol.iterator]() { return this.contents[Symbol.iterator](); },
      get size() { return this.contents.length; }
    }],
    ["client", {
      getItem: key => (settingValues.has(key) ? JSON.stringify(settingValues.get(key)) : null),
      setItem: (key, value) => { let v = value; try { v = JSON.parse(value); } catch { /* kept as text */ } settingValues.set(key, v); markDirtyName("settings"); },
      removeItem: key => { settingValues.delete(key); markDirtyName("settings"); },
      get length() { return [...settingValues.keys()].filter(k => scopeOf(k) === "client").length; }
    }]
  ]);
  const settings = {
    settings: registered,
    storage,
    menus: new Map(),
    register(ns, key, cfg = {}) {
      if ( !ns || !key ) throw new Error("You must specify both a namespace and a key for a setting");
      registered.set(`${ns}.${key}`, {...cfg, namespace: ns, key, id: `${ns}.${key}`, scope: cfg.scope ?? "client"});
    },
    registerMenu(ns, key, cfg) { this.menus.set(`${ns}.${key}`, cfg); },
    get(ns, key) {
      const id = `${ns}.${key}`;
      const cfg = registered.get(id);
      if ( !cfg ) throw new Error(`"${id}" is not a registered game setting`);
      return deepClone(settingValues.has(id) ? settingValues.get(id) : cfg.default);
    },
    async set(ns, key, value, options = {}) {
      const id = `${ns}.${key}`;
      const cfg = registered.get(id);
      if ( !cfg ) throw new Error(`"${id}" is not a registered game setting`);
      const v = deepClone(cast(cfg, value));
      if ( cfg.choices && !(v in cfg.choices) ) console.warn(`WoDX stand-in | ${v} is not one of the choices for ${id}`);
      const existed = settingValues.has(id);
      settingValues.set(id, v);
      markDirtyName("settings");
      const doc = {key: id, value: deepClone(v), scope: cfg.scope};
      Hooks.callAll(existed ? "updateSetting" : "createSetting", doc, {value: v}, options, game.user?.id);
      await cfg.onChange?.(deepClone(v), options);
      return v;
    }
  };

  /* Users: the one GM */
  const users = worldColls.User;
  for ( const u of files["users.json"] ?? [] ) users.set(u._id, new records.User(u));
  if ( !users.size ) {
    const gm = new records.User({name: "Storyteller", role: CONST.USER_ROLES.GAMEMASTER});
    users.set(gm.id, gm);
    markDirtyName("users");
  }
  const gm = users.find(u => u.isGM);
  Object.defineProperty(users, "activeGM", {get: () => gm, configurable: true});
  Object.defineProperty(users, "players", {get: () => users.filter(u => !u.isGM), configurable: true});

  /* Socket: Foundry does not send a client's own messages back to it; loopback() delivers them here on purpose */
  const handlers = new Map();
  const socket = {
    sent: [],
    on(name, fn) { if ( !handlers.has(name) ) handlers.set(name, []); handlers.get(name).push(fn); },
    off(name) { handlers.delete(name); },
    emit(name, data, ...rest) {
      socket.sent.push({name, data: deepClone(data)});
      const ack = rest.find(r => typeof r === "function");
      if ( ack ) setTimeout(() => ack(), 0);
      return true;
    },
    async loopback() {
      const msgs = socket.sent.splice(0);
      for ( const m of msgs ) for ( const fn of handlers.get(m.name) ?? [] ) await fn(deepClone(m.data));
    }
  };

  /* Time */
  let worldTime = Number(savedTime.worldTime) || 0;
  const time = {
    calendar: null,
    get worldTime() { return worldTime; },
    get components() { return this.calendar?.timeToComponents(worldTime); },
    initializeCalendar() {
      this.calendar = new CONFIG.time.worldCalendarClass(deepClone(CONFIG.time.worldCalendarConfig));
      return this.calendar;
    },
    async advance(seconds, options = {}) { return this.set(worldTime + Number(seconds), options); },
    async set(t, options = {}) {
      const delta = Number(t) - worldTime;
      worldTime = Number(t);
      markDirtyName("time");
      Hooks.callAll("updateWorldTime", worldTime, delta, options, game.user?.id);
      return worldTime;
    }
  };

  /* Languages */
  const i18n = makeI18n(lang);
  // English under the chosen language (Foundry's fallback); with English chosen, the files are the same
  for ( const l of fallbackLanguages ) i18n.addFallback(l);
  for ( const l of languages ) i18n.add(l);

  /* Modules */
  const moduleMap = new Map(moduleList.map(m => [m.id, m]));

  /* game */
  const game = {
    world: deepClone(world),
    system: {...deepClone(system), get id() { return system.id; },
      /** The system's document types, {Actor: {Vampire: {}, ...}, Item: {...}}, from template.json as Foundry gives them. */
      documentTypes: Object.fromEntries(Object.entries(systemTemplate ?? {}).filter(([, d]) => Array.isArray(d?.types))
        .map(([doc, d]) => [doc, Object.fromEntries(d.types.map(t => [t, {}]))]))},
    version: "14.369",
    release: {generation: 14, build: 369, version: "14.369"},
    get data() { return {users: users.contents.map(u => u.toObject()), world: deepClone(world)}; },
    get userId() { return gm.id; },
    user: gm,
    users,
    settings,
    socket,
    time,
    modules: moduleMap,
    i18n,
    keybindings: new ClientKeybindings().bind(),
    keyboard: new KeyboardManager().bind(),
    tours: new ToursCollection(),
    packs: Object.assign(new records.Collection(), {documentName: "Pack"}),
    model: gameModel(systemTemplate, modules),
    paused: false,
    togglePause(pause, {broadcast = false} = {}) { this.paused = pause ?? !this.paused; Hooks.callAll("pauseGame", this.paused); return this.paused; },
    get combat() { return worldColls.Combat.find(c => c.active) ?? null; },
    ready: false,
    audio: new audio.AudioHelper(),
    wodxStandIn: standIn
  };
  for ( const [doc, coll] of Object.entries(COLLECTIONS) ) {
    if ( doc === "User" ) continue;
    game[coll] = worldColls[doc];
    const Cls = records.documentClasses[doc];
    for ( const d of files[`${coll}.json`] ?? [] ) worldColls[doc].set(d._id, new Cls(d));
  }
  /** The world collections by document name, as Foundry's game.collections ("Actor" to game.actors). */
  game.collections = new records.Collection(Object.entries(worldColls).map(([doc, coll]) => [doc, coll]));
  g.game = game;
  // The number keys run the hotbar's slots (Foundry's core key actions)
  registerHotbarKeys(game.keybindings);
  addSceneCollectionAccessors(game.scenes);

  /* The world's compendium packs */
  packFiles = installPacks({files, packs: game.packs, markDirty: markDirtyName, hooks: Hooks, packagePacks});
  records.runtime.pack = id => game.packs.get(id) ?? null;

  /* Core settings the system reads */
  // The language: which of the system's and modules' language files are read (English fills in what one lacks). It is
  // read before the world starts, so a change takes effect on the next start.
  settings.register("core", "language", {name: "Language", hint: "The language of the system and modules. English fills in what a translation lacks.",
    scope: "client", config: true, type: String, choices: {...languageChoices}, default: "en", requiresReload: true});
  // The default sheet for each document type the Storyteller chose ({Actor: {Vampire: "<scope>.<Class>"}})
  // The person's own keys for the key actions, and how far each tour got
  settings.register("core", "keybindings", {scope: "client", config: false, type: Object, default: {}, onChange: () => game.keybindings._index()});
  settings.register("core", "tourProgress", {scope: "client", config: false, type: Object, default: {}});
  settings.register("core", "sheetClasses", {scope: "world", config: false, type: Object, default: {}});
  audio.registerAudioSettings(settings);
  settings.register("core", "rollMode", {scope: "client", config: false, type: String, default: "publicroll"});
  settings.register("core", "uiConfig", {scope: "client", config: false, type: Object, default: {colorScheme: {applications: "dark", interface: "dark"}}});

  /** Prepare every document, as Foundry does once the world has loaded (after "setup", before "ready"). */
  standIn.prepareDocuments = () => {
    // The world's documents were read before the system and modules set their document classes (CONFIG.Actor.
    // documentClass and the rest) in init; Foundry makes them after that, so each is made again in its class now.
    const recast = coll => {
      for ( const d of [...coll.values()] ) {
        const Cls = g.CONFIG?.[d.documentName]?.documentClass;
        if ( Cls && d.constructor !== Cls ) coll.set(d.id, new Cls(d.toObject(), {pack: d.pack}));
      }
    };
    for ( const coll of Object.values(worldColls) ) recast(coll);
    for ( const pack of game.packs ) recast(pack);
    records.runtime.documentsReady = true;
    for ( const coll of Object.values(worldColls) ) for ( const d of coll ) d.reset();
    for ( const pack of game.packs ) for ( const d of pack ) d.reset();
  };
  return standIn;
}
