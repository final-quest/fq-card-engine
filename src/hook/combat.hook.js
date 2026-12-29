import {OriginFQEffectLabel} from "../domain/constants.js";
import TradingCards, {DECK_TYPE, HAND_TYPE} from "../domain/trading/trading-cards.js";
import CombatTurn from "../domain/engine/combat-turn.js";
import AutoCard from "../domain/engine/auto-card.js";
import {COMBATANT_FALLEN_HOOK, deathSaveSkipsTurn} from "../core/utils/enhanced-combat.utils.js";
import Damage from "../domain/engine/roll/damage.js";
import Minion from "../domain/engine/shared/minion.js";
import SummonedCreature from "../domain/engine/shared/summoned-creature.js";
import ZoneWall from "../domain/engine/shared/zone-wall.js";
import TickSources from "../domain/engine/shared/tick-sources.js";
import Fx from "../domain/engine/shared/fx.js";
import ResourceHandler from "../domain/engine/shared/resource-handler.js";

Hooks.on("deleteCombat", async function (combat, _delta) {
    if (CombatTurn.isLocalUserFirstActiveGM()) {
        // Filet pour les fantômes que la fin de leur tour n'a pas emportés : celui
        // créé dans le dernier tour du combat, ou celui dont le tour n'est jamais
        // venu. Aucun ne doit survivre au combat qui l'a vu naître.
        await Minion.dismissAllGhosts(combat);
        // Les créatures invoquées pendant le combat le quittent avec lui.
        await SummonedCreature.dismissAll(combat);
        // Un ouvrage éphémère ne survit pas non plus au combat qui l'a vu naître.
        await ZoneWall.expireWalls(combat, {all: true});
        await CombatTurn.resetCards();
        combat.combatants.forEach(combatant => {
            if (!combatant.actor) return;
            combatant.actor.update({"system.attributes.exhaustion": 0});
            if (combatant.actor.effects && combatant.actor.effects.size > 0) {
                // Un effet déjà expiré est retiré par dnd5e lui-même à la sortie du
                // combat (`_onExit`) : le supprimer ici aussi le ferait supprimer deux fois.
                combatant.actor.effects.filter(
                    effect => effect.origin === OriginFQEffectLabel && !effect.duration?.expired
                ).forEach(effect => {
                    effect.delete();
                });
            }
        });
    }
});

// Une créature invoquée par un combattant entre dans son combat, juste après
// lui. Un seul client l'inscrit : le premier MJ actif, qui seul le peut à coup sûr.
Hooks.on("createToken", (token) => {
    if (SummonedCreature.isSummoned(token) && game.users?.activeGM?.id === game.userId) {
        SummonedCreature.enrol(token);
    }
});

/**
 * Chute d'un PNJ ou d'un sbire à 0 point de vie, signalée par fq-enhanced-combat
 * à l'instant où il l'annonce : le moteur l'habille pendant le temps de lecture
 * qui précède le retrait du combattant. Le jeton ne s'efface que s'il va quitter
 * la scène — le corps d'un PNJ que le MJ garde reste visible.
 *
 * Aucun garde de MJ ici : le hook ne tire que chez le client qui résout la
 * chute, et `Fx.playDefeat` diffuse lui-même ce qu'il joue.
 */
Hooks.on(COMBATANT_FALLEN_HOOK, function ({token, minion, deleteToken} = {}) {
    // Volontairement non attendu : l'habillage accompagne la chute, sans la retarder.
    Fx.playDefeat(token, {minion, vanish: deleteToken});
});

/**
 * Dissipation d'un fantôme : il quitte la scène dans l'instant — c'est la règle
 * du tour qu'on lui a volé — et sa fumée se joue donc à la place qu'il laisse,
 * sans fondu. Un fantôme tombé à 0 point de vie a déjà été habillé par sa
 * chute ; `Fx.playDefeat` ne le rejoue pas.
 *
 * `preDeleteToken` ne tire que chez le client qui demande la suppression, alors
 * que le jeton est encore sur le canvas : l'habillage n'est joué qu'une fois, et
 * il sait encore où.
 */
Hooks.on("preDeleteToken", function (tokenDocument) {
    if (Minion.isGhostToken(tokenDocument)) {
        Fx.playDefeat(tokenDocument, {minion: true});
    }
});

Hooks.on("createCombat", function (_data, _delta) {
    CombatTurn.resetCards();
});

Hooks.on("userConnected", function (_user, _connected) {
    CombatTurn.drawInnateCards();
});

/**
 * combatTurnChange : A hook event which fires when the turn order of a Combat encounter is progressed. This event fires
 * on all clients after the database update has occurred for the Combat.
 *
 * combat: Combat
 * The Combat encounter for which the turn order has changed
 *
 * prior: CombatHistoryData
 * The prior turn state
 *
 * current: CombatHistoryData
 * The new turn state
 */
Hooks.on("combatTurnChange", async function (combat, prior, _current) {
    if (combat.round < combat.previous?.round || (combat.round === combat.previous?.round && combat.turn < combat.previous?.turn)) {
        // Si on revient en arrière il ne se passe rien
        return;
    }
    const combatants = [...combat.combatants];
    if (combatants.find(c => !c.actor)) {
        ui.notifications.warn("FQCARDENGINE.WarningCombattantsWithNoActor", {localize: true});
    }
    if (CombatTurn.isLocalUserFirstActiveGM()) {
        // Le fantôme ne survit pas au tour qu'on lui a volé : sa copie quitte la
        // scène dès que son tour s'achève. Dissipé AVANT tout le reste — un fantôme
        // encore en jeu fausserait les réinitialisations de ressources du tour qui
        // commence comme les plafonds d'invocation de son invocateur.
        await Minion.dismissGhostOfTurn(prior?.tokenId ?? combat.previous?.tokenId, combat);
        // Les ouvrages éphémères (Mur de givre…) fondent au début du tour de leur
        // lanceur, une fois leur durée écoulée.
        await ZoneWall.expireWalls(combat);
        // Suppression des effets expirés de l'acteur dont le tour COMMENCE (combattant
        // courant) : l'effet disparaît au début du tour de l'acteur affecté, pas au round.
        if (combat.current.round !== combat.previous.round) { // It's a new round
            CombatTurn.resetAction(combatants);
            if (combat.previous.round === 0) { // It's the first round
                CombatTurn.resetZeal(combatants);
                await CombatTurn.drawHand(combatants);
                CombatTurn.resetSacrificedMinion(combatants);
            }
        }
        const actor = combat.combatant?.actor;
        if (combat.previous.round !== 0 && actor?.system?.fq.bonus.dot) {
            // Formule typée : chaque élément passe par les résistances de l'acteur.
            const dot = await Damage.damageOverTime(actor);
            if (dot) {
                const before = actor.system.attributes.hp.value;
                const element = TickSources.leadingElement(actor);
                // Les options disent à qui revient ce tic : il tombe au tour du
                // porteur, pas à celui du lanceur.
                await actor.update({"system.attributes.hp.value": before - dot},
                    TickSources.updateOptions(actor));
                // L'habillage suit ce qui a VRAIMENT bougé, et non la formule : un
                // soin sur un porteur déjà au maximum, un poison sur un porteur
                // déjà à terre ne changent rien, et ne font donc ni son ni image.
                // Volontairement non attendu : il accompagne le tour, sans le retarder.
                const moved = actor.system.attributes.hp.value - before;
                if (moved) {
                    Fx.playTick(combat.combatant?.token, {element, heal: moved > 0});
                }
            }
        }
        // Début de tour à 0 point de vie : fq-enhanced-combat résout le jet de
        // sauvegarde, la dissipation d'un sbire ou la sortie d'un PNJ. Le moteur ne
        // fait que constater que ce tour ne lui appartient pas.
        const turnConsumed = deathSaveSkipsTurn(actor);
        if (!turnConsumed && combat.previous.round !== 0 && actor) {
            // Un personnage ne porte qu'une main, une pile et un deck (FQ) : c'est
            // leur existence, et non un utilisateur attitré, qui dit que ce tour
            // est celui d'un personnage joué aux cartes.
            const deck = TradingCards.getFirstDeck(actor.id, DECK_TYPE, false);
            const hand = TradingCards.getFirstDeck(actor.id, HAND_TYPE, false);

            if (deck && hand) {
                CombatTurn.resetSacrificedMinion(combatants);
                // Un porteur à terre ne pioche pas, que fq-enhanced-combat prenne
                // ou non son tour en charge : il ne pourrait rien jouer de sa main.
                if (actor.system.fq.cards?.pick && !ResourceHandler.isDown(actor)) {
                    await CombatTurn.drawWithRecall(CombatTurn.drawingUserFor(actor), actor, hand, deck,
                        actor.system.fq.cards.pick);
                }
            }
        }
        await CombatTurn.deleteExpiredEffects(combat.combatant?.actor);
    }

    // Cartes automatiques : hors du bloc MJ, car le rejeu s'exécute sur le client
    // du PORTEUR — le pipeline de jeu lit le personnage de l'utilisateur courant et
    // pose ses cibles. Chaque client ne traite donc que ses propres cartes.
    // Un porteur à terre ne rejoue rien : le jeu de ses cartes lui est refusé, et
    // son tour appartient au jet de sauvegarde quand fq-enhanced-combat le résout.
    if (!ResourceHandler.isDown(combat.combatant?.actor)) {
        await AutoCard.playTurnAutoCards();
    }
});
