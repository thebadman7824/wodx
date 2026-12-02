/**
 * More of the map for the WoDX stand-in, as Foundry documents it:
 * - weather (canvas.weather and CONFIG.weatherEffects): rain, a rain storm, snow, a blizzard, fog and falling leaves,
 *   drawn over the scene as the scene's weather field names;
 * - token rings: token.ring.flashColor(color) flashes a ring of that colour round the token;
 * - the tile HUD (right-click a tile with the tile tools out): show or hide, lock, and delete, with renderTileHUD;
 * - a ruler while a token is dragged, with the distance to where it would land;
 * - the token's own settings window with tabs (the token, its vision, its light) and wildcard pictures: a prototype
 *   token with "random picture" and a * in its picture path gets one of the matching files when it is placed;
 * - map helpers modules call: canvas.canvasCoordinatesFromClient and clientCoordinatesFromCanvas,
 *   getSnappedPosition, TokenDocument.getOccupiedGridSpaceOffsets, Token.checkCollision, Actor.getDependentTokens,
 *   PreciseText, PrimaryCanvasGroup.SORT_LAYERS and CONFIG.canvasTextStyle;
 * - regions on a scene's levels: a region that names levels is drawn on those levels only, and its events come from
 *   tokens on those levels only.
 * The weather and the flash are drawn by this file's own code; no Foundry source, shaders, styles or art were used.
 */
import {DocumentSheetV2} from "./apps.mjs";
import {escapeHTML} from "./utils.mjs";
import {tokenLevel, levelsOf} from "./map.mjs";
import {pickerButton} from "./filepicker.mjs";

const P = () => globalThis.PIXI ?? null;
const hooks = () => globalThis.Hooks;
const isGM = () => !!globalThis.game?.user?.isGM;
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const src = d => d?._source ?? d ?? {};

/* ------------------------------------------------------------------ */
/*  Weather                                                            */
/* ------------------------------------------------------------------ */

/** The weather Foundry names, each drawn here by its own kind of particle. */
export const WEATHER = {
  rain: {label: "Rain", kind: "rain", density: 0.00035, speed: 900, wind: 120},
  rainStorm: {label: "Rain storm", kind: "rain", density: 0.0008, speed: 1300, wind: 380},
  snow: {label: "Snow", kind: "snow", density: 0.00025, speed: 70, wind: 25},
  blizzard: {label: "Blizzard", kind: "snow", density: 0.0007, speed: 220, wind: 260},
  fog: {label: "Fog", kind: "fog", density: 0.000006, speed: 14, wind: 10},
  leaves: {label: "Falling leaves", kind: "leaves", density: 0.00004, speed: 60, wind: 40}
};
export function weatherConfig() {
  return Object.fromEntries(Object.entries(WEATHER).map(([id, w]) => [id, {id, label: w.label, effects: [{id: `${id}Particles`, kind: w.kind}]}]));
}

/** A seeded random source, so a scene's weather looks the same each time it is drawn. */
function rng(seed) { let s = seed >>> 0 || 1; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

export class WeatherLayer {
  constructor(canvas) { this.canvas = canvas; this.container = null; this.effect = null; this.particles = []; this._tick = null; this.alpha = 1; this.visible = true; }
  get weather() { return this.effect; }
  /** Draw the weather the scene names (or none). */
  draw() {
    this.tearDown();
    const Pi = P(), c = this.canvas, scene = c.scene;
    const id = String(src(scene).weather ?? "");
    const w = WEATHER[id];
    this.effect = w ? id : null;
    if ( !Pi || !w || !c.stage || !c.dimensions ) return this;
    const d = c.dimensions;
    const area = {x: d.sceneX, y: d.sceneY, w: d.sceneWidth, h: d.sceneHeight};
    const box = this.container = new Pi.Container();
    // Above the floor and its darkness, under the fog of war (unexplored ground stays black)
    box.zIndex = 21;
    box.eventMode = "none";
    box.alpha = this.alpha;
    box.visible = this.visible;
    const mask = new Pi.Graphics().beginFill(0xffffff).drawRect(area.x, area.y, area.w, area.h).endFill();
    box.addChild(mask);
    box.mask = mask;
    c.stage.addChild(box);
    const rand = rng(String(scene.id).split("").reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7));
    const n = Math.min(w.kind === "fog" ? 40 : 1600, Math.max(w.kind === "fog" ? 6 : 40, Math.round(area.w * area.h * w.density)));
    for ( let i = 0; i < n; i++ ) {
      const g = new Pi.Graphics();
      const p = {g, x: area.x + rand() * area.w, y: area.y + rand() * area.h, v: w.speed * (0.7 + rand() * 0.6), drift: w.wind * (0.5 + rand()), phase: rand() * Math.PI * 2};
      if ( w.kind === "rain" ) g.lineStyle(1.5, 0xaebfd0, 0.55).moveTo(0, 0).lineTo(-w.wind * 0.04, 26);
      else if ( w.kind === "snow" ) g.beginFill(0xffffff, 0.8).drawCircle(0, 0, 1.5 + rand() * 2.5).endFill();
      else if ( w.kind === "leaves" ) g.beginFill([0x8a5a2b, 0xa6702e, 0x6b4a22, 0x9b3d1e][Math.floor(rand() * 4)], 0.85).drawEllipse(0, 0, 6, 3).endFill();
      else {
        const r = 160 + rand() * 260;
        for ( let k = 6; k > 0; k-- ) g.beginFill(0xd8dde2, 0.035).drawCircle(0, 0, r * k / 6).endFill();
      }
      g.position.set(p.x, p.y);
      box.addChild(g);
      this.particles.push(p);
    }
    const ticker = c.app?.ticker;
    if ( ticker ) {
      this._tick = () => this.step(ticker.deltaMS / 1000, area, w);
      ticker.add(this._tick);
    }
    return this;
  }
  /** Move every particle on by dt seconds, round to the other side when it leaves the scene. */
  step(dt, area, w) {
    if ( this.container ) { this.container.alpha = this.alpha; this.container.visible = this.visible; }
    for ( const p of this.particles ) {
      p.phase += dt;
      if ( w.kind === "fog" ) { p.x += p.drift * dt; p.y += Math.sin(p.phase * 0.2) * 4 * dt; }
      else if ( w.kind === "leaves" ) { p.x += (p.drift + Math.sin(p.phase * 2) * 30) * dt; p.y += p.v * dt; p.g.rotation += dt * 2; }
      else { p.x += p.drift * dt; p.y += p.v * dt; }
      const pad = w.kind === "fog" ? 400 : 30;
      if ( p.y > area.y + area.h + pad ) p.y = area.y - pad;
      if ( p.x > area.x + area.w + pad ) p.x = area.x - pad;
      if ( p.x < area.x - pad ) p.x = area.x + area.w + pad;
      p.g.position.set(p.x, p.y);
    }
  }
  tearDown() {
    if ( this._tick ) this.canvas.app?.ticker?.remove(this._tick);
    this._tick = null;
    if ( this.container && !this.container.destroyed ) { this.container.parent?.removeChild(this.container); this.container.destroy({children: true}); }
    this.container = null;
    this.particles = [];
    this.effect = null;
  }
}

/* ------------------------------------------------------------------ */
/*  Token rings                                                        */
/* ------------------------------------------------------------------ */

/** A token's ring: its settings, and a flash of colour round it (Foundry's ring.flashColor). */
export class TokenRing {
  constructor(token) { this.token = token; }
  get enabled() { return !!src(this.token.document).ring?.enabled; }
  get colors() { return src(this.token.document).ring?.colors ?? {}; }
  /**
   * Flash a ring of a colour round the token, fading over a time.
   * @param {Color|number|string} color
   * @param {object} [options]  {duration (ms, 1600)}
   */
  flashColor(color, {duration = 1600} = {}) {
    const Pi = P(), t = this.token, ticker = globalThis.canvas?.app?.ticker;
    if ( !Pi || !t || t.destroyed ) return Promise.resolve(false);
    let hex = 0xffffff;
    try { hex = typeof color === "string" ? Pi.utils.string2hex(color) : Number(color); } catch { /* white */ }
    const g = t.addChild(new Pi.Graphics());
    g.zIndex = 5;
    g.eventMode = "none";
    const w = t.w ?? 100, h = t.h ?? 100, r = Math.max(w, h) / 2;
    const t0 = performance.now();
    return new Promise(resolve => {
      const step = () => {
        const k = Math.min(1, (performance.now() - t0) / duration);
        if ( g.destroyed || t.destroyed ) { ticker?.remove(step); return resolve(false); }
        g.clear().lineStyle(6 + 6 * (1 - k), hex, 1 - k).drawCircle(w / 2, h / 2, r * (1 + 0.25 * k));
        if ( k >= 1 ) { ticker?.remove(step); g.destroy(); resolve(true); }
      };
      if ( ticker ) ticker.add(step); else { g.destroy(); resolve(true); }
    });
  }
}

/* ------------------------------------------------------------------ */
/*  Tile HUD                                                           */
/* ------------------------------------------------------------------ */

export function installTileHud(canvas) {
  const hud = canvas.tiles?.hud;
  if ( !hud ) return;
  const icon = (action, cls, title, active = false) => `<div class="control-icon${active ? " active" : ""}" data-action="${action}" data-tooltip="${escapeHTML(title)}" aria-label="${escapeHTML(title)}"><i class="${cls}"></i></div>`;
  hud._buttons = function() {
    const d = src(this.object?.document);
    return {
      left: `${icon("visibility", "fa-solid fa-eye-slash", d.hidden ? "Show the tile" : "Hide the tile", !!d.hidden)}${icon("locked", "fa-solid fa-lock", d.locked ? "Unlock" : "Lock", !!d.locked)}`,
      middle: "",
      right: `${icon("sort-up", "fa-solid fa-angle-up", "Bring to the front")}${icon("sort-down", "fa-solid fa-angle-down", "Send to the back")}${icon("delete", "fa-solid fa-trash", "Delete the tile")}`
    };
  };
  hud._onClick = async function(ev) {
    const btn = ev.target.closest("[data-action]");
    const doc = this.object?.document;
    if ( !btn || !doc ) return;
    const sorts = canvas.tiles.placeables.map(t => num(src(t.document).sort));
    switch ( btn.dataset.action ) {
      case "visibility": await doc.update({hidden: !src(doc).hidden}); return this.render();
      case "locked": await doc.update({locked: !src(doc).locked}); return this.render();
      case "sort-up": await doc.update({sort: Math.max(0, ...sorts) + 1}); return this.render();
      case "sort-down": await doc.update({sort: Math.min(0, ...sorts) - 1}); return this.render();
      case "delete": this.close(); return doc.delete();
    }
  };
  // A right-click on a tile while the tile tools are out opens its HUD
  canvas.pressHandlers.push((ev, p) => {
    if ( ev.button !== 2 || !canvas.tiles.active || !isGM() ) return false;
    const t = [...canvas.tiles.placeables].reverse().find(o => {
      const d = src(o.document);
      return o.visible !== false && p.x >= d.x && p.x <= d.x + d.width && p.y >= d.y && p.y <= d.y + d.height;
    });
    if ( !t ) { hud.close(); return false; }
    hud.toggle(t);
    return true;
  });
  hooks()?.on("canvasTearDown", () => hud.close());
}

/* ------------------------------------------------------------------ */
/*  Measuring while a token is dragged                                 */
/* ------------------------------------------------------------------ */

/** While a token is dragged, show the distance from where it was to where it would land. */
export function measureTokenDrag(canvas, token, toTopLeft, event) {
  const ruler = canvas.controls?.ruler;
  if ( !ruler ) return;
  const d = src(token.document);
  const from = {x: num(d.x) + token.w / 2, y: num(d.y) + token.h / 2};
  // Where it would land: on the grid, or just there with Shift held (as the drop does)
  const snapped = event?.shiftKey ? {x: toTopLeft.x, y: toTopLeft.y} : canvas.grid.getSnappedPoint({x: toTopLeft.x, y: toTopLeft.y}, {mode: 16});
  const to = {x: snapped.x + token.w / 2, y: snapped.y + token.h / 2};
  ruler.origin = from;
  ruler.measure(to);
}

/* ------------------------------------------------------------------ */
/*  The token's settings window                                        */
/* ------------------------------------------------------------------ */

const field = (label, name, value, type = "text", extra = "") =>
  `<div class="form-group"><label>${label}</label><input type="${type}" name="${name}" value="${escapeHTML(value ?? "")}" ${extra}></div>`;
const check = (label, name, on) => `<div class="form-group"><label>${label}</label><input type="checkbox" name="${name}"${on ? " checked" : ""}></div>`;
const units = () => globalThis.canvas?.scene?._source?.grid?.units || "units";
export const LIGHT_ANIMATIONS = {"": "None", torch: "Torch", flame: "Flame", pulse: "Pulse", sunburst: "Sunburst", ghost: "Ghostly light", fog: "Fog", chroma: "Chroma",
  wave: "Wave", fairy: "Fairy light", siren: "Siren", emanation: "Emanation", energy: "Energy field"};

export class TokenConfig extends DocumentSheetV2 {
  static DEFAULT_OPTIONS = {classes: ["token-config", "standard-form"], position: {width: 460}, window: {resizable: false},
    form: {submitOnChange: false, closeOnSubmit: true}};
  get title() { return `Token: ${this.document.name}`; }
  async _renderHTML() {
    const s = src(this.document), D = globalThis.CONST?.TOKEN_DISPOSITIONS ?? {FRIENDLY: 1, NEUTRAL: 0, HOSTILE: -1, SECRET: -2};
    const opt = (v, l, cur) => `<option value="${v}"${String(cur) === String(v) ? " selected" : ""}>${l}</option>`;
    const l = s.light ?? {}, sight = s.sight ?? {}, an = l.animation ?? {};
    const tab = this._tab ?? "token";
    const tabBtn = (id, label) => `<a class="item${tab === id ? " active" : ""}" data-tab="${id}" role="tab" aria-selected="${tab === id}">${label}</a>`;
    const root = document.createElement("div");
    root.innerHTML = `<nav class="sheet-tabs tabs" role="tablist">${tabBtn("token", "Token")}${tabBtn("vision", "Vision")}${tabBtn("light", "Light")}</nav>
      <section class="tab${tab === "token" ? " active" : ""}" data-tab="token">
        ${field("Name", "name", s.name)}
        <div class="form-group"><label>Picture</label><input type="text" name="texture.src" value="${escapeHTML(s.texture?.src ?? "")}" placeholder="folder/picture.webp, or folder/*.webp with a random picture">${pickerButton("texture.src", "image")}</div>
        ${check("A random picture for new tokens of this actor (from a * in the path)", "randomImg", s.randomImg ?? this.document.actor?._source?.prototypeToken?.randomImg)}
        <div class="form-group"><label>Size (spaces)</label><input type="number" name="width" value="${num(s.width, 1)}" min="0.5" step="0.5"><input type="number" name="height" value="${num(s.height, 1)}" min="0.5" step="0.5"></div>
        <div class="form-group"><label>Disposition</label><select name="disposition">${opt(D.FRIENDLY, "Friendly", s.disposition)}${opt(D.NEUTRAL, "Neutral", s.disposition)}${opt(D.HOSTILE, "Hostile", s.disposition)}${opt(D.SECRET, "Secret", s.disposition)}</select></div>
        ${field("Elevation", "elevation", num(s.elevation), "number", 'step="any"')}
        ${check("Linked to its actor", "actorLink", s.actorLink)}${check("Hidden", "hidden", s.hidden)}${check("A ring round it", "ring.enabled", s.ring?.enabled)}
      </section>
      <section class="tab${tab === "vision" ? " active" : ""}" data-tab="vision">
        ${check("Has sight", "sight.enabled", sight.enabled)}
        ${field(`Sees in the dark to (${escapeHTML(units())})`, "sight.range", num(sight.range), "number", 'min="0" step="1"')}
        ${field("Field of view (degrees)", "sight.angle", num(sight.angle, 360), "number", 'min="1" max="360" step="1"')}
        <div class="form-group"><label>Sight</label><select name="sight.visionMode">${["basic", "darkvision"].map(m => opt(m, m === "basic" ? "Ordinary" : "Darkvision", sight.visionMode ?? "basic")).join("")}</select></div>
      </section>
      <section class="tab${tab === "light" ? " active" : ""}" data-tab="light">
        <div class="form-group"><label>Gives light: dim, bright (${escapeHTML(units())})</label><input type="number" name="light.dim" value="${num(l.dim)}" min="0" step="1"><input type="number" name="light.bright" value="${num(l.bright)}" min="0" step="1"></div>
        ${field("Angle (degrees)", "light.angle", num(l.angle, 360), "number", 'min="1" max="360" step="1"')}
        ${field("Colour", "light.color", l.color ?? "", "text", 'placeholder="#ffd9a0"')}
        ${field("Colour strength (0 to 1)", "light.alpha", num(l.alpha, 0.5), "number", 'min="0" max="1" step="0.05"')}
        <div class="form-group"><label>Animation</label><select name="light.animation.type">${Object.entries(LIGHT_ANIMATIONS).map(([k, v]) => opt(k, v, an.type ?? "")).join("")}</select></div>
        <div class="form-group"><label>Speed, strength (1 to 10)</label><input type="number" name="light.animation.speed" value="${num(an.speed, 5)}" min="1" max="10" step="1"><input type="number" name="light.animation.intensity" value="${num(an.intensity, 5)}" min="1" max="10" step="1"></div>
      </section>
      <footer class="form-footer"><button type="submit"><i class="fa-solid fa-floppy-disk"></i> Save</button></footer>`;
    return root;
  }
  async _onRender(context, options) {
    await super._onRender?.(context, options);
    const el = this.element;
    if ( !el || el.dataset.tabsWired ) return;
    el.dataset.tabsWired = "1";
    el.addEventListener("click", ev => {
      const a = ev.target.closest(".sheet-tabs [data-tab]");
      if ( !a ) return;
      ev.preventDefault();
      this._tab = a.dataset.tab;
      for ( const x of el.querySelectorAll("[data-tab]") ) x.classList.toggle("active", x.dataset.tab === this._tab);
    });
  }
  _prepareSubmitData(event, form, formData) {
    const d = super._prepareSubmitData(event, form, formData);
    const on = n => !!form.querySelector(`[name="${n}"]`)?.checked;
    // An empty number box keeps the field's usual value (an empty angle is not 0 degrees)
    const val = (v, dflt) => (v === "" || v === null || v === undefined ? dflt : num(v, dflt));
    for ( const k of ["actorLink", "hidden", "randomImg"] ) d[k] = on(k);
    d.width = val(d.width, 1); d.height = val(d.height, 1); d.disposition = num(d.disposition); d.elevation = val(d.elevation, 0);
    d.ring = {...(d.ring ?? {}), enabled: on("ring.enabled")};
    d.sight = {...d.sight, enabled: on("sight.enabled"), range: val(d.sight?.range, 0), angle: val(d.sight?.angle, 360)};
    const an = d.light?.animation ?? {};
    d.light = {...d.light, dim: val(d.light?.dim, 0), bright: val(d.light?.bright, 0), angle: val(d.light?.angle, 360), alpha: val(d.light?.alpha, 0.5), color: d.light?.color || null,
      animation: {type: an.type || null, speed: val(an.speed, 5), intensity: val(an.intensity, 5)}};
    return d;
  }

  /** Save the token; the random picture choice is the actor's (its prototype token), as it applies to new tokens. */
  async _processSubmitData(event, form, submitData) {
    const {randomImg, ...rest} = submitData;
    await this.document.update(rest);
    const actor = this.document.actor;
    const proto = actor?._source?.prototypeToken;
    if ( actor && !actor.isToken && proto && (!!proto.randomImg !== !!randomImg || (randomImg && String(rest.texture?.src ?? "").includes("*"))) ) {
      const change = {"prototypeToken.randomImg": !!randomImg};
      if ( randomImg && String(rest.texture?.src ?? "").includes("*") ) change["prototypeToken.texture.src"] = rest.texture.src;
      await actor.update(change);
    }
  }
}

/** Which files of a folder match a wildcard path (folder/name*.webp). */
export function wildcardMatch(path, files) {
  let name = String(path).split("/").pop();
  try { name = decodeURIComponent(name); } catch { /* a bare % stays as it is */ }
  const re = new RegExp(`^${name.split("*").map(part => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`, "i");
  return files.filter(f => re.test(decodeURIComponent(String(f).split("/").pop())));
}

/** A prototype token with a random picture gets one of the files its path matches when it is placed. */
export function installWildcards(Actor) {
  const base = Actor.prototype.getTokenDocument;
  Actor.prototype.getTokenDocument = async function(data = {}, options = {}) {
    const doc = await base.call(this, data, options);
    const proto = this._source.prototypeToken ?? {};
    const path = String(doc?._source?.texture?.src ?? "");
    if ( !proto.randomImg || !path.includes("*") || data?.texture?.src ) return doc;
    const list = globalThis.wodxFile?.list ?? globalThis.window?.wodxFile?.list;
    if ( !list ) return doc;
    try {
      const dir = path.split("/").slice(0, -1).join("/");
      const got = await list(dir);
      const files = wildcardMatch(path, got?.files ?? []);
      // Kept as the file list gives it (URL-encoded, as Foundry's file picker gives paths)
      if ( files.length ) doc.updateSource({texture: {src: files[Math.floor(Math.random() * files.length)]}});
    } catch (err) { console.warn("WoDX stand-in | a random token picture could not be chosen", err); }
    return doc;
  };
}

/* ------------------------------------------------------------------ */
/*  Map helpers                                                        */
/* ------------------------------------------------------------------ */

/** Foundry's PreciseText: text drawn sharp at any zoom. */
export function makePreciseText() {
  const Pi = P();
  if ( !Pi ) return class PreciseText { static getTextStyle(o = {}) { return {...o, clone() { return {...this}; }}; } };
  return class PreciseText extends Pi.Text {
    constructor(...args) { super(...args); this.resolution = 2; }
    static getTextStyle({anchor, ...options} = {}) { return new Pi.TextStyle({fontFamily: "serif", fontSize: 24, fill: 0xffffff, stroke: 0x000000, strokeThickness: 4, ...options}); }
  };
}
export const SORT_LAYERS = Object.freeze({SCENE: 0, TILES: 500, DRAWINGS: 600, TOKENS: 700, WEATHER: 1000});

export function installHelpers({canvas, classes, foundry: F, CONFIG}) {
  // Page and map points
  canvas.canvasCoordinatesFromClient = ({x, y}) => {
    const r = canvas.app?.view?.getBoundingClientRect?.() ?? {left: 0, top: 0};
    return canvas.stage.toLocal({x: x - r.left, y: y - r.top});
  };
  canvas.clientCoordinatesFromCanvas = ({x, y}) => {
    const r = canvas.app?.view?.getBoundingClientRect?.() ?? {left: 0, top: 0};
    const g = canvas.stage.toGlobal({x, y});
    return {x: g.x + r.left, y: g.y + r.top};
  };
  const {Token: TokenDoc, Actor} = classes;
  // Where a token would land on the grid (its top-left corner on a grid point)
  const snap = (pos = {}) => {
    const g = globalThis.canvas?.grid;
    if ( !g?.getSnappedPoint || !g.size ) return {x: num(pos.x), y: num(pos.y)};
    const p = g.getSnappedPoint({x: num(pos.x), y: num(pos.y)}, {mode: 16});
    return {x: p.x, y: p.y};
  };
  TokenDoc.prototype.getSnappedPosition = function(pos = this._source) { return snap(pos); };
  const TokenObj = F.canvas.placeables.Token;
  TokenObj.prototype.getSnappedPosition = function(pos = this.document._source) { return snap(pos); };
  /** The grid spaces a token covers at a place, as {i, j} rows and columns. */
  TokenDoc.prototype.getOccupiedGridSpaceOffsets = function({x = this._source.x, y = this._source.y, width = this._source.width, height = this._source.height} = {}) {
    const size = globalThis.canvas?.grid?.size || 100;
    const i0 = Math.floor(num(y) / size + 1e-9), j0 = Math.floor(num(x) / size + 1e-9);
    const out = [];
    for ( let i = 0; i < Math.max(1, Math.round(num(height, 1))); i++ ) for ( let j = 0; j < Math.max(1, Math.round(num(width, 1))); j++ ) out.push({i: i0 + i, j: j0 + j});
    return out;
  };
  /** Whether a line from the token (or an origin) to a destination meets a wall that stops the type. */
  TokenObj.prototype.checkCollision = function(destination, {origin, type = "move", mode = "any"} = {}) {
    const from = origin ?? this.center;
    const backend = CONFIG.Canvas?.polygonBackends?.[type];
    return backend ? backend.testCollision(from, destination, {type, mode}) : (mode === "all" ? [] : (mode === "closest" ? null : false));
  };
  /** The actor's tokens on every scene (or those given): linked ones only when asked. */
  Actor.prototype.getDependentTokens = function({scenes, linked = false} = {}) {
    if ( this.isToken ) return this.token ? [this.token] : [];
    const list = scenes ? [].concat(scenes) : [...(globalThis.game?.scenes ?? [])];
    const out = [];
    for ( const s of list ) for ( const t of s?.tokens ?? [] ) if ( t._source.actorId === this.id && (!linked || t._source.actorLink) ) out.push(t);
    return out;
  };
  const PreciseText = makePreciseText();
  F.canvas.containers = {...(F.canvas.containers ?? {}), PreciseText};
  globalThis.PreciseText = PreciseText;
  const PrimaryCanvasGroup = class PrimaryCanvasGroup { static SORT_LAYERS = SORT_LAYERS; };
  F.canvas.groups = {...(F.canvas.groups ?? {}), PrimaryCanvasGroup};
  globalThis.PrimaryCanvasGroup = PrimaryCanvasGroup;
  CONFIG.canvasTextStyle = PreciseText.getTextStyle({fontFamily: "serif", fontSize: 24, fill: 0xffffff, stroke: 0x000000, strokeThickness: 4});
}

/* ------------------------------------------------------------------ */
/*  Regions on levels                                                  */
/* ------------------------------------------------------------------ */

/** Whether a region is on the level a token is on (a region that names no levels is on all of them). */
export function regionHasTokenLevel(region, tokenDoc) {
  const ids = Array.isArray(src(region).levels) ? src(region).levels : [];
  if ( !ids.length || levelsOf(region.parent).length < 2 ) return true;
  return ids.includes(tokenLevel(region.parent, tokenDoc)?.id);
}

/* ------------------------------------------------------------------ */
/*  Wiring                                                             */
/* ------------------------------------------------------------------ */

export function installMapExtras({canvas, hooks: H, classes, foundry: F, CONFIG, DocumentSheetConfig}) {
  CONFIG.weatherEffects = {...weatherConfig(), ...(CONFIG.weatherEffects ?? {})};
  const weather = canvas.weather = new WeatherLayer(canvas);
  H?.on("canvasReady", () => weather.draw());
  H?.on("canvasTearDown", () => weather.tearDown());
  H?.on("updateScene", (scene, change) => { if ( scene === canvas.scene && change && "weather" in change ) weather.draw(); });
  // Rings
  const TokenObj = F.canvas.placeables.Token;
  const rings = new WeakMap();
  Object.defineProperty(TokenObj.prototype, "ring", {configurable: true, get() { if ( !rings.has(this) ) rings.set(this, new TokenRing(this)); return rings.get(this); }});
  F.canvas.placeables.tokens = {...(F.canvas.placeables.tokens ?? {}), TokenRing};
  installTileHud(canvas);
  // The primary group sorts by sort layer, as Foundry's does: tiles, then what a module puts between, then tokens
  H?.on("canvasInit", c => {
    const primary = c.primary;
    if ( !primary?.on ) return;
    if ( c.tiles ) c.tiles.zIndex = SORT_LAYERS.TILES;
    primary.on("childAdded", child => {
      if ( child === c.tiles ) return;
      child.zIndex = child.sortLayer !== undefined ? num(child.sortLayer) + num(child.sort) / 1e4 : SORT_LAYERS.TOKENS + num(child.zIndex) / 1e4;
    });
  });
  installHelpers({canvas, classes, foundry: F, CONFIG});
  installWildcards(classes.Actor);
  DocumentSheetConfig.registerSheet("Token", "core", TokenConfig, {label: "Token settings", makeDefault: true});
  // A region on other levels than the one on screen is not drawn
  H?.on("refreshRegion", r => {
    const ids = Array.isArray(src(r.document).levels) ? src(r.document).levels : [];
    if ( ids.length && canvas.level && levelsOf(canvas.scene).length > 1 && !ids.includes(canvas.level.id) ) r.visible = false;
  });
}
