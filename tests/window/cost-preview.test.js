import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import CostPreview from "../../src/domain/interface/window/cost-preview.js";
import CardAffordability from "../../src/domain/engine/shared/card-affordability.js";
import ActorContext from "../../src/domain/actor-context.js";

/**
 * APERÇU DE COÛT — ce que la carte survolée déplacerait dans les réserves de
 * son porteur, posé sur la plaque de réserves ou les jauges de sa barre et sur
 * son cadre ;
 * et le tremblement d'une réserve qui vient de manquer. Le calcul du coût est
 * celui du moteur (cf. tests/decks/card-affordability.test.js) : il est
 * remplacé ici par des aperçus tout faits.
 */

const FIXED = CardAffordability.FIXED;
const ROLLED = CardAffordability.ROLLED;

let previousModule;
let preview;

/** Un mouvement d'un montant connu d'avance. */
const fixed = (field, amount) => ({field, kind: FIXED, amount, sign: Math.sign(amount)});

/**
 * Pose une barre de main et sa plaque de réserves : une pastille par réserve.
 *
 * @param {string} actorId - L'acteur de la barre.
 *
 * @returns {object} La barre.
 */
function givenBar(actorId) {
    const root = document.createElement("div");
    root.className = "fq-hand";
    root.innerHTML = "<div class=\"fq-hand-stats\">"
        + ["action", "mana", "zeal"].map(key =>
            `<span class="fq-hand-stat fq-hand-stat--${key}"><i>*</i><b>5</b><small>/8</small></span>`).join("")
        + "<span class=\"fq-hand-stat fq-hand-stat--critical\"><i>*</i><b>12</b></span></div>";
    document.body.append(root);
    const bar = {currentActor: {id: actorId}, html: [root]};
    FqCardEngineModule.handBarList.push(bar);
    return bar;
}

/**
 * Pose une barre de main et ses jauges, celles des mains empilées : points de
 * vie, puis une jauge par réserve.
 *
 * @param {string} actorId - L'acteur de la barre.
 *
 * @returns {object} La barre.
 */
function givenGaugeBar(actorId) {
    const root = document.createElement("div");
    root.className = "fq-hand";
    root.innerHTML = "<div class=\"fq-hand-gauges\"><div class=\"fq-cg-bars\">"
        + ["hp", "action", "mana", "zeal"].map(key =>
            `<div class="fq-cg-bar"><span class="fq-cg-icon">*</span><span class="fq-cg-val" data-cg="${key}-val">5/8</span></div>`).join("")
        + "</div></div>";
    document.body.append(root);
    const bar = {currentActor: {id: actorId}, html: [root]};
    FqCardEngineModule.handBarList.push(bar);
    return bar;
}

/**
 * Pose le grand cadre d'un personnage : ses points de vie, et trois réserves
 * de 8 pions dont les `lit` premiers sont allumés.
 *
 * @param {string} actorId - L'acteur du cadre.
 * @param {number} [lit=5] - Le nombre de pions allumés de chaque réserve.
 *
 * @returns {HTMLElement} Le cadre.
 */
function givenFrame(actorId, lit = 5) {
    const frame = document.createElement("div");
    frame.className = "fq-frame fq-frame--mine";
    frame.dataset.actorId = actorId;
    const pips = Array.from({length: 8}, (_, index) =>
        `<i class="fq-frame-pip${index < lit ? " fq-frame-pip--on" : ""}"></i>`).join("");
    frame.innerHTML = "<div class=\"fq-frame-hp\"><b>20 / 30</b></div><div class=\"fq-frame-resources\">"
        + ["action", "mana", "zeal"].map(key =>
            `<div class="fq-frame-res fq-frame-res--${key}"><div class="fq-frame-res-count"><b>${lit}</b><small>/8</small></div>`
            + `<div class="fq-frame-pips">${pips}</div></div>`).join("")
        + "</div>";
    document.body.append(frame);
    return frame;
}

/**
 * Pose le cadre compact d'un personnage : ses réserves en une ligne.
 *
 * @param {string} actorId - L'acteur du cadre.
 *
 * @returns {HTMLElement} Le cadre.
 */
function givenCompactFrame(actorId) {
    const frame = document.createElement("div");
    frame.className = "fq-frame fq-frame--ally";
    frame.dataset.actorId = actorId;
    frame.innerHTML = "<div class=\"fq-frame-hp\"></div><span class=\"fq-frame-mini\">"
        + ["action", "mana", "zeal"].map(key =>
            `<span class="fq-frame-mini-res fq-frame-res--${key}"><i>*</i>5</span>`).join("")
        + "</span>";
    document.body.append(frame);
    return frame;
}

const chip = (bar, field) => bar.html[0].querySelector(`.fq-hand-stat--${field}`);
const gauge = (bar, field) => bar.html[0].querySelector(`[data-cg="${field}-val"]`).parentElement;
const reserve = (frame, field) => frame.querySelector(`.fq-frame-res--${field}`);
const deltaOf = element => element.querySelector(".fq-cost-delta")?.textContent ?? null;
const marked = (frame, field, mark) => [...reserve(frame, field).querySelectorAll(".fq-frame-pip")]
    .map((pip, index) => pip.classList.contains(mark) ? index : null).filter(index => index !== null);

beforeEach(() => {
    previousModule = globalThis.FqCardEngineModule;
    globalThis.FqCardEngineModule = {handBarList: []};
    document.body.innerHTML = "";
    preview = vi.spyOn(CardAffordability, "costPreview").mockReturnValue(null);
});

afterEach(() => {
    CostPreview.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
    globalThis.FqCardEngineModule = previousModule;
});

describe("label — ce qu'affiche l'écart d'une réserve", () => {
    it.each([
        [fixed("action", -2), "−2"],
        [fixed("zeal", 1), "+1"],
        [fixed("mana", -12), "−12"],
        [{field: "mana", kind: "X", amount: 0, sign: -1}, "−X"],
        [{field: "zeal", kind: "Y", amount: 0, sign: 1}, "+Y"],
        [{field: "mana", kind: ROLLED, amount: 0, sign: -1}, "−?"],
        [{field: "zeal", kind: ROLLED, amount: 0, sign: 1}, "+?"]
    ])("%j -> %s", (move, expected) => {
        expect(CostPreview.label(move)).toBe(expected);
    });
});

describe("show — la carte survolée dit ce qu'elle coûterait", () => {
    const actor = {id: "cat"};
    const card = {id: "c1"};

    it("sur la plaque de réserves : chaque réserve touchée reçoit son écart et son ton", () => {
        const bar = givenBar("cat");
        preview.mockReturnValue({moves: [fixed("action", -2), fixed("zeal", 1)], missing: null});

        CostPreview.show(actor, card);

        expect(deltaOf(chip(bar, "action"))).toBe("−2");
        expect(chip(bar, "action").classList.contains("fq-cost--spend")).toBe(true);
        expect(deltaOf(chip(bar, "zeal"))).toBe("+1");
        expect(chip(bar, "zeal").classList.contains("fq-cost--gain")).toBe(true);
        expect(deltaOf(chip(bar, "mana"))).toBeNull();
        expect(deltaOf(chip(bar, "critical"))).toBeNull();
        expect(CostPreview.cardId).toBe("c1");
    });

    it("sur le grand cadre : l'écart suit le compte, et les derniers pions allumés vont s'éteindre", () => {
        const frame = givenFrame("cat", 5);
        preview.mockReturnValue({moves: [fixed("action", -2)], missing: null});

        CostPreview.show(actor, card);

        expect(deltaOf(reserve(frame, "action").querySelector(".fq-frame-res-count"))).toBe("−2");
        expect(reserve(frame, "action").classList.contains("fq-cost--spend")).toBe(true);
        expect(marked(frame, "action", "fq-frame-pip--leaving")).toEqual([3, 4]);
        expect(marked(frame, "action", "fq-frame-pip--coming")).toEqual([]);
        expect(marked(frame, "mana", "fq-frame-pip--leaving")).toEqual([]);
    });

    it("un gain : les premiers pions éteints vont s'allumer, sans dépasser ceux du cadre", () => {
        const frame = givenFrame("cat", 5);
        preview.mockReturnValue({moves: [fixed("zeal", 2), fixed("action", 9)], missing: null});

        CostPreview.show(actor, card);

        expect(marked(frame, "zeal", "fq-frame-pip--coming")).toEqual([5, 6]);
        expect(marked(frame, "action", "fq-frame-pip--coming")).toEqual([5, 6, 7]);
        expect(reserve(frame, "zeal").classList.contains("fq-cost--gain")).toBe(true);
    });

    it("la réserve qui ne peut pas payer se lit en rouge, tous ses pions allumés avec", () => {
        const bar = givenBar("cat");
        const frame = givenFrame("cat", 5);
        preview.mockReturnValue({moves: [fixed("action", -8), fixed("mana", -1)], missing: "action"});

        CostPreview.show(actor, card);

        expect(chip(bar, "action").classList.contains("fq-cost--short")).toBe(true);
        expect(chip(bar, "action").classList.contains("fq-cost--spend")).toBe(false);
        expect(reserve(frame, "action").classList.contains("fq-cost--short")).toBe(true);
        expect(marked(frame, "action", "fq-frame-pip--leaving")).toEqual([0, 1, 2, 3, 4]);
        // La réserve voisine, elle, peut payer.
        expect(chip(bar, "mana").classList.contains("fq-cost--spend")).toBe(true);
    });

    it("ce qui manque n'est aucune des réserves montrées : aucune ne rougit", () => {
        const bar = givenBar("cat");
        preview.mockReturnValue({moves: [fixed("action", -1)], missing: "hp"});

        CostPreview.show(actor, card);

        expect(chip(bar, "action").classList.contains("fq-cost--spend")).toBe(true);
        expect(document.querySelectorAll(".fq-cost--short")).toHaveLength(0);
    });

    it("un montant qui ne se connaît qu'au jeu est nommé, sans marquer aucun pion", () => {
        const bar = givenBar("cat");
        const frame = givenFrame("cat", 5);
        preview.mockReturnValue({moves: [
            {field: "mana", kind: "X", amount: 0, sign: -1},
            {field: "zeal", kind: ROLLED, amount: 0, sign: 1}
        ], missing: null});

        CostPreview.show(actor, card);

        expect(deltaOf(chip(bar, "mana"))).toBe("−X");
        expect(deltaOf(chip(bar, "zeal"))).toBe("+?");
        expect(chip(bar, "zeal").classList.contains("fq-cost--gain")).toBe(true);
        expect(frame.querySelectorAll(".fq-frame-pip--leaving, .fq-frame-pip--coming")).toHaveLength(0);
    });

    it("mains empilées : l'écart se pose sur la jauge de la barre, à la suite de sa valeur", () => {
        const bar = givenGaugeBar("cat");
        preview.mockReturnValue({moves: [fixed("action", -2), fixed("mana", -9)], missing: "mana"});

        CostPreview.show(actor, card);

        expect(deltaOf(gauge(bar, "action"))).toBe("−2");
        expect(gauge(bar, "action").lastElementChild.classList.contains("fq-cost-delta")).toBe(true);
        expect(gauge(bar, "action").classList.contains("fq-cost--spend")).toBe(true);
        expect(gauge(bar, "mana").classList.contains("fq-cost--short")).toBe(true);
        expect(deltaOf(gauge(bar, "zeal"))).toBeNull();
        expect(deltaOf(gauge(bar, "hp"))).toBeNull();
        // La valeur de la jauge, elle, n'est pas touchée.
        expect(gauge(bar, "action").querySelector("[data-cg='action-val']").textContent).toBe("5/8");
    });

    it("carte d'une main rangée en miniature : l'écart se pose sur le cadre compact de son personnage", () => {
        const frame = givenCompactFrame("cat");
        preview.mockReturnValue({moves: [fixed("mana", -1)], missing: "mana"});

        CostPreview.show(actor, card);

        expect(deltaOf(reserve(frame, "mana"))).toBe("−1");
        expect(reserve(frame, "mana").classList.contains("fq-cost--short")).toBe(true);
    });

    it("seuls les affichages du porteur sont touchés", () => {
        const mine = givenBar("cat");
        const other = givenBar("fox");
        const otherFrame = givenFrame("fox");
        preview.mockReturnValue({moves: [fixed("action", -2)], missing: null});

        CostPreview.show(actor, card);

        expect(deltaOf(chip(mine, "action"))).toBe("−2");
        expect(deltaOf(chip(other, "action"))).toBeNull();
        expect(otherFrame.querySelectorAll(".fq-cost-delta, .fq-frame-pip--leaving")).toHaveLength(0);
    });

    it("le coût est calculé pour le porteur de la carte, pas pour l'acteur de la barre active", () => {
        let seen;
        preview.mockImplementation(() => {
            seen = ActorContext.current;
            return null;
        });

        CostPreview.show(actor, card);

        expect(seen).toBe(actor);
        expect(preview).toHaveBeenCalledExactlyOnceWith(card);
    });

    it("une carte qui ne touche à aucune réserve ne pose rien", () => {
        const bar = givenBar("cat");
        givenFrame("cat");

        CostPreview.show(actor, card);

        expect(document.querySelectorAll(".fq-cost-delta")).toHaveLength(0);
        expect(bar.html[0].querySelectorAll("[class*='fq-cost--']")).toHaveLength(0);
    });

    it("barre pas encore rendue, plaque absente, aucun cadre : rien ne lève", () => {
        FqCardEngineModule.handBarList.push({currentActor: {id: "cat"}}, {currentActor: {id: "cat"}, html: [document.createElement("div")]});
        preview.mockReturnValue({moves: [fixed("action", -2)], missing: null});

        expect(() => CostPreview.show(actor, card)).not.toThrow();
    });
});

describe("l'aperçu suit la souris et les affichages", () => {
    const actor = {id: "cat"};

    it("une autre carte survolée remplace l'aperçu précédent, sans rien en laisser", () => {
        const bar = givenBar("cat");
        const frame = givenFrame("cat", 5);
        preview.mockReturnValue({moves: [fixed("action", -3), fixed("mana", -1)], missing: "action"});
        CostPreview.show(actor, {id: "c1"});

        preview.mockReturnValue({moves: [fixed("zeal", 1)], missing: null});
        CostPreview.show(actor, {id: "c2"});

        expect(document.querySelectorAll(".fq-cost-delta")).toHaveLength(2);
        expect(deltaOf(chip(bar, "zeal"))).toBe("+1");
        expect(deltaOf(chip(bar, "action"))).toBeNull();
        expect(chip(bar, "action").className).toBe("fq-hand-stat fq-hand-stat--action");
        expect(frame.querySelectorAll(".fq-frame-pip--leaving")).toHaveLength(0);
        expect(CostPreview.cardId).toBe("c2");
    });

    it("clear : la souris a quitté la carte, plus rien n'est posé", () => {
        const bar = givenBar("cat");
        const frame = givenFrame("cat", 5);
        preview.mockReturnValue({moves: [fixed("action", -2), fixed("zeal", 1)], missing: "action"});
        CostPreview.show(actor, {id: "c1"});

        CostPreview.clear();

        expect(document.querySelectorAll(".fq-cost-delta")).toHaveLength(0);
        expect(document.querySelectorAll("[class*='fq-cost--'], .fq-frame-pip--leaving, .fq-frame-pip--coming")).toHaveLength(0);
        expect(bar.html[0].querySelectorAll(".fq-hand-stat")).toHaveLength(4);
        expect(frame.querySelectorAll(".fq-frame-pip--on")).toHaveLength(15);
        expect(CostPreview.cardId).toBeNull();
    });

    it("show sans carte ou sans porteur efface l'aperçu", () => {
        givenBar("cat");
        preview.mockReturnValue({moves: [fixed("action", -2)], missing: null});
        CostPreview.show(actor, {id: "c1"});

        CostPreview.show(actor, null);
        expect(document.querySelectorAll(".fq-cost-delta")).toHaveLength(0);

        CostPreview.show(actor, {id: "c1"});
        CostPreview.show(null, {id: "c1"});
        expect(document.querySelectorAll(".fq-cost-delta")).toHaveLength(0);
        expect(CostPreview.cardId).toBeNull();
    });

    it("clear sans aperçu en cours ne touche à rien", () => {
        CostPreview.clear();

        expect(preview).not.toHaveBeenCalled();
    });

    it("paint : un affichage redessiné retrouve l'aperçu, une seule fois", () => {
        const bar = givenBar("cat");
        preview.mockReturnValue({moves: [fixed("action", -2)], missing: null});
        CostPreview.show(actor, {id: "c1"});

        // La plaque est refaite : ses pastilles sont neuves.
        chip(bar, "action").replaceWith(Object.assign(document.createElement("span"),
            {className: "fq-hand-stat fq-hand-stat--action"}));
        expect(deltaOf(chip(bar, "action"))).toBeNull();

        CostPreview.paint();
        CostPreview.paint();

        expect(bar.html[0].querySelectorAll(".fq-cost-delta")).toHaveLength(1);
        expect(deltaOf(chip(bar, "action"))).toBe("−2");
    });

    it("paint : l'aperçu est recalculé — une réserve qui a bougé sous la souris change son ton", () => {
        const bar = givenBar("cat");
        preview.mockReturnValue({moves: [fixed("action", -2)], missing: null});
        CostPreview.show(actor, {id: "c1"});
        expect(chip(bar, "action").classList.contains("fq-cost--spend")).toBe(true);

        preview.mockReturnValue({moves: [fixed("action", -2)], missing: "action"});
        CostPreview.paint();

        expect(chip(bar, "action").classList.contains("fq-cost--short")).toBe(true);
        expect(chip(bar, "action").classList.contains("fq-cost--spend")).toBe(false);
    });

    it("paint sans aperçu en cours : rien n'est calculé ni posé", () => {
        givenBar("cat");

        CostPreview.paint();

        expect(preview).not.toHaveBeenCalled();
        expect(document.querySelectorAll(".fq-cost-delta")).toHaveLength(0);
    });
});

describe("refuse — la réserve qui vient de manquer tremble", () => {
    const actor = {id: "cat"};

    beforeEach(() => {
        vi.useFakeTimers();
    });

    it("la pastille de la plaque et la réserve du cadre tremblent, puis s'apaisent", () => {
        const bar = givenBar("cat");
        const frame = givenFrame("cat");

        CostPreview.refuse(actor, "mana");

        expect(chip(bar, "mana").classList.contains("fq-cost--refused")).toBe(true);
        expect(reserve(frame, "mana").classList.contains("fq-cost--refused")).toBe(true);
        expect(document.querySelectorAll(".fq-cost--refused")).toHaveLength(2);

        vi.advanceTimersByTime(CostPreview.REFUSED_MS - 1);
        expect(document.querySelectorAll(".fq-cost--refused")).toHaveLength(2);

        vi.advanceTimersByTime(1);
        expect(document.querySelectorAll(".fq-cost--refused")).toHaveLength(0);
    });

    it("un second refus pendant le tremblement le relance pour toute sa durée", () => {
        const bar = givenBar("cat");
        CostPreview.refuse(actor, "action");
        vi.advanceTimersByTime(CostPreview.REFUSED_MS - 100);

        CostPreview.refuse(actor, "action");
        vi.advanceTimersByTime(CostPreview.REFUSED_MS - 1);

        expect(chip(bar, "action").classList.contains("fq-cost--refused")).toBe(true);
        vi.advanceTimersByTime(1);
        expect(chip(bar, "action").classList.contains("fq-cost--refused")).toBe(false);
    });

    it("la plaque ne montre pas les points de vie : c'est la barre de vie du cadre qui tremble", () => {
        givenBar("cat");
        const frame = givenFrame("cat");

        CostPreview.refuse(actor, "hp");

        expect([...document.querySelectorAll(".fq-cost--refused")]).toEqual([frame.querySelector(".fq-frame-hp")]);
    });

    it("mains empilées : la jauge de la barre tremble, celle des points de vie comprise", () => {
        const bar = givenGaugeBar("cat");

        CostPreview.refuse(actor, "hp");
        CostPreview.refuse(actor, "zeal");

        expect([...document.querySelectorAll(".fq-cost--refused")]).toEqual([gauge(bar, "hp"), gauge(bar, "zeal")]);
        vi.advanceTimersByTime(CostPreview.REFUSED_MS);
        expect(document.querySelectorAll(".fq-cost--refused")).toHaveLength(0);
    });

    it("le cadre compact tremble aussi", () => {
        const frame = givenCompactFrame("cat");

        CostPreview.refuse(actor, "zeal");

        expect(reserve(frame, "zeal").classList.contains("fq-cost--refused")).toBe(true);
    });

    it("seuls les affichages de l'acteur refusé tremblent", () => {
        givenBar("fox");
        givenFrame("fox");

        CostPreview.refuse(actor, "action");

        expect(document.querySelectorAll(".fq-cost--refused")).toHaveLength(0);
    });

    it("le tremblement ne touche pas à l'aperçu en cours", () => {
        const bar = givenBar("cat");
        preview.mockReturnValue({moves: [fixed("action", -8)], missing: "action"});
        CostPreview.show(actor, {id: "c1"});

        CostPreview.refuse(actor, "action");
        vi.advanceTimersByTime(CostPreview.REFUSED_MS);

        expect(deltaOf(chip(bar, "action"))).toBe("−8");
        expect(chip(bar, "action").classList.contains("fq-cost--short")).toBe(true);
    });

    it("sans acteur ou sans réserve nommée : rien ne se passe", () => {
        givenBar("cat");

        expect(() => CostPreview.refuse(undefined, "action")).not.toThrow();
        expect(() => CostPreview.refuse({}, "action")).not.toThrow();
        expect(() => CostPreview.refuse(actor, undefined)).not.toThrow();

        expect(document.querySelectorAll(".fq-cost--refused")).toHaveLength(0);
    });
});
