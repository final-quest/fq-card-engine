import Constants from "../../constants.js";
import Geometry from "../../engine/shared/geometry.js";
import TargetingPredicates from "../../engine/shared/targeting-predicates.js";

/**
 * Infobulle de distance suivant le curseur : au survol d'un token de la scène,
 * elle affiche la distance (en cases) qui le sépare d'un token de référence.
 *
 * Deux situations l'arment, et chacune désigne sa référence :
 *  - le ciblage manuel d'une carte (`activate` / `deactivate`) mesure depuis le
 *    LANCEUR, cible retenue ou non ;
 *  - un combat démarré (`watchCombat`) mesure depuis le token dont c'est le tour.
 *
 * Le ciblage l'emporte quand les deux coexistent : une carte jouée hors de son
 * tour (réaction) se mesure depuis celui qui la joue, pas depuis le combattant
 * courant.
 *
 * Hors de ces deux situations elle reste muette : le survol d'un token n'y dit
 * rien du jeu, et une infobulle permanente parasiterait le canvas.
 *
 * Le suivi du curseur passe par un écouteur `mousemove` sur le document plutôt
 * que par les coordonnées canvas : le hook `hoverToken` ne transporte aucune
 * position de souris, et la conversion scène → écran dépend d'API de canvas dont
 * on n'a pas besoin ici.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class TargetDistanceTooltip {

    /**
     * Décalage (px) de l'infobulle par rapport au curseur, pour ne pas passer
     * sous le pointeur ni sous la main du joueur.
     */
    static CURSOR_OFFSET = Object.freeze({x: 18, y: 20});

    /** Source de mesure : le lanceur, le temps du ciblage manuel d'une carte. */
    static #TARGETING = "targeting";

    /** Source de mesure : le token dont c'est le tour, tant qu'un combat dure. */
    static #COMBAT = "combat";

    /**
     * Les hooks écoutés tant qu'une source est armée. Le survol ne suffit pas :
     * Foundry ne signale la fin d'un survol que si la souris BOUGE. Une distance
     * affichée doit donc être recalculée quand ce qu'elle mesure change sous un
     * curseur immobile (déplacement, changement de tour, fin du combat), et
     * retirée quand le token survolé disparaît sans que rien ne l'annonce
     * (suppression, changement de scène) — faute de quoi elle resterait collée
     * au curseur.
     */
    static #HANDLERS = Object.freeze({
        hoverToken: (token, hovered) => TargetDistanceTooltip.#hover(hovered ? token : null),
        updateToken: () => TargetDistanceTooltip.#refresh(),
        updateCombat: () => TargetDistanceTooltip.#refresh(),
        deleteCombat: () => TargetDistanceTooltip.#refresh(),
        deleteToken: tokenDocument => TargetDistanceTooltip.#forget(tokenDocument),
        canvasTearDown: () => TargetDistanceTooltip.#hover(null),
    });

    static #sources = new Set();

    static #hookIds = [];

    static #moveHandler = null;

    static #hovered = null;

    static #element = null;

    static #lastX = 0;

    static #lastY = 0;

    /**
     * Arme l'infobulle pour le ciblage manuel : la distance se mesure depuis le
     * lanceur. Appel idempotent — une double entrée en mode ciblage n'enregistre
     * pas deux fois les hooks.
     *
     * @returns {void}
     */
    static activate() {
        TargetDistanceTooltip.#arm(TargetDistanceTooltip.#TARGETING);
    }

    /**
     * Désarme le ciblage manuel. Appelée à la sortie du ciblage ET à la
     * fermeture de la dialog : une infobulle survivant à son mode resterait
     * collée au curseur. Si le combat est suivi par ailleurs, l'infobulle lui
     * revient ; sinon tout ce qu'elle a posé dans le document est retiré.
     *
     * @returns {void}
     */
    static deactivate() {
        TargetDistanceTooltip.#disarm(TargetDistanceTooltip.#TARGETING);
    }

    /**
     * Arme l'infobulle pour le combat : tant qu'un combat est démarré, survoler
     * un token annonce sa distance au token dont c'est le tour. Appel idempotent.
     *
     * @returns {void}
     */
    static watchCombat() {
        TargetDistanceTooltip.#arm(TargetDistanceTooltip.#COMBAT);
    }

    /**
     * Cesse de suivre le combat. Le ciblage manuel, s'il est en cours, garde
     * l'infobulle.
     *
     * @returns {void}
     */
    static unwatchCombat() {
        TargetDistanceTooltip.#disarm(TargetDistanceTooltip.#COMBAT);
    }

    /**
     * Arme une source de mesure. Les hooks et le suivi du curseur ne sont posés
     * qu'une fois, à la première source armée, et partagés par les suivantes.
     *
     * @param {string} source - La source à armer.
     *
     * @returns {void}
     */
    static #arm(source) {
        TargetDistanceTooltip.#sources.add(source);
        if (TargetDistanceTooltip.#moveHandler) {
            return;
        }
        TargetDistanceTooltip.#hookIds = Object.entries(TargetDistanceTooltip.#HANDLERS)
            .map(([name, handler]) => [name, Hooks.on(name, handler)]);
        TargetDistanceTooltip.#moveHandler = event => {
            TargetDistanceTooltip.#lastX = event.clientX;
            TargetDistanceTooltip.#lastY = event.clientY;
            TargetDistanceTooltip.#place();
        };
        document.addEventListener("mousemove", TargetDistanceTooltip.#moveHandler);
    }

    /**
     * Désarme une source de mesure. La distance affichée est recalculée pour les
     * sources restantes ; à la dernière, hooks, suivi du curseur et élément sont
     * retirés.
     *
     * @param {string} source - La source à désarmer.
     *
     * @returns {void}
     */
    static #disarm(source) {
        TargetDistanceTooltip.#sources.delete(source);
        if (TargetDistanceTooltip.#sources.size > 0) {
            TargetDistanceTooltip.#refresh();
            return;
        }
        TargetDistanceTooltip.#hookIds.forEach(([name, id]) => Hooks.off(name, id));
        TargetDistanceTooltip.#hookIds = [];
        if (TargetDistanceTooltip.#moveHandler) {
            document.removeEventListener("mousemove", TargetDistanceTooltip.#moveHandler);
            TargetDistanceTooltip.#moveHandler = null;
        }
        TargetDistanceTooltip.#hovered = null;
        TargetDistanceTooltip.#element?.remove();
        TargetDistanceTooltip.#element = null;
    }

    /**
     * Retient le token survolé (ou la fin du survol) et met l'infobulle à jour.
     *
     * @param {?object} token - Le token survolé (placeable ou document), ou null.
     *
     * @returns {void}
     */
    static #hover(token) {
        TargetDistanceTooltip.#hovered = token;
        TargetDistanceTooltip.#refresh();
    }

    /**
     * Prend acte de la suppression d'un token : s'il était survolé, le survol
     * cesse avec lui. Dans tous les cas la distance est recalculée — le token
     * supprimé peut être celui depuis lequel on mesurait.
     *
     * @param {object} tokenDocument - Le document du token supprimé.
     *
     * @returns {void}
     */
    static #forget(tokenDocument) {
        const hovered = TargetDistanceTooltip.#hovered;
        if ((hovered?.document ?? hovered) === tokenDocument) {
            TargetDistanceTooltip.#hovered = null;
        }
        TargetDistanceTooltip.#refresh();
    }

    /**
     * Affiche la distance entre le token de référence et le token survolé, ou
     * masque l'infobulle quand il n'y a rien à mesurer.
     *
     * @returns {void}
     */
    static #refresh() {
        const hovered = TargetDistanceTooltip.#hovered;
        const reference = hovered ? TargetDistanceTooltip.#referenceToken(hovered) : null;
        if (!reference) {
            TargetDistanceTooltip.#hide();
            return;
        }
        const dist = Geometry.distanceBetweenTokens(reference, hovered);
        const unit = game.i18n.localize(dist > 1
            ? "FQCARDENGINE.TargetingPanelSquares"
            : "FQCARDENGINE.TargetingPanelSquare");
        const element = TargetDistanceTooltip.#ensureElement();
        element.textContent = `${dist} ${unit}`;
        element.classList.add("fq-play-distance-tooltip--visible");
        TargetDistanceTooltip.#place();
    }

    /**
     * Le token depuis lequel mesurer la distance au token survolé, selon la
     * source armée — le ciblage manuel d'abord, le combat ensuite.
     *
     * @param {object} hovered - Le token survolé (placeable ou document).
     *
     * @returns {?object} Le document du token de référence, ou null s'il n'y a
     *                    rien à mesurer.
     */
    static #referenceToken(hovered) {
        if (TargetDistanceTooltip.#sources.has(TargetDistanceTooltip.#TARGETING)) {
            return TargetingPredicates.findCasterToken(Constants.actorCurrent);
        }
        if (TargetDistanceTooltip.#sources.has(TargetDistanceTooltip.#COMBAT)) {
            return TargetDistanceTooltip.#turnToken(hovered);
        }
        return null;
    }

    /**
     * Le token dont c'est le tour dans le combat démarré, s'il y a une distance
     * à annoncer depuis lui. Il n'y en a pas quand :
     *  - il n'est pas sur la scène affichée — une distance entre deux scènes ne
     *    mesure rien ;
     *  - il est lui-même le token survolé ;
     *  - l'utilisateur ne le voit pas (token caché par le MJ, ou hors de vue) —
     *    la distance trahirait sa position.
     *
     * @param {object} hovered - Le token survolé (placeable ou document).
     *
     * @returns {?object} Le document du token dont c'est le tour, ou null.
     */
    static #turnToken(hovered) {
        const token = game.combat?.started ? game.combat.combatant?.token : null;
        if (!token || token.parent !== game.canvas?.scene) {
            return null;
        }
        if (token === (hovered.document ?? hovered) || token.object?.visible === false) {
            return null;
        }
        return token;
    }

    /**
     * Masque l'infobulle sans la détruire : le survol suivant la réutilise.
     *
     * @returns {void}
     */
    static #hide() {
        TargetDistanceTooltip.#element?.classList.remove("fq-play-distance-tooltip--visible");
    }

    /**
     * Positionne l'infobulle à la dernière position connue du curseur.
     *
     * @returns {void}
     */
    static #place() {
        const element = TargetDistanceTooltip.#element;
        if (!element) {
            return;
        }
        element.style.left = `${TargetDistanceTooltip.#lastX + TargetDistanceTooltip.CURSOR_OFFSET.x}px`;
        element.style.top = `${TargetDistanceTooltip.#lastY + TargetDistanceTooltip.CURSOR_OFFSET.y}px`;
    }

    /**
     * Rend l'élément d'infobulle, créé à la volée au premier survol.
     *
     * @returns {HTMLElement} L'élément d'infobulle attaché au document.
     */
    static #ensureElement() {
        if (!TargetDistanceTooltip.#element) {
            const element = document.createElement("div");
            element.className = "fq-play-distance-tooltip";
            document.body.appendChild(element);
            TargetDistanceTooltip.#element = element;
        }
        return TargetDistanceTooltip.#element;
    }
}
