
import Damage from "../../domain/engine/roll/damage.js";
import TradingCards, {
    registerDeckRebuildRunner,
    registerDeckRebuiltBroadcaster
} from "../../domain/trading/trading-cards.js";
import Minion from "../../domain/engine/shared/minion.js";
import ObjectUtils from "../../core/utils/object.utils.js";
import TokenHud from "../../domain/interface/token-hud.js";
import PlayCard from "../../domain/engine/play-card.js";
import DiscardJournal from "../../domain/engine/shared/discard-journal.js";
import {showDeckShuffledAlert} from "../../core/utils/dialog.utils.js";
import ResultWindow from "../../domain/interface/window/result-window.js";
import {registerResultBroadcaster} from "../../domain/engine/roll/result-presenter.js";
import ZoneWall from "../../domain/engine/shared/zone-wall.js";
import Fx from "../../domain/engine/shared/fx.js";
import ReactiveReveal from "../../domain/interface/window/reactive-reveal.js";
import {registerReactiveRevealBroadcaster} from "../../domain/engine/reaction/reactive-announce.js";
import SocketGuard from "./socket-guard.js";

/**
 * Instance socketlib du module, initialisée au hook `socketlib.ready`.
 * Permet d'exécuter côté MJ (ou côté joueur cible) les opérations nécessitant des
 * droits particuliers : application de dégâts/soins, pioche, création d'acteurs,
 * gestion des decks et suppression de tokens.
 *
 * Aucune de ces opérations ne s'exécute sur la seule foi de la demande : chacune
 * passe par {@link SocketGuard}, qui vérifie que celui qui la demande y a droit.
 *
 * @type {object|undefined}
 */
export let socket;
Hooks.once("socketlib.ready", () => {
    socket = socketlib.registerModule(FqCardEngineModule.moduleName);
    // Toute action s'enregistre sous contrôle : une action sans règle lève ici,
    // au chargement, plutôt que de s'exposer sans vérification.
    const register = (name, handler) => socket.register(name, SocketGuard.guard(name, handler));
    register("addEffectForTarget", Damage.addEffectForTarget);
    register("removeEffectForTarget", Damage.removeEffectForTarget);
    register("consumeAttackEffects", Damage.consumeAttackEffects);
    register("drawCard", TradingCards.drawCard);
    register("applyActorHpModification", Damage.applyActorHpModification);
    register("logCardPlayed", PlayCard.logCardPlayed);
    register("logCardsDiscarded", DiscardJournal.write);
    register("createActorFromData", Damage.createActorFromData);
    register("createTempFold", Minion.createTempFold);
    register("getRandomFileFromFolder", ObjectUtils.getRandomFileFromFolder);
    register("updateDeckForActor", TradingCards.updateDeckForActor);
    register("deleteDeckForActor", TradingCards.deleteDeckForActor);
    register("deleteToken", TokenHud.deleteToken);
    register("deckShuffledAlert", showDeckShuffledAlert);
    register("passCards", TradingCards.passCards);
    register("createZoneWalls", ZoneWall.createZoneWalls);
    // L'exécution d'une macro demande un droit que son auteur n'a pas du seul
    // fait de l'avoir écrite, et une macro de script d'un joueur attend l'accord
    // du MJ : les macros d'effet sont donc importées par le MJ, qui est aussi
    // le seul à les rejouer de tour en tour.
    register("createMacroFromCompendium", Fx.createMacroFromCompendium);
    // N'écrit rien : rejoue chez chaque client le signal de fin de
    // reconstruction des jeux d'un acteur, que seul le client reconstructeur connaît.
    register("deckRebuilt", actorId => Hooks.callAll("fq-card-engine.deckRebuilt", actorId));
    // Le clignotement de dégâts se joue dans le canvas de CHAQUE client : il ne
    // passe pas par le document du token, qui en persisterait l'opacité basse.
    register("blinkToken", Fx.blinkToken);
    // Le fondu d'un token qui tombe, pour la même raison : écrit sur son
    // document, il survivrait à une suppression qui n'aurait pas lieu.
    register("vanishToken", Fx.vanishToken);
    // Le résultat s’affiche chez TOUT LE MONDE : sans chat animé ni dés 3D, un
    // spectateur privé de cette fenêtre ne verrait plus rien du jet, seulement
    // des barres de vie qui tombent sans explication.
    register("showResultWindow", report => {
        // Pas d’attente : seul le client du lanceur retient l’application des
        // dégâts sur son animation, les autres ne font que regarder.
        ResultWindow.present(report);
    });
    // Une carte réactive qui se déclenche se révèle au-dessus de son porteur
    // chez TOUT LE MONDE, lui compris : personne n'a fait un geste, et la table
    // ne verrait sinon que des points de vie qui bougent. Seules des références
    // voyagent — chaque client dessine la carte d'après son propre exemplaire.
    register("revealReactiveCard", announcement => {
        // Pas d'attente : la révélation est un décor, rien n'en dépend.
        ReactiveReveal.show(announcement);
    });
    registerReactiveRevealBroadcaster(announcement => socket.executeForEveryone("revealReactiveCard", announcement));
    // La reconstruction des jeux crée et détruit des documents `Cards` du
    // monde : elle est menée par le MJ, et par lui seul, pour qu'un joueur sans
    // droit de création n'échoue pas à mi-chemin et que deux clients ne se
    // disputent pas la suppression du grimoire.
    registerDeckRebuildRunner(actorId => socket.executeAsGM("updateDeckForActor", actorId));
    // Le signal de fin repart vers TOUS les clients, le reconstructeur compris :
    // le grimoire du personnage monté de niveau s'ouvre dessus et les barres
    // de main s'y rafraîchissent, chacun chez lui.
    registerDeckRebuiltBroadcaster(actorId => socket.executeForEveryone("deckRebuilt", actorId));
    registerResultBroadcaster(report => {
        socket.executeForOthers("showResultWindow",
            {...report, speed: ResultWindow.speed, pauseSpeed: ResultWindow.pauseSpeed});
    });
});
