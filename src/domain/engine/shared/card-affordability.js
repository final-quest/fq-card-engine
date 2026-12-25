import CardEffect from "./card-effect.js";
import ResourceHandler from "./resource-handler.js";
import DiscardCost from "./discard-cost.js";
import CardFqSystem from "../../system/cards/card-fq-system.mjs";
import Constants from "../../constants.js";

// Un coût tiré aux dés (« 1d4 », « 2d6 »…).
const DICE_PATTERN = /\d*d\d+/i;

/**
 * Verdict de COÛT d'une carte, rendu en silence pour l'affichage : ce que son
 * porteur ne peut pas payer, là, tout de suite. La main s'en sert pour griser
 * une carte impayable, comme elle grise déjà une carte jouée ce round.
 *
 * Le verdict porte sur les mêmes nombres que ceux du jeu : chaque choix est
 * résolu comme au jeu (bonus de caractéristiques, variables, données dérivées)
 * avant d'être confronté aux réserves de l'acteur COURANT — l'appelant se place
 * donc dans le contexte de l'acteur qui porte la carte (`ActorContext`).
 *
 * Il ne dit rien des autres raisons de refus — portée, cible, tour, conditions
 * de la carte : celles-là dépendent de ce que le joueur fera au moment de jouer.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class CardAffordability {

    /**
     * Le coût en défausse, seul à ne se lire sur aucune réserve : il se paie
     * en cartes de la main.
     */
    static DROP = "drop";

    /** Les coûts dont dépend le verdict. */
    static COST_FIELDS = Object.freeze(["hp", "action", "mana", "zeal", CardAffordability.DROP]);

    /**
     * Les coûts d'un choix qui sont tirés aux dés — écrits avec des dés, ou
     * avec une variable X/Y dont la valeur calculée en porte. Un tel coût ne se
     * juge pas d'avance : son verdict changerait d'un affichage à l'autre.
     *
     * @param {object} [choice] - Le choix (contenu) d'une carte, non résolu.
     *
     * @returns {string[]} Les champs de coût aléatoires du choix.
     */
    static randomCosts(choice) {
        const rolled = raw => DICE_PATTERN.test(String(raw ?? ""));
        return CardAffordability.COST_FIELDS.filter(field => {
            const raw = String(choice?.[field] ?? "");
            return rolled(raw)
                || (raw.includes("XXX") && rolled(choice?.xvalue))
                || (raw.includes("YYY") && rolled(choice?.yvalue));
        });
    }

    /**
     * Nomme ce qui manque à l'acteur courant pour payer UN choix d'une carte.
     *
     * Un choix à variable libre (X, Y saisis par le joueur) est jugé à sa valeur
     * MINIMALE : s'il est impayable là, il l'est pour toute valeur. Un coût
     * aléatoire n'est pas jugé ; les autres coûts du même choix le restent —
     * une carte qui coûte 6 points d'action et rapporte 1d2 de zèle est
     * impayable sans ces 6 points, quoi que donnent les dés.
     *
     * @param {object} choice - Le choix, non résolu.
     * @param {Card}   card   - La carte qui le porte (sa main compte pour le coût en défausse).
     *
     * @returns {?string} Le coût impayable — `hp`, `action`, `mana`, `zeal` ou `drop` —, ou null.
     */
    static missingCostOfChoice(choice, card) {
        const {hasVariables} = CardFqSystem.choiceVariables(choice);
        const bounds = hasVariables ? CardEffect.chosenXYBounds(choice) : null;
        const resolved = CardEffect.resolveForSilentCheck(choice, {
            hasVariables, xValue: bounds?.x.min, yValue: bounds?.y.min
        });
        CardAffordability.randomCosts(choice).forEach(field => delete resolved[field]);
        return ResourceHandler.missingResource(resolved, Constants.actorCurrent)
            ?? (DiscardCost.canPay(resolved, card) ? null : CardAffordability.DROP);
    }

    /**
     * Nomme ce qui manque à l'acteur courant pour payer une carte. Une carte à
     * plusieurs choix n'est impayable que si AUCUN de ses choix n'est payable ;
     * ce qui manque est alors ce qui manque à son premier choix, celui que la
     * main affiche.
     *
     * Ne lève jamais : ce verdict habille un affichage, et une carte dont un
     * coût ne se laisse pas lire reste simplement non jugée.
     *
     * @param {Card} [card] - La carte.
     *
     * @returns {?string} Le coût impayable — `hp`, `action`, `mana`, `zeal` ou `drop` —, ou null si la carte est payable ou non jugée.
     */
    static missingCost(card) {
        const choices = card?.system?.fq?.choices ?? [];
        let missing = null;
        try {
            for (const choice of choices) {
                const lacking = CardAffordability.missingCostOfChoice(choice, card);
                if (!lacking) {
                    return null;
                }
                missing ??= lacking;
            }
        } catch (error) {
            console.error("fq-card-engine | Coût de la carte illisible, carte non jugée", error);
            return null;
        }
        return missing;
    }
}
