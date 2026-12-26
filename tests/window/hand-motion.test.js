import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import HandMotion from "../../src/domain/interface/window/hand-motion.js";

/**
 * Couvre les transitions de la main : une carte qui sort du jeu fond vers le
 * gris, une carte qui y revient se rallume, et la main se réveille en vague
 * quand son personnage prend son tour. La main étant redessinée de zéro à
 * chaque changement, tout tient à l'instant retenu pour chaque carte.
 */

const T0 = 100000;

/**
 * Une barre dont la main est dans la page.
 *
 * @param {string[]} [ids]     - Les cartes déjà dessinées.
 * @param {string}   [actorId] - Le personnage de la barre.
 *
 * @returns {{html: HTMLElement[], currentActor: ?object}} La barre.
 */
function givenBar(ids = [], actorId = "pakhur") {
    const root = document.createElement("div");
    root.className = "fq-hand";
    root.innerHTML = ids.map(id => `<div class="fq-card" data-card-id="${id}"></div>`).join("");
    document.body.append(root);
    return {html: [root], currentActor: actorId ? {id: actorId} : null};
}

/**
 * Une carte neuve, telle que la main la redessine.
 *
 * @returns {HTMLElement} L'élément.
 */
function freshCard() {
    const element = document.createElement("div");
    element.className = "fq-card";
    return element;
}

const hand = states => Object.entries(states).map(([id, unplayable]) => ({id, unplayable}));
const delayOf = element => element.style.getPropertyValue(HandMotion.DELAY_VAR);
const cardOf = (bar, id) => bar.html[0].querySelector(`[data-card-id="${id}"]`);

/**
 * Pose le combat en cours.
 *
 * @param {?object} combat - Le combat, ou null hors combat.
 *
 * @returns {void}
 */
function givenCombat(combat) {
    game.combat = combat;
}

const turnOf = (actorId, round = 1, turn = 0) =>
    ({id: "fight", started: true, round, turn, combatant: {actor: {id: actorId}}});

let previousFacade;
let previousCombat;

beforeEach(() => {
    previousFacade = globalThis.FqCardEngineModule;
    previousCombat = game.combat;
    vi.useFakeTimers();
});

afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    globalThis.FqCardEngineModule = previousFacade;
    game.combat = previousCombat;
    document.body.innerHTML = "";
});

describe("track / dress — une carte qui change d'état joue sa transition", () => {
    it("une carte vue pour la première fois ne joue rien", () => {
        const bar = givenBar();
        const element = freshCard();

        HandMotion.track(bar, hand({c1: true, c2: false}), T0);

        expect(HandMotion.dress(bar, element, "c1", T0)).toBeNull();
        expect(element.className).toBe("fq-card");
    });

    it("la carte sort du jeu : elle fond vers le gris, tout de suite", () => {
        const bar = givenBar();
        const element = freshCard();
        HandMotion.track(bar, hand({c1: false}), T0);

        HandMotion.track(bar, hand({c1: true}), T0 + 5000);

        expect(HandMotion.dress(bar, element, "c1", T0 + 5000)).toBe(HandMotion.DIM);
        expect(element.classList.contains("fq-card--dim")).toBe(true);
        expect(delayOf(element)).toBe("0ms");
    });

    it("la carte revient en jeu : elle se rallume", () => {
        const bar = givenBar();
        const element = freshCard();
        HandMotion.track(bar, hand({c1: true}), T0);

        HandMotion.track(bar, hand({c1: false}), T0 + 5000);

        expect(HandMotion.dress(bar, element, "c1", T0 + 5000)).toBe(HandMotion.WAKE);
        expect(element.classList.contains("fq-card--wake")).toBe(true);
    });

    it("la main redessinée en cours de route : la transition reprend là où elle en était", () => {
        const bar = givenBar();
        const element = freshCard();
        HandMotion.track(bar, hand({c1: false}), T0);
        HandMotion.track(bar, hand({c1: true}), T0 + 5000);

        HandMotion.track(bar, hand({c1: true}), T0 + 5120);

        expect(HandMotion.dress(bar, element, "c1", T0 + 5120)).toBe(HandMotion.DIM);
        expect(delayOf(element)).toBe("-120ms");
    });

    it("transition finie : la carte redessinée ne la rejoue pas", () => {
        const bar = givenBar();
        const element = freshCard();
        HandMotion.track(bar, hand({c1: false}), T0);
        HandMotion.track(bar, hand({c1: true}), T0 + 5000);

        const kind = HandMotion.dress(bar, element, "c1", T0 + 5000 + HandMotion.DURATION_MS.dim);

        expect(kind).toBeNull();
        expect(element.className).toBe("fq-card");
    });

    it("la carte change deux fois de suite : le dernier changement l'emporte", () => {
        const bar = givenBar();
        const element = freshCard();
        HandMotion.track(bar, hand({c1: false}), T0);
        HandMotion.track(bar, hand({c1: true}), T0 + 5000);

        HandMotion.track(bar, hand({c1: false}), T0 + 5100);

        expect(HandMotion.dress(bar, element, "c1", T0 + 5100)).toBe(HandMotion.WAKE);
        expect(element.classList.contains("fq-card--dim")).toBe(false);
    });

    it("une carte qui a quitté la main puis y revient est une carte neuve", () => {
        const bar = givenBar();
        const element = freshCard();
        HandMotion.track(bar, hand({c1: false}), T0);
        HandMotion.track(bar, hand({}), T0 + 100);

        HandMotion.track(bar, hand({c1: true}), T0 + 200);

        expect(HandMotion.dress(bar, element, "c1", T0 + 200)).toBeNull();
    });

    it("chaque barre a son registre : la même carte ne joue rien dans une autre main", () => {
        const bar = givenBar();
        const other = givenBar();
        HandMotion.track(bar, hand({c1: false}), T0);
        HandMotion.track(bar, hand({c1: true}), T0 + 5000);

        expect(HandMotion.dress(other, freshCard(), "c1", T0 + 5000)).toBeNull();
    });

    it("transition finie : la marque quitte la carte, qui ne la rejouera pas en changeant de place", () => {
        const bar = givenBar();
        const element = freshCard();
        HandMotion.track(bar, hand({c1: false}), T0);
        HandMotion.track(bar, hand({c1: true}), T0 + 5000);
        HandMotion.dress(bar, element, "c1", T0 + 5100);

        vi.advanceTimersByTime(HandMotion.DURATION_MS.dim - 100);
        expect(element.classList.contains("fq-card--dim")).toBe(true);

        vi.advanceTimersByTime(HandMotion.SETTLE_MS);
        expect(element.className).toBe("fq-card");
        expect(delayOf(element)).toBe("");
    });

    it("carte inconnue du registre, ou élément absent : rien", () => {
        const bar = givenBar();
        HandMotion.track(bar, hand({c1: false}), T0);
        HandMotion.track(bar, hand({c1: true}), T0 + 10);

        expect(HandMotion.dress(bar, freshCard(), "autre", T0 + 10)).toBeNull();
        expect(HandMotion.dress(bar, null, "c1", T0 + 10)).toBeNull();
    });
});

describe("wake — la main se réveille en vague, de gauche à droite", () => {
    it("chaque carte jouable déjà dessinée reçoit un éclat, à son rang", () => {
        const bar = givenBar(["c1", "c2", "c3"]);
        HandMotion.track(bar, hand({c1: false, c2: false, c3: false}), T0);

        HandMotion.wake(bar, T0 + 5000);

        expect(cardOf(bar, "c1").classList.contains("fq-card--shine")).toBe(true);
        expect(delayOf(cardOf(bar, "c1"))).toBe("0ms");
        expect(delayOf(cardOf(bar, "c2"))).toBe(`${HandMotion.STEP_MS}ms`);
        expect(delayOf(cardOf(bar, "c3"))).toBe(`${2 * HandMotion.STEP_MS}ms`);
    });

    it("une carte hors jeu reste grise : la vague la saute", () => {
        const bar = givenBar(["c1", "c2"]);
        HandMotion.track(bar, hand({c1: true, c2: false}), T0);

        HandMotion.wake(bar, T0 + 5000);

        expect(cardOf(bar, "c1").className).toBe("fq-card");
        expect(cardOf(bar, "c2").classList.contains("fq-card--shine")).toBe(true);
    });

    it("une carte qui revient en jeu juste après le réveil prend son rang dans la vague", () => {
        const bar = givenBar();
        const element = freshCard();
        HandMotion.track(bar, hand({c1: false, c2: true, c3: true}), T0);
        HandMotion.wake(bar, T0 + 5000);

        HandMotion.track(bar, hand({c1: false, c2: false, c3: false}), T0 + 5050);

        expect(HandMotion.dress(bar, element, "c3", T0 + 5050)).toBe(HandMotion.WAKE);
        expect(delayOf(element)).toBe(`${2 * HandMotion.STEP_MS - 50}ms`);
    });

    it("son rang est déjà passé : elle se rallume sans attendre", () => {
        const bar = givenBar();
        const element = freshCard();
        HandMotion.track(bar, hand({c1: false, c2: true}), T0);
        HandMotion.wake(bar, T0 + 5000);

        HandMotion.track(bar, hand({c1: false, c2: false}), T0 + 5300);

        expect(HandMotion.dress(bar, element, "c2", T0 + 5300)).toBe(HandMotion.WAKE);
        expect(delayOf(element)).toBe("0ms");
    });

    it("main réveillée sans carte jouable : la vague part avec les premières cartes qui reviennent", () => {
        const bar = givenBar();
        const first = freshCard();
        const third = freshCard();
        HandMotion.track(bar, hand({c1: true, c2: true, c3: true}), T0);
        HandMotion.wake(bar, T0 + 5000);

        HandMotion.track(bar, hand({c1: false, c2: false, c3: false}), T0 + 5300);

        HandMotion.dress(bar, first, "c1", T0 + 5300);
        HandMotion.dress(bar, third, "c3", T0 + 5300);
        expect(delayOf(first)).toBe("0ms");
        expect(delayOf(third)).toBe(`${2 * HandMotion.STEP_MS}ms`);
    });

    it("la vague ainsi partie ne repart pas au rendu suivant", () => {
        const bar = givenBar();
        const element = freshCard();
        HandMotion.track(bar, hand({c1: true, c2: true, c3: true}), T0);
        HandMotion.wake(bar, T0 + 5000);
        HandMotion.track(bar, hand({c1: false, c2: true, c3: true}), T0 + 5300);

        HandMotion.track(bar, hand({c1: false, c2: false, c3: false}), T0 + 5600);

        HandMotion.dress(bar, element, "c3", T0 + 5600);
        expect(delayOf(element)).toBe("0ms");
    });

    it("la vague est passée depuis longtemps : la carte qui revient se rallume seule", () => {
        const bar = givenBar();
        const element = freshCard();
        HandMotion.track(bar, hand({c1: true, c2: true, c3: true}), T0);
        HandMotion.wake(bar, T0 + 5000);

        HandMotion.track(bar, hand({c1: true, c2: true, c3: false}), T0 + 5000 + HandMotion.WAVE_MS);

        HandMotion.dress(bar, element, "c3", T0 + 5000 + HandMotion.WAVE_MS);
        expect(delayOf(element)).toBe("0ms");
    });

    it("une carte en train de se rallumer garde sa transition", () => {
        const bar = givenBar(["c1"]);
        HandMotion.track(bar, hand({c1: true}), T0);
        HandMotion.track(bar, hand({c1: false}), T0 + 5000);

        HandMotion.wake(bar, T0 + 5100);

        expect(cardOf(bar, "c1").classList.contains("fq-card--wake")).toBe(true);
        expect(cardOf(bar, "c1").classList.contains("fq-card--shine")).toBe(false);
        expect(delayOf(cardOf(bar, "c1"))).toBe("-100ms");
    });

    it("une carte qui portait une transition finie repart sur la vague", () => {
        const bar = givenBar(["c1"]);
        cardOf(bar, "c1").classList.add("fq-card--wake");
        HandMotion.track(bar, hand({c1: false}), T0);

        HandMotion.wake(bar, T0 + 5000);

        expect(cardOf(bar, "c1").classList.contains("fq-card--wake")).toBe(false);
        expect(cardOf(bar, "c1").classList.contains("fq-card--shine")).toBe(true);
    });

    it("la plaque de la barre bat une fois, puis la marque est retirée", () => {
        const bar = givenBar(["c1"]);

        HandMotion.wake(bar, T0);

        expect(bar.html[0].classList.contains(HandMotion.WOKEN_CLASS)).toBe(true);
        vi.advanceTimersByTime(HandMotion.WOKEN_MS);
        expect(bar.html[0].classList.contains(HandMotion.WOKEN_CLASS)).toBe(false);
    });

    it("deux réveils rapprochés : la marque tient jusqu'à la fin du second", () => {
        const bar = givenBar(["c1"]);
        HandMotion.wake(bar, T0);
        vi.advanceTimersByTime(HandMotion.WOKEN_MS - 100);

        HandMotion.wake(bar, T0 + HandMotion.WOKEN_MS - 100);
        vi.advanceTimersByTime(200);

        expect(bar.html[0].classList.contains(HandMotion.WOKEN_CLASS)).toBe(true);
        vi.advanceTimersByTime(HandMotion.WOKEN_MS);
        expect(bar.html[0].classList.contains(HandMotion.WOKEN_CLASS)).toBe(false);
    });

    it("barre pas encore rendue : aucune erreur", () => {
        expect(() => HandMotion.wake({html: undefined}, T0)).not.toThrow();
        expect(() => HandMotion.wake(undefined, T0)).not.toThrow();
    });
});

describe("followTurn — la main du personnage qui prend son tour se réveille", () => {
    /**
     * Pose les barres de l'interface.
     *
     * @param {...object} bars - Les barres.
     *
     * @returns {void}
     */
    function givenBars(...bars) {
        globalThis.FqCardEngineModule = {...previousFacade, handBarList: bars};
    }

    it("le tour arrive sur le personnage de la barre : sa main se réveille", () => {
        const bar = givenBar(["c1"], "pakhur");
        givenBars(bar);
        givenCombat(turnOf("amseht"));
        HandMotion.followTurn(T0);
        const wake = vi.spyOn(HandMotion, "wake");

        givenCombat(turnOf("pakhur", 1, 1));
        HandMotion.followTurn(T0 + 1000);

        expect(wake).toHaveBeenCalledExactlyOnceWith(bar, T0 + 1000);
    });

    it("seule la main du personnage dont c'est le tour se réveille", () => {
        const pakhur = givenBar(["c1"], "pakhur");
        const sefu = givenBar(["c2"], "sefu");
        givenBars(pakhur, sefu);
        givenCombat(turnOf("amseht"));
        HandMotion.followTurn(T0);
        const wake = vi.spyOn(HandMotion, "wake");

        givenCombat(turnOf("sefu", 1, 1));
        HandMotion.followTurn(T0 + 1000);

        expect(wake).toHaveBeenCalledExactlyOnceWith(sefu, T0 + 1000);
    });

    it("barre vue pour la première fois, en plein tour de son personnage : rien", () => {
        const bar = givenBar(["c1"], "pakhur");
        givenBars(bar);
        givenCombat(turnOf("pakhur"));
        const wake = vi.spyOn(HandMotion, "wake");

        HandMotion.followTurn(T0);

        expect(wake).not.toHaveBeenCalled();
    });

    it("le combat change sans que le tour passe — initiative, combattant : rien", () => {
        const bar = givenBar(["c1"], "pakhur");
        givenBars(bar);
        givenCombat(turnOf("pakhur"));
        HandMotion.followTurn(T0);
        const wake = vi.spyOn(HandMotion, "wake");

        HandMotion.followTurn(T0 + 1000);

        expect(wake).not.toHaveBeenCalled();
    });

    it("nouveau round, le même personnage rejoue : sa main se réveille de nouveau", () => {
        const bar = givenBar(["c1"], "pakhur");
        givenBars(bar);
        givenCombat(turnOf("pakhur", 1, 0));
        HandMotion.followTurn(T0);
        const wake = vi.spyOn(HandMotion, "wake");

        givenCombat(turnOf("pakhur", 2, 0));
        HandMotion.followTurn(T0 + 1000);

        expect(wake).toHaveBeenCalledExactlyOnceWith(bar, T0 + 1000);
    });

    it("le tour quitte le personnage, ou le combat s'achève : rien", () => {
        const bar = givenBar(["c1"], "pakhur");
        givenBars(bar);
        givenCombat(turnOf("pakhur"));
        HandMotion.followTurn(T0);
        const wake = vi.spyOn(HandMotion, "wake");

        givenCombat(turnOf("amseht", 1, 1));
        HandMotion.followTurn(T0 + 1000);
        givenCombat(null);
        HandMotion.followTurn(T0 + 2000);

        expect(wake).not.toHaveBeenCalled();
    });

    it("combat créé mais pas démarré : rien", () => {
        const bar = givenBar(["c1"], "pakhur");
        givenBars(bar);
        givenCombat(null);
        HandMotion.followTurn(T0);
        const wake = vi.spyOn(HandMotion, "wake");

        givenCombat({...turnOf("pakhur"), started: false});
        HandMotion.followTurn(T0 + 1000);

        expect(wake).not.toHaveBeenCalled();
    });

    it("la barre change de personnage pour celui dont c'est le tour : rien n'a commencé pour elle", () => {
        const bar = givenBar(["c1"], "sefu");
        givenBars(bar);
        givenCombat(turnOf("pakhur"));
        HandMotion.followTurn(T0);
        const wake = vi.spyOn(HandMotion, "wake");

        bar.currentActor = {id: "pakhur"};
        HandMotion.followTurn(T0 + 1000);

        expect(wake).not.toHaveBeenCalled();
    });

    it("barre sans personnage, ou liste de barres trouée : aucune erreur", () => {
        givenBars(givenBar([], null), undefined);
        givenCombat(turnOf("pakhur"));

        expect(() => HandMotion.followTurn(T0)).not.toThrow();
    });

    it("interface sans barres : aucune erreur", () => {
        globalThis.FqCardEngineModule = {...previousFacade, handBarList: undefined};
        givenCombat(turnOf("pakhur"));

        expect(() => HandMotion.followTurn(T0)).not.toThrow();
    });
});
