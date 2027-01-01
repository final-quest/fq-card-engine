import TargetingPredicates from "./targeting-predicates.js";
import LineOfSight from "./line-of-sight.js";
import Constants from "../../constants.js";
import CardFqSystem from "../../system/cards/card-fq-system.mjs";
import {createWarning} from "../../../core/utils/chat.utils.js";
import PlaySource from "./play-source.js";
import CardBound from "../../system/cards/card-bound.js";


/**
 * Utilitaires de gestion des ressources et des contraintes de jeu d'une carte :
 * vérification et consommation des coûts (hp, action, mana, zeal, défausse),
 * contrôle du nombre de cibles et de la portée, et validation du tour de jeu.
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
/**
 * Chemin du score de squelettes sacrifiés, tel qu'une carte le désigne dans son
 * `xvalue`/`yvalue`. Une carte qui lit ce score le DÉPENSE.
 * @type {string}
 */
export const SACRIFICE_PATH = "fq.minions.sacrificedMinion";

export default class ResourceHandler {

    /**
     * Le plafond de dépense d'une carte qui puise dans un compteur : la borne
     * `xmax`/`ymax` du contenu (déjà résolue en nombre au moment du jeu), ou le
     * compteur entier si la carte n'en déclare pas.
     *
     * @param {object} resources - Le contenu (choix) de la carte joué.
     * @param {number} fallback  - La valeur retenue en l'absence de borne.
     *
     * @returns {number} Le plafond de dépense.
     */
    static #spendCap(resources, fallback) {
        const bound = resources?.xvalue === SACRIFICE_PATH ? resources?.xmax : resources?.ymax;
        const cap = Number(bound);
        return Number.isFinite(cap) && cap > 0 ? cap : fallback;
    }

    /**
     * Vérifie que l'acteur dispose de suffisamment de ressources pour payer les
     * coûts indiqués (hp, action, mana, zeal, défausse). Affiche un message
     * d'avertissement pour la première ressource insuffisante, et l'annonce
     * ({@link ResourceHandler.COST_REFUSED_HOOK}) : l'interface du joueur fait
     * alors trembler la réserve qui lui a manqué.
     *
     * Le mode `silent` rend le même verdict sans rien publier : il sert aux
     * évaluations répétées et automatiques (déclenchement d'une carte réactive
     * préparée, réévaluées à chaque événement de combat), qui inonderaient
     * sinon le chat d'un avertissement par évaluation.
     *
     * Le coût en défausse (`drop`) ne passe PAS par ici : il ne se lit sur aucune
     * réserve, se paie en cartes de la main, et son verdict
     * (`DiscardCost.verify`) est rendu par chaque appelant qui connaît la carte
     * jouée — le faire ici obligerait ce module, importé par tout le moteur, à
     * dépendre de la couche interface.
     *
     * @param {object} resources         - Les coûts à payer (valeurs négatives).
     * @param {number} [resources.hp]     - Coût en points de vie.
     * @param {number} [resources.action] - Coût en points d'action.
     * @param {number} [resources.mana]   - Coût en mana.
     * @param {number} [resources.zeal]   - Coût en zèle.
     * @param {object} actor             - L'acteur qui paie les coûts.
     * @param {object} [options]          - Les options de vérification.
     * @param {boolean} [options.silent=false] - Ne publie aucun avertissement.
     *
     * @returns {boolean} True si toutes les ressources sont suffisantes (ou pas d'acteur), false sinon.
     */
    static checkResources(resources, actor, {silent = false} = {}) {
        const missing = ResourceHandler.#missingCost(resources, actor);
        if (!missing) {
            return true;
        }
        if (!silent) {
            ResourceHandler.createUserWarningMessage(game.i18n.localize(missing.warningKey), actor);
            Hooks.callAll(ResourceHandler.COST_REFUSED_HOOK, actor, missing.field);
        }
        return false;
    }

    /**
     * Hook émis, chez le joueur dont le geste vient d'être refusé, quand une
     * réserve manque pour payer un jeu : l'acteur, puis le champ du coût
     * impayable (`hp`, `action`, `mana`, `zeal`).
     */
    static COST_REFUSED_HOOK = "fq-card-engine.costRefused";

    /**
     * Indique si un acteur est à terre : ses points de vie sont à 0 ou en
     * dessous. Un acteur sans points de vie chiffrés n'est jamais à terre.
     *
     * Même définition que fq-enhanced-combat, qui résout les jets de sauvegarde
     * contre la mort ; elle est tenue ici pour que le moteur de cartes sache,
     * avec ou sans lui, qu'un porteur à terre ne joue ni ne pioche plus.
     *
     * @param {object} [actor] - L'acteur inspecté.
     *
     * @returns {boolean} True si l'acteur est à 0 point de vie ou moins.
     */
    static isDown(actor) {
        const hp = Number(actor?.system?.attributes?.hp?.value);
        return Number.isFinite(hp) && hp <= 0;
    }

    /**
     * Nomme la première réserve qui manque à l'acteur pour payer les coûts
     * indiqués : le même verdict que {@link ResourceHandler.checkResources},
     * sans rien publier, pour qui doit dire LAQUELLE manque — la main, qui
     * l'écrit dans l'infobulle d'une carte impayable.
     *
     * @param {object} resources - Les coûts à payer (valeurs négatives).
     * @param {object} actor     - L'acteur qui paie les coûts.
     *
     * @returns {?string} Le champ du coût impayable (`hp`, `action`, `mana`, `zeal`), ou null si tout est payable (ou pas d'acteur).
     */
    static missingResource(resources, actor) {
        return ResourceHandler.#missingCost(resources, actor)?.field ?? null;
    }

    /**
     * Indique si une mise à jour d'acteur touche l'une des réserves dont
     * dépend le verdict de coût — de quoi ne réévaluer ce verdict que lorsqu'il
     * peut avoir changé. Les données sont lues telles que Foundry les passe au
     * hook `updateActor`, imbriquées ou à plat.
     *
     * @param {object} [change] - Les données modifiées de l'acteur.
     *
     * @returns {boolean} True si une réserve payante a changé.
     */
    static touchesReserve(change) {
        return ResourceHandler.#COSTS.some(({path}) => change?.[path] !== undefined
            || path.split(".").reduce((node, key) => node?.[key], change) !== undefined);
    }

    /**
     * Le descripteur du premier coût que l'acteur ne peut pas payer, dans
     * l'ordre de la table.
     *
     * @param {object} resources - Les coûts à payer (valeurs négatives).
     * @param {object} actor     - L'acteur qui paie les coûts.
     *
     * @returns {?object} Le descripteur du coût impayable, ou null.
     */
    static #missingCost(resources, actor) {
        if (!actor) {
            return null;
        }
        return ResourceHandler.#COSTS.find(({field, current}) =>
            !!resources?.[field] && current(actor) + resources[field] < 0) ?? null;
    }

    /**
     * Descripteurs des coûts vérifiés par {@link ResourceHandler.checkResources} :
     * champ du contenu de carte, chemin et valeur courante de la réserve de
     * l'acteur, clé i18n de l'avertissement. L'ordre de la table EST l'ordre de
     * vérification : seul le premier coût insuffisant est signalé.
     */
    static #COSTS = Object.freeze([
        {
            field: "hp",
            path: "system.attributes.hp.value",
            current: actor => actor.system?.attributes.hp.value,
            warningKey: "FQCARDENGINE.WarningMsgNotEnoughHp"
        },
        {
            field: "action",
            path: "system.fq.action.value",
            current: actor => actor.system?.fq.action.value,
            warningKey: "FQCARDENGINE.WarningMsgNotEnoughAction"
        },
        {
            field: "mana",
            path: "system.fq.mana.value",
            current: actor => actor.system?.fq.mana.value,
            warningKey: "FQCARDENGINE.WarningMsgNotEnoughMana"
        },
        {
            field: "zeal",
            path: "system.fq.zeal.value",
            current: actor => actor.system?.fq.zeal.value,
            warningKey: "FQCARDENGINE.WarningMsgNotEnoughZeal"
        },
    ]);

    /**
     * Descripteurs des réserves modifiées par {@link ResourceHandler.consumeResources} :
     * champ du contenu de carte, chemin de mise à jour, réserve courante et
     * plafond de l'acteur. Un descripteur sans `max` décrit une réserve sans
     * plafond (l'action, seule à pouvoir dépasser son maximum). L'ordre de la
     * table EST l'ordre des mises à jour appliquées à l'acteur. Les points de vie
     * n'y figurent pas : ils ont leur propre descripteur, appliqué plus tard
     * (cf. {@link ResourceHandler.applyHpModification}).
     */
    static #POOLS = Object.freeze([
        {
            field: "action",
            path: "system.fq.action.value",
            current: actor => actor.system?.fq.action.value
        },
        {
            field: "mana",
            path: "system.fq.mana.value",
            current: actor => actor.system?.fq.mana.value,
            max: actor => actor.system?.fq.mana.max
        },
        {
            field: "zeal",
            path: "system.fq.zeal.value",
            current: actor => actor.system?.fq.zeal.value,
            max: actor => actor.system?.fq.zeal.max
        },
    ]);

    /**
     * Descripteur de la réserve de points de vie, tenue À PART des autres : elle
     * ne s'applique pas au même moment (cf. {@link ResourceHandler.applyHpModification})
     * et son plafond est le maximum EFFECTIF, `tempmax` compris — le même que
     * celui des soins (cf. `Damage.applyActorHpModification`).
     */
    static #HP_POOL = Object.freeze({
        field: "hp",
        path: "system.attributes.hp.value",
        current: actor => actor.system?.attributes.hp.value,
        max: actor => actor.system?.attributes.hp.max + actor.system?.attributes.hp.tempmax
    });

    /**
     * Applique une réserve décrite par son descripteur : rien à faire sans
     * montant, et le total est borné au plafond du descripteur (un descripteur
     * sans `max` décrit une réserve sans plafond).
     *
     * Le montant est NUMÉRISÉ avant d'être ajouté : un script de carte peut
     * l'avoir réécrit sous sa forme de schéma, c'est-à-dire en texte (« 17 »),
     * et l'addition d'une chaîne concaténerait au lieu d'ajouter.
     *
     * @param {object} pool      - Le descripteur de réserve (field, path, current, max).
     * @param {object} resources - Les ressources à appliquer.
     * @param {object} actor     - L'acteur sur lequel appliquer la modification.
     * @param {?object} [play]   - L'estampille du jeu de carte qui cause l'écriture (points de vie seulement).
     *
     * @returns {void}
     */
    static #applyPool({field, path, current, max}, resources, actor, play = null) {
        if (!resources?.[field]) {
            return;
        }
        const amount = Number(resources[field]);
        if (!Number.isFinite(amount)) {
            return;
        }
        const total = current(actor) + amount;
        // Seule l'action n'a pas de plafond : elle peut monter au-dessus de son max.
        const cap = max?.(actor);
        PlaySource.update(actor, {[path]: total > cap ? cap : total}, play);
    }

    /**
     * Applique le coût ou le gain en points de vie, plafonné au maximum EFFECTIF
     * (maximum + `tempmax`). Tenue hors de {@link ResourceHandler.consumeResources}
     * parce qu'elle n'a pas lieu au même moment : les coûts se paient à
     * l'engagement de la carte, mais les points de vie attendent que les effets
     * du choix soient posés. Un bouclier y relève d'abord le plafond
     * (`hp.tempmax`) ; appliqué avant lui, le gain était écrêté au maximum nu
     * et le bouclier naissait vide — donc sans un seul point à absorber.
     *
     * L'écriture porte l'estampille de la carte qui la cause, quand il y en a
     * une (cf. {@link PlaySource}).
     *
     * @param {object}  resources      - Les ressources du choix (seul `hp` est lu).
     * @param {number}  [resources.hp] - Le coût (négatif) ou le gain (positif) en points de vie.
     * @param {object}  actor          - L'acteur sur lequel appliquer la modification.
     * @param {?object} [play]         - L'estampille du jeu de carte, null hors carte.
     *
     * @returns {void}
     */
    static applyHpModification(resources, actor, play = null) {
        if (!actor) {
            return;
        }
        ResourceHandler.#applyPool(ResourceHandler.#HP_POOL, resources, actor, play);
    }

    /**
     * Applique la consommation (ou le gain) de ressources sur l'acteur, hormis
     * les points de vie (cf. {@link ResourceHandler.applyHpModification}). Les
     * ressources sont plafonnées à leur maximum (sauf l'action qui peut le
     * dépasser), et le score de squelettes sacrifiés est déduit de ce que la
     * carte en a dépensé. Le coût en défausse (`drop`) ne passe pas par ici :
     * il se paie en cartes, au moment du jeu (cf. `DiscardCost.pay`).
     *
     * @param {object} resources - Les ressources à appliquer (action, mana, zeal, xvalue, yvalue).
     * @param {object} actor     - L'acteur sur lequel appliquer les modifications.
     *
     * @returns {void}
     */
    static consumeResources(resources, actor) {

        if (!actor) {
            return;
        }

        for (const pool of ResourceHandler.#POOLS) {
            ResourceHandler.#applyPool(pool, resources, actor);
        }
        if (resources?.xvalue === SACRIFICE_PATH || resources?.yvalue === SACRIFICE_PATH) {
            // Le score de sacrifice est DÉDUIT de ce que la carte a réellement
            // dépensé — c'est-à-dire X, lui-même plafonné par `xmax` (cf.
            // `CardEffect.boundedXYValue`) — et non vidé : sacrifier un gros
            // squelette laisse le reliquat disponible pour la carte suivante.
            const current = actor.system?.fq.minions.sacrificedMinion ?? 0;
            const spent = Math.min(current, ResourceHandler.#spendCap(resources, current));
            actor.update({
                "system.fq.minions.sacrificedMinion": Math.max(0, current - spent)
            });
        }
    }

    /**
     * Relève ce qu'un prélèvement déplace dans chaque réserve — action, mana,
     * zèle — sous la forme d'un objet simple, prêt à être journalisé : négatif
     * pour un coût, positif pour un gain, comme dans les ressources lues. Les
     * points de vie n'en font pas partie, pas plus que dans
     * {@link ResourceHandler.consumeResources}.
     *
     * Lecture adossée à la table des réserves : le relevé et le prélèvement ne
     * peuvent diverger ni sur la liste des réserves, ni sur la numérisation
     * d'un montant écrit en texte.
     *
     * @param {object} resources - Les ressources lues (action, mana, zeal).
     *
     * @returns {?{action: number, mana: number, zeal: number}} Le montant de
     *          chaque réserve, ou null quand aucune ne bouge.
     */
    static poolAmounts(resources) {
        const amounts = {};
        for (const {field} of ResourceHandler.#POOLS) {
            const amount = Number(resources?.[field] ?? 0);
            amounts[field] = Number.isFinite(amount) ? amount : 0;
        }
        return Object.values(amounts).some(Boolean) ? amounts : null;
    }

    /**
     * Publie un message d'avertissement stylisé attribué à l'acteur : au chat pour
     * la table, et en notification Foundry pour le joueur dont le geste vient d'être
     * refusé — c'est le seul canal que les calques du module ne recouvrent pas.
     *
     * @param {string} message - Le message d'avertissement (déjà localisé).
     * @param {object} actor   - L'acteur à qui attribuer le message.
     *
     * @returns {void}
     */
    static createUserWarningMessage(message, actor) {
        createWarning(message, {actor, prependActorName: true, notify: true});
    }

    /**
     * Verdicts possibles de l'évaluation du ciblage (objet gelé). Les verdicts de
     * comptage réutilisent les valeurs de `TargetingPredicates.TARGET_COUNT`
     * (source unique) pour éviter toute désynchronisation silencieuse ; s'y
     * ajoutent les verdicts propres au ciblage (token du lanceur, portée, murs).
     */
    static TARGETING_VERDICT = Object.freeze({
        OK: TargetingPredicates.TARGET_COUNT.OK,
        NO_TARGET: TargetingPredicates.TARGET_COUNT.NONE,
        MULTIPLE_NOT_ALLOWED: TargetingPredicates.TARGET_COUNT.MULTIPLE_NOT_ALLOWED,
        TOO_MANY: TargetingPredicates.TARGET_COUNT.TOO_MANY,
        NO_CASTER_TOKEN: "noCasterToken",
        OUT_OF_REACH: "outOfReach",
        BLOCKED_BY_WALL: "blockedByWall",
    });

    /**
     * Évalue le ciblage (nombre de cibles, présence du token du lanceur, portée) et
     * renvoie un VERDICT neutre — sans lever d'erreur ni publier de message. C'est la
     * source de vérité unique du contrôle de ciblage, appelée EN AMONT du jeu par les
     * DEUX appelants qui traduisent ensuite le verdict à leur façon :
     * - la dialog (`playValidatedCard`) → `FormError` (garde la dialog ouverte) ;
     * - l'intégration dnd5e (`dnd5e.hook`) → message de chat + booléen (via `warnTargeting`).
     * Les valeurs `nbTargets`/`minReach`/`maxReach` sont supposées déjà RÉSOLUES ;
     * une borne sans limite y garde son mot-clé `infini` ({@link CardBound}).
     *
     * @param {object} actor        - L'acteur lanceur.
     * @param {number|string} nbTargets - Le nombre de cibles autorisé (falsy = une seule).
     * @param {number} minReach     - La portée minimale (en cases).
     * @param {number|string} maxReach  - La portée maximale (en cases).
     * @param {string} [targetType=CardFqSystem.TARGET_TYPE_DEFAULT] - Le type de ciblage FQ.
     *
     * @returns {{verdict: string, targets: object[], outOfReach: {target: object, dist: number}[], blocked: object[]}}
     *          Le verdict (`TARGETING_VERDICT`), les cibles courantes et, le cas échéant,
     *          les cibles hors portée ou celles qu'un mur dérobe.
     */
    static evaluateTargeting(actor, nbTargets, minReach, maxReach, targetType = CardFqSystem.TARGET_TYPE_DEFAULT) {
        const targets = Constants.myTargets(targetType);
        const countVerdict = TargetingPredicates.evaluateTargetCount(targets.length, nbTargets);
        if (countVerdict !== TargetingPredicates.TARGET_COUNT.OK) {
            return {verdict: countVerdict, targets, outOfReach: [], blocked: []};
        }
        const casterToken = TargetingPredicates.findCasterToken(actor);
        if (!casterToken) {
            return {verdict: ResourceHandler.TARGETING_VERDICT.NO_CASTER_TOKEN, targets, outOfReach: [], blocked: []};
        }
        const outOfReach = TargetingPredicates.findOutOfReachTargets(casterToken, targets, minReach, maxReach);
        if (outOfReach.length > 0) {
            return {verdict: ResourceHandler.TARGETING_VERDICT.OUT_OF_REACH, targets, outOfReach, blocked: []};
        }
        // La portée d'abord, le mur ensuite : une cible à la fois trop loin ET
        // derrière une cloison s'annonce d'abord trop loin, le reproche le plus
        // utile au joueur étant celui qu'il peut corriger en se déplaçant.
        const blocked = LineOfSight.findBlockedTargets(casterToken, targets);
        if (blocked.length > 0) {
            return {verdict: ResourceHandler.TARGETING_VERDICT.BLOCKED_BY_WALL, targets, outOfReach: [], blocked};
        }
        return {verdict: ResourceHandler.TARGETING_VERDICT.OK, targets, outOfReach: [], blocked: []};
    }

    /**
     * Publie le(s) message(s) de chat d'avertissement correspondant à un verdict de
     * ciblage invalide — utilisé par l'intégration dnd5e (la dialog, elle, lève une
     * `FormError`). Ne publie rien pour un verdict `OK`. Reproduit les messages
     * historiques (mêmes clés/arguments/speaker) de l'ancien contrôle de portée.
     *
     * @param {object} actor       - L'acteur lanceur (speaker des avertissements de comptage/token).
     * @param {object} info        - Le détail du verdict.
     * @param {string} info.verdict    - Le verdict de `evaluateTargeting`.
     * @param {number} info.nbTargets  - Le nombre de cibles autorisé (pour les messages formatés).
     * @param {number} info.minReach   - La portée minimale (message hors-portée).
     * @param {number} info.maxReach   - La portée maximale (message hors-portée).
     * @param {{target: object, dist: number}[]} [info.outOfReach] - Les cibles hors portée.
     * @param {object[]} [info.blocked] - Les cibles qu'un mur dérobe au lanceur.
     *
     * @returns {void}
     */
    static warnTargeting(actor, {verdict, nbTargets, minReach, maxReach, outOfReach = [], blocked = []}) {
        const V = ResourceHandler.TARGETING_VERDICT;
        if (verdict === V.NO_TARGET) {
            createWarning(game.i18n.localize("FQCARDENGINE.WarningMsgNoTarget"), {actor});
        } else if (verdict === V.MULTIPLE_NOT_ALLOWED) {
            createWarning(game.i18n.localize("FQCARDENGINE.WarningMsgNoMultipleTarget"), {actor});
        } else if (verdict === V.TOO_MANY) {
            createWarning(game.i18n.format("FQCARDENGINE.WarningMsgTooMuchTarget", {nbTargets}), {actor});
        } else if (verdict === V.NO_CASTER_TOKEN) {
            createWarning(game.i18n.format("FQCARDENGINE.WarningNoTokenInCanvas", {nbTargets}), {actor});
        } else if (verdict === V.OUT_OF_REACH) {
            outOfReach.forEach(({target, dist}) => {
                createWarning(game.i18n.format("FQCARDENGINE.WarningMsgCantReachTarget", {
                    targetName: target.name, minReach, maxReach: CardBound.label(maxReach), dist
                }), {actor: Constants.actorCurrent});
            });
        } else if (verdict === V.BLOCKED_BY_WALL) {
            blocked.forEach(target => {
                createWarning(game.i18n.format("FQCARDENGINE.WarningMsgTargetBlockedByWall", {
                    targetName: Constants.tokenName(target) ?? target?.name
                }), {actor: Constants.actorCurrent});
            });
        }
    }

    /**
     * Détermine le nombre de cibles autorisé d'après le gabarit de ciblage :
     * la valeur déclarée pour une cible unique, aucune limite pour une zone
     * d'effet ({@link CardBound.UNLIMITED}), 1 par défaut.
     *
     * @param {object} target - La configuration de ciblage (`template.type`, `value`).
     *
     * @returns {number|string} Le nombre de cibles autorisé, ou `infini`.
     */
    static determineNbTargets(target) {
        const singleTargets = ["self", "enemy", "creature", "ally", "object", "creatureOrObject", "willing", "any", "space"];

        const areaTargets = ["cone", "cube", "cylinder", "line", "radius", "ring", "sphere", "square", "wall"];

        if (singleTargets.includes(target?.template?.type)) {
            return target?.value ?? 1;
        } else if (areaTargets.includes(target?.template?.type)) {
            return CardBound.UNLIMITED;
        } else {
            return 1;
        }
    }

    /**
     * Indique si c'est le tour de combat de l'acteur : un combat est en cours et
     * son combattant courant est cet acteur. Le verdict de
     * {@link ResourceHandler.validateUseSpellInTurn}, sans rien publier, pour qui
     * doit le dire AVANT le geste — un bouton qui se grise.
     *
     * @param {object} [actor] - L'acteur considéré.
     *
     * @returns {boolean} True si c'est le tour de l'acteur en combat.
     */
    static isTurnOf(actor) {
        return !!game.combat && game.combat.combatant?.actor?.id === actor?.id;
    }

    /**
     * Vérifie que l'acteur peut jouer un sort maintenant : un combat est en cours
     * et c'est bien son tour. Publie un avertissement dans le cas contraire.
     *
     * @param {object} actor - L'acteur qui souhaite jouer.
     *
     * @returns {boolean} True si c'est le tour de l'acteur en combat, false sinon.
     */
    static validateUseSpellInTurn(actor) {
        if (!ResourceHandler.isTurnOf(actor)) {
            createWarning(game.i18n.localize("FQCARDENGINE.WarningMsgPlayOutOfHisRound"), {actor: Constants.actorCurrent});
            return false;
        }
        return true;
    }

}
