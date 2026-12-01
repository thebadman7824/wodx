/**
 * WoDX Actions 3.2 — the Kindred additions and the automatic prompts.
 *
 *   Disciplines   the V20 Dark Ages library (data/disciplines-daw.json): Use a Discipline from the sheet's dots
 *   Roads         every Dark Ages Road and Path (data/roads-daw.json): hierarchy, aura, Virtues; sin and frenzy follow them
 *   Prestation    a boons ledger with a journal view ("WoDX Prestation")
 *   Downtime      Herd, Retainers, Influence, Resources, Contacts, Domain upkeep — own dots or the coterie's pool
 *   Masquerade    who saw what, who was made to forget ("WoDX Masquerade")
 *   History       a page per character, written from the cards ("WoDX History")
 *   Automatic     natural healing with the clock, dawn and dusk, torpor's length and reminder, frenzy and
 *                 Rötschreck prompts from wounds, fire, sun and hunger, rising on Rage, the Delirium when a
 *                 Crinos is seen
 *
 * Built by main.js with its helpers (ctx), like the Garou engine. Pure rules: kindred-rules.js.
 */

import * as LIM from "./limits.js";
import { spendTime } from "./spend-time.js";
import * as K from "../../wodx-rules/actions/kindred-rules.js";
import * as P from "./profiles.js";
import * as GX from "./garou.js";
import * as G from "../../wodx-rules/actions/garou-rules.js";
import { searchBox } from "../../wodx-chronicle/scripts/search.mjs";
import { aim } from "./aim.js";
import * as EF from "./effects.js";
import * as PE from "./path-effects.js";
import * as PK from "./power-keywords.js";
import * as TH from "./trait-hooks.js";
import * as WR from "../../wodx-rules/actions/witness-rules.js";
import { fogReaction } from "../../wodx-rules/actions/wraith-rules.js";
import * as MR from "../../wodx-rules/actions/mummy-rules.js";
import * as DR from "../../wodx-rules/actions/demon-rules.js";
import * as BR from "./book-rituals.js";
import * as DSX from "./daysleep.js";
import * as DSR from "../../wodx-rules/actions/daysleep-rules.js";
import * as FOM from "./fomor.js";
import * as FDR from "../../wodx-rules/actions/fae-da-rules.js";
import {DAY} from "../../wodx-rules/core/terms.mjs";
import * as CUR from "../../wodx-rules/actions/inq-curses-rules.js";

const MOD = "wodx-actions";
const n = v => { const x = parseInt(v); return Number.isFinite(x) ? x : 0; };
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const cap = s => String(s ?? "").replace(/^./, c => c.toUpperCase());
const isActiveGM = () => !!game.user?.isGM && (game.users?.activeGM ? game.users.activeGM.id === game.user.id : true);
const gmIds = () => game.users.filter(u => u.isGM).map(u => u.id);
const ownerIds = actor => game.users.filter(u => u.isGM || actor?.testUserPermission?.(u, "OWNER")).map(u => u.id);
const chronicle = () => game.modules.get("wodx-chronicle")?.api ?? game.wodx?.chronicle ?? null;
const LABEL = { strength: "Strength", dexterity: "Dexterity", stamina: "Stamina", charisma: "Charisma", manipulation: "Manipulation",
    appearance: "Appearance", perception: "Perception", intelligence: "Intelligence", wits: "Wits", animalken: "Animal Ken",
    selfcontrol: "Self-Control", bodycrafts: "Body Crafts", willpower: "Willpower", road: "Road" };
const lab = k => LABEL[k] ?? cap(k);

export const DATA = { disc: null, roads: null, v20: null, paths: null };
/** The place line for a card (3.42.0), from the witness rules. */
export const placeNoteOf = (mode, event = "", secret = "kindred") => WR.placeNote(mode, secret, event);
export async function loadData() {
    const get = async f => { try { const r = await fetch(`modules/${MOD}/data/${f}`); return r.ok ? r.json() : null; } catch (e) { console.warn("WoDX |", f, e); return null; } };
    let combos, daCombos;
    [DATA.disc, DATA.roads, DATA.v20, DATA.paths, combos, daCombos] = await Promise.all([get("disciplines-daw.json"), get("roads-daw.json"), get("disciplines-v20.json"), get("paths-v20.json"), get("rules/vampire/combinations-lotc.json"), get("rules/vampire/combinations-v20da.json")]);
    // B7664: the 23 combination Disciplines of V20 Dark Ages (pp. 312-317) join the Dark Ages library, keywords and all
    if (DATA.disc && daCombos?.rows?.length) {
        DATA.disc = { ...DATA.disc, powers: [...DATA.disc.powers, ...daCombos.rows] };
        for (const r of daCombos.rows) if (r.k?.length && !PK.POWER_KEYWORDS.disc[r.id]) PK.POWER_KEYWORDS.disc[r.id] = [r.k, r.passive ? 1 : 0];
    }
    // B7092: the combination Disciplines (V20 Lore of the Clans) join the V20 powers; each row's needs say which Disciplines
    if (DATA.v20 && combos?.rows?.length) {
        DATA.v20 = { ...DATA.v20, powers: [...DATA.v20.powers, ...combos.rows] };
        // each row carries its effect keywords (k), which the effects card reads with the V20 powers'
        for (const r of combos.rows) if (r.kw && r.k?.length && !PK.LINE_KEYWORDS.v20[r.kw]) PK.LINE_KEYWORDS.v20[r.kw] = { n: r.n, k: r.k };
    }
    return DATA;
}

/** Date label of the chronicle clock, if WoDX Chronicle's calendar is there. */
async function clockNow(time = game.time.worldTime) {
    try {
        const cal = await import("../../wodx-rules/core/calendar.mjs");
        const lat = game.settings.get("wodx-chronicle", "latitude");
        return cal.describeTime(time, lat);
    } catch (e) { return { dateLabel: "", timeLabel: "", isNight: null }; }
}

/** Sheet Disciplines and paths as [{id, name, value}]. */
export function sheetDisciplines(actor) {
    return [...(actor?.items ?? [])].filter(i => i.type === "Power" && /wod\.types\.discipline(path)?$/.test(i.system?.type ?? ""))
        .map(i => ({ id: i.id, name: i.name, value: n(i.system?.value) }));
}

/** The Road a character walks: the WoDX choice (flag) first, else the sheet's Road name. */
export function roadOf(actor) {
    if (!DATA.roads) return null;
    const f = actor?.getFlag?.(MOD, "road");
    if (f?.key && DATA.roads.roads[f.key]) {
        const road = DATA.roads.roads[f.key];
        return { key: f.key, road, path: K.pathByName(road, f.path) };
    }
    const p = actor?.system?.advantages?.path ?? {};
    // B6724: a V20 Path of Enlightenment from the system sheet's choice
    const v20 = K.v20PathFor(DATA.paths, p.label, p.custom);
    if (v20) return v20;
    const name = p.custom || game.i18n?.localize?.(p.label || "") || "";
    return K.roadFor(DATA.roads, name.startsWith("wod.") ? "" : name);
}

/** B8047 (#2481): the sheet's own Road name; the system sheet heads the track with path.custom only when path.label is "custom". */
export const roadSheetUpdate = name => ({ "system.advantages.path.label": "custom", "system.advantages.path.custom": String(name ?? "") });

/**
 * B8047 (#2481): sheets given a Road before the fix still say Humanity: the active Storyteller writes the Road's name on
 * each once. Returns how many were changed.
 */
export async function syncRoadNames(actors = game.actors) {
    if (!DATA.roads) return 0;
    let k = 0;
    for (const a of actors ?? []) {
        const f = a?.getFlag?.(MOD, "road"), r = f?.key ? DATA.roads.roads[f.key] : null;
        if (!r || a.system?.advantages?.path?.label === "custom") continue;
        try { await a.update(roadSheetUpdate(f.path || r.name)); k++; } catch (e) { console.warn(`${MOD} | road name`, e); }
    }
    return k;
}

/* ================================================================== */

export function build(ctx) {
    const { post, rollPool, rollBlock, dialog, updateActor, attr, findAbility, abilityList, setting, spendWillpower } = ctx;
    // B4890: the day's sleep and rising, built once with this part's clock and healing
    let DSE = null;
    const ds = () => DSE ??= DSX.build({ ...ctx, clockActors, riseHeal });

    /* ---------------- History log ---------------- */

    /** One line on the character's page in "WoDX History" (GM writes; players' lines go through the GM). */
    async function logEvent(actor, text, kind = "") {
        if (!actor || !text || !setting("historyLog")) return null;
        if (!game.user.isGM) { ctx.requestGM?.({ action: "kx", op: "history", uuid: actor.uuid, text, kind }); return null; }
        const when = await clockNow();
        const row = `<li data-kind="${esc(kind)}"><b>${esc(when.dateLabel || `World time ${game.time.worldTime}`)}</b>: ${esc(text)}</li>`;
        let j = game.journal.find(x => x.getFlag?.(MOD, "kind") === "history");
        if (!j) j = await JournalEntry.create({ name: "WoDX History", flags: { [MOD]: { kind: "history" } }, ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER } });
        const name = actor.name;
        const page = j.pages.find(p => p.getFlag?.(MOD, "actor") === actor.uuid) ?? j.pages.getName(name);
        if (!page) await j.createEmbeddedDocuments("JournalEntryPage", [{ name, type: "text", text: { content: `<ul>${row}</ul>` }, flags: { [MOD]: { actor: actor.uuid } } }]);
        else await page.update({ "text.content": (page.text?.content || "<ul></ul>").replace(/<\/ul>\s*$/, `${row}</ul>`) });
        return row;
    }

    /* ---------------- Disciplines ---------------- */

    function targetTraits(t) {
        if (!t) return null;
        const s = t.system ?? {}, v = s.advantages?.virtues ?? {};
        const out = { willpower: n(s.advantages?.willpower?.permanent), road: n(s.advantages?.path?.permanent),
            conscience: n(v.conscience?.permanent), conviction: n(v.conscience?.permanent), selfcontrol: n(v.selfcontrol?.permanent),
            instinct: n(v.selfcontrol?.permanent), courage: n(v.courage?.permanent), isVampire: P.detectProfile(t) === "kindred" };
        for (const a of K.ATTRS) out[a] = attr(t, a);
        for (const a of abilityList(t)) out[a.key.replace(/\s+/g, "")] = a.value;
        // 30 Nov field audit: Putrefaction, Withering and Necrosis set the difficulty by the target's Stamina + Fortitude
        out.fortitude = Math.max(0, ...sheetDisciplines(t).filter(d => /fortitude/i.test(d.name)).map(d => d.value));
        return out;
    }
    function traitValue(actor, key) {
        const v = actor.system?.advantages?.virtues ?? {};
        switch (key) {
            case "willpower": return n(actor.system?.advantages?.willpower?.permanent);
            case "road": return n(actor.system?.advantages?.path?.permanent);
            case "conscience": case "conviction": return n(v.conscience?.permanent);
            case "selfcontrol": case "instinct": return n(v.selfcontrol?.permanent);
            case "courage": return n(v.courage?.permanent);
        }
        return 0;
    }
    function abilityDots(actor, key) {
        const a = findAbility(actor, key) ?? abilityList(actor).find(x => x.key.replace(/\s+/g, "") === key);
        return a?.value ?? 0;
    }
    /** Dice for a roll code; chosenAttr fills "attr" (Koldunic powers name their Attribute on the page). */
    function poolOf(actor, code, chosenAttr = "") {
        let dice = 0; const label = [];
        for (const p of K.poolParts(code)) {
            if (p.kind === "number") { dice += p.value; label.push(String(p.value)); continue; }
            if (p.kind === "chooseAttr") { const a = chosenAttr || "wits"; dice += attr(actor, a); label.push(lab(a)); continue; }
            const vals = p.alts.map(a => [a, p.kind === "attr" ? attr(actor, a) : p.kind === "trait" ? traitValue(actor, a) : abilityDots(actor, a)]);
            vals.sort((x, y) => y[1] - x[1]);
            dice += vals[0][1];
            label.push(p.alts.length > 1 ? `${p.alts.map(lab).join(" or ")} (${lab(vals[0][0])})` : lab(vals[0][0]));
        }
        return { dice, label: label.join(" + ") };
    }

    /* B5132: Animalism and the master's own beasts; B5134 (WoDX Creation): the vozhd */
    const SUBSUME = /subsume the spirit|twin souls/i;
    const creationAnimals = () => game.modules.get("wodx-creation")?.active ? game.modules.get("wodx-creation").api?.animals : null;
    const beastLink = (actor, tgt, p) => !!tgt && /^animalism$/i.test(p?.d ?? "") && !!creationAnimals()?.ownBeast?.(actor, tgt);
    const immune = (tgt, p) => !!tgt?.flags?.["wodx-creation"]?.vozhd && /^(animalism|dominate|presence)$/i.test(p?.d ?? "");
    async function shareSenses(beast) {
        const tok = (canvas?.tokens?.placeables ?? []).find(t => t.actor?.id === beast.id);
        if (!tok || !tok.isOwner) return;
        tok.control({ releaseOthers: true });
        await canvas.animatePan?.({ x: tok.center.x, y: tok.center.y, duration: 600 });
    }
    async function beckonOwn(actor) {
        const me = (canvas?.tokens?.placeables ?? []).find(t => t.actor?.id === actor.id);
        if (!me) return [];
        const g = canvas.grid.size, came = [];
        const mine = (canvas.tokens.placeables ?? []).filter(t => t !== me && t.isOwner && creationAnimals()?.ownBeast?.(actor, t.actor));
        for (const [i, t] of mine.entries()) {
            const dx = [1, -1, 0, 0, 1, -1, 1, -1][i % 8], dy = [0, 0, 1, -1, 1, 1, -1, -1][i % 8];
            await t.document.update({ x: me.document.x + dx * g, y: me.document.y + dy * g });
            came.push(t.name);
        }
        return came;
    }

    /** The clan written on the sheet (a custom clan's name, or the system's clan key). */
    const clanTextOf = a => String(a?.system?.clan === "custom" ? a?.system?.custom?.clan ?? "" : a?.system?.clan ?? "");

    async function useDiscipline(actor) {
        if (LIM.refuseIdle(actor)) return null; // B6156: asleep for the day or out cold
        if (!DATA.disc) return ctx.notify("The Discipline library didn't load.");
        const sheet = sheetDisciplines(actor);
        const era = (() => { try { return game.modules.get("wodx-chronicle")?.api?.eras?.activeEra?.()?.profile?.id ?? null; } catch (e) { return null; } })();
        const lib = K.librarySet(DATA.disc.powers, DATA.v20?.powers, { darkAges: era === "dark-ages" || era === "long-night", v20Names: new Set(Object.keys(PK.LINE_KEYWORDS.v20 ?? {})) });
        const list = K.powersFor(lib, sheet);
        if (!list.length) return ctx.notify(`${actor.name} has no Discipline dots the library knows (${sheet.map(s => s.name).join(", ") || "none on the sheet"}).`);
        let tgt = [...(game.user.targets ?? [])][0]?.actor ?? null;
        const rows = list.map(p => [p.id, `${p.d} ${"•".repeat(Math.min(5, p.l))}${p.l > 5 ? ` (${p.l})` : ""}: ${p.n}${p.elder ? " (elder)" : p.passive ? " (passive)" : ""}`]);
        const b = ctx.blood(actor);
        const content = `<form class="wodx-disc"><p><b>${esc(actor.name)}</b>: blood ${b.value}/${b.max}, ${b.perTurn} a turn${tgt ? `<span class="wodx-hdr-tgt">; target <b>${esc(tgt.name)}</b></span>` : ""}</p>
          <div class="form-group"><label>Power</label>${searchBox("select[name=power]", "Search powers…", "Search powers")}<select name="power" data-fixed>${rows.map(([v, l], i) => `<option value="${v}" ${i === 0 ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></div>
          <div class="wodx-disc-info vta-note"></div>
          <div class="form-group wodx-disc-attr" style="display:none"><label>Activation Attribute (the page names it)</label><select name="attr" data-fixed>${K.ATTRS.map(a => `<option value="${a}">${lab(a)}</option>`).join("")}</select></div>
          <div class="form-group"><label>Difficulty</label><input type="number" name="diff" value="6" min="2" max="10"/></div>
          <div class="form-group"><label>Blood / Willpower to spend</label><input type="number" name="blood" value="0" min="0" style="width:4em"/> <input type="number" name="wp" value="0" min="0" style="width:4em"/></div>
          <div class="form-group"><label>Bonus dice</label><input type="number" name="bonus" value="0"/></div>
          <div class="form-group"><label><input type="checkbox" name="specialty"/> Specialty applies</label></div>
          ${/ramanga/i.test(clanTextOf(actor)) ? `<div class="form-group"><label><input type="checkbox" name="piece"/> Holds a piece of the victim (hair, a nail, blood): no Ramanga +1 on Presence or Aizina (V20 Dark Ages p. 98)</label></div>` : ""}</form>`;
        const describe = root => {
            const p = list.find(x => x.id === root.querySelector("[name=power]").value);
            const box = root.querySelector(".wodx-disc-info");
            if (!p) { box.textContent = ""; return; }
            const c = K.discCost(p.c);
            let d = K.discDifficulty(p.diff, { t: targetTraits(tgt), own: { willpower: traitValue(actor, "willpower") } });
            // B5132: Animalism on one's own animal ghoul is one easier
            const own = beastLink(actor, tgt, p);
            if (own && d !== null) d = Math.max(2, d - 1);
            if (d !== null) root.querySelector("[name=diff]").value = d;
            root.querySelector("[name=blood]").value = c.optional ? 0 : c.blood;
            root.querySelector("[name=wp]").value = c.willpower;
            root.querySelector(".wodx-disc-attr").style.display = /attr/.test(p.r ?? "") ? "" : "none";
            const costTxt = [c.blood && `${c.blood} blood${c.optional ? " (optional)" : ""}`, c.willpower && `${c.willpower} Willpower`, c.variable && "blood as needed"].filter(Boolean).join(", ") || "none";
            const costNote = p.cWhen ? ` (${p.cWhen})` : "";
            const roll = p.r ? `roll ${esc(poolOf(actor, p.r, root.querySelector("[name=attr]").value).label)}` : "no roll";
            box.innerHTML = `<b>${esc(p.n)}</b> (${esc(p.d)} ${p.l}) · cost ${esc(costTxt)}${esc(costNote)} · ${roll} · ${esc(K.DURATION_TEXT[p.t] ?? p.t ?? "")} · ${p.book ?? "VtDA20"} p. ${p.p ?? "?"}<br>${esc(p.e)}${p.lesser && DATA.disc?.rules?.lesser?.[p.d] ? `<br><i>${esc(DATA.disc.rules.lesser[p.d])}</i>` : ""}${p.xp ? `<br><i>A combination: learned for ${p.xp} experience (${esc(p.book ?? "")} p. ${p.p}); the Storyteller takes it.</i>` : ""}`
                + (d === null && p.diff && p.diff !== "var" ? `<br><i>Difficulty from the target (${esc(String(p.diff).replace("t:", ""))}): target a token or set it.</i>` : "")
                + (p.diff === "var" ? "<br><i>The difficulty depends on the situation (see the page).</i>" : "")
                + (own ? `<br><i>${esc(tgt.name)} is ${esc(actor.name)}'s own ghoul: one easier${SUBSUME.test(p.n) ? ", and no roll is needed to share its senses" : ""}.</i>` : "")
                + (immune(tgt, p) ? `<br><i>${esc(tgt.name)} is a vozhd: Animalism, Dominate and Presence have no hold on it (V20 p. 502).</i>` : "");
        };
        return dialog(`Use a Discipline: ${actor.name}`, content, "Use", async fd => {
            const p = list.find(x => x.id === fd.power);
            if (!p) return null;
            // B4921: a power the books (or the house rule) say is used up is refused before anything is spent
            const lim = await LIM.gate(actor, { name: p.n, disc: p.d, level: p.l });
            if (!lim) return null;
            const spendB = Math.max(0, n(fd.blood)), spendW = Math.max(0, n(fd.wp));
            const bb = ctx.blood(actor);
            if (spendB > bb.value) return ctx.notify(`${actor.name} has only ${bb.value} blood.`);
            const notes = [];
            if (spendB > bb.perTurn) notes.push(`more than ${bb.perTurn} blood a turn: ${Math.ceil(spendB / bb.perTurn)} turns`);
            if (spendW && !(await spendWillpower(actor, spendW))) return null;
            if (spendB) { const ch = await ctx.changeBlood(actor, -spendB, { sorcery: K.ECHIDNA_SORCERY.test(String(p.d ?? "")) }); notes.push(`blood ${ch.before} → ${ch.after}`); }
            if (spendW) notes.push(`${spendW} Willpower`);
            let body = notes.length ? `<div class="vta-parts">${notes.map(esc).join(" · ")}</div>` : "";
            const rolls = [];
            let successes = 1;
            const tgtNow = [...(game.user.targets ?? [])][0]?.actor ?? tgt;
            const link = beastLink(actor, tgtNow, p);
            if (immune(tgtNow, p)) {
                body += `<div class="vta-warn">${esc(tgtNow.name)} is a vozhd: ${esc(p.d)} has no hold on it (V20 p. 502).</div>`;
                return post(actor, `${actor.name}: ${esc(p.n)}`, body, rolls);
            }
            // B7111: Dominate fails on a Dark Ages fae whose Day or Night is at least the power's level (Dark Ages: Fae p. 181)
            const faeT = tgtNow && tgtNow !== actor ? tgtNow.getFlag?.(MOD, "daFae") : null;
            if (/^dominate$/i.test(String(p.d ?? "").trim()) && faeT?.origin && faeT.system !== "c20" && FDR.mindShield(faeT.dominions ?? {}, p.l)) {
                body += `<div class="vta-warn">${esc(tgtNow.name)}'s Day or Night stands at ${Math.max(n(faeT.dominions?.day), n(faeT.dominions?.night))}: Dominate ${n(p.l)} slides off the fae mind (Dark Ages: Fae p. 181).</div>`;
                return post(actor, `${actor.name}: ${esc(p.n)}`, body, rolls);
            }
            if (link && SUBSUME.test(p.n)) {
                // B5132: one's own beast needs no roll beyond the cost, and the player sees through its eyes
                body += `<div class="vta-note">${esc(tgtNow.name)} is ${esc(actor.name)}'s own ghoul: no roll is needed. The map now shows what it sees.</div>`;
                await shareSenses(tgtNow);
            } else if (p.r && !p.passive) {
                const pool = poolOf(actor, p.r, fd.attr);
                // The target's Iron Will or Magic Resistance makes a mind power or magic harder (V20 pp. 485, 493)
                const target = [...(game.user.targets ?? [])][0]?.actor ?? null;
                // A copy: resistMods can hand back its frozen NONE, which the bloodline step below adds to
                const rm = { diff: 0, parts: [], ...(target && target !== actor ? TH.resistMods(target, TH.powerTags(p.d), actor) : {}) };
                // B7661: the Ramanga's weakness on Presence and Aizina used on others (V20 Dark Ages p. 98)
                const bl = K.bloodlinePowerDiff(clanTextOf(actor), p.d, { onOther: !!target && target !== actor, piece: !!fd.piece });
                if (bl.diff) { rm.diff = n(rm.diff) + bl.diff; rm.parts = [...(rm.parts ?? []), bl.part]; }
                // B7665: the Thirteenth Generation Flaw (V20 Dark Ages p. 426)
                const fl = K.flawPowerDiff([...(actor.items ?? [])].filter(i => i.type === "Feature" && i.system?.type === "wod.types.flaw").map(i => i.name));
                if (fl.diff) { rm.diff = n(rm.diff) + fl.diff; rm.parts = [...(rm.parts ?? []), fl.part]; }
                // B7671: a Malkavian Order's rite of the night (V20 Dark Ages p. 444)
                const mr = riteOf(actor), md = mr ? K.malkRiteDiscDiff(p.d, mr) : 0;
                if (md) { rm.diff = n(rm.diff) + md; rm.parts = [...(rm.parts ?? []), `${K.MALK_RITES[mr].name} ${md > 0 ? "+" : ""}${md}`]; }
                const r = await rollPool(Math.max(0, pool.dice + n(fd.bonus)), n(fd.diff) + rm.diff + lim.diff, { specialty: fd.specialty });
                rolls.push(r.roll);
                successes = r.botch ? 0 : r.successes;
                body += rollBlock(pool.label, r, [...(n(fd.bonus) ? [`bonus ${fd.bonus}`] : []), ...rm.parts, ...(lim.diff ? [(lim.label || `Drained +${lim.diff}`)] : [])], fd.specialty);
                if (r.botch) body += `<div class="vta-warn">Botch: the power turns on its user or fails badly (see the page).</div>`;
                // B7697: a botched Dark Thaumaturgy power costs a permanent Willpower point (Dark Ages Companion (2002) p. 105)
                if (r.botch && K.darkBotchCost(p) && actor.isOwner) {
                    const wp = n(actor.system?.advantages?.willpower?.permanent);
                    if (wp > 0) {
                        await actor.update({ "system.advantages.willpower.permanent": wp - 1, "system.advantages.willpower.temporary": Math.min(n(actor.system?.advantages?.willpower?.temporary), wp - 1) });
                        body += `<div class="vta-warn">${esc(actor.name)} loses a point of permanent Willpower (${wp} → ${wp - 1}), and something from below may take notice.</div>`;
                    }
                }
            }
            body += `<div class="vta-note">${esc(p.e)} <span class="wodx-quiet">(${p.book ?? "VtDA20"} p. ${p.p ?? "?"})</span></div>`;
            // B7662: a lesser path's one rule for all its levels (V20 Dark Ages p. 297)
            if (p.lesser && DATA.disc?.rules?.lesser?.[p.d]) body += `<div class="vta-note wodx-quiet">${esc(DATA.disc.rules.lesser[p.d])}</div>`;
            // B7697: the Dark Ages Companion's rule for its infernal powers (DAC 2002 pp. 105-109)
            for (const note of K.darkNotes(p, DATA.disc?.rules?.dark)) body += `<div class="vta-note wodx-quiet">${esc(note)}</div>`;
            // Path magic: what the successes do goes on the effects card (V20 Dark Ages pp. 275-302)
            let fx = null;
            // B6855: any power with a path spec takes it, rolled or not (a no-roll power counts one success)
            if ((PE.isPath(p.d) || PE.PATH_EFFECTS[p.id]) && successes > 0 && (p.r || PE.PATH_EFFECTS[p.id]) && EF.isOn()) { fx = EF.pathPlan(actor, p, successes); body += fx.html; }
            const dur = successes > 0 && !PE.PATH_EFFECTS[p.id] ? K.discDuration(p.t, successes) : null;
            if (dur && chronicle()?.applyTimed && actor.isOwner) {
                await chronicle().applyTimed(actor, { name: p.n, img: "icons/svg/aura.svg", description: p.e, duration: dur, source: `${p.book ?? "VtDA20"} p. ${p.p}`, key: `disc-${p.id}`,
                    // B6034: Obfuscate sets the Obfuscated condition, which Senses and targeting read
                    ...(/obfuscate/i.test(String(p.d ?? "")) ? { condition: "obfuscated" } : {}) });
                body += `<div class="vta-note">Shown on the token until it ends (${esc(K.DURATION_TEXT[p.t] ?? "")}).</div>`;
            }
            // The Forgetful Mind on a witness: the Masquerade ledger marks them as made to forget
            if (/forgetful mind/i.test(p.n) && tgt && successes > 0) {
                const marked = await setWitnessState(tgt, "forgot", actor.name);
                if (marked) body += `<div class="vta-note">Masquerade: ${esc(tgt.name)} marked as made to forget (${marked} record${marked === 1 ? "" : "s"}).</div>`;
            }
            // B3565: Aura Perception shows the black veins of a diablerist (V20 p. 294)
            if (/aura perception/i.test(p.n) && tgt && successes > 0) body += ctx.api().debtsMarks?.()?.auraNote?.(tgt) ?? "";
            // B5132: The Beckoning reaches one's own animal ghouls first: they come to the caller's side
            if (/beckoning/i.test(p.n) && successes > 0) { const came = await beckonOwn(actor); if (came.length) body += `<div class="vta-note">First to come: ${came.map(esc).join(", ")}.</div>`; }
            // Any other Discipline: its keywords on the effects card (Traits With Teeth step 4)
            // A power with no roll counts one success (B3751)
            // B6853: a passive power picked here turns on for its time
            if (!fx && successes > 0 && EF.isOn()) {
                const pp = EF.powerPlan(actor, { set: /^V20/.test(p.book ?? "") ? "v20" : "disc", id: /^V20/.test(p.book ?? "") ? p.kw : p.id, name: p.n, line: "v20", successes, source: `${p.book ?? "VtDA20"} p. ${p.p ?? "?"}`, noRoll: !p.r, world: /^V20/.test(p.book ?? "") ? "Vampire (V20)" : "Vampire (Dark Ages)" });
                if (pp.items.length || pp.skipped.length) { fx = pp; body += pp.html; }
            }
            const fxItems = (fx?.items ?? []).filter(x => x.route !== "off" && x.route !== "st");
            // Who could see it, if the power showed (3.42.0): the Storyteller judges whether it did
            if (!p.passive && setting("witnessAsk")) revealed(actor, { event: `used ${p.n}`, ask: true }).catch(e => console.error("WoDX |", e));
            // B7633: Dominate or Presence worked on a mortal: a Road that counts it asks (the Path of Breath, level 10)
            if (successes > 0 && tgtNow && tgtNow !== actor && /^(dominate|presence)$/i.test(String(p.d ?? "").trim()) && ["mortal", "hunter"].includes(P.detectProfile(tgtNow))) {
                const sp = await sinPrompt(actor, "mindMortal", `${p.n} on ${tgtNow.name}, a mortal`);
                if (sp?.html) body += sp.html;
            }
            // B7663: Auspex can drown the senses or show a glimpse of what is coming (V20 Dark Ages pp. 194-195)
            if (/^auspex$/i.test(String(p.d ?? "").trim())) body += `<div class="vta-note">${kbtn("overstim", actor, "Overstimulated? Roll Willpower")} ${kbtn("revelation", actor, "Sudden revelation (Storyteller)")}</div>`;
            await lim.done({ successes });
            return post(actor, `${actor.name}: ${esc(p.n)}`, body, rolls, fxItems.length ? { kind: "effects", caster: actor.name, items: fxItems } : undefined);
        }, { width: 540, render: root => { LIM.decorate(root, { actor, powerOf: v => { const q = list.find(x => x.id === v); return q && { name: q.n, disc: q.d, level: q.l }; } }); describe(root); root.querySelector("[name=power]")?.addEventListener("change", () => describe(root)); root.querySelector("[name=attr]")?.addEventListener("change", () => describe(root));
            aim(root, { actor, lib: "disc", power: r => list.find(x => x.id === r.querySelector("[name=power]")?.value), onPick: a => { tgt = a; describe(root); } }); } });
    }

    /* ---------------- Auspex: overstimulation and sudden revelations (B7663) ---------------- */
    function auspexDots(actor) {
        return sheetDisciplines(actor).filter(s => /^auspex$/i.test(String(s.name ?? "").trim())).reduce((m, s) => Math.max(m, n(s.value)), 0);
    }
    async function overstimulate(actor) {
        const wp = traitValue(actor, "willpower");
        const content = `<form><p>Something beautiful, horrible or sudden pulls at ${esc(actor.name)}'s heightened senses (V20 Dark Ages p. 195).
          Willpower ${wp}, difficulty 4 and up by how strong it is.</p>
          <div class="form-group"><label>How strong (adds to 4)</label><input type="number" name="intensity" value="0" min="0" max="6"/></div></form>`;
        return dialog(`Overstimulation: ${actor.name}`, content, "Roll", async fd => {
            const o = K.overstimulation({ willpower: wp, intensity: fd.intensity });
            const r = await rollPool(wp, o.diff);
            let body = rollBlock("Willpower", r, [`difficulty ${o.diff}`]);
            if (r.successes > 0 && !r.botch) body += `<div class="vta-big good">${esc(actor.name)} keeps focus.</div>`;
            else {
                body += `<div class="vta-big bad">Overstimulated: -${o.penalty} dice on anything but the stimulus for ${o.turns} turn${o.turns === 1 ? "" : "s"}.</div>`;
                if (chronicle()?.applyTimed && actor.isOwner) await chronicle().applyTimed(actor, { name: "Overstimulated", img: "icons/svg/daze.svg",
                    description: `-${o.penalty} dice on actions outside the stimulus (V20 Dark Ages p. 195)`, duration: { kind: "rounds", rounds: o.turns }, source: "V20 Dark Ages p. 195", key: "auspex-overstim" });
            }
            return post(actor, `${actor.name}: overstimulation`, body, [r.roll].filter(Boolean));
        });
    }
    async function suddenRevelation(actor) {
        const dots = auspexDots(actor);
        const content = `<form><p>Rolled in secret: ${esc(actor.name)}'s Auspex, ${dots} dice (V20 Dark Ages p. 194). 4 is a robber behind the door;
          9 is a plot that will take decades to unravel. Give what comes as a small sensory detail or a gut feeling.</p>
          <div class="form-group"><label>Difficulty</label><input type="number" name="diff" value="6" min="4" max="9"/></div>
          <div class="form-group"><label>The glimpse (optional, for the Storyteller's note)</label><input type="text" name="what" value=""/></div></form>`;
        return dialog(`Sudden revelation: ${actor.name}`, content, "Roll", async fd => {
            const d = K.revelationDiff(fd.diff);
            const r = await rollPool(dots, d);
            const got = r.botch ? 0 : r.successes;
            const body = rollBlock("Auspex", r, [`difficulty ${d}`]) + `<div class="vta-big ${got ? "good" : ""}">${got ? `A glimpse comes${fd.what ? `: ${esc(fd.what)}` : ""}.` : "Nothing comes."}</div>`;
            return ChatMessage.create({ content: `<div class="vta-card"><h3>${esc(actor.name)}: sudden revelation</h3>${body}</div>`, whisper: gmIds(), speaker: { alias: "WoDX" }, rolls: [r.roll].filter(Boolean) });
        });
    }

    /* ---------------- The Malkavian Orders' rites (B7671, V20 Dark Ages p. 444) ---------------- */
    const riteOf = actor => [...(actor?.effects ?? [])].map(e => e.getFlag?.(MOD, "malkRite")).find(Boolean) ?? null;
    async function malkRite(actor) {
        const R0 = K.MALK_RITES;
        const content = `<form><p>The Orders of Mystery (V20 Dark Ages p. 444): an hour of study, or of pain and ecstasy, and a Willpower point.
          The rite holds for the night.</p>
          <div class="form-group"><label>Rite</label><select name="rite" data-fixed>
            <option value="enigmas">${esc(R0.enigmas.name)} (Ordo Aenigmatis): Perception + Enigmas at 8; main Derangement set aside, +3 dice on Enigmas, Auspex and Dementation one harder</option>
            <option value="ecstasy">${esc(R0.ecstasy.name)} (Ordo Ecstasis): Willpower at 6; Auspex and Dementation one easier, no Willpower to set a Derangement aside</option>
          </select></div></form>`;
        return dialog(`Rite of the Orders: ${actor.name}`, content, "Roll", async fd => {
            const rite = R0[fd.rite] ? fd.rite : "enigmas", R = R0[rite];
            if (!(await spendWillpower(actor, 1))) return ctx.notify(`${actor.name} has no Willpower to spend.`);
            const dice = rite === "enigmas" ? attr(actor, "perception") + abilityDots(actor, "enigmas") : traitValue(actor, "willpower");
            const r = await rollPool(dice, R.diff);
            let body = rollBlock(rite === "enigmas" ? "Perception + Enigmas" : "Willpower", r, [`difficulty ${R.diff}${R.house ? " (house reading)" : ""}`, "1 Willpower spent"]);
            if (r.successes > 0 && !r.botch) {
                const text = rite === "enigmas" ? "Main Derangement set aside for the night; +3 dice on Enigmas rolls; Auspex and Dementation +1 difficulty."
                    : "Auspex and Dementation -1 difficulty for the night; no Willpower may be spent to set a Derangement aside.";
                body += `<div class="vta-big good">${esc(R.name)}: ${esc(text)}</div>`;
                if (chronicle()?.applyTimed && actor.isOwner) {
                    const e = await chronicle().applyTimed(actor, { name: R.name, img: "icons/svg/eye.svg", description: text, duration: { kind: "night" }, source: "V20 Dark Ages p. 444", key: "malk-rite" });
                    await e?.setFlag?.(MOD, "malkRite", rite);
                }
            } else body += `<div class="vta-big bad">The rite does not take hold.</div>`;
            return post(actor, `${actor.name}: ${esc(R.name)}`, body, [r.roll].filter(Boolean));
        });
    }

    /* B7670: a Warrior of Glycon offered power or a convert (V20 Dark Ages p. 450) */
    async function glyconCheck(actor) {
        if (!K.isGlycon(clanTextOf(actor))) return ctx.notify(`${actor.name} is not a Warrior of Glycon.`);
        const wp = traitValue(actor, "willpower");
        const r = await rollPool(wp, K.GLYCON_DIFF);
        const held = r.successes > 0 && !r.botch;
        const body = rollBlock("Willpower", r, [`difficulty ${K.GLYCON_DIFF}`]) + `<div class="vta-big ${held ? "good" : "bad"}">${held
            ? `${esc(actor.name)} weighs the chance and keeps their head.`
            : `${esc(actor.name)} goes after the power or the convert, to the exclusion of all else.`}</div><div class="vta-note">A surrender offered must be taken (usually by a Blood Oath), lest a convert be lost.</div>`;
        return post(actor, `${actor.name}: power within reach`, body, [r.roll].filter(Boolean));
    }

    /* ---------------- Thaumaturgy and Necromancy rituals (B3753) ---------------- */
    // Intelligence + Occult at the ritual's level + 3, at most 9 (V20 p. 230; V20 Dark Ages p. 302); five minutes a level.
    async function castRitual(actor) {
        const era = (() => { try { return game.modules.get("wodx-chronicle")?.api?.eras?.activeEra?.()?.profile?.id ?? null; } catch (e) { return null; } })();
        const set = era === "dark-ages" || era === "long-night" ? "v20da" : "v20";
        const list = BR.BOOK_RITUALS[set].list;
        const dice = ctx.attr(actor, "intelligence") + n(ctx.findAbility?.(actor, "occult")?.value);
        const content = `<form><p><b>${esc(actor.name)}</b>: Intelligence + Occult, ${dice} dice. The difficulty is the ritual's level + 3 (at most 9).</p>
          <div class="form-group"><label>Ritual</label>${searchBox("select[name=rit]", "Search rituals…", "Search rituals")}<select name="rit">${BR.ritualOptions([set], esc)}</select></div>
          <div class="wodx-ritual-info wodx-quiet"></div>
          <div class="form-group"><label>Difficulty</label><input type="number" name="diff" min="2" max="10" value="4"/></div>
          <div class="form-group"><label>Blood to spend</label><input type="number" name="blood" min="0" value="0"/></div>
          ${/gargoyle/i.test(clanTextOf(actor)) ? `<div class="form-group wodx-garg-rit"><label><input type="checkbox" name="enchanted"/> Enchanted into this Gargoyle: no roll, 1 blood, lasts the scene (V20 Dark Ages p. 309)</label></div>` : ""}
          <div class="form-group"><label><input type="checkbox" name="advance"/> Move the clock (five minutes a level)</label></div></form>`;
        const pick = root => { const [s, i] = String(root.querySelector("[name=rit]")?.value ?? "").split(":"); return { s, r: BR.BOOK_RITUALS[s]?.list?.[n(i)] }; };
        const describe = root => {
            const { s, r } = pick(root); if (!r) return;
            root.querySelector("[name=diff]").value = Math.min(9, BR.ritualLevel(r) + 3);
            const b = /(\d+) blood/.exec(r.takes ?? ""); root.querySelector("[name=blood]").value = b ? b[1] : 0;
            root.querySelector(".wodx-ritual-info").textContent = `${r.g}, level ${r.lvl}; takes ${r.takes}; on ${r.who}.${r.gargoyle ? " A Gargoyle Ritual." : ""} ${BR.ritualNote(s, r)}`;
            const g = root.querySelector(".wodx-garg-rit"); if (g) g.style.display = r.gargoyle ? "" : "none";
        };
        return dialog(`Cast a ritual: ${actor.name}`, content, "Cast", async fd => {
            const [s, i] = String(fd.rit ?? "").split(":"); const r = BR.BOOK_RITUALS[s]?.list?.[n(i)];
            if (!r) return null;
            // B7662: a Gargoyle Ritual enchanted into a Gargoyle wakes for one blood, with no roll, for the scene (V20 Dark Ages p. 309)
            const garg = fd.enchanted ? K.gargoyleRitual(clanTextOf(actor), r) : null;
            if (garg && !garg.ok) return ctx.notify(`${actor.name}: ${garg.why}.`);
            const spendB = garg ? Math.max(1, n(fd.blood)) : Math.max(0, n(fd.blood)), bb = ctx.blood(actor);
            if (spendB > bb.value) return ctx.notify(`${actor.name} has only ${bb.value} blood.`);
            let body = "";
            if (spendB) { const ch = await ctx.changeBlood(actor, -spendB, { sorcery: true }); body += `<div class="vta-parts">blood ${ch.before} → ${ch.after}</div>`; }
            if (garg) {
                body += `<div class="vta-big good">${esc(r.n)}: woken in the Gargoyle's own stone, with no roll. It lasts the scene or until dismissed (V20 Dark Ages p. 309).</div>`;
                body += `<div class="vta-note">${esc(BR.ritualNote(s, r))}</div>`;
                let gx = [];
                if (EF.isOn()) { const pp = EF.ritualPlan(actor, r, 1, `${BR.ritualBook(s, r)} ${r.page}`, `Rituals (${BR.ritualBook(s, r)})`); body += pp.html; gx = pp.items.filter(x => x.route !== "off" && x.route !== "st"); }
                return post(actor, `${actor.name}: ${esc(r.n)}`, body, [], gx.length ? { kind: "effects", caster: actor.name, items: gx } : undefined);
            }
            const rr = await rollPool(dice, Math.max(2, Math.min(10, n(fd.diff))));
            body += rollBlock("Intelligence + Occult", rr, [`level ${r.lvl}`]);
            const got = rr.botch ? 0 : rr.successes;
            body += rr.botch ? `<div class="vta-big bad">${esc(r.n)}: a botch; the Storyteller says what goes wrong.</div>` : got ? `<div class="vta-big good">${esc(r.n)}: it takes (${got} success${got === 1 ? "" : "es"}).</div>` : `<div class="vta-big">${esc(r.n)} fails.</div>`;
            body += `<div class="vta-note">${esc(BR.ritualNote(s, r))}</div>`;
            let fxItems = [];
            if (got && EF.isOn()) {
                const pp = EF.ritualPlan(actor, r, got, `${BR.ritualBook(s, r)} ${r.page}`, `Rituals (${BR.ritualBook(s, r)})`);
                body += pp.html; fxItems = pp.items.filter(x => x.route !== "off" && x.route !== "st");
            }
            if (fd.advance) body += await spendTime(actor, 300 * BR.ritualLevel(r), "a ritual");
            return post(actor, `${actor.name}: ${esc(r.n)}`, body, [rr.roll].filter(Boolean), fxItems.length ? { kind: "effects", caster: actor.name, items: fxItems } : undefined);
        }, { width: 540, render: root => { describe(root); root.querySelector("[name=rit]")?.addEventListener("change", () => describe(root)); aim(root, { actor }); } });
    }

    /* ---------------- Roads ---------------- */

    function hierarchyTable(found, rating) {
        const h = K.hierarchyOf(found);
        if (!h) return `<p class="vta-note">${esc(found?.road?.note ?? "No hierarchy recorded: read the page.")}</p>`;
        return `<table class="vta-table"><tr><th>Rating</th><th>Sin (WoDX summary)</th></tr>${h.map((s, i) => `<tr${10 - i === rating ? ' class="vta-here"' : ""}><td>${10 - i}</td><td>${esc(s)}</td></tr>`).join("")}</table>`;
    }

    async function setRoad(actor) {
        if (!DATA.roads) return ctx.notify("The Roads data didn't load.");
        const cur = roadOf(actor);
        // B8047 (#2480): the Storyteller sets a Road; a player reads their own Road, its sins and how to keep it
        if (!game.user.isGM) return showRoad(actor, cur);
        const opts = [];
        for (const [k, r] of Object.entries(DATA.roads.roads)) {
            opts.push([`${k}|`, r.name]);
            for (const p of r.paths) opts.push([`${k}|${p.name}`, `${r.name}: ${p.name}`]);
        }
        const sel = cur ? `${cur.key}|${cur.path?.name ?? ""}` : "";
        const rating = n(actor.system?.advantages?.path?.permanent);
        const content = `<form><p><b>${esc(actor.name)}</b>: ${esc(cur ? `${cur.road.name}${cur.path ? `, ${cur.path.name}` : ""}` : "no Road recognized")} ${rating}</p>
          <div class="form-group"><label>Road and Path</label>${searchBox("select[name=road]", "Search Roads…", "Search Roads")}<select name="road" data-fixed>${opts.map(([v, l]) => `<option value="${esc(v)}" ${v === sel ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></div>
          <div class="form-group"><label><input type="checkbox" name="writeSheet" checked/> Write the Road's name on the sheet</label></div>
          <div class="wodx-road-info"></div></form>`;
        const show = root => {
            const [k, path] = root.querySelector("[name=road]").value.split("|");
            const r = DATA.roads.roads[k];
            const found = { key: k, road: r, path: r?.paths.find(p => p.name === path) ?? null };
            const vs = found.path?.virtues ?? r?.virtues ?? [];
            root.querySelector(".wodx-road-info").innerHTML = r ? `<p class="vta-note"><b>Aura:</b> ${esc(found.path?.aura ?? r.aura)}${(found.path?.auraOn ?? r.auraOn) ? ` (on ${esc(found.path?.auraOn ?? r.auraOn)})` : ""} · <b>Virtues:</b> ${vs.map(v => DATA.roads.virtueLabels[v]).join(" and ")} and Courage · ${esc(found.path?.book ?? r.book ?? "VtDA20")} p. ${found.path?.p ?? r.p}</p>${found.path?.house ?? r.house ? `<p class="vta-note wodx-quiet">${esc(found.path?.house ?? r.house)}.</p>` : ""}${hierarchyTable(found, rating)}` : "";
        };
        return dialog(`Road: ${actor.name}`, content, "Save", async fd => {
            const [k, path] = String(fd.road).split("|");
            const r = DATA.roads.roads[k];
            if (!r) return null;
            const pa = r.paths.find(p => p.name === path);
            const vs = pa?.virtues ?? r.virtues;
            await ctx.setFlag(actor, "road", { key: k, path: path || null });
            // B8047 (#2481): the sheet shows path.custom only while path.label is "custom"
            if (fd.writeSheet) await updateActor(actor, roadSheetUpdate(path || r.name));
            await logEvent(actor, `Walks the ${path || r.name}.`, "road");
            return post(actor, `${actor.name}: ${esc(path || r.name)}`, `<div class="vta-note">Virtues: ${vs.map(v => DATA.roads.virtueLabels[v]).join(" and ")} and Courage. Aura: ${esc(pa?.aura ?? r.aura)}. Sin, frenzy and Rötschreck rolls now use these.</div>`);
        }, { width: 540, render: root => { show(root); root.querySelector("[name=road]").addEventListener("change", () => show(root)); } });
    }

    /** B8047 (#2480): a player's view of their Road: its Virtues, aura and sins in order, and what to do next. */
    async function showRoad(actor, cur) {
        const rating = n(actor.system?.advantages?.path?.permanent);
        const vs = cur ? (cur.path?.virtues ?? cur.road?.virtues ?? []) : [];
        const body = cur?.road
            ? `<p><b>${esc(cur.path ? `${cur.road.name}: ${cur.path.name}` : cur.road.name)}</b>, rating ${rating}.</p>
              <p class="vta-note"><b>Virtues:</b> ${vs.map(v => esc(DATA.roads.virtueLabels[v] ?? v)).join(" and ")} and Courage · <b>Aura:</b> ${esc(cur.path?.aura ?? cur.road.aura ?? "")}</p>
              <p class="vta-note">A sin at or below the rating asks for a Degeneration roll; a sin above it costs nothing. Acting by the Road when it is hard is how the rating is kept, and raising it costs experience at the Storyteller's word.</p>
              ${hierarchyTable(cur, rating)}`
            : `<p>${esc(actor.name)} walks no Road WoDX knows yet.</p>`;
        const DialogV2 = foundry.applications.api.DialogV2;
        return DialogV2.prompt({ classes: ["wodx", "wodx-dialog"], window: { title: `Road: ${actor.name}` }, position: { width: 540 }, rejectClose: false,
            content: `${body}<p class="wodx-quiet">Only the Storyteller can change a Road.</p>`, ok: { label: "Close" } });
    }

    /* ---------------- Prestation ---------------- */

    function ledger(kind, name, pages) {
        return { find: () => game.journal.find(x => x.getFlag?.(MOD, "kind") === kind),
            async ensure() {
                let j = this.find();
                if (!j) j = await JournalEntry.create({ name, flags: { [MOD]: { kind, entries: [] } }, ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER },
                    pages: pages.map((p, i) => ({ name: p, type: "text", sort: (i + 1) * 1000, text: { content: "<p></p>" } })) });
                return j;
            },
            entries() { return foundry.utils.deepClone(this.find()?.getFlag(MOD, "entries") ?? []); } };
    }
    const BOONJ = ledger("prestation", "WoDX Prestation", ["Outstanding", "Ledger"]);
    const MASQJ = ledger("masquerade", "WoDX Masquerade", ["Open breaches", "All records"]);

    async function writeBoons(entries) {
        const j = await BOONJ.ensure();
        await j.setFlag(MOD, "entries", entries);
        const bal = K.boonBalance(entries);
        const out = bal.length ? `<table><tr><th>Owes</th><th>To</th><th>Boons</th></tr>${bal.map(b => `<tr><td>${esc(b.from)}</td><td>${esc(b.to)}</td><td>${b.boons.map(k => esc(K.BOONS[k]?.label ?? k)).join(", ")}</td></tr>`).join("")}</table>` : "<p>No boons outstanding.</p>";
        const all = entries.length ? `<table><tr><th>When</th><th>Owes</th><th>To</th><th>Boon</th><th>For</th><th>Status</th></tr>${entries.map(e => `<tr><td>${esc(e.date)}</td><td>${esc(e.from)}</td><td>${esc(e.to)}</td><td>${esc(K.BOONS[e.kind]?.label ?? e.kind)}</td><td>${esc(e.for)}</td><td>${esc(e.status)}${e.settled ? ` (${esc(e.settled)})` : ""}</td></tr>`).join("")}</table>` : "<p></p>";
        await j.pages.getName("Outstanding")?.update({ "text.content": `<p class="wodx-quiet">Prestation: trivial, minor, major, blood and life boons (a WoDX house rule in the Dark Ages; the scale is the later Camarilla custom).</p>${out}` });
        await j.pages.getName("Ledger")?.update({ "text.content": all });
        return j;
    }

    async function boons(actor = null) {
        if (!game.user.isGM) return ctx.notify("The Storyteller keeps the prestation ledger.");
        const entries = BOONJ.entries();
        const names = [...new Set([...game.actors.filter(a => a.type !== "Group" && P.detectProfile(a) === "kindred").map(a => a.name), ...entries.flatMap(e => [e.from, e.to])])].sort();
        const open = entries.map((e, i) => [i, e]).filter(([, e]) => e.status === "owed");
        const tgt = [...(game.user.targets ?? [])][0]?.actor?.name ?? "";
        const dl = `<datalist id="wodx-boon-names">${names.map(x => `<option value="${esc(x)}">`).join("")}</datalist>`;
        const content = `<form>${dl}
          <fieldset><legend>Record a boon</legend>
            <div class="form-group"><label>Who owes</label><input type="text" name="from" list="wodx-boon-names" value="${esc(tgt)}"/></div>
            <div class="form-group"><label>To whom</label><input type="text" name="to" list="wodx-boon-names" value="${esc(actor?.name ?? "")}"/></div>
            <div class="form-group"><label>Boon</label><select name="kind">${Object.entries(K.BOONS).map(([k, b]) => `<option value="${k}" ${k === "minor" ? "selected" : ""}>${esc(b.label)}</option>`).join("")}</select></div>
            <div class="form-group"><label>For</label><input type="text" name="for" placeholder="what was done"/></div></fieldset>
          <fieldset><legend>Or settle one (${open.length} outstanding)</legend>
            ${open.length > 5 ? searchBox("select[name=settle]", "Search boons…", "Search boons") : ""}
            <div class="form-group"><select name="settle"><option value="">— none —</option>${open.map(([i, e]) => `<option value="${i}">${esc(e.from)} → ${esc(e.to)}: ${esc(K.BOONS[e.kind]?.label ?? e.kind)}${e.for ? ` (${esc(e.for)})` : ""}</option>`).join("")}</select></div>
            <div class="form-group"><label>How</label><select name="how"><option value="repaid">Repaid</option><option value="called">Called in and paid</option><option value="refused">Refused (a scandal)</option><option value="void">Void (one side destroyed)</option></select></div></fieldset></form>`;
        return dialog("Prestation", content, "Record", async fd => {
            const when = (await clockNow()).dateLabel;
            const list = BOONJ.entries();
            let text, who = [fd.from, fd.to];
            if (fd.settle !== "" && fd.settle !== undefined && list[n(fd.settle)]) {
                const e = list[n(fd.settle)];
                who = [e.from, e.to]; // a settled boon goes on the pages of the two it binds, not of the names left in the record fields
                e.status = fd.how; e.settled = when;
                text = `${e.from}'s ${K.BOONS[e.kind]?.label.toLowerCase() ?? "boon"} to ${e.to}: ${fd.how}.`;
                // B7633: refusing a boon owed is breaking one's word: the Roads that count it ask (Kings 2, the Prophet 7...)
                const debtor = fd.how === "refused" ? game.actors.getName(e.from) : null;
                if (debtor && P.detectProfile(debtor) === "kindred") { try { await sinPrompt(debtor, "wordBroken", `Refuses the ${K.BOONS[e.kind]?.label.toLowerCase() ?? "boon"} owed to ${e.to}`); } catch (err) { console.warn("WoDX | boon", err); } }
            } else {
                if (!fd.from || !fd.to) return ctx.notify("Name who owes and to whom.");
                list.push({ date: when, from: fd.from, to: fd.to, kind: fd.kind, for: fd.for || "", status: "owed" });
                text = `${fd.from} owes ${fd.to} a ${K.BOONS[fd.kind]?.label.toLowerCase()}${fd.for ? ` for ${fd.for}` : ""}.`;
            }
            await writeBoons(list);
            for (const nm of new Set(who)) { const a = game.actors.getName(nm); if (a) await logEvent(a, text, "boon"); }
            return ChatMessage.create({ content: `<div class="vta-card"><h3>Prestation</h3><p>${esc(text)}</p><p class="wodx-quiet">Journal: WoDX Prestation</p></div>`, whisper: gmIds(), speaker: { alias: "WoDX" }, flags: { [MOD]: { info: true } } });
        }, { width: 520 });
    }

    /* ---------------- Downtime and domain ---------------- */

    function groupsOf(actor) {
        return game.actors.filter(g => g.type === "Group" && (g.system?.roster ?? []).some(r => r.actorId === actor.id && !r.left));
    }
    function pooled(group, name) {
        const b = (group.system?.backgrounds ?? []).find(x => String(x.name).toLowerCase() === name.toLowerCase());
        return b ? Object.values(b.contributions ?? {}).reduce((s, v) => s + n(v), 0) : 0;
    }

    /** B5758: what a week on a Background brings, beyond the roll. Returns html. */
    async function downtimeDoes(actor, kind, total, dots, weeks, botched) {
        const ST = game.modules.get("wodx-storyteller")?.api;
        const out = [];
        if (kind === "resources" && total) {
            const M = ST?.upkeep?.money;
            if (M?.receive && M?.rules?.allowance) {
                const year = n(game.modules.get("wodx-chronicle")?.api?.eras?.currentYear?.());
                let region = "moravian"; try { region = game.settings.get("wodx-storyteller", "moneyRegion") || region; } catch (e) { /* default */ }
                // house reading: each success is a week of what the character's Resources bring in a month
                const amount = Math.round(total * M.rules.allowance(dots, year, region) / 4);
                const got = await M.receive(actor, amount, { note: "Drawn on resources (downtime)" });
                if (got?.amount) out.push(`Into the purse: ${M.rules.formatMoney ? M.rules.formatMoney(got.amount, M.rules.moneyFor?.(year, region)) : got.amount}.`);
            } else out.push("WoDX Storyteller's money is off: add it to the purse by hand.");
        }
        if (kind === "contacts" && total) {
            const R = ST?.rumours;
            const all = (R?.list?.() ?? []).filter(x => !x.ended && x.about !== actor.id);
            const picked = all.sort(() => Math.random() - 0.5).slice(0, total);
            if (picked.length) out.push(`The contacts bring word: ${picked.map(x => `“${x.text}”`).join("; ")}.`);
            else out.push("The contacts hear nothing worth passing on this week.");
        }
        if (kind === "influence" && total) {
            const list = BOONJ.entries(), when = (await clockNow()).dateLabel;
            list.push({ date: when, from: "the institution", to: actor.name, kind: total >= 3 ? "major" : "minor", for: `${total} favour${total === 1 ? "" : "s"} through Influence`, status: "owed" });
            await writeBoons(list);
            out.push(`${total} favour${total === 1 ? "" : "s"} owed by the institution, in the Prestation journal.`);
        }
        if (kind === "retainers" && total) {
            const L = game.modules.get("wodx-npc")?.api;
            const servants = game.actors.filter(a => (a.flags?.["wodx-npc"]?.serves ?? []).includes?.(actor.id));
            out.push(servants.length ? `The errand goes well for ${servants.map(a => a.name).join(", ")}: give them the errand in WoDX NPC's orders.` : "No retainers on the map serve this character yet.");
            if (servants.length && L?.orders?.open) { try { await L.orders.open(servants[0]); } catch (e) { /* the window is optional */ } }
        }
        if ((kind === "domain" || kind === "huntinggrounds") && !total) {
            const h = actor.getFlag(MOD, "haven"), scene = h?.sceneId ? game.scenes?.get?.(h.sceneId) : canvas?.scene;
            const herds = ST?.upkeep?.herds; // B6204: herds live under Storyteller api.upkeep
            if (herds?.feed && scene) { for (let w = 0; w < weeks; w++) await herds.feed({ scene, who: "a rival" }); out.push(`A rival hunts ${scene.name} while the domain slips: its herd thins.`); }
        }
        if (botched) {
            try { await ST?.rumours?.start?.({ text: `Someone has been asking questions about ${actor.name}'s affairs`, about: actor.id, truth: "half" }); out.push("A botch: word of it gets around (a rumour starts)."); } catch (e) { /* no rumours */ }
        }
        return out.length ? `<div class="vta-res">${out.map(esc).join("<br>")}</div>` : "";
    }

    async function downtime(actor) {
        const groups = groupsOf(actor);
        const rows = Object.entries(K.DOWNTIME).map(([k, d]) => {
            const own = ctx.background(actor, d.bg);
            const pools = groups.map(g => [g, pooled(g, d.bg)]).filter(([, v]) => v > 0);
            return { k, d, own, pools };
        });
        const content = `<form><p><b>${esc(actor.name)}</b>: a week of downtime on a Background. The pool is the Background's dots, your own or the coterie's.</p>
          <div class="form-group"><label>Action</label><select name="kind" data-fixed>${rows.map(r => `<option value="${r.k}">${esc(r.d.label)} (${esc(r.d.bg)} ${r.own}${r.pools.length ? `; pool ${r.pools.map(([g, v]) => `${esc(g.name)} ${v}`).join(", ")}` : ""})</option>`).join("")}</select></div>
          <div class="form-group"><label>Dots from</label><select name="from"><option value="own">Own sheet</option>${groups.map(g => `<option value="${g.id}">${esc(g.name)}'s pool</option>`).join("")}</select></div>
          <div class="form-group"><label>Difficulty</label><input type="number" name="diff" value="6"/></div>
          <div class="form-group"><label>Weeks</label><input type="number" name="weeks" value="1" min="1" max="12"/></div>
          <div class="form-group"><label><input type="checkbox" name="advance"/> Move the clock by the weeks (a player asks the Storyteller)</label></div>
          <p class="vta-note wodx-dt-note"></p></form>`;
        const sync = root => {
            const r = rows.find(x => x.k === root.querySelector("[name=kind]").value);
            if (!r) return;
            root.querySelector("[name=diff]").value = r.d.diff;
            root.querySelector(".wodx-dt-note").textContent = `${r.d.note} [WoDX]`;
        };
        return dialog(`Downtime: ${actor.name}`, content, "Roll", async fd => {
            const r = rows.find(x => x.k === fd.kind);
            const g = fd.from !== "own" ? game.actors.get(fd.from) : null;
            const dots = g ? pooled(g, r.d.bg) : r.own;
            if (!dots) return ctx.notify(`No ${r.d.bg} dots ${g ? `in ${g.name}'s pool` : "on the sheet"}.`);
            let body = "", rolls = [], total = 0;
            for (let w = 1; w <= Math.max(1, n(fd.weeks)); w++) {
                const rr = await rollPool(dots, fd.diff);
                rolls.push(rr.roll);
                body += rollBlock(`${r.d.bg}${g ? ` (${esc(g.name)})` : ""}${n(fd.weeks) > 1 ? `, week ${w}` : ""}`, rr);
                const res = K.downtimeResult(r.k, rr.successes, rr.botch);
                body += `<div class="vta-res ${res.ok ? "good" : "bad"}">${esc(res.text)}</div>`;
                if (res.ok) total += rr.successes;
                if (rr.botch) break;
            }
            body += `<div class="vta-note">${esc(r.d.note)} <span class="wodx-quiet">[WoDX]</span></div>`;
            if (r.k === "herd" && total && ctx.isVampire(actor)) {
                const ch = await ctx.changeBlood(actor, total);
                body += `<div class="vta-res good">Blood ${ch.before} → ${ch.after}</div>`;
            }
            // B5758: the other Backgrounds do what their note says
            try { body += await downtimeDoes(actor, r.k, total, dots, Math.max(1, n(fd.weeks)), body.includes("Botch")); } catch (e) { console.warn("WoDX | downtime", e); }
            if (fd.advance) body += await spendTime(actor, 7 * DAY * Math.max(1, n(fd.weeks)), "downtime");
            await logEvent(actor, `Downtime: ${r.d.label.toLowerCase()}, ${total} success${total === 1 ? "" : "es"}.`, "downtime");
            return post(actor, `${actor.name}: ${esc(r.d.label)}`, body, rolls);
        }, { render: root => { sync(root); root.querySelector("[name=kind]").addEventListener("change", () => sync(root)); } });
    }

    /* ---------------- Masquerade and witnesses ---------------- */

    async function writeMasq(entries) {
        const j = await MASQJ.ensure();
        await j.setFlag(MOD, "entries", entries);
        const row = e => `<tr><td>${esc(e.date)}</td><td>${esc(e.by)}</td><td>${esc(e.event)}</td><td>${e.witnesses.map(w => `${esc(w.name)}: ${esc(K.WITNESS_STATES[w.state] ?? w.state)}${w.note ? ` (${esc(w.note)})` : ""}`).join("<br>")}</td></tr>`;
        const head = "<tr><th>When</th><th>Who</th><th>What</th><th>Witnesses</th></tr>";
        const openE = entries.filter(e => e.witnesses.some(w => ["saw", "told"].includes(w.state)));
        await j.pages.getName("Open breaches")?.update({ "text.content": openE.length ? `<table>${head}${openE.map(row).join("")}</table>` : "<p>No witness is left who remembers.</p>" });
        await j.pages.getName("All records")?.update({ "text.content": entries.length ? `<table>${head}${entries.map(row).join("")}</table>` : "<p></p>" });
    }
    /** Record a breach: {by: actor, event: text, witnesses: [actors], secret?, place?} (GM; players' records go through the GM).
     *  Witnesses of another kind are startled, not breach witnesses; those who already know are left out (3.42.0). */
    async function recordBreach({ by, event, witnesses, secret = null, place = undefined }) {
        if (!witnesses?.length) return null;
        if (!game.user.isGM) { ctx.requestGM?.({ action: "kx", op: "breach", by: by?.uuid, event, witnesses: witnesses.map(w => w.uuid), secret }); return null; }
        const byActor = by?.documentName === "Actor" || by?.system ? by : null;
        const sec = secret ?? (byActor ? WR.secretOf(P.detectProfile(byActor)) : null) ?? "kindred";
        const sorted = WR.sortOnlookers(sec, witnesses.map(w => onlookerOf(w)));
        if (sorted.startled.length) await startledCard(byActor ?? by, sec, sorted.startled.map(o => o.actor), event);
        if (!sorted.breach.length) return null;
        const where = place === undefined ? placeOf(byActor?.getActiveTokens?.()[0]) : place;
        const mode = WR.placeMode(where);
        const list = MASQJ.entries();
        list.push({ id: foundry.utils.randomID(), date: (await clockNow()).dateLabel, by: by?.name ?? "?", byUuid: by?.uuid ?? null, event,
            witnesses: sorted.breach.map(o => ({ name: o.actor.name, uuid: o.actor.uuid, state: "saw" })), secret: sec, mode, spread: WR.spreads(mode) });
        await writeMasq(list);
        if (by) await logEvent(by, `Seen by ${sorted.breach.map(o => o.actor.name).join(", ")}: ${event}.`, "masquerade");
        // WoDX NPC (7d) follows a recorded breach as a rumour, unless the place keeps it (entry.spread false)
        Hooks.callAll("wodxBreach", { entry: list.at(-1), by: by?.uuid ? { uuid: by.uuid, name: by.name } : null });
        return list.at(-1);
    }
    /** A witness's state in every open record (e.g. made to forget). Returns how many records changed. */
    async function setWitnessState(witness, state, note = "") {
        if (!game.user.isGM) { ctx.requestGM?.({ action: "kx", op: "witness", uuid: witness.uuid, state, note }); return null; }
        const list = MASQJ.entries();
        let count = 0;
        for (const e of list) for (const w of e.witnesses) if ((w.uuid === witness.uuid || w.name === witness.name) && ["saw", "told"].includes(w.state)) { w.state = state; w.note = note; count++; }
        if (count) await writeMasq(list);
        return count;
    }

    async function masquerade(actor = null) {
        if (!game.user.isGM) return ctx.notify("The Storyteller keeps the records of who saw what.");
        // B6301: the same records serve every line; the window is named for the secret of the one who was seen
        const title = !actor || P.detectProfile(actor) === "kindred" ? "Masquerade" : "Witnesses";
        const list = MASQJ.entries();
        const targets = [...(game.user.targets ?? [])].map(t => t.actor).filter(Boolean);
        const open = [];
        list.forEach((e, i) => e.witnesses.forEach((w, j) => { if (["saw", "told"].includes(w.state)) open.push([`${i}:${j}`, `${w.name} saw ${e.by}: ${e.event}`]); }));
        const content = `<form>
          <fieldset><legend>Record what was seen</legend>
            <div class="form-group"><label>Who was seen</label><input type="text" name="by" value="${esc(actor?.name ?? "")}"/></div>
            <div class="form-group"><label>What</label><input type="text" name="event" placeholder="used a power in the open, changed shape, walked away from a killing blow…"/></div>
            <p class="vta-note">Witnesses: the targeted tokens (${targets.length ? targets.map(t => esc(t.name)).join(", ") : "none targeted"}).</p></fieldset>
          <fieldset><legend>Or update a witness (${open.length} still remember)</legend>
            ${open.length > 5 ? searchBox("select[name=w]", "Search witnesses…", "Search witnesses") : ""}
            <div class="form-group"><select name="w"><option value="">— none —</option>${open.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join("")}</select></div>
            <div class="form-group"><label>Now</label><select name="state">${Object.entries(K.WITNESS_STATES).filter(([k]) => k !== "saw").map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join("")}</select></div>
            <div class="form-group"><label>Note</label><input type="text" name="note"/></div></fieldset></form>`;
        return dialog(title, content, "Record", async fd => {
            if (fd.w) {
                const [i, j] = String(fd.w).split(":").map(Number);
                const L = MASQJ.entries();
                if (L[i]?.witnesses[j]) { L[i].witnesses[j].state = fd.state; L[i].witnesses[j].note = fd.note || ""; await writeMasq(L); }
                return ChatMessage.create({ content: `<div class="vta-card"><h3>Masquerade</h3><p>${esc(L[i]?.witnesses[j]?.name)}: ${esc(K.WITNESS_STATES[fd.state])}.</p></div>`, whisper: gmIds(), speaker: { alias: "WoDX" }, flags: { [MOD]: { info: true } } });
            }
            if (!targets.length) return ctx.notify("Target the witnesses first.");
            const by = game.actors.getName(fd.by) ?? { name: fd.by || "?", uuid: null };
            const ev = fd.event || "something no mortal should see";
            const entry = await recordBreach({ by, event: ev, witnesses: targets });
            if (!entry) return ChatMessage.create({ content: `<div class="vta-card"><h3>Masquerade</h3><p>None of them is a mortal who doesn't know: nothing is recorded as a breach.</p></div>`, whisper: gmIds(), speaker: { alias: "WoDX" }, flags: { [MOD]: { info: true } } });
            const note = WR.placeNote(entry.mode, entry.secret, ev);
            return ChatMessage.create({ content: `<div class="vta-card"><h3>Masquerade</h3><p>${esc(by.name)} seen by ${entry.witnesses.map(w => esc(w.name)).join(", ")}.</p>${note ? `<p>${esc(note)}</p>` : ""}<p class="wodx-quiet">Journal: WoDX Masquerade</p></div>`, whisper: gmIds(), speaker: { alias: "WoDX" }, flags: { [MOD]: { info: true } } });
        }, { width: 520 });
    }

    /** Living tokens that can see a token now: in range, not blocked by sight walls, and the kind who'd remember. */
    function witnessesOf(tokenLike, { range = null, profiles = K.WITNESS_PROFILES, exclude = [] } = {}) {
        const tok = tokenLike?.object ?? tokenLike;
        if (!tok?.center || !canvas?.tokens) return [];
        const maxFt = range ?? (n(setting("witnessRange")) || 60);
        const grid = canvas.scene?.grid ?? canvas.grid;
        const px = (grid?.size ?? 100) / (grid?.distance ?? 5);
        const out = [];
        for (const t of canvas.tokens.placeables) {
            if (t === tok || t.document?.hidden || !t.actor || exclude.includes(t.actor.isToken ? t.document.id : t.actor.id)) continue;
            if (t.document?.flags?.["wodx-npc"]?.passerby?.animal) continue; // an animal in the street is no witness (WoDX NPC 0.27.0)
            if (!profiles.includes(P.detectProfile(t.actor))) continue;
            if (Math.hypot(t.center.x - tok.center.x, t.center.y - tok.center.y) > maxFt * px) continue;
            let blocked = false;
            try { blocked = !!CONFIG.Canvas.polygonBackends.sight.testCollision(t.center, tok.center, { type: "sight", mode: "any" }); } catch (e) { blocked = false; }
            if (!blocked) out.push(t);
        }
        return out;
    }

    /** An onlooker as the witness rules see it, from a token or an actor. */
    function onlookerOf(x) {
        const actor = x?.actor ?? x;
        return { actor, tok: x?.actor ? x : null, profile: P.detectProfile(actor), knows: P.worldFlag(actor, "knows") ?? null, kinfolk: !!P.worldFlag(actor, "kinfolk") || FOM.immune(actor) };
    }
    /** The place a token stands in: a WoDX NPC region tag, else the scene's ({kind, masq, uuid}) or null. */
    function placeOf(tokenLike) {
        const tok = tokenLike?.object ?? tokenLike;
        const doc = tok?.document ?? tokenLike;
        const scene = doc?.parent ?? canvas?.scene;
        const tag = d => { const f = d?.flags?.["wodx-npc"]?.place; return f && (f.kind || f.masq) ? { kind: f.kind ?? "", masq: f.masq ?? "", uuid: d.uuid } : null; };
        for (const r of doc?.regions ?? []) { const t = tag(r); if (t) return t; }
        return tag(scene);
    }
    /** Everyone who can see a token, sorted by what the act shows (3.42.0): {secret, breach, startled, calm} as tokens, plus the place and its mode. */
    function observersOf(tokenLike, { secret = null, range = null, exclude = [] } = {}) {
        const tok = tokenLike?.object ?? tokenLike;
        const sec = secret ?? WR.secretOf(P.detectProfile(tok?.actor));
        const seers = witnessesOf(tok, { range, exclude, profiles: Object.keys(WR.KNOWS) });
        const s = WR.sortOnlookers(sec, seers.map(onlookerOf));
        const place = placeOf(tok), mode = WR.placeMode(place);
        return { secret: sec, breach: s.breach.map(o => o.tok), startled: s.startled.map(o => o.tok), calm: s.calm.map(o => o.tok), place, mode };
    }
    /** A card for the Storyteller: creatures of another kind saw what this one is. */
    async function startledCard(by, secret, actors, event = "") {
        const list = actors.filter(Boolean);
        if (!list.length || !isActiveGM()) return null;
        const what = WR.SECRETS[secret] || "something they did not know of";
        Hooks.callAll("wodxSecretSeen", { by: by?.uuid ? { uuid: by.uuid, name: by.name } : null, secret, seen: list.map(a => ({ uuid: a.uuid, name: a.name, profile: P.detectProfile(a) })), event });
        if (by?.uuid) await logEvent(by, `${list.map(a => a.name).join(", ")} saw what ${by.name} is${event ? ` (${event})` : ""}.`, "masquerade");
        // B4870: they know the kind from now on (an unlinked passer-by shares its actor and is left out)
        for (const a of list) { if (a.isToken) continue; const cur = P.worldFlag(a, "knows"); if (cur === "*") continue; await P.setWorldFlag(a, "knows", [...new Set([...(Array.isArray(cur) ? cur : []), secret])]); }
        return ChatMessage.create({ content: `<div class="vta-card"><h3>Seen by another kind</h3><p>${list.map(a => `${esc(a.name)} (${esc(P.PROFILES[P.detectProfile(a)]?.label ?? "")})`).join(", ")} saw ${esc(by?.name ?? "someone")}${event ? `: ${esc(event)}` : ""}.</p>
            <p>No mortal rumour comes of it, but they now know ${esc(what)} is here, and remember it from now on.</p></div>`,
            whisper: gmIds(), speaker: { alias: "WoDX" }, flags: { [MOD]: { prompt: true } } });
    }
    /**
     * An act that may show what someone is (3.42.0): finds who can see it, then tells the Storyteller who would breach
     * the Masquerade (with a button to record them) and who of another kind is startled. ask: the act may not have
     * shown at all (a Discipline), so the card asks rather than tells.
     */
    async function revealed(actor, { secret = null, event = "", ask = false, startledOnly = false } = {}) {
        if (!isActiveGM() || !actor) return null;
        const tok = actor.getActiveTokens?.()[0];
        if (!tok) return null;
        const o = observersOf(tok, { secret, exclude: [actor.id] });
        if (!o.secret) return o;
        const seenSet = new Set(canvas.scene?.getFlag?.(MOD, `startled.${actor.id}`) ?? []);
        const fresh = o.startled.filter(t => !seenSet.has(t.actor.id));
        if (fresh.length && !ask) {
            await canvas.scene?.setFlag?.(MOD, `startled.${actor.id}`, [...seenSet, ...fresh.map(t => t.actor.id)]);
            await startledCard(actor, o.secret, fresh.map(t => t.actor), event);
        }
        const note = WR.placeNote(o.mode, o.secret, event);
        // B4869: an act that surely showed: the witnesses react by their line's rule and the record is made at once
        if (!startledOnly && !ask && o.breach.length && setting("autoWitness") !== false) return witnessStep(actor, o.breach, { secret: o.secret, event }).then(() => o);
        if (!startledOnly && (o.breach.length || (ask && o.startled.length))) {
            const ev = String(event || "something no mortal should see").replace(/\|/g, "/");
            const names = t => t.map(x => esc(x.name)).join(", ");
            let html = ask ? `<p>If it showed, ${o.breach.length ? `${names(o.breach)} would see it.` : ""}${o.startled.length ? ` ${names(o.startled)} (another kind) would be startled.` : ""}</p>`
                : `<p class="vta-warn">Masquerade: ${names(o.breach)} can see this.</p>`;
            if (note) html += `<p>${esc(note)}</p>`;
            const all = [...o.breach, ...(ask ? o.startled : [])];
            html += kbtn("seen", actor, ask ? "It showed: record who saw" : "Record the witnesses", `${o.secret}|${ev}|${all.map(t => t.actor.uuid).join(",")}`);
            await ChatMessage.create({ content: `<div class="vta-card"><h3>${esc(actor.name)}: ${esc(ev)}</h3>${html}</div>`, whisper: gmIds(), speaker: { alias: "WoDX" }, flags: { [MOD]: { prompt: true } } });
        }
        return o;
    }

    /* ---------------- Prompts ---------------- */

    const kbtn = (k, actor, label, arg = "") => `<button type="button" class="vta-btn" data-kx="${k}" data-actor="${esc(actor?.uuid ?? "")}" data-arg="${esc(arg)}">${esc(label)}</button>`;
    /** B4980: the Beast's check rolls by itself (setting "autoBeast"), or the old button. Returns the button html or "". */
    const autoBeastOn = () => setting("autoBeast") !== false;
    function beastCheck(actor, kind, prov, label) {
        if (!autoBeastOn()) return kbtn(kind === "fear" ? "rotschreck" : "frenzy", actor, label, prov);
        Promise.resolve().then(() => ctx.api().autoBeast?.({ actor, kind, provocation: prov })).catch(e => console.warn("WoDX | Beast check", e));
        return `<p class="wodx-quiet">The check is rolled by itself.</p>`;
    }
    async function prompt(actor, title, html, { gmOnly = false } = {}) {
        return ChatMessage.create({ content: `<div class="vta-card"><h3>${esc(title)}</h3>${html}</div>`, whisper: gmOnly ? gmIds() : ownerIds(actor),
            speaker: { alias: "WoDX" }, flags: { [MOD]: { prompt: true } } });
    }

    /**
     * Damage landed. source "sheet" (any change to the health track): wound provocations, torpor, rising on Rage.
     * source "combat" (WoDX Combat applied a card): fire or sunlight → Rötschreck; a mortal killed by a Cainite → sin.
     */
    async function onDamage(actor, { before, after, fireSun = false, attacker = null, source = "sheet" } = {}) {
        if (!isActiveGM() || !actor) return null;
        // B4892: a Cainite hurt in the day's sleep rolls to wake by itself
        const sum = d => n(d?.bashing) + n(d?.lethal) + n(d?.aggravated);
        if (source === "sheet" && sum(after) > sum(before) && actor.getFlag?.(MOD, "daySleep")) await ds().onHurt(actor).catch(e => console.warn("WoDX | day sleep", e));
        if (!setting("eventPrompts")) return null;
        const kind = P.detectProfile(actor);
        const bits = [];
        const total = d => n(d?.bashing) + n(d?.lethal) + n(d?.aggravated);
        if (source === "sheet") {
            if (total(after) <= total(before)) return null;
            if (kind === "kindred" && !actor.getFlag(MOD, "torpor")) {
                const prov = K.woundProvocation(before, after);
                if (prov && !actor.system?.conditions?.isfrenzy) bits.push(`<p>${prov === "lifethreat" ? "Their existence is in danger" : "A grievous wound"}: the Beast stirs (VtDA20 p. 357).</p>${beastCheck(actor, "frenzy", prov, "Frenzy check")}`);
                const t = ctx.healthTrack(actor);
                const cond = ctx.R.condition(after, t.max, "vampire");
                if (cond.key === "torpor" && setting("autoTorpor")) await enterTorpor(actor, { cause: "wounds" });
            }
            if (kind === "lupine") {
                const t = ctx.healthTrack(actor);
                if (total(after) >= t.max && total(before) < t.max && n(after.aggravated) < t.max) {
                    // B4986: rising on Rage rolls by itself (setting autoRiseRage)
                    if (setting("autoRiseRage") !== false) Promise.resolve().then(() => ctx.api().remainActiveAuto?.({ actor })).catch(e => console.warn("WoDX | Rage", e));
                    else bits.push(`<p>Beyond Incapacitated: Rage can keep the shapechanger on their feet once a scene.</p>${kbtn("riseRage", actor, "Rise on Rage")}`);
                }
            }
        } else {
            if (kind === "kindred" && fireSun && !actor.getFlag(MOD, "torpor")) bits.push(`<p>Burned by fire or sun: Rötschreck (VtDA20 p. 357).</p>${beastCheck(actor, "fear", "burned", "Rötschreck check")}`);
            if (attacker && ["mortal", "hunter", "mage", "beast", "ghoul"].includes(kind)) {
                const t = ctx.healthTrack(actor);
                const dead = n(after?.lethal) + n(after?.aggravated) >= t.max && n(before?.lethal) + n(before?.aggravated) < t.max;
                const doc = dead ? await fromUuid(attacker) : null;
                const killer = doc?.actor ?? doc;
                if (killer && P.detectProfile(killer) === "kindred") {
                    await logEvent(killer, `Kills ${actor.name}${killer.system?.conditions?.isfrenzy ? " in frenzy" : ""}.`, "kill");
                    await sinPrompt(killer, killer.system?.conditions?.isfrenzy ? "killFrenzy" : "kill", `${actor.name} is killed`);
                }
                // B7925: a thrall who kills: a sin on the thrall's hierarchy (Dark Ages: Devil's Due p. 96)
                else if (killer?.getFlag?.(MOD, "thrall") && !killer.getFlag(MOD, "thrall").absolved) {
                    await logEvent(killer, `Kills ${actor.name}.`, "kill");
                    await sinPrompt(killer, "kill", `${actor.name} is killed`);
                }
                // B7888: an inquisitor who kills a Christian: the first sin against God (Dark Ages: Inquisitor p. 159)
                else if (killer?.getFlag?.(MOD, "inquisitor")) {
                    await logEvent(killer, `Kills ${actor.name}.`, "kill");
                    await ctx.api()?.pietyPrompt?.(killer, "kill", `${actor.name} is killed`, { christian: CUR.christianVictim(actor.getFlag?.(MOD, "faith")), card: true });
                }
            }
        }
        if (bits.length) return prompt(actor, actor.name, bits.join(""));
        return null;
    }

    /** Blood changes: under the hunger line, a prompt; at 0 a ravenous warning. */
    async function onBlood(actor, before, after) {
        if (!isActiveGM() || !setting("eventPrompts") || P.detectProfile(actor) !== "kindred" || actor.getFlag(MOD, "torpor")) return null;
        const sc = n(actor.system?.advantages?.virtues?.selfcontrol?.permanent);
        if (K.hungerCrossed(before, after, sc)) return prompt(actor, `${actor.name} hungers`, `<p>Blood ${after}, under ${7 - sc}: the sight, smell or taste of blood can drive ${esc(actor.name)} to frenzy (V20 Dark Ages p. 357).</p>${beastCheck(actor, "frenzy", "sightblood", "Frenzy check (sight of blood)")}`);
        if (n(after) === 0 && n(before) > 0) return prompt(actor, `${actor.name} is empty`, `<p>No blood left: ${esc(actor.name)} is ravenous; hunger frenzy is likely, and they can't rise without blood (V20 Dark Ages p. 340).</p>${beastCheck(actor, "frenzy", "hunger", "Frenzy check (hunger)")}`);
        return null;
    }

    /** A sin prompt with the Road's suggested level (event: kill, killFrenzy, killFeed, diablerie, frenzy, notRidden, and from B7633 lie, theft, wordBroken, feedUnwilling, starve, mindMortal, embrace). */
    async function sinPrompt(actor, event, what) {
        if (!setting("eventPrompts")) return null;
        // B7925: a thrall of Hell sins by the thrall's own hierarchy (Dark Ages: Devil's Due p. 96)
        const thrall = await ctx.thrallSin?.(actor, event, what);
        if (thrall !== undefined) return thrall;
        const found = roadOf(actor);
        const level = K.sinForEvent(found, event);
        const rating = n(actor.system?.advantages?.path?.permanent);
        if (level === null) return null;
        const sinText = K.sinAt(K.hierarchyOf(found), level);
        const roll = level <= rating;
        const html = `<p>${esc(what)}. On ${esc(found?.path?.name ?? found?.road?.name ?? "the Road")} this is a level ${level} sin${sinText ? ` (“${esc(sinText)}”)` : ""}${roll ? "" : `, beyond the rating of ${rating}: no roll`}.</p>${roll ? kbtn("sin", actor, `Degeneration roll (level ${level})`, `${level}|${what}`) : ""}`;
        if (isActiveGM()) return prompt(actor, `${actor.name}: a sin?`, html);
        return { html, level };
    }

    async function enterTorpor(actor, { cause = "wounds", voluntary = false } = {}) {
        if (actor.getFlag(MOD, "torpor")) return null;
        const rd = n(actor.system?.advantages?.path?.permanent);
        const tl = ctx.R.torporLength(rd);
        const until = K.torporUntil(game.time.worldTime, rd, { voluntary });
        await ctx.setFlag(actor, "torpor", { since: game.time.worldTime, days: tl.days, voluntary, until, cause });
        await ctx.statusEffect(actor, "unconscious", true); await ctx.condition(actor, "torpor", true);
        const when = await clockNow(until);
        await logEvent(actor, `Sinks into torpor (${cause}) for ${tl.text.toLowerCase()}.`, "torpor");
        return prompt(actor, `${actor.name} sinks into torpor`, `<p>${esc(tl.text)} at Road ${rd}${voluntary ? " (voluntary: half)" : ""}. ${esc(actor.name)} may try to rise on <b>${esc(when.dateLabel || "the date")}</b>; WoDX will remind you.</p>`);
    }

    /* ---------------- The clock: healing, dawn and dusk, torpor ---------------- */

    // One at a time; a move of the clock while one runs is looked at again after it, so the newest time is never missed
    let clockBusy = false, clockAgain = false;
    async function onClock({ force = false } = {}) {
        if (!isActiveGM()) return null;
        if (clockBusy) { clockAgain = true; return null; }
        clockBusy = true;
        try {
            const now = game.time.worldTime;
            const last = game.settings.get(MOD, "healClock");
            if (last < 0 || last > now) { await game.settings.set(MOD, "healClock", now); }
            else if (now - last >= 60 && setting("naturalHealing")) { await healAll(now - last); await game.settings.set(MOD, "healClock", now); }
            await torporReminders(now);
            const t = await clockNow(now);
            if (t.isNight !== null) {
                const was = game.settings.get(MOD, "sunState");
                const ch = K.sunChange(was === "" ? null : was === "night", t.isNight);
                if (ch || was === "") await game.settings.set(MOD, "sunState", t.isNight ? "night" : "day");
                if (ch && setting("dawnDusk") !== "off") await (ch === "dawn" ? dawn(t) : dusk(t));
                // B4890: sleep by day, rise at each one's hour; state-based, so a long jump of the clock lands right
                await ds().tick({ edge: ch });
            }
        } catch (e) { console.error("WoDX | clock", e); }
        finally { clockBusy = false; }
        if (clockAgain) { clockAgain = false; return onClock({ force }); }
        return true;
    }

    function clockActors() {
        const onScene = new Set((game.scenes?.active?.tokens ?? []).map(t => t.actor).filter(Boolean));
        return [...new Set([...onScene, ...game.actors.filter(a => a.type !== "Group" && a.hasPlayerOwner)])];
    }

    /** Heal everyone the clock covers over `seconds` (also run by Pass the Years through the time skip). */
    async function healAll(seconds) {
        const lines = [];
        for (const a of clockActors()) {
            const r = await healOne(a, seconds);
            if (r) lines.push(r);
        }
        if (lines.length) await ChatMessage.create({ content: `<div class="vta-card"><h3>Healing with time</h3><ul>${lines.map(l => `<li>${l}</li>`).join("")}</ul><p class="wodx-quiet">Mortals VtDA20 p. 352; shapechangers regenerate (DA:W p. 102, W20 p. 256)</p></div>`,
            whisper: gmIds(), speaker: { alias: "WoDX" }, flags: { [MOD]: { info: true } } });
        return lines;
    }
    /** Plan of healing over time for one actor (no change): {healed, damage, carry, needsCare} or null. */
    function healPlan(a, seconds) {
        const kind = P.detectProfile(a);
        const dmg = a.system?.health?.damage ?? {};
        if (!(n(dmg.bashing) + n(dmg.lethal) + n(dmg.aggravated))) return null;
        const carry = n(a.getFlag(MOD, "healCarry"));
        const treated = !!a.getFlag(MOD, "treated");
        // B6581: demons and mummies wear mortal flesh and heal on the mortal chart (Demon: The Fallen p. 248, aggravated at the
        // lethal rate; Mummy 2nd ed. p. 77, and the Resurrection's Slow Healing flaw halves "a normal person's" rate)
        if (["mortal", "hunter", "mage", "beast", "ghoul", "fae", "demon", "mummy"].includes(kind)) return K.mortalHealing(dmg, seconds, { carry, treated });
        if (kind === "lupine") {
            const i = GX.info(a);
            const reg = G.regeneration({ breed: i.breed, form: i.form, fera: i.fera });
            return K.shifterHealing(dmg, seconds, { regen: reg.regen, carry, treated });
        }
        return null;
    }
    async function healOne(a, seconds) {
        const plan = healPlan(a, seconds);
        if (!plan || !a.isOwner) return null;
        const got = Object.entries(plan.healed).filter(([, v]) => v).map(([k, v]) => `${v} ${k}`);
        if (n(a.getFlag(MOD, "healCarry")) !== n(plan.carry)) await a.setFlag(MOD, "healCarry", plan.carry);
        if (got.length) await ctx.setDamage(a, plan.damage);
        if (!got.length && !plan.needsCare) return null;
        return `<b>${esc(a.name)}</b>: ${got.length ? `heals ${got.join(", ")}` : "no change"}${plan.needsCare ? "; <i>lethal wounds past Hurt need care to heal (tick “treated” in WoDX Actions → Healing)</i>" : ""}`;
    }

    async function torporReminders(now) {
        for (const a of game.actors.filter(x => x.type !== "Group" && x.getFlag(MOD, "torpor"))) {
            const t = a.getFlag(MOD, "torpor");
            const until = t.until ?? K.torporUntil(t.since ?? 0, n(a.system?.advantages?.path?.permanent), { voluntary: t.voluntary, days: t.days });
            // B4982: with "Rise from torpor by itself" on, the try is made on the date and each night after a failure
            if (setting("autoTorporRise") !== false) {
                if (now >= until && now >= n(t.retryAt)) { if (t.until !== until) await a.setFlag(MOD, "torpor", { ...t, until }); await ctx.api().autoTorporRise?.({ actor: a }); }
                continue;
            }
            if (now >= until && !t.reminded) {
                await a.setFlag(MOD, "torpor", { ...t, until, reminded: true });
                await prompt(a, `${a.name} may rise`, `<p>The torpor's time has passed. Rising costs a blood point and a Road roll (8).</p>${kbtn("torpor", a, "Attempt to rise")}`);
            }
        }
    }

    /** B7633: at dawn, a vampire who went hungry all night and fed nothing: the Roads that count it as a sin ask (Beast 1, Sin 3...). Returns the names asked about. */
    async function hungryAtDawn(vamps, now = game.time.worldTime) {
        const asked = [];
        for (const a of vamps ?? []) {
            if (!a || P.detectProfile(a) !== "kindred") continue;
            const vv = a.system?.advantages?.virtues ?? {};
            const virtue = n(vv.selfcontrol?.permanent) || n(vv.instinct?.permanent);
            if (!K.starvedTonight({ blood: ctx.blood(a).value, virtue, lastFed: a.getFlag(MOD, "lastFed") ?? null, now })) continue;
            try { if (await sinPrompt(a, "starve", "Dawn comes and they went hungry all night without feeding")) asked.push(a.name); } catch (e) { console.warn("WoDX | starve", e); }
        }
        return asked;
    }
    async function dawn(t) {
        const vamps = clockActors().filter(a => P.detectProfile(a) === "kindred" && !a.getFlag(MOD, "torpor"));
        if (!vamps.length) return null;
        await hungryAtDawn(vamps);
        const rows = [];
        const api = ctx.api();
        const sunInfo = await api.sunNow?.();
        // B4890: with the day's sleep on, sleep and the vigil happen by themselves (their own card); this card only
        // names who stands in the open, and the sun burns them by itself unless Sunlight damage asks for a button
        const auto = setting("daySleep") !== false;
        const burnBtn = (() => { try { return game.settings.get(MOD, "sunDamage") === "prompt"; } catch (e) { return true; } })();
        for (const a of vamps) {
            const toks = a.getActiveTokens?.() ?? [];
            // The sunlight system (3.3) decides; without it, regions named sunlit or a scene marked outdoors
            const sun = toks.some(tk => api.sunExposure ? api.sunExposure(tk, sunInfo)?.exposed : sunlit(tk));
            if (auto && !sun) continue;
            rows.push(`<li><b>${esc(a.name)}</b>${sun ? ": <b>in the open, where the sun will burn them</b>" : ""} ${auto ? "" : kbtn("stayAwake", a, "Stay awake (Road, 8)")}${sun && (!auto || burnBtn) ? kbtn("sun", a, "Sunlight") : ""}</li>`);
        }
        if (!rows.length) return null;
        return ChatMessage.create({ content: `<div class="vta-card"><h3>Dawn: ${esc(t.timeLabel ?? "")}</h3><p>Sunrise. Cainites sleep unless the Road holds them up (each success a turn, five the scene; VtDA20 pp. 336, 359).</p><ul>${rows.join("")}</ul></div>`,
            whisper: gmIds(), speaker: { alias: "WoDX" }, flags: { [MOD]: { prompt: true } } });
    }
    async function dusk(t) {
        const auto = setting("dawnDusk") === "auto";
        const html = [`<p>Sunset${t.timeLabel ? ` at ${esc(t.timeLabel)}` : ""}: Cainites rise (Road 7+ just before, 4 or less up to an hour after; VtDA20 p. 113).</p>`];
        if (auto) await ctx.api().newNight({});
        else html.push(kbtn("newNight", null, "Run New Night"));
        // B3563: the hour each one rises, by Humanity, Road or Path (V20 p. 311, V20 Dark Ages p. 113)
        const risers = clockActors().filter(a => P.detectProfile(a) === "kindred" && !a.getFlag(MOD, "torpor"));
        const dmk = ctx.api().debtsMarks?.();
        if (risers.length && dmk) html.push(`<p>Rising: ${dmk.riseLines(risers).join("; ")}.</p>`);
        try { await dmk?.soulCards?.(); } catch (e) { console.warn("WoDX | diablerie", e); }
        // B4893: with the day's sleep on, each one heals as they rise (riseHeal setting); the buttons are for the rest
        const autoHeal = setting("daySleep") !== false && setting("riseHeal") !== false;
        const heal = clockActors().filter(a => P.detectProfile(a) === "kindred" && !a.getFlag(MOD, "torpor") && !(autoHeal && a.getFlag(MOD, "daySleep")) && (n(a.system?.health?.damage?.bashing) + n(a.system?.health?.damage?.lethal)));
        if (heal.length) html.push(`<p>Wounded on rising:</p><ul>${heal.map(a => `<li>${esc(a.name)} ${kbtn("riseHeal", a, "Heal with blood")}</li>`).join("")}</ul>`);
        return ChatMessage.create({ content: `<div class="vta-card"><h3>Nightfall</h3>${html.join("")}</div>`, whisper: gmIds(), speaker: { alias: "WoDX" }, flags: { [MOD]: { prompt: true } } });
    }
    /** Heal bashing and lethal with blood on rising, keeping blood at the hunger line. */
    async function riseHeal(actor, { quiet = false } = {}) {
        const b = ctx.blood(actor), dmg = ctx.healthTrack(actor).damage;
        const per = TH.healCostPerLevel(actor);
        const plan = K.risingHeal(dmg, b.value, n(actor.system?.advantages?.virtues?.selfcontrol?.permanent), ctx.R.planHealing, { perLevel: per });
        if (!plan.spent) {
            if (quiet) return { text: "no blood to spare above the hunger line, so rises hurt" };
            return post(actor, `${actor.name} rises`, `<div class="vta-note">No blood to spare above the hunger line: ${esc(actor.name)} rises hurt.</div>`);
        }
        // B6441: the blood goes first and the wounds close after it, so a sheet that reads healed has paid already
        const ch = await ctx.changeBlood(actor, -plan.spent);
        await ctx.setDamage(actor, { ...plan.after });
        const text = `heals ${plan.healed.lethal} lethal and ${plan.healed.bashing} bashing with blood (${ch.before} to ${ch.after})${per > 1 ? `, two blood a level for Slow Healing (V20 p. 483)` : ""}`;
        if (quiet) return { text, plan, blood: ch };
        return post(actor, `${actor.name} heals on rising`, `<div class="vta-sec">Heals ${plan.healed.lethal} lethal and ${plan.healed.bashing} bashing: blood ${ch.before} → ${ch.after}. Now ${ctx.healthText(actor, plan.after)}.</div>`);
    }

    /** Is a token in sunlight? Scene marked outdoors (WoDX Actions scene flag) and not in a region named shade/shelter/indoors, or in a region named sunlit. */
    function sunlit(token) {
        const doc = token?.document ?? token;
        const scene = doc?.parent;
        const regions = [...(doc?.regions ?? [])].map(r => String(r.name ?? "").toLowerCase());
        if (regions.some(r => /sunlit|open sky|daylight/.test(r))) return true;
        if (regions.some(r => /shade|shelter|indoors|haven|under/.test(r))) return false;
        return scene?.getFlag?.(MOD, "light") === "outdoors";
    }

    async function stayAwake(actor) {
        const rd = n(actor.system?.advantages?.path?.permanent);
        const r = await rollPool(rd, 8);
        const res = ctx.R.awakeningResult(r);
        let body = rollBlock(`Road ${rd}`, r) + `<div class="vta-big ${res.awake ? "good" : "bad"}">${esc(res.text)}</div>`;
        if (res.awake) { await ctx.setFlag(actor, "daytime", DSR.daytimeFlag(game.time.worldTime, res.turns)); body += `<div class="vta-note">By day no pool may exceed the Road rating (${rd}).</div>`; }
        await ds().afterAwakening(actor, { awake: res.awake, botch: !!r.botch });
        return post(actor, `${actor.name} fights the dawn`, body, [r.roll]);
    }

    /* ---------------- The Delirium, automatically ---------------- */

    async function crinosSeen(tokenLike) {
        if (!isActiveGM() || !setting("autoDelirium")) return null;
        const tok = tokenLike?.object ?? tokenLike;
        const a = tok?.actor;
        if (!a) return null;
        // 3.67.0 (B3440): a sheet in Crinos, or a token drawn as a war form (WoDX Paperdoll's sprites)
        const form = GX.isShifter(a) ? GX.info(a).form : null;
        if (!GX.bringsDelirium({ form, sprite: tok.document?.flags?.["wodx-paperdoll"]?.sprite })) return null;
        const seen = new Set(canvas.scene?.getFlag?.(MOD, `delirium.${a.id}`) ?? []);
        // Creatures of another kind who see the Crinos are startled (3.42.0); the Delirium below is for the mortals
        await revealed(a, { secret: "lupine", event: "in Crinos", startledOnly: true });
        const w = witnessesOf(tok, { profiles: ["mortal", "hunter", "beast"] }).filter(t => !seen.has(t.actor.isToken ? t.document.id : t.actor.id) && !P.worldFlag(t.actor, "kinfolk") && P.worldFlag(t.actor, "knows") !== "*" && !(P.worldFlag(t.actor, "knows") ?? []).includes?.("lupine"));
        if (!w.length) return null;
        await canvas.scene.setFlag(MOD, `delirium.${a.id}`, [...seen, ...w.map(t => (t.actor.isToken ? t.document.id : t.actor.id))]);
        // B4869: the Delirium runs for them at once, and they act on it
        return witnessStep(a, w, { secret: "lupine", event: "in Crinos" });
    }

    /* ---------------- Marks a mortal cannot explain away (3.67.0, B3443) ---------------- */

    /**
     * A Kindred whose face bears marks no mortal has (WoDX Paperdoll's talking faces: a Nosferatu's face, a Gangrel's
     * beast eyes) is seen by mortals who do not know: the Storyteller gets the Masquerade card, once for each witness in
     * a scene. A mask over the face or Obfuscate hides the marks.
     */
    async function marksSeen(tokenLike) {
        if (!isActiveGM() || !setting("eventPrompts")) return null;
        const tok = tokenLike?.object ?? tokenLike;
        const a = tok?.actor;
        if (!a || tok.document?.hidden || P.detectProfile(a) !== "kindred") return null;
        let marks = [];
        try { marks = game.modules.get("wodx-paperdoll")?.active ? game.modules.get("wodx-paperdoll").api?.faces?.uncanny?.(a, tok.document) ?? [] : []; } catch (e) { marks = []; }
        if (!marks.length) return null;
        const o = observersOf(tok, { secret: "kindred", exclude: [a.isToken ? tok.document.id : a.id] });
        const key = `marksSeen.${a.isToken ? tok.document.id : a.id}`;
        const seen = new Set(canvas.scene?.getFlag?.(MOD, key) ?? []);
        const fresh = o.breach.filter(t => !seen.has(t.document.id));
        if (!fresh.length) return null;
        await canvas.scene.setFlag(MOD, key, [...seen, ...fresh.map(t => t.document.id)]);
        const ev = `seen with ${marks.map(m => String(m).toLowerCase()).join(", ")}`.replace(/\|/g, "/");
        const note = WR.placeNote(o.mode, "kindred", ev);
        return ChatMessage.create({ content: `<div class="vta-card"><h3>${esc(a.name)}: ${esc(ev)}</h3><p class="vta-warn">Masquerade: ${fresh.map(t => esc(t.name)).join(", ")} can see a face no living person has.</p>${note ? `<p>${esc(note)}</p>` : ""}
            ${kbtn("seen", a, "Record the witnesses", `kindred|${ev}|${fresh.map(t => t.actor.uuid).join(",")}`)}</div>`,
            whisper: gmIds(), speaker: { alias: "WoDX" }, flags: { [MOD]: { prompt: true } } });
    }

    /* ---------------- The witness step (B4869-B4870) ---------------- */

    /**
     * Mortal witnesses of a reveal react by their line's book rule, hidden from players (rule 19): the Delirium for a
     * shapechanger, the Veil for a mummy, Revelation for a demon, the Mists for the fae, Hysteria for the restless dead.
     * Each acts on the map (falls still, flees, or attacks), and those who keep it go on the Masquerade record and now
     * know the kind. Returns {rows, kept}.
     */
    async function witnessStep(actor, tokens, { secret = null, event = "", given = null } = {}) {
        // B5750: given {tokenId: {reaction, memory, reveal, willpower}} carries a roll already made (the Delirium check,
        // a demon's Revelation), so those windows act on the map too; actor may then be null (no one on the map revealed)
        if (!isActiveGM() || !(actor || (given && secret)) || !tokens?.length) return null;
        const sec = secret ?? WR.secretOf(P.detectProfile(actor));
        const rule = WR.lineRule(sec);
        const T = game.modules.get("wodx-chronicle")?.api;
        const by = actor?.getActiveTokens?.()[0] ?? null;
        const who = actor?.name ?? "what they saw";
        const rows = [], kept = [], fighters = [], rolls = [];
        const faith = n(actor?.system?.advantages?.faith?.permanent ?? actor?.system?.faith?.permanent) || 6;
        for (const tok of tokens) {
            const a = tok.actor;
            if (!a || P.worldFlag(a, "kinfolk")) continue;
            const w = n(a.system?.advantages?.willpower?.permanent) || 3;
            let reaction = "", memory = null, reveal = null;
            const g = given?.[tok.document?.id ?? tok.id];
            if (g) { reaction = g.reaction ?? ""; memory = g.memory ?? null; reveal = g.reveal ?? null; }
            else if (rule === "delirium") { const d = G.delirium(w, GX.basis(), GX.data().garou?.delirium); reaction = d.reaction; memory = d.memory; }
            else if (rule === "veil") reaction = MR.veil(w);
            else if (rule === "revelation") { const r = await rollPool(w, Math.max(2, faith)); rolls.push(r.roll); const re = DR.mortalReaction(r); reveal = re.key; reaction = re.key; }
            // B7900: the Fog for the restless dead, by Willpower; a minor or an animal is outside it (Wraith 20th pp. 284-285)
            let fog = null;
            if (rule === "hysteria" && !g) { let child = false; try { child = !!T?.age?.minor?.(a); } catch (e) { child = false; } fog = fogReaction(w, { child, beast: P.detectProfile(a) === "beast" }); reaction = `${fog.label}: ${fog.text}`; }
            const act = fog ? fog.act : WR.witnessAct(reaction);
            const keep = WR.remembers(rule, { memory, willpower: w, reveal, banality: n(a.system?.banality?.permanent) || 6, fog });
            try {
                if (act === "freeze" && T?.applyTimed) await T.applyTimed(a, { name: "Frozen with fear", description: `Frozen by what ${who} is`, duration: { kind: "scene" }, condition: "immobilized", key: "wodx-witness-freeze", source: "WoDX witness step" });
                if (act === "flee" && T?.applyTimed) await T.applyTimed(a, { name: "Afraid", description: `Afraid of ${who}`, duration: { kind: "scene" }, key: "wodx-effect-fear", source: "WoDX witness step" });
            } catch (e) { console.warn(`${MOD} | witness`, e); }
            if (act === "fight") fighters.push(tok);
            if (keep) kept.push(a);
            rows.push(`<li><b>${esc(a.name)}</b> (Willpower ${w}): ${esc(reaction || "takes it in")}${act ? ` (${act === "freeze" ? "falls still" : act === "flee" ? "flees" : "attacks"})` : ""}; ${keep ? "remembers" : "forgets"}.</li>`);
        }
        if (rule === "hysteria" && rows.length) { try { const A = game.modules.get(MOD)?.api; await (A?.hysteria ?? A?.wraith?.hysteria)?.(); /* B6201: the api has hysteria at its top, not under wraith (found by gateapipaths) */ } catch (e) { /* no wraith tools */ } }
        if (fighters.length && by) {
            const ids = [...fighters.map(t => t.document?.id ?? t.id), by.document?.id ?? by.id];
            const sides = Object.fromEntries([...fighters.map(t => [t.document?.id ?? t.id, "a"]), [by.document?.id ?? by.id, "b"]]);
            try { await game.modules.get("wodx-combat")?.api?.fight?.start?.({ scene: by.document?.parent ?? canvas.scene, tokens: ids, source: "witness", why: `the sight of ${who}`, sides }); } catch (e) { /* no Combat */ }
        }
        // the record first (it leaves out those who already know), then they know
        if (kept.length && actor) await recordBreach({ by: actor, event: event || "seen for what they are", witnesses: kept, secret: sec });
        // x2: whoever keeps it now knows the kind (an unlinked passer-by shares its actor and is left out)
        for (const a of kept) {
            if (a.isToken || !sec) continue;
            const cur = P.worldFlag(a, "knows"); if (cur === "*") continue;
            await P.setWorldFlag(a, "knows", [...new Set([...(Array.isArray(cur) ? cur : []), sec])]);
        }
        if (rows.length) await ChatMessage.create({ content: `<div class="vta-card"><h3>Witnesses: ${esc(who)}${event ? `, ${esc(event)}` : ""}</h3><ul>${rows.join("")}</ul>${rule ? "" : "<p>No line rule beyond the Masquerade: those who saw it remember.</p>"}</div>`,
            whisper: gmIds(), speaker: { alias: "WoDX" }, rolls: rolls.filter(Boolean) });
        return { rows, kept };
    }

    /* ---------------- Buttons and socket ---------------- */

    async function onChatButton(b) {
        const k = b.dataset.kx, arg = b.dataset.arg ?? "";
        const doc = b.dataset.actor ? await fromUuid(b.dataset.actor) : null;
        const a = doc?.actor ?? doc;
        const api = ctx.api();
        if (k === "newNight") { if (!game.user.isGM) return ctx.notify("The Storyteller runs New Night."); return api.newNight({}); }
        if (k === "delirium") { const toks = []; for (const u of arg.split(",").filter(Boolean)) { const d = await fromUuid(u); if (d) toks.push(d); } return api.delirium({ tokens: toks }); }
        if (!a) return ctx.notify("That character is gone.");
        if (!(a.isOwner || game.user.isGM)) return ctx.notify("Only the character's owner or the GM can do that.");
        switch (k) {
            case "frenzy": return api.frenzy({ actor: a, provocation: arg || "physical" });
            case "rotschreck": return api.rotschreck({ actor: a, provocation: arg || "burned" });
            case "sin": { const [lvl, ...what] = arg.split("|"); return api.sin({ actor: a, level: n(lvl), desc: what.join("|") }); }
            case "torpor": return api.torpor({ actor: a });
            case "riseRage": return api.remainActive({ actor: a });
            case "stayAwake": return stayAwake(a);
            case "sun": return api.hazard({ actor: a, kind: "sun" });
            case "riseHeal": return riseHeal(a);
            case "overstim": return overstimulate(a);
            case "revelation": if (!game.user.isGM) return ctx.notify("The Storyteller rolls a sudden revelation."); return suddenRevelation(a);
            case "seen": {
                const [sec, ev, list = ""] = arg.split("|");
                const ws = []; for (const u of list.split(",").filter(Boolean)) { const d = await fromUuid(u); const x = d?.actor ?? d; if (x) ws.push(x); }
                return recordBreach({ by: a, event: ev, witnesses: ws, secret: sec || null });
            }
            case "knows": {
                if (!game.user.isGM) return ctx.notify("The Storyteller decides who knows.");
                const [sec, list = ""] = arg.split("|");
                for (const u of list.split(",").filter(Boolean)) {
                    const d = await fromUuid(u); const x = d?.actor ?? d;
                    if (!x || x.isToken) continue; // a passer-by or other unlinked token shares its actor: leave it
                    const cur = P.worldFlag(x, "knows"); if (cur === "*") continue;
                    const next = [...new Set([...(Array.isArray(cur) ? cur : []), sec])];
                    await P.setWorldFlag(x, "knows", next);
                }
                return ctx.notify("Noted: they know this kind now.");
            }
            case "witnesses": { const ws = []; for (const u of arg.split(",").filter(Boolean)) { const d = await fromUuid(u); const x = d?.actor ?? d; if (x) ws.push(x); } return recordBreach({ by: a, event: "seen feeding", witnesses: ws }); }
        }
        return null;
    }
    async function onSocket(p) {
        const doc = p.uuid ? await fromUuid(p.uuid) : null;
        const a = doc?.actor ?? doc;
        if (p.op === "history" && a) return logEvent(a, p.text, p.kind);
        if (p.op === "witness" && a) return setWitnessState(a, p.state, p.note);
        if (p.op === "breach") {
            const by = p.by ? await fromUuid(p.by) : null;
            const ws = []; for (const u of p.witnesses ?? []) { const d = await fromUuid(u); const x = d?.actor ?? d; if (x) ws.push(x); }
            return recordBreach({ by: by?.actor ?? by, event: p.event, witnesses: ws, secret: p.secret ?? null });
        }
        return null;
    }

    /** Healing menu: mark a mortal's wounds as treated, see the plan, heal now. */
    async function healing(actor) {
        const plan = healPlan(actor, DAY);
        const treated = !!actor.getFlag(MOD, "treated");
        const content = `<form><p><b>${esc(actor.name)}</b>: ${ctx.healthText(actor, ctx.healthTrack(actor).damage)}.</p>
          <p class="vta-note">${plan ? `In a day: ${Object.entries(plan.healed).filter(([, v]) => v).map(([k, v]) => `${v} ${k}`).join(", ") || "nothing yet"}${plan.next ? `; the next level in ${Math.ceil(plan.next / 3600)} hours` : ""}.` : "This character doesn't heal with time (Cainites heal with blood)."} The clock heals automatically as it advances.</p>
          <div class="form-group"><label><input type="checkbox" name="treated" ${treated ? "checked" : ""}/> Under a healer's care (lethal wounds past Hurt can heal; VtDA20 p. 352)</label></div></form>`;
        return dialog(`Healing: ${actor.name}`, content, "Save", async fd => {
            await ctx.setFlag(actor, "treated", fd.treated ? true : null);
            return post(actor, `${actor.name}`, `<div class="vta-note">${fd.treated ? "In a healer's care." : "No longer in care: lethal wounds past Hurt won't heal (and may worsen a level a day)."}</div>`);
        });
    }

    /** B4926: the Discipline powers an NPC may choose by itself (the window's own list, with its option values). */
    function powersFor(actor) {
        if (!DATA.disc) return [];
        const era = (() => { try { return game.modules.get("wodx-chronicle")?.api?.eras?.activeEra?.()?.profile?.id ?? null; } catch (e) { return null; } })();
        const lib = K.librarySet(DATA.disc.powers, DATA.v20?.powers, { darkAges: era === "dark-ages" || era === "long-night", v20Names: new Set(Object.keys(PK.LINE_KEYWORDS.v20 ?? {})) });
        return K.powersFor(lib, sheetDisciplines(actor)).filter(p => !p.passive && p.r).map(p => ({ use: "useDiscipline", field: "power", value: p.id, name: p.n, disc: p.d, level: p.l,
            set: /^V20/.test(p.book ?? "") ? "v20" : "disc", id: /^V20/.test(p.book ?? "") ? p.kw : p.id }));
    }
    return { powersFor, prestationJournal: () => BOONJ.ensure(), useDiscipline, castRitual, malkRite, glyconCheck, setRoad, roadOf, boons, downtime, masquerade, masqEntries: () => MASQJ.entries(), markHuntSeen: async id => { const l = MASQJ.entries(); const e = l.find(x => x.id === id); if (e) { e.huntSeen = true; await writeMasq(l); } }, recordBreach, setWitnessState, witnessStep, witnessesOf, observersOf, revealed, placeOf, logEvent, sinPrompt, hungryAtDawn,
        daySleep: () => ds(), enterTorpor, onDamage, onBlood, onClock, healAll, healPlan, healing, riseHeal, stayAwake, crinosSeen, marksSeen, sunlit, onChatButton, onSocket, targetTraits, poolOf, hierarchyTable };
}

/** Settings this part adds (registered by main.js). */
export function registerSettings(register) {
    register("naturalHealing", "Heal with the clock", "As the Chronicle clock advances, mortals and ghouls heal by the chart (VtDA20 p. 352) and shapechangers regenerate; a whispered card lists it.", Boolean, true);
    register("eventPrompts", "Prompts from what happens", "Whispered cards with a button when a wound, fire, sunlight or hunger provokes the Beast, a killing may be a sin, or a shapechanger falls below Incapacitated.", Boolean, true);
    register("daySleep", "The day's sleep", "Cainites fall asleep by themselves when the sun rises and rise at their own hour after sunset (Humanity or Road sets it), with the sleep marker on the token; one marked to stay awake rolls the Road at dawn, and a sleeper who is hurt rolls to wake (V20 pp. 262-263, 311).", Boolean, true);
    register("autoBeast", "Frenzy and Rötschreck by themselves", "When a wound, hunger, blood, fire or the sun provokes the Beast, the check rolls by itself (Willpower spent when the character is marked to, in the check's dialog), holding on each turn until it subsides or breaks free. Off: a card with a button.", Boolean, true);
    register("autoTorporRise", "Rise from torpor by itself", "When a torpor's time is up, the blood point and the Road roll (8) are made by themselves, and again each night after a failure. Off: a reminder with a button.", Boolean, true);
    register("autoRiseRage", "Rise on Rage by itself", "A shapechanger falling past Incapacitated rolls Rage at 8 to stay up by itself, once a scene (W20 pp. 145, 256; DA:W p. 91). A character can be marked not to. Off: a card with a button.", Boolean, true);
    register("autoMeditate", "Meditation by itself", "A shapechanger marked in the Meditate dialog rolls Wits + Enigmas for Gnosis once a day as the clock passes, outside a fight (DA:W p. 92; W20 p. 146).", Boolean, true);
    register("autoSekhem", "A mummy's day for Sekhem by itself", "A mummy marked in the Sekhem dialog spends each day in Osiris's Blessing or the haven's meditation and rolls it by itself after the Gift of Ra (Mummy: The Resurrection pp. 143-144).", Boolean, true);
    register("autoQuintessence", "A mage's Quintessence by itself", "A mage marked to meditate draws the Avatar's rating (or a Node's) in Quintessence once a day by itself (M20 p. 330).", Boolean, true);
    register("autoPurify", "Purifying the Scourge on the clock", "In the Sorcerers Crusade, the days alone in meditation are kept on the clock and the Scourge clears by itself when they pass (Sorcerers Crusade p. 249).", Boolean, true);
    register("autoChimerical", "Chimerical wounds heal by themselves", "Chimerical damage heals with the clock by Changeling 20th's times, halved where the scene is marked a freehold, fast in the Dreaming (Changeling 20th pp. 290-291).", Boolean, true);
    register("autoCorpus", "Corpus mends by itself", "A wraith's bashing Corpus heals a level an hour with the clock (Wraith 20th p. 295).", Boolean, true);
    register("autoFetter", "Fetters give Willpower by themselves", "At the end of a scene, a wraith sharing it with a token marked as their Fetter rolls the Fetter at 6 for Willpower (Wraith 20th p. 308).", Boolean, true);
    register("autoVitality", "Vitality returns with rest", "Orpheus: a Vitality point each eight hours of the clock (an hour for a skimmer) up to the starting rating, outside a fight (Orpheus pp. 191-192).", Boolean, true);
    register("golcondaRules", "Golconda's rules", "A vampire in Golconda may raise Traits to 10 whatever the Generation, falls from it when the Road drops below 7 or Conscience below 4, is beyond the powers that name it, and the sun falls on them one step weaker (V20 Dark Ages p. 359; the sun is a house rule).", Boolean, true);
    register("riseHeal", "Heal on rising", "As a Cainite rises from the day's sleep, blood above the hunger line heals bashing and lethal wounds by itself.", Boolean, true);
    register("autoTorpor", "Torpor from wounds", "A Cainite whose health track fills with lethal damage sinks into torpor for as long as their Road sets, with a reminder on the date they may rise (VtDA20 p. 350).", Boolean, true);
    register("autoWitness", "Witnesses react on their own", "When something no mortal should see happens in sight of mortal NPCs, each rolls its line's rule (the Delirium, the Veil, Revelation, the Mists, Hysteria) hidden from players, falls still, flees or attacks, and the Masquerade record is made.", Boolean, true);
    register("autoDelirium", "The Delirium when a Crinos is seen", "When a shapechanger in Crinos moves or changes where mortal tokens can see it, the mortals who see it roll the Delirium and act on it.", Boolean, true);
    register("historyLog", "History journal", "Write sins, frenzies, oaths, diablerie, torpor, Renown, boons and downtime to a page per character in \"WoDX History\".", Boolean, true);
    register("witnessAsk", "Ask who saw a Discipline", "After a Discipline is used where mortals or other kinds can see, the Storyteller gets a card asking whether it showed, with a button to record who saw.", Boolean, true);
    register("witnessRange", "Witness range (feet)", "How far a mortal token can see a feeding, a Discipline or a Crinos for the witness checks (walls block sight).", Number, 60);
    game.settings.register(MOD, "dawnDusk", { name: "Dawn and dusk", hint: "At dusk, starts the new night for every vampire (or offers a button, or does nothing).",
        scope: "world", config: true, type: String, default: "auto", choices: { prompt: "Cards with buttons", auto: "New Night automatically at dusk", off: "Off" } });
    game.settings.register(MOD, "willpowerRecovery", { name: "Willpower recovery", hint: "One point a night (New Night), or all of it at the end of a story (End of story), or no automatic recovery.",
        scope: "world", config: true, type: String, default: "night", choices: { night: "One a night (and all at a story's end)", story: "All at the end of a story only", off: "Off" } });
    game.settings.register(MOD, "healClock", { scope: "world", config: false, type: Number, default: -1 });
    game.settings.register(MOD, "autoDayV1", { scope: "world", config: false, type: Boolean, default: false });
    game.settings.register(MOD, "sunState", { scope: "world", config: false, type: String, default: "" });
}
