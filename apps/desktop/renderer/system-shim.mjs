/**
 * The few parts of the upstream worldofdarkness system that WoDX Chronicle reads at start: its era settings and
 * CONFIG.worldofdarkness era names. The system itself is not loaded in this trial; these values match the ones the
 * repo's harness mock uses (tools/harness/foundry-mock.mjs).
 */
export function installSystemShim() {
  CONFIG.worldofdarkness = {
    era: {modern: "wod.era.modern", victorian: "wod.era.victorian", darkages: "wod.era.darkages",
      classical: "wod.era.classical", livinggods: "wod.era.livinggods"},
    sheettype: {mortal: "Mortal", vampire: "Vampire", werewolf: "Werewolf", mage: "Mage"},
    defaultMortalEra: "modern", defaultVampireEra: "modern", defaultWerewolfEra: "modern", defaultMageEra: "modern"
  };
  const all = ["modern", "victorian", "darkages", "classical", "livinggods"];
  const choices = {eraMortal: all, eraVampire: all, eraWerewolf: ["modern", "victorian", "darkages"], eraMage: ["modern", "victorian"]};
  for ( const [key, list] of Object.entries(choices) ) {
    game.settings.register("worldofdarkness", key, {scope: "world", config: false, type: String, default: "modern",
      choices: Object.fromEntries(list.map(c => [c, c]))});
  }
}
