/**
 * La référence d'un jeton qui traverse le réseau.
 *
 * Ce qu'une carte fait à une cible — points de vie, effets posés ou retirés —
 * est écrit par le MJ, la cible pouvant appartenir à un autre joueur. Le client
 * qui joue lui dit donc QUEL jeton est visé, et un id de jeton seul ne le dit
 * pas : il ne vaut que dans une scène. Le MJ le cherchait dans la scène qu'il
 * AFFICHE, et un MJ parti préparer la salle suivante n'y trouvait rien — le
 * coup n'était écrit nulle part, sans un mot.
 *
 * La référence est donc l'UUID du jeton (`Scene.<scène>.Token.<jeton>`), qui
 * porte sa scène : celui qui joue la construit chez lui, où le jeton est sous
 * ses yeux ({@link TokenRef.of}), et le MJ la résout sans regarder ce qu'il
 * affiche ({@link TokenRef.resolve}). Même convention que les FX
 * (`Fx.broadcastBlink`), pour qui l'uuid est déjà « la seule forme d'un token
 * qui traverse le réseau ».
 *
 * Un id nu reste accepté, résolu comme avant dans la scène affichée : une
 * macro ou un module qui appelle encore ces commandes avec un simple id n'est
 * pas cassé.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class TokenRef {

    /**
     * La référence d'un jeton, à transmettre au MJ.
     *
     * Un jeton (placeable ou document) donne son propre uuid, qui ne dépend de
     * rien d'autre. Un ID est cherché dans la scène donnée — celle que
     * l'appelant affiche, à défaut d'une scène figée plus tôt : les résultats
     * d'un jet ne retiennent que l'id de leur cible, et la scène affichée peut
     * avoir changé pendant que le résultat s'animait.
     *
     * Ce qui ne se résout pas est rendu tel quel : un id nu vaut mieux que
     * rien, le MJ le cherchera comme avant.
     *
     * @param {object|string|null} token   - Le jeton (placeable ou document), ou son id.
     * @param {?object}            [scene] - La scène où chercher un id ; la scène affichée par défaut.
     *
     * @returns {?string} L'uuid du jeton, à défaut son id, null sans jeton.
     */
    static of(token, scene = game.canvas?.scene) {
        if (!token) {
            return null;
        }
        if (typeof token !== "string") {
            return (token.document ?? token).uuid ?? token.id ?? null;
        }
        if (TokenRef.#isUuid(token)) {
            return token;
        }
        return scene?.tokens?.get?.(token)?.uuid ?? token;
    }

    /**
     * Le document de jeton que désigne une référence, quelle que soit la scène
     * affichée par ce client.
     *
     * @param {?string} ref - L'uuid du jeton, ou son id nu (cherché dans la scène affichée).
     *
     * @returns {?object} Le document de jeton, ou null s'il n'existe plus.
     */
    static resolve(ref) {
        if (!ref || typeof ref !== "string") {
            return null;
        }
        if (TokenRef.#isUuid(ref)) {
            return fromUuidSync(ref) ?? null;
        }
        const viewed = game.canvas?.tokens?.get(ref);
        return viewed ? (viewed.document ?? viewed) : null;
    }

    /**
     * L'acteur du jeton que désigne une référence — l'acteur PROPRE d'un jeton
     * non lié, pas celui de son modèle.
     *
     * @param {?string} ref - L'uuid du jeton, ou son id nu.
     *
     * @returns {?object} L'acteur du jeton, ou null.
     */
    static actorOf(ref) {
        return TokenRef.resolve(ref)?.actor ?? null;
    }

    /**
     * Indique si une référence est un uuid : un id de jeton ne porte jamais de
     * point, un uuid en porte toujours.
     *
     * @param {string} ref - La référence.
     *
     * @returns {boolean} True pour un uuid.
     */
    static #isUuid(ref) {
        return ref.includes(".");
    }
}
