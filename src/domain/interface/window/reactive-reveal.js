import ActorContext from "../../actor-context.js";
import TokenRef from "../../engine/shared/token-ref.js";
import ObjectUtils from "../../../core/utils/object.utils.js";
import DisplayCard from "../card-svg/display-card.js";

// Le visuel d'une carte, le même que dans la main et le dialogue de jeu.
const CARD_SVG_TEMPLATE = "modules/fq-card-engine/src/templates/partials/card-svg.hbs";

// Classes de la révélation (styles/card-engine/reactive-reveal.css) : le point
// d'ancrage posé sur l'écran — et sa variante « sous le jeton » —, la carte qui
// s'y déplace, ce qui tourne en elle, et ses deux côtés. Une carte sans dos
// connu n'a qu'un côté, visible des deux.
const REVEAL_CLASS = "fq-reactive-reveal";
const BELOW_CLASS = "fq-reactive-reveal--below";
const CARD_CLASS = "fq-reactive-reveal-card";
const SINGLE_CLASS = "fq-reactive-reveal-card--single";
const SPIN_CLASS = "fq-reactive-reveal-spin";
const SIDE_CLASS = "fq-reactive-reveal-side";
const BACK_CLASS = "fq-reactive-reveal-side--back";

// Durée de la révélation, en millisecondes. Doit rester calée sur
// `--fq-reactive-reveal-ms` (styles/card-engine/reactive-reveal.css) : passé ce
// délai la carte est retirée, que l'animation ait tourné ou non (onglet en
// arrière-plan, animations réduites par le système).
const REVEAL_MS = 1750;

// Largeur de la carte révélée, en pixels d'écran, et son rapport de forme
// (celui de `card-svg.hbs`). La taille ne suit PAS le zoom de la scène : la
// carte doit rester lisible sur une carte vue de loin.
const CARD_WIDTH = 164;
const CARD_RATIO = 693 / 508;

// L'écart entre la carte et son jeton, et la marge gardée avec les bords de la
// fenêtre, en pixels.
const TOKEN_GAP = 10;
const SCREEN_MARGIN = 8;

/**
 * La RÉVÉLATION d'une carte réactive qui se déclenche : la carte jaillit du
 * jeton de son porteur en tournant sur elle-même comme une toupie — face et
 * dos alternent —, s'arrête net face visible au-dessus de lui, y reste lisible
 * un instant, puis s'efface — le temps que son effet tombe.
 *
 * Elle se joue chez TOUS les clients (`ReactiveAnnounce`, puis socketlib), et
 * chacun la dessine d'après son propre exemplaire de la carte : le réseau ne
 * porte que des références. Une carte jouée face cachée ne montre que son dos,
 * des deux côtés, et un jeton que ce client ne voit pas ne révèle rien — ni la
 * carte, ni l'endroit où il se tient.
 *
 * La carte est un élément de la page, posé en position fixe sur le jeton : son
 * visuel est du SVG mêlé de HTML, que le canvas ne sait pas dessiner. Elle suit
 * donc son jeton image par image, pour rester sur lui quand la vue glisse ou
 * zoome, et disparaît avec lui. Elle se tient au-dessus de sa tête, ou sous ses
 * pieds quand le haut de la fenêtre ne lui laisse pas la place : elle ne
 * recouvre son jeton que faute de mieux.
 *
 * Purement cosmétique : rien ne l'attend, elle ne capte aucun clic, et une
 * erreur de mise en scène est consignée puis étouffée.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class ReactiveReveal {

    /**
     * La dernière révélation de chaque jeton, par ce qui y met fin : une seule
     * à la fois au-dessus d'un même jeton, la plus récente chassant la
     * précédente. Rien n'en est retiré : mettre fin à une révélation déjà
     * finie ne fait rien, et un jeton détruit emporte son entrée avec lui.
     * @type {WeakMap<object, Function>}
     */
    static #current = new WeakMap();

    /**
     * Révèle la carte annoncée au-dessus du jeton de son porteur. Point d'entrée
     * socketlib : ne reçoit que des références.
     *
     * Sans jeton visible sur la scène affichée, sans carte, ou sans rien à en
     * montrer, il n'y a rien à jouer et la promesse est tenue aussitôt.
     *
     * @param {object} [announcement] - L'annonce (cf. `ReactiveAnnouncement`).
     *
     * @returns {Promise<void>} Résolue quand la carte a quitté l'écran.
     */
    static async show(announcement) {
        try {
            const token = TokenRef.resolve(announcement?.token)?.object;
            // `visible` est ce que CE client voit du jeton : caché par le MJ ou
            // hors de vue, il ne doit rien trahir.
            if (!token || token.destroyed || !token.visible) {
                return;
            }
            const card = typeof announcement.card === "string" ? fromUuidSync(announcement.card) : null;
            // Tout est lu MAINTENANT, avant le premier `await` : la carte quitte
            // la main de son porteur dans l'instant qui suit.
            const face = card ? ReactiveReveal.#faceOf(card, announcement, token.actor) : null;
            if (!face) {
                return;
            }
            const element = await ReactiveReveal.#build(face);
            if (token.destroyed) {
                return;
            }
            await ReactiveReveal.#stage(token, element);
        } catch (error) {
            console.error("fq-card-engine | Révélation de la carte réactive impossible", error);
        }
    }

    /**
     * Ce qu'il faut montrer de la carte : son dos seul si elle se joue face
     * cachée, sinon son dos et les données de son visuel, calculées pour son
     * PORTEUR — les formules d'une carte parlent de celui qui la joue, pas de
     * celui qui regarde.
     *
     * @param {Card}    card         - La carte, telle que ce client la connaît.
     * @param {object}  announcement - L'annonce reçue.
     * @param {?object} bearer       - L'acteur du jeton porteur.
     *
     * @returns {?object} `{back}` pour une carte cachée, `{data, back}` pour une carte montrée
     *                    (`back` absent si elle n'a pas de dos), ou null s'il n'y a rien à montrer.
     */
    static #faceOf(card, announcement, bearer) {
        const choices = card.system?.fq?.choices ?? [];
        const choice = choices.find(cc => cc.name === announcement.choice) ?? choices[0];
        const back = DisplayCard.getImgFromCard(card, null);
        if (announcement.hidden === true || card.face == null || !choice) {
            return back ? {back} : null;
        }
        const options = {xValue: announcement.xValue ?? undefined, yValue: announcement.yValue ?? undefined};
        return {
            back,
            data: ActorContext.runAsSync(bearer, () => {
                const name = DisplayCard.getNameFromCard(card, card.face);
                const description = DisplayCard.getDescriptionFromCard(card, card.face, options);
                return {
                    img: DisplayCard.getImgFromCard(card, card.face),
                    name,
                    description,
                    descriptionSize: DisplayCard.getDescriptionSizeForCardSvg(description),
                    titleSize: DisplayCard.getTitleSizeForCardSvg(name),
                    svgUid: DisplayCard.nextSvgUid(),
                    ...DisplayCard.buildBubbleData(ObjectUtils.deepCopy(choice), card)
                };
            })
        };
    }

    /**
     * Construit l'élément de la révélation : l'ancrage, la carte qui s'y
     * déplace, ce qui tourne en elle, et ses deux côtés — celui qu'on lit à
     * l'arrêt, puis le dos qui passe pendant qu'elle tourne. Une carte jouée
     * face cachée porte son dos des deux côtés ; une carte sans dos connu n'a
     * qu'un côté.
     *
     * @param {object} face - Ce qu'il faut montrer (cf. {@link ReactiveReveal.#faceOf}).
     *
     * @returns {Promise<HTMLElement>} L'élément, pas encore dans la page.
     */
    static async #build(face) {
        const element = document.createElement("div");
        element.className = REVEAL_CLASS;
        element.setAttribute("aria-hidden", "true");
        element.style.setProperty("--reveal-w", `${CARD_WIDTH}px`);
        const card = document.createElement("div");
        card.className = CARD_CLASS;
        const spin = document.createElement("div");
        spin.className = SPIN_CLASS;
        const front = face.data ? document.createElement("div") : ReactiveReveal.#backSide(face.back);
        if (face.data) {
            front.className = SIDE_CLASS;
            front.innerHTML = await foundry.applications.handlebars.renderTemplate(CARD_SVG_TEMPLATE, face.data);
        }
        spin.append(front);
        if (face.back) {
            const back = ReactiveReveal.#backSide(face.back);
            back.classList.add(BACK_CLASS);
            spin.append(back);
        } else {
            card.classList.add(SINGLE_CLASS);
        }
        card.append(spin);
        element.append(card);
        return element;
    }

    /**
     * Un côté de carte qui montre son dos.
     *
     * @param {string} src - L'image du dos.
     *
     * @returns {HTMLElement} Le côté.
     */
    static #backSide(src) {
        const side = document.createElement("div");
        side.className = SIDE_CLASS;
        const image = document.createElement("img");
        image.alt = "";
        image.src = src;
        side.append(image);
        return side;
    }

    /**
     * Pose la révélation sur son jeton, la fait le suivre, et la retire à la fin.
     *
     * @param {object}      token   - Le jeton du porteur (placeable).
     * @param {HTMLElement} element - L'élément de la révélation.
     *
     * @returns {Promise<void>} Résolue quand la carte a quitté l'écran.
     */
    static #stage(token, element) {
        // Une carte chasse l'autre : deux révélations ne s'empilent pas sur un jeton.
        ReactiveReveal.#current.get(token)?.();
        ReactiveReveal.#place(element, token);
        document.body.append(element);
        DisplayCard.fitDescriptionSize(element);
        return new Promise(resolve => {
            let frame = 0;
            const end = () => {
                clearTimeout(timer);
                cancelAnimationFrame(frame);
                element.remove();
                resolve();
            };
            const follow = () => {
                // Le jeton est parti (supprimé, scène quittée) : sa carte part avec lui.
                if (token.destroyed) {
                    end();
                    return;
                }
                ReactiveReveal.#place(element, token);
                frame = requestAnimationFrame(follow);
            };
            const timer = setTimeout(end, REVEAL_MS + 80);
            ReactiveReveal.#current.set(token, end);
            frame = requestAnimationFrame(follow);
        });
    }

    /**
     * Cale la révélation sur son jeton, centrée sur lui : au-dessus de sa tête,
     * ou sous ses pieds quand il est trop près du haut de la fenêtre pour qu'elle
     * y tienne. La carte reste entière dans la fenêtre — un jeton au bord de
     * l'écran, ou hors de vue, la montre au plus près de lui.
     *
     * @param {HTMLElement} element - L'élément de la révélation.
     * @param {object}      token   - Le jeton du porteur (placeable).
     *
     * @returns {void}
     */
    static #place(element, token) {
        const zoom = game.canvas.stage?.scale?.x ?? 1;
        const height = token.h ?? 0;
        const head = game.canvas.clientCoordinatesFromCanvas({x: token.center.x, y: token.center.y - height / 2});
        const feet = head.y + height * zoom;
        const half = CARD_WIDTH / 2 + SCREEN_MARGIN;
        // La place qu'il faut à la carte d'un côté du jeton : sa hauteur, l'écart, la marge.
        const room = CARD_WIDTH * CARD_RATIO + TOKEN_GAP + SCREEN_MARGIN;
        const below = head.y < room && feet + room <= window.innerHeight;
        const x = Math.max(half, Math.min(head.x, window.innerWidth - half));
        const y = below ? feet : Math.max(room, Math.min(head.y, window.innerHeight - SCREEN_MARGIN));
        element.classList.toggle(BELOW_CLASS, below);
        element.style.setProperty("--reveal-x", `${Math.round(x)}px`);
        element.style.setProperty("--reveal-y", `${Math.round(y)}px`);
        // La carte surgit du CENTRE du jeton : la moitié de sa hauteur à l'écran.
        element.style.setProperty("--reveal-token-half", `${Math.round(height * zoom / 2)}px`);
    }
}
