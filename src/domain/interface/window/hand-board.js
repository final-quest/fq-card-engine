import {actorOf, findStack, HAND_TYPE} from "../../trading/card-stacks.js";
import ActorContext from "../../actor-context.js";
import DisplayCard from "../card-svg/display-card.js";
import CardCondition, {REACTIVE_READY_HOOKS} from "../../engine/shared/card-condition.js";
import PreparedCard from "../../engine/prepared-card.js";
import DiscardForAction from "../../engine/discard-for-action.js";
import CardAffordability from "../../engine/shared/card-affordability.js";
import ResourceHandler from "../../engine/shared/resource-handler.js";
import CardFqSystem from "../../system/cards/card-fq-system.mjs";
import {formatFatigue} from "../../../core/utils/dialog.utils.js";
import SpellbookWindow from "./spellbook-window.js";
import {wrapCardFaces} from "./card-flip.js";
import UiSound from "../ui-sound.js";
import {renderGauges} from "./char-gauges.js";
import {fqClassColor} from "../../classes.js";
import Constants, {PREPARED_FLAG} from "../../constants.js";

const GENERATED_GLOW_DURATION_MS = 24000;

// Fenêtre pendant laquelle une carte tout juste armée joue son éclat
// d'armement (`fq-card--arming`, styles/card-engine/card.css) : un peu plus que
// la durée de l'animation, pour qu'un rendu parti en retard la joue en entier.
const ARMING_BURST_DURATION_MS = 1200;

// Classes de la structure de retournement des cartes révélées à la pioche
// (styles/card-engine/draw-reveal.css).
const REVEAL_FLIP_CLASS = "fq-draw-reveal-flipper";
const REVEAL_BACK_CLASS = "fq-draw-reveal-back";

// Ce que dit l'infobulle d'une carte grisée : pourquoi elle est hors jeu.
const PLAYED_THIS_ROUND_KEY = "FQCARDENGINE.CardUnplayablePlayedThisRound";
const CARRIER_DOWN_KEY = "FQCARDENGINE.CardUnplayableDown";
const MISSING_COST_KEYS = Object.freeze({
    hp: "FQCARDENGINE.CardUnplayableHp",
    action: "FQCARDENGINE.CardUnplayableAction",
    mana: "FQCARDENGINE.CardUnplayableMana",
    zeal: "FQCARDENGINE.CardUnplayableZeal",
    drop: "FQCARDENGINE.CardUnplayableDrop"
});

/**
 * Les hooks par lesquels un effet actif change ce qu'un acteur vaut : sa pose,
 * sa modification (dont sa désactivation) et sa fin.
 * @type {ReadonlyArray<string>}
 */
const ACTOR_EFFECT_HOOKS = Object.freeze(["createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]);

/**
 * L'acteur qu'un effet actif modifie : son parent direct, ou celui de l'objet
 * qui le porte quand l'effet vient d'un objet de l'acteur.
 *
 * @param {object} [effect] - L'effet actif.
 *
 * @returns {object|undefined} L'acteur, ou undefined si l'effet n'en touche aucun.
 */
function effectActor(effect) {
    const parent = effect?.parent;
    return parent?.documentName === "Actor" ? parent : parent?.parent;
}

/**
 * Représente une barre de main affichée à l'écran (le module peut en gérer
 * plusieurs). Une barre est liée à un ACTEUR (`currentActor`) et, par lui, au
 * jeu de cartes de sa main (`currentCards`) : jouer une carte de cette barre
 * prélève les ressources de cet acteur, et d'aucun autre. Elle gère le rendu des
 * cartes, ses jauges, les interactions (clic, retournement, glisser-déposer),
 * les dialogues de sélection et la persistance de son acteur dans les flags de
 * l'utilisateur.
 */
export default class HandBoard {
    /**
     * Numéro de la dernière révélation de pioche lancée, toutes barres
     * confondues. Chaque révélation retient le sien et renonce dès qu'il est
     * dépassé : c'est lui qui désigne la plus récente
     * (cf. {@link HandBoard#playDrawReveal}).
     *
     * @type {number}
     */
    static drawRevealToken = 0;

    /**
     * De quoi couper net la révélation actuellement à l'écran, toutes barres
     * confondues, ou null quand aucune ne s'affiche.
     *
     * @type {Function|null}
     */
    static drawRevealCancel = null;

    /**
     * Construit les données de gabarit d'une barre pour `hand.hbs` : `id` et
     * `manualActions` (droits étendus sur les cartes — reprise inchangée de
     * `playerLimitCardsRight === false || isGM`, conditionne les boutons de
     * pioche/ouverture de main).
     *
     * Le bouton de choix de l'acteur n'est plus conditionné : un joueur peut
     * posséder plusieurs personnages pourvus d'une main, et c'est par lui qu'il
     * dit lequel cette barre tient. La garde en profondeur vit dans
     * {@link HandBoard#chooseActorDialog}, qui refuse quand l'utilisateur n'a
     * aucun acteur jouable.
     *
     * @param {number} id - L'index/identifiant de la barre.
     *
     * @returns {{id: number, manualActions: boolean}} Les données de gabarit.
     */
    static buildTemplateData(id) {
        return {
            id: id,
            manualActions: CONFIG.FqCardEngine.options.playerLimitCardsRight === false || game.user.isGM
        };
    }

    /**
     * Instancie une barre de main : rend son gabarit, branche les gestionnaires
     * d'événements de l'UI, enregistre les hooks de synchronisation des cartes,
     * puis restaure son acteur depuis les flags et peuple son affichage initial,
     * avant de s'auto-enregistrer dans `FqCardEngineModule.handBarList`.
     *
     * @param {number} id - L'index/identifiant de la barre.
     */
    constructor(id) {
        this.id = id;
        this.currentCards = undefined;
        this.currentActor = undefined;
        this.updating = false;
        this.html = undefined;
        this.playerBarCount = 0;
        // Regroupement des cartes d'une même pioche pour l'animation de révélation.
        this._drawRevealBuffer = [];
        this._drawRevealTimer = null;
        // Ids des hooks de synchronisation, retirés dans remove() pour éviter que
        // les barres détruites (ex. réduction du nombre de barres joueur) laissent
        // des hooks orphelins agir sur un DOM disparu.
        this._hookIds = {};
        let t = this;

        foundry.applications.handlebars.renderTemplate("modules/fq-card-engine/src/templates/board/hand.hbs",
            HandBoard.buildTemplateData(this.id)
        ).then(content => {
            // La barre a pu être retirée avant la fin de son rendu (le moteur
            // ramène le compte d'un joueur à une barre par personnage dès
            // l'ouverture) : la poser quand même laisserait dans le conteneur
            // une barre fantôme, que plus rien ne retirerait.
            if (t._removed) {
                return;
            }
            content = $(content);
            content.find(".fq-card-engine-settings-hand").click(function (e) {
                t.openStackWindow(e);
            });
            content.find(".fq-card-engine-open-deck").click(function (e) {
                t.openDeck(e);
            });
            content.find(".fq-card-engine-settings-choose").click(function (e) {
                t.chooseActorDialog(e);
            });
            content.find(".fq-card-engine-draw").click(function () {
                t.drawCard();
            });
            $("#fq-card-engine-hands-container").prepend(content);
            FqCardEngineModule.setupHorizontalScroll(content[0]);
            // `html` est affecté AVANT le premier peuplement : `update()` refuse
            // de rendre tant qu'il est absent, ce premier rendu serait donc
            // silencieusement perdu et la barre resterait vide jusqu'à un
            // événement sans rapport.
            t.html = content;
            // Joueur comme MJ : la barre retrouve son acteur dans les flags, ou
            // adopte l'unique acteur jouable de l'utilisateur.
            t.restore();
        });

        /**
         * Hooks to listen to changes in this hand
         * Useful: CONFIG.debug.hooks = true
         */
        this._hookIds.updateCard = Hooks.on("updateCard", function (target, data) {
            t.onCardUpdated(target, data);
        });

        this._hookIds.deleteCard = Hooks.on("deleteCard", function (target) {
            if (!!target && !!target.parent && (!!t.currentCards && target.parent._id == t.currentCards._id)) {
                t.update();
            }
        });

        this._hookIds.createCard = Hooks.on("createCard", function (target, options, userId) {
            if (!!target && !!target.parent && (!!t.currentCards && target.parent._id == t.currentCards._id)) {
                t.update();
                // Révélation cosmétique : uniquement pour le joueur qui pioche
                // (`userId` local) et uniquement pour les cartes réellement piochées
                // (`drawn`), quelle que soit la méthode de pioche. Les cartes innées
                // (`isInnate`), distribuées automatiquement, ne déclenchent pas la révélation.
                if (userId === game.user.id && target.drawn && !target.system?.fq?.isInnate) {
                    t.bufferDrawReveal(target);
                }
            }
        });

        // L'acteur de la barre est mémorisé dans les flags de l'utilisateur :
        // une barre se restaure quand SES propres flags de module changent
        // (choix fait depuis un autre onglet, autre client du même joueur).
        this._hookIds.updateUser = Hooks.on("updateUser", function (target, data) {
            if (target?.id !== game.user?.id) {
                return;
            }
            if (data != undefined && data.flags !== undefined) {
                if (data.flags[FqCardEngineModule.moduleName] !== undefined) {
                    t.restore();
                }
            }
        });

        // Les jauges et les cartes de la barre suivent SON acteur (voir
        // `onActorUpdated`).
        this._hookIds.updateActor = Hooks.on("updateActor", (actor, change) => t.onActorUpdated(actor, change));

        // BAR-03/D2-14 : signal de fin de (re)construction des jeux d'un ACTEUR,
        // déjà émis par TradingCards.updateDeckWhenChange. Une barre ne se
        // rafraîchit que pour l'acteur qu'elle tient ACTUELLEMENT
        // (`t.currentActor`, lu à l'exécution du callback, jamais figé à
        // l'enregistrement) ; sans ce filtre, la reconstruction des jeux de
        // n'importe quel personnage recalculerait toutes les barres de tous les
        // clients. Une barre sans acteur se rafraîchit aussi : la reconstruction
        // vient peut-être de faire naître la main qu'elle attendait pour
        // adopter un acteur jouable de l'utilisateur. La clé de `_hookIds`
        // DOIT être le nom de hook littéral (accès par crochets) : la boucle de
        // nettoyage de remove() appelle Hooks.off(hook, id) avec cette clé comme
        // premier argument, une clé raccourcie casserait le désenregistrement de
        // ce hook précis.
        this._hookIds["fq-card-engine.deckRebuilt"] =
            Hooks.on("fq-card-engine.deckRebuilt", function (actorId) {
                if (!t.currentActor || actorId === t.currentActor.id) {
                    t.restore();
                }
            });

        // Réévaluation du glow des réactifs (isReactiveReady) : sa jouabilité
        // dépend d'événements sans lien avec les documents cartes, énumérés une
        // seule fois par REACTIVE_READY_HOOKS. Débouncé car renderCards
        // reconstruit tout le DOM de la main et targetToken se déclenche une
        // fois par token (dé)ciblé.
        this._debouncedUpdate = foundry.utils.debounce(() => t.update(), 150);
        for (const hook of REACTIVE_READY_HOOKS) {
            this._hookIds[hook] = Hooks.on(hook, () => t._debouncedUpdate());
        }

        // Les bulles d'une carte se lisent sur l'acteur de la barre — la portée
        // compte son bonus de portée, un coût ses caractéristiques — et ces
        // valeurs lui viennent d'effets actifs, dont la pose ou la fin ne
        // déclenche aucun `updateActor`. Même débounce que le glow : un seul jeu
        // de carte peut poser plusieurs effets d'affilée.
        for (const hook of ACTOR_EFFECT_HOOKS) {
            this._hookIds[hook] = Hooks.on(hook, function (effect) {
                if (t.currentActor && effectActor(effect)?.id === t.currentActor.id) {
                    t._debouncedUpdate();
                }
            });
        }
        //auto register to listen for updates
        FqCardEngineModule.handBarList.push(this);
    }

    /**
     * Indique si une mise à jour de carte pose ou lève sa PRÉPARATION. Le
     * drapeau arrive sous trois formes selon qui l'écrit — posé avec sa valeur,
     * remis à `null` quand la carte quitte la main, ou retiré par une clé de
     * suppression préfixée — et toutes désignent la même clé.
     *
     * @param {object} [changes] - Les données modifiées, telles que les reçoit `updateCard`.
     *
     * @returns {boolean} True si la préparation de la carte a changé.
     */
    static touchesPreparation(changes) {
        const flags = changes?.flags?.[FqCardEngineModule.moduleName];
        if (!flags || typeof flags !== "object") {
            return false;
        }
        return Object.keys(flags).some(key => key.replace(/^(-=|==)/, "") === PREPARED_FLAG);
    }

    /**
     * Suit une mise à jour d'acteur. Seule celle de l'acteur de CETTE barre la
     * concerne : ses jauges sont repeintes, et ses cartes redessinées quand
     * c'est une réserve qui a changé — une carte se grise dès qu'il ne peut
     * plus la payer, et retrouve ses couleurs dès qu'il le peut à nouveau.
     *
     * Le redessin passe par le même débounce que le glow des réactifs : un seul
     * jeu de carte prélève plusieurs réserves d'affilée.
     *
     * @param {Actor}  actor    - L'acteur mis à jour.
     * @param {object} [change] - Les données modifiées, telles que les reçoit `updateActor`.
     *
     * @returns {void}
     */
    onActorUpdated(actor, change) {
        if (actor?.id !== this.currentActor?.id) {
            return;
        }
        this.renderGauges();
        if (ResourceHandler.touchesReserve(change)) {
            this._debouncedUpdate();
        }
    }

    /**
     * Réagit à la mise à jour d'une carte : la main se redessine quand la carte
     * a de quoi s'afficher autrement — piochée, déplacée, retournée, contenu
     * modifié — ou quand sa PRÉPARATION vient d'être posée ou levée.
     *
     * La préparation ne tient qu'à un drapeau, que rien d'autre ne signale :
     * sans ce rendu, l'habillage d'une carte armée n'apparaîtrait qu'au
     * prochain événement de combat. Seule la barre qui tient la main de la
     * carte se redessine pour lui, et elle retient l'instant de l'armement :
     * c'est lui qui fait jouer l'éclat d'armement une fois, à la préparation,
     * plutôt qu'à chaque rendu de la main.
     *
     * @param {Card}   card    - La carte mise à jour.
     * @param {object} changes - Les données modifiées.
     *
     * @returns {void}
     */
    onCardUpdated(card, changes) {
        const armingChanged = HandBoard.touchesPreparation(changes)
            && !!this.currentCards && card?.parent?._id === this.currentCards._id;
        if (armingChanged) {
            this._armedAt ??= new Map();
            if (PreparedCard.isPrepared(card)) {
                this._armedAt.set(card.id, Date.now());
            } else {
                this._armedAt.delete(card.id);
            }
        }
        if (armingChanged || !!changes.drawn || changes.sort !== undefined || changes.face !== undefined
            || changes.system?.fq?.choices !== undefined) {
            this.update();
        }
    }

    /**
     * Construit l'objet de données d'affichage d'une carte pour le gabarit
     * `card.hbs` (bulles, description, modificateurs, face/dos…). Centralise la
     * logique afin qu'elle soit réutilisable telle quelle par le rendu de la main
     * et par l'animation de révélation à la pioche.
     *
     * @param {Card} c - La carte à présenter.
     * @param {object} [options] - Options de présentation.
     * @param {boolean} [options.forceFace=false] - Force l'affichage de la face avant même si la carte est face cachée (pour la révélation).
     *
     * @returns {object} Les données à passer à `card.hbs`.
     */
    buildCardRenderData(c, {forceFace = false} = {}) {
        const faceIndex = forceFace && c.face == null ? 0 : c.face;
        const cardContent = c.system.fq?.choices?.length ? c.system.fq?.choices[0] : {};
        const isPrepared = PreparedCard.isPrepared(c);
        const isPlayedThisRound = CardFqSystem.isPlayedThisRound(cardContent);
        // Le verdict se rend pour l'ACTEUR DE CETTE BARRE, comme les bulles. Un
        // porteur à terre ne joue plus rien, hors la carte qui le relève : cette
        // raison-là passe avant les autres, toute sa main la partage. Une carte
        // déjà jouée ce round est hors jeu quoi qu'elle coûte, et la révélation
        // de pioche présente les cartes sans les juger.
        const isCarrierDown = !forceFace
            && ActorContext.runAsSync(this.currentActor, () => CardAffordability.blockedByDown(c));
        const missingCost = isCarrierDown || isPlayedThisRound || forceFace ? null
            : ActorContext.runAsSync(this.currentActor, () => CardAffordability.missingCost(c));
        const isUnplayable = isCarrierDown || isPlayedThisRound || !!missingCost;
        let unplayableKey = MISSING_COST_KEYS[missingCost];
        if (isCarrierDown) {
            unplayableKey = CARRIER_DOWN_KEY;
        } else if (isPlayedThisRound) {
            unplayableKey = PLAYED_THIS_ROUND_KEY;
        }
        return {
            // Bulles et description se lisent sur l'ACTEUR DE CETTE BARRE, pas sur
            // celui de la barre active : deux mains affichées de front n'ont ni le
            // même bonus de portée ni les mêmes caractéristiques.
            ...ActorContext.runAsSync(this.currentActor, () => DisplayCard.buildBaseCardRenderData(c, faceIndex)),
            hasBeenPlayed: cardContent?.hasBeenPlayed,
            isPlayedThisRound,
            // Carte HORS JEU pour l'instant — porteur à terre, carte déjà jouée ce
            // round ou impayable : toutes se lisent du même gris, la raison est
            // dans l'infobulle.
            isUnplayable,
            unplayableReason: isUnplayable ? game.i18n.localize(unplayableKey) : "",
            isGenerated: Date.now() - (c.flags?.[FqCardEngineModule.moduleName]?.generatedAt ?? 0) < GENERATED_GLOW_DURATION_MS,
            // Le verdict s'évalue avec l'ACTEUR DE CETTE BARRE : c'est lui qui
            // jouerait la carte, et ses conditions (dégâts subis, effets, tour)
            // n'ont rien de commun avec celles d'une autre barre. Pas de glow sur
            // la main d'un personnage que l'utilisateur ne possède pas (vue MJ),
            // ni sur une carte hors jeu : le halo promet une carte jouable.
            isReactiveReady: !isUnplayable && this.currentActor?.isOwner === true
                && ActorContext.runAsSync(this.currentActor, () => CardCondition.isReactiveReady(cardContent, c)),
            // Carte armée : son habillage bleu dure tant que la préparation tient,
            // y compris pendant le tour de son porteur — c'est là qu'il l'a posée.
            isPrepared,
            // Éclat d'armement : réservé aux instants qui suivent la préparation
            // (voir `onCardUpdated`), la main étant redessinée sans cesse.
            isArming: isPrepared
                && Date.now() - (this._armedAt?.get(c.id) ?? 0) < ARMING_BURST_DURATION_MS,
            cardsid: this.currentCards._id,
            back: forceFace ? false : (c.face == null),
        };
    }

    /**
     * Rend l'ensemble des cartes de la main courante dans son conteneur : trie les
     * cartes, les retourne face visible en mode « faceUp », calcule les données
     * d'affichage (bulles, description, modificateurs…) et branche les interactions.
     * Met aussi à jour le titre, la couleur et les jauges de l'acteur de la barre.
     *
     * @param {Function} [resolve] - Callback appelé une fois le rendu terminé (pour une Promise).
     *
     * @returns {void}
     */
    renderCards(resolve) {
        let t = this;
        let length = 0;
        if (typeof this.currentCards !== "undefined") {
            const container = $("#fq-card-engine-card-container-" + t.id);
            container.empty();
            const sorted = [...this.currentCards.cards.contents].sort(FqCardEngineModule.cardSort);
            length = sorted.length;
            if (CONFIG.FqCardEngine.options.faceUpMode) {
                // Check to make sure all the cards are flipped over to their face
                for (const c of sorted) {
                    if (c.face == null) {
                        c.flip();
                    }
                }
            }
            // Rendus en parallèle puis append groupé : garantit l'ordre des cartes
            // et une seule passe de mesure/mise en page pour toute la main.
            Promise.all(sorted.map(c => foundry.applications.handlebars.renderTemplate(
                "modules/fq-card-engine/src/templates/board/card.hbs", t.buildCardRenderData(c)
            ))).then(contents => {
                contents.forEach((raw, i) => {
                    const content = $(raw);
                    content.click(function (e) {
                        t.cardClicked(e);
                    });
                    content.contextmenu(function (e) {
                        t.flipCard(e);
                    });
                    if (i === 0) {
                        content.addClass("fq-card-engine-hand-first-card");
                    }
                    container.append(content);
                });
                DisplayCard.fitDescriptionSize(container[0]);
                FqCardEngineModule.updateSize();
                if (resolve) {
                    //Return for the promise
                    resolve();
                }
            });
        }

        this.updateTitle();
        this.updateActorColor();
        this.renderGauges();
        //Return for the promise if there is nothing to render
        if (length == 0) {
            if (resolve) {
                resolve();
            }
        }
    }

    /**
     * Rafraîchit la barre : résout la main de SON acteur (`currentActor`), rend
     * ses cartes et ses jauges, puis (re)branche le glisser-déposer et l'effet
     * d'éventail. C'est cette résolution paresseuse qui fait apparaître la main
     * sans rechargement de page dès qu'elle existe (BAR-03) ; sans acteur, la
     * barre reste silencieusement vide (D1-06/D2-04). Un verrou `updating` évite
     * les rendus concurrents : les appels reçus pendant un rendu en cours sont
     * coalescés via `pendingUpdate` et déclenchent une unique relance à la fin du
     * rendu.
     *
     * @returns {void}
     */
    update() {
        let t = this;
        if (t._removed) {
            return;
        }
        // Un acteur dont l'utilisateur a perdu les droits (ou qui a quitté le
        // monde) ne tient plus la barre : sans cette remise à zéro, elle
        // continuerait de rendre la dernière main résolue.
        if (t.currentActor && !actorOf(t.currentActor.id)) {
            t.currentActor = undefined;
        }
        t.currentCards = findStack(t.currentActor?.id, HAND_TYPE);
        // Le gabarit est rendu de façon asynchrone alors que les hooks sont
        // posés dès le constructeur : un hook déclenché avant la résolution de
        // ce rendu trouverait `html` absent. La résolution paresseuse rend ce
        // cas nettement plus fréquent qu'avant, la main d'un joueur étant
        // désormais trouvée dès le premier appel. La résolution a lieu AVANT
        // cette garde : l'état reste à jour même quand le DOM n'est pas prêt.
        if (!t.html) {
            return;
        }
        if (t.currentCards) {
            if (!t.updating) {
                t.updating = true;
                const myPromise = new Promise((resolve, _reject) => {
                    t.renderCards(resolve);
                });

                const finish = function () {
                    t.updating = false;
                    // Un ou plusieurs appels reçus pendant le rendu : relance une seule fois.
                    if (t.pendingUpdate) {
                        t.pendingUpdate = false;
                        t.update();
                    }
                };

                myPromise
                    .then(function () {
                        FqCardEngineModule.attachDragDrop.bind(t)(t.html[0]);
                    })
                    .then(function () {
                        FqCardEngineModule.applyFan();
                    })
                    .then(finish, finish);//even on error still finish updating
            } else {
                // Rendu déjà en cours : mémorise la demande, traitée à la fin du rendu.
                t.pendingUpdate = true;
            }
        } else {
            //check if an actor is selected but has no hand yet: still show its name and colour
            this.updateTitle();
            this.updateActorColor();
            this.renderGauges();
        }
    }

    /**
     * Peint les jauges de la barre avec les ressources de SON acteur (PV,
     * action, mana, zèle et pastilles). Sans acteur, le bloc est caché, et la
     * classe `fq-has-gauges` est retirée de la barre : c'est elle qui dit au CSS
     * si le pied de barre a quelque chose à montrer.
     *
     * @returns {void}
     */
    renderGauges() {
        const root = this.html?.[0];
        const shown = renderGauges(root?.querySelector(".fq-hand-gauges"), this.currentActor);
        root?.classList.toggle("fq-has-gauges", shown);
    }

    /**
     * Gestionnaire de début de glisser d'une carte, délégué à `FqCardEngineModule.drag`.
     *
     * @param {DragEvent} event - L'événement de glisser.
     *
     * @returns {void}
     */
    drag(event) {
        FqCardEngineModule.drag.call(this, event);
    }

    /**
     * Gestionnaire de dépôt d'une carte, délégué à `FqCardEngineModule.drop`.
     *
     * @param {DragEvent} event - L'événement de dépôt.
     *
     * @returns {void}
     */
    drop(event) {
        FqCardEngineModule.drop.call(this, event);
    }

    /**
     * Les acteurs que cette barre peut tenir : ceux de l'utilisateur courant
     * (possédés ET pourvus d'une main FQ) ; pour le MJ, tout personnage du monde
     * pourvu d'une main — il les possède tous, et arbitre pour tous.
     *
     * @returns {object[]} Les acteurs sélectionnables (tableau vide si aucun).
     */
    static selectableActors() {
        return ActorContext.playableActors();
    }

    /**
     * L'acteur qu'une barre adopte D'OFFICE, faute d'acteur mémorisé qu'elle
     * puisse encore tenir.
     *
     * Ne sont adoptés que les personnages du GROUPE PRINCIPAL, quand le monde
     * en désigne un (cf. `ActorContext.adoptableActors`) : les héros d'une
     * partie passée, que leur joueur possède encore, ne viennent pas d'eux-mêmes
     * sur ses barres. Le dialogue de choix, lui, les propose toujours.
     *
     * Celui qui n'a qu'un personnage à adopter n'a jamais rien à choisir : toute
     * barre sans mémoire l'adopte, y compris une seconde barre du même
     * personnage.
     *
     * Un JOUEUR qui en possède plusieurs les voit se répartir d'eux-mêmes, un
     * par barre : la barre prend le premier de ses personnages qu'aucune AUTRE
     * barre ne tient. « Tenir » se lit sur l'acteur courant de l'autre barre, à
     * défaut sur ce qu'elle a mémorisé — une barre encore en train de naître
     * n'a pas restauré le sien, et le lui prendre le ferait tenir deux fois
     * pendant qu'un autre personnage resterait sans barre. Quand tous sont
     * tenus, la barre reste vide : c'est une barre de trop, pas un doublon.
     *
     * Le MJ, lui, n'adopte rien au-delà de l'unique : il possède tous les
     * personnages du monde, et remplir ses barres des premiers venus ne dirait
     * rien de ce qu'il veut jouer. Ses barres se désignent — par le dialogue de
     * choix, ou d'un coup par `setHandActors`.
     *
     * L'adoption n'est PAS mémorisée : elle se recalcule à chaque restauration,
     * et retombe sur le même partage tant que les barres et les personnages ne
     * changent pas. Un choix fait à la main, lui, l'est — et l'adoption des
     * autres barres s'arrange autour : une barre qui retrouve dans SA mémoire
     * un personnage qu'une autre n'avait fait qu'adopter le lui reprend (cf.
     * `restore`).
     *
     * @param {object} bar - La barre qui cherche son acteur.
     *
     * @returns {object|undefined} L'acteur à adopter, ou rien.
     */
    static adoptableActor(bar) {
        const playable = ActorContext.adoptableActors();
        if (playable.length === 1) {
            return playable[0];
        }
        if (game.user?.isGM) {
            return undefined;
        }
        const held = new Set();
        for (const other of FqCardEngineModule.handBarList ?? []) {
            if (other === bar) {
                continue;
            }
            const id = other.currentActor?.id ?? other.getStoredActorID?.();
            if (id) {
                held.add(id);
            }
        }
        return playable.find(actor => !held.has(actor.id));
    }

    /**
     * Associe un ACTEUR à la barre, persiste son id, recalcule l'indice de barre
     * par acteur puis rafraîchit l'affichage — c'est `update()` qui résout la
     * main de l'acteur associé.
     *
     * @param {object} [choice] - L'acteur à associer à la barre.
     *
     * @returns {void}
     */
    setActorOption(choice) {
        this.currentActor = choice ?? undefined;
        // Un acteur désigné n'est pas une adoption : il est mémorisé.
        this._adopted = false;
        this.storeActorID(this.currentActor?.id ?? null);
        FqCardEngineModule.updatePlayerBarCounts();
        // La barre qui vient d'être désignée devient celle que lisent les
        // affichages hors jeu (jetons d'arme d'une carte au repos).
        ActorContext.focus(this.currentActor?.id ?? null);
        this.update();
        // La barre change d'acteur : sa place dans l'ordre du combat change avec lui.
        FqCardEngineModule.sortHandBars();
    }

    /**
     * Sélectionne l'acteur de la barre à partir de son id. Un id falsy, ou un id
     * que `game.actors.get` ne trouve pas (personnage supprimé), vide l'acteur
     * courant.
     *
     * @param {string} id - L'id de l'acteur, ou falsy pour le retirer.
     *
     * @returns {void}
     */
    setActorID(id) {
        this.currentActor = actorOf(id);
    }

    /**
     * Ouvre un dialogue de sélection de l'ACTEUR de la barre parmi ceux que
     * l'utilisateur peut jouer, et l'y associe. Ouvert à tous : un joueur
     * possédant plusieurs personnages pourvus d'une main choisit lequel cette
     * barre tient. Avertit, sans rien ouvrir, quand il n'a aucun acteur jouable.
     *
     * @returns {Promise<void>}
     */
    async chooseActorDialog() {
        const actors = HandBoard.selectableActors();
        if (!actors.length) {
            ui.notifications.warn(game.i18n.localize("FQCARDENGINE.WarningNoPlayableActor"));
            return;
        }
        const options = actors.map(a =>
            `<option value="${a.id}">${foundry.utils.escapeHTML(a.name)}</option>`
        ).join("");

        const result = await foundry.applications.api.DialogV2.wait({
            window: {title: game.i18n.localize("FQCARDENGINE.ActorList")},
            content: `
            <p>${game.i18n.localize("FQCARDENGINE.ChooseActor")}</p>
            <div class="fq-card-engine-option-container">
                <select class="fq-card-engine-actor-selection" name="actor">
                    ${options}
                </select>
            </div>`,
            buttons: [
                {
                    action: "ok",
                    icon: "fas fa-check",
                    label: "OK",
                    default: true,
                    callback: (event, button) => {
                        return button.form.querySelector(".fq-card-engine-actor-selection").value;
                    }
                },
                {
                    action: "cancel",
                    icon: "fas fa-times",
                    label: "Cancel",
                }
            ],
            rejectClose: false
        });

        if (result && result !== "cancel") {
            this.setActorOption(actorOf(result));
        }
    }

    /**
     * Ouvre la feuille de la main courante. Avertit si aucune main n'est sélectionnée.
     *
     * @returns {Promise<void>}
     */
    async openStackWindow() {
        if (this.currentCards == undefined) {
            ui.notifications.warn(game.i18n.localize("FQCARDENGINE.NoHandSelected"));
            return;
        }
        FqCardEngineModule.openHand(this.currentCards);
    }

    /**
     * Ouvre la fenêtre du grimoire (spellbook) de l'ACTEUR de la barre — et elle
     * seule (D-02, CLEAN-02) : la feuille du deck ne s'ouvre plus
     * automatiquement. Les avertissements de deck/grimoire manquant restent
     * portés par `getFirstDeck`. Si le grimoire est résolu mais pas le deck,
     * rien ne s'ouvre : l'avertissement a déjà été publié.
     *
     * @returns {Promise<void>}
     */
    async openDeck() {
        if (!this.currentActor) {
            ui.notifications.warn(game.i18n.localize("FQCARDENGINE.NoHandSelected"));
            return;
        }
        SpellbookWindow.openForActor(this.currentActor.id);
    }

    /**
     * Ouvre le dialogue de pioche de la main courante. Avertit si aucune main
     * n'est sélectionnée.
     *
     * @returns {Promise<void>}
     */
    async drawCard() {
        if (this.currentCards == undefined) {
            ui.notifications.warn(game.i18n.localize("FQCARDENGINE.NoHandSelected"));
            return;
        }
        this.currentCards.drawDialog();
    }

    /**
     * Met une carte piochée en tampon puis, après un court délai, déclenche la
     * révélation de toutes les cartes de la même pioche d'un seul coup. Les cartes
     * d'une pioche multiple arrivent via plusieurs événements `createCard` quasi
     * simultanés : ce regroupement (debounce) les rassemble pour une seule
     * animation « toutes ensemble ».
     *
     * @param {Card} card - Une carte fraîchement piochée à révéler.
     *
     * @returns {void}
     */
    bufferDrawReveal(card) {
        const t = this;
        t._drawRevealBuffer.push(card);
        clearTimeout(t._drawRevealTimer);
        t._drawRevealTimer = setTimeout(function () {
            t._drawRevealTimer = null;
            t.flushDrawReveal();
        }, 80);
    }

    /**
     * Révèle les cartes en tampon en CHASSANT la révélation à l'écran s'il y en
     * a une : une seule peut l'occuper à la fois (deux voiles superposés
     * rendraient les cartes illisibles et les aspirations se marcheraient
     * dessus), et c'est la plus récente qui gagne.
     *
     * Rien n'est mis en file d'attente : les cartes de la révélation coupée ne
     * sont pas rejouées. Elles sont déjà en main, cette mise en scène est
     * purement cosmétique.
     *
     * L'annulation est portée par la CLASSE : les barres partagent l'écran,
     * chacune chasse donc aussi celles des autres.
     *
     * @returns {void}
     */
    flushDrawReveal() {
        const t = this;
        const cards = t._drawRevealBuffer.slice();
        t._drawRevealBuffer = [];
        if (cards.length === 0) {
            return;
        }
        if (HandBoard.drawRevealCancel) {
            HandBoard.drawRevealCancel();
        }
        t.playDrawReveal(cards).catch(e => console.error("fq-card-engine | Révélation de pioche impossible", e));
    }

    /**
     * Joue une animation cosmétique de révélation des cartes piochées : un voile
     * noir plein écran apparaît, les cartes arrivent DOS VISIBLE, se retournent
     * d'elles-mêmes pour dévoiler leur face (rendue via le même gabarit `card.hbs`
     * que la main), sont maintenues brièvement, puis « aspirées » vers la barre de
     * main de cette barre avant que le voile ne se dissolve. Purement local et
     * cosmétique — aucun impact sur le moteur, aucun socket. Un clic n'importe où
     * accélère/passe l'animation.
     *
     * @param {Card[]} cards - Les cartes réellement piochées à révéler.
     *
     * @returns {Promise<void>} Résolue quand le voile est monté à l'écran ; la
     *                          suite de l'animation se déroule ensuite seule.
     */
    async playDrawReveal(cards) {
        if (!Array.isArray(cards) || cards.length === 0) {
            return;
        }
        // Numéro de cette révélation : toute révélation lancée après elle le
        // dépasse et la rend caduque (cf. flushDrawReveal).
        const token = ++HandBoard.drawRevealToken;
        const t = this;
        const count = cards.length;

        const overlay = document.createElement("div");
        overlay.className = "fq-draw-reveal-overlay";
        const stage = document.createElement("div");
        stage.className = "fq-draw-reveal-stage";
        overlay.appendChild(stage);

        // Bannière de remélange : le titre doré, et sous lui le bilan de fatigue en
        // rouge quand le remélange a coûté un rang d'épuisement et des points de vie.
        const shuffleReveal = FqCardEngineModule.pendingShuffleReveal;
        FqCardEngineModule.pendingShuffleReveal = null;
        if (shuffleReveal && (Date.now() - shuffleReveal.at) < 10000) {
            const banner = document.createElement("div");
            banner.className = "fq-draw-reveal-banner";
            const title = document.createElement("span");
            title.className = "fq-draw-reveal-banner-title";
            title.textContent = game.i18n.localize("FQCARDENGINE.InfoMsgDeckShuffledSelf");
            banner.appendChild(title);
            const fatigueText = formatFatigue(shuffleReveal.fatigue);
            if (fatigueText) {
                const fatigueLine = document.createElement("span");
                fatigueLine.className = "fq-draw-reveal-banner-fatigue";
                fatigueLine.textContent = fatigueText;
                banner.appendChild(fatigueLine);
            }
            overlay.appendChild(banner);
        }

        // Taille responsive : cartes aussi grandes que possible selon la hauteur
        // d'écran, mais assez petites pour que toute la volée tienne en largeur.
        const scaleByHeight = (window.innerHeight * 0.55) / 130;
        const scaleByWidth = (window.innerWidth * 0.9) / (count * 94 * 1.15);
        const scale = Math.max(1.6, Math.min(scaleByHeight, scaleByWidth, 5));
        stage.style.setProperty("--fq-scale", scale);

        // Rend chaque carte piochée face avant, à l'identique de la main, puis
        // monte sa structure de retournement : c'est le dos qui est montré
        // d'abord, la face n'arrive qu'au demi-tour.
        const elements = await Promise.all(cards.map(async (c, i) => {
            const renderData = t.buildCardRenderData(c, {forceFace: true});
            const html = await foundry.applications.handlebars.renderTemplate(
                "modules/fq-card-engine/src/templates/board/card.hbs", renderData);
            const el = $(html)[0];
            el.classList.add("fq-draw-reveal-card");
            wrapCardFaces(el, {
                flipClass: REVEAL_FLIP_CLASS,
                backClass: REVEAL_BACK_CLASS,
                backImg: DisplayCard.getImgFromCard(c, null)
            });
            // Léger éventail : rotation centrée autour du milieu de la volée.
            const rot = (i - (count - 1) / 2) * 5;
            el.style.setProperty("--fq-reveal-rot", rot + "deg");
            el.style.setProperty("--fq-reveal-delay", (i * 90) + "ms");
            return el;
        }));
        // Le rendu des gabarits est asynchrone : une pioche survenue pendant ce
        // temps a déjà pris la main, et monter ce voile-ci le superposerait au sien.
        if (token !== HandBoard.drawRevealToken) {
            return;
        }
        elements.forEach(el => stage.appendChild(el));

        document.body.appendChild(overlay);
        UiSound.play(UiSound.EVENT.DRAW);
        DisplayCard.fitDescriptionSize(overlay);
        // Force un reflow avant de déclencher l'entrée (sinon la transition est ignorée).
        void overlay.offsetWidth;
        overlay.classList.add("fq-draw-reveal-in");

        // Machine à états : enter (dos) → flip (retournement) → charge
        // (illumination immobile) → out (aspiration) → done.
        let phase = "enter";
        const timers = [];
        const clearTimers = () => {
            timers.forEach(clearTimeout);
            timers.length = 0;
        };

        // Vise la barre de main de CETTE barre ; renvoie le point d'arrivée à l'écran.
        const aimAtHand = () => {
            const target = document.getElementById("fq-card-engine-card-container-" + t.id);
            const rect = target?.getBoundingClientRect();
            const hx = (rect && rect.width) ? rect.left + rect.width / 2 : window.innerWidth / 2;
            const hy = (rect && rect.width) ? rect.top + rect.height / 2 : window.innerHeight;
            stage.style.setProperty("--fq-reveal-out-x", (hx - window.innerWidth / 2) + "px");
            stage.style.setProperty("--fq-reveal-out-y", (hy - window.innerHeight / 2) + "px");
            return {hx, hy};
        };

        // Éclat lumineux à l'arrivée des cartes dans la main.
        const burstAt = (hx, hy) => {
            const burst = document.createElement("div");
            burst.className = "fq-draw-reveal-burst";
            burst.style.left = hx + "px";
            burst.style.top = hy + "px";
            overlay.appendChild(burst);
            setTimeout(() => burst.remove(), 700);
        };

        // Dernière étape, d'où qu'on vienne : le voile quitte l'écran. L'écran
        // n'est libéré que si c'est bien cette révélation qui l'occupe encore :
        // une révélation chassée a déjà cédé la place à sa remplaçante.
        const close = () => {
            phase = "done";
            overlay.remove();
            if (HandBoard.drawRevealCancel === cancel) {
                HandBoard.drawRevealCancel = null;
            }
        };

        // Coupe net cette révélation, minuteries comprises : c'est ce que la
        // pioche suivante appelle pour prendre sa place à l'écran.
        const cancel = () => {
            clearTimers();
            close();
        };
        HandBoard.drawRevealCancel = cancel;

        // Phase finale : accélération lumineuse vers la main puis éclat + nettoyage.
        const finish = () => {
            if (phase === "out" || phase === "done") {
                return;
            }
            phase = "out";
            clearTimers();
            const {hx, hy} = aimAtHand();
            overlay.classList.add("fq-draw-reveal-out");
            timers.push(setTimeout(() => burstAt(hx, hy), 430));
            timers.push(setTimeout(close, 900));
        };

        // Retournement : les cartes, jusque-là dos visible, dévoilent leur face.
        // L'instant de départ est retenu pour qu'un clic ne réclame plus que le
        // temps de retournement RESTANT avant d'enchaîner.
        let flipStartedAt = 0;
        const flip = () => {
            if (phase !== "enter") {
                return;
            }
            phase = "flip";
            flipStartedAt = Date.now();
            overlay.classList.add("fq-draw-reveal-flipped");
        };

        // Illumination : les cartes restent immobiles et s'éclairent avant le lancement.
        const charge = (chargeMs) => {
            if (phase !== "enter" && phase !== "flip") {
                return;
            }
            phase = "charge";
            overlay.classList.add("fq-draw-reveal-charge");
            timers.push(setTimeout(finish, chargeMs));
        };

        // Durées : le retournement démarre une fois toutes les cartes arrivées,
        // le maintien ne court qu'ensuite (plus long quand il y a plus de cartes,
        // plafonné) — c'est là que la face est lisible.
        const enterMs = 500 + count * 90;
        const flipMs = 560 + count * 90;
        const holdMs = Math.min(1500 + count * 400, 3800);
        timers.push(setTimeout(() => {
            flip();
            timers.push(setTimeout(() => charge(400), flipMs + holdMs));
        }, enterMs));

        // Garde-fou, hors de `timers` : quoi qu'il advienne de la machine à
        // états, le voile finit par quitter l'écran plutôt que d'y rester figé.
        setTimeout(() => {
            if (phase !== "done") {
                clearTimers();
                close();
            }
        }, enterMs + flipMs + holdMs + 2000);

        // Clic = accélère : retournement sans attendre le maintien, illumination
        // courte puis aspiration, ou fin immédiate.
        overlay.addEventListener("click", () => {
            if (phase === "enter" || phase === "flip") {
                const started = flipStartedAt;
                clearTimers();
                flip();
                const rest = started ? Math.max(0, flipMs - (Date.now() - started)) : flipMs;
                timers.push(setTimeout(() => charge(140), rest));
            } else if (phase === "charge") {
                finish();
            } else {
                clearTimers();
                close();
            }
        });
    }

    /**
     * Met à jour le titre affiché de la barre : le nom de l'ACTEUR qu'elle tient,
     * le nom de la main entre parenthèses quand il en diffère, et le numéro de
     * barre quand plusieurs barres tiennent le même acteur.
     *
     * @returns {void}
     */
    updateTitle() {
        let t = this;
        // Le portrait de l'acteur, hors du bloc de jauges : il dit QUI tient la
        // barre, et reste donc affiché quand les statistiques sont masquées.
        const avatar = this.html?.[0]?.querySelector(".fq-hand-avatar");
        if (avatar) {
            avatar.src = this.currentActor?.img ?? "";
            avatar.style.visibility = this.currentActor ? "" : "hidden";
        }
        let handTitle = "";
        if (typeof this.currentCards !== "undefined") {
            handTitle = this.currentCards.name;
        }
        if (this.currentActor && this.currentActor.name !== handTitle) {
            handTitle = handTitle
                ? this.currentActor.name + " (" + handTitle + ")"
                : this.currentActor.name;
        }
        if (handTitle && this.playerBarCount !== 0) {
            handTitle += " " + game.i18n.localize("FQCARDENGINE.Bar") + " " + (this.playerBarCount + 1);
        }
        $("#fq-card-engine-hand-name-" + t.id).html(handTitle);
    }

    /**
     * Calcule l'indice de cette barre parmi les barres du même ACTEUR (0 pour la
     * première), afin de distinguer plusieurs barres tenant le même personnage.
     *
     * @returns {void}
     */
    updatePlayerBarCount() {
        let count = 0;
        if (this.currentActor) {
            let list = FqCardEngineModule.handBarList;
            for (let i = 0; i < list.length && i < this.id; i++) {
                if (list[i].currentActor?.id === this.currentActor.id) {
                    count++;
                }
            }
        }
        this.playerBarCount = count;
    }

    /**
     * Applique la couleur de l'ACTEUR de la barre sur la barre entière, par une
     * variable CSS posée sur sa racine : la bordure court ainsi d'un seul tenant
     * de la barre latérale au pied de barre. La retire quand la barre n'a pas
     * d'acteur.
     *
     * @returns {void}
     */
    updateActorColor() {
        const root = this.html?.[0];
        if (!root) return;

        const color = HandBoard.actorColor(this.currentActor);
        if (color) {
            root.style.setProperty("--fq-actor-color", color);
        } else {
            root.style.removeProperty("--fq-actor-color");
        }
    }

    /**
     * La couleur d'un acteur : celle de sa classe FQ principale, qui est aussi
     * celle de la texture de ses cartes. À défaut de classe FQ pourvue d'une
     * couleur (classe neutre, personnage sans classe), celle du premier joueur
     * (non-MJ) qui le possède, puis celle de l'utilisateur courant. Vide sans
     * acteur.
     *
     * @param {object} [actor] - L'acteur considéré.
     *
     * @returns {string} Le code couleur, ou une chaîne vide.
     */
    static actorColor(actor) {
        if (!actor) {
            return "";
        }
        const classColor = fqClassColor(HandBoard.mainClassId(actor));
        if (classColor) {
            return classColor;
        }
        const owner = game.users?.find(u => !u.isGM && actor.testUserPermission?.(u, "OWNER"));
        return String((owner ?? game.user)?.color ?? "");
    }

    /**
     * L'identifiant de la classe FQ principale d'un acteur : celle marquée
     * `isOriginalClass`, à défaut la première trouvée — un multiclassé garde
     * ainsi les couleurs de la classe par laquelle il a commencé.
     *
     * @param {object} [actor] - L'acteur considéré.
     *
     * @returns {string} L'identifiant de classe, ou une chaîne vide.
     */
    static mainClassId(actor) {
        const classes = Constants.actorFQClasses(actor);
        const main = classes.find(c => c.system?.isOriginalClass) ?? classes[0];
        return String(main?.system?.identifier ?? "");
    }

    /**
     * Gestionnaire de clic sur une carte : retrouve la carte via son `data-card-id`
     * et délègue le comportement à `FqCardEngineModule.cardClicked`.
     *
     * Maj + clic gauche SACRIFIE la carte contre un point d'action, quand le MJ a
     * ouvert la fonctionnalité dans son monde. Le modificateur n'est lu que dans
     * ce cas : réglage éteint, Maj + clic reste un clic ordinaire.
     *
     * @param {Event} e - L'événement de clic.
     *
     * @returns {Promise<void>}
     */
    async cardClicked(e) {
        let id = $(e.target).closest("[data-card-id]").data("card-id");
        let card = this.currentCards.cards.get(id);
        // La barre cliquée devient celle que lisent les affichages hors jeu : le
        // dialogue, lui, tient son acteur de la main elle-même.
        ActorContext.focus(this.currentActor?.id ?? null);
        if (e.shiftKey && DiscardForAction.isEnabled) {
            return FqCardEngineModule.discardForAction(this.currentCards, card, this.id);
        }
        FqCardEngineModule.cardClicked(this.currentCards, card);
    }

    /**
     * Gestionnaire de clic droit sur une carte : retrouve la carte via son
     * `data-card-id` et la retourne via `FqCardEngineModule.flipCard`.
     *
     * @param {Event} e - L'événement de clic droit.
     *
     * @returns {Promise<void>}
     */
    async flipCard(e) {
        let id = $(e.target).closest("[data-card-id]").data("card-id");
        let card = this.currentCards.cards.get(id);
        FqCardEngineModule.flipCard(card);
    }

    /**
     * Restaure l'ACTEUR de la barre depuis les flags de l'utilisateur, puis
     * rafraîchit l'affichage. Un acteur mémorisé que l'utilisateur ne peut plus
     * jouer (droits retirés, main détruite) est écarté. À défaut de mémoire
     * exploitable, la barre adopte un acteur d'office (cf.
     * {@link HandBoard.adoptableActor}) : l'unique acteur jouable de
     * l'utilisateur, ou, pour un joueur qui en possède plusieurs, le premier
     * qu'aucune autre barre ne tient.
     *
     * La MÉMOIRE prime l'adoption : quand la barre retrouve dans ses flags un
     * personnage qu'une autre barre n'avait fait qu'adopter, celle-ci se
     * restaure à son tour et en prend un autre. Sans cela, une barre qui
     * renaît avec son ancien choix doublerait celle qui avait recueilli son
     * personnage entre-temps, pendant qu'un autre resterait sans barre.
     *
     * @returns {void}
     */
    restore() {
        this.setActorID(this.getStoredActorID());
        if (!ActorContext.isPlayable(this.currentActor)) {
            this.currentActor = undefined;
        }
        this._adopted = !this.currentActor;
        if (this._adopted) {
            this.currentActor = HandBoard.adoptableActor(this);
        } else {
            for (const other of FqCardEngineModule.handBarList ?? []) {
                if (other !== this && other._adopted && other.currentActor?.id === this.currentActor.id) {
                    other.restore();
                }
            }
        }
        // La première barre pourvue d'un acteur désigne celui que lisent les
        // affichages hors jeu, tant qu'aucune carte n'est en cours de jeu.
        if (this.currentActor && !ActorContext.focusedId) {
            ActorContext.focus(this.currentActor.id);
        }
        this.update();
        // Première mise en place : la barre prend son rang dès qu'elle connaît son
        // acteur, sans attendre un changement de tour.
        FqCardEngineModule.sortHandBars();
    }

    /**
     * Le nom du drapeau utilisateur où la barre de cet indice retient son
     * acteur. Seul endroit qui en connaît la forme : la barre qui s'y lit et s'y
     * écrit, et {@link module:hand-bars.setHandActors}, qui le pose pour une
     * barre pas encore née.
     *
     * @param {number} id - L'indice de la barre.
     *
     * @returns {string} La clé du drapeau.
     */
    static actorFlag(id) {
        return "ActorID-" + id;
    }

    /**
     * Persiste l'id de l'acteur de la barre dans les flags de l'utilisateur.
     *
     * @param {?string} id - L'id de l'acteur à mémoriser, ou null pour l'oublier.
     *
     * @returns {void}
     */
    storeActorID(id) {
        game.user.setFlag(FqCardEngineModule.moduleName, HandBoard.actorFlag(this.id), id);
    }

    /**
     * Retourne l'id de l'acteur mémorisé pour cette barre.
     *
     * @returns {string|undefined} L'id mémorisé, ou undefined.
     */
    getStoredActorID() {
        return game.user.getFlag(FqCardEngineModule.moduleName, HandBoard.actorFlag(this.id));
    }

    /**
     * Réajuste la taille des descriptions des cartes de la barre.
     *
     * À appeler quand une barre masquée reparaît : `fitDescriptionSize` ne sait
     * rien mesurer sur un élément sans disposition, et les cartes rendues
     * pendant que la barre était masquée garderaient sinon une police trop
     * grande pour leur cadre.
     *
     * @returns {void}
     */
    refitCardDescriptions() {
        const root = this.html?.[0];
        if (root) {
            DisplayCard.fitDescriptionSize(root);
        }
    }

    /**
     * Retire du DOM l'élément HTML de la barre et désenregistre ses hooks de
     * synchronisation.
     *
     * @returns {void}
     */
    remove() {
        for (const [hook, id] of Object.entries(this._hookIds)) {
            Hooks.off(hook, id);
        }
        this._hookIds = {};
        // Neutralise les déclencheurs différés encore en vol : ils opéreraient
        // sinon sur le DOM d'une barre déjà retirée.
        if (this._drawRevealTimer) {
            clearTimeout(this._drawRevealTimer);
            this._drawRevealTimer = null;
        }
        this._drawRevealBuffer = [];
        this._removed = true;
        if (this.html) {
            this.html.remove();
        }
    }

    /**
     * Retourne le jeu de cartes actuellement affiché par la barre.
     *
     * @returns {Cards|undefined} Le jeu de cartes courant, ou undefined.
     */
    getCards() {
        return this.currentCards;
    }
}
