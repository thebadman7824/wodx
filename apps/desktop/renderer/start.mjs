/**
 * The start screen (and, inside a world, the snapshots window it shares its parts with): the worlds in the worlds
 * folder, to open or make; a world's snapshots, to take or restore. Restoring always asks first, in the system's own
 * dialog, and keeps the world as it is now as a snapshot of its own (main.js). Nothing here deletes a world.
 */
const api = () => window.wodxWorlds;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"})[c]);
const when = ms => (ms ? new Date(ms).toLocaleString([], {dateStyle: "medium", timeStyle: "short"}) : "");
/** A snapshot id (20261202-183000-label) as a date and its label. */
export function describeSnapshot(s) {
  const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})(?:-(.+))?$/.exec(s.id ?? "");
  const at = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])).toLocaleString([], {dateStyle: "medium", timeStyle: "short"}) : s.id;
  // (the time's own "-before-restore" and "-n2" endings are not a label)
  const label = s.label || (m?.[7] ? m[7].replace(/(^|-)before-restore$|-n\d+$|^before-restore(-n\d+)?$/g, "").replace(/-/g, " ") : "");
  return {at, label, reason: s.reason ?? ""};
}

/** Draw a world's snapshots into a list, each with a Restore button. */
export async function drawSnapshots(list, folder, {onRestore} = {}) {
  const snaps = await api().snapshots(folder);
  list.innerHTML = snaps.length ? snaps.map(s => {
    const d = describeSnapshot(s);
    return `<li class="snapshot" data-snapshot="${esc(s.id)}"><span class="snapshot-when">${esc(d.at)}</span>
      <span class="snapshot-label">${esc(d.label)}</span><span class="snapshot-reason">${esc(d.reason)}</span>
      <button type="button" data-action="restore" data-snapshot="${esc(s.id)}"><i class="fa-solid fa-clock-rotate-left"></i> Restore</button></li>`;
  }).join("") : `<li class="empty">No snapshots yet.</li>`;
  list.onclick = async ev => {
    const b = ev.target.closest("[data-action=restore]");
    if ( !b ) return;
    b.disabled = true;
    try { await onRestore?.(b.dataset.snapshot); } finally { b.disabled = false; }
  };
  return snaps;
}

/** The start screen itself. */
async function startScreen() {
  const status = $("start-status");
  const say = text => { status.textContent = text; };
  let chosen = null;
  const drawWorlds = async () => {
    const worlds = await api().list();
    const list = $("world-list");
    list.innerHTML = worlds.length ? worlds.map(w => `<li class="world${w.folder === chosen ? " chosen" : ""}" data-folder="${esc(w.folder)}">
        <div class="world-name"><strong>${esc(w.title)}</strong> <span class="world-folder">${esc(w.folder)}</span></div>
        <div class="world-meta">${w.modified ? `Last changed ${esc(when(w.modified))}` : ""}${w.snapshots ? ` · ${w.snapshots} snapshot${w.snapshots === 1 ? "" : "s"}` : ""}</div>
        <div class="world-actions"><button type="button" data-action="open"><i class="fa-solid fa-door-open"></i> Open</button>
          <button type="button" data-action="snapshots"><i class="fa-solid fa-camera"></i> Snapshots</button></div></li>`).join("")
      : `<li class="empty">No worlds in the worlds folder yet. Make one below.</li>`;
    return worlds;
  };
  const showSnapshots = async folder => {
    chosen = folder;
    $("snapshots").hidden = false;
    $("snapshots-title").textContent = `Snapshots of ${folder}`;
    await drawWorlds();
    await drawSnapshots($("snapshot-list"), folder, {onRestore: async id => {
      say("Waiting for your answer…");
      const r = await api().restore({folder, snapshot: id});
      say(r.ok ? `Restored. The world as it was is kept as the snapshot ${r.kept}.` : r.message);
      await showSnapshots(folder);
    }});
  };
  $("world-list").addEventListener("click", async ev => {
    const li = ev.target.closest("[data-folder]");
    const act = ev.target.closest("[data-action]")?.dataset.action;
    if ( !li || !act ) return;
    if ( act === "open" ) { say(`Opening ${li.dataset.folder}…`); const r = await api().open(li.dataset.folder); if ( !r.ok ) say(r.message); }
    if ( act === "snapshots" ) await showSnapshots(li.dataset.folder);
  });
  $("make-world").addEventListener("submit", async ev => {
    ev.preventDefault();
    const box = $("new-world-name");
    const r = await api().make(box.value);
    if ( !r.ok ) return say(r.message);
    box.value = "";
    say(`Made the world ${r.folder}.`);
    await drawWorlds();
  });
  $("take-snapshot").addEventListener("submit", async ev => {
    ev.preventDefault();
    if ( !chosen ) return;
    const label = ev.target.elements.label.value;
    const button = ev.target.querySelector("button");
    button.disabled = true;
    say("Taking a snapshot…");
    const r = await api().snapshot({folder: chosen, label});
    say(r.ok ? `Snapshot taken: ${r.id}.` : r.message);
    button.disabled = false;
    ev.target.reset();
    await showSnapshots(chosen);
  });
  const state = await api().state();
  $("start").dataset.worldsRoot = state.worldsRoot;
  await drawWorlds();
  window.wodxStart = {ready: true};
}

if ( document.body?.classList.contains("start-screen") ) startScreen().catch(err => { window.wodxStart = {ready: false, error: String(err?.stack ?? err)}; console.error(err); });
