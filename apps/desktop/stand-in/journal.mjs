/**
 * The journal sheet for the WoDX stand-in: a journal entry's pages listed down the side, one page shown at a time.
 * As Foundry's journal sheet does, render(true, {pageId}) opens it at that page; text pages show their HTML, image
 * pages their picture. Links to documents (an element with data-uuid, as Foundry's content links carry) open that
 * document: a journal page opens its entry at that page. Pictures from the web are left out, as the app is offline.
 * It is the sheet every journal entry gets unless a module registers its own. Written for WoDX from Foundry's
 * documented API; no Foundry source was used.
 */
import {ApplicationV2, DocumentSheetV2} from "./apps.mjs";
import {escapeHTML} from "./utils.mjs";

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
    return {pages, page: this.pageId ? this.document.pages.get(this.pageId) : null};
  }

  async _renderHTML({pages, page}) {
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
        body.append(safeHTML(page._source.text?.content ?? "").content);
        article.append(body);
      }
    }
    return root;
  }

  _onRender(context, options) {
    for ( const a of this.element.querySelectorAll(".journal-page-link") ) {
      a.addEventListener("click", ev => { ev.preventDefault(); this.render({pageId: a.dataset.pageId}); });
    }
    for ( const a of this.element.querySelectorAll(".journal-page-content [data-uuid]") ) {
      a.addEventListener("click", ev => { ev.preventDefault(); openUuid(a.dataset.uuid); });
    }
  }

  /** Show a page (Foundry's goToPage). */
  goToPage(pageId) { return this.render({pageId}); }
}

/** A page opened on its own shows inside its entry, at that page. */
export class JournalEntryPageSheet extends ApplicationV2 {
  constructor({document} = {}) { super({id: `JournalEntryPageSheet-${document?.uuid?.replace(/\./g, "-")}`}); this.document = document; }
  render(force, options = {}) { return this.document?.parent?.sheet?.render(true, {...options, pageId: this.document.id}); }
}
