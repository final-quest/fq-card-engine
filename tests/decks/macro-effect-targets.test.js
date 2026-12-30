import {beforeEach, describe, expect, test, vi} from "vitest";
import {basicCard} from "./card-fixtures.js";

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
const {installMacroStub, worldFixture} = await import("./corpus-helpers.js");
installMacroStub();

/**
 * EFFET À MACRO — de bout en bout. Une carte pose sur le lanceur un effet qui
 * lance une macro (« Charge », « PushBack »…), et cette macro agit sur la
 * cible de la carte. Ce fichier vérifie que l'effet créé par le VRAI jeu de la
 * carte emporte cette cible : c'est tout ce que la macro en saura.
 * Les cartes sont FABRIQUÉES : c'est le mécanisme qui est en jeu, pas la carte
 * du dépôt qui le porte.
 */

const SCOPE = "fq-card-engine";

/**
 * Une carte qui pose un effet sur son lanceur.
 *
 * @param {object[]} changes - Les changements de l'effet.
 *
 * @returns {object} La carte.
 */
function selfEffectCard(changes) {
    return basicCard({
        applyEffectsFormulas: [{
            title: "Rush", formula: "1",
            effects: [{
                result: "1", self: true,
                data: [{name: "Rush", img: "", changes, duration: {value: "1", units: "rounds"}, expireOnDamage: false}],
                messages: []
            }]
        }]
    }, {id: "FIXTURErush", name: "FIXTURE.Rush"});
}

/**
 * Les données de l'effet posé sur le lanceur par le jeu de la carte.
 *
 * @param {object} result - Le résultat de `playChoice`.
 *
 * @returns {object} Les données de l'effet créé.
 */
function selfEffect(result) {
    return [result.activeEffectCalls[0][0]].flat()[0];
}

describe("Effet à macro — la cible de la carte voyage sur l'effet", () => {

    beforeEach(() => {
        vi.clearAllMocks();
    });

    test("l'effet posé sur le lanceur porte la cible de la carte", async () => {
        const result = await playChoice(
            selfEffectCard([{key: "macro.execute", value: "Charge", type: "custom", priority: null}]), 0);

        expect(result.threw).toBe(false);
        expect(selfEffect(result).flags[SCOPE].targets).toEqual([worldFixture.target.tokenId]);
    });

    test("un effet sans macro n'emporte aucune cible", async () => {
        const result = await playChoice(
            selfEffectCard([{key: "system.fq.attributes.critical", value: "+1", type: "add", priority: null}]), 0);

        expect(result.threw).toBe(false);
        expect(selfEffect(result).flags[SCOPE].targets).toBeUndefined();
    });
});
