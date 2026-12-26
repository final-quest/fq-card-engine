import {afterEach, describe, expect, it, vi} from "vitest";
import HandBoard from "../../src/domain/interface/window/hand-board.js";
import HandMotion from "../../src/domain/interface/window/hand-motion.js";
import "../../src/hook/hand-motion.hook.js";

/**
 * Couvre le branchement des transitions de la main sur le combat : le tour qui
 * passe réveille la main du personnage qui le prend, et une barre qui reçoit
 * son personnage est relevée pour que ses prochains tours comptent.
 */

// Les hooks sont posés à l'import du fichier : leurs gestionnaires sont relevés
// une fois, avant que les suites ne remettent les espions à zéro.
const HANDLERS = new Map();
for (const [name, handler] of Hooks.on.mock.calls) {
    HANDLERS.set(name, [...(HANDLERS.get(name) ?? []), handler]);
}

/**
 * Déclenche tous les gestionnaires posés sur un hook.
 *
 * @param {string} name - Le hook.
 * @param {...*}   args - Ses arguments.
 *
 * @returns {void}
 */
function fire(name, ...args) {
    for (const handler of HANDLERS.get(name) ?? []) {
        handler(...args);
    }
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe("hand-motion.hook — les mains suivent le tour de combat", () => {
    it.each(["updateCombat", "deleteCombat", HandBoard.ACTOR_CHANGED_HOOK])("%s : le tour est relevé", (hook) => {
        const followTurn = vi.spyOn(HandMotion, "followTurn").mockImplementation(() => {});

        fire(hook, {id: "fight"}, {turn: 1});

        expect(followTurn).toHaveBeenCalledExactlyOnceWith();
    });
});
