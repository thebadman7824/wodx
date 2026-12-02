#!/usr/bin/env node
/**
 * Package the desktop app as one portable folder: the Electron program renamed WoDX (WoDX.exe on Windows), with the
 * app, the World of Darkness system and the WoDX modules inside it. The folder runs from anywhere, with no npm and no
 * repository: copy it to another PC and start WoDX.exe.
 *
 *   node tools/package.mjs [--out <folder>]      (default: ../../../wodx-build, outside the repository)
 *
 * It builds for the platform it runs on, from the Electron that npm installed (node_modules/electron/dist), so a
 * Windows build is made on a Windows PC. Nothing is downloaded and nothing is published.
 * Inside <out>/WoDX:
 *   WoDX(.exe) and Electron's own files     (Electron, MIT; Chromium's licences in LICENSES.chromium.html)
 *   resources/app/package.json              (starts apps/desktop/main.js)
 *   resources/app/apps/desktop/...          main.js, preload.js, renderer/, stand-in/ (no tests), and the four browser
 *                                           libraries the page loads, with their licences
 *   resources/app/system/, modules/         from the repository as they are
 *   resources/app/apps/desktop/packs-built/ the system's and modules' packs as JSON (tools/convert-packs.mjs)
 *   BUILD.json                              the commit, the date and what went in
 *   README.txt                              where the world, the data folder and the settings go
 * It refuses to write into a folder that already has a WoDX folder in it.
 */
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {buildPacks} from "./convert-packs.mjs";

const APP = path.resolve(import.meta.dirname, "..");
const REPO = path.resolve(APP, "..", "..");
const EXE = process.platform === "win32" ? "WoDX.exe" : process.platform === "darwin" ? "WoDX.app" : "WoDX";

/** The parts of each browser library the app serves (see main.js VENDOR and FONTAWESOME), with its licence. */
const VENDOR_FILES = {
  "handlebars": ["package.json", "LICENSE", "dist/handlebars.min.js"],
  "jquery": ["package.json", "LICENSE.txt", "dist/jquery.min.js"],
  "pixi.js": ["package.json", "LICENSE", "dist/pixi.min.js"],
  "@fortawesome/fontawesome-free": ["package.json", "LICENSE.txt", "css", "webfonts"]
};

const copy = (from, to, filter) => fs.cpSync(from, to, {recursive: true, filter: filter ?? (() => true)});

export function packageApp({out = path.resolve(REPO, "..", "wodx-build")} = {}) {
  const root = path.join(out, "WoDX");
  if ( fs.existsSync(root) ) throw new Error(`${root} already exists: remove it or give another --out`);
  const dist = path.join(APP, "node_modules", "electron", "dist");
  // npm ci leaves Electron's program to be fetched on its first start; its own installer fetches it now
  if ( !fs.existsSync(dist) ) throw new Error(`No Electron program at ${dist}: in apps/desktop run npm ci, then node node_modules/electron/install.js`);
  const version = JSON.parse(fs.readFileSync(path.join(APP, "node_modules", "electron", "package.json"), "utf8")).version;

  // Electron itself, renamed; its sample app is left out
  copy(dist, root, src => path.basename(src) !== "default_app.asar");
  if ( process.platform === "darwin" ) fs.renameSync(path.join(root, "Electron.app"), path.join(root, EXE));
  else fs.renameSync(path.join(root, process.platform === "win32" ? "electron.exe" : "electron"), path.join(root, EXE));
  const resources = process.platform === "darwin" ? path.join(root, EXE, "Contents", "Resources") : path.join(root, "resources");
  const app = path.join(resources, "app");

  // The app
  const desk = path.join(app, "apps", "desktop");
  fs.mkdirSync(desk, {recursive: true});
  for ( const f of ["main.js", "preload.js"] ) fs.copyFileSync(path.join(APP, f), path.join(desk, f));
  copy(path.join(APP, "renderer"), path.join(desk, "renderer"));
  copy(path.join(APP, "stand-in"), path.join(desk, "stand-in"), src => !src.split(path.sep).includes("test"));
  for ( const [pkg, parts] of Object.entries(VENDOR_FILES) ) {
    for ( const part of parts ) {
      const from = path.join(APP, "node_modules", pkg, part);
      if ( !fs.existsSync(from) ) throw new Error(`Missing ${pkg}/${part}: run npm ci in apps/desktop first`);
      copy(from, path.join(desk, "node_modules", pkg, part));
    }
  }
  const own = JSON.parse(fs.readFileSync(path.join(APP, "package.json"), "utf8"));
  fs.writeFileSync(path.join(app, "package.json"), JSON.stringify({name: "wodx", productName: "WoDX", version: own.version,
    description: own.description, private: true, main: "apps/desktop/main.js"}, null, 1));
  copy(path.join(REPO, "system"), path.join(app, "system"));
  copy(path.join(REPO, "modules"), path.join(app, "modules"));
  // The system's and modules' packs as JSON, built now: the portable folder carries no tools, and its system and
  // modules never change, so the app uses these as they are
  const packs = buildPacks({root: app, out: path.join(desk, "packs-built"), force: true});

  // What went in
  let commit = null, uncommitted = null;
  try {
    commit = execFileSync("git", ["-C", REPO, "rev-parse", "HEAD"], {encoding: "utf8"}).trim();
    // Changes not in that commit, under the parts that went in
    uncommitted = execFileSync("git", ["-C", REPO, "status", "--porcelain", "--", "system", "modules", "apps/desktop"], {encoding: "utf8"}).split("\n").filter(Boolean).length;
  } catch { /* not a checkout */ }
  const modules = fs.readdirSync(path.join(app, "modules"), {withFileTypes: true}).filter(d => d.isDirectory()).map(d => d.name).sort();
  const build = {commit, uncommitted, packs: packs.index.length, made: new Date().toISOString(), platform: process.platform, arch: process.arch, electron: version, program: EXE, modules,
    system: JSON.parse(fs.readFileSync(path.join(app, "system", "worldofdarkness", "system.json"), "utf8")).version};
  fs.writeFileSync(path.join(root, "BUILD.json"), JSON.stringify(build, null, 1));
  fs.writeFileSync(path.join(root, "README.txt"), [
    "WoDX, the offline desktop app. Private use only; not for distribution.",
    "",
    `Start ${EXE}. Everything it keeps sits in this folder, so the folder can be copied to another PC as it is:`,
    "  world\\      the world: a folder of JSON files (made empty on the first start if it is missing)",
    "  Data\\       optional: the Foundry data folder the world came from, for its pictures and sounds",
    "  user-data\\  the app's own settings and window state",
    "",
    "To bring a world over from Foundry, import its export into a new folder named world here (in a checkout:",
    "node apps/desktop/tools/import-foundry.mjs <export> <this folder>\\world --data <Foundry data folder>).",
    "The variables WODX_WORLD_DIR, WODX_DATA_DIR and WODX_ASSETS_DIR still point elsewhere when set.",
    ""
  ].join(process.platform === "win32" ? "\r\n" : "\n"));
  return {root, exe: path.join(root, EXE), build};
}

if ( process.argv[1]?.endsWith("package.mjs") ) {
  const args = process.argv.slice(2);
  const oi = args.indexOf("--out");
  try {
    const r = packageApp(oi >= 0 ? {out: path.resolve(args[oi + 1])} : {});
    console.log(`Packaged ${r.exe} (Electron ${r.build.electron}, system ${r.build.system}, ${r.build.modules.length} modules, commit ${r.build.commit?.slice(0, 9) ?? "unknown"}${r.build.uncommitted ? `, plus ${r.build.uncommitted} changed files not committed` : ""})`);
  } catch (err) { console.error(`Packaging failed: ${err.message}`); process.exit(1); }
}
