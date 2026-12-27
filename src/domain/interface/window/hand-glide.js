import {prefersReducedMotion} from "../../../core/utils/motion.utils.js";

/**
 * Le resserrement de la main : quand une carte la quitte — jouée, sacrifiée,
 * défaussée — ou y arrive, les cartes qui restent GLISSENT de leur ancienne
 * place à la nouvelle, et leur inclinaison suit, au lieu d'y sauter.
 *
 * La main est redessinée de zéro à chaque changement : ses cartes sont des
 * éléments neufs, posés d'emblée à leur nouvelle place, qu'aucune transition
 * CSS ne peut suivre. Le module procède donc en trois temps autour du
 * redessin :
 *
 *   1. `snapshot` relève la pose de chaque carte AVANT que la main soit vidée —
 *      sa place dans la main et sa transformation à cet instant, glissement en
 *      cours compris ;
 *   2. `hold` retient chaque carte redessinée qui était déjà là : elle ne
 *      rejoue pas le déploiement de l'éventail (cf. `card.css`), réservé aux
 *      cartes qui arrivent ;
 *   3. `play`, une fois l'éventail posé, fait repartir chacune de la pose
 *      qu'elle avait et la mène à la nouvelle.
 *
 * Une carte qui n'a ni bougé ni changé d'inclinaison ne joue rien : une main
 * redessinée sans changement — réserves, états — reste immobile.
 *
 * Les places sont celles de la carte DANS sa main : une barre qui change de
 * place à l'écran n'emmène pas ses cartes en glissade. Avec les animations
 * réduites, le module ne fait rien : les cartes prennent leur place d'un coup.
 *
 * Purement cosmétique. Toutes les méthodes sont statiques : la classe sert de
 * namespace.
 */
export default class HandGlide {
    /** Durée du glissement, en millisecondes. */
    static DURATION_MS = 240;

    /** Allure du glissement : la carte part vite et se pose en douceur. */
    static EASING = "cubic-bezier(0.2, 0.8, 0.2, 1)";

    /** Déplacement en deçà duquel une carte est tenue pour immobile, en pixels. */
    static MIN_SHIFT_PX = 0.5;

    /** Les cartes d'une main qui portent un identifiant. */
    static CARD_SELECTOR = ".fq-card[data-card-id]";

    /**
     * La transformation d'une carte à cet instant, telle que le navigateur la
     * calcule — animation en cours comprise.
     *
     * @param {HTMLElement} element - L'élément de la carte.
     *
     * @returns {string} Sa transformation, ou une chaîne vide si elle n'en a pas.
     */
    static #poseOf(element) {
        const transform = window.getComputedStyle(element).transform;
        return transform && transform !== "none" ? transform : "";
    }

    /**
     * Relève la pose des cartes d'une main qui va être redessinée. Une main
     * qui n'est pas affichée — barre masquée, repliée — n'a rien à relever.
     *
     * @param {?HTMLElement} container - Le conteneur des cartes de la main.
     *
     * @returns {Map<string, {left: number, top: number, width: number, height: number, pose: string}>}
     *          La pose de chaque carte, par identifiant.
     */
    static snapshot(container) {
        const poses = new Map();
        if (!container || prefersReducedMotion()) {
            return poses;
        }
        for (const element of container.querySelectorAll(HandGlide.CARD_SELECTOR)) {
            if (!element.offsetParent) {
                continue;
            }
            poses.set(element.dataset.cardId, {
                left: element.offsetLeft,
                top: element.offsetTop,
                width: element.offsetWidth,
                height: element.offsetHeight,
                pose: HandGlide.#poseOf(element)
            });
        }
        return poses;
    }

    /**
     * Retient une carte fraîchement dessinée qui était déjà dans la main : sa
     * transition de transformation est coupée tant que l'éventail n'est pas
     * posé, pour qu'elle ne se redéploie pas depuis une pose à plat. À appeler
     * AVANT d'insérer la carte dans la page ; `play` la relâche.
     *
     * @param {?HTMLElement} element - L'élément de la carte.
     * @param {Map}          poses   - Les poses relevées par `snapshot`.
     *
     * @returns {boolean} Vrai si la carte est retenue.
     */
    static hold(element, poses) {
        if (!element || !poses?.has(element.dataset?.cardId)) {
            return false;
        }
        element.style.transition = "none";
        return true;
    }

    /**
     * Fait glisser les cartes d'une main redessinée de la pose qu'elles
     * avaient à leur nouvelle place. À appeler une fois l'éventail posé
     * (`applyFan`). Les cartes retenues par `hold` sont relâchées.
     *
     * Ne glisse pas une carte qui a changé de taille — sa main vient de
     * changer de rôle — ni une carte qui n'est pas affichée.
     *
     * @param {?HTMLElement} container - Le conteneur des cartes de la main.
     * @param {Map}          poses     - Les poses relevées par `snapshot`.
     *
     * @returns {number} Le nombre de cartes mises en mouvement.
     */
    static play(container, poses) {
        if (!container || !poses?.size) {
            return 0;
        }
        // Tout est mesuré d'abord, d'une traite : la mise en page n'est
        // calculée qu'une fois, l'éventail posé et les transitions coupées.
        const moves = [];
        const held = [];
        for (const element of container.querySelectorAll(HandGlide.CARD_SELECTOR)) {
            const before = poses.get(element.dataset.cardId);
            if (!before) {
                continue;
            }
            held.push(element);
            const move = HandGlide.#moveOf(element, before);
            if (move) {
                moves.push(move);
            }
        }
        // La pose finale est calculée : rendre sa transition à la carte ne
        // rejoue plus rien.
        for (const element of held) {
            element.style.removeProperty("transition");
        }
        for (const {element, from, to} of moves) {
            element.animate([{transform: from}, {transform: to}], {
                duration: HandGlide.DURATION_MS,
                easing: HandGlide.EASING
            });
        }
        return moves.length;
    }

    /**
     * Le trajet d'une carte redessinée, de la pose relevée à sa pose
     * d'éventail — ou null si elle n'a pas à glisser.
     *
     * @param {HTMLElement} element - L'élément de la carte, éventail posé.
     * @param {object}      before  - Sa pose relevée avant le redessin.
     *
     * @returns {?{element: HTMLElement, from: string, to: string}} Le trajet, ou null.
     */
    static #moveOf(element, before) {
        if (!element.offsetParent || typeof element.animate !== "function") {
            return null;
        }
        const sameSize = Math.abs(element.offsetWidth - before.width) < HandGlide.MIN_SHIFT_PX
            && Math.abs(element.offsetHeight - before.height) < HandGlide.MIN_SHIFT_PX;
        if (!sameSize) {
            return null;
        }
        const dx = before.left - element.offsetLeft;
        const dy = before.top - element.offsetTop;
        const moved = Math.abs(dx) >= HandGlide.MIN_SHIFT_PX || Math.abs(dy) >= HandGlide.MIN_SHIFT_PX;
        if (!moved && before.pose === HandGlide.#poseOf(element)) {
            return null;
        }
        // L'ancienne pose, vue de la nouvelle place : le décalage entre les
        // deux places, puis la transformation que la carte avait.
        const from = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) ${before.pose}`.trim();
        const to = `translate(0px, 0px) ${element.style.transform}`.trim();
        return {element, from, to};
    }
}
