/**
 * The combat tracker for the WoDX stand-in (Foundry's CombatTracker, ui.combat): a sidebar tab with the encounters
 * (make one, pick one), the turn order with each combatant's initiative (roll it, set it), the one whose turn it is,
 * and the controls to start, step through turns and rounds, and end the encounter. Right-click on a combatant offers
 * Foundry's choices, and modules add theirs through getCombatantContextOptions (and the older
 * getCombatTrackerEntryContext). renderCombatTracker fires from the render cycle.
 * Written for WoDX from Foundry's documented API; no Foundry source, styles or art were used.
 */
import {AbstractSidebarTab} from "./sidebar.mjs";
import {instances} from "./apps.mjs";
import {ContextMenu} from "./context-menu.mjs";
import {escapeHTML} from "./utils.mjs";

const isGM = () => !!globalThis.game?.user?.isGM;
const hooks = () => globalThis.Hooks;

export class CombatTracker extends AbstractSidebarTab {
  static tabName = "combat";
  static DEFAULT_OPTIONS = {classes: ["combat-sidebar"]};

  /** The encounter shown: the one picked here, else the active one, else the first on the viewed scene. */
  get viewed() {
    const g = globalThis.game;
    return g?.combats?.get(this._viewedId) ?? g?.combat ?? g?.combats?.find(c => c._source.scene === globalThis.canvas?.scene?.id) ?? null;
  }
  get combats() { return globalThis.game?.combats?.contents ?? []; }

  async _renderHTML() {
    const combat = this.viewed;
    const list = this.combats;
    const at = combat ? list.indexOf(combat) : -1;
    const turns = combat?.turns ?? [];
    const row = (c, i) => {
      const active = combat.started && i === combat.turn;
      const init = c.initiative === null ? (c.isOwner ? `<a class="combatant-control roll" data-action="rollInitiative" data-tooltip="Roll initiative" aria-label="Roll initiative"><i class="fa-solid fa-dice-d10"></i></a>` : "")
        : `<span class="initiative">${escapeHTML(c.initiative)}</span>`;
      return `<li class="combatant${active ? " active" : ""}${c.isDefeated ? " defeated" : ""}${c.hidden ? " hidden" : ""}" data-combatant-id="${c.id}" data-entry-id="${c.id}">
        ${c.img ? `<img class="token-image" src="${escapeHTML(c.img)}" alt="">` : ""}
        <div class="token-name"><strong class="name">${escapeHTML(c.name)}</strong>
          ${isGM() ? `<span class="combatant-controls"><a data-action="toggleHidden" data-tooltip="Hide or show" aria-label="Hide or show"><i class="fa-solid fa-eye-slash"></i></a><a data-action="toggleDefeated" data-tooltip="Defeated" aria-label="Defeated"><i class="fa-solid fa-skull"></i></a></span>` : ""}</div>
        <div class="token-initiative">${init}</div></li>`;
    };
    const gm = isGM();
    return `<header class="combat-tracker-header">
        <nav class="encounters flexrow">
          ${gm ? `<a class="combat-button" data-action="createCombat" data-tooltip="A new encounter" aria-label="New encounter"><i class="fa-solid fa-plus"></i></a>` : ""}
          ${list.length > 1 ? `<a class="combat-button" data-action="previousCombat" aria-label="Previous encounter"><i class="fa-solid fa-caret-left"></i></a>` : ""}
          <h3 class="encounter-title">${combat ? `Encounter ${at + 1} / ${list.length}` : "No combat encounter"}</h3>
          ${list.length > 1 ? `<a class="combat-button" data-action="nextCombat" aria-label="Next encounter"><i class="fa-solid fa-caret-right"></i></a>` : ""}
          ${gm && combat ? `<a class="combat-button" data-action="endCombat" data-tooltip="End the encounter" aria-label="End the encounter"><i class="fa-solid fa-trash"></i></a>` : ""}
        </nav>
        ${combat ? `<div class="encounter-controls flexrow">
          ${gm ? `<a class="combat-button" data-action="rollAll" data-tooltip="Roll for everyone" aria-label="Roll for everyone"><i class="fa-solid fa-users"></i></a>
            <a class="combat-button" data-action="rollNPC" data-tooltip="Roll for the Storyteller's characters" aria-label="Roll for NPCs"><i class="fa-solid fa-users-cog"></i></a>` : ""}
          <h3 class="round">${combat.started ? `Round ${combat.round}` : "Not started"}</h3>
          ${gm ? `<a class="combat-button" data-action="resetAll" data-tooltip="Clear every initiative" aria-label="Reset initiative"><i class="fa-solid fa-undo"></i></a>` : ""}
        </div>` : ""}
      </header>
      <ol class="combat-tracker directory-list">${turns.filter(c => c.visible).map((c, i) => row(c, turns.indexOf(c))).join("")}</ol>
      ${combat ? `<nav class="combat-controls flexrow">
        ${!combat.started ? (gm ? `<button type="button" data-action="startCombat"><i class="fa-solid fa-play"></i> Begin Combat</button>` : "")
          : `<a class="combat-control" data-action="previousRound" data-tooltip="Previous round" aria-label="Previous round"><i class="fa-solid fa-step-backward"></i></a>
             <a class="combat-control" data-action="previousTurn" data-tooltip="Previous turn" aria-label="Previous turn"><i class="fa-solid fa-arrow-left"></i></a>
             ${gm ? `<button type="button" data-action="endCombat">End Combat</button>` : ""}
             <a class="combat-control" data-action="nextTurn" data-tooltip="Next turn" aria-label="Next turn"><i class="fa-solid fa-arrow-right"></i></a>
             <a class="combat-control" data-action="nextRound" data-tooltip="Next round" aria-label="Next round"><i class="fa-solid fa-step-forward"></i></a>`}
      </nav>` : `<p class="empty">${gm ? "Make an encounter with +, or put tokens into combat from their HUD." : "No combat encounter."}</p>`}`;
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const el = this._element;
    if ( !el || el.dataset.wired ) return;
    el.dataset.wired = "1";
    el.addEventListener("click", ev => {
      const a = ev.target.closest("[data-action]");
      if ( !a || !el.contains(a) ) {
        // A click on a combatant shows its token on the map
        const li = ev.target.closest("[data-combatant-id]");
        const t = li && this.viewed?.combatants.get(li.dataset.combatantId)?.token?.object;
        if ( t ) { t.control?.({releaseOthers: true}); globalThis.canvas?.animatePan?.({x: t.center?.x ?? t.x, y: t.center?.y ?? t.y}); }
        return;
      }
      ev.preventDefault();
      this._onAction(a.dataset.action, a.closest("[data-combatant-id]")?.dataset.combatantId).catch(err => console.error(`WoDX stand-in | combat tracker: ${a.dataset.action} failed`, err));
    });
    this._menu = new ContextMenu(el, "[data-combatant-id]", () => this._getEntryContextOptions());
  }

  async _onAction(action, combatantId) {
    const combat = this.viewed;
    const c = combatantId ? combat?.combatants.get(combatantId) : null;
    switch ( action ) {
      case "createCombat": {
        const made = await globalThis.Combat.implementation.create({scene: globalThis.canvas?.scene?.id ?? null, active: true});
        this._viewedId = made?.id;
        await made?.activate?.();
        return this.render();
      }
      case "previousCombat": case "nextCombat": {
        const list = this.combats, i = list.indexOf(combat);
        const n = list[(i + (action === "nextCombat" ? 1 : -1) + list.length) % list.length];
        this._viewedId = n?.id;
        await n?.activate?.();
        return this.render();
      }
      case "endCombat": return combat?.endCombat();
      case "startCombat": return combat?.startCombat();
      case "nextTurn": return combat?.nextTurn();
      case "previousTurn": return combat?.previousTurn();
      case "nextRound": return combat?.nextRound();
      case "previousRound": return combat?.previousRound();
      case "rollAll": return combat?.rollAll();
      case "rollNPC": return combat?.rollNPC();
      case "resetAll": return combat?.resetAll();
      case "rollInitiative": return c && combat.rollInitiative([c.id]);
      case "toggleHidden": return c?.update({hidden: !c.hidden});
      case "toggleDefeated": {
        if ( !c ) return;
        const defeated = !c.defeated;
        await c.update({defeated});
        const dead = globalThis.CONFIG?.specialStatusEffects?.DEFEATED ?? "dead";
        if ( c.actor && globalThis.CONFIG?.statusEffects?.some(s => s.id === dead) ) await c.actor.toggleStatusEffect(dead, {active: defeated, overlay: true});
        return;
      }
    }
  }

  /** A combatant's menu: Foundry's choices, then what modules add. */
  _getEntryContextOptions() {
    const get = li => this.viewed?.combatants.get(li?.dataset?.combatantId ?? li?.[0]?.dataset?.combatantId);
    const options = [
      {name: "Set Initiative", icon: '<i class="fa-solid fa-pen"></i>', condition: li => !!get(li)?.isOwner, callback: async li => {
        const c = get(li);
        const got = await globalThis.foundry.applications.api.DialogV2.input({window: {title: `Initiative: ${c.name}`}, rejectClose: false,
          content: `<div class="form-group"><label>Initiative</label><input type="number" name="initiative" value="${escapeHTML(c.initiative ?? "")}" autofocus></div>`});
        if ( got && got.initiative !== undefined && got.initiative !== "" ) return c.update({initiative: Number(got.initiative)});
      }},
      {name: "Reroll Initiative", icon: '<i class="fa-solid fa-dice-d10"></i>', condition: li => !!get(li)?.isOwner, callback: li => this.viewed.rollInitiative([get(li).id])},
      {name: "Clear Initiative", icon: '<i class="fa-solid fa-undo"></i>', condition: li => !!get(li)?.isOwner && get(li)?.initiative !== null, callback: li => get(li).update({initiative: null})},
      {name: "Remove Combatant", icon: '<i class="fa-solid fa-trash"></i>', condition: () => isGM(), callback: li => get(li)?.delete()}
    ];
    hooks()?.callAll("getCombatantContextOptions", this, options);
    hooks()?.callAll("getCombatTrackerEntryContext", this, options);
    const seen = new Set();
    return options.filter(o => o && !seen.has(o.name) && seen.add(o.name));
  }
}

/** Draw the tracker again when an encounter or a combatant changes. */
export function wireCombatTracker(tracker) {
  let t = null;
  const soon = () => {
    clearTimeout(t);
    t = setTimeout(() => {
      // The sidebar's tracker and, when it is popped out, its window
      for ( const app of [tracker, instances.get("combat-popout")] ) if ( app?.rendered ) app.render().catch(() => null);
    }, 40);
  };
  for ( const h of ["createCombat", "updateCombat", "deleteCombat", "createCombatant", "updateCombatant", "deleteCombatant", "updateActor", "canvasReady"] ) hooks()?.on(h, soon);
  return tracker;
}
