/**
 * The rest of the map for the WoDX stand-in, as Foundry documents it:
 * - drawings (rectangles, ellipses, polygons, freehand lines and text) and measured templates (circle, cone, square
 *   and ray), drawn on the map with their colours, and the ambient sound's mark and reach for the Storyteller;
 * - the tool groups Foundry has for tiles, drawings, notes, sounds and templates, and the ruler in the token tools:
 *   pick a thing (a double click opens it, a drag moves it, Delete takes it away) or make one by dragging it out;
 * - the settings windows of tiles, walls, notes, ambient sounds, drawings and templates;
 * - a scene's levels (Foundry 14): the level on screen is the one the controlled token stands in by its elevation,
 *   or the one picked in the level bar; its picture is the map, and tokens, tiles, drawings, notes and sounds that
 *   belong to another level are not shown;
 * - explored fog kept with the world (fog.json), per scene and user, so it is still there after a restart
 *   (canvas.fog.save, load and reset).
 * Written for WoDX from Foundry's documented API; no Foundry source, styles or art were used.
 */
import {PlainPlaceable, Token} from "./canvas.mjs";
import {DocumentSheetV2} from "./apps.mjs";
import {escapeHTML} from "./utils.mjs";
import {pickerButton} from "./filepicker.mjs";

const P = () => globalThis.PIXI ?? null;
const hooks = () => globalThis.Hooks;
const isGM = () => !!globalThis.game?.user?.isGM;
const hex = (c, fallback = 0xffffff) => { try { return c ? P().utils.string2hex(String(c)) : fallback; } catch { return fallback; } };
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const px = () => globalThis.canvas?.dimensions?.distancePixels || 1;
const src = d => d?._source ?? d ?? {};

/* ------------------------------------------------------------------ */
/*  Levels                                                             */
/* ------------------------------------------------------------------ */

/** A scene's levels, lowest first. */
export function levelsOf(scene) {
  return [...(scene?.levels?.values?.() ?? [])].sort((a, b) => num(src(a).elevation?.bottom) - num(src(b).elevation?.bottom));
}
/** The level a scene starts on: the one it names, else its lowest. */
export function initialLevelOf(scene) {
  const all = levelsOf(scene);
  return scene?.levels?.get?.(src(scene).initialLevel) ?? all[0] ?? null;
}
/** The level a token is on: the level it names (Foundry 14 tokens carry one), else the one its elevation is in. */
export function tokenLevel(scene, token) {
  const d = src(token);
  return (d.level && scene?.levels?.get?.(d.level)) || levelAt(scene, d.elevation);
}
/** The level an elevation is in: the band that holds it, else the highest whose bottom is below it, else the lowest. */
export function levelAt(scene, elevation) {
  const all = levelsOf(scene);
  if ( !all.length ) return null;
  const e = num(elevation);
  const holds = all.find(l => e >= num(src(l).elevation?.bottom) && e <= num(src(l).elevation?.top, Infinity));
  if ( holds ) return holds;
  const below = all.filter(l => num(src(l).elevation?.bottom) <= e);
  return below.at(-1) ?? all[0];
}

/** Whether a thing on the map belongs to the level on screen (things in a scene with one level always do). */
export function onViewedLevel(doc) {
  const c = globalThis.canvas, scene = c?.scene;
  const viewed = c?.level;
  if ( !viewed || levelsOf(scene).length < 2 ) return true;
  const d = src(doc);
  if ( doc?.documentName === "Token" ) return tokenLevel(scene, doc)?.id === viewed.id;
  const ids = Array.isArray(d.levels) ? d.levels : [...(d.levels ?? [])];
  return !ids.length || ids.includes(viewed.id);
}

/* ------------------------------------------------------------------ */
/*  Drawings, templates and the sound mark                             */
/* ------------------------------------------------------------------ */

export class Drawing extends PlainPlaceable {
  get w() { return Math.abs(num(src(this.document).shape?.width)); }
  get h() { return Math.abs(num(src(this.document).shape?.height)); }
  get isVisible() { const d = src(this.document); return (!d.hidden || isGM()) && onViewedLevel(this.document); }
  async draw() {
    const Pi = P();
    if ( Pi ) {
      this.removeChildren().forEach(c => c.destroy?.());
      this.shape = this.addChild(new Pi.Graphics());
      this.frame = this.addChild(new Pi.Graphics());
      this.label = this.addChild(new Pi.Text("", {fontFamily: "serif", fontSize: 24, fill: 0xffffff}));
      this.label.anchor.set(0.5);
      this.eventMode = "none";
    }
    hooks()?.callAll("drawDrawing", this);
    this.refresh();
    return this;
  }
  refresh() {
    const Pi = P();
    if ( Pi && this.shape && !this.destroyed ) {
      const d = src(this.document), s = d.shape ?? {};
      const w = num(s.width), h = num(s.height);
      this.pivot.set(w / 2, h / 2);
      this.position.set(num(d.x) + w / 2, num(d.y) + h / 2);
      this.angle = num(d.rotation);
      const g = this.shape.clear();
      if ( num(d.strokeWidth) > 0 ) g.lineStyle(num(d.strokeWidth), hex(d.strokeColor), num(d.strokeAlpha, 1));
      const fill = num(d.fillType) > 0;
      if ( fill ) g.beginFill(hex(d.fillColor), num(d.fillAlpha, 0.5));
      const pts = Array.isArray(s.points) ? s.points.map(Number) : [];
      if ( s.type === "e" ) g.drawEllipse(w / 2, h / 2, Math.abs(w / 2), Math.abs(h / 2));
      else if ( (s.type === "p" || s.type === "f") && pts.length >= 4 ) {
        if ( fill || s.type === "p" ) g.drawPolygon(pts);
        else { g.moveTo(pts[0], pts[1]); for ( let i = 2; i + 1 < pts.length; i += 2 ) g.lineTo(pts[i], pts[i + 1]); }
      } else if ( s.type === "c" ) g.drawCircle(w / 2, h / 2, Math.abs(Math.min(w, h) / 2));
      else g.drawRect(0, 0, w, h);
      if ( fill ) g.endFill();
      const text = String(d.text ?? "");
      this.label.text = text;
      this.label.visible = !!text;
      if ( text ) {
        this.label.style.fontSize = num(d.fontSize, 48);
        this.label.style.fill = hex(d.textColor);
        this.label.style.stroke = 0x000000;
        this.label.style.strokeThickness = Math.max(2, num(d.fontSize, 48) / 12);
        this.label.style.wordWrap = w > 0;
        this.label.style.wordWrapWidth = Math.max(10, w);
        this.label.style.align = "center";
        this.label.alpha = num(d.textAlpha, 1);
        this.label.position.set(w / 2, h / 2);
      }
      this.frame.clear();
      if ( this.controlled ) this.frame.lineStyle(2, 0xff9829, 1).drawRect(-4, -4, w + 8, h + 8);
      this.visible = this.isVisible;
      this.alpha = d.hidden ? 0.5 : 1;
      this.zIndex = num(d.sort);
    }
    hooks()?.callAll("refreshDrawing", this, {});
    return this;
  }
  /** Whether a point on the map is on the drawing (its box, turned with it). */
  contains(p) {
    const d = src(this.document), w = this.w, h = this.h;
    const cx = num(d.x) + num(d.shape?.width) / 2, cy = num(d.y) + num(d.shape?.height) / 2;
    const a = -num(d.rotation) * Math.PI / 180;
    const dx = p.x - cx, dy = p.y - cy;
    const lx = dx * Math.cos(a) - dy * Math.sin(a), ly = dx * Math.sin(a) + dy * Math.cos(a);
    return Math.abs(lx) <= w / 2 + 6 && Math.abs(ly) <= h / 2 + 6;
  }
}

/** The area a template covers, as a polygon in map points (for drawing and for tests). */
export function templateShape(d, perUnit = px()) {
  const x = num(d.x), y = num(d.y), r = num(d.distance) * perUnit, dir = num(d.direction) * Math.PI / 180;
  const pts = [];
  switch ( d.t ) {
    case "cone": {
      const half = num(d.angle, 53.13) * Math.PI / 360;
      pts.push(x, y);
      for ( let i = 0; i <= 16; i++ ) { const a = dir - half + (2 * half * i) / 16; pts.push(x + r * Math.cos(a), y + r * Math.sin(a)); }
      break;
    }
    case "rect": {
      // Foundry's square: distance is the diagonal, direction its angle from the corner
      const ex = x + r * Math.cos(dir), ey = y + r * Math.sin(dir);
      pts.push(x, y, ex, y, ex, ey, x, ey);
      break;
    }
    case "ray": {
      const wid = num(d.width, 1) * perUnit / 2, nx = -Math.sin(dir) * wid, ny = Math.cos(dir) * wid;
      const ex = x + r * Math.cos(dir), ey = y + r * Math.sin(dir);
      pts.push(x + nx, y + ny, ex + nx, ey + ny, ex - nx, ey - ny, x - nx, y - ny);
      break;
    }
    default:
      for ( let i = 0; i < 48; i++ ) { const a = (i / 48) * Math.PI * 2; pts.push(x + r * Math.cos(a), y + r * Math.sin(a)); }
  }
  return pts;
}
function pointInPolygon(p, pts) {
  let inside = false;
  for ( let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2 ) {
    const xi = pts[i], yi = pts[i + 1], xj = pts[j], yj = pts[j + 1];
    if ( ((yi > p.y) !== (yj > p.y)) && (p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi) ) inside = !inside;
  }
  return inside;
}

export class MeasuredTemplate extends PlainPlaceable {
  get center() { const d = src(this.document); return {x: num(d.x), y: num(d.y)}; }
  get isVisible() { return !src(this.document).hidden || isGM() || !!this.document.isOwner; }
  get shape() { return templateShape(src(this.document)); }
  async draw() {
    const Pi = P();
    if ( Pi ) {
      this.removeChildren().forEach(c => c.destroy?.());
      this.area = this.addChild(new Pi.Graphics());
      this.eventMode = "none";
    }
    hooks()?.callAll("drawMeasuredTemplate", this);
    this.refresh();
    return this;
  }
  refresh() {
    if ( P() && this.area && !this.destroyed ) {
      const d = src(this.document);
      const fill = hex(d.fillColor, 0xff9829), border = hex(d.borderColor, 0x000000);
      this.area.clear().lineStyle(this.controlled ? 4 : 2, this.controlled ? 0xff9829 : border, 0.9).beginFill(fill, 0.2).drawPolygon(templateShape(d)).endFill();
      this.area.beginFill(border, 0.9).drawCircle(num(d.x), num(d.y), 6).endFill();
      // Its shape is drawn in map points: the object itself stays at the origin (a drag moves it meanwhile)
      this.position.set(0, 0);
      this.visible = this.isVisible;
      this.alpha = d.hidden ? 0.5 : 1;
    }
    hooks()?.callAll("refreshMeasuredTemplate", this, {});
    return this;
  }
  contains(p) { return pointInPolygon(p, templateShape(src(this.document))) || Math.hypot(p.x - this.center.x, p.y - this.center.y) < 12; }
}

/** What the ambient sound placeable draws: a mark and its reach for the Storyteller, while the sound tools are out. */
export function decorateAmbientSound(Cls) {
  Object.assign(Cls.prototype, {
    async draw() {
      const Pi = P();
      if ( Pi ) {
        this.removeChildren().forEach(c => c.destroy?.());
        this.reach = this.addChild(new Pi.Graphics());
        this.mark = this.addChild(new Pi.Text("♪", {fontFamily: "serif", fontSize: 30, fill: 0xe8dcc8, stroke: 0x000000, strokeThickness: 4}));
        this.mark.anchor.set(0.5);
        this.eventMode = "none";
      }
      hooks()?.callAll("drawAmbientSound", this);
      this.refresh();
      return this;
    },
    refresh() {
      if ( P() && this.reach && !this.destroyed ) {
        const d = src(this.document);
        this.position.set(num(d.x), num(d.y));
        const show = isGM() && !!globalThis.canvas?.sounds?.active && onViewedLevel(this.document);
        this.visible = show;
        this.reach.clear().lineStyle(this.controlled ? 3 : 1, this.controlled ? 0xff9829 : 0x77aadd, 0.8)
          .beginFill(0x77aadd, d.hidden ? 0.03 : 0.08).drawCircle(0, 0, num(d.radius) * px()).endFill();
        this.mark.alpha = d.hidden ? 0.5 : 1;
      }
      hooks()?.callAll("refreshAmbientSound", this, {});
      return this;
    }
  });
  Object.defineProperty(Cls.prototype, "center", {configurable: true, get() { const d = src(this.document); return {x: num(d.x), y: num(d.y)}; }});
  return Cls;
}

/* ------------------------------------------------------------------ */
/*  Settings windows                                                   */
/* ------------------------------------------------------------------ */

const field = (label, name, value, type = "text", extra = "") =>
  `<div class="form-group"><label>${label}</label><input type="${type}" name="${name}" value="${escapeHTML(value ?? "")}" ${extra}></div>`;
const check = (label, name, on) => `<div class="form-group"><label>${label}</label><input type="checkbox" name="${name}"${on ? " checked" : ""}></div>`;
const select = (label, name, value, choices) => `<div class="form-group"><label>${label}</label><select name="${name}">${Object.entries(choices).map(([k, v]) =>
  `<option value="${escapeHTML(k)}"${String(value) === String(k) ? " selected" : ""}>${escapeHTML(v)}</option>`).join("")}</select></div>`;
const units = () => globalThis.canvas?.scene?._source?.grid?.units || "units";
const footer = `<footer class="form-footer"><button type="submit"><i class="fa-solid fa-floppy-disk"></i> Save</button></footer>`;

/** A settings window for one kind of map document: its fields, and how the form's values are read back. */
function configClass(name, title, {fields, read, width = 440}) {
  return {[name]: class extends DocumentSheetV2 {
    static DEFAULT_OPTIONS = {classes: [name.replace(/[A-Z]/g, (c, i) => (i ? "-" : "") + c.toLowerCase()), "standard-form"], position: {width},
      window: {resizable: false}, form: {submitOnChange: false, closeOnSubmit: true}};
    get title() { return title(this.document); }
    async _renderHTML() {
      const root = document.createElement("div");
      root.innerHTML = fields(src(this.document), this.document) + footer;
      return root;
    }
    _prepareSubmitData(event, form, formData) {
      const raw = super._prepareSubmitData(event, form, formData);
      const on = n => !!form.querySelector(`[name="${n}"]`)?.checked;
      return read(raw, on, src(this.document));
    }
  }}[name];
}

const BLOCK = {0: "Nothing", 10: "Limited", 20: "Normal", 30: "Near only", 40: "Far only"};
export const TileConfig = configClass("TileConfig", () => "Tile", {
  fields: s => `<div class="form-group"><label>Picture</label><input type="text" name="texture.src" value="${escapeHTML(s.texture?.src ?? "")}" placeholder="folder/picture.webp">${pickerButton("texture.src", "imagevideo")}</div>
    <div class="form-group"><label>Place (x, y)</label><input type="number" name="x" value="${num(s.x)}"><input type="number" name="y" value="${num(s.y)}"></div>
    <div class="form-group"><label>Size (width, height)</label><input type="number" name="width" value="${num(s.width)}" min="1"><input type="number" name="height" value="${num(s.height)}" min="1"></div>
    ${field("Turn (degrees)", "rotation", num(s.rotation), "number", 'step="1"')}
    ${field("Opacity (0 to 1)", "alpha", num(s.alpha, 1), "number", 'min="0" max="1" step="0.05"')}
    ${field("Elevation", "elevation", num(s.elevation), "number", 'step="any"')}
    ${check("Hidden from players", "hidden", s.hidden)}${check("Locked", "locked", s.locked)}`,
  read: (d, on) => ({...d, x: num(d.x), y: num(d.y), width: Math.max(1, num(d.width, 1)), height: Math.max(1, num(d.height, 1)), rotation: num(d.rotation),
    alpha: Math.min(1, Math.max(0, num(d.alpha, 1))), elevation: num(d.elevation), hidden: on("hidden"), locked: on("locked"),
    texture: {...(d.texture ?? {}), src: d.texture?.src || null}})
});
export const WallConfig = configClass("WallConfig", d => (src(d).door ? "Door" : "Wall"), {
  fields: s => `${select("It is", "door", s.door ?? 0, {0: "A wall", 1: "A door", 2: "A secret door"})}
    ${select("Door is", "ds", s.ds ?? 0, {0: "Closed", 1: "Open", 2: "Locked"})}
    ${select("Stops movement", "move", s.move ?? 20, {0: "Nothing", 20: "Normal"})}
    ${select("Stops sight", "sight", s.sight ?? 20, BLOCK)}${select("Stops light", "light", s.light ?? 20, BLOCK)}${select("Stops sound", "sound", s.sound ?? 20, BLOCK)}
    ${select("Sides", "dir", s.dir ?? 0, {0: "Both", 1: "Left only", 2: "Right only"})}`,
  read: d => ({...d, door: num(d.door), ds: num(d.ds), move: num(d.move), sight: num(d.sight), light: num(d.light), sound: num(d.sound), dir: num(d.dir)})
});
export const NoteConfig = configClass("NoteConfig", () => "Map note", {
  fields: s => {
    const entries = Object.fromEntries([["", "(none)"], ...(globalThis.game?.journal?.contents ?? []).map(j => [j.id, j.name])]);
    return `${select("Journal entry", "entryId", s.entryId ?? "", entries)}${field("Page (id, optional)", "pageId", s.pageId ?? "")}
      ${field("Label", "text", s.text ?? "")}<div class="form-group"><label>Icon</label><input type="text" name="texture.src" value="${escapeHTML(s.texture?.src ?? "")}" placeholder="icons/svg/book.svg">${pickerButton("texture.src", "image")}</div>
      ${field("Icon size", "iconSize", num(s.iconSize, 40), "number", 'min="8" step="1"')}
      <div class="form-group"><label>Place (x, y)</label><input type="number" name="x" value="${num(s.x)}"><input type="number" name="y" value="${num(s.y)}"></div>
      ${check("Everyone sees it, wherever their tokens are", "global", !!s.global)}`;
  },
  read: (d, on) => ({...d, entryId: d.entryId || null, pageId: d.pageId || null, text: d.text ?? "", iconSize: Math.max(8, num(d.iconSize, 40)),
    x: num(d.x), y: num(d.y), global: on("global"), texture: {...(d.texture ?? {}), src: d.texture?.src || null}})
});
export const AmbientSoundConfig = configClass("AmbientSoundConfig", () => "Ambient sound", {
  fields: s => `<div class="form-group"><label>Sound file</label><input type="text" name="path" value="${escapeHTML(s.path ?? "")}" placeholder="folder/sound.ogg">${pickerButton("path", "audio")}</div>
    <div class="form-group"><label>Place (x, y)</label><input type="number" name="x" value="${num(s.x)}"><input type="number" name="y" value="${num(s.y)}"></div>
    ${field(`Reach (${escapeHTML(units())})`, "radius", num(s.radius), "number", 'min="0" step="0.5"')}
    ${field("Volume (0 to 1)", "volume", num(s.volume, 0.5), "number", 'min="0" max="1" step="0.05"')}
    <div class="form-group"><label>Darkness it plays in (from, to)</label><input type="number" name="darkness.min" value="${num(s.darkness?.min)}" min="0" max="1" step="0.05">
      <input type="number" name="darkness.max" value="${num(s.darkness?.max, 1)}" min="0" max="1" step="0.05"></div>
    ${check("Repeats", "repeat", s.repeat !== false)}${check("Walls stop it", "walls", s.walls !== false)}
    ${check("Softer towards the edge", "easing", s.easing !== false)}${check("Off", "hidden", s.hidden)}`,
  read: (d, on) => ({...d, x: num(d.x), y: num(d.y), radius: Math.max(0, num(d.radius)), volume: Math.min(1, Math.max(0, num(d.volume, 0.5))),
    darkness: {min: num(d.darkness?.min), max: num(d.darkness?.max, 1)}, path: d.path || null,
    repeat: on("repeat"), walls: on("walls"), easing: on("easing"), hidden: on("hidden")})
});
export const DrawingConfig = configClass("DrawingConfig", () => "Drawing", {
  fields: s => `${field("Text", "text", s.text ?? "")}
    ${field("Text size", "fontSize", num(s.fontSize, 48), "number", 'min="4" step="1"')}${field("Text colour", "textColor", s.textColor ?? "#ffffff", "color")}
    ${select("Fill", "fillType", s.fillType ?? 0, {0: "None", 1: "Colour"})}${field("Fill colour", "fillColor", s.fillColor ?? "#ffffff", "color")}
    ${field("Fill opacity", "fillAlpha", num(s.fillAlpha, 0.5), "number", 'min="0" max="1" step="0.05"')}
    ${field("Line width", "strokeWidth", num(s.strokeWidth, 8), "number", 'min="0" step="1"')}${field("Line colour", "strokeColor", s.strokeColor ?? "#ffffff", "color")}
    ${field("Line opacity", "strokeAlpha", num(s.strokeAlpha, 1), "number", 'min="0" max="1" step="0.05"')}
    ${field("Turn (degrees)", "rotation", num(s.rotation), "number", 'step="1"')}${check("Hidden from players", "hidden", s.hidden)}${check("Locked", "locked", s.locked)}`,
  read: (d, on) => ({...d, fontSize: Math.max(4, num(d.fontSize, 48)), fillType: num(d.fillType), fillAlpha: num(d.fillAlpha, 0.5), strokeWidth: Math.max(0, num(d.strokeWidth)),
    strokeAlpha: num(d.strokeAlpha, 1), rotation: num(d.rotation), hidden: on("hidden"), locked: on("locked")})
});
export const MeasuredTemplateConfig = configClass("MeasuredTemplateConfig", () => "Template", {
  fields: s => `${select("Shape", "t", s.t ?? "circle", {circle: "Circle", cone: "Cone", rect: "Square", ray: "Ray"})}
    <div class="form-group"><label>Place (x, y)</label><input type="number" name="x" value="${num(s.x)}"><input type="number" name="y" value="${num(s.y)}"></div>
    ${field(`Size (${escapeHTML(units())})`, "distance", num(s.distance), "number", 'min="0" step="0.5"')}
    ${field("Direction (degrees)", "direction", num(s.direction), "number", 'step="1"')}${field("Cone angle (degrees)", "angle", num(s.angle, 53.13), "number", 'min="1" max="360" step="1"')}
    ${field(`Ray width (${escapeHTML(units())})`, "width", num(s.width, 1), "number", 'min="0" step="0.5"')}
    ${field("Fill colour", "fillColor", s.fillColor ?? "#ff9829", "color")}${field("Border colour", "borderColor", s.borderColor ?? "#000000", "color")}
    ${check("Hidden from players", "hidden", s.hidden)}`,
  read: (d, on) => ({...d, x: num(d.x), y: num(d.y), distance: Math.max(0, num(d.distance)), direction: num(d.direction), angle: num(d.angle, 53.13), width: num(d.width, 1), hidden: on("hidden")})
});
export const MAP_SHEETS = {Tile: TileConfig, Wall: WallConfig, Note: NoteConfig, AmbientSound: AmbientSoundConfig, Drawing: DrawingConfig, MeasuredTemplate: MeasuredTemplateConfig};

/* ------------------------------------------------------------------ */
/*  Tool groups                                                        */
/* ------------------------------------------------------------------ */

/** Foundry's tool groups for the other layers, and the ruler; added to the scene controls. */
export function mapControls(controls) {
  const gm = isGM();
  controls.tokens.tools.ruler = {name: "ruler", title: "Measure (drag on the map)", icon: "fa-solid fa-ruler", order: 50};
  Object.assign(controls, {
    templates: {name: "templates", title: "Measured templates", icon: "fa-solid fa-ruler-combined", order: 2, activeTool: "circle", visible: true, layer: "templates",
      tools: {
        select: {name: "select", title: "Pick a template (a double click opens it; Delete takes it away)", icon: "fa-solid fa-expand", order: 1},
        circle: {name: "circle", title: "Circle", icon: "fa-regular fa-circle", order: 2},
        cone: {name: "cone", title: "Cone", icon: "fa-solid fa-angle-left", order: 3},
        rect: {name: "rect", title: "Square", icon: "fa-regular fa-square", order: 4},
        ray: {name: "ray", title: "Ray", icon: "fa-solid fa-arrows-alt-v", order: 5}
      }},
    tiles: {name: "tiles", title: "Tiles", icon: "fa-solid fa-cubes", order: 6, activeTool: "select", visible: gm, layer: "tiles",
      tools: {
        select: {name: "select", title: "Pick a tile (a double click opens it, a drag moves it; Delete takes it away)", icon: "fa-solid fa-expand", order: 1},
        tile: {name: "tile", title: "Place a tile (drag out its size, then choose its picture)", icon: "fa-solid fa-cube", order: 2}
      }},
    drawings: {name: "drawings", title: "Drawings", icon: "fa-solid fa-pencil-alt", order: 7, activeTool: "rect", visible: true, layer: "drawings",
      tools: {
        select: {name: "select", title: "Pick a drawing (a double click opens it, a drag moves it; Delete takes it away)", icon: "fa-solid fa-expand", order: 1},
        rect: {name: "rect", title: "Rectangle", icon: "fa-solid fa-square", order: 2},
        ellipse: {name: "ellipse", title: "Ellipse", icon: "fa-solid fa-circle", order: 3},
        polygon: {name: "polygon", title: "Polygon (click each corner; click the first corner or double click to close; Escape stops)", icon: "fa-solid fa-draw-polygon", order: 3.5},
        freehand: {name: "freehand", title: "Freehand", icon: "fa-solid fa-signature", order: 4},
        text: {name: "text", title: "Text (click where it goes)", icon: "fa-solid fa-font", order: 5}
      }},
    notes: {name: "notes", title: "Map notes", icon: "fa-solid fa-bookmark", order: 8, activeTool: "select", visible: true, layer: "notes",
      tools: {
        select: {name: "select", title: "Pick a note (a double click opens its entry, a drag moves it; Delete takes it away)", icon: "fa-solid fa-expand", order: 1},
        note: {name: "note", title: "Place a note (click where it goes)", icon: "fa-solid fa-map-pin", order: 2, visible: gm}
      }},
    sounds: {name: "sounds", title: "Ambient sounds", icon: "fa-solid fa-music", order: 9, activeTool: "sound", visible: gm, layer: "sounds",
      tools: {
        select: {name: "select", title: "Pick a sound (a double click opens it, a drag moves it; Delete takes it away)", icon: "fa-solid fa-expand", order: 1},
        sound: {name: "sound", title: "Place a sound (drag out its reach)", icon: "fa-solid fa-volume-up", order: 2}
      }}
  });
  return controls;
}

/* ------------------------------------------------------------------ */
/*  Picking, moving, deleting and making                               */
/* ------------------------------------------------------------------ */

const LAYER_DOCS = {tiles: "Tile", drawings: "Drawing", notes: "Note", sounds: "AmbientSound", templates: "MeasuredTemplate"};

/** Which thing of a layer is under a point (the top one). */
export function objectAt(layer, p) {
  const list = [...(layer?.placeables ?? [])].filter(o => o.visible !== false).reverse();
  const reach = 20 / (globalThis.canvas?.stage?.scale?.x || 1);
  return list.find(o => {
    if ( typeof o.contains === "function" ) return o.contains(p);
    const d = src(o.document);
    if ( o.document.documentName === "Note" || o.document.documentName === "AmbientSound" ) return Math.hypot(p.x - num(d.x), p.y - num(d.y)) <= Math.max(reach, num(d.iconSize, 40) / 2);
    return p.x >= num(d.x) && p.x <= num(d.x) + num(d.width) && p.y >= num(d.y) && p.y <= num(d.y) + num(d.height);
  }) ?? null;
}

function control(layer, obj) {
  for ( const o of layer.controlled ) { o.controlled = false; o.refresh(); }
  layer.controlledObjects.clear();
  if ( !obj ) return;
  obj.controlled = true;
  layer.controlledObjects.set(obj.id, obj);
  obj.refresh();
}

/** Draw a shape while the pointer is held, then make what it describes when it is let go. */
function dragOut(canvas, from, {preview, finish}) {
  const Pi = P();
  const g = Pi ? canvas.controls.addChild(new Pi.Graphics()) : null;
  const pts = [from];
  canvas._dragging = (ev, up) => {
    const p = canvas.stage.toLocal(ev.global);
    pts.push(p);
    if ( !up ) { if ( g ) { g.clear(); preview(g, from, p, pts); } return; }
    canvas._dragging = null;
    g?.destroy();
    Promise.resolve(finish(from, p, pts)).catch(err => console.error("WoDX stand-in | it could not be made", err));
  };
}

/** Move a picked thing with the pointer; it is saved where it is let go (snapped to the grid unless Shift is held). */
function dragMove(canvas, obj, from, ev0) {
  const d = src(obj.document), start = {x: num(d.x), y: num(d.y)};
  let moved = false;
  canvas._dragging = (ev, up) => {
    const p = canvas.stage.toLocal(ev.global);
    const x = start.x + p.x - from.x, y = start.y + p.y - from.y;
    if ( !up ) {
      if ( Math.hypot(p.x - from.x, p.y - from.y) > 3 ) moved = true;
      if ( moved ) { obj.position.set(x + (obj.pivot?.x ?? 0), y + (obj.pivot?.y ?? 0)); }
      return;
    }
    canvas._dragging = null;
    if ( !moved || src(obj.document).locked ) { obj.refresh(); return; }
    const snap = ev0.shiftKey || ev.shiftKey || obj.document.documentName === "Drawing" ? {x, y} : canvas.grid.getSnappedPoint({x, y}, {mode: obj.document.documentName === "Tile" ? 16 : 1});
    obj.document.update({x: Math.round(snap.x), y: Math.round(snap.y)}).catch(() => obj.refresh());
  };
}

export function installMapTools(canvas) {
  const tool = () => globalThis.ui?.controls?.activeTool;
  const clicks = new Map();
  const doubleClick = (key, now = Date.now()) => { const last = clicks.get(key); clicks.clear(); clicks.set(key, now); return last && now - last < 350; };

  // Picking and making, layer by layer
  canvas.pressHandlers.push((ev, p) => {
    if ( ev.button !== 0 ) return false;
    // A polygon being drawn takes the presses until it is closed (only while the polygon tool is still out)
    if ( polygon.points ) {
      if ( canvas.drawings.active && tool() === "polygon" ) return polygon.press(canvas, p, ev);
      polygon.cancel();
    }
    for ( const [name, docName] of Object.entries(LAYER_DOCS) ) {
      const layer = canvas[name];
      if ( !layer?.active ) continue;
      const t = tool();
      const userCan = isGM() || ["drawings", "templates"].includes(name) || (name === "notes" && t === "select");
      if ( !userCan ) return false;
      // The select tool picks; the other tools make a new one, also over one already there (as Foundry's do)
      if ( t === "select" ) {
        const obj = objectAt(layer, p);
        control(layer, obj);
        // Nothing there: the press drags the map, as on the token layer
        if ( !obj ) return false;
        if ( doubleClick(`${name}.${obj.id}`) ) {
          if ( docName === "Note" ) obj.entry?.sheet?.render(true, {pageId: src(obj.document).pageId});
          else obj.document.sheet?.render(true);
          return true;
        }
        if ( obj.document.isOwner || isGM() ) dragMove(canvas, obj, p, ev);
        return true;
      }
      return makeWith(canvas, name, t, p, ev);
    }
    return false;
  });

  // Escape lets go of what is picked
  canvas.keyHandlers.push(ev => {
    if ( ev.key !== "Escape" ) return false;
    polygon.cancel();
    for ( const name of Object.keys(LAYER_DOCS) ) if ( canvas[name]?.controlled?.length ) control(canvas[name], null);
    canvas.controls.ruler?.clear?.();
    return false;
  });
  // Delete takes the picked things away
  canvas.keyHandlers.push(ev => {
    if ( ev.key !== "Delete" && ev.key !== "Backspace" ) return false;
    for ( const [name, docName] of Object.entries(LAYER_DOCS) ) {
      const layer = canvas[name];
      if ( !layer?.active || !layer.controlled.length ) continue;
      const ids = layer.controlled.filter(o => isGM() || o.document.isOwner).map(o => o.id);
      control(layer, null);
      if ( ids.length ) canvas.scene.deleteEmbeddedDocuments(docName, ids);
      return true;
    }
    return false;
  });

  // With the ruler tool chosen a drag measures, also from a token: the tokens do not take presses meanwhile
  hooks()?.on("renderSceneControls", controls => {
    syncTokenPresses(canvas);
    // Another tool or group: a polygon half drawn is dropped
    if ( polygon.points && !(controls.activeControl === "drawings" && controls.activeTool === "polygon") ) polygon.cancel();
  });
  hooks()?.on("canvasTearDown", () => polygon.cancel());

  // The ruler: the ruler tool, or Ctrl with the select tool, on the token layer
  canvas.pressHandlers.push((ev, p) => {
    if ( ev.button !== 0 || !canvas.tokens.active ) return false;
    if ( !(tool() === "ruler" || (ev.ctrlKey && tool() === "select")) ) return false;
    canvas.controls.ruler?.start(p, ev);
    return true;
  });
}

/** The tokens take presses only while no other map layer is out and the ruler is not the tool. */
export function syncTokenPresses(canvas) {
  const other = Object.keys(LAYER_DOCS).some(n => canvas[n]?.active);
  const ruler = globalThis.ui?.controls?.activeControl === "tokens" && globalThis.ui?.controls?.activeTool === "ruler";
  if ( canvas.tokens ) canvas.tokens.interactiveChildren = !other && !ruler;
}

/** Make a thing with a tool: drag out a tile, drawing, sound or template, or click for text and notes. */
function makeWith(canvas, layerName, t, p, ev) {
  const scene = canvas.scene, units = px();
  const snap = q => (ev.shiftKey ? q : canvas.grid.getSnappedPoint(q, {mode: 1}));
  const user = globalThis.game?.user?.id;
  const open = made => { made?.sheet?.render(true); return made; };
  if ( layerName === "tiles" && t === "tile" ) {
    dragOut(canvas, snap(p), {
      preview: (g, a, b) => g.lineStyle(2, 0xff9829).drawRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y)),
      finish: async (a, b0) => {
        const b = snap(b0), w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
        if ( w < 4 || h < 4 ) return null;
        const [made] = await scene.createEmbeddedDocuments("Tile", [{x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: w, height: h, texture: {src: null}, ...levelField()}]);
        return open(made);
      }
    });
    return true;
  }
  if ( layerName === "sounds" && t === "sound" ) {
    dragOut(canvas, p, {
      preview: (g, a, b) => g.lineStyle(2, 0x77aadd).beginFill(0x77aadd, 0.1).drawCircle(a.x, a.y, Math.hypot(b.x - a.x, b.y - a.y)).endFill(),
      finish: async (a, b) => {
        const radius = Math.round(Math.hypot(b.x - a.x, b.y - a.y) / units * 10) / 10;
        if ( !(radius > 0) ) return null;
        const [made] = await scene.createEmbeddedDocuments("AmbientSound", [{x: Math.round(a.x), y: Math.round(a.y), radius, path: null, volume: 0.5, repeat: true,
          walls: true, easing: true, darkness: {min: 0, max: 1}, ...levelField()}]);
        return open(made);
      }
    });
    return true;
  }
  if ( layerName === "notes" && t === "note" ) {
    const q = snap(p);
    scene.createEmbeddedDocuments("Note", [{x: Math.round(q.x), y: Math.round(q.y), entryId: null, iconSize: 40, text: "", global: false, ...levelField()}]).then(([made]) => open(made));
    return true;
  }
  if ( layerName === "drawings" ) {
    const base = {author: user, fillType: 0, fillColor: "#ffffff", fillAlpha: 0.5, strokeWidth: 8, strokeColor: "#ffffff", strokeAlpha: 1, rotation: 0,
      fontSize: 48, textColor: "#ffffff", textAlpha: 1, hidden: false, locked: false, ...levelField()};
    if ( t === "text" ) {
      scene.createEmbeddedDocuments("Drawing", [{...base, x: Math.round(p.x) - 150, y: Math.round(p.y) - 30, shape: {type: "r", width: 300, height: 60, points: []}, strokeWidth: 0, text: "Text"}])
        .then(([made]) => open(made));
      return true;
    }
    if ( t === "polygon" ) { polygon.start(canvas, p, base); return true; }
    if ( !["rect", "ellipse", "freehand"].includes(t) ) return false;
    dragOut(canvas, p, {
      preview: (g, a, b, pts) => {
        g.lineStyle(4, 0xffffff, 0.9);
        if ( t === "ellipse" ) g.drawEllipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2);
        else if ( t === "freehand" ) { g.moveTo(pts[0].x, pts[0].y); for ( const q of pts ) g.lineTo(q.x, q.y); }
        else g.drawRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      },
      finish: async (a, b, pts) => {
        let doc;
        if ( t === "freehand" ) {
          const xs = pts.map(q => q.x), ys = pts.map(q => q.y);
          const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0;
          if ( pts.length < 3 || (w < 4 && h < 4) ) return null;
          // Every few points, enough to keep its line
          const keep = pts.filter((q, i) => i % 3 === 0 || i === pts.length - 1);
          doc = {...base, x: Math.round(x0), y: Math.round(y0), shape: {type: "f", width: Math.round(w), height: Math.round(h), points: keep.flatMap(q => [Math.round(q.x - x0), Math.round(q.y - y0)])}};
        } else {
          const w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
          if ( w < 4 || h < 4 ) return null;
          doc = {...base, x: Math.round(Math.min(a.x, b.x)), y: Math.round(Math.min(a.y, b.y)), shape: {type: t === "ellipse" ? "e" : "r", width: Math.round(w), height: Math.round(h), points: []}};
        }
        const [made] = await scene.createEmbeddedDocuments("Drawing", [doc]);
        return made;
      }
    });
    return true;
  }
  if ( layerName === "templates" && ["circle", "cone", "rect", "ray"].includes(t) ) {
    const origin = snap(p);
    const dataFor = (a, b) => ({t, x: Math.round(a.x), y: Math.round(a.y), distance: Math.round(Math.hypot(b.x - a.x, b.y - a.y) / units * 100) / 100,
      direction: Math.round(Math.atan2(b.y - a.y, b.x - a.x) * 1800 / Math.PI) / 10, angle: 53.13, width: num(canvas.dimensions?.distance, 1),
      fillColor: globalThis.game?.user?.color ?? "#ff9829", borderColor: "#000000", user, hidden: false});
    dragOut(canvas, origin, {
      preview: (g, a, b) => g.lineStyle(2, 0x000000, 0.9).beginFill(0xff9829, 0.2).drawPolygon(templateShape(dataFor(a, b), units)).endFill(),
      finish: async (a, b) => {
        const d = dataFor(a, b);
        if ( !(d.distance > 0) ) return null;
        const [made] = await scene.createEmbeddedDocuments("MeasuredTemplate", [d]);
        return made;
      }
    });
    return true;
  }
  return false;
}

/** The polygon drawing tool: each press adds a corner; a press on the first corner, or a double click, closes it. */
export const polygon = {
  points: null, base: null, g: null, last: 0,
  start(canvas, p, base) {
    this.points = [p]; this.base = base; this.last = Date.now();
    const Pi = P();
    this.g = Pi ? canvas.controls.addChild(new Pi.Graphics()) : null;
    this.preview(canvas, p);
    // The line follows the pointer to the next corner
    canvas._dragging = (ev, up) => { if ( !up && this.points ) this.preview(canvas, canvas.stage.toLocal(ev.global)); };
    this._move = ev => { if ( this.points && !canvas._dragging ) this.preview(canvas, canvas.stage.toLocal(ev.global)); };
    canvas.app?.stage?.on?.("pointermove", this._move);
  },
  press(canvas, p) {
    const now = Date.now(), first = this.points[0];
    const reach = 12 / (canvas.stage?.scale?.x || 1);
    const last = this.points.at(-1);
    // Closed by a press on the first corner, or by a second press on the last one straight after it (a double click)
    const closeIt = this.points.length >= 3 && (Math.hypot(p.x - first.x, p.y - first.y) <= reach
      || (now - this.last < 350 && Math.hypot(p.x - last.x, p.y - last.y) <= reach));
    this.last = now;
    if ( closeIt ) { this.finish(canvas); return true; }
    this.points.push(p);
    this.preview(canvas, p);
    return true;
  },
  preview(canvas, cursor) {
    if ( !this.g || this.g.destroyed ) return;
    const pts = [...this.points, cursor];
    this.g.clear().lineStyle(4, 0xffffff, 0.9).moveTo(pts[0].x, pts[0].y);
    for ( const q of pts.slice(1) ) this.g.lineTo(q.x, q.y);
    this.g.beginFill(0xffffff, 1).drawCircle(this.points[0].x, this.points[0].y, 5).endFill();
  },
  async finish(canvas) {
    const pts = this.points, base = this.base;
    this.cancel();
    const xs = pts.map(q => q.x), ys = pts.map(q => q.y);
    const x0 = Math.min(...xs), y0 = Math.min(...ys);
    const doc = {...base, x: Math.round(x0), y: Math.round(y0), shape: {type: "p", width: Math.round(Math.max(...xs) - x0), height: Math.round(Math.max(...ys) - y0),
      points: [...pts, pts[0]].flatMap(q => [Math.round(q.x - x0), Math.round(q.y - y0)])}};
    try { await canvas.scene.createEmbeddedDocuments("Drawing", [doc]); } catch (err) { console.error("WoDX stand-in | the polygon could not be made", err); }
  },
  cancel() {
    const c = globalThis.canvas;
    if ( this._move ) c?.app?.stage?.off?.("pointermove", this._move);
    this._move = null;
    if ( c && this.points ) c._dragging = null;
    if ( this.g && !this.g.destroyed ) this.g.destroy();
    this.points = null; this.base = null; this.g = null;
  }
};

/** A new thing on a scene with levels belongs to the level on screen. */
function levelField() {
  const c = globalThis.canvas;
  return c?.level && levelsOf(c.scene).length > 1 ? {levels: [c.level.id]} : {};
}

/* ------------------------------------------------------------------ */
/*  The ruler                                                          */
/* ------------------------------------------------------------------ */

/** Foundry's ruler: drag on the map to measure, along the grid; the distance shows at its end. */
export class Ruler {
  constructor(canvas) { this.canvas = canvas; this.origin = null; this.destination = null; this.graphics = null; this.label = null; }
  get active() { return !!this.origin; }
  /** The path measured, in the grid's units. */
  get totalDistance() {
    if ( !this.origin || !this.destination ) return 0;
    return this.canvas.grid.measurePath([this.origin, this.destination])?.distance ?? 0;
  }
  start(p, ev) {
    clearTimeout(this._fade);
    const snap = q => (ev?.shiftKey ? q : this.canvas.grid.getSnappedPoint(q, {mode: 1}));
    this.origin = snap(p);
    this.measure(this.origin);
    this.canvas._dragging = (e2, up) => {
      const q = this.canvas.stage.toLocal(e2.global);
      if ( !up ) return this.measure(snap(q));
      this.canvas._dragging = null;
      this.measure(snap(q));
      clearTimeout(this._fade);
      this._fade = setTimeout(() => this.clear(), 1200);
    };
  }
  measure(destination) {
    this.destination = destination;
    const Pi = P();
    if ( !Pi || !this.canvas.controls ) return this.totalDistance;
    if ( !this.graphics || this.graphics.destroyed ) {
      this.graphics = this.canvas.controls.addChild(new Pi.Graphics());
      this.label = this.canvas.controls.addChild(new Pi.Text("", {fontFamily: "serif", fontSize: 26, fill: 0xffffff, stroke: 0x000000, strokeThickness: 5}));
      this.label.anchor.set(0.5, 1.2);
    }
    const a = this.origin, b = destination;
    this.graphics.clear().lineStyle(6, 0x000000, 0.6).moveTo(a.x, a.y).lineTo(b.x, b.y).lineStyle(3, 0xff9829, 1).moveTo(a.x, a.y).lineTo(b.x, b.y)
      .beginFill(0xff9829).drawCircle(a.x, a.y, 6).drawCircle(b.x, b.y, 6).endFill();
    const dist = Math.round(this.totalDistance * 100) / 100;
    this.label.text = `${dist} ${this.canvas.scene?._source?.grid?.units ?? ""}`.trim();
    this.label.position.set(b.x, b.y);
    return dist;
  }
  clear() {
    this.origin = null; this.destination = null;
    if ( this.graphics && !this.graphics.destroyed ) this.graphics.destroy();
    if ( this.label && !this.label.destroyed ) this.label.destroy();
    this.graphics = null; this.label = null;
  }
}

/* ------------------------------------------------------------------ */
/*  Levels on screen                                                   */
/* ------------------------------------------------------------------ */

/** Keep the level on screen: from the controlled token, or picked in the level bar; draw its picture and filter. */
export function installLevels(canvas, H = hooks()) {
  let picked = null;
  const viewed = () => {
    const scene = canvas.scene;
    if ( levelsOf(scene).length < 2 ) return initialLevelOf(scene);
    const t = canvas.tokens?.controlled?.[0];
    if ( t ) return tokenLevel(scene, t.document);
    return scene.levels.get(picked) ?? initialLevelOf(scene);
  };
  let shown = null;
  Object.defineProperty(canvas, "level", {configurable: true, get() { return this.scene ? (shown ?? viewed()) : null; }});
  canvas.backgroundSource = scene => {
    const l = scene === canvas.scene ? viewed() : initialLevelOf(scene);
    return src(l).background?.src ?? null;
  };
  /** Show a level of the scene on screen (a level id or document). */
  canvas.viewLevel = async level => {
    const id = level?.id ?? level;
    if ( !canvas.scene?.levels?.get(id) ) return null;
    picked = id;
    canvas.tokens.releaseAll?.();
    return apply(true);
  };
  const apply = async (force = false) => {
    if ( !canvas.ready || !canvas.scene ) return null;
    const l = viewed();
    if ( !force && l?.id === shown?.id ) { refreshAll(); return l; }
    shown = l;
    // A scene without levels keeps the picture it was drawn with; a level with no picture shows the scene's colour
    if ( l ) await canvas.setBackground(src(l).background?.src ?? null);
    refreshAll();
    drawBar();
    return l;
  };
  const refreshAll = () => {
    for ( const n of ["tokens", "tiles", "drawings", "notes", "sounds", "regions"] ) for ( const o of canvas[n]?.placeables ?? [] ) o.refresh?.();
    canvas.lightingManager?.invalidate?.();
    canvas.lightingManager?.update?.();
    canvas.sounds?.refresh?.({fade: 250});
  };
  H?.on("canvasReady", () => { shown = null; picked = null; apply(true); });
  H?.on("canvasTearDown", () => { shown = null; bar?.remove(); bar = null; });
  H?.on("controlToken", () => setTimeout(() => apply(), 0));
  H?.on("updateToken", (doc, change) => { if ( doc.parent === canvas.scene && change && ("elevation" in change || "level" in change) ) apply(); });
  for ( const h of ["createLevel", "updateLevel", "deleteLevel"] ) H?.on(h, doc => { if ( doc.parent === canvas.scene ) apply(true); });

  // The level bar: shown on a scene with more than one level
  let bar = null;
  const drawBar = () => {
    const scene = canvas.scene, all = levelsOf(scene);
    if ( typeof document === "undefined" ) return;
    if ( all.length < 2 ) { bar?.remove(); bar = null; return; }
    if ( !bar ) {
      bar = document.createElement("nav");
      bar.id = "level-bar";
      bar.setAttribute("aria-label", "Levels");
      document.body.append(bar);
      bar.addEventListener("click", ev => { const b = ev.target.closest("[data-level-id]"); if ( b ) canvas.viewLevel(b.dataset.levelId); });
    }
    const cur = canvas.level?.id;
    bar.innerHTML = all.slice().reverse().map(l => `<button type="button" class="level${l.id === cur ? " active" : ""}" data-level-id="${l.id}" aria-pressed="${l.id === cur}">${escapeHTML(l.name || "Level")}</button>`).join("");
  };

  // Tokens, tiles, notes and sounds of another level are not shown
  const tokenVisible = Object.getOwnPropertyDescriptor(Token.prototype, "isVisible");
  Object.defineProperty(Token.prototype, "isVisible", {configurable: true, get() { return tokenVisible.get.call(this) && onViewedLevel(this.document); }});
  H?.on("refreshTile", t => { if ( !onViewedLevel(t.document) ) t.visible = false; else if ( t.visible === false && (!src(t.document).hidden || isGM()) ) t.visible = true; });
  // A note opens its entry on a double click, except while the note tools are out (then it is picked and moved)
  H?.on("refreshNote", n => { n.visible = onViewedLevel(n.document); n.eventMode = canvas.notes?.active ? "none" : "static"; });
  return {apply, viewed};
}

/* ------------------------------------------------------------------ */
/*  Fog kept with the world                                            */
/* ------------------------------------------------------------------ */

export function installFog(canvas, store, H = hooks()) {
  const user = () => globalThis.game?.user?.id ?? "anyone";
  let timer = null;
  const L = () => canvas.lightingManager;
  canvas.fog.save = async () => {
    clearTimeout(timer); timer = null;
    // The scene and user are taken now: the picture is read at once, before a scene change can clear it
    const scene = canvas.scene, who = user();
    if ( !scene || !src(scene).tokenVision ) return null;
    const data = await L()?.exportExplored?.();
    if ( data ) store.set(scene.id, who, data);
    return data;
  };
  canvas.fog.load = async () => {
    const scene = canvas.scene;
    const data = scene ? store.get(scene.id, user()) : null;
    return data ? L()?.importExplored?.(data) : false;
  };
  canvas.fog.reset = async () => {
    const scene = canvas.scene;
    if ( !scene ) return;
    clearTimeout(timer); timer = null;
    L()?.resetExplored?.();
    // As in Foundry, a reset forgets what every user explored on the scene
    store.delete(scene.id);
    H?.callAll("resetFog", canvas.fog);
  };
  // Saved a few seconds after something new is explored, and when the scene closes
  if ( L() ) L().onExplored = () => { if ( !timer ) timer = setTimeout(() => canvas.fog.save().catch(() => null), 3000); };
  H?.on("canvasReady", () => { canvas.fog.load().catch(() => null); });
  H?.on("canvasTearDown", () => { if ( timer ) { canvas.fog.save().catch(() => null); } });
  H?.on("deleteScene", scene => store.delete(scene.id));
}

/* ------------------------------------------------------------------ */
/*  Wiring                                                             */
/* ------------------------------------------------------------------ */

/**
 * Foundry 14's level fields on documents: a thing's levels are a Set of level ids (modules use .size and .has), a
 * scene's initialLevel is the level document and firstLevel its lowest level.
 */
export function addLevelFields(classes) {
  for ( const name of ["Tile", "Drawing", "Note", "AmbientSound", "AmbientLight", "Region", "Wall", "MeasuredTemplate"] ) {
    const C = classes[name];
    if ( C ) Object.defineProperty(C.prototype, "levels", {configurable: true, get() { return new Set(Array.isArray(this._source?.levels) ? this._source.levels : []); }});
  }
  const S = classes.Scene;
  if ( S ) Object.defineProperties(S.prototype, {
    initialLevel: {configurable: true, get() { return initialLevelOf(this); }},
    firstLevel: {configurable: true, get() { return levelsOf(this)[0] ?? null; }}
  });
}

export function installMap({canvas, hooks: H, fogStore, AmbientSoundClass, DocumentSheetConfig}) {
  canvas.drawings.ObjectClass = Drawing; canvas.drawings.options.objectClass = Drawing;
  canvas.templates.ObjectClass = MeasuredTemplate; canvas.templates.options.objectClass = MeasuredTemplate;
  if ( AmbientSoundClass ) decorateAmbientSound(AmbientSoundClass);
  // Show or hide the sound marks as the sound tools come and go
  for ( const name of ["sounds", "drawings", "templates", "tiles", "notes"] ) {
    const layer = canvas[name];
    const on = layer.activate.bind(layer), off = layer.deactivate.bind(layer);
    // While one of these layers is out, the tokens do not take presses (as in Foundry, only the layer in use does)
    layer.activate = () => { on(); syncTokenPresses(canvas); for ( const o of layer.placeables ) o.refresh?.(); return layer; };
    layer.deactivate = () => { off(); syncTokenPresses(canvas); control(layer, null); for ( const o of layer.placeables ) o.refresh?.(); return layer; };
  }
  // The ruler goes on the controls container, which each scene's drawing makes again
  const ruler = new Ruler(canvas);
  canvas.controls.ruler = ruler;
  // Lights of another level do not light the level on screen
  if ( canvas.lightingManager ) canvas.lightingManager.levelFilter = doc => onViewedLevel(doc);
  H?.on("canvasInit", c => { ruler.clear(); c.controls.ruler = ruler; });
  installMapTools(canvas);
  installLevels(canvas, H);
  if ( fogStore ) installFog(canvas, fogStore, H);
  for ( const [doc, Sheet] of Object.entries(MAP_SHEETS) ) DocumentSheetConfig.registerSheet(doc, "core", Sheet, {label: Sheet.name});
  H?.on("getSceneControlButtons", controls => { mapControls(controls); });
}
