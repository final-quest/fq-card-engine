/**
 * Ce que l'affichage lit d'un combat DÉMARRÉ : à qui est le tour, et qui y est
 * engagé. Un combat que personne n'a encore lancé ne dit rien — ni tour, ni
 * combattants — et l'affichage se tient alors comme hors combat.
 *
 * À défaut de combat donné, c'est celui que CE client regarde (`game.combat`)
 * qui est lu : Foundry le choisit d'après la scène affichée.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class CombatView {

    /**
     * L'identifiant de l'acteur dont c'est le tour.
     *
     * @param {object} [combat] - Le combat ; à défaut, celui que l'utilisateur regarde.
     *
     * @returns {?string} L'identifiant, ou null hors combat.
     */
    static turnActorId(combat = game.combat) {
        return combat?.started ? (combat.combatant?.actor?.id ?? null) : null;
    }

    /**
     * Les acteurs engagés dans le combat, par identifiant et sans doublon : un
     * acteur qui y tient plusieurs jetons n'y figure qu'une fois, et un
     * combattant sans acteur — jeton supprimé — n'y figure pas.
     *
     * @param {object} [combat] - Le combat ; à défaut, celui que l'utilisateur regarde.
     *
     * @returns {?Map<string, object>} Les acteurs par identifiant, ou null hors combat.
     */
    static fighters(combat = game.combat) {
        if (!combat?.started) {
            return null;
        }
        const fighters = new Map();
        for (const combatant of combat.combatants ?? []) {
            if (combatant?.actor?.id) {
                fighters.set(combatant.actor.id, combatant.actor);
            }
        }
        return fighters;
    }
}
