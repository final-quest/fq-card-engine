import {afterEach, describe, expect, it, vi} from "vitest";
import TokenResources from "../../src/domain/interface/token-resources.js";
import "../../src/hook/token-resources.hook.js";

/**
 * Couvre le branchement des plaques de réserves sur les hooks de Foundry : le
 * rafraîchissement d'un jeton, la mise à jour d'un acteur et le changement d'un
 * effet atteignent chacun la bonne entrée du module.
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

describe("token-resources.hook — les plaques suivent la scène", () => {
    it("jeton rafraîchi par Foundry : sa plaque est mise à jour", () => {
        const refresh = vi.spyOn(TokenResources, "refresh").mockImplementation(() => {});
        const token = {id: "t1"};

        fire("refreshToken", token, {refreshPosition: true});

        expect(refresh).toHaveBeenCalledTimes(1);
        expect(refresh).toHaveBeenCalledWith(token);
    });

    it("acteur mis à jour : transmis au module, qui juge si ses réserves sont touchées", () => {
        const updated = vi.spyOn(TokenResources, "onActorUpdated").mockImplementation(() => {});
        const actor = {id: "fox"}, change = {system: {fq: {zeal: {value: 4}}}};

        fire("updateActor", actor, change);

        expect(updated).toHaveBeenCalledWith(actor, change);
    });

    it.each(["createActiveEffect", "updateActiveEffect", "deleteActiveEffect"])("%s : transmis au module", hook => {
        const changed = vi.spyOn(TokenResources, "onEffectChanged").mockImplementation(() => {});
        const effect = {parent: {documentName: "Actor"}};

        fire(hook, effect);

        expect(changed).toHaveBeenCalledWith(effect);
    });
});
