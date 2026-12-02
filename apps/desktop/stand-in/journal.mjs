/**
 * The journal sheet for the WoDX stand-in: a journal entry's pages listed down the side, one page shown at a time.
 * As Foundry's journal sheet does, render(true, {pageId}) opens it at that page; text pages show their HTML, image
 * pages their picture. Links to documents (an element with data-uuid, as Foundry's content links carry) open that
 * document: a journal page opens its entry at that page. Pictures from the web are left out, as the app is offline.
 * It is the sheet every journal entry gets unless a module registers its own. The Storyteller can show an entry, or a
 * picture (ImagePopout), to the players: the app is one window that everyone at the table looks at, so showing it means
 * opening it here, for all to see, with a notice that it was shown. A click on an image page's picture pops it out.
 * Written for WoDX from Foundry's documented API; no Foundry source was used.
 */
import {ApplicationV2, DocumentSheetV2} from "./apps.mjs";
import {escapeHTML} from "./utils.mjs";
import {TextEditor} from "./texteditor.mjs";

/** Open whatever a content link points at. */
export async function openUuid(uuid) {
  const doc = await globalThis.fromUuid?.(uuid);
  if ( !doc ) { globalThis.ui?.notifications?.warn("That link points at something this world does not have."); return null; }
  if ( doc.documentName === "JournalEntryPage" ) return doc.parent?.sheet?.render(true, {pageId: doc.id});
  return doc.sheet?.render(true);
}

/** Drop pictures from the web and inline scripts' handlers: the page's HTML is shown inside the app. */
function safeHTML(html) {
  const t = document.createElement("template");
  t.innerHTML = String(html ?? "");
  for ( const el of t.content.querySelectorAll("script, iframe, object, embed") ) el.remove();
  for ( const img of t.content.querySelectorAll("img[src]") ) if ( /^https?:/i.test(img.getAttribute("src")) ) img.remove();
  for ( const el of t.content.querySelectorAll("*") ) {
    for ( const a of [...el.attributes] ) if ( /^on/i.test(a.name) || /^\s*javascript:/i.test(a.value) ) el.removeAttribute(a.name);
  }
  return t;
}

/** A picture in a window of its own (Foundry's ImagePopout), which the Storyteller can show to the players. */
export class ImagePopout extends ApplicationV2 {
  static DEFAULT_OPTIONS = {classes: ["image-popout"], window: {resizable: true}, position: {width: 640, height: 520}};
  constructor(options = {}) {
    // Foundry 12 took the picture as the first argument; 13 takes it in the options
    if ( typeof options === "string" ) options = {src: options, ...(arguments[1] ?? {})};
    super({id: `image-popout-${String(options.uuid ?? options.src ?? "").replace(/[^\w-]+/g, "-").slice(-60)}`, ...options});
    this.src = options.src;
    this.caption = options.caption ?? "";
    this.uuid = options.uuid ?? null;
    this.showTitle = options.showTitle ?? true;
    this._title = options.window?.title ?? options.title ?? "";
  }
  get title() { return this._title || "Picture"; }
  _getHeaderControls() {
    const controls = super._getHeaderControls();
    if ( globalThis.game?.user?.isGM ) controls.push({action: "share", icon: "fa-solid fa-eye", label: "Show to Players", onClick: () => this.shareImage()});
    return controls;
  }
  async _renderHTML() {
    const fig = document.createElement("figure");
    fig.className = "image-popout-figure";
    const img = document.createElement("img");
    img.src = /^https?:/i.test(this.src ?? "") ? "" : (this.src ?? "");
    img.alt = this.caption || this.title;
    fig.append(img);
    if ( this.caption ) { const c = document.createElement("figcaption"); c.textContent = this.caption; fig.append(c); }
    return fig;
  }
  _replaceHTML(result, content) { content.replaceChildren(result); }
  /** Show the picture to the players (here: it opens for everyone at the table, with a notice). */
  async shareImage(options = {}) {
    return ImagePopout.shareImage({src: this.src, caption: this.caption, uuid: this.uuid, title: this.title, showTitle: this.showTitle, ...options});
  }
  static async shareImage({src, caption = "", uuid = null, title = "", showTitle = true} = {}) {
    const popout = new ImagePopout({src, caption, uuid, showTitle, window: {title}});
    await popout.render({force: true});
    globalThis.Hooks?.callAll("shareImage", {image: src, title, caption, uuid, showTitle});
    globalThis.ui?.notifications?.info(`Shown to the players: ${title || caption || "a picture"}.`);
    return popout;
  }
}

/**
 * Show a journal entry (or one of its pages) to the players (Foundry's Journal.show): it opens here at that page for
 * everyone at the table to see. An image page is shown as its picture.
 */
export async function showJournal(doc, {force = true} = {}) {
  if ( !doc ) return null;
  const entry = doc.documentName === "JournalEntryPage" ? doc.parent : doc;
  const page = doc.documentName === "JournalEntryPage" ? doc : null;
  globalThis.Hooks?.callAll("showEntry", entry, {page, force});
  if ( page?.type === "image" && page._source.src ) return ImagePopout.shareImage({src: page._source.src, caption: page._source.image?.caption ?? "", uuid: page.uuid, title: page.name});
  const sheet = entry.sheet;
  await sheet?.render(true, page ? {pageId: page.id, showing: true} : {showing: true});
  globalThis.ui?.notifications?.info(`Shown to the players: ${page ? `${entry.name}, ${page.name}` : entry.name}.`);
  return sheet;
}

export class JournalEntrySheet extends DocumentSheetV2 {
  static DEFAULT_OPTIONS = {
    classes: ["journal-sheet", "journal-entry"], tag: "div",
    window: {resizable: true},
    position: {width: 820, height: 640}
  };

  get title() { return this.document.name; }

  /** The pages in order: by sort, then name. */
  get pages() {
    return this.document.pages.contents.slice().sort((a, b) => ((a._source.sort ?? 0) - (b._source.sort ?? 0)) || String(a.name).localeCompare(String(b.name)));
  }

  async _prepareContext(options) {
    const pages = this.pages;
    if ( options.pageId && this.document.pages.get(options.pageId) ) this.pageId = options.pageId;
    if ( !this.pageId || !this.document.pages.get(this.pageId) ) this.pageId = pages[0]?.id ?? null;
    const page = this.pageId ? this.document.pages.get(this.pageId) : null;
    // A text page's links, rolls and embeds are made rich; its secret text shows only to those who own the page
    // Shown to the players (on the table's one screen), secret text is left out even for the Storyteller
    if ( "showing" in options ) this._showing = !!options.showing;
    const secrets = !this._showing && !!(page?.isOwner ?? this.document.isOwner);
    const text = page && page.type !== "image" ? await TextEditor.enrichHTML(page._source.text?.content ?? "", {secrets, relativeTo: page}) : "";
    return {pages, page, text};
  }

  async _renderHTML({pages, page, text}) {
    const root = document.createElement("div");
    root.className = "journal-body";
    const nav = pages.length > 1 ? `<nav class="journal-pages" aria-label="Pages"><ol>${pages.map(p =>
      `<li><a class="journal-page-link${p.id === page?.id ? " active" : ""}" data-page-id="${escapeHTML(p.id)}">${escapeHTML(p.name)}</a></li>`).join("")}</ol></nav>` : "";
    root.innerHTML = `${nav}<article class="journal-page" data-page-id="${escapeHTML(page?.id ?? "")}"></article>`;
    const article = root.querySelector("article");
    if ( !page ) article.innerHTML = `<p class="journal-empty">This entry has no pages.</p>`;
    else {
      const head = document.createElement("h2");
      head.className = "journal-page-title";
      head.textContent = page.name;
      if ( page._source.title?.show !== false ) article.append(head);
      if ( page.type === "image" && page._source.src && !/^https?:/i.test(page._source.src) ) {
        const img = document.createElement("img");
        img.src = page._source.src;
        img.alt = page._source.image?.caption ?? page.name;
        article.append(img);
      } else {
        const body = document.createElement("div");
        body.className = "journal-page-content";
        body.append(safeHTML(text ?? "").content);
        article.append(body);
      }
    }
    return root;
  }

  _onRender(context, options) {
    // An image page's picture pops out into its own window
    for ( const img of this.element.querySelectorAll("article.journal-page > img") ) {
      img.classList.add("popout-able");
      img.addEventListener("click", () => new ImagePopout({src: img.getAttribute("src"), caption: img.alt, uuid: this.document.pages.get(this.pageId)?.uuid, window: {title: img.alt}}).render({force: true}));
    }
    for ( const a of this.element.querySelectorAll(".journal-page-link") ) {
      a.addEventListener("click", ev => { ev.preventDefault(); this.render({pageId: a.dataset.pageId}); });
    }
    // Content links made by enrichment open through the page's own click handling (texteditor.mjs); any other element
    // a page's HTML marks with data-uuid opens here
    for ( const a of this.element.querySelectorAll(".journal-page-content [data-uuid]:not(.content-link):not(.content-embed)") ) {
      a.addEventListener("click", ev => { ev.preventDefault(); openUuid(a.dataset.uuid); });
    }
  }

  /** Show a page (Foundry's goToPage). */
  goToPage(pageId) { return this.render({pageId}); }

  /** The Storyteller's controls: show the entry, or the page on screen, to the players. */
  _getHeaderControls() {
    const controls = super._getHeaderControls();
    if ( globalThis.game?.user?.isGM ) {
      controls.push({action: "showPlayers", icon: "fa-solid fa-eye", label: "Show Players", onClick: () => showJournal(this.document)});
      if ( this._showing ) controls.push({action: "hideFromPlayers", icon: "fa-solid fa-eye-slash", label: "Back to the Storyteller's view (secrets shown)", onClick: () => this.render({showing: false})});
      if ( this.pageId ) controls.push({action: "showPage", icon: "fa-solid fa-file-image", label: "Show this page to Players", onClick: () => showJournal(this.document.pages.get(this.pageId))});
    }
    return controls;
  }
}

/** A page opened on its own shows inside its entry, at that page. */
export class JournalEntryPageSheet extends ApplicationV2 {
  constructor({document} = {}) { super({id: `JournalEntryPageSheet-${document?.uuid?.replace(/\./g, "-")}`}); this.document = document; }
  render(force, options = {}) { return this.document?.parent?.sheet?.render(true, {...options, pageId: this.document.id}); }
}
