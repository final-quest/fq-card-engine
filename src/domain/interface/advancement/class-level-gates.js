/**
 * Les PRÉALABLES d'un niveau de classe : ce qu'un personnage doit faire AVANT
 * qu'une classe n'arrive ou ne monte sur sa fiche.
 *
 * Le moteur n'en a aucun à lui. C'est le point d'extension des modules de
 * contenu dont une classe a une règle propre à mener avant l'assistant
 * d'avancement — les boosters de l'Aventurier et de l'Arpenteur, dans FQ Card
 * Engine Extended : le module inscrit sa fonction, et la montée de niveau du
 * moteur (`LevelUp`) comme les modules qui mènent leur propre assistant
 * (`FqCardEngineModule.passClassLevelGates`, FQ Arcades) passent par là.
 *
 * Un hook de Foundry ne conviendrait pas : il n'attend pas ses écouteurs, et
 * un préalable ouvre une fenêtre dont il faut attendre le choix.
 */
export default class ClassLevelGates {

    /** Les préalables inscrits, dans l'ordre de leur inscription. */
    static #gates = new Set();

    /**
     * Inscrit un préalable.
     *
     * @param {function(object, object, number): (boolean|Promise<boolean>)} gate
     *        Reçoit le personnage, la classe (entrée de compendium quand elle est
     *        prise, objet de la fiche quand elle monte) et le niveau de CLASSE
     *        qu'il s'apprête à atteindre. Rend false pour retenir le niveau —
     *        le joueur a renoncé — ; toute autre valeur le laisse passer. Une
     *        classe qui ne le regarde pas se laisse passer sans rien faire.
     *
     * @returns {function(): void} De quoi le désinscrire.
     */
    static register(gate) {
        if (typeof gate !== "function") {
            throw new TypeError("ClassLevelGates.register attend une fonction");
        }
        ClassLevelGates.#gates.add(gate);
        return () => {
            ClassLevelGates.#gates.delete(gate);
        };
    }

    /**
     * Fait passer un personnage par tous les préalables d'un niveau de classe,
     * l'un après l'autre. Le premier qui retient le niveau arrête tout : les
     * suivants ne sont pas menés.
     *
     * À mener chez un propriétaire du personnage, AVANT l'assistant
     * d'avancement. Un préalable qui casse laisse remonter son erreur : le
     * niveau ne se prend pas à moitié.
     *
     * @param {object} actor     - Le personnage.
     * @param {object} classItem - La classe qu'il prend ou qu'il monte.
     * @param {number} level     - Le niveau de classe qu'il s'apprête à atteindre.
     *
     * @returns {Promise<boolean>} False si un préalable retient le niveau ;
     *          true sinon — tous passés, ou aucun inscrit.
     */
    static async pass(actor, classItem, level) {
        for (const gate of ClassLevelGates.#gates) {
            if (await gate(actor, classItem, level) === false) {
                return false;
            }
        }
        return true;
    }
}
