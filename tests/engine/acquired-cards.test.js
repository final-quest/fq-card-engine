import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import PackUtils from "../../src/core/utils/pack.utils.js";
import CardGenerated from "../../src/domain/engine/shared/card-generated.js";
import TradingCards, {NEUTRAL_PATTERN_DECK_NAME, SPELLBOOK_TYPE} from "../../src/domain/trading/trading-cards.js";
import {
    ACQUIRED_FLAG,
    addAcquired,
    cardReference,
    isRecent,
    mergeByName,
    readAcquired,
    resolveAcquired
} from "../../src/domain/trading/acquired-cards.js";

/**
 * Cartes acquises (`src/domain/trading/acquired-cards.js`) et ce que
 * `TradingCards` en fait : le vivier des cartes de classe qu'un personnage peut
 * encore acquérir, et le don d'une carte pour de bon.
 *
 * Ce que ces tests verrouillent : une acquisition est retenue sur la FICHE,
 * une fois, avec le niveau global du moment ; elle entre dans le grimoire s'il
 * existe ; le vivier ne propose ni le deck neutre, ni les cartes fabriquées en
 * combat, ni ce que le personnage a déjà. Cartes et compendiums sont fabriqués.
 */

const PACK = "fq-card-engine.decks-pattern-fq8";

/** Un deck patron de compendium et ses cartes, chacune connaissant son deck. */
function patternDeck(name, cards, pack = PACK) {
    const deck = {name, pack, cards: []};
    deck.cards = cards.map(([cardName, level, classId = "monk"]) => ({
        name: cardName,
        parent: deck,
        system: {fq: {level, class: classId}}
    }));
    return deck;
}

const MONK = patternDeck("Monk Base", [["Paume", 1], ["Rafale", 2]]);
const WITCH = patternDeck("Witch Base", [["Malédiction", 1, "witch"], ["Paume", 1, "witch"]], "fq-ext.decks-pattern-fq8");
const NEUTRAL = patternDeck(NEUTRAL_PATTERN_DECK_NAME, [["Potion", 1, "neutral"]]);
const GENERATED = patternDeck("Monk Generated", [["Écho", 1]]);
const RUNES = patternDeck("Runic-Warrior Blue Runes", [["Rune", 1, "runic-warrior"]]);
const PATTERNS = [MONK, NEUTRAL, GENERATED, RUNES, WITCH];

/** La carte d'une référence, parmi les decks fabriqués. */
function cardOf(reference) {
    return PATTERNS.flatMap(deck => deck.cards).find(card => cardReference(card) === reference) ?? null;
}

/** Un personnage, ses classes FQ et ses acquisitions. */
function actor({levels = {}, acquired} = {}) {
    return {
        id: "hero",
        isOwner: true,
        classes: Object.fromEntries(Object.entries(levels).map(([name, value]) =>
            [name, {name, type: "class", system: {levels: value, source: {custom: "FQ"}}}])),
        flags: acquired ? {"fq-card-engine": {[ACQUIRED_FLAG]: acquired}} : {},
        setFlag: vi.fn(async function (scope, key, value) {
            this.flags = {...this.flags, [scope]: {...this.flags?.[scope], [key]: value}};
        })
    };
}

let hero;
let stacks;
let originalFromUuidSync;

beforeEach(() => {
    hero = actor();
    stacks = [];
    originalFromUuidSync = globalThis.fromUuidSync;
    globalThis.fromUuidSync = uuid => (uuid === "Actor.hero" ? hero : undefined);
    game.cards = {find: predicate => stacks.find(predicate)};
    vi.spyOn(PackUtils, "documentsFrom").mockResolvedValue(PATTERNS);
    vi.spyOn(CardGenerated, "resolveCompendiumCards")
        .mockImplementation(async references => references.map(cardOf));
});

afterEach(() => {
    vi.restoreAllMocks();
    globalThis.fromUuidSync = originalFromUuidSync;
    delete game.cards;
});

describe("cardReference", () => {
    it("nomme une carte par son compendium, son deck et son nom", () => {
        expect(cardReference(MONK.cards[0])).toBe(`${PACK}.Monk Base.Paume`);
    });

    it("ne nomme pas une carte qui n'est pas dans un deck de compendium", () => {
        expect(cardReference({name: "Paume", parent: {name: "Deck de Lia", pack: null}})).toBeNull();
        expect(cardReference(undefined)).toBeNull();
    });
});

describe("readAcquired", () => {
    it("lit les acquisitions de la fiche, et rien sans drapeau", () => {
        const held = actor({acquired: [{reference: "a.b.c.d", at: 2}, {reference: "a.b.c.e"}]});

        expect(readAcquired(held)).toEqual([{reference: "a.b.c.d", at: 2}, {reference: "a.b.c.e", at: 0}]);
        expect(readAcquired(actor())).toEqual([]);
        expect(readAcquired(undefined)).toEqual([]);
    });

    it("écarte une entrée illisible", () => {
        const held = actor({acquired: [null, {at: 3}, {reference: ""}, {reference: "a.b.c.d", at: 1}]});

        expect(readAcquired(held)).toEqual([{reference: "a.b.c.d", at: 1}]);
    });
});

describe("addAcquired", () => {
    it("ajoute les références nouvelles au niveau du moment, sans toucher la liste reçue", () => {
        const entries = [{reference: "x", at: 0}];

        const result = addAcquired(entries, ["y", "x", "y", ""], 3);

        expect(result.added).toEqual(["y"]);
        expect(result.entries).toEqual([{reference: "x", at: 0}, {reference: "y", at: 3}]);
        expect(entries).toEqual([{reference: "x", at: 0}]);
    });
});

describe("isRecent", () => {
    it("tient pour récente une acquisition faite au niveau actuel, pas avant", () => {
        expect(isRecent({at: 2}, 2)).toBe(true);
        expect(isRecent({at: 1}, 2)).toBe(false);
    });
});

describe("mergeByName", () => {
    it("ajoute les cartes dont le nom manque, une seule fois chacune", () => {
        const merged = mergeByName([{name: "Paume"}], [{name: "Paume"}, {name: "Vent"}, {name: "Vent"}]);

        expect(merged.map(card => card.name)).toEqual(["Paume", "Vent"]);
    });
});

describe("resolveAcquired", () => {
    it("écarte en silence une référence qui ne se résout plus", async () => {
        const entries = [{reference: `${PACK}.Monk Base.Rafale`, at: 1}, {reference: `${PACK}.Monk Base.Perdue`, at: 1}];

        const resolved = await resolveAcquired(entries);

        expect(resolved).toEqual([{entry: entries[0], card: MONK.cards[1]}]);
    });

    it("ne lit aucun compendium sans acquisition", async () => {
        expect(await resolveAcquired([])).toEqual([]);
        expect(CardGenerated.resolveCompendiumCards).not.toHaveBeenCalled();
    });
});

describe("TradingCards.globalLevel", () => {
    it("additionne les niveaux des classes FQ", () => {
        expect(TradingCards.globalLevel(actor({levels: {Monk: 2, Witch: 1}}))).toBe(3);
        expect(TradingCards.globalLevel(actor())).toBe(0);
    });
});

describe("TradingCards.classCardPool", () => {
    it("propose les cartes des decks de classe de tous les modules, une fois chacune", async () => {
        const pool = await TradingCards.classCardPool();

        expect(pool).toEqual([
            {reference: `${PACK}.Monk Base.Paume`, name: "Paume", level: 1, classId: "monk"},
            {reference: `${PACK}.Monk Base.Rafale`, name: "Rafale", level: 2, classId: "monk"},
            {reference: "fq-ext.decks-pattern-fq8.Witch Base.Malédiction", name: "Malédiction", level: 1, classId: "witch"}
        ]);
    });

    it("écarte ce que le personnage a déjà, dans son grimoire ou parmi ses acquisitions", async () => {
        hero = actor({acquired: [{reference: `${PACK}.Monk Base.Rafale`, at: 0}]});
        stacks = [{system: {fq: {type: SPELLBOOK_TYPE, owner: "hero"}}, cards: [{name: "Malédiction"}]}];

        const pool = await TradingCards.classCardPool("hero");

        expect(pool.map(entry => entry.name)).toEqual(["Paume"]);
    });
});

describe("TradingCards.grantCards", () => {
    it("retient la carte sur la fiche, au niveau global du moment", async () => {
        hero = actor({levels: {Monk: 2}});

        const added = await TradingCards.grantCards("hero", [`${PACK}.Monk Base.Rafale`]);

        expect(added).toEqual([`${PACK}.Monk Base.Rafale`]);
        expect(hero.setFlag).toHaveBeenCalledWith("fq-card-engine", ACQUIRED_FLAG,
            [{reference: `${PACK}.Monk Base.Rafale`, at: 2}]);
    });

    it("dépose la carte dans le grimoire quand il existe, sans doublon", async () => {
        const spellBook = {
            system: {fq: {type: SPELLBOOK_TYPE, owner: "hero"}},
            cards: [{name: "Paume"}],
            createEmbeddedDocuments: vi.fn()
        };
        stacks = [spellBook];

        await TradingCards.grantCards("hero", [`${PACK}.Monk Base.Paume`, `${PACK}.Monk Base.Rafale`]);

        expect(spellBook.createEmbeddedDocuments).toHaveBeenCalledWith("Card", [MONK.cards[1]], {keepId: false});
    });

    it("n'écrit rien pour une carte déjà acquise ou une référence irrésoluble", async () => {
        hero = actor({acquired: [{reference: `${PACK}.Monk Base.Rafale`, at: 0}]});

        const added = await TradingCards.grantCards("hero", [`${PACK}.Monk Base.Rafale`, `${PACK}.Monk Base.Perdue`]);

        expect(added).toEqual([]);
        expect(hero.setFlag).not.toHaveBeenCalled();
    });

    it("ne donne rien à un personnage introuvable", async () => {
        expect(await TradingCards.grantCards("inconnu", [`${PACK}.Monk Base.Rafale`])).toEqual([]);
    });
});

describe("TradingCards.acquiredReferences", () => {
    it("rend les références acquises, dans l'ordre", () => {
        hero = actor({acquired: [{reference: "a.b.c.d", at: 0}, {reference: "a.b.c.e", at: 1}]});

        expect(TradingCards.acquiredReferences("hero")).toEqual(["a.b.c.d", "a.b.c.e"]);
        expect(TradingCards.acquiredReferences("inconnu")).toEqual([]);
    });
});
