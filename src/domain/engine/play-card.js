import Constants, {SUCCESS_COLOR, disarmUpdateData, preparationOf} from "../constants.js";
import CardEffect from "./shared/card-effect.js";
import CardResolution from "./shared/card-resolution.js";
import DiscardCost from "./shared/discard-cost.js";
import RollService from "./roll/roll-service.js";
import CardFqSystem from "../system/cards/card-fq-system.mjs";
import CardBound from "../system/cards/card-bound.js";
import {createStatus, createWarning} from "../../core/utils/chat.utils.js";
import TargetingPredicates from "./shared/targeting-predicates.js";
import DiscardJournal from "./shared/discard-journal.js";
import CombatRef from "./shared/combat-ref.js";
import CombatJournal from "./shared/combat-journal.js";
import ReactiveAnnounce from "./reaction/reactive-announce.js";
import CardPlayAnimation from "../interface/window/card-play-animation.js";
import UiSound from "../interface/ui-sound.js";

/**
 * Orchestration du jeu d'une carte : gestion des cartes rejouables
 * (passives/automatiques/à charges), des cartes éphémères (détruites au jeu),
 * paiement du coût en défausse, application des effets, envoi des messages de
 * chat et transfert de la carte vers la pile de défausse. S'y ajoute la
 * défausse à la main, outil de MJ (cf. {@link PlayCard.discardCard}).
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class PlayCard {
    /**
     * Défausse une carte vers la pile cible, SANS la jouer — le geste d'arbitrage
     * du MJ (retirer une carte d'une main, corriger une distribution), et de lui
     * seul : un joueur ne se débarrasse d'une carte qu'en la jouant, ou en la
     * payant comme coût en défausse d'une autre. Bloque la défausse d'une carte
     * déjà jouée ou éphémère, puis transfère la carte (face cachée si demandé).
     * En combat, la défausse est consignée au journal des défausses
     * (cf. {@link DiscardJournal}).
     *
     * @param {Cards}  to           - La pile de défausse cible.
     * @param {object} fd           - Les données du formulaire du dialogue (ex. `down` pour face cachée).
     * @param {object} cardContent  - Le contenu (choix) de la carte.
     * @param {Card}   card         - La carte à défausser.
     * @param {Cards}  currentCards - La main courante contenant la carte.
     *
     * @returns {Promise<*>|void} La promesse du transfert, ou undefined si la défausse est bloquée.
     */
    static async discardCard(to, fd, cardContent, card, currentCards) {
        if (cardContent?.hasBeenPlayed) {
            createWarning(game.i18n.localize("FQCARDENGINE.WarningMsgCantDropPlayedCard"), {actor: Constants.actorCurrent});
            return;
        }

        // Une carte éphémère n'a qu'une sortie de la main : être jouée, ce qui la
        // détruit. La défausser la rendrait récupérable/rappelable — interdit.
        if (CardFqSystem.hasEphemeralChoice(card)) {
            createWarning(game.i18n.localize("FQCARDENGINE.WarningMsgCantDropEphemeralCard"), {actor: Constants.actorCurrent});
            return;
        }

        this.renderChatMessage(to, fd, card, "FQCARDENGINE.CardDiscard");

        await DiscardJournal.report(currentCards?.system?.fq?.owner ?? Constants.actorCurrent?.id, [card],
            DiscardJournal.CAUSE.MANUAL);

        return PlayCard.transferToPile(currentCards, to, card, fd);
    }

    /**
     * Callback principal du jeu d'une carte, déclenché à la validation du dialogue.
     * Le contenu est déjà entièrement recalculé en amont (bonus de caractéristiques,
     * variables X/Y, données dérivées) par `playValidatedCard` ; cette méthode vérifie
     * que la carte peut être utilisée, lance l'envol de la carte à l'écran (ou
     * l'annonce à la table d'une carte réactive qui se déclenche), gère la
     * logique de rejouabilité (passive ou à charges), transfère la carte vers la
     * défausse le cas échéant, puis applique
     * les effets de la carte. Un choix éphémère ne passe jamais par la défausse :
     * la carte est détruite dès la validation, avant l'application des effets
     * (cf. {@link PlayCard.destroyPlayedCard}).
     *
     * @param {Cards}    to               - La pile de défausse cible.
     * @param {object}   fd               - Les données du formulaire du dialogue (XXX, YYY, down…) ;
     *                                      `triggered` y marque une carte préparée que le moteur joue seul.
     * @param {object}   cardContent      - Le contenu (choix) sélectionné de la carte.
     * @param {boolean}  hasVariables     - True si le contenu contient des variables X/Y à résoudre.
     * @param {object[]} initCardContents - Les contenus d'origine de la carte (avant recalcul), pour réécriture.
     * @param {Cards}    currentCards     - La main courante contenant la carte.
     * @param {Card}     card             - La carte jouée.
     *
     * @returns {Promise<*>|null} La promesse du transfert de la carte, ou null si la carte n'est pas transférée.
     */
    static async callBackplayCard(to, fd, cardContent, hasVariables, initCardContents, currentCards, card) {
        // Une carte préparée qui se déclenche a déjà été jugée, à l'instant du
        // déclenchement, sur ses conditions et sur la règle du tour.
        if (!CardEffect.checkIfCanUseCard(cardContent, card, to, {judged: !!fd.triggered})) {
            // Le refus est déjà dit au joueur, par un avertissement : il s'entend aussi.
            UiSound.play(UiSound.EVENT.REFUSE);
            return;
        }

        // Coût en défausse : le joueur choisit lui-même les cartes qu'il sacrifie.
        // Payé ICI, une fois la carte déclarée jouable et avant tout autre
        // prélèvement — renoncer à la sélection renonce au jeu, sans rien coûter.
        if (!await DiscardCost.pay(cardContent, card, to)) {
            return;
        }

        // La carte est jouée pour de bon : elle s'envole de la main, pour le
        // seul joueur qui la joue, et le son du jeu l'accompagne. Rien n'attend
        // la fin de l'animation. Une carte réactive qui se déclenche n'est jouée
        // par personne : au lieu de s'envoler, elle se révèle au-dessus de son
        // porteur, chez toute la table — une seule mise en scène, pas deux.
        if (fd.triggered) {
            ReactiveAnnounce.announce(card, cardContent, fd);
        } else {
            CardPlayAnimation.play(card, cardContent);
        }
        UiSound.play(UiSound.EVENT.PLAY);

        // AVANT le traitement passif/charges : la copie de la carte prise dans les
        // flags du message (cf. renderChatMessage) doit figer la carte telle qu'elle
        // était en main — rewriteCardContent (hasBeenPlayed, décrément de charge)
        // n'est pas attendu et rendrait la copie non déterministe. Le message carte
        // passe par une microtâche (renderTemplate.then) : il s'affiche toujours
        // après les messages de statut synchrones ci-dessous, comme avant.
        PlayCard.renderChatMessage(to, fd, card, "FQCARDENGINE.CardPlayed", {
            cardContent, hasVariables, hasSeveralChoices: (initCardContents?.length ?? 0) > 1
        });

        // Éphémère et rejouable partagent le champ `replayable` et s'excluent : le
        // traitement « charges/passif » ci-dessous est donc court-circuité.
        const ephemeral = CardFqSystem.isEphemeralChoice(cardContent);
        if (ephemeral) {
            createStatus(game.i18n.localize("FQCARDENGINE.InfoMsgEphemeralSpell"),
                {actor: Constants.actorCurrent, color: "darkred"});
        }

        // Check pour savoir si la carte est rejouable et si on va la passer à la défausse.
        if (!ephemeral && !!cardContent && !!cardContent?.replayable) {
            if (cardContent?.replayable === CardFqSystem.REPLAYABLE_PASSIVE) {
                CardEffect.rewriteCardContent(card, initCardContents, {
                    hasBeenPlayed: true, playedRound: game.combat?.round.toString()
                });
                createStatus(game.i18n.localize("FQCARDENGINE.InfoMsgPassiveSpell"),
                    {actor: Constants.actorCurrent, color: SUCCESS_COLOR});
            } else if (CardFqSystem.isAutoChoice(cardContent)) {
                // Carte automatique : elle s'installe et reste en main, marquée jouée
                // pour le round en cours. C'est `AutoCard.playTurnAutoCards` qui la
                // rejouera — et repaiera son coût — au début de chaque tour du porteur.
                CardEffect.rewriteCardContent(card, initCardContents, {
                    hasBeenPlayed: true, playedRound: game.combat?.round.toString()
                });
                createStatus(game.i18n.localize("FQCARDENGINE.InfoMsgAutoSpell"),
                    {actor: Constants.actorCurrent, color: SUCCESS_COLOR});
            } else if (CardBound.isUnlimited(cardContent.replayable)) {
                // Rejouable sans limite : aucune charge à décompter. La carte reste
                // en main, marquée jouée ; le mot-clé est réécrit tel quel, ce qui
                // remet au propre une carte qui portait encore l'ancien grand nombre.
                cardContent.replayable = CardBound.UNLIMITED;
                CardEffect.rewriteCardContent(card, initCardContents, {
                    replayable: CardBound.UNLIMITED, hasBeenPlayed: true
                });
                createStatus(game.i18n.format("FQCARDENGINE.InfoMsgReplayableSpell"),
                    {actor: Constants.actorCurrent, color: SUCCESS_COLOR});
            } else if (cardContent?.replayable) {
                cardContent.replayable = RollService.rollResultSync(cardContent.replayable);
                // Le message dit « reste dans votre main » : il ne paraît que si une
                // charge reste vraiment. La dernière charge part à la défausse sans
                // un mot, comme une carte ordinaire — et un nombre de charges qui se
                // résout à 0 ou moins (`@cha` avec un modificateur nul) aussi, au lieu
                // d'annoncer « 0 » ou « -1 charge(s) restante(s) ».
                if (Number(cardContent?.replayable) > 1) {
                    CardEffect.rewriteCardContent(card, initCardContents, {
                        replayable: Number(cardContent?.replayable) - 1, hasBeenPlayed: true
                    });
                    createStatus(game.i18n.format("FQCARDENGINE.InfoMsgRemainingCharge",
                        {remainingCharge: Number(cardContent.replayable) - 1}),
                    {actor: Constants.actorCurrent, color: SUCCESS_COLOR});
                }
            }
        }

        let result = null;

        // Le MJ conserve ses cartes en main (sauf option contraire) : ni défausse,
        // ni destruction.
        const leavesHand = !game.user?.isGM || CONFIG.FqCardEngine.options.GMUsingCards;

        if (cardContent && !ephemeral &&
            (!cardContent.replayable || (cardContent.replayable !== CardFqSystem.REPLAYABLE_PASSIVE &&
                cardContent.replayable !== CardFqSystem.REPLAYABLE_AUTO &&
                !CardBound.isUnlimited(cardContent.replayable) && cardContent.replayable <= 1)) &&
            leavesHand
        ) {
            result = PlayCard.transferToPile(currentCards, to, card, fd);
        }

        // Destruction AVANT les effets : la carte disparaît de la main (et du deck)
        // dès la validation, sans attendre la fin des effets (dialogs, dés,
        // animations). Le document supprimé reste lisible en mémoire et les effets
        // n'en consomment que `id`, `parent` et `source` — jamais `card.update()`,
        // le traitement rejouable (seul écrivain) étant exclusif de l'éphémère.
        // Supprimer l'exemplaire du deck en amont ferme aussi la fenêtre où un
        // rappel déclenché par un effet `draw` l'aurait remis en circulation.
        if (ephemeral && leavesHand) {
            await PlayCard.destroyPlayedCard(card, currentCards);
        }

        await CardResolution.resolve(cardContent, card, fd, to);

        return result;
    }

    /**
     * Transfère la carte de la main vers la pile de défausse cible, face cachée
     * si le formulaire le demande — le geste commun au jeu d'une carte non
     * rejouable, à la défausse à la main du MJ et à la sortie d'une carte
     * automatique devenue impayable. Une erreur de transfert est notifiée à
     * l'utilisateur sans interrompre le flux appelant.
     *
     * Une préparation de carte réactive ne survit pas à la défausse : elle vaut
     * pour une carte EN MAIN. Sans cet effacement, une carte armée puis
     * défaussée reviendrait armée de la défausse au premier rappel.
     *
     * @param {Cards}  currentCards - La main courante contenant la carte.
     * @param {Cards}  to           - La pile de défausse cible.
     * @param {Card}   card         - La carte transférée.
     * @param {object} fd           - Les données du formulaire (`down` pour face cachée).
     *
     * @returns {Promise<*>} La promesse du transfert.
     */
    static transferToPile(currentCards, to, card, fd) {
        const updateData = {
            ...(fd.down ? {face: null} : {}),
            ...(preparationOf(card) ? disarmUpdateData() : {})
        };
        return currentCards.pass(to, [card.id], {
            action: "pass",
            chatNotification: !CONFIG.FqCardEngine.options.hideMessages,
            updateData
        }).catch(err => {
            return ui.notifications.error(err.message);
        });
    }

    /**
     * Détruit définitivement une carte éphémère qui vient d'être jouée : la copie
     * présente dans la main est supprimée, ainsi que l'exemplaire d'origine resté
     * dans le deck — Foundry conserve celui-ci, marqué « pioché », et le rappel de
     * la défausse comme le remélange le remettraient sinon en circulation. Les
     * deux documents portent le même id (la pioche copie la carte à l'identique).
     * Une carte générée en cours de partie n'a pas d'exemplaire de deck : seule la
     * copie de la main est supprimée.
     *
     * @param {Card}  card         - La carte jouée à détruire.
     * @param {Cards} currentCards - La main courante contenant la carte.
     *
     * @returns {Promise<void>}
     */
    static async destroyPlayedCard(card, currentCards) {
        const cardId = card.id ?? card._id;
        const deck = card.origin;
        try {
            await currentCards?.deleteEmbeddedDocuments("Card", [cardId]);
            if (deck?.cards?.get?.(cardId)) {
                // Une carte éphémère est détruite même si le deck est à son
                // plancher : le plancher est une règle de construction du deck,
                // pas une contrainte sur son contenu en plein combat.
                await deck.deleteEmbeddedDocuments("Card", [cardId], {fqAllowBelowMin: true});
            }
        } catch (err) {
            ui.notifications.error(err.message);
        }
    }

    /**
     * Construit et publie le message de chat consolidé « carte jouée »
     * (visuel de la carte, face visible ou dos selon `fd.down`) enrichi des choix
     * faits par l'utilisateur dans le dialogue de jeu — effet retenu, valeurs X/Y
     * saisies et cibles visées — uniquement si l'option `betterChatMessages` est
     * active. Ce message absorbe l'ancien message séparé « Choix de l'effet ». La
     * résolution, elle, publie son propre message unique (`ResultChatLog`) : un jeu
     * de carte laisse donc deux messages au fil, la carte puis son résultat.
     *
     * @param {Cards}  to          - La pile cible du transfert (contexte du message).
     * @param {object} fd          - Les données du formulaire (ex. `down` pour face cachée, `XXX`/`YYY`).
     * @param {Card}   card        - La carte concernée par le message.
     * @param {string} actionLabel - La clé de localisation du libellé d'action à afficher.
     * @param {object} [choiceData] - Les choix faits dans le dialogue à reporter.
     * @param {object} [choiceData.cardContent]      - Le contenu (choix) retenu, déjà résolu (X/Y substitués).
     * @param {boolean} [choiceData.hasVariables]    - True si l'utilisateur a saisi des valeurs X/Y.
     * @param {boolean} [choiceData.hasSeveralChoices] - True si la carte proposait plusieurs choix d'effet.
     *
     * @returns {void}
     */
    static renderChatMessage(to, fd, card, actionLabel, choiceData = {}) {
        if (CONFIG.FqCardEngine.options.betterChatMessages) {

            if (fd.down && card.face != null) {
                card.flip();
            }
            let img = card.back.img;
            if (card.face != null && !fd.down) {
                if (!card.faces) {
                    img = undefined;
                } else {
                    img = card.faces[card.face].img;
                }
            }
            let cardID = card._id;

            // Copie profonde de la carte dans les flags du message : au clic, si la
            // carte n'existe plus (éphémère détruite, copie générée supprimée), le
            // voile carte SVG est reconstruit depuis cette copie au lieu de retomber
            // sur l'image simple.
            const cardCopy = card.toObject?.();
            if (cardCopy && fd.down) {
                cardCopy.face = null;
            }

            let renderData = {
                id: cardID,
                back: (card.face == null || fd.down),
                img: img,
                deckName: card.origin?.name ?? "",
                name: (card.face !== null && !fd.down) ? game.i18n.localize(card.name) : game.i18n.localize("FQCARDENGINE.CardHidden"),
                action: game.i18n.localize(actionLabel),
                hidden: !!fd.down,
                hiddenLabel: game.i18n.localize("FQCARDENGINE.ChatMessagePartHidden"),
                ...PlayCard.buildChoiceRenderData(fd, choiceData)
            };

            foundry.applications.handlebars.renderTemplate("modules/fq-card-engine/src/templates/chat-message.hbs", renderData).then(content => {
                const messageData = {
                    speaker: {
                        scene: game.scenes?.active?.id, actor: Constants.actorCurrent?.id ?? null,
                        token: null, alias: null,
                    }, content: content,
                };
                if (cardCopy) {
                    messageData.flags = {[FqCardEngineModule.moduleName]: {card: cardCopy}};
                }
                ChatMessage.create(messageData);

            });
        }
    }

    /**
     * Assemble, pour le message de chat consolidé, les données décrivant les choix
     * faits par l'utilisateur : effet retenu (si la carte proposait plusieurs
     * choix), valeurs X/Y saisies (si la carte a des variables), et cibles visées.
     * Renvoie un objet vide de détails si aucun `cardContent` n'est fourni : la
     * carte n'est alors pas résolue, il n'y a aucun choix à reporter.
     *
     * @param {object} fd         - Les données du formulaire (`XXX`, `YYY`, `nameContent`…).
     * @param {object} choiceData - Les choix faits (`cardContent`, `hasVariables`, `hasSeveralChoices`).
     *
     * @returns {object} Les champs de rendu des choix pour le template de message.
     */
    static buildChoiceRenderData(fd, choiceData = {}) {
        const {cardContent, hasVariables, hasSeveralChoices} = choiceData;
        if (!cardContent) {
            return {hasDetails: false, targets: []};
        }

        const isFilled = value => value !== undefined && value !== null && value !== "";
        const showX = !!hasVariables && isFilled(fd?.XXX);
        const showY = !!hasVariables && isFilled(fd?.YYY);
        const choiceName = (hasSeveralChoices && cardContent?.name) ? game.i18n.localize(cardContent.name) : null;

        let targets = [];
        try {
            // Un sort sans portée s'applique à son lanceur : le message montre alors
            // le token du lanceur, pas les cibles restées sélectionnées sur la scène.
            targets = TargetingPredicates.resolveTargets(cardContent).map(target => ({
                name: Constants.tokenName(target) ?? "",
                img: target.document?.texture?.src
            }));
        } catch {
            // Certains types de cible (ex. squelettes) supposent un contexte de scène
            // complet absent hors jeu : on retombe sur une liste vide plutôt que
            // d'interrompre la publication du message.
            targets = [];
        }

        return {
            hasDetails: !!choiceName || showX || showY || targets.length > 0,
            choiceName,
            effectLabel: game.i18n.localize("FQCARDENGINE.ChatMessagePartChoice"),
            hasX: showX,
            xValue: fd?.XXX,
            hasY: showY,
            yValue: fd?.YYY,
            targets,
            targetsLabel: game.i18n.localize("FQCARDENGINE.ChatMessagePartTargets")
        };
    }

    /**
     * Enregistre dans les flags du combat actif une entrée de log décrivant la
     * carte jouée : acteur, cibles, round/tour, résultats, contenu et nom de la
     * carte. N'a aucun effet hors combat.
     *
     * Cette méthode s'exécute chez le MJ (socket `logCardPlayed`) : l'acteur et
     * les cibles ne peuvent donc pas être déduits du contexte local — le MJ n'a
     * pas forcément de personnage assigné et ses cibles ne sont pas celles du
     * joueur. Ils sont résolus par l'appelant et passés en paramètres.
     *
     * Le nom de la CARTE est journalisé à part : `cardContent` est le CHOIX joué,
     * dont le nom est le plus souvent vide et n'est jamais celui de sa carte. Sans
     * ce champ, aucun prédicat ne peut reconnaître une carte déjà jouée
     * (cf. `CardCondition.lastPlayedCardIs`). Il vaut null pour une attaque dnd5e,
     * qui n'est pas une carte.
     *
     * Le JETON de l'auteur est journalisé à côté de son id d'acteur : deux PNJ non
     * liés posés depuis le même acteur partagent cet id, et lui seul ne dit pas
     * lequel des deux a frappé. Sans ce champ, la contre-attaque mesurait sa
     * portée vers le premier jumeau de la scène (cf.
     * `CardCondition.attackerWithinReach`).
     *
     * Le COÛT d'une activité dnd5e est journalisé à part, dans `cost`, et jamais
     * dans `cardContent`. Une carte porte le sien dans son contenu, et c'est ce
     * contenu que lit `CardCondition.lastPlayedCardCostMana` pour reconnaître un
     * sort : écrit là, le mana d'une attaque d'arme la ferait passer pour un
     * sort. Le champ n'existe que sur les entrées qui en reçoivent un, et aucun
     * prédicat du moteur ne le lit — il sert aux modules qui mesurent ce que
     * dépense un acteur (FQ Arcades).
     *
     * @param {object[]} initResultatArray - Le tableau des résultats de l'effet joué.
     * @param {object}   cardContent       - Le contenu (choix) de la carte jouée.
     * @param {string}   actorId           - L'id de l'acteur qui joue la carte.
     * @param {string[]} targetsId         - Les ids des acteurs ciblés.
     * @param {?string}  [cardName]        - Le nom de la carte jouée (clé i18n), null hors carte.
     * @param {?string}  [actorTokenId]    - L'id du jeton de l'acteur qui joue, null s'il n'en a pas.
     * @param {?object}  [cost]            - Ce que l'activité a déplacé dans les réserves
     *                                       (cf. `ResourceHandler.poolAmounts`), null pour une carte.
     * @param {?string}  [combatId]        - Le combat où la carte est jouée, dit par celui qui la
     *                                       joue (cf. {@link CombatRef}) : le MJ écrit dans
     *                                       celui-là, et non dans celui qu'il affiche. Omis, le
     *                                       combat affiché, comme avant.
     *
     * @returns {Promise<void>} Résolue quand l'entrée est ÉCRITE : le client qui
     *          joue attend ainsi que sa carte soit au journal avant de passer à la
     *          suite, et deux cartes rapprochées ne s'effacent plus l'une l'autre
     *          (cf. {@link CombatJournal}). Une écriture refusée est consignée en
     *          console et ne défait jamais un jeu déjà fait.
     */
    static async logCardPlayed(initResultatArray, cardContent, actorId, targetsId, cardName = null,
        actorTokenId = null, cost = null, combatId = undefined) {
        const combat = CombatRef.resolve(combatId);
        if (!combat) {
            return;
        }
        // Round et tour du moment où la carte est jouée, pas de celui où
        // l'entrée finit par s'écrire.
        const entry = {
            "actorId": actorId,
            "actorTokenId": actorTokenId ?? null,
            "targetsId": targetsId ?? [],
            "cardName": cardName ?? null,
            "round": combat.round,
            "turn": combat.turn,
            resultArray: {...initResultatArray},
            "cardContent": {...cardContent},
            ...(cost ? {cost: {...cost}} : {})
        };
        try {
            await CombatJournal.append(combat, "logs", entry);
        } catch (error) {
            console.error("fq-card-engine | Carte jouée non consignée au journal du combat", error);
        }
    }
}
