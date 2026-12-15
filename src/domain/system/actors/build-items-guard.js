import Constants from "../../constants.js";

/**
 * Garde-fou sur les objets qui définissent l'identité du personnage — espèce et
 * historique — pour les joueurs aux droits limités.
 *
 * Le mode « jeu » verrouillé retire bien le bouton de suppression de ces deux
 * pastilles, mais dnd5e laisse deux portes ouvertes à leur propriétaire, toutes
 * deux conditionnées au seul droit sur le document et jamais au mode de la
 * feuille :
 *  - la pastille vide « Ajouter une espèce / un historique », dont l'action
 *    `findItem` ouvre le navigateur de compendiums puis crée l'objet choisi ;
 *  - le dépôt d'un objet sur la feuille, qui remplace l'espèce ou l'historique
 *    en place.
 *
 * Les deux débouchent sur `_onDropCreateItems`, donc sur le hook
 * `dnd5e.dropCreateItems` : {@link BuildItemsGuard.blockCreation} les ferme
 * toutes les deux d'un seul verrou. {@link BuildItemsGuard.blockDeletion}
 * complète en interdisant le retrait, que le menu contextuel épuré ne propose
 * déjà plus.
 *
 * La MODIFICATION de l'objet lui-même relève d'ailleurs : son formulaire est
 * verrouillé en mode jeu comme toutes les feuilles d'objet (cf.
 * `lockItemSheetPlayMode`).
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class BuildItemsGuard {

    /**
     * Types d'objet verrouillés : l'espèce — `race`, son identifiant de toujours
     * côté système — et l'historique.
     *
     * @type {string[]}
     */
    static LOCKED_TYPES = Object.freeze(["race", "background"]);

    /**
     * Indique si un objet définit l'identité du personnage.
     *
     * @param {Item} item - L'objet à tester.
     *
     * @returns {boolean} True si son type est verrouillé.
     */
    static isLocked(item) {
        return BuildItemsGuard.LOCKED_TYPES.includes(item?.type);
    }

    /**
     * Retire des objets à créer l'espèce et l'historique.
     *
     * Le tableau est modifié SUR PLACE : dnd5e poursuit la création avec cette
     * même référence après l'appel de son hook. Un dépôt qui ne portait que des
     * objets verrouillés n'a plus rien à créer, et la création est alors annulée
     * pour de bon.
     *
     * Branché sur `dnd5e.dropCreateItems`.
     *
     * @param {object} _sheet - La feuille à l'origine du dépôt, non lue ici.
     * @param {Item[]} items  - Les objets à créer, filtrés sur place.
     *
     * @returns {boolean|undefined} False s'il ne reste rien à créer, sinon rien.
     */
    static blockCreation(_sheet, items) {
        if (!Constants.isPlayerRightsLimited) return;
        if (!items?.some?.(BuildItemsGuard.isLocked)) return;

        for (let i = items.length - 1; i >= 0; i--) {
            if (BuildItemsGuard.isLocked(items[i])) items.splice(i, 1);
        }
        ui.notifications.warn(game.i18n.localize("FQCARDENGINE.BuildItemsLocked"));
        return items.length ? undefined : false;
    }

    /**
     * Refuse la suppression de l'espèce ou de l'historique.
     *
     * Branché sur `preDeleteItem`, qui ne se joue que sur le client à l'origine
     * de la suppression : le MJ retire ce qu'il veut.
     *
     * @param {Item} item - L'objet sur le point d'être supprimé.
     *
     * @returns {boolean|undefined} False pour annuler la suppression, sinon rien.
     */
    static blockDeletion(item) {
        if (!Constants.isPlayerRightsLimited) return;
        if (!BuildItemsGuard.isLocked(item)) return;

        ui.notifications.warn(game.i18n.localize("FQCARDENGINE.BuildItemsLocked"));
        return false;
    }
}
