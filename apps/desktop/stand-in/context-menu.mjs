/**
 * ContextMenu for the WoDX stand-in: a right-click menu bound to the elements a selector finds inside a container, as
 * Foundry's documented foundry.applications.ux.ContextMenu is. Entries are {name, icon, condition, callback, group,
 * classes}; condition and callback get the element right-clicked (a jQuery object with {jQuery: true}). The menu
 * sits on the page, keeps on screen, and closes on a click elsewhere or Escape. Written for WoDX from Foundry's
 * documented API; no Foundry source was used.
 */
import {escapeHTML} from "./utils.mjs";

const localize = s => globalThis.game?.i18n?.localize?.(s) ?? s;

let openMenu = null;

/** Close whichever menu is open. */
export function closeContextMenus() {
  const m = openMenu;
  openMenu = null;
  return m?.close();
}

export class ContextMenu {
  /**
   * @param {HTMLElement|jQuery} container  where to listen
   * @param {string} selector               which elements open the menu
   * @param {object[]} menuItems            the entries
   * @param {object} [options]              {eventName, onOpen, onClose, jQuery, fixed, hookName}
   */
  constructor(container, selector, menuItems = [], {eventName = "contextmenu", onOpen, onClose, jQuery = false, fixed = true, hookName = null} = {}) {
    this.element = container?.jquery ? container[0] : container;
    this.selector = selector ?? ".context-items";
    this.menuItems = menuItems;
    this.eventName = eventName;
    this.onOpen = onOpen;
    this.onClose = onClose;
    this.jQuery = jQuery;
    this.fixed = fixed;
    this.hookName = hookName;
    this._menu = null;
    this.bind();
  }

  /** The Foundry 12 way: make a menu for an app's element, letting modules add entries through get<hookName>Context. */
  static create(app, html, selector, menuItems, {hookName = "EntryContext", ...options} = {}) {
    // Every class of the app, from the base down, as Foundry 12 names the hook: get<Class><hookName>
    const chain = [];
    for ( let c = app?.constructor; c && c !== Object && c !== Function.prototype; c = Object.getPrototypeOf(c) ) chain.unshift(c);
    for ( const c of chain ) globalThis.Hooks?.callAll?.(`get${c.name}${hookName}`, app, menuItems);
    return new this(html, selector, menuItems, options);
  }

  get menu() { return this._menu; }

  bind() {
    const el = this.element;
    if ( !el?.addEventListener ) return;
    el.addEventListener(this.eventName, ev => {
      const target = ev.target.closest?.(this.selector);
      if ( !target || !el.contains(target) ) return;
      ev.preventDefault();
      ev.stopPropagation();
      this.render(target, {event: ev});
    });
  }

  /** The entries that show for this element (condition true or absent). */
  _visibleItems(target) {
    const arg = this.jQuery ? globalThis.$?.(target) ?? target : target;
    // The entries may be given as a function, read each time the menu opens
    const all = typeof this.menuItems === "function" ? this.menuItems() : this.menuItems;
    return (all ?? []).filter(i => {
      if ( i === null || i === undefined ) return false;
      if ( typeof i.condition === "function" ) { try { return !!i.condition(arg); } catch (err) { console.warn("WoDX stand-in | a menu entry's condition failed", err); return false; } }
      return i.condition === undefined ? true : !!i.condition;
    });
  }

  async render(target, {event = null} = {}) {
    closeContextMenus();
    const items = this._visibleItems(target);
    if ( !items.length ) return null;
    const arg = this.jQuery ? globalThis.$?.(target) ?? target : target;
    const nav = document.createElement("nav");
    nav.id = "context-menu";
    nav.className = "context-menu wodx-context-menu";
    const ol = document.createElement("ol");
    ol.className = "context-items";
    // Entries of one group sit together, groups in the order they first appear, with a line between
    const groups = [];
    for ( const i of items ) { const g = i.group ?? "_none"; if ( !groups.includes(g) ) groups.push(g); }
    groups.forEach((g, gi) => {
      if ( gi > 0 ) { const sep = document.createElement("li"); sep.className = "context-group-separator"; sep.setAttribute("role", "separator"); ol.append(sep); }
      for ( const item of items.filter(i => (i.group ?? "_none") === g) ) {
        const li = document.createElement("li");
        li.className = ["context-item", ...(item.classes ? [item.classes] : [])].join(" ");
        li.setAttribute("role", "menuitem");
        li.tabIndex = 0;
        const icon = typeof item.icon === "string" ? (item.icon.trim().startsWith("<") ? item.icon : `<i class="${escapeHTML(item.icon)}"></i>`) : "";
        li.innerHTML = `${icon}<span>${escapeHTML(localize(item.name ?? ""))}</span>`;
        const run = async ev => {
          ev.preventDefault();
          ev.stopPropagation();
          await this.close();
          try { await item.callback?.(arg, ev); }
          catch (err) { console.error(`WoDX stand-in | the menu entry "${item.name}" failed`, err); }
        };
        li.addEventListener("click", run);
        li.addEventListener("keydown", ev => { if ( ev.key === "Enter" || ev.key === " " ) run(ev); });
        ol.append(li);
      }
    });
    nav.append(ol);
    document.body.append(nav);
    this._menu = nav;
    this._target = target;
    target.classList?.add("context");
    // Where the pointer is (or under the element), kept on screen
    const r = target.getBoundingClientRect?.() ?? {left: 0, bottom: 0};
    let x = event?.clientX ?? r.left, y = event?.clientY ?? r.bottom;
    const w = nav.offsetWidth, h = nav.offsetHeight;
    x = Math.max(4, Math.min(x, window.innerWidth - w - 4));
    y = Math.max(4, Math.min(y, window.innerHeight - h - 4));
    Object.assign(nav.style, {position: "fixed", left: `${x}px`, top: `${y}px`, zIndex: "10000"});
    openMenu = this;
    const away = ev => { if ( !nav.contains(ev.target) ) closeContextMenus(); };
    const esc = ev => { if ( ev.key === "Escape" ) closeContextMenus(); };
    this._away = away; this._esc = esc;
    setTimeout(() => { document.addEventListener("pointerdown", away, true); document.addEventListener("keydown", esc, true); }, 0);
    try { this.onOpen?.(target); } catch (err) { console.error(err); }
    globalThis.Hooks?.callAll?.("renderContextMenu", this, nav);
    return nav;
  }

  async close() {
    if ( openMenu === this ) openMenu = null;
    document.removeEventListener("pointerdown", this._away, true);
    document.removeEventListener("keydown", this._esc, true);
    this._target?.classList?.remove("context");
    const had = !!this._menu;
    this._menu?.remove();
    this._menu = null;
    if ( had ) try { this.onClose?.(this._target); } catch (err) { console.error(err); }
  }
}
