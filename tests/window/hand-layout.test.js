import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import HandLayout from "../../src/domain/interface/window/hand-layout.js";

/**
 * Couvre la disposition « main principale » : qui passe devant (la dernière
 * barre de la pile, ou celle que l'utilisateur a choisie jusqu'au prochain
 * changement de tour — choix retenu d'un rechargement à l'autre), comment les
 * autres se rangent en miniature, ce que les barres empilées en gardent (rien),
 * la mesure de la liste des joueurs, le recouvrement des cartes d'une
 * miniature et celui d'une main principale trop large pour sa place.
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
 * Règle la disposition du joueur, et ce que son navigateur a retenu de la main
 * qu'il avait fait passer devant.
 *
 * @param {string} [layout] - La valeur du réglage `HandLayout`.
 * @param {object} [pick]   - La valeur du réglage `MainHandPick`.
 *
 * @returns {void}
 */
function givenLayout(layout, pick) {
    game.settings.get = vi.fn((module, key) => ({[HandLayout.SETTING]: layout, [HandLayout.PICK_SETTING]: pick})[key]);
}

/**
 * Ce que le navigateur retient de la main passée devant : la dernière valeur
 * écrite dans le réglage `MainHandPick`.
 *
 * @returns {object|undefined} La valeur écrite, ou undefined si rien ne l'a été.
 */
function remembered() {
    return game.settings.set.mock.calls.filter(call => call[1] === HandLayout.PICK_SETTING).at(-1)?.[2];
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
    game.world = {id: "monde"};
    game.settings.set = vi.fn();
    givenLayout(HandLayout.FOCUS);
    HandLayout.reset();
    vi.spyOn(Hooks, "callAll");
});

afterEach(() => {
    globalThis.FqCardEngineModule = previousModule;
    game.combat = null;
    delete game.world;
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

describe("la main choisie est retenue d'un rechargement de la page à l'autre", () => {
    it("le clic est écrit dans le stockage local : la barre, le tour et le monde où il a été fait", () => {
        const bars = mount([makeBar(0, "a"), makeBar(1, "b")]);
        givenTurn("b");
        HandLayout.apply();

        HandLayout.pick(bars[0]);

        expect(game.settings.set).toHaveBeenCalledExactlyOnceWith(
            MODULE_NAME, HandLayout.PICK_SETTING, {world: "monde", bar: 0, turn: "b"});
    });

    it("hors combat, le choix est retenu sans tour", () => {
        const bars = mount([makeBar(0, "a"), makeBar(1, "b")]);
        HandLayout.apply();

        HandLayout.pick(bars[0]);

        expect(remembered()).toEqual({world: "monde", bar: 0, turn: null});
    });

    it("le changement de tour qui rend la main à la pile efface aussi ce qui était retenu", () => {
        const bars = mount([makeBar(0, "a"), makeBar(1, "b")]);
        givenTurn("b");
        HandLayout.apply();
        HandLayout.pick(bars[0]);

        givenTurn("ennemi");
        HandLayout.apply();

        expect(remembered()).toEqual({});
    });

    it("sans main choisie, un changement de tour n'écrit rien", () => {
        mount([makeBar(0, "a"), makeBar(1, "b")]);
        givenTurn("b");
        HandLayout.apply();

        givenTurn("a");
        HandLayout.apply();

        expect(game.settings.set).not.toHaveBeenCalled();
    });

    it("changer de disposition efface ce qui était retenu", () => {
        const bars = mount([makeBar(0, "a"), makeBar(1, "b")]);
        HandLayout.apply();
        HandLayout.pick(bars[0]);

        HandLayout.onSettingChanged();

        expect(remembered()).toEqual({});
    });

    it("page rechargée pendant le même tour : la barre choisie repasse devant", () => {
        const bars = mount([makeBar(0, "a"), makeBar(1, "b"), makeBar(2, "c")]);
        givenLayout(HandLayout.FOCUS, {world: "monde", bar: 0, turn: "c"});
        givenTurn("c");

        HandLayout.apply();

        expect(roles(bars)).toEqual(["main", "mini", "mini"]);
        expect(game.settings.set).not.toHaveBeenCalled();
    });

    it("page rechargée hors combat : le choix fait hors combat tient toujours", () => {
        const bars = mount([makeBar(0, "a"), makeBar(1, "b")]);
        givenLayout(HandLayout.FOCUS, {world: "monde", bar: 0, turn: null});

        HandLayout.apply();

        expect(roles(bars)).toEqual(["main", "mini"]);
    });

    it("le tour a changé de mains pendant l'absence : le choix est oublié, et effacé", () => {
        const bars = mount([makeBar(0, "a"), makeBar(1, "b")]);
        givenLayout(HandLayout.FOCUS, {world: "monde", bar: 0, turn: "a"});
        givenTurn("b");

        HandLayout.apply();

        expect(roles(bars)).toEqual(["mini", "main"]);
        expect(remembered()).toEqual({});
    });

    it("le combat s'est terminé pendant l'absence : le choix est oublié", () => {
        const bars = mount([makeBar(0, "a"), makeBar(1, "b")]);
        givenLayout(HandLayout.FOCUS, {world: "monde", bar: 0, turn: "a"});

        HandLayout.apply();

        expect(roles(bars)).toEqual(["mini", "main"]);
    });

    it("un choix fait dans un autre monde — le stockage local est commun à tous — est ignoré, sans être effacé", () => {
        const bars = mount([makeBar(0, "a"), makeBar(1, "b")]);
        givenLayout(HandLayout.FOCUS, {world: "ailleurs", bar: 0, turn: null});

        HandLayout.apply();

        expect(roles(bars)).toEqual(["mini", "main"]);
        expect(game.settings.set).not.toHaveBeenCalled();
    });

    it("rien de retenu, ou une valeur qui n'est pas un choix : la pile décide", () => {
        for (const stored of [undefined, null, {}, {world: "monde", bar: "0", turn: null}, "0"]) {
            document.querySelectorAll(".fq-hand").forEach(element => element.remove());
            HandLayout.reset();
            const bars = mount([makeBar(0, "a"), makeBar(1, "b")]);
            givenLayout(HandLayout.FOCUS, stored);

            HandLayout.apply();

            expect(roles(bars), JSON.stringify(stored)).toEqual(["mini", "main"]);
        }
    });

    it("le choix retenu n'est relu qu'une fois : ce que le joueur fait ensuite prime", () => {
        const bars = mount([makeBar(0, "a"), makeBar(1, "b"), makeBar(2, "c")]);
        givenLayout(HandLayout.FOCUS, {world: "monde", bar: 0, turn: null});
        HandLayout.apply();

        HandLayout.pick(bars[1]);
        HandLayout.apply();

        expect(roles(bars)).toEqual(["mini", "main", "mini"]);
        expect(game.settings.get.mock.calls.filter(call => call[1] === HandLayout.PICK_SETTING)).toHaveLength(1);
    });

    it("la barre retenue n'est plus affichée : la dernière de la pile passe devant", () => {
        const bars = mount([makeBar(0, "a"), makeBar(1, "b")]);
        givenLayout(HandLayout.FOCUS, {world: "monde", bar: 7, turn: null});

        HandLayout.apply();

        expect(roles(bars)).toEqual(["mini", "main"]);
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

describe("mainGap — le recouvrement des cartes d'une main principale à l'étroit", () => {
    const WIDTH = HandLayout.CARD_WIDTH;

    /** La largeur que prennent `count` cartes avec la marge calculée. */
    function handWidth(count, room, scale = 1) {
        const width = WIDTH * scale;
        const gap = HandLayout.mainGap(count, room, scale) ?? -width * (1 - HandLayout.CARD_PITCH);
        return width + (count - 1) * (width + gap);
    }

    it("une main qui tient dans sa place garde le recouvrement ordinaire", () => {
        // 11 cartes : 94 + 10 × 71,44 = 808,4 px.
        expect(HandLayout.mainGap(11, 900)).toBeNull();
        expect(HandLayout.mainGap(11, 808.4)).toBeNull();
    });

    it("une main trop large se resserre juste assez pour tenir", () => {
        for (const [count, room] of [[11, 700], [14, 800], [20, 1100]]) {
            expect(HandLayout.mainGap(count, room), `${count} cartes`).toBeLessThan(-WIDTH * (1 - HandLayout.CARD_PITCH));
            expect(handWidth(count, room), `${count} cartes`).toBeLessThanOrEqual(room);
            expect(handWidth(count, room), `${count} cartes`).toBeGreaterThan(room - count * 0.1);
        }
    });

    it("elle ne montre jamais moins que la part minimale d'une carte : au-delà, la main déborde", () => {
        const tightest = -WIDTH * (1 - HandLayout.MAIN_MIN_PITCH);

        expect(HandLayout.mainGap(20, 300)).toBeCloseTo(tightest, 1);
        expect(HandLayout.mainGap(40, 300)).toBeCloseTo(tightest, 1);
        expect(handWidth(20, 300)).toBeGreaterThan(300);
    });

    it("l'échelle des cartes compte : de grandes cartes se resserrent là où de petites tiennent", () => {
        expect(HandLayout.mainGap(11, 700, 0.8)).toBeNull();
        expect(HandLayout.mainGap(11, 700, 1.4)).not.toBeNull();
        expect(handWidth(11, 1000, 1.4)).toBeLessThanOrEqual(1000);
    });

    it("une seule carte, aucune, ou une place qui ne se mesure pas : rien à resserrer", () => {
        expect(HandLayout.mainGap(1, 10)).toBeNull();
        expect(HandLayout.mainGap(0, 10)).toBeNull();
        expect(HandLayout.mainGap(11, 0)).toBeNull();
        expect(HandLayout.mainGap(11, -50)).toBeNull();
        expect(HandLayout.mainGap(11, NaN)).toBeNull();
        expect(HandLayout.mainGap(11, 700, 0)).toBeNull();
    });
});

describe("fitMain — la main principale se resserre pour tenir à l'écran", () => {
    let previousWidth;

    /**
     * Garnit une barre d'un panel et d'une zone de cartes, à la place que le
     * navigateur leur trouverait : le panel à 300 px du bord, large de 600,
     * 22 px de marge intérieure de chaque côté, la zone en retrait de 28.
     *
     * @param {object} bar           - La barre.
     * @param {number} count         - Le nombre de ses cartes.
     * @param {object} [rect]        - Le rectangle de son panel.
     *
     * @returns {HTMLElement} La zone de cartes.
     */
    function fill(bar, count, rect = {left: 300, width: 600}) {
        const panel = document.createElement("div");
        panel.className = "fq-hand-panel";
        panel.style.paddingLeft = "22px";
        panel.style.paddingRight = "22px";
        panel.getBoundingClientRect = () => rect;
        const zone = document.createElement("div");
        zone.className = "fq-card-zone";
        zone.style.paddingLeft = "28px";
        for (let i = 0; i < count; i++) {
            const card = document.createElement("div");
            card.className = "fq-card";
            zone.appendChild(card);
        }
        panel.appendChild(zone);
        bar.html[0].appendChild(panel);
        return zone;
    }

    const gapOf = zone => zone.style.getPropertyValue("--fq-main-gap");

    beforeEach(() => {
        previousWidth = Object.getOwnPropertyDescriptor(window, "innerWidth");
        Object.defineProperty(window, "innerWidth", {value: 1200, configurable: true});
    });

    afterEach(() => {
        Object.defineProperty(window, "innerWidth", previousWidth);
    });

    it("sa place va du début de ses cartes au bord de l'écran, marge de survol déduite", () => {
        const bars = mount([makeBar(0, "a")]);
        const zone = fill(bars[0], 11);
        HandLayout.apply();

        // Place : 1200 − 44 − 300 − 22 − 28 = 806 px ; 11 cartes en demandent 808,4.
        HandLayout.fitMain();
        expect(gapOf(zone)).toBe(`${HandLayout.mainGap(11, 806)}px`);

        // Trois pixels d'écran de plus : elles tiennent, le recouvrement ordinaire revient.
        Object.defineProperty(window, "innerWidth", {value: 1203, configurable: true});
        HandLayout.fitMain();
        expect(gapOf(zone)).toBe("");
    });

    it("trop large pour l'écran, elle reçoit le recouvrement qui la fait tenir", () => {
        const bars = mount([makeBar(0, "a")]);
        const zone = fill(bars[0], 14);
        HandLayout.apply();

        HandLayout.fitMain();

        expect(gapOf(zone)).toBe(`${HandLayout.mainGap(14, 806)}px`);
    });

    it("le curseur de largeur réduit sa place : elle se resserre pour tenir dans la fenêtre choisie", () => {
        const bars = mount([makeBar(0, "a")]);
        const zone = fill(bars[0], 11);
        HandLayout.apply();

        HandLayout.fitMain(700);

        // 700 px de fenêtre, moins les marges du panel et le retrait de la zone.
        expect(gapOf(zone)).toBe(`${HandLayout.mainGap(11, 700 - 22 - 22 - 28)}px`);
    });

    it("une fenêtre choisie plus large que l'écran ne donne pas plus de place que lui", () => {
        const bars = mount([makeBar(0, "a")]);
        const zone = fill(bars[0], 14);
        HandLayout.apply();

        HandLayout.fitMain(5000);

        expect(gapOf(zone)).toBe(`${HandLayout.mainGap(14, 806)}px`);
    });

    it("l'échelle des cartes est celle du conteneur", () => {
        const bars = mount([makeBar(0, "a")]);
        const zone = fill(bars[0], 8);
        container.style.setProperty("--fq-scale", "1.5");
        HandLayout.apply();

        HandLayout.fitMain();

        expect(gapOf(zone)).toBe(`${HandLayout.mainGap(8, 806, 1.5)}px`);
        expect(HandLayout.mainGap(8, 806)).toBeNull();
    });

    it("les miniatures ne sont jamais resserrées par cette voie, et une main qui se range perd son recouvrement", () => {
        const bars = mount([makeBar(0, "a"), makeBar(1, "b")]);
        const first = fill(bars[0], 14);
        const second = fill(bars[1], 14);
        HandLayout.apply();
        HandLayout.fitMain();
        expect(gapOf(first)).toBe("");
        expect(gapOf(second)).not.toBe("");

        HandLayout.pick(bars[0]);
        HandLayout.fitMain();

        expect(gapOf(first)).not.toBe("");
        expect(gapOf(second)).toBe("");
    });

    it("barres empilées : aucune main n'est resserrée", () => {
        const bars = mount([makeBar(0, "a")]);
        const zone = fill(bars[0], 14);
        HandLayout.apply();
        HandLayout.fitMain();
        expect(gapOf(zone)).not.toBe("");

        givenLayout(HandLayout.STACK);
        HandLayout.apply();
        HandLayout.fitMain();

        expect(gapOf(zone)).toBe("");
    });

    it("main repliée : rien à mesurer, son recouvrement reste ce qu'il était", () => {
        const bars = mount([makeBar(0, "a")]);
        const rect = {left: 300, width: 600};
        const zone = fill(bars[0], 14, rect);
        HandLayout.apply();
        HandLayout.fitMain();
        const before = gapOf(zone);

        rect.left = 0;
        rect.width = 0;
        HandLayout.fitMain();

        expect(gapOf(zone)).toBe(before);
    });

    it("sans conteneur, ou sans main principale : rien ne se passe", () => {
        mount([]);
        expect(() => HandLayout.fitMain()).not.toThrow();

        container.remove();
        expect(() => HandLayout.fitMain(400)).not.toThrow();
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
