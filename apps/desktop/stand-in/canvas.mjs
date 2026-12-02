/**
 * The map (canvas) for the WoDX stand-in, drawn with PixiJS (MIT), as Foundry's documented canvas API reads it:
 * canvas.draw(scene) builds the scene's layers, fires canvasInit, draws its background, grid, tiles, notes and tokens,
 * then fires canvasReady; canvas.tearDown() fires canvasTearDown. The tokens layer holds Token objects (each a PIXI
 * container with its document, actor, size, centre, control, target and a token HUD); tokens are placed by dropping an
 * actor on the map, moved by dragging or the arrow keys, and opened by a double click. The map pans by dragging empty
 * ground and zooms with the wheel. Walls and doors are drawn with their door controls (walls.mjs); the Storyteller
 * draws walls with the walls group of the tool bar, regions with the regions group (regions.mjs) and lights with the
 * lighting group; darkness, lights and token vision are drawn by lighting.mjs.
 * Written for WoDX from Foundry's documented API; no Foundry source was used.
 */
import {makeGrid} from "./grid.mjs";
import {view, sceneDimensions, mapPicture} from "./scene-docs.mjs";
import {escapeHTML} from "./utils.mjs";
import {makeWallClasses, polygonBackends} from "./walls.mjs";
import {Lighting, makeLightClass} from "./lighting.mjs";
export {polygonBackends};

const PIXI = () => globalThis.PIXI ?? null;

/** Without PixiJS (the node tests) the layers are plain objects with the same lists. */
class Plain {
  constructor() { this.children = []; this.position = {x: 0, y: 0, set() {}}; this.scale = {x: 1, y: 1, set() {}}; this.visible = true; }
  addChild(...c) { this.children.push(...c); return c[0]; }
  removeChild(c) { this.children = this.children.filter(x => x !== c); return c; }
  removeChildren() { const c = this.children; this.children = []; return c; }
  destroy() { this.destroyed = true; }
  on() { return this; }
  off() { return this; }
}
const Container = () => PIXI()?.Container ?? Plain;
const ContainerBase = Container();

/** A picture path as the app serves it: Foundry's paths are relative to the data folder. */
export function srcURL(src) {
  if ( !src ) return null;
  if ( /^(data:|blob:|wodx:|\/)/.test(src) ) return src;
  if ( /^https?:/i.test(src) ) return null;
  return `/${src}`;
}
const textures = new Map();
/** Load a picture once (null if it cannot be read: the app is offline and an art file may not be on this PC). */
export async function loadTexture(src) {
  const url = srcURL(src);
  if ( !url || !PIXI() ) return null;
  if ( textures.has(url) ) return textures.get(url);
  const p = (async () => {
    try {
      const res = await fetch(url);
      if ( !res.ok ) return null;
      const blob = await res.blob();
      // An SVG picture cannot be read by createImageBitmap: it is drawn by an image element onto a canvas instead,
      // at four times its size (or 256 pixels) so it stays sharp when the map is zoomed
      if ( /svg/i.test(blob.type) || /\.svg(\?|$)/i.test(url) ) {
        const img = new Image();
        const objectUrl = URL.createObjectURL(blob);
        try {
          img.src = objectUrl;
          await img.decode();
          // Four times its size, at least 256 pixels and at most 4096 on the long side (a GPU's texture limit)
          const nw = img.naturalWidth || 64, nh = img.naturalHeight || 64;
          const k = Math.min(4096 / Math.max(nw, nh), Math.max(4, 256 / Math.max(nw, nh)));
          const w = Math.max(1, Math.round(nw * k)), h = Math.max(1, Math.round(nh * k));
          const c = document.createElement("canvas");
          c.width = w; c.height = h;
          c.getContext("2d").drawImage(img, 0, 0, w, h);
          return PIXI().Texture.from(c);
        } finally { URL.revokeObjectURL(objectUrl); }
      }
      const bmp = await createImageBitmap(blob);
      return PIXI().Texture.from(bmp);
    } catch (err) { console.warn(`WoDX stand-in | the picture ${src} could not be read`, err?.message ?? err); return null; }
  })();
  textures.set(url, p);
  return p;
}
export const TextureLoader = {loader: {loadTexture, getCache: src => textures.get(srcURL(src)) ?? null}};

/* ------------------------------------------------------------------ */
/*  Placeables                                                         */
/* ------------------------------------------------------------------ */

class PlaceableObject extends ContainerBase {
  constructor(document) {
    super();
    this.document = document;
    this.controlled = false;
    this.hover = false;
    this.renderFlags = {set: () => this.refresh()};
    this.animationContexts = new Map();
    if ( PIXI() ) { this.eventMode = "static"; this.cursor = "pointer"; this.sortableChildren = true; }
  }
  get id() { return this.document.id; }
  get objectId() { return this.document.id; }
  get sourceId() { return `${this.document.documentName}.${this.document.id}`; }
  get scene() { return this.document.parent; }
  get layer() { return globalThis.canvas?.layerFor(this.document.documentName) ?? null; }
  get isOwner() { return !!this.document.isOwner; }
  get bounds() {
    const {x, y} = this.document._source;
    return new (PIXI()?.Rectangle ?? Object)(x, y, this.w ?? 0, this.h ?? 0);
  }
  get center() { return {x: (this.document._source.x ?? 0) + (this.w ?? 0) / 2, y: (this.document._source.y ?? 0) + (this.h ?? 0) / 2}; }
  getCenterPoint(p = this.document._source) { return {x: (p.x ?? 0) + (this.w ?? 0) / 2, y: (p.y ?? 0) + (this.h ?? 0) / 2}; }
  async draw() { this.refresh(); return this; }
  refresh() { return this; }
  control() { return false; }
  release() { return true; }
  get hookName() { return this.document.documentName; }
}

/** A token on the map. */
export class Token extends PlaceableObject {
  constructor(document) {
    super(document);
    this.targeted = new Set();
    this.mesh = null;
    this.border = null;
    this.nameplate = null;
  }
  get actor() { return this.document.actor; }
  get name() { return this.document.name; }
  get w() { return (this.document._source.width ?? 1) * (globalThis.canvas?.grid?.size ?? 100); }
  get h() { return (this.document._source.height ?? 1) * (globalThis.canvas?.grid?.size ?? 100); }
  /** Hidden tokens are the Storyteller's; with token vision, a token the user does not own shows only where it is seen. */
  get isVisible() {
    if ( this.document._source.hidden && !game.user?.isGM ) return false;
    const v = globalThis.canvas?.visibility;
    if ( !v?.tokenVision || this.document.isOwner ) return true;
    return v.testVisibility(this.center, {tolerance: Math.min(this.w, this.h) / 4, object: this});
  }
  /** Show or hide the token and its figure as isVisible says. */
  refreshVisibility() {
    if ( this.destroyed ) return;
    this.visible = this.isVisible;
    if ( this.mesh && !this.mesh.destroyed ) this.mesh.visible = this.visible;
  }
  get isTargeted() { return this.targeted.has(game.user); }
  get inCombat() { return this.document.inCombat; }
  get combatant() { return this.document.combatant; }
  get emitsLight() { const l = this.document._source.light ?? {}; return (l.dim ?? 0) > 0 || (l.bright ?? 0) > 0; }
  get hasSight() { return !!this.document._source.sight?.enabled; }
  get vision() { return globalThis.canvas?.effects?.visionSources?.get(`Token.${this.id}`) ?? null; }
  get light() { return globalThis.canvas?.effects?.lightSources?.get(`Token.${this.id}`) ?? null; }

  async draw() {
    const P = PIXI();
    if ( P ) {
      this.removeChildren().forEach(c => c.destroy?.());
      this.#dropMesh();
      const tex = await loadTexture(this.document._source.texture?.src);
      if ( this.destroyed ) return this;
      if ( tex ) this.mesh = new P.Sprite(tex);
      else {
        this.mesh = new P.Graphics();
        const r = 0.45;
        this.mesh.beginFill(0x3a2e26).lineStyle(3, 0xa69a88).drawCircle(0, 0, 100 * r).endFill();
        const t = new P.Text(String(this.document.name ?? "?").slice(0, 2), {fontFamily: "serif", fontSize: 36, fill: 0xe8dcc8});
        t.anchor.set(0.5);
        this.mesh.addChild(t);
      }
      // As in Foundry, the figure is drawn in the map's primary group, in map coordinates, under the token's own frame,
      // border and name; a module adds its own pictures to the token at (mesh.position - token.position).
      this.mesh.eventMode = "none";
      const primary = globalThis.canvas?.primary;
      if ( primary?.addChild ) primary.addChild(this.mesh); else this.addChild(this.mesh);
      this.border = this.addChild(new P.Graphics());
      this.border.zIndex = 2;
      this.targetArrows = this.addChild(new P.Graphics());
      this.targetArrows.zIndex = 3;
      this.nameplate = this.addChild(new P.Text("", {fontFamily: "serif", fontSize: 18, fill: 0xf2e8d8, stroke: 0x000000, strokeThickness: 4}));
      this.nameplate.anchor.set(0.5, 0);
      this.nameplate.zIndex = 4;
      this.hitArea = new P.Rectangle(0, 0, this.w, this.h);
      // A token drawn again (its picture or size changed) keeps the one set of listeners it was given first:
      // listening twice made a right-click open the HUD and close it again at once
      if ( !this.#listening ) { this.#listening = true; this.#listen(); }
    }
    globalThis.Hooks.callAll("drawToken", this);
    this.refresh();
    return this;
  }

  /** Where the token is drawn: its own place, or the point it has reached on a move that is still being shown. */
  get #shown() { return this.#anim?.at ?? {x: this.document._source.x, y: this.document._source.y}; }
  #anim = null;

  refresh() {
    const s = this.document._source;
    const P = PIXI();
    if ( P && this.mesh && !this.destroyed ) {
      if ( !this.#dragging ) { const at = this.#shown; this.position.set(at.x, at.y); }
      const w = this.w, h = this.h;
      this.hitArea = new P.Rectangle(0, 0, w, h);
      this.refreshMesh();
      this.alpha = s.hidden ? 0.5 : (s.alpha ?? 1);
      this.visible = this.isVisible;
      this.border.clear();
      if ( this.controlled || this.hover ) this.border.lineStyle(4, this.controlled ? 0xff9829 : 0xe8dcc8, 1).drawRoundedRect(0, 0, w, h, 6);
      this.targetArrows.clear();
      if ( this.targeted.size ) {
        const c = 0xd33f3f;
        this.targetArrows.lineStyle(3, c).drawCircle(w / 2, h / 2, Math.max(w, h) * 0.55);
      }
      this.nameplate.text = this.hover || this.controlled ? this.document.name : "";
      this.nameplate.position.set(w / 2, h + 4);
    }
    globalThis.Hooks.callAll("refreshToken", this, {refreshPosition: true, refreshVisibility: true, refreshMesh: true});
    return this;
  }

  /**
   * Place and size the figure by the token's texture settings, as Foundry reads them: anchorX and anchorY on the
   * token's centre, fit (contain, cover, fill, width, height) in the token's squares, then scaleX and scaleY (a
   * negative scale mirrors), tint and alpha.
   */
  refreshMesh() {
    const P = PIXI(), m = this.mesh;
    if ( !P || !m || m.destroyed ) return;
    const s = this.document._source, t = s.texture ?? {};
    const w = this.w, h = this.h;
    m.position.set(this.position.x + w / 2, this.position.y + h / 2);
    if ( m instanceof P.Sprite ) {
      m.anchor.set(t.anchorX ?? 0.5, t.anchorY ?? 0.5);
      const tw = m.texture.width || 1, th = m.texture.height || 1;
      let fx = w / tw, fy = h / th;
      switch ( t.fit ?? "contain" ) {
        case "cover": fx = fy = Math.max(fx, fy); break;
        case "fill": break;
        case "width": fy = fx; break;
        case "height": fx = fy; break;
        default: fx = fy = Math.min(fx, fy);
      }
      m.scale.set(fx * (t.scaleX ?? 1), fy * (t.scaleY ?? 1));
      m.tint = typeof t.tint === "number" ? t.tint : P.utils.string2hex(t.tint || "#ffffff");
    } else m.scale.set(w / 100, h / 100);
    m.angle = s.lockRotation ? 0 : (s.rotation ?? 0);
    m.zIndex = 1000 + (s.elevation ?? 0) * 10 + (s.sort ?? 0) / 1000;
    m.alpha = s.hidden ? 0.5 : (s.alpha ?? 1);
    m.visible = this.isVisible && this.visible !== false;
  }

  /**
   * Show a move: the token walks from where it is drawn to its new place at Foundry's default speed (six squares a
   * second), so that a figure that walks has something to walk along. token.movementAnimationPromise is set while it
   * runs, as in Foundry. {animate: false} on the update moves it at once.
   */
  animateMovement(to = {x: this.document._source.x, y: this.document._source.y}) {
    const ticker = globalThis.canvas?.app?.ticker;
    const from = {x: this.position.x, y: this.position.y};
    const dist = Math.hypot(to.x - from.x, to.y - from.y);
    this.#anim?.resolve?.();
    if ( !ticker || dist < 1 ) { this.#anim = null; this.movementAnimationPromise = null; this.refresh(); return Promise.resolve(); }
    const speed = (globalThis.canvas?.grid?.size ?? 100) * (globalThis.CONFIG?.Token?.movement?.defaultSpeed ?? 6);
    const ms = Math.max(60, dist / speed * 1000);
    let resolve;
    const promise = new Promise(r => { resolve = r; });
    const anim = this.#anim = {at: {...from}, resolve: () => { ticker.remove(step); resolve(); }};
    const start = performance.now();
    const step = () => {
      if ( this.destroyed || this.#anim !== anim ) { ticker.remove(step); resolve(); return; }
      const u = Math.min(1, (performance.now() - start) / ms);
      anim.at = {x: from.x + (to.x - from.x) * u, y: from.y + (to.y - from.y) * u};
      this.position.set(anim.at.x, anim.at.y);
      this.refreshMesh();
      if ( globalThis.canvas?.tokens?.hud?.object === this ) globalThis.canvas.tokens.hud.setPosition();
      globalThis.Hooks.callAll("refreshToken", this, {refreshPosition: true});
      // A token that gives light or sees moves its light or its sight with it
      const src = this.document._source;
      if ( src.sight?.enabled || src.light?.dim || src.light?.bright || globalThis.canvas?.visibility?.tokenVision ) globalThis.canvas?.perception?.update?.();
      if ( u >= 1 ) {
        ticker.remove(step);
        this.#anim = null;
        this.movementAnimationPromise = null;
        this.refresh();
        resolve();
      }
    };
    ticker.add(step);
    this.movementAnimationPromise = promise;
    return promise;
  }
  /** Stop a move being shown; the token stands at its own place. */
  stopAnimation() { this.#anim?.resolve?.(); this.#anim = null; this.movementAnimationPromise = null; this.refresh(); }
  get isAnimating() { return !!this.#anim; }

  #dropMesh() {
    const m = this.mesh;
    if ( m && !m.destroyed ) { m.parent?.removeChild(m); m.destroy({children: true}); }
    this.mesh = null;
  }
  destroy(options) {
    this.#anim?.resolve?.();
    this.#anim = null;
    this.#dropMesh();
    return super.destroy(options);
  }
  #dragging = false;

  control({releaseOthers = true} = {}) {
    if ( !this.document.isOwner ) return false;
    const layer = globalThis.canvas.tokens;
    if ( releaseOthers ) for ( const t of layer.controlled ) if ( t !== this ) t.release();
    if ( this.controlled ) return true;
    this.controlled = true;
    layer.controlledObjects.set(this.id, this);
    this.refresh();
    globalThis.Hooks.callAll("controlToken", this, true);
    return true;
  }
  release() {
    if ( !this.controlled ) return true;
    this.controlled = false;
    globalThis.canvas?.tokens?.controlledObjects.delete(this.id);
    if ( globalThis.canvas?.tokens?.hud?.object === this ) globalThis.canvas.tokens.hud.close();
    if ( !this.destroyed ) this.refresh();
    globalThis.Hooks.callAll("controlToken", this, false);
    return true;
  }
  setTarget(targeted = true, {user = null, releaseOthers = true, groupSelection = false} = {}) {
    user ??= game.user;
    if ( targeted && releaseOthers ) for ( const t of [...(user.targets ?? [])] ) if ( t !== this ) t.setTarget(false, {user, releaseOthers: false});
    const was = this.targeted.has(user);
    if ( targeted ) { this.targeted.add(user); user.targets?.add(this); }
    else { this.targeted.delete(user); user.targets?.delete(this); }
    this.refresh();
    if ( was !== targeted ) globalThis.Hooks.callAll("targetToken", user, this, targeted);
  }

  #listening = false;
  #listen() {
    let drag = null;
    let lastClick = 0;
    this.on("pointerover", () => { this.hover = true; this.refresh(); globalThis.Hooks.callAll("hoverToken", this, true); });
    this.on("pointerout", () => { this.hover = false; this.refresh(); globalThis.Hooks.callAll("hoverToken", this, false); });
    this.on("pointerdown", ev => {
      if ( ev.button === 2 ) { ev.stopPropagation(); this.control({releaseOthers: !ev.shiftKey}); globalThis.canvas.tokens.hud.toggle(this); return; }
      if ( ev.button !== 0 ) return;
      ev.stopPropagation();
      const now = Date.now();
      if ( now - lastClick < 350 ) { lastClick = 0; this.actor?.sheet?.render(true); return; }
      lastClick = now;
      this.control({releaseOthers: !ev.shiftKey && !this.controlled});
      if ( !this.document.isOwner || this.document._source.locked ) return;
      const local = globalThis.canvas.stage.toLocal(ev.global);
      drag = {dx: local.x - this.document._source.x, dy: local.y - this.document._source.y, moved: false};
      globalThis.canvas._dragging = (e2, up) => {
        const p = globalThis.canvas.stage.toLocal(e2.global);
        const x = p.x - drag.dx, y = p.y - drag.dy;
        // While it is dragged, the distance to where it would land shows (map-extras.mjs)
        if ( !up ) { drag.moved = true; this.#dragging = true; this.position.set(x, y); this.refreshMesh(); globalThis.canvas.onTokenDrag?.(this, {x, y}, e2); return; }
        globalThis.canvas._dragging = null;
        this.#dragging = false;
        globalThis.canvas.onTokenDragEnd?.(this);
        if ( !drag.moved ) return;
        const snapped = ev.shiftKey ? {x, y} : globalThis.canvas.grid.getSnappedPoint({x, y}, {mode: 16});
        this.document.move([{x: Math.round(snapped.x), y: Math.round(snapped.y)}], {method: "dragging"})
          .then(ok => { if ( !ok ) this.refresh(); })
          .catch(err => { console.error("WoDX stand-in | the token could not move", err); this.refresh(); });
        drag = null;
      };
    });
  }
}

export class Tile extends PlaceableObject {
  get w() { return this.document._source.width; }
  get h() { return this.document._source.height; }
  async draw() {
    const P = PIXI();
    if ( P ) {
      this.removeChildren().forEach(c => c.destroy?.());
      const tex = await loadTexture(this.document._source.texture?.src);
      if ( this.destroyed ) return this;
      this.mesh = tex ? new P.Sprite(tex) : new P.Graphics();
      if ( tex ) this.mesh.anchor.set(0.5);
      this.addChild(this.mesh);
      this.eventMode = "none";
    }
    globalThis.Hooks.callAll("drawTile", this);
    this.refresh();
    return this;
  }
  refresh() {
    const s = this.document._source;
    const P = PIXI();
    if ( P && this.mesh && !this.destroyed ) {
      this.position.set(s.x, s.y);
      if ( this.mesh instanceof P.Sprite ) {
        this.mesh.width = s.width * Math.abs(s.texture?.scaleX ?? 1);
        this.mesh.height = s.height * Math.abs(s.texture?.scaleY ?? 1);
        this.mesh.position.set(s.width / 2, s.height / 2);
        this.mesh.angle = s.rotation ?? 0;
      }
      this.alpha = s.hidden ? (game.user?.isGM ? 0.5 : 0) : (s.alpha ?? 1);
      this.zIndex = s.sort ?? 0;
    }
    globalThis.Hooks.callAll("refreshTile", this, {});
    return this;
  }
}

export class Note extends PlaceableObject {
  get w() { return this.document._source.iconSize ?? 40; }
  get h() { return this.w; }
  get center() { return {x: this.document._source.x, y: this.document._source.y}; }
  get entry() { return game.journal?.get(this.document._source.entryId) ?? null; }
  async draw() {
    const P = PIXI();
    if ( P ) {
      this.removeChildren().forEach(c => c.destroy?.());
      const tex = await loadTexture(this.document._source.texture?.src);
      if ( this.destroyed ) return this;
      const s = this.w;
      this.mesh = tex ? new P.Sprite(tex) : new P.Graphics().beginFill(0x2a221c).lineStyle(2, 0xa69a88).drawCircle(0, 0, s / 2).endFill();
      if ( tex ) { this.mesh.anchor.set(0.5); this.mesh.width = s; this.mesh.height = s; }
      this.addChild(this.mesh);
      let last = 0;
      this.on("pointerdown", ev => {
        if ( ev.button !== 0 ) return;
        ev.stopPropagation();
        const now = Date.now();
        if ( now - last < 350 ) this.entry?.sheet?.render(true, {pageId: this.document._source.pageId});
        last = now;
      });
    }
    globalThis.Hooks.callAll("drawNote", this);
    this.refresh();
    return this;
  }
  refresh() { if ( PIXI() && !this.destroyed ) this.position.set(this.document._source.x, this.document._source.y); globalThis.Hooks.callAll("refreshNote", this, {}); return this; }
}

/** Documents drawn later in phase 5 (lights, sounds, regions, drawings, templates) keep a plain object. */
export class PlainPlaceable extends PlaceableObject {}

export const {DoorControl, Wall} = makeWallClasses({PIXI: PIXI(), PlaceableObject});
export const AmbientLight = makeLightClass({PlaceableObject});

/** A region on the map: its shapes in its colour. The Storyteller sees regions while the region tools are out, and
 * always those marked for the Storyteller; everyone sees those marked always visible. */
export class Region extends PlaceableObject {
  get w() { return this.document.bounds.width; }
  get h() { return this.document.bounds.height; }
  get center() { const b = this.document.bounds; return {x: b.x + b.width / 2, y: b.y + b.height / 2}; }
  testPoint(point, elevation) { return this.document.testPoint(point, elevation); }
  async draw() {
    if ( PIXI() ) {
      this.removeChildren().forEach(c => c.destroy?.());
      this.shape = this.addChild(new (PIXI().Graphics)());
      this.label = this.addChild(new (PIXI().Text)("", {fontFamily: "serif", fontSize: 18, fill: 0xf2e8d8, stroke: 0x000000, strokeThickness: 3}));
      this.eventMode = "none";
    }
    globalThis.Hooks.callAll("drawRegion", this);
    this.refresh();
    return this;
  }
  refresh() {
    const P = PIXI();
    if ( P && this.shape && !this.destroyed ) {
      const d = this.document._source;
      const color = P.utils.string2hex(d.color || "#ffffff");
      const g = this.shape.clear();
      for ( const s of d.shapes ?? [] ) {
        g.lineStyle(this.controlled ? 4 : 2, this.controlled ? 0xff9829 : color, 0.9);
        g.beginFill(color, s.hole ? 0 : 0.18);
        if ( s.type === "rectangle" ) {
          const x = (s.x ?? 0) - (s.width ?? 0) * (s.anchorX ?? 0), y = (s.y ?? 0) - (s.height ?? 0) * (s.anchorY ?? 0);
          g.drawRect(x, y, s.width, s.height);
        } else if ( s.type === "ellipse" ) g.drawEllipse(s.x, s.y, s.radiusX, s.radiusY);
        else if ( s.type === "circle" ) g.drawCircle(s.x, s.y, s.radius);
        else if ( s.type === "polygon" ) g.drawPolygon(s.points ?? []);
        g.endFill();
      }
      const b = this.document.bounds;
      this.label.text = d.name ?? "";
      this.label.position.set(b.x + 6, b.y + 4);
      const V = globalThis.CONST?.REGION_VISIBILITY ?? {LAYER: 0, GAMEMASTER: 1, ALWAYS: 2};
      const gm = !!game.user?.isGM;
      this.visible = d.visibility === V.ALWAYS || (gm && (d.visibility === V.GAMEMASTER || !!globalThis.canvas?.regions?.active));
    }
    globalThis.Hooks.callAll("refreshRegion", this, {});
    return this;
  }
}

/* ------------------------------------------------------------------ */
/*  Layers                                                             */
/* ------------------------------------------------------------------ */

class PlaceablesLayer extends ContainerBase {
  constructor(name, documentName, ObjectClass) {
    super();
    this.name = name;
    this.options = {name, objectClass: ObjectClass};
    this.documentName = documentName;
    this.ObjectClass = ObjectClass;
    this.objects = this;
    this.controlledObjects = new Map();
    this.active = false;
    if ( PIXI() ) this.sortableChildren = true;
  }
  get placeables() { return (this.children ?? []).filter(c => c instanceof PlaceableObject && !c.destroyed); }
  get controlled() { return [...this.controlledObjects.values()]; }
  get(id) { return this.placeables.find(p => p.id === id) ?? null; }
  get documentCollection() { return globalThis.canvas?.scene?.getEmbeddedCollection?.(this.documentName) ?? null; }
  async drawAll(scene) {
    this.clearAll();
    for ( const d of scene.getEmbeddedCollection(this.documentName) ) await this.createObject(d);
  }
  async createObject(doc) {
    const obj = new this.ObjectClass(doc);
    this.addChild(obj);
    await obj.draw();
    return obj;
  }
  removeObject(doc) {
    const obj = this.get(doc.id);
    if ( !obj ) return;
    obj.release?.();
    this.removeChild(obj);
    obj.destroy?.({children: true});
    globalThis.Hooks.callAll(`destroy${this.ObjectClass.name}`, obj);
  }
  clearAll() {
    for ( const p of this.placeables ) { this.removeChild(p); p.destroy?.({children: true}); }
    this.controlledObjects.clear();
  }
  releaseAll() { for ( const p of this.controlled ) p.release(); return 0; }
  activate() { this.active = true; return this; }
  deactivate() { this.active = false; return this; }
}

class TokenLayer extends PlaceablesLayer {
  constructor() { super("tokens", "Token", Token); this.hud = new TokenHUD(); }
  get ownedTokens() { return this.placeables.filter(t => t.document.isOwner); }
  /** Target these tokens (by id) for the user: replace, or acquire/release with mode. */
  setTargets(ids = [], {mode = "replace"} = {}) {
    const want = new Set(ids);
    for ( const t of this.placeables ) {
      if ( mode === "replace" ) t.setTarget(want.has(t.id), {releaseOthers: false});
      else if ( want.has(t.id) ) t.setTarget(mode === "acquire", {releaseOthers: false});
    }
  }
  selectObjects({x, y, width, height} = {}, {releaseOthers = true} = {}) {
    if ( releaseOthers ) this.releaseAll();
    for ( const t of this.placeables ) {
      const c = t.center;
      if ( c.x >= x && c.x <= x + width && c.y >= y && c.y <= y + height ) t.control({releaseOthers: false});
    }
  }
  /** Move the controlled tokens one grid space (dx, dy in spaces). */
  async moveMany({dx = 0, dy = 0} = {}) {
    const size = globalThis.canvas.grid.size;
    const moves = this.controlled.filter(t => !t.document._source.locked).map(t => t.document.move([{x: t.document._source.x + dx * size, y: t.document._source.y + dy * size}], {method: "keyboard"}));
    return Promise.all(moves);
  }
}

/** What each wall tool draws. */
const WALL_KINDS = {
  walls: {move: 20, sight: 20, light: 20, sound: 20, door: 0},
  doors: {move: 20, sight: 20, light: 20, sound: 20, door: 1, ds: 0},
  windows: {move: 20, sight: 0, light: 0, sound: 10, door: 0}
};

class WallsLayer extends PlaceablesLayer {
  constructor() { super("walls", "Wall", Wall); }
  activate() { super.activate(); for ( const w of this.placeables ) w.refresh(); return this; }
  deactivate() { super.deactivate(); this.releaseAll(); for ( const w of this.placeables ) w.refresh(); return this; }
  releaseAll() { for ( const w of this.controlled ) { w.controlled = false; w.refresh(); } this.controlledObjects.clear(); return 0; }
  /** The wall nearest a point, within a few screen pixels. */
  wallAt(p) {
    const reach = 10 / (globalThis.canvas.stage.scale?.x || 1);
    let best = null, bd = reach;
    for ( const w of this.placeables ) {
      const [x0, y0, x1, y1] = w.coords;
      const l2 = (x1 - x0) ** 2 + (y1 - y0) ** 2;
      const t = l2 ? Math.max(0, Math.min(1, ((p.x - x0) * (x1 - x0) + (p.y - y0) * (y1 - y0)) / l2)) : 0;
      const d = Math.hypot(p.x - (x0 + t * (x1 - x0)), p.y - (y0 + t * (y1 - y0)));
      if ( d <= bd ) { bd = d; best = w; }
    }
    return best;
  }
  pick(p, {additive = false} = {}) {
    if ( !additive ) this.releaseAll();
    const w = this.wallAt(p);
    if ( !w ) return null;
    w.controlled = true;
    this.controlledObjects.set(w.id, w);
    w.refresh();
    return w;
  }
  /** A new wall of the kind the tool draws, its ends snapped to grid corners and edge middles. */
  async drawWall(from, to, tool = "walls") {
    const g = globalThis.canvas.grid;
    const snap = p => g.getSnappedPoint(p, {mode: 0xFFF0 | 2});
    const a = snap(from), b = snap(to);
    if ( a.x === b.x && a.y === b.y ) return null;
    const data = {c: [a.x, a.y, b.x, b.y], ...(WALL_KINDS[tool] ?? WALL_KINDS.walls)};
    const [made] = await globalThis.canvas.scene.createEmbeddedDocuments("Wall", [data]);
    return made ?? null;
  }
}

class RegionLayer extends PlaceablesLayer {
  constructor() { super("regions", "Region", Region); }
  activate() { super.activate(); for ( const r of this.placeables ) r.refresh(); return this; }
  deactivate() { super.deactivate(); this.releaseAll(); for ( const r of this.placeables ) r.refresh(); return this; }
  releaseAll() { for ( const r of this.controlled ) { r.controlled = false; r.refresh(); } this.controlledObjects.clear(); return 0; }
  /** The smallest region at a point. */
  regionAt(p) {
    const hits = this.placeables.filter(r => r.document.testPoint(p, 0));
    hits.sort((a, b) => (a.w * a.h) - (b.w * b.h));
    return hits[0] ?? null;
  }
  pick(p) {
    this.releaseAll();
    const r = this.regionAt(p);
    if ( !r ) return null;
    r.controlled = true;
    this.controlledObjects.set(r.id, r);
    r.refresh();
    return r;
  }
  /** A new region with one shape between two corners, snapped to the grid. */
  async drawRegion(from, to, tool = "rectangle") {
    const g = globalThis.canvas.grid;
    const a = g.getSnappedPoint(from, {mode: 0xFFF0}), b = g.getSnappedPoint(to, {mode: 0xFFF0});
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
    if ( !w || !h ) return null;
    const shape = tool === "ellipse" ? {type: "ellipse", x: x + w / 2, y: y + h / 2, radiusX: w / 2, radiusY: h / 2, rotation: 0, hole: false}
      : {type: "rectangle", x, y, width: w, height: h, rotation: 0, hole: false};
    const n = (globalThis.canvas.scene.regions?.size ?? 0) + 1;
    const colors = ["#c0392b", "#2e86c1", "#27ae60", "#d4ac0d", "#8e44ad", "#d35400"];
    const [made] = await globalThis.canvas.scene.createEmbeddedDocuments("Region", [{name: `Region ${n}`, color: colors[n % colors.length], shapes: [shape]}]);
    return made ?? null;
  }
}

class LightingLayer extends PlaceablesLayer {
  constructor() { super("lighting", "AmbientLight", AmbientLight); }
  activate() { super.activate(); for ( const l of this.placeables ) l.refresh(); return this; }
  deactivate() { super.deactivate(); this.releaseAll(); for ( const l of this.placeables ) l.refresh(); return this; }
  releaseAll() { for ( const l of this.controlled ) { l.controlled = false; l.refresh(); } this.controlledObjects.clear(); return 0; }
  /** The light whose lamp is under a point. */
  lightAt(p) {
    const reach = 20 / (globalThis.canvas.stage.scale?.x || 1);
    let best = null, bd = reach;
    for ( const l of this.placeables ) { const d = Math.hypot(l.center.x - p.x, l.center.y - p.y); if ( d <= bd ) { bd = d; best = l; } }
    return best;
  }
  pick(p) {
    this.releaseAll();
    const l = this.lightAt(p);
    if ( !l ) return null;
    l.controlled = true;
    this.controlledObjects.set(l.id, l);
    l.refresh();
    return l;
  }
  /** A new light at a point, reaching (dim) to another; its bright part is half that. */
  async drawLight(from, to) {
    const reach = Math.hypot(to.x - from.x, to.y - from.y);
    const dim = Math.round(reach / (globalThis.canvas.dimensions.distancePixels || 1) * 10) / 10;
    if ( !(dim > 0) ) return null;
    const [made] = await globalThis.canvas.scene.createEmbeddedDocuments("AmbientLight", [{x: Math.round(from.x), y: Math.round(from.y),
      config: {dim, bright: Math.round(dim * 5) / 10, color: "#ffd9a0", alpha: 0.5}}]);
    return made ?? null;
  }
}

class TileLayer extends PlaceablesLayer {
  constructor() { super("tiles", "Tile", Tile); this.hud = new PlaceableHUD("tile-hud", "TileHUD"); }
}

/* ------------------------------------------------------------------ */
/*  HUDs                                                               */
/* ------------------------------------------------------------------ */

/** The buttons round a placeable, as Foundry's HUD: an element with .col.left, .col.middle and .col.right. */
class PlaceableHUD {
  constructor(id, hookName) { this.id = id; this.hookName = hookName; this.object = null; this.element = null; this.rendered = false; }
  get document() { return this.object?.document ?? null; }
  get actor() { return this.object?.actor ?? null; }
  bind(object) { this.object = object; return this.render(true); }
  toggle(object) { if ( this.rendered && this.object === object ) return this.close(); return this.bind(object); }
  _buttons() { return {left: "", middle: "", right: ""}; }
  async render() {
    if ( !this.object || typeof document === "undefined" ) return this;
    this.element?.remove();
    const el = document.createElement("div");
    el.id = this.id;
    el.className = "placeable-hud";
    const b = this._buttons();
    el.innerHTML = `<div class="col left">${b.left}</div><div class="col middle">${b.middle}</div><div class="col right">${b.right}</div>`;
    document.body.append(el);
    this.element = el;
    this.rendered = true;
    el.addEventListener("click", ev => this._onClick(ev));
    el.addEventListener("contextmenu", ev => ev.preventDefault());
    this.setPosition();
    globalThis.Hooks.callAll(`render${this.hookName}`, this, el, {id: this.object.id});
    return this;
  }
  setPosition() {
    if ( !this.element || !this.object ) return;
    const c = globalThis.canvas;
    const tl = c.stage.toGlobal({x: this.object.document._source.x, y: this.object.document._source.y});
    const z = c.stage.scale.x;
    const rect = c.app.view.getBoundingClientRect();
    Object.assign(this.element.style, {left: `${rect.left + tl.x}px`, top: `${rect.top + tl.y}px`,
      width: `${this.object.w * z}px`, height: `${this.object.h * z}px`});
  }
  async _onClick(ev) {}
  close() { this.element?.remove(); this.element = null; this.rendered = false; this.object = null; return this; }
  clear() { return this.close(); }
}

class TokenHUD extends PlaceableHUD {
  constructor() { super("token-hud", "TokenHUD"); }
  _buttons() {
    const d = this.object.document._source;
    const icon = (action, cls, title, active = false) => `<div class="control-icon${active ? " active" : ""}" data-action="${action}" data-tooltip="${escapeHTML(title)}" aria-label="${escapeHTML(title)}"><i class="${cls}"></i></div>`;
    const hasActor = !!this.object.actor;
    return {
      left: `${icon("sheet", "fa-solid fa-user", "Open the sheet")}${icon("target", "fa-solid fa-bullseye", "Target", this.object.isTargeted)}${hasActor ? icon("combat", "fa-solid fa-hand-fist", this.object.document.inCombat ? "Take out of combat" : "Put into combat", this.object.document.inCombat) : ""}`,
      middle: `<div class="token-name">${escapeHTML(this.object.name)}</div>`,
      right: `${hasActor ? icon("effects", "fa-solid fa-person-rays", "Conditions", this.paletteOpen) : ""}${game.user?.isGM ? icon("visibility", "fa-solid fa-eye-slash", d.hidden ? "Show the token" : "Hide the token", d.hidden) : ""}${icon("delete", "fa-solid fa-trash", "Take the token off the map")}${hasActor ? this._palette() : ""}`
    };
  }
  /** The status effects the HUD offers (CONFIG.statusEffects, less those marked hud: false), as Foundry's palette. */
  _statusChoices() {
    const statuses = this.object.actor?.statuses ?? new Set();
    const overlays = new Set((this.object.actor?.effects ?? []).filter(e => e.flags?.core?.overlay).flatMap(e => [...(e.statuses ?? [])]));
    return (CONFIG.statusEffects ?? []).filter(s => s?.id && s.hud !== false).map(s => ({id: s.id, title: game.i18n?.localize?.(s.name ?? s.label ?? s.id) ?? s.id,
      src: s.img ?? s.icon ?? "icons/svg/aura.svg", active: statuses.has(s.id), overlay: overlays.has(s.id)}));
  }
  _palette() {
    const items = this._statusChoices().map(s => `<img class="effect-control${s.active ? " active" : ""}${s.overlay ? " overlay" : ""}" data-action="effect" data-status-id="${escapeHTML(s.id)}" src="${escapeHTML(s.src)}" title="${escapeHTML(s.title)}" alt="${escapeHTML(s.title)}" data-tooltip="${escapeHTML(s.title)}">`).join("");
    return `<div class="status-effects${this.paletteOpen ? " active" : ""}" data-palette="effects">${items}</div>`;
  }
  async render(...args) {
    await super.render(...args);
    // Right-click on a condition: put it over the whole token instead (Foundry's overlay)
    this.element?.addEventListener("contextmenu", ev => {
      const img = ev.target.closest("[data-status-id]");
      if ( img ) this._toggleStatus(img.dataset.statusId, {overlay: true});
    });
    return this;
  }
  async _toggleStatus(statusId, {overlay = false} = {}) {
    const actor = this.object?.actor;
    if ( !actor ) return;
    try { await actor.toggleStatusEffect(statusId, {overlay}); }
    catch (err) { console.error(`WoDX stand-in | the condition ${statusId} could not be changed`, err); }
    return this.render();
  }
  async _onClick(ev) {
    const btn = ev.target.closest("[data-action]");
    if ( !btn || !this.object ) return;
    const t = this.object;
    switch ( btn.dataset.action ) {
      case "sheet": t.actor?.sheet?.render(true); break;
      case "target": t.setTarget(!t.isTargeted, {releaseOthers: false}); return this.render();
      case "effects": this.paletteOpen = !this.paletteOpen; return this.render();
      case "combat": await t.document.toggleCombatant(); return this.render();
      case "effect": return this._toggleStatus(btn.dataset.statusId);
      case "visibility": await t.document.update({hidden: !t.document._source.hidden}); return this.render();
      case "delete": this.close(); await t.document.delete(); break;
    }
  }
  close() { this.paletteOpen = false; return super.close(); }
}

/* ------------------------------------------------------------------ */
/*  The canvas                                                         */
/* ------------------------------------------------------------------ */

const LAYERS = [
  ["tokens", "Token"], ["tiles", "Tile"], ["notes", "Note"], ["walls", "Wall"], ["lighting", "AmbientLight"], ["sounds", "AmbientSound"],
  ["regions", "Region"], ["drawings", "Drawing"], ["templates", "MeasuredTemplate"]
];

export class Canvas {
  constructor() {
    this.ready = false;
    this.loading = false;
    this.scene = null;
    this.dimensions = null;
    this.grid = makeGrid({});
    this.app = null;
    this.stage = new ContainerBase();
    this.tokens = new TokenLayer();
    this.tiles = new TileLayer();
    this.notes = new PlaceablesLayer("notes", "Note", Note);
    this.walls = new WallsLayer();
    this.doorControls = new ContainerBase();
    this.lighting = new LightingLayer();
    this.sounds = new PlaceablesLayer("sounds", "AmbientSound", PlainPlaceable);
    this.regions = new RegionLayer();
    this.drawings = new PlaceablesLayer("drawings", "Drawing", PlainPlaceable);
    this.templates = new PlaceablesLayer("templates", "MeasuredTemplate", PlainPlaceable);
    this.sounds.playAtPosition = async () => null;
    this.primary = new ContainerBase();
    this.interface = new ContainerBase();
    this.controls = new ContainerBase();
    this.effects = new ContainerBase();
    this.lightingManager = new Lighting(this);
    const L = this.lightingManager;
    this.environment = L.environment;
    this.visibility = {get tokenVision() { return L.tokenVision; }, testVisibility: (p, o) => L.testVisibility(p, o),
      refresh: () => L.update(), initializeSources: () => L.initializeSources()};
    this.perception = {update: () => L.update(), initialize: () => L.update()};
    this.#attachEffects();
    this.fog = {save: async () => {}, reset: async () => {}, load: async () => {}};
    /** Map tools added later (map.mjs): each gets (event, point on the map) and returns true when it took the press. */
    this.pressHandlers = [];
    /** Keys for those tools: each gets the key event and returns true when it took it. */
    this.keyHandlers = [];
    this.mousePosition = {x: 0, y: 0};
    this._dragging = null;
    this.interface.createScrollingText = (origin, content, options) => this.#scrollingText(origin, content, options);
    view.scene = () => this.scene;
    view.objectOf = doc => (this.scene && doc.parent === this.scene ? this.layerFor(doc.documentName)?.get(doc.id) ?? null : null);
  }

  /** canvas.effects carries the light, darkness and vision sources, as in Foundry. */
  #attachEffects() {
    const L = this.lightingManager;
    Object.assign(this.effects, {lightSources: L.lightSources, darknessSources: L.darknessSources, visionSources: L.visionSources,
      get illumination() { return {}; }});
  }

  /** The layer holding a document type's objects. */
  layerFor(documentName) {
    const name = LAYERS.find(([, d]) => d === documentName)?.[0];
    return name ? this[name] : null;
  }
  get activeLayer() { return this.tokens; }
  get layers() { return LAYERS.map(([n]) => this[n]); }

  /** Make the PixiJS view (once) inside the board element. */
  #makeApp() {
    const P = PIXI();
    if ( this.app || !P || typeof document === "undefined" ) return;
    const board = document.getElementById("board") ?? document.body.appendChild(Object.assign(document.createElement("div"), {id: "board"}));
    this.app = new P.Application({resizeTo: board, antialias: true, backgroundAlpha: 1, backgroundColor: 0x0e0b09, autoDensity: true, resolution: globalThis.devicePixelRatio || 1});
    board.append(this.app.view);
    this.app.view.id = "board-canvas";
    this.stage = new P.Container();
    this.stage.sortableChildren = true;
    this.app.stage.addChild(this.stage);
    this.app.stage.eventMode = "static";
    this.app.stage.hitArea = this.app.screen;
    // PixiJS finds what a press hits from each object's place as last drawn. A token made, moved or panned to since the
    // last frame would be missed (a click straight after dropping a token did nothing): bring every place up to date
    // first. PixiJS listens on its view in the capture phase; this listens on the board round it, which comes before.
    board.addEventListener("pointerdown", () => {
      const root = this.app?.stage;
      if ( !root?.updateTransform ) return;
      const parent = root.enableTempParent();
      root.updateTransform();
      root.disableTempParent(parent);
    }, {capture: true});
    this.#listen(board);
  }

  async draw(scene = null) {
    scene ??= globalThis.game?.scenes?.active ?? null;
    if ( this.loading ) await this._drawing;
    this._drawing = this.#draw(scene);
    return this._drawing;
  }

  async #draw(scene) {
    this.loading = true;
    try {
      if ( this.scene ) await this.tearDown();
      if ( !scene ) return this;
      this.#makeApp();
      const P = PIXI();
      this.scene = scene;
      this.dimensions = sceneDimensions(scene._source);
      this.grid = makeGrid(scene._source.grid ?? {});
      document?.body?.classList.add("has-scene");
      // The board was hidden until now: size the view to it
      this.app?.resize?.();
      if ( P ) {
        this.stage.removeChildren();
        const d = this.dimensions;
        this.background = this.stage.addChild(new P.Container());
        this.background.zIndex = 0;
        const fill = new P.Graphics().beginFill(P.utils.string2hex(scene._source.backgroundColor || "#1b1714")).drawRect(0, 0, d.width, d.height).endFill();
        this.background.addChild(fill);
        this.backgroundFill = fill;
        await this.setBackground(this.backgroundSource?.(scene) ?? mapPicture(scene._source));
        this.primary = this.stage.addChild(new P.Container());
        this.primary.zIndex = 10;
        this.primary.sortableChildren = true;
        this.primary.addChild(this.tiles);
        this.gridLayer = this.stage.addChild(this.#drawGrid());
        this.gridLayer.zIndex = 20;
        for ( const [n, z] of [["drawings", 25], ["templates", 26], ["regions", 27], ["walls", 28], ["lighting", 29], ["sounds", 29], ["notes", 30], ["tokens", 40]] ) {
          this[n].zIndex = z;
          this.stage.addChild(this[n]);
        }
        this.doorControls = this.stage.addChild(new P.Container()); this.doorControls.zIndex = 45;
        this.effects = this.stage.addChild(new P.Container()); this.effects.zIndex = 50;
        this.#attachEffects();
        this.controls = this.stage.addChild(new P.Container()); this.controls.zIndex = 60;
        this.interface = this.stage.addChild(new P.Container()); this.interface.zIndex = 70;
        this.interface.createScrollingText = (origin, content, options) => this.#scrollingText(origin, content, options);
      }
      globalThis.Hooks.callAll("canvasInit", this);
      for ( const [n] of LAYERS ) await this[n].drawAll(scene);
      this.lightingManager.draw();
      const init = scene._source.initial ?? {};
      const fitScale = this.app ? Math.min(this.app.screen.width / this.dimensions.sceneWidth, this.app.screen.height / this.dimensions.sceneHeight) : 1;
      this.pan({x: init.x ?? this.dimensions.sceneX + this.dimensions.sceneWidth / 2, y: init.y ?? this.dimensions.sceneY + this.dimensions.sceneHeight / 2,
        scale: init.scale ?? Math.max(0.25, Math.min(1, fitScale))});
      this.ready = true;
      globalThis.Hooks.callAll("canvasReady", this);
      globalThis.ui?.nav?.render?.();
    } catch (err) {
      console.error("WoDX stand-in | the map could not be drawn", err);
    } finally { this.loading = false; }
    return this;
  }

  /** Show a picture as the map (a scene level's, map.mjs): in place of the one shown, over the scene's colour. */
  async setBackground(src) {
    const P = PIXI();
    if ( !P || !this.background || !this.dimensions ) return null;
    // Only the last picture asked for, on the scene it was asked for, is shown (a slow load does not win)
    const ask = this._backgroundAsk = (this._backgroundAsk ?? 0) + 1;
    const scene = this.scene, background = this.background;
    const tex = await loadTexture(src);
    if ( ask !== this._backgroundAsk || scene !== this.scene || background !== this.background ) return null;
    const d = this.dimensions;
    if ( this.backgroundSprite && !this.backgroundSprite.destroyed ) { this.background.removeChild(this.backgroundSprite); this.backgroundSprite.destroy(); }
    this.backgroundSprite = null;
    if ( !tex || !this.background || this.background.destroyed ) return null;
    const s = new P.Sprite(tex);
    s.position.set(d.sceneX, d.sceneY);
    s.width = d.sceneWidth; s.height = d.sceneHeight;
    this.background.addChild(s);
    this.backgroundSprite = s;
    return s;
  }

  async tearDown() {
    if ( !this.scene ) return this;
    globalThis.Hooks.callAll("canvasTearDown", this);
    this.tokens.hud.close();
    this.tiles.hud.close();
    for ( const u of globalThis.game?.users ?? [] ) u.targets?.clear();
    for ( const [n] of LAYERS ) this[n].clearAll();
    this.lightingManager.tearDown();
    if ( PIXI() ) {
      // The layers are kept from scene to scene; the rest of the stage is made again by the next draw
      const keep = new Set(LAYERS.map(([n]) => this[n]));
      for ( const l of keep ) l.parent?.removeChild(l);
      for ( const c of this.stage.removeChildren() ) c.destroy?.({children: true});
    }
    this.scene = null;
    this.ready = false;
    document?.body?.classList.remove("has-scene");
    globalThis.ui?.nav?.render?.();
    return this;
  }

  #drawGrid() {
    const P = PIXI();
    const g = new P.Graphics();
    if ( this.grid.isGridless ) return g;
    const d = this.dimensions;
    const src = this.scene._source.grid ?? {};
    g.lineStyle(src.thickness ?? 1, P.utils.string2hex(src.color || "#000000"), src.alpha ?? 0.2);
    const s = this.grid.size;
    for ( let x = d.sceneX; x <= d.sceneX + d.sceneWidth + 0.5; x += s ) g.moveTo(x, d.sceneY).lineTo(x, d.sceneY + d.sceneHeight);
    for ( let y = d.sceneY; y <= d.sceneY + d.sceneHeight + 0.5; y += s ) g.moveTo(d.sceneX, y).lineTo(d.sceneX + d.sceneWidth, y);
    return g;
  }

  /** Look at a point at a zoom (scale); fires canvasPan. */
  pan({x = null, y = null, scale = null} = {}) {
    if ( !this.app ) return;
    const p = this.stage.pivot;
    const nx = x ?? p.x, ny = y ?? p.y;
    const ns = Math.max(0.1, Math.min(3, scale ?? this.stage.scale.x));
    this.stage.pivot.set(nx, ny);
    this.stage.scale.set(ns, ns);
    this.stage.position.set(this.app.screen.width / 2, this.app.screen.height / 2);
    this.tokens.hud.setPosition();
    globalThis.Hooks.callAll("canvasPan", this, {x: nx, y: ny, scale: ns});
  }
  /** Pan smoothly to a point; resolves when there. */
  async animatePan({x = null, y = null, scale = null, duration = 250} = {}) {
    if ( !this.app ) return;
    const from = {x: this.stage.pivot.x, y: this.stage.pivot.y, s: this.stage.scale.x};
    const to = {x: x ?? from.x, y: y ?? from.y, s: scale ?? from.s};
    const start = performance.now();
    return new Promise(resolve => {
      const step = () => {
        const t = Math.min(1, (performance.now() - start) / Math.max(1, duration));
        const e = t * (2 - t);
        this.pan({x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, scale: from.s + (to.s - from.s) * e});
        if ( t < 1 ) requestAnimationFrame(step); else resolve(true);
      };
      step();
    });
  }
  /** A ring that spreads from a point, to draw the eye there. */
  async ping(origin, {color = "#ff9829", duration = 900, size = null} = {}) {
    const P = PIXI();
    if ( !P || !this.ready ) return false;
    const g = this.controls.addChild(new P.Graphics());
    const c = P.utils.string2hex(color);
    const r0 = size ?? this.grid.size;
    const start = performance.now();
    await new Promise(resolve => {
      const step = () => {
        const t = Math.min(1, (performance.now() - start) / duration);
        if ( g.destroyed ) return resolve();
        g.clear().lineStyle(4, c, 1 - t).drawCircle(origin.x, origin.y, r0 * (0.3 + t));
        if ( t < 1 ) requestAnimationFrame(step); else resolve();
      };
      step();
    });
    g.destroy();
    return true;
  }
  async #scrollingText(origin, content, {anchor = 0, direction = 2, distance = null, duration = 2000, fontSize = 28, fill = "#ffffff",
    stroke = "#000000", strokeThickness = 4, jitter = 0} = {}) {
    const P = PIXI();
    if ( !P || !this.ready || !content ) return null;
    const t = this.interface.addChild(new P.Text(String(content), {fontFamily: "serif", fontSize, fill, stroke, strokeThickness, align: "center"}));
    t.anchor.set(0.5);
    t.position.set(origin.x + (Math.random() - 0.5) * jitter * this.grid.size, origin.y);
    const dist = distance ?? this.grid.size;
    const dy = direction === 1 ? dist : -dist;
    const start = performance.now();
    await new Promise(resolve => {
      const step = () => {
        const k = Math.min(1, (performance.now() - start) / duration);
        if ( t.destroyed ) return resolve();
        t.y = origin.y + dy * k;
        t.alpha = 1 - k * k;
        if ( k < 1 ) requestAnimationFrame(step); else resolve();
      };
      step();
    });
    t.destroy();
    return t;
  }

  /** Mouse, wheel, keys and drops on the board. */
  #listen(board) {
    const stage = this.app.stage;
    let panning = null;
    stage.on("pointermove", ev => {
      if ( !this.ready ) return;
      const p = this.stage.toLocal(ev.global);
      this.mousePosition = {x: p.x, y: p.y};
      if ( this._dragging ) return this._dragging(ev, false);
      if ( panning ) {
        const z = this.stage.scale.x;
        this.pan({x: panning.px - (ev.global.x - panning.sx) / z, y: panning.py - (ev.global.y - panning.sy) / z});
      }
    });
    const up = ev => {
      if ( this._dragging ) this._dragging(ev, true);
      panning = null;
    };
    stage.on("pointerup", up);
    stage.on("pointerupoutside", up);
    stage.on("pointerdown", ev => {
      if ( !this.ready ) return;
      // With the wall tools out, the Storyteller picks walls or draws them
      if ( ev.button === 0 && this.walls.active && game.user?.isGM ) {
        const tool = globalThis.ui?.controls?.activeTool;
        const p = this.stage.toLocal(ev.global);
        if ( tool === "select" ) { this.walls.pick(p, {additive: ev.shiftKey}); return; }
        if ( WALL_KINDS[tool] ) return this.#startWall(p, tool);
      }
      // With the region tools out, the Storyteller picks regions (a double click opens one) or draws them
      if ( ev.button === 0 && this.regions.active && game.user?.isGM ) {
        const tool = globalThis.ui?.controls?.activeTool;
        const p = this.stage.toLocal(ev.global);
        if ( tool === "select" ) {
          const now = Date.now();
          const r = this.regions.pick(p);
          if ( r && this._lastRegionClick?.id === r.id && now - this._lastRegionClick.at < 350 ) r.document.sheet?.render(true);
          this._lastRegionClick = {id: r?.id, at: now};
          return;
        }
        if ( tool === "rectangle" || tool === "ellipse" ) return this.#startRegion(p, tool);
      }
      // With the lighting tools out, the Storyteller picks lights (drag to move, a double click opens one) or places them
      if ( ev.button === 0 && this.lighting.active && game.user?.isGM ) {
        const tool = globalThis.ui?.controls?.activeTool;
        const p = this.stage.toLocal(ev.global);
        if ( tool === "select" ) {
          const now = Date.now();
          const l = this.lighting.pick(p);
          if ( l && this._lastLightClick?.id === l.id && now - this._lastLightClick.at < 350 ) { this._lastLightClick = null; return l.document.sheet?.render(true); }
          this._lastLightClick = {id: l?.id, at: now};
          if ( l ) return this.#moveLight(l, p);
          return;
        }
        if ( tool === "light" ) return this.#startLight(p);
      }
      // The other map tools (tiles, drawings, notes, sounds, templates, the ruler, the tile HUD): map.mjs
      if ( ev.button === 0 || ev.button === 2 ) {
        const p = this.stage.toLocal(ev.global);
        for ( const h of this.pressHandlers ) if ( h(ev, p) ) return;
      }
      // A press on empty ground: release the tokens and drag the map
      if ( ev.button === 0 && !ev.shiftKey ) { this.tokens.releaseAll(); this.tokens.hud.close(); }
      panning = {sx: ev.global.x, sy: ev.global.y, px: this.stage.pivot.x, py: this.stage.pivot.y};
    });
    this.app.view.addEventListener("contextmenu", ev => ev.preventDefault());
    this.app.view.addEventListener("wheel", ev => {
      if ( !this.ready ) return;
      ev.preventDefault();
      const z = this.stage.scale.x * (ev.deltaY < 0 ? 1.1 : 1 / 1.1);
      this.pan({scale: z});
    }, {passive: false});
    board.addEventListener("dragover", ev => { if ( this.ready ) ev.preventDefault(); });
    board.addEventListener("drop", ev => this.#onDrop(ev));
    document.addEventListener("keydown", ev => {
      if ( !this.ready || ev.target?.closest?.("input, textarea, select, [contenteditable], .wodx-window") ) return;
      const dirs = {ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0], w: [0, -1], s: [0, 1], a: [-1, 0], d: [1, 0]};
      const dir = dirs[ev.key];
      for ( const h of this.keyHandlers ) if ( h(ev) ) { ev.preventDefault(); return; }
      if ( dir && this.tokens.controlled.length ) { ev.preventDefault(); this.tokens.moveMany({dx: dir[0], dy: dir[1]}); }
      else if ( ev.key === "Escape" ) { this.tokens.releaseAll(); this.tokens.hud.close(); this.walls.releaseAll(); }
      else if ( (ev.key === "Delete" || ev.key === "Backspace") && this.regions.active && this.regions.controlled.length && game.user?.isGM ) {
        ev.preventDefault();
        const ids = this.regions.controlled.map(r => r.id);
        this.regions.releaseAll();
        this.scene.deleteEmbeddedDocuments("Region", ids);
      }
      else if ( (ev.key === "Delete" || ev.key === "Backspace") && this.lighting.active && this.lighting.controlled.length && game.user?.isGM ) {
        ev.preventDefault();
        const ids = this.lighting.controlled.map(l => l.id);
        this.lighting.releaseAll();
        this.scene.deleteEmbeddedDocuments("AmbientLight", ids);
      }
      else if ( (ev.key === "Delete" || ev.key === "Backspace") && this.walls.active && this.walls.controlled.length && game.user?.isGM ) {
        ev.preventDefault();
        const ids = this.walls.controlled.map(w => w.id);
        this.walls.releaseAll();
        this.scene.deleteEmbeddedDocuments("Wall", ids);
      }
    });
  }

  /** Draw a region from a corner: a box follows the pointer, and the region is made where the button is let go. */
  #startRegion(from, tool) {
    const P = PIXI();
    const preview = this.controls.addChild(new P.Graphics());
    this._dragging = (ev, up) => {
      const p = this.stage.toLocal(ev.global);
      if ( !up ) {
        preview.clear().lineStyle(2, 0xff9829, 0.9).beginFill(0xff9829, 0.1);
        if ( tool === "ellipse" ) preview.drawEllipse((from.x + p.x) / 2, (from.y + p.y) / 2, Math.abs(p.x - from.x) / 2, Math.abs(p.y - from.y) / 2);
        else preview.drawRect(Math.min(from.x, p.x), Math.min(from.y, p.y), Math.abs(p.x - from.x), Math.abs(p.y - from.y));
        preview.endFill();
        return;
      }
      this._dragging = null;
      preview.destroy();
      this.regions.drawRegion(from, p, tool).catch(err => console.error("WoDX stand-in | the region could not be made", err));
    };
  }

  /** Place a light: a circle follows the pointer to its reach, and the light is made where the button is let go. */
  #startLight(from) {
    const P = PIXI();
    const preview = this.controls.addChild(new P.Graphics());
    this._dragging = (ev, up) => {
      const p = this.stage.toLocal(ev.global);
      if ( !up ) { preview.clear().lineStyle(2, 0xffd9a0, 0.9).beginFill(0xffd9a0, 0.12).drawCircle(from.x, from.y, Math.hypot(p.x - from.x, p.y - from.y)).endFill(); return; }
      this._dragging = null;
      preview.destroy();
      this.lighting.drawLight(from, p).catch(err => console.error("WoDX stand-in | the light could not be made", err));
    };
  }
  /** Drag a light to a new place. */
  #moveLight(light, from) {
    const start = {x: light.document._source.x, y: light.document._source.y};
    let moved = false;
    this._dragging = (ev, up) => {
      const p = this.stage.toLocal(ev.global);
      const at = {x: Math.round(start.x + p.x - from.x), y: Math.round(start.y + p.y - from.y)};
      if ( !up ) { if ( Math.hypot(p.x - from.x, p.y - from.y) > 3 ) { moved = true; light.position.set(at.x, at.y); } return; }
      this._dragging = null;
      if ( moved ) light.document.update(at).catch(err => { console.error("WoDX stand-in | the light could not move", err); light.refresh(); });
    };
  }

  /** Draw a wall from a point: a line follows the pointer, and the wall is made where the button is let go. */
  #startWall(from, tool) {
    const P = PIXI();
    const preview = this.controls.addChild(new P.Graphics());
    this._dragging = (ev, up) => {
      const p = this.stage.toLocal(ev.global);
      if ( !up ) { preview.clear().lineStyle(3, 0xff9829, 0.9).moveTo(from.x, from.y).lineTo(p.x, p.y); return; }
      this._dragging = null;
      preview.destroy();
      this.walls.drawWall(from, p, tool).catch(err => console.error("WoDX stand-in | the wall could not be made", err));
    };
  }

  /** An actor dropped on the map becomes a token there (the dropCanvasData hook may take the drop instead). */
  async #onDrop(ev) {
    if ( !this.ready ) return;
    ev.preventDefault();
    let data = {};
    try { data = JSON.parse(ev.dataTransfer.getData("text/plain") || "{}"); } catch { return; }
    const rect = this.app.view.getBoundingClientRect();
    const p = this.stage.toLocal({x: ev.clientX - rect.left, y: ev.clientY - rect.top});
    data.x = p.x; data.y = p.y;
    if ( globalThis.Hooks.call("dropCanvasData", this, data, ev) === false ) return;
    if ( data.type !== "Actor" ) return;
    const actor = data.uuid ? await globalThis.fromUuid(data.uuid) : globalThis.game.actors.get(data.id);
    if ( !actor ) return;
    return this.placeActor(actor, {x: p.x, y: p.y, hidden: ev.altKey});
  }

  /** Put a token for an actor on the scene on screen, its top-left corner snapped to the grid cell at {x, y}. */
  async placeActor(actor, {x, y, hidden = false} = {}) {
    if ( !this.scene ) return null;
    const td = await actor.getTokenDocument({hidden});
    const w = (td._source.width ?? 1) * this.grid.size, h = (td._source.height ?? 1) * this.grid.size;
    const snapped = this.grid.getSnappedPoint({x: x - w / 2, y: y - h / 2}, {mode: 16});
    const [made] = await this.scene.createEmbeddedDocuments("Token", [{...td.toObject(), x: Math.round(snapped.x), y: Math.round(snapped.y)}]);
    return made ?? null;
  }
}

/** Keep the map in step with its documents (as Foundry's documents draw, redraw and remove their objects). */
export function wireCanvas(canvas, hooks) {
  const on = (doc, fn) => { if ( canvas.ready && doc.parent === canvas.scene ) return fn(); };
  for ( const [, name] of LAYERS ) {
    hooks.on(`create${name}`, doc => on(doc, () => canvas.layerFor(name).createObject(doc)));
    hooks.on(`update${name}`, (doc, changes, options = {}) => on(doc, () => {
      const obj = canvas.layerFor(name).get(doc.id);
      if ( !obj ) return;
      // A token that moves walks there, unless the update says not to animate
      const moved = name === "Token" && ("x" in changes || "y" in changes);
      const teleport = options.method === "teleport" || options.movement?.[doc.id]?.method === "teleport";
      if ( moved && options.animate !== false && !teleport ) obj.animateMovement();
      else if ( moved ) obj.stopAnimation();
      if ( changes.texture?.src !== undefined || changes.width !== undefined || changes.height !== undefined ) obj.draw();
      else obj.refresh();
      if ( canvas.tokens.hud.object === obj ) canvas.tokens.hud.setPosition();
    }));
    hooks.on(`delete${name}`, doc => on(doc, () => canvas.layerFor(name).removeObject(doc)));
  }
  // A changed scene on screen is drawn again when its picture, size or grid changes
  hooks.on("updateScene", (scene, changes) => {
    if ( scene !== canvas.scene ) return;
    if ( ["background", "width", "height", "padding", "grid", "backgroundColor"].some(k => k in changes) ) canvas.draw(scene);
  });
  hooks.on("deleteScene", scene => { if ( scene === canvas.scene ) canvas.tearDown(); });
  // Lighting and vision are drawn again when a light, a wall, a token's place, light or sight, or the scene's darkness
  // changes, and when a token is controlled
  const perceive = doc => { if ( canvas.ready && (!doc || doc.parent === canvas.scene || doc === canvas.scene) ) canvas.perception.update(); };
  for ( const name of ["AmbientLight", "Wall", "Token"] ) for ( const ev of ["create", "update", "delete"] ) hooks.on(`${ev}${name}`, doc => {
    if ( name !== "Token" && doc.parent === canvas.scene ) canvas.lightingManager.invalidate();
    perceive(doc);
  });
  hooks.on("updateScene", (scene, changes) => {
    if ( ["environment", "darkness", "tokenVision", "globalLight", "fog"].some(k => k in changes) ) perceive(scene);
  });
  hooks.on("controlToken", () => perceive(null));
  // A token shows its actor's name and picture
  hooks.on("updateActor", actor => {
    if ( !canvas.ready ) return;
    for ( const t of canvas.tokens.placeables ) if ( t.document._source.actorId === actor.id || t.actor === actor ) t.refresh();
  });
}
