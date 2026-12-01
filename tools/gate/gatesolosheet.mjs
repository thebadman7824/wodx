/**
 * Solo sheet gate (#2497, #2498), in Foundry as a Gamemaster:
 *   await (await import(`/wodx-gate/gatesolosheet.mjs?${Date.now()}`)).run()
 * Makes its own Vampire with no sheet variant, as a solo arrival does. Opening its sheet must not open the system's
 * "which kind of sheet" window, twice over, and the actor is left as it was. On the Core page an Ability's dots go
 * down to 0 and up to the dot clicked, for a book Ability and for a secondary one. Deletes what it made.
 * Result: Data/wodx-gate/gatesolosheet-result.json.
 */
const sleep = ms => new Promise(r => setTimeout(r, ms));
const R = { started: new Date().toISOString(), steps: [], errors: [] };
const ok = (name, pass, detail = {}) => R.steps.push({ name, pass: !!pass, ...detail });
async function step(name, fn) { try { await fn(); } catch (e) { ok(name, false, { error: e.message, stack: String(e.stack).split("\n").slice(0, 3).join(" | ") }); } }
const until = async (test, ms = 6000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await test()) return true; await sleep(100); } return false; };
const el = sheet => (sheet.element instanceof HTMLElement ? sheet.element : sheet.element?.[0]);
const NAME = "Gate solo sheet: a new Cainite";
/** Every open window, both kinds of application. */
const windows = () => [...Object.values(ui.windows ?? {}), ...(foundry.applications.instances?.values?.() ?? [])];
const variantWindows = () => windows().filter(a => a?.constructor?.name === "DialogVariant" && a.rendered !== false);

async function open(actor) {
  const sheet = actor.sheet;
  sheet.locked = false;
  await sheet.render(true);
  await until(() => sheet.rendered && el(sheet)?.querySelector(".tab.core"));
  return sheet;
}

export async function run() {
  for ( const a of game.actors.filter(a => a.name === NAME) ) await a.delete();
  const actor = await Actor.create({ name: NAME, type: "Vampire" });
  const before = String(actor.system?.settings?.variant ?? "");

  await step("a new Vampire with no variant: opening its sheet asks nothing and changes nothing", async () => {
    const s = await open(actor);
    await sleep(1500);
    const asked = variantWindows().length;
    ok("a new Vampire with no variant: opening its sheet asks nothing and changes nothing",
      before === "" && asked === 0 && !!el(s)?.querySelector(".tab.core") && String(actor.system.settings.variant ?? "") === "",
      { before, asked, variant: actor.system.settings.variant, sheet: s.constructor.name });
    await s.close();
  });
  await step("opened again, the sheet still asks nothing", async () => {
    const s = await open(actor);
    await sleep(800);
    const asked = variantWindows().length;
    ok("opened again, the sheet still asks nothing", asked === 0, { asked });
  });
  await step("Core page: a book Ability's first dot takes it from 3 to 1, then to 0; the third dot sets 3", async () => {
    const box = el(actor.sheet).querySelector(".tab.core .resource-value[data-ability='core']");
    if ( !box ) throw new Error("no book Ability row on the Core page");
    const key = box.dataset.key, path = `system.abilities.${key}.value`;
    await actor.update({ [path]: 3 });
    const val = () => Number(foundry.utils.getProperty(actor, path));
    const click = async i => { await until(() => el(actor.sheet)?.querySelector(`.tab.core .resource-value[data-key='${key}'] .resource-value-step[data-index='${i}']`)); el(actor.sheet).querySelector(`.tab.core .resource-value[data-key='${key}'] .resource-value-step[data-index='${i}']`).click(); };
    await until(() => val() === 3);
    await click(0); const one = await until(() => val() === 1, 3000);
    await click(0); const zero = await until(() => val() === 0, 3000);
    await click(2); const three = await until(() => val() === 3, 3000);
    ok("Core page: a book Ability's first dot takes it from 3 to 1, then to 0; the third dot sets 3", one && zero && three, { key, one, zero, three, now: val() });
  });
  await step("Core page: a secondary Ability added by its dots goes from 3 to 1, then to 0", async () => {
    // A secondary row shows only for a name the sheet lists: Archery on the Dark Ages Kindred sheet, added as a player does
    await actor.setFlag("wodx-sheets", "sheet", "kindredDA");
    await actor.sheet.render(true);
    const add = "[data-add-ability='Archery'] .wodx-dot[data-i='3']";
    const addRow = await until(() => el(actor.sheet)?.querySelector(`.tab.core ${add}`), 6000);
    if ( addRow ) el(actor.sheet).querySelector(`.tab.core ${add}`).click();
    const made = await until(() => actor.items.find(i => i.name === "Archery")?.system?.value === 3, 5000);
    const item = actor.items.find(i => i.name === "Archery");
    const sel = i => `.tab.core .resource-value-step[data-itemid='${item?.id}'][data-index='${i}']`;
    const shown = !!item && await until(() => el(actor.sheet)?.querySelector(sel(0)), 6000);
    const val = () => Number(actor.items.get(item?.id)?.system?.value);
    let one = false, zero = false;
    if ( shown ) {
      el(actor.sheet).querySelector(sel(0)).click(); one = await until(() => val() === 1, 3000);
      await until(() => el(actor.sheet)?.querySelector(sel(0)));
      el(actor.sheet).querySelector(sel(0)).click(); zero = await until(() => val() === 0, 3000);
    }
    ok("Core page: a secondary Ability added by its dots goes from 3 to 1, then to 0", shown && one && zero,
      { addRow: !!addRow, made, shown: !!shown, one, zero, now: val(), wodx: actor.sheet.wodxId ?? null });
  });

  try { await actor.sheet.close(); } catch (e) { R.errors.push(e.message); }
  for ( const w of variantWindows() ) { try { await w.close(); } catch (e) { R.errors.push(e.message); } }
  for ( const a of game.actors.filter(a => a.name === NAME) ) await a.delete();
  R.finished = new Date().toISOString();
  R.summary = `${R.steps.filter(s => s.pass).length}/${R.steps.length} passed`;
  const file = new File([JSON.stringify(R, null, 1)], "gatesolosheet-result.json", { type: "application/json" });
  await foundry.applications.apps.FilePicker.implementation.upload("data", "wodx-gate", file, {}, { notify: false });
  return R.summary;
}
