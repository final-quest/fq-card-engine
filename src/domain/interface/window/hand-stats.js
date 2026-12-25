import {reservesOf, shownScoresOf} from "./character-scores.js";

/** Le réglage client qui affiche la plaque de réserves de la main principale. */
export const HAND_STATS_SETTING = "ShowHandStats";

/**
 * Indique si la plaque de réserves est affichée (réglage client, actif par
 * défaut).
 *
 * @returns {boolean} True si la plaque doit être peinte.
 */
export function handStatsVisible() {
    return game.settings.get(FqCardEngineModule.moduleName, HAND_STATS_SETTING) ?? true;
}

/**
 * Fabrique une pastille de la plaque : un signe, une valeur, et son maximum
 * pour une réserve. Le texte est posé par `textContent` : un bonus est une
 * formule écrite sur l'acteur, jamais du HTML.
 *
 * @param {object}  stat          - Ce que la pastille affiche.
 * @param {string}  stat.key      - La réserve ou le score (`action`, `critical`…).
 * @param {string}  stat.icon     - Son signe.
 * @param {*}       stat.value    - Sa valeur.
 * @param {string}  stat.title    - Son infobulle.
 * @param {number}  [stat.max]    - Son maximum, pour une réserve.
 * @param {boolean} [stat.empty]  - True pour une réserve à sec.
 * @param {boolean} [stat.bonus]  - True pour un bonus.
 * @param {boolean} [stat.split]  - True si un filet la sépare de la précédente.
 *
 * @returns {HTMLElement} La pastille.
 */
function chip({key, icon, value, title, max, empty = false, bonus = false, split = false}) {
    const el = document.createElement("span");
    el.className = `fq-hand-stat fq-hand-stat--${key}`;
    el.classList.toggle("fq-hand-stat--empty", empty);
    el.classList.toggle("fq-hand-stat--bonus", bonus);
    el.classList.toggle("fq-hand-stat--split", split);
    el.title = title;

    const sign = document.createElement("i");
    sign.textContent = icon;
    const amount = document.createElement("b");
    amount.textContent = String(value);
    el.append(sign, amount);

    if (max !== undefined) {
        const limit = document.createElement("small");
        limit.textContent = `/${max}`;
        el.append(limit);
    }
    return el;
}

/**
 * Peint la plaque de réserves de la disposition « main principale », posée à
 * la suite de la plaque de nom : les points d'action, de mana et de zèle de
 * l'ACTEUR de la barre, puis son critique, son esquive et les bonus qu'il a.
 *
 * Sans acteur, ou plaque masquée par le réglage, elle est vidée.
 *
 * @param {HTMLElement} [root]  - La plaque (`.fq-hand-stats`).
 * @param {object}      [actor] - L'acteur dont montrer les réserves.
 *
 * @returns {boolean} True si la plaque a quelque chose à montrer — la barre
 *          s'en marque (`fq-has-stats`), et le CSS l'affiche d'après cette
 *          marque.
 */
export function renderHandStats(root, actor) {
    if (!root) {
        return false;
    }
    const stats = [];
    if (actor && handStatsVisible()) {
        for (const {key, icon, label, value, max} of reservesOf(actor)) {
            stats.push({
                key, icon, value, max,
                empty: value === 0,
                title: `${game.i18n.localize(label)} : ${value} / ${max}`
            });
        }
        // Un filet sépare les réserves des scores, comme il sépare le critique
        // et l'esquive des bonus.
        shownScoresOf(actor).forEach((score, index) => {
            stats.push({...score, split: score.split || (index === 0 && stats.length > 0)});
        });
    }
    root.replaceChildren(...stats.map(chip));
    return stats.length > 0;
}
