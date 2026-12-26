import HandBoard from "../domain/interface/window/hand-board.js";
import HandMotion from "../domain/interface/window/hand-motion.js";

// La main du personnage qui prend son tour se réveille. Une barre qui reçoit
// ou change de personnage est relevée au passage, sans rien jouer : c'est à
// partir de là que ses changements de tour comptent.
for (const hook of ["updateCombat", "deleteCombat", HandBoard.ACTOR_CHANGED_HOOK]) {
    Hooks.on(hook, () => HandMotion.followTurn());
}
