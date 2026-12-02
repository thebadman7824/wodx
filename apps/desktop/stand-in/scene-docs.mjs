/**
 * The map's documents for the WoDX stand-in, as Foundry documents them: a scene's stored fields and its dimensions,
 * view() and activate(); a token's fields, its actor (the world actor when linked, otherwise the token's own copy of
 * it, whose changes are kept as the token's delta), move() with the preMoveToken and moveToken hooks, and its object
 * on the map; an actor's prototype token, getTokenDocument() and getActiveTokens(); tiles, walls, notes, lights,
 * sounds and regions with their stored fields. Written for WoDX from Foundry's documented API; no Foundry source used.
 */
import {Collection, documentClasses, runtime} from "./records.mjs";
import {deepClone, diffObject, mergeObject, isPlainObject} from "./utils.mjs";

const {Scene, Actor} = documentClasses;
const Token = documentClasses.Token;

/** Stored fields each map document starts with. */
const DEFAULTS = {
  Scene: {name: "", active: false, navigation: true, navOrder: 0, navName: "", folder: null, background: {src: null, tint: "#ffffff"},
    foreground: null, width: 4000, height: 3000, padding: 0.25, initial: {x: null, y: null, scale: null}, backgroundColor: "#1b1714",
    grid: {type: 1, size: 100, distance: 5, units: "ft", style: "solidLines", thickness: 1, color: "#000000", alpha: 0.2},
    tokenVision: true, fog: {exploration: true}, environment: {darknessLevel: 0, globalLight: {enabled: false}}, thumb: null,
    journal: null, playlist: null, weather: "", ownership: {default: 0}},
  Token: {name: "", x: 0, y: 0, elevation: 0, width: 1, height: 1, rotation: 0, alpha: 1, hidden: false, locked: false,
    lockRotation: false, disposition: -1, displayName: 0, displayBars: 0, actorId: null, actorLink: false, delta: {},
    texture: {src: null, scaleX: 1, scaleY: 1, tint: "#ffffff", anchorX: 0.5, anchorY: 0.5, fit: "contain"},
    sight: {enabled: false, range: 0, angle: 360, visionMode: "basic"},
    light: {dim: 0, bright: 0, angle: 360, color: null, alpha: 0.5}, detectionModes: [], bar1: {attribute: null}, bar2: {attribute: null},
    movementAction: "walk"},
  Tile: {x: 0, y: 0, elevation: 0, width: 100, height: 100, rotation: 0, alpha: 1, hidden: false, locked: false, sort: 0,
    texture: {src: null, scaleX: 1, scaleY: 1, tint: "#ffffff"}, occlusion: {mode: 0, alpha: 0}, restrictions: {light: false, weather: false}},
  Wall: {c: [0, 0, 0, 0], light: 20, move: 20, sight: 20, sound: 20, dir: 0, door: 0, ds: 0, doorSound: null,
    threshold: {light: null, sight: null, sound: null, attenuation: false}},
  Note: {x: 0, y: 0, entryId: null, pageId: null, text: "", texture: {src: null}, iconSize: 40, global: false},
  AmbientLight: {x: 0, y: 0, elevation: 0, rotation: 0, walls: true, vision: false, hidden: false,
    config: {dim: 0, bright: 0, angle: 360, color: null, alpha: 0.5, luminosity: 0.5}},
  AmbientSound: {x: 0, y: 0, elevation: 0, radius: 0, path: null, repeat: false, volume: 0.5, walls: true, easing: true, hidden: false},
  Drawing: {x: 0, y: 0, shape: {type: "r", width: 0, height: 0, points: []}, text: "", hidden: false, locked: false},
  MeasuredTemplate: {t: "circle", x: 0, y: 0, distance: 1, direction: 0, angle: 0, width: 0},
  Region: {name: "", color: "#ffffff", shapes: [], elevation: {bottom: null, top: null}, visibility: 0, locked: false}
};
for ( const [name, d] of Object.entries(DEFAULTS) ) {
  const Cls = documentClasses[name];
  Cls.defaults = {...Cls.defaults, flags: {}, ...d};
}
Actor.defaults = {...Actor.defaults, prototypeToken: {name: "", width: 1, height: 1, actorLink: false, disposition: -1, displayName: 0,
  displayBars: 0, lockRotation: false, rotation: 0, alpha: 1, texture: {src: null, scaleX: 1, scaleY: 1, tint: "#ffffff"},
  sight: {enabled: false, range: 0, angle: 360, visionMode: "basic"}, light: {dim: 0, bright: 0}, detectionModes: [], flags: {}}};

/** The canvas sets this: the scene on screen and the drawn object of a document, if any. */
export const view = {scene: () => null, objectOf: () => null};

/* Scenes */
Object.defineProperties(Scene.prototype, {
  isView: {configurable: true, get() { return view.scene() === this; }},
  /** The map's measures in pixels: the scene with its padding round it, and the grid's distance. */
  dimensions: {configurable: true, get() { return sceneDimensions(this._source); }},
  /** Foundry's v1 accessors for the scene's flattened grid fields. */
  // The map picture (on the scene's level in Foundry 14), else an older scene's own img field
  img: {configurable: true, get() { return mapPicture(this._source) ?? this._source.img ?? null; }}
});

/**
 * The scene's map picture: its own background, or (as Foundry 14 keeps it) the background of the level shown first:
 * the scene's initial level, else the lowest one.
 */
export function mapPicture(src) {
  if ( src?.background?.src ) return src.background.src;
  const levels = (Array.isArray(src?.levels) ? src.levels : []).filter(l => l && typeof l === "object");
  const first = levels.find(l => l._id && l._id === src.initialLevel)
    ?? [...levels].sort((a, b) => (a.elevation?.bottom ?? 0) - (b.elevation?.bottom ?? 0))[0];
  return first?.background?.src || levels.find(l => l.background?.src)?.background.src || null;
}
Scene.prototype.view = async function() { return globalThis.canvas?.draw?.(this); };
Scene.prototype.activate = async function() {
  const others = this.collection?.filter(s => s.active && s.id !== this.id) ?? [];
  if ( others.length ) await Scene.updateDocuments(others.map(s => ({_id: s.id, active: false})));
  if ( !this.active ) await this.update({active: true});
  return this.view();
};

export function sceneDimensions(src) {
  const g = src.grid ?? {};
  const size = Number(g.size) || 100;
  const sceneWidth = Number(src.width) || size, sceneHeight = Number(src.height) || size;
  const p = Number(src.padding) || 0;
  const paddingX = Math.ceil(p * sceneWidth / size) * size, paddingY = Math.ceil(p * sceneHeight / size) * size;
  const width = sceneWidth + 2 * paddingX, height = sceneHeight + 2 * paddingY;
  const distance = Number(g.distance) || 1;
  const rect = (x, y, w, h) => ({x, y, width: w, height: h, left: x, top: y, right: x + w, bottom: y + h,
    contains(px, py) { return px >= x && px <= x + w && py >= y && py <= y + h; }});
  return {size, sizeX: size, sizeY: size, distance, distancePixels: size / distance, units: g.units ?? "",
    sceneX: paddingX, sceneY: paddingY, sceneWidth, sceneHeight, paddingX, paddingY, width, height,
    rect: rect(0, 0, width, height), sceneRect: rect(paddingX, paddingY, sceneWidth, sceneHeight),
    maxR: Math.hypot(width, height), ratio: width / height, rows: Math.ceil(height / size), columns: Math.ceil(width / size)};
}

/** game.scenes.active, viewed and current. */
export function addSceneCollectionAccessors(scenes) {
  Object.defineProperties(scenes, {
    active: {configurable: true, get() { return this.find(s => s.active) ?? null; }},
    viewed: {configurable: true, get() { return view.scene(); }},
    current: {configurable: true, get() { return view.scene() ?? this.find(s => s.active) ?? null; }}
  });
}

/* Embedded map documents: their drawn object */
for ( const name of Object.keys(DEFAULTS) ) {
  if ( name === "Scene" ) continue;
  Object.defineProperty(documentClasses[name].prototype, "object", {configurable: true, get() { return view.objectOf(this); }});
  Object.defineProperty(documentClasses[name].prototype, "layer", {configurable: true, get() { return globalThis.canvas?.layerFor?.(this.documentName) ?? null; }});
  Object.defineProperty(documentClasses[name].prototype, "rendered", {configurable: true, get() { return !!view.objectOf(this); }});
}

/* Tokens */
Object.defineProperties(Token.prototype, {
  /** The world actor this token is made from. */
  baseActor: {configurable: true, get() { const id = this._source.actorId; return id ? globalThis.game?.actors?.get(id) ?? null : null; }},
  isLinked: {configurable: true, get() { return !!this._source.actorLink; }},
  /** The actor: the world actor when linked, otherwise the token's own copy of it. */
  actor: {configurable: true, get() {
    const base = this.baseActor;
    if ( !base ) return null;
    if ( this._source.actorLink ) return base;
    return syntheticActor(this, base);
  }},
  isOwner: {configurable: true, get() { return runtime.user()?.isGM || !!this.actor?.isOwner; }},
  combatant: {configurable: true, get() { return globalThis.game?.combat?.combatants?.find(c => c.tokenId === this.id) ?? null; }},
  inCombat: {configurable: true, get() { return !!this.combatant; }},
  isVisible: {configurable: true, get() { return !this._source.hidden || !!runtime.user()?.isGM; }}
});

/**
 * An unlinked token's own actor: the world actor with the token's changes over it. Its id is the world actor's, its
 * parent the token, and its changes go back into the token's delta (as the difference from the world actor).
 */
function syntheticActor(token, base) {
  if ( token._synthetic && token._synthetic._baseId === base.id ) return token._synthetic;
  const data = mergeObject(base.toObject(), deepClone(token._source.delta ?? {}), {inplace: false});
  data._id = base.id;
  const Cls = globalThis.CONFIG?.Actor?.documentClass ?? Actor;
  const actor = new Cls(data, {parent: token});
  Object.defineProperties(actor, {
    _baseId: {value: base.id},
    isToken: {value: true},
    token: {get: () => token},
    // Foundry's synthetic actor is not in game.actors: its collection is the token's own
    collection: {get: () => token.getEmbeddedCollection("Actor")}
  });
  Object.defineProperty(token, "_synthetic", {value: actor, writable: true, configurable: true, enumerable: false});
  if ( runtime.documentsReady ) actor.reset();
  return actor;
}

/** The token's own actor is reached as its one embedded "Actor" (as Foundry's ActorDelta works). */
const baseGetEmbedded = Token.prototype.getEmbeddedCollection;
Token.prototype.getEmbeddedCollection = function(type) {
  if ( type !== "Actor" ) return baseGetEmbedded.call(this, type);
  const out = new Collection();
  const a = this._source.actorLink ? null : this.actor;
  if ( a ) out.set(a.id, a);
  return out;
};
/** The delta is the token's actor less the world actor: worked out when the token is saved. */
const baseToObject = Token.prototype.toObject;
Token.prototype.toObject = function(source = true) {
  if ( this._synthetic && !this._source.actorLink && this.baseActor ) {
    const delta = diffObject(this.baseActor.toObject(), this._synthetic.toObject());
    delete delta._id;
    this._source.delta = delta;
  }
  return baseToObject.call(this, source);
};
/** Preparing a token prepares its own actor. */
const basePrepEmbedded = Token.prototype.prepareEmbeddedDocuments;
Token.prototype.prepareEmbeddedDocuments = function() {
  basePrepEmbedded.call(this);
  if ( this._synthetic && !this._source.actorLink ) this._synthetic.reset();
};
Object.defineProperty(Token.prototype, "name", {configurable: true,
  get() { return this._prepared.name || this.actor?.name || ""; }, set(v) { this._prepared.name = v; }});
// Stored fields still show as properties: name is the one the token reads through its actor when it has none
const baseSync = Token.prototype._syncFields;
Token.prototype._syncFields = function() {
  this._fields.add("name");
  return baseSync.call(this);
};

/** The movement Foundry hands its move hooks: where from, where to, the waypoints and how it was made. */
function movementOf(doc, changes, options) {
  const origin = {x: doc._source.x, y: doc._source.y, elevation: doc._source.elevation, width: doc._source.width, height: doc._source.height};
  const destination = {...origin, x: changes.x ?? origin.x, y: changes.y ?? origin.y, elevation: changes.elevation ?? origin.elevation};
  const waypoints = options?.movement?.[doc.id]?.waypoints ?? options?.waypoints ?? [destination];
  const method = options?.movement?.[doc.id]?.method ?? options?.method ?? "api";
  const grid = globalThis.canvas?.grid;
  const measured = grid?.measurePath?.([origin, ...waypoints]) ?? {distance: 0, spaces: 0, cost: 0};
  return {id: doc.id, origin, destination, waypoints, method, autoRotate: !!options?.autoRotate, showRuler: false,
    passed: {waypoints, distance: measured.distance, spaces: measured.spaces, cost: measured.cost},
    pending: {waypoints: [], distance: 0, spaces: 0, cost: 0}, history: {recorded: {waypoints: []}}, constrained: false, recorded: false,
    chain: [], updates: {}};
}

const basePreUpdate = Token.prototype._preUpdate;
Token.prototype._preUpdate = async function(changes, options, user) {
  if ( (await basePreUpdate.call(this, changes, options, user)) === false ) return false;
  if ( ("x" in changes || "y" in changes) && (changes.x !== this._source.x || changes.y !== this._source.y) ) {
    const movement = movementOf(this, changes, options);
    if ( runtime.hooks.call("preMoveToken", this, movement, options) === false ) return false;
    // A hook may change where the token ends up
    changes.x = movement.destination.x; changes.y = movement.destination.y;
    (options._wodxMovement ??= {})[this.id] = movement;
  }
};
const baseOnUpdate = Token.prototype._onUpdate;
Token.prototype._onUpdate = function(changes, options, userId) {
  baseOnUpdate.call(this, changes, options, userId);
  const movement = options._wodxMovement?.[this.id];
  if ( movement ) setTimeout(() => runtime.hooks.callAll("moveToken", this, movement, options, userId), 0);
};

/** Move along waypoints ({x, y} or a list of them), as Foundry's TokenDocument#move: one update to the last point. */
Token.prototype.move = async function(waypoints, options = {}) {
  const list = (Array.isArray(waypoints) ? waypoints : [waypoints]).filter(Boolean);
  if ( !list.length ) return false;
  const last = list.at(-1);
  const changes = {_id: this.id};
  for ( const k of ["x", "y", "elevation", "width", "height"] ) if ( Number.isFinite(last[k]) ) changes[k] = last[k];
  const method = options.method ?? "api";
  const done = await this.update(changes, {...options, waypoints: list, method, movement: {[this.id]: {waypoints: list, method}}});
  return !!done;
};
Token.prototype.getBarAttribute = function(bar) {
  const attr = this._source[bar]?.attribute;
  if ( !attr || !this.actor ) return null;
  const v = foundry.utils.getProperty(this.actor.system, attr);
  if ( v === undefined ) return null;
  return isPlainObject(v) ? {type: "bar", attribute: attr, value: Number(v.value ?? 0), max: Number(v.max ?? 0), editable: true}
    : {type: "value", attribute: attr, value: v, editable: true};
};
Token.prototype.toggleActiveEffect = async function(effectData, {active, overlay = false} = {}) {
  const id = effectData?.id ?? effectData;
  return this.actor?.toggleStatusEffect?.(id, {active, overlay}) ?? false;
};
/** Whether the token's actor has a status effect on (Foundry's TokenDocument#hasStatusEffect). */
Token.prototype.hasStatusEffect = function(statusId) {
  return this.actor?.statuses?.has?.(statusId) ?? false;
};

/* Actors on the map */
/** A token made from the actor's prototype token (not saved anywhere until it is created in a scene). */
Actor.prototype.getTokenDocument = async function(data = {}, options = {}) {
  const proto = deepClone(this._source.prototypeToken ?? {});
  delete proto.flags?.core;
  const tokenData = mergeObject(proto, {name: proto.name || this.name, actorId: this.id,
    texture: {src: proto.texture?.src || this.img}}, {inplace: false});
  if ( !proto.actorLink ) tokenData.delta = {};
  const Cls = globalThis.CONFIG?.Token?.documentClass ?? Token;
  return new Cls(mergeObject(tokenData, data, {inplace: false}), {parent: options.parent ?? null});
};
/** The actor's tokens on the scene on screen: their objects, or their documents when document is true. */
Actor.prototype.getActiveTokens = function(linked = false, document = false) {
  const scene = view.scene();
  if ( !scene ) return [];
  const out = [];
  for ( const t of scene.tokens ) {
    const mine = this.isToken ? t === this.token : (t._source.actorId === this.id && (!linked || t._source.actorLink));
    if ( !mine ) continue;
    if ( document ) out.push(t);
    else if ( t.object ) out.push(t.object);
  }
  return out;
};
/** A new actor's prototype token takes its name and picture, as Foundry's does. */
const baseActorPreCreate = Actor.prototype._preCreate;
Actor.prototype._preCreate = async function(data, options, user) {
  const r = await baseActorPreCreate.call(this, data, options, user);
  const proto = this._source.prototypeToken;
  if ( proto && !proto.name ) proto.name = this._source.name;
  if ( proto?.texture && !proto.texture.src ) proto.texture.src = this._source.img;
  return r;
};
