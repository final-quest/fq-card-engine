import {afterEach, describe, expect, it, vi} from "vitest";
import HandLayout from "../../src/domain/interface/window/hand-layout.js";
import "../../src/hook/hand-layout.hook.js";

/**
 * Couvre le branchement de la disposition des mains sur les hooks de Foundry :
 * l'interface qui s'installe la met en place, puis la liste des joueurs qui se
 * redessine et la fenêtre qui change de taille la font remesurer.
 */

// Les hooks sont posés à l'import du fichier : leurs gestionnaires sont relevés
// une fois, avant que les suites ne remettent les espions à zéro.
const HANDLERS = new Map();
for (const [name, handler] of [...Hooks.on.mock.calls, ...Hooks.once.mock.calls]) {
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

describe("hand-layout.hook — la disposition suit l'interface", () => {
    it("interface prête : la disposition est mise en place", () => {
        const apply = vi.spyOn(HandLayout, "apply").mockImplementation(() => {});
        vi.spyOn(window, "addEventListener").mockImplementation(() => {});

        fire("ready");

        expect(apply).toHaveBeenCalledTimes(1);
    });

    it("fenêtre redimensionnée : la liste des joueurs est remesurée", () => {
        vi.spyOn(HandLayout, "apply").mockImplementation(() => {});
        const measure = vi.spyOn(HandLayout, "measure").mockImplementation(() => {});
        const listen = vi.spyOn(window, "addEventListener").mockImplementation(() => {});

        fire("ready");
        const [, onResize] = listen.mock.calls.find(([type]) => type === "resize");
        onResize();

        expect(measure).toHaveBeenCalledTimes(1);
    });

    it("liste des joueurs redessinée par Foundry : remesurée, sans tout remettre en place", () => {
        const apply = vi.spyOn(HandLayout, "apply").mockImplementation(() => {});
        const measure = vi.spyOn(HandLayout, "measure").mockImplementation(() => {});

        fire("renderPlayers");

        expect(measure).toHaveBeenCalledTimes(1);
        expect(apply).not.toHaveBeenCalled();
    });
});
