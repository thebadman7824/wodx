/**
 * WoDX desktop (phase 1 trial): one window, no network. The page and the WoDX code are served by a custom
 * wodx:// protocol so the modules' own paths resolve:
 *   /systems/worldofdarkness/...  -> <repo>/system/worldofdarkness/...
 *   /modules/<id>/...             -> <repo>/modules/<id>/...
 *   /modules/                     -> a JSON list of the module folders
 *   /stand-in/...                 -> apps/desktop/stand-in/...
 *   /app/... and /                -> apps/desktop/renderer/...
 *   /icons/...                    -> apps/desktop/renderer/icons/... (own drawings; a placeholder for the rest)
 *   /sounds/...                   -> apps/desktop/renderer/sounds/... (the app's own dice, lock, notification and combat
 *                                    sounds, made by tools/make-sounds.mjs); a sound not there is looked for in WODX_DATA_DIR
 *   /worlds/<id>/...              -> the world folder (files modules keep beside the world, as in Foundry's user data)
 *   /wodx-assets/...              -> the art folder (WODX_ASSETS_DIR, else "wodx-assets" in WODX_DATA_DIR, else
 *                                    "wodx-assets" in the app's user-data folder); the art is kept on the PCs, never in
 *                                    the repository
 *   anything else                 -> the same path in the app's own files folder (WODX_FILES_DIR, else "files" beside
 *                                    the program or in the app's user-data folder), where uploads and new folders go;
 *                                    else the same path in WODX_DATA_DIR, when set: a Foundry data folder the world came
 *                                    from (rothenstein-world/..., worlds/<other id>/...), read and never written
 *   /vendor/handlebars.js, /vendor/jquery.js, /vendor/pixi.js -> the npm packages' browser builds
 *   /vendor/fontawesome/...       -> the Font Awesome Free package (icons CC BY 4.0, fonts SIL OFL 1.1, code MIT)
 * The world is a folder of JSON files (WODX_WORLD_DIR, or "world" in the app's user-data folder).
 *
 * Packaged (tools/package.mjs: one folder with WoDX.exe in it), the app keeps everything beside the program, so the
 * folder can be copied to another PC as it is: the world is "world", the Foundry data folder "Data" (when there is
 * one) and the app's own settings "user-data", all next to WoDX.exe. The WODX_ variables still win when set.
 */
const {app, BrowserWindow, protocol, session, ipcMain, dialog} = require("electron");
const path = require("node:path");
const fs = require("node:fs");

const REPO = path.resolve(__dirname, "..", "..");
const ROOTS = {
  system: path.join(REPO, "system"),
  modules: path.join(REPO, "modules"),
  standIn: path.join(__dirname, "stand-in"),
  renderer: path.join(__dirname, "renderer")
};
/** Third-party browser libraries the page loads (all MIT licensed), by the name the page asks for. */
const VENDOR = {
  "handlebars.js": require.resolve("handlebars/dist/handlebars.min.js"),
  "jquery.js": require.resolve("jquery/dist/jquery.min.js"),
  "pixi.js": path.join(__dirname, "node_modules", "pixi.js", "dist", "pixi.min.js")
};
const FONTAWESOME = path.dirname(require.resolve("@fortawesome/fontawesome-free/package.json"));
const PLACEHOLDER_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="8" fill="#2a221c"/><circle cx="32" cy="32" r="14" fill="none" stroke="#a69a88" stroke-width="4"/></svg>';
/** The app's JSON copies of the packs that ship in the system and modules (tools/convert-packs.mjs). */
const PACKS_BUILT = path.join(__dirname, "packs-built");
const SCHEME = "wodx";
const ORIGIN = `${SCHEME}://app`;
const MIME = {".mjs": "text/javascript", ".js": "text/javascript", ".json": "application/json", ".html": "text/html",
  ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".gif": "image/gif", ".avif": "image/avif", ".webm": "video/webm", ".mp4": "video/mp4",
  ".ogg": "audio/ogg", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4", ".flac": "audio/flac",
  ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".txt": "text/plain", ".md": "text/plain"};

// The map is drawn with WebGL. A PC whose graphics card Chromium will not use (or a test run with no screen) draws it
// in software instead, rather than showing no map at all.
app.commandLine.appendSwitch("enable-unsafe-swiftshader");

protocol.registerSchemesAsPrivileged([{scheme: SCHEME, privileges: {standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true}}]);

const dataDir = () => {
  if ( process.env.WODX_DATA_DIR ) return path.resolve(process.env.WODX_DATA_DIR);
  return BESIDE && fs.existsSync(path.join(BESIDE, "Data")) ? path.join(BESIDE, "Data") : null;
};
/** Beside the program when packaged; null when run from the repository. */
const BESIDE = app.isPackaged ? path.dirname(process.execPath) : null;
if ( BESIDE ) app.setPath("userData", path.join(BESIDE, "user-data"));

const assetsDir = () => {
  if ( process.env.WODX_ASSETS_DIR ) return process.env.WODX_ASSETS_DIR;
  const fromData = dataDir() && path.join(dataDir(), "wodx-assets");
  return fromData && fs.existsSync(fromData) ? fromData : path.join(app.getPath("userData"), "wodx-assets");
};
const worldDir = () => process.env.WODX_WORLD_DIR || (BESIDE ? path.join(BESIDE, "world") : path.join(app.getPath("userData"), "world"));
/** The app's own files folder: where uploads and new folders go (the Foundry data folder is never written). */
const filesDir = () => path.resolve(process.env.WODX_FILES_DIR || (BESIDE ? path.join(BESIDE, "files") : path.join(app.getPath("userData"), "files")));

/** Map a request path to a file inside one of the allowed roots, or null. */
function resolvePath(urlPath) {
  const file = resolveOwn(urlPath);
  if ( file && fs.existsSync(file) ) return file;
  const p = decodeURIComponent(urlPath);
  // A file uploaded into the app's own files folder, at the same path
  if ( !/^\/(systems|modules|stand-in|app|vendor|icons)\//.test(p) ) {
    const own = path.resolve(filesDir(), "." + path.sep + p.replace(/^\/+/, ""));
    if ( own.startsWith(filesDir() + path.sep) && fs.existsSync(own) ) return own;
  }
  // A picture or sound the world names in a Foundry data folder: served from that folder, read only
  const data = dataDir();
  if ( data && !/^\/(systems|modules|stand-in|app|vendor|icons)\//.test(p) ) {
    const root = data, f = path.resolve(root, "." + path.sep + p.replace(/^\/+/, ""));
    if ( f.startsWith(root + path.sep) && fs.existsSync(f) ) return f;
  }
  return file;
}

function resolveOwn(urlPath) {
  const p = decodeURIComponent(urlPath);
  const pick = (root, rest) => {
    const file = path.resolve(root, "." + path.sep + rest);
    return file === root || file.startsWith(root + path.sep) ? file : null;
  };
  let m;
  if ( (m = p.match(/^\/systems\/(.+)$/)) ) return pick(ROOTS.system, m[1]);
  if ( (m = p.match(/^\/modules\/(.+)$/)) ) return pick(ROOTS.modules, m[1]);
  if ( (m = p.match(/^\/stand-in\/(.+)$/)) ) return pick(ROOTS.standIn, m[1]);
  if ( (m = p.match(/^\/app\/(.+)$/)) ) return pick(ROOTS.renderer, m[1]);
  if ( (m = p.match(/^\/vendor\/fontawesome\/((?:css|webfonts)\/.+)$/)) ) return pick(FONTAWESOME, m[1]);
  if ( (m = p.match(/^\/vendor\/(.+)$/)) ) return VENDOR[m[1]] ?? null;
  if ( (m = p.match(/^\/wodx-assets\/(.+)$/)) ) return pick(assetsDir(), m[1]);
  if ( (m = p.match(/^\/worlds\/[^/]+\/(.+)$/)) ) return pick(worldDir(), m[1]);
  if ( (m = p.match(/^\/icons\/(.+)$/)) ) return pick(path.join(ROOTS.renderer, "icons"), m[1]);
  if ( (m = p.match(/^\/sounds\/(.+)$/)) ) return pick(path.join(ROOTS.renderer, "sounds"), m[1]);
  if ( (m = p.match(/^\/packs-built\/(.+)$/)) ) return pick(PACKS_BUILT, m[1]);
  if ( p === "/" || p === "/index.html" ) return path.join(ROOTS.renderer, "index.html");
  return null;
}

async function serve(request) {
  const url = new URL(request.url);
  if ( url.host !== "app" ) return new Response("Not found", {status: 404});
  if ( url.pathname === "/modules/" ) {
    const ids = fs.readdirSync(ROOTS.modules, {withFileTypes: true}).filter(d => d.isDirectory()).map(d => d.name).sort();
    return new Response(JSON.stringify(ids), {headers: {"content-type": "application/json"}});
  }
  const file = resolvePath(url.pathname);
  if ( !file ) return new Response("Not found", {status: 404});
  // Foundry's own icons are not ours to copy: an icon the app has not drawn yet (a picture of any kind Foundry ships its
  // icons in) shows as a plain placeholder
  if ( url.pathname.startsWith("/icons/") && /\.(svg|webp|png|jpe?g)$/i.test(file) && !fs.existsSync(file) ) {
    return new Response(PLACEHOLDER_SVG, {headers: {"content-type": "image/svg+xml"}});
  }
  try {
    const type = MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream";
    // A sound is read in parts (the media player asks for byte ranges to find an Ogg file's length and to seek); a
    // player that is not answered that way refuses the file. Only the part asked for is read from the disk.
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "");
    if ( range && (range[1] || range[2]) ) {
      const size = (await fs.promises.stat(file)).size;
      let start = range[1] === "" ? Math.max(0, size - Number(range[2])) : Number(range[1]);
      let end = range[1] !== "" && range[2] !== "" ? Math.min(Number(range[2]), size - 1) : size - 1;
      if ( start >= size || start > end ) {
        return new Response(null, {status: 416, headers: {"content-range": `bytes */${size}`, "accept-ranges": "bytes"}});
      }
      const part = Buffer.alloc(end - start + 1);
      const fh = await fs.promises.open(file, "r");
      try { await fh.read(part, 0, part.length, start); } finally { await fh.close(); }
      return new Response(part, {status: 206, headers: {"content-type": type, "accept-ranges": "bytes",
        "content-range": `bytes ${start}-${end}/${size}`, "content-length": String(end - start + 1)}});
    }
    const body = await fs.promises.readFile(file);
    return new Response(body, {headers: {"content-type": type, "accept-ranges": "bytes", "content-length": String(body.length)}});
  } catch {
    return new Response("Not found", {status: 404});
  }
}

/* The world folder: read every .json file in it, write the files the page sends */
const NAME_OK = /^[a-z0-9][a-z0-9_-]*\.json$/;
ipcMain.handle("world:load", async () => {
  const dir = worldDir();
  fs.mkdirSync(dir, {recursive: true});
  const files = {};
  for ( const name of fs.readdirSync(dir) ) {
    if ( !NAME_OK.test(name) ) continue;
    files[name] = JSON.parse(await fs.promises.readFile(path.join(dir, name), "utf8"));
  }
  return {files, dir};
});
ipcMain.handle("world:save", async (_event, files) => {
  const dir = worldDir();
  fs.mkdirSync(dir, {recursive: true});
  const written = [];
  for ( const [name, data] of Object.entries(files ?? {}) ) {
    if ( !NAME_OK.test(name) ) throw new Error(`Refused world file name: ${name}`);
    const file = path.join(dir, name);
    const tmp = `${file}.tmp`;
    await fs.promises.writeFile(tmp, JSON.stringify(data, null, 1));
    await fs.promises.rename(tmp, file);
    written.push(name);
  }
  return written;
});

/*
 * Files the person saves or opens (foundry.utils.saveDataToFile, a document's JSON import): always through the system's
 * own dialog, so the page never names a path itself. A test sets WODX_SAVE_DIR to save without a dialog.
 */
ipcMain.handle("file:save", async (event, {data, filename} = {}) => {
  const name = path.basename(String(filename || "data.txt")).replace(/[<>:"|?*\x00-\x1f]/g, "-");
  let target;
  if ( process.env.WODX_SAVE_DIR ) target = path.join(process.env.WODX_SAVE_DIR, name);
  else {
    const win = BrowserWindow.fromWebContents(event.sender);
    const r = await dialog.showSaveDialog(win, {defaultPath: name});
    if ( r.canceled || !r.filePath ) return false;
    target = r.filePath;
  }
  await fs.promises.writeFile(target, String(data ?? ""));
  return path.basename(target);
});
/**
 * List a folder the app serves (systems/..., modules/..., worlds/<id>/..., or the Foundry data folder): its files and
 * folders as the page names them, for FilePicker.browse. Read only, and only inside those roots.
 */
/**
 * Where a page-given folder path is written: the world folder for worlds/<id>/..., else the app's own files folder.
 * The Foundry data folder, the program and the repository are never written. Null for a path that leaves its root.
 */
function writableDir(target) {
  let raw = String(target ?? "").split("\\").join("/").replace(/^\/+|\/+$/g, "");
  try { raw = decodeURIComponent(raw); } catch { /* kept as it is */ }
  raw = raw.split("\\").join("/");
  if ( raw.split("/").some(seg => seg === ".." || seg === "." || /[:*?"<>|]/.test(seg)) ) return null;
  // The app's own folders are served from the program, never from the files folder: nothing is written under them
  if ( /^(systems|modules|stand-in|app|vendor|icons|sounds|packs-built)(\/|$)/.test(raw) ) return null;
  const m = /^worlds\/([^/]+)(?:\/(.*))?$/.exec(raw);
  // Only the world that is open is written
  if ( m && m[1] !== worldId() ) return null;
  const root = m ? path.resolve(worldDir()) : filesDir();
  const rest = m ? (m[2] ?? "") : raw;
  const dir = path.resolve(root, "." + path.sep + rest);
  return dir === root || dir.startsWith(root + path.sep) ? dir : null;
}
/** The open world's id (its world.json), for the worlds/<id>/ paths a page may write. */
function worldId() {
  try { return JSON.parse(fs.readFileSync(path.join(worldDir(), "world.json"), "utf8")).id ?? null; } catch { return null; }
}
// No SVG: an uploaded SVG opened as a page could run script; pictures go up as webp, png, jpg, gif or avif
const UPLOAD_OK = /\.(webp|png|jpe?g|gif|avif|ogg|oga|mp3|wav|m4a|flac|webm|mp4|m4v|json|txt|md|pdf|csv)$/i;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
const UPLOAD_MAX = 64 * 1024 * 1024;

/** An upload: a file the page made or the person picked, into a folder (see writableDir). */
ipcMain.handle("file:upload", async (_event, {target = "", name = "", data} = {}) => {
  const dir = writableDir(target);
  const base = String(name ?? "").split(/[\\/]/).pop();
  if ( !dir ) return {status: "error", message: "Files can be written only into the world's folder or the app's own files folder."};
  if ( !base || base.startsWith(".") || base.length > 120 || /[:*?"<>|]/.test(base) || RESERVED.test(base) || !UPLOAD_OK.test(base) ) {
    return {status: "error", message: `That file name or kind is not taken: ${base.slice(0, 60)}`};
  }
  const bytes = Buffer.from(data ?? []);
  if ( bytes.length > UPLOAD_MAX ) return {status: "error", message: "That file is too big (64 MB at most)."};
  try {
    await fs.promises.mkdir(dir, {recursive: true});
    await fs.promises.writeFile(path.join(dir, base), bytes);
  } catch (err) { return {status: "error", message: `The file could not be saved: ${err.code ?? err.message}`}; }
  const clean = String(target ?? "").replace(/^\/+|\/+$/g, "");
  return {status: "success", path: clean ? `${clean}/${encodeURIComponent(base)}` : encodeURIComponent(base), message: `${base} saved.`};
});

/** A new folder (see writableDir). Foundry's createDirectory fails when the folder is there already. */
ipcMain.handle("file:mkdir", async (_event, target = "") => {
  const dir = writableDir(target);
  if ( !dir ) return {status: "error", message: "Folders can be made only in the world's folder or the app's own files folder."};
  if ( fs.existsSync(dir) ) return {status: "exists", message: "That folder is there already."};
  try { await fs.promises.mkdir(dir, {recursive: true}); }
  catch (err) { return {status: "error", message: `The folder could not be made: ${err.code ?? err.message}`}; }
  return {status: "success", path: target};
});

ipcMain.handle("file:list", async (_event, target = "") => {
  // The target may come encoded (as browse gives paths back) or not
  let raw = String(target ?? "").split("\\").join("/").replace(/^\/+|\/+$/g, "");
  try { raw = decodeURI(raw); } catch { /* a bare % in a name: read as it is */ }
  const clean = raw;
  let dir = null;
  // "worlds/<id>" is the world folder itself; anything deeper resolves as the page asks for it
  try { dir = !clean ? dataDir() : /^worlds\/[^/]+$/.test(clean) ? worldDir() : resolvePath(`/${encodeURI(clean)}`); } catch { dir = null; }
  // The same folder in the app's own files folder (uploads, new folders) is listed with it
  const climbs = clean.split("/").some(seg => seg === "..");
  const own = climbs || /^worlds\/[^/]+(\/|$)/.test(clean) ? null : path.resolve(filesDir(), "." + path.sep + clean);
  const inFiles = own && (own === filesDir() || own.startsWith(filesDir() + path.sep));
  const dirsToRead = [dir, inFiles ? own : null].filter(d => d && fs.existsSync(d) && fs.statSync(d).isDirectory());
  if ( !dirsToRead.length ) return {target: clean, files: [], dirs: []};
  const files = new Set(), dirs = new Set();
  for ( const d of dirsToRead ) for ( const e of await fs.promises.readdir(d, {withFileTypes: true}) ) (e.isDirectory() ? dirs : e.isFile() ? files : new Set()).add(e.name);
  // Paths go back URL-encoded, as Foundry's FilePicker gives them
  const join = n => encodeURI(clean ? `${clean}/${n}` : n);
  return {target: encodeURI(clean), files: [...files].sort().map(join), dirs: [...dirs].sort().map(join), writable: true};
});
ipcMain.handle("file:open", async (event, {title = "Open a file", extensions = ["json"]} = {}) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const r = await dialog.showOpenDialog(win, {title, properties: ["openFile"], filters: [{name: extensions.join(", "), extensions}]});
  if ( r.canceled || !r.filePaths?.[0] ) return null;
  return fs.promises.readFile(r.filePaths[0], "utf8");
});

/** Only the app's own scheme and in-page data may load: everything else is blocked. */
const LOCAL = /^(wodx|devtools|data|blob|chrome-extension):/i;

function createWindow() {
  const win = new BrowserWindow({
    width: 1400, height: 900, title: "WoDX",
    webPreferences: {preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false}
  });
  win.webContents.setWindowOpenHandler(() => ({action: "deny"}));
  win.webContents.on("will-navigate", (ev, url) => { if ( !url.startsWith(ORIGIN) ) ev.preventDefault(); });
  win.loadURL(`${ORIGIN}/`);
  return win;
}

/**
 * Bring the system's and modules' packs up to date as JSON before the window opens: only a pack that is missing or
 * older than its LevelDB folder is built (about a second for all of them), from a copy of that folder. Run from the
 * repository only; tools/package.mjs builds them into the portable folder.
 */
async function preparePacks() {
  // The portable folder has its packs built already and no tools to build them with
  const tool = path.join(__dirname, "tools", "convert-packs.mjs");
  if ( !fs.existsSync(tool) ) {
    if ( !fs.existsSync(path.join(PACKS_BUILT, "index.json")) ) console.warn("WoDX | the system's and modules' packs are not built in this folder");
    return;
  }
  try {
    const {buildPacks} = await import(require("node:url").pathToFileURL(tool).href);
    const r = buildPacks({root: REPO, out: PACKS_BUILT});
    if ( r.built.length ) console.log(`WoDX | built ${r.built.length} compendium packs from the system and modules`);
    if ( r.missing.length ) console.warn(`WoDX | packs named in a manifest but not found: ${r.missing.join(", ")}`);
  } catch (err) {
    if ( fs.existsSync(path.join(PACKS_BUILT, "index.json")) ) console.warn(`WoDX | the packs could not be checked; the built copies are used as they are: ${err.message}`);
    else console.error("WoDX | the system's and modules' packs could not be built", err);
  }
}

app.whenReady().then(async () => {
  await preparePacks();
  protocol.handle(SCHEME, serve);
  session.defaultSession.webRequest.onBeforeRequest({urls: ["<all_urls>"]}, (details, callback) => {
    const ok = LOCAL.test(details.url);
    if ( !ok ) console.log(`WoDX | blocked a network request: ${details.url}`);
    callback({cancel: !ok});
  });
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  createWindow();
});

app.on("window-all-closed", () => app.quit());
