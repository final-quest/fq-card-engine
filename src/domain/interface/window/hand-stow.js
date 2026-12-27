import {prefersReducedMotion} from "../../../core/utils/motion.utils.js";
import HandMotion from "./hand-motion.js";

/**
 * Le rangement de la main : quand un combat s'achève, les cartes retournent
 * au deck. Au lieu de disparaître toutes ensemble, chacune s'enfonce et
 * s'efface, l'une après l'autre, de droite à gauche.
 *
 * La main est redessinée de zéro à chaque changement : les cartes qui la
 * quittent n'y ont plus de place. Juste avant que la main soit vidée, `play`
 * les en sort et les pose dans un calque à part, exactement là où elles
 * étaient, où elles jouent leur sortie puis disparaissent. Le calque vit à
 * côté de la zone des cartes : la main peut être redessinée pendant ce temps —
 * les cartes innées y reviennent aussitôt — sans rien interrompre, et rien de
 * ce qui compte ou dispose les cartes de la main ne voit celles qui partent.
 *
 * Seule la fin d'un combat range les mains : une carte jouée a son envol, une
 * carte défaussée sa consumation. Les cartes ne partent qu'un instant APRÈS le
 * combat — le temps que le MJ les rappelle —, d'où une fenêtre de temps
 * ouverte à la fin du combat (`open`) et refermée dès qu'un autre commence
 * (`close`).
 *
 * Purement cosmétique. Avec les animations réduites, le module ne fait rien :
 * les cartes disparaissent d'un coup. Toutes les méthodes sont statiques : la
 * classe sert de namespace.
 */
export default class HandStow {
    /** Temps laissé aux cartes pour quitter les mains après la fin d'un combat, en millisecondes. */
    static WINDOW_MS = 10000;

    /** Durée de la sortie d'une carte, en millisecondes. */
    static DURATION_MS = 300;

    /** Écart entre deux cartes voisines, en millisecondes. */
    static STEP_MS = 38;

    /** Allure de la sortie : la carte hésite, puis file. */
    static EASING = "cubic-bezier(0.5, 0, 0.8, 0.4)";

    /** Course de la carte vers le bas, en part de sa hauteur. */
    static DROP = 0.34;

    /** Taille de la carte en fin de course, en part de la sienne. */
    static SHRINK = 0.9;

    /** Classe du calque des cartes qui partent (cf. `hand.css`). */
    static LAYER_CLASS = "fq-hand-stow";

    /** Les cartes d'une main qui portent un identifiant. */
    static CARD_SELECTOR = ".fq-card[data-card-id]";

    /** Ce qui désigne une carte de la main, et qu'une carte qui part ne porte plus. */
    static #IDENTITY = Object.freeze(["data-card-id", "data-cards-id", "data-card-uuid", "draggable", "title"]);

    /** L'instant où la fenêtre de rangement se referme. */
    static #openUntil = 0;

    /**
     * Ouvre la fenêtre de rangement : un combat vient de s'achever, les cartes
     * qui quitteront les mains dans les instants qui suivent seront rangées.
     *
     * @param {number} [now] - L'instant de la fin du combat.
     *
     * @returns {void}
     */
    static open(now = Date.now()) {
        HandStow.#openUntil = now + HandStow.WINDOW_MS;
    }

    /**
     * Referme la fenêtre de rangement : un autre combat commence.
     *
     * @returns {void}
     */
    static close() {
        HandStow.#openUntil = 0;
    }

    /**
     * Dit si les cartes qui quittent les mains sont rangées à cet instant.
     *
     * @param {number} [now] - L'instant considéré.
     *
     * @returns {boolean} Vrai dans les instants qui suivent la fin d'un combat.
     */
    static isOpen(now = Date.now()) {
        return now < HandStow.#openUntil;
    }

    /**
     * Range les cartes qui quittent une main sur le point d'être redessinée.
     * À appeler AVANT de vider la main : les cartes qui partent en sont sorties
     * et posées dans le calque, où elles jouent leur sortie.
     *
     * Ne range que les cartes de la main encore affichée (`stackId`) — une
     * barre qui change de personnage ne range rien — et que l'on voit : une
     * carte déjà effacée par son envol, ou encore cachée par sa révélation, n'a
     * rien à montrer.
     *
     * @param {?HTMLElement}  container     - Le conteneur des cartes de la main.
     * @param {Map}           poses         - Les poses relevées par `HandGlide.snapshot`.
     * @param {object}        hand          - La main qui va être dessinée.
     * @param {string}        hand.stackId  - L'identifiant de la main.
     * @param {Set<string>}   hand.kept     - Les identifiants des cartes qui y restent.
     * @param {number}        [now]         - L'instant du redessin.
     *
     * @returns {number} Le nombre de cartes rangées.
     */
    static play(container, poses, {stackId, kept}, now = Date.now()) {
        if (!container?.parentElement || !poses?.size || !HandStow.isOpen(now) || prefersReducedMotion()) {
            return 0;
        }
        const leaving = [...container.querySelectorAll(HandStow.CARD_SELECTOR)].filter(element =>
            !kept.has(element.dataset.cardId)
            && element.dataset.cardsId === stackId
            && poses.has(element.dataset.cardId)
            && HandStow.#shown(element));
        if (!leaving.length) {
            return 0;
        }
        const layer = HandStow.#layerOf(container);
        leaving.forEach((element, rank) => {
            const pose = poses.get(element.dataset.cardId);
            HandStow.#strip(element);
            Object.assign(element.style, {
                left: `${pose.left}px`,
                top: `${pose.top}px`,
                width: `${pose.width}px`,
                height: `${pose.height}px`,
                transform: pose.pose || "none"
            });
            layer.append(element);
            // De droite à gauche : la dernière carte de la main part la première.
            HandStow.#leave(element, layer, pose, (leaving.length - 1 - rank) * HandStow.STEP_MS);
        });
        return leaving.length;
    }

    /**
     * Dit si une carte se voit, et peut donc montrer sa sortie.
     *
     * @param {HTMLElement} element - L'élément de la carte.
     *
     * @returns {boolean} Vrai si la carte est visible et peut être animée.
     */
    static #shown(element) {
        if (typeof element.animate !== "function") {
            return false;
        }
        const style = window.getComputedStyle(element);
        return style.visibility !== "hidden" && style.opacity !== "0";
    }

    /**
     * Le calque des cartes qui partent d'une main, posé sur la zone de ses
     * cartes : créé à la première demande, il suit la zone là où elle est.
     *
     * @param {HTMLElement} container - Le conteneur des cartes de la main.
     *
     * @returns {HTMLElement} Le calque.
     */
    static #layerOf(container) {
        const previous = container.previousElementSibling;
        let layer = previous?.classList.contains(HandStow.LAYER_CLASS) ? previous : null;
        if (!layer) {
            layer = document.createElement("div");
            layer.className = HandStow.LAYER_CLASS;
            layer.setAttribute("aria-hidden", "true");
            // Avant la zone : les cartes qui restent passent devant celles qui partent.
            container.before(layer);
        }
        Object.assign(layer.style, {
            left: `${container.offsetLeft}px`,
            top: `${container.offsetTop}px`,
            // La zone des cartes défile de côté (`setupHorizontalScroll`) : le calque la suit.
            transform: container.style.transform
        });
        return layer;
    }

    /**
     * Retire à une carte qui part ce qui la désignait comme une carte de la
     * main — rien ne doit plus la compter, la jouer ni la faire glisser — et
     * les transitions de jouabilité qu'elle jouait.
     *
     * @param {HTMLElement} element - L'élément de la carte.
     *
     * @returns {void}
     */
    static #strip(element) {
        for (const name of HandStow.#IDENTITY) {
            element.removeAttribute(name);
        }
        element.classList.remove(...Object.keys(HandMotion.DURATION_MS).map(HandMotion.className));
    }

    /**
     * Joue la sortie d'une carte posée dans le calque, puis la retire — et le
     * calque avec elle, s'il est vide.
     *
     * @param {HTMLElement} element - L'élément de la carte.
     * @param {HTMLElement} layer   - Le calque qui la porte.
     * @param {object}      pose    - Sa pose relevée avant le redessin.
     * @param {number}      delay   - L'attente avant sa sortie, en millisecondes.
     *
     * @returns {void}
     */
    static #leave(element, layer, pose, delay) {
        const drop = (pose.height * HandStow.DROP).toFixed(1);
        // Même suite de transformations au départ et à l'arrivée : la carte
        // descend droit, sans que son inclinaison soit recalculée en route.
        const animation = element.animate([
            {opacity: 1, transform: `translateY(0px) ${pose.pose} scale(1)`},
            {opacity: 0, transform: `translateY(${drop}px) ${pose.pose} scale(${HandStow.SHRINK})`}
        ], {duration: HandStow.DURATION_MS, delay, easing: HandStow.EASING, fill: "forwards"});
        const done = () => {
            element.remove();
            if (!layer.childElementCount) {
                layer.remove();
            }
        };
        Promise.resolve(animation?.finished).then(done, done);
    }
}
