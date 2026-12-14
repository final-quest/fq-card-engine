import {afterEach, beforeEach, describe, expect, test} from "vitest";
import CurrencyGuard from "../../src/domain/system/actors/currency-guard.js";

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
 * Racine de rendu minimale reproduisant la section « monnaie » du gabarit
 * `inventory.hbs` de dnd5e : un bouton de gestionnaire de monnaie et un champ
 * par devise.
 *
 * @returns {HTMLElement} La racine du rendu.
 */
function renderedSheet() {
    const element = document.createElement("div");
    element.innerHTML = `
        <section class="currency">
            <button type="button" class="item-action always-interactive" data-action="currency"></button>
            <label><input type="text" class="uninput always-interactive" name="system.currency.pp" value="0"></label>
            <label><input type="text" class="uninput always-interactive" name="system.currency.gp" value="12"></label>
        </section>
        <input type="text" name="system.attributes.hp.value" value="10">`;
    return element;
}

describe("currency-guard", () => {

    describe("lockFields", () => {
        test("passe les champs de monnaie en lecture seule pour un joueur aux droits limités", () => {
            const element = renderedSheet();

            CurrencyGuard.lockFields({}, element);

            const fields = [...element.querySelectorAll("input[name^='system.currency.']")];
            expect(fields).toHaveLength(2);
            expect(fields.every(f => f.readOnly)).toBe(true);
            expect(fields.every(f => f.dataset.tooltip === "FQCARDENGINE.CurrencyLocked")).toBe(true);
        });

        test("retire le bouton du gestionnaire de monnaie", () => {
            const element = renderedSheet();

            CurrencyGuard.lockFields({}, element);

            expect(element.querySelector("[data-action='currency']")).toBeNull();
        });

        test("laisse les autres champs de la feuille intacts", () => {
            const element = renderedSheet();

            CurrencyGuard.lockFields({}, element);

            expect(element.querySelector("input[name='system.attributes.hp.value']").readOnly).toBe(false);
        });

        test("ne touche à rien quand la limitation est inactive", () => {
            CONFIG.FqCardEngine.options.playerLimitCardsRight = false;
            const element = renderedSheet();

            CurrencyGuard.lockFields({}, element);

            expect(element.querySelector("input[name='system.currency.gp']").readOnly).toBe(false);
            expect(element.querySelector("[data-action='currency']")).not.toBeNull();
        });

        test("ne touche à rien pour le MJ", () => {
            game.user.isGM = true;
            const element = renderedSheet();

            CurrencyGuard.lockFields({}, element);

            expect(element.querySelector("input[name='system.currency.gp']").readOnly).toBe(false);
            expect(element.querySelector("[data-action='currency']")).not.toBeNull();
        });

        test("tolère une feuille pas encore rendue", () => {
            expect(() => CurrencyGuard.lockFields({}, null)).not.toThrow();
        });
    });

    describe("blockUpdate", () => {
        test("refuse une écriture à clés aplaties sur la bourse", () => {
            expect(CurrencyGuard.blockUpdate({}, {"system.currency.gp": 5})).toBe(false);
            expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.CurrencyLocked");
        });

        test("refuse une écriture imbriquée sur la bourse", () => {
            expect(CurrencyGuard.blockUpdate({}, {system: {currency: {gp: 5}}})).toBe(false);
        });

        test("refuse le remplacement complet de la bourse", () => {
            expect(CurrencyGuard.blockUpdate({}, {"system.currency": {gp: 5, sp: 0}})).toBe(false);
        });

        test("laisse passer une écriture étrangère à la bourse", () => {
            expect(CurrencyGuard.blockUpdate({}, {"system.attributes.hp.value": 3})).toBeUndefined();
            expect(ui.notifications.warn).not.toHaveBeenCalled();
        });

        test("laisse passer une écriture sur la bourse quand la limitation est inactive", () => {
            CONFIG.FqCardEngine.options.playerLimitCardsRight = false;

            expect(CurrencyGuard.blockUpdate({}, {"system.currency.gp": 5})).toBeUndefined();
            expect(ui.notifications.warn).not.toHaveBeenCalled();
        });

        test("laisse passer une écriture du MJ sur la bourse", () => {
            game.user.isGM = true;

            expect(CurrencyGuard.blockUpdate({}, {"system.currency.gp": 5})).toBeUndefined();
        });
    });

    describe("touchesCurrency", () => {
        test("reconnaît les écritures partiellement aplaties", () => {
            expect(CurrencyGuard.touchesCurrency({system: {"currency.gp": 5}})).toBe(true);
        });

        test("ignore une mise à jour vide ou absente", () => {
            expect(CurrencyGuard.touchesCurrency({})).toBe(false);
            expect(CurrencyGuard.touchesCurrency(undefined)).toBe(false);
        });

        test("ignore un champ au nom voisin", () => {
            expect(CurrencyGuard.touchesCurrency({"system.currencyBonus": 5})).toBe(false);
            expect(CurrencyGuard.touchesCurrency({system: {currencyBonus: 5}})).toBe(false);
        });
    });
});
