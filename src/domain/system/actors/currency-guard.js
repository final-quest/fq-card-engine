import Constants from "../../constants.js";

/**
 * Garde-fou sur la bourse (`system.currency`) des joueurs aux droits limités.
 *
 * Le mode « jeu » verrouillé par {@link lockPlayMode} ne suffit pas : dnd5e
 * marque les champs de monnaie et le bouton du gestionnaire de monnaie de la
 * classe `always-interactive`, que son propre verrouillage de formulaire
 * (`_disableFields`) saute délibérément. Un joueur limité garde donc, en mode
 * jeu, la saisie libre de son or et l'accès aux conversions et transferts.
 *
 * Deux verrous, tous deux réservés aux non-MJ sous « Limitation des droits du
 * joueur » :
 *  - {@link CurrencyGuard.lockFields} passe les champs en lecture seule et
 *    retire le bouton du gestionnaire de monnaie au rendu d'une feuille ;
 *  - {@link CurrencyGuard.blockUpdate} refuse toute écriture sur la bourse,
 *    d'où qu'elle vienne — champ déverrouillé aux outils de développement,
 *    gestionnaire de monnaie ouvert depuis une autre fenêtre, macro.
 *
 * Le second est le verrou réel : il tourne sur le client du joueur, comme le
 * reste des limitations du module, et couvre les chemins que le premier ne voit
 * pas. La bourse d'un conteneur relève des mêmes règles que celle de l'acteur,
 * d'où le branchement du garde sur les deux documents (cf. `dnd5e.hook.js`).
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class CurrencyGuard {

    /** Chemin de la bourse dans les données d'un acteur ou d'un conteneur. */
    static CURRENCY_PATH = "system.currency";

    /** Champs de monnaie du gabarit `inventory.hbs` de dnd5e. */
    static FIELD_SELECTOR = "input[name^='system.currency.']";

    /** Bouton d'ouverture du gestionnaire de monnaie (conversion, transfert). */
    static MANAGER_SELECTOR = ".currency [data-action='currency']";

    /**
     * Passe les champs de monnaie d'une feuille en lecture seule et retire le
     * bouton du gestionnaire de monnaie.
     *
     * Branché sur le rendu des feuilles d'acteur et d'objet : le rendu partiel
     * d'une partie de feuille repasse par là, le verrou se repose donc à chaque
     * reconstruction de l'onglet inventaire.
     *
     * @param {Application}  _app    La feuille rendue, non lue ici.
     * @param {HTMLElement}  element La racine du rendu.
     *
     * @returns {void}
     */
    static lockFields(_app, element) {
        if (!Constants.isPlayerRightsLimited) return;

        for (const input of element?.querySelectorAll?.(CurrencyGuard.FIELD_SELECTOR) ?? []) {
            input.readOnly = true;
            // Le noyau localise `data-tooltip` à l'affichage : la clé suffit ici.
            input.dataset.tooltip = "FQCARDENGINE.CurrencyLocked";
        }
        for (const button of element?.querySelectorAll?.(CurrencyGuard.MANAGER_SELECTOR) ?? []) {
            button.remove();
        }
    }

    /**
     * Refuse une mise à jour qui touche la bourse.
     *
     * Branché sur `preUpdateActor` et `preUpdateItem`, qui ne se jouent que sur
     * le client à l'origine de l'écriture : un don du MJ ou le transfert décidé
     * par un autre joueur passent sans être inquiétés.
     *
     * @param {Document} _document Le document mis à jour, non lu ici.
     * @param {object}   changes   Les modifications demandées.
     *
     * @returns {boolean|undefined} False pour annuler la mise à jour, sinon rien.
     */
    static blockUpdate(_document, changes) {
        if (!Constants.isPlayerRightsLimited) return;
        if (!CurrencyGuard.touchesCurrency(changes)) return;

        ui.notifications.warn(game.i18n.localize("FQCARDENGINE.CurrencyLocked"));
        return false;
    }

    /**
     * Indique si une mise à jour touche la bourse.
     *
     * Les deux écritures de Foundry sont acceptées, et toutes deux circulent :
     * la feuille soumet des clés aplaties (`"system.currency.gp"`), le
     * gestionnaire de monnaie un objet imbriqué. La descente s'arrête dès qu'une
     * branche ne peut plus mener à la bourse.
     *
     * @param {object} changes  Les modifications demandées.
     * @param {string} [prefix] Le chemin déjà parcouru, pour la récursion.
     *
     * @returns {boolean} True si la bourse est touchée.
     */
    static touchesCurrency(changes, prefix = "") {
        if (!changes || (typeof changes !== "object")) return false;

        return Object.entries(changes).some(([key, value]) => {
            const path = prefix ? `${prefix}.${key}` : key;
            if ((path === CurrencyGuard.CURRENCY_PATH)
                || path.startsWith(`${CurrencyGuard.CURRENCY_PATH}.`)) return true;
            return CurrencyGuard.CURRENCY_PATH.startsWith(`${path}.`)
                && CurrencyGuard.touchesCurrency(value, path);
        });
    }
}
