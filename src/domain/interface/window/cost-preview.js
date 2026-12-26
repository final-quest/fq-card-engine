import ActorContext from "../../actor-context.js";
import CardAffordability from "../../engine/shared/card-affordability.js";

// Signe moins typographique : de la largeur d'un chiffre, il ne fait pas
// danser les nombres qu'il précède.
const MINUS = "\u2212";

// Marques posées sur une réserve (pastille de la plaque, jauge de la barre,
// réserve d'un cadre) : le ton de ce qui l'attend, puis le tremblement d'un jeu
// refusé.
const TONES = Object.freeze({spend: "fq-cost--spend", gain: "fq-cost--gain", short: "fq-cost--short"});
const REFUSED_CLASS = "fq-cost--refused";
const DELTA_CLASS = "fq-cost-delta";

// Marques posées sur les pions d'un grand cadre : ceux que le jeu éteindrait,
// ceux qu'il allumerait.
const LEAVING_CLASS = "fq-frame-pip--leaving";
const COMING_CLASS = "fq-frame-pip--coming";

/**
 * APERÇU DE COÛT — survoler une carte de la main montre ce que son jeu
 * déplacerait dans les réserves de son porteur, là où le joueur les lit déjà :
 * sur la plaque de réserves de la main principale (ou, mains empilées, sur
 * les jauges de la barre) et sur le cadre du personnage — le grand, ou le
 * compact quand la carte est celle d'une main rangée en miniature. Chaque
 * réserve touchée reçoit un écart (« −2 », « +1 »,
 * « −X » pour un montant que le joueur choisira, « −? » pour un montant tiré
 * aux dés), et les pions du grand cadre que le jeu éteindrait se mettent à
 * battre. Une réserve qui ne peut pas payer se lit en rouge.
 *
 * Un jeu refusé faute de réserve fait trembler cette réserve, en rouge
 * ({@link CostPreview.refuse}).
 *
 * Le module ne garde que la carte survolée et son porteur : l'aperçu est
 * recalculé à chaque fois qu'il est peint, et repeint dès qu'un des affichages
 * qui le portent vient d'être redessiné — une réserve qui bouge sous la souris
 * garde donc un aperçu juste.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class CostPreview {
    /** Durée du tremblement d'une réserve qui a manqué, en millisecondes (cf. `cost-preview.css`). */
    static REFUSED_MS = 600;

    /** La carte survolée et son porteur, ou null. */
    static #shown = null;

    /**
     * L'identifiant de la carte dont l'aperçu est affiché.
     *
     * @returns {?string} L'identifiant, ou null sans aperçu.
     */
    static get cardId() {
        return CostPreview.#shown?.card.id ?? null;
    }

    /**
     * Montre ce que coûterait le jeu d'une carte à son porteur. Sans carte ou
     * sans porteur, l'aperçu en cours s'efface.
     *
     * @param {object} [actor] - Le porteur de la carte.
     * @param {Card}   [card]  - La carte survolée.
     *
     * @returns {void}
     */
    static show(actor, card) {
        CostPreview.#shown = actor && card ? {actor, card} : null;
        CostPreview.paint();
    }

    /**
     * Efface l'aperçu en cours.
     *
     * @returns {void}
     */
    static clear() {
        if (CostPreview.#shown) {
            CostPreview.show();
        }
    }

    /**
     * Ce qu'affiche l'écart d'une réserve : « −2 », « +1 », « −X », « −? ».
     *
     * @param {object} move - Un mouvement de {@link CardAffordability.costPreview}.
     *
     * @returns {string} L'écart à afficher.
     */
    static label(move) {
        const sign = move.sign < 0 ? MINUS : "+";
        if (move.kind === CardAffordability.FIXED) {
            return sign + Math.abs(move.amount);
        }
        return sign + (move.kind === CardAffordability.ROLLED ? "?" : move.kind);
    }

    /**
     * Les éléments qui affichent une réserve d'un acteur. Sur chacune de ses
     * barres : sa pastille de la plaque de réserves et sa jauge — l'une ou
     * l'autre se voit, selon la disposition des mains. Puis sa réserve sur
     * chacun de ses cadres, grand ou compact. La plaque ne montre pas les
     * points de vie : ils se lisent sur la jauge et sur le cadre.
     *
     * @param {string} actorId - L'identifiant de l'acteur.
     * @param {string} field   - La réserve (`action`, `mana`, `zeal`, `hp`).
     *
     * @returns {{chips: Element[], reserves: Element[]}} Ses pastilles et jauges de barre, ses réserves de cadre.
     */
    static #displays(actorId, field) {
        const chips = (FqCardEngineModule.handBarList ?? [])
            .filter(bar => bar?.currentActor?.id === actorId)
            .flatMap(bar => [
                bar.html?.[0]?.querySelector(`.fq-hand-stats .fq-hand-stat--${field}`),
                bar.html?.[0]?.querySelector(`.fq-hand-gauges [data-cg="${field}-val"]`)?.closest(".fq-cg-bar")
            ])
            .filter(Boolean);
        const selector = field === "hp" ? ".fq-frame-hp" : `.fq-frame-res--${field}`;
        const reserves = Array.from(document.querySelectorAll(".fq-frame"))
            .filter(frame => frame.dataset.actorId === actorId)
            .map(frame => frame.querySelector(selector))
            .filter(Boolean);
        return {chips, reserves};
    }

    /**
     * Retire tout ce qu'un aperçu a posé sur les affichages.
     *
     * @returns {void}
     */
    static #wipe() {
        document.querySelectorAll(`.${DELTA_CLASS}`).forEach(element => element.remove());
        for (const name of [...Object.values(TONES), LEAVING_CLASS, COMING_CLASS]) {
            document.querySelectorAll(`.${name}`).forEach(element => element.classList.remove(name));
        }
    }

    /**
     * Fabrique l'écart posé à la suite d'une réserve.
     *
     * @param {object} move - Le mouvement de la réserve.
     *
     * @returns {HTMLElement} L'écart.
     */
    static #delta(move) {
        const element = document.createElement("em");
        element.className = DELTA_CLASS;
        element.textContent = CostPreview.label(move);
        return element;
    }

    /**
     * Marque les pions d'un grand cadre : les derniers pions allumés pour une
     * dépense, les premiers pions éteints pour un gain. Un montant qui ne se
     * connaît pas d'avance ne marque aucun pion.
     *
     * @param {Element} reserve - La réserve du cadre.
     * @param {object}  move    - Son mouvement.
     *
     * @returns {void}
     */
    static #markPips(reserve, move) {
        if (move.kind !== CardAffordability.FIXED) {
            return;
        }
        const pips = Array.from(reserve.querySelectorAll(".fq-frame-pip"));
        const lit = pips.filter(pip => pip.classList.contains("fq-frame-pip--on"));
        const count = Math.abs(move.amount);
        if (move.amount < 0) {
            lit.slice(Math.max(0, lit.length - count)).forEach(pip => pip.classList.add(LEAVING_CLASS));
        } else {
            pips.slice(lit.length, lit.length + count).forEach(pip => pip.classList.add(COMING_CLASS));
        }
    }

    /**
     * Peint l'aperçu de la carte survolée, après avoir retiré le précédent. À
     * rappeler quand la plaque de réserves ou les cadres viennent d'être
     * redessinés : ils ont perdu ce qui y était posé.
     *
     * @returns {void}
     */
    static paint() {
        CostPreview.#wipe();
        const shown = CostPreview.#shown;
        if (!shown) {
            return;
        }
        const preview = ActorContext.runAsSync(shown.actor, () => CardAffordability.costPreview(shown.card));
        for (const move of preview?.moves ?? []) {
            let tone = move.sign < 0 ? TONES.spend : TONES.gain;
            if (preview.missing === move.field) {
                tone = TONES.short;
            }
            const {chips, reserves} = CostPreview.#displays(shown.actor.id, move.field);
            for (const chip of chips) {
                chip.classList.add(tone);
                chip.append(CostPreview.#delta(move));
            }
            for (const reserve of reserves) {
                reserve.classList.add(tone);
                // Grand cadre : à la suite du compte. Cadre compact : dans la réserve même.
                (reserve.querySelector(".fq-frame-res-count") ?? reserve).append(CostPreview.#delta(move));
                CostPreview.#markPips(reserve, move);
            }
        }
    }

    /**
     * Fait trembler, en rouge, la réserve qui vient de manquer à un acteur pour
     * payer un jeu. Un second refus pendant le tremblement le relance.
     *
     * @param {object} [actor] - L'acteur dont le jeu est refusé.
     * @param {string} [field] - La réserve qui a manqué (`hp`, `action`, `mana`, `zeal`).
     *
     * @returns {void}
     */
    static refuse(actor, field) {
        if (!actor?.id || !field) {
            return;
        }
        const {chips, reserves} = CostPreview.#displays(actor.id, field);
        for (const element of [...chips, ...reserves]) {
            element.classList.remove(REFUSED_CLASS);
            // Lecture qui force la mise en page : sans elle, retirer puis
            // reposer la classe ne relancerait pas l'animation.
            void element.offsetWidth;
            element.classList.add(REFUSED_CLASS);
            clearTimeout(element._fqRefusedTimer);
            element._fqRefusedTimer = setTimeout(() => element.classList.remove(REFUSED_CLASS), CostPreview.REFUSED_MS);
        }
    }
}
