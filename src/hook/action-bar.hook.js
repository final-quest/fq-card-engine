import ActionBar from "../domain/interface/window/action-bar.js";
import HandBoard from "../domain/interface/window/hand-board.js";
import HandLayout from "../domain/interface/window/hand-layout.js";

// Barre d'actions : elle se pose une fois l'interface prête — la barre de
// macros de Foundry, dont elle prend la place, est alors dans la page —, puis
// se repeint dès que change ce qu'elle montre. Chaque demande est regroupée
// (`requestRefresh`).

Hooks.once("ready", () => {
    ActionBar.mount()
        .catch(e => console.error("fq-card-engine | Barre d'actions impossible à poser", e));
});

// Foundry redessine sa barre de macros à chaque changement : le bouton qui
// rend sa place à la barre d'actions y est reposé.
Hooks.on("renderHotbar", (_app, element) => ActionBar.addHotbarSwitch(element));

// Ce qui change le personnage de la barre, ses réserves, son arme équipée ou
// le tour de combat : une barre de main qui change d'acteur, une autre main
// posée devant, un acteur ou un objet modifié, un effet posé ou levé, un
// combat qui commence, avance ou finit. Et ce qui change la place qu'elle a à
// la suite des plaques : la barre latérale de Foundry repliée, dépliée ou
// passée à un autre onglet, la fenêtre redimensionnée.
window.addEventListener("resize", () => ActionBar.requestRefresh());
for (const hook of [HandBoard.ACTOR_CHANGED_HOOK, HandLayout.MAIN_CHANGED_HOOK, "collapseSidebar", "changeSidebarTab",
    "updateActor", "createItem", "updateItem", "deleteItem",
    "createActiveEffect", "updateActiveEffect", "deleteActiveEffect",
    "combatStart", "createCombat", "updateCombat", "deleteCombat"]) {
    Hooks.on(hook, () => ActionBar.requestRefresh());
}
