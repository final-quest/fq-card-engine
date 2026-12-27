import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import GridGlide from "../../src/domain/interface/window/grid-glide.js";

/**
 * Couvre le reclassement de la grille du grimoire et de l'encyclopédie : quand
 * un filtre change, ce qui reste affiché glisse de son ancienne place à la
 * nouvelle, et ce qui revient arrive en fondu.
 *
 * La page de test ne calcule aucune mise en page : la place de chaque élément
 * à l'écran lui est donnée ici, comme le navigateur la donnerait.
 */

let grid;
let previousMatchMedia;

/**
 * Donne à un élément sa place à l'écran, ou le masque.
 *
 * @param {Element} element - L'élément.
 * @param {?object} rect    - Sa place (`left`, `top`, et `height` au besoin), ou null s'il est masqué.
 *
 * @returns {Element} L'élément.
 */
function placed(element, rect) {
    const box = rect ? {left: rect.left, top: rect.top, width: 90, height: rect.height ?? 120} : {left: 0, top: 0, width: 0, height: 0};
    element.getBoundingClientRect = () => ({...box, right: box.left + box.width, bottom: box.top + box.height});
    Object.defineProperty(element, "offsetParent", {configurable: true, get: () => (rect ? grid : null)});
    return element;
}

/**
 * Un élément de la grille, à sa place, capable de jouer une animation.
 *
 * @param {string}  className - Sa classe : carte, en-tête de classe, état « aucun résultat ».
 * @param {?object} rect      - Sa place à l'écran, ou null s'il est masqué.
 *
 * @returns {Element} L'élément, posé dans la grille.
 */
function givenItem(className, rect) {
    const element = document.createElement("div");
    element.className = className;
    element.animate = vi.fn(() => ({cancel: vi.fn()}));
    grid.append(element);
    return placed(element, rect);
}

const givenCard = rect => givenItem("fq-spellbook-card", rect);

beforeEach(() => {
    previousMatchMedia = window.matchMedia;
    grid = document.createElement("div");
    grid.className = "fq-spellbook-grid";
    // La grille occupe l'écran de 100 à 600 px de haut.
    grid.getBoundingClientRect = () => ({left: 0, top: 100, width: 800, height: 500, right: 800, bottom: 600});
    document.body.append(grid);
});

afterEach(() => {
    window.matchMedia = previousMatchMedia;
    grid.remove();
});

describe("snapshot — la place de chaque élément affiché, relevée avant le filtre", () => {
    it("relève les cartes, les en-têtes de classe et l'état « aucun résultat » qui sont affichés", () => {
        const header = givenItem("fq-spellbook-group-header", {left: 0, top: 100, height: 30});
        const card = givenCard({left: 10, top: 140});
        const none = givenItem("fq-spellbook-no-results", {left: 0, top: 300, height: 40});

        const places = GridGlide.snapshot(grid);

        expect([...places.keys()]).toEqual([header, card, none]);
        expect(places.get(card)).toEqual({left: 10, top: 140, height: 120});
        expect(places.get(header)).toEqual({left: 0, top: 100, height: 30});
    });

    it("ce qui est masqué n'est pas relevé", () => {
        givenCard(null);
        const shown = givenCard({left: 10, top: 140});

        expect([...GridGlide.snapshot(grid).keys()]).toEqual([shown]);
    });

    it("ce qui n'est ni carte ni en-tête n'est pas relevé", () => {
        givenItem("fq-spellbook-cards", {left: 0, top: 130});

        expect(GridGlide.snapshot(grid).size).toBe(0);
    });

    it("sans grille : rien à relever", () => {
        expect(GridGlide.snapshot(null)).toBeNull();
    });

    it("animations réduites : rien n'est relevé, donc rien ne bougera", () => {
        window.matchMedia = vi.fn(() => ({matches: true}));
        givenCard({left: 10, top: 140});

        expect(GridGlide.snapshot(grid)).toBeNull();
    });
});

describe("play — ce qui reste glisse de son ancienne place à la nouvelle", () => {
    it("la carte repart de la place relevée et rejoint la sienne en 240 ms", () => {
        const card = givenCard({left: 210, top: 300});
        const places = GridGlide.snapshot(grid);
        placed(card, {left: 10, top: 140});

        expect(GridGlide.play(grid, places)).toBe(1);

        expect(card.animate).toHaveBeenCalledExactlyOnceWith(
            [{translate: "200.0px 160.0px"}, {translate: "0 0"}],
            {duration: 240, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)"}
        );
    });

    it("les en-têtes de classe glissent comme les cartes", () => {
        const header = givenItem("fq-spellbook-group-header", {left: 0, top: 420, height: 30});
        const places = GridGlide.snapshot(grid);
        placed(header, {left: 0, top: 250, height: 30});

        GridGlide.play(grid, places);

        expect(header.animate.mock.calls[0][0][0]).toEqual({translate: "0.0px 170.0px"});
    });

    it("ce qui n'a pas bougé ne joue rien", () => {
        const card = givenCard({left: 10, top: 140});
        const places = GridGlide.snapshot(grid);

        expect(GridGlide.play(grid, places)).toBe(0);
        expect(card.animate).not.toHaveBeenCalled();
    });

    it("un déplacement de moins d'un demi-pixel est tenu pour nul", () => {
        const card = givenCard({left: 10, top: 140});
        const places = GridGlide.snapshot(grid);
        placed(card, {left: 10.4, top: 140.3});

        expect(GridGlide.play(grid, places)).toBe(0);
        expect(card.animate).not.toHaveBeenCalled();
    });

    it("un demi-pixel suffit, dans un sens comme dans l'autre", () => {
        const across = givenCard({left: 10, top: 140});
        const down = givenCard({left: 110, top: 140});
        const places = GridGlide.snapshot(grid);
        placed(across, {left: 10.5, top: 140});
        placed(down, {left: 110, top: 139.5});

        expect(GridGlide.play(grid, places)).toBe(2);
    });

    it("ce qui a été masqué par le filtre disparaît d'un coup", () => {
        const card = givenCard({left: 10, top: 140});
        const places = GridGlide.snapshot(grid);
        placed(card, null);

        expect(GridGlide.play(grid, places)).toBe(0);
        expect(card.animate).not.toHaveBeenCalled();
    });

    it("ce qui n'est à l'écran ni avant ni après ne joue rien", () => {
        const card = givenCard({left: 10, top: 900});
        const places = GridGlide.snapshot(grid);
        placed(card, {left: 10, top: 700});

        expect(GridGlide.play(grid, places)).toBe(0);
        expect(card.animate).not.toHaveBeenCalled();
    });

    it("ce qui entre à l'écran en glissant est joué", () => {
        const card = givenCard({left: 10, top: 900});
        const places = GridGlide.snapshot(grid);
        placed(card, {left: 10, top: 400});

        expect(GridGlide.play(grid, places)).toBe(1);
    });

    it("ce qui sort de l'écran en glissant est joué aussi", () => {
        const card = givenCard({left: 10, top: 400});
        const places = GridGlide.snapshot(grid);
        placed(card, {left: 10, top: 900});

        expect(GridGlide.play(grid, places)).toBe(1);
    });

    it("le bord de l'écran ne compte pas : un élément qui le touche seulement est hors de vue", () => {
        const above = givenCard({left: 10, top: -40, height: 120});
        const below = givenCard({left: 110, top: 620});
        const places = GridGlide.snapshot(grid);
        placed(above, {left: 10, top: -20, height: 120});
        placed(below, {left: 110, top: 600});

        expect(GridGlide.play(grid, places)).toBe(0);
    });
});

describe("play — ce qui revient arrive en fondu", () => {
    it("la carte que le filtre masquait arrive d'un peu plus bas, un peu plus petite, en 220 ms", () => {
        const card = givenCard(null);
        const places = GridGlide.snapshot(grid);
        placed(card, {left: 10, top: 140});

        expect(GridGlide.play(grid, places)).toBe(1);

        expect(card.animate).toHaveBeenCalledExactlyOnceWith(
            [{opacity: 0, translate: "0 8px", scale: "0.96"}, {opacity: 1, translate: "0 0", scale: "1"}],
            {duration: 220, easing: "ease-out"}
        );
    });

    it("l'état « aucun résultat » arrive en fondu lui aussi", () => {
        const none = givenItem("fq-spellbook-no-results", null);
        const places = GridGlide.snapshot(grid);
        placed(none, {left: 0, top: 200, height: 40});

        GridGlide.play(grid, places);

        expect(none.animate.mock.calls[0][0][0].opacity).toBe(0);
    });

    it("ce qui revient hors de l'écran ne joue rien", () => {
        const card = givenCard(null);
        const places = GridGlide.snapshot(grid);
        placed(card, {left: 10, top: 900});

        expect(GridGlide.play(grid, places)).toBe(0);
        expect(card.animate).not.toHaveBeenCalled();
    });
});

describe("play — un filtre qui change pendant le mouvement", () => {
    it("le glissement en cours est arrêté avant que la nouvelle place soit mesurée", () => {
        const card = givenCard({left: 210, top: 300});
        let places = GridGlide.snapshot(grid);
        placed(card, {left: 10, top: 140});
        GridGlide.play(grid, places);
        const first = card.animate.mock.results[0].value;
        const order = [];
        first.cancel.mockImplementation(() => order.push("arrêt"));

        places = GridGlide.snapshot(grid);
        placed(card, {left: 110, top: 140});
        const measure = card.getBoundingClientRect;
        card.getBoundingClientRect = () => {
            order.push("mesure");
            return measure();
        };
        GridGlide.play(grid, places);

        expect(first.cancel).toHaveBeenCalledOnce();
        expect(order).toEqual(["arrêt", "mesure"]);
        expect(card.animate).toHaveBeenCalledTimes(2);
    });

    it("un élément arrêté qui ne bouge plus n'est pas arrêté deux fois", () => {
        const card = givenCard({left: 210, top: 300});
        let places = GridGlide.snapshot(grid);
        placed(card, {left: 10, top: 140});
        GridGlide.play(grid, places);
        const first = card.animate.mock.results[0].value;

        places = GridGlide.snapshot(grid);
        GridGlide.play(grid, places);
        GridGlide.play(grid, GridGlide.snapshot(grid));

        expect(first.cancel).toHaveBeenCalledOnce();
        expect(card.animate).toHaveBeenCalledOnce();
    });

    it("le glissement d'un élément masqué entre-temps n'est pas touché", () => {
        const card = givenCard({left: 210, top: 300});
        let places = GridGlide.snapshot(grid);
        placed(card, {left: 10, top: 140});
        GridGlide.play(grid, places);
        const first = card.animate.mock.results[0].value;

        places = GridGlide.snapshot(grid);
        placed(card, null);
        GridGlide.play(grid, places);

        expect(first.cancel).not.toHaveBeenCalled();
    });
});

describe("play — ce qui ne joue rien", () => {
    it("sans relevé — animations réduites : la grille se recompose d'un coup", () => {
        const card = givenCard({left: 10, top: 140});

        expect(GridGlide.play(grid, null)).toBe(0);
        expect(card.animate).not.toHaveBeenCalled();
    });

    it("sans grille : rien", () => {
        expect(GridGlide.play(null, new Map())).toBe(0);
    });

    it("navigateur sans animations pilotées par le code : l'élément est ignoré", () => {
        const card = givenCard({left: 210, top: 300});
        const places = GridGlide.snapshot(grid);
        placed(card, {left: 10, top: 140});
        card.animate = undefined;

        expect(GridGlide.play(grid, places)).toBe(0);
    });

    it("un navigateur qui ne rend aucune animation n'empêche pas le reclassement suivant", () => {
        const card = givenCard({left: 210, top: 300});
        card.animate = vi.fn();
        let places = GridGlide.snapshot(grid);
        placed(card, {left: 10, top: 140});
        GridGlide.play(grid, places);

        places = GridGlide.snapshot(grid);
        placed(card, {left: 110, top: 140});

        expect(() => GridGlide.play(grid, places)).not.toThrow();
        expect(card.animate).toHaveBeenCalledTimes(2);
    });
});
