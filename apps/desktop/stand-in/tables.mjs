/**
 * Roll tables for the WoDX stand-in, as Foundry documents them. A table rolls its formula (or 1d<number of faces the
 * results cover>) and gives the results whose range holds the total; draw() also marks them drawn when the table is
 * without replacement, follows a result that names another table (recursive), and posts a chat card unless asked not
 * to. drawMany, roll, getResultsForRoll, resetResults, normalize and toMessage are there too. A result reads its name,
 * description (text), img, type and the document it names. The table's sheet lists the results with a Roll button.
 * Written for WoDX from Foundry's documented API; no Foundry source, styles or art were used.
 */
import {RollTable, TableResult} from "./records.mjs";
import {ApplicationV2} from "./apps.mjs";
import {escapeHTML} from "./utils.mjs";

const hooks = () => globalThis.Hooks;

/* Results */

Object.defineProperties(TableResult.prototype, {
  range: {configurable: true, get() { const r = this._source.range ?? [1, 1]; return [Number(r[0]), Number(r[1])]; }},
  weight: {configurable: true, get() { return Number(this._source.weight ?? 1); }},
  drawn: {configurable: true, get() { return !!this._source.drawn; }},
  /** The result's words: description in Foundry 13 and later, text before. */
  description: {configurable: true, get() { return this._source.description ?? this._source.text ?? ""; }},
  text: {configurable: true, get() { return this._source.text ?? this._source.description ?? ""; }},
  name: {configurable: true, get() { return this._source.name ?? this._source.text ?? ""; }},
  img: {configurable: true, get() { return this._source.img ?? null; }},
  type: {configurable: true, get() { return this._source.type ?? "text"; }},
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
  formula: {configurable: true, get() { return this._source.formula || ""; }},
  replacement: {configurable: true, get() { return this._source.replacement !== false; }},
  displayRoll: {configurable: true, get() { return this._source.displayRoll !== false; }}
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

/**
 * Roll the table: {roll, results}. On a table without replacement only results not drawn yet count; when none is
 * left the table starts again (Foundry asks to reset; with no one to ask, the app resets it).
 */
RollTable.prototype.roll = async function({roll = null, recursive = true, _depth = 0} = {}) {
  if ( _depth > 5 ) throw new Error(`The roll table ${this.name} names itself too many times over`);
  if ( !this.replacement && !this.results.some(r => !r.drawn) ) await this.resetResults();
  const Roll = globalThis.Roll;
  let results = [], tries = 0;
  roll = roll ? (roll._evaluated ? roll : await roll.evaluate()) : null;
  do {
    const r = roll ?? await new Roll(this._formula()).evaluate();
    results = this.getResultsForRoll(r.total);
    roll = r;
    if ( results.length || this.replacement ) break;
    roll = null;
  } while ( ++tries < 50 );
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
  return {roll, results};
};

/** Draw: roll, mark the results drawn (without replacement), and post a card (displayChat). Returns {roll, results}. */
RollTable.prototype.draw = async function({roll = null, recursive = true, results = [], displayChat = true, rollMode = null} = {}) {
  let drawn = results;
  if ( !drawn.length ) {
    const got = await this.roll({roll, recursive});
    roll = got.roll;
    drawn = got.results;
  }
  if ( hooks()?.call("preDrawRollTable", this, drawn, {roll, displayChat, rollMode}) === false ) return {roll, results: []};
  if ( !this.replacement && drawn.length ) {
    const own = drawn.filter(r => r.parent === this);
    if ( own.length ) await this.updateEmbeddedDocuments("TableResult", own.map(r => ({_id: r.id, drawn: true})));
  }
  if ( displayChat && drawn.length ) await this.toMessage(drawn, {roll, messageOptions: {rollMode}});
  hooks()?.callAll("drawRollTable", this, drawn, {roll, displayChat, rollMode});
  return {roll, results: drawn};
};

/** Several draws at once: {roll, results} with every result drawn. */
RollTable.prototype.drawMany = async function(number, {roll = null, recursive = true, displayChat = true, rollMode = null} = {}) {
  const all = [];
  const rolls = [];
  for ( let i = 0; i < number; i++ ) {
    const got = await this.draw({recursive, displayChat: false});
    all.push(...got.results);
    if ( got.roll ) rolls.push(got.roll);
  }
  if ( displayChat && all.length ) await this.toMessage(all, {roll: rolls[0] ?? null, messageOptions: {rollMode}});
  return {roll: rolls[0] ?? null, results: all};
};

/** The chat card of a draw: the table's name and each result, with the roll when the table shows it. */
RollTable.prototype.toMessage = async function(results, {roll = null, messageData = {}, messageOptions = {}} = {}) {
  const CM = globalThis.ChatMessage;
  const lines = results.map(r => `<li class="table-result">${r.img ? `<img src="${escapeHTML(r.img)}" alt="" width="32" height="32"> ` : ""}<div class="result-text">${r.getChatText()}</div></li>`).join("");
  const enrich = globalThis.TextEditor?.enrichHTML ? await globalThis.TextEditor.enrichHTML(lines) : lines;
  const data = {speaker: CM.getSpeaker?.({}) ?? {}, flavor: `Draws ${results.length} result${results.length === 1 ? "" : "s"} from the ${escapeHTML(this.name)} table.`,
    content: `<div class="table-draw"><ol class="table-results">${enrich}</ol></div>`, rolls: roll && this.displayRoll ? [roll] : [],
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
