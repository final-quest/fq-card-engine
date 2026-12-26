import ActorContext from "../../actor-context.js";
import Constants from "../../constants.js";
import CardReach from "../../engine/shared/card-reach.js";
import Geometry from "../../engine/shared/geometry.js";

/**
 * APERÇU DE PORTÉE — survoler une carte de la main montre, sur la scène,
 * jusqu'où elle porte depuis le jeton de son porteur : les cases de son anneau
 * de portée sont teintées, et les jetons qu'elle pourrait viser — à portée et
 * en vue du lanceur — sont entourés. Le joueur sait, avant d'ouvrir la fenêtre
 * de jeu, si sa cible est atteignable.
 *
 * Le dessin passe par les surbrillances de grille de Foundry, celles de la
 * règle et des gabarits : deux calques au nom du module, l'un pour l'aire,
 * l'autre pour les jetons. Une portée sans limite, ou plus longue que
 * {@link ReachPreview.AREA_CAP} cases, couvre la scène : son aire n'est pas
 * teintée, seuls les jetons à portée sont entourés.
 *
 * Seuls les jetons que l'utilisateur voit sont entourés : l'aperçu ne révèle
 * ni un jeton caché par le MJ ni un jeton hors de vue.
 *
 * Le module ne garde que la carte survolée et son porteur : l'aperçu est
 * recalculé à chaque fois qu'il est peint, et repeint quand un jeton bouge,
 * arrive ou part. Réglage client `ShowReachPreview`.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class ReachPreview {

    /** Le réglage client qui affiche l'aperçu. */
    static SETTING = "ShowReachPreview";

    /** Le calque de surbrillance de l'aire de portée. */
    static AREA_LAYER = "fq-card-engine.reach";

    /** Le calque de surbrillance des jetons à portée, posé au-dessus de l'aire. */
    static TARGET_LAYER = "fq-card-engine.reachTargets";

    /** Au-delà de cette portée, en cases, l'aire couvre la scène et n'est plus teintée. */
    static AREA_CAP = 50;

    /** La teinte de l'aire de portée : un voile, sans bord. */
    static AREA = Object.freeze({color: 0xf5c542, alpha: 0.18});

    /** La teinte des cases d'un jeton à portée : plus franche, et bordée. */
    static TARGET = Object.freeze({color: 0x7dff9b, border: 0x7dff9b, alpha: 0.3});

    /** La carte survolée et son porteur, ou null. */
    static #shown = null;

    /** Vrai tant que les calques portent un aperçu à retirer. */
    static #painted = false;

    /**
     * Vrai dès qu'un dessin a échoué : l'aperçu n'est alors plus tenté de la
     * session, plutôt que d'échouer à chaque survol.
     */
    static #broken = false;

    /**
     * L'identifiant de la carte dont l'aperçu est affiché.
     *
     * @returns {?string} L'identifiant, ou null sans aperçu.
     */
    static get cardId() {
        return ReachPreview.#shown?.card.id ?? null;
    }

    /**
     * Indique si l'aperçu est affiché (réglage client, actif par défaut).
     *
     * @returns {boolean} True si l'aperçu doit être dessiné.
     */
    static enabled() {
        return game.settings.get(FqCardEngineModule.moduleName, ReachPreview.SETTING) ?? true;
    }

    /**
     * Montre la portée d'une carte depuis le jeton de son porteur. Sans carte
     * ou sans porteur, l'aperçu en cours s'efface.
     *
     * @param {object} [actor] - Le porteur de la carte.
     * @param {Card}   [card]  - La carte survolée.
     *
     * @returns {void}
     */
    static show(actor, card) {
        ReachPreview.#shown = actor && card ? {actor, card} : null;
        ReachPreview.paint();
    }

    /**
     * Efface l'aperçu en cours.
     *
     * @returns {void}
     */
    static clear() {
        if (ReachPreview.#shown) {
            ReachPreview.show();
        }
    }

    /**
     * Repeint l'aperçu en cours, s'il y en a un : un jeton a bougé, est arrivé
     * ou parti, ou la scène vient d'être redessinée. Sans aperçu, ne fait rien.
     *
     * @param {object} [options]
     * @param {boolean} [options.redrawn=false] - True si la scène vient d'être
     *   redessinée : ses calques sont neufs, il n'y a rien à en retirer.
     *
     * @returns {void}
     */
    static refresh({redrawn = false} = {}) {
        if (redrawn) {
            ReachPreview.#painted = false;
        }
        if (ReachPreview.#shown) {
            ReachPreview.paint();
        }
    }

    /**
     * Indique si l'utilisateur voit un jeton : ni caché par le MJ à ses
     * joueurs, ni hors de vue sur la scène.
     *
     * @param {object} token - Le document token.
     *
     * @returns {boolean} True s'il le voit.
     */
    static sees(token) {
        return token?.object?.visible !== false && (!token?.hidden || game.user?.isGM === true);
    }

    /**
     * Le calque de grille de la scène, s'il sait poser des surbrillances.
     *
     * @returns {?object} Le calque, ou null — scène pas encore prête, ou
     *   interface de Foundry différente de celle attendue.
     */
    static #grid() {
        const grid = game.canvas?.interface?.grid;
        return typeof grid?.highlightPosition === "function" && typeof grid?.addHighlightLayer === "function"
            ? grid
            : null;
    }

    /**
     * Retire tout ce qu'un aperçu a posé sur la scène.
     *
     * @param {?object} grid - Le calque de grille.
     *
     * @returns {void}
     */
    static #wipe(grid) {
        if (ReachPreview.#painted) {
            grid?.clearHighlightLayer?.(ReachPreview.AREA_LAYER);
            grid?.clearHighlightLayer?.(ReachPreview.TARGET_LAYER);
            ReachPreview.#painted = false;
        }
    }

    /**
     * Peint l'aperçu de la carte survolée, après avoir retiré le précédent.
     * Sans jeton du porteur sur la scène, ou pour une carte sans portée à
     * montrer, rien n'est dessiné.
     *
     * @returns {void}
     */
    static paint() {
        const grid = ReachPreview.#grid();
        try {
            ReachPreview.#wipe(grid);
            const shown = ReachPreview.#shown;
            if (!shown || !grid || ReachPreview.#broken || !ReachPreview.enabled()) {
                return;
            }
            const caster = Constants.tokenOf(shown.actor);
            const reach = caster ? ActorContext.runAsSync(shown.actor, () => CardReach.of(shown.card)) : null;
            if (!reach) {
                return;
            }
            // Dans cet ordre : les jetons se dessinent au-dessus de l'aire.
            grid.addHighlightLayer(ReachPreview.AREA_LAYER);
            grid.addHighlightLayer(ReachPreview.TARGET_LAYER);
            ReachPreview.#painted = true;
            if (reach.max <= ReachPreview.AREA_CAP) {
                for (const square of Geometry.squaresInRing(caster, reach.min, reach.max)) {
                    grid.highlightPosition(ReachPreview.AREA_LAYER, {x: square.x, y: square.y, ...ReachPreview.AREA});
                }
            }
            const targets = ActorContext.runAsSync(shown.actor, () => CardReach.targets(caster, reach));
            for (const token of targets.filter(ReachPreview.sees)) {
                const squares = Geometry.getAllSquaresOccupiedByToken(token.x, token.y, token.width || 1, token.height || 1);
                for (const square of squares) {
                    grid.highlightPosition(ReachPreview.TARGET_LAYER, {x: square.x, y: square.y, ...ReachPreview.TARGET});
                }
            }
        } catch (error) {
            ReachPreview.#broken = true;
            console.error("fq-card-engine | Aperçu de portée abandonné pour cette session", error);
        }
    }

    /**
     * Oublie l'aperçu en cours et l'échec éventuel d'un dessin, sans toucher à
     * la scène. Pour les tests.
     *
     * @returns {void}
     */
    static reset() {
        ReachPreview.#shown = null;
        ReachPreview.#painted = false;
        ReachPreview.#broken = false;
    }
}
