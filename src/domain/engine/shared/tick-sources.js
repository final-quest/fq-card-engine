import {TICK_KEY} from "./effect-expiry.js";
import DamageTraits from "../roll/damage-traits.js";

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
 * La même lecture dit de quel ÉLÉMENT le tic est d'abord fait
 * ({@link TickSources.leadingElement}), pour son habillage.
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
     * La part d'un lanceur se détaille par CARTE (`cards`) quand ses effets
     * disent laquelle les a posés (`source`, estampillé avec `casterId`) : la
     * somme de ce détail vaut la part, ou moins si un effet ne nomme aucune
     * carte. Sans aucun effet nommé, le détail est absent.
     *
     * @param {?object} actor - L'acteur dont le tour commence.
     *
     * @returns {Array<{casterId: ?string, damage: number, healing: number,
     *          cards: (Array<{cardName: string, choiceName: ?string, damage: number, healing: number}>|undefined)}>}
     *          Les poids de chaque lanceur, en dégâts et en soins.
     */
    static of(actor) {
        const parts = new Map();
        for (const {casterId, amount, source} of TickSources.#piecesOf(actor)) {
            const part = parts.get(casterId) ?? {casterId, damage: 0, healing: 0};
            TickSources.#weigh(part, amount);
            if (source?.cardName) {
                part.cards ??= [];
                const choiceName = source.choiceName ?? null;
                let card = part.cards.find(c => c.cardName === source.cardName && c.choiceName === choiceName);
                if (!card) {
                    card = {cardName: source.cardName, choiceName, damage: 0, healing: 0};
                    part.cards.push(card);
                }
                TickSources.#weigh(card, amount);
            }
            parts.set(casterId, part);
        }
        return [...parts.values()];
    }

    /**
     * Ajoute un morceau de tic à un poids : en dégâts s'il est positif, en soins
     * s'il est négatif.
     *
     * @param {{damage: number, healing: number}} weight - Le poids à charger, EN PLACE.
     * @param {number} amount                            - Ce que vaut le morceau.
     *
     * @returns {void}
     */
    static #weigh(weight, amount) {
        if (amount > 0) {
            weight.damage += amount;
        } else {
            weight.healing -= amount;
        }
    }

    /**
     * L'élément qui pèse le plus dans les DÉGÂTS du tic d'un acteur : celui que
     * son habillage montre (`Fx.playTick`). Un porteur brûlé puis six fois
     * empoisonné souffre d'abord du poison, quel que soit l'ordre des effets.
     *
     * Un morceau compte pour son premier élément ; sans élément, il pèse pour
     * « aucun », et s'il domine le tic n'a pas d'élément. Faute d'effet qui
     * explique la formule du porteur, c'est son premier élément qui est rendu.
     *
     * @param {?object} actor - L'acteur dont le tour commence.
     *
     * @returns {?string} L'élément dominant, ou null.
     */
    static leadingElement(actor) {
        const weights = new Map();
        for (const {amount, element} of TickSources.#piecesOf(actor)) {
            if (amount > 0) {
                weights.set(element, (weights.get(element) ?? 0) + amount);
            }
        }
        if (!weights.size) {
            return DamageTraits.elementsOf(actor?.system?.fq?.bonus?.dot)[0] ?? null;
        }
        return [...weights].reduce((lead, entry) => (entry[1] > lead[1] ? entry : lead))[0];
    }

    /**
     * Les morceaux du tic d'un acteur, un par changement de dégâts par tour de
     * ses effets actifs : qui l'a posé, par quelle carte, ce qu'il pèse, et son
     * élément.
     *
     * @param {?object} actor - L'acteur dont le tour commence.
     *
     * @returns {Array<{casterId: ?string, source: ?object, amount: number, element: ?string}>}
     *          Les morceaux qui pèsent quelque chose, dans l'ordre des effets.
     */
    static #piecesOf(actor) {
        const data = actor?.getRollData?.() ?? {};
        const pieces = [];
        for (const effect of actor?.appliedEffects ?? []) {
            const casterId = effect?.flags?.[TickSources.FLAG_SCOPE]?.casterId || null;
            const source = effect?.flags?.[TickSources.FLAG_SCOPE]?.source ?? null;
            for (const change of effect?.system?.changes ?? effect?.changes ?? []) {
                if (change?.key !== TICK_KEY) {
                    continue;
                }
                const amount = TickSources.#amountOf(change.value, data);
                if (amount) {
                    pieces.push({casterId, source, amount, element: DamageTraits.elementsOf(change.value)[0] ?? null});
                }
            }
        }
        return pieces;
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
