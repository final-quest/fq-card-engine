import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import HandGlide from "../../src/domain/interface/window/hand-glide.js";

/**
 * Couvre le resserrement de la main : la main étant redessinée de zéro à
 * chaque changement, la pose de chaque carte est relevée avant le redessin,
 * puis chaque carte redessinée repart de la pose qu'elle avait et glisse à sa
 * nouvelle place.
 *
 * La page de test ne calcule aucune mise en page : la place de chaque carte
 * dans sa main lui est donnée ici, comme le navigateur la donnerait.
 */

const FAN = "rotate(-4.00deg) translateY(-3.8px)";

let zone;
let previousMatchMedia;

/**
 * Donne à une carte la place qu'elle occuperait dans sa main.
 *
 * @param {HTMLElement} element  - L'élément de la carte.
 * @param {object}      [layout] - Sa place : `left`, `top`, `width`, `height`, et `shown` (affichée ou non).
 *
 * @returns {HTMLElement} L'élément.
 */
function placed(element, {left = 0, top = 0, width = 94, height = 130, shown = true} = {}) {
    const values = {offsetLeft: left, offsetTop: top, offsetWidth: width, offsetHeight: height};
    for (const [name, value] of Object.entries(values)) {
        Object.defineProperty(element, name, {configurable: true, get: () => value});
    }
    Object.defineProperty(element, "offsetParent", {configurable: true, get: () => (shown ? element.parentElement : null)});
    return element;
}

/**
 * Une carte de la main, à sa place, avec sa pose d'éventail.
 *
 * @param {string} id        - L'identifiant de la carte.
 * @param {object} [layout]  - Sa place dans la main (cf. `placed`).
 * @param {string} [fan]     - Sa transformation d'éventail.
 *
 * @returns {HTMLElement} L'élément, posé dans la main.
 */
function givenCard(id, layout = {}, fan = FAN) {
    const element = document.createElement("div");
    element.className = "fq-card";
    element.dataset.cardId = id;
    element.style.transform = fan;
    element.animate = vi.fn();
    zone.append(element);
    return placed(element, layout);
}

/**
 * Redessine la main de zéro, comme le fait la barre : la pose des cartes est
 * relevée, la main vidée, puis les cartes neuves sont retenues et posées.
 *
 * @param {Array<[string, object, string?]>} cards - Les cartes de la main redessinée.
 *
 * @returns {{poses: Map, cards: Object<string, HTMLElement>}} Les poses relevées et les cartes neuves.
 */
function redraw(cards) {
    const poses = HandGlide.snapshot(zone);
    zone.replaceChildren();
    const fresh = {};
    for (const [id, layout, fan] of cards) {
        const element = document.createElement("div");
        element.className = "fq-card";
        element.dataset.cardId = id;
        element.animate = vi.fn();
        HandGlide.hold(element, poses);
        zone.append(element);
        element.style.transform = fan ?? FAN;
        fresh[id] = placed(element, layout);
    }
    return {poses, cards: fresh};
}

beforeEach(() => {
    previousMatchMedia = window.matchMedia;
    zone = document.createElement("div");
    zone.className = "fq-card-zone";
    document.body.append(zone);
});

afterEach(() => {
    window.matchMedia = previousMatchMedia;
    zone.remove();
});

describe("snapshot — la pose de chaque carte, relevée avant le redessin", () => {
    it("relève la place, la taille et la transformation de chaque carte, par identifiant", () => {
        givenCard("c1", {left: 0, top: 4});
        givenCard("c2", {left: 71, top: 2}, "rotate(2.00deg) translateY(-1.9px)");

        const poses = HandGlide.snapshot(zone);

        expect([...poses.keys()]).toEqual(["c1", "c2"]);
        expect(poses.get("c1")).toEqual({left: 0, top: 4, width: 94, height: 130, pose: FAN});
        expect(poses.get("c2")).toEqual({left: 71, top: 2, width: 94, height: 130, pose: "rotate(2.00deg) translateY(-1.9px)"});
    });

    it("une carte sans transformation a une pose vide", () => {
        givenCard("c1", {}, "none");

        expect(HandGlide.snapshot(zone).get("c1").pose).toBe("");
    });

    it("main qui n'est pas affichée — barre masquée, repliée : rien à relever", () => {
        givenCard("c1", {shown: false});

        expect(HandGlide.snapshot(zone).size).toBe(0);
    });

    it("sans conteneur : rien à relever", () => {
        expect(HandGlide.snapshot(null).size).toBe(0);
    });

    it("animations réduites : rien n'est relevé, donc rien ne glissera", () => {
        window.matchMedia = vi.fn(() => ({matches: true}));
        givenCard("c1");

        expect(HandGlide.snapshot(zone).size).toBe(0);
    });
});

describe("hold — une carte déjà dans la main ne rejoue pas le déploiement de l'éventail", () => {
    it("une carte qui était déjà là : sa transition est coupée", () => {
        givenCard("c1");
        const poses = HandGlide.snapshot(zone);
        const fresh = document.createElement("div");
        fresh.dataset.cardId = "c1";

        expect(HandGlide.hold(fresh, poses)).toBe(true);
        expect(fresh.style.transition).toBe("none");
    });

    it("une carte qui arrive : elle garde sa transition, et se déploie comme avant", () => {
        givenCard("c1");
        const poses = HandGlide.snapshot(zone);
        const fresh = document.createElement("div");
        fresh.dataset.cardId = "nouvelle";

        expect(HandGlide.hold(fresh, poses)).toBe(false);
        expect(fresh.style.transition).toBe("");
    });

    it("sans élément ou sans relevé : rien à retenir", () => {
        expect(HandGlide.hold(null, new Map())).toBe(false);
        expect(HandGlide.hold(document.createElement("div"), null)).toBe(false);
    });
});

describe("play — chaque carte repart de la pose qu'elle avait et glisse à sa nouvelle place", () => {
    it("une carte partie : sa voisine de droite glisse depuis son ancienne place, avec son ancienne inclinaison", () => {
        givenCard("c1", {left: 0});
        givenCard("partie", {left: 71});
        givenCard("c3", {left: 142, top: 3}, "rotate(4.00deg) translateY(-3.8px)");

        const {poses, cards} = redraw([
            ["c1", {left: 0}],
            ["c3", {left: 71, top: 5}, "rotate(10.00deg) translateY(-9.5px)"]
        ]);
        const count = HandGlide.play(zone, poses);

        expect(count).toBe(1);
        expect(cards.c3.animate).toHaveBeenCalledExactlyOnceWith(
            [
                {transform: "translate(71.0px, -2.0px) rotate(4.00deg) translateY(-3.8px)"},
                {transform: "translate(0px, 0px) rotate(10.00deg) translateY(-9.5px)"}
            ],
            {duration: HandGlide.DURATION_MS, easing: HandGlide.EASING}
        );
    });

    it("une carte qui n'a ni bougé ni changé d'inclinaison reste immobile", () => {
        givenCard("c1", {left: 0});
        givenCard("partie", {left: 71});

        const {poses, cards} = redraw([["c1", {left: 0}]]);

        expect(HandGlide.play(zone, poses)).toBe(0);
        expect(cards.c1.animate).not.toHaveBeenCalled();
    });

    it("main redessinée sans changement — réserves, états : aucune carte ne bouge", () => {
        givenCard("c1", {left: 0});
        givenCard("c2", {left: 71}, "rotate(4.00deg) translateY(-3.8px)");

        const {poses, cards} = redraw([["c1", {left: 0}], ["c2", {left: 71}, "rotate(4.00deg) translateY(-3.8px)"]]);

        expect(HandGlide.play(zone, poses)).toBe(0);
        expect(cards.c1.animate).not.toHaveBeenCalled();
        expect(cards.c2.animate).not.toHaveBeenCalled();
    });

    it("une carte restée à sa place dont l'inclinaison change : elle pivote sans se déplacer", () => {
        givenCard("c1", {left: 0}, "rotate(-10.00deg) translateY(-9.5px)");
        givenCard("c2", {left: 71}, "rotate(0.00deg) translateY(0.0px)");
        givenCard("partie", {left: 142}, "rotate(10.00deg) translateY(-9.5px)");

        const {poses, cards} = redraw([
            ["c1", {left: 0}, "rotate(-10.00deg) translateY(-9.5px)"],
            ["c2", {left: 71}, "rotate(10.00deg) translateY(-9.5px)"]
        ]);

        expect(HandGlide.play(zone, poses)).toBe(1);
        expect(cards.c1.animate).not.toHaveBeenCalled();
        expect(cards.c2.animate.mock.calls[0][0]).toEqual([
            {transform: "translate(0.0px, 0.0px) rotate(0.00deg) translateY(0.0px)"},
            {transform: "translate(0px, 0px) rotate(10.00deg) translateY(-9.5px)"}
        ]);
    });

    it("des cartes arrivent : celles qui étaient là s'écartent en glissant, les nouvelles ne glissent pas", () => {
        givenCard("c1", {left: 0});
        givenCard("c2", {left: 71});

        const {poses, cards} = redraw([["c1", {left: 0}], ["nouvelle", {left: 71}], ["c2", {left: 142}]]);

        expect(HandGlide.play(zone, poses)).toBe(1);
        expect(cards.c2.animate.mock.calls[0][0][0]).toEqual({transform: `translate(-71.0px, 0.0px) ${FAN}`});
        expect(cards.nouvelle.animate).not.toHaveBeenCalled();
        expect(cards.c1.animate).not.toHaveBeenCalled();
    });

    it("main redessinée en plein glissement : la carte repart de la pose calculée à cet instant", () => {
        // La transformation calculée d'une carte en cours de glissement est
        // une matrice : elle est reprise telle quelle.
        givenCard("c1", {left: 71}, "matrix(0.99, 0.1, -0.1, 0.99, 31.5, -2)");

        const {poses, cards} = redraw([["c1", {left: 0}]]);
        HandGlide.play(zone, poses);

        expect(cards.c1.animate.mock.calls[0][0][0]).toEqual({
            transform: "translate(71.0px, 0.0px) matrix(0.99, 0.1, -0.1, 0.99, 31.5, -2)"
        });
    });

    it("les cartes retenues sont relâchées, qu'elles glissent ou non", () => {
        givenCard("c1", {left: 0});
        givenCard("c2", {left: 71});
        givenCard("partie", {left: 142});

        const {poses, cards} = redraw([["c1", {left: 0}], ["c2", {left: 60}]]);
        expect(cards.c1.style.transition).toBe("none");
        expect(cards.c2.style.transition).toBe("none");

        HandGlide.play(zone, poses);

        expect(cards.c1.style.transition).toBe("");
        expect(cards.c2.style.transition).toBe("");
    });

    it("une carte qui a changé de taille — sa main vient de changer de rôle — ne glisse pas", () => {
        givenCard("c1", {left: 0, width: 36, height: 49});
        givenCard("c2", {left: 27, width: 36, height: 49});

        const {poses, cards} = redraw([["c1", {left: 0}], ["c2", {left: 71}]]);

        expect(HandGlide.play(zone, poses)).toBe(0);
        expect(cards.c2.animate).not.toHaveBeenCalled();
        expect(cards.c2.style.transition).toBe("");
    });

    it("main masquée depuis le relevé : rien ne glisse, les cartes sont relâchées", () => {
        givenCard("c1", {left: 0});
        givenCard("c2", {left: 71});

        const {poses, cards} = redraw([["c2", {left: 0, shown: false}]]);

        expect(HandGlide.play(zone, poses)).toBe(0);
        expect(cards.c2.animate).not.toHaveBeenCalled();
        expect(cards.c2.style.transition).toBe("");
    });

    it("navigateur sans animations pilotées par le code : la carte prend sa place d'un coup, sans erreur", () => {
        givenCard("c1", {left: 71});

        const {poses, cards} = redraw([["c1", {left: 0}]]);
        cards.c1.animate = undefined;

        expect(HandGlide.play(zone, poses)).toBe(0);
        expect(cards.c1.style.transition).toBe("");
    });

    it("premier dessin de la main, ou relevé vide : rien à jouer", () => {
        const {poses, cards} = redraw([["c1", {left: 0}]]);

        expect(HandGlide.play(zone, poses)).toBe(0);
        expect(HandGlide.play(null, poses)).toBe(0);
        expect(HandGlide.play(zone, null)).toBe(0);
        expect(cards.c1.animate).not.toHaveBeenCalled();
        expect(cards.c1.style.transition).toBe("");
    });

    it("animations réduites : aucune carte n'est retenue ni mise en mouvement", () => {
        window.matchMedia = vi.fn(() => ({matches: true}));
        givenCard("c1", {left: 71});

        const {poses, cards} = redraw([["c1", {left: 0}]]);

        expect(cards.c1.style.transition).toBe("");
        expect(HandGlide.play(zone, poses)).toBe(0);
        expect(cards.c1.animate).not.toHaveBeenCalled();
    });
});
