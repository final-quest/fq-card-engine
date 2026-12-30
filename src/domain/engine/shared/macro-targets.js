import TokenRef from "./token-ref.js";

/**
 * Les cibles d'une macro d'effet.
 *
 * Une carte peut poser un effet dont un changement `macro.execute` lance une
 * macro du compendium (« Charge », « PushBack »…), et cette macro agit sur LES
 * CIBLES DE LA CARTE : elle y téléporte le lanceur, les repousse, les attire.
 * Or la macro ne voit rien du jeu de la carte. DAE la lance après coup, à la
 * création de l'effet, et ne lui dit que l'effet et son porteur.
 *
 * Elle devinait donc ses cibles : celles de l'utilisateur dont le personnage
 * attitré est le lanceur. Personne ne répond à cette description dès qu'un
 * utilisateur joue un personnage qui n'est pas le sien — un MJ, un joueur qui
 * tient plusieurs mains, un monstre : la macro ne trouvait aucune cible et ne
 * faisait rien, la carte déjà payée.
 *
 * Les cibles sont donc INSCRITES SUR L'EFFET par celui qui le pose, à
 * l'instant où il les connaît ({@link MacroTargets.stamp}), et la macro les y
 * lit ({@link MacroTargets.of}), quel que soit le client qui l'exécute. Elles
 * voyagent par leur référence complète (cf. {@link TokenRef}).
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class MacroTargets {

    /**
     * L'espace des flags de l'effet où vivent les cibles.
     *
     * @type {string}
     */
    static FLAG_SCOPE = "fq-card-engine";

    /**
     * Le flag qui porte les références des cibles.
     *
     * @type {string}
     */
    static FLAG = "targets";

    /**
     * La clé de changement par laquelle un effet lance une macro.
     *
     * @type {string}
     */
    static CHANGE_KEY = "macro.execute";

    /**
     * Inscrit les cibles sur les données d'un effet qui lance une macro. Un
     * effet sans macro n'en a pas l'usage et reste tel quel.
     *
     * Une liste vide est inscrite aussi : « la carte ne visait personne » est
     * une réponse, que la macro ne doit pas remplacer par une supposition.
     *
     * Mute `effectData` sur place, comme le reste de la préparation d'un effet.
     *
     * @param {object}   effectData - Les données de l'effet à créer.
     * @param {object[]} targets    - Les jetons visés par ce qui pose l'effet.
     *
     * @returns {void}
     */
    static stamp(effectData, targets) {
        const changes = effectData?.system?.changes ?? effectData?.changes ?? [];
        if (!changes.some(change => change.key === MacroTargets.CHANGE_KEY)) {
            return;
        }
        const scope = MacroTargets.FLAG_SCOPE;
        effectData.flags = {
            ...effectData.flags,
            [scope]: {
                ...effectData.flags?.[scope],
                [MacroTargets.FLAG]: (targets ?? []).map(target => TokenRef.of(target)).filter(Boolean)
            }
        };
    }

    /**
     * Les cibles d'une macro d'effet, sur la scène affichée par ce client.
     *
     * Un effet posé sans passer par le moteur n'en inscrit aucune : la macro
     * retombe alors sur les cibles de l'utilisateur dont le personnage attitré
     * est le porteur, à défaut sur celles de l'utilisateur courant.
     *
     * @param {?object} lastArg - Le dernier argument que DAE passe à la macro (`efData`, `actorId`).
     *
     * @returns {object[]} Les jetons (placeables) visés, éventuellement aucun.
     */
    static of(lastArg) {
        const refs = lastArg?.efData?.flags?.[MacroTargets.FLAG_SCOPE]?.[MacroTargets.FLAG];
        if (Array.isArray(refs)) {
            return refs.map(ref => TokenRef.resolve(ref)?.object).filter(Boolean);
        }
        const owner = game.users?.find(user => user.character?.id === lastArg?.actorId) ?? game.user;
        return [...(owner?.targets ?? [])];
    }
}
