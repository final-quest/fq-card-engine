import HandBoard from "../domain/interface/window/hand-board.js";
import Constants from "../domain/constants.js";
import FqCharacterSheet from "../domain/interface/sheet/actor/fq-character-sheet.js";
import FqNpcSheet from "../domain/interface/sheet/actor/fq-npc-sheet.js";
import FqItemSheet from "../domain/interface/sheet/items/fq-item-sheet.js";
import FqCardsSheet from "../domain/interface/sheet/cards/fq-cards-sheet.js";
import FqCardSheet from "../domain/interface/sheet/cards/fq-card-sheet.js";
import {restrictCardsConfigDrop} from "../domain/interface/window/drag-drop.js";
import {lockItemSheetPlayMode} from "../domain/interface/sheet/sheet-play-mode.js";
import DisplayCard from "../domain/interface/card-svg/display-card.js";
import ResultWindow from "../domain/interface/window/result-window.js";
import {registerResultPresenter} from "../domain/engine/roll/result-presenter.js";
import TokenHud from "../domain/interface/token-hud.js";
import HitPointsGuard from "../domain/system/actors/hit-points-guard.js";

Hooks.on("setup", function () {
    // La couche interface s’annonce au moteur : celui-ci attend la fin de
    // l’affichage du résultat avant d’appliquer les effets, les PV et les FX,
    // sans jamais importer la fenêtre qui l’assure.
    registerResultPresenter(report => ResultWindow.present(report));

    // Helper de tooltips sur les emojis des cartes : la description devient du
    // HTML (échappé) où chaque emoji connu porte un data-tooltip localisé.
    Handlebars.registerHelper("fqEmojiTooltips",
        text => new Handlebars.SafeString(DisplayCard.wrapEmojiTooltips(text)));

    // Ajoute les jauges FQ (action/mana/zèle) aux attributs suivables du HUD de
    // jeton et du tracker de combat. dnd5e peuple `CONFIG.Actor.trackableAttributes`
    // dans son propre hook `setup`, exécuté avant celui-ci (le système est chargé
    // avant les modules), donc `character.bar` est déjà disponible ici.
    const trackable = CONFIG.Actor.trackableAttributes || {};
    trackable.character.bar.push("fq.action");
    trackable.character.bar.push("fq.mana");
    trackable.character.bar.push("fq.zeal");

    // Pre Load templates.
    const templatePaths = [
        "modules/fq-card-engine/src/templates/partials/card-svg.hbs",
        "modules/fq-card-engine/src/templates/partials/card-defs.hbs",
        "modules/fq-card-engine/src/templates/partials/targeting-panel.hbs",
        // Partiel des boutons d'une main : il doit être enregistré avant le rendu
        // de la première barre de main, et de la barre d'actions.
        "modules/fq-card-engine/src/templates/partials/hand-tools.hbs",
        "modules/fq-card-engine/src/templates/actors/fq-character-sidebar.hbs",
        "modules/fq-card-engine/src/templates/actors/fq-npc-header.hbs",
        "modules/fq-card-engine/src/templates/actors/fq-npc-sidebar.hbs",
        "modules/fq-card-engine/src/templates/actors/parts/fq-cost-column.hbs",
        "modules/fq-card-engine/src/templates/items/fq-item-tabs.hbs",
        "modules/fq-card-engine/src/templates/board/card.hbs",
        "modules/fq-card-engine/src/templates/board/hand-container.hbs",
        "modules/fq-card-engine/src/templates/board/hand.hbs",
        "modules/fq-card-engine/src/templates/board/action-bar.hbs",
        "modules/fq-card-engine/src/templates/board/character-frames.hbs",
        "modules/fq-card-engine/src/templates/chat-message.hbs",
        "modules/fq-card-engine/src/templates/dialog-play.hbs",
        "modules/fq-card-engine/src/templates/advancement/stat-tiles.hbs",
        "modules/fq-card-engine/src/templates/advancement/ability-tiles.hbs",
        "modules/fq-card-engine/src/templates/advancement/level-up-choice.hbs",
        // Partiel de l'étape « Cartes » : il doit être enregistré avant son premier
        // rendu, que le grimoire ait été ouvert ou non.
        "modules/fq-card-engine/src/templates/spellbook/spellbook-view.hbs",
        "modules/fq-card-engine/src/templates/advancement/cards-step.hbs"];

    const preloaded = foundry.applications.handlebars.loadTemplates(templatePaths).then(
        () => console.info("Better Hand templates preloaded"),
        error => console.error("fq-card-engine | les gabarits n'ont pas pu être préchargés", error)
    );

    foundry.documents.collections.Actors.registerSheet("dnd5e", FqCharacterSheet, {
        label: "FQCARDENGINE.SheetCharacter", types: ["character"], makeDefault: true,
    });

    foundry.documents.collections.Actors.registerSheet("dnd5e", FqNpcSheet, {
        label: "FQCARDENGINE.SheetNPC", types: ["npc"], makeDefault: true,
    });

    foundry.applications.apps.DocumentSheetConfig.registerSheet(Item, "dnd5e", FqItemSheet, {
        label: "FQCARDENGINE.SheetItem",
        types: ["weapon", "feat", "equipment", "consumable", "spell"],
        makeDefault: true,
    });

    foundry.applications.apps.DocumentSheetConfig.registerSheet(Cards, "core", FqCardsSheet, {
        label: "FQCARDENGINE.SheetCards", types: ["deck"], makeDefault: true
    });

    foundry.applications.apps.DocumentSheetConfig.registerSheet(Card, "core", FqCardSheet, {
        label: "FQCARDENGINE.SheetCard", makeDefault: true
    });

    // Sous « Limitation des droits du joueur », un joueur ne fait passer aucune
    // carte d'un jeu à un autre en la déposant sur une feuille de Cards (deck,
    // main, défausse et FqCardsSheet héritent de ce _onDrop) ; règle partagée avec
    // la barre de main (cf. `restrictCardsConfigDrop`).
    libWrapper.register(FqCardEngineModule.moduleName, "foundry.applications.sheets.CardsConfig.prototype._onDrop", restrictCardsConfigDrop, "MIXED");

    // Le noyau réserve le HUD du jeton au MJ et à ses propriétaires : un joueur
    // n'y trouve donc aucun bouton de ciblage sur les jetons d'autrui, pourtant
    // les cibles de ses cartes. Ces deux enveloppes rouvrent le HUD au clic droit
    // sur ces jetons, sans toucher à la sélection du joueur ; `renderTokenHUD` le
    // réduit alors au seul ciblage. Le jeton de dnd5e (`Token5e`) hérite de ces
    // deux méthodes sans les redéfinir : envelopper la classe de base suffit.
    libWrapper.register(FqCardEngineModule.moduleName, "foundry.canvas.placeables.Token.prototype._canHUD", TokenHud.canOpenHudOnForeignToken, "MIXED");
    libWrapper.register(FqCardEngineModule.moduleName, "foundry.canvas.placeables.Token.prototype._onClickRight", TokenHud.openHudOnForeignToken, "MIXED");

    // Sous « Limitation des droits du joueur », les PV d'une montée de niveau
    // sont pris à la moyenne : l'enveloppe la pose dès la passe d'ouverture du
    // flux d'avancement, qui se rend alors sans champ de saisie ni dé de vie.
    libWrapper.register(FqCardEngineModule.moduleName, "dnd5e.documents.advancement.HitPointsAdvancement.prototype.apply", HitPointsGuard.forceAverage, "WRAPPER");

    // Réglage « Pas de don à l'amélioration de caractéristiques » : dnd5e tire
    // de ce seul accesseur toute l'offre de dons du flux d'avancement — section
    // des dons, don recommandé, recherche, type posé d'office à « asi ». En
    // règles 2024 il est vrai pour toute amélioration de classe sans réglage du
    // système pour l'éteindre ; en 2014 il suit la variante « Autoriser les
    // dons ». Relu à chaque appel, le réglage vaut sans rechargement.
    libWrapper.register(FqCardEngineModule.moduleName, "dnd5e.documents.advancement.AbilityScoreImprovementAdvancement.prototype.allowFeat",
        function (wrapped) {
            return game.settings.get(FqCardEngineModule.moduleName, "NoFeatsOnAbilityImprovement") ? false : wrapped();
        }, "MIXED");

    // Sous « Limitation des droits du joueur », le mode jeu est verrouillé sur
    // TOUTES les feuilles d'objet, et pas seulement sur les cinq types que le
    // module enregistre : l'espèce, l'historique, la classe ou un conteneur
    // gardent la feuille de dnd5e, dont la bascule d'édition ne tient qu'au droit
    // sur le document.
    libWrapper.register(FqCardEngineModule.moduleName, "dnd5e.applications.item.ItemSheet5e.prototype._configureRenderOptions", lockItemSheetPlayMode, "WRAPPER");

    if (game.settings.get(FqCardEngineModule.moduleName, "PlayerLimitCardsRight")) {
        CONFIG.FqCardEngine.options.playerLimitCardsRight = true;
    }

    // Les serveurs de peinture des cartes (dégradés des bulles, textures de
    // classe, masque du socle) entrent dans la page une seule fois, avant la
    // première carte : chaque carte s'y réfère au lieu d'en porter sa copie.
    DisplayCard.ensureCardDefs();

    // Sous « Limitation des droits du joueur », le réglage « Nombre de mains »
    // quitte la fenêtre de configuration du joueur : le moteur lui pose une
    // barre par personnage, et il lui reste les boutons + et − de la barre
    // d'outils pour en afficher une de plus ou de moins. Le réglage reste écrit
    // par le moteur et par le bouton +, qui s'en servent pour créer les barres.
    // Le changement de la limitation recharge la page : décider ici, une fois,
    // suffit.
    if (Constants.isPlayerRightsLimited) {
        const handCount = game.settings.settings.get(FqCardEngineModule.moduleName + ".HandCount");
        if (handCount) {
            handCount.config = false;
        }
    }

    // Une barre de main inclut un partiel (`hand-tools.hbs`), qui doit être
    // enregistré avant son rendu : le conteneur et ses barres attendent la fin
    // du préchargement.
    preloaded.then(() => foundry.applications.handlebars.renderTemplate(
        "modules/fq-card-engine/src/templates/board/hand-container.hbs", {}
    )).then(content => {
        content = $(content);
        $("#ui-bottom").append(content);
        CONFIG.FqCardEngine.options.draggable = game.settings.get(FqCardEngineModule.moduleName, "Draggable");
        FqCardEngineModule.setupPosition();
        let count = game.settings.get(FqCardEngineModule.moduleName, "HandCount");
        count = count ? count : 1;
        // Le multi-barres vaut pour tout le monde : un joueur peut posséder
        // plusieurs personnages pourvus d'une main FQ et les jouer de front.
        count = Math.min(count, FqCardEngineModule.handMax);
        for (let i = 0; i < count; i++) {
            new HandBoard(i);
        }
        // Un joueur a une barre par personnage qu'il possède : celles qui
        // manquent au réglage sont créées dès l'ouverture, puis à mesure qu'un
        // personnage lui arrive — sa main vient d'être construite, ou sa fiche
        // vient de lui être confiée.
        FqCardEngineModule.ensurePlayableBars();
        Hooks.on("fq-card-engine.deckRebuilt", () => FqCardEngineModule.ensurePlayableBars());
        // Les barres ne prennent d'office que les personnages du groupe
        // principal : elles se refont aussi quand ses membres changent, et
        // quand le monde en désigne un autre.
        Hooks.on("updateActor", (actor, change) => {
            if (change?.ownership !== undefined || change?.system?.members !== undefined) {
                FqCardEngineModule.refreshPlayableBars();
            }
        });
        for (const hook of ["createSetting", "updateSetting"]) {
            Hooks.on(hook, setting => {
                if (setting?.key === "dnd5e.primaryParty") {
                    FqCardEngineModule.refreshPlayableBars();
                }
            });
        }
        if (game.settings.get(FqCardEngineModule.moduleName, "DisplayHandName")) {
            $("#fq-card-engine-container").addClass("show-names");
        }
        $(".fq-card-engine-hide-show").click(function () {
            $("#fq-card-engine-hands-container").toggleClass("hidden");
        });
        // + et − ne font qu'afficher plus ou moins de barres : celles qu'on
        // masque gardent leur acteur et leurs cartes, et reparaissent quand le
        // tour de combat revient à leur acteur. Le + définit une barre de plus
        // quand toutes sont déjà affichées.
        $(".fq-card-engine-add-bar").click(function () {
            FqCardEngineModule.showMoreHandBars();
        });
        $(".fq-card-engine-subtract-bar").click(function () {
            FqCardEngineModule.showFewerHandBars();
        });
        // Clic sur la carte d'un message de chat : affiche la carte SVG en grand,
        // à l'identique du voile de la feuille de deck. On retrouve la carte via son
        // id (elle a pu être défaussée) ; repli sur l'image simple si introuvable.
        $(document).on("click", ".fq-card-engine-message-card", function (e) {
            const el = e.currentTarget;
            const cardId = el.dataset.cardId;
            let card = null;
            if (cardId) {
                for (const stack of game.cards) {
                    const found = stack.cards.get(cardId);
                    if (found) {
                        card = found;
                        break;
                    }
                }
            }
            if (!card) {
                // La carte n'existe plus (éphémère détruite, copie générée supprimée) :
                // on la reconstruit en document temporaire depuis la copie stockée dans
                // les flags du message au moment du jeu.
                const messageId = el.closest("[data-message-id]")?.dataset.messageId;
                const cardData = game.messages.get(messageId)
                    ?.getFlag(FqCardEngineModule.moduleName, "card");
                if (cardData) {
                    card = new Card.implementation(cardData);
                }
            }
            if (card) {
                DisplayCard.showCardOverlay(card);
                return;
            }
            // Repli : message antérieur au stockage de la copie → image simple.
            const src = el.dataset.img;
            if (src) {
                new ImagePopout(src, {title: el.getAttribute("title"), shareable: true}).render(true);
            }
        });
        //initialize Options from saved settings
        CONFIG.FqCardEngine.options.cardClick = game.settings.get(FqCardEngineModule.moduleName, "CardClick");
        if (game.settings.get(FqCardEngineModule.moduleName, "HideMessages")) {
            CONFIG.FqCardEngine.options.hideMessages = true;
        }
        if (game.settings.get(FqCardEngineModule.moduleName, "GMUsingCards")) {
            CONFIG.FqCardEngine.options.GMUsingCards = true;
        }
        if (game.settings.get(FqCardEngineModule.moduleName, "BetterChatMessages")) {
            CONFIG.FqCardEngine.options.betterChatMessages = true;
        }
        if (game.settings.get(FqCardEngineModule.moduleName, "FaceUpMode")) {
            CONFIG.FqCardEngine.options.faceUpMode = true;
        }
        game.socket.on(FqCardEngineModule.eventName, data => {
            if (data.action === "rerender") {
                FqCardEngineModule.rerender();
            } else if (data.action === "reposition") {
                FqCardEngineModule.setupPosition();
            } else if (data.action === "reload") {
                FqCardEngineModule.restore();
            }
        });
        FqCardEngineModule.restore();

        FqCardEngineModule.updateCharGauges();
        $(document).on("click", "#fq-char-gauges-toggle", () => {
            FqCardEngineModule.toggleCharGauges();
        });

        // L'ordre des barres suit le combat : l'acteur dont c'est le tour descend
        // en bas de la pile à chaque changement de tour, et tout le monde reprend
        // son ordre naturel à la fin du combat.
        for (const hook of ["updateCombat", "createCombat", "deleteCombat", "updateCombatant"]) {
            Hooks.on(hook, () => FqCardEngineModule.sortHandBars());
        }
        // Au début d'un combat, chaque combattant que l'utilisateur peut jouer
        // trouve sa barre — et de même quand le client arrive dans un combat
        // déjà démarré, une fois le monde chargé : avant, aucun combat n'est
        // encore celui que l'utilisateur regarde. `updateCombat` et non
        // `combatStart`, que seul le client qui démarre le combat reçoit.
        const provideCombatBars = combat => FqCardEngineModule.provideCombatBars(combat)
            .catch(error => console.error("fq-card-engine | les barres du combat n'ont pas pu être pourvues", error));
        if (game.ready) {
            provideCombatBars();
        } else {
            Hooks.once("ready", () => provideCombatBars());
        }
        Hooks.on("updateCombat", combat => provideCombatBars(combat));


        const savedScale = game.settings.get(FqCardEngineModule.moduleName, "HandScaleFloat") ?? 1.0;
        const slider = document.getElementById("fq-size-slider");
        if (slider) {
            slider.value = savedScale;
        }
        const savedViewWidth = game.settings.get(FqCardEngineModule.moduleName, "HandViewWidth") ?? 1.0;
        const widthSlider = document.getElementById("fq-width-slider");
        if (widthSlider) {
            widthSlider.value = savedViewWidth;
        }
        document.getElementById("fq-card-engine-container")
            ?.style.setProperty("--fq-scale", savedScale);
        FqCardEngineModule.updateSize();
        FqCardEngineModule.applyFan();

        $("#fq-size-slider").on("input", function () {
            const scale = parseFloat(this.value);
            document.getElementById("fq-card-engine-container")
                ?.style.setProperty("--fq-scale", scale);

            // Persiste dans les settings (optionnel — utilise un setting "client")
            game.settings.set(FqCardEngineModule.moduleName, "HandScaleFloat", scale);

            FqCardEngineModule.updateSize();
            FqCardEngineModule.applyFan();
        });

        // Largeur visible : borne la place prise à l'écran par la pile de barres.
        $("#fq-width-slider").on("input", function () {
            game.settings.set(FqCardEngineModule.moduleName, "HandViewWidth", parseFloat(this.value));
            FqCardEngineModule.updateViewport();
        });

        // La borne est exprimée en pixels de place disponible : un écran qui
        // change de taille la périme.
        window.addEventListener("resize", () => FqCardEngineModule.updateViewport());
    });
});
