/**
 * Les changements d'effet qui portent une FORMULE et non un nombre : bonus de
 * dégâts, bonus de soin et dégâts par tour.
 *
 * Lecture unique, partagée par les effets des cartes (`CardEffect`) et ceux
 * des activités dnd5e (`ActivityEffects`) : les deux posent leurs morceaux de
 * formule dans les mêmes champs, où ils se concatènent.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class FormulaEffect {

    /**
     * Les champs d'acteur qui portent une formule.
     *
     * @type {ReadonlyArray<string>}
     */
    static KEYS = Object.freeze(["system.fq.bonus.damage", "system.fq.bonus.heal", "system.fq.bonus.dot"]);

    /**
     * Ce changement vise-t-il un champ formule ?
     *
     * @param {?string} key - La clé du changement.
     *
     * @returns {boolean} True pour un champ de {@link FormulaEffect.KEYS}.
     */
    static carries(key) {
        return FormulaEffect.KEYS.includes(key);
    }

    /**
     * Prépare la valeur d'un changement sur un champ formule : Foundry
     * « additionne » un champ texte en le CONCATÉNANT, chaque morceau doit donc
     * ouvrir sur son opérateur (`+1[poison]`, `-6`, `* 2`) — sans quoi trois
     * effets `1` empilés feraient `111` au lieu de `+1+1+1`.
     *
     * Rien n'y est figé : la formule, types et dés compris, est lancée à chaque
     * usage (jet de dégâts ou de soin, début de tour du porteur pour les dégâts
     * par tour), et une référence `@` restante se résout sur le porteur.
     *
     * @param {string|number} value - La valeur saisie.
     *
     * @returns {string} La valeur prête à être concaténée.
     */
    static sign(value) {
        const text = String(value ?? "").trim();
        return !text || /^[+\-*/%]/.test(text) ? text : `+${text}`;
    }
}
