/**
 * WoDX desktop (phase 1 trial): one window, no network. The page and the WoDX code are served by a custom
 * wodx:// protocol so the modules' own paths resolve:
 *   /systems/worldofdarkness/...  -> <repo>/system/worldofdarkness/...
 *   /modules/<id>/...             -> <repo>/modules/<id>/...
 *   /modules/                     -> a JSON list of the module folders
 *   /stand-in/...                 -> apps/desktop/stand-in/...
 *   /app/... and /                -> apps/desktop/renderer/...
 *   /icons/...                    -> apps/desktop/renderer/icons/... (own drawings; a placeholder for the rest)
 *   /worlds/<id>/...              -> the world folder (files modules keep beside the world, as in Foundry's user data)
 *   /wodx-assets/...              -> the art folder (WODX_ASSETS_DIR, else "wodx-assets" in WODX_DATA_DIR, else
 *                                    "wodx-assets" in the app's user-data folder); the art is kept on the PCs, never in
 *                                    the repository
 *   anything else                 -> the same path in WODX_DATA_DIR, when set: a Foundry data folder the world came
 *                                    from (rothenstein-world/..., worlds/<other id>/...), read and never written
 *   /vendor/handlebars.js, /vendor/jquery.js, /vendor/pixi.js -> the npm packages' browser builds
 *   /vendor/fontawesome/...       -> the Font Awesome Free package (icons CC BY 4.0, fonts SIL OFL 1.1, code MIT)
 * The world is a folder of JSON files (WODX_WORLD_DIR, or "world" in the app's user-data folder).
 *
 * Packaged (tools/package.mjs: one folder with WoDX.exe in it), the app keeps everything beside the program, so the
 * folder can be copied to another PC as it is: the world is "world", the Foundry data folder "Data" (when there is
 * one) and the app's own settings "user-data", all next to WoDX.exe. The WODX_ variables still win when set.
 */
const {app, BrowserWindow, protocol, session, ipcMain} = require("electron");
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

protocol.registerSchemesAsPrivileged([{scheme: SCHEME, privileges: {standard: true, secure: true, supportFetchAPI: true, corsEnabled: true}}]);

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

/** Map a request path to a file inside one of the allowed roots, or null. */
function resolvePath(urlPath) {
  const file = resolveOwn(urlPath);
  if ( file && fs.existsSync(file) ) return file;
  // A picture or sound the world names in a Foundry data folder: served from that folder, read only
  const data = dataDir();
  const p = decodeURIComponent(urlPath);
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
  // Foundry's own icons are not ours to copy: an icon the app has not drawn yet shows as a plain placeholder
  if ( url.pathname.startsWith("/icons/") && file.endsWith(".svg") && !fs.existsSync(file) ) {
    return new Response(PLACEHOLDER_SVG, {headers: {"content-type": "image/svg+xml"}});
  }
  try {
    const body = await fs.promises.readFile(file);
    return new Response(body, {headers: {"content-type": MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream"}});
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

app.whenReady().then(() => {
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
