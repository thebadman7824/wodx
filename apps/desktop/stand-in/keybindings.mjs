/**
 * game.keybindings for the WoDX stand-in, as Foundry's documented ClientKeybindings: actions registered by namespace
 * with their default keys (editable, uneditable), onDown and onUp handlers, restricted (Storyteller only), precedence
 * and repeat. A key pressed runs every action bound to it, in precedence order, until one handles it (returns true);
 * nothing runs while the focus is in a text box. The person's own keys are kept in the core.keybindings setting.
 * Written for WoDX from Foundry's documented API; no Foundry source was used.
 */
import {KeyboardManager} from "./keyboard.mjs";

export const KEYBINDING_PRECEDENCE = Object.freeze({PRIORITY: 0, NORMAL: 1, DEFERRED: 2});
const MODS = ["Control", "Shift", "Alt"];

/** A binding's modifiers in one order, "Control" for Meta too. */
function normMods(list = []) {
  return MODS.filter(m => list.some(x => KeyboardManager.modifierName(x) === m));
}

/** The modifiers a key event holds. */
function eventMods(ev) {
  return MODS.filter(m => (m === "Control" ? (ev.ctrlKey || ev.metaKey) : m === "Shift" ? ev.shiftKey : ev.altKey));
}

/** How a binding reads to a person: "Control + Shift + X". */
export function bindingLabel(b) {
  const key = String(b?.key ?? "").replace(/^Key/, "").replace(/^Digit/, "");
  return [...normMods(b?.modifiers), key].filter(Boolean).join(" + ");
}

export class ClientKeybindings {
  constructor() {
    /** Every registered action by "<namespace>.<action>". */
    this.actions = new Map();
    /** Bound keys: code to [{action, binding}]. */
    this.activeKeys = new Map();
    this._held = new Map();
    this._bound = false;
  }

  register(namespace, action, data = {}) {
    if ( !namespace || !action ) throw new Error("A keybinding needs a namespace and an action");
    const id = `${namespace}.${action}`;
    const cfg = {namespace, action, name: data.name ?? action, hint: data.hint ?? "", uneditable: data.uneditable ?? [], editable: data.editable ?? [],
      onDown: data.onDown, onUp: data.onUp, repeat: !!data.repeat, restricted: !!data.restricted, reservedModifiers: normMods(data.reservedModifiers ?? []),
      precedence: data.precedence ?? KEYBINDING_PRECEDENCE.NORMAL, order: this.actions.size};
    this.actions.set(id, cfg);
    this._index();
    return cfg;
  }

  /** The keys bound to an action now: the fixed ones, then the person's own or the defaults. */
  get(namespace, action) {
    const cfg = this.actions.get(`${namespace}.${action}`);
    if ( !cfg ) throw new Error(`The keybinding action ${namespace}.${action} is not registered`);
    const own = this._saved()?.[`${namespace}.${action}`];
    return [...cfg.uneditable, ...(own ?? cfg.editable)].map(b => ({key: b.key, modifiers: normMods(b.modifiers)}));
  }

  /** Give an action the person's own keys (saved in core.keybindings). */
  async set(namespace, action, bindings = []) {
    const id = `${namespace}.${action}`;
    if ( !this.actions.has(id) ) throw new Error(`The keybinding action ${id} is not registered`);
    const all = {...(this._saved() ?? {})};
    all[id] = bindings.map(b => ({key: b.key, modifiers: normMods(b.modifiers)}));
    await globalThis.game?.settings?.set("core", "keybindings", all);
    this._index();
  }

  /** Put an action back to its default keys. */
  async resetDefaults(namespace = null, action = null) {
    const all = {...(this._saved() ?? {})};
    for ( const id of Object.keys(all) ) if ( (!namespace || id.startsWith(`${namespace}.`)) && (!action || id === `${namespace}.${action}`) ) delete all[id];
    await globalThis.game?.settings?.set("core", "keybindings", all);
    this._index();
  }

  _saved() { try { return globalThis.game?.settings?.get("core", "keybindings") ?? {}; } catch { return {}; } }

  /** Rebuild the key index from the registered actions and the saved keys. */
  _index() {
    this.activeKeys = new Map();
    for ( const [id, cfg] of this.actions ) {
      let list;
      try { list = this.get(cfg.namespace, cfg.action); } catch { continue; }
      for ( const binding of list ) {
        if ( !binding.key ) continue;
        if ( !this.activeKeys.has(binding.key) ) this.activeKeys.set(binding.key, []);
        this.activeKeys.get(binding.key).push({id, cfg, binding});
      }
    }
  }

  /** The actions a key event matches, in the order they run: precedence, then the order they were registered. */
  _matches(ev) {
    const held = eventMods(ev);
    const list = this.activeKeys.get(ev.code) ?? [];
    return list.filter(({cfg, binding}) => {
      if ( cfg.restricted && !globalThis.game?.user?.isGM ) return false;
      const need = binding.modifiers;
      // A modifier the action reserves may be held or not; the others must match exactly
      return held.every(m => need.includes(m) || cfg.reservedModifiers.includes(m)) && need.every(m => held.includes(m));
    }).sort((a, b) => a.cfg.precedence - b.cfg.precedence || a.cfg.order - b.cfg.order);
  }

  /** Run what a key event asks for; true when an action handled it. */
  _handle(ev) {
    if ( ev.type === "keydown" ) {
      if ( globalThis.game?.keyboard?.hasFocus ) return false;
      for ( const m of this._matches(ev) ) {
        if ( ev.repeat && !m.cfg.repeat ) continue;
        if ( typeof m.cfg.onDown !== "function" ) continue;
        let handled = false;
        try { handled = m.cfg.onDown({event: ev, key: ev.code, isShift: ev.shiftKey, isAlt: ev.altKey, isControl: ev.ctrlKey || ev.metaKey, up: false, repeat: ev.repeat}) === true; }
        catch (err) { console.error(`WoDX stand-in | the key action ${m.id} failed`, err); }
        if ( handled ) { this._held.set(ev.code, m); return true; }
      }
      return false;
    }
    if ( ev.type === "keyup" ) {
      const m = this._held.get(ev.code);
      this._held.delete(ev.code);
      if ( m && typeof m.cfg.onUp === "function" ) {
        try { return m.cfg.onUp({event: ev, key: ev.code, up: true}) === true; } catch (err) { console.error(`WoDX stand-in | the key action ${m.id} failed`, err); }
      }
    }
    return false;
  }

  /** Listen to the page's keys (in the browser only). */
  bind(target = globalThis.window) {
    if ( this._bound || !target?.addEventListener ) return this;
    // Caught on the way down (capture), so a key an action handles never reaches the map's own key listeners
    const on = ev => { if ( this._handle(ev) ) { ev.preventDefault(); ev.stopPropagation(); } };
    target.addEventListener("keydown", on, {capture: true});
    target.addEventListener("keyup", on, {capture: true});
    this._bound = true;
    return this;
  }
}
