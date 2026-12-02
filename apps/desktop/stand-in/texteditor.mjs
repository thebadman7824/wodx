/**
 * Rich text for the WoDX stand-in, as Foundry's documented TextEditor.enrichHTML does it:
 * - document links: @UUID[uuid]{label} and the older @Actor[id]{label}, @Item, @JournalEntry, @Scene, @RollTable,
 *   @Macro, @Playlist, @Cards and @Compendium[pack.id]{label}, drawn as content links (a broken link shows as one);
 * - inline rolls: [[/r 2d10]] (or /roll, /gmr, /br, /sr) is a button that rolls into chat when clicked, and
 *   [[2d10 + 3]] is rolled at once and shows its total (options.rolls);
 * - embeds: @Embed[uuid] puts a journal page's text or picture (or a picture document's picture) in place;
 * - secret text: <section class="secret"> is kept only for those who may see it (options.secrets);
 * - the enrichers modules add in CONFIG.TextEditor.enrichers ({pattern, enricher, id}).
 * A click on a content link opens what it points at; a content link can be dragged as that document; a click on an
 * inline roll rolls it into chat.
 * Written for WoDX from Foundry's documented API; no Foundry source, styles or art were used.
 */
import {escapeHTML} from "./utils.mjs";

const ICONS = {Actor: "fa-user", Item: "fa-suitcase", JournalEntry: "fa-book-open", JournalEntryPage: "fa-file-lines", Scene: "fa-map", RollTable: "fa-th-list",
  Macro: "fa-terminal", Playlist: "fa-music", PlaylistSound: "fa-music", Cards: "fa-id-badge", Adventure: "fa-map-signs", Compendium: "fa-atlas", Folder: "fa-folder"};
const LEGACY = {Actor: "Actor", Item: "Item", JournalEntry: "JournalEntry", Scene: "Scene", RollTable: "RollTable", Macro: "Macro", Playlist: "Playlist", Cards: "Cards"};

/** A content link element for a uuid (broken when nothing is found). */
export function contentLink(uuid, label = null) {
  let doc = null;
  try { doc = globalThis.fromUuidSync?.(uuid) ?? null; } catch { doc = null; }
  const a = document.createElement("a");
  a.draggable = true;
  const type = doc?.documentName ?? String(uuid).split(".").at(-2) ?? "";
  const name = label ?? doc?.name ?? String(uuid).split(".").pop();
  if ( !doc ) {
    a.className = "content-link broken";
    a.dataset.uuid = uuid;
    a.innerHTML = `<i class="fa-solid fa-link-slash"></i>`;
    a.append(document.createTextNode(name));
    return a;
  }
  a.className = "content-link";
  a.dataset.uuid = doc.uuid ?? uuid;
  a.dataset.id = doc.id ?? "";
  a.dataset.type = type;
  if ( doc.pack ) a.dataset.pack = doc.pack;
  a.dataset.tooltip = type;
  a.innerHTML = `<i class="fa-solid ${ICONS[type] ?? "fa-file"}"></i>`;
  a.append(document.createTextNode(name));
  return a;
}

/** The roll modes an inline roll command names. */
const ROLL_MODES = {r: "publicroll", roll: "publicroll", gmr: "gmroll", gmroll: "gmroll", br: "blindroll", broll: "blindroll", blindroll: "blindroll", sr: "selfroll", selfroll: "selfroll",
  pr: "publicroll", publicroll: "publicroll"};

/** An inline roll: a button for a command ([[/r ...]]), or a rolled result for a plain formula ([[...]]). */
async function inlineRoll(command, formula, label, {rolls = true, immediate = true, rollData = {}} = {}) {
  const a = document.createElement("a");
  a.classList.add("inline-roll");
  if ( command ) {
    a.classList.add("roll");
    a.dataset.mode = ROLL_MODES[command] ?? "publicroll";
    a.dataset.formula = formula;
    a.dataset.tooltip = formula;
    a.innerHTML = `<i class="fa-solid fa-dice-d20"></i>`;
    a.append(document.createTextNode(label ?? formula));
    return a;
  }
  if ( !rolls || !immediate ) { a.classList.add("roll"); a.dataset.mode = "publicroll"; a.dataset.formula = formula; a.innerHTML = `<i class="fa-solid fa-dice-d20"></i>`; a.append(document.createTextNode(label ?? formula)); return a; }
  try {
    const roll = new globalThis.Roll(formula, rollData);
    await roll.evaluate();
    a.classList.add("inline-result");
    a.dataset.tooltip = formula;
    a.dataset.roll = encodeURIComponent(JSON.stringify(roll.toJSON?.() ?? {formula, total: roll.total}));
    a.innerHTML = `<i class="fa-solid fa-dice-d20"></i>`;
    a.append(document.createTextNode(label ?? String(roll.total)));
  } catch {
    a.classList.add("broken");
    a.append(document.createTextNode(`[[${formula}]]`));
  }
  return a;
}

/** What an embed shows: a journal page's text or picture, or a document's picture. */
async function embed(uuid, {depth = 0, ...options} = {}) {
  const doc = await globalThis.fromUuid?.(uuid);
  const fig = document.createElement("figure");
  fig.className = "content-embed";
  if ( !doc ) { fig.classList.add("broken"); fig.append(contentLink(uuid)); return fig; }
  // Only what this user may read is put in place; anything else stays a link
  const user = globalThis.game?.user;
  const mayRead = !user || user.isGM || doc.isOwner || (doc.permission ?? doc.parent?.permission ?? 0) >= 2;
  if ( !mayRead ) { fig.append(contentLink(doc.uuid)); return fig; }
  fig.dataset.uuid = doc.uuid;
  const s = doc._source ?? {};
  if ( doc.documentName === "JournalEntryPage" && doc.type === "image" && s.src ) {
    const img = document.createElement("img");
    img.src = s.src; img.alt = s.image?.caption ?? doc.name;
    fig.append(img);
    if ( s.image?.caption ) { const cap = document.createElement("figcaption"); cap.textContent = s.image.caption; fig.append(cap); }
  } else if ( doc.documentName === "JournalEntryPage" ) {
    // Text pages enriched in turn, but never more than two deep (a page that embeds itself stops)
    // Enriched with the same options as the text it is in (so it does not roll where that text does not)
    const html = depth < 2 ? await TextEditor.enrichHTML(s.text?.content ?? "", {...options, _depth: depth + 1}) : "";
    const div = document.createElement("div");
    div.className = "embedded-page";
    const t = document.createElement("template");
    t.innerHTML = html;
    // A page's HTML put elsewhere (in chat) loses scripts and event handlers, as the journal shows it
    for ( const el of t.content.querySelectorAll("script, iframe, object, embed") ) el.remove();
    for ( const el of t.content.querySelectorAll("*") ) for ( const a of [...el.attributes] ) if ( /^on/i.test(a.name) || /^\s*javascript:/i.test(a.value) ) el.removeAttribute(a.name);
    div.append(t.content);
    fig.append(div);
  } else if ( s.img ) {
    const img = document.createElement("img");
    img.src = s.img; img.alt = doc.name ?? "";
    fig.append(img);
    const cap = document.createElement("figcaption"); cap.append(contentLink(doc.uuid)); fig.append(cap);
  } else fig.append(contentLink(doc.uuid));
  return fig;
}

/** Replace each match of a pattern in a text node with what a function makes (a node, or null to leave it). */
async function replaceInTextNodes(root, pattern, make) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  for ( let n = walker.nextNode(); n; n = walker.nextNode() ) {
    // Not inside a link that is already made, a script or a code block
    if ( n.parentElement?.closest("a.content-link, a.inline-roll, code, pre, script, style") ) continue;
    if ( pattern.test(n.nodeValue) ) nodes.push(n);
    pattern.lastIndex = 0;
  }
  for ( const n of nodes ) {
    const text = n.nodeValue;
    const frag = document.createDocumentFragment();
    let last = 0, any = false;
    pattern.lastIndex = 0;
    for ( const m of text.matchAll(new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : pattern.flags + "g")) ) {
      const made = await make(m);
      if ( !made ) continue;
      any = true;
      frag.append(document.createTextNode(text.slice(last, m.index)));
      frag.append(made);
      last = m.index + m[0].length;
    }
    if ( !any ) continue;
    frag.append(document.createTextNode(text.slice(last)));
    n.replaceWith(frag);
  }
}

export class TextEditor {
  /** Enrichers modules add: {id, pattern, enricher(match, options) → element or null, replaceParent}. */
  static get enrichers() { return globalThis.CONFIG?.TextEditor?.enrichers ?? []; }

  /**
   * Make text rich (Foundry's TextEditor.enrichHTML).
   * @param {string} content
   * @param {object} [options]  {secrets, documents, links, rolls, embeds, rollData, relativeTo, custom}; immediate false
   *                            (the stand-in's own) makes [[formula]] a button too instead of rolling it
   * @returns {Promise<string>}
   */
  static async enrichHTML(content, {secrets = false, documents = true, links = true, rolls = true, immediate = true, embeds = true, rollData = {}, custom = true, _depth = 0} = {}) {
    const html = String(content ?? "");
    if ( typeof document === "undefined" ) return TextEditor._enrichText(html, {secrets});
    const tpl = document.createElement("template");
    tpl.innerHTML = html;
    const root = tpl.content;
    // Secret text stays only for those allowed to see it
    if ( !secrets ) for ( const s of root.querySelectorAll("section.secret") ) s.remove();
    if ( embeds && _depth < 3 ) {
      await replaceInTextNodes(root, /@Embed\[([^\]]+)\](?:\{([^}]*)\})?/g, async m => embed(m[1].trim().split(/\s+/)[0], {secrets, documents, links, rolls, immediate, embeds, rollData, custom, depth: _depth}));
      // An embed alone in its paragraph takes the paragraph's place
      for ( const fig of root.querySelectorAll("p > figure.content-embed:only-child") ) fig.parentElement.replaceWith(fig);
    }
    if ( documents ) {
      await replaceInTextNodes(root, /@UUID\[([^\]]+)\](?:\{([^}]*)\})?/g, async m => contentLink(m[1], m[2] ?? null));
      await replaceInTextNodes(root, /@(Actor|Item|JournalEntry|Scene|RollTable|Macro|Playlist|Cards)\[([^\]]+)\](?:\{([^}]*)\})?/g, async m => {
        const coll = globalThis.game?.collections?.get(LEGACY[m[1]]);
        const doc = coll?.get(m[2]) ?? coll?.getName?.(m[2]);
        return contentLink(doc?.uuid ?? `${m[1]}.${m[2]}`, m[3] ?? null);
      });
      await replaceInTextNodes(root, /@Compendium\[([^\]]+)\](?:\{([^}]*)\})?/g, async m => contentLink(`Compendium.${m[1]}`, m[2] ?? null));
    }
    if ( rolls ) {
      await replaceInTextNodes(root, /\[\[\s*(\/(\w+)\s+)?([^\]]+?)\]\](?:\{([^}]*)\})?/g, async m => inlineRoll(m[2] ?? null, m[3].trim(), m[4] ?? null, {rolls, immediate, rollData}));
    }
    if ( custom ) {
      for ( const e of TextEditor.enrichers ) {
        if ( !e?.pattern || typeof e.enricher !== "function" ) continue;
        try {
          await replaceInTextNodes(root, e.pattern, async m => {
            const el = await e.enricher(m, {secrets, rollData});
            return el instanceof Node ? el : null;
          });
        } catch (err) { console.warn(`WoDX stand-in | the text enricher ${e.id ?? ""} failed`, err); }
      }
    }
    // Read back through an inert template: the text's pictures are not fetched just because it was enriched
    const out = document.createElement("template");
    out.content.append(root);
    return out.innerHTML;
  }

  /** Without a page (a test in Node): secret sections taken out, the rest as it is. */
  static _enrichText(html, {secrets}) {
    return secrets ? html : html.replace(/<section[^>]*class="[^"]*\bsecret\b[^"]*"[^>]*>[\s\S]*?<\/section>/gi, "");
  }

  /** The data of a drag (the stand-in's directories and content links put it in text/plain). */
  static getDragEventData(event) {
    try { return JSON.parse(event?.dataTransfer?.getData("text/plain") || "{}"); } catch { return {}; }
  }

  /** Strip a text of its HTML (Foundry's previewHTML keeps the first words). */
  static previewHTML(content, length = 250) {
    const text = String(content ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    return text.length > length ? `${text.slice(0, length)}…` : text;
  }
}

/** The actor a message's speaker names: its token's (an unlinked token has its own) before the actor itself. */
export function speakerActorOf(speaker = {}) {
  const g = globalThis.game;
  try {
    const tokenActor = speaker.scene && speaker.token ? g?.scenes?.get(speaker.scene)?.tokens?.get(speaker.token)?.actor : null;
    return tokenActor ?? (speaker.actor ? g?.actors?.get(speaker.actor) : null) ?? null;
  } catch { return null; }
}

/**
 * The numbers a clicked inline roll uses, as Foundry's: in a window, that window's document's (an actor's or an
 * item's own); elsewhere (a chat message, a journal) the clicking person's: the token they control, else their
 * character. {rollData, actor}.
 */
export function inlineRollData(el) {
  const g = globalThis.game;
  const appEl = el.closest?.(".application, .app, .window-app");
  const app = appEl ? (globalThis.foundry?.applications?.instances?.get(appEl.id) ?? globalThis.ui?.windows?.[appEl.dataset.appid]) : null;
  const doc = app?.document ?? app?.object ?? null;
  try {
    if ( doc && ["Actor", "Item"].includes(doc.documentName) && typeof doc.getRollData === "function" ) return {rollData: doc.getRollData(), actor: null};
    const token = globalThis.canvas?.tokens?.controlled?.[0] ?? null;
    const actor = token?.actor ?? g?.user?.character ?? null;
    return {rollData: actor?.getRollData?.() ?? {}, actor};
  } catch { return {rollData: {}, actor: null}; }
}

/**
 * A chat message about to be made: its immediate inline rolls ([[...]]) are rolled now and kept in the message, as
 * Foundry does; deferred ones ([[/r ...]]) stay buttons, and links are made when the message is shown.
 */
export async function rollInlineInMessage(content, rollData = {}) {
  if ( typeof content !== "string" || typeof document === "undefined" || !/\[\[(?!\s*\/)/.test(content) ) return content;
  // Each [[formula]]{label} is rolled where it stands, and nothing else in the text is touched (as Foundry does). One
  // inside a tag (an attribute) or a code block is left as it is.
  const pattern = /\[\[(?!\s*\/)([^\]]+?)\]\](?:\{([^}]*)\})?/g;
  let out = "", last = 0;
  for ( const m of content.matchAll(pattern) ) {
    const before = content.slice(0, m.index);
    const inTag = before.lastIndexOf("<") > before.lastIndexOf(">");
    const inCode = /<(code|pre)\b[^>]*>(?![\s\S]*<\/\1>)/i.test(before);
    if ( inTag || inCode ) continue;
    const formula = m[1].trim();
    let html;
    try {
      const roll = new globalThis.Roll(formula, rollData);
      await roll.evaluate();
      const data = encodeURIComponent(JSON.stringify(roll.toJSON?.() ?? {formula, total: roll.total}));
      html = `<a class="inline-roll inline-result" data-tooltip="${escapeHTML(formula)}" data-roll="${data}"><i class="fa-solid fa-dice-d20"></i>${escapeHTML(m[2] ?? String(roll.total))}</a>`;
    } catch (err) {
      console.warn(`WoDX stand-in | the inline roll [[${formula}]] could not be rolled`, err?.message ?? err);
      continue;
    }
    out += content.slice(last, m.index) + html;
    last = m.index + m[0].length;
  }
  return last ? out + content.slice(last) : content;
}

/** Clicks on content links and inline rolls anywhere on the page; content links drag as their documents. */
export function wireRichText({openUuid}) {
  if ( typeof document === "undefined" ) return;
  document.addEventListener("click", async ev => {
    const link = ev.target.closest?.("a.content-link");
    if ( link && !link.classList.contains("broken") && link.dataset.uuid ) {
      ev.preventDefault();
      return openUuid(link.dataset.uuid);
    }
    const roll = ev.target.closest?.("a.inline-roll.roll");
    if ( roll?.dataset.formula ) {
      ev.preventDefault();
      try {
        // With the numbers Foundry uses: the window's document's, else the clicking person's token or character
        const {rollData, actor} = inlineRollData(roll);
        const r = new globalThis.Roll(roll.dataset.formula, rollData);
        await r.evaluate();
        const speaker = actor ? globalThis.ChatMessage?.getSpeaker?.({actor}) : undefined;
        await r.toMessage({flavor: roll.textContent !== roll.dataset.formula ? escapeHTML(roll.textContent) : undefined, sound: globalThis.CONFIG?.sounds?.dice, speaker},
          {rollMode: roll.dataset.mode ?? "publicroll"});
      } catch (err) { globalThis.ui?.notifications?.warn(`That roll could not be made: ${roll.dataset.formula}`); }
    }
  });
  document.addEventListener("dragstart", ev => {
    const link = ev.target.closest?.("a.content-link");
    if ( !link || link.classList.contains("broken") ) return;
    ev.dataTransfer?.setData("text/plain", JSON.stringify({type: link.dataset.type, uuid: link.dataset.uuid}));
  });
}
