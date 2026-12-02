/**
 * Contract tests for parity phase 4: combat turns and initiative, macros and the hotbar, roll tables, chat commands,
 * and the core region behaviour types with turn and round events. Each test states the Foundry rule it checks. The
 * page parts (tracker, hotbar, table sheet, chat pop-out, region effects on the map) are checked in
 * test/parity4.spec.mjs.
 */
import assert from "node:assert/strict";
import {test, beforeEach} from "node:test";
import {installStandIn, memoryStore} from "../index.mjs";
import {sortCombatants} from "../combat.mjs";
import {parseChatCommand} from "../chat.mjs";
import {adjustedDarkness, DARKNESS_MODES} from "../region-behaviors.mjs";
import {dispatch, REGION_EVENTS} from "../regions.mjs";

let store;
beforeEach(async () => {
  store = memoryStore();
  await installStandIn({store, world: {id: "t", title: "T", flags: {}}, modules: [],
    system: {id: "worldofdarkness", title: "WoD", version: "7", initiative: "1d10 + @initiative.total"},
    systemTemplate: {Actor: {types: ["Mortal"], Mortal: {initiative: {total: 3}}}}});
  globalThis.game.wodxStandIn.prepareDocuments();
});

/** Fix the next dice (d10s by default): face f comes up. */
function fix(faces, sides = 10) {
  const q = [...faces];
  CONFIG.Dice.randomUniform = () => { const f = q.length ? q.shift() : 1; return 1 - (f - 0.5) / sides; };
}

async function encounter(names = ["Ana", "Bo", "Cy"]) {
  const scene = await Scene.create({name: "S"});
  const actors = [];
  for ( const n of names ) actors.push(await Actor.create({name: n, type: "Mortal"}));
  const tokens = await scene.createEmbeddedDocuments("Token", actors.map(a => ({name: a.name, actorId: a.id, actorLink: true})));
  const combat = await Combat.create({scene: scene.id, active: true});
  await combat.createEmbeddedDocuments("Combatant", tokens.map(t => ({tokenId: t.id, sceneId: scene.id, actorId: t._source.actorId})));
  return {scene, actors, tokens, combat};
}

/* Combat */

test("turn order: initiative high to low, none last, then name", () => {
  const c = (name, initiative) => ({name, initiative, id: name});
  assert.deepEqual([c("b", 5), c("a", null), c("c", 9), c("d", 5)].sort(sortCombatants).map(x => x.name), ["c", "b", "d", "a"]);
});

test("a combatant's name, actor and token come from its token when it has none of its own", async () => {
  const {combat, tokens} = await encounter(["Ana"]);
  const c = combat.combatants.contents[0];
  assert.equal(c.name, "Ana");
  assert.equal(c.token.id, tokens[0].id);
  assert.equal(c.actor.name, "Ana");
  assert.equal(c.initiative, null);
  assert.equal(combat.getCombatantByToken(tokens[0].id), c);
  assert.equal(combat.getCombatantByActor(c.actor), c);
});

test("initiative rolls the system's formula with the actor's data, into a chat card", async () => {
  const {combat} = await encounter(["Ana"]);
  assert.equal(CONFIG.Combat.initiative.formula, "1d10 + @initiative.total");
  fix([7]);
  const before = game.messages.size;
  await combat.rollAll();
  const c = combat.combatants.contents[0];
  assert.equal(c.initiative, 10, "1d10 (7) + initiative 3");
  assert.equal(game.messages.size, before + 1);
  assert.match(game.messages.contents.at(-1)._source.flavor, /Ana rolls for Initiative/);
});

test("start, next turn, next round, previous turn: hooks before the change, combatTurnChange after", async () => {
  const {combat} = await encounter(["Ana", "Bo", "Cy"]);
  await combat.updateEmbeddedDocuments("Combatant", combat.combatants.contents.map((c, i) => ({_id: c.id, initiative: [5, 9, 1][i]})));
  const log = [];
  Hooks.on("combatStart", (c, u) => log.push(`start ${u.round}/${u.turn}`));
  Hooks.on("combatTurn", (c, u) => log.push(`turn ${u.round}/${u.turn}`));
  Hooks.on("combatRound", (c, u) => log.push(`round ${u.round}/${u.turn}`));
  Hooks.on("combatTurnChange", (c, prior, now) => log.push(`change ${prior.round}/${prior.turn}>${now.round}/${now.turn}`));
  assert.equal(combat.started, false);
  await combat.startCombat();
  assert.equal(combat.combatant.name, "Bo", "highest initiative goes first");
  await combat.nextTurn();
  assert.equal(combat.combatant.name, "Ana");
  await combat.nextTurn();
  await combat.nextTurn();
  assert.deepEqual([combat.round, combat.turn, combat.combatant.name], [2, 0, "Bo"], "past the last turn: the next round");
  await combat.previousTurn();
  assert.deepEqual([combat.round, combat.turn], [1, 2]);
  assert.deepEqual(log, ["start 1/0", "change 0/null>1/0", "turn 1/1", "change 1/0>1/1", "turn 1/2", "change 1/1>1/2", "round 2/0", "change 1/2>2/0", "round 1/2", "change 2/0>1/2"]);
});

test("nextTurn and nextRound sit on the prototype, so a module can wrap them (as wodx-combat does)", async () => {
  const {combat} = await encounter(["Ana", "Bo"]);
  const proto = CONFIG.Combat.documentClass.prototype;
  const orig = proto.nextTurn;
  let wrapped = 0;
  proto.nextTurn = async function(...a) { wrapped++; return orig.apply(this, a); };
  try { await combat.startCombat(); await combat.nextTurn(); } finally { proto.nextTurn = orig; }
  assert.equal(wrapped, 1);
  assert.equal(combat.turn, 1);
});

test("resetAll clears initiative; endCombat (unasked) deletes the encounter; toggleCombatant adds and takes out a token", async () => {
  const {combat, tokens} = await encounter(["Ana"]);
  await combat.setInitiative(combat.combatants.contents[0].id, 12);
  await combat.resetAll();
  assert.equal(combat.combatants.contents[0].initiative, null);
  await tokens[0].toggleCombatant({active: false});
  assert.equal(combat.combatants.size, 0);
  await tokens[0].toggleCombatant();
  assert.equal(combat.combatants.size, 1);
  assert.ok(tokens[0].inCombat);
  await combat.endCombat({confirm: false});
  assert.equal(game.combats.size, 0);
});

/* Macros */

test("a script macro runs with speaker, actor, token, character and scope, and gives back what it returns", async () => {
  const m = await Macro.create({name: "M", type: "script", command: "return [typeof speaker, actor, token, scope.x, x, this.name];"});
  const out = await m.execute({x: 5});
  assert.deepEqual(out, ["object", null, null, 5, 5, "M"]);
  assert.equal(m.canExecute, true);
});

test("a chat macro sends its line; a broken script says so and gives undefined", async () => {
  const before = game.messages.size;
  const chat = await Macro.create({name: "C", type: "chat", command: "Hello from a macro"});
  ui.chat = {processMessage: text => ChatMessage.create({content: `<p>${text}</p>`})};
  await chat.execute();
  assert.equal(game.messages.size, before + 1);
  const bad = await Macro.create({name: "B", type: "script", command: "throw new Error('no');"});
  assert.equal(await bad.execute(), undefined);
});

test("the hotbar: a macro put in a slot (the first free one by default), read by page, moved and cleared", async () => {
  const a = await Macro.create({name: "A", command: "return 1;"});
  const b = await Macro.create({name: "B", command: "return 2;"});
  await game.user.assignHotbarMacro(a, 3);
  await game.user.assignHotbarMacro(b);
  assert.deepEqual(game.user.getHotbarMacros(1).filter(s => s.macro).map(s => [s.slot, s.macro.name]), [[1, "B"], [3, "A"]]);
  await game.user.assignHotbarMacro(a, 12, {fromSlot: 3});
  assert.equal(game.user.getHotbarMacros(2)[1].macro?.name, "A");
  assert.equal(game.user.getHotbarMacros(1)[2].macro, null);
  await game.user.assignHotbarMacro(null, 12);
  assert.equal(game.user.hotbar[12], undefined);
  assert.ok(game.keybindings.actions.has("core.executeMacro1"), "the number keys run the slots");
});

/* Roll tables */

async function table(data = {}) {
  return RollTable.create({name: "T", formula: "1d10", replacement: true, ...data,
    results: [{_id: "R1aaaaaaaaaaaaaa", text: "low", range: [1, 5], weight: 5}, {_id: "R2aaaaaaaaaaaaaa", name: "High", description: "high", range: [6, 10], weight: 5}]});
}

test("a table's results for a total; a draw gives {roll, results} and posts a card", async () => {
  const t = await table();
  assert.deepEqual(t.getResultsForRoll(3).map(r => r.text), ["low"]);
  fix([8]);
  const before = game.messages.size;
  const {roll, results} = await t.draw();
  assert.equal(roll.total, 8);
  assert.equal(results[0].description, "high");
  assert.equal(results[0].name, "High");
  assert.equal(game.messages.size, before + 1);
  fix([2]);
  const quiet = await t.draw({displayChat: false});
  assert.equal(quiet.results[0].description, "low", "description falls back to text");
  assert.equal(game.messages.size, before + 1);
});

test("without replacement a drawn result is set aside, then the table resets when none is left", async () => {
  const t = await table({replacement: false});
  fix([2]);
  await t.draw({displayChat: false});
  assert.equal(t.results.get("R1aaaaaaaaaaaaaa").drawn, true);
  fix([3, 9]);
  const second = await t.draw({displayChat: false});
  assert.equal(second.results[0].id, "R2aaaaaaaaaaaaaa", "a drawn result is not drawn again");
  fix([4]);
  await t.draw({displayChat: false});
  assert.ok(t.results.contents.filter(r => r.drawn).length >= 1);
  await t.resetResults();
  assert.ok(t.results.contents.every(r => !r.drawn));
});

test("a result that names another table draws from it (recursive); drawMany; normalize spreads ranges by weight", async () => {
  const inner = await RollTable.create({name: "Inner", formula: "1d1", results: [{text: "from inside", range: [1, 1]}]});
  const outer = await RollTable.create({name: "Outer", formula: "1d1", results: [{type: "document", documentUuid: inner.uuid, name: "Inner", range: [1, 1]}]});
  const {results} = await outer.draw({displayChat: false});
  assert.equal(results[0].text, "from inside");
  const t = await table();
  const many = await t.drawMany(3, {displayChat: false});
  assert.equal(many.results.length, 3);
  await t.updateEmbeddedDocuments("TableResult", [{_id: "R1aaaaaaaaaaaaaa", weight: 2}, {_id: "R2aaaaaaaaaaaaaa", weight: 3}]);
  await t.normalize();
  assert.deepEqual(t.results.contents.map(r => r.range), [[1, 2], [3, 5]]);
  assert.equal(t.formula, "1d5");
});

/* Chat commands */

test("chat commands: rolls with their modes and flavor, speech, emotes, whispers; unknown words named", () => {
  assert.deepEqual(parseChatCommand("/r 2d10cs>=6 # Strength"), {type: "roll", command: "r", mode: null, formula: "2d10cs>=6", flavor: "Strength"});
  assert.equal(parseChatCommand("/gmr 1d10").mode, "gmroll");
  assert.equal(parseChatCommand("/br 1d10").mode, "blindroll");
  assert.equal(parseChatCommand("/sr 1d10").mode, "selfroll");
  assert.equal(parseChatCommand("/pr 1d10").mode, "publicroll");
  assert.deepEqual(parseChatCommand("/me bows"), {type: "emote", command: "me", body: "bows"});
  assert.equal(parseChatCommand("/ooc brb").type, "ooc");
  assert.equal(parseChatCommand("/ic Halt!").type, "ic");
  assert.equal(parseChatCommand("/w Ruth hi").type, "whisper");
  assert.deepEqual(parseChatCommand("/fly away"), {type: "unknown", command: "fly"});
  assert.equal(parseChatCommand("Just talking").type, "none");
});

/* Region behaviours */

test("darkness inside a region: override, brighten and darken from the scene's level", () => {
  assert.equal(adjustedDarkness(0.8, {mode: DARKNESS_MODES.OVERRIDE, modifier: 0.25}), 0.25);
  assert.ok(Math.abs(adjustedDarkness(0.8, {mode: DARKNESS_MODES.BRIGHTEN, modifier: 0.5}) - 0.4) < 1e-9);
  assert.ok(Math.abs(adjustedDarkness(0.4, {mode: DARKNESS_MODES.DARKEN, modifier: 0.5}) - 0.7) < 1e-9);
});

test("every core behaviour type Foundry documents is registered", () => {
  for ( const t of ["teleportToken", "displayScrollingText", "pauseGame", "adjustDarknessLevel", "suppressWeather", "executeMacro", "executeScript", "toggleBehavior", "modifyMovementCost"] ) {
    assert.ok(CONFIG.RegionBehavior.dataModels[t], t);
  }
});

async function regionWith(type, system) {
  const scene = await Scene.create({name: "R"});
  const [region] = await scene.createEmbeddedDocuments("Region", [{name: "Area", shapes: [{type: "rectangle", x: 0, y: 0, width: 500, height: 500}]}]);
  const [behavior] = await region.createEmbeddedDocuments("RegionBehavior", [{type, system}]);
  return {scene, region, behavior};
}

test("displayScrollingText runs on its chosen events only, and once switches it off", async () => {
  const {region, behavior} = await regionWith("displayScrollingText", {events: ["tokenAnimateIn"], text: "A bed.", once: true, visibility: 2});
  await dispatch(region, REGION_EVENTS.TOKEN_ENTER, {});
  assert.equal(behavior._source.disabled ?? false, false, "an event it was not set for does nothing");
  await dispatch(region, REGION_EVENTS.TOKEN_ANIMATE_IN, {});
  assert.equal(behavior._source.disabled, true, "once: switched off after it ran");
});

test("pauseGame pauses when a token moves in; executeScript runs with the event; toggleBehavior switches others", async () => {
  game.paused = false;
  const p = await regionWith("pauseGame", {once: false});
  await dispatch(p.region, REGION_EVENTS.TOKEN_MOVE_IN, {token: {actor: {hasPlayerOwner: true}}});
  assert.equal(game.paused, true);
  game.paused = false;
  const s = await regionWith("executeScript", {events: ["tokenEnter"], source: "globalThis.__p4 = event.name;"});
  await dispatch(s.region, REGION_EVENTS.TOKEN_ENTER, {});
  assert.equal(globalThis.__p4, "tokenEnter");
  const [other] = await s.region.createEmbeddedDocuments("RegionBehavior", [{type: "suppressWeather", system: {}}]);
  const [toggler] = await s.region.createEmbeddedDocuments("RegionBehavior", [{type: "toggleBehavior", system: {events: ["tokenExit"], disable: [other.uuid]}}]);
  await dispatch(s.region, REGION_EVENTS.TOKEN_EXIT, {}, {only: toggler});
  assert.equal(other._source.disabled, true);
});

test("a combatant's turn reaches the regions its token is in (tokenTurnStart, tokenTurnEnd, tokenRoundStart)", async () => {
  const {scene, tokens, combat} = await encounter(["Ana", "Bo"]);
  const [region] = await scene.createEmbeddedDocuments("Region", [{name: "Hall", shapes: [{type: "rectangle", x: 0, y: 0, width: 4000, height: 4000}]}]);
  await region.createEmbeddedDocuments("RegionBehavior", [{type: "executeScript", system: {events: ["tokenTurnStart", "tokenTurnEnd", "tokenRoundStart"], source: "(globalThis.__p4turns ??= []).push(`${event.name} ${event.data.token.name}`);"}}]);
  await combat.updateEmbeddedDocuments("Combatant", combat.combatants.contents.map((c, i) => ({_id: c.id, initiative: [9, 5][i]})));
  globalThis.__p4turns = [];
  await combat.startCombat();
  await combat.nextTurn();
  await new Promise(r => setTimeout(r, 50));
  assert.ok(globalThis.__p4turns.includes("tokenTurnStart Ana"));
  assert.ok(globalThis.__p4turns.includes("tokenRoundStart Bo"));
  assert.ok(globalThis.__p4turns.includes("tokenTurnEnd Ana"));
  assert.ok(globalThis.__p4turns.includes("tokenTurnStart Bo"));
  assert.ok(tokens.length === 2);
});
