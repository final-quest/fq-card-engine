import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import CardDestruction from "../../src/domain/interface/window/card-destruction.js";

/**
 * Anéantissement visuel d'une carte sacrifiée : la classe posée sur l'élément,
 * l'attente de la fin de l'animation, et le rétablissement d'une carte restée
 * en main.
 */

const DESTROYING_CLASS = "fq-card--destroying";

/**
 * Monte une barre de main contenant une carte.
 *
 * @param {number} barId  - L'identifiant de la barre.
 * @param {string} cardId - L'id de la carte affichée.
 *
 * @returns {Element} L'élément de carte.
 */
function givenCardInBar(barId, cardId) {
    const container = document.createElement("div");
    container.id = "fq-card-engine-card-container-" + barId;
    const card = document.createElement("div");
    card.className = "fq-card-engine-card";
    card.dataset.cardId = cardId;
    const inner = document.createElement("div");
    inner.className = "fq-card-inner";
    card.appendChild(inner);
    container.appendChild(card);
    document.body.appendChild(container);
    return card;
}

beforeEach(() => {
    document.body.innerHTML = "";
});

afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
});

describe("play", () => {
    it("marque la carte et attend la fin de l'animation", async () => {
        const card = givenCardInBar(0, "c1");

        const running = CardDestruction.play("c1", 0);
        expect(card.classList.contains(DESTROYING_CLASS)).toBe(true);

        card.dispatchEvent(new Event("animationend"));
        await expect(running).resolves.toBeUndefined();
    });

    it("rend la main sur son garde-fou de durée quand l'animation ne se termine pas", async () => {
        vi.useFakeTimers();
        givenCardInBar(0, "c1");

        const running = CardDestruction.play("c1", 0);
        vi.advanceTimersByTime(2000);

        await expect(running).resolves.toBeUndefined();
    });

    it("monte le dos de la carte derrière sa face, pour que le demi-tour le montre", () => {
        const card = givenCardInBar(0, "c1");

        CardDestruction.play("c1", 0, "dos.webp");

        const flip = card.querySelector(".fq-card-destroy-flip");
        const back = flip.querySelector(".fq-card-destroy-back");
        // La face avant passe sous l'enveloppeur : c'est lui, et lui seul, qui pivote.
        expect(flip.querySelector(".fq-card-inner")).not.toBeNull();
        expect(back.style.backgroundImage).toContain("dos.webp");
    });

    it("monte un dos uni quand l'image de dos est inconnue", () => {
        const card = givenCardInBar(0, "c1");

        CardDestruction.play("c1", 0);

        expect(card.querySelector(".fq-card-destroy-back").style.backgroundImage).toBe("");
    });

    it("ne retient rien quand la carte n'est pas à l'écran", async () => {
        await expect(CardDestruction.play("absente", 0)).resolves.toBeUndefined();
    });

    it("n'écoute que la fin de l'animation de la carte, pas celle d'un de ses éléments", async () => {
        vi.useFakeTimers();
        const card = givenCardInBar(0, "c1");
        let finished = false;

        const running = CardDestruction.play("c1", 0).then(() => {
            finished = true;
        });
        card.querySelector(".fq-card-inner").dispatchEvent(new Event("animationend", {bubbles: true}));
        await vi.advanceTimersByTimeAsync(100);
        expect(finished).toBe(false);

        card.dispatchEvent(new Event("animationend"));
        await running;
        expect(finished).toBe(true);
    });

    it("n'anéantit que la carte de LA barre visée", async () => {
        const mine = givenCardInBar(1, "c1");
        const other = givenCardInBar(2, "c1");

        CardDestruction.play("c1", 1);

        expect(mine.classList.contains(DESTROYING_CLASS)).toBe(true);
        expect(other.classList.contains(DESTROYING_CLASS)).toBe(false);
    });
});

describe("playOn", () => {
    it("anéantit l'élément qu'on lui donne, où qu'il soit dans la page", async () => {
        const card = document.createElement("div");
        card.className = "fq-card";
        card.appendChild(Object.assign(document.createElement("div"), {className: "fq-card-inner"}));
        document.body.appendChild(card);

        const running = CardDestruction.playOn(card, "dos.webp");
        expect(card.classList.contains(DESTROYING_CLASS)).toBe(true);
        expect(card.querySelector(".fq-card-destroy-back").style.backgroundImage).toContain("dos.webp");

        card.dispatchEvent(new Event("animationend"));
        await expect(running).resolves.toBeUndefined();
    });

    it("ne retient rien sans élément", async () => {
        await expect(CardDestruction.playOn(null)).resolves.toBeUndefined();
    });
});

describe("restore", () => {
    it("rend son aspect normal à une carte finalement restée en main", async () => {
        const card = givenCardInBar(0, "c1");

        const running = CardDestruction.play("c1", 0);
        card.dispatchEvent(new Event("animationend"));
        await running;
        CardDestruction.restore("c1", 0);

        expect(card.classList.contains(DESTROYING_CLASS)).toBe(false);
    });

    it("défait la structure de retournement et rend sa face à la carte", async () => {
        const card = givenCardInBar(0, "c1");

        const running = CardDestruction.play("c1", 0, "dos.webp");
        card.dispatchEvent(new Event("animationend"));
        await running;
        CardDestruction.restore("c1", 0);

        expect(card.querySelector(".fq-card-destroy-flip")).toBeNull();
        expect(card.querySelector(".fq-card-destroy-back")).toBeNull();
        // La face avant est de nouveau fille directe de la carte, comme le
        // prochain rendu de la barre l'attend.
        expect(card.firstElementChild?.className).toBe("fq-card-inner");
    });

    it("ne lève rien sur une carte absente", () => {
        expect(() => CardDestruction.restore("absente", 0)).not.toThrow();
    });
});
