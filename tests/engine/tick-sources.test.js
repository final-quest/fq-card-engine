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
});
