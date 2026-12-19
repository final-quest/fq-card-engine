import {beforeEach, describe, expect, it, vi} from "vitest";
import CombatTurn from "../../src/domain/engine/combat-turn.js";
import TradingCards from "../../src/domain/trading/trading-cards.js";

// combat-turn.js importe `{socket}` depuis socketlib.hook.js (qui enregistre un
// hook et tire une chaîne d'imports au chargement) : on le neutralise, en gardant
// les entrées assertables du routage de pioche et de l'alerte de remélange.
vi.mock("../../src/hook/integration/socketlib.hook.js", () => ({
    default: {},
    socket: {executeAsGM: vi.fn(), executeAsUser: vi.fn(), executeForEveryone: vi.fn()}
}));

const {socket} = await import("../../src/hook/integration/socketlib.hook.js");

/**
 * `CombatTurn.drawWithRecall` : source UNIQUE de la pioche, partagée par le début
 * de tour (`combatTurnChange`) et par les cartes qui font piocher
 * (`CardEffect.applyCardEffect`). Tant que le deck suffit, c'est une pioche
 * normale ; sinon la défausse est ramenée dans le deck (alerte de remélange à
 * tous les clients) et le tirage se complète avec les cartes recyclées.
 */
const makeUser = (active = true) => ({id: "user-1", active});
const makeActor = () => ({
    name: "Perso",
    system: {attributes: {exhaustion: 0, hp: {value: 30, max: 30}}, details: {level: 3}},
    update: vi.fn()
});

describe("CombatTurn.drawWithRecall — remélange de la défausse quand le deck est à sec", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        vi.clearAllMocks();
        globalThis.game = {i18n: {localize: vi.fn(key => key), format: vi.fn(key => key)}};
        globalThis.ChatMessage = {create: vi.fn(), getSpeaker: vi.fn(() => ({}))};
        globalThis.ui = {notifications: {warn: vi.fn(), error: vi.fn()}};
    });

    it("deck suffisant : pioche directe du nombre demandé, aucun remélange", async () => {
        const recall = vi.spyOn(TradingCards, "recallCardsFromPiles").mockResolvedValue(0);
        const deck = {id: "deck-1", availableCards: [{id: "a"}, {id: "b"}, {id: "c"}, {id: "d"}]};

        const drawn = await CombatTurn.drawWithRecall(makeUser(), makeActor(), {id: "hand-1"}, deck, 3);

        expect(recall).not.toHaveBeenCalled();
        expect(socket.executeAsUser).toHaveBeenCalledWith("drawCard", "user-1", "hand-1", "deck-1", 3);
        expect(drawn).toBe(3);
    });

    it("deck à sec : la défausse est ramenée AVANT le tirage, et tout le monde est alerté", async () => {
        const order = [];
        const deck = {id: "deck-1", availableCards: [{id: "reste"}]};
        vi.spyOn(TradingCards, "recallCardsFromPiles").mockImplementation(async () => {
            order.push("recall");
            deck.availableCards = [{id: "reste"}, {id: "p1"}, {id: "p2"}];
            return 2;
        });
        vi.spyOn(TradingCards, "sampleCardIds").mockReturnValue(["p2"]);
        socket.executeAsUser.mockImplementation(() => order.push("draw"));

        const drawn = await CombatTurn.drawWithRecall(makeUser(), makeActor(), {id: "hand-1"}, deck, 2);

        expect(order).toEqual(["recall", "draw"]);
        expect(socket.executeForEveryone).toHaveBeenCalledWith("deckShuffledAlert", "user-1", "Perso",
            {level: 1, damage: 4});
        // Une seule pioche groupée : la carte restante puis les recyclées tirées au hasard.
        expect(socket.executeAsUser).toHaveBeenCalledWith("passCards", "user-1", "hand-1", "deck-1", ["reste", "p2"]);
        expect(drawn).toBe(2);
    });

    it("rien à recycler : aucune alerte, et la pioche se limite à ce qui reste", async () => {
        vi.spyOn(TradingCards, "recallCardsFromPiles").mockResolvedValue(0);
        vi.spyOn(TradingCards, "sampleCardIds").mockReturnValue([]);
        const deck = {id: "deck-1", availableCards: [{id: "reste"}]};

        const drawn = await CombatTurn.drawWithRecall(makeUser(), makeActor(), {id: "hand-1"}, deck, 3);

        expect(socket.executeForEveryone).not.toHaveBeenCalled();
        expect(socket.executeAsUser).toHaveBeenCalledWith("passCards", "user-1", "hand-1", "deck-1", ["reste"]);
        expect(drawn).toBe(1);
    });

    it("remélange : un rang d'épuisement de plus, et des dégâts au carré de ce rang", async () => {
        vi.spyOn(TradingCards, "recallCardsFromPiles").mockResolvedValue(3);
        vi.spyOn(TradingCards, "sampleCardIds").mockReturnValue(["p1"]);
        const actor = makeActor();

        await CombatTurn.drawWithRecall(makeUser(), actor, {id: "hand-1"}, {id: "deck-1", availableCards: []}, 2);

        expect(actor.update).toHaveBeenCalledWith({
            "system.attributes.exhaustion": 1,
            "system.attributes.hp.value": 26
        });
    });

    it("le coût enfle au carré : au niveau 3, un troisième remélange coûte 12 PV, pas 4", async () => {
        vi.spyOn(TradingCards, "recallCardsFromPiles").mockResolvedValue(3);
        vi.spyOn(TradingCards, "sampleCardIds").mockReturnValue(["p1"]);
        const actor = makeActor();
        actor.system.attributes.exhaustion = 2;

        await CombatTurn.drawWithRecall(makeUser(), actor, {id: "hand-1"}, {id: "deck-1", availableCards: []}, 2);

        expect(actor.update).toHaveBeenCalledWith({
            "system.attributes.exhaustion": 3,
            "system.attributes.hp.value": 18
        });
    });

    it("rien à recycler : aucune fatigue, le deck s'épuise sans être remélangé", async () => {
        vi.spyOn(TradingCards, "recallCardsFromPiles").mockResolvedValue(0);
        vi.spyOn(TradingCards, "sampleCardIds").mockReturnValue([]);
        const actor = makeActor();

        await CombatTurn.drawWithRecall(makeUser(), actor, {id: "hand-1"}, {id: "deck-1", availableCards: []}, 2);

        expect(actor.update).not.toHaveBeenCalled();
    });

    // Ce que les tests suivants verrouillent : le score arrive d'un champ de carte,
    // donc en chaîne. Un score illisible ne vaut pas zéro — toute comparaison avec
    // `NaN` étant fausse, le test de deck suffisant échouait, la pioche normale
    // était sautée, et le deck partait au remélange pour verser en main toutes ses
    // cartes restantes, fatigue comprise.

    it("score illisible : rien n'est pioché, rien n'est remélangé, le joueur est averti", async () => {
        const recall = vi.spyOn(TradingCards, "recallCardsFromPiles").mockResolvedValue(0);
        const deck = {id: "deck-1", availableCards: [{id: "a"}, {id: "b"}, {id: "c"}]};
        const actor = makeActor();

        const drawn = await CombatTurn.drawWithRecall(makeUser(), actor, {id: "hand-1"}, deck, "XXX");

        expect(drawn).toBe(0);
        expect(recall).not.toHaveBeenCalled();
        expect(socket.executeAsUser).not.toHaveBeenCalled();
        expect(socket.executeAsGM).not.toHaveBeenCalled();
        // Ni fatigue ni dégâts : le deck n'a pas été remélangé.
        expect(actor.update).not.toHaveBeenCalled();
        expect(game.i18n.format).toHaveBeenCalledWith("FQCARDENGINE.WarningMsgUnreadableDrawScore",
            {score: "XXX"});
    });

    it("score absent : refusé comme un score illisible", async () => {
        const deck = {id: "deck-1", availableCards: [{id: "a"}, {id: "b"}]};

        expect(await CombatTurn.drawWithRecall(makeUser(), makeActor(), {id: "hand-1"}, deck, undefined)).toBe(0);
        expect(socket.executeAsUser).not.toHaveBeenCalled();
    });

    it("score en chaîne numérique : pioché normalement, comme un nombre", async () => {
        const deck = {id: "deck-1", availableCards: [{id: "a"}, {id: "b"}, {id: "c"}, {id: "d"}]};

        const drawn = await CombatTurn.drawWithRecall(makeUser(), makeActor(), {id: "hand-1"}, deck, "3");

        expect(socket.executeAsUser).toHaveBeenCalledWith("drawCard", "user-1", "hand-1", "deck-1", 3);
        expect(drawn).toBe(3);
    });

    it("joueur déconnecté : la pioche est déléguée au MJ", async () => {
        vi.spyOn(TradingCards, "recallCardsFromPiles").mockResolvedValue(0);
        const deck = {id: "deck-1", availableCards: [{id: "a"}, {id: "b"}]};

        await CombatTurn.drawWithRecall(makeUser(false), makeActor(), {id: "hand-1"}, deck, 1);

        expect(socket.executeAsGM).toHaveBeenCalledWith("drawCard", "hand-1", "deck-1", 1);
        expect(socket.executeAsUser).not.toHaveBeenCalled();
    });
});

/**
 * `TradingCards.drawCard` : passage obligé de toute pioche aléatoire (appel direct
 * ou via socket). Le garde du score nul y est vital — `Cards#draw` de Foundry
 * découpe le vivier mélangé avec `slice(-number)`, et `slice(-0)` rend le tableau
 * ENTIER : une main de départ ou un score de pioche à 0 vidait le deck dans la main.
 */
describe("TradingCards.drawCard — garde du score de pioche", () => {
    const makeStacks = () => {
        const hand = {id: "hand-1", draw: vi.fn()};
        const deck = {id: "deck-1"};
        globalThis.game = {cards: {get: id => (id === "hand-1" ? hand : deck)}};
        return {hand, deck};
    };

    beforeEach(() => {
        vi.restoreAllMocks();
        vi.clearAllMocks();
    });

    it("score à 0 : aucune pioche, le deck reste intact", async () => {
        const {hand} = makeStacks();

        await TradingCards.drawCard("hand-1", "deck-1", 0);

        expect(hand.draw).not.toHaveBeenCalled();
    });

    it("score négatif ou illisible : aucune pioche", async () => {
        const {hand} = makeStacks();

        await TradingCards.drawCard("hand-1", "deck-1", -2);
        await TradingCards.drawCard("hand-1", "deck-1", "XXX");
        await TradingCards.drawCard("hand-1", "deck-1", undefined);

        expect(hand.draw).not.toHaveBeenCalled();
    });

    it("score positif : pioche du nombre demandé, en tirage aléatoire", async () => {
        const {hand, deck} = makeStacks();

        await TradingCards.drawCard("hand-1", "deck-1", "3");

        expect(hand.draw).toHaveBeenCalledWith(deck, 3, {chatNotification: false, how: 2});
    });
});
