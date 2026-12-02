/**
 * The file picker for the WoDX stand-in, as Foundry's documented FilePicker: a window that walks the folders the app
 * serves (the world's, the app's own files folder and, read only, the Foundry data folder), shows the files of the
 * type asked for (pictures, sounds, videos, or any), and gives the chosen path to its callback or to the field it was
 * opened for. Files can be uploaded and folders made, but only in the world's folder or the app's own files folder
 * (main.js enforces that); FilePicker.upload and FilePicker.createDirectory do the same for modules.
 * A button with class "file-picker" and data-target (the field's name) and data-type opens it for that field.
 * Written for WoDX from Foundry's documented API; no Foundry source, styles or art were used.
 */
import {ApplicationV2} from "./apps.mjs";
import {escapeHTML} from "./utils.mjs";

const EXT = {
  image: [".webp", ".png", ".jpg", ".jpeg", ".gif", ".svg", ".avif"],
  audio: [".ogg", ".oga", ".mp3", ".wav", ".m4a", ".flac", ".webm"],
  video: [".webm", ".mp4", ".m4v"],
  text: [".txt", ".md", ".json", ".csv"]
};
EXT.imagevideo = [...EXT.image, ...EXT.video];
const fileApi = () => globalThis.wodxFile ?? globalThis.window?.wodxFile ?? null;
const decode = p => { try { return decodeURI(p); } catch { return p; } };
const nameOf = p => decode(String(p).split("/").pop());

export class FilePicker extends ApplicationV2 {
  static DEFAULT_OPTIONS = {classes: ["filepicker"], window: {resizable: true}, position: {width: 560, height: 600}};
  static get implementation() { return globalThis.CONFIG?.ux?.FilePicker ?? FilePicker; }

  /**
   * @param {object} [options]  {type: "image"|"audio"|"video"|"imagevideo"|"text"|"folder"|"any", current, callback(path, picker), field}
   */
  constructor(options = {}) {
    super(options);
    this.type = options.type ?? "any";
    this.callback = options.callback ?? null;
    this.field = options.field ?? null;
    const current = String(options.current ?? "");
    this.request = current;
    // Open in the folder of the current file (or the current folder)
    this.target = this.type === "folder" ? current : current.split("/").slice(0, -1).join("/");
    this.selected = this.type === "folder" ? current : current;
    this.result = {target: this.target, dirs: [], files: []};
    this._filter = "";
  }
  get title() { return this.type === "folder" ? "Choose a folder" : "Choose a file"; }
  get extensions() { return EXT[this.type] ?? null; }

  /** The files and folders in a folder (Foundry's FilePicker.browse); extensions narrow the files. */
  static async browse(source = "data", target = "", options = {}) {
    const list = fileApi()?.list;
    if ( !list ) return {target, files: [], dirs: []};
    const r = await list(String(target ?? ""));
    const ext = options.extensions;
    return {...r, files: ext?.length ? r.files.filter(f => ext.some(e => f.toLowerCase().endsWith(e.toLowerCase()))) : r.files};
  }

  /**
   * Upload a file into a folder (Foundry's FilePicker.upload): the world's folder or the app's own files folder only.
   * Resolves to {status, path, message}; with notify false no notice is shown.
   */
  static async upload(source, path, file, body = {}, {notify = true} = {}) {
    const api = fileApi();
    if ( !api?.upload || !file ) { if ( notify ) globalThis.ui?.notifications?.warn("Files cannot be uploaded here."); return false; }
    const data = new Uint8Array(await file.arrayBuffer());
    const r = await api.upload({target: String(path ?? ""), name: file.name, data});
    if ( r?.status !== "success" ) { if ( notify !== false ) globalThis.ui?.notifications?.error(r?.message ?? "The file could not be saved."); return r ?? false; }
    if ( notify ) globalThis.ui?.notifications?.info(r.message);
    return r;
  }

  /** Make a folder (Foundry's FilePicker.createDirectory); it fails when the folder is there already, as Foundry's does. */
  static async createDirectory(source, target, options = {}) {
    const api = fileApi();
    if ( !api?.mkdir ) throw new Error("Folders cannot be made here.");
    const r = await api.mkdir(String(target ?? ""));
    // Worded as Foundry's (Node's) error, which modules test for "exists"
    if ( r?.status === "exists" ) throw new Error(`EEXIST: file already exists, mkdir '${target}'`);
    if ( r?.status !== "success" ) throw new Error(r?.message ?? `The folder ${target} could not be made.`);
    return target;
  }

  /** Open a picker for a button that names the field it fills (data-target) and the kind of file (data-type). */
  static fromButton(button) {
    const form = button.closest("form, .window-content, .application") ?? document;
    const field = form.querySelector(`[name="${CSS.escape(button.dataset.target)}"]`);
    return new FilePicker.implementation({type: button.dataset.type ?? "any", current: field?.value ?? "", field, button,
      callback: path => { if ( field ) { field.value = path; field.dispatchEvent(new Event("change", {bubbles: true})); } }});
  }

  async browse(target = this.target) {
    this.target = String(target ?? "").replace(/^\/+|\/+$/g, "");
    this.result = await FilePicker.browse("data", this.target, {extensions: this.extensions ?? undefined});
    return this.render();
  }

  async _prepareContext() {
    if ( !this._browsed ) { this._browsed = true; this.result = await FilePicker.browse("data", this.target, {extensions: this.extensions ?? undefined}); }
    return {};
  }

  async _renderHTML() {
    const root = document.createElement("div");
    root.className = "filepicker-body";
    const parts = this.target ? this.target.split("/") : [];
    const crumbs = [`<a data-path="">Data</a>`, ...parts.map((p, i) => `<a data-path="${escapeHTML(parts.slice(0, i + 1).join("/"))}">${escapeHTML(decode(p))}</a>`)].join(" / ");
    const q = this._filter.toLowerCase();
    const dirs = (this.result.dirs ?? []).filter(d => !q || nameOf(d).toLowerCase().includes(q));
    const files = this.type === "folder" ? [] : (this.result.files ?? []).filter(f => !q || nameOf(f).toLowerCase().includes(q));
    const isPic = f => EXT.image.some(e => f.toLowerCase().endsWith(e));
    root.innerHTML = `<nav class="filepicker-path">${crumbs}${this.target ? ` <a class="up" data-path="${escapeHTML(parts.slice(0, -1).join("/"))}" aria-label="Up a folder"><i class="fa-solid fa-level-up-alt"></i></a>` : ""}</nav>
      <input type="search" name="filter" value="${escapeHTML(this._filter)}" placeholder="Filter" aria-label="Filter">
      <ol class="filepicker-list">
        ${dirs.map(d => `<li class="dir" data-path="${escapeHTML(d)}"><i class="fa-solid fa-folder"></i> ${escapeHTML(nameOf(d))}</li>`).join("")}
        ${files.map(f => `<li class="file${f === this.selected ? " selected" : ""}" data-path="${escapeHTML(f)}">${isPic(f) ? `<img src="/${escapeHTML(f)}" alt="" loading="lazy">` : `<i class="fa-solid fa-file"></i>`} ${escapeHTML(nameOf(f))}</li>`).join("")}
        ${!dirs.length && !files.length ? `<li class="empty">Nothing here.</li>` : ""}
      </ol>
      <footer class="filepicker-footer">
        <div class="filepicker-make">
          <label class="button upload"><i class="fa-solid fa-upload"></i> Upload<input type="file" name="upload" hidden${this.extensions ? ` accept="${escapeHTML(this.extensions.join(","))}"` : ""}></label>
          <button type="button" data-action="newFolder"><i class="fa-solid fa-folder-plus"></i> New folder</button>
        </div>
        <input type="text" name="file" value="${escapeHTML(this.selected ?? "")}" aria-label="Chosen path">
        <button type="button" class="default" data-action="choose"><i class="fa-solid fa-check"></i> ${this.type === "folder" ? "Choose this folder" : "Choose"}</button>
      </footer>`;
    return root;
  }
  _replaceHTML(result, content) { content.replaceChildren(result); }

  _onRender() {
    const el = this.element;
    if ( !el || el.dataset.pickerWired ) return;
    el.dataset.pickerWired = "1";
    el.addEventListener("click", async ev => {
      const nav = ev.target.closest("[data-path]");
      if ( nav && (nav.tagName === "A" || nav.classList.contains("dir")) ) { ev.preventDefault(); this.selected = this.type === "folder" ? nav.dataset.path : this.selected; return this.browse(nav.dataset.path); }
      const file = ev.target.closest("li.file");
      if ( file ) {
        this.selected = file.dataset.path;
        el.querySelector('[name="file"]').value = this.selected;
        for ( const li of el.querySelectorAll("li.file") ) li.classList.toggle("selected", li === file);
        if ( ev.detail >= 2 ) return this._choose();
        return;
      }
      const act = ev.target.closest("[data-action]")?.dataset.action;
      if ( act === "choose" ) return this._choose();
      if ( act === "newFolder" ) return this._newFolder();
    });
    el.addEventListener("input", ev => {
      if ( ev.target.name !== "filter" ) return;
      this._filter = ev.target.value;
      clearTimeout(this._ft);
      this._ft = setTimeout(async () => { await this.render(); const box = this.element?.querySelector('[name="filter"]'); box?.focus(); box?.setSelectionRange(box.value.length, box.value.length); }, 150);
    });
    el.addEventListener("change", async ev => {
      if ( ev.target.name !== "upload" || !ev.target.files?.[0] ) return;
      const r = await FilePicker.upload("data", this.target, ev.target.files[0], {}, {notify: true});
      if ( r?.status === "success" ) { this.selected = r.path; await this.browse(this.target); }
    });
  }

  async _choose() {
    // Once only: a triple click or two quick presses of Choose do not call back twice
    if ( this._chosen ) return;
    const path = this.type === "folder" ? this.target : (this.element?.querySelector('[name="file"]')?.value || this.selected);
    if ( !path ) return;
    this._chosen = true;
    await this.callback?.(path, this);
    return this.close();
  }

  async _newFolder() {
    const got = await globalThis.foundry.applications.api.DialogV2.input({window: {title: "New folder"}, rejectClose: false, ok: {label: "Make folder"},
      content: `<div class="form-group"><label>Name</label><input type="text" name="name" autofocus></div>`});
    const name = String(got?.name ?? "").trim().replace(/[\\/:*?"<>|]+/g, "-");
    if ( !name ) return;
    const target = this.target ? `${this.target}/${encodeURIComponent(name)}` : encodeURIComponent(name);
    try { await FilePicker.createDirectory("data", target); await this.browse(target); }
    catch (err) { globalThis.ui?.notifications?.warn(String(err.message).startsWith("EEXIST") ? "That folder is there already." : err.message); }
  }
}

/** A browse button for a form field (the settings windows use it). */
export const pickerButton = (name, type = "any") =>
  `<button type="button" class="file-picker" data-type="${escapeHTML(type)}" data-target="${escapeHTML(name)}" data-tooltip="Browse" aria-label="Browse for a file"><i class="fa-solid fa-file-import"></i></button>`;

/** Any button with class file-picker opens a picker for its field. */
export function wireFilePickerButtons() {
  if ( typeof document === "undefined" ) return;
  document.addEventListener("click", ev => {
    const b = ev.target.closest?.("button.file-picker[data-target]");
    if ( !b ) return;
    ev.preventDefault();
    FilePicker.fromButton(b).render({force: true});
  });
}
