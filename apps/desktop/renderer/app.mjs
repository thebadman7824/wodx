/**
 * Start-up for the WoDX desktop app: the stand-in first, then the World of Darkness system (the WoDX fork) and the
 * active WoDX modules, then init, setup and ready as Foundry fires them (documents are prepared between setup and
 * ready). The page shows the chronicle date with a button that advances an hour, and the characters of the world,
 * each opening on its own sheet.
 */
import {installStandIn} from "/stand-in/index.mjs";
import {loadOrder} from "/stand-in/modules.mjs";

const $ = id => document.getElementById(id);
const status = text => { $("status").textContent = text; };

/* Which modules run: a world may list them in world.json ("activeModules"), as a Foundry world does; with no list, every
   WoDX module runs. */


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

const fetchJson = async url => {
  const res = await fetch(url);
  if ( !res.ok ) throw new Error(`${url}: ${res.status}`);
  return res.json();
};

function addStyles(paths) {
  for ( const p of paths ) {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = `/${p}`;
    document.head.append(link);
  }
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

/** The world's characters, each a button that opens its sheet. */
function showActors() {
  const list = $("cast");
  list.replaceChildren();
  for ( const a of game.actors.contents.sort((x, y) => x.name.localeCompare(y.name)) ) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "actor-open";
    btn.dataset.actorId = a.id;
    btn.textContent = `${a.name} (${game.i18n.localize(a.type)})`;
    btn.addEventListener("click", () => a.sheet.render(true));
    // Dragged onto the map, the character becomes a token there
    btn.draggable = true;
    btn.addEventListener("dragstart", ev => ev.dataTransfer.setData("text/plain", JSON.stringify({type: "Actor", uuid: a.uuid})));
    li.append(btn);
    list.append(li);
  }
}

/** A new Dark Ages vampire, made the way the system makes one (its own create hooks fill in the sheet). */
async function newVampire(name = "New vampire") {
  return Actor.create({name, type: "Vampire"});
}

async function start() {
  const raw = {load: () => window.wodxWorld.load(), save: files => window.wodxWorld.save(files)};
  const {files} = await raw.load();
  // A world is new until its settings are first saved; a world.json written beforehand (a test, say) keeps its choices
  const isNew = !files["settings.json"];
  let world = files["world.json"];
  if ( !world ) {
    world = {id: "wodx-desktop", title: "WoDX desktop", flags: {wodx: {phase: 2}}};
    await raw.save({"world.json": world});
  }

  const sys = await fetchJson("/systems/worldofdarkness/system.json");
  const systemTemplate = await fetchJson("/systems/worldofdarkness/template.json");
  const ids = await fetchJson("/modules/");
  const all = [];
  for ( const id of ids ) {
    const res = await fetch(`/modules/${id}/module.json`);
    if ( res.ok ) all.push(await res.json());
  }
  const {order: manifests, missing} = loadOrder(all, world.activeModules ?? all.map(m => m.id));
  if ( missing.length ) console.warn(`WoDX | modules not found, left out: ${missing.join(", ")}`);
  const active = new Set(manifests.map(m => m.id));
  const modules = all.map(m => ({id: m.id, title: m.title, version: m.version, flags: m.flags, documentTypes: m.documentTypes, relationships: m.relationships ?? {}, active: active.has(m.id)}));

  // Language files: the system's, then each active module's, in the chosen language (core.language), with English read
  // first under them for whatever a translation lacks, as Foundry does
  const languageChoices = {};
  for ( const man of [sys, ...manifests] ) for ( const l of man.languages ?? [] ) languageChoices[l.lang] ??= l.name ?? l.lang;
  languageChoices.en ??= "English";
  let lang = files["settings.json"]?.["core.language"] ?? "en";
  if ( !(lang in languageChoices) ) lang = "en";
  const languages = [], fallbackLanguages = [];
  const langOf = async (manifest, base) => {
    for ( const l of manifest.languages ?? [] ) {
      try {
        if ( l.lang === "en" ) fallbackLanguages.push(await fetchJson(`${base}/${l.path}`));
        if ( l.lang === lang && lang !== "en" ) languages.push(await fetchJson(`${base}/${l.path}`));
      } catch (err) { console.warn(`WoDX | language file ${base}/${l.path} could not be read`, err); }
    }
  };
  await langOf(sys, "/systems/worldofdarkness");
  for ( const m of manifests ) await langOf(m, `/modules/${m.id}`);

  // The packs that ship in the system and the active modules (built as JSON by the main process)
  const packagePacks = [];
  try {
    const index = await fetchJson("/packs-built/index.json");
    for ( const p of index ) {
      const [pkg] = p.id.split(".");
      if ( pkg !== sys.id && !active.has(pkg) ) continue;
      packagePacks.push(await fetchJson(`/packs-built/${p.file}`));
    }
  } catch (err) { console.warn("WoDX | the system's and modules' packs could not be read", err); }

  const standIn = await installStandIn({store: raw, world, modules, systemTemplate, languages, fallbackLanguages, languageChoices, lang, packagePacks,
    system: {id: sys.id, title: sys.title, version: sys.version, initiative: sys.initiative ?? null}});

  // Styles: the system's and the active modules'
  addStyles((sys.styles ?? []).map(s => `systems/worldofdarkness/${s}`));
  for ( const m of manifests ) addStyles((m.styles ?? []).map(s => `modules/${m.id}/${s}`));

  // Watch the globals the code reads from here on
  for ( const name of ["game", "foundry", "CONFIG", "ui"] ) globalThis[name] = watch(name, globalThis[name]);
  const bare = ["Hooks", "CONST", "Collection", "fromUuid", "fromUuidSync", "TokenDocument", "TileDocument",
    ...Object.keys(foundry.documents).filter(k => !["BaseDocument", "collections"].includes(k)), "Application", "FormApplication", "Dialog",
    "DocumentSheetConfig", "FilePicker", "Tour", "TextEditor", "Roll"];
  for ( const name of bare ) {
    let value = globalThis[name];
    Object.defineProperty(globalThis, name, {configurable: true, enumerable: true,
      get() { if ( watching ) touched.add(name); return value; }, set(v) { value = v; }});
  }

  status("Loading the World of Darkness system...");
  await import("/systems/worldofdarkness/wod.js");

  status("Loading WoDX modules...");
  if ( active.has("wodx-rules") ) {
    for ( const f of ["core/calendar-math.mjs", "core/calendar.mjs", "core/terms.mjs"] ) await import(`/modules/wodx-rules/${f}`);
  }
  // Each module's scripts, in load order (a module after those it requires), as Foundry loads esmodules
  for ( const m of manifests ) {
    for ( const f of m.esmodules ?? [] ) {
      try { await import(`/modules/${m.id}/${f}`); }
      catch (err) { console.error(`WoDX | module ${m.id} failed to load ${f}`, err); }
    }
  }

  await Hooks.callAllAsync("init");
  game.time.initializeCalendar();
  await Hooks.callAllAsync("i18nInit");
  if ( isNew ) {
    // A new world starts in 1197: vampires are made for the Dark Ages, and the system's welcome pages are skipped.
    // It is made at the system's own version, so the system has nothing to bring up to date (its world update is
    // for worlds made by older versions); the system's settings check still runs at every start.
    await game.settings.set("worldofdarkness", "eraVampire", "darkages");
    await game.settings.set("worldofdarkness", "readmessage01", true);
    await game.settings.set("worldofdarkness", "worldVersion", sys.version.split("-wodx")[0]);
  }
  await Hooks.callAllAsync("setup");
  standIn.prepareDocuments();
  // As in Foundry, the active scene is drawn before ready
  ui.nav.render();
  if ( game.scenes.active ) await canvas.draw(game.scenes.active);
  game.ready = true;
  await Hooks.callAllAsync("ready");
  watching = false;

  Hooks.on("updateWorldTime", () => showDate());
  for ( const h of ["createActor", "updateActor", "deleteActor"] ) Hooks.on(h, () => showActors());
  showDate();
  showActors();
  // The sidebar and its tabs (the chat tab shows the messages)
  if ( game.wodxStandIn.sidebar ) await game.wodxStandIn.sidebar.render();
  else await ui.chat?.render();
  await ui.hotbar?.render?.({force: true});
  ui.controls.render({reset: true});
  $("advance").disabled = false;
  $("advance").addEventListener("click", async () => {
    $("advance").disabled = true;
    try { await game.time.advance(3600); await game.wodxStandIn.flush(); }
    finally { $("advance").disabled = false; }
  });
  $("new-vampire").disabled = false;
  $("new-vampire").addEventListener("click", async () => {
    const a = await newVampire();
    a?.sheet.render(true);
  });
  status(`Ready. World: ${game.world.title}.`);

  /** For the test scripts: what loaded, what the page shows, and every setting's value. */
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
    chronicleApi: () => !!game.modules.get("wodx-chronicle")?.api,
    activeModules: () => manifests.map(m => m.id),
    newVampire
  };
}

start().catch(err => {
  status(`Start failed: ${err?.message ?? err}`);
  console.error("WoDX | start failed", err);
  window.wodxTrial = {ready: false, error: String(err?.stack ?? err)};
});
