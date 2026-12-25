import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import DrawReveal from "../../src/domain/interface/window/draw-reveal.js";
import UiSound from "../../src/domain/interface/ui-sound.js";

/**
 * RÉVÉLATION DE PIOCHE — une seule révélation occupe l'écran. Plusieurs mains
 * qui piochent coup sur coup (l'ouverture d'un combat) la partagent, chacune
 * dans sa rangée ; passé le retournement, une nouvelle pioche chasse la
 * révélation en cours au lieu de s'y glisser.
 */

const overlays = () => [...document.querySelectorAll(".fq-draw-reveal-overlay")];
const groupsOf = overlay => [...overlay.querySelectorAll(".fq-draw-reveal-group")];
const cardIdsOf = root => [...root.querySelectorAll(".fq-draw-reveal-card")].map(el => el.dataset.cardId);
const cards = (...ids) => ids.map(id => ({id}));

/**
 * Une barre de main minimale, telle que la révélation la voit.
 *
 * @param {number} id          - Son identifiant.
 * @param {string} [label]     - Le nom de son personnage.
 * @param {object} [overrides] - Les membres de la source à surcharger.
 *
 * @returns {object} La source de révélation.
 */
function sourceOf(id, label = `Perso ${id}`, overrides = {}) {
    return {
        id,
        label,
        renderCard: vi.fn(async card => {
            const el = document.createElement("div");
            el.className = "fq-card-engine-card";
            el.dataset.cardId = card.id;
            el.innerHTML = "<div class=\"fq-card-inner\"></div>";
            return el;
        }),
        backImage: vi.fn(() => "dos.png"),
        fit: vi.fn(),
        ...overrides
    };
}

describe("DrawReveal.layout — faire tenir la révélation à l'écran", () => {
    const screen = {width: 1440, height: 900};

    it("une seule main : les cartes sont aussi grandes que la hauteur le permet", () => {
        const {scale, columns} = DrawReveal.layout([3], screen);

        expect(columns).toBe(1);
        expect(scale).toBeCloseTo((900 * 0.55) / 130, 5);
    });

    it("une seule main trop longue : la largeur de l'écran reprend la main", () => {
        const {scale} = DrawReveal.layout([6], screen);

        expect(scale).toBeCloseTo((1440 * 0.9) / (6 * 94 * 1.15), 5);
    });

    it("une seule main : jamais sous 1,6 ni au-dessus de 5", () => {
        expect(DrawReveal.layout([20], {width: 800, height: 600}).scale).toBe(1.6);
        expect(DrawReveal.layout([1], {width: 4000, height: 3000}).scale).toBe(5);
    });

    it("deux mains : l'une sous l'autre, tant que les cartes y sont plus grandes que côte à côte", () => {
        const {scale, columns} = DrawReveal.layout([4, 4], screen);

        expect(columns).toBe(1);
        expect(scale).toBeGreaterThan(2);
    });

    it("quatre mains : deux colonnes de deux rangées", () => {
        const {scale, columns} = DrawReveal.layout([4, 4, 5, 4], screen);

        expect(columns).toBe(2);
        expect(scale).toBeGreaterThan(1.3);
        expect(scale).toBeLessThan(1.5);
    });

    it("plusieurs mains : les rangées tiennent dans l'écran, en largeur comme en hauteur", () => {
        for (const counts of [[4, 4], [5, 5, 5], [4, 4, 5, 4], [3, 3, 3, 3, 3, 3], [8, 2]]) {
            const {scale, columns} = DrawReveal.layout(counts, screen);
            const widest = Math.max(...counts);
            const rows = Math.ceil(counts.length / columns);
            const rowWidth = 94 * scale * (widest - 0.12 * (widest - 1));

            expect(rowWidth * columns, counts.join("+")).toBeLessThanOrEqual(screen.width * 0.9);
            expect(rows * (130 * scale * 1.12 + 44), counts.join("+")).toBeLessThanOrEqual(screen.height * 0.82 + 1e-6);
        }
    });

    it("plus il y a de mains, plus les cartes rapetissent — sans jamais disparaître", () => {
        const two = DrawReveal.layout([4, 4], screen).scale;
        const four = DrawReveal.layout([4, 4, 4, 4], screen).scale;
        const many = DrawReveal.layout(Array(40).fill(6), {width: 800, height: 500}).scale;

        expect(four).toBeLessThan(two);
        expect(many).toBe(0.6);
    });

    it("aucune rangée : une échelle valide quand même", () => {
        const {scale, columns} = DrawReveal.layout([], screen);

        expect(columns).toBe(1);
        expect(Number.isFinite(scale)).toBe(true);
    });
});

describe("DrawReveal.durations — le temps de chaque phase", () => {
    it("une seule main : l'entrée et le retournement s'allongent avec le nombre de cartes", () => {
        expect(DrawReveal.durations([4])).toEqual({enterMs: 860, flipMs: 920, holdMs: 3100});
    });

    it("une seule main : le maintien est plafonné", () => {
        expect(DrawReveal.durations([8]).holdMs).toBe(3800);
    });

    it("plusieurs mains : les rangées s'animent de front, au rythme de la plus longue", () => {
        const {enterMs, flipMs} = DrawReveal.durations([4, 4, 5, 4]);

        expect(enterMs).toBe(500 + 5 * 90);
        expect(flipMs).toBe(560 + 5 * 90);
    });

    it("plusieurs mains : chaque main de plus relève le plafond du maintien", () => {
        expect(DrawReveal.durations([4, 4, 5, 4]).holdMs).toBe(3800 + 3 * 600);
        expect(DrawReveal.durations([1, 1]).holdMs).toBe(1500 + 2 * 400);
    });
});

describe("DrawReveal.show", () => {
    let sound;
    let consoleError;

    beforeEach(() => {
        vi.useFakeTimers();
        DrawReveal.token = 0;
        DrawReveal.cancel = null;
        DrawReveal.join = null;
        sound = vi.spyOn(UiSound, "play").mockImplementation(() => {});
        consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
        DrawReveal.cancel?.();
        vi.runOnlyPendingTimers();
        vi.useRealTimers();
        overlays().forEach(el => el.remove());
        DrawReveal.token = 0;
        DrawReveal.cancel = null;
        DrawReveal.join = null;
        sound.mockRestore();
        consoleError.mockRestore();
    });

    describe("une main pioche", () => {
        it("le voile monte à l'écran avec ses cartes, dos monté, dans la rangée de la barre", async () => {
            const bar = sourceOf(0, "Aldric");

            await DrawReveal.show(bar, cards("c1", "c2"));

            expect(overlays()).toHaveLength(1);
            const [group] = groupsOf(overlays()[0]);
            expect(cardIdsOf(group)).toEqual(["c1", "c2"]);
            expect(group.querySelectorAll(".fq-draw-reveal-flipper")).toHaveLength(2);
            expect(group.querySelector(".fq-draw-reveal-back").style.backgroundImage).toContain("dos.png");
            expect(overlays()[0].classList.contains("fq-draw-reveal-in")).toBe(true);
        });

        it("une seule main : pas de présentation à plusieurs, le nom du personnage reste discret", async () => {
            await DrawReveal.show(sourceOf(0, "Aldric"), cards("c1"));

            expect(overlays()[0].querySelector(".fq-draw-reveal-multi")).toBeNull();
            expect(overlays()[0].querySelector(".fq-draw-reveal-group-label").textContent).toBe("Aldric");
        });

        it("les cartes d'une rangée entrent l'une après l'autre, en éventail", async () => {
            await DrawReveal.show(sourceOf(0), cards("c1", "c2", "c3"));

            const [first, second, third] = overlays()[0].querySelectorAll(".fq-draw-reveal-card");
            expect([first, second, third].map(el => el.style.getPropertyValue("--fq-reveal-delay")))
                .toEqual(["0ms", "90ms", "180ms"]);
            expect([first, second, third].map(el => el.style.getPropertyValue("--fq-reveal-rot")))
                .toEqual(["-5deg", "0deg", "5deg"]);
        });

        it("la barre ajuste ses descriptions une fois les cartes à l'écran", async () => {
            const bar = sourceOf(0);

            await DrawReveal.show(bar, cards("c1"));

            expect(bar.fit).toHaveBeenCalledExactlyOnceWith(overlays()[0]);
        });

        it("elle se fait entendre une fois, quel que soit le nombre de cartes", async () => {
            await DrawReveal.show(sourceOf(0), cards("c1", "c2", "c3"));

            expect(sound).toHaveBeenCalledExactlyOnceWith(UiSound.EVENT.DRAW);
        });

        it("elle publie de quoi la couper et de quoi la rejoindre", async () => {
            await DrawReveal.show(sourceOf(0), cards("c1"));

            expect(typeof DrawReveal.cancel).toBe("function");
            expect(typeof DrawReveal.join).toBe("function");

            DrawReveal.cancel();

            expect(overlays()).toHaveLength(0);
            expect(DrawReveal.cancel).toBeNull();
            expect(DrawReveal.join).toBeNull();
        });

        it.each([
            ["aucune carte", []],
            ["pas de liste", undefined]
        ])("%s : ni voile, ni son, ni numéro de révélation", async (_label, batch) => {
            await DrawReveal.show(sourceOf(0), batch);

            expect(overlays()).toHaveLength(0);
            expect(sound).not.toHaveBeenCalled();
            expect(DrawReveal.token).toBe(0);
        });
    });

    describe("plusieurs mains piochent coup sur coup", () => {
        it("la seconde rejoint la révélation en cours : un seul voile, une rangée par barre", async () => {
            await DrawReveal.show(sourceOf(0, "Aldric"), cards("a1", "a2"));
            await DrawReveal.show(sourceOf(1, "Mirelle"), cards("m1", "m2", "m3"));
            await vi.advanceTimersByTimeAsync(0);

            expect(overlays()).toHaveLength(1);
            const groups = groupsOf(overlays()[0]);
            expect(groups.map(group => group.querySelector(".fq-draw-reveal-group-label").textContent))
                .toEqual(["Aldric", "Mirelle"]);
            expect(groups.map(cardIdsOf)).toEqual([["a1", "a2"], ["m1", "m2", "m3"]]);
            expect(DrawReveal.token).toBe(1);
        });

        it("à plusieurs, la scène passe en présentation groupée et recalcule sa mise en page", async () => {
            await DrawReveal.show(sourceOf(0), cards("a1", "a2", "a3", "a4"));
            const stage = overlays()[0].querySelector(".fq-draw-reveal-stage");
            const alone = Number(stage.style.getPropertyValue("--fq-scale"));

            await DrawReveal.show(sourceOf(1), cards("b1", "b2", "b3", "b4"));
            await DrawReveal.show(sourceOf(2), cards("c1", "c2", "c3", "c4"));
            await DrawReveal.show(sourceOf(3), cards("d1", "d2", "d3", "d4"));
            await vi.advanceTimersByTimeAsync(0);

            expect(stage.classList.contains("fq-draw-reveal-multi")).toBe(true);
            expect(Number(stage.style.getPropertyValue("--fq-scale"))).toBeLessThan(alone);
            expect(Number(stage.style.getPropertyValue("--fq-reveal-columns"))).toBeGreaterThanOrEqual(1);
            expect(groupsOf(overlays()[0])).toHaveLength(4);
        });

        it("une seule annonce sonore pour toute la révélation", async () => {
            await DrawReveal.show(sourceOf(0), cards("a1"));
            await DrawReveal.show(sourceOf(1), cards("b1"));
            await DrawReveal.show(sourceOf(2), cards("c1"));
            await vi.advanceTimersByTimeAsync(0);

            expect(sound).toHaveBeenCalledTimes(1);
        });

        it("une pioche arrivée pendant le rendu de la première la rejoint aussi, dans l'ordre", async () => {
            const first = DrawReveal.show(sourceOf(0, "Aldric"), cards("a1"));
            const second = DrawReveal.show(sourceOf(1, "Mirelle"), cards("m1"));
            await Promise.all([first, second]);
            await vi.advanceTimersByTimeAsync(0);

            expect(overlays()).toHaveLength(1);
            expect(groupsOf(overlays()[0]).map(cardIdsOf)).toEqual([["a1"], ["m1"]]);
            expect(DrawReveal.token).toBe(1);
        });

        it("la même barre qui repioche garnit SA rangée, à la suite", async () => {
            await DrawReveal.show(sourceOf(0), cards("a1", "a2"));
            await DrawReveal.show(sourceOf(0), cards("a3"));
            await vi.advanceTimersByTimeAsync(0);

            const groups = groupsOf(overlays()[0]);
            expect(groups).toHaveLength(1);
            expect(cardIdsOf(groups[0])).toEqual(["a1", "a2", "a3"]);
            expect(groups[0].querySelectorAll(".fq-draw-reveal-card")[2].style.getPropertyValue("--fq-reveal-delay"))
                .toBe("180ms");
            expect(overlays()[0].querySelector(".fq-draw-reveal-multi")).toBeNull();
        });

        it("deux barres ouvertes sur la même main : la pioche ne se révèle qu'une fois", async () => {
            await DrawReveal.show(sourceOf(0), cards("a1", "a2"));
            await DrawReveal.show(sourceOf(1), cards("a1", "a2"));
            await vi.advanceTimersByTimeAsync(0);

            expect(groupsOf(overlays()[0])).toHaveLength(1);
            expect(cardIdsOf(overlays()[0])).toEqual(["a1", "a2"]);
        });

        it("la révélation attend les cartes qui la rejoignent : le retournement est réarmé", async () => {
            await DrawReveal.show(sourceOf(0), cards("a1"));
            // Seule, elle se retournerait à 590 ms.
            await vi.advanceTimersByTimeAsync(500);
            await DrawReveal.show(sourceOf(1), cards("b1"));
            await vi.advanceTimersByTimeAsync(500);

            expect(overlays()[0].classList.contains("fq-draw-reveal-flipped")).toBe(false);

            await vi.advanceTimersByTimeAsync(100);

            expect(overlays()[0].classList.contains("fq-draw-reveal-flipped")).toBe(true);
        });

        it("chaque rangée est aspirée vers SA barre", async () => {
            for (const id of [0, 1]) {
                const bar = document.createElement("div");
                bar.id = "fq-card-engine-card-container-" + id;
                bar.getBoundingClientRect = () => ({left: 100 + id * 600, top: 800, width: 200, height: 60});
                document.body.appendChild(bar);
            }
            await DrawReveal.show(sourceOf(0), cards("a1"));
            await DrawReveal.show(sourceOf(1), cards("b1"));
            await vi.advanceTimersByTimeAsync(0);
            const [toLeft, toRight] = groupsOf(overlays()[0]);
            const {enterMs, flipMs, holdMs} = DrawReveal.durations([1, 1]);

            await vi.advanceTimersByTimeAsync(enterMs + flipMs + holdMs + 400);

            // Sous jsdom, une rangée n'a pas de dimensions : elle part du centre de l'écran.
            expect(overlays()[0].classList.contains("fq-draw-reveal-out")).toBe(true);
            expect(toLeft.style.getPropertyValue("--fq-reveal-out-x")).toBe((200 - window.innerWidth / 2) + "px");
            expect(toRight.style.getPropertyValue("--fq-reveal-out-x")).toBe((800 - window.innerWidth / 2) + "px");
            expect(toLeft.style.getPropertyValue("--fq-reveal-out-y")).toBe((830 - window.innerHeight / 2) + "px");
            document.querySelectorAll("[id^='fq-card-engine-card-container-']").forEach(el => el.remove());
        });

        it("barre introuvable : sa rangée file vers le bas de l'écran", async () => {
            await DrawReveal.show(sourceOf(7), cards("a1"));
            const [group] = groupsOf(overlays()[0]);
            const {enterMs, flipMs, holdMs} = DrawReveal.durations([1]);

            await vi.advanceTimersByTimeAsync(enterMs + flipMs + holdMs + 400);

            expect(group.style.getPropertyValue("--fq-reveal-out-x")).toBe("0px");
            expect(group.style.getPropertyValue("--fq-reveal-out-y")).toBe((window.innerHeight / 2) + "px");
        });
    });

    describe("trop tard pour rejoindre", () => {
        it("une fois les cartes retournées, la révélation n'en accepte plus", async () => {
            await DrawReveal.show(sourceOf(0), cards("a1"));
            await vi.advanceTimersByTimeAsync(600);

            expect(overlays()[0].classList.contains("fq-draw-reveal-flipped")).toBe(true);
            expect(DrawReveal.join).toBeNull();
        });

        it("la pioche suivante chasse alors la révélation à l'écran et joue la sienne", async () => {
            await DrawReveal.show(sourceOf(0), cards("a1", "a2"));
            await vi.advanceTimersByTimeAsync(800);

            await DrawReveal.show(sourceOf(1, "Mirelle"), cards("m1"));

            expect(overlays()).toHaveLength(1);
            expect(cardIdsOf(overlays()[0])).toEqual(["m1"]);
            expect(DrawReveal.token).toBe(2);
            expect(sound).toHaveBeenCalledTimes(2);
        });
    });

    describe("le déroulé", () => {
        it("dos visible, retournement, illumination, aspiration, puis l'écran est rendu", async () => {
            await DrawReveal.show(sourceOf(0), cards("a1", "a2"));
            const overlay = overlays()[0];
            const {enterMs, flipMs, holdMs} = DrawReveal.durations([2]);

            await vi.advanceTimersByTimeAsync(enterMs - 1);
            expect(overlay.classList.contains("fq-draw-reveal-flipped")).toBe(false);

            await vi.advanceTimersByTimeAsync(1);
            expect(overlay.classList.contains("fq-draw-reveal-flipped")).toBe(true);

            await vi.advanceTimersByTimeAsync(flipMs + holdMs);
            expect(overlay.classList.contains("fq-draw-reveal-charge")).toBe(true);

            await vi.advanceTimersByTimeAsync(400);
            expect(overlay.classList.contains("fq-draw-reveal-out")).toBe(true);

            await vi.advanceTimersByTimeAsync(900);
            expect(overlays()).toHaveLength(0);
            expect(DrawReveal.cancel).toBeNull();
            expect(DrawReveal.join).toBeNull();
        });

        it("un clic retourne aussitôt les cartes, un second les envoie en main", async () => {
            await DrawReveal.show(sourceOf(0), cards("a1"));
            const overlay = overlays()[0];

            overlay.click();
            expect(overlay.classList.contains("fq-draw-reveal-flipped")).toBe(true);
            expect(DrawReveal.join).toBeNull();

            await vi.advanceTimersByTimeAsync(DrawReveal.durations([1]).flipMs + 140);
            expect(overlay.classList.contains("fq-draw-reveal-charge")).toBe(true);

            await vi.advanceTimersByTimeAsync(140);
            expect(overlay.classList.contains("fq-draw-reveal-out")).toBe(true);

            overlay.click();
            expect(overlays()).toHaveLength(0);
        });

        it("quoi qu'il advienne, le voile finit par quitter l'écran", async () => {
            await DrawReveal.show(sourceOf(0), cards("a1"));

            await vi.advanceTimersByTimeAsync(60000);

            expect(overlays()).toHaveLength(0);
        });
    });

    describe("bannière de remélange", () => {
        const banner = {title: "Défausse mélangée", detail: "Fatigue 2"};

        it("la barre qui a remélangé l'apporte, titre et bilan de fatigue", async () => {
            const takeBanner = vi.fn(() => banner);

            await DrawReveal.show(sourceOf(0, "Aldric", {takeBanner}), cards("a1"));

            expect(takeBanner).toHaveBeenCalledTimes(1);
            expect(overlays()[0].querySelector(".fq-draw-reveal-banner-title").textContent).toBe("Défausse mélangée");
            expect(overlays()[0].querySelector(".fq-draw-reveal-banner-fatigue").textContent).toBe("Fatigue 2");
        });

        it("sans bilan de fatigue : le titre seul", async () => {
            await DrawReveal.show(sourceOf(0, "Aldric", {takeBanner: () => ({title: "Défausse mélangée", detail: null})}),
                cards("a1"));

            expect(overlays()[0].querySelector(".fq-draw-reveal-banner-title")).not.toBeNull();
            expect(overlays()[0].querySelector(".fq-draw-reveal-banner-fatigue")).toBeNull();
        });

        it("pas de remélange : pas de bannière", async () => {
            await DrawReveal.show(sourceOf(0, "Aldric", {takeBanner: () => null}), cards("a1"));

            expect(overlays()[0].querySelector(".fq-draw-reveal-banner")).toBeNull();
        });

        it("une barre qui rejoint la révélation peut l'apporter, mais il n'y en a jamais deux", async () => {
            const late = vi.fn(() => banner);
            await DrawReveal.show(sourceOf(0, "Aldric", {takeBanner: () => banner}), cards("a1"));
            await DrawReveal.show(sourceOf(1, "Mirelle", {takeBanner: late}), cards("m1"));
            await vi.advanceTimersByTimeAsync(0);

            expect(late).toHaveBeenCalledTimes(1);
            expect(overlays()[0].querySelectorAll(".fq-draw-reveal-banner")).toHaveLength(1);
        });
    });

    describe("quand le rendu d'une carte échoue", () => {
        const broken = id => sourceOf(id, "Cassée", {renderCard: vi.fn(async () => {
            throw new Error("gabarit cassé");
        })});

        it("à l'ouverture : l'erreur remonte, rien ne monte à l'écran et la place est rendue", async () => {
            await expect(DrawReveal.show(broken(0), cards("a1"))).rejects.toThrow("gabarit cassé");

            expect(overlays()).toHaveLength(0);
            expect(sound).not.toHaveBeenCalled();
            expect(DrawReveal.join).toBeNull();
            expect(DrawReveal.cancel).toBeNull();
        });

        it("en rejoignant : l'échec est journalisé, la révélation en cours va à son terme", async () => {
            await DrawReveal.show(sourceOf(0), cards("a1"));
            await DrawReveal.show(broken(1), cards("b1"));
            await vi.advanceTimersByTimeAsync(0);

            expect(consoleError).toHaveBeenCalledTimes(1);
            expect(groupsOf(overlays()[0])).toHaveLength(1);

            await vi.advanceTimersByTimeAsync(600);
            expect(overlays()[0].classList.contains("fq-draw-reveal-flipped")).toBe(true);
        });
    });

    it("dépassée pendant son rendu par une révélation plus récente : elle renonce, muette et invisible", async () => {
        const pending = DrawReveal.show(sourceOf(0), cards("a1"));
        DrawReveal.token++;
        await pending;

        expect(overlays()).toHaveLength(0);
        expect(sound).not.toHaveBeenCalled();
        expect(DrawReveal.join).toBeNull();
        expect(DrawReveal.cancel).toBeNull();
    });
});
