import Constants from "../../constants.js";
import CardFqSystem from "../../system/cards/card-fq-system.mjs";
import CardCondition from "../shared/card-condition.js";
import TargetingPredicates from "../shared/targeting-predicates.js";
import Geometry from "../shared/geometry.js";
import CardBound from "../../system/cards/card-bound.js";

/**
 * Les cibles qu'un réactif PRÉPARÉ se choisit seul à son déclenchement.
 *
 * Préparée pendant son tour, la carte se joue pendant celui d'un autre, hors de
 * tout geste du joueur : ce qu'il a sélectionné à cet instant n'a aucun rapport
 * avec ce à quoi la carte répond. Le moteur choisit donc lui-même, parmi les
 * jetons du combat, et juge chaque candidat avec le verdict même du jeu —
 * conditions de la carte, portée, ligne de vue — que l'appelant lui fournit.
 *
 * Le camp se déduit du choix ({@link ReactiveTargets.campOf}) :
 * - ENNEMIS pour une carte offensive. Le dernier assaillant du porteur passe
 *   en premier : c'est à lui que répondent une riposte ou un tir réflexe. Puis
 *   les autres, du plus proche au plus lointain. Un ennemi à terre n'est
 *   jamais visé.
 * - ALLIÉS sinon, le porteur compris : le plus mal en point d'abord, puis le
 *   plus proche. Un allié à terre reste une cible — l'ange gardien le relève.
 *
 * Une carte sans portée se joue sur son porteur et ne choisit rien : elle est
 * seulement jugée sans aucune cible, pour qu'une sélection restée sur la scène
 * ne s'y glisse pas.
 *
 * Seuls comptent les jetons que ce client voit sur sa scène et qui ne sont pas
 * cachés aux joueurs : un joueur ne peut pas viser davantage à la main.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class ReactiveTargets {

    /**
     * Le camp que vise un choix réactif : celui que tranche sa donnée
     * `reactiveCamp`, sinon celui qu'il se déduit — des dégâts, une attaque ou
     * une sauvegarde visent l'ennemi, tout le reste l'allié.
     *
     * @param {object} choice - Le choix réactif.
     *
     * @returns {string} `CardFqSystem.REACTIVE_CAMP_ENEMIES` ou `..._ALLIES`.
     */
    static campOf(choice) {
        if (choice?.reactiveCamp === CardFqSystem.REACTIVE_CAMP_ENEMIES
            || choice?.reactiveCamp === CardFqSystem.REACTIVE_CAMP_ALLIES) {
            return choice.reactiveCamp;
        }
        const hostile = String(choice?.damage ?? "").trim() !== "" || CardFqSystem.hasHitRoll(choice);
        return hostile ? CardFqSystem.REACTIVE_CAMP_ENEMIES : CardFqSystem.REACTIVE_CAMP_ALLIES;
    }

    /**
     * La clé i18n de la phrase qui annonce au joueur sur qui le choix se jouera
     * une fois préparé — dite à la préparation, puisqu'il n'aura plus la main au
     * déclenchement. Elle suit la règle même de {@link ReactiveTargets.choose}.
     *
     * @param {object} choice - Le choix réactif.
     *
     * @returns {?string} La clé, ou null pour un ciblage que la préparation ne
     *          choisit pas (les squelettes du porteur, toujours tous visés).
     */
    static hintKey(choice) {
        if (choice?.targetType === CardFqSystem.TARGET_TYPE_SKELETON) {
            return null;
        }
        if (!TargetingPredicates.cardTargetsOthers(choice)) {
            return "FQCARDENGINE.PreparedTargetsSelf";
        }
        return ReactiveTargets.campOf(choice) === CardFqSystem.REACTIVE_CAMP_ENEMIES
            ? "FQCARDENGINE.PreparedTargetsEnemies" : "FQCARDENGINE.PreparedTargetsAllies";
    }

    /**
     * Choisit les cibles d'un réactif préparé.
     *
     * Chaque candidat est d'abord jugé seul ; pour une carte à plusieurs cibles,
     * les meilleurs sont ensuite réunis, autant que la carte en admet, tant que
     * le groupe reste jouable.
     *
     * @param {object}   choice     - Le choix réactif préparé.
     * @param {object}   actor      - Son porteur.
     * @param {Function} isPlayable - Le verdict de jeu, rendu sur les cibles tenues pour sélectionnées.
     *
     * @returns {?object[]} Les tokens (placeables) à viser — vide pour une carte
     *          sans portée —, ou null si aucune cible ne rend la carte jouable.
     */
    static choose(choice, actor, isPlayable) {
        if (!TargetingPredicates.cardTargetsOthers(choice) || choice?.targetType === CardFqSystem.TARGET_TYPE_SKELETON) {
            return Constants.withTargetsSync([], isPlayable) ? [] : null;
        }
        const fitting = ReactiveTargets.candidates(choice, actor)
            .filter(token => Constants.withTargetsSync([token], isPlayable));
        if (!fitting.length) {
            return null;
        }
        const allowed = Math.max(1, Math.floor(Number(CardBound.valueOf(choice.nbTargets))) || 1);
        for (let count = Math.min(allowed, fitting.length); count > 1; count--) {
            const group = fitting.slice(0, count);
            if (Constants.withTargetsSync(group, isPlayable)) {
                return group;
            }
        }
        return [fitting[0]];
    }

    /**
     * Indique si des cibles choisies plus tôt sont encore de celles que la carte
     * peut viser : toujours dans le combat, toujours visibles, et — pour un
     * ennemi — toujours debout. Sert au réactif préparé qui part APRÈS un autre :
     * le premier a pu abattre la cible du second.
     *
     * @param {object}   choice  - Le choix réactif préparé.
     * @param {object}   actor   - Son porteur.
     * @param {object[]} targets - Les tokens (placeables) choisis plus tôt.
     *
     * @returns {boolean} True si toutes les cibles restent visables (vrai sans cible).
     */
    static stillFit(choice, actor, targets) {
        if (!targets?.length) {
            return true;
        }
        const candidates = ReactiveTargets.candidates(choice, actor);
        return targets.every(token => candidates.includes(token));
    }

    /**
     * Les jetons du combat que la carte pourrait viser, dans l'ordre de
     * préférence de son camp — sans juger encore ni portée ni conditions.
     *
     * @param {object} choice - Le choix réactif préparé.
     * @param {object} actor  - Son porteur.
     *
     * @returns {object[]} Les tokens (placeables) candidats.
     */
    static candidates(choice, actor) {
        const bearer = Constants.tokenOf(actor);
        if (!bearer || !game.combat) {
            return [];
        }
        const seen = new Set();
        const tokens = [];
        for (const combatant of game.combat.combatants ?? []) {
            const token = combatant?.token?.object;
            if (!token?.document || token.document.hidden || seen.has(token.document.id)) {
                continue;
            }
            seen.add(token.document.id);
            tokens.push({token, defeated: !!combatant.isDefeated});
        }
        const distance = token => Geometry.distanceBetweenTokens(bearer, token);
        if (ReactiveTargets.campOf(choice) === CardFqSystem.REACTIVE_CAMP_ENEMIES) {
            const attackerId = CardCondition.lastAttackerToken(actor)?.id;
            return tokens
                .filter(({token, defeated}) => !defeated && ReactiveTargets.#hpOf(token).value > 0
                    && TargetingPredicates.areEnemies(bearer, token.document))
                .map(({token}) => token)
                .sort((a, b) => (b.document.id === attackerId) - (a.document.id === attackerId)
                    || distance(a) - distance(b));
        }
        return tokens
            .filter(({token}) => TargetingPredicates.areAllies(bearer, token.document))
            .map(({token}) => token)
            .sort((a, b) => ReactiveTargets.#healthRatio(a) - ReactiveTargets.#healthRatio(b)
                || distance(a) - distance(b));
    }

    /**
     * Les points de vie de l'acteur d'un jeton.
     *
     * @param {object} token - Le token (placeable).
     *
     * @returns {{value: number, max: number}} Ses points de vie ; un jeton sans
     *          acteur lisible compte comme indemne.
     */
    static #hpOf(token) {
        const hp = token?.actor?.system?.attributes?.hp ?? {};
        const max = Number(hp.max) || 1;
        const value = Number.isFinite(Number(hp.value)) ? Number(hp.value) : max;
        return {value, max};
    }

    /**
     * La part de ses points de vie qu'il reste à l'acteur d'un jeton.
     *
     * @param {object} token - Le token (placeable).
     *
     * @returns {number} Entre 0 et 1 (au-delà avec des points de vie en surplus).
     */
    static #healthRatio(token) {
        const {value, max} = ReactiveTargets.#hpOf(token);
        return value / max;
    }
}
