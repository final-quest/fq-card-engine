import SerialUtils from "../../../core/utils/serial.utils.js";

/**
 * L'écriture des journaux d'un combat.
 *
 * Le combat tient dans ses flags deux journaux — les cartes jouées
 * (`flags.fq.logs`) et les défausses (`flags.fq.discards`) —, chacun un
 * TABLEAU. Foundry ne sait pas ajouter à un tableau : y poser une entrée, c'est
 * le recopier, y ajouter la sienne et réécrire le tout.
 *
 * Ces écritures partaient sans être attendues. Deux d'entre elles assez
 * rapprochées lisaient donc le MÊME tableau — celui d'avant la première —, et
 * la seconde effaçait en réécrivant ce que la première venait d'ajouter : une
 * carte jouée disparaissait du journal, et avec elle ce que lisent les
 * conditions de carte (« la dernière carte jouée ») et les statistiques.
 *
 * Elles passent maintenant l'une après l'autre : chacune attend que la
 * précédente soit ARRIVÉE avant de relire le tableau, et celui qui l'a
 * demandée peut attendre qu'elle soit écrite ({@link CombatJournal.append}).
 *
 * La forme des journaux ne change pas. Elle est lue telle quelle par les
 * modules voisins et par des scripts de cartes déjà distribués, qui parcourent
 * `game.combat.flags.fq.logs` comme un tableau.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class CombatJournal {

    /**
     * L'espace des flags du combat où vivent les journaux.
     *
     * @type {string}
     */
    static FLAG_SCOPE = "fq";

    /**
     * Ajoute une entrée à un journal du combat.
     *
     * Sans écriture en cours pour ce combat, celle-ci part sur-le-champ, dans
     * le même tour d'exécution que l'appel. Sinon elle attend son tour, et relit
     * alors le journal tel que la précédente l'a laissé (cf.
     * {@link SerialUtils.run}).
     *
     * L'entrée est celle qu'on lui donne : c'est à l'appelant d'y inscrire le
     * round et le tour du moment où la chose est arrivée, pas de celui où elle
     * finit par s'écrire.
     *
     * @param {object} combat - Le combat.
     * @param {string} name   - Le journal (`logs`, `discards`).
     * @param {object} entry  - L'entrée à ajouter.
     *
     * @returns {Promise<void>} Résolue quand l'entrée est écrite ; rejetée si
     *          l'écriture est refusée — sans retenir les suivantes.
     */
    static append(combat, name, entry) {
        return SerialUtils.run(combat, () => CombatJournal.#write(combat, name, entry));
    }

    /**
     * Écrit une entrée en queue d'un journal, et attend qu'elle soit arrivée.
     *
     * Copie du tableau : celui des flags est la référence vivante du document,
     * et y pousser avant l'`update` ferait conclure à Foundry que rien n'a
     * changé — l'entrée ne serait ni persistée ni diffusée.
     *
     * @param {object} combat - Le combat.
     * @param {string} name   - Le journal.
     * @param {object} entry  - L'entrée à ajouter.
     *
     * @returns {Promise<void>}
     */
    static async #write(combat, name, entry) {
        const entries = [...(combat.flags?.[CombatJournal.FLAG_SCOPE]?.[name] ?? []), entry];
        await combat.update({[`flags.${CombatJournal.FLAG_SCOPE}`]: {[name]: entries}});
    }
}
