import WeaponDamage from "./weapon-damage.js";
import HitProfile from "./hit-profile.js";
import FormulaDisplay from "../../interface/card-svg/formula-display.js";
import {WEAPON_TOKENS} from "../../weapon-tokens.js";

/**
 * Ce qu'UNE arme donne aux cartes d'arme, pour qui veut le montrer sans refaire
 * les règles du moteur : le jeton qu'elle alimente, les dégâts que ce jeton
 * vaudra, et le modificateur de toucher qu'elle donne à son porteur.
 *
 * Lecture seule : rien n'est jeté, rien n'est écrit, aucune activité n'est
 * utilisée. Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class WeaponProfile {

    /**
     * Le profil d'une arme.
     *
     * L'arme n'a pas besoin d'être équipée, ni même portée : c'est ce qui permet
     * de montrer une arme AVANT de la donner — une arme de compendium, ou une
     * copie posée sur un acteur de travail. Sans porteur, il n'y a personne
     * dont lire la caractéristique et la maîtrise : `hit` vaut alors null, et
     * les dégâts sont ceux de l'arme seule, sans les bonus d'acteur.
     *
     * `damage` est la formule REPLIÉE pour l'affichage (« 1d8+1 »), la même que
     * sur la face d'une carte ; une formule que le repli ne sait pas lire est
     * rendue telle que le moteur la jettera.
     *
     * @param {object} [weapon] - L'item arme.
     *
     * @returns {?{token: string, damage: string, hit: ?number}} Le profil, ou
     *          null pour ce qu'aucun jeton d'arme ne lit.
     */
    static of(weapon) {
        const token = WeaponDamage.tokenOf(weapon);
        if (!token) {
            return null;
        }
        return {
            token,
            damage: WeaponProfile.#display(WeaponDamage.getWeaponDamageFormula(weapon)),
            hit: weapon.actor ? (HitProfile.ofWeapon(weapon)?.modifier ?? null) : null
        };
    }

    /**
     * Le profil de l'arme équipée qu'un jeton d'arme lit sur un acteur : la
     * PREMIÈRE arme équipée de sa catégorie, la même que celle dont les cartes
     * tirent leurs dégâts et leur toucher.
     *
     * @param {object} [actor] - L'acteur porteur.
     * @param {string} [token] - Le jeton d'arme (clé de `WEAPON_TOKENS`).
     *
     * @returns {?{token: string, name: ?string, damage: string, hit: ?number}} Le
     *          profil et le nom de l'arme, ou null si aucune arme équipée ne
     *          répond au jeton.
     */
    static equipped(actor, token) {
        const categories = WEAPON_TOKENS[token]?.categories;
        const weapon = categories ? WeaponDamage.getEquippedWeapon(actor, categories) : undefined;
        if (!weapon) {
            return null;
        }
        return {
            token,
            name: weapon.name ?? null,
            damage: WeaponProfile.#display(WeaponDamage.getWeaponDamageFormula(weapon, actor)),
            hit: HitProfile.ofWeapon(weapon)?.modifier ?? null
        };
    }

    /**
     * Replie une formule de dégâts pour l'affichage, sans jamais lever.
     *
     * @param {string} formula - La formule que le moteur jettera.
     *
     * @returns {string} La formule repliée, ou la formule telle quelle.
     */
    static #display(formula) {
        try {
            return FormulaDisplay.foldSegment(formula);
        } catch {
            return formula;
        }
    }
}
