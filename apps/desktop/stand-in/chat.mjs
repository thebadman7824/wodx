/**
 * Chat for the WoDX stand-in: ChatMessage's roll handling (rolls stored as JSON, shown as Roll objects), roll modes,
 * and a chat log panel on the page that shows each message as it is created (renderChatMessageHTML fires for each,
 * as in Foundry). Each message shows who speaks (with the character's picture), who a whisper goes to, its flavor
 * line and its rolls. A chat box sends typed lines: the chatMessage hook sees each first (false stops it, as in
 * Foundry), "/w Name text" whispers, and "Speak as" picks the character who speaks. Written for WoDX from Foundry's
 * documented API; no Foundry source was used.
 */
import {escapeHTML} from "./utils.mjs";

export function installChat({records, Roll, hooks, withPanel = true}) {
  const {ChatMessage} = records;

  /** Rolls go into the stored data as JSON text, as Foundry stores them. */
  ChatMessage.cleanCreateData = data => {
    if ( Array.isArray(data.rolls) ) data.rolls = data.rolls.map(r => (typeof r === "string" ? r : JSON.stringify(r?.toJSON ? r.toJSON() : r)));
    data.timestamp ??= Date.now();
    data.author ??= globalThis.game?.user?.id ?? null;
    return data;
  };
  ChatMessage.prototype._prepareFields = function(out) {
    out.rolls = (out.rolls ?? []).map(r => {
      try { return Roll.fromData(typeof r === "string" ? JSON.parse(r) : r); }
      catch { return null; }
    }).filter(Boolean);
  };
  Object.defineProperties(ChatMessage.prototype, {
    isRoll: {configurable: true, get() { return (this.rolls?.length ?? 0) > 0; }},
    isAuthor: {configurable: true, get() { return (this._source.author ?? null) === globalThis.game?.user?.id; }},
    visible: {configurable: true, get() {
      const w = this._source.whisper ?? [];
      return !w.length || globalThis.game?.user?.isGM || w.includes(globalThis.game?.user?.id);
    }},
    alias: {configurable: true, get() { return this._source.speaker?.alias ?? globalThis.game?.users?.get(this._source.author)?.name ?? ""; }},
    speakerActor: {configurable: true, get() { const id = this._source.speaker?.actor; return id ? globalThis.game?.actors?.get(id) ?? null : null; }}
  });

  /** Set whisper and blind for a roll mode. */
  ChatMessage.applyMode = function(chatData, rollMode) {
    const mode = rollMode ?? globalThis.game?.settings?.get("core", "rollMode") ?? "publicroll";
    const gms = () => (globalThis.game?.users?.filter(u => u.isGM) ?? []).map(u => u.id);
    if ( mode === "gmroll" ) { chatData.whisper = gms(); chatData.blind = false; }
    else if ( mode === "blindroll" ) { chatData.whisper = gms(); chatData.blind = true; }
    else if ( mode === "selfroll" ) { chatData.whisper = [globalThis.game?.user?.id]; chatData.blind = false; }
    else { chatData.whisper = []; chatData.blind = false; }
    chatData.rollMode = mode;
    return chatData;
  };
  ChatMessage.applyRollMode = ChatMessage.applyMode;

  /** The message as one element, as Foundry's renderHTML gives it. */
  ChatMessage.prototype.renderHTML = async function({canDelete = true, canClose = false} = {}) {
    const li = document.createElement("li");
    li.className = "chat-message message";
    li.dataset.messageId = this.id;
    const whisper = this._source.whisper ?? [];
    if ( whisper.length ) li.classList.add("whisper");
    if ( this._source.blind ) li.classList.add("blind");
    if ( this.isRoll ) li.classList.add("roll");
    let content = this._source.content ?? "";
    if ( !content && this.rolls?.length ) content = (await Promise.all(this.rolls.map(r => r.render()))).join("");
    const time = new Date(this._source.timestamp ?? Date.now()).toLocaleTimeString([], {hour: "2-digit", minute: "2-digit"});
    const img = this.speakerActor?.img;
    const avatar = img && !/^https?:/i.test(img) ? `<img class="message-avatar" src="${escapeHTML(img)}" alt="">` : "";
    const to = whisper.length
      ? `<span class="whisper-to">To: ${escapeHTML(whisper.map(id => globalThis.game?.users?.get(id)?.name ?? "someone").join(", "))}</span>` : "";
    const flavor = this._source.flavor ? `<span class="flavor-text">${this._source.flavor}</span>` : "";
    const del = canDelete && globalThis.game?.user?.isGM
      ? `<a class="message-delete" role="button" aria-label="Delete" title="Delete"><i class="fa-solid fa-trash"></i></a>` : "";
    // Parsed in an inert template first: the app is offline, so pictures from the web are left out, never fetched
    const tpl = document.createElement("template");
    tpl.innerHTML = `<header class="message-header">${avatar}<h4 class="message-sender">${escapeHTML(this.alias)}</h4>`
      + `<span class="message-metadata"><span class="message-timestamp">${time}</span>${del}</span>${to}${flavor}</header>`
      + `<div class="message-content">${content}</div>`;
    for ( const i of tpl.content.querySelectorAll("img[src]") ) if ( /^https?:/i.test(i.getAttribute("src")) ) i.remove();
    tpl.content.querySelector(".message-delete")?.addEventListener("click", ev => { ev.preventDefault(); this.delete(); });
    li.append(tpl.content);
    hooks.callAll("renderChatMessageHTML", this, li, {canDelete, canClose});
    return li;
  };

  if ( !withPanel ) return {render: async () => {}, postOne: async () => {}, element: null, scrollBottom() {}, updateMessage: async () => {}};

  /* The chat log panel */
  let list = null;
  let api = null;
  const panel = () => {
    if ( list ) return list;
    const aside = document.createElement("aside");
    aside.id = "chat-panel";
    aside.className = "chat-panel";
    aside.innerHTML = `<h2>Chat</h2><ol id="chat-log"></ol><form id="chat-form" autocomplete="off">`
      + `<label class="chat-speaker">Speak as <select name="speaker"></select></label>`
      + `<textarea id="chat-message" name="message" rows="3" placeholder="Type, then Enter. /w Name text whispers."></textarea></form>`;
    document.body.append(aside);
    list = aside.querySelector("#chat-log");
    const box = aside.querySelector("#chat-message");
    box.addEventListener("keydown", ev => {
      if ( ev.key !== "Enter" || ev.shiftKey || ev.isComposing ) return;
      ev.preventDefault();
      const text = box.value;
      if ( !text.trim() ) return;
      box.value = "";
      api.send(text).catch(err => console.error("WoDX stand-in | chat message could not be sent", err));
    });
    aside.querySelector("select").addEventListener("focus", () => fillSpeakers());
    fillSpeakers();
    return list;
  };

  /** The characters a line can be spoken as, and the user themself (out of character). */
  function fillSpeakers() {
    const sel = document.querySelector("#chat-form select[name=speaker]");
    if ( !sel ) return;
    const keep = sel.value;
    const actors = globalThis.game?.actors?.contents?.slice().sort((a, b) => a.name.localeCompare(b.name)) ?? [];
    sel.replaceChildren(new Option(globalThis.game?.user?.name ?? "Out of character", ""), ...actors.map(a => new Option(a.name, a.id)));
    if ( [...sel.options].some(o => o.value === keep) ) sel.value = keep;
  }

  /** A typed line: escaped, sent as HTML as Foundry 14's chat box sends it, after the chatMessage hook. */
  async function send(text) {
    const html = escapeHTML(String(text).trim()).replace(/\n/g, "<br>");
    const message = `<p>${html}</p>`;
    const actorId = document.querySelector("#chat-form select[name=speaker]")?.value;
    const actor = actorId ? globalThis.game?.actors?.get(actorId) : null;
    const chatData = {author: globalThis.game?.user?.id, speaker: ChatMessage.getSpeaker(actor ? {actor} : {})};
    // The chat log the listeners know: ui.chat (the sidebar's ChatLog when there is one)
    if ( hooks.call("chatMessage", globalThis.ui?.chat ?? api, message, chatData) === false ) return null;
    const w = String(text).trim().match(/^\/(?:w|whisper)\s+(?:\[([^\]]+)\]|(\S+))\s+([\s\S]+)$/i);
    if ( w ) {
      const names = (w[1] ?? w[2]).split(",").map(n => n.trim()).filter(Boolean);
      const users = names.flatMap(n => ChatMessage.getWhisperRecipients(n));
      if ( !users.length ) { globalThis.ui?.notifications?.warn(`No one called ${names.join(", ")} to whisper to.`); return null; }
      const body = escapeHTML(w[3].trim()).replace(/\n/g, "<br>");
      return ChatMessage.create({...chatData, content: `<p>${body}</p>`, whisper: [...new Set(users.map(u => u.id))]});
    }
    if ( /^\//.test(text.trim()) ) { globalThis.ui?.notifications?.warn(`The chat box does not know ${text.trim().split(/\s/)[0]}.`); return null; }
    return ChatMessage.create({...chatData, content: message});
  }
  const postOne = async message => {
    if ( !message.visible ) return;
    const el = await message.renderHTML();
    panel().append(el);
    el.scrollIntoView({block: "end"});
  };
  for ( const h of ["createActor", "updateActor", "deleteActor"] ) hooks.on(h, () => fillSpeakers());
  hooks.on("createChatMessage", message => { postOne(message).catch(err => console.error("WoDX stand-in | chat message failed to show", err)); });
  hooks.on("deleteChatMessage", message => { panel().querySelector(`[data-message-id="${message.id}"]`)?.remove(); });
  hooks.on("updateChatMessage", async message => {
    const old = panel().querySelector(`[data-message-id="${message.id}"]`);
    if ( old ) old.replaceWith(await message.renderHTML());
  });

  api = {
    send,
    render: async () => { panel().replaceChildren(); for ( const m of globalThis.game.messages ) await postOne(m); },
    postOne,
    get element() { return panel().parentElement; },
    scrollBottom() { panel().lastElementChild?.scrollIntoView({block: "end"}); },
    updateMessage: async m => { const old = panel().querySelector(`[data-message-id="${m.id}"]`); if ( old ) old.replaceWith(await m.renderHTML()); }
  };
  return api;
}
