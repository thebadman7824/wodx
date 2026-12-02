/**
 * Compendium packs for the WoDX stand-in: world packs a module makes with CompendiumCollection.createCompendium, kept
 * in the world folder (packs.json lists them, pack-<name>.json holds each one's documents). As in Foundry's documented
 * API a pack is a collection of documents with metadata (id "world.<name>", name, label, type, packageType "world"),
 * an index (getIndex, with extra fields on request), getDocuments, getDocument, configure and the locked switch;
 * documents go in and out of a pack through createDocuments, updateDocuments and deleteDocuments with {pack: id}, and
 * their UUIDs read "Compendium.world.<name>.<Type>.<id>". Packs that ship inside the system or a module (built as JSON by
 * tools/convert-packs.mjs) are read-only: locked, never saved, with UUIDs "Compendium.<package>.<pack>.<Type>.<id>".
 * A pack's folders are kept apart from its documents (pack.folders), and Adventure packs are kept like the others.
 * Written for WoDX from Foundry's documented API; no Foundry source was used.
 */
import {Collection, documentClasses} from "./records.mjs";
import {getProperty, setProperty} from "./utils.mjs";

const NAME = /^[a-z0-9][a-z0-9_-]*$/;

/**
 * Whether a stored record is a folder: a Folder record carries "type" naming the documents it holds and "sorting", and
 * no fields of the pack's own kind. Only used for packs imported before folders were kept apart.
 */
function isFolderRecord(d, documentName) {
  if ( documentName === "Folder" || !d || typeof d !== "object" ) return false;
  return d.type === documentName && typeof d.sorting === "string" && "color" in d && !("system" in d) && !("pages" in d) && !("results" in d);
}
/** The world file that holds a pack's documents. */
export const packFile = name => `pack-${name}.json`;

export class CompendiumCollection extends Collection {
  /**
   * @param {object} metadata  {name, label, type, packageType, packageName, system?, flags?}
   * @param {object} [options] {config, onChange} onChange(pack) is called when the pack's list or config changes
   */
  constructor(metadata, {config = {}, onChange = () => {}} = {}) {
    super();
    const packageName = metadata.packageName ?? "world";
    this.metadata = {packageType: "world", packageName, flags: {}, ...metadata, id: `${packageName}.${metadata.name}`};
    this.config = {locked: false, private: false, ...config};
    Object.defineProperty(this, "_onChange", {value: onChange, enumerable: false});
    /** The pack's own folders (Foundry keeps them in the pack beside its documents); never documents of the pack. */
    this.folders = new Collection();
  }

  /** Whether the pack ships inside the system or a module: read-only here, and never written to the world folder. */
  get isPackagePack() { return this.metadata.packageType !== "world"; }

  get collection() { return this.metadata.id; }
  get id() { return this.metadata.id; }
  get documentName() { return this.metadata.type; }
  get documentClass() { return globalThis.CONFIG?.[this.documentName]?.documentClass ?? documentClasses[this.documentName]; }
  get title() { return this.metadata.label; }
  /** A pack shipped in the system or a module is always locked, whatever its config says. */
  get locked() { return this.isPackagePack || !!this.config.locked; }
  get private() { return !!this.config.private; }
  get visible() { return !this.private || !!globalThis.game?.user?.isGM; }
  /** The pack's index as it stands: one entry per document, with _id, uuid, name, type and img. */
  get index() { return this.#makeIndex(); }
  get indexed() { return true; }
  getUuid(id) { return `Compendium.${this.collection}.${this.documentName}.${id}`; }
  render() {}

  #makeIndex(fields = []) {
    const out = new Collection();
    for ( const d of this.values() ) {
      const src = d.toObject();
      const e = {_id: d.id, uuid: this.getUuid(d.id), name: src.name, img: src.img};
      if ( src.type !== undefined ) e.type = src.type;
      for ( const f of fields ) {
        const v = getProperty(src, f);
        if ( v !== undefined ) setProperty(e, f, structuredClone(v));
      }
      out.set(d.id, e);
    }
    return out;
  }

  /** The index, with the extra fields asked for ("flags.my-module", "system.value"). */
  async getIndex({fields = []} = {}) { return this.#makeIndex(fields); }

  /** Documents in the pack; a query matches stored fields by value ({type: "Trait"}, {_id__in: [...]} as Foundry). */
  async getDocuments(query = {}) {
    const tests = Object.entries(query ?? {}).map(([k, v]) => {
      if ( k.endsWith("__in") ) { const key = k.slice(0, -4); const set = new Set(v); return d => set.has(getProperty(d._source, key)); }
      return d => getProperty(d._source, k) === v;
    });
    return this.contents.filter(d => tests.every(t => t(d)));
  }
  async getDocument(id) { return this.get(id) ?? null; }

  /** Change the pack's settings (locked, private, ownership). */
  async configure(settings = {}) {
    // A pack that ships in the system or a module stays locked: the app never changes those files
    if ( this.isPackagePack ) settings = {...settings, locked: true};
    Object.assign(this.config, settings);
    this._onChange(this);
    return this.config;
  }

  /** Copy a world document into the pack. */
  async importDocument(document, options = {}) {
    const data = document.toObject();
    delete data._id;
    return this.documentClass.create(data, {...options, pack: this.collection});
  }

  /** Make a world document from one in the pack. */
  async importFromCompendium(id, data = {}, options = {}) {
    const d = this.get(id);
    if ( !d ) return null;
    return this.documentClass.create({...d.toObject(), ...data}, options);
  }

  toJSON() { return this.contents.map(d => d.toObject()); }
}

/**
 * Install the world's packs: read packs.json and each pack's file, and give CompendiumCollection.createCompendium,
 * which adds a pack to game.packs and the world folder.
 */
export function installPacks({files, packs, markDirty, hooks, packagePacks = []}) {
  const make = (metadata, config) => {
    const pack = new CompendiumCollection(metadata, {config, onChange: () => markDirty("packs")});
    packs.set(pack.collection, pack);
    return pack;
  };
  const fill = (pack, documents, folders) => {
    const Cls = globalThis.CONFIG?.[pack.documentName]?.documentClass ?? documentClasses[pack.documentName];
    // Folders written into the documents by an older import are kept as folders, not as documents
    for ( const d of documents ?? [] ) {
      if ( isFolderRecord(d, pack.documentName) ) { pack.folders.set(d._id, new documentClasses.Folder(d, {pack: pack.collection})); continue; }
      pack.set(d._id, new Cls(d, {pack: pack.collection}));
    }
    for ( const f of folders ?? [] ) pack.folders.set(f._id, new documentClasses.Folder(f, {pack: pack.collection}));
  };
  // The system's and modules' packs first, read-only (Foundry lists package packs before the world's)
  for ( const {metadata, documents, folders} of packagePacks ) {
    if ( !metadata?.name || !documentClasses[metadata.type] || packs.has(metadata.id) ) continue;
    const {private: priv, ownership, ...meta} = metadata;
    const pack = new CompendiumCollection(meta, {config: {locked: true, private: !!priv, ...(ownership ? {ownership} : {})}});
    packs.set(pack.collection, pack);
    fill(pack, documents, folders);
  }
  // Then the world's own packs
  for ( const entry of files["packs.json"] ?? [] ) {
    const {config, folders, ...metadata} = entry;
    if ( !NAME.test(metadata.name ?? "") || !documentClasses[metadata.type] ) continue;
    fill(make(metadata, config), files[packFile(metadata.name)], folders);
  }

  CompendiumCollection.createCompendium = async function(metadata = {}, options = {}) {
    if ( !globalThis.game?.user?.isGM ) throw new Error("Only the Storyteller can make a compendium pack");
    const name = metadata.name ?? String(metadata.label ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if ( !NAME.test(name) ) throw new Error(`"${name}" cannot name a compendium pack: use lower-case letters, digits, - and _`);
    if ( !documentClasses[metadata.type] ) throw new Error(`A compendium pack cannot hold ${metadata.type} documents`);
    if ( packs.has(`world.${name}`) ) throw new Error(`The world already has a compendium pack named "${name}"`);
    const pack = make({name, label: metadata.label ?? name, type: metadata.type, packageType: "world", packageName: "world",
      flags: metadata.flags ?? {}}, {});
    markDirty("packs");
    markDirty(`pack:${pack.collection}`);
    hooks?.callAll?.("createCompendium", pack, options);
    return pack;
  };

  /** What the world folder gets for packs.json and for each changed pack. */
  return {
    filesFor(names) {
      const out = {};
      for ( const n of names ) {
        if ( n === "packs" ) out["packs.json"] = packs.contents.filter(p => !p.isPackagePack)
          .map(p => ({...p.metadata, config: p.config, ...(p.folders.size ? {folders: p.folders.contents.map(f => f.toObject())} : {})}));
        else if ( n.startsWith("pack:") ) {
          const p = packs.get(n.slice(5));
          if ( p && !p.isPackagePack ) out[packFile(p.metadata.name)] = p.toJSON();
        }
      }
      return out;
    }
  };
}
