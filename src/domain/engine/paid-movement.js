import ResourceHandler from "./shared/resource-handler.js";
import {createInfo} from "../../core/utils/chat.utils.js";

/**
 * Clé du réglage de monde qui active la fonctionnalité. Exportée pour que
 * `config/register-settings.js` et la lecture ci-dessous partagent la même
 * chaîne.
 * @type {string}
 */
export const PAID_MOVEMENT_SETTING = "PaidMovement";

/**
 * Hook de décision du module fq-restrain-movement, appelé après ses règles
 * avec une décision qu'un écouteur peut encore renverser. Le nom est retapé
 * ici : les deux modules ne s'importent pas l'un l'autre.
 * @type {string}
 */
export const EVALUATE_HOOK = "fq-restrain-movement.evaluate";

/**
 * Identifiant de la règle de limite de vitesse de fq-restrain-movement : la
 * seule dont le moteur rachète le blocage.
 * @type {string}
 */
const DISTANCE_RULE = "distance";

/**
 * Le nombre de points d'action que coûte chaque case parcourue au-delà de la
 * vitesse.
 * @type {number}
 */
const ACTION_COST_PER_SPACE = 1;

/**
 * Jusqu'où la vitesse se laisse dépasser, en multiple du plafond : le double,
 * soit la zone que la règle de déplacement de dnd5e peint en jaune. Au-delà
 * (la zone rouge), le déplacement reste interdit.
 * @type {number}
 */
const REACH_FACTOR = 2;

/**
 * Tolérance de l'arrondi en cases : une mesure en virgule flottante qui tombe
 * un cheveu au-dessus d'un nombre entier de cases ne facture pas la suivante.
 * @type {number}
 */
const EPSILON = 1e-6;

/**
 * Nom du drapeau de jeton qui tient le compte des points d'action déjà payés
 * pendant le tour en cours.
 * @type {string}
 */
const LEDGER_FLAG = "paidMovement";

/**
 * Déplacement payant : en combat et à son tour, un jeton peut dépasser sa
 * vitesse jusqu'au double, chaque case de plus lui coûtant un point d'action.
 * Réglage de monde (`PaidMovement`), actif par défaut.
 *
 * La limite de vitesse n'appartient pas au moteur : c'est fq-restrain-movement
 * qui la pose, et il fonctionne sans lui. Le moteur n'intervient que sur un
 * déplacement que CE module vient de bloquer pour dépassement de vitesse, en
 * lisant le relevé qu'il joint à sa décision (`decision.overrun` : distance
 * cumulée du tour, plafond, dans l'unité de la scène). Sans ce module, ou
 * sans sa limite de vitesse, rien ne bloque et rien n'est facturé.
 *
 * Le geste se fait en deux temps, parce qu'un déplacement autorisé ici peut
 * encore être refusé plus loin (un autre module, le serveur) :
 * - {@link PaidMovement.onEvaluate}, AVANT l'écriture, lève le blocage si
 *   l'acteur peut payer et inscrit la somme due sur la mise à jour ;
 * - {@link PaidMovement.onUpdateToken}, APRÈS l'écriture, prélève les points
 *   d'action — jamais pour un déplacement qui n'a pas eu lieu.
 *
 * La distance relevée est le cumul du tour : un jeton qui avance en plusieurs
 * fois ne doit payer chaque case qu'une fois. Le compte de ce qui est déjà
 * payé est tenu sur le jeton, daté du tour, et écrit DANS la mise à jour du
 * déplacement lui-même : il ne peut ni la devancer ni lui survivre.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class PaidMovement {
    /**
     * Indique si le déplacement payant est ouvert dans ce monde.
     *
     * @returns {boolean} True si le réglage de monde est actif.
     */
    static get isEnabled() {
        return game.settings?.get(PaidMovement.#moduleName, PAID_MOVEMENT_SETTING) === true;
    }

    /**
     * Écouteur du hook de décision de fq-restrain-movement. Sur un blocage pour
     * dépassement de vitesse resté dans la zone du double, lève le blocage quand
     * l'acteur a de quoi payer les cases qu'il n'a pas encore payées ce tour ;
     * sinon laisse le blocage en place et lui donne pour motif le manque de
     * points d'action, que fq-restrain-movement annonce à l'auteur du geste.
     *
     * Rien n'est prélevé ici : la somme due voyage dans les options de la mise
     * à jour jusqu'à {@link PaidMovement.onUpdateToken}.
     *
     * @param {object} decision - La décision de fq-restrain-movement, modifiable.
     * @param {object} changes  - Les changements de la mise à jour du jeton, modifiables.
     * @param {object} options  - Les options de la mise à jour du jeton, modifiables.
     *
     * @returns {void}
     */
    static onEvaluate(decision, changes, options) {
        if (!PaidMovement.isEnabled || decision?.allowed !== false || decision.rule !== DISTANCE_RULE) {
            return;
        }
        const token = decision.tokenDocument;
        const actor = token?.actor;
        const due = PaidMovement.#due(decision.overrun);
        const reserve = Number(actor?.system?.fq?.action?.value);
        if (due === null || !Number.isFinite(reserve) || !changes || !options) {
            return;
        }
        const bill = Math.max(0, due - PaidMovement.#paid(token));
        if (bill > 0 && bill > reserve) {
            decision.reason = {
                key: "FQCARDENGINE.WarningMsgNotEnoughActionToMove",
                data: {count: bill, current: reserve}
            };
            Hooks.callAll(ResourceHandler.COST_REFUSED_HOOK, actor, "action");
            return;
        }
        decision.allowed = true;
        decision.reason = undefined;
        if (bill > 0) {
            PaidMovement.#stamp(changes, options, due, bill);
        }
    }

    /**
     * Écouteur de `updateToken` : prélève les points d'action d'un déplacement
     * payant qui vient d'être écrit, et l'annonce au fil. Le hook est rejoué sur
     * chaque client ; seul celui qui a déplacé le jeton prélève.
     *
     * @param {TokenDocument} token   - Le jeton déplacé.
     * @param {object}        options - Les options de la mise à jour.
     * @param {string}        userId  - L'utilisateur à l'origine de la mise à jour.
     *
     * @returns {void}
     */
    static onUpdateToken(token, options, userId) {
        const bill = Number(options?.[PaidMovement.#moduleName]?.[LEDGER_FLAG]);
        const actor = token?.actor;
        if (!(bill > 0) || !actor || userId !== game.user?.id) {
            return;
        }
        ResourceHandler.consumeResources({action: -bill}, actor);
        createInfo(game.i18n.format("FQCARDENGINE.InfoMsgPaidMovement", {count: bill}), {actor});
    }

    /**
     * Le nom du module, sous lequel vivent le réglage, le drapeau du jeton et
     * la somme due inscrite dans les options.
     *
     * @returns {string} Le nom du module.
     */
    static get #moduleName() {
        return globalThis.FqCardEngineModule?.moduleName;
    }

    /**
     * Ce que coûte, en points d'action, le dépassement relevé depuis le début
     * du tour : le nombre de cases au-delà du plafond, toute case entamée étant
     * due. Le relevé et la taille d'une case sont dans l'unité de la scène.
     *
     * @param {?object} overrun - Le relevé du dépassement (`limit`, `travelled`).
     *
     * @returns {?number} Le coût cumulé du tour, ou null quand le moteur ne
     *          rachète pas ce blocage : pas de relevé, acteur immobile dans ce
     *          mode (plafond à 0), dépassement au-delà du double, scène sans
     *          taille de case.
     */
    static #due(overrun) {
        const limit = Number(overrun?.limit);
        const travelled = Number(overrun?.travelled);
        if (!(limit > 0) || !(travelled > limit) || travelled > limit * REACH_FACTOR) {
            return null;
        }
        const space = Number(game.canvas?.scene?.grid?.distance);
        if (!(space > 0)) {
            return null;
        }
        return Math.ceil((travelled - limit) / space - EPSILON) * ACTION_COST_PER_SPACE;
    }

    /**
     * Les points d'action que ce jeton a déjà payés pour son déplacement
     * pendant le tour en cours. Un compte daté d'un autre tour ne vaut plus rien.
     *
     * @param {TokenDocument} token - Le jeton déplacé.
     *
     * @returns {number} Les points d'action déjà payés ce tour.
     */
    static #paid(token) {
        const ledger = token?.getFlag?.(PaidMovement.#moduleName, LEDGER_FLAG)
            ?? token?.flags?.[PaidMovement.#moduleName]?.[LEDGER_FLAG];
        const turn = PaidMovement.#turnStamp();
        if (!ledger || ledger.combat !== turn.combat || ledger.round !== turn.round || ledger.turn !== turn.turn) {
            return 0;
        }
        const paid = Number(ledger.paid);
        return Number.isFinite(paid) ? paid : 0;
    }

    /**
     * L'identité du tour en cours, dont le compte du jeton est daté.
     *
     * @returns {{combat: ?string, round: ?number, turn: ?number}} Le combat, le round et le tour.
     */
    static #turnStamp() {
        return {
            combat: game.combat?.id ?? null,
            round: game.combat?.round ?? null,
            turn: game.combat?.turn ?? null
        };
    }

    /**
     * Inscrit le déplacement payant sur la mise à jour du jeton : le nouveau
     * compte du tour dans ses changements, écrit avec le déplacement, et la
     * somme à prélever dans ses options, lue une fois l'écriture faite.
     *
     * @param {object} changes - Les changements de la mise à jour du jeton.
     * @param {object} options - Les options de la mise à jour du jeton.
     * @param {number} due     - Le coût cumulé du tour, ce déplacement compris.
     * @param {number} bill    - Ce qu'il reste à prélever pour ce déplacement.
     *
     * @returns {void}
     */
    static #stamp(changes, options, due, bill) {
        const moduleName = PaidMovement.#moduleName;
        changes.flags = {
            ...changes.flags,
            [moduleName]: {
                ...changes.flags?.[moduleName],
                [LEDGER_FLAG]: {...PaidMovement.#turnStamp(), paid: due}
            }
        };
        options[moduleName] = {...options[moduleName], [LEDGER_FLAG]: bill};
    }
}
