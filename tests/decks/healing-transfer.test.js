import {afterEach, describe, expect, it, vi} from "vitest";
import fs from "fs";
import path from "path";
import CardEffect from "../../src/domain/engine/shared/card-effect.js";
import RollService from "../../src/domain/engine/roll/roll-service.js";
import {DeterministicRoll} from "./deterministic-roll.js";

/**
 * Transfert De Soins (moine) : la carte reste jouable sans Constitution, et
 * elle rend le zèle que son texte annonce.
 *
 * POURQUOI ce test existe : la carte laissait choisir X entre 1 et `3*@con`.
 * Avec un modificateur de Constitution nul ou négatif, ce plafond passait sous
 * le minimum : il ne restait aucune valeur de X, et la carte ne pouvait plus
 * être jouée du tout — sur une classe dont la Constitution n'est pas la
 * caractéristique. Son plafond a maintenant un plancher de 3, sans rien changer
 * dès que la Constitution le dépasse. Son texte annonçait par ailleurs « Vous
 * gagnez 1 point de zèle » quand la carte en COÛTAIT deux.
 *
 * Les bornes sont lues par `CardEffect.chosenXYBounds`, la source unique du
 * dialogue de jeu et du contrôle de la valeur retenue, sur la carte telle que
 * le paquet l'écrit.
 */

const DECK = path.join(process.cwd(), "packs", "_source", "decks-pattern-fq8", "monk-base.json");
const choice = JSON.parse(fs.readFileSync(DECK, "utf8")).cards
    .find(card => card.name === "FQCARDTITLE.HealingTransfer").system.fq.choices[0];

/**
 * Évalue une formule de carte pour de bon (`max(…)` compris), là où le `Roll`
 * du socle de tests rend une constante.
 *
 * @param {string|number} formula - La formule, caractéristiques déjà substituées.
 *
 * @returns {number} Son total.
 */
function total(formula) {
    return new DeterministicRoll(String(formula)).evaluateSync().total;
}

/**
 * Les bornes de X de la carte pour un modificateur de Constitution donné.
 *
 * @param {number} con - Le modificateur de Constitution du moine.
 *
 * @returns {{min: number, max: number}} Les bornes de X.
 */
function boundsFor(con) {
    vi.spyOn(RollService, "rollResultSync").mockImplementation(total);
    vi.spyOn(RollService, "replaceAbilitiesBonus").mockImplementation(formula => formula.replaceAll("@con", `(${con})`));
    return CardEffect.chosenXYBounds(choice).x;
}

describe("Transfert De Soins", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it.each([
        [-2, 3],
        [-1, 3],
        [0, 3],
        [1, 3]
    ])("reste jouable avec une Constitution de %i : X va de 1 à %i", (con, max) => {
        expect(boundsFor(con)).toEqual({min: 1, max});
    });

    it.each([
        [2, 6],
        [3, 9],
        [5, 15]
    ])("garde son plafond de trois fois la Constitution dès qu'il dépasse le plancher : %i → %i", (con, max) => {
        expect(boundsFor(con)).toEqual({min: 1, max});
    });

    it("rend 1 point de zèle, comme son texte l'annonce, au lieu d'en coûter", () => {
        expect(total(choice.zeal)).toBe(1);
    });

    it("transfère toujours X points de vie : ceux que le moine perd sont ceux que la cible reçoit", () => {
        expect(choice.hp).toBe("-(XXX)");
        expect(choice.heal).toBe("XXX");
    });
});
