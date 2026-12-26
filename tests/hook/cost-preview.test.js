import {afterEach, describe, expect, it, vi} from "vitest";
import CostPreview from "../../src/domain/interface/window/cost-preview.js";
import ResourceHandler from "../../src/domain/engine/shared/resource-handler.js";
import "../../src/hook/cost-preview.hook.js";

/**
 * Couvre le branchement de l'aperçu de coût sur ce que le moteur annonce : un
 * jeu refusé faute de réserve fait trembler cette réserve.
 */

// Les hooks sont posés à l'import du fichier : leurs gestionnaires sont relevés
// une fois, avant que les suites ne remettent les espions à zéro.
const HANDLERS = new Map();
for (const [name, handler] of Hooks.on.mock.calls) {
    HANDLERS.set(name, [...(HANDLERS.get(name) ?? []), handler]);
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe("cost-preview.hook — un jeu refusé fait trembler la réserve qui a manqué", () => {
    it("le refus annoncé par le moteur est transmis tel quel : l'acteur, puis la réserve", () => {
        const refuse = vi.spyOn(CostPreview, "refuse").mockImplementation(() => {});
        const actor = {id: "cat"};

        for (const handler of HANDLERS.get(ResourceHandler.COST_REFUSED_HOOK) ?? []) {
            handler(actor, "mana");
        }

        expect(refuse).toHaveBeenCalledExactlyOnceWith(actor, "mana");
    });

    it("un seul abonnement est posé", () => {
        expect(HANDLERS.get(ResourceHandler.COST_REFUSED_HOOK)).toHaveLength(1);
    });
});
