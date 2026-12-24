import {afterEach, beforeEach, describe, expect, it} from "vitest";
import CombatRef from "../../src/domain/engine/shared/combat-ref.js";

/**
 * La référence d'un combat qui traverse le réseau : `game.combat` est le combat
 * que CE client affiche, et le MJ qui écrit le journal n'affiche pas forcément
 * celui des joueurs.
 */
describe("CombatRef", () => {
    let originalCombat;
    const playersCombat = {id: "combat-des-joueurs"};
    const viewedByGm = {id: "combat-affiche-par-le-mj"};

    beforeEach(() => {
        originalCombat = globalThis.game.combat;
        globalThis.game.combats = {get: id => (id === playersCombat.id ? playersCombat : undefined)};
    });

    afterEach(() => {
        globalThis.game.combat = originalCombat;
        delete globalThis.game.combats;
    });

    describe("current — ce que celui qui joue envoie", () => {
        it("l'id du combat que ce client affiche", () => {
            globalThis.game.combat = playersCombat;

            expect(CombatRef.current()).toBe("combat-des-joueurs");
        });

        it("null hors combat", () => {
            globalThis.game.combat = null;

            expect(CombatRef.current()).toBeNull();
        });
    });

    describe("resolve — ce que le MJ retrouve", () => {
        it("un id désigne CE combat, quel que soit celui que le MJ affiche", () => {
            globalThis.game.combat = viewedByGm;
            expect(CombatRef.resolve("combat-des-joueurs")).toBe(playersCombat);

            globalThis.game.combat = null;
            expect(CombatRef.resolve("combat-des-joueurs")).toBe(playersCombat);
        });

        it("un combat qui n'existe plus ne désigne rien — surtout pas celui d'une autre scène", () => {
            globalThis.game.combat = viewedByGm;

            expect(CombatRef.resolve("combat-supprime")).toBeNull();
        });

        it("null : celui qui joue n'est dans aucun combat, rien à écrire", () => {
            globalThis.game.combat = viewedByGm;

            expect(CombatRef.resolve(null)).toBeNull();
        });

        it("sans référence : un ancien appelant, le combat affiché comme avant", () => {
            globalThis.game.combat = viewedByGm;
            expect(CombatRef.resolve()).toBe(viewedByGm);

            globalThis.game.combat = undefined;
            expect(CombatRef.resolve()).toBeNull();
        });
    });
});
