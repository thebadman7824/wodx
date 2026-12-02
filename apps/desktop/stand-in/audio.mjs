/**
 * Sound for the WoDX stand-in, as Foundry documents it: foundry.audio.Sound (one sound file that loads, plays, loops,
 * fades, pauses and stops), foundry.audio.AudioHelper (game.audio: play a file on a channel; AudioHelper.play for a
 * one-off sound), the three volume channels (music for playlists, environment for ambient sounds, interface for dice
 * and cues) set by the core settings globalPlaylistVolume, globalAmbientVolume and globalInterfaceVolume, playlists
 * (playAll, stopAll, playSound, stopSound, playNext, cycleMode, the four modes) and their sounds, which play on this
 * PC while their stored "playing" says so. The ambient sounds of the scene on screen are heard from the tokens the
 * person controls (or, for a player with none controlled, the ones they own), louder nearer the middle, stopped or
 * muffled by walls that stop sound, and only in the darkness range they name; canvas.sounds.playAtPosition plays a
 * one-off sound heard the same way. A chat message that names a sound plays it.
 *
 * In the app each sound is an HTML audio element routed through Web Audio (a gain for its volume and a low-pass
 * filter for muffling). Where there is no audio (a test in Node), a sound keeps the same state without making noise,
 * and a test can end it with _onEnd().
 * Written for WoDX from Foundry's documented API; no Foundry source, styles or art were used.
 */
import {Playlist, PlaylistSound} from "./records.mjs";
import {srcURL, PlainPlaceable} from "./canvas.mjs";
import {collisions} from "./walls.mjs";

const hooks = () => globalThis.Hooks;
const isGM = () => !!globalThis.game?.user?.isGM;
const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, Number.isFinite(Number(v)) ? Number(v) : lo));
const MODES = {DISABLED: -1, SEQUENTIAL: 0, SHUFFLE: 1, SIMULTANEOUS: 2};

/* ------------------------------------------------------------------ */
/*  Channels                                                           */
/* ------------------------------------------------------------------ */

/** The three channels and the core setting that holds each one's volume. */
export const CHANNEL_SETTINGS = {music: "globalPlaylistVolume", environment: "globalAmbientVolume", interface: "globalInterfaceVolume"};
const channelName = c => typeof c === "string" ? (CHANNEL_SETTINGS[c] ? c : "music") : (c?.channel ?? "music");

/** A channel's volume (0 to 1), read from its setting; 0.5 before the settings are there. */
export function channelVolume(name) {
  const key = CHANNEL_SETTINGS[channelName(name)];
  try {
    const v = globalThis.game?.settings?.get?.("core", key);
    return v === undefined || v === null ? 0.5 : clamp(v);
  } catch { return 0.5; }
}

/* One Web Audio context for the page, made when the first sound needs it */
let ctx = null;
function audioContext() {
  if ( ctx ) return ctx;
  const AC = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if ( !AC ) return null;
  try { ctx = new AC(); } catch { ctx = null; }
  return ctx;
}

/* ------------------------------------------------------------------ */
/*  Sound                                                              */
/* ------------------------------------------------------------------ */

let nextId = 1;
/** How far a muffled sound is filtered (Hz): what comes through a wall. */
const MUFFLED_HZ = 700;
const OPEN_HZ = 22000;

export class Sound extends EventTarget {
  static STATES = Object.freeze({FAILED: -1, NONE: 0, LOADING: 1, LOADED: 2, STARTING: 3, PLAYING: 4, PAUSED: 5, STOPPING: 6, STOPPED: 7});

  /** Make the element that plays a file; null where the page has no audio. A test may set its own. */
  static createElement = url => (typeof globalThis.Audio === "function" ? new globalThis.Audio(url) : null);

  /**
   * @param {string} src            The file, as the world names it
   * @param {object} [options]
   * @param {string} [options.context="music"]  The channel: "music", "environment" or "interface" (or one of
   *                                            game.audio.music, .environment, .interface)
   */
  constructor(src, {context = "music"} = {}) {
    super();
    this.id = nextId++;
    this.src = src;
    this.channel = channelName(context);
    this._state = Sound.STATES.NONE;
    this._volume = 1;
    this._muffled = false;
    this.loop = false;
    this._element = null;
    this._gain = null;
    this._filter = null;
    this._fadeTimer = null;
    this._pausedAt = 0;
    /** Counts stops: a play() still loading or starting gives up when a stop came after it began. */
    this._stops = 0;
    this._audioNodes = [];
  }

  get context() { return globalThis.game?.audio?.[this.channel] ?? {channel: this.channel}; }
  get loaded() { return !!this._ready; }
  get failed() { return this._state === Sound.STATES.FAILED; }
  get playing() { return this._state === Sound.STATES.PLAYING || this._state === Sound.STATES.STARTING; }
  get isBuffer() { return false; }
  get duration() { const d = this._element?.duration; return Number.isFinite(d) ? d : undefined; }
  get currentTime() { return this._element ? this._element.currentTime : this._pausedAt; }

  /** The volume asked for (0 to 1); what is heard is this times the channel's volume. */
  get volume() { return this._volume; }
  set volume(v) { this._volume = clamp(v); this._apply(); }

  /** Whether the sound comes through a wall (filtered). */
  get muffled() { return this._muffled; }
  set muffled(on) { this._muffled = !!on; this._apply(); }

  /** What is heard: the sound's volume times its channel's. */
  get heardVolume() { return clamp(this._volume * channelVolume(this.channel)); }

  _apply() {
    const v = this.heardVolume;
    if ( this._gain ) {
      this._gain.gain.value = v;
      if ( this._element ) this._element.volume = 1;
    } else if ( this._element ) this._element.volume = v;
    if ( this._filter ) this._filter.frequency.value = this._muffled ? MUFFLED_HZ : OPEN_HZ;
  }

  _emit(type) {
    try { this.dispatchEvent(new Event(type)); } catch { /* an old page without Event */ }
  }

  /** Load the file (once). Resolves to the sound; a file that cannot be read leaves it failed. */
  async load() {
    if ( this.loaded || this.failed ) return this;
    if ( this._loading ) return this._loading;
    this._state = Sound.STATES.LOADING;
    this._loading = (async () => {
      const url = srcURL(this.src);
      const el = url ? Sound.createElement(url) : null;
      if ( url && el ) {
        el.preload = "auto";
        el.crossOrigin = "anonymous";
        const ok = await new Promise(resolve => {
          const done = v => { el.removeEventListener?.("canplay", yes); el.removeEventListener?.("error", no); resolve(v); };
          const yes = () => done(true), no = () => done(false);
          el.addEventListener?.("canplay", yes, {once: true});
          el.addEventListener?.("error", no, {once: true});
          el.load?.();
          if ( (el.readyState ?? 0) >= 3 ) done(true);
        });
        if ( !ok ) {
          this._state = Sound.STATES.FAILED;
          console.warn(`WoDX stand-in | the sound ${this.src} could not be read`);
          return this;
        }
        el.addEventListener?.("ended", () => this._onEnd());
        this._element = el;
        // Route through Web Audio for the volume and the muffle filter, where the page has it
        const ac = audioContext();
        if ( ac?.createMediaElementSource ) {
          try {
            const source = ac.createMediaElementSource(el);
            this._filter = ac.createBiquadFilter();
            this._filter.type = "lowpass";
            this._gain = ac.createGain();
            source.connect(this._filter).connect(this._gain).connect(ac.destination);
            this._audioNodes = [source, this._filter, this._gain];
          } catch { this._gain = null; this._filter = null; }
        }
      }
      this._ready = true;
      if ( this._state === Sound.STATES.LOADING ) this._state = Sound.STATES.LOADED;
      this._emit("load");
      return this;
    })();
    return this._loading;
  }

  /**
   * Play from the start (or offset, in seconds).
   * @param {object} [options]  {loop, volume, offset, fade (ms)}
   */
  async play({loop, volume, offset, fade = 0} = {}) {
    const stops = this._stops;
    if ( volume !== undefined ) this._wanted = clamp(volume);
    if ( this._released ) return this;
    this._pending = true;
    try { return await this.#start(stops, {loop, offset, fade}); } finally { this._pending = false; }
  }

  async #start(stops, {loop, offset, fade}) {
    await this.load();
    // Stopped while it loaded: it does not start
    if ( this.failed || this._stops !== stops ) return this;
    if ( loop !== undefined ) this.loop = !!loop;
    if ( this._wanted !== undefined ) { this._volume = this._wanted; this._wanted = undefined; }
    this._clearFade();
    this._state = Sound.STATES.STARTING;
    const target = this._volume;
    if ( fade > 0 ) this._volume = 0;
    this._apply();
    const el = this._element;
    if ( el ) {
      el.loop = this.loop;
      try { el.currentTime = Math.max(0, Number(offset ?? this._pausedAt) || 0); } catch { /* not seekable yet */ }
      if ( audioContext()?.state === "suspended" ) audioContext().resume?.().catch?.(() => null);
      try { await el.play(); } catch (err) {
        // Stopped while it started (the browser calls that an abort): nothing is wrong
        if ( this._stops !== stops ) return this;
        // A page that may not play before a click: wait for the first one, unless it is stopped by then
        if ( err?.name === "NotAllowedError" ) globalThis.game?.audio?._afterGesture(() => { if ( this._stops === stops ) el.play().catch(() => null); });
        else { this._state = Sound.STATES.FAILED; console.warn(`WoDX stand-in | the sound ${this.src} could not play`, err?.message ?? err); return this; }
      }
      if ( this._stops !== stops ) { el.pause?.(); return this; }
    }
    this._pausedAt = 0;
    this._state = Sound.STATES.PLAYING;
    if ( fade > 0 ) this.fade(target, {duration: fade, from: 0});
    this._emit("play");
    return this;
  }

  /** Pause where it is; play() goes on from there. */
  async pause() {
    if ( !this.playing ) return this;
    this._clearFade();
    this._pausedAt = this.currentTime;
    this._element?.pause?.();
    this._state = Sound.STATES.PAUSED;
    this._emit("pause");
    return this;
  }

  /** Stop, fading out first when fade (ms) is given. */
  async stop({fade = 0} = {}) {
    this._stops++;
    if ( this._state === Sound.STATES.STOPPED || this._state === Sound.STATES.NONE ) return this;
    if ( fade > 0 && this.playing ) {
      this._state = Sound.STATES.STOPPING;
      const keep = this._volume;
      await this.fade(0, {duration: fade});
      this._volume = keep;
    }
    this._clearFade();
    if ( this._element ) {
      this._element.pause?.();
      try { this._element.currentTime = 0; } catch { /* */ }
    }
    this._pausedAt = 0;
    this._state = Sound.STATES.STOPPED;
    this._emit("stop");
    return this;
  }

  /** Change the volume to a level over a time (ms). Resolves when done. */
  fade(volume, {duration = 1000, from} = {}) {
    // Still loading: the level it should start at
    if ( this._pending && !this.playing ) { this._wanted = clamp(volume); return Promise.resolve(this); }
    this._clearFade();
    const to = clamp(volume), start = from === undefined ? this._volume : clamp(from);
    if ( !(duration > 0) ) { this.volume = to; return Promise.resolve(this); }
    const t0 = Date.now();
    this.volume = start;
    return new Promise(resolve => {
      this._fadeDone = resolve;
      this._fadeTimer = setInterval(() => {
        const k = Math.min(1, (Date.now() - t0) / duration);
        this.volume = start + (to - start) * k;
        if ( k >= 1 ) { this._clearFade(); resolve(this); }
      }, 30);
    });
  }

  _clearFade() {
    if ( this._fadeTimer ) clearInterval(this._fadeTimer);
    this._fadeTimer = null;
    const done = this._fadeDone;
    this._fadeDone = null;
    done?.(this);
  }

  /** Let go of the audio element and its Web Audio nodes once the sound will not play again. */
  release() {
    this._stops++;
    this._released = true;
    this._clearFade();
    for ( const n of this._audioNodes ) { try { n.disconnect(); } catch { /* */ } }
    this._audioNodes = [];
    this._gain = null;
    this._filter = null;
    if ( this._element ) {
      try { this._element.pause?.(); this._element.removeAttribute?.("src"); this._element.load?.(); } catch { /* */ }
      this._element = null;
    }
    if ( this._state !== Sound.STATES.FAILED ) this._state = Sound.STATES.STOPPED;
    return this;
  }

  /** The file ran to its end (a looping sound never does). */
  _onEnd() {
    if ( this.loop ) return;
    this._state = Sound.STATES.STOPPED;
    this._pausedAt = 0;
    this._emit("end");
    this._emit("stop");
  }
}

/* ------------------------------------------------------------------ */
/*  AudioHelper (game.audio)                                           */
/* ------------------------------------------------------------------ */

const AUDIO_EXT = ["aac", "flac", "m4a", "mid", "mp3", "ogg", "opus", "wav", "webm"];

export class AudioHelper {
  constructor() {
    /** Every sound playing now, by id. */
    this.playing = new Map();
    this.locked = false;
    this._waiting = [];
    // The channels, by the names Foundry gives them; each reports its volume
    for ( const name of Object.keys(CHANNEL_SETTINGS) ) {
      this[name] = {channel: name, get volume() { return channelVolume(name); }};
    }
    this.music.name = "music"; this.environment.name = "environment"; this.interface.name = "interface";
    const unlock = () => {
      this.locked = false;
      audioContext()?.resume?.().catch?.(() => null);
      const w = this._waiting.splice(0);
      for ( const f of w ) { try { f(); } catch { /* */ } }
    };
    globalThis.document?.addEventListener?.("pointerdown", unlock, {capture: true});
    globalThis.document?.addEventListener?.("keydown", unlock, {capture: true});
  }

  _afterGesture(fn) { this.locked = true; this._waiting.push(fn); }

  /** A file name with a sound extension. */
  static hasAudioExtension(src) {
    const ext = String(src ?? "").split("?")[0].split(".").pop().toLowerCase();
    return AUDIO_EXT.includes(ext);
  }
  /** A name from a file's path: "the-bell_tolls.ogg" gives "The Bell Tolls". */
  static getDefaultSoundName(src) {
    const name = decodeURIComponent(String(src ?? "").split("/").pop().split("?")[0]).replace(/\.[^.]+$/, "");
    return name.replace(/[-_.]+/g, " ").trim().replace(/\b\w/g, c => c.toUpperCase());
  }
  /** A slider position (0 to 1) as a volume, on Foundry's curve. */
  static inputToVolume(input, order = 1.5) { return Math.pow(clamp(input), order); }
  /** A volume as a slider position. */
  static volumeToInput(volume, order = 1.5) { return Math.pow(clamp(volume), 1 / order); }

  /**
   * Play a file once (Foundry's AudioHelper.play): {src, volume, loop, autoplay, channel}. Resolves to the sound.
   * The stand-in runs on one PC, so a sound pushed to everyone is played here.
   */
  static async play(data = {}, _socketOptions) {
    const audio = globalThis.game?.audio ?? (AudioHelper._fallback ??= new AudioHelper());
    const {src, volume = 1, loop = false, autoplay = true, channel = "interface"} = data;
    const sound = audio.create({src, context: channel, singleton: false});
    if ( autoplay ) await audio._start(sound, {volume, loop});
    else { sound.volume = volume; sound.loop = loop; await sound.load(); }
    return sound;
  }

  /** Load a file ahead of time; resolves to its sound. */
  static async preloadSound(src) {
    const audio = globalThis.game?.audio ?? (AudioHelper._fallback ??= new AudioHelper());
    return audio.create({src, preload: true});
  }

  /** A sound for a file on a channel (not played). preload loads it now. */
  create({src, context = "music", singleton = true, preload = false} = {}) {
    if ( singleton ) {
      for ( const s of this.playing.values() ) if ( s.src === src && s.channel === channelName(context) ) return s;
    }
    const sound = new Sound(src, {context});
    if ( preload ) sound.load();
    return sound;
  }

  /** Play a file on a channel (Foundry's game.audio.play): resolves to the sound. */
  async play(src, {context = "music", loop = false, volume = 1, offset, fade = 0} = {}) {
    const sound = this.create({src, context, singleton: false});
    return this._start(sound, {loop, volume, offset, fade});
  }

  async _start(sound, options) {
    this.playing.set(sound.id, sound);
    const forget = () => { if ( !sound.playing ) this.playing.delete(sound.id); };
    sound.addEventListener("stop", forget);
    // A sound that ran to its end is let go (a sound someone stopped may be played again by whoever holds it)
    sound.addEventListener("end", () => { forget(); queueMicrotask(() => { if ( !sound.playing ) sound.release(); }); });
    await sound.play(options);
    if ( sound.failed ) this.playing.delete(sound.id);
    return sound;
  }

  /** A channel's volume changed: every sound on it is heard at the new level. */
  _onChangeVolume(channel) {
    for ( const s of this.playing.values() ) if ( s.channel === channel ) s._apply();
    for ( const s of liveSounds.values() ) if ( s.channel === channel ) s._apply();
  }

  /** Stop everything (the world closing, or a test). */
  stopAll() {
    for ( const s of this.playing.values() ) s.stop();
    this.playing.clear();
  }
}

/* ------------------------------------------------------------------ */
/*  Playlists and their sounds                                         */
/* ------------------------------------------------------------------ */

/** The sound object of each playlist sound and ambient sound playing on this PC, by the document's uuid. */
export const liveSounds = new Map();

const srcOf = d => d?._source ?? d ?? {};
const soundsOf = p => [...(p?.sounds?.values?.() ?? [])];
const modeOf = p => Number(srcOf(p).mode ?? MODES.SEQUENTIAL);
const isSerial = p => [MODES.SEQUENTIAL, MODES.SHUFFLE].includes(modeOf(p));

/** A fixed shuffle for a seed: the same seed gives the same order, as Foundry keeps one per playlist. */
function shuffled(ids, seed) {
  let s = (Number(seed) || 1) >>> 0;
  const rand = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const out = [...ids];
  for ( let i = out.length - 1; i > 0; i-- ) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

Object.defineProperties(Playlist.prototype, {
  /** The order the sounds play in: by name, by hand (sort), or shuffled. */
  playbackOrder: {configurable: true, get() {
    const list = soundsOf(this);
    if ( modeOf(this) === MODES.SHUFFLE ) return shuffled(list.sort((a, b) => a.id < b.id ? -1 : 1).map(s => s.id), srcOf(this).seed ?? 1);
    const byHand = srcOf(this).sorting === "m";
    list.sort((a, b) => byHand ? (srcOf(a).sort ?? 0) - (srcOf(b).sort ?? 0) : String(a.name ?? "").localeCompare(String(b.name ?? "")));
    return list.map(s => s.id);
  }},
  /** The playlist's sounds in that order. */
  orderedSounds: {configurable: true, get() { return this.playbackOrder.map(id => this.sounds.get(id)).filter(Boolean); }}
});

Object.assign(Playlist.prototype, {
  /** Play the playlist: every sound at once (simultaneous), else the first in its order. */
  async playAll() {
    const mode = modeOf(this);
    if ( mode === MODES.DISABLED ) return this;
    const order = this.playbackOrder;
    if ( !order.length ) return this;
    const on = mode === MODES.SIMULTANEOUS ? new Set(order) : new Set([order[0]]);
    await this.updateEmbeddedDocuments("PlaylistSound", order.map(id => ({_id: id, playing: on.has(id), pausedTime: null})));
    return this.update({playing: true});
  },

  /** Stop every sound of the playlist. */
  async stopAll() {
    const ups = soundsOf(this).filter(s => srcOf(s).playing || srcOf(s).pausedTime).map(s => ({_id: s.id, playing: false, pausedTime: null}));
    if ( ups.length ) await this.updateEmbeddedDocuments("PlaylistSound", ups);
    return this.update({playing: false});
  },

  /** Play one sound. In a sequential or shuffled playlist it takes the place of the one playing. */
  async playSound(sound) {
    const s = typeof sound === "string" ? this.sounds.get(sound) : sound;
    if ( !s ) return this;
    const ups = [{_id: s.id, playing: true}];
    if ( isSerial(this) ) for ( const o of soundsOf(this) ) if ( o.id !== s.id && srcOf(o).playing ) ups.push({_id: o.id, playing: false, pausedTime: null});
    await this.updateEmbeddedDocuments("PlaylistSound", ups);
    return srcOf(this).playing ? this : this.update({playing: true});
  },

  /** Stop one sound. */
  async stopSound(sound) {
    const s = typeof sound === "string" ? this.sounds.get(sound) : sound;
    if ( !s ) return this;
    await this.updateEmbeddedDocuments("PlaylistSound", [{_id: s.id, playing: false, pausedTime: null}]);
    return this._syncPlaying();
  },

  /** Play the sound after (direction 1) or before (-1) the one given or the one playing, round to the start. */
  async playNext(soundId, {direction = 1} = {}) {
    if ( !isSerial(this) ) return null;
    const order = this.playbackOrder;
    if ( !order.length ) return null;
    const current = soundId ?? order.find(id => srcOf(this.sounds.get(id)).playing) ?? null;
    const i = current ? order.indexOf(current) : -1;
    const nextId = order[(((i < 0 ? (direction > 0 ? -1 : 0) : i) + direction) % order.length + order.length) % order.length];
    const ups = order.map(id => ({_id: id, playing: id === nextId, pausedTime: null}))
      .filter(u => u.playing || srcOf(this.sounds.get(u._id)).playing);
    await this.updateEmbeddedDocuments("PlaylistSound", ups);
    if ( !srcOf(this).playing ) await this.update({playing: true});
    return this.sounds.get(nextId) ?? null;
  },

  /** The next mode in turn (sequential, shuffle, simultaneous, off); the playlist stops first. */
  async cycleMode() {
    const order = [MODES.SEQUENTIAL, MODES.SHUFFLE, MODES.SIMULTANEOUS, MODES.DISABLED];
    const next = order[(order.indexOf(modeOf(this)) + 1) % order.length];
    if ( srcOf(this).playing ) await this.stopAll();
    const change = {mode: next};
    if ( next === MODES.SHUFFLE ) change.seed = Math.floor(Math.random() * 1000) + 1;
    return this.update(change);
  },

  /** A sound ran to its end: the next one plays in a sequential or shuffled playlist. */
  async _onSoundEnd(sound) {
    if ( isSerial(this) && srcOf(this).playing ) return this.playNext(sound.id);
    await this.updateEmbeddedDocuments("PlaylistSound", [{_id: sound.id, playing: false, pausedTime: null}]);
    return this._syncPlaying();
  },

  /** The playlist is playing while any of its sounds is. */
  async _syncPlaying() {
    const any = soundsOf(this).some(s => srcOf(s).playing);
    if ( !!srcOf(this).playing !== any ) return this.update({playing: any});
    return this;
  }
});

Object.defineProperties(PlaylistSound.prototype, {
  /** The sound object playing it on this PC, if any. */
  sound: {configurable: true, get() { return liveSounds.get(this.uuid) ?? null; }},
  /** The volume asked for (the music channel's volume is applied on top). */
  effectiveVolume: {configurable: true, get() { return clamp(srcOf(this).volume ?? 0.5); }}
});

Object.assign(PlaylistSound.prototype, {
  /** Make what plays here match the stored state: play, stop, or change the volume or the file. */
  async sync() {
    const d = srcOf(this), key = this.uuid;
    const playlist = this.parent;
    const want = !!d.playing && !!d.path && modeOf(playlist) !== MODES.DISABLED;
    let s = liveSounds.get(key);
    if ( s && s.src !== d.path ) { discard(s); liveSounds.delete(key); s = null; }
    if ( !want ) {
      if ( s ) { liveSounds.delete(key); await discard(s, Number(d.fade ?? srcOf(playlist).fade) || 0); }
      return null;
    }
    if ( !s ) {
      s = new Sound(d.path, {context: srcOf(playlist).channel || "music"});
      liveSounds.set(key, s);
      s.addEventListener("end", () => {
        if ( liveSounds.get(key) !== s ) return;
        liveSounds.delete(key);
        if ( isGM() ) this.parent?._onSoundEnd?.(this);
      });
      await startLive(s, {loop: !!d.repeat, volume: this.effectiveVolume, offset: Number(d.pausedTime) || 0, fade: Number(d.fade ?? srcOf(playlist).fade) || 0});
      if ( s.failed ) liveSounds.delete(key);
      return s;
    }
    s.loop = !!d.repeat;
    if ( s._element ) s._element.loop = s.loop;
    s.volume = this.effectiveVolume;
    return s;
  }
});

/** A sound this module started and no longer wants: stopped (faded) and let go. */
function discard(s, fade = 0) {
  return s.stop({fade}).then(() => s.release(), () => s.release());
}
/** Start a sound through game.audio (so it is listed in game.audio.playing), or on its own where there is none. */
function startLive(s, options) {
  const audio = globalThis.game?.audio;
  return audio?._start ? audio._start(s, options) : s.play(options);
}

/** Sync every sound of a playlist (or of every playlist). */
export function syncPlaylists(playlists = globalThis.game?.playlists ?? []) {
  const jobs = [];
  for ( const p of playlists ) for ( const s of soundsOf(p) ) jobs.push(s.sync());
  return Promise.all(jobs);
}

/* ------------------------------------------------------------------ */
/*  Ambient sounds and sounds at a place                               */
/* ------------------------------------------------------------------ */

/** An ambient sound on the map (Foundry's AmbientSound placeable): its sound object while it is heard here. */
export class AmbientSoundObject extends PlainPlaceable {
  get sound() { return liveSounds.get(this.document?.uuid) ?? null; }
  /** Whether it is heard here now. */
  get isAudible() { return !!this.sound?.playing; }
  get radius() { return Number(this.document?._source?.radius ?? 0) * pixelsPer(); }
}

/** Where this person hears from: the tokens they control, else (a player) the ones they own. */
export function listenerPositions() {
  const c = globalThis.canvas;
  const tokens = c?.tokens;
  if ( !tokens ) return [];
  const center = t => t.center ?? {x: t.x + (t.w ?? 0) / 2, y: t.y + (t.h ?? 0) / 2};
  let list = tokens.controlled ?? [];
  if ( !list.length && !isGM() ) list = (tokens.placeables ?? []).filter(t => t.document?.isOwner ?? t.isOwner);
  return list.map(center);
}

/** How loud a sound at a place is for one listener (0 when out of reach), and whether a wall muffles it. */
export function hearing(origin, listener, radiusPx, {easing = true, walls = true, muffle = false} = {}) {
  const d = Math.hypot(listener.x - origin.x, listener.y - origin.y);
  if ( !(radiusPx > 0) || d > radiusPx ) return {volume: 0, muffled: false};
  let muffled = false;
  if ( walls && collisions(origin, listener, {type: "sound"}).length ) {
    if ( !muffle ) return {volume: 0, muffled: false};
    muffled = true;
  }
  const k = 1 - d / radiusPx;
  // Smooth: full in the middle, nothing at the edge
  const fall = easing ? 0.5 - 0.5 * Math.cos(Math.PI * k) : 1;
  return {volume: fall, muffled};
}

/** The loudest a sound at a place is heard by any listener. */
function bestHearing(origin, radiusPx, opts, listeners = listenerPositions()) {
  let best = {volume: 0, muffled: false};
  for ( const l of listeners ) {
    const h = hearing(origin, l, radiusPx, opts);
    if ( h.volume > best.volume || (h.volume === best.volume && best.muffled && !h.muffled) ) best = h;
  }
  return best;
}

const pixelsPer = () => globalThis.canvas?.dimensions?.distancePixels || 1;

/** Whether an ambient sound plays at the scene's darkness now. */
function inDarknessRange(d) {
  const r = d.darkness ?? {};
  const level = Number(globalThis.canvas?.environment?.darknessLevel ?? 0);
  return level >= (Number(r.min ?? 0) - 1e-9) && level <= (Number(r.max ?? 1) + 1e-9);
}

/** Which ambient sounds count (a scene's levels: only those of the level on screen; map.mjs sets it). */
let ambientFilter = null;
export function setAmbientFilter(fn) { ambientFilter = fn; }

/** Bring the ambient sounds of the scene on screen up to date: play what is heard, at the level it is heard. */
export function refreshAmbient({fade = 250} = {}) {
  const c = globalThis.canvas;
  const scene = c?.ready ? c.scene : null;
  const seen = new Set();
  const listeners = listenerPositions();
  for ( const doc of scene?.sounds?.values?.() ?? [] ) {
    const d = srcOf(doc), key = doc.uuid;
    let h = {volume: 0, muffled: false};
    if ( d.path && !d.hidden && inDarknessRange(d) && (!ambientFilter || ambientFilter(doc)) ) {
      const muffle = !!d.effects?.muffled?.type;
      h = bestHearing({x: d.x, y: d.y}, Number(d.radius) * pixelsPer(), {easing: d.easing !== false, walls: d.walls !== false, muffle}, listeners);
    }
    const volume = clamp(Number(d.volume ?? 0.5) * h.volume);
    let s = liveSounds.get(key);
    if ( s && s.src !== d.path ) { discard(s); liveSounds.delete(key); s = null; }
    if ( volume <= 0.001 ) {
      if ( s ) { liveSounds.delete(key); discard(s, fade); }
      continue;
    }
    seen.add(key);
    if ( !s ) {
      s = new Sound(d.path, {context: "environment"});
      s._muffled = h.muffled;
      liveSounds.set(key, s);
      s.addEventListener("end", () => { if ( liveSounds.get(key) === s ) liveSounds.delete(key); });
      startLive(s, {loop: d.repeat !== false, volume, fade});
    } else {
      s.muffled = h.muffled;
      s.fade(volume, {duration: fade});
    }
  }
  // Sounds of a scene no longer on screen, or deleted
  for ( const [key, s] of [...liveSounds] ) {
    if ( key.includes(".AmbientSound.") && !seen.has(key) ) { liveSounds.delete(key); discard(s, fade); }
  }
}

/**
 * Play a file once at a place on the map, heard by those near enough (radius in the scene's distance units), less
 * the further they are, stopped or muffled by walls. gmAlways: the Storyteller hears it at full volume wherever they
 * are. Resolves to the sound, or null when no one here hears it.
 */
export async function playAtPosition(src, origin, radius, {volume = 1, easing = true, walls = true, gmAlways = true, muffledEffect, playbackOptions = {}} = {}) {
  if ( !src || !origin ) return null;
  let heard = bestHearing(origin, Number(radius) * pixelsPer(), {easing, walls, muffle: !!muffledEffect?.type});
  if ( gmAlways && isGM() ) heard = {volume: 1, muffled: false};
  if ( heard.volume <= 0.001 ) return null;
  const audio = globalThis.game?.audio;
  if ( !audio ) return null;
  const sound = audio.create({src, context: "environment", singleton: false});
  sound._muffled = heard.muffled;
  return audio._start(sound, {...playbackOptions, volume: clamp(volume * heard.volume)});
}

/* ------------------------------------------------------------------ */
/*  Wiring                                                             */
/* ------------------------------------------------------------------ */

/** The app's own sounds (made for WoDX by tools/make-sounds.mjs), as Foundry names them in CONFIG.sounds. */
export const CORE_SOUNDS = {dice: "sounds/dice.wav", lock: "sounds/lock.wav", notification: "sounds/notify.wav", combat: "sounds/combat.wav"};

/** Register the three volume settings (core, per person). */
export function registerAudioSettings(settings) {
  const labels = {music: ["globalPlaylistVolume", "Playlist volume"], environment: ["globalAmbientVolume", "Ambient volume"],
    interface: ["globalInterfaceVolume", "Interface volume"]};
  for ( const [channel, [key, name]] of Object.entries(labels) ) {
    settings.register("core", key, {name, scope: "client", config: false, type: Number, default: 0.5, range: {min: 0, max: 1, step: 0.05},
      onChange: () => globalThis.game?.audio?._onChangeVolume(channel)});
  }
}

/** Wire sound into the stand-in: hooks that keep playlists, ambient sounds and chat sounds playing as they should. */
export function wireAudio(H = hooks()) {
  if ( !H ) return;
  const soon = (() => {
    let t = null;
    return (fade = 250) => { clearTimeout(t); t = setTimeout(() => refreshAmbient({fade}), 60); };
  })();
  // Playlists
  const syncSound = s => s?.sync?.().catch(err => console.warn("WoDX stand-in | a playlist sound", err));
  for ( const h of ["createPlaylistSound", "updatePlaylistSound"] ) H.on(h, syncSound);
  H.on("deletePlaylistSound", s => { const live = liveSounds.get(s.uuid); if ( live ) { liveSounds.delete(s.uuid); discard(live); } });
  H.on("updatePlaylistSound", (s, change) => { if ( isGM() && "playing" in (change ?? {}) ) s.parent?._syncPlaying?.(); });
  H.on("updatePlaylist", (p, change) => { if ( "mode" in (change ?? {}) || "playing" in (change ?? {}) || "channel" in (change ?? {}) ) syncPlaylists([p]); });
  H.on("deletePlaylist", p => { for ( const s of soundsOf(p) ) { const live = liveSounds.get(s.uuid); if ( live ) { liveSounds.delete(s.uuid); discard(live); } } });
  H.once("ready", () => syncPlaylists());
  // A scene made active plays its playlist (or the one sound it names)
  H.on("updateScene", (scene, change) => {
    if ( !isGM() || change?.active !== true ) return;
    const p = globalThis.game?.playlists?.get(srcOf(scene).playlist);
    if ( !p ) return;
    const one = srcOf(scene).playlistSound ? p.sounds.get(srcOf(scene).playlistSound) : null;
    (one ? p.playSound(one) : p.playAll()).catch(err => console.warn("WoDX stand-in | the scene's playlist", err));
  });
  // Ambient sounds
  H.on("canvasReady", () => soon(0));
  H.on("canvasTearDown", () => {
    for ( const [key, s] of [...liveSounds] ) if ( key.includes(".AmbientSound.") ) { liveSounds.delete(key); discard(s, 250); }
  });
  for ( const h of ["controlToken", "createAmbientSound", "updateAmbientSound", "deleteAmbientSound", "createWall", "updateWall", "deleteWall"] ) H.on(h, () => soon());
  // While a token moves (refreshToken every frame) the sounds follow it a few times a second
  let moving = null;
  H.on("refreshToken", t => {
    if ( !(t?.controlled || !isGM()) || moving ) return;
    moving = setTimeout(() => { moving = null; refreshAmbient({fade: 150}); }, 150);
  });
  H.on("updateScene", (scene, change) => { if ( scene?.id === globalThis.canvas?.scene?.id && change && ("environment" in change || "darkness" in change) ) soon(); });
  // A chat message that names a sound plays it, on the interface channel
  H.on("createChatMessage", msg => {
    const src = srcOf(msg).sound;
    if ( src ) AudioHelper.play({src, volume: 0.8, autoplay: true, loop: false}, false).catch?.(() => null);
  });
  // A player who tries a locked door hears it is locked
  H.on("wodxDoorLocked", () => {
    const src = globalThis.CONFIG?.sounds?.lock;
    if ( src ) AudioHelper.play({src, volume: 0.8, autoplay: true, loop: false}, false).catch?.(() => null);
  });
}
