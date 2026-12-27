import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import HandArrival from "../../src/domain/interface/window/hand-arrival.js";

/**
 * Couvre l'arrivée des cartes : une carte qui entre dans une main sans
 * révélation de pioche y tombe à sa place en se dévoilant, et plusieurs cartes
 * se suivent en cascade. La main étant redessinée de zéro à chaque changement,
 * le module retient par barre l'instant où chaque carte commence son arrivée.
 *
 * La page de test ne calcule aucune mise en page : la hauteur de chaque carte
 * lui est donnée ici.
 */

/** L'instant du premier redessin. */
const T0 = 80000;

let bar;
let zone;
let previousMatchMedia;

/**
 * Les cartes d'une main, telles que la barre les annonce.
 *
 * @param {string[]} ids    - Leurs identifiants, dans l'ordre de la main.
 * @param {string[]} [held] - Celles qui sont retenues pour leur révélation.
 *
 * @returns {Array<{id: string, held: boolean}>} Les cartes.
 */
const hand = (ids, held = []) => ids.map(id => ({id, held: held.includes(id)}));

/**
 * Une carte fraîchement dessinée, posée dans la zone.
 *
 * @param {string} id       - L'identifiant de la carte.
 * @param {number} [height] - Sa hauteur.
 *
 * @returns {HTMLElement} L'élément.
 */
function givenCard(id, height = 130) {
    const element = document.createElement("div");
    element.className = "fq-card";
    element.dataset.cardId = id;
    element.animate = vi.fn();
    Object.defineProperty(element, "offsetHeight", {configurable: true, get: () => height});
    zone.append(element);
    return element;
}

/**
 * Redessine la main de zéro, comme le fait la barre : les cartes sont
 * relevées, puis chacune est retenue, posée, et l'arrivée est jouée.
 *
 * @param {string[]} ids         - Les cartes de la main redessinée.
 * @param {number}   now         - L'instant du redessin.
 * @param {object}   [options]   - Le reste.
 * @param {string[]} [options.held]    - Les cartes retenues pour leur révélation.
 * @param {string}   [options.stackId] - L'identifiant de la main.
 *
 * @returns {Object<string, HTMLElement>} Les cartes neuves, par identifiant.
 */
function redraw(ids, now, {held = [], stackId = "main"} = {}) {
    HandArrival.track(bar, stackId, hand(ids, held), now);
    zone.replaceChildren();
    const fresh = {};
    for (const id of ids) {
        const element = document.createElement("div");
        element.className = "fq-card";
        element.dataset.cardId = id;
        element.animate = vi.fn();
        Object.defineProperty(element, "offsetHeight", {configurable: true, get: () => 130});
        HandArrival.hold(bar, element, id, now);
        zone.append(element);
        fresh[id] = element;
    }
    HandArrival.play(bar, zone, now);
    return fresh;
}

/** Le retard donné à l'arrivée d'une carte. */
const delayOf = card => card.animate.mock.calls[0]?.[1].delay;

beforeEach(() => {
    previousMatchMedia = window.matchMedia;
    bar = {};
    zone = document.createElement("div");
    zone.className = "fq-card-zone";
    document.body.append(zone);
});

afterEach(() => {
    window.matchMedia = previousMatchMedia;
    zone.remove();
});

describe("track — quelles cartes arrivent, et quand", () => {
    it("main vue pour la première fois : ses cartes étaient déjà là, aucune n'arrive", () => {
        expect(HandArrival.track(bar, "main", hand(["c1", "c2"]), T0)).toBe(0);
    });

    it("une carte de plus dans la main déjà affichée : elle arrive, tout de suite", () => {
        HandArrival.track(bar, "main", hand(["c1"]), T0);

        expect(HandArrival.track(bar, "main", hand(["c1", "c2"]), T0 + 5000)).toBe(1);
    });

    it("plusieurs cartes d'un coup : toutes arrivent", () => {
        HandArrival.track(bar, "main", hand([]), T0);

        expect(HandArrival.track(bar, "main", hand(["c1", "c2", "c3"]), T0 + 5000)).toBe(3);
    });

    it("la même main redessinée sans nouvelle carte : rien n'arrive", () => {
        HandArrival.track(bar, "main", hand(["c1", "c2"]), T0);

        expect(HandArrival.track(bar, "main", hand(["c1", "c2"]), T0 + 5000)).toBe(0);
    });

    it("carte retenue pour sa révélation de pioche : elle a déjà sa mise en scène", () => {
        HandArrival.track(bar, "main", hand(["c1"]), T0);

        expect(HandArrival.track(bar, "main", hand(["c1", "c2", "c3"], ["c2"]), T0 + 5000)).toBe(1);
    });

    it("barre qui change de personnage : les cartes de la nouvelle main étaient déjà là", () => {
        HandArrival.track(bar, "main", hand(["c1"]), T0);

        expect(HandArrival.track(bar, "autre", hand(["x1", "x2"]), T0 + 5000)).toBe(0);
    });

    it("chaque barre tient son propre relevé", () => {
        const other = {};
        HandArrival.track(bar, "main", hand(["c1"]), T0);

        expect(HandArrival.track(other, "main", hand(["c1", "c2"]), T0 + 5000)).toBe(0);
        expect(HandArrival.track(bar, "main", hand(["c1", "c2"]), T0 + 5000)).toBe(1);
    });

    it("animations réduites : rien n'arrive, mais les cartes sont relevées", () => {
        HandArrival.track(bar, "main", hand(["c1"]), T0);
        window.matchMedia = vi.fn(() => ({matches: true}));

        expect(HandArrival.track(bar, "main", hand(["c1", "c2"]), T0 + 5000)).toBe(0);

        window.matchMedia = previousMatchMedia;
        expect(HandArrival.track(bar, "main", hand(["c1", "c2"]), T0 + 5100)).toBe(0);
    });

    it("sans instant donné, l'horloge fait foi", () => {
        HandArrival.track(bar, "main", hand([]));

        expect(HandArrival.track(bar, "main", hand(["c1"]))).toBe(1);
        const card = givenCard("c1");
        expect(HandArrival.hold(bar, card, "c1")).toBe(true);
        expect(HandArrival.play(bar, zone)).toBe(1);
    });
});

describe("hold — une carte qui arrive ne se déploie pas depuis une pose à plat", () => {
    it("carte qui arrive : sa transition est coupée avant qu'elle entre dans la page", () => {
        HandArrival.track(bar, "main", hand([]), T0);
        HandArrival.track(bar, "main", hand(["c1"]), T0 + 5000);
        const card = document.createElement("div");

        expect(HandArrival.hold(bar, card, "c1", T0 + 5000)).toBe(true);
        expect(card.style.transition).toBe("none");
    });

    it("carte qui était déjà là : elle garde sa transition", () => {
        HandArrival.track(bar, "main", hand(["c1"]), T0);
        HandArrival.track(bar, "main", hand(["c1", "c2"]), T0 + 5000);
        const card = document.createElement("div");

        expect(HandArrival.hold(bar, card, "c1", T0 + 5000)).toBe(false);
        expect(card.style.transition).toBe("");
    });

    it("carte retenue pour sa révélation, carte inconnue, élément absent : rien", () => {
        HandArrival.track(bar, "main", hand([]), T0);
        HandArrival.track(bar, "main", hand(["c1"], ["c1"]), T0 + 5000);
        const card = document.createElement("div");

        expect(HandArrival.hold(bar, card, "c1", T0 + 5000)).toBe(false);
        expect(HandArrival.hold(bar, card, "inconnue", T0 + 5000)).toBe(false);
        expect(HandArrival.hold(bar, null, "c1", T0 + 5000)).toBe(false);
        expect(card.style.transition).toBe("");
    });

    it("arrivée terminée : la carte redessinée plus tard n'est plus retenue", () => {
        HandArrival.track(bar, "main", hand([]), T0);
        HandArrival.track(bar, "main", hand(["c1"]), T0 + 5000);
        const card = document.createElement("div");

        expect(HandArrival.hold(bar, card, "c1", T0 + 5000 + HandArrival.DURATION_MS - 1)).toBe(true);
        expect(HandArrival.hold(bar, document.createElement("div"), "c1", T0 + 5000 + HandArrival.DURATION_MS)).toBe(false);
    });
});

describe("play — la carte tombe à sa place en se dévoilant", () => {
    beforeEach(() => {
        redraw([], T0);
    });

    it("280 ms, vive puis posée en douceur ; la carte part de plus haut, invisible", () => {
        const {c1} = redraw(["c1"], T0 + 5000);

        expect(c1.animate).toHaveBeenCalledExactlyOnceWith(
            [{opacity: 0, translate: "0 -28.1px"}, {opacity: 1, translate: "0 0"}],
            {duration: 280, delay: 0, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)", fill: "backwards"}
        );
    });

    it("la hauteur de chute est à la mesure de la carte : une miniature tombe de moins haut", () => {
        HandArrival.track(bar, "main", hand(["c1"]), T0 + 5000);
        const card = givenCard("c1", 49);

        HandArrival.play(bar, zone, T0 + 5000);

        expect(card.animate.mock.calls[0][0][0].translate).toBe("0 -14.3px");
    });

    it("l'arrivée ne touche jamais à la transformation de la carte : le resserrement de la main garde la sienne", () => {
        const {c1} = redraw(["c1"], T0 + 5000);

        for (const frame of c1.animate.mock.calls[0][0]) {
            expect(Object.keys(frame).sort()).toEqual(["opacity", "translate"]);
        }
    });

    it("la carte retenue retrouve sa transition une fois l'éventail posé", () => {
        const {c1} = redraw(["c1"], T0 + 5000);

        expect(c1.style.transition).toBe("");
    });

    it("plusieurs cartes : en cascade de gauche à droite, 55 ms entre deux voisines", () => {
        const cards = redraw(["c1", "c2", "c3", "c4"], T0 + 5000);

        expect(Object.values(cards).map(delayOf)).toEqual([0, 55, 110, 165]);
        expect(HandArrival.STEP_MS).toBe(55);
    });

    it("le rang se compte parmi les cartes qui arrivent : celles déjà là ne jouent rien", () => {
        redraw(["a", "b"], T0 + 1000);

        const cards = redraw(["a", "n1", "b", "n2"], T0 + 5000);

        expect(cards.a.animate).not.toHaveBeenCalled();
        expect(cards.b.animate).not.toHaveBeenCalled();
        expect(delayOf(cards.n1)).toBe(0);
        expect(delayOf(cards.n2)).toBe(55);
    });

    it("carte retenue pour sa révélation : elle ne tombe pas, et ne prend pas de rang", () => {
        const cards = redraw(["c1", "c2", "c3"], T0 + 5000, {held: ["c2"]});

        expect(cards.c2.animate).not.toHaveBeenCalled();
        expect(cards.c2.style.transition).toBe("");
        expect(delayOf(cards.c1)).toBe(0);
        expect(delayOf(cards.c3)).toBe(55);
    });

    it("sa révélation finie, la carte est en main : elle ne tombe pas après coup", () => {
        redraw(["c1"], T0 + 5000, {held: ["c1"]});

        const {c1} = redraw(["c1"], T0 + 7000);

        expect(c1.animate).not.toHaveBeenCalled();
    });

    it("main redessinée en pleine chute : chaque carte reprend là où elle en était", () => {
        redraw(["c1", "c2", "c3"], T0 + 5000);

        const cards = redraw(["c1", "c2", "c3"], T0 + 5090);

        expect(Object.values(cards).map(delayOf)).toEqual([-90, -35, 20]);
        expect(cards.c1.style.transition).toBe("");
    });

    it("seconde vague pendant la première : elle prend la suite de la cascade", () => {
        redraw(["c1", "c2", "c3"], T0 + 5000);

        const cards = redraw(["c1", "c2", "c3", "c4", "c5"], T0 + 5090);

        expect(delayOf(cards.c4)).toBe(75);
        expect(delayOf(cards.c5)).toBe(130);
    });

    it("seconde vague longtemps après : elle part tout de suite", () => {
        redraw(["c1", "c2", "c3"], T0 + 5000);

        const cards = redraw(["c1", "c2", "c3", "c4", "c5"], T0 + 9000);

        expect(cards.c1.animate).not.toHaveBeenCalled();
        expect(delayOf(cards.c4)).toBe(0);
        expect(delayOf(cards.c5)).toBe(55);
    });

    it("arrivée terminée : la main redessinée ne rejoue rien", () => {
        redraw(["c1", "c2"], T0 + 5000);

        const cards = redraw(["c1", "c2"], T0 + 5000 + HandArrival.DURATION_MS);

        expect(cards.c1.animate).not.toHaveBeenCalled();
        // La seconde attendait son rang : elle n'a pas fini.
        expect(delayOf(cards.c2)).toBe(55 - HandArrival.DURATION_MS);
    });

    it("carte partie puis revenue : elle arrive de nouveau", () => {
        redraw(["c1"], T0 + 1000);
        redraw([], T0 + 2000);

        const {c1} = redraw(["c1"], T0 + 5000);

        expect(delayOf(c1)).toBe(0);
    });

    it("barre qui change de personnage en pleine chute : la nouvelle main ne joue rien", () => {
        redraw(["c1"], T0 + 5000);

        const cards = redraw(["x1", "x2"], T0 + 5050, {stackId: "autre"});

        expect(cards.x1.animate).not.toHaveBeenCalled();
        expect(cards.x2.animate).not.toHaveBeenCalled();
    });

    it("renvoie le nombre de cartes mises en mouvement", () => {
        redraw(["a"], T0 + 1000);
        HandArrival.track(bar, "main", hand(["a", "n1", "n2"]), T0 + 5000);
        ["a", "n1", "n2"].forEach(id => givenCard(id));

        expect(HandArrival.play(bar, zone, T0 + 5000)).toBe(2);
    });

    it("navigateur sans animations pilotées par le code : la carte retrouve sa transition, rien n'est joué", () => {
        HandArrival.track(bar, "main", hand(["c1"]), T0 + 5000);
        const card = givenCard("c1");
        card.animate = undefined;
        HandArrival.hold(bar, card, "c1", T0 + 5000);

        expect(HandArrival.play(bar, zone, T0 + 5000)).toBe(0);
        expect(card.style.transition).toBe("");
    });

    it("sans conteneur : rien", () => {
        HandArrival.track(bar, "main", hand(["c1"]), T0 + 5000);

        expect(HandArrival.play(bar, null, T0 + 5000)).toBe(0);
    });

    it("animations réduites : les cartes apparaissent d'un coup", () => {
        window.matchMedia = vi.fn(() => ({matches: true}));

        const cards = redraw(["c1", "c2"], T0 + 5000);

        expect(cards.c1.animate).not.toHaveBeenCalled();
        expect(cards.c2.animate).not.toHaveBeenCalled();
        expect(cards.c1.style.transition).toBe("");
    });
});
