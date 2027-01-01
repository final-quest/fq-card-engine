import CardEffect from "./card-effect.js";
import ResourceHandler from "./resource-handler.js";
import DiscardCost from "./discard-cost.js";
import CardFqSystem from "../../system/cards/card-fq-system.mjs";
import Constants from "../../constants.js";

// Un coût tiré aux dés (« 1d4 », « 2d6 »…).
const DICE_PATTERN = /\d*d\d+/i;

/**
 * Ce qui manque pour payer, dit en clair : champ du coût impayable vers clé de
 * localisation. Partagé par tout ce qui se grise faute de réserve — une carte
 * de la main, un bouton d'attaque à l'arme.
 * @type {Readonly<Object<string, string>>}
 */
export const MISSING_COST_KEYS = Object.freeze({
    hp: "FQCARDENGINE.CardUnplayableHp",
    action: "FQCARDENGINE.CardUnplayableAction",
    mana: "FQCARDENGINE.CardUnplayableMana",
    zeal: "FQCARDENGINE.CardUnplayableZeal",
    drop: "FQCARDENGINE.CardUnplayableDrop"
});

/**
 * Verdict de COÛT d'une carte, rendu en silence pour l'affichage : ce que son
 * porteur ne peut pas payer, là, tout de suite. La main s'en sert pour griser
 * une carte impayable, comme elle grise déjà une carte jouée ce round.
 *
 * Il dit aussi qu'un porteur à terre — 0 point de vie, la réserve qui les
 * commande toutes — ne peut plus rien jouer, hors la carte qui le relève.
 *
 * Le verdict porte sur les mêmes nombres que ceux du jeu : chaque choix est
 * résolu comme au jeu (bonus de caractéristiques, variables, données dérivées)
 * avant d'être confronté aux réserves de l'acteur COURANT — l'appelant se place
 * donc dans le contexte de l'acteur qui porte la carte (`ActorContext`).
 *
 * Il ne dit rien des autres raisons de refus — portée, cible, tour, conditions
 * de la carte : celles-là dépendent de ce que le joueur fera au moment de jouer.
 *
 * Il sait aussi dire ce que le jeu d'une carte DÉPLACERAIT dans les réserves
 * de son porteur ({@link CardAffordability.costPreview}) : de quoi le lui
 * montrer avant qu'il ne joue.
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

    /** Les réserves dont l'aperçu de coût montre le mouvement, dans leur ordre d'affichage. */
    static RESERVE_FIELDS = Object.freeze(["action", "mana", "zeal"]);

    /** Mouvement d'un montant connu d'avance. */
    static FIXED = "fixed";

    /** Mouvement tiré aux dés : son montant ne se connaît qu'au jeu. */
    static ROLLED = "rolled";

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
     * Résout un choix comme au jeu, ses variables libres à leur valeur minimale.
     *
     * @param {object} choice - Le choix, non résolu.
     *
     * @returns {object} Une copie résolue du choix ; l'original reste intact.
     */
    static #resolveAtMinimum(choice) {
        const {hasVariables} = CardFqSystem.choiceVariables(choice);
        const bounds = hasVariables ? CardEffect.chosenXYBounds(choice) : null;
        return CardEffect.resolveForSilentCheck(choice, {
            hasVariables, xValue: bounds?.x.min, yValue: bounds?.y.min
        });
    }

    /**
     * Indique si l'acteur courant est à terre (0 point de vie) sans que la
     * carte puisse le relever : le jeu de n'importe lequel de ses choix serait
     * refusé (cf. {@link CardEffect.blockedByDown}). Seule y échappe la carte
     * dont un choix, réactif, rend des points de vie à son porteur.
     *
     * Ne lève jamais : à terre, une carte dont un choix ne se laisse pas lire
     * reste hors jeu comme les autres.
     *
     * @param {Card} [card] - La carte.
     *
     * @returns {boolean} True si la carte est hors jeu parce que son porteur est à terre.
     */
    static blockedByDown(card) {
        if (!ResourceHandler.isDown(Constants.actorCurrent)) {
            return false;
        }
        try {
            return !(card?.system?.fq?.choices ?? [])
                .some(choice => CardEffect.liftsCarrier(CardAffordability.#resolveAtMinimum(choice)));
        } catch (error) {
            console.error("fq-card-engine | Choix de la carte illisible, carte tenue pour hors jeu", error);
            return true;
        }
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
        const resolved = CardAffordability.#resolveAtMinimum(choice);
        CardAffordability.randomCosts(choice).forEach(field => delete resolved[field]);
        return ResourceHandler.missingResource(resolved, Constants.actorCurrent)
            ?? (DiscardCost.canPay(resolved, card) ? null : CardAffordability.DROP);
    }

    /**
     * Ce que le jeu d'une carte déplacerait dans les réserves de l'acteur
     * courant — points d'action, de mana, de zèle : une dépense (signe négatif)
     * ou un gain. Porte sur le PREMIER choix de la carte, celui que la main
     * affiche, résolu comme au jeu.
     *
     * Un montant ne se chiffre que s'il est connu d'avance (`kind` :
     * {@link CardAffordability.FIXED}). Tiré aux dés, il est
     * {@link CardAffordability.ROLLED} ; dépendant d'une variable que le joueur
     * saisira au moment de jouer, son `kind` est le nom de cette variable —
     * « X » ou « Y ». Le signe d'un tel mouvement est celui qu'écrit la carte.
     *
     * `missing` nomme la réserve que ce choix ne peut pas payer (cf.
     * {@link CardAffordability.missingCostOfChoice}), ou vaut null.
     *
     * Ne lève jamais : cet aperçu habille un affichage, et une carte dont un
     * coût ne se laisse pas lire n'en a simplement pas.
     *
     * @param {Card} [card] - La carte.
     *
     * @returns {?{moves: {field: string, kind: string, sign: number, amount: number}[], missing: ?string}}
     *     Les réserves qui bougeraient, ou null si aucune ne bouge.
     */
    static costPreview(card) {
        const choice = card?.system?.fq?.choices?.[0];
        if (!choice) {
            return null;
        }
        try {
            const resolved = CardAffordability.#resolveAtMinimum(choice);
            const amounts = ResourceHandler.poolAmounts(resolved) ?? {};
            const rolled = CardAffordability.randomCosts(choice);
            const {hasXVariable, hasYVariable} = CardFqSystem.choiceVariables(choice);
            const moves = [];
            for (const field of CardAffordability.RESERVE_FIELDS) {
                const raw = String(choice[field] ?? "");
                let kind = CardAffordability.FIXED;
                if (rolled.includes(field)) {
                    kind = CardAffordability.ROLLED;
                } else if (hasXVariable && raw.includes("XXX")) {
                    kind = "X";
                } else if (hasYVariable && raw.includes("YYY")) {
                    kind = "Y";
                }
                const amount = kind === CardAffordability.FIXED ? (amounts[field] ?? 0) : 0;
                if (kind === CardAffordability.FIXED && !amount) {
                    continue;
                }
                const written = raw.trim().startsWith("-") ? -1 : 1;
                moves.push({field, kind, amount, sign: kind === CardAffordability.FIXED ? Math.sign(amount) : written});
            }
            return moves.length ? {moves, missing: CardAffordability.missingCostOfChoice(choice, card)} : null;
        } catch (error) {
            console.error("fq-card-engine | Coût de la carte illisible, aucun aperçu", error);
            return null;
        }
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
