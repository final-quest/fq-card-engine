import {beforeEach, describe, expect, test, vi} from "vitest";
import fs from "node:fs";
import path from "node:path";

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
const {DECKS_DIR, installMacroStub, sweepWorldOverridesFor, worldFixture} = await import("./corpus-helpers.js");
installMacroStub();

/**
 * Les règles de toucher des VRAIES cartes des paquets, jouées par le pipeline
 * réel (`playChoice` → `playValidatedCard`) : « sans critique », « critique
 * assuré » et « inesquivable » s'écrivaient par un bonus démesuré, ce sont des
 * cases cochées dans les données.
 *
 * Chaque carte est jouée dans le monde qui lui serait le PLUS contraire — un
 * lanceur au critique certain pour une carte sans critique, une cible à
 * l'esquive certaine pour une carte inesquivable. Si la case n'était pas lue,
 * le résultat s'inverserait.
 */

/**
 * Lit une carte brute dans un deck vivant.
 *
 * @param {string} deckFile - Le nom de fichier du deck.
 * @param {string} cardName - La clé i18n du nom de la carte.
 *
 * @returns {object} L'entrée carte brute.
 */
function loadRawCard(deckFile, cardName) {
    const deck = JSON.parse(fs.readFileSync(path.join(DECKS_DIR, deckFile), "utf-8"));
    const card = deck.cards.find(c => c.name === cardName);
    if (!card) {
        throw new Error(`carte introuvable : ${cardName} dans ${deckFile}`);
    }
    return card;
}

/**
 * Le monde du balayage des decks, où toute carte est jouable, avec le lanceur
 * et la cible voulus.
 *
 * @param {object} choice      - Le choix joué.
 * @param {object} [attacker]  - Les scores FQ du lanceur (`critical`).
 * @param {object} [defender]  - Les scores FQ de la cible (`evasion`).
 * @param {object[]} [targetEffects] - Les effets que la cible porte déjà.
 *
 * @returns {object} Les surcharges `world` de `playChoice`.
 */
function worldFor(choice, attacker = {}, defender = {}, targetEffects = []) {
    const world = sweepWorldOverridesFor(choice);
    return {
        ...world,
        character: {
            ...world.character,
            system: {
                fq: {
                    action: {value: 20, max: 20}, mana: {value: 20, max: 20}, zeal: {value: 8, max: 8},
                    attributes: {critical: 0, evasion: 0, ...attacker}
                }
            }
        },
        targetActor: {system: {fq: {attributes: {evasion: 0, ...defender}}}, effects: targetEffects}
    };
}

// L'espion du socket est partagé par tous les jeux du fichier : sans remise à
// zéro, le journal d'une carte porterait encore les cartes jouées avant elle.
beforeEach(() => {
    vi.clearAllMocks();
});

describe("Règles de toucher des cartes des paquets", () => {

    test("Piège à pointes (sans critique) : aucun critique, même pour un lanceur au critique certain", async () => {
        const card = loadRawCard("trapper-base.json", "FQCARDTITLE.SpikeTrap");
        const choice = card.system.fq.choices[0];
        expect(choice.noCrit).toBe(true);
        expect(choice.bonusCrit).toBe("");

        const result = await playChoice(card, 0, {world: worldFor(choice, {critical: 20})});

        expect(result.threw).toBe(false);
        expect(result.logCalls).toHaveLength(1);
        expect(result.logCalls[0].resultArray[0].critical).toBe(false);
    });

    test("Cœur du volcan (critique assuré) : critique, même pour un lanceur sans aucun critique", async () => {
        const card = loadRawCard("elementalist-base.json", "FQCARDTITLE.VolcanoHeart");
        const choice = card.system.fq.choices[0];
        expect(choice.sureCrit).toBe(true);
        expect(choice.bonusCrit).toBe("");

        // La carte ne se joue que sur une cible qui porte déjà Brûlure et Effet de terre.
        const result = await playChoice(card, 0, {
            world: worldFor(choice, {critical: 0}, {}, [{name: "Burn"}, {name: "Earth Effect"}])
        });

        expect(result.threw).toBe(false);
        expect(result.logCalls).toHaveLength(1);
        expect(result.logCalls[0].resultArray[0].critical).toBe(true);
    });

    test("Armes secrètes (inesquivable) : touche, même une cible à l'esquive certaine", async () => {
        const card = loadRawCard("monk-base.json", "FQCARDTITLE.SecretWeapons");
        const choice = card.system.fq.choices[0];
        expect(choice.unavoidable).toBe(true);
        expect(choice.noCrit).toBe(true);
        expect(choice.bonusEva).toBe("");

        const result = await playChoice(card, 0, {world: worldFor(choice, {critical: 20}, {evasion: 20})});

        expect(result.threw).toBe(false);
        expect(result.logCalls).toHaveLength(1);
        expect(result.logCalls[0].resultArray[0].evasion).toBe(false);
        expect(result.logCalls[0].resultArray[0].critical).toBe(false);
        expect(result.logCalls[0].resultArray[0].value).toBeGreaterThan(0);
    });
});

describe("Bornes sans limite des cartes des paquets", () => {

    /**
     * Une cible posée à `squares` cases du lanceur, sur sa ligne.
     *
     * @param {number} squares - La distance voulue, en cases.
     *
     * @returns {object} Le jeton de la cible.
     */
    function targetAt(squares) {
        const actor = {
            _id: worldFixture.target.actorId, id: worldFixture.target.actorId, name: worldFixture.target.name,
            system: {attributes: {hp: {value: 20, max: 20}}, fq: {attributes: {evasion: 0}}}
        };
        return {
            id: worldFixture.target.tokenId, name: worldFixture.target.name, actor,
            document: {
                name: worldFixture.target.name, actorId: actor.id,
                x: worldFixture.myToken.x - squares * worldFixture.gridSize, y: worldFixture.myToken.y,
                width: 1, height: 1
            }
        };
    }

    test("Tir supersonique (portée `infini`) : atteint une cible à 400 cases, et le dit au journal", async () => {
        const card = loadRawCard("trapper-base.json", "FQCARDTITLE.SupersonicShot");
        const choice = card.system.fq.choices[0];
        expect(choice.maxReach).toBe("infini");

        const result = await playChoice(card, 0, {world: {...worldFor(choice), user: {targets: [targetAt(400)]}}});

        expect(result.threw).toBe(false);
        expect(result.logCalls).toHaveLength(1);
        // Le mot-clé voyage tel quel : ni `Infinity` (que JSON rendrait `null`),
        // ni un grand nombre gonflé du bonus de portée.
        expect(result.logCalls[0].cardContent.maxReach).toBe("infini");
    });

    test("Tir supersonique : la portée minimale de 2 refuse toujours une cible au contact", async () => {
        const card = loadRawCard("trapper-base.json", "FQCARDTITLE.SupersonicShot");

        const result = await playChoice(card, 0, {world: worldFor(card.system.fq.choices[0])});

        expect(result.threw).toBe(true);
        expect(result.logCalls).toHaveLength(0);
    });
});
