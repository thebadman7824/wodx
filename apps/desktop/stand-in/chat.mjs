/**
 * Chat for the WoDX stand-in: ChatMessage's roll handling (rolls stored as JSON, shown as Roll objects), roll modes,
 * and a chat log panel on the page that shows each message as it is created (renderChatMessageHTML fires for each,
 * as in Foundry). Written for WoDX from Foundry's documented API; no Foundry source was used.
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
    if ( (this._source.whisper ?? []).length ) li.classList.add("whisper");
    let content = this._source.content ?? "";
    if ( !content && this.rolls?.length ) content = (await Promise.all(this.rolls.map(r => r.render()))).join("");
    const time = new Date(this._source.timestamp ?? Date.now()).toLocaleTimeString([], {hour: "2-digit", minute: "2-digit"});
    // Parsed in an inert template first: the app is offline, so pictures from the web are left out, never fetched
    const tpl = document.createElement("template");
    tpl.innerHTML = `<header class="message-header"><h4 class="message-sender">${escapeHTML(this.alias)}</h4><span class="message-timestamp">${time}</span></header><div class="message-content">${content}</div>`;
    for ( const img of tpl.content.querySelectorAll("img[src]") ) if ( /^https?:/i.test(img.getAttribute("src")) ) img.remove();
    li.append(tpl.content);
    hooks.callAll("renderChatMessageHTML", this, li, {canDelete, canClose});
    return li;
  };

  if ( !withPanel ) return {render: async () => {}, postOne: async () => {}, element: null, scrollBottom() {}, updateMessage: async () => {}};

  /* The chat log panel */
  let list = null;
  const panel = () => {
    if ( list ) return list;
    const aside = document.createElement("aside");
    aside.id = "chat";
    aside.innerHTML = `<h2>Chat</h2><ol id="chat-log"></ol>`;
    document.body.append(aside);
    list = aside.querySelector("#chat-log");
    return list;
  };
  const postOne = async message => {
    if ( !message.visible ) return;
    const el = await message.renderHTML();
    panel().append(el);
    el.scrollIntoView({block: "end"});
  };
  hooks.on("createChatMessage", message => { postOne(message).catch(err => console.error("WoDX stand-in | chat message failed to show", err)); });
  hooks.on("deleteChatMessage", message => { panel().querySelector(`[data-message-id="${message.id}"]`)?.remove(); });
  hooks.on("updateChatMessage", async message => {
    const old = panel().querySelector(`[data-message-id="${message.id}"]`);
    if ( old ) old.replaceWith(await message.renderHTML());
  });

  return {
    render: async () => { panel().replaceChildren(); for ( const m of globalThis.game.messages ) await postOne(m); },
    postOne,
    get element() { return panel().parentElement; },
    scrollBottom() { panel().lastElementChild?.scrollIntoView({block: "end"}); },
    updateMessage: async m => { const old = panel().querySelector(`[data-message-id="${m.id}"]`); if ( old ) old.replaceWith(await m.renderHTML()); }
  };
}
