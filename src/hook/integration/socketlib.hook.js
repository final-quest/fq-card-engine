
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

/**
 * Instance socketlib du module, initialisée au hook `socketlib.ready`.
 * Permet d'exécuter côté MJ (ou côté joueur cible) les opérations nécessitant des
 * droits particuliers : application de dégâts/soins, pioche, création d'acteurs,
 * gestion des decks et suppression de tokens.
 *
 * @type {object|undefined}
 */
export let socket;
Hooks.once("socketlib.ready", () => {
    socket = socketlib.registerModule(FqCardEngineModule.moduleName);
    socket.register("addEffectForTarget", Damage.addEffectForTarget);
    socket.register("removeEffectForTarget", Damage.removeEffectForTarget);
    socket.register("consumeAttackEffects", Damage.consumeAttackEffects);
    socket.register("drawCard", TradingCards.drawCard);
    socket.register("applyActorHpModification", Damage.applyActorHpModification);
    socket.register("logCardPlayed", PlayCard.logCardPlayed);
    socket.register("logCardsDiscarded", DiscardJournal.write);
    socket.register("createActorFromData", Damage.createActorFromData);
    socket.register("createTempFold", Minion.createTempFold);
    socket.register("getRandomFileFromFolder", ObjectUtils.getRandomFileFromFolder);
    socket.register("updateDeckForActor", TradingCards.updateDeckForActor);
    socket.register("deleteDeckForActor", TradingCards.deleteDeckForActor);
    socket.register("deleteToken", TokenHud.deleteToken);
    socket.register("deckShuffledAlert", showDeckShuffledAlert);
    socket.register("passCards", TradingCards.passCards);
    socket.register("createZoneWalls", ZoneWall.createZoneWalls);
    // L'exécution d'une macro demande un droit que son auteur n'a pas du seul
    // fait de l'avoir écrite, et une macro de script d'un joueur attend l'accord
    // du MJ : les macros d'effet sont donc importées par le MJ, qui est aussi
    // le seul à les rejouer de tour en tour.
    socket.register("createMacroFromCompendium", Fx.createMacroFromCompendium);
    // N'écrit rien : rejoue chez chaque client le signal de fin de
    // reconstruction des jeux d'un acteur, que seul le client reconstructeur connaît.
    socket.register("deckRebuilt", actorId => Hooks.callAll("fq-card-engine.deckRebuilt", actorId));
    // Le clignotement de dégâts se joue dans le canvas de CHAQUE client : il ne
    // passe pas par le document du token, qui en persisterait l'opacité basse.
    socket.register("blinkToken", Fx.blinkToken);
    // Le fondu d'un token qui tombe, pour la même raison : écrit sur son
    // document, il survivrait à une suppression qui n'aurait pas lieu.
    socket.register("vanishToken", Fx.vanishToken);
    // Le résultat s’affiche chez TOUT LE MONDE : sans chat animé ni dés 3D, un
    // spectateur privé de cette fenêtre ne verrait plus rien du jet, seulement
    // des barres de vie qui tombent sans explication.
    socket.register("showResultWindow", report => {
        // Pas d’attente : seul le client du lanceur retient l’application des
        // dégâts sur son animation, les autres ne font que regarder.
        ResultWindow.present(report);
    });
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
