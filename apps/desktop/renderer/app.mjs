/**
 * Start-up for the WoDX desktop trial: the stand-in first, then WoDX Rules (import check) and WoDX Chronicle,
 * then init, setup and ready as Foundry fires them. The page shows the chronicle date for the current world time
 * through Chronicle's own calendar, with one button that advances an hour.
 */
import {installStandIn} from "/stand-in/index.mjs";
import {installSystemShim} from "/app/system-shim.mjs";

const $ = id => document.getElementById(id);
const status = text => { $("status").textContent = text; };

/* Which Foundry names the modules touch while they load (read through these watchers) */
const touched = new Set();
let watching = true;
const isPlain = v => v !== null && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype;
function watch(name, obj, depth = 0) {
  return new Proxy(obj, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, target);
      if ( typeof key === "symbol" ) return value;
      if ( watching ) touched.add(`${name}.${String(key)}`);
      if ( depth < 3 && isPlain(value) ) return watch(`${name}.${String(key)}`, value, depth + 1);
      return value;
    }
  });
}

function toast(kind, text) {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.textContent = text;
  $("toasts").append(el);
  setTimeout(() => el.remove(), 6000);
}

/** The chronicle date, read through Chronicle's calendar class and its timestamp format. */
function readDate() {
  const cal = game.time.calendar;
  const c = cal.timeToComponents(game.time.worldTime);
  const month = cal.months.values[c.month]?.name ?? `Month ${c.month + 1}`;
  const weekday = cal.days.values[c.dayOfWeek]?.name ?? "";
  const year = c.year + cal.years.yearZero;
  const p = n => String(n).padStart(2, "0");
  return {
    text: `${weekday}, ${c.dayOfMonth + 1} ${month} ${year}, ${p(c.hour)}:${p(c.minute)}`,
    stamp: cal.format(game.time.worldTime)
  };
}
function showDate() {
  const d = readDate();
  $("date").textContent = d.text;
  $("stamp").textContent = d.stamp;
  return d;
}

async function start() {
  const raw = {load: () => window.wodxWorld.load(), save: files => window.wodxWorld.save(files)};
  const {files} = await raw.load();
  let world = files["world.json"];
  if ( !world ) {
    world = {id: "wodx-desktop-trial", title: "WoDX desktop trial", flags: {wodx: {phase: 1}}};
    await raw.save({"world.json": world});
  }
  const ids = await (await fetch("/modules/")).json();
  const ACTIVE = new Set(["wodx-rules", "wodx-chronicle"]);
  const modules = [];
  for ( const id of ids ) {
    const res = await fetch(`/modules/${id}/module.json`);
    if ( !res.ok ) continue;
    const m = await res.json();
    modules.push({id: m.id, title: m.title, version: m.version, flags: m.flags, active: ACTIVE.has(m.id)});
  }
  const sys = await (await fetch("/systems/worldofdarkness/system.json")).json();
  const standIn = await installStandIn({store: raw, world, modules, system: {id: sys.id, title: sys.title, version: sys.version}});
  standIn.onToast = toast;
  installSystemShim();

  // Watch the globals the modules read from here on
  for ( const name of ["game", "foundry", "CONFIG", "ui", "canvas"] ) globalThis[name] = watch(name, globalThis[name]);
  // Bare global names (Actor, JournalEntry, fromUuid...) are watched with a getter on the global object
  const bare = ["Hooks", "CONST", "Collection", "fromUuid", "fromUuidSync", "TokenDocument", "TileDocument",
    ...Object.keys(foundry.documents).filter(k => k !== "BaseDocument"), "Application", "FormApplication", "Dialog",
    "DocumentSheetConfig", "FilePicker", "Tour", "TextEditor", "Roll"];
  for ( const name of bare ) {
    const value = globalThis[name];
    Object.defineProperty(globalThis, name, {configurable: true, enumerable: true,
      get() { if ( watching ) touched.add(name); return value; }, set(v) { Object.defineProperty(globalThis, name, {value: v, writable: true, configurable: true}); }});
  }

  status("Loading WoDX Rules...");
  const rulesFiles = ["core/calendar-math.mjs", "core/calendar.mjs", "core/terms.mjs"];
  for ( const f of rulesFiles ) await import(`/modules/wodx-rules/${f}`);

  status("Loading WoDX Chronicle...");
  await import("/modules/wodx-chronicle/scripts/main.mjs");

  await Hooks.callAllAsync("init");
  game.time.initializeCalendar();
  await Hooks.callAllAsync("i18nInit");
  await Hooks.callAllAsync("setup");
  game.ready = true;
  await Hooks.callAllAsync("ready");
  watching = false;

  Hooks.on("updateWorldTime", () => showDate());
  showDate();
  $("advance").disabled = false;
  $("advance").addEventListener("click", async () => {
    $("advance").disabled = true;
    try { await game.time.advance(3600); await game.wodxStandIn.flush(); }
    finally { $("advance").disabled = false; }
  });
  status(`Chronicle ready. World: ${game.world.title}.`);

  /** For the trial script: what loaded, what the page shows, and every setting's value. */
  window.wodxTrial = {
    ready: true,
    date: () => readDate(),
    flush: () => game.wodxStandIn.flush(),
    worldTime: () => game.time.worldTime,
    settings: () => Object.fromEntries([...game.settings.settings.keys()].map(k => {
      const [ns, ...rest] = k.split(".");
      return [k, game.settings.get(ns, rest.join("."))];
    })),
    stubs: () => [...game.wodxStandIn.stubs],
    touched: () => [...touched].sort(),
    chronicleApi: () => !!game.modules.get("wodx-chronicle")?.api
  };
}

start().catch(err => {
  status(`Start failed: ${err?.message ?? err}`);
  console.error("WoDX | start failed", err);
  window.wodxTrial = {ready: false, error: String(err?.stack ?? err)};
});
