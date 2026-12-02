/**
 * Compendium packs for the WoDX stand-in: world packs a module makes with CompendiumCollection.createCompendium, kept
 * in the world folder (packs.json lists them, pack-<name>.json holds each one's documents). As in Foundry's documented
 * API a pack is a collection of documents with metadata (id "world.<name>", name, label, type, packageType "world"),
 * an index (getIndex, with extra fields on request), getDocuments, getDocument, configure and the locked switch;
 * documents go in and out of a pack through createDocuments, updateDocuments and deleteDocuments with {pack: id}, and
 * their UUIDs read "Compendium.world.<name>.<Type>.<id>". Packs that ship inside a system or module are not read yet.
 * Written for WoDX from Foundry's documented API; no Foundry source was used.
 */
import {Collection, documentClasses} from "./records.mjs";
import {getProperty, setProperty} from "./utils.mjs";

const NAME = /^[a-z0-9][a-z0-9_-]*$/;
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
  }

  get collection() { return this.metadata.id; }
  get id() { return this.metadata.id; }
  get documentName() { return this.metadata.type; }
  get documentClass() { return globalThis.CONFIG?.[this.documentName]?.documentClass ?? documentClasses[this.documentName]; }
  get title() { return this.metadata.label; }
  get locked() { return !!this.config.locked; }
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
export function installPacks({files, packs, markDirty, hooks}) {
  const make = (metadata, config) => {
    const pack = new CompendiumCollection(metadata, {config, onChange: () => markDirty("packs")});
    packs.set(pack.collection, pack);
    return pack;
  };
  for ( const entry of files["packs.json"] ?? [] ) {
    const {config, ...metadata} = entry;
    if ( !NAME.test(metadata.name ?? "") || !documentClasses[metadata.type] ) continue;
    const pack = make(metadata, config);
    const Cls = globalThis.CONFIG?.[pack.documentName]?.documentClass ?? documentClasses[pack.documentName];
    for ( const d of files[packFile(metadata.name)] ?? [] ) pack.set(d._id, new Cls(d, {pack: pack.collection}));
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
        if ( n === "packs" ) out["packs.json"] = packs.contents.map(p => ({...p.metadata, config: p.config}));
        else if ( n.startsWith("pack:") ) {
          const p = packs.get(n.slice(5));
          if ( p ) out[packFile(p.metadata.name)] = p.toJSON();
        }
      }
      return out;
    }
  };
}
