import {describe, expect, it} from "vitest";
import fs from "fs";
import path from "path";
import {DeterministicRoll} from "./deterministic-roll.js";

/**
 * Les PLANCHERS des cartes qui s'appuient sur une caractéristique que leur
 * classe n'a pas.
 *
 * POURQUOI ce test existe : le Trappeur démarre avec un Charisme négatif et
 * sept de ses cartes en dépendent ; l'Uppercut du Moine coûte « 6 moins la
 * Constitution ». Une formule nue suit la caractéristique jusqu'au bout : des
 * dégâts qui tombent à zéro ou en dessous (Saignée Du Fauve, `3*@cha + 3d8`,
 * valait -3 sur un jet minimal avec -2 en Charisme), un bonus de dégâts de
 * familier qui devient un malus, un coût qui devient un gain.
 *
 * Ces formules portent maintenant leur plancher — `max(1, …)` pour des dégâts,
 * `max(0, …)` pour un bonus ou un coût. Le plancher ne change rien dès que la
 * formule le dépasse : le test le vérifie aussi, contre la formule d'origine.
 *
 * Les dés sont lus à leur MINIMUM (`DeterministicRoll` rend 1 par dé non
 * piloté) : c'est le pire jet qui dit si un plancher tient.
 */

const DECKS_DIR = path.join(process.cwd(), "packs", "_source", "decks-pattern-fq8");
// De la plus basse valeur possible (un score de 1) à un score de 30.
const MODIFIERS = [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 7, 10];

/**
 * Le premier choix d'une carte d'un deck pattern.
 *
 * @param {string} deck - Le fichier du deck.
 * @param {string} name - La clé de titre de la carte.
 *
 * @returns {object} Le choix.
 */
function choiceOf(deck, name) {
    return JSON.parse(fs.readFileSync(path.join(DECKS_DIR, deck), "utf8")).cards
        .find(card => card.name === name).system.fq.choices[0];
}

/**
 * Évalue une formule de carte sur son pire jet, pour un modificateur donné.
 *
 * @param {string} formula - La formule, telle que la carte l'écrit.
 * @param {string} ability - La caractéristique dont elle dépend (`cha`, `con`…).
 * @param {number} mod     - Son modificateur.
 * @param {number} [x]     - La valeur de X, si la formule en porte une.
 *
 * @returns {number} Le total.
 */
function worst(formula, ability, mod, x = 0) {
    const text = String(formula)
        .replace(/\[\w+\]/g, "")
        .replaceAll("@wpnR", "1d8")
        .replaceAll("XXX", String(x))
        .replaceAll(`@${ability}`, `(${mod})`);
    return new DeterministicRoll(text).evaluateSync().total;
}

describe("Planchers des cartes hors caractéristique", () => {
    describe.each([
        ["Piège Empoisonné", "FQCARDTITLE.PoisonTrap", "5+@cha", 0],
        ["Saignée Du Fauve", "FQCARDTITLE.BeastBleeding", "3*@cha + 3d8", 0],
        // X se retranche des dégâts : le pire cas est le plus grand X possible (CardEffect.XY_CHOICE_CAP).
        ["Tir Supersonique", "FQCARDTITLE.SupersonicShot", "@wpnR + (2 * @cha) + 1d6 - XXX", 20]
    ])("%s (Trappeur, Charisme)", (label, name, original, x) => {
        const {damage} = choiceOf("trapper-base.json", name);

        it.each(MODIFIERS)("inflige au moins 1 dégât avec un Charisme de %i", mod => {
            expect(worst(damage, "cha", mod, x)).toBeGreaterThanOrEqual(1);
        });

        it("ne change rien dès que la formule dépasse son plancher", () => {
            for (const mod of MODIFIERS) {
                expect(worst(damage, "cha", mod, x)).toBe(Math.max(1, worst(original, "cha", mod, x)));
            }
        });
    });

    describe.each([
        ["Louve Apprivoisée", "FQCARDTITLE.TamedWolf"],
        ["Tortue Géante", "FQCARDTITLE.GiantTurtle"]
    ])("%s (Trappeur, Charisme)", (label, name) => {
        const {damageBonus} = choiceOf("trapper-base.json", name).minions[0].data;

        it.each(MODIFIERS)("son bonus de dégâts ne devient pas un malus avec un Charisme de %i", mod => {
            expect(worst(damageBonus, "cha", mod)).toBe(Math.max(0, Math.ceil(mod / 3)));
        });
    });

    describe("Uppercut (Moine)", () => {
        const {action, damage} = choiceOf("monk-base.json", "FQCARDTITLE.Uppercut");

        it.each(MODIFIERS)("son coût ne devient jamais un gain avec une Constitution de %i", mod => {
            // Un coût s'écrit en négatif : 0 au plus, jamais un nombre positif.
            expect(worst(action, "con", mod)).toBe(-Math.max(0, 6 - mod));
        });

        it.each(MODIFIERS)("inflige au moins 1 dégât avec une Dextérité de %i", mod => {
            expect(worst(damage, "dex", mod)).toBe(Math.max(1, mod));
        });
    });
});
