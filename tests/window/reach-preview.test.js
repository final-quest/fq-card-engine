import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import ReachPreview from "../../src/domain/interface/targeting/reach-preview.js";
import CardReach from "../../src/domain/engine/shared/card-reach.js";
import ActorContext from "../../src/domain/actor-context.js";

/**
 * APERÇU DE PORTÉE — ce que la carte survolée atteint depuis le jeton de son
 * porteur, posé sur la scène par les surbrillances de grille de Foundry. La
 * portée et les jetons visés sont ceux du moteur (cf.
 * tests/decks/card-reach.test.js) : ils sont remplacés ici par des réponses
 * toutes faites. La scène est une grille de 100 px.
 */

let previousGame;
let previousModule;
let grid;
let reachOf;
let targetsOf;
let settings;

const actor = {id: "cat"};
const card = {id: "c1"};

/**
 * Un jeton de scène, posé par sa case.
 *
 * @param {string} id     - Son identifiant.
 * @param {number} column - Sa colonne.
 * @param {number} row    - Sa ligne.
 * @param {object} [more] - Ses autres champs.
 *
 * @returns {object} Le document token factice.
 */
function tokenAt(id, column, row, more = {}) {
    return {id, actorId: `actor-${id}`, x: column * 100, y: row * 100, width: 1, height: 1, ...more};
}

/**
 * Un calque de grille qui retient ce qu'on lui demande de surligner.
 *
 * @returns {object} Le calque factice.
 */
function fakeGrid() {
    const layers = new Map();
    return {
        layers,
        addHighlightLayer: vi.fn(name => {
            if (!layers.has(name)) {
                layers.set(name, []);
            }
            return layers.get(name);
        }),
        clearHighlightLayer: vi.fn(name => {
            if (layers.has(name)) {
                layers.set(name, []);
            }
        }),
        highlightPosition: vi.fn((name, position) => layers.get(name).push(position))
    };
}

/** Les cases surlignées d'un calque, en coordonnées de case triées. */
const cells = name => (grid.layers.get(name) ?? []).map(position => `${position.x / 100},${position.y / 100}`).sort();
const area = () => cells(ReachPreview.AREA_LAYER);
const marked = () => cells(ReachPreview.TARGET_LAYER);

/**
 * Pose la scène : ses jetons, dont celui du porteur en case (5,5).
 *
 * @param {object[]} [others] - Les autres jetons.
 *
 * @returns {object} Le jeton du porteur.
 */
function givenScene(others = []) {
    const caster = tokenAt("caster", 5, 5, {actorId: "cat"});
    game.canvas.scene.tokens = [caster, ...others];
    return caster;
}

beforeEach(() => {
    previousGame = globalThis.game;
    previousModule = globalThis.FqCardEngineModule;
    grid = fakeGrid();
    settings = {};
    globalThis.game = {
        canvas: {interface: {grid}, scene: {dimensions: {size: 100}, tokens: []}},
        settings: {get: vi.fn((_module, key) => settings[key])},
        user: {isGM: false}
    };
    globalThis.FqCardEngineModule = {moduleName: "fq-card-engine"};
    reachOf = vi.spyOn(CardReach, "of").mockReturnValue(null);
    targetsOf = vi.spyOn(CardReach, "targets").mockReturnValue([]);
    ReachPreview.reset();
});

afterEach(() => {
    ReachPreview.reset();
    vi.restoreAllMocks();
    globalThis.game = previousGame;
    globalThis.FqCardEngineModule = previousModule;
});

describe("show — la carte survolée dit jusqu'où elle porte", () => {
    it("l'anneau de portée est teinté autour du jeton du porteur", () => {
        givenScene();
        reachOf.mockReturnValue({min: 1, max: 1, targetType: "Default"});

        ReachPreview.show(actor, card);

        expect(area()).toEqual(["4,5", "5,4", "5,6", "6,5"]);
        expect(grid.layers.get(ReachPreview.AREA_LAYER)[0]).toMatchObject(ReachPreview.AREA);
        expect(ReachPreview.cardId).toBe("c1");
    });

    it("la portée est celle de la carte pour SON porteur, mesurée depuis SON jeton", () => {
        const caster = givenScene();
        let seen;
        reachOf.mockImplementation(() => {
            seen = ActorContext.current;
            return {min: 0, max: 0, targetType: "Default"};
        });

        ReachPreview.show(actor, card);

        expect(seen).toBe(actor);
        expect(reachOf).toHaveBeenCalledExactlyOnceWith(card);
        expect(targetsOf).toHaveBeenCalledExactlyOnceWith(caster, {min: 0, max: 0, targetType: "Default"});
        expect(area()).toEqual(["5,5"]);
    });

    it("les jetons que la carte pourrait viser sont entourés, sur toutes leurs cases", () => {
        const near = tokenAt("voisin", 6, 5);
        const giant = tokenAt("géant", 3, 5, {width: 2, height: 2});
        givenScene([near, giant]);
        reachOf.mockReturnValue({min: 1, max: 2, targetType: "Default"});
        targetsOf.mockReturnValue([near, giant]);

        ReachPreview.show(actor, card);

        expect(marked()).toEqual(["3,5", "3,6", "4,5", "4,6", "6,5"]);
        expect(grid.layers.get(ReachPreview.TARGET_LAYER)[0]).toMatchObject(ReachPreview.TARGET);
    });

    it("les jetons sont posés sur un calque à part, créé après celui de l'aire : ils se dessinent au-dessus", () => {
        givenScene();
        reachOf.mockReturnValue({min: 0, max: 1, targetType: "Default"});

        ReachPreview.show(actor, card);

        expect(grid.addHighlightLayer.mock.calls.map(([name]) => name))
            .toEqual([ReachPreview.AREA_LAYER, ReachPreview.TARGET_LAYER]);
    });

    it("portée sans limite : l'aire couvrirait la scène, seuls les jetons sont entourés", () => {
        const far = tokenAt("loin", 40, 5);
        givenScene([far]);
        reachOf.mockReturnValue({min: 0, max: Infinity, targetType: "CombatEnemies"});
        targetsOf.mockReturnValue([far]);

        ReachPreview.show(actor, card);

        expect(area()).toEqual([]);
        expect(marked()).toEqual(["40,5"]);
    });

    it("portée plus longue que le plafond de l'aire : pareil ; au plafond, l'aire est encore teintée", () => {
        givenScene();
        reachOf.mockReturnValue({min: 0, max: ReachPreview.AREA_CAP + 1, targetType: "Default"});
        ReachPreview.show(actor, card);
        expect(area()).toEqual([]);

        reachOf.mockReturnValue({min: ReachPreview.AREA_CAP, max: ReachPreview.AREA_CAP, targetType: "Default"});
        ReachPreview.show(actor, card);
        expect(area()).toHaveLength(4 * ReachPreview.AREA_CAP);
    });

    it("un jeton que l'utilisateur ne voit pas n'est pas entouré : l'aperçu ne le révèle pas", () => {
        const hidden = tokenAt("caché-par-le-mj", 6, 5, {hidden: true});
        const unseen = tokenAt("hors-de-vue", 4, 5, {object: {visible: false}});
        const seen = tokenAt("en-vue", 5, 4, {object: {visible: true}});
        givenScene([hidden, unseen, seen]);
        reachOf.mockReturnValue({min: 1, max: 1, targetType: "Default"});
        targetsOf.mockReturnValue([hidden, unseen, seen]);

        ReachPreview.show(actor, card);

        expect(marked()).toEqual(["5,4"]);
    });

    it("le MJ, lui, voit les jetons qu'il a cachés", () => {
        const hidden = tokenAt("caché-par-le-mj", 6, 5, {hidden: true});
        givenScene([hidden]);
        game.user.isGM = true;
        reachOf.mockReturnValue({min: 1, max: 1, targetType: "Default"});
        targetsOf.mockReturnValue([hidden]);

        ReachPreview.show(actor, card);

        expect(marked()).toEqual(["6,5"]);
    });

    it("une carte sans portée à montrer ne pose rien", () => {
        givenScene();

        ReachPreview.show(actor, card);

        expect(grid.highlightPosition).not.toHaveBeenCalled();
        expect(grid.addHighlightLayer).not.toHaveBeenCalled();
    });

    it("le porteur n'a pas de jeton sur la scène : rien n'est calculé ni posé", () => {
        game.canvas.scene.tokens = [tokenAt("autre", 1, 1)];
        reachOf.mockReturnValue({min: 0, max: 3, targetType: "Default"});

        ReachPreview.show(actor, card);

        expect(reachOf).not.toHaveBeenCalled();
        expect(grid.highlightPosition).not.toHaveBeenCalled();
    });

    it("un acteur non lié est mesuré depuis SON jeton, pas depuis celui d'un jumeau", () => {
        const twin = tokenAt("jumeau", 1, 1, {actorId: "spider"});
        const own = tokenAt("le-sien", 8, 8, {actorId: "spider"});
        game.canvas.scene.tokens = [twin, own];
        reachOf.mockReturnValue({min: 0, max: 0, targetType: "Default"});

        ReachPreview.show({id: "spider", token: own}, card);

        expect(area()).toEqual(["8,8"]);
    });

    it("réglage éteint : rien n'est dessiné", () => {
        givenScene();
        settings[ReachPreview.SETTING] = false;
        reachOf.mockReturnValue({min: 0, max: 1, targetType: "Default"});

        ReachPreview.show(actor, card);

        expect(grid.highlightPosition).not.toHaveBeenCalled();
        expect(game.settings.get).toHaveBeenCalledWith("fq-card-engine", ReachPreview.SETTING);
    });

    it("réglage jamais touché : l'aperçu est affiché", () => {
        expect(ReachPreview.enabled()).toBe(true);
    });
});

describe("l'aperçu suit la souris et la scène", () => {
    beforeEach(() => {
        givenScene();
    });

    it("une autre carte survolée remplace l'aperçu précédent, sans rien en laisser", () => {
        reachOf.mockReturnValue({min: 0, max: 2, targetType: "Default"});
        ReachPreview.show(actor, {id: "c1"});
        expect(area()).toHaveLength(13);

        reachOf.mockReturnValue({min: 1, max: 1, targetType: "Default"});
        ReachPreview.show(actor, {id: "c2"});

        expect(area()).toEqual(["4,5", "5,4", "5,6", "6,5"]);
        expect(ReachPreview.cardId).toBe("c2");
    });

    it("clear : la souris a quitté la carte, la scène est rendue nette", () => {
        const near = tokenAt("voisin", 6, 5);
        reachOf.mockReturnValue({min: 0, max: 1, targetType: "Default"});
        targetsOf.mockReturnValue([near]);
        ReachPreview.show(actor, card);

        ReachPreview.clear();

        expect(area()).toEqual([]);
        expect(marked()).toEqual([]);
        expect(ReachPreview.cardId).toBeNull();
    });

    it("show sans carte ou sans porteur efface l'aperçu", () => {
        reachOf.mockReturnValue({min: 0, max: 1, targetType: "Default"});
        ReachPreview.show(actor, card);

        ReachPreview.show(actor, null);
        expect(area()).toEqual([]);

        ReachPreview.show(actor, card);
        ReachPreview.show(null, card);
        expect(area()).toEqual([]);
        expect(ReachPreview.cardId).toBeNull();
    });

    it("clear sans aperçu en cours ne touche pas à la scène", () => {
        ReachPreview.clear();

        expect(grid.clearHighlightLayer).not.toHaveBeenCalled();
        expect(reachOf).not.toHaveBeenCalled();
    });

    it("une carte sans portée après une carte à portée : la scène est rendue nette", () => {
        reachOf.mockReturnValue({min: 0, max: 1, targetType: "Default"});
        ReachPreview.show(actor, {id: "c1"});

        reachOf.mockReturnValue(null);
        ReachPreview.show(actor, {id: "c2"});

        expect(area()).toEqual([]);
        expect(ReachPreview.cardId).toBe("c2");
    });

    it("refresh : un jeton a bougé, l'aperçu est recalculé depuis sa nouvelle place", () => {
        reachOf.mockReturnValue({min: 0, max: 0, targetType: "Default"});
        ReachPreview.show(actor, card);
        expect(area()).toEqual(["5,5"]);

        game.canvas.scene.tokens[0].x = 800;
        ReachPreview.refresh();

        expect(area()).toEqual(["8,5"]);
    });

    it("refresh sans aperçu en cours : rien n'est calculé ni posé", () => {
        ReachPreview.refresh();
        ReachPreview.refresh({redrawn: true});

        expect(reachOf).not.toHaveBeenCalled();
        expect(grid.highlightPosition).not.toHaveBeenCalled();
        expect(grid.clearHighlightLayer).not.toHaveBeenCalled();
    });

    it("refresh après une scène redessinée : l'aperçu est reposé sur ses calques neufs, sans chercher à vider les anciens", () => {
        reachOf.mockReturnValue({min: 0, max: 0, targetType: "Default"});
        ReachPreview.show(actor, card);
        // La scène redessinée a perdu ses calques.
        grid.layers.clear();
        grid.clearHighlightLayer.mockClear();

        ReachPreview.refresh({redrawn: true});

        expect(grid.clearHighlightLayer).not.toHaveBeenCalled();
        expect(area()).toEqual(["5,5"]);
    });

    it("réglage éteint pendant un aperçu : paint rend la scène nette", () => {
        reachOf.mockReturnValue({min: 0, max: 1, targetType: "Default"});
        ReachPreview.show(actor, card);

        settings[ReachPreview.SETTING] = false;
        ReachPreview.paint();

        expect(area()).toEqual([]);
    });
});

describe("une scène qui ne se laisse pas dessiner", () => {
    let consoleError;

    beforeEach(() => {
        consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
        givenScene();
        reachOf.mockReturnValue({min: 0, max: 1, targetType: "Default"});
    });

    it("scène pas encore prête, ou sans surbrillances de grille : rien ne lève, rien n'est calculé", () => {
        game.canvas.interface = undefined;
        expect(() => ReachPreview.show(actor, card)).not.toThrow();

        game.canvas.interface = {grid: {}};
        expect(() => ReachPreview.show(actor, card)).not.toThrow();

        game.canvas = undefined;
        expect(() => ReachPreview.show(actor, card)).not.toThrow();

        expect(reachOf).not.toHaveBeenCalled();
        expect(consoleError).not.toHaveBeenCalled();
    });

    it("un dessin qui échoue ne lève rien, et l'aperçu n'est plus tenté de la session", () => {
        grid.highlightPosition.mockImplementation(() => {
            throw new Error("interface de Foundry différente");
        });

        expect(() => ReachPreview.show(actor, card)).not.toThrow();
        expect(consoleError).toHaveBeenCalledTimes(1);

        grid.highlightPosition.mockClear();
        ReachPreview.show(actor, {id: "c2"});

        expect(grid.highlightPosition).not.toHaveBeenCalled();
        expect(consoleError).toHaveBeenCalledTimes(1);
    });

    it("après un échec, ce qui avait été posé est tout de même retiré au survol suivant", () => {
        grid.highlightPosition.mockImplementationOnce((name, position) => grid.layers.get(name).push(position))
            .mockImplementationOnce(() => {
                throw new Error("interface de Foundry différente");
            });
        ReachPreview.show(actor, card);
        expect(area()).toHaveLength(1);

        ReachPreview.clear();

        expect(area()).toEqual([]);
    });
});
