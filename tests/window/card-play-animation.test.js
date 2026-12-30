import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import CardPlayAnimation from "../../src/domain/interface/window/card-play-animation.js";

/**
 * Envol d'une carte jouée : le fantôme posé sur la carte de la main, sa teinte,
 * sa course bornée, la carte d'origine effacée puis rendue, et le ménage une
 * fois l'animation passée.
 */

const AWAY_CLASS = "fq-card--played";

// La fenêtre de test : le point visé par l'envol est (500, 336).
const VIEWPORT = {width: 1000, height: 800};

/**
 * Monte une carte dans une main affichée.
 *
 * @param {object} [options]
 * @param {string} [options.cardId="c1"]   - L'id de la carte.
 * @param {string} [options.handId="hand1"] - L'id de la main qui la porte.
 * @param {{left: number, top: number, width: number, height: number}} [options.rect] - Sa place à l'écran.
 * @param {string} [options.transform]     - Le transform posé par l'éventail.
 * @param {string} [options.visual]        - Le balisage du visuel de la carte.
 *
 * @returns {Element} L'élément de carte.
 */
function givenCardInHand({
    cardId = "c1", handId = "hand1", rect = {left: 450, top: 600, width: 100, height: 130},
    transform = "", visual = "<span class=\"art\">Brasier</span>"
} = {}) {
    const card = document.createElement("div");
    card.className = "fq-card fq-card-engine-card";
    card.dataset.cardId = cardId;
    card.dataset.cardsId = handId;
    card.style.transform = transform;
    card.innerHTML = `<div class="fq-card-inner">${visual}</div><span class="fq-card-tooltip">Brasier</span>`;
    card.getBoundingClientRect = () => ({...rect, right: rect.left + rect.width, bottom: rect.top + rect.height});
    Object.defineProperty(card, "offsetWidth", {configurable: true, value: rect.width});
    Object.defineProperty(card, "offsetHeight", {configurable: true, value: rect.height});
    document.body.appendChild(card);
    return card;
}

/** La carte Foundry correspondant à l'élément monté par défaut. */
const playedCard = (id = "c1", handId = "hand1") => ({id, parent: {id: handId}});

const ghostIn = () => document.querySelector(".fq-card-play");

/** La valeur en pixels d'une propriété personnalisée du fantôme. */
const px = (ghost, name) => parseFloat(ghost.style.getPropertyValue(name));

beforeEach(() => {
    document.body.innerHTML = "";
    vi.useFakeTimers();
    vi.stubGlobal("innerWidth", VIEWPORT.width);
    vi.stubGlobal("innerHeight", VIEWPORT.height);
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
});

describe("CardPlayAnimation.play — le fantôme", () => {

    it("pose sur la carte une copie de son visuel, sans déplacer l'original", () => {
        const card = givenCardInHand();
        const original = card.querySelector(".fq-card-inner");

        CardPlayAnimation.play(playedCard(), {damage: "2d6[fire]"});

        const ghost = ghostIn();
        expect(ghost).not.toBeNull();
        expect(ghost.parentElement).toBe(document.body);
        const copy = ghost.querySelector(".fq-card-play-body .fq-card-inner");
        expect(copy).not.toBeNull();
        expect(copy).not.toBe(original);
        expect(copy.textContent).toBe("Brasier");
        // La carte garde son visuel : c'est une copie qui s'envole.
        expect(card.querySelector(".fq-card-inner")).toBe(original);
        // L'infobulle du nom, hors du visuel, ne part pas avec lui.
        expect(ghost.querySelector(".fq-card-tooltip")).toBeNull();
    });

    it("le place exactement sur la carte : même centre, mêmes mesures", () => {
        givenCardInHand({rect: {left: 450, top: 600, width: 100, height: 130}});

        CardPlayAnimation.play(playedCard(), {});

        const ghost = ghostIn();
        expect(px(ghost, "--play-x")).toBe(450);
        expect(px(ghost, "--play-y")).toBe(600);
        expect(px(ghost, "--play-w")).toBe(100);
        expect(px(ghost, "--play-h")).toBe(130);
    });

    it("une carte inclinée par l'éventail est placée par son CENTRE, et garde son inclinaison", () => {
        // Inclinée, la carte de 100 × 130 occupe un rectangle englobant plus
        // large : son coin ne dit plus où elle est, son centre si.
        const card = givenCardInHand({
            rect: {left: 440, top: 590, width: 120, height: 150}, transform: "rotate(-8.5deg) translateY(12px)"
        });
        Object.defineProperty(card, "offsetWidth", {configurable: true, value: 100});
        Object.defineProperty(card, "offsetHeight", {configurable: true, value: 130});

        CardPlayAnimation.play(playedCard(), {});

        const ghost = ghostIn();
        expect(px(ghost, "--play-x")).toBe(450);
        expect(px(ghost, "--play-y")).toBe(600);
        expect(ghost.style.getPropertyValue("--play-tilt")).toBe("-8.5deg");
    });

    it("une carte droite part droite", () => {
        givenCardInHand();

        CardPlayAnimation.play(playedCard(), {});

        expect(ghostIn().style.getPropertyValue("--play-tilt")).toBe("0deg");
    });

    it("porte le cadre, le voile, l'éclat et les étincelles de l'envol", () => {
        givenCardInHand();

        CardPlayAnimation.play(playedCard(), {});

        const ghost = ghostIn();
        expect(ghost.querySelector(".fq-card-play-frame > .fq-card-play-body")).not.toBeNull();
        expect(ghost.querySelector(".fq-card-play-frame > .fq-card-play-veil")).not.toBeNull();
        expect(ghost.querySelector(".fq-card-play-flash")).not.toBeNull();
        const sparks = [...ghost.querySelectorAll(".fq-card-play-spark")];
        expect(sparks).toHaveLength(18);
        // Chaque étincelle monte : sa course verticale est négative.
        expect(sparks.every(spark => parseFloat(spark.style.getPropertyValue("--sy")) < 0)).toBe(true);
    });

    it("les étincelles sont à la mesure de la carte : une main agrandie en a de plus grandes", () => {
        const sizesFor = (rect) => {
            document.body.innerHTML = "";
            givenCardInHand({rect});
            CardPlayAnimation.play(playedCard(), {});
            return [...ghostIn().querySelectorAll(".fq-card-play-spark")]
                .map(spark => parseFloat(spark.style.getPropertyValue("--s")));
        };

        const small = sizesFor({left: 450, top: 600, width: 100, height: 130});
        const large = sizesFor({left: 450, top: 500, width: 200, height: 260});

        // 6 à 12 % de la largeur de la carte.
        expect(Math.min(...small)).toBeGreaterThanOrEqual(6);
        expect(Math.max(...small)).toBeLessThanOrEqual(12);
        expect(Math.min(...large)).toBeGreaterThanOrEqual(12);
        expect(Math.max(...large)).toBeLessThanOrEqual(24);
    });

    it("emporte les mesures que la main pose sur son conteneur", () => {
        const card = givenCardInHand();
        card.style.setProperty("--fq-scale", "1.4");

        CardPlayAnimation.play(playedCard(), {});

        expect(ghostIn().style.getPropertyValue("--fq-scale")).toBe("1.4");
    });

    it("cherche la carte dans SA main : un même id dans une autre main n'est pas pris", () => {
        const other = givenCardInHand({cardId: "c1", handId: "hand2", rect: {left: 10, top: 10, width: 100, height: 130}});
        const mine = givenCardInHand({cardId: "c1", handId: "hand1"});

        CardPlayAnimation.play(playedCard("c1", "hand1"), {});

        expect(mine.classList.contains(AWAY_CLASS)).toBe(true);
        expect(other.classList.contains(AWAY_CLASS)).toBe(false);
        expect(px(ghostIn(), "--play-x")).toBe(450);
    });
});

describe("CardPlayAnimation.play — la course", () => {

    it("une carte loin du centre fait un pas borné vers lui : 2,2 hauteurs de carte", () => {
        // Centre de la carte : (500, 665). Point visé : (500, 336). 329 px
        // à parcourir, bornés à 2,2 × 130 = 286.
        givenCardInHand({rect: {left: 450, top: 600, width: 100, height: 130}});

        CardPlayAnimation.play(playedCard(), {});

        const ghost = ghostIn();
        expect(px(ghost, "--play-dx")).toBeCloseTo(0, 1);
        expect(px(ghost, "--play-dy")).toBeCloseTo(-286, 1);
    });

    it("la borne vaut dans toutes les directions : une main posée dans un coin vise le centre en biais", () => {
        // Centre de la carte : (100, 665). Vers (500, 336) : (400, -329), long de 517,9.
        givenCardInHand({rect: {left: 50, top: 600, width: 100, height: 130}});

        CardPlayAnimation.play(playedCard(), {});

        const ghost = ghostIn();
        const dx = px(ghost, "--play-dx");
        const dy = px(ghost, "--play-dy");
        expect(Math.hypot(dx, dy)).toBeCloseTo(286, 0);
        expect(dx).toBeGreaterThan(0);
        expect(dy).toBeLessThan(0);
        expect(dx / dy).toBeCloseTo(400 / -329, 2);
    });

    it("une carte proche du centre va jusqu'à lui, sans le dépasser", () => {
        // Centre de la carte : (520, 400). Vers (500, 336) : (-20, -64).
        givenCardInHand({rect: {left: 470, top: 335, width: 100, height: 130}});

        CardPlayAnimation.play(playedCard(), {});

        const ghost = ghostIn();
        expect(px(ghost, "--play-dx")).toBeCloseTo(-20, 1);
        expect(px(ghost, "--play-dy")).toBeCloseTo(-64, 1);
    });
});

describe("CardPlayAnimation.play — la carte de la main", () => {

    it("s'efface le temps de l'envol, puis reparaît si elle est restée en main", async () => {
        const card = givenCardInHand();

        const done = CardPlayAnimation.play(playedCard(), {});

        expect(card.classList.contains(AWAY_CLASS)).toBe(true);
        vi.advanceTimersByTime(1079);
        expect(card.classList.contains(AWAY_CLASS)).toBe(true);
        expect(ghostIn()).not.toBeNull();

        vi.advanceTimersByTime(1);
        await done;
        expect(card.classList.contains(AWAY_CLASS)).toBe(false);
        expect(ghostIn()).toBeNull();
    });

    it("le fantôme survit à la carte : la main peut se redessiner pendant l'envol", async () => {
        const card = givenCardInHand();

        const done = CardPlayAnimation.play(playedCard(), {});
        // La carte part à la défausse : le rendu de la main la retire.
        card.remove();

        expect(ghostIn()).not.toBeNull();
        vi.advanceTimersByTime(1080);
        await expect(done).resolves.toBeUndefined();
        expect(ghostIn()).toBeNull();
    });

    it("deux cartes jouées coup sur coup ont chacune leur fantôme", async () => {
        givenCardInHand({cardId: "c1"});
        givenCardInHand({cardId: "c2", rect: {left: 560, top: 600, width: 100, height: 130}});

        const first = CardPlayAnimation.play(playedCard("c1"), {});
        vi.advanceTimersByTime(400);
        const second = CardPlayAnimation.play(playedCard("c2"), {});

        expect(document.querySelectorAll(".fq-card-play")).toHaveLength(2);
        vi.advanceTimersByTime(680);
        await first;
        expect(document.querySelectorAll(".fq-card-play")).toHaveLength(1);
        vi.advanceTimersByTime(400);
        await second;
        expect(document.querySelectorAll(".fq-card-play")).toHaveLength(0);
    });
});

describe("CardPlayAnimation.play — rien à animer", () => {

    it("sans carte à l'écran, ne pose rien et tient sa promesse aussitôt", async () => {
        await expect(CardPlayAnimation.play(playedCard("absente"), {})).resolves.toBeUndefined();

        expect(ghostIn()).toBeNull();
    });

    it("une main repliée n'a rien à montrer : la carte, sans place à l'écran, ne s'envole pas", async () => {
        const card = givenCardInHand({rect: {left: 0, top: 0, width: 0, height: 0}});

        await expect(CardPlayAnimation.play(playedCard(), {})).resolves.toBeUndefined();

        expect(ghostIn()).toBeNull();
        expect(card.classList.contains(AWAY_CLASS)).toBe(false);
    });

    it("une carte que le navigateur dit invisible ne s'envole pas non plus", async () => {
        const card = givenCardInHand();
        card.checkVisibility = () => false;

        await expect(CardPlayAnimation.play(playedCard(), {})).resolves.toBeUndefined();

        expect(ghostIn()).toBeNull();
        expect(card.classList.contains(AWAY_CLASS)).toBe(false);
    });

    it("sans carte du tout, ne lève rien", async () => {
        await expect(CardPlayAnimation.play(null, {})).resolves.toBeUndefined();
        await expect(CardPlayAnimation.play(undefined, undefined)).resolves.toBeUndefined();
    });

    it("une erreur de mise en scène est consignée et étouffée : la carte reste intacte", async () => {
        const card = givenCardInHand();
        card.getBoundingClientRect = () => {
            throw new Error("mesure impossible");
        };
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});

        await expect(CardPlayAnimation.play(playedCard(), {})).resolves.toBeUndefined();

        expect(logged).toHaveBeenCalledTimes(1);
        expect(ghostIn()).toBeNull();
        expect(card.classList.contains(AWAY_CLASS)).toBe(false);
    });
});

describe("CardPlayAnimation.play — l'illustration SVG de la copie", () => {

    const SVG = `<svg viewBox="0 0 508 693">
        <defs><pattern id="img/brasier.webp-uid7"><image href="img/brasier.webp"/></pattern></defs>
        <rect class="header" fill="url(#Elementalist)"/>
        <path class="art" fill="url(#img/brasier.webp-uid7)" clip-path="url(#socleClip)"/>
        <use class="echo" href="#img/brasier.webp-uid7"/>
    </svg>`;

    it("la copie reçoit ses propres identifiants : elle ne dépend plus du motif de l'originale", () => {
        const card = givenCardInHand({visual: SVG});

        CardPlayAnimation.play(playedCard(), {});

        const copy = ghostIn().querySelector(".fq-card-play-body svg");
        expect(copy.querySelector("pattern").getAttribute("id")).toBe("img/brasier.webp-uid7-play");
        expect(copy.querySelector(".art").getAttribute("fill")).toBe("url(#img/brasier.webp-uid7-play)");
        expect(copy.querySelector(".echo").getAttribute("href")).toBe("#img/brasier.webp-uid7-play");
        // L'adresse de l'image, elle, n'est pas un identifiant : elle ne change pas.
        expect(copy.querySelector("image").getAttribute("href")).toBe("img/brasier.webp");
        // L'originale garde les siens.
        expect(card.querySelector("pattern").getAttribute("id")).toBe("img/brasier.webp-uid7");
        expect(card.querySelector(".art").getAttribute("fill")).toBe("url(#img/brasier.webp-uid7)");
    });

    it("les définitions partagées par toutes les cartes restent désignées telles quelles", () => {
        givenCardInHand({visual: SVG});

        CardPlayAnimation.play(playedCard(), {});

        const copy = ghostIn().querySelector(".fq-card-play-body svg");
        expect(copy.querySelector(".header").getAttribute("fill")).toBe("url(#Elementalist)");
        expect(copy.querySelector(".art").getAttribute("clip-path")).toBe("url(#socleClip)");
    });
});

describe("CardPlayAnimation — la teinte", () => {

    it.each([
        ["2d6[fire]", "fire"],
        ["(@wpnR + 1d6)[bludgeoning]", "bludgeoning"],
        ["1d8[Cold]", "cold"],
        ["(1d4)[fire] + (4+1d6)[cold]", "fire"]
    ])("les dégâts « %s » donnent la teinte « %s »", (damage, tone) => {
        expect(CardPlayAnimation.toneOf({damage})).toBe(tone);
    });

    it("un soin sans dégâts donne la teinte du soin", () => {
        expect(CardPlayAnimation.toneOf({damage: "", heal: "2d4"})).toBe("heal");
    });

    it("des dégâts typés passent avant le soin (carte qui frappe et soigne)", () => {
        expect(CardPlayAnimation.toneOf({damage: "1d6[necrotic]", heal: "1d6"})).toBe("necrotic");
    });

    it("des dégâts sans type entre crochets, comme une carte sans effet chiffré, gardent la teinte par défaut", () => {
        expect(CardPlayAnimation.toneOf({damage: "2d6"})).toBe("default");
        expect(CardPlayAnimation.toneOf({})).toBe("default");
        expect(CardPlayAnimation.toneOf(undefined)).toBe("default");
    });

    it("le fantôme porte la teinte du choix joué", () => {
        givenCardInHand();

        CardPlayAnimation.play(playedCard(), {damage: "3d6[lightning]"});

        expect(ghostIn().dataset.tone).toBe("lightning");
    });
});
