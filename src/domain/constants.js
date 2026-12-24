import CardFqSystem from "./system/cards/card-fq-system.mjs";
import TargetingPredicates from "./engine/shared/targeting-predicates.js";
import ActorContext from "./actor-context.js";
import {isFqClass} from "./engine/shared/class-progression.js";

export const SUCCESS_COLOR = "green";
export const FAIL_COLOR = "red";
export const OriginFQEffectLabel = "FQ Effect";

/**
 * Clé du drapeau de module posé sur une carte réactive PRÉPARÉE (armée à son
 * propre tour, jouée seule dès que ses conditions sont réunies). Sa valeur porte
 * l'instantané du formulaire de jeu — voir `PreparedCard`.
 * @type {string}
 */
export const PREPARED_FLAG = "prepared";

/**
 * L'instantané de préparation posé sur une carte, ou undefined.
 *
 * Unique LECTURE du drapeau dans le module : elle vit ici, avec la clé, et non
 * dans `PreparedCard` — les modules qui font SORTIR une carte de la main
 * (`PlayCard`, `DiscardCost`) doivent la faire sans pouvoir importer
 * `PreparedCard`, qui dépend déjà d'eux.
 *
 * @param {Card} [card] - La carte inspectée.
 *
 * @returns {object|undefined} L'instantané `{fd, toId}` de la préparation.
 */
export function preparationOf(card) {
    return card?.flags?.[globalThis.FqCardEngineModule?.moduleName]?.[PREPARED_FLAG] ?? undefined;
}

/**
 * Indique si une carte est une copie GÉNÉRÉE en cours de partie (encart 🃏, runes
 * gravées…) plutôt qu'une carte permanente du deck du joueur. C'est ce drapeau
 * qui décide quelles cartes sont détruites en fin de combat et lesquelles se
 * détruisent depuis la défausse.
 *
 * Unique LECTURE du drapeau dans le module (l'écriture est à `card-generated.js`) :
 * elle vit ici, avec `preparationOf`, parce que moteur, feuilles et échanges de
 * cartes la partagent sans pouvoir s'importer entre eux.
 *
 * @param {Card} [card] - La carte à qualifier.
 *
 * @returns {boolean} True si la carte porte le drapeau `generated` du module.
 */
export function isGeneratedCard(card) {
    return Boolean(card?.flags?.[globalThis.FqCardEngineModule?.moduleName]?.generated);
}

/**
 * Le fragment de mise à jour qui DÉSARME une carte, à joindre au transfert qui
 * la sort de la main.
 *
 * Une préparation vaut pour une carte EN MAIN : sans cet effacement, une carte
 * armée puis sortie reviendrait armée de la défausse au premier rappel — un
 * armement jamais payé. La règle est la même quelle que soit la porte de sortie
 * (jeu d'une autre carte, défausse du MJ, paiement d'un coût en défausse),
 * d'où un seul fragment pour toutes. Il ne dépend d'aucune carte : c'est à
 * l'appelant de ne le joindre qu'aux cartes que {@link preparationOf} désigne.
 *
 * @returns {object} Le fragment `{flags: {...}}` à joindre à `updateData`.
 */
export function disarmUpdateData() {
    return {flags: {[globalThis.FqCardEngineModule?.moduleName]: {[PREPARED_FLAG]: null}}};
}

/**
 * Couleur des messages de statut d'une carte préparée — le bleu de son halo dans
 * la main, pour que le chat et la main parlent la même langue.
 * @type {string}
 */
export const PREPARED_COLOR = "#5AAAE6";
export const DEFAULT_MAX_ZEAL = 8;

/**
 * Regroupe des constantes de couleurs/labels et des accesseurs pratiques vers
 * l'acteur pour lequel le moteur agit, les cibles de l'utilisateur et l'état de
 * combat. Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class Constants {

    /**
     * Accès rapide aux attributs (hp, etc.) de l'acteur courant.
     *
     * @returns {object|undefined} Le bloc `system.attributes`, ou undefined si aucun acteur.
     */
    static get actorAttr() {
        return Constants.actorCurrent?.system?.attributes;
    }

    /**
     * Accès rapide aux caractéristiques (abilities) de l'acteur courant.
     *
     * @returns {object|undefined} Le bloc `system.abilities`, ou undefined si aucun acteur.
     */
    static get actorAbi() {
        return Constants.actorCurrent?.system?.abilities;
    }

    /**
     * Accès rapide aux données FQ (action, mana, zeal, cards…) de l'acteur courant.
     *
     * @returns {object|undefined} Le bloc `system.fq`, ou undefined si aucun acteur.
     */
    static get actorFQ() {
        return Constants.actorCurrent?.system?.fq;
    }

    /**
     * L'acteur pour lequel le moteur agit — celui de la main dont la carte sort,
     * à défaut celui de la barre de main active (cf. {@link ActorContext}).
     * Source d'acteur commune à la résolution des jetons d'arme (@wpnM/@wpnR) à
     * l'affichage, cohérente avec les autres accesseurs statiques (actorAttr,
     * actorAbi, actorFQ).
     *
     * Jamais `game.user.character` : un utilisateur joue autant d'acteurs qu'il
     * tient de mains, et le personnage attitré n'en désigne aucun.
     *
     * @returns {object|undefined} L'acteur courant, ou undefined si aucun.
     */
    static get actorCurrent() {
        return ActorContext.current;
    }

    /**
     * Indique si les droits de l'utilisateur courant sont limités au strict
     * minimum pour les cartes : uniquement pour un joueur (jamais le MJ) et
     * seulement quand le réglage « Limitation des droits du joueur » est actif.
     *
     * @returns {boolean} True si l'utilisateur est un joueur aux droits limités.
     */
    static get isPlayerRightsLimited() {
        return !game.user?.isGM && CONFIG.FqCardEngine.options.playerLimitCardsRight === true;
    }

    /**
     * Détermine si un document est une classe FQ (source « FQ » et type « class »),
     * règle portée par `isFqClass` (`engine/shared/class-progression.js`).
     *
     * @param {object} document - Le document Foundry à tester.
     *
     * @returns {boolean} True si le document est une classe FQ, false sinon.
     */
    static isFQClasses(document) {
        return isFqClass(document);
    }

    /**
     * Retourne le dernier montant de dégâts FQ subi par la cible durant le round courant.
     * Parcourt les logs de combat stockés dans les flags du combat actif.
     *
     * @param {object} [target] - La cible (token) ; à défaut, l'acteur courant.
     *
     * @returns {number} Le dernier montant de dégâts FQ du round, ou 0 si aucun.
     */
    static lastDamageThisTurn(target) {
        let actor = target?.actor ?? Constants.actorCurrent;
        const resultArray = game.combat.flags.fq?.logs.filter(l => l.targetsId.includes(actor?.id)
            && l.round === game.combat.round)?.at(-1)?.resultArray;
        if (!resultArray || !Object.values(resultArray)?.length) {
            return 0;
        }
        return Object.values(resultArray).filter(r => r.type === "damageFQ")?.at(-1)?.value;
    }

    /**
     * Indique si la dernière source de dégâts FQ infligée par la cible durant le
     * round courant était un coup critique.
     *
     * @param {object} [target] - La cible (token) ; à défaut, l'acteur courant.
     *
     * @returns {boolean} True si le dernier coup FQ du round était critique, false sinon.
     */
    static lastCriticalThisTurn(target) {
        let actor = target?.actor ?? Constants.actorCurrent;
        const resultArray = game.combat.flags.fq?.logs.filter(l => l.actorId === actor?.id
            && l.round === game.combat.round)?.at(-1)?.resultArray;
        if (!resultArray || !Object.values(resultArray)?.length) {
            return false;
        }
        return Object.values(resultArray).filter(r => r.type === "damageFQ")?.at(-1)?.critical;
    }

    /**
     * Retourne la liste des classes FQ portées par un acteur.
     *
     * @param {object} [actor] - L'acteur dont on inspecte les classes.
     *
     * @returns {object[]} Les items de classe FQ de l'acteur (tableau vide si aucun).
     */
    static actorFQClasses(actor) {
        return Object.values(actor?.classes ?? {}).filter(c => this.isFQClasses(c));
    }

    /**
     * Retourne les cibles courantes selon le type de ciblage demandé.
     * Pour le type « squelette », renvoie tous les squelettes VIVANTS que le
     * personnage courant a invoqués ; sinon renvoie les cibles actuellement
     * sélectionnées par l'utilisateur.
     *
     * Le recensement passe par la FAMILLE estampillée à l'invocation, et non par
     * le nom du jeton : le Squelette Géant, de type `giantSkeleton`, est de
     * famille `skeleton` et entre donc dans « tous vos squelettes » — sans que
     * cela tienne au mot « Skeleton » dans son nom, et sans qu'un jeton renommé
     * ou l'armée d'une autre sorcière puisse s'y glisser.
     *
     * @param {string} [targetType=CardFqSystem.TARGET_TYPE_DEFAULT] - Le type de ciblage FQ.
     *
     * @returns {object[]} La liste des tokens ciblés.
     */
    static myTargets(targetType = CardFqSystem.TARGET_TYPE_DEFAULT) {
        if (targetType === CardFqSystem.TARGET_TYPE_SKELETON) {
            return TargetingPredicates
                .livingMinionFamilyTokens(CardFqSystem.MINION_TYPE_SKELETON)
                .map(token => token.object ?? token);
        }
        return Constants.currentTargets;
    }

    /**
     * Les tokens actuellement ciblés par l'utilisateur courant — l'accès unique
     * partagé par le moteur et les prédicats de condition.
     *
     * @returns {object[]} Les tokens ciblés (tableau vide si aucun).
     */
    static get currentTargets() {
        return [...(Constants.#targetsOverrides.at(-1)?.tokens ?? game.user?.targets ?? [])];
    }

    /**
     * Cibles imposées par le moteur à la place de la sélection de l'utilisateur,
     * le temps d'un travail ({@link Constants.withTargets}), de la plus ancienne
     * à la plus récente — la dernière fait foi ; vide hors de tout travail de ce
     * genre.
     *
     * Une liste et non une case, pour la même raison que les jeux en cours
     * d'`ActorContext` : chaque travail retire SES cibles en finissant, où
     * qu'elles soient. Avec une case, il « restaurait » celles qu'il avait
     * trouvées en arrivant, et deux travaux qui ne finissaient pas dans l'ordre
     * inverse de leur arrivée laissaient des cibles imposées à tous les jeux
     * suivants.
     * @type {{tokens: object[]}[]}
     */
    static #targetsOverrides = [];

    /**
     * Retire des cibles imposées, où qu'elles soient dans la liste.
     *
     * @param {object} override - L'entrée posée par le travail qui finit.
     *
     * @returns {void}
     */
    static #dropTargets(override) {
        const index = Constants.#targetsOverrides.indexOf(override);
        if (index >= 0) {
            Constants.#targetsOverrides.splice(index, 1);
        }
    }

    /**
     * Mène un travail comme si l'utilisateur avait ciblé ces tokens, sans
     * toucher à sa sélection : un réactif préparé se déclenche hors de tout geste
     * du joueur, sur des cibles que le moteur a choisies, et ce que le joueur a
     * sélectionné entre-temps ne doit ni le bloquer ni le dévier. Toutes les
     * lectures de cibles du moteur — conditions, portée, effets, dégâts — passent
     * par {@link Constants.currentTargets} et voient donc ces cibles-là.
     *
     * Attend la valeur rendue quand c'est une promesse : le pipeline de jeu est
     * asynchrone de bout en bout.
     *
     * @param {object[]} tokens - Les tokens (placeables) à tenir pour ciblés.
     * @param {Function} fn     - Le travail à mener.
     *
     * @returns {Promise<*>} Ce que rend `fn`.
     */
    static async withTargets(tokens, fn) {
        const override = {tokens: [...tokens]};
        Constants.#targetsOverrides.push(override);
        try {
            return await fn();
        } finally {
            Constants.#dropTargets(override);
        }
    }

    /**
     * Variante SYNCHRONE de {@link Constants.withTargets}, pour les verdicts
     * silencieux qui jugent une cible candidate.
     *
     * @param {object[]} tokens - Les tokens (placeables) à tenir pour ciblés.
     * @param {Function} fn     - Le travail à mener.
     *
     * @returns {*} Ce que rend `fn`.
     */
    static withTargetsSync(tokens, fn) {
        const override = {tokens: [...tokens]};
        Constants.#targetsOverrides.push(override);
        try {
            return fn();
        } finally {
            Constants.#dropTargets(override);
        }
    }

    /**
     * Le bonus de portée du personnage courant — LA règle métier « le bonus de
     * portée s'ajoute à la portée maximale », partagée par tous les ciblages.
     *
     * @returns {number} Le bonus de portée (0 si absent).
     */
    static get rangeBonus() {
        return Number(Constants.actorFQ.bonus.range);
    }

    /**
     * Les ids de token des combattants du combat courant.
     *
     * @returns {string[]} Les ids de token (tableau vide hors combat).
     */
    static get combatantTokenIds() {
        return [...(game.combat?.combatants ?? [])].map(c => c.tokenId);
    }

    /**
     * L'id d'acteur porté par un token, qu'il soit donné sous forme de placeable
     * ou de document.
     *
     * @param {object} [token] - Le token (placeable ou document).
     *
     * @returns {string|undefined} L'id de l'acteur, ou undefined.
     */
    static tokenActorId(token) {
        return token?.actor?.id ?? token?.document?.actorId ?? token?.actorId;
    }

    /**
     * Le nom affichable d'un token, qu'il soit donné sous forme de placeable
     * (dont le nom vit sur le document) ou de document.
     *
     * @param {object} [token] - Le token (placeable ou document).
     *
     * @returns {string|undefined} Le nom du token, ou undefined.
     */
    static tokenName(token) {
        return token?.document?.name ?? token?.name;
    }

    /**
     * L'id de l'acteur courant.
     *
     * @returns {string|undefined} L'id de l'acteur, ou undefined si aucun acteur.
     */
    static get myId() {
        return Constants.actorCurrent?.id;
    }

    /**
     * Retourne le token de la scène active porté par un acteur — la recherche
     * unique partagée par le moteur, les prédicats de ciblage et de condition.
     *
     * @param {string} [actorId] - L'id de l'acteur recherché.
     *
     * @returns {object|undefined} Le document token, ou undefined si absent.
     */
    static actorToken(actorId) {
        return game.canvas?.scene?.tokens?.find(t => t.actorId === actorId);
    }

    /**
     * Le token d'un ACTEUR — la recherche à employer dès qu'on tient l'acteur et
     * pas seulement son id. Le jeton PROPRE d'un acteur synthétique d'abord : un
     * PNJ non lié (sbire, monstre posé en plusieurs exemplaires) partage son id
     * d'acteur avec ses jumeaux, et la recherche par id rendrait le premier venu
     * de la scène — la portée d'une araignée était alors mesurée depuis une
     * autre araignée, ses effets partaient d'elle, et son soin sur soi la
     * soignait. Un acteur lié n'a pas de jeton propre : la recherche par id
     * reste alors la bonne.
     *
     * @param {?object} actor - L'acteur.
     *
     * @returns {object|undefined} Le document token, ou undefined si l'acteur
     *          n'a aucun jeton.
     */
    static tokenOf(actor) {
        return actor?.token ?? Constants.actorToken(actor?.id);
    }

    /**
     * Le token correspondant à l'acteur courant.
     *
     * @returns {object|undefined} Le document token, ou undefined si absent.
     */
    static get myToken() {
        return Constants.tokenOf(Constants.actorCurrent);
    }

    /**
     * Indique si l'acteur courant participe au combat actif.
     *
     * @returns {boolean} True si l'acteur est un combattant du combat en cours.
     */
    static get isActorInCombat() {
        return !!game.combat?.combatants?.some(c => c.actorId === Constants.myId);
    }
}
