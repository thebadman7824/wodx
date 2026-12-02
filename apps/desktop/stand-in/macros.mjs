/**
 * Macros and the hotbar for the WoDX stand-in, as Foundry documents them. A script macro runs its command as an async
 * function with speaker, actor, token, character, event and scope (and scope's keys) in reach, and gives back what the
 * command returns; a chat macro sends its command as a chat line. canExecute says whether the user may run it.
 * The hotbar (ui.hotbar) is a row of ten slots at the foot of the map, five pages; a macro dropped on a slot is kept in
 * the user's hotbar (game.user.assignHotbarMacro), a click runs it, number keys 1 to 0 run the slots of the page shown,
 * and right-click edits or clears a slot. hotbarDrop fires before a drop is taken (false stops it).
 * Written for WoDX from Foundry's documented API; no Foundry source, styles or art were used.
 */
import {Macro, User} from "./records.mjs";
import {assignableFields} from "./records.mjs";
import {ApplicationV2, DialogV2} from "./apps.mjs";
import {ContextMenu} from "./context-menu.mjs";
import {escapeHTML} from "./utils.mjs";

const hooks = () => globalThis.Hooks;
const AsyncFunction = (async function() {}).constructor;
/** Words a scope key cannot be as a variable name: such a key is reached through scope only. */
const RESERVED = new Set(("break case catch class const continue debugger default delete do else enum export extends false finally for function if " +
  "implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var " +
  "void while with yield await arguments eval").split(" "));

/* Macro */

Object.defineProperties(Macro.prototype, {
  isAuthor: {configurable: true, get() { return (this._source.author ?? null) === globalThis.game?.user?.id; }},
  /**
   * Whether the user may run it, as Foundry's defaults set it: the Storyteller always; anyone else needs at least
   * limited permission on the macro, and a script macro also needs a trusted player (Foundry's MACRO_SCRIPT default).
   */
  canExecute: {configurable: true, get() {
    const u = globalThis.game?.user;
    if ( !u ) return false;
    if ( u.isGM ) return true;
    const LIMITED = 1;
    const level = this.isOwner ? 3 : Math.max(Number(this._source.ownership?.[u.id] ?? -1), Number(this._source.ownership?.default ?? 0));
    if ( level < LIMITED ) return false;
    if ( (this._source.type ?? "script") === "chat" ) return true;
    return (u._source?.role ?? 0) >= 2;
  }}
});

/**
 * Run the macro. scope: values the command can read (and by their own names); returns what a script returns, or the
 * chat message a chat macro makes.
 */
Macro.prototype.execute = async function(scope = {}) {
  if ( !this.canExecute ) {
    globalThis.ui?.notifications?.warn(`You may not run the macro ${this.name}.`);
    return undefined;
  }
  const type = this._source.type ?? "script";
  if ( type === "chat" ) {
    const chat = globalThis.ui?.chat;
    return chat?.processMessage ? chat.processMessage(this.command) : globalThis.ChatMessage.create({content: this.command});
  }
  const g = globalThis;
  const speaker = scope.speaker ?? g.ChatMessage.getSpeaker?.({}) ?? {};
  const controlled = g.canvas?.tokens?.controlled ?? [];
  const token = scope.token ?? controlled[0] ?? null;
  const actor = scope.actor ?? token?.actor ?? g.game.user?.character ?? null;
  const character = g.game.user?.character ?? null;
  const event = scope.event ?? null;
  // The scope's own keys, other than the names above, are in reach by name too
  const extra = Object.keys(scope).filter(k => !["speaker", "actor", "token", "character", "event", "scope"].includes(k) && /^[A-Za-z_$][\w$]*$/.test(k) && !RESERVED.has(k));
  let fn;
  try { fn = new AsyncFunction("speaker", "actor", "token", "character", "event", "scope", ...extra, `{${this.command}\n}`); }
  catch (err) { g.ui?.notifications?.error(`The macro ${this.name} could not be read: ${err.message}`); console.error(err); return undefined; }
  try { return await fn.call(this, speaker, actor, token, character, event, scope, ...extra.map(k => scope[k])); }
  catch (err) {
    g.ui?.notifications?.error(`The macro ${this.name} failed: ${err.message}`);
    console.error(`WoDX stand-in | macro ${this.name} failed`, err);
    return undefined;
  }
};

/* The user's hotbar */

assignableFields(User.prototype, {hotbar() { return {...(this._source.hotbar ?? {})}; }});

/** The macros of one hotbar page (1 to 5), slot by slot: [{slot, macro}]. */
User.prototype.getHotbarMacros = function(page = 1) {
  const bar = this._source.hotbar ?? {};
  const out = [];
  for ( let i = 1; i <= 10; i++ ) {
    const slot = (page - 1) * 10 + i;
    out.push({slot, macro: globalThis.game?.macros?.get(bar[slot]) ?? null});
  }
  return out;
};

/** Put a macro in a slot (the first free one when none is given); fromSlot moves it from there. null clears the slot. */
User.prototype.assignHotbarMacro = async function(macro, slot, {fromSlot = null} = {}) {
  const bar = {...(this._source.hotbar ?? {})};
  if ( macro && (slot === undefined || slot === null) ) {
    slot = Array.from({length: 50}, (_, i) => i + 1).find(s => !bar[s]) ?? null;
    if ( slot === null ) throw new Error("The hotbar is full");
  }
  if ( fromSlot !== null && fromSlot !== undefined ) delete bar[fromSlot];
  if ( macro ) bar[slot] = macro.id ?? macro; else delete bar[slot];
  // Stored whole (not merged), so a cleared slot goes
  await this.update({hotbar: bar}, {recursive: false, diff: false});
  return this;
};

export class Hotbar extends ApplicationV2 {
  static DEFAULT_OPTIONS = {id: "hotbar", classes: ["hotbar"], tag: "section", window: {frame: false, positioned: false}};
  constructor(options = {}) { super(options); this._id = "hotbar"; this.page = 1; }

  get slots() { return globalThis.game?.user?.getHotbarMacros(this.page) ?? []; }

  _insertElement(element) {
    const existing = document.getElementById(element.id);
    if ( existing && existing !== element ) existing.replaceWith(element); else document.body.append(element);
  }

  async _renderHTML() {
    const slots = this.slots.map((s, i) => `<li class="slot${s.macro ? " full" : " open"}" data-slot="${s.slot}" data-macro-id="${s.macro?.id ?? ""}" ${s.macro ? `data-tooltip="${escapeHTML(s.macro.name)}" draggable="true"` : ""}>
      <span class="key">${(i + 1) % 10}</span>${s.macro ? (s.macro._source.img ? `<img class="macro-icon" src="${escapeHTML(s.macro._source.img)}" alt="">` : `<i class="fa-solid fa-code"></i>`) + `<span class="macro-name">${escapeHTML(s.macro.name)}</span>` : ""}</li>`).join("");
    return `<nav class="hotbar-page"><a data-action="pageUp" aria-label="Previous page"><i class="fa-solid fa-caret-up"></i></a><span class="page-number">${this.page}</span><a data-action="pageDown" aria-label="Next page"><i class="fa-solid fa-caret-down"></i></a></nav>
      <ol class="slots">${slots}</ol>`;
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const el = this._element;
    if ( el.dataset.wired ) return;
    el.dataset.wired = "1";
    el.addEventListener("click", ev => {
      const a = ev.target.closest("[data-action]");
      if ( a ) { ev.preventDefault(); return this.changePage(this.page + (a.dataset.action === "pageUp" ? -1 : 1)); }
      const li = ev.target.closest("[data-slot]");
      const m = li && globalThis.game.macros.get(li.dataset.macroId);
      if ( m ) m.execute({event: ev});
    });
    el.addEventListener("dragstart", ev => {
      const li = ev.target.closest("[data-slot]");
      const m = li && globalThis.game.macros.get(li.dataset.macroId);
      if ( m ) ev.dataTransfer.setData("text/plain", JSON.stringify({type: "Macro", uuid: m.uuid, slot: Number(li.dataset.slot)}));
    });
    el.addEventListener("dragover", ev => { if ( ev.target.closest("[data-slot]") ) ev.preventDefault(); });
    el.addEventListener("drop", ev => this._onDrop(ev));
    this._menu = new ContextMenu(el, "[data-slot].full", () => [
      {name: "Edit Macro", icon: '<i class="fa-solid fa-pen"></i>', condition: li => !!globalThis.game.macros.get(li.dataset.macroId)?.isOwner,
        callback: li => new MacroConfig({document: globalThis.game.macros.get(li.dataset.macroId)}).render({force: true})},
      {name: "Remove from the bar", icon: '<i class="fa-solid fa-times"></i>', callback: li => globalThis.game.user.assignHotbarMacro(null, Number(li.dataset.slot))},
      {name: "Delete Macro", icon: '<i class="fa-solid fa-trash"></i>', condition: li => !!globalThis.game.macros.get(li.dataset.macroId)?.isOwner,
        callback: async li => { const m = globalThis.game.macros.get(li.dataset.macroId); const ok = await DialogV2.confirm({window: {title: `Delete ${m.name}`}, content: `<p>Delete the macro ${escapeHTML(m.name)}?</p>`, rejectClose: false}); if ( ok ) await m.delete(); }}
    ]);
  }

  async changePage(page) {
    this.page = ((page - 1 + 5) % 5) + 1;
    return this.render();
  }

  /** A macro dropped on a slot goes there (a macro from a pack or another kind of drop goes through hotbarDrop first). */
  async _onDrop(ev) {
    const li = ev.target.closest("[data-slot]");
    if ( !li ) return;
    ev.preventDefault();
    let data;
    try { data = JSON.parse(ev.dataTransfer.getData("text/plain") || "{}"); } catch { return; }
    const slot = Number(li.dataset.slot);
    if ( hooks()?.call("hotbarDrop", this, data, slot) === false ) return;
    if ( data.type !== "Macro" ) return;
    let macro = await globalThis.fromUuid(data.uuid);
    if ( !macro ) return;
    if ( macro.pack ) macro = await globalThis.game.macros.importFromCompendium(macro.compendium, macro.id);
    await globalThis.game.user.assignHotbarMacro(macro, slot, {fromSlot: data.slot ?? null});
  }

  /** Run the macro in slot n (1 to 10) of the page shown. */
  async runSlot(n) {
    const s = this.slots[n - 1];
    return s?.macro?.execute();
  }
}

/** A macro's own window: its name, type, picture and command (Foundry's MacroConfig). */
export class MacroConfig extends ApplicationV2 {
  static DEFAULT_OPTIONS = {id: "macro-config-{id}", classes: ["macro-config", "wodx-form"], tag: "form", window: {resizable: true, icon: "fa-solid fa-code"},
    position: {width: 560, height: 480}, form: {handler: MacroConfig.#onSubmit, closeOnSubmit: false}};
  get document() { return this.options.document; }
  get title() { return `Macro: ${this.document?.name ?? ""}`; }
  async _renderHTML() {
    const m = this.document;
    const type = m._source.type ?? "script";
    return `<div class="form-group"><label>Name</label><input type="text" name="name" value="${escapeHTML(m.name ?? "")}"></div>
      <div class="form-group"><label>Type</label><select name="type"><option value="script"${type === "script" ? " selected" : ""}>Script</option><option value="chat"${type === "chat" ? " selected" : ""}>Chat</option></select></div>
      <div class="form-group"><label>Picture</label><input type="text" name="img" value="${escapeHTML(m._source.img ?? "")}"></div>
      <textarea name="command" class="macro-command" spellcheck="false" style="width:100%;min-height:14rem;font-family:monospace">${escapeHTML(m.command)}</textarea>
      <footer class="form-footer"><button type="button" data-action="run"><i class="fa-solid fa-play"></i> Execute Macro</button><button type="submit" class="default"><i class="fa-solid fa-floppy-disk"></i> Save Macro</button></footer>`;
  }
  async _onClickAction(event, target) {
    if ( target.dataset.action === "run" ) { event.preventDefault(); await this.submit(); return this.document.execute({event}); }
    return super._onClickAction(event, target);
  }
  static async #onSubmit(event, form, formData) {
    const d = formData.object;
    await this.document.update({name: d.name, type: d.type, img: d.img || null, command: d.command ?? ""});
  }
}

/** The number keys run the hotbar's slots (not while typing), as Foundry's core keybindings do. */
export function registerHotbarKeys(keybindings) {
  for ( let n = 1; n <= 10; n++ ) {
    keybindings.register("core", `executeMacro${n % 10}`, {name: `Run the macro in slot ${n % 10}`, editable: [{key: `Digit${n % 10}`}],
      onDown: () => { const s = globalThis.ui?.hotbar?.slots?.[n - 1]; if ( !s?.macro ) return false; s.macro.execute(); return true; }});
  }
}

// Fields stored under the same names: read through these getters, and still settable
assignableFields(Macro.prototype, {
  command() { return this._source.command ?? ""; }
});
