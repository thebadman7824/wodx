/**
 * The records engine of the WoDX stand-in: documents, collections, flags, embedded documents and UUIDs, with
 * Foundry's documented update rules and document hooks. Written for WoDX; no Foundry source was used.
 *
 * A document keeps its stored data in `_source` (plain JSON, embedded documents excluded) and shows each top-level
 * field as a property. Embedded documents live in their own collections on the parent.
 */
import {deepClone, diffObject, expandObject, mergeObject, getProperty, setProperty, randomID, isPlainObject} from "./utils.mjs";
import {toPlain} from "./data.mjs";

/** Set by the core when it installs: hooks, the current user, persistence and the flag scopes in force. */
export const runtime = {
  hooks: null,
  userId: () => globalThis.game?.user?.id ?? null,
  user: () => globalThis.game?.user ?? null,
  markDirty: () => {},
  flagScopes: () => new Set(["core", "world"]),
  worldCollection: () => null,
  /** The compendium pack with this collection id ("world.<name>"), or null. */
  pack: () => null,
  /** True once the world has loaded and its documents have been prepared (before "ready"), as in Foundry. */
  documentsReady: false,
  /** Default system data for a document type (template.json or the type's data model). */
  systemDefaults: () => ({}),
  /** The data model class registered for a document type, or null. */
  dataModel: (documentName, type) => globalThis.CONFIG?.[documentName]?.dataModels?.[type] ?? null,
  /** The sheet for a document (set when the windows are installed). */
  sheetFor: () => null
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
  constructor(documentName) {
    super();
    this.documentName = documentName;
    /** Ids of stored documents that could not be read as their type; getInvalid gives them (Foundry's invalidDocumentIds). */
    this.invalidDocumentIds = new Set();
    Object.defineProperty(this, "_invalid", {value: new Map(), enumerable: false});
  }
  get documentClass() { return globalThis.CONFIG?.[this.documentName]?.documentClass; }
  get folders() { return globalThis.game?.folders?.filter(f => f.type === this.documentName) ?? []; }
  render() {}

  /** Keep a stored document that could not be read, so getInvalid can give it. */
  _markInvalid(doc) { this.invalidDocumentIds.add(doc.id); this._invalid.set(doc.id, doc); }

  /** A document that could not be read as its type; with strict (the default) an id that is not invalid throws. */
  getInvalid(id, {strict = true} = {}) {
    const doc = this._invalid.get(id);
    if ( doc ) return doc;
    if ( strict ) throw new Error(`${id} does not exist in the invalid ${this.documentName} collection`);
    return undefined;
  }

  /** The data of a compendium document, ready to make a world document from (Foundry's fromCompendium). */
  fromCompendium(document, {clearSort = true, clearOwnership = true, keepId = false, clearFolder = false} = {}) {
    const data = document instanceof Document ? document.toObject() : deepClone(document);
    if ( !keepId ) delete data._id;
    if ( clearSort ) delete data.sort;
    if ( clearOwnership ) delete data.ownership;
    if ( clearFolder ) delete data.folder;
    if ( data._stats ) delete data._stats.compendiumSource;
    return data;
  }

  /** Make a world document from one in a pack, with changes on top (Foundry's importFromCompendium). */
  async importFromCompendium(pack, id, updateData = {}, options = {}) {
    if ( pack?.documentName !== this.documentName ) throw new Error(`The ${pack?.collection} pack does not hold ${this.documentName} documents`);
    const source = await pack.getDocument(id);
    if ( !source ) return null;
    const data = this.fromCompendium(source, options);
    setProperty(data, "_stats.compendiumSource", source.uuid);
    return this.documentClass.create(mergeObject(data, updateData, {inplace: false}), {keepId: !!options.keepId, ...options});
  }
}

/** The documents of one embedded type inside a parent. */
export class EmbeddedCollection extends Collection {
  constructor(documentName, parent) { super(); this.documentName = documentName; Object.defineProperty(this, "parent", {value: parent}); }
}

/** Fields a document shows by its own accessors rather than straight from _source. */
const OWN_ACCESSORS = new Set(["folder"]);
/**
 * Fields a class reads through getters of its own that can still be set on a document, as stored fields can (the value
 * set shows until the document is rebuilt). Used for fields a document stores under the same name.
 */
export function assignableFields(proto, getters) {
  for ( const [k, get] of Object.entries(getters) ) {
    Object.defineProperty(proto, k, {configurable: true, enumerable: false,
      get() { return this._assigned?.has(k) ? this._prepared?.[k] : get.call(this); },
      set(v) {
        if ( !this._assigned ) Object.defineProperty(this, "_assigned", {value: new Set(), writable: true, enumerable: false, configurable: true});
        this._assigned.add(k);
        if ( this._prepared ) this._prepared[k] = v;
      }});
  }
}

/**
 * The getters a document class reads some of its fields through (a combatant's name falls back to its token's, a
 * table result's description to its text), by field, from the class up to Document. Read each time, so a getter a
 * module adds later counts too.
 */
function classGetter(Cls, k) {
  for ( let p = Cls.prototype; p && p !== Document.prototype && p !== Object.prototype; p = Object.getPrototypeOf(p) ) {
    const d = Object.getOwnPropertyDescriptor(p, k);
    if ( d ) return typeof d.get === "function" ? d.get : null;
  }
  return null;
}
const EMBEDDED_KEYS = doc => new Set(Object.values(doc.constructor.embedded));

export class Document {
  /** Overridden by each document class. */
  static documentName = "Document";
  static collectionName = null;
  /** Embedded types: {Item: "items"} */
  static embedded = {};
  static defaults = {};

  constructor(data = {}, {parent = null, pack = null} = {}) {
    const Cls = this.constructor;
    const src = deepClone(isPlainObject(data) ? expandObject(data) : {});
    src._id ??= randomID();
    for ( const [k, v] of Object.entries(Cls.defaults) ) {
      if ( !(k in src) ) src[k] = deepClone(v);
      // A default that is an object fills in the keys the data leaves out (a token's texture, a scene's grid)
      else if ( isPlainObject(v) && isPlainObject(src[k]) && Object.keys(v).length ) src[k] = mergeObject(deepClone(v), src[k], {inplace: false});
    }
    if ( Cls.hasTypeData && src.type !== undefined ) {
      const defaults = runtime.systemDefaults(Cls.documentName, src.type) ?? {};
      src.system = mergeObject(deepClone(defaults), isPlainObject(src.system) ? src.system : {}, {inplace: false});
    }
    Object.defineProperty(this, "parent", {value: parent, writable: true, enumerable: false});
    /** The compendium pack the document is in ("world.<name>"), or null; an embedded document reads its parent's. */
    Object.defineProperty(this, "_pack", {value: parent ? null : pack, writable: true, enumerable: false});
    Object.defineProperty(this, "_source", {value: src, writable: true, enumerable: false});
    Object.defineProperty(this, "_fields", {value: new Set(), enumerable: false});
    Object.defineProperty(this, "_prepared", {value: {}, writable: true, enumerable: false});
    /** The windows showing this document, by app id: they redraw when it changes. */
    Object.defineProperty(this, "apps", {value: {}, enumerable: false});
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
    this._rebuild();
  }

  /* Prepared data: what the document shows is a copy of its stored data, which preparation may add to */

  /** Build the shown copy from the stored data again (this document and its embedded documents). */
  _rebuild() {
    const out = {};
    const embedded = EMBEDDED_KEYS(this);
    for ( const [k, v] of Object.entries(this._source) ) if ( !embedded.has(k) ) out[k] = deepClone(v);
    if ( this.constructor.hasTypeData && this._source.type !== undefined ) {
      const Model = runtime.dataModel(this.documentName, this._source.type);
      if ( Model ) {
        try { out.system = new Model(this._source.system ?? {}, {parent: this}); }
        catch (err) {
          console.error(`WoDX stand-in | ${this.documentName} ${this.id}: its ${this._source.type} data could not be read`, err);
          // A world document of a type that cannot be read is listed as invalid, as Foundry lists it (getInvalid)
          if ( !this.parent && !this._pack ) runtime.worldCollection(this.documentName)?._markInvalid?.(this);
        }
      }
    }
    this._prepareFields?.(out);
    this._prepared = out;
    this._assigned?.clear();
    this.overrides = {};
    for ( const key of Object.values(this.constructor.embedded) ) for ( const d of this[key] ) d._rebuild();
  }

  /** Build the shown copy again and prepare it (Foundry's reset). */
  reset() {
    this._rebuild();
    if ( runtime.documentsReady ) this._safePrepareData();
  }

  _safePrepareData() {
    try { this.prepareData(); }
    catch (err) { console.error(`WoDX stand-in | failed to prepare ${this.documentName} ${this.name ?? this.id}`, err); }
  }

  /** Foundry's order: base data, then embedded documents, then derived data. */
  prepareData() {
    this.prepareBaseData();
    this.prepareEmbeddedDocuments();
    this.prepareDerivedData();
  }
  prepareBaseData() { this.system?.prepareBaseData?.(); }
  prepareEmbeddedDocuments() {
    for ( const key of Object.values(this.constructor.embedded) ) for ( const d of this[key] ) d._safePrepareData();
  }
  prepareDerivedData() { this.system?.prepareDerivedData?.(); }

  /** Show each stored top-level field as a property of the document. */
  _syncFields() {
    for ( const k of Object.keys(this._source) ) {
      if ( this._fields.has(k) || OWN_ACCESSORS.has(k) || EMBEDDED_KEYS(this).has(k) ) continue;
      // A field the class reads through a getter of its own shows that getter, until something sets the field on the
      // document (as preparation or a module may): then what was set shows, as before, until the document is rebuilt
      const getter = classGetter(this.constructor, k);
      const assigned = () => {
        if ( !this._assigned ) Object.defineProperty(this, "_assigned", {value: new Set(), writable: true, enumerable: false, configurable: true});
        return this._assigned;
      };
      Object.defineProperty(this, k, {
        get: getter ? () => (assigned().has(k) ? this._prepared[k] : getter.call(this)) : () => this._prepared[k],
        set: v => { assigned().add(k); this._prepared[k] = v; },
        enumerable: true, configurable: true});
      this._fields.add(k);
    }
    for ( const k of [...this._fields] ) {
      if ( k in this._source ) continue;
      delete this[k];
      this._fields.delete(k);
    }
  }

  get id() { return this._source._id; }
  get pack() { return this.parent ? this.parent.pack : (this._pack ?? null); }
  get compendium() { return this.pack ? runtime.pack(this.pack) : null; }
  get inCompendium() { return !!this.pack; }
  get documentName() { return this.constructor.documentName; }
  get collectionName() { return this.constructor.collectionName; }
  get isEmbedded() { return !!this.parent; }
  get uuid() {
    if ( this.parent ) return `${this.parent.uuid}.${this.documentName}.${this.id}`;
    return this.pack ? `Compendium.${this.pack}.${this.documentName}.${this.id}` : `${this.documentName}.${this.id}`;
  }
  /** The collection this document sits in. */
  get collection() {
    if ( this.parent ) return this.parent.getEmbeddedCollection(this.documentName);
    if ( this.pack ) return runtime.pack(this.pack);
    return runtime.worldCollection(this.documentName);
  }
  get folder() {
    const id = this._source.folder;
    return id ? (globalThis.game?.folders?.get(id) ?? null) : null;
  }
  set folder(v) { this._source.folder = v?.id ?? v ?? null; }
  get sheet() {
    if ( !this._sheet ) Object.defineProperty(this, "_sheet", {value: runtime.sheetFor(this), writable: true, enumerable: false});
    return this._sheet ?? {render: () => this, close: () => this, rendered: false};
  }
  /** Redraw every window showing this document. */
  render(force = false, options = {}) {
    for ( const app of Object.values(this.apps) ) {
      try { app.render(force, options); } catch (err) { console.error("WoDX stand-in | redraw failed", err); }
    }
  }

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
    const out = source ? deepClone(this._source) : toPlain(this._prepared);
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
    this._rebuild();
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

  /* Lifecycle methods a document class overrides (and calls through super) */
  async _preCreate(data, options, user) {}
  _onCreate(data, options, userId) {}
  async _preUpdate(changes, options, user) {}
  _onUpdate(changes, options, userId) {}
  async _preDelete(options, user) {}
  _onDelete(options, userId) {}
  _onCreateDescendantDocuments(parent, collection, documents, data, options, userId) {}
  _onUpdateDescendantDocuments(parent, collection, documents, changes, options, userId) {}
  _onDeleteDescendantDocuments(parent, collection, documents, ids, options, userId) {}

  /* Create, update, delete */
  /**
   * The document a drop names (Foundry's fromDropData): by uuid, or from the data the drop carries. A drop of another
   * kind of document throws, as Foundry's does.
   */
  static async fromDropData(data = {}, options = {}) {
    let doc = null;
    if ( data.uuid ) doc = await fromUuid(data.uuid);
    else if ( data.data ) doc = new this(deepClone(data.data));
    if ( !doc ) return null;
    if ( doc.documentName !== this.documentName ) throw new Error(`Invalid Document type '${doc.documentName}' provided to ${this.documentName}.fromDropData`);
    return doc;
  }

  /** The data to put this document into a pack (Foundry's toCompendium): no id, sort, ownership or stats of its own. */
  toCompendium(pack = null, {clearSort = true, clearFolder = false, clearFlags = false, clearSource = true, clearOwnership = true, clearState = true, keepId = false} = {}) {
    const data = this.toObject();
    if ( !keepId ) delete data._id;
    if ( clearSort ) delete data.sort;
    if ( clearFolder ) delete data.folder;
    if ( clearFlags ) delete data.flags;
    if ( clearOwnership ) delete data.ownership;
    if ( clearSource && data._stats ) { delete data._stats.compendiumSource; delete data._stats.duplicateSource; }
    if ( clearState ) delete data.active;
    return data;
  }

  /** Replace this document's data with a JSON export of one (Foundry's importFromJSON); its id stays. */
  async importFromJSON(json) {
    const data = typeof json === "string" ? JSON.parse(json) : deepClone(json);
    for ( const k of ["_id", "folder", "sort", "ownership", "_stats"] ) delete data[k];
    return this.update(data, {recursive: false, diff: false, wodxImport: true});
  }

  /** Ask for a JSON file and import it into this document. */
  async importFromJSONDialog() {
    const text = await globalThis.foundry?.utils?.openTextFile?.({title: `Import data into ${this.name ?? this.documentName}`});
    return text ? this.importFromJSON(text) : null;
  }

  /** Save this document's data as a JSON file (Foundry's exportToJSON). */
  exportToJSON() {
    const data = this.toCompendium(null, {clearFolder: true});
    const name = `fvtt-${this.documentName}-${String(this.name ?? this.id).replace(/[^a-z0-9]+/gi, "-")}.json`;
    return globalThis.foundry?.utils?.saveDataToFile?.(JSON.stringify(data, null, 2), "text/json", name);
  }

  static async create(data, options = {}) {
    if ( Array.isArray(data) ) return this.createDocuments(data, options);
    const [doc] = await this.createDocuments([data], options);
    return doc;
  }

  static async createDocuments(list = [], {parent = null, keepId = false, pack = null, ...options} = {}) {
    const name = this.documentName;
    const userId = runtime.userId();
    const created = [];
    for ( const raw of list ) {
      let data = expandObject(deepClone(raw instanceof Document ? raw.toObject() : raw));
      if ( this.cleanCreateData ) data = this.cleanCreateData(data) ?? data;
      if ( !keepId || !data._id ) data._id = randomID();
      const impl = this.implementation;
      const Cls = (impl === this || impl.prototype instanceof this) ? impl : this;
      const doc = new Cls(data, {parent, pack: parent ? null : pack});
      const opts = {...options, keepId, parent, pack};
      if ( (await doc._preCreate?.(data, opts, runtime.user())) === false ) continue;
      if ( runtime.hooks.call(`preCreate${name}`, doc, data, opts, userId) === false ) continue;
      const coll = parent ? embeddedCollection(parent, name) : topCollection(name, pack);
      if ( !coll ) throw new Error(`There is no collection for ${name} documents`);
      coll.set(doc.id, doc);
      runtime.markDirty(doc);
      created.push([doc, data, opts]);
    }
    for ( const [doc] of created ) afterChange(doc);
    for ( const [doc, data, opts] of created ) {
      doc._onCreate?.(data, opts, userId);
      runtime.hooks.callAll(`create${name}`, doc, opts, userId);
    }
    if ( created.length && parent ) parent.render(false);
    return created.map(([d]) => d);
  }

  async update(changes = {}, options = {}) {
    const [doc] = await this.constructor.updateDocuments([{...changes, _id: this.id}], {...options, parent: this.parent, pack: this.parent ? null : this.pack});
    return doc;
  }

  static async updateDocuments(updates = [], {parent = null, pack = null, ...options} = {}) {
    const name = this.documentName;
    const userId = runtime.userId();
    const coll = parent ? embeddedCollection(parent, name) : topCollection(name, pack);
    const done = [];
    const nested = [];
    for ( const raw of updates ) {
      const doc = coll.get(raw._id);
      if ( !doc ) throw new Error(`${name} "${raw._id}" does not exist`);
      const opts = {diff: true, recursive: true, ...options, parent, pack};
      let changes = expandObject(deepClone(raw instanceof Document ? raw.toObject() : raw));
      delete changes._id;
      // Embedded arrays in the update (a whole duplicated actor, say) become updates of those embedded documents
      for ( const [type, key] of Object.entries(this.embedded) ) {
        if ( !Array.isArray(changes[key]) ) { delete changes[key]; continue; }
        nested.push([doc, type, changes[key], options]);
        delete changes[key];
      }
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
    for ( const [doc] of done ) afterChange(doc);
    for ( const [doc, changes, opts] of done ) {
      doc._onUpdate?.(changes, opts, userId);
      runtime.hooks.callAll(`update${name}`, doc, changes, opts, userId);
    }
    for ( const [doc] of done ) { doc.render(false); doc.parent?.render(false); }
    for ( const [doc, type, list, opts] of nested ) {
      const Emb = classFor(type);
      const coll2 = doc.getEmbeddedCollection(type);
      const existing = list.filter(d => d?._id && coll2.has(d._id));
      const added = list.filter(d => d && (!d._id || !coll2.has(d._id)));
      if ( existing.length ) await Emb.updateDocuments(existing, {...opts, parent: doc});
      if ( added.length ) await Emb.createDocuments(added, {...opts, keepId: true, parent: doc});
    }
    return done.map(([d]) => d);
  }

  async delete(options = {}) {
    const [doc] = await this.constructor.deleteDocuments([this.id], {...options, parent: this.parent, pack: this.parent ? null : this.pack});
    return doc;
  }

  static async deleteDocuments(ids = [], {parent = null, deleteAll = false, pack = null, ...options} = {}) {
    const name = this.documentName;
    const userId = runtime.userId();
    const coll = parent ? embeddedCollection(parent, name) : topCollection(name, pack);
    if ( deleteAll ) ids = [...coll.keys()];
    const done = [];
    for ( const id of ids ) {
      const doc = coll.get(id);
      if ( !doc ) continue;
      const opts = {...options, parent, pack};
      if ( (await doc._preDelete?.(opts, runtime.user())) === false ) continue;
      if ( runtime.hooks.call(`preDelete${name}`, doc, opts, userId) === false ) continue;
      coll.delete(id);
      runtime.markDirty(doc);
      done.push([doc, opts]);
    }
    if ( done.length && parent ) afterChange(parent);
    for ( const [doc, opts] of done ) {
      doc._onDelete?.(opts, userId);
      runtime.hooks.callAll(`delete${name}`, doc, opts, userId);
      for ( const app of Object.values(doc.apps) ) { try { app.close?.({submit: false}); } catch {} }
    }
    if ( done.length && parent ) parent.render(false);
    return done.map(([d]) => d);
  }

  static get implementation() { return globalThis.CONFIG?.[this.documentName]?.documentClass ?? this; }
  static get collection() { return runtime.worldCollection(this.documentName); }
}

/** Refuse a change to a document embedded in a locked compendium pack's document (its top document's pack). */
function embeddedCollection(parent, name) {
  let root = parent;
  while ( root?.parent ) root = root.parent;
  const packId = root?.pack;
  if ( packId ) {
    const p = runtime.pack(packId);
    if ( p?.locked ) throw new Error(`The compendium pack "${packId}" is locked`);
  }
  return parent.getEmbeddedCollection(name);
}

/** Where top-level documents of a kind live: a compendium pack when options.pack names one, else the world. */
function topCollection(name, pack) {
  if ( !pack ) return runtime.worldCollection(name);
  const p = runtime.pack(pack);
  if ( !p ) throw new Error(`There is no compendium pack "${pack}"`);
  if ( p.documentName !== name ) throw new Error(`The compendium pack "${pack}" holds ${p.documentName} documents, not ${name}`);
  if ( p.locked ) throw new Error(`The compendium pack "${pack}" is locked`);
  return p;
}

/** After a change: prepare the top document again (which prepares its embedded documents), as Foundry does. */
function afterChange(doc) {
  let root = doc;
  while ( root.parent ) root = root.parent;
  root.reset();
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

function define(name, {collection = null, embedded = {}, defaults = {}, extend = null, hasTypeData = false} = {}) {
  const Base = extend ?? Document;
  const cls = {[name]: class extends Base {
    static documentName = name;
    static collectionName = collection;
    static embedded = embedded;
    static defaults = {flags: {}, ...defaults};
    static hasTypeData = hasTypeData;
  }}[name];
  documentClasses[name] = cls;
  return cls;
}

const OWNED = {ownership: {default: 0}};
export const Actor = define("Actor", {collection: "actors", embedded: {Item: "items", ActiveEffect: "effects"}, defaults: {system: {}, folder: null, img: "icons/svg/mystery-man.svg", ...OWNED}, hasTypeData: true});
export const Item = define("Item", {collection: "items", embedded: {ActiveEffect: "effects"}, defaults: {system: {}, folder: null, img: "icons/svg/item-bag.svg", ...OWNED}, hasTypeData: true});
export const ActiveEffect = define("ActiveEffect", {collection: null, defaults: {changes: [], disabled: false, statuses: []}});
export const JournalEntry = define("JournalEntry", {collection: "journal", embedded: {JournalEntryPage: "pages"}, defaults: {folder: null, ...OWNED}});
export const JournalEntryPage = define("JournalEntryPage", {defaults: {type: "text", text: {content: ""}, ...OWNED}});
export const Scene = define("Scene", {collection: "scenes", defaults: {active: false, folder: null},
  embedded: {Token: "tokens", Tile: "tiles", Drawing: "drawings", Note: "notes", AmbientLight: "lights", AmbientSound: "sounds",
    Wall: "walls", MeasuredTemplate: "templates", Region: "regions", Level: "levels"}});
for ( const t of ["Token", "Tile", "Drawing", "Note", "AmbientLight", "AmbientSound", "Wall", "MeasuredTemplate"] ) define(t);
export const Region = define("Region", {embedded: {RegionBehavior: "behaviors"}});
/** A level of a scene (Foundry 14): its own map picture, for a band of elevation. */
export const Level = define("Level", {defaults: {name: "", elevation: {bottom: 0, top: 0}, background: {src: null}}});
export const RegionBehavior = define("RegionBehavior", {defaults: {name: "", disabled: false, system: {}}, hasTypeData: true});
export const Folder = define("Folder", {collection: "folders", defaults: {folder: null, sorting: "a"}});
export const ChatMessage = define("ChatMessage", {collection: "messages", defaults: {content: "", whisper: [], speaker: {}, rolls: []}});
export const Combat = define("Combat", {collection: "combats", embedded: {Combatant: "combatants"}, defaults: {active: false, round: 0, turn: null}});
export const Combatant = define("Combatant");
export const RollTable = define("RollTable", {collection: "tables", embedded: {TableResult: "results"}, defaults: {folder: null}});
export const TableResult = define("TableResult");
export const Macro = define("Macro", {collection: "macros", defaults: {folder: null}});
export const Playlist = define("Playlist", {collection: "playlists", embedded: {PlaylistSound: "sounds"}, defaults: {folder: null}});
export const PlaylistSound = define("PlaylistSound");
export const Cards = define("Cards", {collection: "cards", embedded: {Card: "cards"}, defaults: {folder: null}});
export const Card = define("Card");
export const User = define("User", {collection: "users", defaults: {role: 1, character: null}});
/** An adventure, as kept in a compendium pack: its documents (actors, scenes, journal...) stay plain data inside it. */
export const Adventure = define("Adventure", {defaults: {folder: null, description: "", img: null}});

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
/** The tokens the user has targeted (Foundry's UserTargets: a Set of Token objects with their ids). */
Object.defineProperty(User.prototype, "targets", {configurable: true, get() {
  if ( !this._targets ) {
    const set = new Set();
    Object.defineProperty(set, "ids", {get: () => [...set].map(t => t.id)});
    Object.defineProperty(this, "_targets", {value: set, enumerable: false});
  }
  return this._targets;
}});
User.prototype.hasPermission = function() { return this.isGM; };
// A combat's turns, round and combatant: combat.mjs
Object.defineProperties(Actor.prototype, {
  isToken: {configurable: true, get() { return false; }},
  token: {configurable: true, get() { return null; }}
});
Actor.prototype.getActiveTokens = function() { return []; };
Actor.prototype.getRollData = function() { return toPlain(this.system ?? {}); };
Object.defineProperties(Actor.prototype, {
  itemTypes: {get() {
    const out = {};
    for ( const i of this.items ) (out[i.type] ??= []).push(i);
    return out;
  }},
  appliedEffects: {get() { return [...this.allApplicableEffects()].filter(e => !e.disabled); }}
});
/** The actor's own effects and those its items pass on (transfer). */
Actor.prototype.allApplicableEffects = function* () {
  for ( const e of this.effects ) yield e;
  for ( const i of this.items ) for ( const e of i.effects ) if ( e.transfer !== false ) yield e;
};
/** Embedded documents first, then the active effects, as Foundry prepares an actor. */
Actor.prototype.prepareEmbeddedDocuments = function() {
  Document.prototype.prepareEmbeddedDocuments.call(this);
  this.applyActiveEffects();
};
const EFFECT_MODES = {CUSTOM: 0, MULTIPLY: 1, ADD: 2, DOWNGRADE: 3, UPGRADE: 4, OVERRIDE: 5};
Actor.prototype.applyActiveEffects = function() {
  const changes = [];
  for ( const e of this.allApplicableEffects() ) {
    if ( e.disabled ) continue;
    for ( const c of e.changes ?? [] ) if ( c?.key ) changes.push({...c, effect: e, priority: c.priority ?? (c.mode ?? 0) * 10});
  }
  changes.sort((a, b) => a.priority - b.priority);
  const overrides = {};
  for ( const c of changes ) {
    const current = getProperty(this, c.key);
    const raw = c.value;
    const num = Number(raw);
    let next;
    switch ( Number(c.mode) ) {
      case EFFECT_MODES.CUSTOM: runtime.hooks.call("applyActiveEffect", this, c, current, raw, {}); continue;
      case EFFECT_MODES.MULTIPLY: next = Number(current ?? 0) * num; break;
      case EFFECT_MODES.ADD: next = typeof current === "number" || current == null ? Number(current ?? 0) + num : (Array.isArray(current) ? [...current, raw] : `${current}${raw}`); break;
      case EFFECT_MODES.DOWNGRADE: next = Math.min(Number(current ?? 0), num); break;
      case EFFECT_MODES.UPGRADE: next = Math.max(Number(current ?? 0), num); break;
      default: next = typeof current === "number" && Number.isFinite(num) ? num : raw;
    }
    setProperty(this, c.key, next);
    overrides[c.key] = next;
  }
  this.overrides = expandObject(overrides);
  this.statuses = new Set([...this.allApplicableEffects()].filter(e => !e.disabled).flatMap(e => [...(e.statuses ?? [])]));
};

/**
 * Turn a status effect (an entry of CONFIG.statusEffects) on or off for this actor, as Foundry's
 * Actor#toggleStatusEffect does: an active effect carrying that status is made or deleted. active: true only turns it
 * on, false only off, undefined flips it; overlay marks the effect to cover the token. Returns the new effect when
 * one is made, false when it is taken off, and true when it was already as asked.
 */
Actor.prototype.toggleStatusEffect = async function(statusId, {active, overlay = false} = {}) {
  const status = (globalThis.CONFIG?.statusEffects ?? []).find(e => e.id === statusId);
  if ( !status ) throw new Error(`Invalid status ID "${statusId}" provided to Actor#toggleStatusEffect`);
  // Only the effects made for this one status (its id plus the extra statuses its entry carries): an effect that
  // carries other statuses as well is left alone
  const own = new Set([statusId, ...(status.statuses ?? [])]);
  const existing = this.effects.filter(e => {
    const s = e.statuses instanceof Set ? e.statuses : new Set(e.statuses ?? []);
    return s.size === own.size && [...own].every(x => s.has(x));
  }).map(e => e.id);
  if ( existing.length ) {
    if ( active === true ) return true;
    await this.deleteEmbeddedDocuments("ActiveEffect", existing);
    return false;
  }
  if ( active === false ) return true;
  const Cls = globalThis.CONFIG?.ActiveEffect?.documentClass ?? ActiveEffect;
  const data = await (Cls.fromStatusEffect ?? ActiveEffect.fromStatusEffect).call(Cls, statusId);
  if ( overlay ) setProperty(data, "flags.core.overlay", true);
  const [created] = await this.createEmbeddedDocuments("ActiveEffect", [data]);
  return created ?? true;
};

/** The data of an active effect for one status effect, as Foundry's ActiveEffect.fromStatusEffect makes it. */
ActiveEffect.fromStatusEffect = async function(statusId, options = {}) {
  const status = (globalThis.CONFIG?.statusEffects ?? []).find(e => e.id === statusId);
  if ( !status ) throw new Error(`Invalid status ID "${statusId}" provided to ActiveEffect.fromStatusEffect`);
  const {id, label, icon, hud, ...rest} = deepClone(status);
  const name = rest.name ?? label ?? id;
  const data = {...rest, name: globalThis.game?.i18n?.localize?.(name) ?? name, img: rest.img ?? icon ?? null,
    statuses: [...new Set([id, ...(rest.statuses ?? [])])]};
  delete data._id;
  return data;
};
/** An active effect's statuses are a Set, as in Foundry; the stored data keeps a list. */
ActiveEffect.prototype._prepareFields = function(out) {
  out.statuses = new Set(Array.isArray(out.statuses) ? out.statuses : [...(out.statuses ?? [])]);
};
Object.defineProperties(Item.prototype, {
  actor: {get() { return this.parent instanceof Actor ? this.parent : null; }},
  isOwned: {get() { return this.parent instanceof Actor; }}
});
Object.defineProperties(ActiveEffect.prototype, {
  target: {get() { return this.parent; }},
  active: {get() { return !this.disabled; }}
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
  if ( typeof uuid !== "string" || !uuid ) return null;
  let parts = uuid.split(".");
  let doc;
  if ( parts[0] === "Compendium" ) {
    // Compendium.<package>.<pack>.<Type>.<id>[...], or the older Compendium.<package>.<pack>.<id>
    const pack = runtime.pack(`${parts[1]}.${parts[2]}`);
    if ( !pack ) return null;
    const rest = parts.slice(3);
    const id = rest.length % 2 ? rest[0] : rest[1];
    doc = pack.get(id) ?? null;
    parts = rest.length % 2 ? ["", "", ...rest.slice(1)] : rest;
  } else {
    if ( parts.length < 2 || parts.length % 2 ) return null;
    doc = runtime.worldCollection(parts[0])?.get(parts[1]) ?? null;
  }
  for ( let i = 2; doc && i < parts.length; i += 2 ) {
    try { doc = doc.getEmbeddedDocument(parts[i], parts[i + 1]) ?? null; }
    catch { doc = null; }
  }
  return doc;
}
export async function fromUuid(uuid) { return fromUuidSync(uuid); }
