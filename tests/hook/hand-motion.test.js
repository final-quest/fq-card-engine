import {afterEach, describe, expect, it, vi} from "vitest";
import HandBoard from "../../src/domain/interface/window/hand-board.js";
import HandMotion from "../../src/domain/interface/window/hand-motion.js";
import HandStow from "../../src/domain/interface/window/hand-stow.js";
import "../../src/hook/hand-motion.hook.js";

/**
 * Couvre le branchement des transitions de la main sur le combat : le tour qui
 * passe réveille la main du personnage qui le prend, une barre qui reçoit son
 * personnage est relevée pour que ses prochains tours comptent, et la fin d'un
 * combat range les mains.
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
    HandStow.close();
});

describe("hand-motion.hook — les mains suivent le tour de combat", () => {
    it.each(["updateCombat", "deleteCombat", HandBoard.ACTOR_CHANGED_HOOK])("%s : le tour est relevé", (hook) => {
        const followTurn = vi.spyOn(HandMotion, "followTurn").mockImplementation(() => {});

        fire(hook, {id: "fight"}, {turn: 1});

        expect(followTurn).toHaveBeenCalledExactlyOnceWith();
    });
});

describe("hand-motion.hook — la fin d'un combat range les mains", () => {
    it("tant qu'aucun combat ne s'est achevé, les cartes qui partent ne sont pas rangées", () => {
        expect(HandStow.isOpen()).toBe(false);
    });

    it("deleteCombat : les cartes qui quitteront les mains dans les instants qui suivent seront rangées", () => {
        vi.spyOn(HandMotion, "followTurn").mockImplementation(() => {});

        fire("deleteCombat", {id: "fight"});

        expect(HandStow.isOpen()).toBe(true);
        expect(HandStow.isOpen(Date.now() + HandStow.WINDOW_MS + 1000)).toBe(false);
    });

    it("createCombat : un autre combat commence, son rappel des cartes n'est pas un rangement", () => {
        vi.spyOn(HandMotion, "followTurn").mockImplementation(() => {});
        fire("deleteCombat", {id: "fight"});

        fire("createCombat", {id: "suivant"});

        expect(HandStow.isOpen()).toBe(false);
    });

    it.each(["updateCombat", HandBoard.ACTOR_CHANGED_HOOK])("%s : ne range rien", (hook) => {
        vi.spyOn(HandMotion, "followTurn").mockImplementation(() => {});

        fire(hook, {id: "fight"}, {turn: 1});

        expect(HandStow.isOpen()).toBe(false);
    });

    it("createCombat ne réveille aucune main", () => {
        const followTurn = vi.spyOn(HandMotion, "followTurn").mockImplementation(() => {});

        fire("createCombat", {id: "suivant"});

        expect(followTurn).not.toHaveBeenCalled();
    });
});
