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

/**
 * Document minimal porteur d'une bourse, tel que les hooks `preUpdate*` le
 * passent au garde.
 *
 * @param {object} [currency] Les montants que le document porte déjà.
 *
 * @returns {object} Le document mocké.
 */
function wallet(currency = {gp: 12, sp: 3}) {
    return {system: {currency}};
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
            expect(CurrencyGuard.blockUpdate(wallet(), {"system.currency.gp": 5})).toBe(false);
            expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.CurrencyLocked");
        });

        test("refuse une écriture imbriquée sur la bourse", () => {
            expect(CurrencyGuard.blockUpdate(wallet(), {system: {currency: {gp: 5}}})).toBe(false);
        });

        test("refuse le remplacement complet de la bourse", () => {
            expect(CurrencyGuard.blockUpdate(wallet(), {"system.currency": {gp: 5, sp: 3}})).toBe(false);
        });

        test("laisse passer l'envoi complet du formulaire d'une pastille (sauvegarde contre la mort)", () => {
            // `#togglePip` de dnd5e appelle `submit({updateData})` : tout le
            // formulaire repart, champs de monnaie compris, aux mêmes montants.
            const changes = {
                "system.attributes.death.success": 1,
                "system.currency.gp": 12,
                "system.currency.sp": 3
            };

            expect(CurrencyGuard.blockUpdate(wallet(), changes)).toBeUndefined();
            expect(ui.notifications.warn).not.toHaveBeenCalled();
        });

        test("laisse passer le même envoi pour le niveau d'épuisement", () => {
            const changes = {"system.attributes.exhaustion": 2, "system.currency.gp": 12, "system.currency.sp": 3};

            expect(CurrencyGuard.blockUpdate(wallet(), changes)).toBeUndefined();
            expect(ui.notifications.warn).not.toHaveBeenCalled();
        });

        test("refuse l'envoi d'un formulaire dont un montant a été falsifié", () => {
            const changes = {"system.attributes.exhaustion": 2, "system.currency.gp": 9999, "system.currency.sp": 3};

            expect(CurrencyGuard.blockUpdate(wallet(), changes)).toBe(false);
        });

        test("laisse passer une écriture étrangère à la bourse", () => {
            expect(CurrencyGuard.blockUpdate(wallet(), {"system.attributes.hp.value": 3})).toBeUndefined();
            expect(ui.notifications.warn).not.toHaveBeenCalled();
        });

        test("laisse passer une écriture sur la bourse quand la limitation est inactive", () => {
            CONFIG.FqCardEngine.options.playerLimitCardsRight = false;

            expect(CurrencyGuard.blockUpdate(wallet(), {"system.currency.gp": 5})).toBeUndefined();
            expect(ui.notifications.warn).not.toHaveBeenCalled();
        });

        test("laisse passer une écriture du MJ sur la bourse", () => {
            game.user.isGM = true;

            expect(CurrencyGuard.blockUpdate(wallet(), {"system.currency.gp": 5})).toBeUndefined();
        });
    });

    describe("changesCurrency", () => {
        test("reconnaît les écritures partiellement aplaties", () => {
            expect(CurrencyGuard.changesCurrency(wallet(), {system: {"currency.gp": 5}})).toBe(true);
        });

        test("ignore une mise à jour vide ou absente", () => {
            expect(CurrencyGuard.changesCurrency(wallet(), {})).toBe(false);
            expect(CurrencyGuard.changesCurrency(wallet(), undefined)).toBe(false);
        });

        test("ignore un champ au nom voisin", () => {
            expect(CurrencyGuard.changesCurrency(wallet(), {"system.currencyBonus": 5})).toBe(false);
            expect(CurrencyGuard.changesCurrency(wallet(), {system: {currencyBonus: 5}})).toBe(false);
        });

        test("ignore une devise jamais posée réécrite à zéro", () => {
            // Le formulaire renvoie toutes les devises, y compris celles que le
            // document ne porte pas : un zéro n'y change rien.
            expect(CurrencyGuard.changesCurrency(wallet({gp: 12}), {"system.currency.ep": 0})).toBe(false);
        });

        test("refuse une saisie relative, qui est toujours une intention de modifier", () => {
            expect(CurrencyGuard.changesCurrency(wallet(), {"system.currency.gp": "=5"})).toBe(true);
        });

        test("tolère un document sans bourse", () => {
            expect(CurrencyGuard.changesCurrency({}, {"system.currency.gp": 5})).toBe(true);
            expect(CurrencyGuard.changesCurrency({}, {"system.currency.gp": 0})).toBe(false);
        });
    });

    describe("coinAmounts", () => {
        test("relève les montants des trois écritures de Foundry", () => {
            expect(CurrencyGuard.coinAmounts({"system.currency.gp": 5})).toEqual({gp: 5});
            expect(CurrencyGuard.coinAmounts({"system.currency": {gp: 5, sp: 1}})).toEqual({gp: 5, sp: 1});
            expect(CurrencyGuard.coinAmounts({system: {currency: {gp: 5}}})).toEqual({gp: 5});
        });

        test("ne relève rien hors de la bourse", () => {
            expect(CurrencyGuard.coinAmounts({"system.attributes.hp.value": 3})).toEqual({});
        });
    });
});
