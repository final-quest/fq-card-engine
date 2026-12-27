import HandBoard from "../domain/interface/window/hand-board.js";
import HandMotion from "../domain/interface/window/hand-motion.js";
import HandStow from "../domain/interface/window/hand-stow.js";

// La main du personnage qui prend son tour se réveille. Une barre qui reçoit
// ou change de personnage est relevée au passage, sans rien jouer : c'est à
// partir de là que ses changements de tour comptent.
for (const hook of ["updateCombat", "deleteCombat", HandBoard.ACTOR_CHANGED_HOOK]) {
    Hooks.on(hook, () => HandMotion.followTurn());
}

// La fin d'un combat range les mains : les cartes qui les quittent dans les
// instants qui suivent — le MJ les rappelle au deck — s'enfoncent et
// s'effacent l'une après l'autre. Un combat qui commence referme la fenêtre :
// le rappel qui l'ouvre n'est pas un rangement.
Hooks.on("deleteCombat", () => HandStow.open());
Hooks.on("createCombat", () => HandStow.close());
