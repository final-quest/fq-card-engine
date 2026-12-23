import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import TickSources from "../../src/domain/engine/shared/tick-sources.js";

const SCOPE = "fq-card-engine";
const TICK_KEY = "system.fq.bonus.dot";

/**
 * Un effet actif qui agit au début du tour de son porteur.
 *
 * @param {string|number} value      - Son morceau de formule.
 * @param {string}        [casterId] - L'acteur qui l'a posé ; aucun : pas d'estampille.
 *
 * @returns {object} L'effet.
 */
function tick(value, casterId) {
    return {
        flags: casterId ? {[SCOPE]: {casterId}} : {},
        system: {changes: [{key: TICK_KEY, value, type: "add"}]}
    };
}

/**
 * Un porteur et ses effets appliqués.
 *
 * @param {object[]} effects - Ses effets actifs.
 * @param {object}   [data]  - Ses données de jet.
 *
 * @returns {object} L'acteur.
 */
function bearer(effects, data = {}) {
    return {appliedEffects: effects, getRollData: () => data};
}

/**
 * Remplace le `Roll` global par une table : chaque formule y a son total au
 * plus bas et au plus haut, les deux lectures synchrones que le moteur lui
 * demande. Une formule absente de la table lève une erreur, comme une formule
 * que Foundry ne sait pas lire.
 *
 * @param {Object<string, {min: number, max: number}>} table - Les formules connues.
 *
 * @returns {void}
 */
function stubFormulas(table) {
    globalThis.Roll = vi.fn(function (formula) {
        this.evaluateSync = ({maximize = false} = {}) => {
            const bounds = table[formula];
            if (!bounds) {
                throw new Error(`formule illisible : ${formula}`);
            }
            this.total = maximize ? bounds.max : bounds.min;
            return this;
        };
    });
}

describe("TickSources", () => {
    let originalRoll;

    beforeEach(() => {
        originalRoll = globalThis.Roll;
    });

    afterEach(() => {
        globalThis.Roll = originalRoll;
    });

    describe("détail par carte", () => {
        /**
         * Un effet de tic posé par une carte.
         *
         * @param {string|number} value      - Son morceau de formule.
         * @param {string}        casterId   - L'acteur qui l'a posé.
         * @param {string}        cardName   - La carte qui l'a posé.
         * @param {?string}       [choiceName] - Le choix joué.
         *
         * @returns {object} L'effet.
         */
        function cardTick(value, casterId, cardName, choiceName = null) {
            const effect = tick(value, casterId);
            effect.flags[SCOPE].source = {cardName, choiceName};
            return effect;
        }

        it("détaille la part d'un lanceur par carte, choix compris", () => {
            globalThis.Roll = vi.fn();

            expect(TickSources.of(bearer([
                cardTick("+3", "witch", "FQCARDTITLE.poison"),
                cardTick("+2", "witch", "FQCARDTITLE.poison"),
                cardTick("+4", "witch", "FQCARDTITLE.runes", "FQCARDCHOICE.red"),
                cardTick(-6, "witch", "FQCARDTITLE.runes", "FQCARDCHOICE.blue")
            ]))).toEqual([{
                casterId: "witch",
                damage: 9,
                healing: 6,
                cards: [
                    {cardName: "FQCARDTITLE.poison", choiceName: null, damage: 5, healing: 0},
                    {cardName: "FQCARDTITLE.runes", choiceName: "FQCARDCHOICE.red", damage: 4, healing: 0},
                    {cardName: "FQCARDTITLE.runes", choiceName: "FQCARDCHOICE.blue", damage: 0, healing: 6}
                ]
            }]);
        });

        it("laisse hors du détail l'effet qui ne nomme aucune carte, sans le retirer de la part", () => {
            globalThis.Roll = vi.fn();

            expect(TickSources.of(bearer([
                cardTick("+3", "witch", "FQCARDTITLE.poison"),
                tick("+2", "witch")
            ]))).toEqual([{
                casterId: "witch",
                damage: 5,
                healing: 0,
                cards: [{cardName: "FQCARDTITLE.poison", choiceName: null, damage: 3, healing: 0}]
            }]);
        });

        it("n'ajoute aucun détail quand aucun effet ne nomme de carte", () => {
            globalThis.Roll = vi.fn();

            expect(TickSources.of(bearer([tick("+3", "witch")]))).toEqual([{casterId: "witch", damage: 3, healing: 0}]);
        });
    });

    it("aucune part sans effet de tic", () => {
        const frost = {flags: {[SCOPE]: {casterId: "elem"}}, system: {changes: [{key: "system.fq.action.max", value: "-1"}]}};

        expect(TickSources.of(bearer([frost]))).toEqual([]);
        expect(TickSources.of(bearer([]))).toEqual([]);
        expect(TickSources.of(null)).toEqual([]);
    });

    it("un morceau chiffré se lit sans jet", () => {
        globalThis.Roll = vi.fn();

        expect(TickSources.of(bearer([tick("+3", "witch"), tick(-6, "mage")]))).toEqual([
            {casterId: "witch", damage: 3, healing: 0},
            {casterId: "mage", damage: 0, healing: 6}
        ]);
        expect(globalThis.Roll).not.toHaveBeenCalled();
    });

    it("réunit les effets d'un même lanceur, dégâts et soins à part", () => {
        stubFormulas({"1[poison]": {min: 1, max: 1}, "2[acid]": {min: 2, max: 2}});

        const parts = TickSources.of(bearer([
            tick("+1[poison]", "witch"),
            tick("+2[acid]", "elem"),
            tick("+1[poison]", "witch"),
            tick("-3", "witch")
        ]));

        expect(parts).toEqual([
            {casterId: "witch", damage: 2, healing: 3},
            {casterId: "elem", damage: 2, healing: 0}
        ]);
    });

    it("un effet sans estampille garde sa part, au nom de personne", () => {
        expect(TickSources.of(bearer([tick("+2"), tick("+2", "witch")]))).toEqual([
            {casterId: null, damage: 2, healing: 0},
            {casterId: "witch", damage: 2, healing: 0}
        ]);
    });

    it("une référence @ se résout sur le porteur, sans le signe d'ouverture", () => {
        stubFormulas({"-@bonus.blueRune": {min: -2, max: -2}, "(4+@wis)[necrotic]": {min: 7, max: 7}});
        const data = {bonus: {blueRune: 2}, wis: 3};

        const parts = TickSources.of(bearer([tick("-@bonus.blueRune", "runic"), tick("+(4+@wis)[necrotic]", "mage")], data));

        expect(parts).toEqual([
            {casterId: "runic", damage: 0, healing: 2},
            {casterId: "mage", damage: 7, healing: 0}
        ]);
        expect(globalThis.Roll.mock.calls[0]).toEqual(["-@bonus.blueRune", data]);
        expect(globalThis.Roll.mock.calls.at(-1)).toEqual(["(4+@wis)[necrotic]", data]);
    });

    it("un dé pèse sa moyenne, entre son plus bas et son plus haut", () => {
        stubFormulas({"(2 + 1d8)[piercing]": {min: 3, max: 10}});

        expect(TickSources.of(bearer([tick("+(2 + 1d8)[piercing]", "illu")]))).toEqual([
            {casterId: "illu", damage: 6.5, healing: 0}
        ]);
    });

    it("un morceau illisible, vide ou nul ne pèse rien", () => {
        stubFormulas({});

        expect(TickSources.of(bearer([tick("+@@", "witch"), tick("", "witch"), tick("+0", "witch")]))).toEqual([]);
    });

    it("lit aussi des changements posés à plat sur l'effet", () => {
        const flat = {flags: {[SCOPE]: {casterId: "witch"}}, changes: [{key: TICK_KEY, value: "+4"}]};

        expect(TickSources.of(bearer([flat]))).toEqual([{casterId: "witch", damage: 4, healing: 0}]);
    });

    it("les options de la mise à jour portent les parts dans l'espace du module", () => {
        expect(TickSources.updateOptions(bearer([tick("+3", "witch")]))).toEqual({
            [SCOPE]: {tick: [{casterId: "witch", damage: 3, healing: 0}]}
        });
    });

    it("les options disent qu'il s'agit d'un tic même sans part connue", () => {
        expect(TickSources.updateOptions(bearer([]))).toEqual({[SCOPE]: {tick: []}});
    });

    describe("élément dominant", () => {
        it("l'élément qui pèse le plus l'emporte, quel que soit l'ordre des effets", () => {
            stubFormulas({"2[fire]": {min: 2, max: 2}, "1[poison]": {min: 1, max: 1}});
            const burn = tick("+2[fire]", "elem");
            const poison = () => tick("+1[poison]", "witch");

            expect(TickSources.leadingElement(bearer([burn, poison(), poison(), poison()]))).toBe("poison");
            expect(TickSources.leadingElement(bearer([poison(), poison(), poison(), burn]))).toBe("poison");
        });

        it("à poids égal, le premier effet posé l'emporte", () => {
            stubFormulas({"2[fire]": {min: 2, max: 2}, "2[acid]": {min: 2, max: 2}});

            expect(TickSources.leadingElement(bearer([tick("+2[acid]"), tick("+2[fire]")]))).toBe("acid");
        });

        it("un soin ne pèse pas dans l'élément des dégâts", () => {
            stubFormulas({"1[fire]": {min: 1, max: 1}});

            expect(TickSources.leadingElement(bearer([tick("-9", "mage"), tick("+1[fire]", "elem")]))).toBe("fire");
        });

        it("des dégâts sans élément, s'ils dominent, laissent le tic sans élément", () => {
            stubFormulas({"1[fire]": {min: 1, max: 1}});

            expect(TickSources.leadingElement(bearer([tick("+5", "witch"), tick("+1[fire]", "elem")]))).toBeNull();
        });

        it("un morceau à plusieurs éléments compte pour le premier", () => {
            stubFormulas({"1[cold]+1[fire]": {min: 2, max: 2}});

            expect(TickSources.leadingElement(bearer([tick("+1[cold]+1[fire]", "elem")]))).toBe("cold");
        });

        it("sans effet qui explique sa formule, le porteur donne son premier élément", () => {
            const carrier = {...bearer([]), system: {fq: {bonus: {dot: "+2[cold]+1[fire]"}}}};

            expect(TickSources.leadingElement(carrier)).toBe("cold");
            expect(TickSources.leadingElement(bearer([]))).toBeNull();
            expect(TickSources.leadingElement(null)).toBeNull();
        });
    });
});
