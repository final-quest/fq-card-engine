import {describe, expect, it} from "vitest";
import TradingCards, {NEUTRAL_PATTERN_DECK_NAME} from "../../src/domain/trading/trading-cards.js";

/**
 * Cartes débloquées par des niveaux de classe (`TradingCards.unlockedCards`,
 * `TradingCards.classLevels`) : le contenu du grimoire, que la reconstruction
 * écrit et que l'étape « Cartes » de la montée de niveau lit aux niveaux visés.
 *
 * Ce que ces tests verrouillent : les cartes d'une classe s'arrêtent à son
 * niveau, les neutres au niveau global (somme des niveaux), et un deck patron
 * absent ne débloque rien. Les cartes sont fabriquées.
 */

/** Une carte de deck patron. */
function card(name, level) {
    return {name, system: {fq: {level}}};
}

const PATTERNS = [
    {name: "Monk Base", cards: [card("Paume", 1), card("Rafale", 2), card("Vent", 4)]},
    {name: "Witch Base", cards: [card("Malédiction", 1), card("Chaudron", 3)]},
    {name: NEUTRAL_PATTERN_DECK_NAME, cards: [card("Potion", 1), card("Second souffle", 3), card("Ultime", 6)]}
];

describe("TradingCards.classLevels", () => {
    it("donne le niveau de chaque classe par nom, zéro pour un niveau illisible", () => {
        const classes = [
            {name: "Monk", system: {levels: 2}},
            {name: "Witch", system: {levels: "?"}}
        ];

        expect(TradingCards.classLevels(classes)).toEqual({Monk: 2, Witch: 0});
    });
});

describe("TradingCards.unlockedCards", () => {
    it("arrête chaque classe à son niveau et les neutres au niveau global", () => {
        const names = TradingCards.unlockedCards(PATTERNS, {Monk: 2, Witch: 1}).map(({name}) => name);

        expect(names).toEqual(["Paume", "Rafale", "Malédiction", "Potion", "Second souffle"]);
    });

    it("ne débloque rien pour une classe sans deck patron, sans oublier son niveau dans le global", () => {
        const names = TradingCards.unlockedCards(PATTERNS, {Ranger: 3}).map(({name}) => name);

        expect(names).toEqual(["Potion", "Second souffle"]);
    });

    it("ne débloque rien sans classe", () => {
        expect(TradingCards.unlockedCards(PATTERNS, {})).toEqual([]);
    });
});
