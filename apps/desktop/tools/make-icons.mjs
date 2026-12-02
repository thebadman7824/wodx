/**
 * Makes the app's own pictures for the core icon names Foundry worlds and modules use (icons/svg/<name>.svg), drawn
 * here from plain shapes in one style: light lines on the app's dark square, 64 by 64, as the two drawn in phase 2
 * (item-bag.svg and mystery-man.svg, kept as they are and not made here). None is copied from Foundry or anyone
 * else; only the file names match, so a world that names "icons/svg/sword.svg" gets this app's sword.
 * Run: node tools/make-icons.mjs (writes renderer/icons/svg/*.svg).
 */
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "renderer", "icons", "svg");
const C = "#cdbfa8";   // the line colour
const A = "#c9a66b";   // a second, warmer colour for a detail

/** An icon from its inner SVG: lines are stroked, round-ended, unfilled unless a shape says otherwise. */
const svg = body => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" fill="none" stroke="${C}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><rect width="64" height="64" fill="#2a221c" stroke="none"/>${body}</svg>\n`;
const fill = (d, color = C) => `<path d="${d}" fill="${color}" stroke="none"/>`;

/** A die: a hexagon (d10 and d20 kept apart by their inner lines), shaded as asked. */
const die = (sides, shade) => {
  const hex = "M32 6 L54 19 L54 45 L32 58 L10 45 L10 19 Z";
  const bg = shade === "black" ? `<path d="${hex}" fill="#1b1714"/>` : shade === "grey" ? `<path d="${hex}" fill="#4a423a"/>` : shade === "highlight" ? `<path d="${hex}" fill="#7a5a2a"/>` : "";
  const inner = sides === 6 ? `<rect x="18" y="18" width="28" height="28" rx="3"/><circle cx="26" cy="26" r="2" fill="${C}"/><circle cx="38" cy="38" r="2" fill="${C}"/>`
    : sides === 10 ? `<path d="M32 6 L32 24 M10 19 L22 30 L32 24 L42 30 L54 19 M22 30 L32 58 L42 30"/>`
    : `<path d="M32 6 L20 36 L44 36 Z M10 19 L20 36 M54 19 L44 36 M20 36 L32 58 L44 36 M10 45 L20 36 M54 45 L44 36"/>`;
  return svg(`${bg}<path d="${hex}"/>${inner}`);
};

export const ICONS = {
  "angel": svg(`<ellipse cx="32" cy="10" rx="9" ry="3"/><circle cx="32" cy="22" r="6"/><path d="M26 32 L20 56 L44 56 L38 32 Z"/><path d="M26 32 C14 26 8 34 6 44 C14 40 20 40 24 42 M38 32 C50 26 56 34 58 44 C50 40 44 40 40 42"/>`),
  "aura": svg(`<circle cx="32" cy="32" r="8"/><circle cx="32" cy="32" r="16" stroke-dasharray="4 4"/><circle cx="32" cy="32" r="25" stroke-dasharray="2 6"/>`),
  "axe": svg(`<path d="M18 58 L40 14"/><path d="M34 12 C42 4 56 8 58 18 C56 28 44 32 36 28 C40 22 40 18 34 12 Z" fill="${C}"/>`),
  "biohazard": svg(`<circle cx="32" cy="20" r="10"/><circle cx="21" cy="40" r="10"/><circle cx="43" cy="40" r="10"/><circle cx="32" cy="33" r="5" fill="${C}"/><circle cx="32" cy="33" r="20" stroke-dasharray="3 5"/>`),
  "blind": svg(`<path d="M6 32 C16 18 48 18 58 32 C48 46 16 46 6 32 Z"/><circle cx="32" cy="32" r="7"/><path d="M12 54 L52 10"/>`),
  "blood": svg(`<path d="M32 8 C26 20 16 30 16 40 C16 50 23 56 32 56 C41 56 48 50 48 40 C48 30 38 20 32 8 Z" fill="#8a1c1c"/><path d="M24 42 C24 47 27 50 31 50"/>`),
  "bones": svg(`<path d="M16 48 L48 16 M16 16 L48 48"/><circle cx="13" cy="51" r="4"/><circle cx="51" cy="13" r="4"/><circle cx="13" cy="13" r="4"/><circle cx="51" cy="51" r="4"/>`),
  "book": svg(`<path d="M32 16 C24 10 14 10 8 12 L8 52 C14 50 24 50 32 56 C40 50 50 50 56 52 L56 12 C50 10 40 10 32 16 Z"/><path d="M32 16 L32 56"/><path d="M14 22 L26 22 M14 30 L26 30 M38 22 L50 22 M38 30 L50 30" stroke-width="2"/>`),
  "bow": svg(`<path d="M18 6 C44 14 44 50 18 58"/><path d="M18 6 L18 58" stroke-width="1.5"/><path d="M12 32 L56 32 M50 26 L56 32 L50 38"/>`),
  "cancel": svg(`<circle cx="32" cy="32" r="24"/><path d="M15 49 L49 15"/>`),
  "claw": svg(`<path d="M14 54 C18 38 22 24 30 8 M26 56 C30 40 34 28 42 12 M38 58 C42 44 46 34 54 20"/>`),
  "clockwork": svg(`<circle cx="26" cy="30" r="10"/><path d="M26 14 L26 18 M26 42 L26 46 M10 30 L14 30 M38 30 L42 30 M15 19 L18 22 M34 38 L37 41 M15 41 L18 38 M34 22 L37 19"/><circle cx="46" cy="46" r="7"/><path d="M46 35 L46 38 M46 54 L46 57 M35 46 L38 46 M54 46 L57 46"/>`),
  "combat": svg(`<path d="M12 52 L44 20 M44 20 L50 10 L54 14 L44 20 M52 52 L20 20 M20 20 L14 10 L10 14 L20 20"/><path d="M16 44 L20 48 M48 44 L44 48"/>`),
  "d10-grey": die(10, "grey"),
  "d20-black": die(20, "black"),
  "d20-grey": die(20, "grey"),
  "d20-highlight": die(20, "highlight"),
  "d6-grey": die(6, "grey"),
  "dagger": svg(`<path d="M32 6 L37 36 L27 36 Z" fill="${C}"/><path d="M22 38 L42 38 M32 38 L32 54"/><circle cx="32" cy="57" r="3"/>`),
  "daze": svg(`<circle cx="32" cy="36" r="16"/><path d="M14 14 L18 18 M18 14 L14 18 M30 8 L34 12 M34 8 L30 12 M46 14 L50 18 M50 14 L46 18"/><path d="M26 34 L28 36 M38 34 L36 36 M26 44 C30 40 34 48 38 44"/>`),
  "degen": svg(`<path d="M32 8 L32 48 M20 36 L32 48 L44 36"/><path d="M14 56 L50 56" stroke="${A}"/>`),
  "dice-target": svg(`<circle cx="32" cy="32" r="22"/><circle cx="32" cy="32" r="12"/><path d="M32 4 L32 14 M32 50 L32 60 M4 32 L14 32 M50 32 L60 32"/>`),
  "direction": svg(`<path d="M32 6 L50 54 L32 44 L14 54 Z"/>`),
  "door-exit": svg(`<path d="M14 58 L14 8 L38 8 L38 58"/><path d="M38 8 L50 14 L50 58 L38 58"/><circle cx="33" cy="34" r="2" fill="${C}"/>`),
  "downgrade": svg(`<path d="M32 10 L32 50 M18 36 L32 50 L46 36"/><path d="M18 22 L32 36 L46 22" stroke="${A}"/>`),
  "explosion": svg(`<path d="M32 4 L37 22 L54 12 L44 28 L60 34 L42 38 L50 56 L34 44 L26 60 L24 42 L6 46 L18 32 L6 18 L24 22 Z"/>`),
  "eye": svg(`<path d="M6 32 C16 18 48 18 58 32 C48 46 16 46 6 32 Z"/><circle cx="32" cy="32" r="8"/><circle cx="32" cy="32" r="3" fill="${C}"/>`),
  "falling": svg(`<circle cx="36" cy="14" r="6"/><path d="M34 20 L28 36 L36 46 M28 36 L18 30 M34 24 L46 20 M28 36 L22 50"/><path d="M8 56 L56 56" stroke-dasharray="4 4"/>`),
  "fire": svg(`<path d="M32 6 C40 18 50 24 48 40 C46 52 38 58 32 58 C24 58 16 52 16 42 C16 32 24 28 24 18 C30 24 30 30 32 32 C34 24 34 14 32 6 Z"/><path d="M32 56 C28 56 24 52 26 46 C28 42 32 40 32 36 C36 40 40 44 38 50 C37 54 35 56 32 56 Z" fill="${A}" stroke="none"/>`),
  "frozen": svg(`<path d="M32 6 L32 58 M9 19 L55 45 M9 45 L55 19"/><path d="M26 10 L32 16 L38 10 M26 54 L32 48 L38 54 M12 26 L18 24 L14 18 M50 46 L46 40 L52 38 M12 38 L18 40 L14 46 M50 18 L46 24 L52 26" stroke-width="2"/>`),
  "hammer": svg(`<path d="M22 56 L40 22"/><path d="M28 12 L52 24 L46 36 L22 24 Z" fill="${C}"/>`),
  "holy-shield": svg(`<path d="M32 6 L54 14 C54 36 46 50 32 58 C18 50 10 36 10 14 Z"/><path d="M32 18 L32 46 M22 28 L42 28" stroke="${A}"/>`),
  "house": svg(`<path d="M8 30 L32 10 L56 30"/><path d="M14 26 L14 56 L50 56 L50 26"/><path d="M27 56 L27 40 L37 40 L37 56"/>`),
  "invisible": svg(`<path d="M20 52 L20 24 C20 14 26 8 32 8 C38 8 44 14 44 24 L44 52 L39 46 L34 52 L30 46 L25 52 Z" stroke-dasharray="4 4"/><circle cx="27" cy="24" r="2" fill="${C}"/><circle cx="37" cy="24" r="2" fill="${C}"/>`),
  "jar": svg(`<path d="M22 10 L42 10 M24 10 L24 18 C16 22 14 30 14 40 C14 52 20 56 32 56 C44 56 50 52 50 40 C50 30 48 22 40 18 L40 10"/><path d="M18 34 L46 34" stroke="${A}"/>`),
  "lightning": svg(`<path d="M36 4 L16 36 L30 36 L24 60 L48 26 L34 26 Z" fill="${C}"/>`),
  "mace": svg(`<path d="M20 58 L36 28"/><circle cx="42" cy="18" r="10" fill="${C}"/><path d="M42 4 L42 8 M56 18 L52 18 M52 8 L49 11 M52 28 L49 25 M32 8 L35 11"/>`),
  "net": svg(`<path d="M8 8 L56 56 M20 8 L56 44 M32 8 L56 32 M8 20 L44 56 M8 32 L32 56 M56 8 L8 56 M44 8 L8 44 M32 8 L8 32 M56 20 L20 56 M56 32 L32 56" stroke-width="2"/>`),
  "padlock": svg(`<rect x="14" y="28" width="36" height="28" rx="3"/><path d="M22 28 L22 20 C22 12 42 12 42 20 L42 28"/><path d="M32 38 L32 46"/>`),
  "pawprint": svg(`<ellipse cx="32" cy="44" rx="11" ry="9" fill="${C}"/><ellipse cx="16" cy="30" rx="4" ry="6" fill="${C}"/><ellipse cx="25" cy="20" rx="4" ry="6" fill="${C}"/><ellipse cx="39" cy="20" rx="4" ry="6" fill="${C}"/><ellipse cx="48" cy="30" rx="4" ry="6" fill="${C}"/>`),
  "poison": svg(`<path d="M24 8 L40 8 M28 8 L28 20 C18 24 14 32 14 40 C14 52 22 56 32 56 C42 56 50 52 50 40 C50 32 46 24 36 20 L36 8"/><circle cx="32" cy="38" r="6"/><path d="M28 46 L36 46 M30 44 L30 48 M34 44 L34 48" stroke-width="2"/>`),
  "portal": svg(`<ellipse cx="32" cy="32" rx="16" ry="26"/><ellipse cx="32" cy="32" rx="9" ry="17" stroke="${A}"/><ellipse cx="32" cy="32" rx="3" ry="8"/>`),
  "possession": svg(`<circle cx="32" cy="26" r="14"/><path d="M26 22 L28 26 M38 22 L36 26 M26 34 C30 30 34 30 38 34"/><path d="M18 40 C12 48 14 54 20 56 C20 50 24 48 28 46 M46 40 C52 48 50 54 44 56 C44 50 40 48 36 46" stroke="${A}"/>`),
  "regen": svg(`<path d="M32 56 L32 16 M18 30 L32 16 L46 30"/><path d="M14 56 L50 56" stroke="${A}"/>`),
  "shield": svg(`<path d="M32 6 L54 14 C54 36 46 50 32 58 C18 50 10 36 10 14 Z"/><path d="M32 6 L32 58" stroke-width="2"/>`),
  "skull": svg(`<path d="M14 30 C14 16 22 8 32 8 C42 8 50 16 50 30 C50 38 46 42 44 44 L44 54 L20 54 L20 44 C18 42 14 38 14 30 Z"/><circle cx="24" cy="30" r="5" fill="${C}"/><circle cx="40" cy="30" r="5" fill="${C}"/><path d="M28 54 L28 48 M36 54 L36 48 M30 40 L32 36 L34 40" stroke-width="2"/>`),
  "sleep": svg(`<path d="M14 18 L28 18 L14 32 L28 32 M34 30 L44 30 L34 40 L44 40 M46 44 L54 44 L46 52 L54 52"/>`),
  "sound": svg(`<path d="M10 24 L20 24 L32 12 L32 52 L20 40 L10 40 Z"/><path d="M40 24 C44 28 44 36 40 40 M46 18 C54 26 54 38 46 46"/>`),
  "statue": svg(`<circle cx="32" cy="14" r="6"/><path d="M26 22 L38 22 L40 42 L24 42 Z"/><path d="M18 42 L46 42 L46 50 L18 50 Z M14 50 L50 50 L50 56 L14 56 Z"/>`),
  "stone-path": svg(`<ellipse cx="20" cy="50" rx="9" ry="5"/><ellipse cx="38" cy="38" rx="8" ry="5"/><ellipse cx="26" cy="26" rx="7" ry="4"/><ellipse cx="40" cy="14" rx="6" ry="4"/>`),
  "stoned": svg(`<path d="M12 48 L18 22 L32 12 L48 18 L54 40 L42 54 L22 56 Z"/><path d="M18 22 L30 30 L48 18 M30 30 L42 54 M30 30 L22 56" stroke-width="2"/>`),
  "sun": svg(`<circle cx="32" cy="32" r="11"/><path d="M32 6 L32 14 M32 50 L32 58 M6 32 L14 32 M50 32 L58 32 M13 13 L19 19 M45 45 L51 51 M13 51 L19 45 M45 19 L51 13"/>`),
  "sword": svg(`<path d="M32 4 L36 12 L36 40 L28 40 L28 12 Z"/><path d="M18 42 L46 42 M32 42 L32 54"/><circle cx="32" cy="58" r="3"/>`),
  "tankard": svg(`<path d="M14 16 L42 16 L42 54 L14 54 Z"/><path d="M42 24 C54 24 54 44 42 44"/><path d="M14 22 C18 14 22 18 26 12 C30 18 34 12 38 16 C40 14 42 16 42 18" stroke="${A}"/>`),
  "target": svg(`<circle cx="32" cy="32" r="24"/><circle cx="32" cy="32" r="15"/><circle cx="32" cy="32" r="5" fill="${C}"/>`),
  "terror": svg(`<circle cx="32" cy="30" r="20"/><circle cx="24" cy="26" r="4"/><circle cx="40" cy="26" r="4"/><ellipse cx="32" cy="40" rx="5" ry="7"/><path d="M12 56 L18 50 M52 56 L46 50" stroke-width="2"/>`),
  "tombstone": svg(`<path d="M16 56 L16 22 C16 10 48 10 48 22 L48 56"/><path d="M8 56 L56 56 M32 22 L32 40 M24 28 L40 28"/>`),
  "unconscious": svg(`<path d="M8 46 L56 46"/><circle cx="16" cy="40" r="6"/><path d="M22 40 L50 40 L54 34"/><path d="M30 14 L38 14 L30 22 L38 22 M42 6 L48 6 L42 12 L48 12" stroke-width="2"/>`),
  "upgrade": svg(`<path d="M32 54 L32 14 M18 28 L32 14 L46 28"/><path d="M18 42 L32 28 L46 42" stroke="${A}"/>`),
  "waterfall": svg(`<path d="M10 10 L54 10 M16 10 L16 46 M26 10 L26 50 M36 10 L36 46 M46 10 L46 50"/><path d="M8 54 C14 50 20 58 26 54 C32 50 38 58 44 54 C48 52 52 54 56 54"/>`),
  "windmill": svg(`<path d="M26 58 L30 30 L34 30 L38 58 Z"/><path d="M32 30 L12 10 M32 30 L52 10 M32 30 L12 50 M32 30 L52 50" stroke-width="2"/><path d="M12 10 L20 8 L22 16 M52 10 L54 18 L46 20 M12 50 L10 42 L18 40 M52 50 L44 52 L42 44"/>`),
  "wing": svg(`<path d="M8 40 C16 18 34 10 56 10 C50 18 50 22 52 26 C44 26 40 30 40 34 C34 34 30 38 30 42 C22 40 14 44 8 40 Z"/>`)
};

if ( process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) ) {
  fs.mkdirSync(OUT, {recursive: true});
  for ( const [name, text] of Object.entries(ICONS) ) fs.writeFileSync(path.join(OUT, `${name}.svg`), text);
  console.log(`${Object.keys(ICONS).length} icons written to ${OUT}`);
}
