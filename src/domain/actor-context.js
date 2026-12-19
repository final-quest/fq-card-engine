import {actorOf, actorsWithHand, findStack, HAND_TYPE} from "./trading/card-stacks.js";

/**
 * Acteur pour lequel le moteur agit.
 *
 * Le moteur ne connaît plus de « personnage de l'utilisateur » : tout ce qu'il
 * joue appartient à un ACTEUR, désigné par la main dont la carte sort. Un même
 * utilisateur peut tenir plusieurs mains et les jouer tour à tour ; chacune
 * prélève les ressources de SON acteur.
 *
 * Les quelque cent lectures de l'acteur disséminées dans le moteur (coûts,
 * conditions, dégâts, messages) passent toutes par {@link ActorContext.current}.
 * Plutôt que de faire voyager l'acteur dans chacune d'elles, les points
 * d'entrée du jeu d'une carte l'installent le temps du jeu
 * ({@link ActorContext.runAs}) : un seul endroit décide de qui agit, et le
 * reste du moteur le lit.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class ActorContext {

    /**
     * L'acteur installé par le jeu en cours, ou null hors de tout jeu.
     *
     * @type {?object}
     */
    static #acting = null;

    /**
     * L'acteur désigné par la barre de main active, ou null tant qu'aucune
     * barre ne s'est annoncée. Repli de l'affichage (jauges, jetons d'arme
     * d'une carte au repos) quand aucun jeu n'est en cours.
     *
     * @type {?string}
     */
    static #focusedId = null;

    /**
     * L'acteur pour lequel le moteur agit : celui du jeu en cours, à défaut
     * celui de la barre de main active, à défaut l'unique acteur jouable de
     * l'utilisateur. Null quand l'utilisateur en possède plusieurs sans qu'une
     * barre n'ait désigné lequel — c'est alors à l'appelant de le dire.
     *
     * @returns {object|undefined} L'acteur courant, ou undefined.
     */
    static get current() {
        if (ActorContext.#acting) {
            return ActorContext.#acting;
        }
        const focused = actorOf(ActorContext.#focusedId);
        if (focused?.isOwner) {
            return focused;
        }
        const playable = ActorContext.playableActors();
        return playable.length === 1 ? playable[0] : undefined;
    }

    /**
     * Les acteurs que l'utilisateur courant peut jouer : ceux dont il est
     * propriétaire ET qui portent une main FQ. C'est la liste proposée au choix
     * d'une barre de main, et la seule source de « mes personnages » du module.
     *
     * @returns {object[]} Les acteurs jouables (tableau vide si aucun).
     */
    static playableActors() {
        return actorsWithHand().filter(actor => actor.isOwner === true);
    }

    /**
     * Les identifiants des membres du GROUPE PRINCIPAL du monde — la partie
     * que dnd5e désigne dans sa barre latérale —, ou `null` quand le monde n'en
     * désigne aucun.
     *
     * Lu dans le réglage de dnd5e, celui-là même que rend `game.actors.party`.
     *
     * @returns {Set<string>|null} Les identifiants des membres, ou `null`.
     */
    static primaryPartyIds() {
        let party;
        try {
            party = game.settings.get("dnd5e", "primaryParty")?.actor;
        } catch {
            // Réglage inconnu (système absent, version antérieure) : pas de groupe.
            return null;
        }
        const members = party?.system?.members;
        if (!members) {
            return null;
        }
        if (members.ids instanceof Set) {
            return members.ids;
        }
        return new Set([...members]
            .map(member => member?.actor?.id ?? member?.actor ?? member?.id)
            .filter(Boolean));
    }

    /**
     * Les acteurs que les barres de main prennent D'OFFICE : ceux que
     * l'utilisateur peut jouer ET qui sont du groupe principal.
     *
     * Posséder une fiche ne suffit pas : un monde garde les héros de ses parties
     * passées, que leurs joueurs possèdent toujours, et seule la partie en
     * cours a sa place sur les barres sans qu'on la demande. Les autres restent
     * jouables — le dialogue de choix d'une barre les propose tous
     * (`playableActors`) —, ils ne sont simplement plus adoptés d'eux-mêmes.
     *
     * Un monde SANS groupe principal ne dit rien de la partie en cours : tous
     * les acteurs jouables sont alors retenus.
     *
     * @returns {object[]} Les acteurs adoptables d'office (tableau vide si aucun).
     */
    static adoptableActors() {
        const playable = ActorContext.playableActors();
        const members = ActorContext.primaryPartyIds();
        return members ? playable.filter(actor => members.has(actor.id)) : playable;
    }

    /**
     * Indique si l'utilisateur courant peut jouer cet acteur : il en est
     * propriétaire et l'acteur porte une main FQ.
     *
     * @param {object} [actor] - L'acteur considéré.
     *
     * @returns {boolean} True si l'acteur est jouable par l'utilisateur courant.
     */
    static isPlayable(actor) {
        return actor?.isOwner === true && !!findStack(actor.id, HAND_TYPE);
    }

    /**
     * Désigne l'acteur de la barre de main active : celui que lisent les
     * affichages hors jeu (jauges du HUD, jetons d'arme). Sans effet sur un jeu
     * en cours, qui impose le sien.
     *
     * @param {?string} actorId - L'id de l'acteur, ou null pour l'oublier.
     *
     * @returns {void}
     */
    static focus(actorId) {
        ActorContext.#focusedId = actorId ?? null;
    }

    /**
     * L'id de l'acteur de la barre de main active, ou null.
     *
     * @returns {?string} L'id mémorisé.
     */
    static get focusedId() {
        return ActorContext.#focusedId;
    }

    /**
     * Indique si c'est à l'utilisateur LOCAL d'agir pour cet acteur : il en est
     * le premier joueur propriétaire connecté, ou il est MJ et aucun joueur
     * connecté ne le possède.
     *
     * Les tours de combat sont vus par tous les clients : sans ce départage, un
     * personnage possédé par deux joueurs verrait ses cartes automatiques
     * rejouées — et leur coût prélevé — une fois par client.
     *
     * @param {object} [actor] - L'acteur pour lequel il faudrait agir.
     *
     * @returns {boolean} True si l'utilisateur local doit agir pour cet acteur.
     */
    static actsLocally(actor) {
        if (actor?.isOwner !== true) {
            return false;
        }
        const player = game.users?.find(u => u.active && !u.isGM && actor.testUserPermission?.(u, "OWNER"));
        return player ? player.id === game.user?.id : game.user?.isGM === true;
    }

    /**
     * Installe un acteur le temps d'un jeu et rend ce que la fonction rend. Le
     * contexte précédent est TOUJOURS restauré, échec compris : un jeu
     * interrompu par une garde ne doit pas laisser derrière lui un acteur qui
     * n'agit plus.
     *
     * Attend la valeur rendue quand c'est une promesse : le pipeline de jeu est
     * asynchrone de bout en bout, et le contexte doit tenir jusqu'à la fin des
     * effets, pas seulement jusqu'au premier `await`.
     *
     * @param {object}   actor - L'acteur qui agit.
     * @param {Function} fn    - Le travail à mener pour cet acteur.
     *
     * @returns {*} Ce que rend `fn` (la promesse résolue si `fn` est asynchrone).
     */
    static async runAs(actor, fn) {
        const previous = ActorContext.#acting;
        ActorContext.#acting = actor ?? previous;
        try {
            return await fn();
        } finally {
            ActorContext.#acting = previous;
        }
    }

    /**
     * Variante SYNCHRONE de {@link ActorContext.runAs}, pour les chemins qui
     * doivent rendre leur valeur sans passer par une promesse — les gardes de
     * formulaire, qui lèvent une `FormError` que le dialogue attrape au retour
     * immédiat du bouton.
     *
     * @param {object}   actor - L'acteur qui agit.
     * @param {Function} fn    - Le travail à mener pour cet acteur.
     *
     * @returns {*} Ce que rend `fn`.
     */
    static runAsSync(actor, fn) {
        const previous = ActorContext.#acting;
        ActorContext.#acting = actor ?? previous;
        try {
            return fn();
        } finally {
            ActorContext.#acting = previous;
        }
    }
}
