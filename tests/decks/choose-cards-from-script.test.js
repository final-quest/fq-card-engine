import {beforeEach, describe, expect, test, vi} from "vitest";

// ─── Mocks requis par tests/decks/play-harness.js (vi.mock hissé PAR FICHIER) ──
vi.mock("../../src/domain/interface/sheet/actor/fq-character-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/actor/fq-npc-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/items/fq-item-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/cards/fq-cards-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/cards/fq-card-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/window/hand-board.js", () => ({default: class {}}));
vi.mock("../../src/hook/integration/socketlib.hook.js", () => ({socket: {executeAsGM: vi.fn()}}));

globalThis.socketlib = {registerModule: vi.fn(() => ({register: vi.fn()}))};

const {playChoice} = await import("./play-harness.js");

/**
 * Encart 🃏 POSÉ PAR LE SCRIPT de la carte : `executeEval` s'exécute avant que le
 * moteur ne lise `chooseCardsList`, si bien qu'une carte peut décider à l'instant
 * du jeu ce qu'elle génère. C'est le patron des cartes à charge — elles
 * n'engendrent leur récompense qu'au plafond atteint — et celui des cartes dont
 * le vivier dépend de l'état du personnage.
 *
 * Ce que ce fichier garde, c'est le CHEMIN : un script qui écrit
 * `chooseCardsList` fait bien naître la copie en main, et il lit l'acteur par
 * `FqCardEngineModule.cst.actorCurrent` — jamais `game.user.character`, qui ne
 * désigne aucun des acteurs dont un utilisateur tient la main (cf.
 * `Constants.actorCurrent`) et vaut `null` pour un MJ sans personnage attitré :
 * le script levait alors une exception avalée par le moteur, et la carte
 * promise n'arrivait jamais.
 */

const GENERATED_CARD_DATA = {
    _id: "compendium-reward",
    name: "FQCARDTITLE.Reward",
    face: 0,
    drawn: true,
    origin: "some-deck-id",
    system: {fq: {choices: [{damage: "1d4", minReach: "1", maxReach: "1", bonusCrit: "0", bonusEva: "0"}]}}
};

/**
 * Monte un `game.packs` d'un unique pack portant le deck de récompense.
 *
 * @returns {object} L'override `packs` à passer à `playChoice`.
 */
function makePacks() {
    const compendiumCard = {
        name: GENERATED_CARD_DATA.name,
        system: GENERATED_CARD_DATA.system,
        toObject: () => JSON.parse(JSON.stringify(GENERATED_CARD_DATA))
    };
    const deck = {name: "Generated", img: null, cards: [compendiumCard]};
    compendiumCard.source = deck;
    const pack = {
        metadata: {name: "decks-pattern-fq8"},
        collection: "fq-card-engine.decks-pattern-fq8",
        getDocuments: vi.fn(async () => [deck])
    };
    return {
        get: vi.fn(key => (key === pack.collection ? pack : undefined)),
        find: vi.fn(predicate => [pack].find(predicate))
    };
}

const CAP = 4;
const REFERENCE = "fq-card-engine.decks-pattern-fq8.Generated.FQCARDTITLE.Reward";

/**
 * Carte à charge : elle empile `XXX` dans un compteur des flags FQ de l'acteur
 * et, au plafond, remet le compteur à zéro et demande la carte de récompense.
 *
 * @returns {object} La carte brute consommable par `playChoice`.
 */
function chargingCard() {
    const executeEval = [
        `const actor = FqCardEngineModule.cst.actorCurrent;`,
        `const charged = Math.min(${CAP}, (Number(actor.flags.fq?.charge) || 0) + Number(XXX));`,
        `if (charged >= ${CAP}) {`,
        `actor.update({"flags.fq": {...actor.flags.fq, charge: 0}});`,
        `cardContent.chooseCardsList = "${REFERENCE}";`,
        `cardContent.chooseCardsCount = "1";`,
        `} else {`,
        `actor.update({"flags.fq": {...actor.flags.fq, charge: charged}});`,
        `}`
    ].join("\n");
    return {
        _id: "charging-card",
        name: "FQCARDTITLE.Charging",
        face: 0,
        system: {fq: {choices: [{
            action: "-(XXX)",
            xmin: "1",
            xmax: String(CAP),
            replayable: "99999999",
            bonusCrit: "0",
            bonusEva: "0",
            executeEval
        }]}}
    };
}

describe("encart 🃏 posé par le script de la carte", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    test("le plafond atteint, la carte de récompense est créée en main", async () => {
        const result = await playChoice(chargingCard(), 0, {
            world: {packs: makePacks(), character: {flags: {fq: {charge: CAP - 1}}}},
            fd: {XXX: 1}
        });

        expect(result.threw).toBe(false);
        expect(result.generatedCards).toHaveLength(1);
        const [embeddedName, [data]] = result.generatedCards[0];
        expect(embeddedName).toBe("Card");
        expect(data.name).toBe("FQCARDTITLE.Reward");
    });

    test("sous le plafond, rien n'est généré : seul le compteur monte", async () => {
        const result = await playChoice(chargingCard(), 0, {
            world: {packs: makePacks(), character: {flags: {fq: {charge: 0}}}},
            fd: {XXX: 1}
        });

        expect(result.threw).toBe(false);
        expect(result.generatedCards).toHaveLength(0);
        expect(result.updates.some(([changes]) => changes["flags.fq"]?.charge === 1)).toBe(true);
    });
});
