/**
 * The records engine of the WoDX stand-in: documents, collections, flags, embedded documents and UUIDs, with
 * Foundry's documented update rules and document hooks. Written for WoDX; no Foundry source was used.
 *
 * A document keeps its stored data in `_source` (plain JSON, embedded documents excluded) and shows each top-level
 * field as a property. Embedded documents live in their own collections on the parent.
 */
import {deepClone, diffObject, expandObject, mergeObject, getProperty, randomID, isPlainObject} from "./utils.mjs";

/** Set by the core when it installs: hooks, the current user, persistence and the flag scopes in force. */
export const runtime = {
  hooks: null,
  userId: () => globalThis.game?.user?.id ?? null,
  user: () => globalThis.game?.user ?? null,
  markDirty: () => {},
  flagScopes: () => new Set(["core", "world"]),
  worldCollection: () => null
};

const OWNERSHIP = {INHERIT: -1, NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3};

/** A Map of documents that iterates its values, as Foundry's Collection does. */
export class Collection extends Map {
  get contents() { return [...this.values()]; }
  [Symbol.iterator]() { return this.values(); }
  find(fn) { for ( const v of this.values() ) if ( fn(v) ) return v; return undefined; }
  filter(fn) { return this.contents.filter(fn); }
  map(fn) { return this.contents.map(fn); }
  some(fn) { return this.contents.some(fn); }
  every(fn) { return this.contents.every(fn); }
  reduce(fn, init) { return this.contents.reduce(fn, init); }
  getName(name, {strict = false} = {}) {
    const found = this.find(d => d.name === name);
    if ( !found && strict ) throw new Error(`No document named "${name}"`);
    return found;
  }
  get(id, {strict = false} = {}) {
    const found = super.get(id);
    if ( found === undefined && strict ) throw new Error(`No document with id "${id}"`);
    return found;
  }
  toJSON() { return this.contents.map(d => (d?.toObject ? d.toObject() : d)); }
}

/** A world collection: game.actors, game.items and the rest. */
export class WorldCollection extends Collection {
  constructor(documentName) { super(); this.documentName = documentName; }
  get documentClass() { return globalThis.CONFIG?.[this.documentName]?.documentClass; }
  get folders() { return globalThis.game?.folders?.filter(f => f.type === this.documentName) ?? []; }
  render() {}
}

/** The documents of one embedded type inside a parent. */
export class EmbeddedCollection extends Collection {
  constructor(documentName, parent) { super(); this.documentName = documentName; Object.defineProperty(this, "parent", {value: parent}); }
}

/** Fields a document shows by its own accessors rather than straight from _source. */
const OWN_ACCESSORS = new Set(["folder"]);
const EMBEDDED_KEYS = doc => new Set(Object.values(doc.constructor.embedded));

export class Document {
  /** Overridden by each document class. */
  static documentName = "Document";
  static collectionName = null;
  /** Embedded types: {Item: "items"} */
  static embedded = {};
  static defaults = {};

  constructor(data = {}, {parent = null} = {}) {
    const Cls = this.constructor;
    const src = deepClone(isPlainObject(data) ? expandObject(data) : {});
    src._id ??= randomID();
    for ( const [k, v] of Object.entries(Cls.defaults) ) if ( !(k in src) ) src[k] = deepClone(v);
    Object.defineProperty(this, "parent", {value: parent, writable: true, enumerable: false});
    Object.defineProperty(this, "_source", {value: src, writable: true, enumerable: false});
    Object.defineProperty(this, "_fields", {value: new Set(), enumerable: false});
    for ( const [type, key] of Object.entries(Cls.embedded) ) {
      const coll = new EmbeddedCollection(type, this);
      Object.defineProperty(this, key, {value: coll, enumerable: false});
      const list = Array.isArray(src[key]) ? src[key] : [];
      delete src[key];
      const EmbCls = globalThis.CONFIG?.[type]?.documentClass ?? documentClasses[type];
      for ( const d of list ) {
        const child = new EmbCls(d, {parent: this});
        coll.set(child.id, child);
      }
    }
    this._syncFields();
  }

  /** Show each stored top-level field as a property of the document. */
  _syncFields() {
    for ( const k of Object.keys(this._source) ) {
      if ( this._fields.has(k) || OWN_ACCESSORS.has(k) || EMBEDDED_KEYS(this).has(k) ) continue;
      Object.defineProperty(this, k, {get: () => this._source[k], set: v => { this._source[k] = v; }, enumerable: true, configurable: true});
      this._fields.add(k);
    }
    for ( const k of [...this._fields] ) {
      if ( k in this._source ) continue;
      delete this[k];
      this._fields.delete(k);
    }
  }

  get id() { return this._source._id; }
  get documentName() { return this.constructor.documentName; }
  get collectionName() { return this.constructor.collectionName; }
  get isEmbedded() { return !!this.parent; }
  get uuid() {
    return this.parent ? `${this.parent.uuid}.${this.documentName}.${this.id}` : `${this.documentName}.${this.id}`;
  }
  /** The collection this document sits in. */
  get collection() {
    if ( this.parent ) return this.parent.getEmbeddedCollection(this.documentName);
    return runtime.worldCollection(this.documentName);
  }
  get folder() {
    const id = this._source.folder;
    return id ? (globalThis.game?.folders?.get(id) ?? null) : null;
  }
  set folder(v) { this._source.folder = v?.id ?? v ?? null; }
  get sheet() { return {render: () => this, close: () => this, rendered: false}; }

  /* Permissions: the one GM owns everything */
  testUserPermission(user, permission = "OWNER", {exact = false} = {}) {
    const want = typeof permission === "number" ? permission : OWNERSHIP[permission] ?? OWNERSHIP.OWNER;
    if ( user?.isGM ) return true;
    const own = this._source.ownership ?? {};
    const level = own[user?.id] ?? own.default ?? OWNERSHIP.NONE;
    return exact ? level === want : level >= want;
  }
  get isOwner() { return this.testUserPermission(runtime.user(), "OWNER"); }
  get limited() { return !this.testUserPermission(runtime.user(), "OBSERVER"); }
  get visible() { return true; }
  get permission() { return runtime.user()?.isGM ? OWNERSHIP.OWNER : (this._source.ownership?.default ?? 0); }
  get hasPlayerOwner() {
    const own = this._source.ownership ?? {};
    return Object.entries(own).some(([id, l]) => id !== "default" && l >= OWNERSHIP.OWNER && !globalThis.game?.users?.get(id)?.isGM);
  }
  canUserModify(user) { return !!user?.isGM || this.testUserPermission(user, "OWNER"); }

  /** Plain data, embedded documents as arrays. */
  toObject(source = true) {
    const out = deepClone(this._source);
    for ( const [type, key] of Object.entries(this.constructor.embedded) ) {
      out[key] = this[key].contents.map(d => d.toObject(source));
    }
    return out;
  }
  toJSON() { return this.toObject(); }
  clone(data = {}, {save = false, keepId = false} = {}) {
    const d = mergeObject(this.toObject(), data, {inplace: false});
    if ( !keepId ) delete d._id;
    return save ? this.constructor.create(d, {parent: this.parent}) : new this.constructor(d, {parent: this.parent});
  }

  /** Change the stored data directly, with no hooks and no saving (used in pre-create hooks). */
  updateSource(changes = {}, {recursive = true} = {}) {
    const c = expandObject(deepClone(changes));
    delete c._id;
    applyChanges(this._source, c, recursive);
    this._syncFields();
    return c;
  }

  /* Flags */
  static #checkScope(scope) {
    if ( !runtime.flagScopes().has(scope) ) throw new Error(`Flag scope "${scope}" is not a valid scope: it must be core, world, the system or a module`);
  }
  getFlag(scope, key) {
    Document.#checkScope(scope);
    return getProperty(this._source.flags?.[scope], key);
  }
  async setFlag(scope, key, value) {
    Document.#checkScope(scope);
    return this.update({[`flags.${scope}.${key}`]: value});
  }
  async unsetFlag(scope, key) {
    Document.#checkScope(scope);
    const parts = key.split(".");
    const head = parts.slice(0, -1).map(p => `.${p}`).join("");
    return this.update({[`flags.${scope}${head}.-=${parts.at(-1)}`]: null});
  }

  /* Embedded documents */
  getEmbeddedCollection(type) {
    const key = this.constructor.embedded[type];
    if ( !key ) throw new Error(`${this.documentName} has no embedded ${type} documents`);
    return this[key];
  }
  getEmbeddedDocument(type, id, {strict = false} = {}) { return this.getEmbeddedCollection(type).get(id, {strict}); }
  async createEmbeddedDocuments(type, data = [], options = {}) {
    this.getEmbeddedCollection(type);
    return classFor(type).createDocuments(data, {...options, parent: this});
  }
  async updateEmbeddedDocuments(type, updates = [], options = {}) {
    this.getEmbeddedCollection(type);
    return classFor(type).updateDocuments(updates, {...options, parent: this});
  }
  async deleteEmbeddedDocuments(type, ids = [], options = {}) {
    this.getEmbeddedCollection(type);
    return classFor(type).deleteDocuments(ids, {...options, parent: this});
  }

  /* Create, update, delete */
  static async create(data, options = {}) {
    if ( Array.isArray(data) ) return this.createDocuments(data, options);
    const [doc] = await this.createDocuments([data], options);
    return doc;
  }

  static async createDocuments(list = [], {parent = null, keepId = false, ...options} = {}) {
    const name = this.documentName;
    const userId = runtime.userId();
    const created = [];
    for ( const raw of list ) {
      const data = expandObject(deepClone(raw instanceof Document ? raw.toObject() : raw));
      if ( !keepId || !data._id ) data._id = randomID();
      const doc = new this(data, {parent});
      const opts = {...options, keepId, parent};
      if ( (await doc._preCreate?.(data, opts, runtime.user())) === false ) continue;
      if ( runtime.hooks.call(`preCreate${name}`, doc, data, opts, userId) === false ) continue;
      const coll = parent ? parent.getEmbeddedCollection(name) : runtime.worldCollection(name);
      if ( !coll ) throw new Error(`There is no collection for ${name} documents`);
      coll.set(doc.id, doc);
      runtime.markDirty(doc);
      created.push([doc, data, opts]);
    }
    for ( const [doc, data, opts] of created ) {
      doc._onCreate?.(data, opts, userId);
      runtime.hooks.callAll(`create${name}`, doc, opts, userId);
    }
    return created.map(([d]) => d);
  }

  async update(changes = {}, options = {}) {
    const [doc] = await this.constructor.updateDocuments([{...changes, _id: this.id}], {...options, parent: this.parent});
    return doc;
  }

  static async updateDocuments(updates = [], {parent = null, ...options} = {}) {
    const name = this.documentName;
    const userId = runtime.userId();
    const coll = parent ? parent.getEmbeddedCollection(name) : runtime.worldCollection(name);
    const done = [];
    for ( const raw of updates ) {
      const doc = coll.get(raw._id);
      if ( !doc ) throw new Error(`${name} "${raw._id}" does not exist`);
      const opts = {diff: true, recursive: true, ...options, parent};
      let changes = expandObject(deepClone(raw));
      delete changes._id;
      if ( opts.diff && opts.recursive !== false ) changes = diffObject(doc._source, changes, {deletionKeys: true});
      if ( !Object.keys(changes).length ) continue;
      changes._id = doc.id;
      if ( (await doc._preUpdate?.(changes, opts, runtime.user())) === false ) continue;
      if ( runtime.hooks.call(`preUpdate${name}`, doc, changes, opts, userId) === false ) continue;
      const apply = deepClone(changes);
      delete apply._id;
      applyChanges(doc._source, apply, opts.recursive !== false);
      doc._syncFields();
      runtime.markDirty(doc);
      done.push([doc, changes, opts]);
    }
    for ( const [doc, changes, opts] of done ) {
      doc._onUpdate?.(changes, opts, userId);
      runtime.hooks.callAll(`update${name}`, doc, changes, opts, userId);
    }
    return done.map(([d]) => d);
  }

  async delete(options = {}) {
    const [doc] = await this.constructor.deleteDocuments([this.id], {...options, parent: this.parent});
    return doc;
  }

  static async deleteDocuments(ids = [], {parent = null, deleteAll = false, ...options} = {}) {
    const name = this.documentName;
    const userId = runtime.userId();
    const coll = parent ? parent.getEmbeddedCollection(name) : runtime.worldCollection(name);
    if ( deleteAll ) ids = [...coll.keys()];
    const done = [];
    for ( const id of ids ) {
      const doc = coll.get(id);
      if ( !doc ) continue;
      const opts = {...options, parent};
      if ( (await doc._preDelete?.(opts, runtime.user())) === false ) continue;
      if ( runtime.hooks.call(`preDelete${name}`, doc, opts, userId) === false ) continue;
      coll.delete(id);
      runtime.markDirty(doc);
      done.push([doc, opts]);
    }
    for ( const [doc, opts] of done ) {
      doc._onDelete?.(opts, userId);
      runtime.hooks.callAll(`delete${name}`, doc, opts, userId);
    }
    return done.map(([d]) => d);
  }

  static get implementation() { return globalThis.CONFIG?.[this.documentName]?.documentClass ?? this; }
  static get collection() { return runtime.worldCollection(this.documentName); }
}

/** Apply update data to stored data: merge by default, or replace top-level values when recursive is false. */
function applyChanges(source, changes, recursive) {
  if ( recursive ) { mergeObject(source, changes, {performDeletions: true}); return; }
  for ( const [k, v] of Object.entries(changes) ) {
    if ( k.startsWith("-=") ) delete source[k.slice(2)];
    else source[k.startsWith("==") ? k.slice(2) : k] = deepClone(v);
  }
}

/* The document classes */
export const documentClasses = {};
const classFor = type => globalThis.CONFIG?.[type]?.documentClass ?? documentClasses[type];

function define(name, {collection = null, embedded = {}, defaults = {}, extend = null} = {}) {
  const Base = extend ?? Document;
  const cls = {[name]: class extends Base {
    static documentName = name;
    static collectionName = collection;
    static embedded = embedded;
    static defaults = {flags: {}, ...defaults};
  }}[name];
  documentClasses[name] = cls;
  return cls;
}

const OWNED = {ownership: {default: 0}};
export const Actor = define("Actor", {collection: "actors", embedded: {Item: "items", ActiveEffect: "effects"}, defaults: {system: {}, folder: null, ...OWNED}});
export const Item = define("Item", {collection: "items", embedded: {ActiveEffect: "effects"}, defaults: {system: {}, folder: null, ...OWNED}});
export const ActiveEffect = define("ActiveEffect", {collection: null, defaults: {changes: [], disabled: false, statuses: []}});
export const JournalEntry = define("JournalEntry", {collection: "journal", embedded: {JournalEntryPage: "pages"}, defaults: {folder: null, ...OWNED}});
export const JournalEntryPage = define("JournalEntryPage", {defaults: {type: "text", text: {content: ""}, ...OWNED}});
export const Scene = define("Scene", {collection: "scenes", defaults: {active: false, folder: null},
  embedded: {Token: "tokens", Tile: "tiles", Drawing: "drawings", Note: "notes", AmbientLight: "lights", AmbientSound: "sounds",
    Wall: "walls", MeasuredTemplate: "templates", Region: "regions"}});
for ( const t of ["Token", "Tile", "Drawing", "Note", "AmbientLight", "AmbientSound", "Wall", "MeasuredTemplate", "Region"] ) define(t);
export const Folder = define("Folder", {collection: "folders", defaults: {folder: null, sorting: "a"}});
export const ChatMessage = define("ChatMessage", {collection: "messages", defaults: {content: "", whisper: [], speaker: {}}});
export const Combat = define("Combat", {collection: "combats", embedded: {Combatant: "combatants"}, defaults: {active: false, round: 0, turn: 0}});
export const Combatant = define("Combatant");
export const RollTable = define("RollTable", {collection: "tables", embedded: {TableResult: "results"}, defaults: {folder: null}});
export const TableResult = define("TableResult");
export const Macro = define("Macro", {collection: "macros", defaults: {folder: null}});
export const Playlist = define("Playlist", {collection: "playlists", embedded: {PlaylistSound: "sounds"}, defaults: {folder: null}});
export const PlaylistSound = define("PlaylistSound");
export const Cards = define("Cards", {collection: "cards", embedded: {Card: "cards"}, defaults: {folder: null}});
export const Card = define("Card");
export const User = define("User", {collection: "users", defaults: {role: 1, character: null}});

/* Behaviour a few document types need */
Object.defineProperties(Folder.prototype, {
  contents: {get() {
    const coll = runtime.worldCollection(this._source.type);
    return coll ? coll.filter(d => d._source.folder === this.id) : [];
  }},
  children: {get() { return globalThis.game?.folders?.filter(f => f._source.folder === this.id) ?? []; }}
});
Object.defineProperties(User.prototype, {
  isGM: {get() { return (this._source.role ?? 0) >= 3; }},
  isSelf: {get() { return globalThis.game?.user === this; }},
  active: {get() { return this.isSelf; }},
  character: {get() { const id = this._source.character; return id ? globalThis.game?.actors?.get(id) ?? null : null; }}
});
User.prototype.hasRole = function(role) { const r = typeof role === "number" ? role : globalThis.CONST?.USER_ROLES?.[role] ?? 4; return (this._source.role ?? 0) >= r; };
User.prototype.can = function() { return this.isGM; };
User.prototype.hasPermission = function() { return this.isGM; };
Object.defineProperties(Scene.prototype, {
  isView: {get() { return false; }}
});
Object.defineProperties(Combat.prototype, {
  started: {get() { return (this._source.round ?? 0) > 0; }},
  combatant: {get() { return this.combatants.contents[this._source.turn ?? 0] ?? null; }}
});
Object.defineProperties(Actor.prototype, {
  isToken: {get() { return false; }},
  token: {get() { return null; }}
});
Actor.prototype.getActiveTokens = function() { return []; };
Actor.prototype.getRollData = function() { return deepClone(this._source.system ?? {}); };
Object.defineProperties(Item.prototype, {
  actor: {get() { return this.parent instanceof Actor ? this.parent : null; }}
});
ChatMessage.getSpeaker = function({actor = null, alias = null} = {}) {
  return {scene: null, actor: actor?.id ?? null, token: null, alias: alias ?? actor?.name ?? globalThis.game?.user?.name ?? ""};
};
ChatMessage.getWhisperRecipients = function(name) {
  const users = globalThis.game?.users;
  if ( !users ) return [];
  if ( name === "GM" || name === "gm" ) return users.filter(u => u.isGM);
  return users.filter(u => u.name === name);
};

/* UUIDs */
export function fromUuidSync(uuid) {
  if ( typeof uuid !== "string" || !uuid || uuid.startsWith("Compendium.") ) return null;
  const parts = uuid.split(".");
  if ( parts.length < 2 || parts.length % 2 ) return null;
  let doc = runtime.worldCollection(parts[0])?.get(parts[1]) ?? null;
  for ( let i = 2; doc && i < parts.length; i += 2 ) {
    try { doc = doc.getEmbeddedDocument(parts[i], parts[i + 1]) ?? null; }
    catch { doc = null; }
  }
  return doc;
}
export async function fromUuid(uuid) { return fromUuidSync(uuid); }
