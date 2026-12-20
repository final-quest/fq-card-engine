import TradingCards from "./trading-cards.js";

/**
 * Brouillon d'un deck de combat : une copie de travail que l'on compose sans
 * toucher au deck réel, puis que l'on applique d'un coup — ou que l'on oublie.
 *
 * Il se présente comme un deck Foundry là où le grimoire en lit un : ses cartes
 * se filtrent et se comptent (`cards`), son plancher se lit au même endroit
 * (`system.fq.minSize`), et il répond à `createEmbeddedDocuments` et
 * `deleteEmbeddedDocuments`. Les gestes du grimoire (`SpellbookView`), qui
 * passent par `TradingCards.createCardsForDeck` et `deleteCardsForDeck`, le
 * composent donc sans savoir que ce n'est pas le vrai.
 *
 * Chaque entrée garde la carte dont elle vient (`source`) : une carte du deck
 * réel pour ce qu'il portait déjà, une carte du grimoire ou d'un deck patron
 * pour un ajout. C'est ce qui permet d'en lire les faits (`documents`) et de
 * recréer les ajouts dans le deck réel (`applyTo`).
 */
export default class DraftDeck {

    /** Compteur des identifiants donnés aux exemplaires ajoutés au brouillon. */
    static #nextId = 0;

    /** @type {Set<string>} Les identifiants des cartes du deck réel au départ. */
    #initialIds;

    /**
     * @param {Cards} deck - Le deck réel, recopié tel qu'il est.
     */
    constructor(deck) {
        /** @type {{id: string, name: string, source: object}[]} Un élément par exemplaire. */
        this.cards = Array.from(deck?.cards ?? [], card => ({id: card.id, name: card.name, source: card}));
        this.system = {fq: {minSize: TradingCards.deckMinSize(deck)}};
        this.#initialIds = new Set(this.cards.map(card => card.id));
    }

    /**
     * Ajoute des exemplaires au brouillon, un par carte reçue.
     *
     * @param {string}   _type   - Le type de document (`"Card"`), comme Foundry.
     * @param {object[]} sources - Les cartes dont ajouter un exemplaire chacune.
     *
     * @returns {Promise<object[]>} Les exemplaires ajoutés.
     */
    async createEmbeddedDocuments(_type, sources) {
        const created = Array.from(sources, source => ({id: `draft-${DraftDeck.#nextId++}`, name: source.name, source}));
        this.cards.push(...created);
        return created;
    }

    /**
     * Retire des exemplaires du brouillon.
     *
     * @param {string}   _type - Le type de document (`"Card"`), comme Foundry.
     * @param {string[]} ids   - Les identifiants des exemplaires à retirer.
     *
     * @returns {Promise<string[]>} Les identifiants reçus.
     */
    async deleteEmbeddedDocuments(_type, ids) {
        const removed = new Set(ids);
        this.cards = this.cards.filter(card => !removed.has(card.id));
        return ids;
    }

    /**
     * Les cartes du brouillon, une par exemplaire, telles que les lit le reste du
     * moteur (nom, `system.fq`…).
     *
     * @returns {object[]} Les cartes d'origine de chaque exemplaire.
     */
    documents() {
        return this.cards.map(card => card.source);
    }

    /**
     * Ce que le brouillon change au deck réel tel qu'il était au départ.
     *
     * @returns {{added: object[], removed: string[]}} Les cartes dont ajouter un
     * exemplaire, et les identifiants des cartes réelles à retirer.
     */
    changes() {
        const kept = new Set(this.cards.map(card => card.id));
        return {
            added: this.cards.filter(card => !this.#initialIds.has(card.id)).map(card => card.source),
            removed: [...this.#initialIds].filter(id => !kept.has(id))
        };
    }

    /**
     * Applique le brouillon au deck réel : crée les ajouts, puis retire les
     * cartes écartées.
     *
     * Le retrait se fait par identifiant et seulement sur les cartes encore là :
     * une carte retirée entre-temps d'une autre façon n'est pas une erreur, et une
     * carte ajoutée entre-temps n'est pas touchée. Les ajouts passent en premier
     * pour que le deck ne descende jamais sous son plancher en cours de route.
     *
     * @param {Cards} deck - Le deck réel.
     *
     * @returns {Promise<boolean>} True si le deck a changé.
     */
    async applyTo(deck) {
        const {added, removed} = this.changes();
        const removedIds = new Set(removed);
        const toRemove = Array.from(deck.cards).filter(card => removedIds.has(card.id));
        if (added.length) {
            await TradingCards.createCardsForDeck(deck, added);
        }
        if (toRemove.length) {
            await TradingCards.deleteCardsForDeck(deck, toRemove);
        }
        return added.length > 0 || toRemove.length > 0;
    }
}
