/**
 * Contract tests for parity phase 5: sound. Sound objects and AudioHelper, the three volume channels, playlists in
 * each mode and their sounds playing on this PC, a scene's playlist, chat sounds, and hearing a sound at a place
 * (distance, walls, muffling). Each test states the Foundry rule it checks. The page parts (the playlists tab, ambient
 * sounds on a real map, real audio) are checked in test/parity5.spec.mjs.
 */
import assert from "node:assert/strict";
import {test, beforeEach} from "node:test";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {installStandIn, memoryStore} from "../index.mjs";
import {Sound, AudioHelper, liveSounds, hearing, channelVolume, CORE_SOUNDS} from "../audio.mjs";
import {wav, SOUNDS} from "../../tools/make-sounds.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));

beforeEach(async () => {
  for ( const s of liveSounds.values() ) s.stop();
  liveSounds.clear();
  await installStandIn({store: memoryStore(), world: {id: "t", title: "T", flags: {}}, modules: [],
    system: {id: "worldofdarkness", title: "WoD", version: "7"}, systemTemplate: {Actor: {types: ["Mortal"], Mortal: {}}}});
  globalThis.game.wodxStandIn.prepareDocuments();
});

async function playlist(mode = CONST.PLAYLIST_MODES.SEQUENTIAL, names = ["Bell", "Anvil", "Choir"], extra = {}) {
  const p = await Playlist.create({name: "P", mode, ...extra});
  await p.createEmbeddedDocuments("PlaylistSound", names.map(n => ({name: n, path: `music/${n.toLowerCase()}.ogg`, volume: 0.5, repeat: false, playing: false})));
  return p;
}
const playingNames = p => p.orderedSounds.filter(s => s._source.playing).map(s => s.name);

/* Sound and AudioHelper */

test("a sound plays, pauses where it is, and stops; its heard volume is its own times its channel's", async () => {
  const s = new Sound("x.ogg", {context: "music"});
  await s.play({volume: 0.8, loop: true});
  assert.equal(s.playing, true);
  assert.equal(s.loop, true);
  assert.equal(s.volume, 0.8);
  assert.equal(s.heardVolume, 0.4, "music channel at its default 0.5");
  await s.pause();
  assert.equal(s.playing, false);
  await s.play();
  assert.equal(s.playing, true);
  await s.stop();
  assert.equal(s._state, Sound.STATES.STOPPED);
});

test("a sound fades to a level over a time", async () => {
  const s = new Sound("x.ogg");
  await s.play({volume: 1});
  await s.fade(0.2, {duration: 90});
  assert.ok(Math.abs(s.volume - 0.2) < 1e-9);
});

test("a sound that reaches its end says so (end and stop), unless it loops", async () => {
  const s = new Sound("x.ogg");
  const seen = [];
  s.addEventListener("end", () => seen.push("end"));
  s.addEventListener("stop", () => seen.push("stop"));
  await s.play({loop: true});
  s._onEnd();
  assert.deepEqual(seen, [], "a looping sound goes on");
  s.loop = false;
  s._onEnd();
  assert.deepEqual(seen, ["end", "stop"]);
});

test("AudioHelper.play plays a file on the interface channel and game.audio lists it while it plays", async () => {
  const s = await AudioHelper.play({src: "sounds/dice.wav", volume: 0.5}, false);
  assert.ok(s instanceof Sound);
  assert.equal(s.channel, "interface");
  assert.ok(game.audio.playing.has(s.id));
  await s.stop();
  assert.ok(!game.audio.playing.has(s.id));
  assert.equal(foundry.audio.AudioHelper, AudioHelper);
  assert.equal(foundry.audio.Sound, Sound);
});

test("AudioHelper's helpers: slider curve, audio extensions, a name from a file", () => {
  for ( const v of [0, 0.1, 0.5, 1] ) assert.ok(Math.abs(AudioHelper.volumeToInput(AudioHelper.inputToVolume(v)) - v) < 1e-9);
  assert.ok(AudioHelper.inputToVolume(0.5) < 0.5, "the slider is a curve, quieter at the low end");
  assert.equal(AudioHelper.hasAudioExtension("a/b.OGG"), true);
  assert.equal(AudioHelper.hasAudioExtension("a/b.png"), false);
  assert.equal(AudioHelper.getDefaultSoundName("folder/the-bell_tolls.ogg"), "The Bell Tolls");
});

test("the three volume settings: per person, 0.5 to begin, and a change is heard at once", async () => {
  for ( const k of ["globalPlaylistVolume", "globalAmbientVolume", "globalInterfaceVolume"] ) assert.equal(game.settings.get("core", k), 0.5);
  const s = await game.audio.play("x.ogg", {context: "environment", volume: 1});
  assert.equal(s.heardVolume, 0.5);
  await game.settings.set("core", "globalAmbientVolume", 0.2);
  assert.equal(channelVolume("environment"), 0.2);
  assert.equal(s.heardVolume, 0.2);
});

test("CONFIG.sounds names the app's own sounds, and the files are there", () => {
  assert.deepEqual(CONFIG.sounds, CORE_SOUNDS);
  for ( const src of Object.values(CONFIG.sounds) ) {
    const f = path.join(here, "..", "..", "renderer", src);
    assert.ok(fs.existsSync(f), `${src} is made`);
    const b = fs.readFileSync(f);
    assert.equal(b.toString("ascii", 0, 4), "RIFF");
    assert.equal(b.toString("ascii", 8, 12), "WAVE");
  }
});

test("the app's sounds are made the same way each time (they can be made again from tools/make-sounds.mjs)", () => {
  for ( const [name, make] of Object.entries(SOUNDS) ) {
    const f = path.join(here, "..", "..", "renderer", "sounds", name);
    assert.ok(wav(make()).equals(fs.readFileSync(f)), `${name} matches what the tool makes`);
  }
});

/* Playlists */

test("playAll in order: the first sound by name plays, the playlist is playing, and the sound plays here", async () => {
  const p = await playlist();
  await p.playAll();
  await tick(10);
  assert.deepEqual(playingNames(p), ["Anvil"]);
  assert.equal(p._source.playing, true);
  const s = p.sounds.find(x => x.name === "Anvil");
  assert.ok(s.sound?.playing, "its sound object plays on this PC");
  assert.equal(s.sound.channel, "music");
});

test("playAll with all at once plays every sound; with the playlist off it plays nothing", async () => {
  const p = await playlist(CONST.PLAYLIST_MODES.SIMULTANEOUS);
  await p.playAll();
  assert.deepEqual(playingNames(p).sort(), ["Anvil", "Bell", "Choir"]);
  const off = await playlist(CONST.PLAYLIST_MODES.DISABLED);
  await off.playAll();
  assert.deepEqual(playingNames(off), []);
  assert.ok(!off._source.playing);
});

test("stopAll stops every sound and the playlist, and nothing plays here", async () => {
  const p = await playlist(CONST.PLAYLIST_MODES.SIMULTANEOUS);
  await p.playAll();
  await tick(10);
  await p.stopAll();
  await tick(10);
  assert.deepEqual(playingNames(p), []);
  assert.equal(p._source.playing, false);
  assert.ok(p.sounds.every(s => !s.sound));
});

test("playSound in an in-order playlist takes the place of the one playing; stopSound stops the playlist when none is left", async () => {
  const p = await playlist();
  await p.playAll();
  await p.playSound(p.sounds.find(x => x.name === "Choir"));
  assert.deepEqual(playingNames(p), ["Choir"]);
  await p.stopSound(p.sounds.find(x => x.name === "Choir"));
  assert.deepEqual(playingNames(p), []);
  assert.equal(p._source.playing, false);
});

test("playNext goes on to the next sound, and round to the first after the last; back with direction -1", async () => {
  const p = await playlist();
  await p.playAll();
  assert.equal((await p.playNext()).name, "Bell");
  assert.equal((await p.playNext()).name, "Choir");
  assert.equal((await p.playNext()).name, "Anvil", "round to the start");
  assert.equal((await p.playNext(null, {direction: -1})).name, "Choir");
  assert.deepEqual(playingNames(p), ["Choir"]);
  assert.equal(await (await playlist(CONST.PLAYLIST_MODES.SIMULTANEOUS)).playNext(), null, "not for all at once");
});

test("a sound that runs to its end is followed by the next one in an in-order playlist", async () => {
  const p = await playlist();
  await p.playAll();
  await tick(10);
  p.sounds.find(x => x.name === "Anvil").sound._onEnd();
  await tick(20);
  assert.deepEqual(playingNames(p), ["Bell"]);
});

test("in an all-at-once playlist a sound that ends stops, and the playlist stops with the last one", async () => {
  const p = await playlist(CONST.PLAYLIST_MODES.SIMULTANEOUS, ["One", "Two"]);
  await p.playAll();
  await tick(10);
  p.sounds.find(x => x.name === "One").sound._onEnd();
  await tick(20);
  assert.deepEqual(playingNames(p), ["Two"]);
  assert.equal(p._source.playing, true);
  p.sounds.find(x => x.name === "Two").sound._onEnd();
  await tick(20);
  assert.equal(p._source.playing, false);
});

test("a repeating sound goes round and does not end", async () => {
  const p = await Playlist.create({name: "Loop", mode: CONST.PLAYLIST_MODES.SEQUENTIAL});
  await p.createEmbeddedDocuments("PlaylistSound", [{name: "Rain", path: "rain.ogg", repeat: true}]);
  await p.playAll();
  await tick(10);
  const s = p.sounds.contents[0];
  assert.equal(s.sound.loop, true);
  s.sound._onEnd();
  await tick(10);
  assert.equal(s._source.playing, true);
});

test("cycleMode: in order, shuffled, all at once, off, and round; a playing playlist stops first", async () => {
  const p = await playlist();
  await p.playAll();
  const seen = [];
  for ( let i = 0; i < 4; i++ ) { await p.cycleMode(); seen.push(p._source.mode); }
  assert.deepEqual(seen, [1, 2, -1, 0]);
  assert.equal(p._source.playing, false);
});

test("shuffled order: every sound once, the same for the same seed", async () => {
  const names = ["A", "B", "C", "D", "E", "F"];
  const p = await playlist(CONST.PLAYLIST_MODES.SHUFFLE, names, {seed: 42});
  const a = p.playbackOrder;
  assert.equal(new Set(a).size, names.length);
  assert.deepEqual(p.playbackOrder, a);
  await p.update({seed: 7});
  assert.notDeepEqual(p.playbackOrder, a);
});

test("a changed volume on a playing sound is heard at once; a sound taken out of a playlist stops", async () => {
  const p = await playlist(CONST.PLAYLIST_MODES.SIMULTANEOUS, ["One"]);
  await p.playAll();
  await tick(10);
  const s = p.sounds.contents[0];
  await s.update({volume: 0.9});
  await tick(10);
  assert.equal(s.sound.volume, 0.9);
  const live = s.sound;
  await s.delete();
  await tick(10);
  assert.equal(live.playing, false);
});

test("a scene made active plays its playlist, or only the sound it names", async () => {
  const p = await playlist();
  const scene = await Scene.create({name: "S", playlist: p.id});
  await scene.update({active: true});
  await tick(20);
  assert.deepEqual(playingNames(p), ["Anvil"]);
  await p.stopAll();
  const one = p.sounds.find(x => x.name === "Choir");
  const scene2 = await Scene.create({name: "S2", playlist: p.id, playlistSound: one.id});
  await scene2.update({active: true});
  await tick(20);
  assert.deepEqual(playingNames(p), ["Choir"]);
});

/* Chat */

test("a chat message that names a sound plays it on the interface channel", async () => {
  await ChatMessage.create({content: "rolled", sound: CONFIG.sounds.dice});
  await tick(10);
  const s = [...game.audio.playing.values()].find(x => x.src === "sounds/dice.wav");
  assert.ok(s, "the dice sound plays");
  assert.equal(s.channel, "interface");
});

/* Hearing a sound at a place */

test("hearing: full in the middle, nothing at the edge or beyond, smooth between; without easing, full anywhere inside", () => {
  const o = {x: 0, y: 0};
  assert.equal(hearing(o, {x: 0, y: 0}, 100).volume, 1);
  assert.equal(hearing(o, {x: 100, y: 0}, 100).volume, 0);
  assert.equal(hearing(o, {x: 150, y: 0}, 100).volume, 0);
  const mid = hearing(o, {x: 50, y: 0}, 100).volume;
  assert.ok(mid > 0.4 && mid < 0.6);
  assert.ok(hearing(o, {x: 25, y: 0}, 100).volume > mid);
  assert.equal(hearing(o, {x: 50, y: 0}, 100, {easing: false}).volume, 1);
});

test("hearing: a wall that stops sound stops it, unless the sound is muffled through walls; an open door does not", async () => {
  const scene = await Scene.create({name: "Walls"});
  const [wall] = await scene.createEmbeddedDocuments("Wall", [{c: [50, -100, 50, 100], move: 20, sight: 20, light: 20, sound: 20, door: 0, ds: 0}]);
  const walls = [wall];
  const prev = globalThis.canvas.scene;
  Object.defineProperty(globalThis.canvas, "scene", {configurable: true, writable: true, value: scene});
  try {
    const o = {x: 0, y: 0}, l = {x: 80, y: 0};
    assert.equal(hearing(o, l, 200).volume, 0, "stopped");
    const m = hearing(o, l, 200, {muffle: true});
    assert.ok(m.volume > 0 && m.muffled, "heard, muffled");
    assert.ok(hearing(o, l, 200, {walls: false}).volume > 0, "walls not counted for this sound");
    await wall.update({door: 1, ds: 1});
    assert.ok(hearing(o, l, 200).volume > 0, "through an open door");
    assert.equal(walls.length, 1);
  } finally {
    globalThis.canvas.scene = prev;
  }
});

test("playAtPosition: the Storyteller hears it at full volume when gmAlways; no one near and not gmAlways, nothing plays", async () => {
  const s = await canvas.sounds.playAtPosition("voice.ogg", {x: 0, y: 0}, 30, {volume: 0.7});
  assert.ok(s instanceof Sound);
  assert.equal(s.volume, 0.7);
  assert.equal(s.channel, "environment");
  assert.equal(await canvas.sounds.playAtPosition("voice.ogg", {x: 0, y: 0}, 30, {gmAlways: false}), null);
});

/* Review fixes: a sound stopped while it loads, a level set while it loads, sounds let go */

/** A stand-in audio element: it is ready after `ms`, and plays and pauses as asked. */
function slowElements(ms = 30) {
  const made = [];
  const was = Sound.createElement;
  Sound.createElement = url => {
    const el = new EventTarget();
    Object.assign(el, {url, readyState: 0, paused: true, currentTime: 0, volume: 1, loop: false, duration: 5,
      load() { setTimeout(() => { el.readyState = 4; el.dispatchEvent(new Event("canplay")); }, ms); },
      play() { el.paused = false; return Promise.resolve(); }, pause() { el.paused = true; }, removeAttribute() {}});
    made.push(el);
    return el;
  };
  return {made, restore: () => { Sound.createElement = was; }};
}

test("a sound stopped while it is still loading does not start once it has loaded", async () => {
  const fake = slowElements();
  try {
    const s = new Sound("slow.ogg");
    const started = s.play({loop: true});
    await s.stop();
    await started;
    await tick(60);
    assert.equal(s.playing, false);
    assert.equal(fake.made[0]?.paused ?? true, true, "its audio element never plays");
    // It can still be played afterwards
    await s.play();
    assert.equal(s.playing, true);
    assert.equal(fake.made[0].paused, false);
  } finally { fake.restore(); }
});

test("playAll then stopAll at once leaves nothing playing, even while the files load", async () => {
  const fake = slowElements();
  try {
    const p = await playlist(CONST.PLAYLIST_MODES.SIMULTANEOUS);
    await p.playAll();
    await p.stopAll();
    await tick(80);
    assert.ok(fake.made.every(el => el.paused), "no audio element is left playing");
    assert.ok(![...game.audio.playing.values()].some(s => s.playing));
  } finally { fake.restore(); }
});

test("a level asked for while a sound loads is the level it starts at", async () => {
  const fake = slowElements();
  try {
    const s = new Sound("slow.ogg", {context: "environment"});
    const started = s.play({volume: 0.6});
    s.fade(0.2, {duration: 100});
    await started;
    assert.ok(Math.abs(s.volume - 0.2) < 1e-9);
  } finally { fake.restore(); }
});

test("playlist sounds are listed in game.audio.playing while they play, and a one-off sound is let go when it ends", async () => {
  const p = await playlist(CONST.PLAYLIST_MODES.SIMULTANEOUS, ["One"]);
  await p.playAll();
  await tick(10);
  const live = p.sounds.contents[0].sound;
  assert.ok(game.audio.playing.has(live.id));
  await p.stopAll();
  await tick(10);
  assert.ok(!game.audio.playing.has(live.id));
  const once = await AudioHelper.play({src: "sounds/lock.wav"});
  once._onEnd();
  await tick(5);
  assert.equal(once._released, true);
  assert.ok(!game.audio.playing.has(once.id));
});
