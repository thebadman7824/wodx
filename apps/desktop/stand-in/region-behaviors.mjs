/**
 * The core region behaviour types Foundry documents, beyond teleportToken (regions.mjs), for the WoDX stand-in:
 *  - displayScrollingText: on the chosen events, words float up from the token (to everyone, the owner, or the
 *    Storyteller), once if asked;
 *  - pauseGame: a token that moves in pauses the game (a Storyteller's token does not), once if asked;
 *  - adjustDarknessLevel: the darkness inside the region is set (override), lightened (brighten) or deepened (darken)
 *    by its modifier; the map's darkness is drawn with it;
 *  - suppressWeather: no weather inside the region (the app draws no weather yet: kept as data);
 *  - executeMacro and executeScript: on the chosen events, a macro runs, or the behaviour's own script, with the event;
 *  - toggleBehavior: on the chosen events, other behaviours are switched on or off;
 *  - modifyMovementCost: kept as data (the app does not price movement yet).
 * Every type with an events list runs on the events chosen in it; once switches the behaviour off after it has run.
 * Written for WoDX from Foundry's documented API; no Foundry source was used.
 */
import {RegionBehaviorType} from "./regions.mjs";
import * as data from "./data.mjs";

/** Region darkness modes (Foundry's CONST.REGION_DARKNESS_MODES... kept here by their documented numbers). */
export const DARKNESS_MODES = Object.freeze({OVERRIDE: 0, BRIGHTEN: 1, DARKEN: 2});
/** Who sees scrolling text: the Storyteller, the token's owners, or everyone. */
export const TEXT_VISIBILITY = Object.freeze({GAMEMASTER: 0, OWNER: 1, ANYONE: 2});

/** The darkness inside a region with this behaviour, from the scene's darkness level. */
export function adjustedDarkness(level, {mode = DARKNESS_MODES.OVERRIDE, modifier = 0} = {}) {
  const m = Math.min(1, Math.max(0, Number(modifier) || 0));
  if ( Number(mode) === DARKNESS_MODES.BRIGHTEN ) return level * (1 - m);
  if ( Number(mode) === DARKNESS_MODES.DARKEN ) return 1 - (1 - level) * (1 - m);
  return m;
}

/** Behaviours with once that have started running (they are switched off as soon as the update is made). */
const spent = new WeakSet();

/** A behaviour that runs on the events chosen in it (its events field), and switches itself off after once. */
class EventsBehaviorType extends RegionBehaviorType {
  get chosenEvents() { return new Set(this.events ?? []); }
  async _handleRegionEvent(event) {
    if ( !this.chosenEvents.has(event.name) ) return;
    const b = event.behavior;
    // Once: spent the moment it starts, so events fired together for one move (enter, move in, animate in) run it once
    if ( this.once && b ) {
      if ( b._source.disabled || spent.has(b) ) return;
      spent.add(b);
    }
    let ran = false;
    try { ran = await this._run(event); }
    catch (err) {
      ran = true;
      globalThis.ui?.notifications?.error(`The region behaviour "${b?.name || b?._source?.type}" in ${event.region?.name ?? "a region"} failed: ${err.message}`);
      console.error("WoDX stand-in | region behaviour failed", err);
    }
    if ( this.once && b ) {
      if ( ran === false ) { spent.delete(b); return; }
      if ( globalThis.game?.user?.isGM ) await b.update({disabled: true});
      spent.delete(b);
    }
  }
  async _run(event) {}
}

export function makeMoreCoreBehaviors() {
  const f = data.fields;
  const events = () => new f.SetField(new f.StringField(), {label: "Events", hint: "The region events it runs on."});

  class DisplayScrollingTextRegionBehaviorType extends EventsBehaviorType {
    static defineSchema() {
      return {events: events(), text: new f.StringField({initial: "", label: "Text"}), color: new f.ColorField({initial: "#ffffff", label: "Colour"}),
        visibility: new f.NumberField({initial: TEXT_VISIBILITY.ANYONE, label: "Who sees it"}), once: new f.BooleanField({initial: false, label: "Only once"})};
    }
    async _run(event) {
      const token = event.data?.token;
      const user = globalThis.game?.user;
      const vis = Number(this.visibility ?? TEXT_VISIBILITY.ANYONE);
      if ( vis === TEXT_VISIBILITY.GAMEMASTER && !user?.isGM ) return false;
      if ( vis === TEXT_VISIBILITY.OWNER && !(user?.isGM || token?.isOwner) ) return false;
      const c = globalThis.canvas;
      if ( !c?.ready || c.scene !== this.scene ) return true;
      const size = this.scene?._source?.grid?.size ?? 100;
      const at = token ? {x: (token._source.x ?? 0) + (token._source.width ?? 1) * size / 2, y: (token._source.y ?? 0) + (token._source.height ?? 1) * size / 2}
        : {x: this.region.bounds.x + this.region.bounds.width / 2, y: this.region.bounds.y + this.region.bounds.height / 2};
      // The words float up on their own; the behaviour does not wait for them (once switches it off at once)
      Promise.resolve(c.interface?.createScrollingText?.(at, this.text, {fill: this.color || "#ffffff", anchor: 0, direction: 2, duration: 3000, fontSize: 24})).catch(() => null);
      return true;
    }
  }

  class PauseGameRegionBehaviorType extends RegionBehaviorType {
    static defineSchema() { return {once: new f.BooleanField({initial: false, label: "Only once"})}; }
    static events = {
      tokenMoveIn: async function(event) {
        // A token the Storyteller moves does not pause the game
        if ( event.user?.isGM && !event.data?.token?.actor?.hasPlayerOwner ) return;
        globalThis.game?.togglePause?.(true, {broadcast: true});
        if ( this.once && globalThis.game?.user?.isGM ) await event.behavior.update({disabled: true});
      }
    };
  }

  class AdjustDarknessLevelRegionBehaviorType extends RegionBehaviorType {
    static defineSchema() {
      return {mode: new f.NumberField({initial: DARKNESS_MODES.OVERRIDE, choices: {0: "Override", 1: "Brighten", 2: "Darken"}, label: "Mode"}),
        modifier: new f.NumberField({initial: 0, min: 0, max: 1, label: "Modifier"})};
    }
    static events = {
      behaviorActivated: function() { globalThis.canvas?.lightingManager?.refresh?.(); },
      behaviorDeactivated: function() { globalThis.canvas?.lightingManager?.refresh?.(); },
      regionBoundary: function() { globalThis.canvas?.lightingManager?.refresh?.(); }
    };
  }

  class SuppressWeatherRegionBehaviorType extends RegionBehaviorType {
    static defineSchema() { return {}; }
  }

  class ExecuteMacroRegionBehaviorType extends EventsBehaviorType {
    static defineSchema() { return {events: events(), uuid: new f.StringField({initial: "", label: "Macro"}), everyone: new f.BooleanField({initial: false, label: "For every user"}), once: new f.BooleanField({initial: false})}; }
    async _run(event) {
      const macro = this.uuid ? await globalThis.fromUuid(this.uuid) : null;
      if ( macro?.documentName !== "Macro" ) return false;
      // The macro runs for the token that set it off: its speaker, its actor, its token (drawn or not) and the scene
      const tokenDoc = event.data?.token ?? null;
      const speaker = globalThis.ChatMessage.getSpeaker?.({token: tokenDoc, actor: tokenDoc?.actor, alias: tokenDoc?.name}) ?? {};
      await macro.execute({event, region: event.region, behavior: event.behavior, scene: this.scene, speaker,
        token: tokenDoc?.object ?? null, actor: tokenDoc?.actor ?? null});
      return true;
    }
  }

  class ExecuteScriptRegionBehaviorType extends EventsBehaviorType {
    static defineSchema() { return {events: events(), source: new f.StringField({initial: "", label: "Script"}), once: new f.BooleanField({initial: false})}; }
    async _run(event) {
      if ( !this.source ) return false;
      const AsyncFunction = (async function() {}).constructor;
      const fn = new AsyncFunction("scene", "region", "behavior", "event", `{${this.source}\n}`);
      await fn.call(this, this.scene, event.region, event.behavior, event);
      return true;
    }
  }

  class ToggleBehaviorRegionBehaviorType extends EventsBehaviorType {
    static defineSchema() {
      return {events: events(), enable: new f.SetField(new f.StringField(), {label: "Switch on"}), disable: new f.SetField(new f.StringField(), {label: "Switch off"}),
        once: new f.BooleanField({initial: false})};
    }
    async _run(event) {
      if ( !globalThis.game?.user?.isGM ) return false;
      for ( const [list, disabled] of [[this.disable, true], [this.enable, false]] ) {
        for ( const u of list ?? [] ) {
          const b = globalThis.fromUuidSync(u);
          if ( b?.documentName === "RegionBehavior" && !!b._source.disabled !== disabled ) await b.update({disabled});
        }
      }
      return true;
    }
  }

  class ModifyMovementCostRegionBehaviorType extends RegionBehaviorType {
    static defineSchema() { return {difficulties: new f.ObjectField({initial: {}})}; }
  }

  return {
    displayScrollingText: DisplayScrollingTextRegionBehaviorType, pauseGame: PauseGameRegionBehaviorType,
    adjustDarknessLevel: AdjustDarknessLevelRegionBehaviorType, suppressWeather: SuppressWeatherRegionBehaviorType,
    executeMacro: ExecuteMacroRegionBehaviorType, executeScript: ExecuteScriptRegionBehaviorType,
    toggleBehavior: ToggleBehaviorRegionBehaviorType, modifyMovementCost: ModifyMovementCostRegionBehaviorType
  };
}

/** The labels Foundry gives the core types. */
export const CORE_BEHAVIOR_LABELS = {
  displayScrollingText: ["Display Scrolling Text", "fa-solid fa-comment-dots"], pauseGame: ["Pause Game", "fa-solid fa-pause"],
  adjustDarknessLevel: ["Adjust Darkness Level", "fa-solid fa-circle-half-stroke"], suppressWeather: ["Suppress Weather", "fa-solid fa-cloud-slash"],
  executeMacro: ["Execute Macro", "fa-solid fa-code"], executeScript: ["Execute Script", "fa-solid fa-file-code"],
  toggleBehavior: ["Toggle Behavior", "fa-solid fa-toggle-on"], modifyMovementCost: ["Modify Movement Cost", "fa-solid fa-shoe-prints"]
};

/**
 * The darkness adjustments on a scene now: [{region, level}] for each behaviour switched on, from the scene's
 * darkness level. The lighting draws them.
 */
export function darknessAdjustments(scene, level) {
  const out = [];
  for ( const r of scene?.regions ?? [] ) {
    for ( const b of r.behaviors ?? [] ) {
      if ( b._source.disabled || b._source.type !== "adjustDarknessLevel" ) continue;
      const sys = b._source.system ?? {};
      out.push({region: r, level: adjustedDarkness(level, sys)});
    }
  }
  return out;
}
