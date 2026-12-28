import {beforeEach, describe, expect, it, vi} from "vitest";
import fs from "fs";
import path from "path";
import {SOURCE_DIR, jsonFiles} from "./pack-source.js";
import {DeterministicRoll} from "./deterministic-roll.js";

// ─── Mocks requis par tests/decks/play-harness.js (vi.mock est hissé PAR FICHIER,
// voir le commentaire JSDoc en tête de play-harness.js pour la liste canonique) ──
vi.mock("../../src/domain/interface/sheet/actor/fq-character-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/actor/fq-npc-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/items/fq-item-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/cards/fq-cards-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/cards/fq-card-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/window/hand-board.js", () => ({default: class {}}));
vi.mock("../../src/hook/integration/socketlib.hook.js", () => ({socket: {executeAsGM: vi.fn()}}));

globalThis.socketlib = {registerModule: vi.fn(() => ({register: vi.fn()}))};

const {playChoice} = await import("./play-harness.js");
const {installMacroStub} = await import("./corpus-helpers.js");
installMacroStub();
const {makeCard, makeChoice} = await import("../factories.js");

/**
 * La garde des DURÉES D'EFFET écrites en formule.
 *
 * POURQUOI cette garde existe : pour le moteur, un effet sans durée dure tout
 * le combat — c'est ce que veut dire une durée laissée vide sur une carte. Or
 * une durée écrite en formule qui tombe à 0 ou en dessous est lue de la même
 * façon : `CardEffect.createEffectsFromData` retire le bloc `duration` dès que
 * sa valeur n'est pas strictement positive. La potion de feu d'Apothicaire II
 * brûlait « pendant @wis tours » : avec la Sagesse nulle d'un Illusionniste de
 * départ, la brûlure ne durait pas 0 tour, elle durait jusqu'à la fin du combat.
 *
 * Une durée en formule porte donc son plancher (`max(1, …)`) : la garde vérifie
 * qu'aucune ne peut tomber sous 1 tour, du modificateur le plus bas (un score de
 * 1) à celui d'un score de 30. X et Y sont lus à 0 et les dés à 1, leurs pires
 * valeurs.
 *
 * Seuls les decks pattern sont gardés : une archive (`decks-historique-fq8`)
 * garde ses valeurs d'époque. `FQ_EXTRA_PACKS` y ajoute d'autres racines de
 * paquets (séparées par `path.delimiter`), pour passer la même garde sur un
 * module de contenu qui n'a pas de lanceur de tests :
 *
 *     FQ_EXTRA_PACKS=../fq-card-engine-extended/packs/_source npx vitest run tests/decks/effect-durations.test.js
 */

/** Les racines de paquets à garder : celle du dépôt, et celles qu'on y ajoute. */
const PACK_ROOTS = [
    SOURCE_DIR,
    ...(process.env.FQ_EXTRA_PACKS ?? "").split(path.delimiter).filter(Boolean).map(root => path.resolve(root))
];

/** Du modificateur d'un score de 1 à celui d'un score de 30. */
const MODIFIERS = [-5, -4, -3, -2, -1, 0, 1, 2, 3, 5, 10];

/**
 * Les durées d'effet écrites en formule dans les decks pattern.
 *
 * @returns {{where: string, formula: string}[]} Chaque durée, avec de quoi retrouver son effet.
 */
function formulaDurations() {
    const found = [];
    const harvest = (value, where) => {
        if (!value || typeof value !== "object") {
            return;
        }
        const formula = value.duration?.value;
        // Une durée vide est une durée illimitée VOULUE, un nombre ne dépend de rien.
        if (typeof formula === "string" && formula.trim() !== "" && Number.isNaN(Number(formula))) {
            found.push({where: `${where} · effet « ${value.name ?? value.status} »`, formula});
        }
        Object.values(value).forEach(child => harvest(child, where));
    };
    for (const root of PACK_ROOTS) {
        for (const file of jsonFiles(path.join(root, "decks-pattern-fq8"))) {
            for (const card of JSON.parse(fs.readFileSync(file, "utf8")).cards ?? []) {
                (card.system?.fq?.choices ?? []).forEach((choice, index) => {
                    harvest(choice, `${path.relative(root, file)} · ${card.name} · choix ${index}`);
                });
            }
        }
    }
    return found;
}

/**
 * La valeur d'une durée sur son pire jet, toutes les caractéristiques au même modificateur.
 *
 * @param {string} formula - La durée, telle que la carte l'écrit.
 * @param {number} mod     - Le modificateur.
 *
 * @returns {number} La durée, en tours.
 */
function worst(formula, mod) {
    const text = formula.replace(/@(?:str|dex|con|int|wis|cha)\b/g, `(${mod})`).replace(/XXX|YYY/g, "0");
    return new DeterministicRoll(text).evaluateSync().total;
}

/**
 * Une carte qui pose sur sa cible un effet de la durée donnée.
 *
 * @param {string} duration - La durée de l'effet, en formule.
 *
 * @returns {object} La carte.
 */
function cardWithDuration(duration) {
    return makeCard({
        name: "FQCARDTITLE.DurationHarness",
        faces: [{name: "", img: "", text: ""}],
        system: {
            fq: {
                maxSameCard: 1, class: "neutral", level: 1, isInnate: false,
                choices: [makeChoice({
                    minReach: "1",
                    maxReach: "6",
                    applyEffectsFormulas: [{
                        title: "T", formula: "1",
                        effects: [{
                            result: "1", self: false, messages: [],
                            data: [{
                                status: "", name: "Mon Effet", img: "icons/svg/aura.svg",
                                changes: [{key: "system.fq.bonus.dot", value: "1", type: "add", priority: null}],
                                duration: {value: duration, units: "rounds"},
                                expireOnDamage: false
                            }]
                        }]
                    }]
                })]
            }
        }
    });
}

describe("Durées d'effet écrites en formule", () => {
    const durations = formulaDurations();

    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("le corpus contient des effets dont la durée dépend d'une caractéristique", () => {
        expect(durations.length).toBeGreaterThanOrEqual(1);
    });

    it("aucune durée en formule ne tombe sous 1 tour, quelle que soit la caractéristique", () => {
        const offenders = durations.flatMap(({where, formula}) => MODIFIERS
            .filter(mod => !(worst(formula, mod) >= 1))
            .slice(0, 1)
            .map(mod => `${where} · durée « ${formula} » : ${worst(formula, mod)} tour avec un modificateur de ${mod}`));

        expect(offenders).toEqual([]);
    });

    it.each([
        [-2, 1],
        [0, 1],
        [1, 1],
        [3, 3]
    ])("une durée plancher, jouée avec une Sagesse de %i, pose un effet de %i tour(s)", async (mod, rounds) => {
        const result = await playChoice(cardWithDuration("max(1, @wis)"), 0,
            {world: {character: {system: {abilities: {wis: {mod}}}}}});

        expect(result.threw).toBe(false);
        expect(result.effectsCreated).toHaveLength(1);
        expect(result.effectsCreated[0].effect.duration).toEqual({value: rounds, units: "rounds"});
    });
});
