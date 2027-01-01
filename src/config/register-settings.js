import {OPPORTUNITY_ATTACK_SETTING} from "../domain/engine/reaction/opportunity-attack.js";
import {DISCARD_FOR_ACTION_SETTING} from "../domain/engine/discard-for-action.js";
import {LINE_OF_SIGHT_SETTING} from "../domain/engine/shared/line-of-sight.js";
import CharacterFrames from "../domain/interface/window/character-frames.js";
import TokenResources from "../domain/interface/token-resources.js";
import ReachPreview from "../domain/interface/targeting/reach-preview.js";
import HandLayout from "../domain/interface/window/hand-layout.js";
import SpellbookSummary from "../domain/interface/window/spellbook-summary.js";
import {HAND_STATS_SETTING} from "../domain/interface/window/hand-stats.js";
import ActionBar from "../domain/interface/window/action-bar.js";

/**
 * Multiplicateurs de vitesse proposés pour la fenêtre de résultat. Une liste de
 * choix plutôt qu'un curseur : ce sont des paliers que l'on compare entre séances,
 * pas une valeur à ajuster au centième.
 *
 * @type {Readonly<object>}
 */
const RESULT_WINDOW_SPEEDS = Object.freeze({
    0.1: "0,1×",
    0.3: "0,3×",
    0.6: "0,6×",
    1: "1×",
    1.6: "1,6×",
    2.5: "2,5×"
});

/**
 * Durées d'affichage de la fenêtre de résultat une fois l'animation terminée, en
 * secondes. Le zéro vaut « jusqu'au clic » : la fenêtre attend alors indéfiniment,
 * ce qui n'immobilise rien puisque plus personne ne l'attend à ce stade.
 *
 * Construites à l'appel et non au chargement du module : le libellé du zéro passe
 * par `game.i18n`, qui n'existe pas encore à l'import.
 *
 * @returns {object} Les choix de durée d'affichage.
 */
function resultWindowLingers() {
    return {
        2: "2 s",
        4: "4 s",
        6: "6 s",
        10: "10 s",
        15: "15 s",
        0: game.i18n.localize("FQCARDENGINE.ResultWindowLingerUntilClick")
    };
}

/**
 * Enregistrement des réglages du module (`game.settings.register`).
 *
 * Extrait du hook `init` de `init-engine.js` : le comportement est inchangé,
 * seule la localisation change. Appelé par `src/hook/init.hook.js`.
 *
 * @returns {void}
 */
export function registerSettings() {
    game.settings.register(FqCardEngineModule.moduleName, "HandCount", {
        name: game.i18n.localize("FQCARDENGINE.HandCountSetting"),
        hint: game.i18n.localize("FQCARDENGINE.HandCountSettingHint"),
        scope: "client",     // "world" = sync to db, "client" = local storage
        config: true,       // false if you dont want it to show in module config
        type: Number,       // Number, Boolean, String,
        default: 1,
        range: {             // If range is specified, the resulting setting will be a range slider
            min: 0, max: 10, step: 1
        },
        onChange: FqCardEngineModule.updateHandCount,
        filePicker: false,  // set true with a String `type` to use a file picker input
    });
    game.settings.register(FqCardEngineModule.moduleName, "DisplayHandName", {
        name: game.i18n.localize("FQCARDENGINE.DisplayHandNameSetting"),
        hint: game.i18n.localize("FQCARDENGINE.DisplayHandNameSettingHint"),
        scope: "client",     // "world" = sync to db, "client" = local storage
        config: true,       // false if you dont want it to show in module config
        type: Boolean,       // Number, Boolean, String,
        default: true,
        onChange: value => { // value is the new value of the setting
            (value == true) ? $("#fq-card-engine-container").addClass("show-names") : $("#fq-card-engine-container").removeClass("show-names");
        },
        filePicker: false,  // set true with a String `type` to use a file picker input
    });
    game.settings.register(FqCardEngineModule.moduleName, "PlayerLimitCardsRight", {
        name: game.i18n.localize("FQCARDENGINE.PlayerLimitCardsRightSetting"),
        hint: game.i18n.localize("FQCARDENGINE.PlayerLimitCardsRightSettingHint"),
        scope: "world",     // "world" = sync to db, "client" = local storage
        config: true,       // false if you dont want it to show in module config
        type: Boolean,       // Number, Boolean, String,
        default: false,
        onChange: value => { // value is the new value of the setting
            CONFIG.FqCardEngine.options.playerLimitCardsRight = value;
            window.location.reload();
        },
        filePicker: false,  // set true with a String `type` to use a file picker input
    });
    game.settings.register(FqCardEngineModule.moduleName, "BetterChatMessages", {
        name: game.i18n.localize("FQCARDENGINE.BetterChatMessagesSetting"),
        hint: game.i18n.localize("FQCARDENGINE.BetterChatMessagesSettingHint"),
        scope: "world",     // "world" = sync to db, "client" = local storage
        config: true,       // false if you dont want it to show in module config
        type: Boolean,       // Number, Boolean, String,
        default: true,
        onChange: value => { // value is the new value of the setting
            CONFIG.FqCardEngine.options.betterChatMessages = value;
        },
        filePicker: false,  // set true with a String `type` to use a file picker input
    });
    game.settings.register(FqCardEngineModule.moduleName, "HideMessages", {
        name: game.i18n.localize("FQCARDENGINE.HideMessagesSetting"),
        hint: game.i18n.localize("FQCARDENGINE.HideMessagesSettingHint"),
        scope: "world",     // "world" = sync to db, "client" = local storage
        config: true,       // false if you dont want it to show in module config
        type: Boolean,       // Number, Boolean, String,
        default: true,
        onChange: value => { // value is the new value of the setting
            CONFIG.FqCardEngine.options.hideMessages = value;
        },
        filePicker: false,  // set true with a String `type` to use a file picker input
    });
    game.settings.register(FqCardEngineModule.moduleName, "GMUsingCards", {
        name: game.i18n.localize("FQCARDENGINE.GMUsingCardsSetting"),
        hint: game.i18n.localize("FQCARDENGINE.GMUsingCardsSettingHint"),
        scope: "world",     // "world" = sync to db, "client" = local storage
        config: true,       // false if you dont want it to show in module config
        type: Boolean,       // Number, Boolean, String,
        default: true,
        onChange: value => { // value is the new value of the setting
            CONFIG.FqCardEngine.options.GMUsingCards = value;
        },
        filePicker: false,  // set true with a String `type` to use a file picker input
    });
    game.settings.register(FqCardEngineModule.moduleName, OPPORTUNITY_ATTACK_SETTING, {
        name: game.i18n.localize("FQCARDENGINE.OpportunityAttackSetting"),
        hint: game.i18n.localize("FQCARDENGINE.OpportunityAttackSettingHint"),
        scope: "world",     // "world" = sync to db, "client" = local storage
        config: true,       // false if you dont want it to show in module config
        type: Boolean,       // Number, Boolean, String,
        // Désactivée par défaut : la fonctionnalité change les règles de combat
        // d'un monde existant, elle doit être un choix explicite du MJ.
        default: false,
        filePicker: false,  // set true with a String `type` to use a file picker input
    });
    game.settings.register(FqCardEngineModule.moduleName, DISCARD_FOR_ACTION_SETTING, {
        name: game.i18n.localize("FQCARDENGINE.DiscardForActionSetting"),
        hint: game.i18n.localize("FQCARDENGINE.DiscardForActionSettingHint"),
        scope: "world",     // "world" = sync to db, "client" = local storage
        config: true,       // false if you dont want it to show in module config
        type: Boolean,       // Number, Boolean, String,
        // Désactivée par défaut : la fonctionnalité change l'économie d'un tour
        // de combat, elle doit être un choix explicite du MJ.
        default: false,
        filePicker: false,  // set true with a String `type` to use a file picker input
    });
    game.settings.register(FqCardEngineModule.moduleName, LINE_OF_SIGHT_SETTING, {
        name: game.i18n.localize("FQCARDENGINE.LineOfSightSetting"),
        hint: game.i18n.localize("FQCARDENGINE.LineOfSightSettingHint"),
        scope: "world",     // "world" = sync to db, "client" = local storage
        config: true,       // false if you dont want it to show in module config
        type: Boolean,       // Number, Boolean, String,
        // Activée par défaut : un mur qui arrête la vue arrête le ciblage, pour
        // les joueurs comme pour les PNJ pilotés par l'IA. Le MJ dont les scènes
        // n'ont pas de murs posés avec soin peut la désactiver.
        default: true,
        filePicker: false,  // set true with a String `type` to use a file picker input
    });
    game.settings.register(FqCardEngineModule.moduleName, "NoFeatsOnAbilityImprovement", {
        name: game.i18n.localize("FQCARDENGINE.NoAsiFeatsSetting"),
        hint: game.i18n.localize("FQCARDENGINE.NoAsiFeatsSettingHint"),
        scope: "world",
        config: true,
        type: Boolean,
        // Activé par défaut : la progression d'un personnage passe par ses
        // cartes, et un don de dnd5e ouvrirait une seconde voie que le moteur ne
        // tient pas. Le MJ qui veut les dons le décoche.
        default: true,
    });
    game.settings.register(FqCardEngineModule.moduleName, "FaceUpMode", {
        name: game.i18n.localize("FQCARDENGINE.FaceUpModeSetting"),
        hint: game.i18n.localize("FQCARDENGINE.FaceUpModeSettingHint"),
        scope: "world",     // "world" = sync to db, "client" = local storage
        config: true,       // false if you dont want it to show in module config
        type: Boolean,       // Number, Boolean, String,
        default: false,
        onChange: value => { // value is the new value of the setting
            CONFIG.FqCardEngine.options.faceUpMode = value;
            game.socket.emit(FqCardEngineModule.eventName, {"action": "rerender"});
            FqCardEngineModule.rerender();
        },
        filePicker: false,  // set true with a String `type` to use a file picker input
    });
    game.settings.register(FqCardEngineModule.moduleName, "ShowCharGauges", {
        scope: "client",
        config: false,
        type: Boolean,
        default: true,
    });
    game.settings.register(FqCardEngineModule.moduleName, "ResultWindowSpeed", {
        name: game.i18n.localize("FQCARDENGINE.ResultWindowSpeedSetting"),
        hint: game.i18n.localize("FQCARDENGINE.ResultWindowSpeedSettingHint"),
        scope: "client",
        config: true,
        type: Number,
        choices: RESULT_WINDOW_SPEEDS,
        default: 0.6,
    });
    game.settings.register(FqCardEngineModule.moduleName, "ResultWindowPauseSpeed", {
        name: game.i18n.localize("FQCARDENGINE.ResultWindowPauseSpeedSetting"),
        hint: game.i18n.localize("FQCARDENGINE.ResultWindowPauseSpeedSettingHint"),
        scope: "client",
        config: true,
        type: Number,
        choices: RESULT_WINDOW_SPEEDS,
        default: 0.6,
    });
    // En secondes et non en multiplicateur : c'est un temps de lecture, que l'on
    // choisit pour lui-même et non par rapport au rythme de l'animation. Il n'est
    // pas transmis aux autres joueurs — plus personne n'attend la fenêtre à ce
    // stade, chacun peut donc la garder à l'écran aussi longtemps qu'il veut.
    game.settings.register(FqCardEngineModule.moduleName, "ResultWindowLinger", {
        name: game.i18n.localize("FQCARDENGINE.ResultWindowLingerSetting"),
        hint: game.i18n.localize("FQCARDENGINE.ResultWindowLingerSettingHint"),
        scope: "client",
        config: true,
        type: Number,
        choices: resultWindowLingers(),
        default: 15,
    });
    // Actif par défaut : le moteur n'anime plus de dés en 3D, ce son est le seul
    // retour sonore qu'un jet ait encore.
    game.settings.register(FqCardEngineModule.moduleName, "ResultWindowDiceSound", {
        name: game.i18n.localize("FQCARDENGINE.ResultWindowDiceSoundSetting"),
        hint: game.i18n.localize("FQCARDENGINE.ResultWindowDiceSoundSettingHint"),
        scope: "client",
        config: true,
        type: Boolean,
        default: true,
    });
    // Par joueur : une main posée devant et les autres en miniature au-dessus
    // de la liste des joueurs, ou une barre par main, empilées. Le changement
    // prend effet aussitôt, sans rechargement.
    game.settings.register(FqCardEngineModule.moduleName, HandLayout.SETTING, {
        name: game.i18n.localize("FQCARDENGINE.HandLayoutSetting"),
        hint: game.i18n.localize("FQCARDENGINE.HandLayoutSettingHint"),
        scope: "client",
        config: true,
        type: String,
        choices: {
            [HandLayout.FOCUS]: game.i18n.localize("FQCARDENGINE.HandLayoutFocus"),
            [HandLayout.STACK]: game.i18n.localize("FQCARDENGINE.HandLayoutStack")
        },
        default: HandLayout.FOCUS,
        onChange: () => {
            HandLayout.onSettingChanged();
        },
    });
    // Par joueur, hors du menu : la main que le joueur a fait passer devant
    // d'un clic sur sa miniature (`HandLayout.pick`), avec le tour et le monde
    // où il l'a fait. Un réglage client est gardé dans le stockage local du
    // navigateur : le choix survit à un rechargement de la page.
    game.settings.register(FqCardEngineModule.moduleName, HandLayout.PICK_SETTING, {
        scope: "client",
        config: false,
        type: Object,
        default: {},
    });
    // Par joueur, hors du menu : les cadres de personnage se masquent et se
    // rendent par le bouton de leur poignée (`CharacterFrames.toggle`). Un
    // réglage client est gardé dans le stockage local du navigateur.
    game.settings.register(FqCardEngineModule.moduleName, CharacterFrames.SETTING, {
        scope: "client",
        config: false,
        type: Boolean,
        default: true,
    });
    // Par joueur, hors du menu : le résumé du deck se replie et se déplie par
    // son bouton de la barre d'outils du grimoire (`SpellbookSummary.toggle`).
    game.settings.register(FqCardEngineModule.moduleName, SpellbookSummary.SETTING, {
        scope: "client",
        config: false,
        type: Boolean,
        default: true,
    });
    // Par joueur : les scores (critique, esquive, bonus) sur les cadres de
    // personnage — une ligne sur le grand cadre, une infobulle sur les compacts.
    game.settings.register(FqCardEngineModule.moduleName, CharacterFrames.SCORES_SETTING, {
        name: game.i18n.localize("FQCARDENGINE.FrameScoresSetting"),
        hint: game.i18n.localize("FQCARDENGINE.FrameScoresSettingHint"),
        scope: "client",
        config: true,
        type: Boolean,
        default: true,
        onChange: () => {
            CharacterFrames.requestRender();
        },
    });
    // Par joueur : la plaque de réserves de la main principale. Elle se peint
    // avec les jauges des barres, qui se repeignent toutes au changement.
    game.settings.register(FqCardEngineModule.moduleName, HAND_STATS_SETTING, {
        name: game.i18n.localize("FQCARDENGINE.HandStatsSetting"),
        hint: game.i18n.localize("FQCARDENGINE.HandStatsSettingHint"),
        scope: "client",
        config: true,
        type: Boolean,
        default: true,
        onChange: () => {
            FqCardEngineModule.updateCharGauges();
        },
    });
    // Par joueur : la barre d'actions, posée à la place de la barre de macros.
    // Éteinte, la barre de macros reste seule et les boutons de main retournent
    // sur leur barre ; les macros de joueur restent dans leur compendium.
    game.settings.register(FqCardEngineModule.moduleName, ActionBar.SETTING, {
        name: game.i18n.localize("FQCARDENGINE.ActionBarSetting"),
        hint: game.i18n.localize("FQCARDENGINE.ActionBarSettingHint"),
        scope: "client",
        config: true,
        type: Boolean,
        default: true,
        onChange: () => {
            ActionBar.apply();
        },
    });
    // Par joueur, hors du menu : la barre de macros rappelée à la place de la
    // barre d'actions, par le bouton de l'une et de l'autre.
    game.settings.register(FqCardEngineModule.moduleName, ActionBar.MACROS_SETTING, {
        scope: "client",
        config: false,
        type: Boolean,
        default: false,
        onChange: () => {
            ActionBar.apply();
        },
    });
    game.settings.register(FqCardEngineModule.moduleName, TokenResources.SETTING, {
        name: game.i18n.localize("FQCARDENGINE.TokenResourcesSetting"),
        hint: game.i18n.localize("FQCARDENGINE.TokenResourcesSettingHint"),
        scope: "client",
        config: true,
        type: Boolean,
        default: true,
        onChange: () => {
            TokenResources.refreshAll();
        },
    });
    game.settings.register(FqCardEngineModule.moduleName, ReachPreview.SETTING, {
        name: game.i18n.localize("FQCARDENGINE.ReachPreviewSetting"),
        hint: game.i18n.localize("FQCARDENGINE.ReachPreviewSettingHint"),
        scope: "client",
        config: true,
        type: Boolean,
        default: true,
        onChange: () => {
            ReachPreview.paint();
        },
    });
    // Position du panneau des cadres, écrite quand le joueur le lâche après
    // l'avoir déplacé par sa poignée.
    game.settings.register(FqCardEngineModule.moduleName, CharacterFrames.POSITION_SETTINGS.x, {
        scope: "client",
        config: false,
        type: Number,
        default: 120,
    });
    game.settings.register(FqCardEngineModule.moduleName, CharacterFrames.POSITION_SETTINGS.y, {
        scope: "client",
        config: false,
        type: Number,
        default: 64,
    });
    // Par joueur : ces sons ne sont entendus que de celui qui agit (voir `UiSound`).
    game.settings.register(FqCardEngineModule.moduleName, "UiSounds", {
        name: game.i18n.localize("FQCARDENGINE.UiSoundsSetting"),
        hint: game.i18n.localize("FQCARDENGINE.UiSoundsSettingHint"),
        scope: "client",
        config: true,
        type: Boolean,
        default: true,
    });
    game.settings.register(FqCardEngineModule.moduleName, "Draggable", {
        name: game.i18n.localize("FQCARDENGINE.DraggableSetting"),
        hint: game.i18n.localize("FQCARDENGINE.DraggableSettingHint"),
        scope: "client",
        config: true,
        type: Boolean,
        default: false,
        onChange: function () {
            window.location.reload();
        },
    });
    game.settings.register(FqCardEngineModule.moduleName, "CardClick", {
        name: game.i18n.localize("FQCARDENGINE.CardClickBehavior"),
        hint: game.i18n.localize("FQCARDENGINE.CardClickBehaviorHint"),
        scope: "world",     // "world" = sync to db, "client" = local storage
        config: true,       // false if you dont want it to show in module config
        type: String,       // Number, Boolean, String,
        choices: {
            "play_card": game.i18n.localize("FQCARDENGINE.CardClickPlayCard"),
            "open_hand": game.i18n.localize("FQCARDENGINE.CardClickOpenHand"),
            "card_image": game.i18n.localize("FQCARDENGINE.CardClickCardImage")
        },
        default: "play_card",
        onChange: value => { // value is the new value of the setting
            CONFIG.FqCardEngine.options.cardClick = value;
        },
        filePicker: false,  // set true with a String `type` to use a file picker input
    });
    game.settings.register(FqCardEngineModule.moduleName, "PositionX", {
        name: game.i18n.localize("FQCARDENGINE.DraggableBarPositionSettingX"),
        hint: game.i18n.localize("FQCARDENGINE.DraggableBarPositionSettingHintX"),
        scope: "client",     // "world" = sync to db, "client" = local storage
        config: true,       // false if you dont want it to show in module config
        type: Number,       // Number, Boolean, String,
        default: 110,
        range: {             // If range is specified, the resulting setting will be a range slider
            min: 0, max: 4096, step: 1
        },
        onChange: function (value) {
            document.getElementById("fq-card-engine-container").style.left = `${value}px`;
        },
        filePicker: false,  // set true with a String `type` to use a file picker input
    });
    game.settings.register(FqCardEngineModule.moduleName, "PositionY", {
        name: game.i18n.localize("FQCARDENGINE.DraggableBarPositionSettingY"),
        hint: game.i18n.localize("FQCARDENGINE.DraggableBarPositionSettingHintY"),
        scope: "client",     // "world" = sync to db, "client" = local storage
        config: true,       // false if you dont want it to show in module config
        type: Number,       // Number, Boolean, String,
        default: 50,
        range: {             // If range is specified, the resulting setting will be a range slider
            min: 0, max: 2160, step: 1
        },
        onChange: function (value) {
            document.getElementById("fq-card-engine-container").style.top = `${value}px`;
        },
        filePicker: false,  // set true with a String `type` to use a file picker input
    });
    game.settings.register(FqCardEngineModule.moduleName, "HandScaleFloat", {
        scope: "client",
        config: false,   // pas visible dans l'UI des settings
        type: Number,
        default: 1.0,
    });
    // Nombre de barres réellement affichées, piloté par les boutons + et − de la
    // barre d'outils. 0 = toutes. Les barres au-delà sont masquées, non
    // détruites : elles gardent leur acteur et reparaissent à son tour de combat.
    game.settings.register(FqCardEngineModule.moduleName, "HandVisibleCount", {
        scope: "client",
        config: false,
        type: Number,
        default: 0,
        onChange: () => FqCardEngineModule.sortHandBars(),
    });
    // Largeur visible de la pile de barres, en part de la place que l'écran lui
    // laisse : 1 = toute la largeur, aucune troncature. Réglée par le curseur de
    // la barre d'outils, donc hors de l'UI des settings comme la taille.
    game.settings.register(FqCardEngineModule.moduleName, "HandViewWidth", {
        scope: "client",
        config: false,
        type: Number,
        default: 1.0,
    });
}
