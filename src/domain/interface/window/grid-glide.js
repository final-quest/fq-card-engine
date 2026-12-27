import {prefersReducedMotion} from "../../../core/utils/motion.utils.js";

/** Le glissement en cours de chaque élément : il est arrêté avant d'en lancer un autre. */
const RUNNING = new WeakMap();

/**
 * Le reclassement de la grille : quand un filtre change — dans le grimoire
 * comme dans l'encyclopédie —, les cartes et les en-têtes de classe qui restent
 * GLISSENT de leur ancienne place à la nouvelle, et ce qui revient arrive en
 * fondu, au lieu que toute la grille saute.
 *
 * Le filtrage ne fait que masquer ou montrer des éléments déjà dessinés : le
 * module relève leur place avant (`snapshot`), puis, une fois le filtre
 * appliqué, fait repartir chacun de là (`play`). Les places sont celles de
 * l'ÉCRAN : une grille que le filtre raccourcit, et que le navigateur fait
 * remonter d'autant, ne fait pas sauter ce qu'on regardait.
 *
 * Ce qui disparaît disparaît d'un coup : rien ne retient un élément masqué.
 * Ce qui n'est à l'écran ni avant ni après ne joue rien.
 *
 * Purement cosmétique. Avec les animations réduites, le module ne fait rien :
 * la grille se recompose d'un coup. Toutes les méthodes sont statiques : la
 * classe sert de namespace.
 */
export default class GridGlide {
    /** Durée du glissement, en millisecondes. */
    static DURATION_MS = 240;

    /** Allure du glissement : l'élément part vite et se pose en douceur. */
    static EASING = "cubic-bezier(0.2, 0.8, 0.2, 1)";

    /** Durée du fondu d'un élément qui revient, en millisecondes. */
    static FADE_MS = 220;

    /** D'où part un élément qui revient : un peu plus bas, un peu plus petit. */
    static FADE_FROM = Object.freeze({translate: "0 8px", scale: "0.96"});

    /** Déplacement en deçà duquel un élément est tenu pour immobile, en pixels. */
    static MIN_SHIFT_PX = 0.5;

    /** Ce qui se reclasse dans la grille : les cartes, les en-têtes de classe, l'état « aucun résultat ». */
    static ITEM_SELECTOR = ".fq-spellbook-card, .fq-spellbook-group-header, .fq-spellbook-no-results";

    /**
     * Relève la place à l'écran de ce que la grille affiche, glissement en
     * cours compris. À appeler AVANT d'appliquer le filtre.
     *
     * @param {?Element} grid - L'élément de la grille.
     *
     * @returns {?Map<Element, {left: number, top: number, height: number}>} La place de chaque élément
     *          affiché, ou null si rien ne doit bouger.
     */
    static snapshot(grid) {
        if (!grid || prefersReducedMotion()) {
            return null;
        }
        const places = new Map();
        for (const element of grid.querySelectorAll(GridGlide.ITEM_SELECTOR)) {
            if (element.offsetParent) {
                const {left, top, height} = element.getBoundingClientRect();
                places.set(element, {left, top, height});
            }
        }
        return places;
    }

    /**
     * Fait glisser ce que la grille affiche encore de sa place relevée à la
     * nouvelle, et arriver en fondu ce qu'elle n'affichait pas. À appeler une
     * fois le filtre appliqué.
     *
     * @param {?Element} grid   - L'élément de la grille.
     * @param {?Map}     places - Les places relevées par `snapshot`.
     *
     * @returns {number} Le nombre d'éléments mis en mouvement.
     */
    static play(grid, places) {
        if (!grid || !places) {
            return 0;
        }
        const shown = [...grid.querySelectorAll(GridGlide.ITEM_SELECTOR)]
            .filter(element => element.offsetParent && typeof element.animate === "function");
        // Un glissement encore en cours fausserait la mesure de la nouvelle
        // place : il est arrêté — sa place de départ a déjà été relevée.
        for (const element of shown) {
            RUNNING.get(element)?.cancel();
            RUNNING.delete(element);
        }
        // Tout est mesuré d'abord, d'une traite : la mise en page n'est
        // calculée qu'une fois.
        const view = grid.getBoundingClientRect();
        const inView = ({top, height}) => top + height > view.top && top < view.bottom;
        const moves = [];
        for (const element of shown) {
            const now = element.getBoundingClientRect();
            const before = places.get(element);
            if (!before) {
                if (inView(now)) {
                    moves.push({element, frames: [{opacity: 0, ...GridGlide.FADE_FROM}, {opacity: 1, translate: "0 0", scale: "1"}],
                        timing: {duration: GridGlide.FADE_MS, easing: "ease-out"}});
                }
                continue;
            }
            const dx = before.left - now.left;
            const dy = before.top - now.top;
            const moved = Math.abs(dx) >= GridGlide.MIN_SHIFT_PX || Math.abs(dy) >= GridGlide.MIN_SHIFT_PX;
            if (moved && (inView(now) || inView(before))) {
                moves.push({element, frames: [{translate: `${dx.toFixed(1)}px ${dy.toFixed(1)}px`}, {translate: "0 0"}],
                    timing: {duration: GridGlide.DURATION_MS, easing: GridGlide.EASING}});
            }
        }
        for (const {element, frames, timing} of moves) {
            RUNNING.set(element, element.animate(frames, timing));
        }
        return moves.length;
    }
}
