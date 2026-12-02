/**
 * The sidebar for the WoDX stand-in, as Foundry's documented one: a column of tabs on the right (chat, scenes, actors,
 * items, journal, roll tables, cards, macros, playlists, compendium packs, settings), each tab its own application
 * (ui.chat, ui.actors, ui.items...). ui.sidebar changes tab (changeTab, activeTab, tabGroups.primary) and folds away
 * (expand, collapse), firing changeSidebarTab and collapseSidebar.
 *
 * A directory lists its world documents in their folders (made, nested, sorted, folded), with a search box, buttons to
 * make a document or a folder, a click that opens a document's sheet, drag and drop (onto a sheet, the map or another
 * folder) and a right-click menu whose entries modules add through get<Document>ContextOptions (and the older
 * get<Directory>EntryContext). The compendium tab lists every pack, the system's read-only ones too, and opens each
 * in its own window. The settings tab carries the buttons Foundry's does (settings, controls, modules, tours).
 *
 * Written for WoDX from Foundry's documented API; no Foundry source, styles or art were used.
 */
import {ApplicationV2, DialogV2, instances} from "./apps.mjs";
import {ContextMenu} from "./context-menu.mjs";
import {escapeHTML, deepClone} from "./utils.mjs";

const localize = s => globalThis.game?.i18n?.localize?.(s) ?? s;
const hooks = () => globalThis.Hooks;
const isGM = () => !!globalThis.game?.user?.isGM;

/** The tabs, in Foundry's order. */
export const SIDEBAR_TABS = [
  {id: "chat", icon: "fa-solid fa-comments", label: "Chat"},
  {id: "combat", icon: "fa-solid fa-hand-fist", label: "Combat Encounters"},
  {id: "scenes", icon: "fa-solid fa-map", label: "Scenes", documentName: "Scene", collection: "scenes"},
  {id: "actors", icon: "fa-solid fa-user", label: "Actors", documentName: "Actor", collection: "actors"},
  {id: "items", icon: "fa-solid fa-suitcase", label: "Items", documentName: "Item", collection: "items"},
  {id: "journal", icon: "fa-solid fa-book-open", label: "Journal", documentName: "JournalEntry", collection: "journal"},
  {id: "tables", icon: "fa-solid fa-table-list", label: "Roll Tables", documentName: "RollTable", collection: "tables"},
  {id: "cards", icon: "fa-solid fa-id-badge", label: "Card Stacks", documentName: "Cards", collection: "cards"},
  {id: "macros", icon: "fa-solid fa-code", label: "Macros", documentName: "Macro", collection: "macros"},
  {id: "playlists", icon: "fa-solid fa-music", label: "Playlists", documentName: "Playlist", collection: "playlists"},
  {id: "compendium", icon: "fa-solid fa-book-atlas", label: "Compendium Packs"},
  {id: "settings", icon: "fa-solid fa-gears", label: "Settings"}
];

/* ------------------------------------------------------------------ */
/*  The tab applications                                               */
/* ------------------------------------------------------------------ */

/** One tab of the sidebar: drawn into its section of the sidebar, without a window frame. */
export class AbstractSidebarTab extends ApplicationV2 {
  static DEFAULT_OPTIONS = {classes: ["tab", "sidebar-tab"], tag: "section", window: {frame: false, positioned: false}};
  static tabName = "";
  get tabName() { return this.constructor.tabName; }
  get active() { return this.isPopout || globalThis.ui?.sidebar?.activeTab === this.tabName; }
  get id() { return this.isPopout ? `${this.tabName}-popout` : this.tabName; }
  /** A tab drawn in its own window (Foundry's pop-out), not in the sidebar. */
  get isPopout() { return !!this.options.popOut; }
  get title() { return this.isPopout ? localize(SIDEBAR_TABS.find(t => t.id === this.tabName)?.label ?? this.tabName) : super.title; }

  /** The same tab in a window of its own, beside the sidebar. */
  static popOut(tabName) {
    const Cls = globalThis.ui?.[tabName]?.constructor;
    if ( !Cls || tabName === "chat" ) return null;
    const open = instances.get(`${tabName}-popout`);
    if ( open ) { open.bringToFront(); return open; }
    const app = new Cls({popOut: true, window: {frame: true, positioned: true, resizable: true}, position: {width: 320, height: 560}});
    app.render({force: true});
    return app;
  }

  _insertElement(element) {
    if ( this.isPopout ) return super._insertElement(element);
    // Always into the sidebar's content: another element with the same id elsewhere on the page is not this tab
    const host = document.querySelector("#sidebar-content") ?? document.body;
    const existing = host.querySelector(`:scope > [id="${CSS.escape(element.id)}"]`);
    if ( existing && existing !== element ) existing.replaceWith(element);
    else host.append(element);
    element.dataset.tab = this.tabName;
    element.dataset.group = "primary";
    element.classList.toggle("active", this.active);
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    this._element?.classList.toggle("active", this.active);
    // Foundry 12's name for the hook every tab fires
    hooks()?.callAll("renderSidebarTab", this, this._element, context, options);
  }

  /** Bring this tab forward in the sidebar. */
  activate() { return globalThis.ui?.sidebar?.changeTab(this.tabName, "primary"); }

  /** A tab is part of the sidebar: closing it (as a loop over every open application does) leaves it in place. */
  async close(options = {}) { return this.isPopout ? super.close(options) : this; }

  /** The sidebar stays under the windows: a click in it does not raise it (a popped-out tab is a window like any). */
  bringToFront() { if ( this.isPopout ) super.bringToFront(); }
}

/** The document types a directory can make: the system's and the modules', as game.model lists them. */
function typesOf(documentName) {
  const model = globalThis.game?.model?.[documentName] ?? {};
  const types = Object.keys(model).filter(t => t !== "base");
  return types;
}

/** A world document's folder tree: [{folder, depth, children: [...], entries: [...]}] and the root's entries. */
function buildTree(documentName, docs, filter) {
  const folders = (globalThis.game?.folders?.contents ?? []).filter(f => f.type === documentName);
  const byParent = new Map();
  for ( const f of folders ) {
    const parent = f._source.folder ?? null;
    const key = parent && folders.some(x => x.id === parent) ? parent : null;
    if ( !byParent.has(key) ) byParent.set(key, []);
    byParent.get(key).push(f);
  }
  const sortBy = (list, mode) => list.sort(mode === "m"
    ? (a, b) => (a._source.sort ?? 0) - (b._source.sort ?? 0) || String(a.name).localeCompare(String(b.name))
    : (a, b) => String(a.name).localeCompare(String(b.name)));
  const docsIn = id => docs.filter(d => (d._source.folder ?? null) === id && (!filter || filter(d)));
  const node = (folder, depth) => {
    const children = sortBy([...(byParent.get(folder.id) ?? [])], "a").map(f => node(f, depth + 1)).filter(n => !filter || n.match);
    const entries = sortBy(docsIn(folder.id), folder._source.sorting ?? "a");
    const match = !filter || entries.length > 0 || children.length > 0 || filter(folder);
    return {folder, depth, children, entries, match};
  };
  const rootMode = globalThis.ui?.sidebar?.sortModes?.[documentName] ?? "a";
  const knownFolder = id => folders.some(f => f.id === id);
  const rootEntries = sortBy(docs.filter(d => (!d._source.folder || !knownFolder(d._source.folder)) && (!filter || filter(d))), rootMode);
  const roots = sortBy([...(byParent.get(null) ?? [])], "a").map(f => node(f, 1)).filter(n => !filter || n.match);
  return {roots, rootEntries};
}

/** Folders the person has opened, by directory then id, kept for the session (Foundry's game.folders._expanded). */
const openFolders = new Map();
const expandedOf = name => { if ( !openFolders.has(name) ) openFolders.set(name, new Set()); return openFolders.get(name); };

/**
 * A directory of one kind of world document (Foundry's DocumentDirectory): folders, entries, search, buttons to make
 * documents and folders, drag and drop, and the right-click menus.
 */
export class DocumentDirectory extends AbstractSidebarTab {
  static documentName = "";
  static DEFAULT_OPTIONS = {classes: ["directory"]};

  get documentName() { return this.constructor.documentName; }
  get collection() { return globalThis.game?.collections?.get(this.documentName); }
  get documentClass() { return globalThis.CONFIG?.[this.documentName]?.documentClass; }

  async _renderHTML() {
    const name = this.documentName, label = localize(SIDEBAR_TABS.find(t => t.id === this.tabName)?.label ?? name);
    const q = (this._query ?? "").trim().toLowerCase();
    const filter = q ? d => String(d.name ?? "").toLowerCase().includes(q) : null;
    const docs = (this.collection?.contents ?? []).filter(d => d.visible !== false);
    const {roots, rootEntries} = buildTree(name, docs, filter);
    const entryHTML = d => this._entryHTML(d) ?? defaultEntry(d);
    const defaultEntry = d => {
      const img = d.img ?? d._source.img ?? d._source.thumb ?? null;
      const pic = img ? `<img class="thumbnail" src="${escapeHTML(img)}" alt="" loading="lazy">` : "";
      const nav = name === "Scene" && d.active ? ` <i class="fa-solid fa-star" aria-label="active"></i>` : "";
      return `<li class="directory-item document entry" data-entry-id="${d.id}" data-document-id="${d.id}" data-uuid="${escapeHTML(d.uuid)}" draggable="true">${pic}<a class="entry-name">${escapeHTML(d.name ?? "")}${nav}</a></li>`;
    };
    const folderHTML = n => {
      const open = q ? true : expandedOf(name).has(n.folder.id);
      const color = n.folder._source.color ? ` style="border-left: 4px solid ${escapeHTML(n.folder._source.color)}"` : "";
      return `<li class="directory-item folder${open ? "" : " collapsed"}" data-folder-id="${n.folder.id}" data-uuid="${escapeHTML(n.folder.uuid)}" data-depth="${n.depth}"${color}>
        <header class="folder-header" draggable="true"><i class="fa-solid fa-folder${open ? "-open" : ""}"></i> <span class="folder-name">${escapeHTML(n.folder.name)}</span>
          ${isGM() && n.depth < 4 ? `<a class="create-folder" data-action="createSubfolder" data-tooltip="A folder inside this one" aria-label="New folder inside"><i class="fa-solid fa-folder-plus"></i></a>` : ""}
          ${isGM() ? `<a class="create-entry" data-action="createInFolder" data-tooltip="A new ${escapeHTML(localize(name))} here" aria-label="New entry here"><i class="fa-solid fa-plus"></i></a>` : ""}</header>
        <ol class="subdirectory">${n.children.map(folderHTML).join("")}${n.entries.map(entryHTML).join("")}</ol></li>`;
    };
    const sortMode = globalThis.ui?.sidebar?.sortModes?.[name] ?? "a";
    const canMake = isGM() || this.documentClass?.canUserCreate?.(globalThis.game?.user);
    return `<header class="directory-header">
        <div class="header-actions action-buttons flexrow">
          ${canMake ? `<button type="button" class="create-entry" data-action="createEntry"><i class="fa-solid fa-plus"></i> Create ${escapeHTML(localize(name))}</button>` : ""}
          ${isGM() ? `<button type="button" class="create-folder" data-action="createFolder"><i class="fa-solid fa-folder-plus"></i> Folder</button>` : ""}
        </div>
        <div class="header-search flexrow">
          <input type="search" name="search" value="${escapeHTML(this._query ?? "")}" placeholder="Search ${escapeHTML(label)}" autocomplete="off" aria-label="Search ${escapeHTML(label)}">
          <a class="header-control" data-action="toggleSort" data-tooltip="${sortMode === "a" ? "Sorted by name: click for manual order" : "Manual order: click to sort by name"}" aria-label="Sort"><i class="fa-solid ${sortMode === "a" ? "fa-arrow-down-a-z" : "fa-arrow-down-short-wide"}"></i></a>
          <a class="header-control" data-action="collapseFolders" data-tooltip="Fold every folder" aria-label="Fold every folder"><i class="fa-solid fa-folder-tree"></i></a>
        </div>
      </header>${this._extraHeaderHTML()}
      <ol class="directory-list">${roots.map(folderHTML).join("")}${rootEntries.map(entryHTML).join("")}</ol>
      ${!roots.length && !rootEntries.length ? `<p class="empty">${q ? "Nothing matches." : `No ${escapeHTML(label)} yet.`}</p>` : ""}`;
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const el = this._element;
    if ( !el || el.dataset.wired ) return;
    el.dataset.wired = "1";
    el.addEventListener("input", ev => {
      if ( ev.target.name !== "search" ) return;
      this._query = ev.target.value;
      clearTimeout(this._searchTimer);
      this._searchTimer = setTimeout(async () => {
        const pos = ev.target.selectionStart;
        await this.render();
        const box = this._element?.querySelector("input[name=search]");
        if ( box ) { box.focus(); try { box.setSelectionRange(pos, pos); } catch { /* search boxes may not allow it */ } }
      }, 150);
    });
    el.addEventListener("click", ev => {
      const a = ev.target.closest("[data-action]");
      if ( a && el.contains(a) ) return this._onAction(ev, a);
      const header = ev.target.closest(".folder-header");
      if ( header ) return this._toggleFolder(header.closest(".folder").dataset.folderId);
      const entry = ev.target.closest(".document[data-entry-id]");
      if ( entry ) return this._onClickEntry(ev, entry);
    });
    el.addEventListener("dragstart", ev => {
      const li = ev.target.closest("[data-uuid]");
      if ( !li ) return;
      const isFolder = li.classList.contains("folder") || ev.target.closest(".folder-header");
      const data = isFolder ? {type: "Folder", uuid: li.closest(".folder").dataset.uuid, documentName: this.documentName}
        : {type: this.documentName, uuid: li.dataset.uuid};
      ev.dataTransfer.setData("text/plain", JSON.stringify(data));
      hooks()?.callAll("dragDirectoryEntry", this, data);
    });
    el.addEventListener("dragover", ev => { if ( ev.target.closest(".folder, .directory-list") ) ev.preventDefault(); });
    el.addEventListener("drop", ev => this._onDrop(ev));
    // The entries are read when a menu opens, so a module that adds its hook late still shows
    this._entryMenu = new ContextMenu(el, ".document[data-entry-id]", () => this._getEntryContextOptions(), {});
    this._folderMenu = new ContextMenu(el, ".folder-header", () => this._getFolderContextOptions(), {});
  }

  /** A directory of its own kind may draw an entry its way (null: the usual row). */
  _entryHTML(_doc) { return null; }
  /** What a directory of its own kind shows under the header (the playlists' volume sliders). */
  _extraHeaderHTML() { return ""; }

  /** A click on an entry opens its sheet (Foundry's directories do the same). */
  async _onClickEntry(event, li) {
    event.preventDefault();
    const doc = this.collection?.get(li.dataset.entryId);
    return doc?.sheet?.render(true);
  }

  async _onAction(event, a) {
    event.preventDefault();
    event.stopPropagation();
    const folderId = a.closest(".folder")?.dataset.folderId ?? null;
    switch ( a.dataset.action ) {
      case "createEntry": return this.createEntry();
      case "createInFolder": return this.createEntry({folder: folderId});
      case "createFolder": return this.createFolder();
      case "createSubfolder": return this.createFolder({folder: folderId});
      case "toggleSort": {
        const ui = globalThis.ui?.sidebar;
        if ( ui ) ui.sortModes[this.documentName] = (ui.sortModes[this.documentName] ?? "a") === "a" ? "m" : "a";
        return this.render();
      }
      case "collapseFolders": expandedOf(this.documentName).clear(); return this.render();
    }
  }

  _toggleFolder(id) {
    const set = expandedOf(this.documentName);
    if ( set.has(id) ) set.delete(id); else set.add(id);
    return this.render();
  }

  /** Make a document here: its name and kind asked (Foundry's Document.createDialog). */
  async createEntry({folder = null} = {}) {
    const Cls = this.documentClass;
    if ( !Cls ) return null;
    if ( typeof Cls.createDialog === "function" && Cls.createDialog !== DocumentDirectory._defaultCreateDialog ) {
      return Cls.createDialog({folder}, {});
    }
    return DocumentDirectory._defaultCreateDialog.call(Cls, {folder});
  }

  /** The stand-in's create dialog for a kind of document: a name and, when the kind has types, a type. */
  static async _defaultCreateDialog(data = {}, {pack = null} = {}) {
    const name = this.documentName;
    const types = typesOf(name);
    const label = localize(name);
    const content = `<div class="form-group"><label>Name</label><input type="text" name="name" value="New ${escapeHTML(label)}" autofocus></div>`
      + (types.length ? `<div class="form-group"><label>Type</label><select name="type">${types.map(t => `<option value="${escapeHTML(t)}">${escapeHTML(localize(t.includes(".") ? t.split(".").pop() : t))}</option>`).join("")}</select></div>` : "");
    const got = await DialogV2.input({window: {title: `Create ${label}`}, content, rejectClose: false, ok: {label: `Create ${label}`}});
    if ( !got?.name ) return null;
    const doc = {...deepClone(data), name: got.name};
    if ( got.type ) doc.type = got.type;
    const made = await this.create(doc, {pack, renderSheet: true});
    made?.sheet?.render?.(true);
    return made;
  }

  async createFolder({folder = null} = {}) {
    const got = await DialogV2.input({window: {title: "Create Folder"}, rejectClose: false, ok: {label: "Create Folder"},
      content: `<div class="form-group"><label>Name</label><input type="text" name="name" value="New Folder" autofocus></div>`
        + `<div class="form-group"><label>Sort</label><select name="sorting"><option value="a">By name</option><option value="m">By hand</option></select></div>`});
    if ( !got?.name ) return null;
    const made = await globalThis.Folder.create({name: got.name, type: this.documentName, folder, sorting: got.sorting ?? "a"});
    if ( folder ) expandedOf(this.documentName).add(folder);
    if ( made ) expandedOf(this.documentName).add(made.id);
    return made;
  }

  /** A document or folder dropped on a folder (or the list) moves there. */
  async _onDrop(event) {
    const target = event.target.closest(".folder") ?? event.target.closest(".directory-list");
    if ( !target ) return;
    let data;
    try { data = JSON.parse(event.dataTransfer.getData("text/plain") || "{}"); } catch { return; }
    if ( !data?.uuid ) return;
    event.preventDefault();
    const doc = await globalThis.fromUuid(data.uuid);
    if ( !doc ) return;
    const folderId = target.classList.contains("folder") ? target.dataset.folderId : null;
    if ( data.type === "Folder" ) {
      if ( doc.type !== this.documentName || doc.id === folderId ) return;
      // Not into itself or a folder inside it: that would make a loop and hide both
      if ( folderId && isWithin(folderId, doc.id) ) {
        globalThis.ui?.notifications?.warn(`${doc.name} cannot go inside one of its own folders.`);
        return;
      }
      return doc.update({folder: folderId});
    }
    if ( doc.documentName !== this.documentName ) return;
    // A document from a pack comes into the world first
    if ( doc.pack ) {
      const made = await this.collection.importFromCompendium(doc.compendium, doc.id, {folder: folderId});
      return made;
    }
    if ( (doc._source.folder ?? null) !== folderId ) return doc.update({folder: folderId});
  }

  /** The entries' menu: the core entries, then what modules add (get<Document>ContextOptions, get<Directory>EntryContext). */
  _getEntryContextOptions() {
    const get = li => this.collection?.get(li?.dataset?.entryId ?? li?.[0]?.dataset?.entryId);
    const options = [
      {name: "Configure Sheet", icon: '<i class="fa-solid fa-gear"></i>', condition: li => isGM() && !!get(li),
        callback: li => { const doc = get(li); return new (globalThis.foundry.applications.apps.DocumentSheetConfig)({document: doc}).render({force: true}); }},
      {name: "Duplicate", icon: '<i class="fa-regular fa-copy"></i>', condition: () => isGM(),
        callback: li => { const d = get(li); if ( !d ) return; const data = d.toObject(); delete data._id; data.name = `${d.name} (Copy)`; return d.constructor.create(data); }},
      {name: "Delete", icon: '<i class="fa-solid fa-trash"></i>', condition: li => isGM() || !!get(li)?.isOwner,
        callback: li => { const d = get(li); return d && DocumentDirectory.confirmDelete(d); }},
      {name: "Export Data", icon: '<i class="fa-solid fa-file-export"></i>', condition: li => !!get(li)?.isOwner, callback: li => get(li)?.exportToJSON?.()},
      {name: "Import Data", icon: '<i class="fa-solid fa-file-import"></i>', condition: li => !!get(li)?.isOwner, callback: li => get(li)?.importFromJSONDialog?.()}
    ];
    hooks()?.callAll(`get${this.documentName}ContextOptions`, this, options);
    hooks()?.callAll(`get${this.constructor.name}EntryContext`, this, options);
    return dedupe(options);
  }

  _getFolderContextOptions() {
    const get = li => globalThis.game?.folders?.get(li?.closest?.(".folder")?.dataset?.folderId ?? li?.[0]?.closest?.(".folder")?.dataset?.folderId);
    const options = [
      {name: "Edit Folder", icon: '<i class="fa-solid fa-pen"></i>', condition: () => isGM(), callback: async li => {
        const f = get(li); if ( !f ) return;
        const got = await DialogV2.input({window: {title: `Edit Folder: ${f.name}`}, rejectClose: false, ok: {label: "Update Folder"},
          content: `<div class="form-group"><label>Name</label><input type="text" name="name" value="${escapeHTML(f.name)}"></div>`
            + `<div class="form-group"><label>Colour</label><input type="color" name="color" value="${escapeHTML(f._source.color ?? "#000000")}"></div>`
            + `<div class="form-group"><label>Sort</label><select name="sorting"><option value="a"${f._source.sorting !== "m" ? " selected" : ""}>By name</option><option value="m"${f._source.sorting === "m" ? " selected" : ""}>By hand</option></select></div>`});
        if ( got ) return f.update({name: got.name || f.name, color: got.color === "#000000" ? null : got.color, sorting: got.sorting});
      }},
      {name: "Create Folder", icon: '<i class="fa-solid fa-folder-plus"></i>', condition: () => isGM(), callback: li => this.createFolder({folder: get(li)?.id ?? null})},
      {name: "Delete Folder", icon: '<i class="fa-solid fa-trash"></i>', condition: () => isGM(), callback: async li => {
        const f = get(li); if ( !f ) return;
        const ok = await DialogV2.confirm({window: {title: `Delete Folder: ${f.name}`}, content: "<p>Delete this folder? What is in it moves up to the folder above.</p>", rejectClose: false});
        if ( !ok ) return;
        const up = f._source.folder ?? null;
        for ( const d of (this.collection?.contents ?? []).filter(d => d._source.folder === f.id) ) await d.update({folder: up});
        for ( const sub of globalThis.game.folders.filter(x => x._source.folder === f.id) ) await sub.update({folder: up});
        return f.delete();
      }}
    ];
    hooks()?.callAll("getFolderContextOptions", this, options);
    return dedupe(options);
  }

  static async confirmDelete(doc) {
    const ok = await DialogV2.confirm({window: {title: `Delete ${localize(doc.documentName)}: ${doc.name}`},
      content: `<p>Delete <strong>${escapeHTML(doc.name)}</strong>? This cannot be undone.</p>`, rejectClose: false});
    if ( ok ) return doc.delete();
    return null;
  }
}

/** Whether a folder is the given folder or inside it (at any depth). */
export function isWithin(folderId, ancestorId) {
  const seen = new Set();
  let f = globalThis.game?.folders?.get(folderId);
  while ( f && !seen.has(f.id) ) {
    if ( f.id === ancestorId ) return true;
    seen.add(f.id);
    f = globalThis.game.folders.get(f._source.folder);
  }
  return false;
}

/** One entry per name: a module that answers both menu hooks adds its entries once. */
function dedupe(options) {
  const seen = new Set();
  return options.filter(o => {
    if ( !o ) return false;
    const key = `${o.name}|${o.icon ?? ""}`;
    if ( seen.has(key) ) return false;
    seen.add(key);
    return true;
  });
}

const directoryFor = (tab, documentName) => ({[`${documentName}Directory`]: class extends DocumentDirectory {
  static tabName = tab;
  static documentName = documentName;
}})[`${documentName}Directory`];

export const ActorDirectory = directoryFor("actors", "Actor");
export const ItemDirectory = directoryFor("items", "Item");
export const JournalDirectory = class JournalDirectory extends DocumentDirectory { static tabName = "journal"; static documentName = "JournalEntry"; };
export const RollTableDirectory = directoryFor("tables", "RollTable");
export const CardsDirectory = directoryFor("cards", "Cards");
export const MacroDirectory = directoryFor("macros", "Macro");
export const PlaylistDirectory = directoryFor("playlists", "Playlist");

/** Scenes: a click shows the scene; the menu offers the scene choices Foundry's does. */
export class SceneDirectory extends DocumentDirectory {
  static tabName = "scenes";
  static documentName = "Scene";
  async _onClickEntry(event, li) {
    event.preventDefault();
    const s = this.collection?.get(li.dataset.entryId);
    return s?.view?.() ?? globalThis.canvas?.draw?.(s);
  }
  _getEntryContextOptions() {
    const base = super._getEntryContextOptions();
    return dedupe([...sceneOptions(), ...base]);
  }
}

/** The scene choices for a scene's menu (directory and scene bar): view, activate, configure, navigation. */
export function sceneOptions() {
  const get = li => globalThis.game?.scenes?.get(li?.dataset?.entryId ?? li?.dataset?.sceneId ?? li?.[0]?.dataset?.entryId ?? li?.[0]?.dataset?.sceneId);
  return [
    {name: "View Scene", icon: '<i class="fa-solid fa-eye"></i>', condition: li => !!get(li) && globalThis.canvas?.scene !== get(li), callback: li => { const s = get(li); return s?.view?.() ?? globalThis.canvas?.draw?.(s); }},
    {name: "Activate", icon: '<i class="fa-solid fa-bullseye"></i>', condition: li => isGM() && !get(li)?.active, callback: li => get(li)?.activate?.() ?? get(li)?.update({active: true})},
    {name: "Configure", icon: '<i class="fa-solid fa-gear"></i>', condition: () => isGM(), callback: li => get(li)?.sheet?.render(true)},
    {name: "Toggle Navigation", icon: '<i class="fa-solid fa-compass"></i>', condition: () => isGM(), callback: li => { const s = get(li); return s?.update({navigation: s._source.navigation === false}); }}
  ];
}

/** The scene bar's menu: the scene choices and what modules add through getSceneContextOptions. */
export function sceneNavigationOptions(app) {
  const options = sceneOptions();
  hooks()?.callAll("getSceneContextOptions", app, options);
  hooks()?.callAll("getSceneNavigationContext", app, options);
  return dedupe(options);
}

/* ------------------------------------------------------------------ */
/*  Compendium packs                                                   */
/* ------------------------------------------------------------------ */

const PACKAGE_ORDER = {world: 0, system: 1, module: 2};

export class CompendiumDirectory extends AbstractSidebarTab {
  static tabName = "compendium";
  static DEFAULT_OPTIONS = {classes: ["directory", "compendium-sidebar"]};

  async _renderHTML() {
    const q = (this._query ?? "").trim().toLowerCase();
    const packs = (globalThis.game?.packs?.contents ?? []).filter(p => p.visible !== false)
      .filter(p => !q || String(p.title ?? p.metadata.label).toLowerCase().includes(q))
      .sort((a, b) => (PACKAGE_ORDER[a.metadata.packageType] ?? 9) - (PACKAGE_ORDER[b.metadata.packageType] ?? 9) || String(a.title).localeCompare(String(b.title)));
    const groups = new Map();
    for ( const p of packs ) {
      const g = p.metadata.packageType === "world" ? "World" : p.metadata.packageType === "system" ? `System: ${globalThis.game?.system?.title ?? p.metadata.packageName}` : `Module: ${globalThis.game?.modules?.get(p.metadata.packageName)?.title ?? p.metadata.packageName}`;
      if ( !groups.has(g) ) groups.set(g, []);
      groups.get(g).push(p);
    }
    const li = p => `<li class="directory-item compendium" data-pack="${escapeHTML(p.collection)}" data-entry-id="${escapeHTML(p.collection)}">
      <a class="entry-name"><i class="fa-solid ${p.locked ? "fa-lock" : "fa-lock-open"}" aria-label="${p.locked ? "locked" : "open"}"></i> ${escapeHTML(localize(p.title ?? p.metadata.label))}</a>
      <span class="compendium-type">${escapeHTML(localize(p.documentName))} · ${p.size}</span></li>`;
    return `<header class="directory-header">${isGM() ? `<div class="header-actions action-buttons flexrow"><button type="button" data-action="createPack"><i class="fa-solid fa-atlas"></i> Create Compendium</button></div>` : ""}
      <div class="header-search flexrow"><input type="search" name="search" value="${escapeHTML(this._query ?? "")}" placeholder="Search packs" aria-label="Search packs"></div></header>
      <ol class="directory-list">${[...groups].map(([g, list]) => `<li class="compendium-group"><h3>${escapeHTML(g)}</h3><ol>${list.map(li).join("")}</ol></li>`).join("")}</ol>
      ${packs.length ? "" : `<p class="empty">${q ? "Nothing matches." : "No compendium packs."}</p>`}`;
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const el = this._element;
    if ( !el || el.dataset.wired ) return;
    el.dataset.wired = "1";
    el.addEventListener("input", ev => {
      if ( ev.target.name !== "search" ) return;
      this._query = ev.target.value;
      clearTimeout(this._t);
      this._t = setTimeout(async () => { await this.render(); this._element?.querySelector("input[name=search]")?.focus(); }, 150);
    });
    el.addEventListener("click", async ev => {
      const a = ev.target.closest("[data-action=createPack]");
      if ( a ) {
        try { return await this.createPack(); }
        catch (err) { globalThis.ui?.notifications?.error(`The pack could not be made: ${err.message}`); return null; }
      }
      const li = ev.target.closest("[data-pack]");
      if ( li ) return new CompendiumApp({collection: li.dataset.pack}).render({force: true});
    });
    // Read when the menu opens, so a module's late hook still shows
    this._menu = new ContextMenu(el, "[data-pack]", () => {
      const menu = [
        {name: "Lock / unlock", icon: '<i class="fa-solid fa-lock"></i>', condition: li => isGM() && !globalThis.game.packs.get(li.dataset.pack)?.isPackagePack,
          callback: async li => { const p = globalThis.game.packs.get(li.dataset.pack); await p?.configure({locked: !p.locked}); return this.render(); }}
      ];
      hooks()?.callAll("getCompendiumContextOptions", this, menu);
      hooks()?.callAll("getCompendiumDirectoryEntryContext", this, menu);
      return dedupe(menu);
    });
  }

  async createPack() {
    const types = ["Actor", "Item", "JournalEntry", "Scene", "RollTable", "Macro", "Playlist", "Cards", "Adventure"];
    const got = await DialogV2.input({window: {title: "Create Compendium"}, rejectClose: false, ok: {label: "Create Compendium"},
      content: `<div class="form-group"><label>Name</label><input type="text" name="label" value="New Compendium" autofocus></div>`
        + `<div class="form-group"><label>Holds</label><select name="type">${types.map(t => `<option value="${t}">${escapeHTML(localize(t))}</option>`).join("")}</select></div>`});
    if ( !got?.label ) return null;
    const made = await globalThis.CompendiumCollection.createCompendium({label: got.label, type: got.type});
    await this.render();
    return made;
  }
}

/** One pack in its own window: its entries (with search), opened or dragged out like a directory's. */
export class CompendiumApp extends ApplicationV2 {
  static DEFAULT_OPTIONS = {id: "compendium-{id}", classes: ["compendium", "directory", "wodx-form"], window: {resizable: true, icon: "fa-solid fa-book-atlas"},
    position: {width: 360, height: 520}};
  constructor(options = {}) {
    super(options);
    const id = `compendium-${String(options.collection).replace(/\./g, "_")}`;
    this._id = id;
  }
  get collection() { return globalThis.game?.packs?.get(this.options.collection); }
  get title() { return localize(this.collection?.title ?? this.options.collection); }

  async render(options = {}, _o) {
    // One window per pack: a second open brings the first forward
    const open = instances.get(this.id);
    if ( open && open !== this ) { open.bringToFront(); return open; }
    return super.render(options, _o);
  }

  async _renderHTML() {
    const pack = this.collection;
    if ( !pack ) return `<p>There is no pack ${escapeHTML(this.options.collection)}.</p>`;
    const q = (this._query ?? "").trim().toLowerCase();
    const index = [...(await pack.getIndex()).values()].filter(e => !q || String(e.name).toLowerCase().includes(q))
      .sort((a, b) => String(a.name).localeCompare(String(b.name)));
    const folders = pack.folders?.size ? `<p class="hint">${pack.folders.size} folder${pack.folders.size === 1 ? "" : "s"}</p>` : "";
    return `<header class="directory-header"><p class="hint">${escapeHTML(localize(pack.documentName))} · ${pack.size} · ${pack.locked ? "read-only" : "open"} · <code>${escapeHTML(pack.collection)}</code></p>${folders}
      <div class="header-search flexrow"><input type="search" name="search" value="${escapeHTML(this._query ?? "")}" placeholder="Search ${escapeHTML(this.title)}" aria-label="Search the pack"></div></header>
      <ol class="directory-list">${index.map(e => `<li class="directory-item document" data-document-id="${e._id}" data-entry-id="${e._id}" data-uuid="${escapeHTML(e.uuid)}" draggable="true">${e.img ? `<img class="thumbnail" src="${escapeHTML(e.img)}" alt="" loading="lazy">` : ""}<a class="entry-name">${escapeHTML(e.name ?? "")}</a></li>`).join("")}</ol>`;
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const el = this._element;
    if ( !el || el.dataset.wired ) return;
    el.dataset.wired = "1";
    el.addEventListener("input", ev => {
      if ( ev.target.name !== "search" ) return;
      this._query = ev.target.value;
      clearTimeout(this._t);
      this._t = setTimeout(async () => { await this.render(); this._element?.querySelector("input[name=search]")?.focus(); }, 150);
    });
    el.addEventListener("click", async ev => {
      const li = ev.target.closest("[data-document-id]");
      if ( !li ) return;
      const doc = await this.collection.getDocument(li.dataset.documentId);
      doc?.sheet?.render(true);
    });
    el.addEventListener("dragstart", ev => {
      const li = ev.target.closest("[data-uuid]");
      if ( !li ) return;
      ev.dataTransfer.setData("text/plain", JSON.stringify({type: this.collection.documentName, uuid: li.dataset.uuid, pack: this.collection.collection, id: li.dataset.documentId}));
    });
    const get = li => this.collection;
    this._menu = new ContextMenu(el, "[data-document-id]", () => {
      const menuOptions = [
        {name: "Import", icon: '<i class="fa-solid fa-download"></i>', condition: () => isGM() && !!globalThis.game?.collections?.get(this.collection?.documentName),
          callback: li => globalThis.game.collections.get(get(li).documentName).importFromCompendium(get(li), li.dataset.documentId)}
      ];
      hooks()?.callAll(`get${this.collection?.documentName}ContextOptions`, this, menuOptions);
      return dedupe(menuOptions);
    });
  }
}

/* ------------------------------------------------------------------ */
/*  The settings tab and the chat tab                                  */
/* ------------------------------------------------------------------ */

export class Settings extends AbstractSidebarTab {
  static tabName = "settings";
  static DEFAULT_OPTIONS = {classes: ["settings-sidebar"]};
  async _renderHTML() {
    const g = globalThis.game;
    const gm = isGM();
    const active = [...(g?.modules?.values?.() ?? [])].filter(m => m.active).length;
    return `<section class="info"><h3>Game</h3>
        <p class="system">${escapeHTML(g?.system?.title ?? "")} <span class="version">${escapeHTML(g?.system?.version ?? "")}</span></p>
        <p class="world">${escapeHTML(g?.world?.title ?? "")}</p><p class="modules">${active} modules on</p></section>
      <section class="access flexcol"><h3>Game Access</h3><p class="hint">Played on this PC; no one else joins.</p></section>
      <section class="settings flexcol"><h3>Settings</h3>
        <button type="button" data-action="openApp" data-app="configure"><i class="fa-solid fa-gears"></i> Configure Settings</button>
        <button type="button" data-action="openApp" data-app="controls"><i class="fa-solid fa-gamepad"></i> Configure Controls</button>
        ${gm ? `<button type="button" data-action="openApp" data-app="modules"><i class="fa-solid fa-cubes"></i> Manage Modules</button>` : ""}
        <button type="button" data-action="openApp" data-app="tours"><i class="fa-solid fa-person-hiking"></i> Tours</button>
        ${globalThis.wodxWorlds ? `<button type="button" data-action="openApp" data-app="worlds"><i class="fa-solid fa-earth-europe"></i> Worlds and Snapshots</button>` : ""}</section>
      <section class="documentation flexcol"><h3>Help</h3>
        <p class="hint">WoDX desktop. The app works offline; there is no web help here.</p></section>`;
  }
  async _onRender(context, options) {
    await super._onRender(context, options);
    const el = this._element;
    if ( !el || el.dataset.wired ) return;
    el.dataset.wired = "1";
    el.addEventListener("click", ev => {
      const b = ev.target.closest("[data-action=openApp]");
      if ( !b ) return;
      const apps = globalThis.foundry?.applications;
      const open = {
        configure: () => new apps.settings.SettingsConfig().render({force: true}),
        controls: () => new apps.sidebar.apps.ControlsConfig().render({force: true}),
        modules: () => new apps.sidebar.apps.ModuleManagement().render({force: true}),
        tours: () => new apps.sidebar.apps.ToursManagement().render({force: true}),
        worlds: () => new apps.sidebar.apps.WorldsApp().render({force: true})
      }[b.dataset.app];
      open?.();
    });
  }
}

/**
 * The chat tab (Foundry's ChatLog): the chat panel the stand-in already draws (messages, the box, the speaker),
 * moved into the sidebar, so renderChatLog fires with its element and the panel works as before.
 */
export class ChatLog extends AbstractSidebarTab {
  static tabName = "chat";
  static DEFAULT_OPTIONS = {classes: ["chat-sidebar"]};
  constructor(panel, options = {}) {
    super(options);
    Object.defineProperty(this, "panel", {value: panel, enumerable: false});
  }
  async render(options = {}, _o) {
    if ( typeof options === "boolean" ) options = {force: options};
    await this.panel.render();
    return super.render({...options, force: true}, _o);
  }
  async _renderHTML() { return ""; }
  _replaceHTML(result, content) {
    const chat = this.panel.element;
    if ( chat && chat.parentElement !== content ) content.replaceChildren(chat);
  }
  /* The chat panel's own calls, as before */
  get element() { return this._element ?? this.panel.element; }
  send(text) { return this.panel.send(text); }
  postOne(m) { return this.panel.postOne(m); }
  scrollBottom() { return this.panel.scrollBottom(); }
  updateMessage(m) { return this.panel.updateMessage(m); }
  /** Foundry's processMessage: a line typed into the chat box. */
  processMessage(text) { return this.panel.send(text); }
}

/* ------------------------------------------------------------------ */
/*  The sidebar                                                        */
/* ------------------------------------------------------------------ */

export class Sidebar extends ApplicationV2 {
  static DEFAULT_OPTIONS = {id: "sidebar", classes: ["sidebar"], tag: "aside", window: {frame: false, positioned: false}};
  static TABS = {primary: {tabs: SIDEBAR_TABS, initial: "chat"}};

  constructor(options = {}) {
    super(options);
    this._id = "sidebar";
    /** The order a directory's root is sorted in, by document name: "a" by name, "m" by hand. */
    this.sortModes = {};
    this._expanded = true;
  }

  get activeTab() { return this.tabGroups.primary; }
  get expanded() { return this._expanded; }
  get tabs() { return Object.fromEntries(SIDEBAR_TABS.map(t => [t.id, globalThis.ui?.[t.id]]).filter(([, a]) => a)); }

  _insertElement(element) {
    const existing = document.getElementById(element.id);
    if ( existing && existing !== element ) existing.replaceWith(element);
    else document.body.append(element);
  }

  async _renderHTML() {
    const active = this.activeTab;
    const tabs = SIDEBAR_TABS.filter(t => t.id !== "settings" || true);
    return `<nav id="sidebar-tabs" class="tabs" role="tablist" aria-label="Sidebar">
        ${tabs.map(t => `<button type="button" class="item ui-control${t.id === active ? " active" : ""}" role="tab" data-action="tab" data-tab="${t.id}" data-group="primary" aria-selected="${t.id === active}" aria-label="${escapeHTML(localize(t.label))}" data-tooltip="${escapeHTML(localize(t.label))}"><i class="${t.icon}"></i></button>`).join("")}
        <button type="button" class="item ui-control collapse" data-action="toggleExpanded" aria-label="Fold the sidebar" data-tooltip="Fold the sidebar"><i class="fa-solid fa-caret-right"></i></button>
      </nav><div id="sidebar-content"></div>`;
  }

  _replaceHTML(result, content) {
    // The tab sections live in #sidebar-content: drawing the sidebar again keeps them
    if ( content.querySelector("#sidebar-content") ) {
      const nav = content.querySelector("#sidebar-tabs");
      const tpl = document.createElement("template");
      tpl.innerHTML = result;
      nav.replaceWith(tpl.content.querySelector("#sidebar-tabs"));
      return;
    }
    content.innerHTML = result;
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    this._element.classList.toggle("collapsed", !this._expanded);
    document.body.classList.toggle("sidebar-collapsed", !this._expanded);
    if ( !this._tabMenu ) {
      // Right-click on a tab: open it in a window of its own (the chat stays in the sidebar)
      this._tabMenu = new ContextMenu(this._element, "#sidebar-tabs [data-tab]", () => [
        {name: "Pop Out", icon: '<i class="fa-solid fa-up-right-from-square"></i>', condition: li => li.dataset.tab !== "chat",
          callback: li => AbstractSidebarTab.popOut(li.dataset.tab)}
      ]);
    }
  }

  async _onClickAction(event, target) {
    if ( target.dataset.action === "tab" ) { event.preventDefault(); return this.changeTab(target.dataset.tab, "primary"); }
    if ( target.dataset.action === "toggleExpanded" ) { event.preventDefault(); return this.toggleExpanded(); }
    return super._onClickAction(event, target);
  }

  /** Bring a tab forward: its application draws if it has not yet, and changeSidebarTab fires. */
  async changeTab(tab, group = "primary", {force = false, _initial = false} = {}) {
    if ( !SIDEBAR_TABS.some(t => t.id === tab) ) return;
    const changed = this.tabGroups.primary !== tab;
    this.tabGroups.primary = tab;
    if ( !this._expanded ) this.expand();
    for ( const b of this._element?.querySelectorAll("#sidebar-tabs [data-tab]") ?? [] ) {
      const on = b.dataset.tab === tab;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", String(on));
    }
    const app = globalThis.ui?.[tab];
    if ( app && (!app.rendered || force) ) await app.render({force: true});
    for ( const sec of document.querySelectorAll("#sidebar-content > [data-tab]") ) sec.classList.toggle("active", sec.dataset.tab === tab);
    // The first drawing at start is not a change the person made
    if ( (changed || force) && !_initial ) hooks()?.callAll("changeSidebarTab", app ?? this);
    return app;
  }

  /** The sidebar stays on the page, under the windows. */
  async close(options = {}) { return this; }
  bringToFront() {}

  expand() { this._setExpanded(true); }
  collapse() { this._setExpanded(false); }
  toggleExpanded(expanded) { this._setExpanded(expanded ?? !this._expanded); }
  _setExpanded(on) {
    if ( this._expanded === on ) return;
    this._expanded = on;
    this._element?.classList.toggle("collapsed", !on);
    document.body.classList.toggle("sidebar-collapsed", !on);
    hooks()?.callAll("collapseSidebar", this, !on);
  }
}

/**
 * Put the sidebar on the page: ui.sidebar and every tab application (ui.chat keeps the chat panel), each directory
 * drawn again when its documents or folders change.
 */
export function installSidebar({chatPanel, extra = {}}) {
  const ui = globalThis.ui;
  const sidebar = new Sidebar();
  const apps = {
    chat: new ChatLog(chatPanel), scenes: new SceneDirectory(), actors: new ActorDirectory(), items: new ItemDirectory(),
    journal: new JournalDirectory(), tables: new RollTableDirectory(), cards: new CardsDirectory(), macros: new MacroDirectory(),
    playlists: new PlaylistDirectory(), compendium: new CompendiumDirectory(), settings: new Settings(), ...extra
  };
  Object.assign(ui, {sidebar, ...apps});
  const refresh = documentName => {
    const popouts = Object.keys(apps).map(k => instances.get(`${k}-popout`)).filter(Boolean);
    for ( const app of [...Object.values(apps), ...popouts] ) {
      if ( !(app instanceof DocumentDirectory) || !app.rendered ) continue;
      if ( !documentName || app.documentName === documentName ) app.render().catch(() => null);
    }
  };
  let timer = null;
  const pending = new Set();
  const soon = name => { pending.add(name); clearTimeout(timer); timer = setTimeout(() => { for ( const n of pending ) refresh(n); pending.clear(); }, 60); };
  for ( const t of SIDEBAR_TABS.filter(t => t.documentName) ) {
    for ( const op of ["create", "update", "delete"] ) hooks()?.on(`${op}${t.documentName}`, () => soon(t.documentName));
  }
  for ( const op of ["create", "update", "delete"] ) hooks()?.on(`${op}Folder`, f => soon(f?.type ?? null));
  hooks()?.on("createCompendium", () => apps.compendium.rendered && apps.compendium.render());
  return {
    sidebar, apps,
    async render() {
      await sidebar.render({force: true});
      await sidebar.changeTab(sidebar.activeTab ?? "chat", "primary", {force: true, _initial: true});
    }
  };
}
