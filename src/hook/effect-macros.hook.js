import Fx from "../domain/engine/shared/fx.js";

// Les macros d'effet vivent dans le monde sous forme de copies du compendium,
// importées au premier effet qui les lance. Une copie ne suit pas son
// compendium : au démarrage, le MJ remet à jour celles qu'une nouvelle version
// du moteur a laissées en arrière.
Hooks.once("ready", () => {
    Fx.refreshImportedMacros().catch(error =>
        console.error("fq-card-engine | Macros d'effet non rafraîchies", error));
});
