import {wrapCardFaces} from "./card-flip.js";
import UiSound from "../ui-sound.js";

// Structure de retournement d'une carte révélée (styles/card-engine/draw-reveal.css).
const FLIP_CLASS = "fq-draw-reveal-flipper";
const BACK_CLASS = "fq-draw-reveal-back";

// Taille d'une carte à l'échelle 1, en pixels (--fq-card-w / --fq-card-h).
const CARD_W = 94;
const CARD_H = 130;

// Hauteur réservée au nom du personnage au-dessus de sa rangée, en pixels.
const LABEL_ALLOWANCE = 44;

// Part de sa largeur dont une carte recouvre sa voisine quand plusieurs mains
// se partagent l'écran (styles/card-engine/draw-reveal.css) : les rangées se
// resserrent en éventail, et les cartes y gagnent en taille.
const MULTI_OVERLAP = 0.12;

// Décalage d'entrée et de retournement entre deux cartes d'une même rangée.
const STAGGER_MS = 90;

// Sortie « chaque carte à sa place » : la durée du vol d'une carte vers sa
// place en main, et le décalage entre deux départs d'une même rangée. La
// première doit rester calée sur l'animation `fq-draw-reveal-glide`
// (styles/card-engine/draw-reveal.css).
const GLIDE_MS = 560;
const GLIDE_STAGGER_MS = 70;

// Le temps laissé à la dernière carte posée avant que le voile quitte l'écran.
const LANDING_REST_MS = 80;

// Sortie « aspirée d'un bloc » : l'éclat à l'arrivée dans la main, puis la fin.
const SUCTION_BURST_MS = 430;
const SUCTION_MS = 900;

// Classes de la sortie « chaque carte à sa place » : sur la rangée, qui ne
// bouge plus, et sur chacune de ses cartes, qui porte son propre trajet.
const GLIDE_GROUP_CLASS = "fq-draw-reveal-group--glide";
const GLIDE_CARD_CLASS = "fq-draw-reveal-card--glide";

/**
 * Ce qu'une barre de main fournit pour faire révéler ses cartes piochées.
 *
 * @typedef {object} RevealSource
 * @property {number|string} id           - L'identifiant de la barre : ses cartes forment une
 *                                          rangée, qui la rejoint à la fin.
 * @property {string}        [label]      - Le nom de son personnage, affiché au-dessus de sa
 *                                          rangée quand plusieurs mains sont révélées ensemble.
 * @property {Function}      renderCard   - `async card => Element` : la carte rendue face avant.
 * @property {Function}      [backImage]  - `card => string` : l'image de son dos.
 * @property {Function}      [fit]        - `root => void` : ajuste les descriptions une fois les
 *                                          cartes à l'écran.
 * @property {Function}      [takeBanner] - `() => ?{title: string, detail: ?string}` : la bannière
 *                                          de remélange en attente, consommée par l'appel.
 * @property {Function}      [slot]       - `card => ?Element` : la carte telle qu'elle est posée
 *                                          dans la main, ou null si elle n'y est pas visible.
 *                                          Quand toutes les cartes d'une rangée en ont une, chacune
 *                                          va se poser sur la sienne au lieu d'être aspirée.
 * @property {Function}      [settle]     - `(cards, landed) => void` : ces cartes n'attendent plus
 *                                          leur révélation. La barre, qui les tenait cachées dans
 *                                          sa main, les y montre ; `landed` est vrai quand elles
 *                                          viennent de s'y poser.
 */

/**
 * RÉVÉLATION DE PIOCHE — la mise en scène des cartes qu'un joueur vient de
 * piocher : un voile noir plein écran, les cartes arrivent DOS VISIBLE, se
 * retournent d'elles-mêmes, restent lisibles un instant puis rejoignent leur
 * barre de main. Purement locale et cosmétique : aucun effet sur le moteur,
 * aucun socket. Un clic n'importe où accélère ou passe l'animation.
 *
 * DEUX SORTIES, choisies rangée par rangée. Quand la barre sait où chacune de
 * ses cartes est posée dans sa main (`RevealSource.slot`), chaque carte GLISSE
 * jusqu'à sa place, à la taille et à l'inclinaison qu'elle y a. Sinon — main
 * repliée, tronquée, hors de l'écran — la rangée entière est ASPIRÉE vers le
 * centre de la barre, dans un éclat.
 *
 * Les cartes piochées sont en main dès la pioche. La barre les y tient
 * cachées le temps de leur révélation, et c'est la révélation qui les lui
 * rend (`RevealSource.settle`) : à l'atterrissage de chacune, à l'aspiration
 * de sa rangée, et QUOI QU'IL ARRIVE quand le voile quitte l'écran — coupé,
 * dépassé ou en échec, il ne laisse aucune carte cachée derrière lui.
 *
 * UNE SEULE révélation occupe l'écran. Quand plusieurs mains piochent coup sur
 * coup — l'ouverture d'un combat, où chaque personnage reçoit sa main —, elles
 * partagent la même : chaque barre y a sa rangée, sous le nom de son
 * personnage, et chaque rangée file vers sa propre barre. Tant que les cartes
 * à l'écran sont encore dos visible, une pioche qui survient les REJOINT
 * ({@link DrawReveal.join}) ; une fois le retournement parti, il est trop tard
 * pour s'y glisser, et la nouvelle pioche chasse la révélation en cours
 * ({@link DrawReveal.cancel}) pour jouer la sienne.
 *
 * Rien n'est mis en file d'attente : les cartes d'une révélation chassée ne
 * sont pas rejouées. Elles sont déjà en main.
 *
 * Le module ne connaît ni les cartes ni Foundry : la barre lui donne de quoi
 * rendre les siennes ({@link RevealSource}).
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class DrawReveal {
    /**
     * Numéro de la dernière révélation ouverte. Chaque révélation retient le
     * sien et renonce à monter à l'écran s'il a été dépassé pendant le rendu,
     * asynchrone, de ses cartes.
     *
     * @type {number}
     */
    static token = 0;

    /**
     * De quoi couper net la révélation à l'écran, ou null quand aucune ne
     * s'affiche.
     *
     * @type {Function|null}
     */
    static cancel = null;

    /**
     * De quoi glisser des cartes dans la révélation en cours tant qu'elle n'a
     * pas retourné les siennes — `(source, cards) => boolean`, false si elle
     * ne les prend plus —, ou null quand aucune n'en accepte.
     *
     * @type {Function|null}
     */
    static join = null;

    /**
     * Indique si une révélation est en cours : en préparation, ou à l'écran.
     * Hors de là, plus aucune carte n'attend d'être rendue à sa main.
     *
     * @returns {boolean} True tant qu'une révélation n'a pas quitté l'écran.
     */
    static get busy() {
        return DrawReveal.join !== null || DrawReveal.cancel !== null;
    }

    /**
     * Calcule le déplacement qui pose une carte révélée sur sa place en main.
     *
     * La carte tourne et change de taille autour de son point d'ancrage
     * (`transform-origin`), pas autour de son centre : `pivot` est l'écart qui
     * va de cet ancrage au centre de la carte, mesuré sur la carte droite et à
     * sa taille de révélation. Le déplacement rattrape ce que l'inclinaison de
     * départ, celle d'arrivée et le changement de taille font parcourir au
     * centre.
     *
     * @param {object} options
     * @param {{x: number, y: number}} options.from          - Le centre de la carte, à l'écran.
     * @param {{x: number, y: number}} options.to            - Le centre de sa place en main.
     * @param {{x: number, y: number}} [options.pivot]       - De l'ancrage au centre de la carte.
     * @param {number}                 [options.tilt=0]        - Son inclinaison de départ, en degrés.
     * @param {number}                 [options.landingTilt=0] - Son inclinaison en main, en degrés.
     * @param {number}                 [options.scale=1]       - Sa taille en main, rapportée à sa taille révélée.
     *
     * @returns {{x: number, y: number}} Le déplacement, en pixels.
     */
    static flight({from, to, pivot = {x: 0, y: 0}, tilt = 0, landingTilt = 0, scale = 1}) {
        const turned = degrees => {
            const angle = degrees * Math.PI / 180;
            return {
                x: pivot.x * Math.cos(angle) - pivot.y * Math.sin(angle),
                y: pivot.x * Math.sin(angle) + pivot.y * Math.cos(angle)
            };
        };
        const leaving = turned(tilt);
        const landing = turned(landingTilt);
        return {
            x: to.x - from.x + leaving.x - scale * landing.x,
            y: to.y - from.y + leaving.y - scale * landing.y
        };
    }

    /**
     * Calcule l'échelle des cartes et le nombre de colonnes de rangées qui
     * font tenir la révélation à l'écran.
     *
     * Une seule main : les cartes sont aussi grandes que la hauteur d'écran le
     * permet, sans que la volée déborde en largeur. Plusieurs mains : les
     * rangées se répartissent sur autant de colonnes qu'il faut pour garder
     * les cartes les plus grandes possible, chaque rangée resserrée en
     * éventail.
     *
     * @param {number[]} counts          - Le nombre de cartes de chaque rangée.
     * @param {object}   viewport        - La fenêtre d'affichage.
     * @param {number}   viewport.width  - Sa largeur, en pixels.
     * @param {number}   viewport.height - Sa hauteur, en pixels.
     *
     * @returns {{scale: number, columns: number}} L'échelle des cartes et le nombre de colonnes.
     */
    static layout(counts, {width, height}) {
        const widest = Math.max(1, ...counts);
        if (counts.length <= 1) {
            const byHeight = (height * 0.55) / CARD_H;
            const byWidth = (width * 0.9) / (widest * CARD_W * 1.15);
            return {scale: Math.max(1.6, Math.min(byHeight, byWidth, 5)), columns: 1};
        }
        let best = {scale: 0, columns: 1};
        for (let columns = 1; columns <= counts.length; columns++) {
            const rows = Math.ceil(counts.length / columns);
            const byHeight = ((height * 0.82) / rows - LABEL_ALLOWANCE) / (CARD_H * 1.12);
            const rowWidth = CARD_W * (widest - MULTI_OVERLAP * (widest - 1));
            const byWidth = ((width * 0.9) / columns) * 0.92 / rowWidth;
            const scale = Math.min(byHeight, byWidth, 5);
            if (scale > best.scale) {
                best = {scale, columns};
            }
        }
        return {scale: Math.max(0.6, best.scale), columns: best.columns};
    }

    /**
     * Les durées des phases d'une révélation. Les rangées s'animent de front :
     * l'entrée et le retournement durent le temps de la plus longue. Le
     * maintien — le moment où les faces se lisent — croît avec le nombre de
     * cartes, plafonné ; chaque main de plus relève un peu le plafond.
     *
     * @param {number[]} counts - Le nombre de cartes de chaque rangée.
     *
     * @returns {{enterMs: number, flipMs: number, holdMs: number}} Les durées, en millisecondes.
     */
    static durations(counts) {
        const widest = Math.max(1, ...counts);
        const total = counts.reduce((sum, count) => sum + count, 0);
        return {
            enterMs: 500 + widest * STAGGER_MS,
            flipMs: 560 + widest * STAGGER_MS,
            holdMs: Math.min(1500 + total * 400, 3800 + Math.max(0, counts.length - 1) * 600)
        };
    }

    /**
     * Révèle les cartes qu'une barre vient de piocher : dans la révélation en
     * cours si elle accepte encore des cartes, sinon dans une nouvelle, qui
     * chasse celle de l'écran.
     *
     * @param {RevealSource} source - La barre qui a pioché.
     * @param {object[]}     cards  - Les cartes réellement piochées.
     *
     * @returns {Promise<void>} Résolue quand le voile est monté à l'écran, ou
     *                          aussitôt si les cartes ont rejoint une révélation en cours.
     */
    static async show(source, cards) {
        if (!Array.isArray(cards) || cards.length === 0) {
            return;
        }
        if (DrawReveal.join?.(source, cards)) {
            return;
        }
        DrawReveal.cancel?.();
        await DrawReveal.#open(source, cards);
    }

    /**
     * Monte la rangée d'une barre : le nom de son personnage et la ligne de
     * ses cartes.
     *
     * @param {RevealSource} source - La barre.
     *
     * @returns {{id: *, source: RevealSource, el: Element, row: Element, cards: Element[], drawn: object[]}}
     *          La rangée : sa barre, ses éléments, et pour chaque carte affichée (`cards`) la carte
     *          piochée qu'elle montre (`drawn`, dans le même ordre).
     */
    static #buildGroup(source) {
        const el = document.createElement("div");
        el.className = "fq-draw-reveal-group";
        const label = document.createElement("div");
        label.className = "fq-draw-reveal-group-label";
        label.textContent = source.label ?? "";
        const row = document.createElement("div");
        row.className = "fq-draw-reveal-row";
        el.append(label, row);
        return {id: source.id, source, el, row, cards: [], drawn: []};
    }

    /**
     * Monte la bannière de remélange : le titre doré, et sous lui le bilan de
     * fatigue en rouge quand le remélange a coûté un rang d'épuisement.
     *
     * @param {{title: string, detail: ?string}} banner - Ses deux lignes.
     *
     * @returns {Element} La bannière.
     */
    static #buildBanner({title, detail}) {
        const el = document.createElement("div");
        el.className = "fq-draw-reveal-banner";
        const titleLine = document.createElement("span");
        titleLine.className = "fq-draw-reveal-banner-title";
        titleLine.textContent = title;
        el.appendChild(titleLine);
        if (detail) {
            const detailLine = document.createElement("span");
            detailLine.className = "fq-draw-reveal-banner-fatigue";
            detailLine.textContent = detail;
            el.appendChild(detailLine);
        }
        return el;
    }

    /**
     * Vise la barre de main d'une rangée : pose sur elle le déplacement qui
     * l'y mène et renvoie son point d'arrivée à l'écran. Une barre introuvable
     * fait viser le bas de l'écran.
     *
     * @param {{id: *, el: Element}} group - La rangée.
     *
     * @returns {{hx: number, hy: number}} Le point d'arrivée, en pixels.
     */
    static #aimAtHand(group) {
        const target = document.getElementById("fq-card-engine-card-container-" + group.id);
        const to = target?.getBoundingClientRect();
        const hx = to?.width ? to.left + to.width / 2 : window.innerWidth / 2;
        const hy = to?.width ? to.top + to.height / 2 : window.innerHeight;
        const from = group.el.getBoundingClientRect();
        const cx = from.width ? from.left + from.width / 2 : window.innerWidth / 2;
        const cy = from.width ? from.top + from.height / 2 : window.innerHeight / 2;
        group.el.style.setProperty("--fq-reveal-out-x", (hx - cx) + "px");
        group.el.style.setProperty("--fq-reveal-out-y", (hy - cy) + "px");
        return {hx, hy};
    }

    /**
     * Mesure une carte à l'écran : son centre et sa taille de mise en page. Le
     * rectangle englobant d'une carte inclinée a le même centre qu'elle.
     *
     * @param {?Element} element - La carte.
     *
     * @returns {?{x: number, y: number, width: number, height: number}} Ses mesures, ou null
     *          si elle n'occupe aucune place à l'écran.
     */
    static #measure(element) {
        const rect = element?.getBoundingClientRect?.();
        if (!rect?.width || !rect.height) {
            return null;
        }
        return {
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2,
            width: element.offsetWidth || rect.width,
            height: element.offsetHeight || rect.height
        };
    }

    /**
     * L'inclinaison que l'éventail de la main donne à une carte, en degrés.
     *
     * @param {Element} element - La carte de la main.
     *
     * @returns {number} L'angle, 0 pour une carte droite.
     */
    static #fanTiltOf(element) {
        const match = /rotate\((-?\d+(?:\.\d+)?)deg\)/.exec(element.style?.transform ?? "");
        return match ? Number(match[1]) : 0;
    }

    /**
     * L'écart qui va du point d'ancrage d'une carte (`transform-origin`) à son
     * centre. Nul quand l'ancrage ne se lit pas : la carte tourne alors autour
     * de son centre.
     *
     * @param {Element} element                               - La carte.
     * @param {{width: number, height: number}} size          - Sa taille de mise en page.
     *
     * @returns {{x: number, y: number}} L'écart, en pixels.
     */
    static #pivotOf(element, {width, height}) {
        const [x, y] = String(getComputedStyle(element).transformOrigin ?? "").split(" ").map(parseFloat);
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
            return {x: 0, y: 0};
        }
        return {x: width / 2 - x, y: height / 2 - y};
    }

    /**
     * Vise, pour chaque carte d'une rangée, sa place dans la main : pose sur
     * elle le trajet qui l'y mène, à la taille et à l'inclinaison qu'elle y a,
     * et son rang de départ. Tout ou rien : une seule carte sans place visible,
     * et la rangée n'est pas touchée — elle sera aspirée d'un bloc.
     *
     * @param {{source: RevealSource, el: Element, cards: Element[], drawn: object[]}} group - La rangée.
     *
     * @returns {boolean} True si chaque carte de la rangée a reçu son trajet.
     */
    static #aimAtSlots(group) {
        if (group.cards.length === 0 || typeof group.source.slot !== "function") {
            return false;
        }
        const slots = group.drawn.map(card => group.source.slot(card));
        const landings = slots.map(slot => DrawReveal.#measure(slot));
        if (landings.some(landing => landing === null)) {
            return false;
        }
        group.el.classList.add(GLIDE_GROUP_CLASS);
        group.cards.forEach((el, index) => {
            const landing = landings[index];
            const landingTilt = DrawReveal.#fanTiltOf(slots[index]);
            const here = DrawReveal.#measure(el) ?? {x: landing.x, y: landing.y, width: landing.width, height: landing.height};
            const tilt = parseFloat(el.style.getPropertyValue("--fq-reveal-rot")) || 0;
            const scale = landing.width / here.width;
            const travel = DrawReveal.flight({
                from: here, to: landing, pivot: DrawReveal.#pivotOf(el, here), tilt, landingTilt, scale
            });
            el.style.setProperty("--fq-reveal-glide-x", travel.x.toFixed(1) + "px");
            el.style.setProperty("--fq-reveal-glide-y", travel.y.toFixed(1) + "px");
            el.style.setProperty("--fq-reveal-glide-rot", landingTilt + "deg");
            el.style.setProperty("--fq-reveal-glide-scale", scale.toFixed(4));
            el.style.setProperty("--fq-reveal-glide-delay", (index * GLIDE_STAGGER_MS) + "ms");
            el.classList.add(GLIDE_CARD_CLASS);
        });
        return true;
    }

    /**
     * Ouvre une révélation et la mène jusqu'à sa sortie d'écran.
     *
     * @param {RevealSource} source - La barre dont la pioche ouvre la révélation.
     * @param {object[]}     cards  - Ses cartes piochées.
     *
     * @returns {Promise<void>} Résolue quand le voile est monté à l'écran ; la
     *                          suite de l'animation se déroule ensuite seule.
     */
    static async #open(source, cards) {
        const token = ++DrawReveal.token;

        const overlay = document.createElement("div");
        overlay.className = "fq-draw-reveal-overlay";
        const stage = document.createElement("div");
        stage.className = "fq-draw-reveal-stage";
        overlay.appendChild(stage);

        // Une rangée par barre, dans l'ordre où les pioches sont arrivées.
        const groups = [];
        // Les cartes déjà montrées : deux barres ouvertes sur la même main
        // annoncent chacune la même pioche, qui ne se révèle qu'une fois.
        const shown = new Set();
        const keyOf = card => card?.id ?? card?._id ?? card;
        const counts = () => groups.map(group => group.cards.length);

        // Machine à états : prepare (rendu des cartes) → enter (dos visible) →
        // flip (retournement) → charge (illumination immobile) → out
        // (aspiration) → done.
        let phase = "prepare";
        const timers = [];
        const clearTimers = () => {
            timers.forEach(clearTimeout);
            timers.length = 0;
        };
        let guard = null;
        let flipMs = 0;
        let flipStartedAt = 0;

        // Répartit les rangées à l'écran et ouvre chacune en éventail.
        const arrange = () => {
            const {scale, columns} = DrawReveal.layout(counts(), {width: window.innerWidth, height: window.innerHeight});
            stage.style.setProperty("--fq-scale", scale);
            stage.style.setProperty("--fq-reveal-columns", columns);
            stage.classList.toggle("fq-draw-reveal-multi", groups.length > 1);
            groups.forEach(group => group.cards.forEach((el, i) => {
                el.style.setProperty("--fq-reveal-rot", ((i - (group.cards.length - 1) / 2) * 5) + "deg");
            }));
        };

        // Rend à leur main les cartes que cette révélation tient encore : sans
        // effet pour celles qui s'y sont déjà posées.
        const settleAll = () => groups.forEach(group => group.source.settle?.(group.drawn, false));

        // Rend les cartes d'une barre et les pose dans SA rangée, créée au besoin.
        const add = async (from, batch) => {
            const fresh = batch.filter(card => !shown.has(keyOf(card)));
            fresh.forEach(card => shown.add(keyOf(card)));
            // Une carte qu'une autre barre montre déjà ne sera pas révélée par
            // celle-ci : dans sa main, elle n'attend rien.
            const repeated = batch.filter(card => !fresh.includes(card));
            if (repeated.length > 0) {
                from.settle?.(repeated, false);
            }
            const banner = from.takeBanner?.();
            if (banner && !overlay.querySelector(".fq-draw-reveal-banner")) {
                overlay.appendChild(DrawReveal.#buildBanner(banner));
            }
            if (fresh.length === 0) {
                return;
            }
            // Face avant rendue par la barre, à l'identique de sa main ; la
            // structure de retournement montre le dos d'abord, la face
            // n'arrive qu'au demi-tour.
            let elements;
            try {
                elements = await Promise.all(fresh.map(async card => {
                    const el = await from.renderCard(card);
                    el.classList.add("fq-draw-reveal-card");
                    wrapCardFaces(el, {flipClass: FLIP_CLASS, backClass: BACK_CLASS, backImg: from.backImage?.(card)});
                    return el;
                }));
            } catch (e) {
                from.settle?.(fresh, false);
                throw e;
            }
            // Le voile a quitté l'écran pendant le rendu : ces cartes n'y
            // monteront plus.
            if (phase === "done") {
                from.settle?.(fresh, false);
                return;
            }
            let group = groups.find(candidate => candidate.id === from.id);
            if (!group) {
                group = DrawReveal.#buildGroup(from);
                groups.push(group);
                stage.appendChild(group.el);
            }
            elements.forEach((el, index) => {
                // Les cartes d'une rangée entrent et se retournent l'une après l'autre.
                el.style.setProperty("--fq-reveal-delay", (group.cards.length * STAGGER_MS) + "ms");
                group.row.appendChild(el);
                group.cards.push(el);
                group.drawn.push(fresh[index]);
            });
            arrange();
            if (overlay.isConnected) {
                from.fit?.(overlay);
            }
        };

        // Dernière étape, d'où qu'on vienne : le voile quitte l'écran, et plus
        // aucune carte ne reste cachée dans sa main. L'écran n'est libéré que
        // si c'est bien cette révélation qui l'occupe encore.
        const close = () => {
            phase = "done";
            clearTimeout(guard);
            overlay.remove();
            settleAll();
            release();
            if (DrawReveal.cancel === cancel) {
                DrawReveal.cancel = null;
            }
        };

        // Coupe net cette révélation, minuteries comprises : c'est ce que la
        // pioche suivante appelle pour prendre sa place à l'écran.
        const cancel = () => {
            clearTimers();
            close();
        };

        // Éclat lumineux à l'arrivée des cartes dans une main.
        const burstAt = ({hx, hy}) => {
            const burst = document.createElement("div");
            burst.className = "fq-draw-reveal-burst";
            burst.style.left = hx + "px";
            burst.style.top = hy + "px";
            overlay.appendChild(burst);
            setTimeout(() => burst.remove(), 700);
        };

        // Une carte se pose : sa place en main se montre, elle s'efface. Elle
        // garde sa place dans la rangée — la retirer déplacerait ses voisines
        // encore en vol.
        const land = (group, index) => {
            group.cards[index].style.visibility = "hidden";
            group.source.settle?.([group.drawn[index]], true);
        };

        // Phase finale : chaque rangée rejoint SA main. Ses cartes glissent
        // chacune à leur place quand la barre les y voit toutes ; sinon la
        // rangée est aspirée d'un bloc, dans un éclat.
        const finish = () => {
            if (phase === "out" || phase === "done") {
                return;
            }
            phase = "out";
            clearTimers();
            const bursts = new Map();
            let closeMs = 0;
            groups.forEach(group => {
                if (DrawReveal.#aimAtSlots(group)) {
                    group.cards.forEach((el, index) => {
                        const landsMs = index * GLIDE_STAGGER_MS + GLIDE_MS;
                        timers.push(setTimeout(() => land(group, index), landsMs));
                        closeMs = Math.max(closeMs, landsMs + LANDING_REST_MS);
                    });
                    return;
                }
                // Aspirée d'un bloc : ses cartes, déjà en main, s'y montrent
                // pendant que le voile se lève.
                group.source.settle?.(group.drawn, false);
                const burst = DrawReveal.#aimAtHand(group);
                bursts.set(burst.hx + ":" + burst.hy, burst);
                closeMs = Math.max(closeMs, SUCTION_MS);
            });
            overlay.classList.add("fq-draw-reveal-out");
            timers.push(setTimeout(() => bursts.forEach(burstAt), SUCTION_BURST_MS));
            timers.push(setTimeout(close, closeMs || SUCTION_MS));
        };

        // Retournement : les cartes, jusque-là dos visible, dévoilent leur face.
        // Plus aucune pioche ne peut s'y joindre. L'instant de départ est retenu
        // pour qu'un clic ne réclame plus que le temps de retournement RESTANT.
        const flip = () => {
            if (phase !== "enter") {
                return;
            }
            phase = "flip";
            release();
            flipStartedAt = Date.now();
            overlay.classList.add("fq-draw-reveal-flipped");
        };

        // Illumination : les cartes restent immobiles et s'éclairent avant le lancement.
        const charge = chargeMs => {
            if (phase !== "enter" && phase !== "flip") {
                return;
            }
            phase = "charge";
            overlay.classList.add("fq-draw-reveal-charge");
            timers.push(setTimeout(finish, chargeMs));
        };

        // (Ré)arme le déroulé : le retournement démarre une fois toutes les
        // cartes arrivées, le maintien ne court qu'ensuite. Une pioche qui
        // rejoint la révélation le réarme : ses cartes ont le temps d'entrer.
        const arm = () => {
            clearTimers();
            const {enterMs, flipMs: turnMs, holdMs} = DrawReveal.durations(counts());
            flipMs = turnMs;
            timers.push(setTimeout(() => {
                flip();
                timers.push(setTimeout(() => charge(400), turnMs + holdMs));
            }, enterMs));
            // Garde-fou, hors de `timers` : quoi qu'il advienne de la machine à
            // états, le voile finit par quitter l'écran plutôt que d'y rester figé.
            clearTimeout(guard);
            guard = setTimeout(() => {
                if (phase !== "done") {
                    clearTimers();
                    close();
                }
            }, enterMs + turnMs + holdMs + 2000);
        };

        // Les pioches s'ajoutent l'une après l'autre, dans leur ordre d'arrivée.
        let queue = add(source, cards);
        const join = (from, batch) => {
            if (phase !== "prepare" && phase !== "enter") {
                return false;
            }
            // Le retournement attend ces cartes : il est réarmé une fois qu'elles sont posées.
            clearTimers();
            queue = queue.then(() => add(from, batch))
                .catch(e => console.error("fq-card-engine | Cartes piochées non ajoutées à la révélation", e))
                .then(() => {
                    if (phase === "enter") {
                        arm();
                    }
                });
            return true;
        };
        const release = () => {
            if (DrawReveal.join === join) {
                DrawReveal.join = null;
            }
        };
        DrawReveal.join = join;

        try {
            await queue;
        } catch (e) {
            release();
            settleAll();
            throw e;
        }
        // Le rendu des cartes est asynchrone : une révélation ouverte entre-temps
        // a pris la main, et monter ce voile-ci le superposerait au sien. Ses
        // cartes ne seront pas montrées : elles retrouvent leur main.
        if (token !== DrawReveal.token) {
            phase = "done";
            release();
            settleAll();
            return;
        }

        document.body.appendChild(overlay);
        UiSound.play(UiSound.EVENT.DRAW);
        source.fit?.(overlay);
        // Force un reflow avant de déclencher l'entrée (sinon la transition est ignorée).
        void overlay.offsetWidth;
        overlay.classList.add("fq-draw-reveal-in");
        phase = "enter";
        DrawReveal.cancel = cancel;
        arm();

        // Clic = accélère : retournement sans attendre le maintien, illumination
        // courte puis aspiration, ou fin immédiate.
        overlay.addEventListener("click", () => {
            if (phase === "enter" || phase === "flip") {
                const started = flipStartedAt;
                clearTimers();
                flip();
                const rest = started ? Math.max(0, flipMs - (Date.now() - started)) : flipMs;
                timers.push(setTimeout(() => charge(140), rest));
            } else if (phase === "charge") {
                finish();
            } else {
                clearTimers();
                close();
            }
        });
    }
}
