/**
 * game.keyboard for the WoDX stand-in: the keys held down now, by KeyboardEvent.code, and whether a modifier
 * (Control, Shift, Alt) is held, as Foundry's documented KeyboardManager gives them. Written for WoDX from Foundry's
 * documented API; no Foundry source was used.
 */

export class KeyboardManager {
  /** The modifier names, as Foundry documents them. */
  static MODIFIER_KEYS = Object.freeze({CONTROL: "Control", SHIFT: "Shift", ALT: "Alt"});

  /** The key codes that count as each modifier (Meta, the Mac command key, counts as Control). */
  static MODIFIER_CODES = Object.freeze({
    Alt: Object.freeze(["AltLeft", "AltRight"]),
    Control: Object.freeze(["ControlLeft", "ControlRight", "MetaLeft", "MetaRight", "Meta", "OsLeft", "OsRight"]),
    Shift: Object.freeze(["ShiftLeft", "ShiftRight"])
  });

  constructor() {
    /** The codes of the keys held down now. */
    this.downKeys = new Set();
    this._bound = false;
  }

  /**
   * The documented name for a modifier written either way: "Shift" or the MODIFIER_KEYS key "SHIFT". Anything else
   * is not a modifier.
   */
  static modifierName(modifier) {
    const M = this.MODIFIER_KEYS;
    if ( Object.values(M).includes(modifier) ) return modifier;
    return M[String(modifier ?? "").toUpperCase()] ?? null;
  }

  /** Whether a modifier is held down now. */
  isModifierActive(modifier) {
    const name = this.constructor.modifierName(modifier);
    if ( !name ) return false;
    return this.constructor.MODIFIER_CODES[name].some(c => this.downKeys.has(c));
  }

  /** Whether the focus is in a text box, where keys type rather than act. */
  get hasFocus() {
    const el = globalThis.document?.activeElement;
    if ( !el ) return false;
    return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
  }

  /** Read one key event: a key going down is held until it comes up. */
  handleEvent(ev) {
    const code = ev?.code || ev?.key;
    if ( !code ) return;
    if ( ev.type === "keydown" ) this.downKeys.add(code);
    else if ( ev.type === "keyup" ) this.downKeys.delete(code);
    // A key event also says which modifiers are down: keep in step when a keyup was missed (focus moved away)
    const held = {Alt: ev.altKey, Control: ev.ctrlKey || ev.metaKey, Shift: ev.shiftKey};
    for ( const [name, down] of Object.entries(held) ) {
      if ( down !== false ) continue;
      for ( const c of this.constructor.MODIFIER_CODES[name] ) this.downKeys.delete(c);
    }
  }

  /** Let go of every key (the window lost focus, so no keyup will come). */
  releaseKeys() { this.downKeys.clear(); }

  /** Listen to the window's key events (in the browser only). */
  bind(target = globalThis.window) {
    if ( this._bound || !target?.addEventListener ) return this;
    const on = ev => this.handleEvent(ev);
    target.addEventListener("keydown", on, {capture: true});
    target.addEventListener("keyup", on, {capture: true});
    target.addEventListener("blur", () => this.releaseKeys());
    this._bound = true;
    return this;
  }
}
