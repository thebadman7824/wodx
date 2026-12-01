import "./win-paths.mjs";
import assert from "node:assert/strict";
import {test} from "node:test";
import {fileURLToPath} from "node:url";
import {dirname, join} from "node:path";
import {readFileSync} from "node:fs";

/* Solo test fixes #2497 (Ability dots on the Core page) and #2498 (the sheet-type prompt). */

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SR = await import(join(root, "modules/wodx-rules/sheets/sheet-rules.mjs"));
const core = readFileSync(join(root, "modules/wodx-sheets/templates/core.hbs"), "utf8");
const main = readFileSync(join(root, "modules/wodx-sheets/scripts/main.mjs"), "utf8");
const sysSheet = readFileSync(join(root, "system/worldofdarkness/module/actor/template/mortal-actor-sheet.js"), "utf8");

/** The value the system's click handler sets for a click on a step with this data-index (mortal-actor-sheet.js:
 *  index + 1; a secondary Ability's 1 clicked at 1 clears it; a book Ability clicked at its own value drops one). */
const sysClick = (index, value, secondary) => {
  const v = index + 1;
  if ( secondary ) return v === 1 && value === 1 ? 0 : v;
  return value === v ? value - 1 : v;
};
/** The data-index each step of a Core Ability row gets, as Handlebars' each fills {{@index}} or {{this.i}}. */
const indexes = value => {
  const row = core.split("\n").find(l => l.includes("resource-value-step"));
  const m = row.match(/data-index="\{\{([^}]+)\}\}"/);
  return SR.dots(value).map((d, k) => (m[1] === "@index" ? k : Number(d[m[1].replace(/^this\./, "")])));
};

test("#2497: the Core page's Ability steps are numbered from 0, as the system's own Ability rows are", () => {
  assert.deepEqual(indexes(2), [0, 1, 2, 3, 4]);
  assert.match(readFileSync(join(root, "system/worldofdarkness/templates/actor/parts/abilities.html"), "utf8"), /numLoop ability\.max[\s\S]*?data-index="\{\{this\}\}"/);
  assert.match(sysSheet, /itemData\.system\.value = parseInt\(index \+ 1\)/);
});

test("#2497: a secondary Ability goes from 3 to 1 to 0 by its first dot, and the fifth dot sets 5, not 6", () => {
  const [first, , , , fifth] = indexes(3);
  let v = 3;
  v = sysClick(first, v, true); assert.equal(v, 1);
  v = sysClick(first, v, true); assert.equal(v, 0);
  assert.equal(sysClick(fifth, 0, true), 5);
});

test("#2497: a book Ability goes from 3 to 1 to 0 by its first dot", () => {
  const [first] = indexes(3);
  let v = 3;
  v = sysClick(first, v, false); assert.equal(v, 1);
  v = sysClick(first, v, false); assert.equal(v, 0);
});

test("#2498: the lines the system asks about get the plain line when their variant is empty, and only then", () => {
  for ( const t of ["Vampire", "Mortal", "Wraith", "Changeling"] ) {
    assert.equal(SR.defaultVariant(t, {variant: ""}), "general", t);
    assert.equal(SR.defaultVariant(t, {}), "general", t);
    assert.equal(SR.defaultVariant(t, undefined), "general", t);
  }
  assert.equal(SR.defaultVariant("Vampire", {variant: "kindredeast"}), null);
  assert.equal(SR.defaultVariant("Mortal", {variant: "ghoul"}), null);
  for ( const t of ["Werewolf", "Mage", "Hunter", "Demon", "Mummy", "Changing Breed", "Exalted", ""] ) assert.equal(SR.defaultVariant(t, {variant: ""}), null, t);
});

test("#2498: every line the system's sheet asks about with an empty variant, and WoDX draws, has a default", () => {
  const asked = [...sysSheet.matchAll(/this\.actor\.type == CONFIG\.worldofdarkness\.sheettype\.(\w+)\)/g)].map(m => m[1]);
  const reg = main.slice(main.indexOf("for (const [type, cls] of ["), main.indexOf("reg.registerSheet(MOD, cls"));
  const drawn = [...reg.matchAll(/\["(\w+)", Wodx\w+Sheet\]/g)].map(m => m[1]);
  assert.ok(drawn.includes("Vampire") && drawn.includes("Mortal"), drawn.join());
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  for ( const t of asked.map(cap).filter(t => drawn.includes(t)) ) assert.equal(SR.defaultVariant(t, {variant: ""}), "general", t);
});

test("#2498: the WoDX sheet marks the window as open before the system's getData runs, and saves as the window does", () => {
  const g = main.indexOf("async getData() {");
  const body = main.slice(g, main.indexOf("const data = await super.getData();", g));
  assert.match(body, /SR\.defaultVariant\(this\.actor\.type, this\.actor\.system\?\.settings\)/);
  assert.match(body, /this\.variantOpen = true;/);
  assert.match(body, /this\.actor\.isOwner/);
  assert.match(main, /CreateHelper\.SetVampireVariant\(d, variant\)/);
  assert.doesNotMatch(main, /CreateHelper\.SetMortalVariant\(/, "a Mortal's power flags (Orpheus, ghouls) must stay as they are");
});
