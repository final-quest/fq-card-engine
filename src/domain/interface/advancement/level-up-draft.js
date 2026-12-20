/**
 * Le brouillon de deck de chaque montée de niveau en cours, par assistant
 * d'avancement de dnd5e.
 *
 * L'étape « Cartes » l'y dépose en s'insérant dans l'assistant ; les tuiles des
 * étapes suivantes y lisent le deck qui fonde leur conseil, et la fin de la
 * montée de niveau l'applique au deck réel. Un `WeakMap` : un assistant refermé
 * sans valider emporte son brouillon avec lui.
 *
 * Module sans dépendance, pour que l'étape et les tuiles puissent toutes deux
 * le lire sans s'importer l'une l'autre.
 */

/** @type {WeakMap<object, import("../../trading/draft-deck.js").default>} */
const drafts = new WeakMap();

/**
 * Dépose le brouillon d'une montée de niveau.
 *
 * @param {object} manager - L'assistant d'avancement.
 * @param {import("../../trading/draft-deck.js").default} draft - Le brouillon.
 *
 * @returns {void}
 */
export function setLevelUpDraft(manager, draft) {
    drafts.set(manager, draft);
}

/**
 * Le brouillon d'une montée de niveau.
 *
 * @param {object} [manager] - L'assistant d'avancement.
 *
 * @returns {?import("../../trading/draft-deck.js").default} Le brouillon, ou null
 * si l'assistant n'a pas d'étape « Cartes ».
 */
export function levelUpDraft(manager) {
    return (manager && drafts.get(manager)) ?? null;
}
