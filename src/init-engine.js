import Constants from "./domain/constants.js";
import HandBoard from "./domain/interface/window/hand-board.js";
import TradingCards from "./domain/trading/trading-cards.js";
import CharGauges from "./domain/interface/window/char-gauges.js";
import BoardLayout from "./domain/interface/window/board-layout.js";
import HandBars from "./domain/interface/window/hand-bars.js";
import CardActions from "./domain/interface/window/card-actions.js";
import DragDrop from "./domain/interface/window/drag-drop.js";
import WeaponDamage from "./domain/engine/roll/weapon-damage.js";
import WeaponProfile from "./domain/engine/roll/weapon-profile.js";
import CardCondition from "./domain/engine/shared/card-condition.js";
import CardEncyclopediaWindow from "./domain/interface/window/card-encyclopedia-window.js";
import SpellbookWindow from "./domain/interface/window/spellbook-window.js";
import ZoneWall from "./domain/engine/shared/zone-wall.js";
import SideRoll from "./domain/engine/roll/side-roll.js";
import LevelUp from "./domain/interface/advancement/level-up.js";
import MacroTargets from "./domain/engine/shared/macro-targets.js";
import {socket} from "./hook/integration/socketlib.hook.js";
import {
    fqClassIds,
    hasFqClass,
    MAX_CLASS_LEVEL,
    MIN_MULTICLASS_LEVEL,
    registerFqClass,
    unregisterFqClass
} from "./domain/classes.js";

CONFIG.FqCardEngine = {
    options: {
        playerLimitCardsRight: false,
        betterChatMessages: false,
        hideMessages: false,
        faceUpMode: false,
        cardClick: "play_card"
    }, documentClass: HandBoard
};

// Façade globale : agrège l'état du module et les modules `window/` par spread.
// L'interface publique `window.FqCardEngineModule.*` (macros, templates,
// hand-board) et le binding `this` des méthodes sont préservés à l'identique.
//
// C'est aussi l'API des SCRIPTS DE CARTE, qui ne voient rien d'autre du moteur
// (cf. `CardScript`) : `cst` (l'acteur joué, ses cibles), `cond` (les
// prédicats), `walls` et `rolls`. Y renommer un membre casse des cartes déjà
// distribuées.
window.FqCardEngineModule = {
    cst: Constants,
    cond: CardCondition,
    /**
     * Entrée des scripts de carte pour les ouvrages permanents :
     * `FqCardEngineModule.walls.fromZone(cardContent, {strokeColor, fillColor, fillAlpha, rounds})`
     * dresse des murs (déplacement + vue) sur la zone posée, avec un dessin ;
     * `rounds` leur donne une durée en combat, sans quoi ils sont permanents.
     * Pas d'`await` dans un `executeEval` : l'appel part sans être attendu.
     */
    walls: {
        fromZone: (cardContent, style) => ZoneWall.requestFromZone(socket, cardContent, style)
    },
    /**
     * Jets annexes des scripts de carte, qui ne peuvent pas jeter un dé eux-mêmes :
     * `FqCardEngineModule.rolls.side(cardContent, {title, formula}, total => issue)`
     * fait jeter le dé par le moteur juste après le script, l'inscrit à la fenêtre
     * de résultat et au chat, puis rend le total au rappel. L'issue renvoyée (clé
     * i18n) s'affiche à la place de « réussite / échec ».
     */
    rolls: {
        side: (cardContent, options, onResult) => SideRoll.request(cardContent, options, onResult)
    },
    handBarList: new Array(),

    /**
     * Registre des classes FQ, ouvert aux modules de contenu : `registerClass`
     * declare une classe (identifiant, cle de libelle), `unregisterClass` la
     * retire, `hasClass` et `classIds` interrogent ce qui est disponible dans le
     * monde courant.
     *
     * A appeler depuis le hook `init` du module appelant : le schema de carte est
     * fige a la premiere carte instanciee, et n'enregistre plus rien ensuite.
     */
    registerClass: registerFqClass,
    unregisterClass: unregisterFqClass,
    hasClass: hasFqClass,
    classIds: fqClassIds,

    /**
     * Les deux bornes de progression des classes, pour les macros : une macro ne
     * peut pas importer `domain/classes.js`, elle lirait donc des valeurs
     * recopiées. `maxClassLevel` plafonne le niveau d'une classe,
     * `minMulticlassLevel` est le niveau de personnage à partir duquel une
     * seconde classe peut être prise.
     */
    maxClassLevel: MAX_CLASS_LEVEL,
    minMulticlassLevel: MIN_MULTICLASS_LEVEL,

    moduleName: "fq-card-engine",
    eventName: "module.fq-card-engine",
    handMax: 10,
    pendingShuffleReveal: null,

    ...CharGauges,
    ...BoardLayout,
    ...HandBars,
    ...CardActions,
    ...DragDrop,

    /**
     * Entrée macro : utilise la première arme équipée du type demandé (`@wpnM`
     * mêlée / `@wpnR` distance) du combattant courant si un combat est démarré et
     * que c'est le tour d'un token contrôlé par l'utilisateur (délégué à
     * `WeaponDamage.useFirstEquippedWeapon`). Avertit sinon.
     *
     * @param {string} weaponToken - Le jeton d'arme (clé de `WEAPON_TOKENS`).
     *
     * @returns {void}
     */
    rollCurrentCombattantWeaponDamage(weaponToken) {
        const actor = game.combat?.started ? game.combat.combatant?.actor : undefined;
        if (!actor?.isOwner) {
            ui.notifications.warn(game.i18n.localize("FQCARDENGINE.WarningMsgPlayOutOfHisRound"));
            return;
        }
        WeaponDamage.useFirstEquippedWeapon(actor, weaponToken);
    },

    /**
     * Le personnage sur lequel agit une macro, à défaut de barre de main pour le
     * désigner : en combat, le combattant dont c'est le tour s'il vous
     * appartient ; hors combat seulement, le personnage courant — la barre
     * sélectionnée, ou à défaut le personnage attitré de l'utilisateur, dernier
     * endroit où `game.user.character` garde un sens.
     *
     * Avertit et ne retourne rien quand aucun personnage ne convient : les
     * macros n'ont pas d'autre moyen de le dire.
     *
     * @returns {object|undefined} Le personnage visé, ou rien.
     */
    macroActor() {
        if (game.combat?.started) {
            const combatant = game.combat.combatant?.actor;
            if (combatant?.isOwner) {
                return combatant;
            }
            ui.notifications.warn(game.i18n.localize("FQCARDENGINE.WarningNoOwnedActorInTurn"));
            return undefined;
        }
        const actor = Constants.actorCurrent ?? game.user?.character;
        if (actor?.isOwner !== true) {
            ui.notifications.warn(game.i18n.localize("FQCARDENGINE.WarningNoPlayableActor"));
            return undefined;
        }
        return actor;
    },

    /**
     * Entrée des macros d'effet (« Charge », « PushBack »…), lancées par DAE à
     * la pose d'un effet : les cibles de la carte ou de l'activité qui a posé
     * cet effet, inscrites dessus par le moteur (délégué à `MacroTargets.of`).
     *
     * @param {?object} lastArg - Le dernier argument que DAE passe à la macro.
     *
     * @returns {object[]} Les jetons visés, éventuellement aucun.
     */
    macroTargets(lastArg) {
        return MacroTargets.of(lastArg);
    },

    /**
     * Entrée de la macro « Level Up », et des modules qui proposent une montée
     * de niveau (bouton du checkpoint de FQ Arcades) : monter une classe déjà
     * prise ou, à partir du plancher de multiclassage, en ajouter une, puis
     * l'assistant de dnd5e (délégué à `LevelUp.open`).
     *
     * @param {object} [actor] - Le personnage ; à défaut, le jeton sélectionné,
     *   puis le personnage courant.
     *
     * @returns {Promise<object|boolean>} L'assistant de dnd5e s'il s'est ouvert,
     *   true si le niveau est déjà écrit, false si rien n'a changé.
     */
    levelUp(actor) {
        return LevelUp.open(actor);
    },

    /**
     * Ce qui empêche un personnage de monter de niveau, en clair, ou rien s'il
     * le peut : de quoi allumer ou éteindre un bouton de montée sans refaire
     * les règles (délégué à `LevelUp.refusal`).
     *
     * @param {object} [actor] - Le personnage.
     *
     * @returns {string|null} Le motif du refus, ou rien.
     */
    levelUpRefusal(actor) {
        return LevelUp.refusal(actor);
    },

    /**
     * Entrée macro de la bibliothèque : ouvre le grimoire du personnage visé par
     * la macro, le même que le bouton de la barre de main. Avertit et n'ouvre
     * rien si son grimoire ou son deck manque (délégué à
     * `SpellbookWindow.openForActor`).
     *
     * @returns {void}
     */
    openSpellbook() {
        const actor = FqCardEngineModule.macroActor();
        if (actor) {
            SpellbookWindow.openForActor(actor.id);
        }
    },

    /**
     * Ouvre le grimoire d'un personnage DONNÉ, et non du personnage courant :
     * l'entrée des modules qui présentent plusieurs personnages à la fois — la
     * pause de FQ Arcades en propose un par héros du groupe — et qui n'ont pas à
     * importer la fenêtre du moteur pour cela. Même fenêtre que le bouton de la
     * barre de main ; avertit et n'ouvre rien si le grimoire ou le deck manque
     * (délégué à `SpellbookWindow.openForActor`).
     *
     * @param {string} actorId - L'id du personnage dont ouvrir le grimoire.
     *
     * @returns {boolean} True si la fenêtre s'est ouverte.
     */
    openSpellbookForActor(actorId) {
        return !!SpellbookWindow.openForActor(actorId);
    },

    /**
     * Entrée macro de l'encyclopédie des cartes : ouvre la fenêtre de toutes
     * les cartes publiées par les compendiums de decks, tous modules
     * confondus. Lecture seule, sans référence à un personnage — rien n'y
     * dépend de l'utilisateur qui l'ouvre.
     *
     * @returns {Promise<void>}
     */
    async openCardEncyclopedia() {
        await CardEncyclopediaWindow.open();
    },

    /**
     * La composition du deck de combat d'un personnage DONNÉ : ses cartes
     * regroupées par nom, leur nombre d'exemplaires et le nom de leurs choix.
     * L'entrée des modules qui mesurent ce que devient une carte selon qu'elle
     * est dans un deck ou non (FQ Arcades), sans avoir à lire les jeux de cartes
     * du moteur (délégué à `TradingCards.deckComposition`).
     *
     * @param {string} actorId - L'id du personnage.
     *
     * @returns {Array<{name: string, count: number, choices: Array<?string>}>}
     *          Une entrée par carte distincte, vide sans deck.
     */
    deckCardsForActor(actorId) {
        return TradingCards.deckComposition(actorId);
    },

    /**
     * Ce qu'UNE arme donne aux cartes d'arme : le jeton qu'elle alimente
     * (`@wpnM`/`@wpnR`), les dégâts que ce jeton vaudra — repliés comme sur la
     * face d'une carte, « 1d8+1 » — et le modificateur de toucher qu'elle donne
     * à son porteur. L'entrée des modules qui montrent une arme AVANT de la
     * donner (le butin de FQ Arcades) sans refaire les règles du moteur : l'arme
     * n'a pas besoin d'être équipée, ni même portée — sans porteur, `hit` vaut
     * null (délégué à `WeaponProfile.of`).
     *
     * @param {object} weapon - L'item arme.
     *
     * @returns {?{token: string, damage: string, hit: ?number}} Le profil, ou
     *          null pour ce qu'aucun jeton d'arme ne lit.
     */
    weaponProfile(weapon) {
        return WeaponProfile.of(weapon);
    },

    /**
     * Le profil de l'arme équipée qu'un jeton d'arme lit sur un acteur DONNÉ —
     * la première arme équipée de sa catégorie, celle dont ses cartes tirent
     * dégâts et toucher —, avec son nom. L'acteur est passé tel quel et non par
     * son id : un module peut ainsi interroger une copie de travail d'un
     * personnage (délégué à `WeaponProfile.equipped`).
     *
     * @param {object} actor - L'acteur porteur.
     * @param {string} token - Le jeton d'arme, `@wpnM` ou `@wpnR`.
     *
     * @returns {?{token: string, name: ?string, damage: string, hit: ?number}} Le
     *          profil, ou null si aucune arme équipée ne répond au jeton.
     */
    equippedWeaponProfile(actor, token) {
        return WeaponProfile.equipped(actor, token);
    },

    /**
     * Met à jour les jeux de cartes d'un personnage (délégué à
     * `TradingCards.updateDeckForActor`).
     *
     * @param {string} actorId - L'id du personnage cible.
     *
     * @returns {Promise<void>}
     */
    async updateDeckForActor(actorId) {
        await TradingCards.updateDeckForActor(actorId);
    },

    /**
     * Supprime les jeux de cartes d'un personnage (délégué à
     * `TradingCards.deleteDeckForActor`).
     *
     * @param {string} actorId - L'id du personnage cible.
     *
     * @returns {Promise<void>}
     */
    async deleteDeckForActor(actorId) {
        await TradingCards.deleteDeckForActor(actorId);
    }
};
