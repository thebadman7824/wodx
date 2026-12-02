/**
 * Worlds and snapshots from inside a world (the Settings tab's "Worlds and Snapshots"): take a snapshot of the world
 * that is open, restore one (the main process always asks first, and keeps the world as it is now as a snapshot of its
 * own), or go back to the start screen to open another world. Everything is saved before any of them.
 * Nothing here deletes a world.
 */
import {ApplicationV2} from "./apps.mjs";
import {escapeHTML} from "./utils.mjs";

const api = () => globalThis.wodxWorlds ?? globalThis.window?.wodxWorlds ?? null;
const saveFirst = () => globalThis.game?.wodxStandIn?.flush?.();

/** A snapshot id (20261202-183000-label) as a date and its label. */
function describe(s) {
  const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})(?:-(.+))?$/.exec(s.id ?? "");
  const at = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])).toLocaleString([], {dateStyle: "medium", timeStyle: "short"}) : s.id;
  // (the time's own "-before-restore" and "-n2" endings are not a label)
  const label = s.label || (m?.[7] ? m[7].replace(/(^|-)before-restore$|-n\d+$|^before-restore(-n\d+)?$/g, "").replace(/-/g, " ") : "");
  return {at, label, reason: s.reason ?? ""};
}

export class WorldsApp extends ApplicationV2 {
  static DEFAULT_OPTIONS = {id: "worlds-and-snapshots", classes: ["worlds-app"], window: {resizable: true}, position: {width: 520, height: 520}};
  get title() { return "Worlds and Snapshots"; }

  async _prepareContext() {
    const a = api();
    if ( !a ) return {available: false, snaps: [], state: {}};
    const [state, snaps] = await Promise.all([a.state(), a.snapshots(null)]);
    return {available: true, state, snaps};
  }

  async _renderHTML({available, state, snaps}) {
    const root = document.createElement("div");
    root.className = "worlds-body";
    if ( !available ) { root.innerHTML = `<p>Worlds and snapshots are kept by the desktop app; there are none here.</p>`; return root; }
    root.innerHTML = `<p>The world open now: <strong>${escapeHTML(globalThis.game?.world?.title ?? state.current ?? "")}</strong></p>
      <p class="snapshot-help">A snapshot is a full copy of the world. Restoring one asks first, and keeps the world as it is now as a snapshot of its own.</p>
      <form class="take-snapshot" autocomplete="off"><input name="label" type="text" maxlength="40" placeholder="A word or two about it (optional)" aria-label="What the snapshot is">
        <button type="submit"><i class="fa-solid fa-camera"></i> Take a snapshot</button></form>
      <ol class="snapshot-list">${snaps.length ? snaps.map(s => { const d = describe(s); return `<li class="snapshot" data-snapshot="${escapeHTML(s.id)}">
        <span class="snapshot-when">${escapeHTML(d.at)}</span><span class="snapshot-label">${escapeHTML(d.label)}</span><span class="snapshot-reason">${escapeHTML(d.reason)}</span>
        ${globalThis.game?.user?.isGM ? `<button type="button" data-action="restore" data-snapshot="${escapeHTML(s.id)}"><i class="fa-solid fa-clock-rotate-left"></i> Restore</button>` : ""}</li>`; }).join("")
        : `<li class="empty">No snapshots of this world yet.</li>`}</ol>
      <footer class="worlds-footer"><button type="button" data-action="start"><i class="fa-solid fa-earth-europe"></i> Choose another world</button></footer>`;
    return root;
  }
  _replaceHTML(result, content) { content.replaceChildren(result); }

  _onRender() {
    const el = this.element;
    if ( !el || el.dataset.worldsWired ) return;
    el.dataset.worldsWired = "1";
    el.addEventListener("submit", async ev => {
      if ( !ev.target.matches?.(".take-snapshot") ) return;
      ev.preventDefault();
      const button = ev.target.querySelector("button");
      if ( button.disabled ) return;
      button.disabled = true;
      await saveFirst();
      const r = await api().snapshot({folder: null, label: ev.target.elements.label.value});
      button.disabled = false;
      if ( r.ok ) globalThis.ui?.notifications?.info(`Snapshot taken: ${r.id}.`); else globalThis.ui?.notifications?.error(r.message);
      this.render();
    });
    el.addEventListener("click", async ev => {
      const b = ev.target.closest("[data-action]");
      if ( !b ) return;
      if ( b.dataset.action === "start" ) { await saveFirst(); return api().start(); }
      if ( b.dataset.action === "restore" ) {
        b.disabled = true;
        await saveFirst();
        // The main process asks first; on a yes the world opens again as it was in the snapshot
        const r = await api().restore({folder: null, snapshot: b.dataset.snapshot});
        if ( r && !r.ok && !r.cancelled ) globalThis.ui?.notifications?.error(r.message);
        b.disabled = false;
      }
    });
  }
}
