import ResourceHandler from "./resource-handler.js";
import Damage from "../roll/damage.js";
import RollReport from "../roll/roll-report.js";
import SideRoll from "../roll/side-roll.js";
import ResultChatLog from "../roll/result-chat-log.js";
import {presentResult} from "../roll/result-presenter.js";
import WeaponDamage from "../roll/weapon-damage.js";
import Minion from "./minion.js";
import Constants from "../../constants.js";
import Facing from "./facing.js";
import Fx from "./fx.js";
import {createInfo} from "../../../core/utils/chat.utils.js";
import {socket} from "../../../hook/integration/socketlib.hook.js";
import CardSelection from "../../interface/window/card-selection.js";
import CardEffect from "./card-effect.js";
import CardScript from "./card-script.js";
import CombatTurn from "../combat-turn.js";
import TargetingPredicates from "./targeting-predicates.js";
import PlaySource from "./play-source.js";
import TokenRef from "./token-ref.js";
import CombatRef from "./combat-ref.js";
import ActorContext from "../../actor-context.js";

/**
 * La résolution d'une carte jouée : la suite des étapes qui mènent du coût payé
 * au journal du combat.
 *
 * Elle tenait en une seule fonction de près de deux cents lignes, au milieu des aides
 * de `CardEffect` : coût, script, dés, piles de cartes, sbires, effets, points
 * de vie, FX, chat et journal s'y suivaient sans que rien ne dise où l'un
 * finissait. Chaque étape a maintenant son nom, et {@link CardResolution.resolve}
 * se lit comme leur sommaire.
 *
 * L'ORDRE des étapes fait la règle — le coût avant le script, le résultat
 * montré avant que rien ne change, les effets avant les points de vie. Il se
 * lit à un seul endroit, la méthode qui les enchaîne, et un test le fige d'un
 * bout à l'autre (`tests/utils/fq-utils.test.js`, « déroule ses étapes dans
 * l'ordre »).
 *
 * Ce que fait chaque étape reste chez qui sait le faire : les aides de
 * {@link CardEffect} (piles, effets), `Damage`, `Minion`, `Fx`…
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class CardResolution {

    /**
     * Applique l'ensemble des effets d'une carte jouée : consommation des
     * ressources, jets de dégâts/soins, pioche, création de sbires selon les
     * emplacements choisis, exécution d'un script (`executeEval`), application des
     * formules d'effets, effets audiovisuels, application des PV aux cibles (via
     * socket MJ), affichage du résultat et journalisation.
     *
     * @param {object} cardContent - Le contenu (choix) de la carte jouée.
     * @param {Card}   card        - La carte jouée.
     * @param {object} fd          - Les données du formulaire (emplacements de sbires, etc.).
     * @param {Cards}  [to]        - La pile de défausse cible (récupération de carte).
     *
     * @returns {Promise<void>}
     */
    static async resolve(cardContent, card, fd, to) {
        // L'estampille de CE jeu : elle accompagne chaque écriture de points de
        // vie de la carte, et reste sur les effets et les sbires qu'elle crée,
        // pour qu'un module de mesure sache à quelle carte les rendre
        // (cf. `PlaySource`). Refermée quoi qu'il arrive : une carte qui échoue
        // ne doit pas prêter son nom à la suivante.
        const play = cardContent ? PlaySource.open(Constants.actorCurrent, card, cardContent) : null;
        try {
            await CardResolution.#run(cardContent, card, fd, to, play);
        } finally {
            PlaySource.close(play);
        }
    }

    /**
     * Le corps de {@link CardResolution.resolve}, une fois le jeu estampillé :
     * la suite des étapes d'une carte jouée. C'est ICI que se lit leur ORDRE, et
     * il fait la règle — chaque étape dit ce qu'elle fait, celle-ci dit quand.
     *
     * 1. Avant les dés : le coût, puis ce que la carte règle d'elle-même.
     * 2. Ce qui se décide : dés, piles de cartes, sbires, effets à poser.
     * 3. Le résultat est montré au joueur.
     * 4. Ce que la carte change dans la partie : effets, points de vie, FX.
     * 5. Ce qu'il en reste : le chat et le journal du combat.
     *
     * @param {object}  cardContent - Le contenu (choix) de la carte jouée.
     * @param {Card}    card        - La carte jouée.
     * @param {object}  fd          - Les données du formulaire du dialogue.
     * @param {Cards}   to          - La pile de défausse cible.
     * @param {?object} play        - L'estampille du jeu (cf. `PlaySource.open`).
     *
     * @returns {Promise<void>}
     */
    static async #run(cardContent, card, fd, to, play) {
        const report = CardResolution.#openReport(card, cardContent, fd);
        if (!cardContent) {
            createInfo(game.i18n.localize("FQCARDENGINE.InfoMsgNoAddedEffect"), {actor: Constants.actorCurrent});
            return;
        }

        // 1. Avant les dés.
        CardResolution.#payAndPrepare(cardContent, card, to);
        // Les jets annexes que le script a demandés (il ne peut pas jeter un dé
        // lui-même) : jetés ici, avant tout ce que leur issue peut décider —
        // dégâts, sélection de cartes, messages.
        await SideRoll.settle(cardContent, report);

        // 2. Ce qui se décide.
        const resultArray = await CardResolution.#rollDamageAndHeal(cardContent, report);
        await CardResolution.#moveCards(cardContent, card, to);
        CardResolution.#launchCardSelection(cardContent, card);
        await CardResolution.#summonMinions(cardContent, fd);
        const pendingEffects = await CardResolution.#rollEffects(cardContent, report);

        // 3. Le rapport est complet : on le montre, et RIEN ne change dans la
        // partie tant que le joueur ne l’a pas vu. Les effets, les points de
        // vie et les FX attendent la fin de l’animation — et visent ce qui
        // était là AVANT elle.
        const stage = CardResolution.#freezeStage(cardContent);
        const effectType = CardResolution.#damageType(cardContent);
        // Lancé avant l'animation, jamais attendu : la vidéo de l'effet se
        // charge pendant que les dés roulent, et démarre donc sans retard une
        // fois le résultat affiché.
        Fx.preloadEffectAssets(cardContent, effectType);
        await presentResult(report);

        // 4. Ce que la carte change dans la partie.
        await CardResolution.#settleEffects(pendingEffects, report, stage);
        // Les points de vie du choix s'appliquent APRÈS ses effets : un
        // bouclier vient d'y relever le plafond du lanceur (`hp.tempmax`), et
        // c'est ce plafond relevé qui laisse le gain s'inscrire au-dessus du
        // maximum nu — la réserve que le bouclier aura ensuite à absorber.
        ResourceHandler.applyHpModification(cardContent, Constants.actorCurrent, play);
        await CardResolution.#animate(cardContent, resultArray, effectType, stage);
        await CardResolution.#applyResults(resultArray, stage, play);

        // 5. Ce qu'il en reste.
        ResultChatLog.publish(Constants.actorCurrent, report);
        await socket.executeAsGM("logCardPlayed", resultArray, cardContent, Constants.actorCurrent?.id,
            TargetingPredicates.resolveTargetActorIds(cardContent), card?.name, Constants.myToken?.id ?? null,
            null, stage.combat);
    }

    /**
     * Ouvre le rapport du jeu : créé à la volée et passé aux méthodes de jet, il
     * recueille le détail de chaque dé, les verdicts et les valeurs appliquées.
     * Il est ensuite montré au joueur, puis publié au chat.
     *
     * @param {Card}    card        - La carte jouée.
     * @param {?object} cardContent - Le choix joué, absent pour une carte sans effet.
     * @param {object}  fd          - Les données du formulaire (valeurs X et Y).
     *
     * @returns {RollReport} Le rapport, son en-tête rempli.
     */
    static #openReport(card, cardContent, fd) {
        const report = new RollReport();
        report.setHeader({
            actorName: Constants.actorCurrent?.name ?? null,
            cardName: card?.name ? game.i18n.localize(card.name) : null,
            deckName: card?.origin?.name ?? null,
            cardImg: CardEffect.cardFaceImage(card)
        });
        if (cardContent) {
            report.setHeader({
                choiceName: cardContent.name ? game.i18n.localize(cardContent.name) : null,
                xValue: fd?.XXX ?? null,
                yValue: fd?.YYY ?? null,
                targets: TargetingPredicates.resolveTargetLabels(cardContent)
            });
        }
        return report;
    }

    /**
     * Fait payer la carte, puis la laisse se régler elle-même avant les dés :
     * les dégâts de l'arme équipée y sont injectés, et son script s'exécute.
     *
     * Rien n'est attendu ici : le coût part, et le script ne peut pas l'être
     * (pas d'`await` dans un `executeEval`).
     *
     * @param {object} cardContent - Le choix joué.
     * @param {Card}   card        - La carte jouée.
     * @param {Cards}  to          - La pile de défausse cible.
     *
     * @returns {void}
     */
    static #payAndPrepare(cardContent, card, to) {
        ResourceHandler.consumeResources(cardContent, Constants.actorCurrent);
        // Injection des dégâts de l'arme équipée (@wpnR/@wpnM)
        WeaponDamage.substituteInDamage(cardContent, Constants.actorCurrent);
        if (cardContent.executeEval) {
            cardContent.executeEval = cardContent.executeEval.replaceAll("&gt;", ">").replaceAll("&lt;", "<")
                .replaceAll("&amp;", "&");
            // Exécuté AVANT les jets : le script peut ajuster le contenu de la carte
            // (ex : Bouclier Divin calcule son soin depuis les derniers dégâts subis).
            // Un script défaillant ne doit pas avorter le jeu : les coûts sont payés.
            // Il ne voit que le contrat des scripts de carte (cf. `CardScript`),
            // et plus les variables de cette méthode.
            try {
                CardScript.run(cardContent.executeEval, {cardContent, card, to});
            } catch (e) {
                console.error(e);
            }
        }
    }

    /**
     * Jette les dés de la carte : ses dégâts, puis ses soins.
     *
     * @param {object}     cardContent - Le choix joué.
     * @param {RollReport} report      - Le rapport du jeu, que les jets remplissent.
     *
     * @returns {Promise<object[]>} Les points de vie à appliquer, cible par cible.
     */
    static async #rollDamageAndHeal(cardContent, report) {
        const resultArray = [];
        if (cardContent.damage) {
            resultArray.push(...await Damage.buildDamageDiceLauncher(Constants.actorCurrent, cardContent, report));
        }
        if (cardContent.heal) {
            resultArray.push(...await Damage.buildHealDiceLauncher(Constants.actorCurrent, cardContent, report));
        }
        return resultArray;
    }

    /**
     * Déplace les cartes que le choix fait bouger : pioche, reprise en défausse
     * ou dans le deck, destruction, duplication d'une carte de la main.
     *
     * @param {object} cardContent - Le choix joué.
     * @param {Card}   card        - La carte jouée.
     * @param {Cards}  to          - La pile de défausse cible.
     *
     * @returns {Promise<void>}
     */
    static async #moveCards(cardContent, card, to) {
        if (cardContent.draw) {
            // Même chemin que la pioche de début de tour, remélange de la défausse compris.
            await CombatTurn.drawWithRecall(game.user, Constants.actorCurrent, card.parent,
                CardEffect.drawDeckOf(card), cardContent.draw);
        }
        if (cardContent.retrieveFromDiscard?.trim()) {
            await CardEffect.retrieveCardFromDiscard(cardContent.retrieveFromDiscard, to, card);
        }
        if (cardContent.retrieveFromDeck?.trim()) {
            await CardEffect.retrieveCardFromDeck(cardContent.retrieveFromDeck, card);
        }
        if (cardContent.destroyFromDiscard?.trim()) {
            await CardEffect.destroyCardFromDiscard(cardContent.destroyFromDiscard, to, card);
        }
        if (cardContent.duplicateFromHand?.trim()) {
            await CardEffect.duplicateCardFromHand(cardContent, card);
        }
    }

    /**
     * Lance l'encart 🃏 du choix, s'il en porte un — SANS l'attendre.
     *
     * Le voile de sélection est une attente de joueur, et la carte n'a rien à
     * en apprendre — sa valeur de retour n'est lue par personne. Attendu, il
     * retenait tout ce qui suit, affichage du résultat et dégâts compris : une
     * frappe runique ne montrait rien pendant qu'on choisissait ses runes. Lancé
     * ici, il ouvre son voile pendant que la carte finit de se résoudre.
     *
     * Le lancement lit tout ce dont il a besoin dans `cardContent` avant de
     * rendre la main (jusqu'à son premier `await`), et rien plus bas n'écrit
     * ses champs : ce qui est proposé ne dépend donc pas du moment. Le `catch`
     * n'est pas décoratif — une promesse abandonnée qui rejette remonterait en
     * rejet non capturé, hors de toute pile lisible.
     *
     * Elle garde SON acteur jusqu'au bout : le joueur choisit bien après la fin
     * de cette résolution, et ce qui suit son choix — où ranger les cartes, pour
     * qui les jouer — lisait alors l'acteur de la barre de main active, qui
     * n'est pas forcément le sien pour celui qui en tient plusieurs. Même acteur
     * que le jeu en cours : elle n'attend personne et démarre sur-le-champ.
     *
     * @param {object} cardContent - Le choix joué.
     * @param {Card}   card        - La carte jouée.
     *
     * @returns {void}
     */
    static #launchCardSelection(cardContent, card) {
        if (CardSelection.hasCardSelection(cardContent)) {
            ActorContext.runAs(Constants.actorCurrent,
                () => CardSelection.playCardSelection(cardContent, card.parent)).catch(e => console.error(e));
        }
    }

    /**
     * Invoque les sbires du choix : les fantômes sur leur cible, les autres sur
     * la zone posée ou aux emplacements cochés dans le dialogue.
     *
     * @param {object} cardContent - Le choix joué.
     * @param {object} fd          - Les données du formulaire (emplacements cochés).
     *
     * @returns {Promise<void>}
     */
    static async #summonMinions(cardContent, fd) {
        if (!cardContent.minions || !Array.isArray(cardContent.minions)) {
            return;
        }
        // Les fantômes n'ont pas d'emplacement à recevoir : chacun naît sur la
        // case de la cible visée. Ils sont donc invoqués à part, AVANT le
        // partage des emplacements — qui ne concerne que les autres sbires.
        for (const ghost of Minion.ghostMinions(cardContent.minions)) {
            await Minion.createActor(ghost, null);
        }
        const placedMinions = Minion.placedMinions(cardContent.minions);
        if (cardContent.minionsOnZone) {
            // La zone posée tient lieu d'emplacement : un sbire par case couverte.
            await Minion.createActorsOnZone(placedMinions, cardContent.zonePlacement);
            return;
        }
        const selectedLocations = [];
        if (fd.minionLeft) selectedLocations.push("left");
        if (fd.minionUp) selectedLocations.push("up");
        if (fd.minionRight) selectedLocations.push("right");
        if (fd.minionDown) selectedLocations.push("down");
        for (let i = 0; i < selectedLocations.length; i++) {
            const minion = placedMinions[i];
            if (minion) {
                await Minion.createActor(minion, selectedLocations[i]);
            }
        }
    }

    /**
     * Décide des effets du choix, sans encore les poser : jette la sauvegarde
     * qu'ils attendent, résout chaque formule d'effets, et inscrit au rapport
     * les messages de la carte et ceux des effets.
     *
     * @param {object}     cardContent - Le choix joué.
     * @param {RollReport} report      - Le rapport du jeu.
     *
     * @returns {Promise<object[]>} Les effets en attente, à poser une fois le
     *          résultat montré (cf. {@link CardEffect.applyPendingEffects}).
     */
    static async #rollEffects(cardContent, report) {
        let cardMessages = CardEffect.translateMessages(cardContent.messages);
        const pendingEffects = [];
        // Les effets d'un choix à sauvegarde attendent la sauvegarde de chaque
        // cible. Une carte à dégâts l'a déjà jetée et consignée ; une carte sans
        // dégâts la jette ici.
        if (CardEffect.isSaveChoice(cardContent) && (cardContent.applyEffectsFormulas ?? []).length > 0
            && report.hits.length === 0) {
            await Damage.rollSaves(Constants.actorCurrent, cardContent, report);
        }
        if (cardContent.applyEffectsFormulas) {
            for (let i = 0; i < cardContent.applyEffectsFormulas.length; i++) {
                const applyEffectsFormulas = cardContent.applyEffectsFormulas[i];
                const {messages, pending} =
                    await CardEffect.playApplyEffectsFormulas(applyEffectsFormulas, cardContent, report);
                cardMessages = cardMessages.concat(messages);
                pendingEffects.push(pending);
            }
        }
        report.addMessages(cardMessages);
        return pendingEffects;
    }

    /**
     * Fige ce que la carte vise, AVANT l'animation du résultat.
     *
     * Les cibles, et pour la même raison que celles des formules d'effets :
     * l'orientation et les FX se jouent après plusieurs secondes d'affichage,
     * et relire la sélection à ce moment-là, ce serait viser ce qu'elle est
     * devenue entre-temps. Les dégâts, eux, portent déjà leurs `targetTokenId`
     * figés au jet.
     *
     * La SCÈNE avec elles : les résultats ne retiennent que l'id de leur cible,
     * et c'est dans cette scène-ci qu'il désigne quelqu'un. Le MJ, qui écrit
     * les points de vie, en reçoit la référence complète (cf. `TokenRef`) et
     * n'a pas à afficher la scène.
     *
     * Le COMBAT de même : c'est dans celui-ci que la carte se journalise, pas
     * dans celui que le MJ affiche (cf. `CombatRef`).
     *
     * @param {object} cardContent - Le choix joué.
     *
     * @returns {{targets: object[], scene: ?object, combat: ?string}} Les
     *          cibles, la scène et le combat du jeu.
     */
    static #freezeStage(cardContent) {
        return {
            targets: cardContent.forcedTargets ?? Constants.myTargets(cardContent.targetType),
            scene: game.canvas?.scene ?? null,
            combat: CombatRef.current()
        };
    }

    /**
     * Le type de dégâts que porte la formule du choix (`2d6[fire]` → `fire`) :
     * c'est lui qui choisit l'effet visuel.
     *
     * @param {object} cardContent - Le choix joué.
     *
     * @returns {?string} Le type, ou null quand la formule n'en nomme pas.
     */
    static #damageType(cardContent) {
        const match = cardContent.damage?.match(/\[([a-z]+)\]/i);
        return match ? match[1] : null;
    }

    /**
     * Fait tomber les effets que l'attaque consomme, puis pose ceux de la carte.
     *
     * Dans cet ordre : les effets « à la prochaine attaque » tombent AVANT que
     * la carte ne pose les siens — une carte qui brise la garde de sa cible ne
     * doit pas voir sa propre attaque consommer la brèche qu'elle vient
     * d'ouvrir.
     *
     * @param {object[]}   pendingEffects - Les effets en attente (cf. `#rollEffects`).
     * @param {RollReport} report         - Le rapport du jeu.
     * @param {object}     stage          - Ce que la carte vise (cf. `#freezeStage`).
     *
     * @returns {Promise<void>}
     */
    static async #settleEffects(pendingEffects, report, stage) {
        const consumption = Damage.attackConsumption(Constants.actorCurrent, report, stage.scene);
        if (consumption) {
            await socket.executeAsGM("consumeAttackEffects", ...consumption);
        }
        for (const pending of pendingEffects) {
            await CardEffect.applyPendingEffects(pending);
        }
    }

    /**
     * Joue la carte à l'écran : le lanceur se tourne vers ce qu'il vise, puis
     * l'effet visuel et sonore part.
     *
     * @param {object}   cardContent - Le choix joué.
     * @param {object[]} resultArray - Les points de vie à appliquer.
     * @param {?string}  effectType  - Le type de dégâts (cf. `#damageType`).
     * @param {object}   stage       - Ce que la carte vise (cf. `#freezeStage`).
     *
     * @returns {Promise<void>}
     */
    static async #animate(cardContent, resultArray, effectType, stage) {
        // Orientation vers la cible, avant les FX : le lanceur regarde ce qu'il vise.
        Facing.faceTarget(Constants.myToken, stage.targets?.[0]);

        await Fx.handleSpecialEffect(cardContent, resultArray, Constants.myToken,
            effectType, stage.targets);
    }

    /**
     * Fait écrire par le MJ les points de vie des cibles, un coup après l'autre.
     *
     * @param {object[]} resultArray - Les points de vie à appliquer.
     * @param {object}   stage       - Ce que la carte vise (cf. `#freezeStage`).
     * @param {?object}  play        - L'estampille du jeu.
     *
     * @returns {Promise<void>}
     */
    static async #applyResults(resultArray, stage, play) {
        for (const res of resultArray) {
            await socket.executeAsGM("applyActorHpModification", TokenRef.of(res.targetTokenId, stage.scene),
                res.value, res.type, play);
        }
    }
}
