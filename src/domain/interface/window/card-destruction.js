import {unwrapCardFaces, wrapCardFaces} from "./card-flip.js";

// Classe posée sur la carte pendant son anéantissement : elle porte à la fois
// l'animation et la neutralisation du survol (cf. card-destruction.css).
const DESTROYING_CLASS = "fq-card--destroying";

// Structure de retournement montée le temps de l'animation : l'enveloppeur qui
// pivote, et la face de dos qu'il révèle à mi-parcours.
const FLIP_CLASS = "fq-card-destroy-flip";
const BACK_CLASS = "fq-card-destroy-back";

// Durée de l'animation, en millisecondes. Doit rester calée sur celle de
// `@keyframes fq-card-destroy` (styles/card-engine/card-destruction.css) : elle
// sert de garde-fou quand `animationend` ne vient pas (onglet en arrière-plan,
// animations désactivées par le système).
const DESTROY_DURATION_MS = 760;

/**
 * Anéantissement visuel d'une carte : elle se retourne sur elle-même — montrant
 * son DOS, et non sa face en miroir — puis se consume sur place, avant que la
 * défausse ne l'emporte réellement.
 *
 * Deux gestes la jouent : le sacrifice d'une carte de la main (Maj + clic,
 * {@link CardDestruction.play}), et le paiement d'un coût en défausse, sur les
 * cartes que le joueur vient de choisir dans le voile de sélection
 * ({@link CardDestruction.playOn}).
 *
 * Purement cosmétique et LOCAL au client qui agit : l'animation précède
 * l'écriture, et c'est le rendu de la main (hook `deleteCard`/`updateCard`) qui
 * fait disparaître la carte pour de bon, sur tous les clients.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class CardDestruction {
    /**
     * Joue l'animation sur la carte affichée dans la barre donnée, et rend la
     * main une fois qu'elle est terminée. Sans élément à l'écran (carte d'une
     * barre non rendue, contexte sans DOM), elle rend la main immédiatement :
     * l'absence d'animation ne doit jamais retenir la défausse.
     *
     * @param {string} cardId   - L'id de la carte à anéantir.
     * @param {number} [barId]  - L'identifiant de la barre qui l'affiche ; à défaut, toutes les barres.
     * @param {string} [backImg] - L'image de dos de la carte ; à défaut, le dos reste uni.
     *
     * @returns {Promise<void>} Résolue à la fin de l'animation.
     */
    static play(cardId, barId, backImg) {
        return CardDestruction.playOn(CardDestruction.#find(cardId, barId), backImg);
    }

    /**
     * Joue l'animation sur un élément de carte déjà en main de l'appelant —
     * une carte de la main comme une carte du voile de sélection. Sans élément,
     * la promesse est tenue aussitôt.
     *
     * @param {?Element} element  - L'élément de carte (`.fq-card`) à anéantir.
     * @param {string}  [backImg] - L'image de dos de la carte ; à défaut, le dos reste uni.
     *
     * @returns {Promise<void>} Résolue à la fin de l'animation.
     */
    static playOn(element, backImg) {
        if (!element) {
            return Promise.resolve();
        }
        wrapCardFaces(element, {flipClass: FLIP_CLASS, backClass: BACK_CLASS, backImg});
        element.classList.add(DESTROYING_CLASS);
        return new Promise(resolve => {
            // La première des deux arrivées gagne : l'animation réellement
            // terminée, ou le garde-fou de durée. `done` empêche la seconde de
            // résoudre une promesse déjà tenue.
            let done = false;
            const finish = event => {
                // Une fin d'animation remonte de tout ce que la carte contient :
                // seule compte celle de la carte elle-même.
                if (done || (event && event.target !== element)) {
                    return;
                }
                done = true;
                element.removeEventListener("animationend", finish);
                resolve();
            };
            element.addEventListener("animationend", finish);
            setTimeout(finish, DESTROY_DURATION_MS + 60);
        });
    }

    /**
     * Rend à la carte son aspect normal : l'animation se fige sur son dernier
     * état (`forwards`), une carte anéantie mais finalement restée en main
     * resterait donc invisible jusqu'au prochain rendu de la barre. La structure
     * de retournement est défaite avec elle, pour que la carte retrouve le
     * balisage que le prochain rendu attend.
     *
     * @param {string} cardId  - L'id de la carte à rétablir.
     * @param {number} [barId] - L'identifiant de la barre qui l'affiche.
     *
     * @returns {void}
     */
    static restore(cardId, barId) {
        const element = CardDestruction.#find(cardId, barId);
        if (!element) {
            return;
        }
        element.classList.remove(DESTROYING_CLASS);
        unwrapCardFaces(element, {flipClass: FLIP_CLASS});
    }

    /**
     * L'élément de carte affiché pour cet id, cherché dans la barre donnée puis,
     * à défaut, dans le document entier.
     *
     * @param {string} cardId  - L'id de la carte.
     * @param {number} [barId] - L'identifiant de la barre qui l'affiche.
     *
     * @returns {Element|null} L'élément de carte, ou null.
     */
    static #find(cardId, barId) {
        if (!cardId || typeof document === "undefined") {
            return null;
        }
        const selector = `.fq-card-engine-card[data-card-id="${cardId}"]`;
        const container = barId === undefined
            ? null
            : document.getElementById("fq-card-engine-card-container-" + barId);
        return (container ?? document).querySelector(selector);
    }
}
