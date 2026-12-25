import ResourceHandler from "../../engine/shared/resource-handler.js";

/**
 * Nombre de réussites qui relèvent un personnage, et d'échecs qui le tuent : les
 * jets de sauvegarde contre la mort de dnd5e.
 */
export const DEATH_SAVE_COUNT = 3;

const DOWN_KEY = "FQCARDENGINE.HandDownTitle";
const DEAD_KEY = "FQCARDENGINE.HandDeadTitle";
const SAVES_KEY = "FQCARDENGINE.HandDeathSaves";

/**
 * L'état « à terre » d'un acteur, tel que sa barre de main l'affiche.
 *
 * Seul un PERSONNAGE tient le compte de ses jets de sauvegarde contre la mort :
 * un PNJ ou un sbire à 0 point de vie est à terre, sans compteur. Trois échecs,
 * ou le statut « mort » posé sur l'acteur, en font un mort.
 *
 * @param {object} [actor] - L'acteur de la barre.
 *
 * @returns {?{dead: boolean, saves: ?{success: number, failure: number}}} Son
 *          état, ou null s'il n'est pas à terre.
 */
export function downState(actor) {
    if (!ResourceHandler.isDown(actor)) {
        return null;
    }
    const count = value => Math.max(0, Math.min(DEATH_SAVE_COUNT, Math.trunc(Number(value)) || 0));
    const death = actor.system?.attributes?.death;
    const saves = actor.type === "character"
        ? {success: count(death?.success), failure: count(death?.failure)}
        : null;
    const dead = (saves?.failure ?? 0) >= DEATH_SAVE_COUNT || actor.statuses?.has?.("dead") === true;
    return {dead, saves};
}

/**
 * Peint le bandeau « À terre » d'une barre de main : caché tant que son acteur
 * tient debout, il annonce sinon « À terre » — ou « Mort » — et coche les jets
 * de sauvegarde contre la mort déjà tombés, réussites d'un côté, échecs de
 * l'autre.
 *
 * @param {HTMLElement} [root]  - La racine du bandeau (`.fq-hand-down`).
 * @param {object}      [actor] - L'acteur de la barre.
 *
 * @returns {?{dead: boolean, saves: ?{success: number, failure: number}}} L'état
 *          affiché, ou null si le bandeau est caché.
 */
export function renderDownBanner(root, actor) {
    if (!root) {
        return null;
    }
    const state = downState(actor);
    root.style.display = state ? "flex" : "none";
    if (!state) {
        return null;
    }
    root.classList.toggle("fq-hand-down--dead", state.dead);
    const title = root.querySelector("[data-down='title']");
    if (title) {
        title.textContent = game.i18n.localize(state.dead ? DEAD_KEY : DOWN_KEY);
    }
    const saves = root.querySelector("[data-down='saves']");
    if (saves) {
        saves.style.display = state.saves ? "" : "none";
        if (state.saves) {
            saves.setAttribute("aria-label", game.i18n.format(SAVES_KEY, {
                success: state.saves.success, failure: state.saves.failure, total: DEATH_SAVE_COUNT
            }));
            for (const kind of ["success", "failure"]) {
                saves.querySelectorAll(`[data-down-group='${kind}'] .fq-hand-down-pip`).forEach((pip, index) => {
                    pip.classList.toggle("fq-hand-down-pip--on", index < state.saves[kind]);
                });
            }
        }
    }
    return state;
}
