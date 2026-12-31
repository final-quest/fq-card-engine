import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import TradingCards, {
    registerDeckRebuildRunner,
    registerDeckRebuiltBroadcaster,
    SPELLBOOK_TYPE
} from "../../src/domain/trading/trading-cards.js";
import Constants from "../../src/domain/constants.js";
import CardGenerated from "../../src/domain/engine/shared/card-generated.js";
import PlayCard from "../../src/domain/engine/play-card.js";

const createEmbeddedDocumentsMock = vi.fn();
const deck = {
    system: {fq: {type: ""}},
    cards: [],
    createEmbeddedDocuments: createEmbeddedDocumentsMock,
};

describe("TradingCards", () => {

    beforeEach(() => {
        vi.resetAllMocks(); // remet les compteurs d'appels à zéro mais garde les implémentations
        TradingCards.debouncedUpdateDeckByActor = {}; // reset du debounce entre chaque test
    });

    // ─── canPassCardsToDeck ───────────────────────────────────────────────────

    it("should return true when there are no cards to create", () => {
        expect(TradingCards.canPassCardsToDeck({}, {})).toBe(true);
    });

    it("should return true when cards to create can be added to the deck", () => {
        const to = {cards: [{name: "Card1"}, {name: "Card2"}]};
        const action = {toCreate: [{name: "Card3"}]};
        expect(TradingCards.canPassCardsToDeck(to, action)).toBe(true);
    });

    it("should return false when cards to create exceed the max same card limit", () => {
        const to = {cards: [{name: "Card1"}, {name: "Card1"}, {name: "Card2"}]};
        const action = {toCreate: [{name: "Card1", system: {fq: {maxSameCard: 2}}}]};
        expect(TradingCards.canPassCardsToDeck(to, action)).toBe(false);
    });

    it("should return true when maxSameCard is not reached", () => {
        const to = {cards: [{name: "Card1"}, {name: "Card1"}, {name: "Card2"}]};
        const action = {toCreate: [{name: "Card1", system: {fq: {maxSameCard: 3}}}]};
        expect(TradingCards.canPassCardsToDeck(to, action)).toBe(true);
    });

    it("should handle cards without flags correctly", () => {
        const to = {cards: [{name: "Card1"}, {name: "Card2"}]};
        const action = {toCreate: [{name: "Card3"}, {name: "Card4", system: {fq: {maxSameCard: 1}}}]};
        expect(TradingCards.canPassCardsToDeck(to, action)).toBe(true);
    });

    // ─── checkIfCanUpdateClasses ──────────────────────────────────────────────

    const document = {
        system: {source: {label: "FQ"}},
        type: "class",
        parent: {id: "parent-id"},
    };

    it("accepte l'advancement d'une classe portée par un personnage", () => {
        expect(TradingCards.checkIfCanUpdateClasses(document, {isAdvancement: true})).toBe(true);
        expect(ui.notifications.warn).not.toHaveBeenCalled();
    });

    it("should return true if not an advancement", () => {
        expect(TradingCards.checkIfCanUpdateClasses(document, {isAdvancement: false})).toBe(true);
    });

    it("should return true if document does not have type FQ system", () => {
        expect(TradingCards.checkIfCanUpdateClasses({...document}, {isAdvancement: true})).toBe(true);
    });

    it("refuse et avertit sans lever d'erreur quand la classe FQ n'a pas de parent", () => {
        const orphan = {system: {source: {label: "FQ"}}, type: "class"};
        expect(TradingCards.checkIfCanUpdateClasses(orphan, {isAdvancement: true})).toBe(false);
        expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.NoActorForClass", {localize: true});
    });

    it("laisse passer sans lever d'erreur quand aucune option n'est fournie", () => {
        expect(TradingCards.checkIfCanUpdateClasses(document, undefined)).toBe(true);
    });

    // ─── checkClassLevelCap ───────────────────────────────────────────────────

    it("accepte une montée de niveau jusqu'au plafond de classe", () => {
        expect(TradingCards.checkClassLevelCap(document, {system: {levels: 12}})).toBe(true);
    });

    it("refuse et avertit une montée de niveau au-delà du plafond de classe", () => {
        expect(TradingCards.checkClassLevelCap(document, {system: {levels: 13}})).toBe(false);
        expect(ui.notifications.warn).toHaveBeenCalledWith(
            expect.stringContaining("FQCARDENGINE.MaxClassLevelReached"));
    });

    it("refuse un delta de niveau aplati au-delà du plafond", () => {
        expect(TradingCards.checkClassLevelCap(document, {"system.levels": 13})).toBe(false);
    });

    it("laisse passer une mise à jour qui ne touche pas au niveau, même sur une classe hors plafond", () => {
        const overCapped = {...document, system: {...document.system, levels: 15}};
        expect(TradingCards.checkClassLevelCap(overCapped, {name: "Autre nom"})).toBe(true);
    });

    it("refuse la création d'une classe FQ déjà au-delà du plafond", () => {
        const overCapped = {...document, system: {...document.system, levels: 13}};
        expect(TradingCards.checkClassLevelCap(overCapped, overCapped)).toBe(false);
    });

    it("ignore les objets qui ne sont pas des classes FQ", () => {
        expect(TradingCards.checkClassLevelCap({type: "weapon"}, {system: {levels: 99}})).toBe(true);
    });

    // ─── updateDeckWhenChange ─────────────────────────────────────────────────

    it("should not trigger delete/create if not an advancement", () => {
        const deleteSpy = vi.spyOn(TradingCards, "deleteDeckForActor").mockResolvedValue();
        TradingCards.updateDeckWhenChange({flags: {fq: {}}}, {isAdvancement: false});
        expect(deleteSpy).not.toHaveBeenCalled();
    });

    it("should not trigger delete/create if document is not an FQ class", () => {
        const deleteSpy = vi.spyOn(TradingCards, "deleteDeckForActor").mockResolvedValue();
        TradingCards.updateDeckWhenChange(
            {system: {isOriginalClass: false, levels: 10}, flags: {fq: {}}},
            {isAdvancement: true, parent: {id: "parent-id"}}
        );
        expect(deleteSpy).not.toHaveBeenCalled();
    });

    it("ne reconstruit rien quand la classe n'est portée par aucun personnage", () => {
        const updateSpy = vi.spyOn(TradingCards, "updateDeckForActor").mockResolvedValue();
        TradingCards.updateDeckWhenChange(
            {system: {source: {label: "FQ"}}, type: "class"},
            {isAdvancement: true}
        );
        expect(updateSpy).not.toHaveBeenCalled();
    });

    it("should debounce and call delete then create once despite 7 triggers", async () => {
        vi.useFakeTimers();

        const deleteSpy = vi.spyOn(TradingCards, "deleteDeckForActor").mockResolvedValue();
        const updateSpy = vi.spyOn(TradingCards, "updateDeckForActor").mockResolvedValue();

        const fqDocument = {
            system: {source: {label: "FQ"}},
            type: "class",
            parent: {id: "userCharacterId"},
        };
        const options = {isAdvancement: true, parent: {id: "userCharacterId"}};
        global.game.user.id = "acting-user";

        for (let i = 0; i < 7; i++) {
            TradingCards.updateDeckWhenChange(fqDocument, options, "acting-user");
        }

        expect(deleteSpy).not.toHaveBeenCalled();

        await vi.runAllTimersAsync();

        expect(deleteSpy).toHaveBeenCalledTimes(0);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        // Preuve côté émetteur que le signal de fin de rebuild part réellement,
        // après la résolution du rebuild (D4-07) — complément du côté récepteur
        // couvert par tests/hook/dnd5e-advancement.test.js.
        expect(Hooks.callAll).toHaveBeenCalledWith("fq-card-engine.deckRebuilt", "userCharacterId");

        vi.useRealTimers();
    });

    it("traite deux personnages indépendamment", async () => {
        vi.useFakeTimers();

        const deleteSpy = vi.spyOn(TradingCards, "deleteDeckForActor").mockResolvedValue();
        const updateSpy = vi.spyOn(TradingCards, "updateDeckForActor").mockResolvedValue();

        const docA = {system: {source: {label: "FQ"}}, type: "class", parent: {id: "char-a"}};
        const docB = {system: {source: {label: "FQ"}}, type: "class", parent: {id: "char-b"}};
        global.game.user.id = "acting-user";

        for (let i = 0; i < 3; i++) {
            TradingCards.updateDeckWhenChange(docA, {isAdvancement: true, parent: {id: "char-a"}}, "acting-user");
            TradingCards.updateDeckWhenChange(docB, {isAdvancement: true, parent: {id: "char-b"}}, "acting-user");
        }

        await vi.runAllTimersAsync();

        expect(deleteSpy).toHaveBeenCalledTimes(0);
        expect(updateSpy).toHaveBeenCalledTimes(2);

        vi.useRealTimers();
    });

    it("ne reconstruit pas depuis un client qui n'est pas l'auteur de la modification", async () => {
        vi.useFakeTimers();

        const updateSpy = vi.spyOn(TradingCards, "updateDeckForActor").mockResolvedValue();
        const fqDocument = {
            system: {source: {label: "FQ"}},
            type: "class",
            parent: {id: "userCharacterId"},
        };
        global.game.user.id = "acting-user";

        TradingCards.updateDeckWhenChange(fqDocument, {isAdvancement: true, parent: {id: "userCharacterId"}}, "other-user");

        await vi.runAllTimersAsync();

        // Les hooks CRUD sont rejoués sur chaque client : sans ce filtre, tous
        // reconstruiraient de front et se disputeraient la suppression du grimoire.
        expect(updateSpy).not.toHaveBeenCalled();
        expect(Hooks.callAll).not.toHaveBeenCalledWith("fq-card-engine.deckRebuilt", "userCharacterId");

        vi.useRealTimers();
    });

    // ─── rebuildDeckForActor / signalDeckRebuilt ───────────────────────────────

    describe("exécutant et diffuseur enregistrés", () => {
        afterEach(() => {
            registerDeckRebuildRunner(null);
            registerDeckRebuiltBroadcaster(null);
        });

        it("confie la reconstruction à l'exécutant enregistré plutôt qu'au client local", async () => {
            const updateSpy = vi.spyOn(TradingCards, "updateDeckForActor").mockResolvedValue();
            const runner = vi.fn().mockResolvedValue();
            registerDeckRebuildRunner(runner);

            await TradingCards.rebuildDeckForActor("user-a");

            expect(runner).toHaveBeenCalledWith("user-a");
            expect(updateSpy).not.toHaveBeenCalled();
        });

        it("reconstruit localement sans exécutant enregistré", async () => {
            const updateSpy = vi.spyOn(TradingCards, "updateDeckForActor").mockResolvedValue();

            await TradingCards.rebuildDeckForActor("user-a");

            expect(updateSpy).toHaveBeenCalledWith("user-a");
        });

        it("diffuse le signal de fin de reconstruction par le diffuseur enregistré", () => {
            const broadcaster = vi.fn();
            registerDeckRebuiltBroadcaster(broadcaster);

            TradingCards.signalDeckRebuilt("user-a");

            expect(broadcaster).toHaveBeenCalledWith("user-a");
            expect(Hooks.callAll).not.toHaveBeenCalledWith("fq-card-engine.deckRebuilt", "user-a");
        });

        it("émet le signal localement sans diffuseur enregistré", () => {
            TradingCards.signalDeckRebuilt("user-a");

            expect(Hooks.callAll).toHaveBeenCalledWith("fq-card-engine.deckRebuilt", "user-a");
        });
    });

    // ─── getFirstDeck ─────────────────────────────────────────────────────────

    it("should return the first matching deck", () => {
        const userId = "user123";
        const typeFQ = "someType";
        const cards = [
            {ownership: {"user123": 3}, system: {fq: {type: typeFQ, owner: "user123"}}},
            {ownership: {"user123": 3}, system: {fq: {type: typeFQ, owner: "user123"}}},
        ];
        global.game.cards = cards;
        expect(TradingCards.getFirstDeck(userId, typeFQ)).toEqual(cards[0]);
        expect(ui.notifications.warn).not.toHaveBeenCalled();
    });

    it("should return undefined without warning when warning=false and no deck found", () => {
        global.game.cards = [];
        expect(TradingCards.getFirstDeck("user123", "HAND", false)).toBeUndefined();
        expect(ui.notifications.warn).not.toHaveBeenCalled();
    });

    it("should warn WarningHandMissingForPlayer when no HAND deck found", () => {
        global.game.cards = [];
        expect(TradingCards.getFirstDeck("user123", "HAND")).toBeUndefined();
        expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.WarningHandMissingForPlayer", {localize: true});
    });

    it("should warn WarningDeckMissingForPlayer when no DECK deck found", () => {
        global.game.cards = [];
        expect(TradingCards.getFirstDeck("user123", "DECK")).toBeUndefined();
        expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.WarningDeckMissingForPlayer", {localize: true});
    });

    it("should warn WarningPileMissingForPlayer when no PILE deck found", () => {
        global.game.cards = [];
        expect(TradingCards.getFirstDeck("user123", "PILE")).toBeUndefined();
        expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.WarningPileMissingForPlayer", {localize: true});
    });

    it("should warn WarningSpellBookMissingForPlayer when no SPELLBOOK deck found", () => {
        global.game.cards = [];
        expect(TradingCards.getFirstDeck("user123", "SPELLBOOK")).toBeUndefined();
        expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.WarningSpellBookMissingForPlayer", {localize: true});
    });

    // ─── drawCard ─────────────────────────────────────────────────────────────

    it("should draw cards from the deck into the hand", () => {
        const drawSpy = vi.fn();
        const hand = {draw: drawSpy};
        const deck = {id: "deckId"};
        global.game.cards = {
            get: vi.fn(id => (id === "handId" ? hand : deck))
        };

        TradingCards.drawCard("handId", "deckId", 3);

        expect(game.cards.get).toHaveBeenCalledWith("handId");
        expect(game.cards.get).toHaveBeenCalledWith("deckId");
        expect(drawSpy).toHaveBeenCalledWith(deck, 3, {chatNotification: false, how: 2});
    });

    // ─── passCards ────────────────────────────────────────────────────────────

    it("should pass the requested card ids from the deck to the hand in one transfer", async () => {
        const passSpy = vi.fn().mockResolvedValue([]);
        const hand = {id: "handId"};
        const deck = {id: "deckId", pass: passSpy};
        global.game.cards = {
            get: vi.fn(id => (id === "handId" ? hand : deck))
        };

        await TradingCards.passCards("handId", "deckId", ["c1", "c2"]);

        expect(passSpy).toHaveBeenCalledWith(hand, ["c1", "c2"], {chatNotification: false});
    });

    // ─── sampleCardIds ────────────────────────────────────────────────────────

    it("should sample the requested number of distinct card ids", () => {
        const cards = [{id: "a"}, {id: "b"}, {id: "c"}, {id: "d"}];

        const sampled = TradingCards.sampleCardIds(cards, 2);

        expect(sampled).toHaveLength(2);
        expect(new Set(sampled).size).toBe(2);
        sampled.forEach(id => expect(["a", "b", "c", "d"]).toContain(id));
    });

    it("should cap the sample to the pool size and handle non-positive counts", () => {
        const cards = [{id: "a"}, {id: "b"}];

        expect(TradingCards.sampleCardIds(cards, 5).sort()).toEqual(["a", "b"]);
        expect(TradingCards.sampleCardIds(cards, 0)).toEqual([]);
        expect(TradingCards.sampleCardIds(cards, -2)).toEqual([]);
        expect(TradingCards.sampleCardIds([], 3)).toEqual([]);
    });

    // ─── deleteCardsForDeck ───────────────────────────────────────────────────

    it("should delete the given cards from the deck via deleteEmbeddedDocuments", async () => {
        const deleteEmbeddedDocumentsMock = vi.fn().mockResolvedValue();
        const targetDeck = {deleteEmbeddedDocuments: deleteEmbeddedDocumentsMock};
        const cardsToDelete = [{id: "card1"}, {id: "card2"}];

        await TradingCards.deleteCardsForDeck(targetDeck, cardsToDelete);

        expect(deleteEmbeddedDocumentsMock).toHaveBeenCalledWith("Card", ["card1", "card2"], {fqAllowBelowMin: true});
    });

    // ─── plancher du deck ─────────────────────────────────────────────────────

    describe("TradingCards — composition du deck", () => {
        const MODULE = "fq-card-engine";
        let originalCards;
        let originalModule;

        /**
         * Une carte du deck.
         *
         * @param {string}   name      - Son nom (clé i18n).
         * @param {object[]} [choices] - Ses choix.
         * @param {object}   [flags]   - Ses flags de module.
         *
         * @returns {object} La carte.
         */
        function deckCard(name, choices = [{}], flags = {}) {
            return {name, system: {fq: {choices}}, flags: {[MODULE]: flags}};
        }

        beforeEach(() => {
            originalCards = game.cards;
            originalModule = globalThis.FqCardEngineModule;
            globalThis.FqCardEngineModule = {...originalModule, moduleName: MODULE};
        });

        afterEach(() => {
            game.cards = originalCards;
            globalThis.FqCardEngineModule = originalModule;
        });

        it("regroupe les exemplaires par carte et nomme leurs choix", () => {
            game.cards = [
                {system: {fq: {type: "HAND", owner: "hero1"}}, cards: [deckCard("FQCARDTITLE.inHand")]},
                {
                    system: {fq: {type: "DECK", owner: "hero1"}},
                    cards: [
                        deckCard("FQCARDTITLE.strike"),
                        deckCard("FQCARDTITLE.runes", [{name: "FQCARDCHOICE.red"}, {name: "FQCARDCHOICE.blue"}]),
                        deckCard("FQCARDTITLE.strike")
                    ]
                },
                {system: {fq: {type: "DECK", owner: "hero2"}}, cards: [deckCard("FQCARDTITLE.other")]}
            ];

            expect(TradingCards.deckComposition("hero1")).toEqual([
                {name: "FQCARDTITLE.strike", count: 2, choices: [null]},
                {name: "FQCARDTITLE.runes", count: 1, choices: ["FQCARDCHOICE.red", "FQCARDCHOICE.blue"]}
            ]);
        });

        it("laisse de côté les cartes générées en cours de combat", () => {
            game.cards = [{
                system: {fq: {type: "DECK", owner: "hero1"}},
                cards: [deckCard("FQCARDTITLE.strike"), deckCard("FQCARDTITLE.rune", [{}], {generated: true})]
            }];

            expect(TradingCards.deckComposition("hero1")).toEqual([
                {name: "FQCARDTITLE.strike", count: 1, choices: [null]}
            ]);
        });

        it("rend une composition vide sans deck, sans avertir", () => {
            game.cards = [];

            expect(TradingCards.deckComposition("hero1")).toEqual([]);
            expect(TradingCards.deckComposition(undefined)).toEqual([]);
            expect(ui.notifications.warn).not.toHaveBeenCalled();
        });
    });

    describe("TradingCards — plancher du deck", () => {

        /** Fabrique un deck de combat portant `size` cartes et le plancher donné. */
        function deckAt(size, minSize) {
            return {
                cards: Array.from({length: size}, (_, i) => ({id: `c${i}`, name: "Card"})),
                system: {fq: {type: "DECK", minSize}}
            };
        }

        beforeEach(() => {
            globalThis.FqCardEngineModule = {moduleName: "fq-card-engine"};
            game.combat = null;
        });

        afterEach(() => {
            globalThis.FqCardEngineModule = undefined;
        });

        it("buildStartingCards : un élément par exemplaire des seules cartes de niveau 1", () => {
            const first = {name: "First", system: {fq: {level: 1, maxSameCard: 3}}};
            const second = {name: "Second", system: {fq: {level: 1}}};
            const later = {name: "Later", system: {fq: {level: 2, maxSameCard: 4}}};

            expect(TradingCards.buildStartingCards([first, later, second]))
                .toEqual([first, first, first, second]);
        });

        it("buildStartingCards : les cartes déjà acquises sont de départ quel que soit leur niveau", () => {
            const first = {name: "First", system: {fq: {level: 1, maxSameCard: 2}}};
            const later = {name: "Later", system: {fq: {level: 2, maxSameCard: 4}}};
            const kept = {name: "Kept", system: {fq: {level: 12, maxSameCard: 3}}};
            const plain = {name: "Plain", system: {fq: {level: 7}}};

            expect(TradingCards.buildStartingCards([first, later], [kept, plain]))
                .toEqual([first, first, kept, kept, kept, plain]);
        });

        it("buildStartingCards : une carte acquise que le patron porte déjà ne compte qu'une fois", () => {
            const first = {name: "First", system: {fq: {level: 1, maxSameCard: 2}}};
            const later = {name: "Later", system: {fq: {level: 2}}};

            expect(TradingCards.buildStartingCards([first, later], [{...first}, {...later}]))
                .toEqual([first, first, later]);
            expect(TradingCards.buildStartingCards([first], undefined)).toEqual([first, first]);
            expect(TradingCards.buildStartingCards(undefined, [later])).toEqual([later]);
        });

        it("buildStartingCards : patron vide, absent ou sans carte de niveau 1", () => {
            expect(TradingCards.buildStartingCards([])).toEqual([]);
            expect(TradingCards.buildStartingCards(undefined)).toEqual([]);
            expect(TradingCards.buildStartingCards([{name: "L2", system: {fq: {level: 2}}}])).toEqual([]);
        });

        it("deckMinSize : lit le plancher porté par le deck", () => {
            expect(TradingCards.deckMinSize(deckAt(0, 14))).toBe(14);
        });

        it("deckMinSize : plancher absent, nul, négatif ou non numérique : aucun plancher", () => {
            // Decks d'avant la règle, et valeurs qu'un monde bricolé peut porter :
            // tout ce qui n'est pas un nombre strictement positif laisse le deck
            // entièrement démontable, plutôt que de le verrouiller par accident.
            expect(TradingCards.deckMinSize(deckAt(0, 0))).toBe(0);
            expect(TradingCards.deckMinSize({cards: []})).toBe(0);
            expect(TradingCards.deckMinSize(deckAt(0, null))).toBe(0);
            expect(TradingCards.deckMinSize(deckAt(0, -3))).toBe(0);
            expect(TradingCards.deckMinSize(deckAt(0, "abc"))).toBe(0);
            expect(TradingCards.deckMinSize(undefined)).toBe(0);
        });

        it("countDeckCards : compte les exemplaires, pas les cartes distinctes", () => {
            // L'état de pioche ne retire rien du compte : Foundry laisse
            // l'originale dans le deck, marquée `drawn` (BOOK-07).
            const cards = [{name: "A", drawn: true}, {name: "A"}, {name: "B"}, {name: "B"}, {name: "C"}];

            expect(TradingCards.countDeckCards({cards})).toBe(5);
        });

        it("countDeckCards : jeu vide ou absent", () => {
            expect(TradingCards.countDeckCards({cards: []})).toBe(0);
            expect(TradingCards.countDeckCards(undefined)).toBe(0);
        });

        it("countDeckCards : collection Foundry (héritée de Map, donc size et non length)", () => {
            const collection = new Map([["a", {name: "A"}], ["b", {name: "A"}], ["c", {name: "B"}]]);

            expect(TradingCards.countDeckCards({cards: collection})).toBe(3);
        });

        it("canDeleteDeckCard : refuse le retrait d'un deck déjà au plancher", () => {
            const card = {id: "c0", parent: deckAt(3, 3)};

            expect(TradingCards.canDeleteDeckCard(card, {})).toBe(false);
            expect(ui.notifications.warn).toHaveBeenCalledWith(expect.stringContaining("FQCARDENGINE.WarningDeckMinSize"));
        });

        it("canDeleteDeckCard : accepte le retrait tant que le deck est au-dessus du plancher", () => {
            const card = {id: "c0", parent: deckAt(4, 3)};

            expect(TradingCards.canDeleteDeckCard(card, {})).toBe(true);
            expect(ui.notifications.warn).not.toHaveBeenCalled();
        });

        it("canDeleteDeckCard : laisse passer les chemins internes, les decks sans plancher et les autres piles", () => {
            const atFloor = {id: "c0", parent: deckAt(3, 3)};
            const noFloor = {id: "c0", parent: deckAt(3, 0)};
            const inHand = {id: "c0", parent: {cards: [], system: {fq: {type: "HAND", minSize: 3}}}};

            expect(TradingCards.canDeleteDeckCard(atFloor, {fqAllowBelowMin: true})).toBe(true);
            expect(TradingCards.canDeleteDeckCard(noFloor, {})).toBe(true);
            expect(TradingCards.canDeleteDeckCard(inHand, {})).toBe(true);
            expect(ui.notifications.warn).not.toHaveBeenCalled();
        });

        it("canDeleteDeckCard : un deck déjà sous son plancher ne laisse plus rien sortir", () => {
            const card = {id: "c0", parent: deckAt(2, 3)};

            expect(TradingCards.canDeleteDeckCard(card, {})).toBe(false);
        });
    });

    // ─── logCardPlayed ────────────────────────────────────────────────────────

    describe("PlayCard — logCardPlayed", () => {
        it("should push a log entry and update the active combat when a combat is running", () => {
            const updateMock = vi.fn();
            game.combat = {
                flags: {fq: {logs: []}},
                round: 2,
                turn: 1,
                update: updateMock
            };
            const cardContent = {targetType: "Default", damage: "1d6"};
            PlayCard.logCardPlayed([{key: "Dégâts", value: 5}], cardContent, "userCharacterId",
                ["target1", "target2"], "FQCARDTITLE.Ambush");

            expect(updateMock).toHaveBeenCalledWith({
                "flags.fq": {
                    logs: [expect.objectContaining({
                        actorId: "userCharacterId",
                        targetsId: ["target1", "target2"],
                        round: 2,
                        turn: 1,
                        cardName: "FQCARDTITLE.Ambush"
                    })]
                }
            });
        });

        // Le contenu journalisé est le CHOIX joué : il n'identifie pas la carte.
        // Sans nom fourni (attaque dnd5e), l'entrée porte explicitement null.
        it("journalise null comme nom de carte quand l'appelant n'en fournit pas", () => {
            const updateMock = vi.fn();
            game.combat = {flags: {fq: {logs: []}}, round: 2, turn: 1, update: updateMock};

            PlayCard.logCardPlayed([], {targetType: "Default"}, "me", ["target1"]);

            const {logs} = updateMock.mock.calls[0][0]["flags.fq"];
            expect(logs[0].cardName).toBeNull();
        });

        // L'id d'acteur ne distingue pas deux PNJ non liés posés depuis le même
        // acteur : c'est le jeton qui dit lequel a joué.
        it("journalise le jeton de l'auteur, ou null quand l'appelant n'en fournit pas", async () => {
            const updateMock = vi.fn();
            game.combat = {flags: {fq: {logs: []}}, round: 2, turn: 1, update: updateMock};

            await PlayCard.logCardPlayed([], {targetType: "Default"}, "spider", ["target1"], null, "tok-2");
            expect(updateMock.mock.calls[0][0]["flags.fq"].logs[0]).toEqual(
                expect.objectContaining({actorId: "spider", actorTokenId: "tok-2"}));

            await PlayCard.logCardPlayed([], {targetType: "Default"}, "spider", ["target1"]);
            expect(updateMock.mock.calls[1][0]["flags.fq"].logs[0].actorTokenId).toBeNull();
        });

        // Une activité dnd5e ne porte pas son coût dans son contenu : il est
        // journalisé à part, et seulement quand l'appelant en fournit un.
        it("journalise le coût à part du contenu, et n'écrit pas le champ sans coût fourni", async () => {
            const updateMock = vi.fn();
            game.combat = {flags: {fq: {logs: []}}, round: 2, turn: 1, update: updateMock};
            const cost = {action: -1, mana: -2, zeal: 0};

            await PlayCard.logCardPlayed([], {damage: "2d6"}, "me", ["target1"], null, "tok-1", cost);
            const logged = updateMock.mock.calls[0][0]["flags.fq"].logs[0];
            expect(logged.cost).toEqual(cost);
            expect(logged.cost).not.toBe(cost);
            expect(logged.cardContent).toEqual({damage: "2d6"});

            await PlayCard.logCardPlayed([], {damage: "2d6"}, "me", ["target1"]);
            expect(updateMock.mock.calls[1][0]["flags.fq"].logs[0]).not.toHaveProperty("cost");
        });

        describe("deux cartes rapprochées", () => {
            /**
             * Un combat dont les écritures n'arrivent qu'après un aller-retour,
             * comme celles de Foundry : ses flags gardent l'ancien journal tant
             * que la mise à jour n'est pas revenue du serveur.
             *
             * @returns {object} Le combat.
             */
            function networkedCombat() {
                const combat = {
                    id: "combat", round: 2, turn: 1, flags: {fq: {logs: []}},
                    update: vi.fn(async data => {
                        await new Promise(resolve => setTimeout(resolve, 5));
                        combat.flags.fq = {...combat.flags.fq, ...data["flags.fq"]};
                    })
                };
                return combat;
            }

            // Le bug corrigé : la seconde écriture relisait le journal d'AVANT
            // la première et l'effaçait en se réécrivant. La carte disparaissait
            // du journal — donc des conditions de carte et des statistiques.
            it("aucune ne s'efface : la seconde attend que la première soit arrivée", async () => {
                game.combat = networkedCombat();

                const first = PlayCard.logCardPlayed([], {}, "hero", [], "FQCARDTITLE.First");
                const second = PlayCard.logCardPlayed([], {}, "ally", [], "FQCARDTITLE.Second");
                await Promise.all([first, second]);

                expect(game.combat.flags.fq.logs.map(log => log.cardName))
                    .toEqual(["FQCARDTITLE.First", "FQCARDTITLE.Second"]);
            });

            it("la promesse ne se résout qu'une fois la carte au journal", async () => {
                game.combat = networkedCombat();

                const logged = PlayCard.logCardPlayed([], {}, "hero", [], "FQCARDTITLE.First");
                expect(game.combat.flags.fq.logs).toHaveLength(0);

                await logged;
                expect(game.combat.flags.fq.logs).toHaveLength(1);
            });

            it("chaque entrée garde le round et le tour du moment où la carte est jouée", async () => {
                game.combat = networkedCombat();

                const first = PlayCard.logCardPlayed([], {}, "hero", [], "FQCARDTITLE.First");
                const second = PlayCard.logCardPlayed([], {}, "ally", [], "FQCARDTITLE.Second");
                // Le tour change pendant que la seconde attend d'être écrite.
                game.combat.turn = 2;
                await Promise.all([first, second]);

                expect(game.combat.flags.fq.logs.map(log => log.turn)).toEqual([1, 1]);
            });

            it("une écriture refusée est consignée en console, ne lève pas et ne retient pas la suivante", async () => {
                const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
                game.combat = networkedCombat();
                const write = game.combat.update.getMockImplementation();
                game.combat.update.mockRejectedValueOnce(new Error("combat verrouillé")).mockImplementation(write);

                const first = PlayCard.logCardPlayed([], {}, "hero", [], "FQCARDTITLE.First");
                const second = PlayCard.logCardPlayed([], {}, "ally", [], "FQCARDTITLE.Second");

                await expect(first).resolves.toBeUndefined();
                await second;
                expect(consoleError).toHaveBeenCalledWith(
                    expect.stringContaining("Carte jouée non consignée"), expect.any(Error));
                expect(game.combat.flags.fq.logs.map(log => log.cardName)).toEqual(["FQCARDTITLE.Second"]);
                consoleError.mockRestore();
            });
        });

        it("n'ajoute pas l'entrée dans le tableau des flags : muter en place viderait le diff de update()", () => {
            const existing = [{actorId: "before", round: 1}];
            const updateMock = vi.fn();
            game.combat = {flags: {fq: {logs: existing}}, round: 2, turn: 1, update: updateMock};

            PlayCard.logCardPlayed([], {targetType: "Default"}, "me", ["target1"]);

            expect(existing).toHaveLength(1);
            const {logs} = updateMock.mock.calls[0][0]["flags.fq"];
            expect(logs).not.toBe(existing);
            expect(logs).toHaveLength(2);
        });

        it("should not throw and do nothing when there is no active combat", () => {
            game.combat = undefined;
            expect(() => PlayCard.logCardPlayed([], {targetType: "Default"})).not.toThrow();
        });

        // `game.combat` est, chez le MJ, le combat de la scène qu'il AFFICHE. Un
        // MJ parti préparer la salle suivante n'écrivait plus rien — ou écrivait
        // dans le combat de cette autre scène.
        describe("quand le MJ affiche une autre scène", () => {
            let playersCombat;
            let viewedByGm;

            beforeEach(() => {
                playersCombat = {id: "combat-des-joueurs", flags: {}, round: 3, turn: 1, update: vi.fn()};
                viewedByGm = {id: "combat-d-ailleurs", flags: {}, round: 1, turn: 0, update: vi.fn()};
                game.combats = {get: id => (id === playersCombat.id ? playersCombat : undefined)};
                game.combat = viewedByGm;
            });

            it("journalise dans le combat de celui qui joue, à SON round et SON tour", () => {
                PlayCard.logCardPlayed([], {damage: "1d6"}, "me", ["target1"], "FQCARDTITLE.Ambush", "tok-1", null,
                    "combat-des-joueurs");

                const [entry] = playersCombat.update.mock.calls[0][0]["flags.fq"].logs;
                expect(entry).toMatchObject({actorId: "me", cardName: "FQCARDTITLE.Ambush", round: 3, turn: 1});
                expect(viewedByGm.update).not.toHaveBeenCalled();
            });

            it("journalise même si le MJ n'affiche aucun combat", () => {
                game.combat = null;

                PlayCard.logCardPlayed([], {damage: "1d6"}, "me", ["target1"], "FQCARDTITLE.Ambush", "tok-1", null,
                    "combat-des-joueurs");

                expect(playersCombat.update).toHaveBeenCalled();
            });

            it("ne journalise nulle part une carte jouée hors combat, ni dans un combat supprimé", () => {
                PlayCard.logCardPlayed([], {damage: "1d6"}, "me", ["target1"], "FQCARDTITLE.Ambush", "tok-1", null, null);
                PlayCard.logCardPlayed([], {damage: "1d6"}, "me", ["target1"], "FQCARDTITLE.Ambush", "tok-1", null,
                    "combat-supprime");

                expect(playersCombat.update).not.toHaveBeenCalled();
                expect(viewedByGm.update).not.toHaveBeenCalled();
            });
        });
    });

    // ─── createCardsForDeck ───────────────────────────────────────────────────

    it("should add cards to the deck for SPELLBOOK_TYPE", async () => {
        deck.system.fq.type = SPELLBOOK_TYPE;
        deck.cards = [{name: "ExistingCard"}];
        const cards = [{name: "Card1"}, {name: "Card2"}, {name: "Card3"}];

        await TradingCards.createCardsForDeck(deck, cards);

        expect(createEmbeddedDocumentsMock).toHaveBeenCalledWith("Card", cards, {keepId: false});
    });

    it("should add all cards to the deck for non-SPELLBOOK_TYPE", async () => {
        deck.system.fq.type = "OTHER_TYPE";
        const cards = [{name: "Card1"}, {name: "Card2"}];

        await TradingCards.createCardsForDeck(deck, cards);

        expect(createEmbeddedDocumentsMock).toHaveBeenCalledWith("Card", cards, {keepId: false});
    });

    // ─── deleteDeckForActor ────────────────────────────────────────────────────

    it("should warn if the user has no character", async () => {
        // Mocker directement sur l'objet game existant après beforeEach
        globalThis.fromUuidSync = () => undefined;

        await TradingCards.deleteDeckForActor("user1");

        expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.NoOwnedCharacter");
        expect(Cards.deleteDocuments).not.toHaveBeenCalled();
    });

    it("should warn if the user's character has no main class", async () => {
        game.user.character = {id: "user1", name: "CharacterName"};
        vi.spyOn(Constants, "actorFQClasses").mockReturnValue([]);

        await TradingCards.deleteDeckForActor("user1");

        expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.NoMainClass");
        expect(Cards.deleteDocuments).not.toHaveBeenCalled();
    });

    it("should destroy the deck AND the spellbook for a monoclass character at level <= 5", async () => {
        const mainClass = {name: "Warrior", system: {isOriginalClass: true, levels: 5}};
        game.user.character = {id: "user1", name: "CharacterName"};
        vi.spyOn(Constants, "actorFQClasses").mockReturnValue([mainClass]);
        const existingDeck = {id: "deckId"};
        const existingSpellbook = {id: "spellbookId"};
        vi.spyOn(TradingCards, "getFirstDeck").mockImplementation((userId, typeFq) => {
            if (typeFq === "DECK") return existingDeck;
            if (typeFq === "SPELLBOOK") return existingSpellbook;
            return undefined;
        });

        await TradingCards.deleteDeckForActor("user1");

        expect(Cards.deleteDocuments).toHaveBeenCalledWith([existingDeck.id]);
        expect(Cards.deleteDocuments).toHaveBeenCalledWith([existingSpellbook.id]);
    });

    it("should NOT destroy the deck for a multiclass character (only the spellbook is deleted)", async () => {
        const mainClass = {name: "Warrior", system: {isOriginalClass: true, levels: 2}};
        const secondClass = {name: "Mage", system: {isOriginalClass: false, levels: 1}};
        game.user.character = {id: "user1", name: "CharacterName"};
        vi.spyOn(Constants, "actorFQClasses").mockReturnValue([mainClass, secondClass]);
        const existingDeck = {id: "deckId"};
        const existingSpellbook = {id: "spellbookId"};
        vi.spyOn(TradingCards, "getFirstDeck").mockImplementation((userId, typeFq) => {
            if (typeFq === "DECK") return existingDeck;
            if (typeFq === "SPELLBOOK") return existingSpellbook;
            return undefined;
        });

        await TradingCards.deleteDeckForActor("user1");

        expect(Cards.deleteDocuments).not.toHaveBeenCalledWith([existingDeck.id]);
        expect(Cards.deleteDocuments).toHaveBeenCalledWith([existingSpellbook.id]);
    });

    it("should NOT destroy the deck for a monoclass character above level 5", async () => {
        const mainClass = {name: "Warrior", system: {isOriginalClass: true, levels: 6}};
        game.user.character = {id: "user1", name: "CharacterName"};
        vi.spyOn(Constants, "actorFQClasses").mockReturnValue([mainClass]);
        const existingDeck = {id: "deckId"};
        vi.spyOn(TradingCards, "getFirstDeck").mockImplementation((userId, typeFq) => {
            if (typeFq === "DECK") return existingDeck;
            return undefined;
        });

        await TradingCards.deleteDeckForActor("user1");

        expect(Cards.deleteDocuments).not.toHaveBeenCalledWith([existingDeck.id]);
    });

    // ─── updateDeckForActor ────────────────────────────────────────────────────

    describe("TradingCards — updateDeckForActor", () => {

        beforeEach(() => {
            globalThis.FqCardEngineModule = {moduleName: "fq-card-engine"};
            globalThis.Cards.create = vi.fn().mockResolvedValue({id: "newDeck", cards: []});
            vi.spyOn(TradingCards, "getFirstDeck").mockReturnValue(undefined);
            vi.spyOn(TradingCards, "createCardsForDeck").mockResolvedValue();
            vi.spyOn(TradingCards, "deleteCardsForDeck").mockResolvedValue();
        });

        afterEach(() => {
            globalThis.FqCardEngineModule = undefined;
        });

        it("should warn NoOwnedCharacter and create nothing when user has no character (non-GM)", async () => {
            globalThis.fromUuidSync = () => undefined;

            await TradingCards.updateDeckForActor("user1");

            expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.NoOwnedCharacter");
            expect(Cards.create).not.toHaveBeenCalled();
        });

        it("should warn NoMainClass and create nothing when class/originDeck are missing (non-GM)", async () => {
            game.user.character = {id: "user1", name: "CharacterName"};
            vi.spyOn(Constants, "actorFQClasses").mockReturnValue([]);

            await TradingCards.updateDeckForActor("user1");

            expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.NoMainClass");
            expect(Cards.create).not.toHaveBeenCalled();
        });

        it("should generate Hand/Pile/Spellbook/Deck from the pattern compendium (nominal monoclass path)", async () => {
            const mainClass = {name: "Warrior", system: {isOriginalClass: true, levels: 3}};
            game.user.character = {id: "user1", name: "CharacterName"};
            vi.spyOn(Constants, "actorFQClasses").mockReturnValue([mainClass]);

            const originDeckCards = [
                {name: "LowLevelCard", system: {fq: {level: 1}}},
                {name: "HighLevelCard", system: {fq: {level: 5}}}
            ];
            const originDeck = {
                name: "Warrior Base",
                system: {someBase: true},
                cards: originDeckCards
            };
            game.packs.get = vi.fn(() => ({
                getDocuments: vi.fn().mockResolvedValue([originDeck])
            }));

            await TradingCards.updateDeckForActor("user1");

            // Hand created
            expect(Cards.create).toHaveBeenCalledWith(expect.objectContaining({
                type: "hand",
                system: expect.objectContaining({fq: expect.objectContaining({type: "HAND", owner: "user1"})})
            }));
            // Pile created
            expect(Cards.create).toHaveBeenCalledWith(expect.objectContaining({
                type: "pile",
                system: expect.objectContaining({fq: expect.objectContaining({type: "PILE", owner: "user1"})})
            }));
            // Spellbook (re)created with the new class levels, no previous spellbook to delete
            expect(Cards.deleteDocuments).not.toHaveBeenCalled();
            expect(Cards.create).toHaveBeenCalledWith(expect.objectContaining({
                type: "deck",
                system: expect.objectContaining({
                    fq: expect.objectContaining({
                        type: "SPELLBOOK",
                        owner: "user1",
                        classLevels: {Warrior: 3}
                    })
                })
            }));
            // Only the card filtered by level <= 3 is forwarded to createCardsForDeck
            expect(TradingCards.createCardsForDeck).toHaveBeenCalledWith(
                expect.anything(),
                [originDeckCards[0]]
            );
            // Deck created (none found via getFirstDeck)
            expect(Cards.create).toHaveBeenCalledWith(expect.objectContaining({
                type: "deck",
                system: expect.objectContaining({fq: expect.objectContaining({type: "DECK", owner: "user1"})})
            }));
        });

        it("garde les cartes acquises dans le grimoire, et en fait des cartes de départ à la naissance du deck", async () => {
            const mainClass = {name: "Adventurer", system: {isOriginalClass: true, levels: 1}};
            game.user.character = {
                id: "user1",
                name: "CharacterName",
                flags: {"fq-card-engine": {acquiredCards: [{reference: "ref-lame", at: 0}, {reference: "ref-ultime", at: 0}]}}
            };
            vi.spyOn(Constants, "actorFQClasses").mockReturnValue([mainClass]);
            const lame = {name: "Lame", system: {fq: {level: 1, maxSameCard: 2}}};
            const ultime = {name: "Ultime", system: {fq: {level: 6, maxSameCard: 1}}};
            vi.spyOn(CardGenerated, "resolveCompendiumCards").mockResolvedValue([lame, ultime]);
            // Une classe sans carte à elle : son deck patron est vide.
            game.packs.get = vi.fn(() => ({
                getDocuments: vi.fn().mockResolvedValue([{name: "Adventurer Base", system: {}, cards: []}])
            }));

            await TradingCards.updateDeckForActor("user1");

            // Le grimoire reçoit tout ce qui est acquis, quel qu'en soit le niveau.
            expect(TradingCards.createCardsForDeck).toHaveBeenCalledWith(expect.anything(), [lame, ultime]);
            // Le deck naît avec les exemplaires de TOUTES les acquisitions, quel
            // qu'en soit le niveau, et son plancher les compte.
            expect(TradingCards.createCardsForDeck).toHaveBeenCalledWith(expect.anything(), [lame, lame, ultime]);
            expect(Cards.create).toHaveBeenCalledWith(expect.objectContaining({
                system: expect.objectContaining({fq: expect.objectContaining({type: "DECK", minSize: 3})})
            }));
        });

        it("should delete the previous spellbook and skip Hand/Pile creation when they already exist", async () => {
            const mainClass = {name: "Warrior", system: {isOriginalClass: true, levels: 3}};
            game.user.character = {id: "user1", name: "CharacterName"};
            vi.spyOn(Constants, "actorFQClasses").mockReturnValue([mainClass]);

            const originDeck = {name: "Warrior Base", system: {someBase: true}, cards: []};
            game.packs.get = vi.fn(() => ({
                getDocuments: vi.fn().mockResolvedValue([originDeck])
            }));

            const existingHand = {id: "existingHand"};
            const existingPile = {id: "existingPile"};
            const existingSpellbook = {id: "existingSpellbook", system: {fq: {classLevels: {Warrior: 1}}}};
            const existingDeck = {id: "existingDeck", cards: []};
            TradingCards.getFirstDeck.mockImplementation((userId, typeFq) => {
                if (typeFq === "HAND") return existingHand;
                if (typeFq === "PILE") return existingPile;
                if (typeFq === "SPELLBOOK") return existingSpellbook;
                if (typeFq === "DECK") return existingDeck;
                return undefined;
            });

            await TradingCards.updateDeckForActor("user1");

            expect(Cards.create).not.toHaveBeenCalledWith(expect.objectContaining({type: "hand"}));
            expect(Cards.create).not.toHaveBeenCalledWith(expect.objectContaining({type: "pile"}));
            expect(Cards.deleteDocuments).toHaveBeenCalledWith([existingSpellbook.id]);
            // Deck already exists: not recreated
            expect(Cards.create).not.toHaveBeenCalledWith(expect.objectContaining({
                system: expect.objectContaining({fq: expect.objectContaining({type: "DECK"})})
            }));
        });

        it("should unlock neutral cards at the global level (sum of FQ class levels) in spellbook and deck", async () => {
            const warrior = {name: "Warrior", system: {isOriginalClass: true, levels: 3}};
            const mage = {name: "Mage", system: {isOriginalClass: false, levels: 2}};
            game.user.character = {id: "user1", name: "CharacterName"};
            vi.spyOn(Constants, "actorFQClasses").mockReturnValue([warrior, mage]);

            const warriorCards = [
                {name: "WarriorCard", system: {fq: {level: 3}}},
                {name: "WarriorLate", system: {fq: {level: 4}}}
            ];
            const mageCards = [{name: "MageCard", system: {fq: {level: 2}}}];
            const neutralCards = [
                {name: "NeutralEarly", system: {fq: {level: 4}}},
                {name: "NeutralLate", system: {fq: {level: 6}}}
            ];
            game.packs.get = vi.fn(() => ({
                getDocuments: vi.fn().mockResolvedValue([
                    {name: "Warrior Base", system: {someBase: true}, cards: warriorCards},
                    {name: "Mage Base", system: {someBase: true}, cards: mageCards},
                    {name: "Neutral Base", system: {someBase: true}, cards: neutralCards}
                ])
            }));

            await TradingCards.updateDeckForActor("user1");

            // Spellbook : cartes de classe au niveau de leur classe, cartes neutres
            // au niveau global 3 + 2 = 5 (NeutralEarly incluse, NeutralLate exclue).
            expect(TradingCards.createCardsForDeck).toHaveBeenNthCalledWith(1,
                expect.anything(),
                [warriorCards[0], mageCards[0], neutralCards[0]]
            );
            // Deck de combat : plus aucun peuplement automatique (D4-01/LEVEL-01) —
            // preuve négative, un seul appel total à createCardsForDeck (le spellbook).
            expect(TradingCards.createCardsForDeck).toHaveBeenCalledTimes(1);
        });

        it("should remove neutral cards from the deck when the global level drops below their level", async () => {
            const warrior = {name: "Warrior", system: {isOriginalClass: true, levels: 2}};
            game.user.character = {id: "user1", name: "CharacterName"};
            vi.spyOn(Constants, "actorFQClasses").mockReturnValue([warrior]);

            const neutralCards = [{name: "NeutralGone", system: {fq: {level: 3}}}];
            game.packs.get = vi.fn(() => ({
                getDocuments: vi.fn().mockResolvedValue([
                    {name: "Warrior Base", system: {someBase: true}, cards: []},
                    {name: "Neutral Base", system: {someBase: true}, cards: neutralCards}
                ])
            }));

            const deckCard = {id: "card1", name: "NeutralGone"};
            const existingSpellbook = {id: "existingSpellbook", system: {fq: {classLevels: {Warrior: 3}}}};
            const existingDeck = {id: "existingDeck", cards: [deckCard]};
            TradingCards.getFirstDeck.mockImplementation((userId, typeFq) => {
                if (typeFq === "SPELLBOOK") return existingSpellbook;
                if (typeFq === "DECK") return existingDeck;
                return {id: "other"};
            });

            await TradingCards.updateDeckForActor("user1");

            // Niveau global 3 -> 2 : la carte neutre de niveau 3 quitte le deck.
            expect(TradingCards.deleteCardsForDeck).toHaveBeenCalledWith(existingDeck, [deckCard]);
        });

        it("should create the deck with every copy of the main class starting (level 1) cards", async () => {
            game.combat = null;
            const warrior = {name: "Warrior", system: {isOriginalClass: true, levels: 2}};
            game.user.character = {id: "user1", name: "CharacterName"};
            vi.spyOn(Constants, "actorFQClasses").mockReturnValue([warrior]);

            const starting = {name: "Starting", system: {fq: {level: 1, maxSameCard: 2}}};
            const later = {name: "Later", system: {fq: {level: 2, maxSameCard: 2}}};
            game.packs.get = vi.fn(() => ({
                getDocuments: vi.fn().mockResolvedValue([
                    {name: "Warrior Base", system: {someBase: true}, cards: [starting, later]}
                ])
            }));

            await TradingCards.updateDeckForActor("user1");

            // Le deck naît avec le plancher gravé dans son système…
            expect(Cards.create).toHaveBeenCalledWith(expect.objectContaining({
                system: expect.objectContaining({
                    fq: expect.objectContaining({type: "DECK", minSize: 2})
                })
            }));
            // …et avec exactement les exemplaires de départ, jamais les cartes
            // de niveau supérieur (1er appel : le grimoire ; 2e : le deck).
            expect(TradingCards.createCardsForDeck).toHaveBeenCalledTimes(2);
            expect(TradingCards.createCardsForDeck).toHaveBeenNthCalledWith(2,
                expect.objectContaining({id: "newDeck"}),
                [starting, starting]
            );
        });

        it("crée le deck avec aussi les cartes neutres de niveau 1, comptées dans le plancher", async () => {
            game.combat = null;
            const warrior = {name: "Warrior", system: {isOriginalClass: true, levels: 1}};
            game.user.character = {id: "user1", name: "CharacterName"};
            vi.spyOn(Constants, "actorFQClasses").mockReturnValue([warrior]);

            const starting = {name: "Starting", system: {fq: {level: 1, maxSameCard: 2}}};
            const neutralStart = {name: "NeutralStart", system: {fq: {level: 1, maxSameCard: 1}}};
            const neutralLater = {name: "NeutralLater", system: {fq: {level: 2, maxSameCard: 1}}};
            game.packs.get = vi.fn(() => ({
                getDocuments: vi.fn().mockResolvedValue([
                    {name: "Warrior Base", system: {someBase: true}, cards: [starting]},
                    {name: "Neutral Base", system: {someBase: true}, cards: [neutralStart, neutralLater]}
                ])
            }));

            await TradingCards.updateDeckForActor("user1");

            expect(Cards.create).toHaveBeenCalledWith(expect.objectContaining({
                system: expect.objectContaining({
                    fq: expect.objectContaining({type: "DECK", minSize: 3})
                })
            }));
            expect(TradingCards.createCardsForDeck).toHaveBeenNthCalledWith(2,
                expect.objectContaining({id: "newDeck"}),
                [starting, starting, neutralStart]
            );
        });

        it("should never repopulate an existing deck nor recompute its floor", async () => {
            const warrior = {name: "Warrior", system: {isOriginalClass: true, levels: 2}};
            game.user.character = {id: "user1", name: "CharacterName"};
            vi.spyOn(Constants, "actorFQClasses").mockReturnValue([warrior]);

            const starting = {name: "Starting", system: {fq: {level: 1, maxSameCard: 2}}};
            game.packs.get = vi.fn(() => ({
                getDocuments: vi.fn().mockResolvedValue([
                    {name: "Warrior Base", system: {someBase: true}, cards: [starting]}
                ])
            }));

            const existingSpellbook = {id: "existingSpellbook", system: {fq: {classLevels: {Warrior: 2}}}};
            const existingDeck = {
                id: "existingDeck",
                cards: [],
                system: {fq: {type: "DECK", minSize: 0}},
                update: vi.fn().mockResolvedValue()
            };
            TradingCards.getFirstDeck.mockImplementation((userId, typeFq) => {
                if (typeFq === "SPELLBOOK") return existingSpellbook;
                if (typeFq === "DECK") return existingDeck;
                return {id: "other"};
            });

            await TradingCards.updateDeckForActor("user1");

            // Le plancher est figé à la création : même désaccord avec le patron
            // de la classe, il n'est pas retouché.
            expect(existingDeck.update).not.toHaveBeenCalled();
            expect(existingDeck.system.fq.minSize).toBe(0);
            // Seul le grimoire est peuplé : un deck existant appartient au joueur.
            expect(TradingCards.createCardsForDeck).toHaveBeenCalledTimes(1);
        });

        it("should remove the starting cards of a class the character no longer has", async () => {
            const warrior = {name: "Warrior", system: {isOriginalClass: true, levels: 2}};
            game.user.character = {id: "user1", name: "CharacterName"};
            vi.spyOn(Constants, "actorFQClasses").mockReturnValue([warrior]);

            const mageBasic = {name: "MageBasic", system: {fq: {level: 1}}};
            game.packs.get = vi.fn(() => ({
                getDocuments: vi.fn().mockResolvedValue([
                    {name: "Warrior Base", system: {someBase: true}, cards: []},
                    {name: "Mage Base", system: {someBase: true}, cards: [mageBasic]}
                ])
            }));

            const deckCard = {id: "card1", name: "MageBasic"};
            const existingSpellbook = {id: "existingSpellbook", system: {fq: {classLevels: {Warrior: 2, Mage: 1}}}};
            const existingDeck = {id: "existingDeck", cards: [deckCard]};
            TradingCards.getFirstDeck.mockImplementation((userId, typeFq) => {
                if (typeFq === "SPELLBOOK") return existingSpellbook;
                if (typeFq === "DECK") return existingDeck;
                return {id: "other"};
            });

            await TradingCards.updateDeckForActor("user1");

            expect(TradingCards.deleteCardsForDeck).toHaveBeenCalledWith(existingDeck, [deckCard]);
        });
    });
});
