import CharacterFrames from "../domain/interface/window/character-frames.js";
import HandBoard from "../domain/interface/window/hand-board.js";
import HandLayout from "../domain/interface/window/hand-layout.js";

// Cadres de personnage : le panneau se pose une fois l'interface prête, puis se
// rend à nouveau dès que change ce qu'il montre. Chaque demande est regroupée
// (`requestRender`) ; cadres masqués par le joueur, elle ne rend aucun gabarit.

Hooks.once("ready", () => {
    CharacterFrames.refresh()
        .catch(e => console.error("fq-card-engine | Cadres de personnage impossibles à poser", e));
});

// Points de vie, réserves, jets de sauvegarde contre la mort ; mais aussi les
// droits sur une fiche et les membres d'un groupe, qui changent la liste.
Hooks.on("updateActor", (actor, change) => CharacterFrames.onActorUpdated(actor, change));

// Le statut « mort » et les maximums de réserve viennent d'effets actifs, dont
// la pose ou la fin ne déclenche aucun `updateActor`.
for (const hook of ["createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]) {
    Hooks.on(hook, effect => CharacterFrames.onEffectChanged(effect));
}

// Ce qui change la liste des cadres ou le tour : une barre de main qui change
// d'acteur, une autre main posée devant, une main construite, un combat qui
// commence, avance ou finit, un combattant qui y entre ou en sort.
for (const hook of [HandBoard.ACTOR_CHANGED_HOOK, HandLayout.MAIN_CHANGED_HOOK, "fq-card-engine.deckRebuilt",
    "combatStart", "updateCombat", "deleteCombat", "createCombatant", "deleteCombatant", "deleteActor"]) {
    Hooks.on(hook, () => CharacterFrames.requestRender());
}

// Le monde désigne un autre groupe principal : les alliés ne sont plus les mêmes.
for (const hook of ["createSetting", "updateSetting"]) {
    Hooks.on(hook, setting => {
        if (setting?.key === "dnd5e.primaryParty") {
            CharacterFrames.requestRender();
        }
    });
}
