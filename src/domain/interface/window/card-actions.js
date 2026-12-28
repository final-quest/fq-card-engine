import Constants from "../../constants.js";
import DisplayCard from "../card-svg/display-card.js";
import TargetingView from "../targeting/targeting-view.js";
import ZoneTargeting from "../targeting/zone-targeting.js";
import AdjacentTargeting from "../targeting/adjacent-targeting.js";
import CombatTargeting from "../targeting/combat-targeting.js";
import TargetDistanceTooltip from "../targeting/target-distance-tooltip.js";
import ObjectUtils from "../../../core/utils/object.utils.js";
import Minion from "../../engine/shared/minion.js";
import PlayCard from "../../engine/play-card.js";
import FormError from "../../../core/error/form-error.model.js";
import CardEffect from "../../engine/shared/card-effect.js";
import ResourceHandler from "../../engine/shared/resource-handler.js";
import CardFqSystem from "../../system/cards/card-fq-system.mjs";
import PreparedCard from "../../engine/prepared-card.js";
import ReactiveTargets from "../../engine/reaction/reactive-targets.js";
import DiscardForAction from "../../engine/discard-for-action.js";
import CardDestruction from "./card-destruction.js";
import UiSound from "../ui-sound.js";
import ChoiceButtons from "./choice-buttons.js";
import PlayFrame from "./play-frame.js";
import XyPills from "./xy-pills.js";
import DiscardCost from "../../engine/shared/discard-cost.js";
import {PILE_TYPE, stackActor} from "../../trading/card-stacks.js";
import ActorContext from "../../actor-context.js";

// Correspondance verdict de ciblage (`ResourceHandler.TARGETING_VERDICT`) → clé du
// message d'erreur du formulaire de jeu. `OK` n'y figure pas (aucune erreur levée).
// Construite depuis les constantes de verdict : une désynchronisation des valeurs
// serait silencieuse (aucune erreur levée = carte jouée sans garde).
const TARGETING_FORM_ERROR = {
    [ResourceHandler.TARGETING_VERDICT.NO_TARGET]: "FQCARDENGINE.DialogPlayFormErrorNoTarget",
    [ResourceHandler.TARGETING_VERDICT.MULTIPLE_NOT_ALLOWED]: "FQCARDENGINE.DialogPlayFormErrorNoMultipleTarget",
    [ResourceHandler.TARGETING_VERDICT.TOO_MANY]: "FQCARDENGINE.DialogPlayFormErrorTooManyTargets",
    [ResourceHandler.TARGETING_VERDICT.NO_CASTER_TOKEN]: "FQCARDENGINE.DialogPlayFormErrorNoTokenOnScene",
    [ResourceHandler.TARGETING_VERDICT.OUT_OF_REACH]: "FQCARDENGINE.DialogPlayFormErrorOutOfReach",
    [ResourceHandler.TARGETING_VERDICT.BLOCKED_BY_WALL]: "FQCARDENGINE.DialogPlayFormErrorBlockedByWall",
};

// Gabarit de la face d'une carte : rendu avec le dialogue, puis seul à chaque
// changement de choix (les bulles de coût, de portée et de toucher en dépendent).
const CARD_SVG_TEMPLATE = "modules/fq-card-engine/src/templates/partials/card-svg.hbs";

// Icône du bouton principal (classes FontAwesome) : l'éclair joue la carte, le
// sablier l'arme.
const PLAY_ICON = "fas fa-bolt";
const PREPARE_ICON = "fas fa-hourglass-start";

// Classe du bouton principal tant qu'une variable X/Y attend sa valeur : il est
// inactif, et son infobulle dit laquelle choisir (le message du refus au jeu).
const WAITING_CLASS = "fq-play-btn--waiting";

// Classe du dialogue d'une carte ARMÉE : ses boutons de jeu sont masqués, seul
// « Annuler la préparation » est proposé (voir dialog-play.css).
const ARMED_CLASS = "fq-play-armed";

// Le bouton « Annuler la préparation » d'une carte armée.
const UNPREPARE_SELECTOR = "button[data-action=\"unprepare\"]";
const XY_MISSING_KEY = {
    XXX: "FQCARDENGINE.DialogPlayFormErrorXXX",
    YYY: "FQCARDENGINE.DialogPlayFormErrorYYY"
};

// Coûts dont dépend le grisé d'une pastille X/Y. Tiré aux dés, un coût ne se
// juge pas d'avance : son verdict changerait d'un affichage à l'autre.
const XY_COST_FIELDS = ["hp", "action", "mana", "zeal", "drop"];
const hasRandomCost = choice => XY_COST_FIELDS.some(field => /\d*d\d+/i.test(String(choice?.[field] ?? "")));

// Dialogue « Jouer la carte » actuellement ouvert. Une seule instance doit
// exister à la fois : le mode ciblage (hook `targetToken`, barre flottante,
// outil « target ») est global, deux dialogues ouverts se marcheraient dessus.
// Ouvrir un nouveau dialogue ferme le précédent (voir `playDialog`).
let openPlayDialog = null;

/**
 * Interactions de jeu sur une carte : clic, retournement, dialogue « Jouer la
 * carte », validation/défausse, affichage image, ouverture de main et tri.
 * Extrait de la façade `FqCardEngineModule` ; réassemblé par spread dans
 * `init-engine.js`. Les méthodes utilisant `this` restent appelées via la façade.
 */
export default {
    //one of the cards was clicked, based on options pick what to do
    /**
     * Réagit au clic sur une carte selon le réglage `cardClick` : ouvrir le
     * dialogue de jeu, ouvrir la main, ou afficher l'image de la carte.
     *
     * @param {Cards} currentCards - Le jeu de cartes contenant la carte cliquée.
     * @param {Card}  card         - La carte cliquée.
     *
     * @returns {Promise<void>}
     */
    cardClicked: async function (currentCards, card) {
        let option = CONFIG.FqCardEngine.options.cardClick;
        if (option === "play_card") {
            this.playDialog(currentCards, card);
        } else if (option === "open_hand") {
            this.openHand(currentCards);
        } else if (option === "card_image") {
            this.showCardImage(card);
        }
    },

    //Flip the card the player right clicked on
    /**
     * Retourne la carte sur laquelle le joueur a fait un clic droit, si celui-ci
     * en est propriétaire (avertit sinon).
     *
     * @param {Card} card - La carte à retourner.
     *
     * @returns {Promise<void>}
     */
    flipCard: async function (card) {
        if (card.permission !== CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER) {
            return ui.notifications.warn(game.i18n.localize("FQCARDENGINE.NoPermission"));
        }
        card.flip();
    },

    /**
     * Sacrifie une carte de la main contre un point d'action (Maj + clic gauche,
     * réglage de monde `DiscardForAction`) : vérifie le geste, anéantit la carte
     * à l'écran, puis la défausse et rend le point d'action.
     *
     * Le verdict tombe AVANT l'animation : un geste refusé n'anéantit rien, et
     * l'écriture n'a lieu qu'une fois la carte consumée — l'animation ne joue
     * donc jamais sur une carte qui reste en main.
     *
     * @param {Cards}  currentCards - La main dont la carte sort.
     * @param {Card}   card         - La carte sacrifiée.
     * @param {number} [barId]      - L'identifiant de la barre qui l'affiche (pour l'animation).
     *
     * @returns {Promise<void>}
     */
    discardForAction: async function (currentCards, card, barId) {
        if (!DiscardForAction.verify(currentCards, card)) {
            return;
        }
        UiSound.play(UiSound.EVENT.SACRIFICE);
        // L'image de dos accompagne l'ordre : c'est elle que l'animation montre
        // au demi-tour (`getImgFromCard` avec une face nulle = le dos).
        await CardDestruction.play(card.id, barId, DisplayCard.getImgFromCard(card, null));
        if (!await DiscardForAction.discard(currentCards, card)) {
            // Carte finalement restée en main (pile absente, transfert refusé) :
            // elle doit réapparaître, sans attendre un rendu sans rapport.
            CardDestruction.restore(card.id, barId);
        }
    },

    /**
     * Ouvre le dialogue « Jouer la carte » : prépare toutes les données
     * d'affichage (visuel de la carte, stats du personnage et des cibles, choix,
     * variables X/Y, défausses disponibles), branche la navigation entre cartes de
     * la main, et déclenche le jeu (ou l'armement d'une carte réactive) à la
     * validation — plus, pour le MJ seul, la défausse à la main.
     *
     * Une carte à plusieurs choix montre un bouton par choix à la place du bouton
     * « Jouer » : un premier clic sélectionne le choix et redessine la carte pour
     * lui, un clic sur le choix sélectionné la joue (voir {@link ChoiceButtons}).
     *
     * Les variables X et Y se choisissent sur des pastilles, une par valeur entre
     * les bornes du choix sélectionné ; le bouton qui joue la carte reste inactif
     * tant qu'une variable attend sa valeur (voir {@link XyPills}).
     *
     * Une carte ARMÉE (réactive préparée) ne se joue pas telle quelle : le
     * dialogue montre le choix et les valeurs préparés, et « Annuler la
     * préparation » y remplace les boutons de jeu. Annuler la préparation ne
     * ferme pas la fenêtre : elle retrouve ses boutons de jeu.
     *
     * @param {Cards} currentCards - La main courante contenant la carte.
     * @param {Card}  card         - La carte à jouer.
     *
     * @returns {Promise<void>}
     */
    async playDialog(currentCards, card) {
        let img = DisplayCard.getImgFromCard(card);
        let name = DisplayCard.getNameFromCard(card);

        // L'ACTEUR de la main, et lui seul : c'est lui qui joue la carte et c'est
        // de lui que sortiront action, mana, zèle et points de vie — jamais le
        // personnage attitré de l'utilisateur, qui peut en tenir plusieurs.
        const character = stackActor(currentCards);
        if (!character) {
            ui.notifications.warn(game.i18n.localize("FQCARDENGINE.NoOwnedCharacter"));
            return;
        }
        if (character.isOwner !== true) {
            return ui.notifications.warn(game.i18n.localize("FQCARDENGINE.NoPermission"));
        }
        // Tout ce que le dialogue affiche (jetons d'arme, portées, panneau de
        // ciblage) parle désormais de CET acteur, y compris ce qui se rafraîchit
        // après coup au survol ou au ciblage.
        ActorContext.focus(character.id);

        // ── Récupération des cartes navigables (mêmes filtres que la main) ──
        const handCards = [...currentCards.cards].sort(FqCardEngineModule.cardSort); // toutes les cartes de la main courante
        const currentIndex = handCards.findIndex(c => c.id === card.id);

        const discards = game.cards.filter(c => (c !== currentCards) && (c.system.fq.type === PILE_TYPE) && c.testUserPermission(game.user, "LIMITED"))
            .sort((a, b) => Number(b.system.fq.owner === character.id) - Number(a.system.fq.owner === character.id));

        if (!discards.length) return ui.notifications.warn("FQCARDENGINE.WarningPileMissingForPlayer", {localize: true});
        if (currentCards.permission !== CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER) {
            return ui.notifications.warn(game.i18n.localize("FQCARDENGINE.NoPermission"));
        }

        if (!card.system.fq?.choices?.length) {
            return ui.notifications.warn(game.i18n.localize("FQCARDENGINE.WarningMsgCardNotImplemented"));
        }

        let initCardContents = card.system.fq.choices;
        let cardContents = ObjectUtils.deepCopy(card.system.fq.choices);
        // Libellé localisé pour le bouton de chaque choix ; la valeur (`name`)
        // reste brute car elle sert de clé de correspondance à la validation.
        cardContents.forEach(cc => cc.localizedName = game.i18n.localize(cc.name));
        // Carte à plusieurs choix : un bouton par choix remplace le bouton
        // « Jouer » (voir `ChoiceButtons`). Carte à un seul choix : rien ne change.
        const severalChoices = cardContents.length > 1;

        let firstChoice = cardContents[0];

        const {hasXVariable, hasYVariable, hasVariables} = CardFqSystem.choiceVariables(firstChoice);

        // Carte ARMÉE : le dialogue ne propose plus de la jouer, seulement d'annuler
        // sa préparation. Il montre alors ce qui a été préparé — le choix retenu et
        // ses valeurs X/Y — et non le premier choix de la carte. L'état vit le temps
        // du dialogue : annuler la préparation le lève SANS fermer la fenêtre, qui
        // retrouve alors ses boutons de jeu (voir `wire`).
        const preparation = PreparedCard.getPreparation(card);
        let armed = !!preparation;
        const shownChoice = (preparation && cardContents.find(cc => cc.name === preparation.fd?.nameContent))
            || firstChoice;

        // Panneau de ciblage
        // (source de vérité unique → « ce qu'on voit = ce qui bloque »). Calculé pour le
        // choix montré au rendu initial ; recalculé en direct par le dialogue rendu
        // (voir `wire` : au ciblage/déciblage et au changement de choix).
        const panel = ActorContext.runAsSync(character, () => TargetingView.build(shownChoice, {}));

        const charStats = character ? {
            name: character.name,
            img: character.img,
            hpValue: character.system?.attributes?.hp?.value ?? 0,
            hpMax: character.system?.attributes?.hp?.max ?? 1,
            hpPct: Math.round(((character.system?.attributes?.hp?.value ?? 0) / (character.system?.attributes?.hp?.max ?? 1)) * 100),
            actionValue: character.system?.fq?.action?.value ?? 0,
            actionMax: character.system?.fq?.action?.max ?? 1,
            actionPct: Math.round(((character.system?.fq?.action?.value ?? 0) / (character.system?.fq?.action?.max ?? 1)) * 100),
            manaValue: character.system?.fq?.mana?.value ?? 0,
            manaMax: character.system?.fq?.mana?.max ?? 1,
            manaPct: Math.round(((character.system?.fq?.mana?.value ?? 0) / (character.system?.fq?.mana?.max ?? 1)) * 100),
            zealValue: character.system?.fq?.zeal?.value ?? 0,
            zealMax: character.system?.fq?.zeal?.max ?? 1,
            zealPct: Math.round(((character.system?.fq?.zeal?.value ?? 0) / (character.system?.fq?.zeal?.max ?? 1)) * 100),
            critical: character.system?.fq?.attributes?.critical ?? 0,
            evasion: character.system?.fq?.attributes?.evasion ?? 0,
            sacrificedMinion: character.system?.fq?.minions?.sacrificedMinion ?? 0,
            rangeBonus: character.system?.fq?.bonus?.range ?? 0,
            damageBonus: character.system?.fq?.bonus?.damage ?? "",
            healBonus: character.system?.fq?.bonus?.heal ?? "",
            showSacrifice: (character.system?.fq?.minions?.sacrificedMinion ?? 0) > 0,
            showRangeBonus: (character.system?.fq?.bonus?.range ?? 0) > 0,
            showDamageBonus: DisplayCard.hasBonusStr(character.system?.fq?.bonus?.damage),
            showHealBonus: DisplayCard.hasBonusStr(character.system?.fq?.bonus?.heal),
        } : null;

        let description = DisplayCard.getDescriptionFromCard(card);
        // Gardés pour redessiner la face seule au changement de choix : le titre
        // ne change pas, et le même suffixe SVG évite deux motifs d'illustration.
        const titleSize = DisplayCard.getTitleSizeForCardSvg(name);
        const svgUid = DisplayCard.nextSvgUid();

        const html = await foundry.applications.handlebars.renderTemplate("modules/fq-card-engine/src/templates/dialog-play.hbs", {
            card,
            img: img,
            name: name,
            back: (card.face == null),
            description: description,
            descriptionSize: DisplayCard.getDescriptionSizeForCardSvg(description),
            titleSize,
            svgUid,
            ...DisplayCard.buildBubbleData(shownChoice, card),

            discards,
            panel,
            charStats,
            hasSeveralDiscards: discards.length > 1,
            cardContents,
            hasVariables,
            hasXVariable,
            hasYVariable,
            severalChoices,
            // Le choix sélectionné à l'ouverture : celui dont la carte montre les bulles.
            selectedChoiceName: shownChoice.name,
            // Croix d'emplacement : inutile quand la zone posée fixe déjà la case.
            minions: firstChoice.minionsOnZone ? 0 : firstChoice.minions?.length,
            hasBeenPlayed: firstChoice.hasBeenPlayed,
            isFQInnate: card.system?.fq?.isInnate,
            isPlayedThisRound: CardFqSystem.isPlayedThisRound(firstChoice),
        });

        // ── Bouton principal : « Jouer » ou « Préparer » ──
        // Une carte réactive est refusée au jeu pendant le tour de son porteur.
        // Plutôt que de la lui interdire sèchement, le dialogue lui propose de
        // l'ARMER : le moteur la jouera seul dès que ses conditions seront
        // réunies hors de son tour. Le verdict porte sur le CHOIX SÉLECTIONNÉ
        // (une carte peut mêler choix réactif et choix ordinaire), d'où le
        // rafraîchissement du libellé au changement de choix (voir `wire`).
        const isPrepareMode = (cardContent) => PreparedCard.isOwnTurn(character) && PreparedCard.isPreparable(cardContent);

        // Ce qu'un clic sur le bouton principal fera de ce choix : le jouer, ou l'armer.
        const mainAction = (cardContent) => game.i18n.localize(isPrepareMode(cardContent)
            ? "FQCARDENGINE.PrepareCard" : "FQCARDENGINE.PlayCard");

        // Ce que montre le bouton principal. Carte à un seul choix : l'action
        // elle-même. Carte à plusieurs choix : le NOM du choix, traduit — c'est
        // alors l'icône qui dit si le clic joue la carte (éclair) ou l'arme (sablier).
        // `text` est le libellé en clair, celui que le dialogue peint lui-même
        // (voir `PlayFrame.paintButton`) ; `label`, remis à Foundry, est échappé.
        // Une carte à un seul choix ne s'arme pas autrement qu'elle ne se joue :
        // son icône reste l'éclair.
        const mainButton = (cardContent) => {
            const text = severalChoices ? cardContent.localizedName : mainAction(cardContent);
            return {
                icon: severalChoices && isPrepareMode(cardContent) ? PREPARE_ICON : PLAY_ICON,
                label: foundry.utils.escapeHTML(text),
                text
            };
        };

        // Joue (ou arme) le choix SÉLECTIONNÉ. Callback unique, partagé par tous
        // les boutons de choix : seul le bouton entouré laisse passer son clic, et
        // la touche Entrée — qui soumet le bouton par défaut — joue ainsi le choix
        // entouré, jamais le premier de la carte.
        const playSelected = root => {
            try {
                // Carte armée : ses boutons de jeu sont masqués, mais la touche Entrée
                // soumet toujours le bouton par défaut — elle ne doit rien jouer.
                if (armed) {
                    throw new FormError(game.i18n.localize("FQCARDENGINE.DialogPlayFormErrorPrepared"));
                }
                const {to, fd, cardContent} = this.getCardContent(root, cardContents, discards);
                const ctx = {firstChoice, cardContents, hasVariables, initCardContents, currentCards, card};
                if (isPrepareMode(cardContent)) {
                    this.prepareValidatedCard(to, fd, cardContent, ctx);
                    return;
                }
                this.playValidatedCard(to, fd, cardContent, ctx);
            } catch (error) {
                // Un jeu refusé s'entend. L'erreur poursuit sa route jusqu'au
                // bouton (voir `submitWith`), qui en affiche le message sans rien
                // jouer ni fermer.
                if (error instanceof FormError) {
                    UiSound.play(UiSound.EVENT.REFUSE);
                }
                throw error;
            }
        };

        // Ce que fait un bouton du dialogue une fois soumis : son action, puis
        // la fermeture. Une action refusée — une `FormError`, comme toute autre
        // erreur — affiche son message et laisse la fenêtre ouverte, rien n'étant
        // joué. Le dialogue ne se ferme donc jamais seul (`closeOnSubmit: false`).
        const submitWith = run => async (_event, _button, dialog) => {
            try {
                run(dialog.element);
            } catch (error) {
                ui.notifications.error(error.message);
                if (!(error instanceof FormError)) {
                    console.error("fq-card-engine | Bouton du dialogue de jeu en échec", error);
                }
                return;
            }
            await dialog.close();
        };
        const submitSelected = submitWith(playSelected);

        let buttons = severalChoices
            ? ChoiceButtons.build(cardContents, mainButton, submitSelected)
            : [{action: "ok", ...mainButton(firstChoice), default: true, callback: submitSelected}];
        // Le bouton que joue la touche Entrée (voir `playSelected`).
        const defaultButton = severalChoices ? ChoiceButtons.buttonId(0) : "ok";

        // Carte armée : « Annuler la préparation » prend la PLACE des boutons qui
        // la joueraient, masqués tant qu'elle est armée. Pour la jouer à la main —
        // ou l'armer autrement — le joueur annule d'abord sa préparation : la
        // fenêtre reste ouverte et retrouve ses boutons de jeu. Le clic est
        // intercepté par le dialogue rendu (voir `wire`) ; ce callback n'est
        // que le repli du bouton de Foundry, qui fermerait la fenêtre.
        if (preparation) {
            buttons = [...buttons, {
                action: "unprepare",
                icon: "fas fa-hourglass-end",
                label: game.i18n.localize("FQCARDENGINE.CancelPreparedCard"),
                callback: submitWith(() => PreparedCard.cancel(card))
            }];
        }

        // Défausse à la main : outil d'arbitrage réservé au MJ. Un joueur ne sort
        // une carte de sa main qu'en la jouant, ou en la payant comme coût en
        // défausse d'une autre carte. Les cartes éphémères en sont exclues, même
        // pour le MJ : les défausser les rendrait récupérables au lieu de les
        // détruire. Les cartes innées se défaussent comme les autres : la
        // distribution automatique les remettra en main.
        if (game.user?.isGM && !CardFqSystem.hasEphemeralChoice(card)) {
            buttons = [...buttons, {
                action: "discard",
                icon: "fas fa-trash",
                label: game.i18n.localize("FQCARDENGINE.DiscardCard"),
                callback: submitWith(root => {
                    const {to, fd, cardContent} = this.getCardContent(root, cardContents, discards);
                    ActorContext.runAs(character,
                        () => PlayCard.discardCard(to, fd, cardContent, card, currentCards));
                })
            }];
        }

        // Ferme le dialogue « Jouer » déjà ouvert (le cas échéant) avant d'afficher
        // celui-ci : garantit une instance unique et déclenche le nettoyage du mode
        // ciblage du précédent, à sa fermeture.
        if (openPlayDialog) {
            await openPlayDialog.close();
            openPlayDialog = null;
        }

        // Ce qu'il faut défaire à la fermeture de CE dialogue : posé à son rendu.
        let cleanup = () => {};

        // Câble le dialogue une fois rendu : `app` est le dialogue, `app.element`
        // sa racine dans la page.
        const wire = (app) => {
            const root = app.element;
            openPlayDialog = app;
            DisplayCard.fitDescriptionSize(root);

            // La croix du calque ferme le dialogue (celle de Foundry est masquée).
            root.querySelector(".fq-play-close")?.addEventListener("click", () => app.close());

            // ── Panneau de ciblage actif + mode ciblage ──
            // Câblé AVANT le garde de navigation ci-dessous pour ne pas dépendre de la
            // présence des boutons prev/next. Le view-model partagé alimente le panneau
            // (rendu initial + refresh live) et la barre du mode ciblage.
            let targetingBar = null;

            // Recalcule le view-model pour le CHOIX SÉLECTIONNÉ (cohérent avec le garde-fou).
            const currentView = () => {
                const {fd, cardContent} = this.getCardContent(root, cardContents, discards);
                return ActorContext.runAsSync(character, () => TargetingView.build(cardContent, fd));
            };

            const updateBar = (view) => {
                const label = targetingBar?.querySelector(".fq-play-targeting-bar-label");
                if (label) {
                    label.classList.toggle("fq-play-target--oor", view.tooMuchTargets);
                    label.textContent = `${game.i18n.localize("FQCARDENGINE.TargetingPanelInProgress")} ${view.count} / ${view.requiredLabel ?? view.required}`;
                }
            };

            // Re-rend le partial dans `.fq-play-targets-content` (et la barre si active).
            const renderPanel = async () => {
                const content = root.querySelector(".fq-play-targets-content");
                if (!content) return;
                const view = currentView();
                content.innerHTML = await foundry.applications.handlebars.renderTemplate(
                    "modules/fq-card-engine/src/templates/partials/targeting-panel.hbs", view
                );
                if (targetingBar) updateBar(view);
            };

            const refreshDescription = () => {
                const box = root.querySelector(".fq-card-description-box");
                const span = box?.querySelector(".fq-card-description");
                if (!box || !span) return;
                const {fd} = this.getCardContent(root, cardContents, discards);
                const description = ActorContext.runAsSync(character,
                    () => DisplayCard.getDescriptionFromCard(card, card.face, {xValue: fd.XXX, yValue: fd.YYY}));
                span.innerHTML = DisplayCard.wrapEmojiTooltips(description);
                box.style.fontSize = `${DisplayCard.getDescriptionSizeForCardSvg(description)}px`;
                DisplayCard.fitDescriptionSize(box);
            };

            // La face de la carte suit le CHOIX SÉLECTIONNÉ : coûts, portée,
            // réactivité, rejouabilité et toucher se lisent sur ses bulles. Elle
            // est redessinée depuis le choix D'ORIGINE de la carte, jamais depuis
            // la copie de travail, qu'une tentative de jeu refusée a pu recalculer
            // (caractéristiques substituées, bonus de portée déjà compté).
            let cardFaceRender = 0;
            const refreshCardFace = async () => {
                const holder = root.querySelector(".fq-play-card-img");
                // Carte face cachée : seul le dos est montré, rien ne dépend du choix.
                if (!holder || card.face == null) return;
                const {fd, cardContent} = this.getCardContent(root, cardContents, discards);
                const choice = ObjectUtils.deepCopy(initCardContents[cardContents.indexOf(cardContent)]);
                const render = ++cardFaceRender;
                const face = ActorContext.runAsSync(character, () => {
                    const description = DisplayCard.getDescriptionFromCard(card, card.face, {xValue: fd.XXX, yValue: fd.YYY});
                    return {
                        description,
                        descriptionSize: DisplayCard.getDescriptionSizeForCardSvg(description),
                        ...DisplayCard.buildBubbleData(choice, card)
                    };
                });
                const svg = await foundry.applications.handlebars.renderTemplate(
                    CARD_SVG_TEMPLATE, {img, name, titleSize, svgUid, ...face}
                );
                // Un changement de choix plus récent a relancé le rendu : celui-ci est périmé.
                if (render !== cardFaceRender) return;
                holder.innerHTML = svg;
                DisplayCard.fitDescriptionSize(root);
            };

            // Sortie du mode ciblage : revient à l'outil « select », restaure la dialog
            // (jamais fermée → état préservé) et rafraîchit le panneau avec les cibles finales.
            const exitTargeting = async () => {
                await ui.controls?.activate?.({control: "tokens", tool: "select"});
                root.classList.remove("fq-targeting-mode");
                TargetDistanceTooltip.deactivate();
                targetingBar?.remove();
                targetingBar = null;
                renderPanel();
            };

            // Entrée du mode ciblage : outil « target » actif + canvas libéré (CSS) +
            // barre flottante « Ciblage… X / N — [Terminé] ». La dialog reste ouverte.
            const enterTargeting = async () => {
                // Ardoise vierge : le ciblage repart de zéro, sans traîner les cibles
                // d'une carte précédente ou d'une sélection faite hors dialogue.
                ZoneTargeting.releaseTargets();
                await ui.controls?.activate?.({control: "tokens", tool: "target"});
                root.classList.add("fq-targeting-mode");
                targetingBar = document.createElement("div");
                targetingBar.className = "fq-play-targeting-bar";
                const label = document.createElement("span");
                label.className = "fq-play-targeting-bar-label";
                const doneBtn = document.createElement("button");
                doneBtn.type = "button";
                doneBtn.className = "fq-play-targeting-done";
                doneBtn.textContent = game.i18n.localize("FQCARDENGINE.TargetingPanelDone");
                doneBtn.addEventListener("click", () => exitTargeting());
                targetingBar.append(label, doneBtn);
                document.body.appendChild(targetingBar);
                updateBar(currentView());
                TargetDistanceTooltip.activate();
                ui.notifications.info(game.i18n.localize("FQCARDENGINE.TargetingPanelTargetHint"));
            };

            // Pose de zone (targetType « Zone ») : le canvas est libéré (CSS) le temps
            // de la pose interactive, les cibles sont acquises par la région posée,
            // puis le panneau se rafraîchit avec les cibles finales. Ni barre ni
            // outil « target » : la pose est modale côté canvas (clic pour poser,
            // clic droit/Échap pour annuler).
            const enterZonePlacement = async () => {
                const {fd, cardContent} = this.getCardContent(root, cardContents, discards);
                // Ardoise vierge dès le clic : une pose annulée ou hors portée ne doit
                // pas laisser en place les cibles acquises par une pose précédente.
                ZoneTargeting.releaseTargets();
                root.classList.add("fq-targeting-mode");
                ui.notifications.info(game.i18n.localize("FQCARDENGINE.TargetingPanelZoneHint"));
                try {
                    await ActorContext.runAs(character,
                        () => ZoneTargeting.placeZoneAndAcquireTargets(cardContent, fd));
                } finally {
                    root.classList.remove("fq-targeting-mode");
                    renderPanel();
                }
            };

            // Ciblages automatiques « Adjacent » et « Combat » : acquisition sans
            // interaction — au rendu initial, au changement de choix et au choix
            // de X/Y (certaines portées dépendent de XXX). Le garde-fou ré-acquiert
            // au moment du jeu, l'aperçu du panneau n'est donc jamais bloquant.
            const acquireIfAutomatic = () => {
                const {fd, cardContent} = this.getCardContent(root, cardContents, discards);
                if (cardContent?.targetType === CardFqSystem.TARGET_TYPE_ADJACENT) {
                    ActorContext.runAsSync(character, () => AdjacentTargeting.acquireTargets(cardContent, fd));
                } else if (CardFqSystem.isCombatTargetType(cardContent?.targetType)) {
                    ActorContext.runAsSync(character, () => CombatTargeting.acquireTargets(cardContent, fd));
                } else {
                    return;
                }
                renderPanel();
            };

            // ── Variables X / Y : une pastille par valeur possible ──
            // Les bornes sont celles du CHOIX SÉLECTIONNÉ, lues sur le choix
            // d'origine de la carte (la copie de travail peut porter les bornes
            // déjà résolues d'un jeu refusé). Une pastille est grisée quand le
            // personnage ne peut pas payer la carte à cette valeur — le verdict
            // silencieux que le moteur rend déjà pour une carte préparée
            // (`PreparedCard.canPlayNow`), l'autre variable valant ce qui est
            // choisi, ou sa borne basse. Rien n'est grisé en mode « Préparer » :
            // les ressources seront jugées au déclenchement.
            const xyTexts = {
                unaffordableTitle: game.i18n.localize("FQCARDENGINE.DialogPlayXYUnaffordable"),
                emptyText: game.i18n.localize("FQCARDENGINE.DialogPlayXYNoValue")
            };
            const renderXY = () => {
                if (!hasVariables) return;
                // Carte armée : ses valeurs sont arrêtées, il n'y a rien à choisir.
                if (armed) {
                    XyPills.fix(root, "XXX", preparation.fd?.XXX);
                    XyPills.fix(root, "YYY", preparation.fd?.YYY);
                    return;
                }
                const {cardContent} = this.getCardContent(root, cardContents, discards);
                const choice = initCardContents[cardContents.indexOf(cardContent)];
                ActorContext.runAsSync(character, () => {
                    const bounds = CardEffect.chosenXYBounds(choice);
                    const judged = !isPrepareMode(cardContent) && !hasRandomCost(choice);
                    const isUnaffordable = (variable, value) => {
                        if (!judged) return false;
                        const chosen = XyPills.read(root);
                        const resolved = CardEffect.resolveForSilentCheck(choice, {
                            hasVariables,
                            xValue: variable === "XXX" ? value : chosen.XXX ?? bounds.x.min,
                            yValue: variable === "YYY" ? value : chosen.YYY ?? bounds.y.min
                        });
                        return !ResourceHandler.checkResources(resolved, Constants.actorCurrent, {silent: true})
                            || !DiscardCost.verify(resolved, card, {silent: true});
                    };
                    [["XXX", bounds.x], ["YYY", bounds.y]].forEach(([variable, range]) => XyPills.render(
                        root, variable, range, {...xyTexts, isUnaffordable: value => isUnaffordable(variable, value)}
                    ));
                });
            };
            renderXY();
            // Carte armée : son texte se lit avec les valeurs préparées.
            if (armed && hasVariables) refreshDescription();

            acquireIfAutomatic();

            // Boutons « 🎯 Cibler » / « ⭕ Poser la zone » : listeners DÉLÉGUÉS sur
            // `root` (survivent au re-rendu du panneau).
            root.addEventListener("click", (event) => {
                if (event.target.closest(".fq-play-zone-btn")) {
                    event.preventDefault();
                    enterZonePlacement();
                    return;
                }
                if (!event.target.closest(".fq-play-target-btn")) return;
                event.preventDefault();
                enterTargeting();
            });

            // En mode « Préparer » comme pour une carte déjà armée, la sélection du
            // joueur ne servira pas : le moteur choisira seul les cibles au
            // déclenchement. Le panneau de ciblage s'efface au profit de la phrase
            // qui dit sur qui la carte se jouera.
            const refreshPreparedTargets = (cardContent) => {
                const panel = root.querySelector(".fq-play-targets");
                const hint = root.querySelector(".fq-play-prepared-targets");
                if (!panel || !hint) return;
                const key = (armed || isPrepareMode(cardContent)) ? ReactiveTargets.hintKey(cardContent) : null;
                panel.classList.toggle("fq-play-targets--prepared", !!key);
                hint.textContent = key ? game.i18n.localize(key) : "";
            };
            refreshPreparedTargets(this.getCardContent(root, cardContents, discards).cardContent);

            const targetHookId = Hooks.on("targetToken", () => renderPanel());
            // Le bouton principal suit le choix sélectionné. Carte à un seul choix :
            // son libellé, « Préparer » sur un choix réactif pendant son propre tour,
            // « Jouer » sinon. Carte à plusieurs choix : chaque bouton dit ce que SON
            // choix fera, et seul le bouton entouré porte l'infobulle de l'action —
            // lui seul la déclenche, un clic sur un autre ne faisant que le sélectionner.
            //
            // Tant qu'une variable X/Y attend sa valeur, le bouton qui jouerait la
            // carte est inactif (voir `XyPills.guardPlay`) : il le montre, et son
            // infobulle dit quelle valeur choisir.
            const refreshMainButton = () => {
                const {cardContent} = this.getCardContent(root, cardContents, discards);
                refreshPreparedTargets(cardContent);
                const [missing] = XyPills.missing(root);
                const waitingTitle = missing ? game.i18n.localize(XY_MISSING_KEY[missing]) : null;
                const setWaiting = (button, waiting) => {
                    button.classList.toggle(WAITING_CLASS, waiting);
                    if (waiting) {
                        button.setAttribute("aria-disabled", "true");
                    } else {
                        button.removeAttribute("aria-disabled");
                    }
                };
                if (severalChoices) {
                    ChoiceButtons.entries(root, cardContents).forEach(({cardContent: choice, button}) => {
                        const selected = choice === cardContent;
                        PlayFrame.paintButton(button, mainButton(choice));
                        setWaiting(button, selected && !!waitingTitle);
                        if (selected) {
                            button.title = waitingTitle ?? mainAction(choice);
                        } else {
                            button.removeAttribute("title");
                        }
                    });
                    return;
                }
                const okBtn = PlayFrame.button(root, "ok");
                if (!okBtn) return;
                PlayFrame.paintButton(okBtn, mainButton(cardContent));
                setWaiting(okBtn, !!waitingTitle);
                if (waitingTitle) {
                    okBtn.title = waitingTitle;
                } else {
                    okBtn.removeAttribute("title");
                }
            };

            // Choisir une valeur de X/Y redessine ce qui en dépend : le grisé de
            // l'autre variable, les cibles automatiques (certaines portées
            // dépendent de XXX), le texte de la carte et le bouton principal.
            XyPills.bind(root, () => {
                renderXY();
                acquireIfAutomatic();
                refreshDescription();
                refreshMainButton();
            });
            // Branché AVANT les boutons de choix : le bouton entouré est jugé tel
            // qu'il était avant le clic.
            if (hasVariables) {
                XyPills.guardPlay(root, button => button.dataset.action === "ok"
                    || button.classList.contains(ChoiceButtons.SELECTED_CLASS));
            }

            // Changer de choix invalide la zone posée (l'autre choix peut avoir une
            // toute autre forme/taille de zone, voire ne pas être une zone), et tout
            // ce que le dialogue affiche se redessine pour le choix sélectionné.
            ChoiceButtons.bind(root, cardContents, () => {
                ZoneTargeting.clearPlacement();
                // Les bornes de X/Y sont celles du nouveau choix : une valeur déjà
                // choisie n'est gardée que si elle y tient encore.
                renderXY();
                acquireIfAutomatic();
                renderPanel();
                refreshCardFace();
                refreshMainButton();
            });
            if (severalChoices || hasVariables) refreshMainButton();

            // ── Touche Entrée : jouer le choix sélectionné ──
            // Dès que le dialogue a le focus, Entrée joue la carte — comme le
            // bouton principal, et quel que soit l'élément du dialogue qui porte
            // le focus : un bouton de ciblage ou une pastille ne s'activent pas à
            // sa place. Capté avant le navigateur, qui activerait sinon l'élément
            // focalisé ou soumettrait le premier bouton du formulaire. Seule une
            // zone de texte garde la touche : Entrée y reste un saut de ligne.
            root.addEventListener("keydown", (event) => {
                if (event.key !== "Enter" || event.target?.tagName === "TEXTAREA") return;
                event.preventDefault();
                event.stopPropagation();
                submitSelected(event, null, app);
            }, true);

            // ── Carte armée : annuler la préparation sans fermer la fenêtre ──
            // Le clic est intercepté en phase de capture, avant le bouton de
            // Foundry qui fermerait le dialogue. La préparation levée, la fenêtre
            // se remet en état de jouer la carte : ses boutons de jeu reviennent,
            // les pastilles de X/Y aussi — sur les valeurs préparées, quand elles
            // tiennent encore dans les bornes — et le panneau de ciblage reprend
            // sa place.
            root.classList.toggle(ARMED_CLASS, armed);
            if (armed) {
                const disarm = async () => {
                    await PreparedCard.cancel(card);
                    armed = false;
                    root.classList.remove(ARMED_CLASS);
                    root.querySelector(UNPREPARE_SELECTOR)?.remove();
                    renderXY();
                    acquireIfAutomatic();
                    renderPanel();
                    refreshDescription();
                    refreshMainButton();
                    // Comme à l'ouverture d'une carte ordinaire : le bouton par
                    // défaut porte le focus, la touche Entrée joue donc la carte.
                    PlayFrame.button(root, defaultButton)?.focus();
                };
                let disarming = null;
                root.addEventListener("click", (event) => {
                    if (!armed || !event.target.closest(UNPREPARE_SELECTOR)) return;
                    event.preventDefault();
                    event.stopImmediatePropagation();
                    // Un seul désarmement à la fois. S'il échoue, la carte reste
                    // armée et le bouton en place.
                    disarming ??= disarm()
                        .catch(error => console.error("fq-card-engine | Annulation de la préparation impossible", error))
                        .finally(() => {
                            disarming = null;
                        });
                }, true);
            }
            // Nettoyage obligatoire à la fermeture de CE dialogue : retirer le hook
            // targetToken (pas de fuite), enlever la barre et revenir à l'outil « select »
            // si on ferme en plein ciblage.
            cleanup = () => {
                if (openPlayDialog === app) openPlayDialog = null;
                Hooks.off("targetToken", targetHookId);
                ZoneTargeting.clearPlacement();
                TargetDistanceTooltip.deactivate();
                targetingBar?.remove();
                if (root.classList.contains("fq-targeting-mode")) {
                    ui.controls?.activate?.({control: "tokens", tool: "select"});
                }
            };

            // À l'ouverture, le bouton par défaut porte le focus : la touche
            // Entrée joue la carte sans qu'il faille d'abord cliquer la fenêtre.
            PlayFrame.button(root, defaultButton)?.focus();

            const prevBtn = root.querySelector(".fq-play-nav--prev");
            const nextBtn = root.querySelector(".fq-play-nav--next");

            if (!prevBtn || !nextBtn) return;

            if (currentIndex <= 0) prevBtn.disabled = true;
            if (currentIndex >= handCards.length - 1) nextBtn.disabled = true;

            const navigate = async (targetIndex) => {
                // Verrouillage immédiat des deux boutons dès le premier clic
                prevBtn.disabled = true;
                nextBtn.disabled = true;

                await app.close();
                this.playDialog(currentCards, handCards[targetIndex]);
            };

            prevBtn.addEventListener("click", () => {
                if (currentIndex <= 0 || prevBtn.disabled) return;
                navigate(currentIndex - 1);
            });

            nextBtn.addEventListener("click", () => {
                if (currentIndex >= handCards.length - 1 || nextBtn.disabled) return;
                navigate(currentIndex + 1);
            });
        };

        // Le contenu est remis à Foundry comme un ÉLÉMENT : une chaîne serait
        // nettoyée par `foundry.utils.cleanHTML`, qui n'a pas à juger le SVG de la
        // carte ni les attributs du gabarit.
        const content = document.createElement("div");
        content.innerHTML = html;

        wire(await PlayFrame.open({
            title: game.i18n.localize("FQCARDENGINE.PlayCard"),
            content,
            buttons,
            onClose: () => cleanup()
        }));

    },

    /**
     * Valide et déclenche le jeu effectif d'une carte, une fois les données du
     * formulaire du dialogue (bouton OK) extraites via `getCardContent`.
     *
     * L'acteur qui joue est celui de la MAIN d'où sort la carte
     * (`ctx.currentCards`), et il est installé comme acteur courant le temps des
     * gardes puis de tout le jeu : plusieurs mains peuvent donc être jouées tour
     * à tour, chacune prélevant les ressources de son propre personnage.
     *
     * @param {Cards}  to  - La pile de défausse cible.
     * @param {object} fd  - Les données du formulaire du dialogue (XXX, YYY, down…).
     * @param {object} cardContent - Le contenu (choix) sélectionné de la carte.
     * @param {object} ctx - Le contexte du jeu de la carte : `firstChoice`, `cardContents`,
     *                       `hasVariables`, `initCardContents`, `currentCards`, `card`.
     *
     * @returns {Promise<*>|void} La promesse du transfert de la carte, ou undefined si une garde a levé une erreur.
     */
    playValidatedCard(to, fd, cardContent, ctx) {
        const {currentCards} = ctx;
        // L'acteur de la main joue la carte : gardes et effets parlent de lui.
        const actor = stackActor(currentCards);
        // Les gardes sont évaluées SYNCHRONIQUEMENT pour cet acteur : la
        // `FormError` qu'elles lèvent doit remonter au bouton du dialogue, qui
        // la présente sans rien jouer ni fermer.
        ActorContext.runAsSync(actor, () => this.guardValidatedCard(fd, cardContent, ctx));
        // Le jeu, lui, est asynchrone de bout en bout : le contexte tient
        // jusqu'à la fin des effets, pas seulement jusqu'au premier `await`.
        const play = () => PlayCard.callBackplayCard(to, fd, cardContent,
            ctx.hasVariables, ctx.initCardContents, currentCards, ctx.card);
        // Un autre acteur est en train de jouer : ce jeu attendra son tour (cf.
        // `ActorContext.runAs`). Il jouera alors ce que le joueur valide ICI :
        // les cibles sont figées au clic, la sélection pouvant changer pendant
        // l'attente — ouvrir un autre dialogue de jeu suffit à la vider.
        if (ActorContext.mustWait(actor)) {
            const targets = Constants.currentTargets;
            return ActorContext.runAs(actor, () => Constants.withTargets(targets, play));
        }
        return ActorContext.runAs(actor, play);
    },

    /**
     * Les gardes du jeu d'une carte, évaluées pour l'acteur courant : placement
     * des sbires, variables X/Y, ciblage (zone posée, anneau adjacent,
     * combattants, portée), plafond d'invocation. Recalcule au passage tout le
     * contenu de façon synchrone (bonus de caractéristiques, variables X/Y,
     * données dérivées) et publie le message de chat du choix multiple.
     *
     * Séparée de {@link playValidatedCard} pour que ces gardes — et elles seules —
     * s'exécutent de façon synchrone sous le contexte d'acteur : la `FormError`
     * qu'elles lèvent est attendue par l'appelant du bouton, une promesse rejetée
     * ne serait pas présentée au joueur.
     *
     * @param {object} fd          - Les données du formulaire du dialogue (XXX, YYY, down…).
     * @param {object} cardContent - Le contenu (choix) sélectionné de la carte.
     * @param {object} ctx         - Le contexte du jeu de la carte (voir `playValidatedCard`).
     *
     * @throws {FormError} Si une garde refuse le jeu de la carte.
     *
     * @returns {void}
     */
    guardValidatedCard(fd, cardContent, ctx) {
        const {firstChoice, cardContents, hasVariables} = ctx;

        const nbSelectedMinionLocations = Minion.getNbMinionLocationSelected(fd);
        const nbValideMinionLocations = Minion.getNbValideMinionLocationSelected(fd);

        // Sbires posés dans la zone : c'est la pose de la zone qui fixe l'emplacement,
        // la croix directionnelle n'est ni affichée ni exigée.
        // Les fantômes non plus n'ont pas d'emplacement à choisir — ils naissent sur
        // la case de leur cible : une carte qui n'invoque qu'eux ne doit rien exiger
        // de la croix directionnelle, sous peine d'être injouable.
        const placedMinions = Minion.placedMinions(firstChoice.minions);
        if (placedMinions.length && !firstChoice.minionsOnZone &&
            ((nbSelectedMinionLocations === 0) ||
                (placedMinions.length < nbValideMinionLocations) ||
                (nbSelectedMinionLocations !== nbValideMinionLocations))) {
            throw new FormError(game.i18n.localize("FQCARDENGINE.DialogPlayFormErrorMinionLocation"));
        }

        // Recalcul complet du contenu avec els caracteristiques dnd5E, puis garde
        // des variables X/Y (saisie et bornes) — la même que celle d'une préparation.
        this.checkXYForm(cardContent, fd);
        // calcul X/Y
        CardEffect.substituteXAndYValue(cardContent, hasVariables, fd.XXX, fd.YYY);
        CardEffect.prepareDataFromCard(cardContent);

        // ── Garde-fou de ciblage ── Pour une carte Zone, POSER LA ZONE SUFFIT :
        // les cibles ont été acquises à la pose (même aucune — la zone peut tomber
        // sur du vide), la portée y a déjà été contrôlée, nbTargets ne s'applique pas.
        if (cardContent?.targetType === CardFqSystem.TARGET_TYPE_ZONE) {
            if (!ZoneTargeting.hasPlacement()) {
                throw new FormError(game.i18n.localize("FQCARDENGINE.DialogPlayFormErrorNoZone"));
            }
            // Snapshot de la géométrie posée : la dialog (et donc l'état statique
            // de ZoneTargeting) peut se fermer avant que les FX ne jouent — Fx lit
            // ce champ sur le cardContent, jamais ZoneTargeting directement.
            cardContent.zonePlacement = ZoneTargeting.getPlacement();
            // Invocation en zone : un sbire ne se pose jamais par-dessus un jeton
            // existant. Une seule case occupée suffit à rendre la carte injouable —
            // au joueur de reposer sa zone ailleurs.
            if (cardContent.minionsOnZone && cardContent.minions?.length
                && Minion.occupiedZoneSquares(cardContent.zonePlacement).length) {
                throw new FormError(game.i18n.localize("FQCARDENGINE.DialogPlayFormErrorMinionZoneOccupied"));
            }
        } else if (cardContent?.targetType === CardFqSystem.TARGET_TYPE_ADJACENT) {
            // Acquisition automatique au moment du jeu (les tokens ont pu bouger
            // depuis l'aperçu du panneau) : l'anneau vide bloque le jeu.
            const {status, count} = AdjacentTargeting.acquireWithin(cardContent.minReach, cardContent.maxReach);
            if (status === AdjacentTargeting.ACQUISITION.NO_CASTER_TOKEN) {
                throw new FormError(game.i18n.localize("FQCARDENGINE.DialogPlayFormErrorNoTokenOnScene"));
            }
            if (count === 0) {
                throw new FormError(game.i18n.localize("FQCARDENGINE.DialogPlayFormErrorNoAdjacentTarget"));
            }
        } else if (CardFqSystem.isCombatTargetType(cardContent?.targetType)) {
            // Acquisition automatique au moment du jeu (les combattants ont pu
            // bouger, mourir ou rejoindre le combat depuis l'aperçu du panneau) :
            // sans combat actif ni combattant du bon camp à portée, le jeu bloque.
            const {status, count} = CombatTargeting.acquireCombatants(cardContent.targetType, cardContent.minReach, cardContent.maxReach);
            if (status === CombatTargeting.ACQUISITION.NO_CASTER_TOKEN) {
                throw new FormError(game.i18n.localize("FQCARDENGINE.DialogPlayFormErrorNoTokenOnScene"));
            }
            if (status === CombatTargeting.ACQUISITION.NO_COMBAT) {
                throw new FormError(game.i18n.localize("FQCARDENGINE.DialogPlayFormErrorNoCombat"));
            }
            if (count === 0) {
                throw new FormError(game.i18n.localize("FQCARDENGINE.DialogPlayFormErrorNoCombatTarget"));
            }
        } else if (cardContent?.minReach || cardContent?.maxReach) {
            const {verdict} = ResourceHandler.evaluateTargeting(Constants.actorCurrent, cardContent.nbTargets, cardContent.minReach, cardContent.maxReach, cardContent.targetType);
            const errorKey = TARGETING_FORM_ERROR[verdict];
            if (errorKey) {
                throw new FormError(game.i18n.localize(errorKey));
            }
        }

        // ── Garde de plafond de sbires ── Un invocateur ne tient qu'un nombre borné
        // de sbires par type (une bête, six squelettes, plus les bonus gagnés en
        // combat). Le refus arrive AVANT le paiement des coûts : dépasser le plafond
        // ne doit pas coûter d'action, de mana ni de zèle. Le nombre réellement
        // invoqué dépend du mode de pose, d'où la limite passée au verdict.
        if (cardContent?.minions?.length) {
            const summonLimit = cardContent.minionsOnZone
                ? Minion.zoneSquares(cardContent.zonePlacement).length
                : nbSelectedMinionLocations;
            const capVerdict = Minion.capVerdict(cardContent.minions, summonLimit);
            if (capVerdict) {
                throw new FormError(game.i18n.format("FQCARDENGINE.DialogPlayFormErrorMinionCap", {
                    minionType: game.i18n.localize(CardFqSystem.MINION_TYPE_CHOICE[capVerdict.type] ?? capVerdict.type),
                    current: capVerdict.current,
                    max: capVerdict.max
                }));
            }
        }

        if (cardContents.length > 1 && !CONFIG.FqCardEngine.options.betterChatMessages) {
            ChatMessage.create({
                speaker: ChatMessage.getSpeaker({actor: Constants.actorCurrent}),
                content: `<div>${game.i18n.format("FQCARDENGINE.ChatMessageCardEffectChoice", {nameContent: game.i18n.localize(fd.nameContent)})}</div>`
            });
        }
    },

    /**
     * Garde des variables X/Y du formulaire : valeurs saisies et bornes du choix.
     * Le contenu est d'abord recalculé avec les caractéristiques dnd5e, les
     * bornes pouvant en dépendre. Mute `cardContent` sur place, comme le reste
     * de la préparation du contenu.
     *
     * @param {object} cardContent - Le contenu (choix) sélectionné de la carte.
     * @param {object} fd          - Les données du formulaire du dialogue (XXX, YYY).
     *
     * @throws {FormError} Si une variable n'est pas saisie ou sort de ses bornes.
     *
     * @returns {void}
     */
    checkXYForm(cardContent, fd) {
        if (fd.XXX === null) throw new FormError(game.i18n.localize("FQCARDENGINE.DialogPlayFormErrorXXX"));
        if (fd.YYY === null) throw new FormError(game.i18n.localize("FQCARDENGINE.DialogPlayFormErrorYYY"));

        CardEffect.replaceCardContentAbilitiesBonus(cardContent);

        const boundVerdict = CardEffect.evaluateXYBounds(cardContent, fd.XXX, fd.YYY);
        if (boundVerdict) {
            throw new FormError(game.i18n.format(boundVerdict.messageKey, boundVerdict.format));
        }
    },

    /**
     * Arme une carte réactive au lieu de la jouer : le choix retenu et les
     * variables saisies sont mémorisés sur la carte, qui reste en main. Seule la
     * saisie du formulaire est contrôlée ici — ni ressources ni ciblage, qui
     * seront jugés au déclenchement, dans les conditions du moment.
     *
     * @param {Cards}  to          - La pile de défausse cible retenue.
     * @param {object} fd          - Les données du formulaire du dialogue.
     * @param {object} cardContent - Le contenu (choix) sélectionné de la carte.
     * @param {object} ctx         - Le contexte du dialogue (voir `playValidatedCard`).
     *
     * @returns {Promise<void>} La promesse de l'écriture de la préparation.
     */
    prepareValidatedCard(to, fd, cardContent, ctx) {
        const actor = stackActor(ctx.currentCards);
        // Copie de travail : la garde des bornes recalcule le contenu, ce que la
        // préparation ne doit pas figer — c'est au déclenchement que la carte est
        // résolue, avec les caractéristiques de ce moment-là.
        ActorContext.runAsSync(actor, () => this.checkXYForm(ObjectUtils.deepCopy(cardContent), fd));
        UiSound.play(UiSound.EVENT.PREPARE);
        return ActorContext.runAs(actor, () => PreparedCard.prepare(ctx.card, fd, to));
    },

    /**
     * Extrait du formulaire du dialogue de jeu les données saisies : la pile de
     * défausse cible, les valeurs du formulaire — complétées des variables X/Y
     * choisies sur leurs pastilles —, et le contenu (choix) sélectionné.
     *
     * @param {HTMLElement} html         - La racine du dialogue contenant le formulaire.
     * @param {object[]}    cardContents - Les contenus (choix) possibles de la carte.
     * @param {Cards[]}     discards     - Les piles de défausse disponibles.
     *
     * @returns {{to: Cards, fd: object, cardContent: object}} La cible, les données de formulaire et le choix retenu.
     */
    getCardContent(html, cardContents, discards) {
        // Les champs du gabarit (`.cards-dialog`) vivent dans le formulaire du
        // dialogue, celui que Foundry pose autour du contenu et des boutons : un
        // formulaire ne s'imbrique pas dans un autre.
        const form = html.querySelector(".cards-dialog")?.closest("form") ?? html.querySelector("form");
        let fde = new foundry.applications.ux.FormDataExtended(form);
        let fd = fde.object;
        if (!fd) {
            fd = fde.toObject();
        }
        // X et Y ne sont pas des champs du formulaire : ils se choisissent sur des
        // pastilles, et valent `null` tant que rien n'est choisi.
        Object.assign(fd, XyPills.read(html));
        let to = discards[0];
        if (discards.length > 1) {
            to = game.cards.get(fd.to);
        }
        const cardContent = cardContents.length === 1 ? cardContents[0] : cardContents.find(cc => cc.name === fd.nameContent);
        return {to, fd, cardContent};
    },
    //Shows the card image
    /**
     * Affiche l'image de la carte dans une fenêtre partageable (ImagePopout).
     *
     * @param {Card} card - La carte dont afficher l'image.
     *
     * @returns {Promise<void>}
     */
    showCardImage: async function (card) {
        const ip = new ImagePopout(card.img, {
            title: card.name, shareable: true, uuid: card.uuid
        });
        ip.render(true);
    },

    //Opens the hand for any additional options
    /**
     * Ouvre (ou ferme si déjà ouverte) la feuille d'une main pour accéder aux
     * options supplémentaires. Avertit si aucune main n'est fournie.
     *
     * @param {Cards} hand - La main à ouvrir.
     *
     * @returns {Promise<void>}
     */
    openHand: async function (hand) {
        if (hand == undefined) {
            ui.notifications.warn(game.i18n.localize("FQCARDENGINE.NoHandSelected"));
            return;
        }
        if (hand.sheet.rendered) {
            hand.sheet.close();
        } else {
            hand.sheet.render(true);
        }
    },

    /**
     * Comparateur de tri des cartes : les cartes innées (`isInnate`) passent en
     * premier, puis tri par ordre `sort` croissant.
     *
     * @param {Card} a - La première carte à comparer.
     * @param {Card} b - La seconde carte à comparer.
     *
     * @returns {number} -1, 0 ou 1 selon l'ordre de tri.
     */
    cardSort(a, b) {
        if (a.system?.fq?.isInnate && !b.system?.fq?.isInnate) return -1;
        if (b.system?.fq?.isInnate && !a.system?.fq?.isInnate) return 1;
        if (a.sort < b.sort) return -1;
        if (a.sort > b.sort) return 1;
        return 0;
    },
};
