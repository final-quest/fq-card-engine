import {beforeEach, describe, expect, it, vi} from "vitest";
import DraftDeck from "../../src/domain/trading/draft-deck.js";
import SpellbookView from "../../src/domain/interface/window/spellbook-view.js";

/**
 * Brouillon de deck (`src/domain/trading/draft-deck.js`), celui que compose
 * l'étape « Cartes » de la montée de niveau.
 *
 * Ce que ces tests verrouillent : les gestes du grimoire composent le brouillon
 * sans toucher au deck réel ; le plancher du deck réel vaut aussi pour le
 * brouillon ; appliqué, le brouillon ajoute et retire exactement ce qu'il a
 * changé, sans toucher à ce que le deck a gagné d'ailleurs entre-temps.
 */

/** Une carte de grimoire ou de deck patron. */
function card(name, maxSameCard = 2) {
    return {id: `src-${name}`, name, system: {fq: {maxSameCard}}};
}

/**
 * Un deck réel factice, dont la création et la suppression de cartes intégrées
 * mutent réellement les cartes, comme Foundry.
 */
function realDeck(cards = [], minSize = 0) {
    let next = 0;
    const deck = {
        cards: [...cards],
        system: {fq: {type: "DECK", minSize}},
        createEmbeddedDocuments: vi.fn(async (_type, data) => {
            const created = data.map(source => ({id: `real-${next++}`, name: source.name}));
            deck.cards.push(...created);
            return created;
        }),
        deleteEmbeddedDocuments: vi.fn(async (_type, ids) => {
            deck.cards = deck.cards.filter(entry => !ids.includes(entry.id));
            return ids;
        })
    };
    return deck;
}

/** L'élément de carte d'une vue du grimoire, pour ses gestes. */
function cardElement() {
    const element = document.createElement("div");
    element.appendChild(Object.assign(document.createElement("div"), {className: "fq-card-inner"}));
    return element;
}

beforeEach(() => {
    game.combat = null;
});

describe("DraftDeck", () => {
    it("part du deck réel : mêmes exemplaires, même plancher", () => {
        const deck = realDeck([{id: "c1", name: "Coup"}, {id: "c2", name: "Coup"}], 2);

        const draft = new DraftDeck(deck);

        expect(draft.cards.map(entry => [entry.id, entry.name])).toEqual([["c1", "Coup"], ["c2", "Coup"]]);
        expect(draft.documents()).toEqual(deck.cards);
        expect(draft.system.fq.minSize).toBe(2);
        expect(draft.changes()).toEqual({added: [], removed: []});
    });

    it("se compose avec les gestes du grimoire, sans toucher au deck réel", async () => {
        const fireball = card("Boule de feu", 2);
        const deck = realDeck([{id: "c1", name: "Coup"}]);
        const draft = new DraftDeck(deck);

        await SpellbookView.addCopies(cardElement(), fireball, draft);
        await SpellbookView.addCopies(cardElement(), fireball, draft);

        expect(draft.cards.filter(entry => entry.name === "Boule de feu")).toHaveLength(2);
        expect(draft.documents().filter(source => source === fireball)).toHaveLength(2);
        expect(deck.createEmbeddedDocuments).not.toHaveBeenCalled();
        expect(deck.cards).toHaveLength(1);
    });

    it("garde le plancher du deck réel : rien n'en sort, ni un exemplaire ni le lot", async () => {
        const strike = card("Coup", 2);
        const deck = realDeck([{id: "c1", name: "Coup"}, {id: "c2", name: "Coup"}], 2);
        const draft = new DraftDeck(deck);

        await SpellbookView.removeCopies(cardElement(), strike, draft);
        await SpellbookView.removeCopies(cardElement(), strike, draft, undefined, true);

        expect(draft.cards).toHaveLength(2);
        expect(ui.notifications.warn).toHaveBeenCalledWith(expect.stringContaining("FQCARDENGINE.WarningDeckMinSize"));
    });

    it("dit ce qu'il change : les ajouts par carte d'origine, les retraits par identifiant réel", async () => {
        const fireball = card("Boule de feu");
        const draft = new DraftDeck(realDeck([{id: "c1", name: "Coup"}, {id: "c2", name: "Parade"}]));

        await draft.createEmbeddedDocuments("Card", [fireball]);
        await draft.deleteEmbeddedDocuments("Card", ["c2"]);

        expect(draft.changes()).toEqual({added: [fireball], removed: ["c2"]});
    });

    it("un ajout retiré avant validation ne change rien", async () => {
        const draft = new DraftDeck(realDeck([{id: "c1", name: "Coup"}]));

        const [added] = await draft.createEmbeddedDocuments("Card", [card("Boule de feu")]);
        await draft.deleteEmbeddedDocuments("Card", [added.id]);

        expect(draft.changes()).toEqual({added: [], removed: []});
    });

    it("s'applique au deck réel : ajoute, retire, et laisse ce qui a été ajouté d'ailleurs", async () => {
        const fireball = card("Boule de feu");
        const deck = realDeck([{id: "c1", name: "Coup"}, {id: "c2", name: "Parade"}]);
        const draft = new DraftDeck(deck);
        await draft.createEmbeddedDocuments("Card", [fireball]);
        await draft.deleteEmbeddedDocuments("Card", ["c2"]);
        deck.cards.push({id: "elsewhere", name: "Esquive"});

        expect(await draft.applyTo(deck)).toBe(true);

        expect(deck.createEmbeddedDocuments).toHaveBeenCalledWith("Card", [fireball], {keepId: false});
        expect(deck.deleteEmbeddedDocuments).toHaveBeenCalledWith("Card", ["c2"], {fqAllowBelowMin: true});
        expect(deck.cards.map(entry => entry.name)).toEqual(["Coup", "Esquive", "Boule de feu"]);
    });

    it("ne touche pas au deck réel quand rien n'a changé, ni pour une carte déjà partie", async () => {
        const deck = realDeck([{id: "c1", name: "Coup"}, {id: "c2", name: "Parade"}]);
        const draft = new DraftDeck(deck);
        await draft.deleteEmbeddedDocuments("Card", ["c2"]);
        deck.cards = deck.cards.filter(entry => entry.id !== "c2");

        expect(await draft.applyTo(deck)).toBe(false);
        expect(await new DraftDeck(deck).applyTo(deck)).toBe(false);

        expect(deck.createEmbeddedDocuments).not.toHaveBeenCalled();
        expect(deck.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    });
});
