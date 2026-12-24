/**
 * Écritures en série, sans logique métier FQ.
 *
 * Une écriture Foundry n'est pas instantanée : elle part au serveur, et le
 * document ne porte la nouvelle valeur qu'à son retour. Deux écritures qui
 * CALCULENT leur valeur d'après le document — « les points de vie moins 5 »,
 * « le journal plus une entrée » — et qui se suivent de trop près lisent donc
 * la même valeur de départ : la seconde efface la première en s'écrivant.
 *
 * {@link SerialUtils.run} les fait passer l'une après l'autre pour un même
 * document : chacune ne lit qu'une fois la précédente arrivée.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class SerialUtils {

    /**
     * Le dernier travail demandé pour chaque document, tant qu'il n'est pas
     * fini. Les documents sans travail en cours n'y figurent pas, et un
     * document oublié du monde l'est d'ici aussi.
     *
     * @type {WeakMap<object, Promise<void>>}
     */
    static #pending = new WeakMap();

    /**
     * Mène un travail d'écriture sur un document, à son tour.
     *
     * Sans travail en cours pour ce document, celui-ci démarre sur-le-champ,
     * dans le même tour d'exécution que l'appel. Sinon il attend la fin du
     * précédent — son échec compris : un travail qui échoue ne condamne pas
     * ceux qui le suivent.
     *
     * Le travail doit LIRE le document en son sein, et non avant l'appel :
     * c'est tout l'intérêt d'attendre.
     *
     * @param {object}   owner - Le document écrit (acteur, combat…).
     * @param {Function} work  - Le travail ; ce qu'il rend est attendu.
     *
     * @returns {Promise<*>} Ce que rend `work` ; rejetée s'il échoue.
     */
    static run(owner, work) {
        const previous = SerialUtils.#pending.get(owner);
        const done = previous ? previous.then(() => work()) : SerialUtils.#start(work);
        // La file ne retient que « le précédent est fini », jamais son échec.
        const settled = done.then(() => {}, () => {});
        SerialUtils.#pending.set(owner, settled);
        settled.then(() => {
            if (SerialUtils.#pending.get(owner) === settled) {
                SerialUtils.#pending.delete(owner);
            }
        });
        return done;
    }

    /**
     * Démarre un travail sur-le-champ et en rend la promesse, qu'il soit
     * synchrone, asynchrone, ou qu'il lève avant son premier `await`.
     *
     * @param {Function} work - Le travail.
     *
     * @returns {Promise<*>} Ce que rend `work`.
     */
    static async #start(work) {
        return await work();
    }
}
