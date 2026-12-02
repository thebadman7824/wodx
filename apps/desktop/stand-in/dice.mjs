/**
 * Dice for the WoDX stand-in: Roll with dice terms (NdX), numbers and + - * / between them, which covers every
 * formula WoDX rolls ("1d10", "1d10 + @initiative.total" and the like). @paths read the roll data. Random numbers
 * come from crypto.getRandomValues. Written for WoDX from Foundry's documented API; no Foundry source was used.
 */
import {getProperty} from "./utils.mjs";

/** A uniform random number in [0, 1), as CONFIG.Dice.randomUniform gives. */
export function randomUniform() {
  const a = new Uint32Array(2);
  globalThis.crypto.getRandomValues(a);
  // 53 random bits
  return ((a[0] >>> 5) * 67108864 + (a[1] >>> 6)) / 9007199254740992;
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

export class DiceTerm extends RollTerm {
  constructor({number = 1, faces = 6, modifiers = [], results = [], options = {}} = {}) {
    super({options});
    this.number = Number(number);
    this.faces = Number(faces);
    this.modifiers = modifiers;
    this.results = results;
  }
  get isDeterministic() { return false; }
  get denomination() { return "d"; }
  get formula() { return `${this.number}d${this.faces}${this.modifiers.join("")}`; }
  get values() { return this.results.filter(r => r.active).map(r => r.result); }
  get total() { return this._evaluated ? this.values.reduce((a, b) => a + b, 0) : undefined; }
  roll() {
    const fn = globalThis.CONFIG?.Dice?.randomUniform ?? randomUniform;
    const result = Math.ceil((1 - fn()) * this.faces);
    const r = {result, active: true};
    this.results.push(r);
    return r;
  }
  evaluate() {
    if ( this._evaluated ) throw new Error("This die has already been rolled");
    for ( let i = 0; i < this.number; i++ ) this.roll();
    this._evaluated = true;
    return this;
  }
  getResultLabel(result) { return String(result.result); }
  toJSON() { return {...super.toJSON(), number: this.number, faces: this.faces, modifiers: this.modifiers, results: this.results}; }
}

export class Die extends DiceTerm {}

const TERM_CLASSES = {NumericTerm, OperatorTerm, DiceTerm, Die};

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

  /** Split a formula into dice, numbers and operators. */
  static parse(formula) {
    const terms = [];
    const re = /\s*(\d*)d(\d+)|\s*(\d+(?:\.\d+)?)|\s*([+\-*/])/gy;
    let m;
    let i = 0;
    const src = formula.trim();
    while ( i < src.length ) {
      re.lastIndex = i;
      m = re.exec(src);
      if ( !m ) throw new Error(`WoDX stand-in | this formula cannot be read: ${formula}`);
      if ( m[2] !== undefined ) terms.push(new Die({number: m[1] === "" ? 1 : Number(m[1]), faces: Number(m[2])}));
      else if ( m[3] !== undefined ) terms.push(new NumericTerm({number: Number(m[3])}));
      else terms.push(new OperatorTerm({operator: m[4]}));
      i = re.lastIndex;
      while ( src[i] === " " ) i++;
    }
    return terms;
  }

  get formula() { return this.terms.map(t => t.formula).join("").replace(/\s+/g, " ").trim(); }
  get total() { return this._total; }
  get result() { return this.terms.map(t => (t instanceof OperatorTerm ? ` ${t.operator} ` : String(t.total))).join("").trim(); }
  get dice() { return this.terms.filter(t => t instanceof DiceTerm); }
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

  /** Work out + - * / with the usual order. */
  static safeTotal(terms) {
    const vals = [];
    const ops = [];
    let expectValue = true;
    for ( const t of terms ) {
      if ( t instanceof OperatorTerm ) {
        if ( expectValue && t.operator === "-" ) { vals.push(0); }
        ops.push(t.operator);
        expectValue = true;
      } else { vals.push(Number(t.total ?? 0)); expectValue = false; }
    }
    // * and / first
    const v2 = [vals[0] ?? 0];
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

  static fromData(data) {
    const roll = new this(data.formula ?? "", {}, data.options ?? {});
    roll.terms = (data.terms ?? []).map(t => {
      const Cls = TERM_CLASSES[t.class] ?? (t.faces ? Die : t.operator ? OperatorTerm : NumericTerm);
      const term = new Cls(t);
      term._evaluated = !!t.evaluated;
      return term;
    });
    roll._total = data.total;
    roll._evaluated = !!data.evaluated;
    return roll;
  }

  static fromJSON(json) { return this.fromData(JSON.parse(json)); }

  /** A plain HTML card for the roll, used when a message shows rolls and has no content of its own. */
  async render() {
    const dice = this.dice.flatMap(d => d.results.map(r => `<li class="roll die d${d.faces}">${r.result}</li>`)).join("");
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
