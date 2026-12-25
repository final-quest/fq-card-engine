import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import HandLayout from "../../src/domain/interface/window/hand-layout.js";

/**
 * Couvre la disposition « main principale » : qui passe devant (la dernière
 * barre de la pile, ou celle que l'utilisateur a choisie jusqu'au prochain
 * changement de tour), comment les autres se rangent en miniature, ce que les
 * barres empilées en gardent (rien), la mesure de la liste des joueurs et le
 * recouvrement des cartes d'une miniature.
 */

const MODULE_NAME = "fq-card-engine";

let previousModule;
let stack;
let container;

/**
 * Une barre de main minimale : un indice, un acteur, un élément de DOM.
 *
 * @param {number} id        - L'indice de la barre.
 * @param {string} [actorId] - L'id de son acteur.
 *
 * @returns {object} La barre.
 */
function makeBar(id, actorId) {
    const element = document.createElement("div");
    element.className = "fq-hand";
    element.dataset.bar = String(id);
    return {
        id,
        currentActor: actorId ? {id: actorId} : undefined,
        html: [element],
        refitCardDescriptions: vi.fn()
    };
}

/**
 * Monte les barres dans la pile, de haut en bas dans l'ordre donné.
 *
 * @param {object[]} bars - Les barres.
 *
 * @returns {object[]} Les mêmes barres.
 */
function mount(bars) {
    bars.forEach(bar => stack.appendChild(bar.html[0]));
    FqCardEngineModule.handBarList = bars;
    return bars;
}

/**
 * Règle la disposition du joueur.
 *
 * @param {string} [layout] - La valeur du réglage `HandLayout`.
 *
 * @returns {void}
 */
function givenLayout(layout) {
    game.settings.get = vi.fn((module, key) => key === HandLayout.SETTING ? layout : undefined);
}

/**
 * Installe un combat démarré dont c'est le tour de l'acteur donné.
 *
 * @param {?string} actorId - L'acteur du tour, ou null pour aucun combat.
 *
 * @returns {void}
 */
function givenTurn(actorId) {
    game.combat = actorId ? {started: true, combatant: {actor: {id: actorId}}} : null;
}

/**
 * Le rôle que la disposition a donné à chaque barre.
 *
 * @param {object[]} bars - Les barres.
 *
 * @returns {string[]} « main », « mini » ou « — », dans l'ordre des barres.
 */
function roles(bars) {
    return bars.map(bar => {
        const list = bar.html[0].classList;
        return list.contains("fq-hand--main") ? "main" : list.contains("fq-hand--mini") ? "mini" : "—";
    });
}

beforeEach(() => {
    previousModule = globalThis.FqCardEngineModule;
    globalThis.FqCardEngineModule = {
        moduleName: MODULE_NAME,
        handBarList: [],
        applyFan: vi.fn(),
        updateViewport: vi.fn(),
        updateSize: vi.fn()
    };
    document.body.innerHTML = "";
    document.body.className = "";
    container = document.createElement("div");
    container.id = "fq-card-engine-container";
    stack = document.createElement("div");
    stack.id = "fq-card-engine-hands-container";
    container.appendChild(stack);
    document.body.appendChild(container);
    game.combat = null;
    givenLayout(HandLayout.FOCUS);
    HandLayout.reset();
    vi.spyOn(Hooks, "callAll");
});

afterEach(() => {
    globalThis.FqCardEngineModule = previousModule;
    game.combat = null;
    vi.restoreAllMocks();
});

describe("focused — le réglage du joueur choisit la disposition", () => {
    it("vrai pour la valeur « main principale »", () => {
        givenLayout(HandLayout.FOCUS);

        expect(HandLayout.focused()).toBe(true);
    });

    it("faux pour les barres empilées, et tant que le réglage n'a pas de valeur", () => {
        givenLayout(HandLayout.STACK);
        expect(HandLayout.focused()).toBe(false);

        givenLayout(undefined);
        expect(HandLayout.focused()).toBe(false);
    });
});

describe("apply — une main devant, les autres en miniature", () => {
    it("la dernière barre de la pile passe devant, les autres se rangent", () => {
        const bars = mount([makeBar(0, "a"), makeBar(1, "b"), makeBar(2, "c")]);

        HandLayout.apply();

        expect(roles(bars)).toEqual(["mini", "mini", "main"]);
        expect(container.classList.contains("fq-layout-focus")).toBe(true);
        expect(document.body.classList.contains("fq-hand-focus")).toBe(true);
    });

    it("les miniatures se rangent du bas de la pile vers le haut", () => {
        const bars = mount([makeBar(0, "a"), makeBar(1, "b"), makeBar(2, "c")]);

        HandLayout.apply();

        // « b » est juste au-dessus de la main principale dans la pile : c'est
        // la plus proche de son tour, rangée au plus près de la liste des joueurs.
        expect(bars[1].html[0].style.getPropertyValue("--fq-mini-rank")).toBe("0");
        expect(bars[0].html[0].style.getPropertyValue("--fq-mini-rank")).toBe("1");
        expect(bars[2].html[0].style.getPropertyValue("--fq-mini-rank")).toBe("");
    });

    it("lit l'ordre de la pile dans le document, pas dans la liste des barres", () => {
        const [a, b, c] = [makeBar(0, "a"), makeBar(1, "b"), makeBar(2, "c")];
        mount([c, a, b]);
        FqCardEngineModule.handBarList = [a, b, c];

        HandLayout.apply();

        expect(roles([a, b, c])).toEqual(["mini", "main", "mini"]);
    });

    it("une barre masquée ne tient aucun rôle, et perd celui qu'elle avait", () => {
        const bars = mount([makeBar(0, "a"), makeBar(1, "b"), makeBar(2, "c")]);
        HandLayout.apply();

        bars[2].html[0].classList.add("fq-hand--off");
        HandLayout.apply();

        expect(roles(bars)).toEqual(["mini", "main", "—"]);
        expect(bars[2].html[0].classList.contains("fq-hand--turn")).toBe(false);
    });

    it("une seule barre : elle est devant, sans miniature", () => {
        const bars = mount([makeBar(0, "a")]);

        HandLayout.apply();

        expect(roles(bars)).toEqual(["main"]);
    });

    it("marque la barre du personnage dont c'est le tour", () => {
        const bars = mount([makeBar(0, "a"), makeBar(1, "b")]);
        givenTurn("a");

        HandLayout.apply();

        expect(bars[0].html[0].classList.contains("fq-hand--turn")).toBe(true);
        expect(bars[1].html[0].classList.contains("fq-hand--turn")).toBe(false);
    });

    it("réajuste les cartes des barres qui changent de taille, et elles seules", () => {
        const bars = mount([makeBar(0, "a"), makeBar(1, "b")]);

        HandLayout.apply();

        expect(bars[0].refitCardDescriptions).toHaveBeenCalledTimes(1);
        expect(bars[1].refitCardDescriptions).not.toHaveBeenCalled();
        expect(FqCardEngineModule.applyFan).toHaveBeenCalledTimes(1);

        HandLayout.apply();

        expect(bars[0].refitCardDescriptions).toHaveBeenCalledTimes(1);
        expect(FqCardEngineModule.applyFan).toHaveBeenCalledTimes(1);
    });
});

describe("apply — barres empilées : la disposition ne laisse rien", () => {
    it("ne marque ni le corps de page, ni le conteneur, ni les barres", () => {
        givenLayout(HandLayout.STACK);
        const bars = mount([makeBar(0, "a"), makeBar(1, "b")]);

        HandLayout.apply();

        expect(roles(bars)).toEqual(["—", "—"]);
        expect(container.classList.contains("fq-layout-focus")).toBe(false);
        expect(document.body.classList.contains("fq-hand-focus")).toBe(false);
    });

    it("retire tout ce que la main principale avait posé, outils ouverts compris", () => {
        const bars = mount([makeBar(0, "a"), makeBar(1, "b")]);
        givenTurn("b");
        HandLayout.apply();
        HandLayout.toggleTools();

        givenLayout(HandLayout.STACK);
        HandLayout.apply();

        expect(roles(bars)).toEqual(["—", "—"]);
        expect(bars[0].html[0].style.getPropertyValue("--fq-mini-rank")).toBe("");
        expect(bars[1].html[0].classList.contains("fq-hand--turn")).toBe(false);
        expect(container.classList.contains("fq-tools-open")).toBe(false);
        // La miniature retrouve sa taille de barre : ses cartes sont réajustées.
        expect(bars[0].refitCardDescriptions).toHaveBeenCalledTimes(2);
    });
});

describe("pick — un clic sur une miniature la fait passer devant", () => {
    it("la barre choisie prend la place de la dernière de la pile", () => {
        const bars = mount([makeBar(0, "a"), makeBar(1, "b"), makeBar(2, "c")]);
        HandLayout.apply();

        HandLayout.pick(bars[0]);

        expect(roles(bars)).toEqual(["main", "mini", "mini"]);
        expect(HandLayout.isMini(bars[2])).toBe(true);
        expect(HandLayout.isMini(bars[0])).toBe(false);
    });

    it("le choix tient tant que le tour ne change pas", () => {
        const bars = mount([makeBar(0, "a"), makeBar(1, "b")]);
        givenTurn("b");
        HandLayout.apply();
        HandLayout.pick(bars[0]);

        HandLayout.apply();

        expect(roles(bars)).toEqual(["main", "mini"]);
    });

    it("un changement de tour rend la main à la pile", () => {
        const bars = mount([makeBar(0, "a"), makeBar(1, "b")]);
        givenTurn("b");
        HandLayout.apply();
        HandLayout.pick(bars[0]);

        givenTurn("ennemi");
        HandLayout.apply();

        expect(roles(bars)).toEqual(["mini", "main"]);
    });

    it("la fin du combat aussi", () => {
        const bars = mount([makeBar(0, "a"), makeBar(1, "b")]);
        givenTurn("b");
        HandLayout.apply();
        HandLayout.pick(bars[0]);

        givenTurn(null);
        HandLayout.apply();

        expect(roles(bars)).toEqual(["mini", "main"]);
    });

    it("une barre choisie puis masquée laisse la place à la dernière de la pile", () => {
        const bars = mount([makeBar(0, "a"), makeBar(1, "b")]);
        HandLayout.apply();
        HandLayout.pick(bars[0]);

        bars[0].html[0].classList.add("fq-hand--off");
        HandLayout.apply();

        expect(roles(bars)).toEqual(["—", "main"]);
    });
});

describe("mainActorId — le personnage que les cadres montrent en grand", () => {
    it("l'acteur de la main posée devant", () => {
        mount([makeBar(0, "a"), makeBar(1, "b")]);

        expect(HandLayout.mainActorId()).toBe("b");
    });

    it("nul quand la main posée devant n'a pas d'acteur", () => {
        mount([makeBar(0, "a"), makeBar(1, undefined)]);

        expect(HandLayout.mainActorId()).toBeNull();
    });

    it("nul quand les barres sont empilées : aucune main n'y passe devant", () => {
        givenLayout(HandLayout.STACK);
        mount([makeBar(0, "a"), makeBar(1, "b")]);

        expect(HandLayout.mainActorId()).toBeNull();
    });
});

describe("announce — le reste du module apprend que la main principale a changé", () => {
    it("émet le hook quand une autre barre passe devant", () => {
        const bars = mount([makeBar(0, "a"), makeBar(1, "b")]);
        HandLayout.apply();
        Hooks.callAll.mockClear();

        HandLayout.pick(bars[0]);

        expect(Hooks.callAll).toHaveBeenCalledWith(HandLayout.MAIN_CHANGED_HOOK, bars[0]);
    });

    it("émet le hook quand la main principale change d'acteur", () => {
        const bars = mount([makeBar(0, "a"), makeBar(1, "b")]);
        HandLayout.apply();
        Hooks.callAll.mockClear();

        bars[1].currentActor = {id: "c"};
        HandLayout.apply();

        expect(Hooks.callAll).toHaveBeenCalledWith(HandLayout.MAIN_CHANGED_HOOK, bars[1]);
    });

    it("se tait tant que rien ne change", () => {
        mount([makeBar(0, "a"), makeBar(1, "b")]);
        HandLayout.apply();
        Hooks.callAll.mockClear();

        HandLayout.apply();

        expect(Hooks.callAll).not.toHaveBeenCalled();
    });
});

describe("measure — la place de la liste des joueurs", () => {
    /**
     * Pose une liste des joueurs de la taille donnée.
     *
     * @param {object} rect - Le rectangle que le navigateur lui trouve.
     *
     * @returns {void}
     */
    function givenPlayers(rect) {
        const players = document.createElement("aside");
        players.id = "players";
        players.getBoundingClientRect = () => rect;
        document.body.appendChild(players);
    }

    it("pose ses bords sur le conteneur, la hauteur comptée depuis le bas de la fenêtre", () => {
        givenPlayers({left: 10, right: 210, top: window.innerHeight - 170, width: 200});

        HandLayout.measure();

        expect(container.style.getPropertyValue("--fq-anchor-left")).toBe("10px");
        expect(container.style.getPropertyValue("--fq-anchor-right")).toBe("210px");
        expect(container.style.getPropertyValue("--fq-anchor-top")).toBe("170px");
    });

    it("prévient la troncature en largeur quand la place change, et seulement alors", () => {
        givenPlayers({left: 10, right: 210, top: 500, width: 200});

        HandLayout.measure();
        HandLayout.measure();

        expect(FqCardEngineModule.updateViewport).toHaveBeenCalledTimes(1);
    });

    it("sans liste à mesurer, laisse le CSS retomber sur ses valeurs par défaut", () => {
        givenPlayers({left: 10, right: 210, top: 500, width: 200});
        HandLayout.measure();

        document.getElementById("players").remove();
        HandLayout.measure();

        expect(container.style.getPropertyValue("--fq-anchor-left")).toBe("");
        expect(container.style.getPropertyValue("--fq-anchor-top")).toBe("");
    });

    it("barres empilées : aucune ancre", () => {
        givenLayout(HandLayout.STACK);
        givenPlayers({left: 10, right: 210, top: 500, width: 200});

        HandLayout.measure();

        expect(container.style.getPropertyValue("--fq-anchor-right")).toBe("");
    });

    /**
     * Donne à une barre sa plaque de boutons, de la largeur donnée.
     *
     * @param {object} bar   - La barre.
     * @param {number} width - La largeur que le navigateur trouve à la plaque.
     *
     * @returns {void}
     */
    function givenTools(bar, width) {
        const tools = document.createElement("div");
        tools.className = "fq-hand-sidebar";
        Object.defineProperty(tools, "offsetWidth", {value: width, configurable: true});
        bar.html[0].appendChild(tools);
    }

    it("mesure la plaque de boutons de la main principale : la rangée des plaques lui garde sa place", () => {
        const [mini, main] = mount([makeBar(0, "fox"), makeBar(1, "cat")]);
        givenTools(mini, 88);
        givenTools(main, 137.4);

        HandLayout.apply();

        expect(container.style.getPropertyValue("--fq-tools-w")).toBe("138px");
    });

    it("plaque de boutons sans largeur — barre pas encore disposée : le CSS garde sa valeur par défaut", () => {
        const [main] = mount([makeBar(0, "cat")]);
        givenTools(main, 0);

        HandLayout.apply();

        expect(container.style.getPropertyValue("--fq-tools-w")).toBe("");
    });

    it("barres empilées : la mesure de la plaque de boutons est retirée", () => {
        const [main] = mount([makeBar(0, "cat")]);
        givenTools(main, 138);
        HandLayout.apply();

        givenLayout(HandLayout.STACK);
        HandLayout.apply();

        expect(container.style.getPropertyValue("--fq-tools-w")).toBe("");
    });
});

describe("miniGap — le recouvrement des cartes d'une miniature", () => {
    const WIDTH = HandLayout.CARD_WIDTH * HandLayout.MINI_SCALE;

    /** La largeur que prennent `count` cartes avec la marge calculée. */
    function stripWidth(count) {
        return WIDTH + (count - 1) * (WIDTH + HandLayout.miniGap(count));
    }

    it("une main courte garde le recouvrement ordinaire des cartes", () => {
        expect(HandLayout.miniGap(4)).toBeCloseTo(-WIDTH * (1 - HandLayout.CARD_PITCH), 1);
    });

    it("une main fournie se resserre pour ne jamais dépasser sa place", () => {
        for (const count of [9, 12, 20]) {
            expect(stripWidth(count)).toBeLessThanOrEqual(HandLayout.MINI_STRIP + 1);
        }
        expect(HandLayout.miniGap(20)).toBeLessThan(HandLayout.miniGap(4));
    });

    it("une seule carte, ou aucune : pas de division par zéro", () => {
        expect(Number.isFinite(HandLayout.miniGap(1))).toBe(true);
        expect(Number.isFinite(HandLayout.miniGap(0))).toBe(true);
    });
});

describe("toggleTools / onSettingChanged", () => {
    it("le bouton « ⋯ » ouvre puis referme les outils", () => {
        HandLayout.toggleTools();
        expect(container.classList.contains("fq-tools-open")).toBe(true);

        HandLayout.toggleTools();
        expect(container.classList.contains("fq-tools-open")).toBe(false);
    });

    it("un changement de réglage remet tout en place et oublie la main choisie", () => {
        const bars = mount([makeBar(0, "a"), makeBar(1, "b")]);
        HandLayout.apply();
        HandLayout.pick(bars[0]);

        HandLayout.onSettingChanged();

        expect(roles(bars)).toEqual(["mini", "main"]);
        expect(FqCardEngineModule.updateSize).toHaveBeenCalled();
        expect(bars[1].refitCardDescriptions).toHaveBeenCalled();
    });
});
