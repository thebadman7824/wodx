/**
 * Dice for the WoDX stand-in. A Roll reads numbers, dice (NdX, d%), + - * / with the usual order, parentheses
 * (also as a dice count or face count: "(2+3)d10"), dice pools ("{1d10, 2d6}kh") and @paths from the roll data.
 *
 * Dice modifiers, applied in the order written, with Foundry's documented meanings:
 *   r, rr        reroll once / reroll until no longer matching (bare: reroll 1s)
 *   x, xo        explode / explode only the first dice (bare: on the highest face)
 *   kh, kl, k    keep the highest / lowest N (default 1; k is kh)
 *   dh, dl, d    drop the highest / lowest N (default 1; d is dl)
 *   cs, cf       count successes / count failures (each counts 1, others 0)
 *   df, sf       deduct failures (each counts -1) / subtract failures (each counts minus its face)
 *   ms           margin of success (the term's total less the target)
 *   min, max     no result below / above N
 *   even, odd    count even / odd results
 * Comparisons: =, >, >=, <, <=; a bare number means "=". cs with no target counts the highest face, cf/df/sf with
 * no target count 1s. The total of a dice term is the sum of its active results' counts (or faces, without a count).
 *
 * Random numbers come from crypto.getRandomValues. Written for WoDX from Foundry's documented API; no Foundry source
 * was used.
 */
import {getProperty} from "./utils.mjs";

/** A uniform random number in [0, 1), as CONFIG.Dice.randomUniform gives. */
export function randomUniform() {
  const a = new Uint32Array(2);
  globalThis.crypto.getRandomValues(a);
  // 53 random bits
  return ((a[0] >>> 5) * 67108864 + (a[1] >>> 6)) / 9007199254740992;
}

/** The most extra dice one term may roll by exploding or rerolling, so a modifier that always matches still ends. */
export const MAX_EXTRA_DICE = 1000;

const formulaError = formula => new Error(`WoDX stand-in | this formula cannot be read: ${formula}`);

/** Whether a result meets a comparison ("=", ">", ">=", "<", "<="). */
export function compare(value, op, target) {
  switch ( op ) {
    case "=": case "==": return value === target;
    case ">": return value > target;
    case ">=": return value >= target;
    case "<": return value < target;
    case "<=": return value <= target;
    default: return false;
  }
}

/** One modifier as written ("cs>=6"): its name, comparison and number. */
const MODIFIER_RE = /^(rr|r|xo|x|kh|kl|k|dh|dl|df|d|cs|cf|sf|ms|min|max|even|odd)(<=|>=|<|>|=)?(\d+)?/;

export function parseModifier(text) {
  const m = MODIFIER_RE.exec(text);
  if ( !m ) return null;
  return {name: m[1], op: m[2] ?? null, value: m[3] === undefined ? null : Number(m[3]), text: m[0]};
}

/** Split a run of modifiers ("cs>=6df=1") into its parts; null when any part is not a modifier. */
export function splitModifiers(text) {
  const out = [];
  let rest = text;
  while ( rest.length ) {
    const m = parseModifier(rest);
    if ( !m ) return null;
    out.push(m.text);
    rest = rest.slice(m.text.length);
  }
  return out;
}

export class RollTerm {
  constructor({options = {}} = {}) { this.options = options; this._evaluated = false; }
  get isDeterministic() { return true; }
  get expression() { return this.formula; }
  toJSON() { return {class: this.constructor.name, options: this.options, evaluated: this._evaluated}; }
}

export class NumericTerm extends RollTerm {
  constructor({number = 0, options = {}} = {}) { super({options}); this.number = Number(number); }
  get formula() { return String(this.number); }
  get total() { return this.number; }
  evaluate() { this._evaluated = true; return this; }
  toJSON() { return {...super.toJSON(), number: this.number}; }
}

export class OperatorTerm extends RollTerm {
  constructor({operator = "+", options = {}} = {}) { super({options}); this.operator = operator; }
  get formula() { return ` ${this.operator} `; }
  get total() { return this.operator; }
  evaluate() { this._evaluated = true; return this; }
  toJSON() { return {...super.toJSON(), operator: this.operator}; }
}

/** Keep, drop, count and the other modifiers that work on a list of results; shared by dice and pools. */
function applyResultModifier(term, mod, {lowest = 1, highest = 6} = {}) {
  const active = () => term.results.filter(r => r.active);
  const n = mod.value ?? 1;
  const keepDrop = (keepHigh, keep) => {
    const sorted = active().sort((a, b) => a.result - b.result);
    // the results to discard
    let gone;
    if ( keep ) gone = keepHigh ? sorted.slice(0, Math.max(0, sorted.length - n)) : sorted.slice(Math.min(n, sorted.length));
    else gone = keepHigh ? sorted.slice(Math.max(0, sorted.length - n)) : sorted.slice(0, n);
    for ( const r of gone ) { r.discarded = true; r.active = false; }
  };
  switch ( mod.name ) {
    case "kh": case "k": return keepDrop(true, true);
    case "kl": return keepDrop(false, true);
    case "dh": return keepDrop(true, false);
    case "dl": case "d": return keepDrop(false, false);
    case "cs": case "even": case "odd": {
      const op = mod.op ?? "=", target = mod.value ?? highest;
      for ( const r of active() ) {
        const ok = mod.name === "even" ? r.result % 2 === 0 : mod.name === "odd" ? r.result % 2 === 1 : compare(r.result, op, target);
        r.success = ok;
        if ( ok ) delete r.failure;
        r.count = ok ? 1 : 0;
      }
      return;
    }
    case "cf": {
      const op = mod.op ?? "=", target = mod.value ?? lowest;
      for ( const r of active() ) {
        const bad = compare(r.result, op, target);
        r.failure = bad;
        if ( bad ) delete r.success;
        r.count = bad ? 1 : 0;
      }
      return;
    }
    case "df": case "sf": {
      const op = mod.op ?? "=", target = mod.value ?? lowest;
      for ( const r of active() ) {
        if ( !compare(r.result, op, target) ) continue;
        r.failure = true;
        r.count = mod.name === "df" ? -1 : -r.result;
      }
      return;
    }
    case "ms": {
      term._margin = {op: mod.op ?? ">=", target: mod.value ?? 0};
      return;
    }
    case "min": for ( const r of active() ) if ( r.result < (mod.value ?? lowest) ) r.result = mod.value ?? lowest; return;
    case "max": for ( const r of active() ) if ( r.result > (mod.value ?? highest) ) r.result = mod.value ?? highest; return;
  }
}

/** The total of a list of results: active counts (or faces), then any margin of success. */
function resultsTotal(term) {
  let total = term.results.filter(r => r.active).reduce((s, r) => s + (r.count ?? r.result), 0);
  if ( term._margin ) {
    const {op, target} = term._margin;
    total = op === "<" || op === "<=" ? target - total : total - target;
  }
  return total;
}

export class DiceTerm extends RollTerm {
  constructor({number = 1, faces = 6, modifiers = [], results = [], options = {}} = {}) {
    super({options});
    // A count or face count written in parentheses is kept as a Roll until the term is rolled
    this._numberRoll = number instanceof Roll ? number : null;
    this._facesRoll = faces instanceof Roll ? faces : null;
    this.number = this._numberRoll ? undefined : Number(number);
    this.faces = this._facesRoll ? undefined : Number(faces);
    this.modifiers = modifiers;
    this.results = results;
  }
  get isDeterministic() { return false; }
  get denomination() { return "d"; }
  get formula() {
    const n = this._numberRoll && !this._evaluated ? `(${this._numberRoll.formula})` : this.number;
    const f = this._facesRoll && !this._evaluated ? `(${this._facesRoll.formula})` : this.faces;
    return `${n}d${f}${this.modifiers.join("")}`;
  }
  get values() { return this.results.filter(r => r.active).map(r => r.result); }
  get total() { return this._evaluated ? resultsTotal(this) : undefined; }
  roll() {
    const fn = globalThis.CONFIG?.Dice?.randomUniform ?? randomUniform;
    const result = Math.ceil((1 - fn()) * this.faces);
    const r = {result, active: true};
    this.results.push(r);
    return r;
  }
  evaluate() {
    if ( this._evaluated ) throw new Error("This die has already been rolled");
    if ( this._numberRoll ) this.number = Math.max(0, Math.trunc(this._numberRoll.evaluateSync().total));
    if ( this._facesRoll ) this.faces = Math.max(1, Math.trunc(this._facesRoll.evaluateSync().total));
    for ( let i = 0; i < this.number; i++ ) this.roll();
    for ( const text of this.modifiers ) {
      const mod = parseModifier(text);
      if ( mod ) this.applyModifier(mod);
    }
    this._evaluated = true;
    return this;
  }
  /** Apply one parsed modifier to the rolled results. */
  applyModifier(mod) {
    const faces = this.faces;
    switch ( mod.name ) {
      case "r": case "rr": {
        const op = mod.value === null ? "=" : (mod.op ?? "="), target = mod.value ?? 1;
        // A reroll that always matches ("rr<=10" on a d10) stops after MAX_EXTRA_DICE new dice
        let extra = 0;
        for ( let i = 0; i < this.results.length && extra < MAX_EXTRA_DICE; i++ ) {
          const r = this.results[i];
          if ( !r.active || r.rerolled || !compare(r.result, op, target) ) continue;
          if ( mod.name === "r" && r._fromReroll ) continue;
          r.rerolled = true; r.active = false;
          const n = this.roll(); extra++;
          n._fromReroll = true;
        }
        for ( const r of this.results ) delete r._fromReroll;
        return;
      }
      case "x": case "xo": {
        const op = mod.value === null ? "=" : (mod.op ?? "="), target = mod.value ?? faces;
        const first = this.results.length;
        let extra = 0;
        for ( let i = 0; i < this.results.length && extra < MAX_EXTRA_DICE; i++ ) {
          const r = this.results[i];
          if ( !r.active || !compare(r.result, op, target) ) continue;
          if ( mod.name === "xo" && i >= first ) break;
          r.exploded = true;
          this.roll(); extra++;
        }
        return;
      }
      default: return applyResultModifier(this, mod, {lowest: 1, highest: faces});
    }
  }
  getResultLabel(result) { return String(result.result); }
  toJSON() {
    return {...super.toJSON(), number: this.number, faces: this.faces, modifiers: this.modifiers, results: this.results,
      ...(this._margin ? {margin: this._margin} : {})};
  }
}

export class Die extends DiceTerm {}

/** An expression in parentheses: rolled as its own Roll, its total used as one number. */
export class ParentheticalTerm extends RollTerm {
  constructor({term = "", roll = null, options = {}} = {}) {
    super({options});
    this.term = term;
    this.roll = roll ?? new Roll(term);
  }
  get isDeterministic() { return this.roll.isDeterministic; }
  get formula() { return `(${this.roll.formula})`; }
  get total() { return this._evaluated ? this.roll.total : undefined; }
  get dice() { return this.roll.dice; }
  evaluate() { this.roll.evaluateSync(); this._evaluated = true; return this; }
  toJSON() { return {...super.toJSON(), term: this.term, roll: this.roll.toJSON()}; }
}

/** A pool of rolls in braces, "{1d10, 2d6}kh": each roll's total is one result, then keep, drop and count apply. */
export class PoolTerm extends RollTerm {
  constructor({terms = [], rolls = null, modifiers = [], results = [], options = {}} = {}) {
    super({options});
    this.terms = terms;
    this.rolls = rolls ?? terms.map(t => new Roll(t));
    this.modifiers = modifiers;
    this.results = results;
  }
  get isDeterministic() { return this.rolls.every(r => r.isDeterministic); }
  get formula() { return `{${this.rolls.map(r => r.formula).join(",")}}${this.modifiers.join("")}`; }
  get total() { return this._evaluated ? resultsTotal(this) : undefined; }
  get dice() { return this.rolls.flatMap(r => r.dice); }
  evaluate() {
    this.results = this.rolls.map(r => ({result: r.evaluateSync().total, active: true}));
    const values = this.results.map(r => r.result);
    for ( const text of this.modifiers ) {
      const mod = parseModifier(text);
      if ( mod ) applyResultModifier(this, mod, {lowest: Math.min(...values), highest: Math.max(...values)});
    }
    this._evaluated = true;
    return this;
  }
  toJSON() { return {...super.toJSON(), terms: this.terms, rolls: this.rolls.map(r => r.toJSON()), modifiers: this.modifiers, results: this.results}; }
}

const TERM_CLASSES = {NumericTerm, OperatorTerm, DiceTerm, Die, ParentheticalTerm, PoolTerm};

/** The index of the bracket that closes the one at i (round or curly), or -1. */
function closing(src, i) {
  const open = src[i], close = open === "(" ? ")" : "}";
  let depth = 0;
  for ( let j = i; j < src.length; j++ ) {
    if ( src[j] === open ) depth++;
    else if ( src[j] === close && --depth === 0 ) return j;
  }
  return -1;
}

/** Split a pool's inside at its top-level commas. */
function splitTopLevel(src) {
  const parts = [];
  let depth = 0, start = 0;
  for ( let i = 0; i < src.length; i++ ) {
    const c = src[i];
    if ( c === "(" || c === "{" ) depth++;
    else if ( c === ")" || c === "}" ) depth--;
    else if ( c === "," && depth === 0 ) { parts.push(src.slice(start, i)); start = i + 1; }
  }
  parts.push(src.slice(start));
  return parts.map(p => p.trim()).filter(Boolean);
}

export class Roll {
  constructor(formula = "", data = {}, options = {}) {
    this.data = data ?? {};
    this.options = options ?? {};
    this._formula = Roll.replaceFormulaData(String(formula), this.data);
    this.terms = Roll.parse(this._formula);
    this._evaluated = false;
    this._total = undefined;
  }

  static CHAT_TEMPLATE = null;

  /** Put roll data in place of @paths (missing paths become 0). */
  static replaceFormulaData(formula, data = {}, {missing = "0"} = {}) {
    return formula.replace(/@([a-zA-Z0-9_.-]+)/g, (m, path) => {
      const v = getProperty(data, path);
      return v === undefined || v === null ? missing : String(v);
    });
  }

  /** Split a formula into dice, numbers, operators, parentheses and pools. */
  static parse(formula) {
    const src = String(formula).trim();
    const terms = [];
    let i = 0;
    const skip = () => { while ( src[i] === " " || src[i] === "\t" ) i++; };
    // A dice count or face count: digits, a bracketed expression, or nothing
    const readGroup = () => {
      if ( src[i] === "(" ) {
        const end = closing(src, i);
        if ( end < 0 ) throw formulaError(formula);
        const inner = src.slice(i + 1, end);
        i = end + 1;
        return {roll: new Roll(inner)};
      }
      const m = /^\d+/.exec(src.slice(i));
      if ( !m ) return null;
      i += m[0].length;
      return {number: Number(m[0])};
    };
    const readModifiers = () => {
      const m = /^[a-z<>=0-9]*/i.exec(src.slice(i))[0];
      // A modifier run never runs into a following die ("2d10d1" is drop lowest 1; whitespace or an operator ends it)
      const mods = splitModifiers(m);
      if ( mods === null ) throw formulaError(formula);
      i += m.length;
      return mods;
    };
    while ( i < src.length ) {
      skip();
      if ( i >= src.length ) break;
      const c = src[i];
      if ( "+-*/".includes(c) ) { terms.push(new OperatorTerm({operator: c})); i++; continue; }
      if ( c === "{" ) {
        const end = closing(src, i);
        if ( end < 0 ) throw formulaError(formula);
        const parts = splitTopLevel(src.slice(i + 1, end));
        if ( !parts.length ) throw formulaError(formula);
        i = end + 1;
        terms.push(new PoolTerm({terms: parts, modifiers: readModifiers()}));
        continue;
      }
      // A count (digits or brackets), then maybe "d" and faces
      const start = i;
      const count = (c === "d" || c === "D") ? null : readGroup();
      if ( (src[i] === "d" || src[i] === "D") && (src[i + 1] === "%" || /[\d(]/.test(src[i + 1] ?? "")) ) {
        i++;
        let faces;
        if ( src[i] === "%" ) { i++; faces = {number: 100}; }
        else faces = readGroup();
        if ( !faces ) throw formulaError(formula);
        const modifiers = readModifiers();
        terms.push(new Die({number: count === null ? 1 : (count.roll ?? count.number), faces: faces.roll ?? faces.number, modifiers}));
        continue;
      }
      if ( !count ) throw formulaError(formula);
      if ( count.roll ) { terms.push(new ParentheticalTerm({term: src.slice(start + 1, i - 1), roll: count.roll})); continue; }
      // A decimal number
      const dec = /^\.\d+/.exec(src.slice(i));
      if ( dec ) { i += dec[0].length; terms.push(new NumericTerm({number: Number(`${count.number}${dec[0]}`)})); continue; }
      terms.push(new NumericTerm({number: count.number}));
    }
    return terms;
  }

  get formula() { return this.terms.map(t => t.formula).join("").replace(/\s+/g, " ").trim(); }
  get total() { return this._total; }
  get result() { return this.terms.map(t => (t instanceof OperatorTerm ? ` ${t.operator} ` : String(t.total))).join("").trim(); }
  /** Every dice term, also those inside parentheses and pools. */
  get dice() {
    return this.terms.flatMap(t => {
      if ( t instanceof DiceTerm ) return [...(t._numberRoll?.dice ?? []), ...(t._facesRoll?.dice ?? []), t];
      return t.dice ?? [];
    });
  }
  get isDeterministic() { return this.terms.every(t => t.isDeterministic); }

  async evaluate({allowInteractive = true} = {}) { return this.evaluateSync(); }

  evaluateSync() {
    if ( this._evaluated ) throw new Error(`The ${this.constructor.name} has already been evaluated and is now immutable`);
    for ( const t of this.terms ) t.evaluate();
    this._total = Roll.safeTotal(this.terms);
    this._evaluated = true;
    return this;
  }

  async roll(options) { return this.evaluate(options); }

  /** Work out + - * / with the usual order; a leading or doubled sign ("-3", "2 + -1") is a sign. */
  static safeTotal(terms) {
    const vals = [];
    const ops = [];
    let expectValue = true;
    let sign = 1;
    for ( const t of terms ) {
      if ( t instanceof OperatorTerm ) {
        if ( expectValue ) {
          if ( t.operator === "-" ) sign = -sign;
          else if ( t.operator !== "+" ) throw new Error(`WoDX stand-in | an operator is out of place: ${t.operator}`);
          continue;
        }
        ops.push(t.operator);
        expectValue = true;
      } else { vals.push(sign * Number(t.total ?? 0)); sign = 1; expectValue = false; }
    }
    if ( !vals.length ) return 0;
    // * and / first
    const v2 = [vals[0]];
    const o2 = [];
    for ( let i = 0; i < ops.length; i++ ) {
      const op = ops[i];
      const next = vals[i + 1] ?? 0;
      if ( op === "*" ) v2[v2.length - 1] *= next;
      else if ( op === "/" ) v2[v2.length - 1] /= next;
      else { o2.push(op); v2.push(next); }
    }
    let total = v2[0];
    for ( let i = 0; i < o2.length; i++ ) total = o2[i] === "+" ? total + v2[i + 1] : total - v2[i + 1];
    return total;
  }

  clone() { return new this.constructor(this._formula, this.data, this.options); }

  toJSON() {
    return {class: this.constructor.name, options: this.options, formula: this._formula, terms: this.terms.map(t => t.toJSON()),
      total: this._total, evaluated: this._evaluated};
  }

  /** One term back from its JSON. */
  static termFromData(t) {
    const Cls = TERM_CLASSES[t.class] ?? (t.faces ? Die : t.operator ? OperatorTerm : NumericTerm);
    let term;
    if ( Cls === ParentheticalTerm ) term = new ParentheticalTerm({term: t.term, roll: Roll.fromData(t.roll ?? {formula: t.term})});
    else if ( Cls === PoolTerm ) term = new PoolTerm({terms: t.terms ?? [], rolls: (t.rolls ?? []).map(r => Roll.fromData(r)), modifiers: t.modifiers ?? [], results: t.results ?? []});
    else term = new Cls(t);
    if ( t.margin ) term._margin = t.margin;
    term._evaluated = !!t.evaluated;
    return term;
  }

  static fromData(data) {
    const roll = new this(data.formula ?? "", {}, data.options ?? {});
    if ( Array.isArray(data.terms) ) roll.terms = data.terms.map(t => Roll.termFromData(t));
    roll._total = data.total;
    roll._evaluated = !!data.evaluated;
    return roll;
  }

  static fromJSON(json) { return this.fromData(JSON.parse(json)); }

  /** A plain HTML card for the roll, used when a message shows rolls and has no content of its own. */
  async render() {
    const cls = r => ["roll", "die", r.success ? "success" : "", r.failure ? "failure" : "", r.active ? "" : "discarded"].filter(Boolean).join(" ");
    const dice = this.dice.flatMap(d => d.results.map(r => `<li class="${cls(r)} d${d.faces}">${r.result}</li>`)).join("");
    return `<div class="dice-roll"><div class="dice-formula">${this.formula}</div><ol class="dice-rolls">${dice}</ol><h4 class="dice-total">${this.total}</h4></div>`;
  }

  async toMessage(messageData = {}, {rollMode, create = true} = {}) {
    if ( !this._evaluated ) await this.evaluate();
    const CM = globalThis.ChatMessage?.implementation ?? globalThis.ChatMessage;
    const data = {content: String(this.total), rolls: [this], ...messageData};
    if ( rollMode ) CM.applyMode?.(data, rollMode);
    return create ? CM.create(data) : data;
  }

  static async create(formula, data, options) { return new this(formula, data, options); }
  static validate(formula) { try { this.parse(this.replaceFormulaData(formula, {})); return true; } catch { return false; } }
}
