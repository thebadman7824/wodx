/**
 * Roll tables for the WoDX stand-in, as Foundry documents them. A table rolls its formula (or 1d<number of faces the
 * results cover>) and gives the results whose range holds the total; draw() also marks them drawn when the table is
 * without replacement, follows a result that names another table (recursive), and posts a chat card unless asked not
 * to. drawMany, roll, getResultsForRoll, resetResults, normalize and toMessage are there too. A result reads its name,
 * description (text), img, type and the document it names. The table's sheet lists the results with a Roll button.
 * Written for WoDX from Foundry's documented API; no Foundry source, styles or art were used.
 */
import {RollTable, TableResult} from "./records.mjs";
import {assignableFields} from "./records.mjs";
import {ApplicationV2} from "./apps.mjs";
import {escapeHTML} from "./utils.mjs";

const hooks = () => globalThis.Hooks;

/* Results */

Object.defineProperties(TableResult.prototype, {
  /** The result's words: description in Foundry 13 and later, text before. */
  /** The document the result names: documentUuid (Foundry 13 and later), else collection and id. */
  documentUuid: {configurable: true, get() {
    const s = this._source;
    if ( s.documentUuid ) return s.documentUuid;
    if ( s.documentCollection && s.documentId ) {
      return s.documentCollection.includes(".") ? `Compendium.${s.documentCollection}.${s.documentId}` : `${globalThis.game?.collections?.get?.(s.documentCollection)?.documentName ?? s.documentCollection}.${s.documentId}`;
    }
    return null;
  }}
});

/** The result as one line of a chat card. */
TableResult.prototype.getChatText = function() {
  const uuid = this.documentUuid;
  return uuid ? `@UUID[${uuid}]{${this.name}}` : (this.description || this.name);
};

/* Tables */

Object.defineProperties(RollTable.prototype, {
});

/** The formula to roll: the table's own, or 1d<the highest number a result covers>. */
RollTable.prototype._formula = function() {
  if ( this.formula ) return this.formula;
  const top = Math.max(0, ...this.results.contents.map(r => r.range[1]));
  return `1d${top || 1}`;
};

/** The results whose range holds a total (and are not drawn yet, on a table without replacement). */
RollTable.prototype.getResultsForRoll = function(value) {
  return this.results.filter(r => !r.drawn && value >= r.range[0] && value <= r.range[1]);
};

/** The most rolls one draw makes looking for a result (a table whose ranges leave gaps, or most results set aside). */
export const MAX_ROLLS = 1000;

/**
 * Roll the table: {roll, results}. On a table without replacement only results not drawn yet count, and when none is
 * left nothing comes back (with a warning, as in Foundry; resetResults puts them back). The formula is rolled again
 * until a total lands on a result that counts. A result naming another table is replaced by a roll on that table.
 * Nothing is marked here: draw() marks what it drew.
 */
RollTable.prototype.roll = async function({roll = null, recursive = true, _depth = 0} = {}) {
  if ( _depth > 5 ) throw new Error(`The roll table ${this.name} names itself too many times over`);
  const r0 = roll ? (roll._evaluated ? roll : await roll.evaluate()) : null;
  if ( !this.results.some(r => !r.drawn) ) {
    globalThis.ui?.notifications?.warn(`There are no results left in the ${this.name} table to draw.`);
    return {roll: r0, results: [], _own: []};
  }
  const Roll = globalThis.Roll;
  let results = [], tries = 0, theRoll = r0;
  do {
    theRoll = (tries === 0 && r0) ? r0 : await new Roll(this._formula()).evaluate();
    results = this.getResultsForRoll(theRoll.total);
  } while ( !results.length && ++tries < MAX_ROLLS );
  if ( !results.length ) {
    globalThis.ui?.notifications?.warn(`No result of the ${this.name} table matched its roll ${this._formula()}.`);
    return {roll: theRoll, results: [], _own: []};
  }
  const own = results.slice();
  // A result that names another table draws from it in its place
  if ( recursive ) {
    const out = [];
    for ( const res of results ) {
      const target = res.documentUuid ? await globalThis.fromUuid(res.documentUuid) : null;
      if ( target?.documentName === "RollTable" && target !== this ) out.push(...(await target.roll({recursive, _depth: _depth + 1})).results);
      else out.push(res);
    }
    results = out;
  }
  return {roll: theRoll, results, _own: own};
};

/**
 * Mark drawn results as set aside: each in its own table, on tables without replacement (a pack's table is left as
 * it is). own: this table's own results, the ones that named a subtable included.
 */
async function setAside(table, own, results) {
  const byTable = new Map();
  for ( const r of [...own, ...results] ) {
    const t = r.parent;
    if ( !t || t.replacement || t.pack ) continue;
    if ( !byTable.has(t) ) byTable.set(t, new Set());
    byTable.get(t).add(r.id);
  }
  for ( const [t, ids] of byTable ) {
    const fresh = [...ids].filter(id => !t.results.get(id)?.drawn);
    if ( fresh.length ) await t.updateEmbeddedDocuments("TableResult", fresh.map(_id => ({_id, drawn: true})));
  }
}

/** Draw: roll, set the results aside (without replacement), and post a card (displayChat). Returns {roll, results}. */
RollTable.prototype.draw = async function({roll = null, recursive = true, results = [], displayChat = true, rollMode = null} = {}) {
  let drawn = results, own = results;
  if ( !drawn.length ) {
    const got = await this.roll({roll, recursive});
    roll = got.roll;
    drawn = got.results;
    own = got._own ?? got.results;
  }
  if ( !drawn.length ) return {roll, results: []};
  if ( hooks()?.call("preDrawRollTable", this, drawn, {roll, displayChat, rollMode}) === false ) return {roll, results: []};
  await setAside(this, own, drawn);
  if ( displayChat ) await this.toMessage(drawn, {roll, messageOptions: {rollMode}});
  hooks()?.callAll("drawRollTable", this, drawn, {roll, displayChat, rollMode});
  return {roll, results: drawn};
};

/**
 * Several draws at once, as one draw: {roll, results}. Each roll sets its results aside before the next (without
 * replacement); the draw hooks fire once and one card shows every result. A roll given is used for the first draw.
 */
RollTable.prototype.drawMany = async function(number, {roll = null, recursive = true, displayChat = true, rollMode = null} = {}) {
  const all = [];
  const rolls = [];
  for ( let i = 0; i < number; i++ ) {
    const got = await this.roll({roll: i === 0 ? roll : null, recursive});
    if ( !got.results.length ) break;
    all.push(...got.results);
    if ( got.roll ) rolls.push(got.roll);
    await setAside(this, got._own ?? got.results, got.results);
  }
  if ( !all.length ) return {roll: rolls[0] ?? null, results: []};
  if ( hooks()?.call("preDrawRollTable", this, all, {roll: rolls[0] ?? null, displayChat, rollMode}) === false ) return {roll: rolls[0] ?? null, results: []};
  if ( displayChat ) await this.toMessage(all, {roll: rolls[0] ?? null, rolls, messageOptions: {rollMode}});
  hooks()?.callAll("drawRollTable", this, all, {roll: rolls[0] ?? null, displayChat, rollMode});
  return {roll: rolls[0] ?? null, results: all};
};

/** The chat card of a draw: the table's name and each result, with the roll when the table shows it. */
RollTable.prototype.toMessage = async function(results, {roll = null, rolls = null, messageData = {}, messageOptions = {}} = {}) {
  const CM = globalThis.ChatMessage;
  const lines = results.map(r => `<li class="table-result">${r.img ? `<img src="${escapeHTML(r.img)}" alt="" width="32" height="32"> ` : ""}<div class="result-text">${r.getChatText()}</div></li>`).join("");
  const enrich = globalThis.TextEditor?.enrichHTML ? await globalThis.TextEditor.enrichHTML(lines) : lines;
  const data = {speaker: CM.getSpeaker?.({}) ?? {}, flavor: `Draws ${results.length} result${results.length === 1 ? "" : "s"} from the ${escapeHTML(this.name)} table.`,
    content: `<div class="table-draw"><ol class="table-results">${enrich}</ol></div>`, rolls: this.displayRoll ? (rolls?.length ? rolls : (roll ? [roll] : [])) : [],
    sound: globalThis.CONFIG?.sounds?.dice, flags: {core: {RollTable: this.id}}, ...messageData};
  if ( messageOptions.rollMode ) CM.applyMode?.(data, messageOptions.rollMode);
  return CM.create(data);
};

/** Every result back in the table. */
RollTable.prototype.resetResults = async function() {
  const drawn = this.results.filter(r => r.drawn);
  if ( drawn.length ) await this.updateEmbeddedDocuments("TableResult", drawn.map(r => ({_id: r.id, drawn: false})));
  return this;
};

/** Spread the ranges by each result's weight, from 1 up, and set the formula to match. */
RollTable.prototype.normalize = async function() {
  // An empty table has nothing to spread: it is left as it is
  if ( !this.results.size ) return this;
  let at = 1;
  const updates = this.results.contents.slice().sort((a, b) => a.range[0] - b.range[0]).map(r => {
    const w = Math.max(1, Math.round(r.weight));
    const range = [at, at + w - 1];
    at += w;
    return {_id: r.id, range};
  });
  await this.updateEmbeddedDocuments("TableResult", updates);
  return this.update({formula: `1d${at - 1}`});
};

/** A table's sheet: its results by range, and buttons to roll and to reset. */
export class RollTableSheet extends ApplicationV2 {
  static DEFAULT_OPTIONS = {id: "roll-table-{id}", classes: ["roll-table-sheet", "wodx-form"], window: {resizable: true, icon: "fa-solid fa-table-list"},
    position: {width: 520, height: 560}};
  constructor(options = {}) {
    super(options);
    if ( options.document ) { this._id = `RollTableSheet-${options.document.uuid.replace(/\./g, "-")}`; options.document.apps[this._id] = this; }
  }
  get document() { return this.options.document; }
  get title() { return `Roll Table: ${this.document?.name ?? ""}`; }
  async _renderHTML() {
    const t = this.document;
    const rows = t.results.contents.slice().sort((a, b) => a.range[0] - b.range[0]).map(r => `<li class="table-result${r.drawn ? " drawn" : ""}" data-result-id="${r.id}">
      <span class="range">${r.range[0] === r.range[1] ? r.range[0] : `${r.range[0]}–${r.range[1]}`}</span>
      ${r.img ? `<img src="${escapeHTML(r.img)}" alt="" width="24" height="24">` : ""}<span class="result-name">${escapeHTML(r.name || r.description || "")}</span>${r.drawn ? ' <i class="fa-solid fa-check" aria-label="drawn"></i>' : ""}</li>`).join("");
    return `<p class="hint">${escapeHTML(t._source.description ? t._source.description.replace(/<[^>]+>/g, "") : "")}</p>
      <p class="hint">Roll ${escapeHTML(t._formula())}${t.replacement ? "" : " · drawn results are set aside"} · ${t.results.size} results</p>
      <ol class="table-results">${rows}</ol>
      <footer class="form-footer">${t.replacement ? "" : `<button type="button" data-action="reset"><i class="fa-solid fa-rotate-left"></i> Reset</button>`}<button type="button" data-action="draw" class="default"><i class="fa-solid fa-dice-d20"></i> Roll</button></footer>`;
  }
  async _onClickAction(event, target) {
    const a = target.dataset.action;
    if ( a === "draw" ) { event.preventDefault(); await this.document.draw(); return this.render(); }
    if ( a === "reset" ) { event.preventDefault(); await this.document.resetResults(); return this.render(); }
    return super._onClickAction(event, target);
  }
  _onClose(options) { super._onClose(options); delete this.document?.apps?.[this._id]; }
}

// Fields stored under the same names: read through these getters, and still settable
assignableFields(TableResult.prototype, {
  range() { const r = this._source.range ?? [1, 1]; return [Number(r[0]), Number(r[1])]; },
  weight() { return Number(this._source.weight ?? 1); },
  drawn() { return !!this._source.drawn; },
  description() { return this._source.description ?? this._source.text ?? ""; },
  text() { return this._source.text ?? this._source.description ?? ""; },
  name() { return this._source.name ?? this._source.text ?? ""; },
  img() { return this._source.img ?? null; },
  type() { return this._source.type ?? "text"; }
});

// Fields stored under the same names: read through these getters, and still settable
assignableFields(RollTable.prototype, {
  formula() { return this._source.formula || ""; },
  replacement() { return this._source.replacement !== false; },
  displayRoll() { return this._source.displayRoll !== false; }
});
