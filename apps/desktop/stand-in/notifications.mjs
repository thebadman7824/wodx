/**
 * ui.notifications for the WoDX stand-in: info, warn, error and success, each written to the console and shown as a
 * note at the top of the page. As in Foundry's documented API: notify(message, type, options) returns the note, with
 * options localize (and format, to fill {names}), permanent (stays until clicked), console (false keeps it out of
 * the console); remove(id or note), clear() and has(id). At most MAX notes show at once and the rest wait their turn;
 * a note goes after SHOW_MS, or when clicked. Written for WoDX from Foundry's documented API; no Foundry source used.
 */
const MAX = 5;
const SHOW_MS = 6000;

export function makeNotifications({i18n = () => null, listener = () => null} = {}) {
  let nextId = 1;
  const queue = [];
  const active = [];

  const box = () => {
    if ( typeof document === "undefined" || !document.body ) return null;
    let el = document.getElementById("notifications");
    if ( !el ) {
      el = document.createElement("ol");
      el.id = "notifications";
      el.setAttribute("aria-live", "polite");
      document.body.append(el);
    }
    return el;
  };

  function show(note) {
    active.push(note);
    note.active = true;
    const host = box();
    if ( host ) {
      const li = document.createElement("li");
      li.className = `notification ${note.type}${note.permanent ? " permanent" : ""}`;
      li.dataset.id = String(note.id);
      li.textContent = note.message;
      li.title = "Click to dismiss";
      li.addEventListener("click", () => remove(note));
      host.append(li);
      note.element = li;
    }
    if ( !note.permanent ) note._timer = setTimeout(() => remove(note), SHOW_MS);
  }

  function next() {
    while ( active.length < MAX && queue.length ) show(queue.shift());
  }

  function remove(target) {
    const id = typeof target === "object" ? target?.id : target;
    const q = queue.findIndex(n => n.id === id);
    if ( q >= 0 ) { queue[q].active = false; queue.splice(q, 1); return; }
    const i = active.findIndex(n => n.id === id);
    if ( i < 0 ) return;
    const [note] = active.splice(i, 1);
    clearTimeout(note._timer);
    note.active = false;
    note.element?.remove();
    note.element = null;
    next();
  }

  function notify(message, type = "info", {localize = false, format = null, permanent = false, console: toConsole = true} = {}) {
    if ( !["info", "warning", "warn", "error", "success"].includes(type) ) type = "info";
    if ( type === "warn" ) type = "warning";
    let text = String(message ?? "");
    const lang = i18n();
    if ( lang && format ) text = lang.format(text, format);
    else if ( lang && localize ) text = lang.localize(text);
    if ( toConsole ) {
      const log = type === "error" ? console.error : type === "warning" ? console.warn : console.info;
      log(`WoDX notification (${type}): ${text}`);
    }
    const note = {id: nextId++, type, message: text, permanent: !!permanent, active: false,
      remove() { remove(this); }};
    try { listener()?.(type === "warning" ? "warn" : type, text, {permanent}); } catch {}
    queue.push(note);
    next();
    return note;
  }

  return {
    notify,
    info: (m, o) => notify(m, "info", o),
    warn: (m, o) => notify(m, "warning", o),
    error: (m, o) => notify(m, "error", o),
    success: (m, o) => notify(m, "success", o),
    remove,
    has: id => active.some(n => n.id === id) || queue.some(n => n.id === id),
    clear() { queue.length = 0; for ( const n of [...active] ) remove(n); },
    get active() { return [...active]; },
    get queue() { return [...queue]; }
  };
}
