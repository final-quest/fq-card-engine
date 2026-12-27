import {prefersReducedMotion} from "../../../core/utils/motion.utils.js";

/** Le registre des arrivées de chaque barre : il part avec elle. */
const LEDGERS = new WeakMap();

/**
 * L'arrivée des cartes : une carte qui entre dans une main sans révélation de
 * pioche — la main d'un autre personnage qui se garnit au début du combat, une
 * pioche menée par un autre joueur, une carte innée distribuée — y TOMBE à sa
 * place en se dévoilant, et plusieurs cartes se suivent en cascade, de gauche à
 * droite, au lieu d'apparaître toutes ensemble.
 *
 * Une carte piochée par celui qui regarde a sa révélation (`DrawReveal`) : elle
 * garde sa place, cachée, et ne joue rien ici.
 *
 * La main est redessinée de zéro à chaque changement, et les cartes d'une même
 * pioche arrivent souvent en deux redessins rapprochés. Le module retient donc,
 * par barre, les cartes déjà vues et L'INSTANT où chacune commence son arrivée :
 * une carte redessinée en cours de route reprend la sienne là où elle en était,
 * et les cartes du redessin suivant prennent la suite de la cascade.
 *
 * L'arrivée joue sur l'opacité et sur le décalage propre de la carte
 * (`translate`), jamais sur sa transformation : le resserrement de la main
 * (`HandGlide`) peut déplacer la même carte au même moment sans que l'un
 * efface l'autre.
 *
 * Une main vue pour la première fois — page qui charge, barre qui change de
 * personnage — ne joue rien : ses cartes étaient déjà là. Avec les animations
 * réduites non plus : les cartes apparaissent d'un coup.
 *
 * Purement cosmétique. Toutes les méthodes sont statiques : la classe sert de
 * namespace.
 */
export default class HandArrival {
    /** Durée de l'arrivée d'une carte, en millisecondes. */
    static DURATION_MS = 280;

    /** Écart entre deux cartes voisines dans la cascade, en millisecondes. */
    static STEP_MS = 55;

    /** Allure de l'arrivée : la carte tombe vite et se pose en douceur. */
    static EASING = "cubic-bezier(0.2, 0.8, 0.2, 1)";

    /** Hauteur d'où tombe la carte : une part de la sienne, plus un socle en pixels. */
    static RISE = Object.freeze({part: 0.17, base: 6});

    /** Les cartes d'une main qui portent un identifiant. */
    static CARD_SELECTOR = ".fq-card[data-card-id]";

    /**
     * Le registre d'une barre, créé à la première demande.
     *
     * @param {object} bar - La barre.
     *
     * @returns {{stackId: ?string, starts: Map<string, ?number>, tail: number}} Son registre : la main
     *          qu'elle montrait, l'instant d'arrivée de chaque carte (null si elle était déjà là) et
     *          celui de la dernière carte de la cascade.
     */
    static #ledger(bar) {
        if (!LEDGERS.has(bar)) {
            LEDGERS.set(bar, {stackId: null, starts: new Map(), tail: -Infinity});
        }
        return LEDGERS.get(bar);
    }

    /**
     * Relève les cartes d'une main qui va être redessinée, et donne à chacune
     * de celles qui ARRIVENT l'instant où elle tombera : à la suite de la
     * cascade en cours, ou tout de suite. Une carte retenue pour sa révélation
     * (`held`) est relevée sans rien jouer.
     *
     * @param {object}                             bar     - La barre.
     * @param {string}                             stackId - L'identifiant de la main dessinée.
     * @param {Array<{id: string, held: boolean}>} cards   - Les cartes, dans l'ordre de la main.
     * @param {number}                             [now]   - L'instant du relevé.
     *
     * @returns {number} Le nombre de cartes qui arrivent.
     */
    static track(bar, stackId, cards, now = Date.now()) {
        const ledger = HandArrival.#ledger(bar);
        // Une autre main, ou la première : ses cartes étaient déjà là.
        const known = ledger.stackId === stackId ? ledger.starts : null;
        const moving = known !== null && !prefersReducedMotion();
        const next = new Map();
        let arriving = 0;
        for (const {id, held} of cards) {
            if (known?.has(id)) {
                next.set(id, known.get(id));
            } else if (!moving || held) {
                next.set(id, null);
            } else {
                ledger.tail = Math.max(now, ledger.tail + HandArrival.STEP_MS);
                next.set(id, ledger.tail);
                arriving++;
            }
        }
        ledger.stackId = stackId;
        ledger.starts = next;
        return arriving;
    }

    /**
     * Dit si l'arrivée d'une carte est en cours — ou attend son rang — à cet instant.
     *
     * @param {object} bar - La barre de la carte.
     * @param {string} id  - L'identifiant de la carte.
     * @param {number} now - L'instant considéré.
     *
     * @returns {?number} L'instant où son arrivée commence, ou null si elle ne joue rien.
     */
    static #startOf(bar, id, now) {
        const start = HandArrival.#ledger(bar).starts.get(id);
        return start != null && now - start < HandArrival.DURATION_MS ? start : null;
    }

    /**
     * Retient une carte fraîchement dessinée qui arrive : sa transition de
     * transformation est coupée tant que l'éventail n'est pas posé, pour
     * qu'elle ne se déploie pas depuis une pose à plat pendant qu'elle tombe.
     * À appeler AVANT d'insérer la carte dans la page ; `play` la relâche.
     *
     * @param {object}       bar     - La barre de la carte.
     * @param {?HTMLElement} element - L'élément de la carte.
     * @param {string}       id      - L'identifiant de la carte.
     * @param {number}       [now]   - L'instant du dessin.
     *
     * @returns {boolean} Vrai si la carte est retenue.
     */
    static hold(bar, element, id, now = Date.now()) {
        if (!element || HandArrival.#startOf(bar, id, now) === null) {
            return false;
        }
        element.style.transition = "none";
        return true;
    }

    /**
     * Fait tomber à leur place les cartes d'une main redessinée qui arrivent,
     * chacune à son rang dans la cascade — ou là où son arrivée en était. À
     * appeler une fois l'éventail posé (`applyFan`). Les cartes retenues par
     * `hold` sont relâchées.
     *
     * @param {object}       bar       - La barre.
     * @param {?HTMLElement} container - Le conteneur des cartes de la main.
     * @param {number}       [now]     - L'instant du dessin.
     *
     * @returns {number} Le nombre de cartes mises en mouvement.
     */
    static play(bar, container, now = Date.now()) {
        if (!container) {
            return 0;
        }
        // Tout est mesuré d'abord, d'une traite : la mise en page n'est
        // calculée qu'une fois, l'éventail posé et les transitions coupées.
        const arrivals = [];
        for (const element of container.querySelectorAll(HandArrival.CARD_SELECTOR)) {
            const start = HandArrival.#startOf(bar, element.dataset.cardId, now);
            if (start !== null) {
                arrivals.push({element, start, rise: element.offsetHeight * HandArrival.RISE.part + HandArrival.RISE.base});
            }
        }
        let played = 0;
        for (const {element, start, rise} of arrivals) {
            // La pose finale est calculée : rendre sa transition à la carte ne
            // rejoue plus rien.
            element.style.removeProperty("transition");
            if (typeof element.animate !== "function") {
                continue;
            }
            // Un retard négatif reprend l'arrivée là où elle en était ; positif,
            // il fait attendre à la carte son rang, cachée (`backwards`).
            element.animate([
                {opacity: 0, translate: `0 ${(-rise).toFixed(1)}px`},
                {opacity: 1, translate: "0 0"}
            ], {duration: HandArrival.DURATION_MS, delay: start - now, easing: HandArrival.EASING, fill: "backwards"});
            played++;
        }
        return played;
    }
}
