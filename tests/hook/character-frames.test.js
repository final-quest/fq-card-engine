import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import CharacterFrames from "../../src/domain/interface/window/character-frames.js";
import HandBoard from "../../src/domain/interface/window/hand-board.js";
import HandLayout from "../../src/domain/interface/window/hand-layout.js";
import "../../src/hook/character-frames.hook.js";

/**
 * Couvre le branchement des cadres de personnage sur les hooks de Foundry :
 * chaque événement qui change ce que le panneau montre doit lui demander un
 * nouveau rendu, et rien d'autre.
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
 * @returns {*[]} Ce que chaque gestionnaire a rendu.
 */
function fire(name, ...args) {
    return (HANDLERS.get(name) ?? []).map(handler => handler(...args));
}

let request;

beforeEach(() => {
    request = vi.spyOn(CharacterFrames, "requestRender").mockImplementation(() => {});
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe("character-frames.hook — le panneau suit le jeu", () => {
    it("interface prête : le panneau est posé d'après le réglage du joueur", () => {
        const refresh = vi.spyOn(CharacterFrames, "refresh").mockResolvedValue();

        fire("ready");

        expect(refresh).toHaveBeenCalledTimes(1);
    });

    it("interface prête, pose impossible : l'erreur est journalisée, pas propagée", async () => {
        const failure = new Error("pas d'interface");
        vi.spyOn(CharacterFrames, "refresh").mockRejectedValue(failure);
        const log = vi.spyOn(console, "error").mockImplementation(() => {});

        fire("ready");
        await Promise.resolve();
        await Promise.resolve();

        expect(log).toHaveBeenCalledWith(expect.stringContaining("Cadres de personnage"), failure);
    });

    it("acteur mis à jour : transmis au panneau, qui juge s'il le concerne", () => {
        const updated = vi.spyOn(CharacterFrames, "onActorUpdated").mockImplementation(() => {});
        const actor = {id: "fox"}, change = {system: {fq: {mana: {value: 1}}}};

        fire("updateActor", actor, change);

        expect(updated).toHaveBeenCalledWith(actor, change);
    });

    it.each(["createActiveEffect", "updateActiveEffect", "deleteActiveEffect"])("%s : transmis au panneau", hook => {
        const changed = vi.spyOn(CharacterFrames, "onEffectChanged").mockImplementation(() => {});
        const effect = {parent: {documentName: "Actor", id: "fox"}};

        fire(hook, effect);

        expect(changed).toHaveBeenCalledWith(effect);
    });

    it.each([
        HandBoard.ACTOR_CHANGED_HOOK, HandLayout.MAIN_CHANGED_HOOK, "fq-card-engine.deckRebuilt",
        "combatStart", "updateCombat", "deleteCombat", "deleteActor"
    ])("%s : nouveau rendu", hook => {
        expect(HANDLERS.has(hook)).toBe(true);

        fire(hook, {});

        expect(request).toHaveBeenCalledTimes(1);
    });

    it.each(["createSetting", "updateSetting"])("%s du groupe principal : nouveau rendu", hook => {
        fire(hook, {key: "dnd5e.primaryParty"});

        expect(request).toHaveBeenCalledTimes(1);
    });

    it.each(["createSetting", "updateSetting"])("%s d'un autre réglage : rien", hook => {
        fire(hook, {key: "core.rollMode"});
        fire(hook, undefined);

        expect(request).not.toHaveBeenCalled();
    });
});
