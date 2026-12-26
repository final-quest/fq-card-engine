import CardEffect from "./card-effect.js";
import TargetingPredicates from "./targeting-predicates.js";
import RollService from "../roll/roll-service.js";
import Constants from "../../constants.js";
import CardFqSystem from "../../system/cards/card-fq-system.mjs";

// Une portée tirée aux dés (« 1d4 », « 2d6 »…).
const DICE_PATTERN = /\d*d\d+/i;

/**
 * PORTÉE D'UNE CARTE — jusqu'où le premier choix d'une carte porte pour
 * l'acteur courant, et quels jetons de la scène il pourrait viser de là où se
 * tient son lanceur. C'est ce que montre l'aperçu de portée d'une carte
 * survolée dans la main (cf. `ReachPreview`), avant même d'ouvrir la fenêtre
 * de jeu.
 *
 * Les nombres sont ceux du jeu : mêmes formules (`@dex`…), même bonus de
 * portée ajouté à la portée maximale, mêmes bornes par défaut des ciblages
 * automatiques (une case pour « Adjacent », tout le combat pour « Combat »),
 * même géométrie et même ligne de vue que l'acquisition des cibles.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class CardReach {

    /**
     * La portée du PREMIER choix d'une carte — celui que la main affiche —
     * pour l'acteur courant.
     *
     * Une carte sans portée vise son lanceur : elle n'en a pas à montrer. Une
     * portée tirée aux dés ne se connaît qu'au jeu : elle n'est pas montrée
     * non plus. Une portée qui suit une variable que le joueur choisira (X, Y)
     * est rendue dans toute son étendue : du plus près au plus loin que la
     * carte peut porter selon la valeur retenue.
     *
     * Ne lève jamais : une portée illisible ne donne simplement pas d'aperçu.
     *
     * @param {Card} [card] - La carte.
     *
     * @returns {?{min: number, max: number, targetType: string}} Les distances
     *   minimale et maximale, en cases (`Infinity` pour une portée sans
     *   limite), et le type de ciblage du choix ; null sans portée à montrer.
     */
    static of(card) {
        const choice = card?.system?.fq?.choices?.[0];
        if (!choice) {
            return null;
        }
        try {
            return CardReach.#ofChoice(choice);
        } catch (error) {
            console.error("fq-card-engine | Portée de la carte illisible, aucun aperçu", error);
            return null;
        }
    }

    /**
     * La portée d'un choix, non résolu, pour l'acteur courant.
     *
     * @param {object} choice - Le choix.
     *
     * @returns {?{min: number, max: number, targetType: string}} Sa portée, ou null.
     */
    static #ofChoice(choice) {
        const targetType = choice.targetType || CardFqSystem.TARGET_TYPE_DEFAULT;
        const adjacent = targetType === CardFqSystem.TARGET_TYPE_ADJACENT;
        const combat = CardFqSystem.isCombatTargetType(targetType);
        if (!choice.minReach && !choice.maxReach && !adjacent && !combat) {
            return null;
        }
        const fields = [String(choice.minReach ?? ""), String(choice.maxReach ?? "")];
        const uses = variable => fields.some(raw => raw.includes(variable));
        const rolled = raw => DICE_PATTERN.test(String(raw ?? ""));
        if (fields.some(rolled) || (uses("XXX") && rolled(choice.xvalue)) || (uses("YYY") && rolled(choice.yvalue))) {
            return null;
        }

        let ends;
        if (!uses("XXX") && !uses("YYY")) {
            ends = [CardReach.#resolve(choice)];
        } else {
            const {hasVariables} = CardFqSystem.choiceVariables(choice);
            if (hasVariables) {
                // Variable choisie par le joueur : la portée va de ce que donne
                // sa plus petite valeur à ce que donne sa plus grande.
                const bounds = CardEffect.chosenXYBounds(choice);
                ends = [
                    CardReach.#resolve(choice, {hasVariables, x: bounds.x.min, y: bounds.y.min}),
                    CardReach.#resolve(choice, {hasVariables, x: bounds.x.max, y: bounds.y.max})
                ];
            } else {
                // Variable que la carte calcule elle-même : sa valeur du moment.
                ends = [CardReach.#resolve(choice, {hasVariables})];
            }
        }

        // Sans portée maximale déclarée, un ciblage automatique a la sienne.
        let fallback = 0;
        if (adjacent) {
            fallback = 1;
        } else if (combat) {
            fallback = Infinity;
        }
        const min = Math.max(0, Math.min(...ends.map(end => end.min)));
        const max = Math.max(...ends.map(end => end.max || fallback)) + (Constants.rangeBonus || 0);
        return Number.isNaN(min) || Number.isNaN(max) ? null : {min, max, targetType};
    }

    /**
     * Chiffre les deux bornes de portée d'un choix : caractéristiques
     * remplacées, variables X/Y substituées si le choix en porte, puis
     * formules évaluées — sans le bonus de portée, que l'appelant ajoute.
     * Seuls les champs utiles à la portée sont copiés : le choix reste intact.
     *
     * @param {object}  choice                   - Le choix, non résolu.
     * @param {object}  [variables]              - À fournir si la portée suit X ou Y.
     * @param {boolean} [variables.hasVariables] - True si le joueur choisit ces variables.
     * @param {number}  [variables.x]            - La valeur de X retenue, si le joueur la choisit.
     * @param {number}  [variables.y]            - La valeur de Y retenue, si le joueur la choisit.
     *
     * @returns {{min: number, max: number}} Les bornes chiffrées (`Infinity` pour une portée sans limite).
     */
    static #resolve(choice, variables) {
        const work = {
            minReach: String(choice.minReach ?? ""), maxReach: String(choice.maxReach ?? ""),
            xvalue: choice.xvalue, yvalue: choice.yvalue, xmax: choice.xmax, ymax: choice.ymax,
            targetType: choice.targetType
        };
        CardEffect.replaceCardContentAbilitiesBonus(work);
        if (variables) {
            CardEffect.substituteXAndYValue(work, variables.hasVariables, variables.x, variables.y);
        }
        return {min: RollService.resolveOrZero(work.minReach), max: RollService.resolveBound(work.maxReach)};
    }

    /**
     * Les jetons de la scène qu'une carte de cette portée pourrait viser depuis
     * le jeton de son lanceur — dans l'anneau de portée, et que le lanceur
     * voit. Qui peut être visé dépend du ciblage :
     *  - « Adjacent » et « Combat » désignent eux-mêmes leurs cibles : ce sont
     *    exactement les jetons que le jeu de la carte acquerrait ;
     *  - une zone se pose : sa portée se mesure jusqu'à son origine, pas
     *    jusqu'aux jetons — aucun n'est désigné ;
     *  - les squelettes : ceux, vivants, de l'acteur courant ;
     *  - sinon tout jeton qui porte un acteur, le lanceur compris si la portée
     *    minimale le permet.
     *
     * @param {object} [casterToken] - Le document token du lanceur.
     * @param {{min: number, max: number, targetType: string}} [reach] - La portée ({@link CardReach.of}).
     *
     * @returns {object[]} Les documents token à portée.
     */
    static targets(casterToken, reach) {
        if (!casterToken || !reach) {
            return [];
        }
        let candidates;
        if (reach.targetType === CardFqSystem.TARGET_TYPE_ZONE) {
            return [];
        } else if (reach.targetType === CardFqSystem.TARGET_TYPE_ADJACENT) {
            candidates = TargetingPredicates.adjacentCandidates(casterToken);
        } else if (CardFqSystem.isCombatTargetType(reach.targetType)) {
            candidates = TargetingPredicates.combatCandidates(reach.targetType, casterToken);
        } else if (reach.targetType === CardFqSystem.TARGET_TYPE_SKELETON) {
            candidates = TargetingPredicates.livingMinionFamilyTokens(CardFqSystem.MINION_TYPE_SKELETON);
        } else {
            candidates = [...(game.canvas?.scene?.tokens ?? [])].filter(token => token.actorId);
        }
        return TargetingPredicates.tokensInRing(casterToken, candidates, reach.min, reach.max);
    }
}
