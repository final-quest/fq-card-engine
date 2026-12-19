/**
 * Mémo attaché à une ACTIVITÉ dnd5e : ce que le moteur pose à l'usage
 * (`preUseActivity`) et relit au jet de dés (`rollDamageV2`) — la sélection de
 * cibles figée, le contexte d'une attaque d'opportunité.
 *
 * L'indexation ne peut PAS se faire par identité d'objet. dnd5e ne livre pas la
 * même instance aux deux bouts de la chaîne : `Activity#use` travaille sur une
 * activité d'un CLONE de l'objet (« Create an item clone to work with ») et c'est
 * ce clone que reçoit `preUseActivity`, alors que le jet qui suit repart de
 * l'activité EMBARQUÉE. Une `WeakMap` indexée par l'activité elle-même ne
 * retrouvait donc plus rien : la sélection figée retombait silencieusement sur la
 * sélection vivante, et l'attaque d'opportunité redevenait payante.
 *
 * La clé est l'UUID de l'activité, que le clonage conserve (`clone({keepId: true})`)
 * et qui distingue deux jetons NON LIÉS d'un même acteur — contrairement à
 * l'identifiant relatif, qu'une horde de squelettes partage. Une activité sans
 * UUID — un objet réduit, comme en test — retombe sur son identité d'objet, dans
 * une `WeakMap` qui n'empêche pas sa collecte.
 *
 * Une entrée se CONSOMME : lue une fois, puis oubliée. Un usage abandonné avant
 * tout jet laisse la sienne derrière lui, jusqu'à ce que l'usage suivant de la
 * même activité la remplace — l'entrée est écrasée, jamais empilée.
 */
export default class ActivityMemo {

    /**
     * Entrées des activités identifiables, indexées par UUID.
     * @type {Map<string, *>}
     */
    #byUuid = new Map();

    /**
     * Entrées des activités sans UUID, indexées par identité d'objet.
     * @type {WeakMap<object, *>}
     */
    #byActivity = new WeakMap();

    /**
     * Le registre qui porte les entrées de cette activité.
     *
     * @param {object} activity - L'activité dnd5e.
     *
     * @returns {Map<string, *>|WeakMap<object, *>} Le registre à interroger.
     */
    #store(activity) {
        return activity?.uuid ? this.#byUuid : this.#byActivity;
    }

    /**
     * La clé de cette activité dans son registre.
     *
     * @param {object} activity - L'activité dnd5e.
     *
     * @returns {string|object} L'UUID de l'activité, ou l'activité elle-même.
     */
    #key(activity) {
        return activity?.uuid ?? activity;
    }

    /**
     * Mémorise une valeur pour une activité, en remplaçant celle qui s'y trouvait.
     *
     * @param {object} activity - L'activité dnd5e.
     * @param {*}      value    - La valeur à mémoriser.
     *
     * @returns {void}
     */
    remember(activity, value) {
        if (!activity) {
            return;
        }
        this.#store(activity).set(this.#key(activity), value);
    }

    /**
     * Une valeur est-elle mémorisée pour cette activité ?
     *
     * @param {object} activity - L'activité dnd5e.
     *
     * @returns {boolean} `true` si l'activité porte une entrée.
     */
    has(activity) {
        return Boolean(activity) && this.#store(activity).has(this.#key(activity));
    }

    /**
     * Rend la valeur mémorisée pour une activité et l'oublie aussitôt.
     *
     * @param {object} activity - L'activité dnd5e.
     *
     * @returns {*} La valeur mémorisée, ou `null` si l'activité n'en porte aucune.
     */
    consume(activity) {
        if (!this.has(activity)) {
            return null;
        }
        const store = this.#store(activity);
        const key = this.#key(activity);
        const value = store.get(key);
        store.delete(key);
        return value;
    }
}
