/**
 * Makes the app's own short sounds (renderer/sounds/*.wav) from nothing but arithmetic: the dice rattle, the locked
 * door, the notification chime and the combat drum that CONFIG.sounds names. The same numbers give the same files,
 * so they can be made again at any time: node tools/make-sounds.mjs
 * Written for WoDX; no sound from Foundry or anyone else is used.
 */
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

const RATE = 22050;
const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, "..", "renderer", "sounds");

/** A seeded random number source, so each run makes the same files. */
function seeded(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

/** 16-bit mono WAV bytes for samples in -1..1. */
export function wav(samples) {
  const n = samples.length, buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVE", 8);
  buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(RATE, 24); buf.writeUInt32LE(RATE * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
  for ( let i = 0; i < n; i++ ) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
  return buf;
}

const blank = seconds => new Float32Array(Math.ceil(seconds * RATE));
/** Add a short sound at a time: f(t) for t seconds after it starts, for len seconds. */
function add(out, at, len, f) {
  const i0 = Math.floor(at * RATE);
  for ( let i = 0; i < len * RATE && i0 + i < out.length; i++ ) out[i0 + i] += f(i / RATE);
}
function normalise(out, peak = 0.8) {
  let m = 0;
  for ( const v of out ) m = Math.max(m, Math.abs(v));
  if ( m > 0 ) for ( let i = 0; i < out.length; i++ ) out[i] *= peak / m;
  // A few milliseconds of fade at each end, so nothing clicks
  const edge = Math.floor(0.004 * RATE);
  for ( let i = 0; i < edge; i++ ) { out[i] *= i / edge; out[out.length - 1 - i] *= i / edge; }
  return out;
}

/** Dice rattling in a cup and landing: clacks of filtered noise and a hard ring, closer together, then two last ones. */
export function dice() {
  const r = seeded(7), out = blank(0.7);
  const times = [0, 0.05, 0.085, 0.13, 0.16, 0.22, 0.3, 0.42, 0.55];
  for ( const at of times ) {
    const f1 = 2200 + r() * 2200, f2 = 900 + r() * 700, amp = 0.5 + r() * 0.5;
    let lp = 0;
    add(out, at, 0.06, t => {
      lp += 0.45 * ((r() * 2 - 1) - lp);
      const e = Math.exp(-t / 0.012);
      return amp * e * (0.7 * lp + 0.5 * Math.sin(2 * Math.PI * f1 * t) + 0.3 * Math.sin(2 * Math.PI * f2 * t));
    });
  }
  return normalise(out, 0.7);
}

/** A latch that will not give: two dry metal clicks and a dull knock. */
export function lock() {
  const out = blank(0.35);
  for ( const [at, a] of [[0, 1], [0.11, 0.8]] ) {
    add(out, at, 0.08, t => a * Math.exp(-t / 0.018) * (Math.sin(2 * Math.PI * 1850 * t) + 0.6 * Math.sin(2 * Math.PI * 3120 * t)));
  }
  add(out, 0.02, 0.2, t => 0.9 * Math.exp(-t / 0.05) * Math.sin(2 * Math.PI * (140 - 60 * t) * t));
  return normalise(out, 0.7);
}

/** A soft two-note chime. */
export function notify() {
  const out = blank(0.9);
  for ( const [at, f] of [[0, 784], [0.16, 1175]] ) {
    add(out, at, 0.7, t => Math.exp(-t / 0.22) * (Math.sin(2 * Math.PI * f * t) + 0.25 * Math.sin(2 * Math.PI * 2 * f * t) + 0.08 * Math.sin(2 * Math.PI * 3 * f * t)));
  }
  return normalise(out, 0.55);
}

/** Three low drum strokes. */
export function combat() {
  const r = seeded(11), out = blank(1.0);
  for ( const [at, a] of [[0, 0.8], [0.22, 0.7], [0.5, 1]] ) {
    add(out, at, 0.45, t => a * Math.exp(-t / 0.13) * Math.sin(2 * Math.PI * (55 + 70 * Math.exp(-t / 0.04)) * t)
      + a * 0.25 * Math.exp(-t / 0.01) * (r() * 2 - 1));
  }
  return normalise(out, 0.8);
}

export const SOUNDS = {"dice.wav": dice, "lock.wav": lock, "notify.wav": notify, "combat.wav": combat};

if ( process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) ) {
  fs.mkdirSync(OUT, {recursive: true});
  for ( const [name, make] of Object.entries(SOUNDS) ) {
    const bytes = wav(make());
    fs.writeFileSync(path.join(OUT, name), bytes);
    console.log(`${name}: ${bytes.length} bytes`);
  }
}
