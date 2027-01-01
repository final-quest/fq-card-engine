import Constants from "../constants.js";
import WeaponDamage from "../engine/roll/weapon-damage.js";
import ResourceHandler from "../engine/shared/resource-handler.js";
import {MISSING_COST_KEYS} from "../engine/shared/card-affordability.js";
import {WEAPON_TOKENS} from "../weapon-tokens.js";
import {fqCostEntries} from "./sheet/actor/fq-cost-column.js";
import SpellbookWindow from "./window/spellbook-window.js";

/**
 * Les gestes de jeu d'un joueur qui ne passent pas par une carte : attaquer à
 * l'arme, reprendre son souffle, terminer son tour, ouvrir sa fiche.
 *
 * Source unique de ces gestes : les macros du compendium (par la façade
 * `FqCardEngineModule`) et la barre d'actions (`ActionBar`) appellent les
 * mêmes méthodes. Chaque geste qui peut être refusé expose aussi son MOTIF de
 * refus, rendu en silence : de quoi griser un bouton avant le clic, avec les
 * mots que le geste aurait publiés.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class PlayerActions {

    /**
     * Le personnage sur lequel agit un geste, à défaut de barre de main pour le
     * désigner : en combat, le combattant dont c'est le tour s'il appartient à
     * l'utilisateur ; hors combat seulement, le personnage courant — la barre
     * sélectionnée, ou à défaut le personnage attitré de l'utilisateur, dernier
     * endroit où `game.user.character` garde un sens.
     *
     * Avertit et ne retourne rien quand aucun personnage ne convient : les
     * macros n'ont pas d'autre moyen de le dire.
     *
     * @param {object}  [options]              - Les options de résolution.
     * @param {boolean} [options.silent=false] - Ne publie aucun avertissement.
     *
     * @returns {object|undefined} Le personnage visé, ou rien.
     */
    static actor({silent = false} = {}) {
        const {actor, refusal} = PlayerActions.#resolveActor();
        if (refusal && !silent) {
            ui.notifications.warn(game.i18n.localize(refusal));
        }
        return actor;
    }

    /**
     * Résout le personnage visé, ou la clé du motif qui l'en empêche.
     *
     * @returns {{actor: (object|undefined), refusal: (string|undefined)}} L'un ou l'autre.
     */
    static #resolveActor() {
        if (game.combat?.started) {
            const combatant = game.combat.combatant?.actor;
            return combatant?.isOwner
                ? {actor: combatant}
                : {refusal: "FQCARDENGINE.WarningNoOwnedActorInTurn"};
        }
        const actor = Constants.actorCurrent ?? game.user?.character;
        return actor?.isOwner === true
            ? {actor}
            : {refusal: "FQCARDENGINE.WarningNoPlayableActor"};
    }

    /**
     * Le combattant dont c'est le tour, dans un combat démarré.
     *
     * @returns {object|undefined} L'acteur du tour, ou rien hors combat démarré.
     */
    static turnActor() {
        return game.combat?.started ? game.combat.combatant?.actor : undefined;
    }

    /**
     * Attaque avec la première arme équipée du type demandé (`@wpnM` mêlée /
     * `@wpnR` distance). Sans acteur donné, c'est le combattant courant qui
     * frappe ; il doit appartenir à l'utilisateur. La validation « à son tour »
     * et l'avertissement d'arme manquante restent ceux de
     * `WeaponDamage.useFirstEquippedWeapon`.
     *
     * @param {string} weaponToken - Le jeton d'arme (clé de `WEAPON_TOKENS`).
     * @param {object} [actor]     - L'acteur qui frappe ; à défaut, le combattant courant.
     *
     * @returns {(Promise|void)} La promesse d'usage de l'arme, ou rien si le geste est refusé.
     */
    static attack(weaponToken, actor = PlayerActions.turnActor()) {
        if (!actor?.isOwner) {
            ui.notifications.warn(game.i18n.localize("FQCARDENGINE.WarningMsgPlayOutOfHisRound"));
            return;
        }
        return WeaponDamage.useFirstEquippedWeapon(actor, weaponToken);
    }

    /**
     * Ce que vaut, là, tout de suite, l'attaque à l'arme d'un acteur : l'arme
     * que le jeton désigne, ce qu'elle coûte, et ce qui empêche de frapper — la
     * première raison que le geste lui-même opposerait, dans son ordre : pas de
     * personnage, pas d'arme du type, hors de son tour, réserve insuffisante.
     *
     * Ne dit rien du ciblage : il dépend de ce que le joueur visera au moment
     * de frapper.
     *
     * @param {object} [actor]     - L'acteur qui frapperait.
     * @param {string} weaponToken - Le jeton d'arme (clé de `WEAPON_TOKENS`).
     *
     * @returns {{weapon: ?object, costs: object[], refusal: ?string}} L'arme, ses
     *          coûts FQ prêts à afficher (cf. `fqCostEntries`) et le motif de
     *          refus en clair, ou null si l'attaque est possible.
     */
    static weaponAttack(actor, weaponToken) {
        const {categories, hudWarningKey} = WEAPON_TOKENS[weaponToken];
        const weapon = (actor && WeaponDamage.getEquippedWeapon(actor, categories)) || null;
        let refusal = null;
        if (actor?.isOwner !== true) {
            refusal = "FQCARDENGINE.WarningNoPlayableActor";
        } else if (!weapon) {
            refusal = hudWarningKey;
        } else if (!ResourceHandler.isTurnOf(actor)) {
            refusal = "FQCARDENGINE.WarningMsgPlayOutOfHisRound";
        } else {
            refusal = MISSING_COST_KEYS[ResourceHandler.missingResource(weapon.system?.fq, actor)] ?? null;
        }
        return {
            weapon,
            costs: weapon ? fqCostEntries(weapon) : [],
            refusal: refusal ? game.i18n.localize(refusal) : null
        };
    }

    /**
     * Indique si un combat est actif sur la scène que l'utilisateur regarde.
     *
     * @returns {boolean} True si un combat est actif.
     */
    static inCombat() {
        return [...(game.combats ?? [])].some(combat => combat.isActive);
    }

    /**
     * Ce qui empêche de reprendre son souffle, en clair, ou rien : le geste
     * n'existe qu'en dehors des combats.
     *
     * @returns {?string} Le motif du refus, ou null.
     */
    static catchBreathRefusal() {
        return PlayerActions.inCombat()
            ? game.i18n.localize("FQCARDENGINE.WarningMsgSpellUseOutCombat")
            : null;
    }

    /**
     * Reprend son souffle : hors combat, les points d'action du personnage
     * reviennent à leur maximum, et le chat le dit. En combat, le chat dit que
     * le geste n'y est pas permis.
     *
     * @param {object} [actor] - Le personnage ; à défaut, celui que désigne {@link PlayerActions.actor}.
     *
     * @returns {void}
     */
    static catchBreath(actor = PlayerActions.actor()) {
        if (!actor) {
            // L'avertissement est déjà parti (aucun personnage visé).
            return;
        }
        const refusal = PlayerActions.catchBreathRefusal();
        if (refusal) {
            ChatMessage.create({
                speaker: ChatMessage.getSpeaker({actor}),
                content: `<h3 style="color: #C0392B;">${refusal}</h3>`
            });
            return;
        }
        ChatMessage.create({
            speaker: ChatMessage.getSpeaker({actor}),
            content: `<h3 style="color: darkgreen;">${game.i18n.localize("FQCARDENGINE.MacroMsgCatchingBreath")}</h3>`
        });
        actor.update({"system.fq.action.value": actor.system.fq.action.max});
        foundry.audio.AudioHelper.play({
            src: "modules/fq-card-engine/sounds/passive_spells/breathe.mp3",
            volume: 0.5,
            autoplay: true,
            loop: false
        }, true);
    }

    /**
     * Le combat actif sur la scène que l'utilisateur regarde.
     *
     * @returns {object|undefined} Le combat, ou rien.
     */
    static #activeCombat() {
        return [...(game.combats ?? [])].find(combat => combat.isActive);
    }

    /**
     * Ce qui empêche de terminer le tour en cours, en clair, ou rien : il faut
     * un combat démarré, et que le personnage dont c'est le tour appartienne à
     * l'utilisateur — sa possession, et non le personnage attitré : un joueur
     * peut en mener plusieurs. Le MJ passe tous les tours.
     *
     * @returns {?string} Le motif du refus, ou null.
     */
    static endTurnRefusal() {
        const combat = PlayerActions.#activeCombat();
        if (!combat?.started) {
            return game.i18n.localize("FQCARDENGINE.MacroErrorMsgEndTurnOutOfCombat");
        }
        if (!game.user.isGM && combat.combatant?.actor?.isOwner !== true) {
            return game.i18n.localize("FQCARDENGINE.MacroErrorMsgEndTurnNotYourTurn");
        }
        return null;
    }

    /**
     * Termine le tour en cours : le chat l'annonce, puis le combat passe au
     * combattant suivant. Avertit sans rien faire quand le geste est refusé.
     *
     * @returns {Promise<void>}
     */
    static async endTurn() {
        const refusal = PlayerActions.endTurnRefusal();
        if (refusal) {
            ui.notifications.warn(refusal);
            return;
        }
        const combat = PlayerActions.#activeCombat();
        const actor = combat.combatant?.actor;
        ChatMessage.create({
            speaker: ChatMessage.getSpeaker({actor}),
            content: `<h3 style="color: darkgreen;">${game.i18n.format("FQCARDENGINE.MacroMsgEndTurn", {actorName: actor?.name ?? ""})}</h3>`
        });
        await combat.nextTurn();
    }

    /**
     * Ouvre la fiche du personnage. `render(true)` force l'affichage : la
     * feuille déjà ouverte est démasquée et ramenée au premier plan plutôt que
     * redessinée derrière les autres fenêtres.
     *
     * @param {object} [actor] - Le personnage ; à défaut, celui que désigne {@link PlayerActions.actor}.
     *
     * @returns {void}
     */
    static openSheet(actor = PlayerActions.actor()) {
        actor?.sheet?.render(true);
    }

    /**
     * Ouvre la bibliothèque (grimoire) du personnage : la fenêtre du bouton de
     * la barre de main. Un grimoire ou un deck manquant avertit sans rien
     * ouvrir (délégué à `SpellbookWindow.openForActor`).
     *
     * @param {object} [actor] - Le personnage ; à défaut, celui que désigne {@link PlayerActions.actor}.
     *
     * @returns {void}
     */
    static openLibrary(actor = PlayerActions.actor()) {
        if (actor) {
            SpellbookWindow.openForActor(actor.id);
        }
    }
}
