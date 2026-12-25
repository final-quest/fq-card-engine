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

/**
 * Ce qu'une barre de main fournit pour faire révéler ses cartes piochées.
 *
 * @typedef {object} RevealSource
 * @property {number|string} id           - L'identifiant de la barre : ses cartes forment une
 *                                          rangée, aspirée vers elle à la fin.
 * @property {string}        [label]      - Le nom de son personnage, affiché au-dessus de sa
 *                                          rangée quand plusieurs mains sont révélées ensemble.
 * @property {Function}      renderCard   - `async card => Element` : la carte rendue face avant.
 * @property {Function}      [backImage]  - `card => string` : l'image de son dos.
 * @property {Function}      [fit]        - `root => void` : ajuste les descriptions une fois les
 *                                          cartes à l'écran.
 * @property {Function}      [takeBanner] - `() => ?{title: string, detail: ?string}` : la bannière
 *                                          de remélange en attente, consommée par l'appel.
 */

/**
 * RÉVÉLATION DE PIOCHE — la mise en scène des cartes qu'un joueur vient de
 * piocher : un voile noir plein écran, les cartes arrivent DOS VISIBLE, se
 * retournent d'elles-mêmes, restent lisibles un instant puis sont « aspirées »
 * vers leur barre de main. Purement locale et cosmétique : aucun effet sur le
 * moteur, aucun socket. Un clic n'importe où accélère ou passe l'animation.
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
     * @returns {{id: *, el: Element, row: Element, cards: Element[]}} La rangée.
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
        return {id: source.id, el, row, cards: []};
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

        // Rend les cartes d'une barre et les pose dans SA rangée, créée au besoin.
        const add = async (from, batch) => {
            const fresh = batch.filter(card => !shown.has(keyOf(card)));
            fresh.forEach(card => shown.add(keyOf(card)));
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
            const elements = await Promise.all(fresh.map(async card => {
                const el = await from.renderCard(card);
                el.classList.add("fq-draw-reveal-card");
                wrapCardFaces(el, {flipClass: FLIP_CLASS, backClass: BACK_CLASS, backImg: from.backImage?.(card)});
                return el;
            }));
            let group = groups.find(candidate => candidate.id === from.id);
            if (!group) {
                group = DrawReveal.#buildGroup(from);
                groups.push(group);
                stage.appendChild(group.el);
            }
            elements.forEach(el => {
                // Les cartes d'une rangée entrent et se retournent l'une après l'autre.
                el.style.setProperty("--fq-reveal-delay", (group.cards.length * STAGGER_MS) + "ms");
                group.row.appendChild(el);
                group.cards.push(el);
            });
            arrange();
            if (overlay.isConnected) {
                from.fit?.(overlay);
            }
        };

        // Dernière étape, d'où qu'on vienne : le voile quitte l'écran. L'écran
        // n'est libéré que si c'est bien cette révélation qui l'occupe encore.
        const close = () => {
            phase = "done";
            clearTimeout(guard);
            overlay.remove();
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

        // Phase finale : chaque rangée accélère vers SA main, puis éclat + nettoyage.
        const finish = () => {
            if (phase === "out" || phase === "done") {
                return;
            }
            phase = "out";
            clearTimers();
            const landings = new Map();
            groups.forEach(group => {
                const landing = DrawReveal.#aimAtHand(group);
                landings.set(landing.hx + ":" + landing.hy, landing);
            });
            overlay.classList.add("fq-draw-reveal-out");
            timers.push(setTimeout(() => landings.forEach(burstAt), 430));
            timers.push(setTimeout(close, 900));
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
            throw e;
        }
        // Le rendu des cartes est asynchrone : une révélation ouverte entre-temps
        // a pris la main, et monter ce voile-ci le superposerait au sien.
        if (token !== DrawReveal.token) {
            release();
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
