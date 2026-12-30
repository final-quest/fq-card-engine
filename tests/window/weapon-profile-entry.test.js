import {afterEach, describe, expect, test, vi} from "vitest";

// Couture identique à open-spellbook-for-actor.test.js : vi.mock est hissé PAR
// FICHIER (limitation Vitest), donc redéclaré ici.
vi.mock("../../src/domain/interface/window/hand-board.js", () => ({default: class {}}));

vi.mock("../../src/hook/integration/socketlib.hook.js", () => ({
    socket: {
        executeAsGM: vi.fn()
    }
}));

await import("../../src/init-engine.js");
const WeaponProfile = (await import("../../src/domain/engine/roll/weapon-profile.js")).default;

/**
 * Entrées `FqCardEngineModule.weaponProfile` et `equippedWeaponProfile` : ce
 * qu'une arme donne aux cartes d'arme, pour les modules qui la montrent avant
 * de la donner. La façade ne fait que déléguer.
 */
describe("FqCardEngineModule.weaponProfile", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    test("délègue le profil d'une arme", () => {
        const profile = {token: "@wpnM", damage: "1d8", hit: null};
        const spy = vi.spyOn(WeaponProfile, "of").mockReturnValue(profile);
        const weapon = {type: "weapon"};

        expect(window.FqCardEngineModule.weaponProfile(weapon)).toBe(profile);
        expect(spy).toHaveBeenCalledWith(weapon);
    });

    test("délègue le profil de l'arme équipée d'un acteur passé tel quel", () => {
        const profile = {token: "@wpnR", name: "Arc", damage: "1d6", hit: 4};
        const spy = vi.spyOn(WeaponProfile, "equipped").mockReturnValue(profile);
        const actor = {id: "copie"};

        expect(window.FqCardEngineModule.equippedWeaponProfile(actor, "@wpnR")).toBe(profile);
        expect(spy).toHaveBeenCalledWith(actor, "@wpnR");
    });
});
