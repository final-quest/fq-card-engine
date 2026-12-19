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

    it("ne retient rien quand la carte n'est pas à l'écran", async () => {
        await expect(CardDestruction.play("absente", 0)).resolves.toBeUndefined();
    });

    it("n'anéantit que la carte de LA barre visée", async () => {
        const mine = givenCardInBar(1, "c1");
        const other = givenCardInBar(2, "c1");

        CardDestruction.play("c1", 1);

        expect(mine.classList.contains(DESTROYING_CLASS)).toBe(true);
        expect(other.classList.contains(DESTROYING_CLASS)).toBe(false);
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

    it("ne lève rien sur une carte absente", () => {
        expect(() => CardDestruction.restore("absente", 0)).not.toThrow();
    });
});
