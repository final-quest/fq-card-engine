import {afterEach, beforeEach, describe, expect, it} from "vitest";
import BoardLayout from "../../src/domain/interface/window/board-layout.js";
import HandLayout from "../../src/domain/interface/window/hand-layout.js";

/**
 * Couvre ce que la mise en page des mains doit à la disposition « main
 * principale » : l'éventail aplati et le recouvrement resserré d'une miniature
 * (`applyFan`), et la troncature en largeur, qui se juge sur la main principale
 * seule (`updateViewport`).
 */

let previousModule;

/**
 * Construit une barre de main et sa zone de cartes.
 *
 * @param {number}  count     - Le nombre de cartes.
 * @param {string}  [role]    - Classe de rôle de la barre (`fq-hand--mini`…).
 *
 * @returns {{hand: HTMLElement, zone: HTMLElement, cards: HTMLElement[]}} La barre.
 */
function makeHand(count, role = "") {
    const hand = document.createElement("div");
    hand.className = `fq-hand ${role}`.trim();
    const panel = document.createElement("div");
    panel.className = "fq-hand-panel";
    const zone = document.createElement("div");
    zone.className = "fq-card-zone";
    for (let i = 0; i < count; i++) {
        const card = document.createElement("div");
        card.className = "fq-card";
        zone.appendChild(card);
    }
    panel.appendChild(zone);
    hand.appendChild(panel);
    document.body.appendChild(hand);
    return {hand, zone, cards: Array.from(zone.children)};
}

/** L'angle, en degrés, que l'éventail a donné à une carte. */
function tilt(card) {
    return parseFloat(/rotate\(([-\d.]+)deg\)/.exec(card.style.transform)[1]);
}

beforeEach(() => {
    previousModule = globalThis.FqCardEngineModule;
    globalThis.FqCardEngineModule = {moduleName: "fq-card-engine", ...BoardLayout};
    document.body.innerHTML = "";
});

afterEach(() => {
    globalThis.FqCardEngineModule = previousModule;
});

describe("applyFan — l'éventail d'une miniature", () => {
    it("une main en grand garde son éventail, sans marge de miniature", () => {
        const {zone, cards} = makeHand(5, "fq-hand--main");

        BoardLayout.applyFan();

        expect(tilt(cards[0])).toBe(-10);
        expect(tilt(cards[4])).toBe(10);
        expect(zone.style.getPropertyValue("--fq-mini-gap")).toBe("");
    });

    it("une miniature reçoit un éventail aplati", () => {
        const {cards} = makeHand(5, "fq-hand--mini");

        BoardLayout.applyFan();

        expect(tilt(cards[0])).toBe(-HandLayout.MINI_FAN.tilt);
        expect(tilt(cards[4])).toBe(HandLayout.MINI_FAN.tilt);
        expect(tilt(cards[2])).toBe(0);
    });

    it("une miniature reçoit le recouvrement de ses cartes, resserré quand la main est fournie", () => {
        const few = makeHand(4, "fq-hand--mini");
        const many = makeHand(14, "fq-hand--mini");

        BoardLayout.applyFan();

        expect(few.zone.style.getPropertyValue("--fq-mini-gap")).toBe(`${HandLayout.miniGap(4)}px`);
        expect(many.zone.style.getPropertyValue("--fq-mini-gap")).toBe(`${HandLayout.miniGap(14)}px`);
    });

    it("une barre qui cesse d'être une miniature perd ce recouvrement", () => {
        const {hand, zone} = makeHand(4, "fq-hand--mini");
        BoardLayout.applyFan();

        hand.classList.remove("fq-hand--mini");
        BoardLayout.applyFan();

        expect(zone.style.getPropertyValue("--fq-mini-gap")).toBe("");
    });

    it("l'empilement reste croissant de gauche à droite", () => {
        const {cards} = makeHand(3, "fq-hand--mini");

        BoardLayout.applyFan();

        expect(cards.map(card => card.style.getPropertyValue("--fan-z"))).toEqual(["10", "11", "12"]);
    });
});

describe("updateViewport — la troncature se juge sur la main principale", () => {
    let container;
    let stack;

    /**
     * Ajoute à la pile une barre de la largeur donnée.
     *
     * @param {object} widths         - Ses largeurs, en pixels.
     * @param {number} widths.bar     - Celle de la barre.
     * @param {number} [widths.panel] - Celle de son panel, s'il la déborde.
     * @param {number} [widths.plates] - Celle de la rangée de ses plaques, si elle en a une.
     * @param {string} [role]         - Sa classe de rôle.
     *
     * @returns {void}
     */
    function addBar({bar, panel = bar, plates = 0}, role = "") {
        const el = document.createElement("div");
        el.className = `fq-hand ${role}`.trim();
        Object.defineProperty(el, "offsetWidth", {value: bar});
        const inner = document.createElement("div");
        inner.className = "fq-hand-panel";
        Object.defineProperty(inner, "offsetWidth", {value: panel});
        el.appendChild(inner);
        if (plates) {
            // La rangée des plaques, en retrait de 16 px du bord gauche de la barre.
            const row = document.createElement("div");
            row.className = "fq-hand-plates";
            Object.defineProperty(row, "offsetLeft", {value: 16});
            Object.defineProperty(row, "offsetWidth", {value: plates});
            el.appendChild(row);
        }
        stack.appendChild(el);
    }

    beforeEach(() => {
        container = document.createElement("div");
        container.id = "fq-card-engine-container";
        stack = document.createElement("div");
        stack.id = "fq-card-engine-hands-container";
        // jsdom ne dispose rien : la pile se déclare visible et à 100 px du bord.
        Object.defineProperty(stack, "offsetParent", {value: container});
        stack.getBoundingClientRect = () => ({left: 100});
        container.appendChild(stack);
        const slider = document.createElement("input");
        slider.id = "fq-width-slider";
        slider.value = "0.5";
        container.appendChild(slider);
        document.body.appendChild(container);
        Object.defineProperty(window, "innerWidth", {value: 1108, configurable: true});
    });

    it("la borne vaut la part de la place laissée par l'écran", () => {
        addBar({bar: 300});

        BoardLayout.updateViewport();

        // (1108 − 100 − 8) × 0,5
        expect(container.style.getPropertyValue("--fq-view-w")).toBe("500px");
    });

    it("la main principale est bornée à la fenêtre : c'est son panel qui dit sa largeur réelle", () => {
        addBar({bar: 500, panel: 880}, "fq-hand--main");

        BoardLayout.updateViewport();

        expect(container.classList.contains("fq-crop-w")).toBe(true);
    });

    it("la rangée des plaques compte aussi : plus large que les cartes, c'est elle qui dit la largeur réelle", () => {
        // Borne à 500 px : les cartes tiennent (420), la rangée non (16 + 500).
        addBar({bar: 500, panel: 420, plates: 500}, "fq-hand--main");

        BoardLayout.updateViewport();

        expect(container.classList.contains("fq-crop-w")).toBe(true);
    });

    it("une rangée de plaques qui tient dans la fenêtre ne tronque rien", () => {
        addBar({bar: 480, panel: 420, plates: 464}, "fq-hand--main");

        BoardLayout.updateViewport();

        expect(container.classList.contains("fq-crop-w")).toBe(false);
    });

    it("une main principale qui tient dans la fenêtre n'est pas tronquée", () => {
        addBar({bar: 420, panel: 420}, "fq-hand--main");

        BoardLayout.updateViewport();

        expect(container.classList.contains("fq-crop-w")).toBe(false);
    });

    it("les miniatures sont rangées ailleurs : leur largeur ne compte pas", () => {
        addBar({bar: 420}, "fq-hand--main");
        addBar({bar: 900}, "fq-hand--mini");

        BoardLayout.updateViewport();

        expect(container.classList.contains("fq-crop-w")).toBe(false);
    });

    it("barres empilées : la plus large décide, comme avant", () => {
        addBar({bar: 300});
        addBar({bar: 700});

        BoardLayout.updateViewport();

        expect(container.classList.contains("fq-crop-w")).toBe(true);
    });
});
