/**
 * Tours for the WoDX stand-in, as Foundry's documented foundry.nue.Tour and game.tours: a tour is a list of steps,
 * each pointing at an element on the page (selector) with a title and text; it runs step by step with Next, Back and
 * Exit, lights up the element it points at, and remembers how far each tour got (the core.tourProgress setting), so a
 * finished tour shows as done. Subclasses change _preStep, _postStep and _getTargetElement as in Foundry.
 * Written for WoDX from Foundry's documented API; no Foundry source, styles or art were used.
 */
import {escapeHTML} from "./utils.mjs";

const localize = s => globalThis.game?.i18n?.localize?.(s) ?? s;

const STATUS = Object.freeze({UNSTARTED: "unstarted", IN_PROGRESS: "in-progress", COMPLETED: "completed"});

export class Tour {
  static STATUS = STATUS;
  static #active = null;
  static get activeTour() { return Tour.#active; }
  static get tourInProgress() { return !!Tour.#active; }

  /** A tour from a JSON file (its path served by the app). */
  static async fromJSON(path) {
    const url = String(path).startsWith("/") ? path : `/${path}`;
    const res = await fetch(url);
    if ( !res.ok ) throw new Error(`The tour ${path} could not be read`);
    const config = await res.json();
    return new this(config, {id: config.id, namespace: config.namespace});
  }

  constructor(config = {}, {id, namespace} = {}) {
    this.config = config;
    this.id = id ?? config.id;
    this.namespace = namespace ?? config.namespace;
    this.#stepIndex = null;
  }

  #stepIndex = null;
  #overlay = null;
  #lit = null;

  get key() { return `${this.namespace}.${this.id}`; }
  get title() { return localize(this.config.title ?? this.id); }
  get description() { return localize(this.config.description ?? ""); }
  get steps() { return (this.config.steps ?? []).filter(s => !s.restricted || globalThis.game?.user?.isGM); }
  get stepIndex() { return this.#stepIndex; }
  get currentStep() { return this.#stepIndex === null ? null : this.steps[this.#stepIndex] ?? null; }
  get hasNext() { return this.#stepIndex !== null && this.#stepIndex < this.steps.length - 1; }
  get hasPrevious() { return this.#stepIndex !== null && this.#stepIndex > 0; }
  get canStart() { return true; }

  /** The step this tour reached before (saved), or null when it never started. */
  get _savedProgress() {
    try { return globalThis.game?.settings?.get("core", "tourProgress")?.[this.namespace]?.[this.id] ?? null; } catch { return null; }
  }

  get status() {
    const n = this._savedProgress;
    if ( Tour.#active === this ) return STATUS.IN_PROGRESS;
    if ( n === null || n === undefined || n < 0 ) return STATUS.UNSTARTED;
    return n >= this.steps.length ? STATUS.COMPLETED : STATUS.IN_PROGRESS;
  }

  async _saveProgress(n) {
    const s = globalThis.game?.settings;
    if ( !s ) return;
    let all = {};
    try { all = foundry.utils.deepClone(s.get("core", "tourProgress") ?? {}); } catch { /* not registered */ }
    (all[this.namespace] ??= {})[this.id] = n;
    try { await s.set("core", "tourProgress", all); } catch { /* not registered */ }
  }

  /** Start from the step it reached (or the first; a finished tour starts again). */
  async start() {
    if ( Tour.#active && Tour.#active !== this ) await Tour.#active.exit();
    const saved = this._savedProgress;
    const from = (saved === null || saved === undefined || saved >= this.steps.length) ? 0 : Math.max(0, saved);
    Tour.#active = this;
    globalThis.Hooks?.callAll?.("startTour", this);
    return this.progress(from);
  }
  async next() { if ( this.hasNext ) return this.progress(this.#stepIndex + 1); return this.complete(); }
  async previous() { if ( this.hasPrevious ) return this.progress(this.#stepIndex - 1); }

  /** Go to a step: _preStep, then it is shown, then _postStep. */
  async progress(stepIndex) {
    if ( stepIndex < 0 || stepIndex >= this.steps.length ) return;
    this._clear();
    this.#stepIndex = stepIndex;
    await this._saveProgress(stepIndex);
    try { await this._preStep(); } catch (err) { console.warn(`WoDX stand-in | tour ${this.key}: step ${this.currentStep?.id} could not be set up`, err); }
    if ( Tour.#active !== this ) return;
    await this._renderStep();
    try { await this._postStep(); } catch (err) { console.warn(`WoDX stand-in | tour ${this.key}: after step ${this.currentStep?.id}`, err); }
  }

  async _preStep() {}
  async _postStep() {}
  _getTargetElement(selector) { return selector ? document.querySelector(selector) : null; }

  /** The step on the page: the element it points at lit, and a box beside it with the words and the buttons. */
  async _renderStep() {
    const step = this.currentStep;
    if ( !step ) return;
    const target = step.selector ? this._getTargetElement(step.selector) : null;
    const box = document.createElement("aside");
    box.className = "tour wodx-tour";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", this.title);
    box.innerHTML = `<header><h3 class="step-title">${escapeHTML(localize(step.title ?? ""))}</h3><a class="step-button" data-action="exit" aria-label="Exit the tour"><i class="fa-solid fa-times"></i></a></header>
      <div class="step-content">${localize(step.content ?? "")}</div>
      <footer><span class="progress">${this.#stepIndex + 1} / ${this.steps.length}</span>
        ${this.hasPrevious ? `<button type="button" data-action="previous"><i class="fa-solid fa-chevron-left"></i> Back</button>` : ""}
        <button type="button" data-action="next" class="default">${this.hasNext ? 'Next <i class="fa-solid fa-chevron-right"></i>' : 'Done <i class="fa-solid fa-check"></i>'}</button></footer>`;
    box.addEventListener("click", ev => {
      const a = ev.target.closest("[data-action]");
      if ( !a ) return;
      ev.preventDefault();
      if ( a.dataset.action === "next" ) this.next();
      else if ( a.dataset.action === "previous" ) this.previous();
      else this.exit();
    });
    const overlay = document.createElement("div");
    overlay.className = "tour-overlay";
    document.body.append(overlay, box);
    this.#overlay = [overlay, box];
    if ( target ) {
      target.classList.add("tour-highlight");
      this.#lit = target;
      target.scrollIntoView?.({block: "nearest"});
      const r = target.getBoundingClientRect();
      const w = box.offsetWidth || 320, h = box.offsetHeight || 160;
      let left = r.right + 12, top = r.top;
      if ( left + w > window.innerWidth - 8 ) left = Math.max(8, r.left - w - 12);
      if ( left < 8 ) { left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)); top = r.bottom + 12; }
      top = Math.max(8, Math.min(top, window.innerHeight - h - 8));
      Object.assign(box.style, {left: `${left}px`, top: `${top}px`});
    } else box.classList.add("centered");
    globalThis.Hooks?.callAll?.("renderTourStep", this, box, step);
  }

  _clear() {
    for ( const el of this.#overlay ?? [] ) el.remove();
    this.#overlay = null;
    this.#lit?.classList.remove("tour-highlight");
    this.#lit = null;
  }

  /** Every step seen: the tour is done (saved as such). */
  async complete() {
    this._clear();
    await this._saveProgress(this.steps.length);
    this.#stepIndex = null;
    if ( Tour.#active === this ) Tour.#active = null;
    globalThis.Hooks?.callAll?.("completeTour", this);
  }

  /** Stop where it is; the step reached is kept. */
  async exit() {
    this._clear();
    if ( Tour.#active === this ) Tour.#active = null;
    globalThis.Hooks?.callAll?.("exitTour", this);
  }

  /** Forget how far it got. */
  async reset() { this._clear(); this.#stepIndex = null; await this._saveProgress(-1); }
}

/** game.tours: the registered tours by "<namespace>.<id>". */
export class ToursCollection extends Map {
  register(namespace, id, tour) {
    if ( !namespace || !id ) throw new Error("A tour needs a namespace and an id");
    tour.namespace ??= namespace;
    tour.id ??= id;
    this.set(`${namespace}.${id}`, tour);
    return tour;
  }
  get registry() { return this; }
  get contents() { return [...this.values()]; }
}
