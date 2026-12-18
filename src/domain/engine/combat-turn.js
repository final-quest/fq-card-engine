import {isGeneratedCard} from "../constants.js";
import TradingCards, {DECK_TYPE, HAND_TYPE, PILE_TYPE} from "../trading/trading-cards.js";
import {actorsWithHand} from "../trading/card-stacks.js";
import {createWarning} from "../../core/utils/chat.utils.js";
import {socket} from "../../hook/integration/socketlib.hook.js";
import {deathSaveSkipsTurn} from "../../core/utils/enhanced-combat.utils.js";

/**
 * Action FQ déclenchée par les hooks Foundry pendant le changement d'état du combat : réinitialisation des
 * ressources (action, zèle, défausses, squelettes) au fil des rounds, pioche de
 * la main et des cartes innées, gestion de l'épuisement du deck et suppression des
 * effets expirés. La plupart des opérations ne s'exécutent que pour le premier
 * MJ actif afin d'éviter les doublons.
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class CombatTurn {
    /**
     * Supprime les effets temporaires expirés (durée restante ≤ 0) de l'acteur fourni.
     * Appelé au changement de tour avec l'acteur du combattant COURANT : la suppression
     * intervient ainsi au DÉBUT DU TOUR de l'acteur affecté (et non à la frontière de
     * round), en cohérence avec l'expiry natif `turnStart` de Foundry v14 — le cœur
     * calcule déjà `duration.remaining` ; on ne fait que déclencher la suppression au
     * bon moment, pour le bon acteur.
     *
     * @param {Actor} [actor] - L'acteur dont on purge les effets expirés (no-op si absent).
     *
     * @returns {Promise<void>}
     */
    static async deleteExpiredEffects(actor) {
        const expiredEffects = (actor?.appliedEffects ?? [])
            .filter((x) =>
                (x.isTemporary &&
                    x.duration.remaining != null &&
                    x.duration.remaining <= 0)
            );

        await Promise.all(expiredEffects.map((x) => x.delete()));
    }

    /**
     * Indique si l'utilisateur local est le premier MJ actif (celui qui doit
     * exécuter les opérations partagées). Avertit si aucun MJ n'est connecté.
     *
     * @returns {boolean} True si l'utilisateur local est le premier MJ actif.
     */
    static isLocalUserFirstActiveGM() {
        if (game.user == null || game.users == null || game.users.activeGM == null) {
            ui.notifications.warn(game.i18n.localize("FQCARDENGINE.GMMustBeConnected"));
            return false;
        }
        return game.userId === game.users.activeGM.id;
    }

    /**
     * Réinitialise les points d'action de chaque combattant à leur maximum.
     *
     * @param {object[]} combatants - Les combattants du combat.
     *
     * @returns {void}
     */
    static resetAction(combatants) {
        CombatTurn.#resetAttribute(combatants, "system.fq.action.value", actor => actor.system.fq.action?.max);
    }

    /**
     * Applique la même mise à jour d'attribut à l'acteur de chaque combattant.
     *
     * @param {object[]}                 combatants - Les combattants du combat.
     * @param {string}                   path       - Le chemin de l'attribut à mettre à jour.
     * @param {function(object): *}      valueFn    - La valeur à poser, calculée depuis l'acteur.
     *
     * @returns {void}
     */
    static #resetAttribute(combatants, path, valueFn) {
        combatants.forEach(combatant => {
            combatant.actor.update({[path]: valueFn(combatant.actor)});
        });
    }

    /**
     * Réinitialise le zèle de chaque combattant à sa valeur initiale.
     *
     * @param {object[]} combatants - Les combattants du combat.
     *
     * @returns {void}
     */
    static resetZeal(combatants) {
        CombatTurn.#resetAttribute(combatants, "system.fq.zeal.value", actor => actor.system.fq.zeal?.init);
    }

    /**
     * Remet à 0 le compteur de squelettes sacrifiés de chaque combattant.
     *
     * @param {object[]} combatants - Les combattants du combat.
     *
     * @returns {void}
     */
    static resetSacrificedMinion(combatants) {
        CombatTurn.#resetAttribute(combatants, "system.fq.minions.sacrificedMinion", () => 0);
    }

    /**
     * Rappelle toutes les cartes de tous les decks FQ (retour des cartes jouées),
     * supprime les cartes orphelines restantes, puis redistribue les cartes de
     * base. Réservé au premier MJ actif.
     *
     * @returns {Promise<void>}
     */
    static async resetCards() {
        if (CombatTurn.isLocalUserFirstActiveGM()) {
            for (const deck of game.cards
                .filter(c => c.system.fq.type === DECK_TYPE)) {
                await deck.recall({chatNotification: false});
            }
            await CombatTurn.deleteOrphanCards();
            await CombatTurn.deleteGeneratedDeckCards();
            CombatTurn.drawInnateCards();
        }
    }

    /**
     * Supprime des decks les cartes générées (flag `generated`) qui y ont été
     * recyclées en cours de combat par `TradingCards.recallCardsFromPiles` :
     * une carte générée est piochable le temps du combat mais ne survit pas au
     * nettoyage. À appeler APRÈS le `recall` des decks, pour que les copies
     * piochées soient d'abord revenues chez elles.
     *
     * @returns {Promise<void>}
     */
    static async deleteGeneratedDeckCards() {
        if (CombatTurn.isLocalUserFirstActiveGM()) {
            for (const deck of game.cards
                .filter(c => c.system.fq.type === DECK_TYPE)) {
                const generatedIds = [...(deck.cards ?? [])]
                    .filter(isGeneratedCard)
                    .map(c => c.id);
                if (generatedIds.length) {
                    // Nettoyage moteur : ces cartes n'appartiennent pas à la
                    // composition choisie par le joueur, elles sortent du deck
                    // même s'il est à son plancher (`fqAllowBelowMin`).
                    await deck.deleteEmbeddedDocuments("Card", generatedIds, {fqAllowBelowMin: true});
                }
            }
        }
    }

    /**
     * Supprime des mains et des piles les cartes sans deck d'origine
     *
     * @returns {Promise<void>}
     */
    static async deleteOrphanCards() {
        if (CombatTurn.isLocalUserFirstActiveGM()) {
            for (const stack of game.cards
                .filter(c => [HAND_TYPE, PILE_TYPE].includes(c.system.fq.type))) {
                const orphanIds = stack.cards
                    .filter(c => c.origin?.type !== "deck")
                    .map(c => c.id);
                if (orphanIds.length) {
                    await stack.deleteEmbeddedDocuments("Card", orphanIds);
                }
            }
        }
    }

    /**
     * Distribue à chaque ACTEUR pourvu d'une main, depuis son deck vers sa main,
     * les cartes innées (`isInnate`) non encore piochées. Réservé au premier MJ
     * actif.
     *
     * @returns {void}
     */
    static drawInnateCards() {
        if (CombatTurn.isLocalUserFirstActiveGM()) {
            actorsWithHand().forEach(actor => {
                const deck = TradingCards.getFirstDeck(actor.id, DECK_TYPE, false);
                const hand = TradingCards.getFirstDeck(actor.id, HAND_TYPE, false);
                if (deck && hand) {
                    const allInnateCardsNotDrawned = deck.cards.filter(c => c.system?.fq?.isInnate && !c.drawn).map(c => c.id);
                    if (allInnateCardsNotDrawned.length > 0) {
                        deck.pass(hand, allInnateCardsNotDrawned, {chatNotification: false});
                    }
                }
            });
        }

    }

    /**
     * L'utilisateur chargé de piocher pour un acteur : le premier JOUEUR
     * connecté qui le possède, ou rien — la pioche part alors chez le MJ.
     *
     * La pioche écrit dans des documents `Cards` : elle doit être menée par
     * quelqu'un qui en a le droit. C'est le propriétaire du PERSONNAGE qui le
     * désigne, jamais un personnage attitré d'utilisateur.
     *
     * @param {object} [actor] - L'acteur qui pioche.
     *
     * @returns {object|undefined} L'utilisateur joueur à faire piocher, ou undefined.
     */
    static drawingUserFor(actor) {
        return game.users?.find(u => u.active && !u.isGM && actor?.testUserPermission?.(u, "OWNER"));
    }

    /**
     * Fait piocher à chaque combattant pourvu d'un deck et d'une main sa main de
     * départ (nombre de cartes défini par `fq.cards.hand`). La pioche s'exécute
     * côté joueur propriétaire s'il est connecté, sinon côté MJ via socket.
     *
     * Le combattant fait foi, et non le personnage attitré d'un utilisateur : un
     * joueur qui mène plusieurs personnages les voit tous recevoir leur main.
     *
     * Un personnage déjà à terre à l'ouverture du combat ne reçoit pas de main : il
     * n'aura pas de tour à jouer tant qu'un jet de sauvegarde ne l'a pas remis
     * debout, et la pioche de début de tour lui est refusée pour la même raison.
     *
     * @param {object[]} combatants - Les combattants du combat.
     *
     * @returns {Promise<void>}
     */
    static async drawHand(combatants) {
        for (const combatant of combatants.filter(c => !deathSaveSkipsTurn(c.actor))) {
            const actor = combatant.actor;
            const deck = TradingCards.getFirstDeck(actor?.id, DECK_TYPE, false);
            const hand = TradingCards.getFirstDeck(actor?.id, HAND_TYPE, false);
            if (deck && hand) {
                await CombatTurn.drawCards(CombatTurn.drawingUserFor(actor), hand, deck,
                    actor.system.fq.cards.hand);
            }
        }
    }

    /**
     * Fait piocher `drawScore` cartes du deck vers la main. La pioche s'exécute
     * côté joueur s'il est connecté, sinon côté MJ via socket. Pur transfert de
     * cartes : aucune gestion d'épuisement ni d'avertissement.
     *
     * @param {object} [user]    - L'utilisateur joueur qui pioche ; absent, la pioche part chez le MJ.
     * @param {Cards}  hand      - La main de destination.
     * @param {Cards}  deck      - Le deck source.
     * @param {number} drawScore - Le nombre de cartes à piocher.
     *
     * @returns {Promise<void>}
     */
    static async drawCards(user, hand, deck, drawScore) {
        if (user?.active) {
            await socket.executeAsUser("drawCard", user.id, hand.id, deck.id, drawScore);
        } else {
            await socket.executeAsGM("drawCard", hand.id, deck.id, drawScore);
        }
    }

    /**
     * Fait piocher les cartes désignées (par id) du deck vers la main, en un seul
     * transfert. Même routage que `drawCards` : côté joueur s'il est connecté,
     * sinon côté MJ via socket.
     *
     * @param {object}   [user]  - L'utilisateur joueur qui pioche ; absent, la pioche part chez le MJ.
     * @param {Cards}    hand    - La main de destination.
     * @param {Cards}    deck    - Le deck source.
     * @param {string[]} cardIds - Les ids des cartes du deck à piocher.
     *
     * @returns {Promise<void>}
     */
    static async passCards(user, hand, deck, cardIds) {
        if (user?.active) {
            await socket.executeAsUser("passCards", user.id, hand.id, deck.id, cardIds);
        } else {
            await socket.executeAsGM("passCards", hand.id, deck.id, cardIds);
        }
    }

    /**
     * Fait piocher à un joueur `pickScore` cartes de son deck vers sa main en
     * début de tour, ou avertit si le score de pioche est nul.
     *
     * @param {object} [user]    - L'utilisateur joueur qui pioche ; absent, la pioche part chez le MJ.
     * @param {object} actor     - Le personnage qui pioche.
     * @param {Cards}  hand      - La main de destination.
     * @param {Cards}  deck      - Le deck source.
     * @param {number} pickScore - Le nombre de cartes à piocher.
     *
     * @returns {Promise<void>}
     */
    static async drawPick(user, actor, hand, deck, pickScore) {
        if (pickScore > 0) {
            await CombatTurn.drawCards(user, hand, deck, pickScore);
        } else {
            createWarning(game.i18n.localize("FQCARDENGINE.WarningMsgNoPickScore"), {actor});
        }
    }

    /**
     * Fait piocher `count` cartes du deck vers la main en gérant l'épuisement du
     * deck : tant qu'il reste assez de cartes disponibles, c'est une pioche
     * normale ; sinon la défausse est d'abord ramenée dans le deck
     * (cf. {@link TradingCards.recallCardsFromPiles}, alerte de remélange à tous
     * les clients), le tirage se complète avec les cartes recyclées et le
     * personnage paie la fatigue du remélange
     * (cf. {@link CombatTurn.applyDeckFatigue}). Source unique de la pioche pour le
     * début de tour ET pour les cartes qui font piocher : une carte ne doit jamais
     * échouer faute de cartes alors que la défausse est pleine.
     *
     * @param {object}        [user] - L'utilisateur joueur qui pioche ; absent, la pioche part chez le MJ.
     * @param {object}        actor - Le personnage qui pioche.
     * @param {Cards}         hand  - La main de destination.
     * @param {Cards}         deck  - Le deck source.
     * @param {number|string} count - Le nombre de cartes à piocher (le champ `draw`
     *                              d'une carte le donne en chaîne).
     *
     * @returns {Promise<number>} Le nombre de cartes effectivement piochées.
     */
    static async drawWithRecall(user, actor, hand, deck, count) {
        if (!actor || !hand || !deck) {
            return 0;
        }
        const score = Number(count);
        if (!Number.isFinite(score)) {
            createWarning(game.i18n.format("FQCARDENGINE.WarningMsgUnreadableDrawScore",
                {score: String(count)}), {actor, notify: true});
            return 0;
        }

        if (deck.availableCards.length > score) {
            await CombatTurn.drawPick(user, actor, hand, deck, score);
            return score > 0 ? score : 0;
        }
        const remainingIds = deck.availableCards.map(c => c.id);
        const recalled = await TradingCards.recallCardsFromPiles(deck);
        if (recalled > 0) {
            const fatigue = await CombatTurn.applyDeckFatigue(actor);
            socket.executeForEveryone("deckShuffledAlert", user?.id ?? game.userId, actor.name, fatigue);
        }
        const recycled = deck.availableCards.filter(c => !remainingIds.includes(c.id));
        const missing = score - remainingIds.length;
        const drawIds = remainingIds.concat(TradingCards.sampleCardIds(recycled, missing));
        if (drawIds.length > 0) {
            await CombatTurn.passCards(user, hand, deck, drawIds);
        }
        return drawIds.length;
    }

    /**
     * Applique la fatigue due au remélange de la défausse : le personnage gagne un
     * rang d'épuisement, puis subit des dégâts égaux à son niveau AUGMENTÉS DU CARRÉ
     * de ce nouveau rang. Le terme quadratique fait que le coût croît bien plus vite
     * que le nombre de remélanges — un deck assez fourni pour ne s'épuiser qu'une ou
     * deux fois par combat s'en tire à peu de frais, alors qu'un deck assez court
     * pour tourner en boucle devient intenable ; le terme de niveau maintient la
     * morsure à mesure que les points de vie grimpent. L'épuisement accumulé est
     * remis à zéro à la suppression du combat (hook `deleteCombat`).
     *
     * @param {object} actor - Le personnage qui a dû remélanger sa défausse.
     *
     * @returns {Promise<{level: number, damage: number}|null>} Le bilan à afficher
     *          au joueur (rang d'épuisement atteint et points de vie perdus), ou
     *          null si l'acteur n'expose pas d'attributs.
     */
    static async applyDeckFatigue(actor) {
        const attributes = actor?.system?.attributes;
        if (!attributes) {
            return null;
        }
        const fatigue = (Number(attributes.exhaustion) || 0) + 1;
        const characterLevel = Number(actor.system?.details?.level) || 1;
        const damage = characterLevel + (fatigue * fatigue);
        await actor.update({
            "system.attributes.exhaustion": fatigue,
            "system.attributes.hp.value": (Number(attributes.hp?.value) || 0) - damage
        });
        return {level: fatigue, damage};
    }
}
