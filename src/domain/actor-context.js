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
 * Cette lecture n'a de sens que si UN SEUL acteur agit à la fois. Or un jeu
 * dure — le temps des dés, d'un choix de cartes, d'une pose de zone — et un
 * autre peut se présenter entre-temps sur le même client : la carte
 * automatique du tour qui commence, un réactif préparé qui se déclenche, la
 * seconde main de celui qui en tient plusieurs. Les jeux d'acteurs DIFFÉRENTS
 * passent donc l'un après l'autre : le second attend que le premier ait fini
 * ({@link ActorContext.mustWait}). Sans cela, la fin du premier — dégâts à
 * écrire, message, journal du combat — lisait l'acteur du second.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class ActorContext {

    /**
     * Le plus long qu'un jeu attend son tour (ms). Passé ce délai il entre
     * quand même : un jeu qui ne rend jamais la main — un choix abandonné, une
     * promesse perdue — ne doit pas interdire de jouer aux autres acteurs
     * jusqu'au rechargement de la page. Les deux jeux se chevauchent alors,
     * comme avant cette file, et la console le dit.
     *
     * Une résolution ordinaire rend la main en quelques secondes, le temps de
     * ses dés : le délai ne joue que derrière un jeu qui attend le joueur.
     *
     * @type {number}
     */
    static MAX_WAIT_MS = 20000;

    /**
     * Les jeux en cours sur CE client, du plus ancien au plus récent : l'acteur
     * qui agit est celui du dernier. Une liste et non une case — chaque jeu en
     * retire SON entrée en finissant, où qu'elle soit. Avec une case, un jeu
     * « restaurait » en finissant l'acteur qu'il avait trouvé en arrivant :
     * deux jeux qui ne finissaient pas dans l'ordre inverse de leur arrivée
     * laissaient derrière eux un acteur qui n'agissait plus, pour toute la
     * session.
     *
     * `sync` marque un travail synchrone ({@link ActorContext.runAsSync}), que
     * personne n'attend jamais ; `overtaken` un jeu qu'un autre a fini par
     * dépasser ({@link ActorContext.MAX_WAIT_MS}) et qui ne retient plus rien.
     *
     * @type {{actor: object, sync?: boolean, overtaken?: boolean}[]}
     */
    static #scopes = [];

    /**
     * Les jeux qui attendent leur tour, dans l'ordre où ils se sont présentés.
     *
     * @type {{scope: object, admit: Function, timer: *}[]}
     */
    static #waiting = [];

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
        const acting = ActorContext.#scopes.at(-1)?.actor;
        if (acting) {
            return acting;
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
     * Indique si un jeu pour cet acteur devrait ATTENDRE : un autre acteur est
     * en train de jouer sur ce client. Deux jeux du MÊME acteur ne s'attendent
     * jamais — c'est ce qui laisse une carte en jouer une autre (le rejeu d'une
     * carte automatique, une carte proposée puis jouée) sans s'attendre
     * elle-même, et ils lisent de toute façon le même acteur.
     *
     * @param {?object} actor - L'acteur qui voudrait agir.
     *
     * @returns {boolean} True si un jeu pour cet acteur attendrait son tour.
     */
    static mustWait(actor) {
        return !!actor && ActorContext.#scopes.some(scope =>
            !scope.sync && !scope.overtaken && !ActorContext.#sameActor(scope.actor, actor));
    }

    /**
     * Installe un acteur le temps d'un jeu et rend ce que la fonction rend. Son
     * entrée est TOUJOURS retirée à la fin, échec compris : un jeu interrompu
     * par une garde ne doit pas laisser derrière lui un acteur qui n'agit plus.
     *
     * Attend la valeur rendue quand c'est une promesse : le pipeline de jeu est
     * asynchrone de bout en bout, et le contexte doit tenir jusqu'à la fin des
     * effets, pas seulement jusqu'au premier `await`.
     *
     * Si un AUTRE acteur est en train de jouer, le travail attend qu'il ait
     * fini (cf. {@link ActorContext.mustWait}) — au plus
     * {@link ActorContext.MAX_WAIT_MS}. Sinon il démarre sur-le-champ, dans le
     * même tour d'exécution que l'appel, comme il l'a toujours fait.
     *
     * Sans acteur, rien n'est installé : le travail se mène dans le contexte
     * courant.
     *
     * @param {object}   actor - L'acteur qui agit.
     * @param {Function} fn    - Le travail à mener pour cet acteur.
     *
     * @returns {*} Ce que rend `fn` (la promesse résolue si `fn` est asynchrone).
     */
    static async runAs(actor, fn) {
        if (!actor) {
            return await fn();
        }
        const scope = {actor};
        if (ActorContext.mustWait(actor)) {
            await ActorContext.#waitTurn(scope);
        } else {
            ActorContext.#scopes.push(scope);
        }
        try {
            return await fn();
        } finally {
            ActorContext.#leave(scope);
        }
    }

    /**
     * Variante SYNCHRONE de {@link ActorContext.runAs}, pour les chemins qui
     * doivent rendre leur valeur sans passer par une promesse — les gardes de
     * formulaire, qui lèvent une `FormError` que le dialogue attrape au retour
     * immédiat du bouton.
     *
     * N'attend jamais : rien ne peut s'intercaler dans un travail synchrone, et
     * l'acteur d'un jeu en cours retrouve sa place dès qu'il est fini.
     *
     * @param {object}   actor - L'acteur qui agit.
     * @param {Function} fn    - Le travail à mener pour cet acteur.
     *
     * @returns {*} Ce que rend `fn`.
     */
    static runAsSync(actor, fn) {
        if (!actor) {
            return fn();
        }
        const scope = {actor, sync: true};
        ActorContext.#scopes.push(scope);
        try {
            return fn();
        } finally {
            ActorContext.#remove(scope);
        }
    }

    /**
     * Indique si deux acteurs n'en font qu'un : le même objet, ou le même id —
     * une main désigne son porteur par son id, et c'est elle qui fait foi.
     *
     * @param {?object} a - Un acteur.
     * @param {?object} b - Un autre.
     *
     * @returns {boolean} True s'il s'agit du même acteur.
     */
    static #sameActor(a, b) {
        return a === b || (a?.id != null && a.id === b?.id);
    }

    /**
     * Met un jeu en attente de son tour. Son entrée est installée par celui qui
     * lui cède la place ({@link ActorContext.#admit}), dans le même tour
     * d'exécution : personne ne peut se glisser entre la sortie de l'un et
     * l'entrée de l'autre.
     *
     * @param {object} scope - L'entrée du jeu qui attend.
     *
     * @returns {Promise<void>} Résolue quand c'est à lui.
     */
    static #waitTurn(scope) {
        return new Promise(admit => {
            const waiter = {scope, admit, timer: null};
            waiter.timer = setTimeout(() => ActorContext.#overtake(waiter), ActorContext.MAX_WAIT_MS);
            ActorContext.#waiting.push(waiter);
        });
    }

    /**
     * Fait entrer un jeu qui attendait.
     *
     * @param {object} waiter - Le jeu en attente.
     *
     * @returns {void}
     */
    static #admit(waiter) {
        clearTimeout(waiter.timer);
        ActorContext.#scopes.push(waiter.scope);
        waiter.admit();
    }

    /**
     * Fait entrer, dans l'ordre d'arrivée, ceux qui n'ont plus à attendre : le
     * premier de la file, puis ceux du même acteur qui le suivent.
     *
     * @returns {void}
     */
    static #admitWaiting() {
        while (ActorContext.#waiting.length && !ActorContext.mustWait(ActorContext.#waiting[0].scope.actor)) {
            ActorContext.#admit(ActorContext.#waiting.shift());
        }
    }

    /**
     * Retire l'entrée d'un jeu, où qu'elle soit dans la liste.
     *
     * @param {object} scope - L'entrée à retirer.
     *
     * @returns {void}
     */
    static #remove(scope) {
        const index = ActorContext.#scopes.indexOf(scope);
        if (index >= 0) {
            ActorContext.#scopes.splice(index, 1);
        }
    }

    /**
     * Clôt un jeu : retire son entrée et cède la place à ceux qui attendaient.
     *
     * @param {object} scope - L'entrée du jeu qui finit.
     *
     * @returns {void}
     */
    static #leave(scope) {
        ActorContext.#remove(scope);
        ActorContext.#admitWaiting();
    }

    /**
     * Fait entrer un jeu qui a trop attendu. Les jeux qui le retenaient restent
     * en cours — s'ils reprennent, ils retrouveront leur acteur une fois
     * celui-ci fini — mais ne retiennent plus personne : un jeu perdu ne coûte
     * ce délai qu'une fois.
     *
     * @param {object} waiter - Le jeu en attente.
     *
     * @returns {void}
     */
    static #overtake(waiter) {
        const index = ActorContext.#waiting.indexOf(waiter);
        if (index < 0) {
            return;
        }
        const blocking = ActorContext.#scopes.filter(scope =>
            !scope.sync && !scope.overtaken && !ActorContext.#sameActor(scope.actor, waiter.scope.actor));
        blocking.forEach(scope => {
            scope.overtaken = true;
        });
        console.warn(`fq-card-engine | Le jeu de ${waiter.scope.actor?.name ?? "?"} n'attend plus : `
            + `celui de ${blocking.map(scope => scope.actor?.name ?? "?").join(", ")} n'a pas rendu la main `
            + `en ${ActorContext.MAX_WAIT_MS / 1000} s.`);
        ActorContext.#waiting.splice(index, 1);
        ActorContext.#admit(waiter);
        ActorContext.#admitWaiting();
    }
}
