import {TICK_KEY} from "./effect-expiry.js";

/**
 * Qui a posé les dégâts et soins par tour d'un acteur, et pour quelle part.
 *
 * Le tic se lance d'un seul tenant (`Damage.damageOverTime`) : ses résistances
 * jouent sur le total, et le nombre qui en sort ne dit plus rien de ce qui
 * revient à chaque effet. Cette lecture le dit À CÔTÉ, sans toucher au jet :
 * chaque effet actif du porteur pèse ce que vaut son morceau de formule, et
 * porte l'acteur qui l'a posé (`casterId`, estampillé à la création de l'effet
 * par `CardEffect.createEffectsFromData`).
 *
 * Ce sont des POIDS, pas des points de vie. Les points de vie qui bougent
 * vraiment dépendent des résistances, d'un soin qui compense un poison, d'un
 * porteur déjà presque à terre : qui lit ces poids répartit ce qu'il a VU
 * bouger. Un dé n'y pèse que sa moyenne — le sien a été tiré dans le jet du
 * tic, pas ici — ce qui ne fausse le partage qu'entre deux lanceurs dont l'un
 * frappe aux dés sur la même cible.
 *
 * Le détail voyage dans les options de la mise à jour de points de vie du tic
 * ({@link TickSources.updateOptions}), que Foundry porte jusqu'à chaque client :
 * un module qui mesure les combats y lit à qui revient ce tic, au lieu de le
 * mettre au compte de celui dont c'est le tour.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class TickSources {

    /**
     * L'espace du module, pour l'estampille des effets (`flags`) comme pour les
     * options de la mise à jour du tic.
     *
     * @type {string}
     */
    static FLAG_SCOPE = "fq-card-engine";

    /**
     * Les parts du tic d'un acteur, une par lanceur. Un effet sans estampille
     * (posé à la main, ou par autre chose qu'une carte) garde sa part, au nom de
     * personne (`casterId` null) : la retirer gonflerait celle des autres.
     *
     * @param {?object} actor - L'acteur dont le tour commence.
     *
     * @returns {Array<{casterId: ?string, damage: number, healing: number}>} Les
     *          poids de chaque lanceur, en dégâts et en soins.
     */
    static of(actor) {
        const data = actor?.getRollData?.() ?? {};
        const parts = new Map();
        for (const effect of actor?.appliedEffects ?? []) {
            const casterId = effect?.flags?.[TickSources.FLAG_SCOPE]?.casterId || null;
            for (const change of effect?.system?.changes ?? effect?.changes ?? []) {
                if (change?.key !== TICK_KEY) {
                    continue;
                }
                const amount = TickSources.#amountOf(change.value, data);
                if (!amount) {
                    continue;
                }
                const part = parts.get(casterId) ?? {casterId, damage: 0, healing: 0};
                if (amount > 0) {
                    part.damage += amount;
                } else {
                    part.healing -= amount;
                }
                parts.set(casterId, part);
            }
        }
        return [...parts.values()];
    }

    /**
     * Les options de la mise à jour de points de vie d'un tic. Toujours posées,
     * même sans aucune part connue : elles disent d'abord que ce mouvement est
     * un tic, et non un coup porté par celui dont c'est le tour.
     *
     * @param {?object} actor - L'acteur dont le tour commence.
     *
     * @returns {object} Les options à passer à `actor.update`.
     */
    static updateOptions(actor) {
        return {[TickSources.FLAG_SCOPE]: {tick: TickSources.of(actor)}};
    }

    /**
     * Ce que vaut un morceau de formule de dégâts par tour : positif pour des
     * dégâts, négatif pour un soin. Une référence `@` se résout sur le porteur,
     * comme dans le jet du tic ; un dé vaut sa moyenne. Un morceau illisible ne
     * pèse rien.
     *
     * @param {string|number} value - La valeur du changement de l'effet.
     * @param {object}        data  - Les données de jet du porteur.
     *
     * @returns {number} Le poids signé du morceau.
     */
    static #amountOf(value, data) {
        const formula = String(value ?? "").trim().replace(/^\+/, "");
        if (!formula) {
            return 0;
        }
        const numeric = Number(formula);
        if (Number.isFinite(numeric)) {
            return numeric;
        }
        try {
            const low = Number(new Roll(formula, data).evaluateSync({minimize: true}).total);
            const high = Number(new Roll(formula, data).evaluateSync({maximize: true}).total);
            const mean = (low + high) / 2;
            return Number.isFinite(mean) ? mean : 0;
        } catch {
            return 0;
        }
    }
}
