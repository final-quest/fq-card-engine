import DiscardCost from "./shared/discard-cost.js";
import ResourceHandler from "./shared/resource-handler.js";
import PlayCard from "./play-card.js";
import TradingCards, {PILE_TYPE} from "../trading/trading-cards.js";
import {stackActor} from "../trading/card-stacks.js";
import {createInfo, createWarning} from "../../core/utils/chat.utils.js";
import DiscardJournal from "./shared/discard-journal.js";

/**
 * Clé du réglage de monde qui active la fonctionnalité. Exportée pour que
 * `config/register-settings.js` et la lecture ci-dessous partagent la même
 * chaîne — comme `OPPORTUNITY_ATTACK_SETTING` pour les attaques d'opportunité.
 * @type {string}
 */
export const DISCARD_FOR_ACTION_SETTING = "DiscardForAction";

/**
 * Le nombre de points d'action rendus par une carte sacrifiée.
 * @type {number}
 */
const ACTION_GAIN = 1;

/**
 * Cartes en cours de sacrifice sur CE client, par id : le geste ouvre une
 * animation avant d'écrire quoi que ce soit, et la carte reste cliquable
 * pendant ce temps. Sans ce verrou, deux clics rapprochés sacrifieraient la même
 * carte deux fois et rendraient deux points d'action pour une seule carte.
 * @type {Set<string>}
 */
const inFlight = new Set();

/**
 * Sacrifice d'une carte de la main contre un point d'action : le joueur se
 * débarrasse d'une carte dont il ne veut pas et y gagne de quoi en jouer une
 * autre. Réglage de monde (`DiscardForAction`), désactivé par défaut : la
 * fonctionnalité change l'économie d'un tour, elle doit être un choix explicite
 * du MJ.
 *
 * Le geste n'est ouvert qu'À SON TOUR en combat, comme le jeu d'une carte
 * (cf. {@link ResourceHandler.validateUseSpellInTurn}) : un point d'action ne
 * se thésaurise pas hors tour. Les cartes qu'il accepte sont exactement celles
 * qu'un coût en défausse accepte (cf. {@link DiscardCost.isDiscardable}) : ni
 * carte éphémère, ni carte déjà jouée pour le round.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class DiscardForAction {
    /**
     * Indique si le MJ a ouvert le sacrifice de cartes dans ce monde.
     *
     * @returns {boolean} True si le réglage de monde est actif.
     */
    static get isEnabled() {
        return game.settings?.get(globalThis.FqCardEngineModule?.moduleName,
            DISCARD_FOR_ACTION_SETTING) === true;
    }

    /**
     * Verdict PUBLIANT du sacrifice : droits sur la main, tour de combat du
     * porteur, et carte réellement défaussable. Chaque refus est annoncé à son
     * auteur — c'est un geste de joueur, il ne doit jamais échouer en silence.
     *
     * @param {Cards} hand - La main dont la carte sort.
     * @param {Card}  card - La carte sacrifiée.
     *
     * @returns {boolean} True si le sacrifice peut avoir lieu.
     */
    static verify(hand, card) {
        const actor = stackActor(hand);
        if (!hand || !card || !actor) {
            return false;
        }
        if (hand.permission !== CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER) {
            ui.notifications.warn(game.i18n.localize("FQCARDENGINE.NoPermission"));
            return false;
        }
        if (!ResourceHandler.validateUseSpellInTurn(actor)) {
            return false;
        }
        if (!DiscardCost.isDiscardable(card)) {
            createWarning(game.i18n.localize("FQCARDENGINE.WarningMsgCantSacrificeCard"), {actor});
            return false;
        }
        return !inFlight.has(card.id);
    }

    /**
     * Sacrifie la carte : la transfère à la pile de défausse de SON porteur —
     * celui de la main, jamais l'utilisateur qui clique — puis lui rend un point
     * d'action et l'annonce au fil.
     *
     * Le point d'action est rendu APRÈS le transfert : une erreur de transfert
     * (droits, document disparu) laisse alors l'acteur inchangé plutôt que payé
     * pour une carte qu'il a toujours en main. La carte sacrifiée est consignée
     * au journal des défausses (cf. {@link DiscardJournal}).
     *
     * @param {Cards} hand - La main dont la carte sort.
     * @param {Card}  card - La carte sacrifiée.
     *
     * @returns {Promise<boolean>} True si la carte a bien été défaussée.
     */
    static async discard(hand, card) {
        const actor = stackActor(hand);
        // La pile manquante est annoncée par la résolution elle-même : le
        // geste n'a pas d'autre recours que de prévenir son auteur.
        const to = TradingCards.getFirstDeck(actor?.id, PILE_TYPE);
        if (!to) {
            return false;
        }
        inFlight.add(card.id);
        try {
            await PlayCard.transferToPile(hand, to, card, {});
            // Le transfert emporte la carte hors de la main : elle n'y est plus,
            // le sacrifice est consommé.
            if (hand.cards?.get?.(card.id)) {
                return false;
            }
            ResourceHandler.consumeResources({action: ACTION_GAIN}, actor);
            createInfo(game.i18n.format("FQCARDENGINE.InfoMsgCardSacrificedForAction", {
                name: game.i18n.localize(card.name), count: ACTION_GAIN
            }), {actor});
            await DiscardJournal.report(actor?.id, [card], DiscardJournal.CAUSE.ACTION);
            return true;
        } finally {
            inFlight.delete(card.id);
        }
    }
}
