/**
 * The playlists tab of the WoDX stand-in's sidebar (Foundry's PlaylistDirectory): the three volume sliders (music,
 * ambient, interface), what is playing now, and each playlist with its mode, play and stop, and its sounds (open a
 * playlist to see them) with their own play, stop and volume. The Storyteller can make a playlist, add sounds and
 * change them from the right-click menus. Written for WoDX from Foundry's documented API; no Foundry source, styles or
 * art were used.
 */
import {DocumentDirectory} from "./sidebar.mjs";
import {DialogV2} from "./apps.mjs";
import {ContextMenu} from "./context-menu.mjs";
import {escapeHTML} from "./utils.mjs";
import {AudioHelper, CHANNEL_SETTINGS} from "./audio.mjs";
import {pickerButton} from "./filepicker.mjs";

const isGM = () => !!globalThis.game?.user?.isGM;
const hooks = () => globalThis.Hooks;
const MODE_ICONS = {"-1": ["fa-ban", "Off: plays nothing"], 0: ["fa-arrow-right-long", "In order"], 1: ["fa-shuffle", "Shuffled"],
  2: ["fa-layer-group", "All at once"]};
const MODE_NAMES = {"-1": "Off", 0: "In order", 1: "Shuffled", 2: "All at once"};
const CHANNEL_LABELS = {music: "Music", environment: "Ambient", interface: "Interface"};
const opened = new Set();

export class PlaylistDirectory extends DocumentDirectory {
  static tabName = "playlists";
  static documentName = "Playlist";

  /** Every sound playing now, with its playlist. */
  get playingSounds() {
    const out = [];
    for ( const p of globalThis.game?.playlists ?? [] ) for ( const s of p.sounds?.values?.() ?? [] ) if ( s._source.playing ) out.push({p, s});
    return out;
  }

  _extraHeaderHTML() {
    const sliders = Object.entries(CHANNEL_SETTINGS).map(([channel, key]) => {
      let v = 0.5;
      try { v = globalThis.game.settings.get("core", key); } catch { /* not registered in a bare test */ }
      return `<li class="volume-control flexrow"><label for="vol-${key}">${CHANNEL_LABELS[channel]}</label>
        <input type="range" id="vol-${key}" name="${key}" min="0" max="1" step="0.05" value="${AudioHelper.volumeToInput(v)}" aria-label="${CHANNEL_LABELS[channel]} volume"></li>`;
    }).join("");
    const now = this.playingSounds;
    const playing = now.length ? `<section class="currently-playing"><h4>Playing now</h4><ol>${now.map(({p, s}) =>
      `<li class="sound flexrow" data-playlist-id="${p.id}" data-sound-id="${s.id}"><span class="sound-name">${escapeHTML(s.name ?? "")}</span>
        ${isGM() || s.isOwner ? `<a class="sound-control" data-action="soundStop" data-tooltip="Stop" aria-label="Stop ${escapeHTML(s.name ?? "")}"><i class="fa-solid fa-square"></i></a>` : ""}</li>`).join("")}</ol></section>` : "";
    return `<ol class="global-volume">${sliders}</ol>${playing}`;
  }

  _entryHTML(p) {
    const src = p._source;
    const mode = String(src.mode ?? 0);
    const [icon, label] = MODE_ICONS[mode] ?? MODE_ICONS[0];
    const open = opened.has(p.id) || !!src.playing;
    const gm = isGM();
    const sounds = open ? p.orderedSounds.map(s => {
      const d = s._source;
      return `<li class="sound flexrow${d.playing ? " playing" : ""}" data-playlist-id="${p.id}" data-sound-id="${s.id}">
        <span class="sound-name">${escapeHTML(s.name ?? "")}</span>
        ${d.repeat ? `<i class="fa-solid fa-rotate" data-tooltip="Repeats" aria-label="repeats"></i>` : ""}
        ${gm ? `<input type="range" class="sound-volume" min="0" max="1" step="0.05" value="${AudioHelper.volumeToInput(d.volume ?? 0.5)}" aria-label="Volume of ${escapeHTML(s.name ?? "")}">` : ""}
        ${gm ? (d.playing ? `<a class="sound-control" data-action="soundStop" data-tooltip="Stop" aria-label="Stop ${escapeHTML(s.name ?? "")}"><i class="fa-solid fa-square"></i></a>`
          : `<a class="sound-control" data-action="soundPlay" data-tooltip="Play" aria-label="Play ${escapeHTML(s.name ?? "")}"><i class="fa-solid fa-play"></i></a>`) : ""}
      </li>`;
    }).join("") : "";
    return `<li class="directory-item document entry playlist${src.playing ? " playing" : ""}${open ? " open" : ""}" data-entry-id="${p.id}" data-document-id="${p.id}" data-uuid="${escapeHTML(p.uuid)}" draggable="true">
      <header class="playlist-header flexrow"><a class="entry-name">${escapeHTML(p.name ?? "")}</a>
        ${gm ? `<span class="playlist-controls">
          <a class="playlist-control" data-action="playlistMode" data-tooltip="${label}: click for the next mode" aria-label="Mode: ${label}"><i class="fa-solid ${icon}"></i></a>
          ${src.playing ? `<a class="playlist-control" data-action="playlistNext" data-tooltip="Next sound" aria-label="Next sound"><i class="fa-solid fa-forward"></i></a>
            <a class="playlist-control" data-action="playlistStop" data-tooltip="Stop the playlist" aria-label="Stop ${escapeHTML(p.name ?? "")}"><i class="fa-solid fa-square"></i></a>`
            : `<a class="playlist-control" data-action="playlistPlay" data-tooltip="Play the playlist" aria-label="Play ${escapeHTML(p.name ?? "")}"><i class="fa-solid fa-play"></i></a>`}
          <a class="playlist-control" data-action="soundCreate" data-tooltip="Add a sound" aria-label="Add a sound"><i class="fa-solid fa-plus"></i></a></span>` : ""}
      </header>${open ? `<ol class="playlist-sounds">${sounds || `<li class="empty">No sounds yet.</li>`}</ol>` : ""}</li>`;
  }

  /** A click on a playlist opens or closes its list of sounds. */
  async _onClickEntry(event, li) {
    event.preventDefault();
    if ( event.target.closest(".playlist-sounds") ) return;
    const id = li.dataset.entryId;
    if ( opened.has(id) ) opened.delete(id); else opened.add(id);
    return this.render();
  }

  async _onAction(event, a) {
    const li = a.closest("[data-sound-id]");
    const playlist = globalThis.game.playlists.get(li?.dataset.playlistId ?? a.closest("[data-entry-id]")?.dataset.entryId);
    const sound = li ? playlist?.sounds.get(li.dataset.soundId) : null;
    const act = {
      playlistPlay: () => playlist?.playAll(),
      playlistStop: () => playlist?.stopAll(),
      playlistNext: () => playlist?.playNext(),
      playlistMode: () => playlist?.cycleMode(),
      soundPlay: () => sound && playlist.playSound(sound),
      soundStop: () => sound && playlist.stopSound(sound),
      soundCreate: () => playlist && editSound(playlist, null)
    }[a.dataset.action];
    if ( !act ) return super._onAction(event, a);
    event.preventDefault();
    event.stopPropagation();
    try { await act(); } catch (err) { console.error(`WoDX stand-in | playlists: ${a.dataset.action} failed`, err); }
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const el = this._element;
    if ( !el || el.dataset.playlistsWired ) return;
    el.dataset.playlistsWired = "1";
    el.addEventListener("change", ev => {
      const t = ev.target;
      if ( t.matches?.(".global-volume input[type=range]") ) {
        return globalThis.game.settings.set("core", t.name, AudioHelper.inputToVolume(Number(t.value)));
      }
      if ( t.matches?.("input.sound-volume") ) {
        const li = t.closest("[data-sound-id]");
        const s = globalThis.game.playlists.get(li.dataset.playlistId)?.sounds.get(li.dataset.soundId);
        return s?.update({volume: AudioHelper.inputToVolume(Number(t.value))});
      }
    });
    // While a slider moves, the sound follows at once (the setting is saved when it is let go)
    el.addEventListener("input", ev => {
      const t = ev.target;
      if ( !t.matches?.(".global-volume input[type=range]") ) return;
      const channel = Object.entries(CHANNEL_SETTINGS).find(([, k]) => k === t.name)?.[0];
      const audio = globalThis.game?.audio;
      if ( !channel || !audio ) return;
      for ( const s of [...audio.playing.values()] ) if ( s.channel === channel && s._gain ) s._gain.gain.value = s.volume * AudioHelper.inputToVolume(Number(t.value));
    });
    this._soundMenu = new ContextMenu(el, ".playlist-sounds .sound[data-sound-id]", () => this._getSoundContextOptions(), {});
  }

  _getEntryContextOptions() {
    const get = li => globalThis.game.playlists.get(li?.dataset?.entryId ?? li?.[0]?.dataset?.entryId);
    const own = [
      {name: "Edit Playlist", icon: '<i class="fa-solid fa-pen"></i>', condition: () => isGM(), callback: li => editPlaylist(get(li))},
      {name: "Add Sound", icon: '<i class="fa-solid fa-plus"></i>', condition: () => isGM(), callback: li => editSound(get(li), null)},
      {name: "Stop All", icon: '<i class="fa-solid fa-square"></i>', condition: li => isGM() && !!get(li)?._source.playing, callback: li => get(li)?.stopAll()}
    ];
    return [...own, ...super._getEntryContextOptions()];
  }

  _getSoundContextOptions() {
    const get = li => {
      const el = li?.dataset ? li : li?.[0];
      return globalThis.game.playlists.get(el?.dataset.playlistId)?.sounds.get(el?.dataset.soundId);
    };
    const options = [
      {name: "Edit Sound", icon: '<i class="fa-solid fa-pen"></i>', condition: () => isGM(), callback: li => { const s = get(li); return s && editSound(s.parent, s); }},
      {name: "Delete Sound", icon: '<i class="fa-solid fa-trash"></i>', condition: () => isGM(), callback: async li => {
        const s = get(li);
        if ( !s ) return;
        const ok = await DialogV2.confirm({window: {title: `Delete Sound: ${s.name}`}, content: `<p>Delete <strong>${escapeHTML(s.name)}</strong>?</p>`, rejectClose: false});
        if ( ok ) return s.delete();
      }}
    ];
    hooks()?.callAll("getPlaylistSoundContextOptions", this, options);
    return options;
  }
}

/** The playlist's name, mode and fade. */
async function editPlaylist(p) {
  if ( !p ) return null;
  const s = p._source;
  const modes = Object.entries(MODE_NAMES).map(([v, n]) => `<option value="${v}"${String(s.mode ?? 0) === v ? " selected" : ""}>${n}</option>`).join("");
  const got = await DialogV2.input({window: {title: `Edit Playlist: ${p.name}`}, rejectClose: false, ok: {label: "Save"},
    content: `<div class="form-group"><label>Name</label><input type="text" name="name" value="${escapeHTML(p.name ?? "")}"></div>
      <div class="form-group"><label>Mode</label><select name="mode">${modes}</select></div>
      <div class="form-group"><label>Fade (ms)</label><input type="number" name="fade" min="0" step="100" value="${escapeHTML(s.fade ?? "")}"></div>`});
  if ( !got ) return null;
  if ( s.playing && Number(got.mode) !== Number(s.mode ?? 0) ) await p.stopAll();
  return p.update({name: got.name || p.name, mode: Number(got.mode), fade: got.fade === "" || got.fade === undefined ? null : Number(got.fade)});
}

/** A new sound for a playlist, or a sound's name, file, volume and repeat. */
async function editSound(playlist, sound) {
  if ( !playlist ) return null;
  const d = sound?._source ?? {};
  const got = await DialogV2.input({window: {title: sound ? `Edit Sound: ${sound.name}` : `Add a sound to ${playlist.name}`}, rejectClose: false,
    ok: {label: sound ? "Save" : "Add Sound"},
    content: `<div class="form-group"><label>Name</label><input type="text" name="name" value="${escapeHTML(d.name ?? "")}" placeholder="From the file when empty"></div>
      <div class="form-group"><label>File</label><input type="text" name="path" value="${escapeHTML(d.path ?? "")}" placeholder="folder/sound.ogg">${pickerButton("path", "audio")}</div>
      <div class="form-group"><label>Volume</label><input type="range" name="volume" min="0" max="1" step="0.05" value="${AudioHelper.volumeToInput(d.volume ?? 0.5)}"></div>
      <div class="form-group"><label>Repeat</label><input type="checkbox" name="repeat"${d.repeat ? " checked" : ""}></div>`});
  if ( !got?.path ) return null;
  const data = {name: got.name || AudioHelper.getDefaultSoundName(got.path), path: got.path, volume: AudioHelper.inputToVolume(Number(got.volume ?? 0.5)), repeat: !!got.repeat};
  if ( sound ) return sound.update(data);
  opened.add(playlist.id);
  const [made] = await playlist.createEmbeddedDocuments("PlaylistSound", [{...data, playing: false}]);
  return made;
}

/** Draw the tab again when a playlist, a sound or a volume changes. */
export function wirePlaylistDirectory(dir) {
  let t = null;
  const soon = () => { clearTimeout(t); t = setTimeout(() => { if ( dir.rendered ) dir.render().catch(() => null); }, 40); };
  for ( const h of ["createPlaylist", "updatePlaylist", "deletePlaylist", "createPlaylistSound", "updatePlaylistSound", "deletePlaylistSound"] ) hooks()?.on(h, soon);
  hooks()?.on("updateSetting", s => { if ( Object.values(CHANNEL_SETTINGS).some(k => s?.key === `core.${k}`) ) soon(); });
  return dir;
}
