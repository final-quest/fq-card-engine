import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import HandBars from "../../src/domain/interface/window/hand-bars.js";
import HandBoard from "../../src/domain/interface/window/hand-board.js";

/**
 * Couvre le clamp d'une seule barre pour un joueur non-MJ dans
 * `updateHandCount` (D1-05) : un joueur n'a jamais plus d'une barre, quelle
 * que soit la valeur demandée, alors que le MJ conserve le multi-barres
 * (plafonné à `handMax`).
 */

// `HandBoard` construit du jQuery réel dans son constructeur (absent des mocks
// de tests/setup.js) : on le remplace par une fabrique renvoyant un objet
// simple portant une méthode `remove`, pour que `updateHandCount` puisse en
// créer sans jamais toucher au DOM. Le vrai constructeur s'inscrit lui-même
// dans `handBarList` (source d'enregistrement unique) : le mock reproduit
// ce comportement, sans quoi un défaut qui compterait les barres deux fois
// resterait invisible à la suite de tests.
vi.mock("../../src/domain/interface/window/hand-board.js", () => ({
    default: vi.fn(function () {
        const instance = {remove: vi.fn()};
        globalThis.FqCardEngineModule.handBarList.push(instance);
        return instance;
    })
}));

const MODULE_NAME = "fq-card-engine";

let previousModule;

beforeEach(() => {
    previousModule = globalThis.FqCardEngineModule;
    globalThis.FqCardEngineModule = {
        moduleName: MODULE_NAME,
        handBarList: [{id: 0, playerBarCount: 0, updatePlayerBarCount: vi.fn()}],
        restore: vi.fn(),
        sortHandBars: vi.fn(),
        handMax: 10
    };

    game.user = {isGM: true};

    // Le mock de HandBoard est partagé au niveau module (vi.mock hissé) : sans
    // ce clear, le compteur d'appels d'un test précédent fausserait les
    // assertions `toHaveBeenCalledTimes` du bloc `updateHandCount`.
    HandBoard.mockClear();
});

afterEach(() => {
    globalThis.FqCardEngineModule = previousModule;
    vi.restoreAllMocks();
});

describe("updateHandCount", () => {
    it("crée le nombre de barres demandé pour le MJ (multi-barres conservé)", () => {
        game.user.isGM = true;
        FqCardEngineModule.handBarList = [];

        HandBars.updateHandCount(3);

        expect(HandBoard).toHaveBeenCalledTimes(3);
        expect(FqCardEngineModule.handBarList.length).toBe(3);
    });

    // Les mains appartiennent aux personnages : un joueur qui en mène plusieurs a
    // autant de barres que de personnages, et non plus une seule.
    it("crée autant de barres pour un joueur que pour le MJ", () => {
        game.user.isGM = false;
        FqCardEngineModule.handBarList = [];

        HandBars.updateHandCount(3);

        expect(HandBoard).toHaveBeenCalledTimes(3);
        expect(FqCardEngineModule.handBarList.length).toBe(3);
    });

    it("complète les barres d'un joueur qui en a déjà une", () => {
        game.user.isGM = false;
        FqCardEngineModule.handBarList = [{id: 0, remove: vi.fn()}];

        HandBars.updateHandCount(3);

        expect(HandBoard).toHaveBeenCalledTimes(2);
        expect(FqCardEngineModule.handBarList.length).toBe(3);
    });

    it("plafonne le nombre de barres du MJ à handMax", () => {
        game.user.isGM = true;
        FqCardEngineModule.handBarList = [];

        HandBars.updateHandCount(15);

        expect(FqCardEngineModule.handBarList.length).toBe(FqCardEngineModule.handMax);
    });

    it("n'enregistre chaque barre créée qu'une seule fois", () => {
        game.user.isGM = true;
        FqCardEngineModule.handBarList = [];

        HandBars.updateHandCount(1);

        expect(FqCardEngineModule.handBarList.length).toBe(1);
        expect(FqCardEngineModule.handBarList[0]).toBe(HandBoard.mock.results[0].value);
    });

    it("un second appel avec la même valeur ne retire ni n'ajoute aucune barre", () => {
        game.user.isGM = true;
        FqCardEngineModule.handBarList = [];

        HandBars.updateHandCount(2);
        const barres = [...FqCardEngineModule.handBarList];

        HandBars.updateHandCount(2);

        expect(FqCardEngineModule.handBarList.length).toBe(2);
        for (const barre of barres) {
            expect(barre.remove).not.toHaveBeenCalled();
        }
    });
});

/**
 * Couvre l'ordre des barres à l'écran : en combat, l'acteur dont c'est le tour
 * descend tout en bas de la pile et les autres combattants s'empilent au-dessus
 * de lui dans l'ordre du tour ; hors combat, les barres gardent l'ordre de leurs
 * indices.
 */
describe("handBarRank / sortHandBars — l'ordre des barres suit le combat", () => {

    /** Une barre de main minimale : un indice, un acteur, un élément de DOM. */
    function makeBar(id, actorId) {
        const element = document.createElement("div");
        element.className = "fq-hand";
        element.dataset.bar = String(id);
        return {id, currentActor: actorId ? {id: actorId} : undefined, html: [element]};
    }

    /** Installe un combat dont les tours portent les acteurs donnés. */
    function givenCombat(actorIds, turn) {
        game.combat = {
            turn,
            turns: actorIds.map(id => ({actor: {id}}))
        };
    }

    /** Monte les barres dans le conteneur du plateau, dans l'ordre donné. */
    function mountBars(bars) {
        const container = document.createElement("div");
        container.id = "fq-card-engine-hands-container";
        document.body.appendChild(container);
        bars.forEach(bar => container.appendChild(bar.html[0]));
        FqCardEngineModule.handBarList = bars;
        FqCardEngineModule.handBarRank = HandBars.handBarRank;
        FqCardEngineModule.handBarPriority = HandBars.handBarPriority;
        FqCardEngineModule.visibleHandCount = HandBars.visibleHandCount;
        FqCardEngineModule.applyHandVisibility = HandBars.applyHandVisibility;
        return container;
    }

    beforeEach(() => {
        document.body.innerHTML = "";
        game.combat = null;
    });

    it("hors combat : toutes les barres au même palier, dans l'ordre de leurs indices", () => {
        expect(HandBars.handBarRank(makeBar(2, "a"))).toEqual({tier: 0, order: 2});
        expect(HandBars.handBarRank(makeBar(0, "b"))).toEqual({tier: 0, order: 0});
    });

    it("en combat : l'acteur du tour reçoit le dernier rang, celui qui suit juste au-dessus", () => {
        givenCombat(["a", "b", "c", "d"], 1);

        // Le tour est à « b » : il ferme la pile, « c » (le suivant) vient juste
        // au-dessus, puis « d », puis « a » tout en haut.
        expect(HandBars.handBarRank(makeBar(0, "b"))).toEqual({tier: 1, order: 3});
        expect(HandBars.handBarRank(makeBar(1, "c"))).toEqual({tier: 1, order: 2});
        expect(HandBars.handBarRank(makeBar(2, "d"))).toEqual({tier: 1, order: 1});
        expect(HandBars.handBarRank(makeBar(3, "a"))).toEqual({tier: 1, order: 0});
    });

    it("un acteur qui ne combat pas, ou une barre sans acteur, reste au-dessus des combattants", () => {
        givenCombat(["a", "b"], 0);

        expect(HandBars.handBarRank(makeBar(0, "hors-combat"))).toEqual({tier: 0, order: 0});
        expect(HandBars.handBarRank(makeBar(1, undefined))).toEqual({tier: 0, order: 1});
    });

    it("un combat qui n'a pas commencé n'a pas de tour : l'ordre naturel vaut pour tous", () => {
        givenCombat(["a", "b"], null);

        expect(HandBars.handBarRank(makeBar(0, "a"))).toEqual({tier: 0, order: 0});
    });

    it("déplace la barre de l'acteur dont c'est le tour en bas de la pile", () => {
        const bars = [makeBar(0, "a"), makeBar(1, "b"), makeBar(2, "c")];
        const container = mountBars(bars);
        givenCombat(["a", "b", "c"], 0);

        HandBars.sortHandBars();

        // Le tour est à « a » : il ferme la pile, et « b » (le suivant) passe
        // juste au-dessus de lui.
        expect(Array.from(container.children).map(el => el.dataset.bar)).toEqual(["2", "1", "0"]);
    });

    it("ne détache aucune barre quand l'ordre affiché est déjà le bon", () => {
        const bars = [makeBar(0, "a"), makeBar(1, "b")];
        const container = mountBars(bars);
        givenCombat(["a", "b"], 1);
        const appendChild = vi.spyOn(container, "appendChild");

        // Le tour est à « b », dont la barre ferme déjà la pile : rien à faire.
        HandBars.sortHandBars();

        expect(appendChild).not.toHaveBeenCalled();
        expect(Array.from(container.children).map(el => el.dataset.bar)).toEqual(["0", "1"]);
    });

    it("ne touche à rien quand une seule barre est affichée", () => {
        const bars = [makeBar(0, "a")];
        const container = mountBars(bars);
        givenCombat(["a"], 0);
        const appendChild = vi.spyOn(container, "appendChild");

        HandBars.sortHandBars();

        expect(appendChild).not.toHaveBeenCalled();
    });
});

/**
 * Couvre l'affichage partiel des barres : + et − ne détruisent plus de main, ils
 * en montrent ou en masquent, et la ou les barres affichées suivent le tour de
 * combat — avec une seule barre visible, c'est celle de l'acteur qui joue.
 */
describe("applyHandVisibility — les barres affichées suivent le tour", () => {

    /** Une barre de main minimale, avec son élément de DOM. */
    function makeBar(id, actorId) {
        const element = document.createElement("div");
        element.className = "fq-hand";
        element.dataset.bar = String(id);
        return {
            id,
            currentActor: actorId ? {id: actorId} : undefined,
            html: [element],
            refitCardDescriptions: vi.fn(),
        };
    }

    /** Installe un combat dont les tours portent les acteurs donnés. */
    function givenCombat(actorIds, turn) {
        game.combat = {turn, turns: actorIds.map(id => ({actor: {id}}))};
    }

    /** Monte les barres et règle le nombre de barres affichées. */
    function mount(bars, visibleCount) {
        const container = document.createElement("div");
        container.id = "fq-card-engine-hands-container";
        document.body.appendChild(container);
        bars.forEach(bar => container.appendChild(bar.html[0]));
        FqCardEngineModule.handBarList = bars;
        FqCardEngineModule.handBarRank = HandBars.handBarRank;
        FqCardEngineModule.handBarPriority = HandBars.handBarPriority;
        FqCardEngineModule.visibleHandCount = HandBars.visibleHandCount;
        FqCardEngineModule.applyHandVisibility = HandBars.applyHandVisibility;
        game.settings.get = vi.fn((module, key) =>
            key === "HandVisibleCount" ? visibleCount : undefined);
        return container;
    }

    /** Les indices des barres visibles, dans l'ordre du DOM. */
    function shown(container) {
        return Array.from(container.children)
            .filter(el => !el.classList.contains("fq-hand--off"))
            .map(el => el.dataset.bar);
    }

    beforeEach(() => {
        document.body.innerHTML = "";
        game.combat = null;
    });

    it("une seule barre affichée : c'est celle de l'acteur dont c'est le tour", () => {
        const bars = [makeBar(0, "a"), makeBar(1, "b"), makeBar(2, "c")];
        const container = mount(bars, 1);
        givenCombat(["a", "b", "c"], 1);

        HandBars.applyHandVisibility();

        expect(shown(container)).toEqual(["1"]);
    });

    it("au tour suivant, c'est l'autre main qui s'affiche", () => {
        const bars = [makeBar(0, "a"), makeBar(1, "b"), makeBar(2, "c")];
        const container = mount(bars, 1);
        givenCombat(["a", "b", "c"], 1);
        HandBars.applyHandVisibility();

        game.combat.turn = 2;
        HandBars.applyHandVisibility();

        expect(shown(container)).toEqual(["2"]);
    });

    it("deux barres affichées : l'acteur du tour et celui qui joue ensuite", () => {
        const bars = [makeBar(0, "a"), makeBar(1, "b"), makeBar(2, "c")];
        const container = mount(bars, 2);
        givenCombat(["a", "b", "c"], 2);

        HandBars.applyHandVisibility();

        // Le tour est à « c » ; « a » joue juste après lui, « b » attend.
        expect(shown(container)).toEqual(["0", "2"]);
    });

    it("la barre masquée garde son acteur et son contenu : rien n'est détruit", () => {
        const bars = [makeBar(0, "a"), makeBar(1, "b")];
        mount(bars, 1);
        givenCombat(["a", "b"], 0);

        HandBars.applyHandVisibility();

        expect(bars[1].currentActor).toEqual({id: "b"});
        expect(bars[1].html[0].isConnected).toBe(true);
    });

    it("une barre qui reparaît réajuste les descriptions de ses cartes", () => {
        const bars = [makeBar(0, "a"), makeBar(1, "b")];
        mount(bars, 1);
        givenCombat(["a", "b"], 0);
        HandBars.applyHandVisibility();
        expect(bars[1].refitCardDescriptions).not.toHaveBeenCalled();

        game.combat.turn = 1;
        HandBars.applyHandVisibility();

        expect(bars[1].refitCardDescriptions).toHaveBeenCalledTimes(1);
    });

    it("hors combat : les premières barres pourvues d'un acteur passent devant", () => {
        const bars = [makeBar(0, undefined), makeBar(1, "b"), makeBar(2, "c")];
        const container = mount(bars, 2);

        HandBars.applyHandVisibility();

        expect(shown(container)).toEqual(["1", "2"]);
    });

    it("0 ou aucune valeur : toutes les barres sont affichées", () => {
        const bars = [makeBar(0, "a"), makeBar(1, "b"), makeBar(2, "c")];
        const container = mount(bars, 0);
        givenCombat(["a", "b", "c"], 1);

        HandBars.applyHandVisibility();

        expect(shown(container)).toEqual(["0", "1", "2"]);
    });
});
