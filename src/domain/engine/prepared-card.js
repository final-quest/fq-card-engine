import Constants, {PREPARED_COLOR, PREPARED_FLAG, preparationOf} from "../constants.js";
import CardCondition from "./shared/card-condition.js";
import CardEffect from "./shared/card-effect.js";
import CardFqSystem from "../system/cards/card-fq-system.mjs";
import ResourceHandler from "./shared/resource-handler.js";
import DiscardCost from "./shared/discard-cost.js";
import TradingCards, {HAND_TYPE, PILE_TYPE} from "../trading/trading-cards.js";
import ObjectUtils from "../../core/utils/object.utils.js";
import {createStatus} from "../../core/utils/chat.utils.js";
import {invokePlayPipeline} from "./shared/card-replay.js";
import ActorContext from "../actor-context.js";
import ReactiveTargets from "./reaction/reactive-targets.js";

/**
 * Cartes réactives préparées : à son propre tour, un joueur ne peut pas jouer
 * une carte réactive (règle inchangée) — il la PRÉPARE. La carte reste en main,
 * marquée, et le moteur la joue seul dès que ses conditions sont réunies hors
 * de son tour, au moment même où le halo orange se serait allumé.
 *
 * Le déclenchement s'appuie donc sur les MÊMES conditions que la mise en
 * évidence de la main (`CardCondition.isReactiveReady`). Aux conditions de
 * carte s'ajoutent, en évaluation SILENCIEUSE, les gardes qui feraient échouer le jeu — coût des ressources et
 * ciblage — afin qu'une carte préparée attende son heure au lieu d'échouer
 * bruyamment à chaque événement de combat.
 *
 * Les cibles ne sont PAS celles que le joueur a sélectionnées : la carte se
 * déclenche hors de tout geste de sa part, et le moteur choisit lui-même sur qui
 * elle se joue ({@link ReactiveTargets}), en jugeant chaque candidat avec ce
 * même verdict. Le jeu entier se mène ensuite sur ces cibles-là
 * (`Constants.withTargets`), sans toucher à la sélection du joueur.
 *
 * Le jeu s'exécute sur le client d'un propriétaire du PORTEUR et emprunte le
 * chemin commun à toutes les cartes (`playValidatedCard`), appelé via la façade
 * globale pour ne pas fermer le cycle `engine` → `interface`. Il y entre marqué
 * `triggered` : personne ne joue cette carte de sa main, et c'est à toute la
 * table qu'elle s'annonce (cf. `ReactiveAnnounce`).
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class PreparedCard {

    /**
     * Verrou de déclenchement : le jeu d'une carte est asynchrone (dés, effets,
     * transferts) alors que les événements de combat qui déclenchent l'examen
     * arrivent en rafale. Sans ce verrou, une même carte serait jouée deux fois
     * avant que son drapeau ne soit retiré.
     * @type {boolean}
     */
    static triggering = false;

    /**
     * Indique si un choix peut être préparé : il doit être réactif, et son
     * ciblage doit se passer de toute acquisition au moment du jeu. Les zones
     * (pose interactive), les ciblages « Adjacent » et « Combat » (acquisition
     * qui écrase les cibles du joueur) sont donc exclus : leur déclenchement
     * automatique manipulerait le canvas ou les cibles hors de tout geste du
     * joueur. Un choix préparé se joue sur les cibles que le moteur lui choisit
     * au déclenchement (voir `ReactiveTargets`).
     *
     * @param {object} [choice] - Le choix (contenu) d'une carte.
     *
     * @returns {boolean} True si le choix peut être préparé.
     */
    static isPreparable(choice) {
        if (!choice?.reactive) {
            return false;
        }
        const targetType = choice.targetType ?? CardFqSystem.TARGET_TYPE_DEFAULT;
        return targetType === CardFqSystem.TARGET_TYPE_DEFAULT
            || targetType === CardFqSystem.TARGET_TYPE_SKELETON;
    }

    /**
     * Indique si l'on est dans la situation où un acteur PRÉPARE une carte au
     * lieu de la jouer : un combat est en cours et c'est son tour — le seul
     * moment où une carte réactive est refusée au jeu.
     *
     * @param {object} [actor=Constants.actorCurrent] - L'acteur considéré.
     *
     * @returns {boolean} True si c'est le tour de cet acteur.
     */
    static isOwnTurn(actor = Constants.actorCurrent) {
        return !!game.combat && !!actor?.id && game.combat.combatant?.actor?.id === actor.id;
    }

    /**
     * Retourne l'instantané de préparation d'une carte, ou undefined.
     *
     * @param {Card} [card] - La carte.
     *
     * @returns {object|undefined} L'instantané `{fd, toId}` de la préparation.
     */
    static getPreparation(card) {
        return preparationOf(card);
    }

    /**
     * Indique si une carte est préparée.
     *
     * @param {Card} [card] - La carte.
     *
     * @returns {boolean} True si la carte porte une préparation.
     */
    static isPrepared(card) {
        return !!PreparedCard.getPreparation(card);
    }

    /**
     * Prépare une carte : mémorise sur elle le choix retenu, les variables X/Y
     * saisies et la défausse cible. Aucune ressource n'est prélevée — le coût se
     * paie au déclenchement, par le pipeline de jeu, comme pour n'importe quelle
     * carte.
     *
     * @param {Card}   card - La carte à préparer.
     * @param {object} fd   - Les données du formulaire du dialogue (XXX, YYY, nameContent, down…).
     * @param {Cards}  to   - La pile de défausse cible retenue.
     *
     * @returns {Promise<void>}
     */
    static async prepare(card, fd, to) {
        await card.setFlag(globalThis.FqCardEngineModule.moduleName, PREPARED_FLAG, {
            fd: {...fd}, toId: to?.id ?? null
        });
        // Le joueur n'aura plus la main au déclenchement : le message lui dit
        // dès maintenant sur qui la carte se jouera.
        const choices = card.system?.fq?.choices ?? [];
        const choice = choices.find(cc => cc.name === fd?.nameContent) ?? choices[0];
        const hintKey = ReactiveTargets.hintKey(choice);
        const message = game.i18n.format("FQCARDENGINE.InfoMsgCardPrepared", {cardName: game.i18n.localize(card.name)});
        createStatus(hintKey ? `${message}. ${game.i18n.localize(hintKey)}` : message,
            {actor: Constants.actorCurrent, color: PREPARED_COLOR});
    }

    /**
     * Annule la préparation d'une carte. Sans effet si la carte n'est pas
     * préparée.
     *
     * @param {Card} card - La carte concernée.
     *
     * @returns {Promise<void>}
     */
    static async cancel(card) {
        if (!PreparedCard.isPrepared(card)) {
            return;
        }
        await card.unsetFlag(globalThis.FqCardEngineModule.moduleName, PREPARED_FLAG);
    }

    /**
     * Examine les cartes préparées de CHAQUE acteur jouable et joue celles dont
     * les conditions sont réunies. Ne fait RIEN pour un acteur pendant son
     * propre tour : une carte réactive ne s'y déclenche jamais, et aucune
     * condition n'y est même évaluée.
     *
     * @returns {Promise<void>}
     */
    static async triggerPreparedCards() {
        if (PreparedCard.triggering || !game.combat) {
            return;
        }
        PreparedCard.triggering = true;
        try {
            // Chaque acteur jouable est examiné pour lui-même : celui qui tient
            // plusieurs mains a des cartes armées dans chacune, et une carte
            // réactive ne se déclenche jamais pendant le tour de SON porteur.
            for (const actor of ActorContext.playableActors()) {
                if (!ActorContext.actsLocally(actor) || PreparedCard.isOwnTurn(actor)) {
                    continue;
                }
                const hand = TradingCards.getFirstDeck(actor.id, HAND_TYPE, false);
                if (!hand) {
                    continue;
                }
                await ActorContext.runAs(actor, async () => {
                    for (const card of [...hand.cards]) {
                        if (PreparedCard.isPrepared(card)) {
                            await PreparedCard.#triggerCard(card, hand);
                        }
                    }
                });
            }
        } finally {
            PreparedCard.triggering = false;
        }
    }

    /**
     * Joue une carte préparée si son heure est venue. La préparation est retirée
     * AVANT le jeu : une garde tardive du pipeline ne doit pas laisser la carte
     * armée, sous peine de rejouer le même échec à chaque événement de combat.
     * Le joueur reste libre de la préparer à nouveau.
     *
     * @param {Card}  card - La carte préparée.
     * @param {Cards} hand - La main du porteur.
     *
     * @returns {Promise<void>}
     */
    static async #triggerCard(card, hand) {
        const preparation = PreparedCard.getPreparation(card);
        const fd = preparation.fd ?? {};
        const initCardContents = card.system.fq?.choices ?? [];
        const choiceIndex = Math.max(0, initCardContents.findIndex(cc => cc.name === fd.nameContent));
        const choice = initCardContents[choiceIndex];

        // La carte a changé depuis sa préparation (choix renommé, réactivité
        // retirée) : la préparation ne veut plus rien dire.
        if (!PreparedCard.isPreparable(choice)) {
            return PreparedCard.cancel(card);
        }
        if (CardFqSystem.isPlayedThisRound(choice)) {
            return;
        }

        const cardContents = ObjectUtils.deepCopy(initCardContents);
        const cardContent = cardContents[choiceIndex];
        const {hasVariables} = CardFqSystem.choiceVariables(initCardContents[0]);
        const targets = ReactiveTargets.choose(choice, Constants.actorCurrent, () =>
            CardCondition.isReactiveReady(choice, card, {xValue: fd.XXX ?? 1, yValue: fd.YYY ?? 1})
            && PreparedCard.canPlayNow(cardContent, fd, hasVariables, card));
        if (!targets) {
            return;
        }

        const to = game.cards.get(preparation.toId) ?? TradingCards.getFirstDeck(Constants.myId, PILE_TYPE, false);
        if (!to) {
            return;
        }

        await PreparedCard.cancel(card);
        // Une garde du pipeline (bornes X/Y, sbires…) laisse simplement la
        // préparation retombée : le joueur est averti et peut la refaire
        // (voir `invokePlayPipeline`). `triggered` dit au jeu que la carte part
        // d'elle-même : elle se révèle à la table au lieu de s'envoler de la main.
        await Constants.withTargets(targets, () => invokePlayPipeline(to, {...fd, to: to.id, triggered: true},
            cardContent, {cardContents, hasVariables, initCardContents, currentCards: hand, card}));
    }

    /**
     * Verdict SILENCIEUX de jouabilité immédiate d'un choix préparé : coût des
     * ressources et ciblage, évalués sur une copie résolue comme au jeu (bonus
     * de caractéristiques, variables X/Y, données dérivées) pour porter sur les
     * mêmes nombres que ceux qui seront prélevés. Aucun message n'est publié :
     * ce verdict est rendu à chaque événement de combat.
     *
     * @param {object}  cardContent  - Le choix préparé, non résolu (copie de travail).
     * @param {object}  fd           - L'instantané du formulaire de la préparation.
     * @param {boolean} hasVariables - True si la carte porte des variables X/Y libres.
     * @param {Card}    card         - La carte préparée (main du porteur, coût en défausse).
     *
     * @returns {boolean} True si la carte peut être jouée à cet instant.
     */
    static canPlayNow(cardContent, fd, hasVariables, card) {
        const resolved = CardEffect.resolveForSilentCheck(cardContent, {hasVariables, xValue: fd.XXX, yValue: fd.YYY});

        if (!ResourceHandler.checkResources(resolved, Constants.actorCurrent, {silent: true})
            || !DiscardCost.verify(resolved, card, {silent: true})) {
            return false;
        }
        // Même garde de ciblage que `playValidatedCard`, au même endroit du
        // raisonnement : sans portée déclarée, la carte ne contrôle pas ses cibles.
        if (!resolved.minReach && !resolved.maxReach) {
            return true;
        }
        const {verdict} = ResourceHandler.evaluateTargeting(
            Constants.actorCurrent, resolved.nbTargets, resolved.minReach, resolved.maxReach, resolved.targetType);
        return verdict === ResourceHandler.TARGETING_VERDICT.OK;
    }
}
