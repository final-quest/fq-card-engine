/**
 * La référence d'un combat qui traverse le réseau.
 *
 * `game.combat` n'est pas « le combat en cours » : c'est celui que CE client
 * affiche, et Foundry le choisit d'après la scène affichée. Le journal du
 * combat, lui, est écrit par le MJ — et un MJ parti préparer la salle suivante
 * n'affiche plus le combat des joueurs. Les cartes jouées et les défausses
 * n'étaient alors consignées nulle part, ou dans le combat d'une autre scène,
 * sans un mot.
 *
 * Celui qui joue dit donc au MJ DANS QUEL combat il joue
 * ({@link CombatRef.current}), et le MJ écrit dans celui-là sans regarder ce
 * qu'il affiche ({@link CombatRef.resolve}). C'est le pendant, pour le combat,
 * de `TokenRef` pour les jetons.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class CombatRef {

    /**
     * La référence du combat où joue ce client, à transmettre au MJ.
     *
     * @returns {?string} L'id du combat affiché par ce client, null hors combat.
     */
    static current() {
        return game.combat?.id ?? null;
    }

    /**
     * Le combat que désigne une référence, quel que soit celui que ce client
     * affiche.
     *
     * Trois cas, qu'il ne faut pas confondre :
     * - un id : ce combat-là, ou rien s'il n'existe plus — jamais celui d'une
     *   autre scène à sa place ;
     * - `null` : celui qui joue n'est dans aucun combat, il n'y a rien à écrire ;
     * - aucune référence (`undefined`) : un appelant d'avant cette convention,
     *   une macro ou un autre module — le combat affiché, comme avant.
     *
     * @param {?string} [ref] - L'id du combat, null hors combat ; omis par un ancien appelant.
     *
     * @returns {?object} Le combat, ou null.
     */
    static resolve(ref) {
        if (ref === undefined) {
            return game.combat ?? null;
        }
        return (ref && game.combats?.get(ref)) || null;
    }
}
