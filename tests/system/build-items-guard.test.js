import {afterEach, beforeEach, describe, expect, test} from "vitest";
import BuildItemsGuard from "../../src/domain/system/actors/build-items-guard.js";

let previousPlayerLimitCardsRight;

beforeEach(() => {
    previousPlayerLimitCardsRight = CONFIG.FqCardEngine.options.playerLimitCardsRight;
    // Cas par défaut des suites : un joueur (game.user.isGM absent du socle de
    // tests/setup.js) sous « Limitation des droits du joueur ».
    CONFIG.FqCardEngine.options.playerLimitCardsRight = true;
});

afterEach(() => {
    CONFIG.FqCardEngine.options.playerLimitCardsRight = previousPlayerLimitCardsRight;
});

/**
 * Objet minimal tel que dnd5e le passe à son hook de création : seul le type
 * est lu par le garde.
 *
 * @param {string} type   - Le type d'objet dnd5e.
 * @param {string} [name] - Le nom de l'objet, pour la lisibilité des attentes.
 *
 * @returns {object} L'objet mocké.
 */
function item(type, name = type) {
    return {type, name};
}

describe("build-items-guard", () => {

    describe("blockCreation", () => {
        test("retire l'espèce des objets à créer pour un joueur aux droits limités", () => {
            const items = [item("race", "Nain"), item("weapon", "Épée")];

            expect(BuildItemsGuard.blockCreation({}, items)).toBeUndefined();
            expect(items.map(i => i.type)).toEqual(["weapon"]);
            expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.BuildItemsLocked");
        });

        test("retire aussi l'historique", () => {
            const items = [item("background", "Artisan"), item("spell", "Projectile magique")];

            BuildItemsGuard.blockCreation({}, items);

            expect(items.map(i => i.type)).toEqual(["spell"]);
        });

        test("annule la création quand il ne reste plus rien", () => {
            const items = [item("race"), item("background")];

            expect(BuildItemsGuard.blockCreation({}, items)).toBe(false);
            expect(items).toHaveLength(0);
        });

        test("laisse passer un dépôt sans espèce ni historique", () => {
            const items = [item("weapon"), item("consumable")];

            expect(BuildItemsGuard.blockCreation({}, items)).toBeUndefined();
            expect(items).toHaveLength(2);
            expect(ui.notifications.warn).not.toHaveBeenCalled();
        });

        test("laisse passer la classe, que le multiclassage a ses propres règles", () => {
            const items = [item("class", "Barde"), item("subclass")];

            BuildItemsGuard.blockCreation({}, items);

            expect(items.map(i => i.type)).toEqual(["class", "subclass"]);
            expect(ui.notifications.warn).not.toHaveBeenCalled();
        });

        test("ne touche à rien quand la limitation est inactive", () => {
            CONFIG.FqCardEngine.options.playerLimitCardsRight = false;
            const items = [item("race")];

            expect(BuildItemsGuard.blockCreation({}, items)).toBeUndefined();
            expect(items).toHaveLength(1);
        });

        test("ne touche à rien pour le MJ", () => {
            game.user.isGM = true;
            const items = [item("race")];

            expect(BuildItemsGuard.blockCreation({}, items)).toBeUndefined();
            expect(items).toHaveLength(1);
        });

        test("tolère un dépôt vide ou absent", () => {
            expect(BuildItemsGuard.blockCreation({}, [])).toBeUndefined();
            expect(BuildItemsGuard.blockCreation({}, undefined)).toBeUndefined();
        });
    });

    describe("blockDeletion", () => {
        test("refuse la suppression de l'espèce", () => {
            expect(BuildItemsGuard.blockDeletion(item("race"))).toBe(false);
            expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.BuildItemsLocked");
        });

        test("refuse la suppression de l'historique", () => {
            expect(BuildItemsGuard.blockDeletion(item("background"))).toBe(false);
        });

        test("laisse supprimer un objet ordinaire", () => {
            expect(BuildItemsGuard.blockDeletion(item("weapon"))).toBeUndefined();
            expect(ui.notifications.warn).not.toHaveBeenCalled();
        });

        test("laisse le MJ supprimer l'espèce", () => {
            game.user.isGM = true;

            expect(BuildItemsGuard.blockDeletion(item("race"))).toBeUndefined();
        });

        test("laisse supprimer l'espèce quand la limitation est inactive", () => {
            CONFIG.FqCardEngine.options.playerLimitCardsRight = false;

            expect(BuildItemsGuard.blockDeletion(item("race"))).toBeUndefined();
        });
    });
});
