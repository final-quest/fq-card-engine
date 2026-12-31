import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";

vi.mock("../../src/hook/integration/socketlib.hook.js", () => ({socket: {executeAsGM: vi.fn()}}));

globalThis.socketlib = {registerModule: vi.fn(() => ({register: vi.fn()}))};

const {default: CardSelection} = await import("../../src/domain/interface/window/card-selection.js");
const {default: CardDestruction} = await import("../../src/domain/interface/window/card-destruction.js");
const {default: UiSound} = await import("../../src/domain/interface/ui-sound.js");

/**
 * Le voile de sélection lui-même (`openSelectionVeil`), monté dans le DOM : ce
 * qu'il rend à l'appelant, et QUAND. Avec `consume` — le paiement d'un coût en
 * défausse — les cartes choisies se consument dans le voile avant que la
 * sélection ne soit rendue ; sans lui, rien ne change.
 *
 * Le rendu d'une carte est remplacé par un balisage minimal (`.fq-card` et sa
 * face `.fq-card-inner`) : l'apparence des cartes se vérifie dans Foundry.
 */

const DESTROYING_CLASS = "fq-card--destroying";
const CONSUMING_CLASS = "fq-card-selection-consuming";

if (!globalThis.$) {
    globalThis.$ = html => {
        const wrapper = document.createElement("div");
        wrapper.innerHTML = typeof html === "string" ? html.trim() : "";
        return [...wrapper.children];
    };
}

/**
 * Des cartes de main, chacune avec son image de dos.
 *
 * @param {number} count - Le nombre de cartes.
 *
 * @returns {object[]} Les cartes.
 */
function givenCards(count) {
    return Array.from({length: count}, (_, i) => ({id: "c" + i, name: "Carte " + i, back: {img: `dos-${i}.webp`}}));
}

/**
 * Ouvre le voile et attend que ses cartes soient à l'écran.
 *
 * @param {object[]} cards   - Les cartes candidates.
 * @param {number}   count   - Le nombre de cartes à choisir.
 * @param {object}   options - Les options du voile.
 *
 * @returns {Promise<{running: Promise, overlay: Element, cards: Element[], validate: Element, cancel: ?Element, outcome: Function}>}
 *          Le voile ouvert ; `outcome()` dit ce que le voile a rendu (`undefined` tant qu'il n'a rien rendu).
 */
async function openVeil(cards, count, options) {
    let result;
    const running = CardSelection.openSelectionVeil(cards, count, options).then(chosen => {
        result = chosen;
        return chosen;
    });
    await vi.waitFor(() => expect(document.querySelector(".fq-card-selection-in")).not.toBeNull());
    const overlay = document.querySelector(".fq-card-selection-overlay");
    return {
        running, overlay,
        cards: [...overlay.querySelectorAll(".fq-card-selection-card")],
        validate: overlay.querySelector(".fq-card-selection-validate"),
        cancel: overlay.querySelector(".fq-card-selection-cancel"),
        outcome: () => result
    };
}

/** Laisse passer les microtâches et les minuteurs à zéro en attente. */
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

beforeEach(() => {
    document.body.innerHTML = "";
    vi.spyOn(foundry.applications.handlebars, "renderTemplate")
        .mockResolvedValue("<div class=\"fq-card\"><div class=\"fq-card-inner\"></div></div>");
    vi.spyOn(CardSelection, "buildCardRenderData").mockReturnValue({});
    vi.spyOn(UiSound, "play").mockImplementation(() => {});
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
});

describe("openSelectionVeil — sans consomption (cartes gagnées, récupérées…)", () => {
    it("rend la sélection dès la validation, sans rien consumer", async () => {
        const hand = givenCards(3);
        const veil = await openVeil(hand, 1);

        veil.cards[2].click();
        veil.validate.click();

        await expect(veil.running).resolves.toEqual([hand[2]]);
        expect(veil.overlay.classList.contains(CONSUMING_CLASS)).toBe(false);
        expect(veil.overlay.querySelector("." + DESTROYING_CLASS)).toBeNull();
        expect(UiSound.play).not.toHaveBeenCalled();
    });

    it("replie les cartes par rangées de cinq, sans largeur imposée, quand rien n'est demandé", async () => {
        const veil = await openVeil(givenCards(12), 1);

        expect(veil.overlay.querySelector(".fq-card-selection-stage").style.maxWidth).toBe("");
        veil.cancel.click();
        await veil.running;
    });

    it("tient toutes les cartes à l'écran, au nombre de cartes par rangée demandé", async () => {
        const veil = await openVeil(givenCards(15), 5, {columns: 8});
        const stage = veil.overlay.querySelector(".fq-card-selection-stage");
        const scale = Number(stage.style.getPropertyValue("--fq-scale"));

        // Huit cartes par rangée, espacements compris, et pas une neuvième.
        const width = parseFloat(stage.style.maxWidth);
        expect(width).toBeGreaterThanOrEqual(94 * scale * 8 * 1.1);
        expect(width).toBeLessThan(94 * scale * 9 * 1.1);
        // Deux rangées qui tiennent dans la hauteur de l'écran.
        expect(2 * 130 * scale * 1.14).toBeLessThanOrEqual(Math.max(window.innerHeight * 0.64, 2 * 130 * 1.4 * 1.14));
        expect(veil.cards).toHaveLength(15);
        veil.cancel.click();
        await veil.running;
    });

    it("laisse grossir la carte survolée quand l'écran tient toutes les cartes, pas quand il faut défiler", async () => {
        const size = {width: window.innerWidth, height: window.innerHeight};
        try {
            Object.assign(window, {innerWidth: 1920, innerHeight: 1080});
            const wide = await openVeil(givenCards(15), 5, {columns: 8});
            expect(wide.overlay.querySelector(".fq-card-selection-stage").classList)
                .toContain("fq-card-selection-stage--fitted");
            wide.cancel.click();
            await wide.running;
            document.body.innerHTML = "";

            Object.assign(window, {innerWidth: 640, innerHeight: 480});
            const narrow = await openVeil(givenCards(15), 5, {columns: 8});
            expect(narrow.overlay.querySelector(".fq-card-selection-stage").classList)
                .not.toContain("fq-card-selection-stage--fitted");
            narrow.cancel.click();
            await narrow.running;
        } finally {
            Object.assign(window, {innerWidth: size.width, innerHeight: size.height});
        }
    });

    it("rend null à l'annulation", async () => {
        const veil = await openVeil(givenCards(3), 1);

        veil.cancel.click();

        await expect(veil.running).resolves.toBeNull();
    });

    it("ne valide pas une sélection incomplète", async () => {
        const veil = await openVeil(givenCards(3), 2);

        veil.cards[0].click();
        veil.validate.click();
        await settle();

        expect(veil.outcome()).toBeUndefined();
    });
});

describe("openSelectionVeil — avec consomption (coût en défausse)", () => {
    it("consume les cartes choisies, et elles seules, avant de rendre la sélection", async () => {
        const hand = givenCards(4);
        const veil = await openVeil(hand, 2, {consume: true});

        veil.cards[1].click();
        veil.cards[3].click();
        veil.validate.click();
        await settle();

        // Le voile est figé, les deux cartes brûlent, rien n'est encore rendu.
        expect(veil.overlay.classList.contains(CONSUMING_CLASS)).toBe(true);
        expect(veil.cards.map(el => el.classList.contains(DESTROYING_CLASS))).toEqual([false, true, false, false]);
        expect(veil.outcome()).toBeUndefined();

        veil.cards[1].dispatchEvent(new Event("animationend"));
        await vi.waitFor(() => expect(veil.cards[3].classList.contains(DESTROYING_CLASS)).toBe(true));
        expect(veil.outcome()).toBeUndefined();

        veil.cards[3].dispatchEvent(new Event("animationend"));
        await expect(veil.running).resolves.toEqual([hand[1], hand[3]]);
    });

    it("montre le dos de chaque carte choisie au demi-tour", async () => {
        const veil = await openVeil(givenCards(2), 1, {consume: true});

        veil.cards[1].click();
        veil.validate.click();
        await settle();

        const back = veil.cards[1].querySelector(".fq-card-destroy-flip .fq-card-destroy-back");
        expect(back.style.backgroundImage).toContain("dos-1.webp");
    });

    it("joue un seul son pour tout le lot, celui du sacrifice", async () => {
        const veil = await openVeil(givenCards(3), 3, {consume: true});

        veil.cards.forEach(el => el.click());
        veil.validate.click();
        await settle();

        expect(UiSound.play).toHaveBeenCalledTimes(1);
        expect(UiSound.play).toHaveBeenCalledWith(UiSound.EVENT.SACRIFICE);
    });

    it("ne s'annule plus et ne se valide pas deux fois une fois la validation engagée", async () => {
        const hand = givenCards(2);
        const veil = await openVeil(hand, 1, {consume: true});
        const playOn = vi.spyOn(CardDestruction, "playOn");

        veil.cards[0].click();
        veil.validate.click();
        veil.validate.click();
        veil.cancel.click();
        window.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape"}));
        await settle();
        veil.cards[0].dispatchEvent(new Event("animationend"));

        await expect(veil.running).resolves.toEqual([hand[0]]);
        // Seules comptent les cartes de CE voile : les consomptions sont
        // échelonnées, et celles d'un voile laissé ouvert par un test précédent
        // peuvent encore partir pendant celui-ci.
        expect(playOn.mock.calls.filter(([element]) => veil.cards.includes(element))).toHaveLength(1);
    });

    it("s'annule encore tant que rien n'est validé : aucune carte ne brûle", async () => {
        const veil = await openVeil(givenCards(2), 1, {consume: true});

        veil.cards[0].click();
        window.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape"}));

        await expect(veil.running).resolves.toBeNull();
        expect(veil.overlay.querySelector("." + DESTROYING_CLASS)).toBeNull();
        expect(UiSound.play).not.toHaveBeenCalled();
    });

    it("rend la sélection sur le garde-fou de durée quand l'animation ne se termine pas", async () => {
        const hand = givenCards(2);
        const veil = await openVeil(hand, 1, {consume: true});
        vi.useFakeTimers();

        veil.cards[0].click();
        veil.validate.click();
        await vi.advanceTimersByTimeAsync(2000);

        await expect(veil.running).resolves.toEqual([hand[0]]);
    });

    it("rend la sélection même si la mise en scène échoue : le paiement n'attend pas un effet", async () => {
        const hand = givenCards(2);
        const veil = await openVeil(hand, 1, {consume: true});
        vi.spyOn(CardDestruction, "playOn").mockImplementation(() => {
            throw new Error("mise en scène impossible");
        });
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});

        veil.cards[0].click();
        veil.validate.click();

        await expect(veil.running).resolves.toEqual([hand[0]]);
        expect(logged).toHaveBeenCalled();
    });
});

describe("consumeChosen — l'ordre et le rythme", () => {
    /**
     * Un voile nu et ses cartes choisies, pour appeler `consumeChosen` seul.
     *
     * @param {number} count - Le nombre de cartes choisies.
     *
     * @returns {{overlay: Element, chosen: {element: Element, card: object}[]}} Le voile et ses cartes.
     */
    function givenChosen(count) {
        const overlay = document.createElement("div");
        const chosen = givenCards(count).map(card => {
            const element = document.createElement("div");
            element.className = "fq-card";
            overlay.appendChild(element);
            return {element, card};
        });
        document.body.appendChild(overlay);
        return {overlay, chosen};
    }

    it("allume les cartes l'une après l'autre, à 90 ms d'intervalle", async () => {
        vi.useFakeTimers();
        const playOn = vi.spyOn(CardDestruction, "playOn").mockResolvedValue();
        const {overlay, chosen} = givenChosen(3);

        const running = CardSelection.consumeChosen(overlay, chosen);
        await vi.advanceTimersByTimeAsync(0);
        expect(playOn).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(90);
        expect(playOn).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(90);
        expect(playOn).toHaveBeenCalledTimes(3);

        await running;
        expect(playOn.mock.calls.map(([element]) => element)).toEqual(chosen.map(entry => entry.element));
    });

    it("ne retarde jamais la dernière carte de plus de 360 ms, quel que soit le lot", async () => {
        vi.useFakeTimers();
        const playOn = vi.spyOn(CardDestruction, "playOn").mockResolvedValue();
        const {overlay, chosen} = givenChosen(10);

        const running = CardSelection.consumeChosen(overlay, chosen);
        await vi.advanceTimersByTimeAsync(359);
        expect(playOn.mock.calls.length).toBeLessThan(10);
        await vi.advanceTimersByTimeAsync(1);
        expect(playOn).toHaveBeenCalledTimes(10);

        await running;
    });

    it("laisse déborder une volée qui tient dans le voile, pas une volée qui défile", async () => {
        vi.spyOn(CardDestruction, "playOn").mockResolvedValue();
        const stageOf = (scrollHeight, clientHeight) => {
            const {overlay, chosen} = givenChosen(1);
            const stage = document.createElement("div");
            stage.className = "fq-card-selection-stage";
            Object.defineProperty(stage, "scrollHeight", {value: scrollHeight});
            Object.defineProperty(stage, "clientHeight", {value: clientHeight});
            overlay.appendChild(stage);
            return {overlay, chosen, stage};
        };
        const fitting = stageOf(400, 400);
        const scrolling = stageOf(900, 400);

        await CardSelection.consumeChosen(fitting.overlay, fitting.chosen);
        await CardSelection.consumeChosen(scrolling.overlay, scrolling.chosen);

        expect(fitting.stage.classList.contains("fq-card-selection-stage--free")).toBe(true);
        expect(scrolling.stage.classList.contains("fq-card-selection-stage--free")).toBe(false);
    });
});
