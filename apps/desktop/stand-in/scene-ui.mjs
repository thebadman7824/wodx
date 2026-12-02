/**
 * The scene bar and the scene and token settings windows for the WoDX stand-in. ui.nav shows the world's scenes along
 * the top (the one on screen marked, the active one starred); a click shows that scene, and the Storyteller can make a
 * new scene or open a scene's settings. SceneConfig edits a scene's name, picture, size, padding and grid; "Fit to
 * picture" reads the picture's size. TokenConfig edits a token's name, picture, size, disposition, link and hidden
 * state. RegionConfig edits a region's name, colour and visibility and lists its behaviours: add one of any registered
 * type, switch one off or on, open it, or remove it. RegionBehaviorConfig edits a behaviour's fields, drawn from its
 * data model's schema. Pictures are named by path (the world folder, wodx-assets or a module's folder): the app has no file
 * picker yet. Written for WoDX from Foundry's documented API; no Foundry source was used.
 */
import {ContextMenu} from "./context-menu.mjs";
import {sceneNavigationOptions} from "./sidebar.mjs";
import {DocumentSheetV2} from "./apps.mjs";
import {escapeHTML} from "./utils.mjs";
import {srcURL} from "./canvas.mjs";

const field = (label, name, value, type = "text", extra = "") =>
  `<div class="form-group"><label>${escapeHTML(label)}</label><input type="${type}" name="${name}" value="${escapeHTML(value ?? "")}" ${extra}></div>`;

export class SceneConfig extends DocumentSheetV2 {
  static DEFAULT_OPTIONS = {classes: ["scene-config", "standard-form"], position: {width: 480}, window: {resizable: false},
    form: {submitOnChange: false, closeOnSubmit: true}};
  get title() { return `Scene: ${this.document.name}`; }
  async _renderHTML() {
    const s = this.document._source;
    const g = s.grid ?? {};
    const root = document.createElement("div");
    root.className = "scene-config-body";
    root.innerHTML = `
      ${field("Name", "name", s.name)}
      ${field("Name on the scene bar", "navName", s.navName)}
      ${field("Picture", "background.src", s.background?.src, "text", 'placeholder="worlds/&lt;world&gt;/maps/keep.webp"')}
      <div class="form-group"><label>Size (pixels)</label><input type="number" name="width" value="${Number(s.width)}" min="100" step="1">
        <input type="number" name="height" value="${Number(s.height)}" min="100" step="1"><button type="button" class="fit-picture">Fit to picture</button></div>
      ${field("Padding (share of the size)", "padding", s.padding, "number", 'min="0" max="0.5" step="0.05"')}
      ${field("Background colour", "backgroundColor", s.backgroundColor, "text")}
      <div class="form-group"><label>Grid</label><select name="grid.type">
        <option value="1"${g.type !== 0 ? " selected" : ""}>Square</option><option value="0"${g.type === 0 ? " selected" : ""}>None</option></select></div>
      ${field("Grid size (pixels a space)", "grid.size", g.size, "number", 'min="20" step="1"')}
      <div class="form-group"><label>A space is</label><input type="number" name="grid.distance" value="${Number(g.distance)}" min="0.1" step="0.1">
        <input type="text" name="grid.units" value="${escapeHTML(g.units ?? "")}" size="4"></div>
      ${field("Show the scene bar entry", "navigation", "", "checkbox", s.navigation ? "checked" : "")}
      ${field("Darkness (0 day to 1 night)", "environment.darknessLevel", s.environment?.darknessLevel ?? 0, "number", 'min="0" max="1" step="0.05"')}
      ${field("Global light (everything lit while the darkness is low enough)", "environment.globalLight.enabled", "", "checkbox", s.environment?.globalLight?.enabled ? "checked" : "")}
      ${field("Token vision (players see only what their tokens see)", "tokenVision", "", "checkbox", s.tokenVision ? "checked" : "")}
      <footer class="form-footer"><button type="submit"><i class="fa-solid fa-floppy-disk"></i> Save</button></footer>`;
    return root;
  }
  _onRender() {
    this.element.querySelector(".fit-picture")?.addEventListener("click", async () => {
      const src = this.element.querySelector('[name="background.src"]').value;
      const url = srcURL(src);
      if ( !url ) return ui.notifications.warn("Name a picture first.");
      const img = new Image();
      img.src = url;
      try { await img.decode(); } catch { return ui.notifications.warn("That picture could not be read."); }
      this.element.querySelector('[name="width"]').value = img.naturalWidth;
      this.element.querySelector('[name="height"]').value = img.naturalHeight;
    });
  }
  _prepareSubmitData(event, form, formData) {
    const d = super._prepareSubmitData(event, form, formData);
    d.navigation = !!form.querySelector('[name="navigation"]')?.checked;
    d.tokenVision = !!form.querySelector('[name="tokenVision"]')?.checked;
    d.environment = {...d.environment, darknessLevel: Math.max(0, Math.min(1, Number(d.environment?.darknessLevel) || 0)),
      globalLight: {...(d.environment?.globalLight ?? {}), enabled: !!form.querySelector('[name="environment.globalLight.enabled"]')?.checked}};
    for ( const k of ["width", "height", "padding"] ) d[k] = Number(d[k]);
    d.grid = {...d.grid, type: Number(d.grid?.type), size: Number(d.grid?.size), distance: Number(d.grid?.distance)};
    if ( d.background && !d.background.src ) d.background.src = null;
    return d;
  }
}

export class TokenConfig extends DocumentSheetV2 {
  static DEFAULT_OPTIONS = {classes: ["token-config", "standard-form"], position: {width: 440}, window: {resizable: false},
    form: {submitOnChange: false, closeOnSubmit: true}};
  get title() { return `Token: ${this.document.name}`; }
  async _renderHTML() {
    const s = this.document._source;
    const D = CONST.TOKEN_DISPOSITIONS;
    const opt = (v, l) => `<option value="${v}"${s.disposition === v ? " selected" : ""}>${l}</option>`;
    const root = document.createElement("div");
    root.innerHTML = `
      ${field("Name", "name", s.name)}
      ${field("Picture", "texture.src", s.texture?.src)}
      <div class="form-group"><label>Size (spaces)</label><input type="number" name="width" value="${Number(s.width)}" min="0.5" step="0.5">
        <input type="number" name="height" value="${Number(s.height)}" min="0.5" step="0.5"></div>
      <div class="form-group"><label>Disposition</label><select name="disposition">${opt(D.FRIENDLY, "Friendly")}${opt(D.NEUTRAL, "Neutral")}${opt(D.HOSTILE, "Hostile")}${opt(D.SECRET, "Secret")}</select></div>
      ${field("Linked to its actor", "actorLink", "", "checkbox", s.actorLink ? "checked" : "")}
      ${field("Hidden", "hidden", "", "checkbox", s.hidden ? "checked" : "")}
      ${field("Has sight", "sight.enabled", "", "checkbox", s.sight?.enabled ? "checked" : "")}
      ${field(`Sees in the dark to (${escapeHTML(units())})`, "sight.range", s.sight?.range ?? 0, "number", 'min="0" step="1"')}
      <div class="form-group"><label>Sight</label><select name="sight.visionMode">${["basic", "darkvision"].map(m => `<option value="${m}"${(s.sight?.visionMode ?? "basic") === m ? " selected" : ""}>${m === "basic" ? "Ordinary" : "Darkvision"}</option>`).join("")}</select></div>
      <div class="form-group"><label>Gives light: dim, bright (${escapeHTML(units())})</label><input type="number" name="light.dim" value="${Number(s.light?.dim ?? 0)}" min="0" step="1">
        <input type="number" name="light.bright" value="${Number(s.light?.bright ?? 0)}" min="0" step="1"></div>
      ${field("Light colour", "light.color", s.light?.color ?? "", "text", 'placeholder="#ffd9a0"')}
      <footer class="form-footer"><button type="submit"><i class="fa-solid fa-floppy-disk"></i> Save</button></footer>`;
    return root;
  }
  _prepareSubmitData(event, form, formData) {
    const d = super._prepareSubmitData(event, form, formData);
    for ( const k of ["actorLink", "hidden"] ) d[k] = !!form.querySelector(`[name="${k}"]`)?.checked;
    for ( const k of ["width", "height", "disposition"] ) d[k] = Number(d[k]);
    d.sight = {...d.sight, enabled: !!form.querySelector('[name="sight.enabled"]')?.checked, range: Number(d.sight?.range) || 0};
    d.light = {...d.light, dim: Number(d.light?.dim) || 0, bright: Number(d.light?.bright) || 0, color: d.light?.color || null};
    return d;
  }
}

const units = () => globalThis.canvas?.scene?._source?.grid?.units || "units";

/** A light's settings: its reach, colour, whether walls stop it, whether it darkens, and whether it is on. */
export class AmbientLightConfig extends DocumentSheetV2 {
  static DEFAULT_OPTIONS = {classes: ["ambient-light-config", "standard-form"], position: {width: 420}, window: {resizable: false},
    form: {submitOnChange: false, closeOnSubmit: true}};
  get title() { return "Light"; }
  async _renderHTML() {
    const s = this.document._source, c = s.config ?? {};
    const root = document.createElement("div");
    root.innerHTML = `
      <div class="form-group"><label>Place (x, y)</label><input type="number" name="x" value="${Number(s.x)}" step="1"><input type="number" name="y" value="${Number(s.y)}" step="1"></div>
      <div class="form-group"><label>Reach: dim, bright (${escapeHTML(units())})</label><input type="number" name="config.dim" value="${Number(c.dim ?? 0)}" min="0" step="0.5">
        <input type="number" name="config.bright" value="${Number(c.bright ?? 0)}" min="0" step="0.5"></div>
      ${field("Colour", "config.color", c.color ?? "", "text", 'placeholder="#ffd9a0"')}
      ${field("Colour strength (0 to 1)", "config.alpha", c.alpha ?? 0.5, "number", 'min="0" max="1" step="0.05"')}
      ${field("Walls stop it", "walls", "", "checkbox", s.walls !== false ? "checked" : "")}
      ${field("Darkness (it darkens instead)", "config.negative", "", "checkbox", c.negative ? "checked" : "")}
      ${field("Off", "hidden", "", "checkbox", s.hidden ? "checked" : "")}
      <footer class="form-footer"><button type="submit"><i class="fa-solid fa-floppy-disk"></i> Save</button></footer>`;
    return root;
  }
  _prepareSubmitData(event, form, formData) {
    const d = super._prepareSubmitData(event, form, formData);
    for ( const k of ["walls", "hidden"] ) d[k] = !!form.querySelector(`[name="${k}"]`)?.checked;
    d.x = Number(d.x); d.y = Number(d.y);
    d.config = {...d.config, dim: Number(d.config?.dim) || 0, bright: Number(d.config?.bright) || 0, alpha: Number(d.config?.alpha ?? 0.5),
      color: d.config?.color || null, negative: !!form.querySelector('[name="config.negative"]')?.checked};
    return d;
  }
}

/** The scene bar along the top of the page. */
export function makeNav() {
  let element = null;
  const KEY = "wodx.sceneBarCollapsed";
  let collapsed = false;
  try { collapsed = globalThis.localStorage?.getItem(KEY) === "1"; } catch { /* no saved choice */ }
  const api = {
    rendered: false,
    get element() { return element; },
    render() {
      if ( typeof document === "undefined" || !document.body || !globalThis.game?.scenes ) return api;
      if ( !element ) {
        element = document.createElement("nav");
        element.id = "navigation";
        element.setAttribute("aria-label", "Scenes");
        document.body.append(element);
        element.addEventListener("click", onClick);
        // The mouse wheel scrolls the row of scenes sideways
        element.addEventListener("wheel", ev => {
          const list = ev.target.closest(".scene-list");
          if ( !list || !ev.deltaY || Math.abs(ev.deltaX) > Math.abs(ev.deltaY) ) return;
          ev.preventDefault();
          list.scrollLeft += ev.deltaY;
        }, {passive: false});
        // A right-click on a scene: the scene choices and what modules add (getSceneContextOptions)
        new ContextMenu(element, "[data-scene-id]", () => sceneNavigationOptions(api));
      }
      const scenes = game.scenes.filter(s => s._source.navigation !== false).sort((a, b) => (a._source.navOrder ?? 0) - (b._source.navOrder ?? 0) || a.name.localeCompare(b.name));
      const viewed = globalThis.canvas?.scene;
      // One row that scrolls sideways, so a world with many scenes never covers the map; it folds away to the scene on screen
      element.classList.toggle("collapsed", collapsed);
      element.innerHTML = `<button type="button" class="scene-toggle" title="${collapsed ? "Show the scenes" : "Fold the scenes away"}" aria-expanded="${!collapsed}"><i class="fa-solid fa-chevron-${collapsed ? "right" : "left"}"></i> Scenes (${scenes.length})</button>
        ${collapsed && viewed ? `<span class="scene-current">${escapeHTML(viewed._source.navName || viewed.name)}</span>` : ""}
        <ol class="scene-list">${scenes.map(s => `<li class="scene${s === viewed ? " view" : ""}${s.active ? " active" : ""}" data-scene-id="${s.id}" data-entry-id="${s.id}" data-document-id="${s.id}" title="${s === viewed ? "On screen" : "Show this scene"}">${s.active ? '<i class="fa-solid fa-star" aria-label="active"></i> ' : ""}${escapeHTML(s._source.navName || s.name)}</li>`).join("")}</ol>
        ${game.user.isGM ? `<button type="button" class="scene-new" title="A new scene"><i class="fa-solid fa-plus"></i> Scene</button>` : ""}
        ${viewed && game.user.isGM ? `<button type="button" class="scene-config" title="This scene's settings"><i class="fa-solid fa-gear"></i></button>` : ""}
        ${viewed && game.user.isGM && !viewed.active ? `<button type="button" class="scene-activate" title="Make this the scene the players see"><i class="fa-solid fa-star"></i></button>` : ""}`;
      element.querySelector(".scene.view")?.scrollIntoView?.({block: "nearest", inline: "nearest"});
      api.rendered = true;
      globalThis.Hooks.callAll("renderSceneNavigation", api, element, {});
      return api;
    }
  };
  async function onClick(ev) {
    const li = ev.target.closest("[data-scene-id]");
    if ( li ) return game.scenes.get(li.dataset.sceneId)?.view();
    if ( ev.target.closest(".scene-toggle") ) {
      collapsed = !collapsed;
      try { globalThis.localStorage?.setItem(KEY, collapsed ? "1" : "0"); } catch { /* kept for this run only */ }
      return api.render();
    }
    if ( ev.target.closest(".scene-new") ) {
      const s = await Scene.create({name: `Scene ${game.scenes.size + 1}`});
      return s?.sheet?.render(true);
    }
    if ( ev.target.closest(".scene-config") ) return globalThis.canvas?.scene?.sheet?.render(true);
    if ( ev.target.closest(".scene-activate") ) return globalThis.canvas?.scene?.activate();
  }
  return api;
}

/** One input for a schema field: choices give a list, numbers a number box, booleans a tick box, lists a line of text. */
function fieldInput(name, f, value) {
  const label = f.options?.label ?? f.label ?? name;
  const hint = f.options?.hint ?? f.hint;
  const id = `bf-${name}`;
  let input;
  const choices = typeof f.choices === "function" ? f.choices() : f.choices;
  if ( choices ) {
    const opts = Array.isArray(choices) ? choices.map(c => [c, c]) : Object.entries(choices).map(([k, v]) => [k, typeof v === "string" ? v : (v?.label ?? k)]);
    input = `<select name="${name}" id="${id}">${opts.map(([k, l]) => `<option value="${escapeHTML(k)}"${String(value) === String(k) ? " selected" : ""}>${escapeHTML(l)}</option>`).join("")}</select>`;
  } else if ( f.constructor.name === "BooleanField" ) input = `<input type="checkbox" name="${name}" id="${id}"${value ? " checked" : ""}>`;
  else if ( f.constructor.name === "NumberField" ) input = `<input type="number" name="${name}" id="${id}" value="${escapeHTML(value ?? "")}" step="any">`;
  else if ( f.element ) input = `<input type="text" name="${name}" id="${id}" data-list="1" value="${escapeHTML([...(value ?? [])].join(", "))}">`;
  else if ( f.fields ) return "";
  else input = `<input type="text" name="${name}" id="${id}" value="${escapeHTML(value ?? "")}">`;
  return `<div class="form-group"><label for="${id}">${escapeHTML(label)}</label>${input}</div>${hint ? `<p class="hint">${escapeHTML(hint)}</p>` : ""}`;
}

export class RegionBehaviorConfig extends DocumentSheetV2 {
  static DEFAULT_OPTIONS = {classes: ["region-behavior-config", "standard-form"], position: {width: 480}, window: {resizable: true},
    form: {submitOnChange: false, closeOnSubmit: true}};
  get title() { return `Behaviour: ${this.document.name || CONFIG.RegionBehavior.typeLabels?.[this.document.type] || this.document.type}`; }
  async _renderHTML() {
    const d = this.document;
    const Model = CONFIG.RegionBehavior.dataModels?.[d.type];
    const sys = d._source.system ?? {};
    const root = document.createElement("div");
    const rows = Model ? Object.entries(Model.schema.fields).map(([k, f]) => fieldInput(k, f, sys[k])).join("") : "<p>This kind of behaviour is not registered.</p>";
    root.innerHTML = `${field("Name", "name", d._source.name)}${field("Switched off", "disabled", "", "checkbox", d._source.disabled ? "checked" : "")}
      <fieldset><legend>${escapeHTML(CONFIG.RegionBehavior.typeLabels?.[d.type] ?? d.type)}</legend>${rows.replace(/name="(?!name"|disabled")/g, 'name="system.')}</fieldset>
      <footer class="form-footer"><button type="submit"><i class="fa-solid fa-floppy-disk"></i> Save</button></footer>`;
    return root;
  }
  _prepareSubmitData(event, form, formData) {
    const d = super._prepareSubmitData(event, form, formData);
    d.disabled = !!form.querySelector('[name="disabled"]')?.checked;
    const Model = CONFIG.RegionBehavior.dataModels?.[this.document.type];
    d.system ??= {};
    for ( const [k, f] of Object.entries(Model?.schema.fields ?? {}) ) {
      const el = form.querySelector(`[name="system.${k}"]`);
      if ( !el ) continue;
      if ( el.type === "checkbox" ) d.system[k] = el.checked;
      else if ( el.dataset.list ) d.system[k] = el.value.split(",").map(v => v.trim()).filter(Boolean);
      else if ( el.type === "number" ) d.system[k] = el.value === "" ? null : Number(el.value);
    }
    return d;
  }
}

export class RegionConfig extends DocumentSheetV2 {
  static DEFAULT_OPTIONS = {classes: ["region-config", "standard-form"], position: {width: 480}, window: {resizable: true},
    form: {submitOnChange: false, closeOnSubmit: false}};
  get title() { return `Region: ${this.document.name}`; }
  async _renderHTML() {
    const d = this.document._source;
    const V = CONST.REGION_VISIBILITY;
    const types = Object.keys(CONFIG.RegionBehavior.dataModels ?? {}).map(t => [t, CONFIG.RegionBehavior.typeLabels?.[t] ?? t]).sort((a, b) => a[1].localeCompare(b[1]));
    const root = document.createElement("div");
    root.innerHTML = `${field("Name", "name", d.name)}${field("Colour", "color", d.color)}
      <div class="form-group"><label>Who sees it</label><select name="visibility">
        <option value="${V.LAYER}"${d.visibility === V.LAYER ? " selected" : ""}>The Storyteller, with the region tools out</option>
        <option value="${V.GAMEMASTER}"${d.visibility === V.GAMEMASTER ? " selected" : ""}>The Storyteller, always</option>
        <option value="${V.ALWAYS}"${d.visibility === V.ALWAYS ? " selected" : ""}>Everyone</option></select></div>
      <h3>Behaviours</h3>
      <ol class="region-behaviors">${this.document.behaviors.contents.map(b => `<li data-behavior-id="${b.id}" class="${b._source.disabled ? "disabled" : ""}">
        <span class="behavior-name">${escapeHTML(b.name || CONFIG.RegionBehavior.typeLabels?.[b.type] || b.type)}</span>
        <button type="button" data-do="edit" title="Open"><i class="fa-solid fa-pen"></i></button>
        <button type="button" data-do="toggle" title="${b._source.disabled ? "Switch on" : "Switch off"}"><i class="fa-solid fa-power-off"></i></button>
        <button type="button" data-do="remove" title="Remove"><i class="fa-solid fa-trash"></i></button></li>`).join("") || "<li class=\"none\">None yet.</li>"}</ol>
      <div class="form-group"><select class="new-behavior-type">${types.map(([t, l]) => `<option value="${escapeHTML(t)}">${escapeHTML(l)}</option>`).join("")}</select>
        <button type="button" data-do="add"><i class="fa-solid fa-plus"></i> Add</button></div>
      <footer class="form-footer"><button type="submit"><i class="fa-solid fa-floppy-disk"></i> Save</button></footer>`;
    return root;
  }
  _onRender() {
    this.element.addEventListener("click", async ev => {
      const btn = ev.target.closest("[data-do]");
      if ( !btn ) return;
      const id = btn.closest("[data-behavior-id]")?.dataset.behaviorId;
      const b = id ? this.document.behaviors.get(id) : null;
      switch ( btn.dataset.do ) {
        case "add": {
          const type = this.element.querySelector(".new-behavior-type")?.value;
          if ( !type ) return;
          const [made] = await this.document.createEmbeddedDocuments("RegionBehavior", [{type, name: CONFIG.RegionBehavior.typeLabels?.[type] ?? type}]);
          made?.sheet?.render(true);
          break;
        }
        case "edit": b?.sheet?.render(true); break;
        case "toggle": await b?.update({disabled: !b._source.disabled}); break;
        case "remove": await b?.delete(); break;
      }
      this.render();
    });
  }
  _prepareSubmitData(event, form, formData) {
    const d = super._prepareSubmitData(event, form, formData);
    d.visibility = Number(d.visibility);
    return d;
  }
}
