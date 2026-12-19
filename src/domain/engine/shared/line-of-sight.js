import Geometry from "./geometry.js";

/**
 * Nom du réglage de monde qui arme le blocage par les murs.
 *
 * @type {string}
 */
export const LINE_OF_SIGHT_SETTING = "LineOfSight";

/**
 * Ligne de vue : une cible séparée du lanceur par un mur est-elle atteignable ?
 *
 * Foundry fournit le test de collision, jamais la règle : aucun mur n'arrête
 * une carte, un sort ou une attaque tant que personne ne l'interroge. Ce module
 * est cette interrogation, et la source de vérité unique du blocage — le garde
 * de ciblage (`ResourceHandler.evaluateTargeting`, qui couvre les cartes comme
 * les activités dnd5e via `dnd5e.preUseActivity`), l'acquisition automatique
 * (`TargetingPredicates.tokensWithinRange`) et l'aperçu de portée de la fenêtre
 * de jeu y lisent le même verdict.
 *
 * Le blocage est BINAIRE : il n'y a pas de notion de couverture partielle dans
 * le moteur. Une cible est bloquée quand AUCUNE ligne ne relie une case occupée
 * par le lanceur à une case occupée par la cible — même géométrie multi-cases
 * que la distance (`Geometry.distanceBetweenTokens`), pour qu'un grand jeton ne
 * soit pas déclaré hors de vue parce que son coin de référence, lui, l'était.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class LineOfSight {

    /**
     * Type de restriction de mur interrogé. Les murs de Foundry distinguent ce
     * qu'ils arrêtent (vue, mouvement, lumière, son) : c'est la VUE qui décide
     * ici, une cible qu'on ne voit pas n'étant pas une cible qu'on désigne.
     *
     * @type {string}
     */
    static COLLISION_TYPE = "sight";

    /**
     * La fonctionnalité est-elle activée dans ce monde ?
     *
     * Lecture défensive, pour la même raison que les attaques d'opportunité : ce
     * prédicat est évalué à chaque évaluation de ciblage, et un réglage pas
     * encore enregistré ferait lever `game.settings.get` en boucle. Une lecture
     * impossible vaut « désactivé » — bien que le réglage soit activé par
     * défaut — pour ne jamais refuser un geste sur une lecture ratée.
     *
     * @returns {boolean} `true` si les murs bloquent le ciblage.
     */
    static isEnabled() {
        try {
            return game.settings.get(
                globalThis.FqCardEngineModule?.moduleName, LINE_OF_SIGHT_SETTING) === true;
        } catch {
            return false;
        }
    }

    /**
     * Un mur coupe-t-il le segment entre deux points ?
     *
     * Délègue au backend de polygones de Foundry, seul juge des murs (et des
     * arêtes que les modules tiers y ajoutent). En son absence — hors canvas,
     * scène non dessinée, suite de tests — la réponse est « aucun mur » : un
     * contrôle de ciblage ne doit jamais refuser un geste de joueur parce que
     * l'API de dessin manque à l'appel.
     *
     * @param {{x: number, y: number}} from - Le point de départ (pixels).
     * @param {{x: number, y: number}} to   - Le point d'arrivée (pixels).
     *
     * @returns {boolean} `true` si un mur coupe le segment.
     */
    static isSegmentBlocked(from, to) {
        const backend = globalThis.CONFIG?.Canvas?.polygonBackends?.[LineOfSight.COLLISION_TYPE];
        if (typeof backend?.testCollision !== "function") {
            return false;
        }
        try {
            return Boolean(backend.testCollision(from, to,
                {type: LineOfSight.COLLISION_TYPE, mode: "any"}));
        } catch {
            return false;
        }
    }

    /**
     * Les centres (pixels) de toutes les cases occupées par un jeton.
     *
     * Les cases sont repérées par leur coin haut-gauche ; un segment tiré depuis
     * un coin longerait les murs qui bordent la case et donnerait des verdicts
     * de bord arbitraires. On vise donc le centre de chaque case.
     *
     * @param {object} token - Le jeton (placeable ou document).
     *
     * @returns {{x: number, y: number}[]} Les centres des cases occupées.
     */
    static occupiedCenters(token) {
        const doc = token?.document ?? token;
        if (!doc) {
            return [];
        }
        const half = (game.canvas?.scene?.dimensions?.size ?? 0) / 2;
        return Geometry.getAllSquaresOccupiedByToken(doc.x, doc.y, doc.width || 1, doc.height || 1)
            .map(corner => ({x: corner.x + half, y: corner.y + half}));
    }

    /**
     * Un mur sépare-t-il deux points ? Variante de {@link isSegmentBlocked}
     * soumise au réglage : les appelants qui raisonnent en points (l'origine
     * d'une zone et les cases qu'elle couvre) n'ont ainsi pas à le tester
     * eux-mêmes.
     *
     * @param {{x: number, y: number}} from - Le point de départ (pixels).
     * @param {{x: number, y: number}} to   - Le point d'arrivée (pixels).
     *
     * @returns {boolean} `true` si un mur sépare les deux points.
     */
    static isPointBlocked(from, to) {
        if (!LineOfSight.isEnabled() || !from || !to) {
            return false;
        }
        return LineOfSight.isSegmentBlocked(from, to);
    }

    /**
     * Un point est-il hors de vue d'un JETON, cases occupées comprises ? Bloqué
     * quand aucune des cases du jeton ne voit le point — c'est ce prédicat qui
     * porte la règle « toutes les lignes coupées », et dont les autres dérivent.
     *
     * @param {object} token                 - Le jeton (placeable ou document).
     * @param {{x: number, y: number}} point - Le point visé (pixels).
     *
     * @returns {boolean} `true` si aucune case du jeton ne voit le point.
     */
    static isTokenBlockedFromPoint(token, point) {
        if (!LineOfSight.isEnabled() || !token || !point) {
            return false;
        }
        const centers = LineOfSight.occupiedCenters(token);
        if (!centers.length) {
            return false;
        }
        return centers.every(center => LineOfSight.isSegmentBlocked(center, point));
    }

    /**
     * La cible est-elle hors de vue du lanceur ? Toujours `false` quand la
     * fonctionnalité est désactivée : le reste du moteur peut appeler ce
     * prédicat sans jamais tester le réglage lui-même.
     *
     * @param {object} casterToken - Le jeton du lanceur (placeable ou document).
     * @param {object} target      - Le jeton visé (placeable ou document).
     *
     * @returns {boolean} `true` si aucune ligne libre ne relie les deux jetons.
     */
    static isBlocked(casterToken, target) {
        if (!LineOfSight.isEnabled() || !casterToken || !target) {
            return false;
        }
        const destinations = LineOfSight.occupiedCenters(target);
        if (!destinations.length) {
            return false;
        }
        return destinations.every(to => LineOfSight.isTokenBlockedFromPoint(casterToken, to));
    }

    /**
     * Les cibles que le lanceur ne peut pas voir, dans l'ordre reçu — la forme
     * attendue par le garde de ciblage, qui en nomme chacune dans son
     * avertissement.
     *
     * @param {object}   casterToken  - Le jeton du lanceur.
     * @param {object[]} [targets=[]] - Les cibles à juger.
     *
     * @returns {object[]} Les cibles bloquées par un mur (vide si la fonctionnalité est éteinte).
     */
    static findBlockedTargets(casterToken, targets = []) {
        if (!LineOfSight.isEnabled()) {
            return [];
        }
        return [...targets].filter(target => LineOfSight.isBlocked(casterToken, target));
    }
}
