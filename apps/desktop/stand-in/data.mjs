/**
 * Data models for the WoDX stand-in: foundry.abstract.DataModel and TypeDataModel, the field types the system uses
 * (foundry.data.fields), and the default system data of a document type, read from the system's template.json or
 * from the data model registered for that type. Written for WoDX from Foundry's documented API; no Foundry source
 * was used.
 *
 * One deliberate difference: cleaning keeps keys a schema does not name (Foundry drops them). WoDX modules store
 * their own values beside the system's, and keeping them loses nothing.
 */
import {deepClone, mergeObject, expandObject, isPlainObject} from "./utils.mjs";

/* Fields */

export class DataField {
  constructor(options = {}) {
    this.options = {required: false, nullable: false, initial: undefined, ...options};
    Object.assign(this, this.options);
  }
  getInitialValue(data) {
    const i = this.options.initial;
    return deepClone(typeof i === "function" ? i(data) : i);
  }
  /** Make a stored value valid for this field: cast it, or use the initial value when it is missing or wrong. */
  clean(value) {
    if ( value === undefined ) return this.getInitialValue();
    if ( value === null ) return this.options.nullable ? null : this.getInitialValue();
    return this._cast(value);
  }
  _cast(value) { return value; }
  /** The value the prepared document shows. */
  initialize(value) { return value; }
}

export class NumberField extends DataField {
  constructor(options = {}) { super({initial: null, nullable: true, ...options}); }
  _cast(value) {
    if ( value === "" ) return this.options.nullable ? null : this.getInitialValue();
    let n = Number(value);
    if ( !Number.isFinite(n) ) return this.options.nullable ? null : this.getInitialValue();
    if ( this.options.integer ) n = Math.round(n);
    return n;
  }
}

export class StringField extends DataField {
  constructor(options = {}) { super({initial: options.required ? "" : undefined, blank: true, ...options}); }
  _cast(value) { return typeof value === "string" ? value : String(value); }
}

export class HTMLField extends StringField {}
export class FilePathField extends StringField {}
export class DocumentIdField extends StringField {}
export class ColorField extends StringField {}

export class BooleanField extends DataField {
  constructor(options = {}) { super({initial: false, required: true, ...options}); }
  _cast(value) { return value === "false" ? false : !!value; }
}

export class ObjectField extends DataField {
  constructor(options = {}) { super({initial: () => ({}), required: true, ...options}); }
  _cast(value) { return isPlainObject(value) ? value : this.getInitialValue(); }
}

export class ArrayField extends DataField {
  constructor(element, options = {}) {
    super({initial: () => [], required: true, ...options});
    this.element = element;
  }
  _cast(value) {
    const list = Array.isArray(value) ? value : (value instanceof Set ? [...value] : (isPlainObject(value) ? Object.values(value) : [value]));
    return this.element instanceof DataField ? list.map(v => this.element.clean(v)) : list;
  }
  initialize(value, model) { return this.element instanceof DataField ? value.map(v => this.element.initialize(v, model)) : value; }
}

export class SetField extends ArrayField {}

export class SchemaField extends DataField {
  constructor(fields = {}, options = {}) {
    super({required: true, nullable: false, ...options});
    this.fields = fields;
  }
  getInitialValue(data) {
    if ( this.options.initial !== undefined ) return super.getInitialValue(data);
    const out = {};
    for ( const [k, f] of Object.entries(this.fields) ) out[k] = f.getInitialValue(data);
    return out;
  }
  _cast(value) {
    const src = isPlainObject(value) ? value : {};
    const out = {...src};
    for ( const [k, f] of Object.entries(this.fields) ) out[k] = f.clean(src[k]);
    return out;
  }
  initialize(value, model) {
    if ( !isPlainObject(value) ) return value;
    const out = {...value};
    for ( const [k, f] of Object.entries(this.fields) ) if ( k in out ) out[k] = f.initialize(out[k], model);
    return out;
  }
  getField(path) {
    const [head, ...rest] = String(path).split(".");
    const f = this.fields[head];
    if ( !rest.length || !f ) return f;
    return f.getField?.(rest.join("."));
  }
  has(key) { return key in this.fields; }
  keys() { return Object.keys(this.fields); }
}

export class EmbeddedDataField extends SchemaField {
  constructor(model, options = {}) {
    super(model.schema.fields, options);
    this.model = model;
  }
  initialize(value, model) { return new this.model(value, {parent: model}); }
}

export const fields = {DataField, NumberField, StringField, HTMLField, FilePathField, DocumentIdField, ColorField, BooleanField,
  ObjectField, ArrayField, SetField, SchemaField, EmbeddedDataField};

/* Models */

const schemas = new WeakMap();

export class DataModel {
  static defineSchema() { return {}; }

  static get schema() {
    if ( !schemas.has(this) ) schemas.set(this, new SchemaField(this.defineSchema()));
    return schemas.get(this);
  }

  /** Change old stored data to the current shape before it is cleaned. */
  static migrateData(source) { return source; }

  static cleanData(source = {}) { return this.schema.clean(source); }

  constructor(data = {}, {parent = null} = {}) {
    Object.defineProperty(this, "parent", {value: parent, writable: true, enumerable: false});
    const src = this.constructor.cleanData(this.constructor.migrateData(deepClone(data ?? {})));
    Object.defineProperty(this, "_source", {value: src, writable: true, enumerable: false});
    this._initialize();
  }

  get schema() { return this.constructor.schema; }

  _initialize() {
    for ( const k of Object.keys(this) ) delete this[k];
    const schema = this.constructor.schema;
    for ( const [k, v] of Object.entries(this._source) ) {
      const f = schema.fields[k];
      this[k] = f ? f.initialize(deepClone(v), this) : deepClone(v);
    }
  }

  reset() { this._initialize(); }

  updateSource(changes = {}) {
    mergeObject(this._source, expandObject(deepClone(changes)), {performDeletions: true});
    this._initialize();
    return changes;
  }

  toObject(source = true) { return source ? deepClone(this._source) : toPlain(this); }
  toJSON() { return this.toObject(); }
  clone(data = {}) { return new this.constructor(mergeObject(this.toObject(), data, {inplace: false}), {parent: this.parent}); }
}

/** A document's type data ("system"): the document prepares it with its own data. */
export class TypeDataModel extends DataModel {
  prepareBaseData() {}
  prepareDerivedData() {}
}

/** A plain copy of a value, models included (their own enumerable fields). */
export function toPlain(v) {
  if ( Array.isArray(v) ) return v.map(toPlain);
  if ( v instanceof DataModel ) {
    const out = {};
    for ( const [k, x] of Object.entries(v) ) out[k] = toPlain(x);
    return out;
  }
  if ( isPlainObject(v) ) {
    const out = {};
    for ( const [k, x] of Object.entries(v) ) out[k] = toPlain(x);
    return out;
  }
  if ( v instanceof Set ) return [...v].map(toPlain);
  return deepClone(v);
}

/* Default system data */

/** The default system data template.json gives a type: its templates merged in order, then its own fields. */
export function templateDefaults(template, documentName, type) {
  const t = template?.[documentName];
  const spec = t?.[type];
  if ( !isPlainObject(spec) ) return {};
  const out = {};
  for ( const name of spec.templates ?? [] ) mergeObject(out, deepClone(t.templates?.[name] ?? {}));
  const own = {...spec};
  delete own.templates;
  delete own.htmlFields;
  delete own.filePathFields;
  mergeObject(out, deepClone(own));
  return out;
}
