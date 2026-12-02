/**
 * The scene bar and the scene and token settings windows for the WoDX stand-in. ui.nav shows the world's scenes along
 * the top (the one on screen marked, the active one starred); a click shows that scene, and the Storyteller can make a
 * new scene or open a scene's settings. SceneConfig edits a scene's name, picture, size, padding and grid; "Fit to
 * picture" reads the picture's size. TokenConfig edits a token's name, picture, size, disposition, link and hidden
 * state. Pictures are named by path (the world folder, wodx-assets or a module's folder): the app has no file
 * picker yet. Written for WoDX from Foundry's documented API; no Foundry source was used.
 */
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
      <footer class="form-footer"><button type="submit"><i class="fa-solid fa-floppy-disk"></i> Save</button></footer>`;
    return root;
  }
  _prepareSubmitData(event, form, formData) {
    const d = super._prepareSubmitData(event, form, formData);
    for ( const k of ["actorLink", "hidden"] ) d[k] = !!form.querySelector(`[name="${k}"]`)?.checked;
    for ( const k of ["width", "height", "disposition"] ) d[k] = Number(d[k]);
    return d;
  }
}

/** The scene bar along the top of the page. */
export function makeNav() {
  let element = null;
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
        element.addEventListener("contextmenu", ev => {
          const li = ev.target.closest("[data-scene-id]");
          if ( !li || !game.user.isGM ) return;
          ev.preventDefault();
          game.scenes.get(li.dataset.sceneId)?.sheet?.render(true);
        });
      }
      const scenes = game.scenes.filter(s => s._source.navigation !== false).sort((a, b) => (a._source.navOrder ?? 0) - (b._source.navOrder ?? 0) || a.name.localeCompare(b.name));
      const viewed = globalThis.canvas?.scene;
      element.innerHTML = `<ol class="scene-list">${scenes.map(s => `<li class="scene${s === viewed ? " view" : ""}${s.active ? " active" : ""}" data-scene-id="${s.id}" title="${s === viewed ? "On screen" : "Show this scene"}">${s.active ? '<i class="fa-solid fa-star" aria-label="active"></i> ' : ""}${escapeHTML(s._source.navName || s.name)}</li>`).join("")}</ol>
        ${game.user.isGM ? `<button type="button" class="scene-new" title="A new scene"><i class="fa-solid fa-plus"></i> Scene</button>` : ""}
        ${viewed && game.user.isGM ? `<button type="button" class="scene-config" title="This scene's settings"><i class="fa-solid fa-gear"></i></button>` : ""}
        ${viewed && game.user.isGM && !viewed.active ? `<button type="button" class="scene-activate" title="Make this the scene the players see"><i class="fa-solid fa-star"></i></button>` : ""}`;
      api.rendered = true;
      globalThis.Hooks.callAll("renderSceneNavigation", api, element, {});
      return api;
    }
  };
  async function onClick(ev) {
    const li = ev.target.closest("[data-scene-id]");
    if ( li ) return game.scenes.get(li.dataset.sceneId)?.view();
    if ( ev.target.closest(".scene-new") ) {
      const s = await Scene.create({name: `Scene ${game.scenes.size + 1}`});
      return s?.sheet?.render(true);
    }
    if ( ev.target.closest(".scene-config") ) return globalThis.canvas?.scene?.sheet?.render(true);
    if ( ev.target.closest(".scene-activate") ) return globalThis.canvas?.scene?.activate();
  }
  return api;
}
