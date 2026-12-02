/**
 * Combat for the WoDX stand-in, as Foundry's documented Combat and Combatant: the turn order (initiative high to low),
 * starting and ending an encounter, the next and previous turn and round, initiative rolled from
 * CONFIG.Combat.initiative.formula (or set), and the hooks Foundry fires (combatStart, combatTurn, combatRound before
 * the change, combatTurnChange after it). The methods sit on the classes' prototypes, so a module can wrap them as it
 * does in Foundry (wodx-combat wraps nextTurn and nextRound). Also the combat tracker, a sidebar tab.
 * Written for WoDX from Foundry's documented API; no Foundry source, styles or art were used.
 */
import {Combat, Combatant} from "./records.mjs";
import {escapeHTML} from "./utils.mjs";

const hooks = () => globalThis.Hooks;
const isGM = () => !!globalThis.game?.user?.isGM;

/** Foundry's turn order: initiative high to low (none last), then name, then id. */
export function sortCombatants(a, b) {
  const ia = Number.isFinite(a.initiative) ? a.initiative : -Infinity;
  const ib = Number.isFinite(b.initiative) ? b.initiative : -Infinity;
  return (ib - ia) || String(a.name ?? "").localeCompare(String(b.name ?? "")) || String(a.id).localeCompare(String(b.id));
}

/* Combatant */

Object.defineProperties(Combatant.prototype, {
  combat: {configurable: true, get() { return this.parent ?? null; }},
  sceneId: {configurable: true, get() { return this._source.sceneId ?? this.parent?._source.scene ?? null; }},
  tokenId: {configurable: true, get() { return this._source.tokenId ?? null; }},
  actorId: {configurable: true, get() { return this._source.actorId ?? null; }},
  initiative: {configurable: true, get() { const v = this._source.initiative; return v === null || v === undefined || v === "" ? null : Number(v); }},
  defeated: {configurable: true, get() { return !!this._source.defeated; }},
  hidden: {configurable: true, get() { return !!this._source.hidden; }},
  token: {configurable: true, get() {
    const scene = globalThis.game?.scenes?.get(this.sceneId);
    return scene?.tokens?.get(this.tokenId) ?? null;
  }},
  actor: {configurable: true, get() { return this.token?.actor ?? globalThis.game?.actors?.get(this.actorId) ?? null; }},
  name: {configurable: true, get() { return this._source.name || this.token?.name || this.actor?.name || "Unknown"; }},
  img: {configurable: true, get() { return this._source.img || this.token?._source?.texture?.src || this.actor?.img || null; }},
  isNPC: {configurable: true, get() { return !this.actor || !this.actor.hasPlayerOwner; }},
  isDefeated: {configurable: true, get() {
    const dead = globalThis.CONFIG?.specialStatusEffects?.DEFEATED ?? "dead";
    return this.defeated || !!this.actor?.statuses?.has?.(dead);
  }},
  isOwner: {configurable: true, get() { return isGM() || !!this.actor?.isOwner; }},
  visible: {configurable: true, get() { return isGM() || !this.hidden; }}
});

/** The roll for this combatant's initiative: the formula given, or CONFIG.Combat.initiative.formula, with its actor's data. */
Combatant.prototype._getInitiativeFormula = function() {
  return String(globalThis.CONFIG?.Combat?.initiative?.formula || "1d20");
};
Combatant.prototype.getInitiativeRoll = function(formula) {
  const Roll = globalThis.Roll;
  return new Roll(formula || this._getInitiativeFormula(), this.actor?.getRollData?.() ?? {});
};
Combatant.prototype.rollInitiative = async function(formula) {
  return this.combat?.rollInitiative([this.id], {formula});
};

/* Combat */

Object.defineProperties(Combat.prototype, {
  /** The combatants in turn order. */
  turns: {configurable: true, get() { return this.combatants.contents.slice().sort(sortCombatants); }},
  round: {configurable: true, get() { return Number(this._source.round ?? 0); }},
  turn: {configurable: true, get() { const t = this._source.turn; return t === null || t === undefined ? null : Number(t); }},
  started: {configurable: true, get() { return this.round > 0; }},
  combatant: {configurable: true, get() { return this.turn === null ? null : this.turns[this.turn] ?? null; }},
  nextCombatant: {configurable: true, get() { return this.turns[(this.turn ?? -1) + 1] ?? null; }},
  scene: {configurable: true, get() { return globalThis.game?.scenes?.get(this._source.scene) ?? null; }},
  isActive: {configurable: true, get() { return !!this._source.active; }},
  /** Where the encounter stands: {round, turn, combatantId, tokenId}. */
  current: {configurable: true, get() {
    const c = this.combatant;
    return {round: this.round, turn: this.turn, combatantId: c?.id ?? null, tokenId: c?.tokenId ?? null};
  }}
});

Combat.prototype.getCombatantByToken = function(token) {
  const id = typeof token === "string" ? token : token?.id;
  return this.combatants.find(c => c.tokenId === id) ?? null;
};
Combat.prototype.getCombatantsByToken = function(token) {
  const id = typeof token === "string" ? token : token?.id;
  return this.combatants.filter(c => c.tokenId === id);
};
Combat.prototype.getCombatantByActor = function(actor) {
  const id = typeof actor === "string" ? actor : actor?.id;
  return this.combatants.find(c => c.actorId === id) ?? null;
};
Combat.prototype.getCombatantsByActor = function(actor) {
  const id = typeof actor === "string" ? actor : actor?.id;
  return this.combatants.filter(c => c.actorId === id);
};

/** Make this the encounter on screen (the active one). */
Combat.prototype.activate = async function() {
  for ( const other of globalThis.game.combats.filter(c => c !== this && c._source.active) ) await other.update({active: false});
  return this.update({active: true});
};

/**
 * Move to a turn and round: combatTurn or combatRound fires before the change (a listener may change updateData),
 * combatTurnChange after it, as Foundry does.
 */
async function moveTo(combat, round, turn, {direction = 1, kind = "turn"} = {}) {
  const prior = combat.current;
  const updateData = {round, turn};
  const updateOptions = {direction, worldTime: {delta: 0}, turnEvents: true};
  hooks()?.callAll(kind === "round" ? "combatRound" : "combatTurn", combat, updateData, updateOptions);
  await combat.update(updateData, updateOptions);
  hooks()?.callAll("combatTurnChange", combat, prior, combat.current);
  return combat;
}

/** Start the encounter: round 1, the first turn (combatStart fires first). */
Combat.prototype.startCombat = async function() {
  const updateData = {round: 1, turn: 0};
  hooks()?.callAll("combatStart", this, updateData);
  const prior = this.current;
  await this.update(updateData);
  hooks()?.callAll("combatTurnChange", this, prior, this.current);
  return this;
};

/** The next turn; past the last combatant, the next round. Defeated combatants are skipped when the setting asks. */
Combat.prototype.nextTurn = async function() {
  const turns = this.turns;
  if ( !this.started ) return this.startCombat();
  let next = (this.turn ?? -1) + 1;
  const skip = (() => { try { return !!globalThis.game.settings.get("core", "combatTrackerConfig")?.skipDefeated; } catch { return false; } })();
  if ( skip ) while ( next < turns.length && turns[next]?.isDefeated ) next++;
  if ( next >= turns.length ) return this.nextRound();
  return moveTo(this, this.round, next, {direction: 1, kind: "turn"});
};

Combat.prototype.previousTurn = async function() {
  if ( !this.started ) return this;
  if ( (this.turn ?? 0) <= 0 ) {
    if ( this.round <= 1 ) return moveTo(this, 0, null, {direction: -1, kind: "round"});
    return moveTo(this, this.round - 1, Math.max(0, this.turns.length - 1), {direction: -1, kind: "round"});
  }
  return moveTo(this, this.round, this.turn - 1, {direction: -1, kind: "turn"});
};

Combat.prototype.nextRound = async function() {
  let turn = this.turn === null ? null : 0;
  const skip = (() => { try { return !!globalThis.game.settings.get("core", "combatTrackerConfig")?.skipDefeated; } catch { return false; } })();
  if ( skip && turn !== null ) { const t = this.turns; while ( turn < t.length && t[turn]?.isDefeated ) turn++; if ( turn >= t.length ) turn = 0; }
  return moveTo(this, this.round + 1, turn ?? 0, {direction: 1, kind: "round"});
};

Combat.prototype.previousRound = async function() {
  if ( this.round <= 0 ) return this;
  const round = this.round - 1;
  return moveTo(this, round, round === 0 ? null : 0, {direction: -1, kind: "round"});
};

/** End the encounter: asked first (unless {confirm: false}), then deleted. */
Combat.prototype.endCombat = async function({confirm = true} = {}) {
  if ( confirm ) {
    const ok = await globalThis.foundry.applications.api.DialogV2.confirm({window: {title: "End Combat Encounter"}, rejectClose: false,
      content: "<p>End this combat encounter and remove it from the tracker?</p>"});
    if ( !ok ) return null;
  }
  return this.delete();
};

/** Roll initiative for these combatants (ids), each into a chat card (messageOptions), keeping the current combatant's turn. */
Combat.prototype.rollInitiative = async function(ids, {formula = null, updateTurn = true, messageOptions = {}} = {}) {
  const list = (typeof ids === "string" ? [ids] : ids ?? []).map(id => this.combatants.get(id)).filter(Boolean);
  const currentId = this.combatant?.id;
  const updates = [];
  const messages = [];
  for ( const c of list ) {
    const roll = c.getInitiativeRoll(formula);
    await roll.evaluate();
    updates.push({_id: c.id, initiative: roll.total});
    const CM = globalThis.ChatMessage;
    messages.push({speaker: CM.getSpeaker?.({actor: c.actor, alias: c.name}) ?? {alias: c.name}, flavor: `${escapeHTML(c.name)} rolls for Initiative!`,
      rolls: [roll], content: `<div class="dice-roll"><div class="dice-formula">${escapeHTML(roll.formula)}</div><h4 class="dice-total">${roll.total}</h4></div>`,
      sound: globalThis.CONFIG?.sounds?.dice, flags: {core: {initiativeRoll: true}}, ...messageOptions});
  }
  if ( !updates.length ) return this;
  await this.updateEmbeddedDocuments("Combatant", updates);
  if ( updateTurn && currentId && this.started ) {
    const at = this.turns.findIndex(t => t.id === currentId);
    if ( at >= 0 && at !== this.turn ) await this.update({turn: at});
  }
  for ( const m of messages ) await globalThis.ChatMessage.create(m);
  return this;
};
Combat.prototype.rollAll = async function(options) {
  return this.rollInitiative(this.combatants.filter(c => c.isOwner && c.initiative === null).map(c => c.id), options);
};
Combat.prototype.rollNPC = async function(options) {
  return this.rollInitiative(this.combatants.filter(c => c.isOwner && c.isNPC && c.initiative === null).map(c => c.id), options);
};
Combat.prototype.resetAll = async function() {
  await this.updateEmbeddedDocuments("Combatant", this.combatants.map(c => ({_id: c.id, initiative: null})));
  return this.update({turn: this.started ? 0 : null});
};
Combat.prototype.setInitiative = async function(id, value) {
  return this.combatants.get(id)?.update({initiative: value});
};
/** The turn order, as Foundry's setupTurns gives it. */
Combat.prototype.setupTurns = function() { return this.turns; };

/* Tokens: add to or take out of the encounter (Foundry's TokenDocument.toggleCombatant / createCombatants) */
export function installTokenCombat(Token) {
  Token.prototype.toggleCombatant = async function({active} = {}) {
    const has = !!this.combatant;
    const want = active ?? !has;
    if ( want === has ) return this;
    if ( want ) {
      let combat = globalThis.game.combat ?? globalThis.game.combats.find(c => c._source.scene === this.parent?.id);
      if ( !combat ) combat = await Combat.implementation.create({scene: this.parent?.id ?? null, active: true});
      await combat.createEmbeddedDocuments("Combatant", [{tokenId: this.id, sceneId: this.parent?.id, actorId: this._source.actorId, hidden: !!this._source.hidden}]);
    } else {
      const c = this.combatant;
      await c?.delete();
    }
    return this;
  };
  Token.createCombatants = async function(tokens, {combat} = {}) {
    combat ??= globalThis.game.combat;
    if ( !combat ) combat = await Combat.implementation.create({scene: tokens[0]?.parent?.id ?? null, active: true});
    const fresh = tokens.filter(t => !combat.getCombatantByToken(t.id));
    await combat.createEmbeddedDocuments("Combatant", fresh.map(t => ({tokenId: t.id, sceneId: t.parent?.id, actorId: t._source.actorId, hidden: !!t._source.hidden})));
    return combat;
  };
}
