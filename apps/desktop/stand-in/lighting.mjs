/**
 * Lighting and vision for the WoDX stand-in, as Foundry documents them.
 *
 * The area a source reaches is a polygon cast from its point against the walls that stop its type (light or sight), cut
 * to its radius: WallCollisionBackend.create(origin, {type, radius}) gives it, and source.shape.contains(x, y) tests
 * it. Lights (AmbientLight documents and tokens with light.dim or light.bright) are PointLightSource objects in
 * canvas.effects.lightSources; a light with negative set is a PointDarknessSource that darkens. A token with sight on
 * is a PointVisionSource: it sees what its line of sight reaches that is within its vision range (in the scene's
 * distance units, and never less than its own space), lit by a light, or lit by the scene's global light.
 *
 * canvas.environment holds the scene's darkness level (environment.darknessLevel, 0 to 1) and its global light, which
 * is on while environment.globalLight.enabled is set and the darkness is no more than globalLight.darkness.max.
 * canvas.visibility.tokenVision follows the scene's tokenVision; testVisibility(point, {tolerance}) answers whether the
 * user sees a point: the Storyteller sees everything unless a token of theirs with sight is controlled; a player sees
 * through the tokens they own (the controlled ones, if any). A token the user does not own is drawn only where it is
 * seen. canvas.perception.update() redraws all of it on the next frame.
 *
 * On the map the darkness is a dark layer over the scene with each light's bright radius cleared and its dim radius
 * half cleared; a coloured light tints what it reaches. With token vision a player sees black where nothing of theirs
 * has looked, and dimmed ground where they looked before (kept until the app closes: saving it is not built). Light
 * animations are not built. Written for WoDX from Foundry's documented API; no Foundry source was used.
 */
import {darknessAdjustments} from "./region-behaviors.mjs";
import {collisions} from "./walls.mjs";

const PIXI = () => globalThis.PIXI ?? null;
const TAU = Math.PI * 2;

/** Map pixels for a distance in the scene's units. */
export const toPixels = d => (Number(d) || 0) * (globalThis.canvas?.dimensions?.distancePixels ?? 1);

/** The area a source reaches: a polygon of points round the origin, stopped by walls and cut to a radius. */
export class SourcePolygon {
  constructor(origin, points, {type = "light", radius = Infinity} = {}) {
    this.origin = {x: origin.x, y: origin.y};
    this.points = points;
    this.config = {type, radius};
    this.radius = radius;
  }
  get bounds() {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for ( let k = 0; k < this.points.length; k += 2 ) {
      x0 = Math.min(x0, this.points[k]); x1 = Math.max(x1, this.points[k]);
      y0 = Math.min(y0, this.points[k + 1]); y1 = Math.max(y1, this.points[k + 1]);
    }
    return {x: x0, y: y0, width: x1 - x0, height: y1 - y0};
  }
  /** Even-odd test, plus the radius. */
  contains(x, y) {
    if ( Number.isFinite(this.radius) && Math.hypot(x - this.origin.x, y - this.origin.y) > this.radius + 0.5 ) return false;
    const p = this.points;
    let inside = false;
    for ( let i = 0, j = p.length - 2; i < p.length; j = i, i += 2 ) {
      const xi = p[i], yi = p[i + 1], xj = p[j], yj = p[j + 1];
      if ( ((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-12) + xi) ) inside = !inside;
    }
    return inside;
  }
}

/**
 * Cast the polygon: a ray to each end of each wall that stops the type (and just either side of it), and round the
 * circle when there is a radius; each ray stops at the nearest wall. The scene's edge bounds it.
 */
export function castPolygon(origin, {type = "light", radius = Infinity, walls = null, useWalls = true} = {}) {
  const list = useWalls ? (walls ?? globalThis.canvas?.scene?.walls?.contents ?? []) : [];
  const d = globalThis.canvas?.dimensions;
  const R = Number.isFinite(radius) && radius > 0 ? radius : Math.max(d?.width ?? 10000, d?.height ?? 10000) * 1.5;
  const edges = d ? [[0, 0, d.width, 0], [d.width, 0, d.width, d.height], [d.width, d.height, 0, d.height], [0, d.height, 0, 0]].map(c => ({c, light: 20, sight: 20, move: 20, sound: 20})) : [];
  const all = [...list, ...edges];
  const angles = [];
  for ( const w of all ) {
    const c = (w._source ?? w).c;
    for ( const [x, y] of [[c[0], c[1]], [c[2], c[3]]] ) {
      if ( Math.hypot(x - origin.x, y - origin.y) > R + 1 ) continue;
      const a = Math.atan2(y - origin.y, x - origin.x);
      angles.push(a - 1e-4, a, a + 1e-4);
    }
  }
  const n = Number.isFinite(radius) ? Math.max(32, Math.min(96, Math.ceil(R / 8))) : 16;
  for ( let k = 0; k < n; k++ ) angles.push(-Math.PI + k * TAU / n);
  angles.sort((a, b) => a - b);
  const points = [];
  let last = null;
  for ( const a of angles ) {
    if ( last !== null && a - last < 1e-7 ) continue;
    last = a;
    const end = {x: origin.x + Math.cos(a) * R, y: origin.y + Math.sin(a) * R};
    const hit = collisions(origin, end, {type, walls: all})[0];
    const p = hit ? {x: hit.x, y: hit.y} : end;
    points.push(p.x, p.y);
  }
  return new SourcePolygon(origin, points, {type, radius: Number.isFinite(radius) && radius > 0 ? radius : Infinity});
}

/* ------------------------------------------------------------------ */
/*  Sources                                                            */
/* ------------------------------------------------------------------ */

class PointSource {
  constructor({object = null, sourceId = null} = {}) {
    this.object = object;
    this.sourceId = sourceId ?? object?.sourceId ?? null;
    this.data = {};
    this.shape = null;
    this.active = false;
    this.isPreview = false;
  }
  get x() { return this.data.x; }
  get y() { return this.data.y; }
  get radius() { return Math.max(this.data.dim ?? 0, this.data.bright ?? 0, this.data.radius ?? 0); }
  initialize(data = {}) {
    this.data = {...this.data, ...data};
    this.shape = this._cast();
    this.active = !this.data.disabled && this.radius > 0;
    return this;
  }
  _cast() { return castPolygon({x: this.data.x, y: this.data.y}, {type: this.constructor.type, radius: this.radius, walls: this.data.wallList ?? null, useWalls: this.data.walls !== false}); }
  /** Is a point within the bright part (true), the dim part ("dim") or out of it (false)? */
  lightAt(x, y) {
    if ( !this.active || !this.shape?.contains(x, y) ) return false;
    return Math.hypot(x - this.data.x, y - this.data.y) <= (this.data.bright ?? 0) ? true : "dim";
  }
}
export class PointLightSource extends PointSource { static type = "light"; }
export class PointDarknessSource extends PointSource { static type = "darkness"; _cast() { return castPolygon({x: this.data.x, y: this.data.y}, {type: "light", radius: this.radius, walls: this.data.wallList ?? null, useWalls: this.data.walls !== false}); } }
export class PointVisionSource extends PointSource {
  static type = "sight";
  /** Line of sight reaches the whole scene; the vision range is how far the token sees without light. */
  _cast() {
    this.los = castPolygon({x: this.data.x, y: this.data.y}, {type: "sight", walls: this.data.wallList ?? null});
    return this.los;
  }
  get radius() { return this.data.radius ?? 0; }
  initialize(data = {}) { super.initialize(data); this.active = !this.data.disabled; return this; }
}
export class GlobalLightSource { constructor() { this.active = false; this.data = {}; this.isPreview = false; } }

/** A Collection-like map whose iteration gives its sources, as Foundry's collections do. */
class Sources extends Map {
  *[Symbol.iterator]() { yield* this.values(); }
  get contents() { return [...this.values()]; }
  filter(fn) { return this.contents.filter(fn); }
  some(fn) { return this.contents.some(fn); }
}

/* ------------------------------------------------------------------ */
/*  The environment, the visibility test and the perception refresh    */
/* ------------------------------------------------------------------ */

const n = v => Math.max(0, Math.min(1, Number(v) || 0));

/** The darkness and global light of a scene's stored fields (Foundry 12+ environment, or the older darkness). */
export function environmentOf(src = {}) {
  const env = src.environment ?? {};
  const darknessLevel = n(env.darknessLevel ?? src.darkness ?? 0);
  const gl = env.globalLight ?? {};
  const enabled = gl.enabled ?? src.globalLight ?? false;
  const max = gl.darkness?.max ?? src.globalLightThreshold ?? 1;
  return {darknessLevel, globalLight: !!enabled && darknessLevel <= (max ?? 1)};
}

export class Lighting {
  constructor(canvas) {
    this.canvas = canvas;
    this.environment = {darknessLevel: 0, globalLightSource: new GlobalLightSource(), get darknessLevelBase() { return this.darknessLevel; }};
    this.lightSources = new Sources();
    this.darknessSources = new Sources();
    this.visionSources = new Sources();
    this.#dirty = false;
  }
  #dirty;
  /** Ambient light areas by light id, kept until a light or wall changes. */
  #cast = new Map();
  /** Forget the kept light areas (a light or wall changed). */
  invalidate() { this.#cast.clear(); }
  #layers = null;

  get tokenVision() { return !!this.canvas.scene?._source?.tokenVision; }

  /** The vision sources the user sees through now. */
  activeVision() {
    const user = globalThis.game?.user;
    const all = [...this.visionSources.values()].filter(s => s.active);
    if ( user?.isGM ) return all.filter(s => s.object?.controlled);
    const controlled = all.filter(s => s.object?.controlled);
    return controlled.length ? controlled : all;
  }

  /** Is a point lit for seeing: by the global light, by a light, or dim in no light at all (false)? */
  isLit(x, y) {
    if ( this.environment.globalLightSource.active ) return !this.#inDarkness(x, y);
    for ( const s of this.lightSources ) if ( s.lightAt(x, y) ) return !this.#inDarkness(x, y);
    return false;
  }
  #inDarkness(x, y) { for ( const s of this.darknessSources ) if ( s.active && s.shape?.contains(x, y) ) return true; return false; }

  /** Does a vision source see a point? */
  sees(src, x, y) {
    if ( !src.active || !src.los?.contains(x, y) ) return false;
    if ( Math.hypot(x - src.data.x, y - src.data.y) <= src.radius ) return true;
    return this.isLit(x, y);
  }

  testVisibility(point, {tolerance = 2, object = null} = {}) {
    if ( !this.tokenVision ) return true;
    const vis = this.activeVision();
    if ( !vis.length ) return !!globalThis.game?.user?.isGM;
    const t = Math.max(0, tolerance);
    const pts = [[0, 0], [-t, -t], [t, -t], [t, t], [-t, t]].map(([dx, dy]) => ({x: point.x + dx, y: point.y + dy}));
    return pts.some(p => vis.some(s => this.sees(s, p.x, p.y)));
  }

  /** Read the scene's environment and every source again. */
  initializeSources() {
    const c = this.canvas, scene = c.scene;
    if ( !scene ) return;
    const env = environmentOf(scene._source);
    this.environment.darknessLevel = env.darknessLevel;
    this.environment.globalLightSource.active = env.globalLight;
    this.lightSources.clear(); this.darknessSources.clear(); this.visionSources.clear();
    const wallList = scene.walls?.contents ?? [];
    for ( const doc of scene.lights?.contents ?? [] ) {
      const s = doc._source, cfg = s.config ?? {};
      // A light of another level of the scene does not light the one on screen (map.mjs sets levelFilter)
      if ( s.hidden || (this.levelFilter && !this.levelFilter(doc)) ) continue;
      const Cls = cfg.negative ? PointDarknessSource : PointLightSource;
      const data = {x: s.x, y: s.y, dim: toPixels(cfg.dim), bright: toPixels(cfg.bright), color: cfg.color ?? null, alpha: cfg.alpha ?? 0.5, walls: s.walls !== false, wallList,
        animation: cfg.animation?.type ? {...cfg.animation} : null};
      const key = JSON.stringify([doc.id, s.x, s.y, data.dim, data.bright, data.walls, !!cfg.negative]);
      let src = this.#cast.get(key);
      if ( src ) src.data = {...src.data, ...data, wallList: null};
      else { src = new Cls({object: c.lighting?.get(doc.id) ?? null, sourceId: `AmbientLight.${doc.id}`}).initialize(data); src.data.wallList = null; this.#cast.set(key, src); }
      src.object = c.lighting?.get(doc.id) ?? null;
      (cfg.negative ? this.darknessSources : this.lightSources).set(src.sourceId, src);
    }
    for ( const t of c.tokens?.placeables ?? [] ) {
      const s = t.document._source;
      const at = {x: t.position.x + t.w / 2, y: t.position.y + t.h / 2};
      const l = s.light ?? {};
      if ( (l.dim || l.bright) && !s.hidden ) {
        const Cls = l.negative ? PointDarknessSource : PointLightSource;
        const src = new Cls({object: t, sourceId: `Token.${t.id}`}).initialize({...at, dim: toPixels(l.dim), bright: toPixels(l.bright), color: l.color ?? null, alpha: l.alpha ?? 0.5, wallList,
          animation: l.animation?.type ? {...l.animation} : null});
        (l.negative ? this.darknessSources : this.lightSources).set(src.sourceId, src);
      }
      if ( s.sight?.enabled ) {
        const mode = s.sight.visionMode ?? "basic";
        // Darkvision sees its range in the dark; basic vision sees its range too (Foundry's dim vision). A token
        // always sees its own space, as in Foundry
        const src = new PointVisionSource({object: t, sourceId: `Token.${t.id}`}).initialize({...at, radius: Math.max(toPixels(s.sight.range), Math.max(t.w, t.h) / 2), visionMode: mode, wallList});
        this.visionSources.set(src.sourceId, src);
      }
    }
  }

  /** Redraw on the next frame (or now, under Node). */
  update() {
    if ( this.#dirty ) return;
    this.#dirty = true;
    const ticker = this.canvas.app?.ticker;
    const run = () => { this.#dirty = false; try { this.refresh(); } catch (err) { console.error("WoDX stand-in | lighting and vision could not be drawn", err); } };
    if ( ticker ) ticker.addOnce(run); else run();
  }

  /** Make the layers for a newly drawn scene. */
  draw() {
    this.tearDown();
    this.invalidate();
    const P = PIXI(), c = this.canvas;
    if ( !P || !c.app ) { this.initializeSources(); return; }
    const d = c.dimensions;
    // At most about a third of the map's resolution: drawn stretched, which also softens the edges of the light
    const res = Math.min(0.35, 1536 / Math.max(d.width, d.height));
    const rt = () => P.RenderTexture.create({width: Math.ceil(d.width * res), height: Math.ceil(d.height * res), scaleMode: P.SCALE_MODES.LINEAR});
    const L = this.#layers = {res, coloration: new P.Container(), darknessRT: rt(), fogRT: rt(), exploredRT: rt()};
    L.coloration.zIndex = 14;
    L.darkness = new P.Sprite(L.darknessRT); L.darkness.scale.set(1 / res); L.darkness.zIndex = 15; L.darkness.eventMode = "none";
    L.fog = new P.Sprite(L.fogRT); L.fog.scale.set(1 / res); L.fog.zIndex = 22; L.fog.eventMode = "none";
    for ( const k of ["coloration", "darkness", "fog"] ) c.stage.addChild(L[k]);
    this.initializeSources();
    this.refresh();
    const ticker = c.app?.ticker;
    if ( ticker ) { this.#animTick = () => this.animateLights(ticker.deltaMS / 1000); ticker.add(this.#animTick); }
  }
  tearDown() {
    if ( this.#animTick ) this.canvas.app?.ticker?.remove(this.#animTick);
    this.#animTick = null;
    this.#animated = [];
    const L = this.#layers;
    if ( !L ) return;
    for ( const k of ["coloration", "darkness", "fog"] ) { L[k].parent?.removeChild(L[k]); if ( !L[k].destroyed ) L[k].destroy({children: true}); }
    for ( const k of ["darknessRT", "fogRT", "exploredRT"] ) L[k].destroy(true);
    this.#layers = null;
  }

  /** The lights whose colour moves with time, drawn this frame: {g, base, type, speed, intensity, seed}. */
  #animated = [];
  #animTick = null;
  #animTime = 0;
  get animatedLights() { return this.#animated; }
  /** Move each animated light's strength on (this file's own flicker and pulse curves). */
  animateLights(dt) {
    this.#animTime += dt;
    const t = this.#animTime;
    for ( const a of this.#animated ) {
      if ( a.g.destroyed ) continue;
      a.g.alpha = a.base * lightAnimationFactor(a, t);
    }
  }
  /** The texture the explored ground is drawn into (null before a scene is drawn). */
  get exploredTexture() { return this.#layers?.exploredRT ?? null; }
  /** The ground the user's tokens have explored on this scene, as a PNG data URL (null when there is no fog drawn). */
  async exportExplored() {
    const L = this.#layers, r = this.canvas.app?.renderer;
    if ( !L || !r?.extract ) return null;
    return r.extract.base64(L.exploredRT, "image/png");
  }
  /** Put back explored ground saved before (a data URL), in place of what is there. */
  async importExplored(url) {
    const P = PIXI(), L = this.#layers, r = this.canvas.app?.renderer;
    if ( !P || !L || !r || !url ) return false;
    let bmp;
    // Read from the data URL itself (the page may not fetch data: URLs)
    try {
      const [head, body] = String(url).split(",", 2);
      const type = /^data:([^;,]+)/.exec(head)?.[1] ?? "image/png";
      const bin = atob(body ?? "");
      const bytes = new Uint8Array(bin.length);
      for ( let i = 0; i < bin.length; i++ ) bytes[i] = bin.charCodeAt(i);
      bmp = await createImageBitmap(new Blob([bytes], {type}));
    } catch { return false; }
    if ( this.#layers !== L ) return false;
    const tex = P.Texture.from(bmp);
    const sp = new P.Sprite(tex);
    sp.width = L.exploredRT.width; sp.height = L.exploredRT.height;
    r.render(sp, {renderTexture: L.exploredRT, clear: true});
    sp.destroy({texture: true, baseTexture: true});
    this.update();
    return true;
  }
  /** Forget the explored ground. */
  resetExplored() {
    const P = PIXI(), L = this.#layers, r = this.canvas.app?.renderer;
    if ( !P || !L || !r ) return;
    r.render(new P.Container(), {renderTexture: L.exploredRT, clear: true});
    this.update();
  }

  /** Read the sources, then draw the darkness, the light colours and the fog, and show or hide the tokens. */
  refresh() {
    const c = this.canvas;
    if ( !c.ready && !c.loading ) return;
    this.initializeSources();
    for ( const t of c.tokens?.placeables ?? [] ) t.refreshVisibility?.();
    const P = PIXI(), L = this.#layers, r = c.app?.renderer;
    if ( !P || !L || !r ) return;
    const d = c.dimensions, res = L.res;
    const poly = (g, shape) => { if ( shape?.points?.length >= 6 ) g.drawPolygon(shape.points); };
    const circleIn = (g, src, radius) => {
      // The part of a source's area within a radius: its polygon, masked by the circle
      const m = new P.Graphics().beginFill(0xffffff).drawCircle(src.data.x, src.data.y, radius).endFill();
      g.addChild(m); return m;
    };

    // Darkness: the scene's darkness, cleared by the lights; darkness sources add to it
    const dark = this.environment.darknessLevel * (this.environment.globalLightSource.active ? 0.45 : 0.85);
    L.darkness.visible = dark > 0 || this.darknessSources.size > 0;
    L.coloration.visible = L.darkness.visible || this.lightSources.size > 0;
    const root = new P.Container();
    root.scale.set(res);
    root.addChild(new P.Graphics().beginFill(0x0a0a1a, dark).drawRect(0, 0, d.width, d.height).endFill());
    // Regions that adjust the darkness: their area cleared, then darkened to their own level
    const factor = this.environment.globalLightSource.active ? 0.45 : 0.85;
    for ( const {region, level} of darknessAdjustments(c.scene, this.environment.darknessLevel) ) {
      const shape = g => drawRegionShapes(g, region._source.shapes ?? []);
      const clear = root.addChild(new P.Graphics()); clear.blendMode = P.BLEND_MODES.ERASE; clear.beginFill(0xffffff, 1); shape(clear); clear.endFill();
      const fill = root.addChild(new P.Graphics()); fill.beginFill(0x0a0a1a, level * factor); shape(fill); fill.endFill();
      L.darkness.visible = true;
    }
    if ( dark > 0 ) for ( const s of this.lightSources ) {
      if ( !s.active ) continue;
      for ( const [radius, a] of [[s.data.dim, 0.6], [s.data.bright, 1]] ) {
        if ( !(radius > 0) ) continue;
        const g = root.addChild(new P.Graphics());
        g.blendMode = P.BLEND_MODES.ERASE;
        g.beginFill(0xffffff, a); poly(g, s.shape); g.endFill();
        g.mask = circleIn(root, s, radius);
      }
    }
    for ( const s of this.darknessSources ) {
      if ( !s.active ) continue;
      const g = root.addChild(new P.Graphics().beginFill(0x000000, 0.85));
      poly(g, s.shape); g.endFill();
    }
    r.render(root, {renderTexture: L.darknessRT, clear: true});
    root.destroy({children: true});

    // Colour: each coloured light tints what it reaches, more in the dark
    L.coloration.removeChildren().forEach(g => g.destroy());
    this.#animated = [];
    for ( const s of this.lightSources ) {
      // An animated light with no colour of its own gets a faint warm glow, so its flicker can be seen
      if ( !s.active || (!s.data.color && !s.data.animation?.type) ) continue;
      const g = L.coloration.addChild(new P.Graphics());
      g.blendMode = P.BLEND_MODES.ADD;
      g.alpha = (s.data.alpha ?? 0.5) * 0.4 * this.environment.darknessLevel * (s.data.color ? 1 : 0.5);
      // An animated light (a torch flickers, a pulse breathes): its colour's strength moves with time
      if ( s.data.animation?.type ) this.#animated.push({g, base: g.alpha, ...s.data.animation, seed: (this.#animated.length * 7.31) % 10});
      g.beginFill(P.utils.string2hex(s.data.color ?? "#ffe2b0")); poly(g, s.shape); g.endFill();
      g.mask = circleIn(L.coloration, s, s.radius);
    }

    // Fog: with token vision, what the user's tokens do not see is hidden, and what they saw before is dimmed
    const vis = this.tokenVision ? this.activeVision() : [];
    const fogOn = this.tokenVision && (vis.length > 0 || !globalThis.game?.user?.isGM);
    L.fog.visible = fogOn;
    if ( !fogOn ) return;
    // What the tokens see: each one's line of sight, within its range or where there is light. Made twice, as a
    // shape keeps the blend it was first drawn with: once to add to the explored ground, once to clear the fog
    const makeSeen = blend => {
      const seen = new P.Container();
      for ( const s of vis ) {
        const group = seen.addChild(new P.Container());
        const lit = group.addChild(new P.Graphics());
        lit.blendMode = blend;
        lit.beginFill(0xffffff);
        if ( this.environment.globalLightSource.active ) lit.drawRect(0, 0, d.width, d.height);
        else for ( const l of this.lightSources ) if ( l.active ) poly(lit, l.shape);
        if ( s.radius > 0 ) lit.drawCircle(s.data.x, s.data.y, s.radius);
        lit.endFill();
        const los = group.addChild(new P.Graphics().beginFill(0xffffff)); poly(los, s.los); los.endFill();
        lit.mask = los;
      }
      return seen;
    };
    const toExplore = makeSeen(P.BLEND_MODES.NORMAL);
    toExplore.scale.set(res);
    r.render(toExplore, {renderTexture: L.exploredRT, clear: false});
    toExplore.destroy({children: true});
    // Something may have been explored: the fog is saved a moment later (map.mjs)
    if ( vis.length ) this.onExplored?.();
    const fog = new P.Container();
    fog.scale.set(res);
    fog.addChild(new P.Graphics().beginFill(0x000000, 1).drawRect(0, 0, d.width, d.height).endFill());
    const explored = fog.addChild(new P.Sprite(L.exploredRT));
    explored.scale.set(1 / res);
    explored.blendMode = P.BLEND_MODES.ERASE;
    explored.alpha = 0.45;
    fog.addChild(makeSeen(P.BLEND_MODES.ERASE));
    r.render(fog, {renderTexture: L.fogRT, clear: true});
    fog.destroy({children: true});
  }
}

/**
 * How strong an animated light is at a time, as a share of its strength (this file's own curves): a torch or flame
 * flickers from a sum of uneven waves, a pulse and the slow kinds breathe, the rest shimmer gently. Speed and
 * intensity run 1 to 10 as in a light's settings.
 */
export function lightAnimationFactor({type, speed = 5, intensity = 5, seed = 0}, t) {
  const sp = Math.max(1, Math.min(10, Number(speed) || 5)), k = Math.max(1, Math.min(10, Number(intensity) || 5)) / 10;
  const x = t * sp + seed;
  switch ( type ) {
    case "torch": case "flame": {
      const n = (Math.sin(x * 3.1) + Math.sin(x * 5.7 + 1.3) * 0.6 + Math.sin(x * 11.9 + 2.1) * 0.3) / 1.9;
      return 1 - k * (type === "flame" ? 0.9 : 0.7) * (0.5 + 0.5 * n);
    }
    case "pulse": case "siren": case "emanation": return 1 - k * 0.9 * (0.5 + 0.5 * Math.sin(x * 1.2));
    case "ghost": case "fog": case "sunburst": case "wave": return 1 - k * 0.6 * (0.5 + 0.5 * Math.sin(x * 0.5));
    default: return 1 - k * 0.4 * (0.5 + 0.5 * Math.sin(x * 2.3));
  }
}

/* ------------------------------------------------------------------ */
/*  Lights on the map                                                  */
/* ------------------------------------------------------------------ */

/** The AmbientLight placeable: the Storyteller sees a lamp and its reach while the lighting tools are out. */
export function makeLightClass({PlaceableObject}) {
  return class AmbientLight extends PlaceableObject {
    get w() { return 0; }
    get h() { return 0; }
    get center() { return {x: this.document._source.x, y: this.document._source.y}; }
    get radius() { const c = this.document._source.config ?? {}; return toPixels(Math.max(c.dim ?? 0, c.bright ?? 0)); }
    get isDarkness() { return !!this.document._source.config?.negative; }
    get source() { return globalThis.canvas?.effects?.lightSources?.get(`AmbientLight.${this.id}`) ?? globalThis.canvas?.effects?.darknessSources?.get(`AmbientLight.${this.id}`) ?? null; }
    get emitsLight() { return !this.document._source.hidden && !this.isDarkness; }
    async draw() {
      const P = PIXI();
      if ( P ) {
        this.removeChildren().forEach(c => c.destroy?.());
        this.field = this.addChild(new P.Graphics());
        this.icon = this.addChild(new P.Graphics());
        this.glyph = this.icon.addChild(new P.Text(this.isDarkness ? "☾" : "☀", {fontFamily: "serif", fontSize: 22, fill: 0x1d1814}));
        this.glyph.anchor.set(0.5);
        this.eventMode = "none";
      }
      globalThis.Hooks.callAll("drawAmbientLight", this);
      this.refresh();
      return this;
    }
    refresh() {
      const P = PIXI(), s = this.document._source;
      if ( P && this.icon && !this.destroyed ) {
        this.position.set(s.x, s.y);
        const c = s.config ?? {};
        const color = c.color ? P.utils.string2hex(c.color) : 0xf2d27a;
        this.icon.clear().lineStyle(2, this.controlled ? 0xff9829 : 0x1d1814).beginFill(s.hidden ? 0x777777 : color).drawCircle(0, 0, 16).endFill();
        this.field.clear().lineStyle(2, color, 0.7).drawCircle(0, 0, toPixels(c.dim)).lineStyle(2, color, 0.9).drawCircle(0, 0, toPixels(c.bright));
        this.glyph.text = this.isDarkness ? "☾" : "☀";
        this.visible = !!game.user?.isGM && !!globalThis.canvas?.lighting?.active;
      }
      globalThis.Hooks.callAll("refreshAmbientLight", this, {});
      return this;
    }
  };
}

/** Draw a region's shapes (holes left out) into a graphics object being filled. */
function drawRegionShapes(g, shapes) {
  for ( const s of shapes ) {
    if ( s.hole ) continue;
    if ( s.type === "rectangle" ) g.drawRect((s.x ?? 0) - (s.width ?? 0) * (s.anchorX ?? 0), (s.y ?? 0) - (s.height ?? 0) * (s.anchorY ?? 0), s.width ?? 0, s.height ?? 0);
    else if ( s.type === "ellipse" ) g.drawEllipse(s.x, s.y, s.radiusX, s.radiusY);
    else if ( s.type === "circle" ) g.drawCircle(s.x, s.y, s.radius);
    else if ( s.type === "polygon" && (s.points?.length ?? 0) >= 6 ) g.drawPolygon(s.points);
  }
}
