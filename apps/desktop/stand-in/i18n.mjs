/**
 * game.i18n for the WoDX stand-in: the language files of the system and the active modules, read once at start.
 * Nested keys ({"wod": {"sheet": {"vampire": "Vampire"}}}) are reached by their dotted path, as in Foundry; a key
 * with no translation is returned unchanged. As in Foundry, English is read first as the fallback and the chosen
 * language over it: a key the chosen language lacks shows in English.
 */
import {isPlainObject} from "./utils.mjs";

/** Flatten nested translations to dotted keys; a key already flat ("wod.a.b") is kept as it is. */
export function flattenTranslations(obj, prefix = "", out = {}) {
  for ( const [k, v] of Object.entries(obj ?? {}) ) {
    const key = prefix ? `${prefix}.${k}` : k;
    if ( isPlainObject(v) ) flattenTranslations(v, key, out);
    else out[key] = v;
  }
  return out;
}

export function makeI18n(lang = "en") {
  const translations = {};
  const fallback = {};
  const i18n = {
    lang,
    translations,
    _fallback: fallback,
    /** Add one language file's contents; later files win on the same key, as later packages do in Foundry. */
    add(data) { Object.assign(translations, flattenTranslations(data)); },
    /** Add one English file, used for keys the chosen language does not have. */
    addFallback(data) { Object.assign(fallback, flattenTranslations(data)); },
    has(key, useFallback = true) {
      if ( typeof key !== "string" ) return false;
      return key in translations || (useFallback && key in fallback);
    },
    localize(key) {
      if ( typeof key !== "string" ) return key;
      const v = translations[key] ?? fallback[key];
      return typeof v === "string" ? v : key;
    },
    format(key, data = {}) {
      const s = i18n.localize(key);
      return String(s).replace(/\{([^{}]+)\}/g, (m, k) => (k in data ? String(data[k]) : m));
    },
    /** Localize every string value of an object whose value is a key (Foundry's localizeObject). */
    localizeObject(obj, {inplace = true} = {}) {
      const out = inplace ? obj : structuredClone(obj);
      for ( const [k, v] of Object.entries(out) ) {
        if ( typeof v === "string" ) out[k] = i18n.localize(v);
        else if ( isPlainObject(v) ) i18n.localizeObject(v, {inplace: true});
      }
      return out;
    },
    getListFormatter({style = "long", type = "conjunction"} = {}) { return new Intl.ListFormat(lang, {style, type}); },
    sortObjects(objects, key) {
      const collator = new Intl.Collator(lang);
      return objects.sort((a, b) => collator.compare(a[key] ?? "", b[key] ?? ""));
    }
  };
  return i18n;
}

/** Read the English (or chosen) language files a package lists in its manifest. */
export async function loadPackageLanguages(i18n, manifest, base, fetchJson) {
  for ( const l of manifest?.languages ?? [] ) {
    if ( l.lang !== i18n.lang ) continue;
    try { i18n.add(await fetchJson(`${base}/${l.path}`)); }
    catch (err) { console.warn(`WoDX stand-in | language file ${base}/${l.path} could not be read`, err); }
  }
}
