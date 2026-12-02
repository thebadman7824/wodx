/**
 * Parity phase 5 (sound), run by Playwright's Electron driver, with real audio in the app:
 *  1. the app's own sounds are served (dice, lock, notification, combat) as WAV files;
 *  2. the playlists tab: its three volume sliders, a playlist played from its row (the first sound by name plays and
 *     its audio really runs), the next sound following when one ends (in order), a sound's own stop button, the
 *     playlist's stop button, and a volume slider saved to its setting and heard at once;
 *  3. a chat roll plays the dice sound;
 *  4. an ambient sound is heard from the controlled token (louder nearer), muffled through a wall when it says so,
 *     and stops when the token walks out of reach;
 *  5. canvas.sounds.playAtPosition is heard by a token near enough and not by one too far;
 *  6. with WODX_PARITY5_SOURCE (a copy of a real world, WODX_DATA_DIR its Foundry data folder): one of its own
 *     playlists plays from the tab and its file loads, and the active scene's ambient sounds play for a token in reach;
 *  7. no console errors and no page errors, apart from the 404s the phases allow and the offline app refusing web
 *     pictures.
 * Usage: node test/parity5.spec.mjs [runLabel]. Its folders go in ../../../parity5-test (WODX_PARITY5_DIR to change).
 * The source folder is only read.
 */
import assert from "node:assert/strict";
import {_electron as electron} from "playwright";
import {fileURLToPath} from "node:url";
import {dirname, join, resolve} from "node:path";
import {rmSync, mkdirSync, writeFileSync, cpSync} from "node:fs";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = process.env.WODX_PARITY5_DIR || resolve(APP, "..", "..", "..", "parity5-test");
const WORLD = join(ROOT, "world");
const SOURCE = process.env.WODX_PARITY5_SOURCE || null;
const label = process.argv[2] ?? "run";
// (wodx-kits: optional sound kits a module checks for with a HEAD request; this PC may not have them)
const EXPECTED_404 = /\/worlds\/[^/]+\/wodx-sprites\/(manifest|request|status)\.json|^wodx:\/\/app\/wodx-assets\/|^wodx:\/\/app\/wodx-kits\//;
const OFFLINE_PICTURE = /Loading the image 'https?:\/\/[^']+' violates the following Content Security Policy directive: "img-src/;

const started = Date.now();
const errors = [];
process.on("exit", code => { if ( code && errors.length ) console.error(errors.join("\n")); });
const result = {label, root: ROOT, source: SOURCE ?? "made-up world"};

rmSync(ROOT, {recursive: true, force: true});
mkdirSync(ROOT, {recursive: true});
const id = n => `P5${String(n).padStart(14, "0")}`;
if ( SOURCE ) cpSync(SOURCE, WORLD, {recursive: true});
else {
  mkdirSync(WORLD, {recursive: true});
  writeFileSync(join(WORLD, "world.json"), JSON.stringify({id: "parity5-test", title: "Parity 5 test", flags: {wodx: {phase: 7}}, activeModules: []}));
  writeFileSync(join(WORLD, "actors.json"), JSON.stringify([
    {_id: id(1), name: "Ivo", type: "Mortal", system: {}, items: [], effects: [], prototypeToken: {name: "Ivo", actorLink: true}}]));
  // Two short sounds in one playlist (in order), so one ending and the next starting can be seen
  writeFileSync(join(WORLD, "playlists.json"), JSON.stringify([{_id: id(2), name: "Tavern", mode: 0, playing: false, sorting: "a", folder: null,
    sounds: [{_id: id(3), name: "A rattle", path: "sounds/dice.wav", volume: 0.5, repeat: false, playing: false},
      {_id: id(4), name: "B chime", path: "sounds/notify.wav", volume: 0.5, repeat: false, playing: false}]}]));
  writeFileSync(join(WORLD, "scenes.json"), JSON.stringify([{_id: id(5), name: "Cellar", active: true, navigation: true, width: 2000, height: 1000, padding: 0,
    background: {src: null}, grid: {size: 100, type: 1, distance: 1}, tokenVision: false, environment: {darknessLevel: 0},
    tokens: [{_id: id(6), name: "Ivo", actorId: id(1), actorLink: true, x: 100, y: 400, width: 1, height: 1, texture: {src: null}}],
    sounds: [{_id: id(7), x: 450, y: 450, radius: 6, path: "sounds/combat.wav", repeat: true, volume: 0.6, walls: true, easing: true, hidden: false,
      darkness: {min: 0, max: 1}, effects: {muffled: {type: "lowpass", intensity: 5}}}],
    walls: [], lights: [], notes: [], regions: [], drawings: [], templates: [], tiles: []}]));
  writeFileSync(join(WORLD, "settings.json"), JSON.stringify({"worldofdarkness.worldVersion": "7.3.2", "worldofdarkness.readmessage01": true}));
}

const env = {...process.env, WODX_WORLD_DIR: WORLD};
if ( !SOURCE ) delete env.WODX_DATA_DIR;
const app = await electron.launch({args: [APP], env, timeout: 60000});
const page = await app.firstWindow();
await page.setViewportSize({width: 1500, height: 950}).catch(() => {});
let lastFailed = null;
page.on("response", r => { if ( r.status() >= 400 ) lastFailed = r.url(); });
page.on("console", msg => {
  if ( msg.type() !== "error" ) return;
  const text = msg.text();
  const url = msg.location()?.url ?? lastFailed ?? "";
  if ( /Failed to load resource/.test(text) && EXPECTED_404.test(url) ) return;
  if ( OFFLINE_PICTURE.test(text) ) return;
  // The spec's own request past the end of a sound (its 416 answer is checked)
  if ( /status of 416/.test(text) && /\/sounds\/dice\.wav$/.test(url) ) return;
  errors.push(`[console] ${text.slice(0, 400)} ${url}`);
});
page.on("pageerror", err => errors.push(`[pageerror] ${err.message}`));
await page.waitForFunction(() => window.wodxTrial && ("ready" in window.wodxTrial), null, {timeout: 180000});
const state = await page.evaluate(() => ({ready: window.wodxTrial.ready, error: window.wodxTrial.error ?? null}));
if ( !state.ready ) throw new Error(`The app did not start: ${state.error}`);
await page.evaluate(() => document.querySelectorAll("#notifications li").forEach(n => n.remove()));
const shot = name => page.screenshot({path: join(ROOT, `${name}.png`)});
/** Wait until a playlist's sound (by id, else the one playing) really plays: its audio element runs and its time moves on. */
const reallyPlays = (playlistId, soundId = null) => page.waitForFunction(([pid, sid]) => {
  const p = game.playlists.get(pid);
  const s = (sid ? p.sounds.get(sid) : p.sounds.find(x => x._source.playing))?.sound;
  return !!s && s.playing && !!s._element && !s._element.paused && s._element.currentTime > 0;
}, [playlistId, soundId], {timeout: 10000});

/* 1. The app's own sounds */
result.coreSounds = await page.evaluate(async () => {
  const out = {};
  for ( const [k, src] of Object.entries(CONFIG.sounds) ) {
    const r = await fetch(`/${src}`);
    out[k] = {status: r.status, type: r.headers.get("content-type"), bytes: (await r.arrayBuffer()).byteLength};
  }
  return out;
});
// A sound is served in parts when asked (the media player needs that for Ogg files)
result.ranges = await page.evaluate(async () => {
  const get = async h => { const r = await fetch(`/${CONFIG.sounds.dice}`, {headers: {range: h}}); return {status: r.status, range: r.headers.get("content-range"), length: (await r.arrayBuffer()).byteLength}; };
  return {first: await get("bytes=0-99"), last: await get("bytes=-50"), open: await get("bytes=30000-"), beyond: await get("bytes=999999-")};
});
assert.deepEqual(result.ranges.first, {status: 206, range: "bytes 0-99/30914", length: 100});
assert.deepEqual(result.ranges.last, {status: 206, range: "bytes 30864-30913/30914", length: 50});
assert.deepEqual(result.ranges.open, {status: 206, range: "bytes 30000-30913/30914", length: 914});
assert.equal(result.ranges.beyond.status, 416);
for ( const [k, v] of Object.entries(result.coreSounds) ) {
  assert.equal(v.status, 200, `${k} is served`);
  assert.equal(v.type, "audio/wav");
  assert.ok(v.bytes > 1000);
}

if ( !SOURCE ) {
  /* 2. The playlists tab */
  await page.click("#sidebar-tabs [data-tab=playlists]");
  await page.waitForSelector("#playlists .global-volume input[name=globalPlaylistVolume]");
  const sliders = await page.locator("#playlists .global-volume input[type=range]").count();
  assert.equal(sliders, 3, "three volume sliders");
  const row = page.locator(`#playlists .playlist[data-entry-id="${id(2)}"]`);
  await row.locator("[data-action=playlistPlay]").click();
  await page.waitForFunction(pid => game.playlists.get(pid)._source.playing, id(2));
  const first = await page.evaluate(pid => game.playlists.get(pid).orderedSounds.filter(s => s._source.playing).map(s => s.name), id(2));
  assert.deepEqual(first, ["A rattle"], "in order: the first by name plays");
  await reallyPlays(id(2), id(3));
  await page.waitForSelector(`#playlists .playlist-sounds .sound.playing[data-sound-id="${id(3)}"]`);
  await shot("playlists-tab");
  // The first one runs to its end and the next starts
  await page.waitForFunction(([pid, sid]) => game.playlists.get(pid).sounds.get(sid)._source.playing, [id(2), id(4)], {timeout: 10000});
  await reallyPlays(id(2), id(4));
  const followed = await page.evaluate(pid => game.playlists.get(pid).orderedSounds.filter(s => s._source.playing).map(s => s.name), id(2));
  assert.deepEqual(followed, ["B chime"], "the next sound follows when one ends");
  // A sound's own stop button: the playlist stops with its last sound
  await page.click(`#playlists .playlist-sounds .sound[data-sound-id="${id(4)}"] [data-action=soundStop]`);
  await page.waitForFunction(pid => !game.playlists.get(pid)._source.playing, id(2));
  // Played again and stopped from the row
  await page.locator(`#playlists .playlist[data-entry-id="${id(2)}"] [data-action=playlistPlay]`).click();
  await page.waitForFunction(pid => game.playlists.get(pid)._source.playing, id(2));
  await page.locator(`#playlists .playlist[data-entry-id="${id(2)}"] [data-action=playlistStop]`).click();
  await page.waitForFunction(pid => !game.playlists.get(pid)._source.playing && game.playlists.get(pid).sounds.every(s => !s.sound), id(2));
  // The music slider: saved to its setting, and a playing sound is heard at the new level
  await page.locator(`#playlists .playlist[data-entry-id="${id(2)}"] [data-action=playlistPlay]`).click();
  await reallyPlays(id(2), id(3));
  await page.locator("#playlists input[name=globalPlaylistVolume]").evaluate(el => { el.value = "0.2"; el.dispatchEvent(new Event("input", {bubbles: true})); el.dispatchEvent(new Event("change", {bubbles: true})); });
  await page.waitForFunction(() => Math.abs(game.settings.get("core", "globalPlaylistVolume") - foundry.audio.AudioHelper.inputToVolume(0.2)) < 1e-6);
  const level = await page.evaluate(([pid, sid]) => { const s = game.playlists.get(pid).sounds.get(sid).sound; return {heard: s.heardVolume, gain: s._gain?.gain.value ?? s._element.volume}; }, [id(2), id(3)]);
  assert.ok(Math.abs(level.heard - level.gain) < 1e-6 && level.heard < 0.1, `heard at the new level: ${JSON.stringify(level)}`);
  await page.evaluate(pid => game.playlists.get(pid).stopAll(), id(2));
  result.playlists = {sliders, first, followed, level};

  /* 3. A chat roll plays the dice sound */
  await page.click("#sidebar-tabs [data-tab=chat]");
  await page.fill("#chat-message", "/r 2d10");
  await page.press("#chat-message", "Enter");
  await page.waitForFunction(() => [...game.audio.playing.values()].some(s => s.src === CONFIG.sounds.dice && s.playing && s._element && !s._element.paused), null, {timeout: 5000});
  result.diceSound = true;

  /* 4. An ambient sound heard from the controlled token */
  const ambient = () => page.evaluate(sid => { const o = canvas.sounds.get(sid); const s = o?.sound; return s ? {playing: s.playing, volume: s.volume, muffled: s.muffled, element: !!s._element && !s._element.paused} : null; }, id(7));
  await page.evaluate(tid => canvas.tokens.get(tid).control({releaseOthers: true}), id(6));
  await page.waitForFunction(sid => canvas.sounds.get(sid)?.sound?.playing && !canvas.sounds.get(sid).sound._element.paused, id(7), {timeout: 5000});
  // It fades in (a quarter second): read it once the fade is over
  await page.waitForTimeout(600);
  const near = await ambient();
  assert.ok(near.volume > 0 && near.volume < 0.6, `heard, quieter than its full 0.6 away from its middle: ${JSON.stringify(near)}`);
  // Nearer is louder
  await page.evaluate(tid => canvas.tokens.get(tid).document.update({x: 300}), id(6));
  await page.waitForFunction(([sid, v]) => (canvas.sounds.get(sid)?.sound?.volume ?? 0) > v + 0.05, [id(7), near.volume], {timeout: 5000});
  await page.waitForTimeout(600);
  const nearer = await ambient();
  // A wall between: muffled, as the sound says, not silent
  await page.evaluate(sc => canvas.scene.createEmbeddedDocuments("Wall", [{c: [400, 300, 400, 600], move: 20, sight: 20, light: 20, sound: 20}]), id(5));
  await page.waitForFunction(sid => canvas.sounds.get(sid)?.sound?.muffled === true, id(7), {timeout: 5000});
  const muffled = await ambient();
  assert.equal(muffled.playing, true, "still heard through the wall");
  const filter = await page.evaluate(sid => canvas.sounds.get(sid).sound._filter?.frequency.value ?? null, id(7));
  assert.ok(filter !== null && filter < 1000, `filtered: ${filter} Hz`);
  // Out of reach: it stops
  await page.evaluate(tid => canvas.tokens.get(tid).document.update({x: 1600}), id(6));
  await page.waitForFunction(sid => !canvas.sounds.get(sid)?.sound, id(7), {timeout: 5000});
  result.ambient = {near, nearer, muffled, filter};

  /* 5. playAtPosition: heard near, not far (the Storyteller's "hear it anyway" off) */
  const placed = await page.evaluate(async () => {
    const t = canvas.tokens.controlled[0];
    const near = await canvas.sounds.playAtPosition(CONFIG.sounds.lock, t.center, 3, {gmAlways: false, volume: 0.8});
    const far = await canvas.sounds.playAtPosition(CONFIG.sounds.lock, {x: 100, y: 100}, 3, {gmAlways: false});
    return {near: near ? {volume: near.volume, heard: near.heardVolume, playing: near.playing} : null, far};
  });
  assert.ok(placed.near?.playing && placed.near.volume > 0.7 && placed.near.heard > 0.3, `heard where the token is: ${JSON.stringify(placed)}`);
  assert.equal(placed.far, null, "not heard out of reach");
  result.playAtPosition = placed;
}

/* 6. A copy of a real world */
if ( SOURCE ) {
  const played = await page.evaluate(async () => {
    const out = {playlists: game.playlists.size, sounds: game.playlists.contents.reduce((n, p) => n + p.sounds.size, 0)};
    for ( const p of game.playlists ) if ( p._source.playing ) await p.stopAll();
    out.ambientOnScenes = game.scenes.contents.reduce((n, s) => n + s.sounds.size, 0);
    return out;
  });
  // One of its own playlists from the tab: the first with a sound file in the data folder
  const pick = await page.evaluate(async () => {
    for ( const p of game.playlists ) {
      if ( p._source.mode === CONST.PLAYLIST_MODES.DISABLED || !p.sounds.size ) continue;
      const s = p.orderedSounds[0];
      const r = await fetch(`/${s._source.path}`, {method: "HEAD"}).catch(() => null);
      if ( r?.ok ) return {id: p.id, name: p.name, mode: p._source.mode, path: s._source.path};
    }
    return null;
  });
  assert.ok(pick, "a playlist with its sound file in the data folder");
  await page.click("#sidebar-tabs [data-tab=playlists]");
  await page.evaluate(pid => { const p = game.playlists.get(pid); const f = p._source.folder; if ( f ) document.querySelector(`#playlists [data-folder-id="${f}"]`)?.classList.remove("collapsed"); }, pick.id);
  await page.evaluate(pid => game.playlists.get(pid).playAll(), pick.id);
  await reallyPlays(pick.id);
  played.played = pick;
  await shot("playlists-source");
  await page.evaluate(pid => game.playlists.get(pid).stopAll(), pick.id);
  // The scene on screen: a token stood on one of its ambient sounds hears it
  const amb = await page.evaluate(async () => {
    // A scene with an ambient sound heard at its darkness now and a token: the one on screen, else the first such
    const usable = sc => sc.sounds.contents.find(s => s._source.path && !s._source.hidden && (s._source.radius ?? 0) > 0
      && (sc._source.environment?.darknessLevel ?? 0) >= (s._source.darkness?.min ?? 0) && (sc._source.environment?.darknessLevel ?? 0) <= (s._source.darkness?.max ?? 1));
    const scene = [canvas.scene, ...game.scenes.contents].find(sc => sc && usable(sc) && sc.tokens.size);
    if ( scene && canvas.scene !== scene ) { await canvas.draw(scene); await new Promise(r => setTimeout(r, 1500)); }
    const snd = scene ? usable(scene) : null;
    const tok = scene?.tokens.contents[0];
    if ( !snd || !tok ) return {skipped: "no scene with an ambient sound and a token"};
    await tok.update({x: snd._source.x - (tok.object?.w ?? 100) / 2, y: snd._source.y - (tok.object?.h ?? 100) / 2}, {animate: false});
    tok.object.control({releaseOthers: true});
    const t0 = Date.now();
    while ( Date.now() - t0 < 6000 && !canvas.sounds.get(snd.id)?.sound?.playing ) await new Promise(r => setTimeout(r, 100));
    const s = canvas.sounds.get(snd.id)?.sound;
    const darkness = snd._source.darkness ?? {};
    return {scene: scene.name, sound: snd._source.path, darkness, level: canvas.environment.darknessLevel, playing: !!s?.playing, failed: !!s?.failed, volume: s?.volume ?? 0};
  });
  played.ambient = amb;
  if ( amb.skipped ) console.log(`parity5: NOTE the real world's ambient sound was not checked: ${amb.skipped}`);
  if ( !amb.skipped ) {
    const inRange = amb.level >= (amb.darkness.min ?? 0) && amb.level <= (amb.darkness.max ?? 1);
    if ( inRange ) assert.ok(amb.playing && !amb.failed, `the scene's ambient sound plays for a token on it: ${JSON.stringify(amb)}`);
  }
  result.played = played;
}

await page.evaluate(() => game.wodxStandIn.flush());
await app.close();
assert.deepEqual(errors, [], `no console or page errors:\n${errors.join("\n")}`);
result.seconds = Math.round((Date.now() - started) / 1000);
console.log(JSON.stringify(result, null, 1));
console.log("parity5: PASS");
