import SpellbookView from "./spellbook-view.js";
import {stackActor} from "../../trading/card-stacks.js";
import TradingCards, {DECK_TYPE, SPELLBOOK_TYPE} from "../../trading/trading-cards.js";

const {ApplicationV2, HandlebarsApplicationMixin} = foundry.applications.api;

/**
 * Fenêtre `ApplicationV2` du grimoire : la vue du grimoire (`SpellbookView`)
 * sur les cartes débloquées du joueur et son deck réel. Une
 * instance par grimoire (`#instances`, keyée par `spellBook.id`) — un
 * singleton scalaire empêcherait le MJ d'ouvrir simultanément les grimoires
 * de plusieurs joueurs. La fenêtre ne lit l'état qu'à l'ouverture : aucun
 * hook Foundry n'est écouté, elle ne se met plus à jour ensuite.
 */
export default class SpellbookWindow extends HandlebarsApplicationMixin(ApplicationV2) {

    /** @type {Map<string, SpellbookWindow>} Une instance par grimoire, keyée par `spellBook.id`. */
    static #instances = new Map();

    /** @override */
    static DEFAULT_OPTIONS = {
        classes: ["fq-spellbook-window"],
        window: {
            resizable: false,
            positioned: true,
            minimizable: true
        },
        actions: {
            fqAddCopy: SpellbookWindow.#onAddCopy,
            fqResetFilters: SpellbookWindow.#onResetFilters
        }
    };

    /** @override */
    static PARTS = {
        grid: {
            template: "modules/fq-card-engine/src/templates/spellbook/spellbook-view.hbs",
            scrollable: [".fq-spellbook-grid"]
        }
    };

    /**
     * @param {Cards}   spellBook - Le grimoire du joueur.
     * @param {Cards}   deck      - Le deck du joueur.
     * @param {object}  [options] - Options additionnelles transmises à `ApplicationV2`.
     */
    constructor(spellBook, deck, options = {}) {
        const width = Math.min(2400, Math.max(640, Math.round(window.innerWidth * 0.85)));
        const height = Math.min(900, Math.max(480, Math.round(window.innerHeight * 0.85)));
        super({...options, position: {width, height}, window: {title: spellBook.name}});
        this.spellBook = spellBook;
        this.deck = deck;
        // Le grimoire nomme son porteur : ses cartes se chiffrent pour lui,
        // quelle que soit la barre de main active de celui qui l'ouvre.
        this.view = new SpellbookView(spellBook, deck, {actor: stackActor(spellBook)});
    }

    /**
     * Ouvre la fenêtre du grimoire donné, ou la remet au premier plan si elle
     * est déjà ouverte (une instance par grimoire, D-04/D-09).
     *
     * @param {Cards} spellBook - Le grimoire à afficher.
     * @param {Cards} deck      - Le deck associé.
     *
     * @returns {SpellbookWindow} L'instance ouverte (existante ou nouvelle).
     */
    static open(spellBook, deck) {
        // L'instance de la Map fait foi, rendue ou non : `rendered` reste false
        // pendant tout le rendu asynchrone, s'y fier ouvrirait une seconde
        // fenêtre sur un double-clic rapide.
        const existing = SpellbookWindow.#instances.get(spellBook.id);
        if (existing) {
            if (existing.minimized) {
                existing.maximize();
            }
            existing.bringToFront();
            return existing;
        }
        const app = new SpellbookWindow(spellBook, deck);
        SpellbookWindow.#instances.set(spellBook.id, app);
        app.render(true);
        return app;
    }

    /**
     * Ouvre le grimoire d'un ACTEUR, résolu depuis ses jeux de cartes : le
     * grimoire ET le deck, car la fenêtre présente les exemplaires distribués
     * dans le deck. Si l'un des deux manque, rien ne s'ouvre —
     * `TradingCards.getFirstDeck` a déjà publié l'avertissement.
     *
     * Point d'entrée unique de l'ouverture « pour un personnage », partagé par le
     * bouton de la barre de main et par la macro : la résolution du couple
     * grimoire/deck ne se recopie pas d'un déclencheur à l'autre.
     *
     * @param {string} actorId - L'id Foundry de l'acteur dont ouvrir le grimoire.
     *
     * @returns {SpellbookWindow|undefined} L'instance ouverte, ou rien si le grimoire ou le deck manque.
     */
    static openForActor(actorId) {
        const deck = TradingCards.getFirstDeck(actorId, DECK_TYPE);
        const spellBook = TradingCards.getFirstDeck(actorId, SPELLBOOK_TYPE);
        if (!spellBook || !deck) {
            return undefined;
        }
        return SpellbookWindow.open(spellBook, deck);
    }

    /** @inheritDoc */
    async _prepareContext(_options) {
        return this.view.prepareContext();
    }

    /** @inheritDoc */
    async _onRender(_context, _options) {
        await this.view.mount(this.element);
    }

    /**
     * Action `fqAddCopy` : le clic sur une carte, relayé à la vue — Maj
     * enfoncée, il complète la carte jusqu'à son maximum.
     *
     * @this {SpellbookWindow}
     * @param {PointerEvent} event  - L'événement de clic déclencheur.
     * @param {HTMLElement}  target - L'élément portant `data-action="fqAddCopy"`.
     *
     * @returns {Promise<void>}
     */
    static async #onAddCopy(event, target) {
        await this.view.add(target, event?.shiftKey === true);
    }

    /**
     * Action `fqResetFilters` : la réinitialisation des filtres, relayée à la vue.
     *
     * @this {SpellbookWindow}
     *
     * @returns {void}
     */
    static #onResetFilters() {
        this.view.resetFilters();
    }

    /**
     * À la fermeture, arrête la vue (minuteur de survol) puis retire l'instance
     * de `#instances` si elle correspond bien à celle-ci (évite qu'une
     * réouverture concurrente écrase la Map).
     *
     * @inheritDoc
     */
    _onClose(options) {
        this.view.dispose();
        super._onClose(options);
        if (SpellbookWindow.#instances.get(this.spellBook.id) === this) {
            SpellbookWindow.#instances.delete(this.spellBook.id);
        }
    }
}
