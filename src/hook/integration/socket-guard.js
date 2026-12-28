import TokenRef from "../../domain/engine/shared/token-ref.js";
import {actorOf} from "../../domain/trading/card-stacks.js";
import {SOUND_PATH} from "../../domain/system/fx/soundEffectData.js";

/**
 * Le contrôle de QUI demande une action exécutée chez un autre client.
 *
 * Une action enregistrée auprès de socketlib s'exécute avec les droits de celui
 * qui la reçoit — le MJ, le plus souvent. Sans contrôle, n'importe quel client
 * connecté peut la demander depuis sa console : retirer des points de vie,
 * supprimer un jeton, reconstruire les jeux d'un autre. Chaque action porte
 * donc ici SA règle, écrite d'après ceux qui la demandent légitimement, et
 * aucune ne s'enregistre sans la sienne (cf. {@link SocketGuard.guard}).
 *
 * Le demandeur est celui que socketlib atteste (`this.socketdata.userId`,
 * fourni par le serveur de Foundry) et jamais un id reçu en paramètre : un id
 * transmis se falsifie, pas celui-là.
 *
 * Ce contrôle borne ce qu'un joueur peut demander — agir par un personnage
 * qu'il possède, sur une scène où il a un jeton — sans rejouer la carte : les
 * valeurs d'un jet restent calculées chez celui qui joue.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class SocketGuard {

    /**
     * Délai minimal (ms) entre deux avertissements au MJ pour un même demandeur
     * et une même action : une demande refusée en boucle ne doit pas noyer
     * l'écran. La console, elle, les consigne toutes.
     *
     * @type {number}
     */
    static NOTICE_GAP_MS = 10000;

    /**
     * L'instant du dernier avertissement, par demandeur et par action.
     *
     * @type {Map<string, number>}
     */
    static #lastNotice = new Map();

    /**
     * La règle de chaque action : `allows` dit si le demandeur y a droit, au vu
     * des paramètres de SA demande ; `refused` est ce que reçoit une demande
     * refusée, quand l'appelant attend une valeur (rien, à défaut).
     *
     * Le MJ a droit à tout, et chacun fait ce qu'il veut chez lui : ces règles
     * ne sont lues que pour un joueur qui demande à un AUTRE client.
     *
     * @type {Readonly<Record<string, {allows: Function, refused?: *}>>}
     */
    static RULES = Object.freeze({
        // Ce qui touche un jeton : il faut mener un jeton sur sa scène.
        addEffectForTarget: {allows: (user, _effect, targetRef) => SocketGuard.inPlayWith(user, [targetRef])},
        removeEffectForTarget: {allows: (user, targetRef) => SocketGuard.inPlayWith(user, [targetRef])},
        consumeAttackEffects: {
            allows: (user, casterRef, attackedRefs, savingRefs) => SocketGuard.inPlayWith(user,
                [casterRef, ...(attackedRefs ?? []), ...(savingRefs ?? [])])
        },
        applyActorHpModification: {allows: (user, targetRef) => SocketGuard.inPlayWith(user, [targetRef])},
        blinkToken: {allows: (user, tokenUuid) => SocketGuard.inPlayWith(user, [tokenUuid])},
        vanishToken: {allows: (user, tokenUuid) => SocketGuard.inPlayWith(user, [tokenUuid])},
        // On n'annonce que la carte d'un personnage à soi, au-dessus de son propre jeton.
        revealReactiveCard: {allows: (user, announcement) => SocketGuard.announces(user, announcement)},
        createZoneWalls: {
            allows: (user, request) => SocketGuard.hasTokenIn(user, game.scenes?.get?.(request?.sceneId)),
            refused: 0
        },
        // Ce qui touche les jeux ou le journal d'un personnage : il faut le posséder.
        drawCard: {allows: (user, handId, deckId) => SocketGuard.ownsStacks(user, handId, deckId)},
        passCards: {allows: (user, handId, deckId) => SocketGuard.ownsStacks(user, handId, deckId)},
        updateDeckForActor: {allows: (user, actorId) => SocketGuard.ownsActor(user, actorId)},
        deleteDeckForActor: {allows: (user, actorId) => SocketGuard.ownsActor(user, actorId)},
        deckRebuilt: {allows: (user, actorId) => SocketGuard.ownsActor(user, actorId)},
        logCardPlayed: {allows: (user, _results, _content, actorId) => SocketGuard.ownsActor(user, actorId)},
        logCardsDiscarded: {allows: (user, actorId) => SocketGuard.ownsActor(user, actorId)},
        // Les sbires : on n'invoque que pour son personnage, on ne retire que les siens.
        createActorFromData: {allows: (user, actorData, summonerId) => SocketGuard.summons(user, actorData, summonerId)},
        deleteToken: {allows: (user, tokenRef) => SocketGuard.dismisses(user, tokenRef)},
        // Un dossier du serveur ne se lit que s'il est celui des sons du module.
        getRandomFileFromFolder: {allows: (_user, folderPath) => SocketGuard.isSoundFolder(folderPath), refused: null},
        // Sans danger pour personne : le dossier des sbires ne naît qu'une fois,
        // une macro ne s'importe que du compendium du module, et le reste ne
        // fait qu'afficher.
        createTempFold: {allows: () => true},
        createMacroFromCompendium: {allows: () => true},
        deckShuffledAlert: {allows: () => true},
        showResultWindow: {allows: () => true}
    });

    /**
     * Enveloppe une action pour qu'elle ne s'exécute que si son demandeur y a
     * droit. Une action sans règle ne s'enveloppe pas : elle lève, pour qu'aucune
     * ne puisse s'enregistrer sans contrôle.
     *
     * Une demande refusée ne lève pas chez le demandeur — une suite d'actions
     * légitimes ne doit pas casser sur un refus — mais elle est consignée, et
     * le MJ en est averti (cf. {@link SocketGuard.NOTICE_GAP_MS}).
     *
     * @param {string}   name    - Le nom sous lequel l'action s'enregistre.
     * @param {Function} handler - L'action.
     *
     * @returns {Function} L'action sous contrôle, à remettre à `socket.register`.
     */
    static guard(name, handler) {
        const rule = SocketGuard.RULES[name];
        if (!rule) {
            throw new Error(`fq-card-engine | L'action « ${name} » n'a pas de règle de contrôle`);
        }
        // Une fonction et non une flèche : socketlib y lie le demandeur (`this.socketdata`).
        return function (...args) {
            const userId = this?.socketdata?.userId;
            const user = SocketGuard.requester(this);
            if (SocketGuard.#isAllowed(name, rule, user, args)) {
                return handler.apply(this, args);
            }
            SocketGuard.#reportRefusal(name, user, userId);
            return rule.refused;
        };
    }

    /**
     * L'utilisateur qui demande l'action, tel que socketlib l'atteste.
     *
     * @param {object} [context] - Le `this` que socketlib lie à l'action.
     *
     * @returns {?object} L'utilisateur, ou null s'il est inconnu.
     */
    static requester(context) {
        const userId = context?.socketdata?.userId;
        return (userId && game.users?.get?.(userId)) || null;
    }

    /**
     * Dit si un utilisateur possède un acteur.
     *
     * @param {object}  user    - L'utilisateur.
     * @param {?object} [actor] - L'acteur.
     *
     * @returns {boolean} Vrai s'il en est propriétaire.
     */
    static owns(user, actor) {
        return actor?.testUserPermission?.(user, "OWNER") === true;
    }

    /**
     * Dit si un utilisateur possède l'acteur portant un id.
     *
     * @param {object}  user      - L'utilisateur.
     * @param {?string} [actorId] - L'id de l'acteur.
     *
     * @returns {boolean} Vrai s'il en est propriétaire.
     */
    static ownsActor(user, actorId) {
        return typeof actorId === "string" && SocketGuard.owns(user, actorOf(actorId));
    }

    /**
     * Dit si un utilisateur mène un jeton sur une scène : l'un de ceux qui s'y
     * trouvent porte un acteur qu'il possède.
     *
     * @param {object}  user    - L'utilisateur.
     * @param {?object} [scene] - La scène.
     *
     * @returns {boolean} Vrai s'il y a un jeton à lui.
     */
    static hasTokenIn(user, scene) {
        return scene?.tokens?.some?.(token => SocketGuard.owns(user, token?.actor)) === true;
    }

    /**
     * Dit si un utilisateur est en jeu auprès de tous les jetons désignés : il
     * mène un jeton sur chacune de leurs scènes.
     *
     * Un jeton qui n'existe plus ne compte pas : l'action n'en fera rien.
     *
     * @param {object}          user - L'utilisateur.
     * @param {Array<?string>}  refs - Les références des jetons (cf. {@link TokenRef}).
     *
     * @returns {boolean} Vrai s'il est en jeu sur toutes ces scènes.
     */
    static inPlayWith(user, refs) {
        const scenes = new Set(refs.map(ref => TokenRef.resolve(ref)?.parent).filter(Boolean));
        return [...scenes].every(scene => SocketGuard.hasTokenIn(user, scene));
    }

    /**
     * Dit si un utilisateur peut faire passer des cartes d'un jeu à une main :
     * les deux appartiennent au même personnage, et ce personnage est à lui.
     *
     * @param {object} user   - L'utilisateur.
     * @param {string} handId - L'id de la main.
     * @param {string} deckId - L'id du jeu.
     *
     * @returns {boolean} Vrai si ce sont les jeux d'un de ses personnages.
     */
    static ownsStacks(user, handId, deckId) {
        const owner = game.cards?.get?.(handId)?.system?.fq?.owner;
        return !!owner && owner === game.cards?.get?.(deckId)?.system?.fq?.owner && SocketGuard.ownsActor(user, owner);
    }

    /**
     * Dit si un utilisateur peut annoncer cette carte réactive : le jeton est
     * celui d'un personnage qu'il possède, et la carte sort d'un jeu de ce
     * même personnage. Il ne fait donc paraître chez les autres ni la carte
     * d'un autre, ni une carte au-dessus du jeton d'un autre.
     *
     * Un jeton ou une carte qui n'existe plus ne se refuse pas : il n'y a plus
     * rien à montrer, et la carte quitte la main dans l'instant qui suit l'annonce.
     *
     * @param {object}  user           - L'utilisateur.
     * @param {?object} [announcement] - L'annonce (cf. `ReactiveAnnouncement`).
     *
     * @returns {boolean} Vrai si l'annonce est la sienne.
     */
    static announces(user, announcement) {
        const token = TokenRef.resolve(announcement?.token);
        const card = typeof announcement?.card === "string" ? fromUuidSync(announcement.card) : null;
        if (!token || !card) {
            return true;
        }
        return SocketGuard.owns(user, token.actor) && card.parent?.system?.fq?.owner === token.actor.id;
    }

    /**
     * Dit si un utilisateur peut faire naître ce sbire : il l'invoque pour un
     * personnage qu'il possède, et le sbire est estampillé à cet invocateur.
     *
     * @param {object}  user        - L'utilisateur.
     * @param {object}  actorData   - Les données du sbire à créer.
     * @param {?string} summonerId  - L'id du personnage qui invoque.
     *
     * @returns {boolean} Vrai si l'invocation est la sienne.
     */
    static summons(user, actorData, summonerId) {
        const stamp = actorData?.flags?.[FqCardEngineModule.moduleName]?.summonerId;
        return stamp === summonerId && SocketGuard.ownsActor(user, summonerId);
    }

    /**
     * Dit si un utilisateur peut retirer ce jeton : c'est le sbire d'un
     * personnage qu'il possède. Un jeton déjà retiré ne se refuse pas : il
     * n'y a plus rien à faire.
     *
     * @param {object}  user     - L'utilisateur.
     * @param {?string} tokenRef - La référence du jeton.
     *
     * @returns {boolean} Vrai s'il peut le retirer.
     */
    static dismisses(user, tokenRef) {
        const token = TokenRef.resolve(tokenRef);
        if (!token) {
            return true;
        }
        return SocketGuard.ownsActor(user, token.actor?.flags?.[FqCardEngineModule.moduleName]?.summonerId);
    }

    /**
     * Dit si un chemin désigne un dossier des sons du module — le seul qu'un
     * joueur puisse faire lire au MJ.
     *
     * @param {*} folderPath - Le chemin demandé.
     *
     * @returns {boolean} Vrai pour un dossier des sons du module.
     */
    static isSoundFolder(folderPath) {
        return typeof folderPath === "string" && folderPath.startsWith(SOUND_PATH) && !folderPath.includes("..");
    }

    /**
     * Dit si une demande passe : le MJ a droit à tout, un inconnu à rien, et un
     * joueur à ce que la règle de l'action lui accorde. Une règle qui lève —
     * des paramètres qu'elle ne sait pas lire — refuse.
     *
     * Une action qu'un joueur lance chez lui ne se contrôle pas : elle s'exécute
     * avec ses propres droits, que Foundry borne déjà, et ne lui en prête aucun.
     *
     * @param {string}  name - Le nom de l'action.
     * @param {object}  rule - Sa règle.
     * @param {?object} user - Le demandeur.
     * @param {Array}   args - Les paramètres de la demande.
     *
     * @returns {boolean} Vrai si l'action peut s'exécuter.
     */
    static #isAllowed(name, rule, user, args) {
        if (!user) {
            return false;
        }
        if (user.isGM === true || user.id === game.userId) {
            return true;
        }
        try {
            return rule.allows(user, ...args) === true;
        } catch (error) {
            console.error(`fq-card-engine | Contrôle de « ${name} » illisible`, error);
            return false;
        }
    }

    /**
     * Consigne une demande refusée, et en avertit le MJ.
     *
     * @param {string}  name     - Le nom de l'action.
     * @param {?object} user     - Le demandeur, s'il est connu.
     * @param {?string} [userId] - L'id attesté par socketlib.
     *
     * @returns {void}
     */
    static #reportRefusal(name, user, userId) {
        const who = user?.name ?? userId ?? "?";
        console.warn(`fq-card-engine | Demande refusée : ${who} — ${name}`);
        if (game.user?.isGM !== true) {
            return;
        }
        const key = `${userId ?? "?"}:${name}`;
        const now = Date.now();
        if (now - (SocketGuard.#lastNotice.get(key) ?? -Infinity) < SocketGuard.NOTICE_GAP_MS) {
            return;
        }
        SocketGuard.#lastNotice.set(key, now);
        ui.notifications?.warn(game.i18n.format("FQCARDENGINE.RequestRefused", {user: who, action: name}));
    }
}
