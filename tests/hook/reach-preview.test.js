import {afterEach, describe, expect, it, vi} from "vitest";
import ReachPreview from "../../src/domain/interface/targeting/reach-preview.js";
import "../../src/hook/reach-preview.hook.js";

/**
 * Couvre le branchement de l'aperçu de portée sur la scène : un jeton qui
 * bouge, arrive ou part le fait recalculer, une scène redessinée le fait
 * reposer.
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

describe("reach-preview.hook — l'aperçu de portée suit la scène", () => {
    it.each(["updateToken", "createToken", "deleteToken"])("%s : l'aperçu en cours est recalculé", (hook) => {
        const refresh = vi.spyOn(ReachPreview, "refresh").mockImplementation(() => {});

        fire(hook, {id: "t1"}, {x: 300});

        expect(refresh).toHaveBeenCalledExactlyOnceWith();
    });

    it("scène redessinée : l'aperçu est reposé sur ses calques neufs", () => {
        const refresh = vi.spyOn(ReachPreview, "refresh").mockImplementation(() => {});

        fire("canvasReady", {});

        expect(refresh).toHaveBeenCalledExactlyOnceWith({redrawn: true});
    });

    it("un seul abonnement par hook", () => {
        for (const hook of ["updateToken", "createToken", "deleteToken", "canvasReady"]) {
            expect(HANDLERS.get(hook), hook).toHaveLength(1);
        }
    });
});
