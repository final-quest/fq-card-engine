import DamageTraits from "../../engine/roll/damage-traits.js";

// Classe du « fantôme » : la copie de la carte qui porte toute l'animation
// (cf. styles/card-engine/card-play.css).
const GHOST_CLASS = "fq-card-play";

// Classe posée sur la carte de la main le temps de l'envol : elle s'efface
// pour que son fantôme ne la double pas.
const AWAY_CLASS = "fq-card--played";

// Durée de l'animation, en millisecondes. Doit rester calée sur
// `--fq-card-play-ms` (styles/card-engine/card-play.css) : passé ce délai, le
// fantôme est retiré, que l'animation ait tourné ou non (onglet en
// arrière-plan, animations réduites par le système).
const PLAY_DURATION_MS = 1000;

// Nombre d'étincelles lâchées quand la carte se dissout.
const SPARK_COUNT = 18;

// Course maximale de l'envol, en hauteurs de carte : la carte fait un pas vers
// le centre de l'écran, elle ne le traverse pas — sur un grand écran comme sur
// un petit, et où que la main soit posée.
const MAX_TRAVEL_IN_CARDS = 2.2;

// Les variables de mise en page que la main pose sur son conteneur
// (styles/card-engine/root.css) et dont le visuel d'une carte dépend.
const HAND_VARIABLES = Object.freeze(["--fq-scale", "--fq-card-w", "--fq-card-h"]);

// Ce que `checkVisibility` doit regarder en plus de `display` : une carte
// rendue invisible par `visibility`. L'option a changé de nom au fil des
// versions du navigateur ; les deux sont données, l'inconnue est ignorée.
const VISIBILITY_CHECK = Object.freeze({visibilityProperty: true, checkVisibilityCSS: true});

// Le point visé, en parts de la fenêtre : son centre, un peu au-dessus du milieu.
const AIM = Object.freeze({x: 0.5, y: 0.42});

/**
 * L'envol d'une carte jouée : elle quitte la main vers le plateau, se redresse,
 * s'illumine à la couleur de son élément, puis se dissout en étincelles.
 *
 * L'animation ne porte pas sur la carte de la main mais sur une COPIE, le
 * « fantôme », posée en position fixe exactement par-dessus elle. La main peut
 * donc se redessiner pendant l'envol — la carte part à la défausse dès qu'elle
 * est jouée — sans que l'animation s'interrompe, et rien n'attend sa fin : le
 * jeu de la carte ne lui doit ni son rythme ni son résultat.
 *
 * Purement cosmétique et LOCAL au client qui joue : les autres joueurs ne
 * voient que l'effet de la carte sur le plateau.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class CardPlayAnimation {

    /** La teinte d'une carte sans dégâts ni soin (l'or de l'interface). */
    static TONE_DEFAULT = "default";

    /** La teinte d'une carte de soin. */
    static TONE_HEAL = "heal";

    /**
     * Joue l'envol de la carte, à partir de sa place dans la main. Sans carte
     * visible à l'écran (carte jouée depuis une sélection, main repliée ou non
     * affichée, contexte sans DOM), il n'y a rien à animer et la promesse est
     * tenue aussitôt.
     *
     * Une erreur de mise en scène est consignée et étouffée : un effet
     * cosmétique ne doit jamais faire échouer le jeu d'une carte.
     *
     * @param {Card}   card        - La carte jouée.
     * @param {object} cardContent - Le choix joué (ses dégâts ou son soin donnent la teinte).
     *
     * @returns {Promise<void>} Résolue quand le fantôme a disparu.
     */
    static play(card, cardContent) {
        const element = CardPlayAnimation.#find(card);
        if (!element) {
            return Promise.resolve();
        }
        let ghost;
        try {
            ghost = CardPlayAnimation.#ghostOf(element, CardPlayAnimation.toneOf(cardContent));
            if (!ghost) {
                return Promise.resolve();
            }
            document.body.append(ghost);
        } catch (error) {
            console.error("fq-card-engine | Animation de la carte jouée impossible", error);
            ghost?.remove();
            return Promise.resolve();
        }
        element.classList.add(AWAY_CLASS);
        return new Promise(resolve => {
            setTimeout(() => {
                ghost.remove();
                // La carte restée en main (rejouable, passive, carte du MJ)
                // reparaît ; celle qui est partie a déjà été retirée par le
                // rendu de la main, et ce retrait de classe ne touche plus rien.
                element.classList.remove(AWAY_CLASS);
                resolve();
            }, PLAY_DURATION_MS + 80);
        });
    }

    /**
     * La teinte d'un choix : le premier type de dégâts de sa formule
     * (`2d6[fire]` → `fire`), à défaut « heal » s'il soigne, à défaut la teinte
     * par défaut. La feuille de style donne sa couleur à chaque teinte ; une
     * teinte qu'elle ne connaît pas garde l'or par défaut.
     *
     * @param {?object} cardContent - Le choix joué.
     *
     * @returns {string} La teinte, en minuscules.
     */
    static toneOf(cardContent) {
        const [damageType] = DamageTraits.elementsOf(cardContent?.damage);
        if (damageType) {
            return damageType;
        }
        return cardContent?.heal ? CardPlayAnimation.TONE_HEAL : CardPlayAnimation.TONE_DEFAULT;
    }

    /**
     * L'élément de la carte dans la main affichée, ou null.
     *
     * @param {?Card} card - La carte jouée.
     *
     * @returns {?Element} L'élément de carte.
     */
    static #find(card) {
        if (!card?.id || typeof document === "undefined") {
            return null;
        }
        const ofHand = card.parent?.id ? `[data-cards-id="${card.parent.id}"]` : "";
        return document.querySelector(`.fq-card-engine-card[data-card-id="${card.id}"]${ofHand}`);
    }

    /**
     * Construit le fantôme d'une carte : sa copie, posée exactement sur elle,
     * avec sa course et ses étincelles.
     *
     *     .fq-card-play          le trajet
     *       .fq-card-play-frame  la carte : inclinaison, taille, lueur, disparition
     *         .fq-card-play-body la copie du visuel
     *         .fq-card-play-veil le voile de lumière qui la balaie
     *       .fq-card-play-flash  l'éclat final
     *       .fq-card-play-spark  les étincelles
     *
     * @param {Element} element - La carte de la main.
     * @param {string}  tone    - La teinte de la carte.
     *
     * @returns {?Element} Le fantôme, prêt à être posé dans le document, ou
     *                     null si la carte n'est pas visible (main repliée).
     */
    static #ghostOf(element, tone) {
        // Le rectangle englobant d'une carte inclinée par l'éventail a le même
        // centre qu'elle : c'est lui qui place le fantôme, et non le coin.
        const rect = element.getBoundingClientRect();
        if (!rect.width || !rect.height || element.checkVisibility?.(VISIBILITY_CHECK) === false) {
            return null;
        }
        const center = {x: rect.left + rect.width / 2, y: rect.top + rect.height / 2};
        const width = element.offsetWidth || rect.width;
        const height = element.offsetHeight || rect.height;
        const travel = CardPlayAnimation.#travel(center, height);

        const ghost = CardPlayAnimation.#element(GHOST_CLASS);
        ghost.dataset.tone = tone;
        const set = (name, value) => ghost.style.setProperty(name, value);
        set("--play-x", `${(center.x - width / 2).toFixed(1)}px`);
        set("--play-y", `${(center.y - height / 2).toFixed(1)}px`);
        set("--play-w", `${width}px`);
        set("--play-h", `${height}px`);
        set("--play-tilt", `${CardPlayAnimation.#tiltOf(element)}deg`);
        set("--play-dx", `${travel.x.toFixed(1)}px`);
        set("--play-dy", `${travel.y.toFixed(1)}px`);
        // Les mesures de carte sont des variables posées sur le conteneur des
        // mains : hors de lui, le fantôme doit les emporter pour que le visuel
        // copié garde les siennes.
        const computed = getComputedStyle(element);
        for (const name of HAND_VARIABLES) {
            const value = computed.getPropertyValue(name).trim();
            if (value) {
                set(name, value);
            }
        }

        const body = CardPlayAnimation.#element(GHOST_CLASS + "-body");
        const visual = element.querySelector(".fq-card-inner")?.cloneNode(true);
        if (visual) {
            CardPlayAnimation.#detachIds(visual);
            body.append(visual);
        }
        const frame = CardPlayAnimation.#element(GHOST_CLASS + "-frame");
        frame.append(body, CardPlayAnimation.#element(GHOST_CLASS + "-veil"));
        ghost.append(frame, CardPlayAnimation.#element(GHOST_CLASS + "-flash"),
            ...CardPlayAnimation.#sparks(width, height));
        return ghost;
    }

    /**
     * La course de l'envol : un pas vers le point visé de la fenêtre, borné à
     * {@link MAX_TRAVEL_IN_CARDS} hauteurs de carte.
     *
     * @param {{x: number, y: number}} center - Le centre de la carte, à l'écran.
     * @param {number} cardHeight             - La hauteur de la carte.
     *
     * @returns {{x: number, y: number}} Le déplacement, en pixels.
     */
    static #travel(center, cardHeight) {
        const x = window.innerWidth * AIM.x - center.x;
        const y = window.innerHeight * AIM.y - center.y;
        const distance = Math.hypot(x, y);
        const limit = cardHeight * MAX_TRAVEL_IN_CARDS;
        if (!distance || distance <= limit) {
            return {x, y};
        }
        return {x: x * limit / distance, y: y * limit / distance};
    }

    /**
     * L'inclinaison que l'éventail de la main donne à la carte, en degrés :
     * le fantôme part incliné comme elle, puis se redresse.
     *
     * @param {Element} element - La carte de la main.
     *
     * @returns {number} L'angle, 0 pour une carte droite.
     */
    static #tiltOf(element) {
        const match = /rotate\((-?\d+(?:\.\d+)?)deg\)/.exec(element.style?.transform ?? "");
        return match ? Number(match[1]) : 0;
    }

    /**
     * Les étincelles de la dissolution : chacune reçoit son point de départ sur
     * la carte, sa course vers le haut, sa taille et son instant. Tailles et
     * courses se mesurent en parts de la carte : une main agrandie garde des
     * étincelles à sa mesure.
     *
     * @param {number} width  - La largeur de la carte.
     * @param {number} height - La hauteur de la carte.
     *
     * @returns {Element[]} Les étincelles.
     */
    static #sparks(width, height) {
        const between = (min, max) => min + Math.random() * (max - min);
        return Array.from({length: SPARK_COUNT}, () => {
            const spark = CardPlayAnimation.#element(GHOST_CLASS + "-spark");
            const set = (name, value) => spark.style.setProperty(name, value);
            set("--s", `${(between(0.06, 0.12) * width).toFixed(1)}px`);
            // La carte a grandi quand elles partent : elles naissent sur toute
            // sa surface agrandie, d'où ces bornes hors de 0–100 %.
            set("--ox", `${between(-25, 125).toFixed(1)}%`);
            set("--oy", `${between(-25, 90).toFixed(1)}%`);
            set("--sx", `${(between(-0.4, 0.4) * width).toFixed(1)}px`);
            set("--sy", `${(between(-1.35, -0.6) * height).toFixed(1)}px`);
            set("--at", between(0.5, 0.64).toFixed(3));
            set("--span", between(0.34, 0.46).toFixed(3));
            return spark;
        });
    }

    /**
     * Rend à la copie des identifiants SVG qui lui sont propres. L'illustration
     * d'une carte est un motif SVG désigné par son identifiant : laissée telle
     * quelle, la copie irait chercher le motif de l'ORIGINALE, qui s'efface
     * puis disparaît pendant l'envol — et perdrait son image avec elle.
     *
     * @param {Element} root - Le visuel copié.
     *
     * @returns {void}
     */
    static #detachIds(root) {
        const renamed = new Map();
        for (const node of root.querySelectorAll("svg [id]")) {
            const id = node.getAttribute("id");
            renamed.set(id, id + "-play");
            node.setAttribute("id", id + "-play");
        }
        if (!renamed.size) {
            return;
        }
        for (const node of root.querySelectorAll("svg *")) {
            for (const attribute of node.attributes) {
                let value = attribute.value;
                for (const [from, to] of renamed) {
                    value = value.replaceAll(`url(#${from})`, `url(#${to})`);
                    if (value === "#" + from) {
                        value = "#" + to;
                    }
                }
                if (value !== attribute.value) {
                    attribute.value = value;
                }
            }
        }
    }

    /**
     * Un `div` portant la classe donnée.
     *
     * @param {string} className - La classe de l'élément.
     *
     * @returns {Element} L'élément.
     */
    static #element(className) {
        const node = document.createElement("div");
        node.className = className;
        return node;
    }
}
