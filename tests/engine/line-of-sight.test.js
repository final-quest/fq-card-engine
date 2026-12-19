import {beforeEach, describe, expect, test, vi} from "vitest";
import LineOfSight, {LINE_OF_SIGHT_SETTING} from "../../src/domain/engine/shared/line-of-sight.js";

// Le blocage par les murs ne lit que trois choses : le réglage de monde, la
// taille de case de la scène, et le backend de polygones de Foundry — montés
// minimalement ici. Aucun canvas réel : le backend est un espion, et c'est son
// contrat d'appel (type « sight », mode « any ») qui est vérifié.

const GRID = 100;
const MODULE = "fq-card-engine";

// Monte le réglage, la scène et un backend dont la réponse est pilotée par
// `collide` : (from, to) -> booléen « ce segment est coupé ».
function mount({enabled = true, collide = () => false, backend = true} = {}) {
    globalThis.FqCardEngineModule = {moduleName: MODULE};
    globalThis.game = {
        canvas: {scene: {dimensions: {size: GRID}}},
        settings: {get: vi.fn(() => enabled)},
    };
    const testCollision = vi.fn((from, to) => collide(from, to));
    globalThis.CONFIG = {
        ...globalThis.CONFIG,
        Canvas: backend ? {polygonBackends: {sight: {testCollision}}} : {},
    };
    return testCollision;
}

const tokenAt = (x, y, width = 1, height = 1) => ({x, y, width, height});

describe("LineOfSight.isEnabled", () => {
    test("vrai uniquement quand le réglage de monde vaut true", () => {
        mount({enabled: true});
        expect(LineOfSight.isEnabled()).toBe(true);
        expect(game.settings.get).toHaveBeenCalledWith(MODULE, LINE_OF_SIGHT_SETTING);

        mount({enabled: false});
        expect(LineOfSight.isEnabled()).toBe(false);
    });

    test("un réglage non enregistré vaut « désactivé » plutôt que de lever", () => {
        mount();
        game.settings.get = vi.fn(() => {
            throw new Error("not registered");
        });
        expect(() => LineOfSight.isEnabled()).not.toThrow();
        expect(LineOfSight.isEnabled()).toBe(false);
    });
});

describe("LineOfSight.isSegmentBlocked", () => {
    test("délègue au backend de vue, en mode « un résultat suffit »", () => {
        const testCollision = mount({collide: () => true});
        const from = {x: 50, y: 50};
        const to = {x: 250, y: 50};

        expect(LineOfSight.isSegmentBlocked(from, to)).toBe(true);
        expect(testCollision).toHaveBeenCalledWith(from, to, {type: "sight", mode: "any"});
    });

    test("sans backend exploitable, aucun mur n'est signalé", () => {
        mount({backend: false});
        expect(LineOfSight.isSegmentBlocked({x: 0, y: 0}, {x: 100, y: 0})).toBe(false);
    });

    test("un backend qui lève ne refuse pas le ciblage", () => {
        mount({
            collide: () => {
                throw new Error("no canvas");
            }
        });
        expect(LineOfSight.isSegmentBlocked({x: 0, y: 0}, {x: 100, y: 0})).toBe(false);
    });
});

describe("LineOfSight.occupiedCenters", () => {
    test("vise le centre de chaque case occupée, et non son coin", () => {
        mount();
        expect(LineOfSight.occupiedCenters(tokenAt(0, 0))).toEqual([{x: 50, y: 50}]);
        expect(LineOfSight.occupiedCenters(tokenAt(0, 0, 2, 2))).toEqual([
            {x: 50, y: 50}, {x: 50, y: 150}, {x: 150, y: 50}, {x: 150, y: 150},
        ]);
    });

    test("accepte un placeable comme un document", () => {
        mount();
        expect(LineOfSight.occupiedCenters({document: tokenAt(200, 0)})).toEqual([{x: 250, y: 50}]);
        expect(LineOfSight.occupiedCenters(undefined)).toEqual([]);
    });
});

describe("LineOfSight.isPointBlocked", () => {
    test("soumis au réglage, contrairement à isSegmentBlocked", () => {
        const from = {x: 50, y: 50};
        const to = {x: 250, y: 50};

        mount({enabled: false, collide: () => true});
        expect(LineOfSight.isSegmentBlocked(from, to)).toBe(true);
        expect(LineOfSight.isPointBlocked(from, to)).toBe(false);

        mount({enabled: true, collide: () => true});
        expect(LineOfSight.isPointBlocked(from, to)).toBe(true);
    });

    test("un point manquant n'est jamais bloqué", () => {
        mount({collide: () => true});
        expect(LineOfSight.isPointBlocked(null, {x: 0, y: 0})).toBe(false);
        expect(LineOfSight.isPointBlocked({x: 0, y: 0}, null)).toBe(false);
    });
});

describe("LineOfSight.isTokenBlockedFromPoint", () => {
    const point = {x: 500, y: 50};

    test("bloqué seulement si AUCUNE case du jeton ne voit le point", () => {
        // Jeton de 2 cases de large : la case de droite voit le point.
        mount({collide: from => from.x === 50});
        expect(LineOfSight.isTokenBlockedFromPoint(tokenAt(0, 0, 2, 1), point)).toBe(false);

        mount({collide: () => true});
        expect(LineOfSight.isTokenBlockedFromPoint(tokenAt(0, 0, 2, 1), point)).toBe(true);
    });

    test("réglage éteint, jeton ou point manquant : jamais bloqué", () => {
        mount({enabled: false, collide: () => true});
        expect(LineOfSight.isTokenBlockedFromPoint(tokenAt(0, 0), point)).toBe(false);

        mount({collide: () => true});
        expect(LineOfSight.isTokenBlockedFromPoint(null, point)).toBe(false);
        expect(LineOfSight.isTokenBlockedFromPoint(tokenAt(0, 0), null)).toBe(false);
    });
});

describe("LineOfSight.isBlocked", () => {
    test("réglage éteint : aucune cible n'est bloquée, le backend n'est même pas sollicité", () => {
        const testCollision = mount({enabled: false, collide: () => true});
        expect(LineOfSight.isBlocked(tokenAt(0, 0), tokenAt(500, 0))).toBe(false);
        expect(testCollision).not.toHaveBeenCalled();
    });

    test("une ligne coupée entre deux jetons d'une case = cible bloquée", () => {
        mount({collide: () => true});
        expect(LineOfSight.isBlocked(tokenAt(0, 0), tokenAt(500, 0))).toBe(true);
    });

    test("une ligne libre = cible visible", () => {
        mount({collide: () => false});
        expect(LineOfSight.isBlocked(tokenAt(0, 0), tokenAt(500, 0))).toBe(false);
    });

    test("un grand jeton n'est bloqué que si TOUTES ses cases le sont", () => {
        // Cible de 2 cases de large : la case de gauche est murée, celle de
        // droite non. Une seule ligne libre suffit à voir la cible.
        mount({collide: (_from, to) => to.x === 350});
        expect(LineOfSight.isBlocked(tokenAt(0, 0), tokenAt(300, 0, 2, 1))).toBe(false);

        mount({collide: () => true});
        expect(LineOfSight.isBlocked(tokenAt(0, 0), tokenAt(300, 0, 2, 1))).toBe(true);
    });

    test("un jeton manquant n'est jamais bloqué", () => {
        mount({collide: () => true});
        expect(LineOfSight.isBlocked(null, tokenAt(500, 0))).toBe(false);
        expect(LineOfSight.isBlocked(tokenAt(0, 0), null)).toBe(false);
    });
});

describe("LineOfSight.findBlockedTargets", () => {
    const caster = tokenAt(0, 0);
    const seen = tokenAt(200, 0);
    const hidden = tokenAt(500, 0);

    beforeEach(() => {
        mount({collide: (_from, to) => to.x === 550});
    });

    test("ne retient que les cibles hors de vue, dans l'ordre reçu", () => {
        expect(LineOfSight.findBlockedTargets(caster, [seen, hidden])).toEqual([hidden]);
    });

    test("réglage éteint : liste vide sans rien mesurer", () => {
        const testCollision = mount({enabled: false, collide: () => true});
        expect(LineOfSight.findBlockedTargets(caster, [seen, hidden])).toEqual([]);
        expect(testCollision).not.toHaveBeenCalled();
    });

    test("sans cible, liste vide", () => {
        expect(LineOfSight.findBlockedTargets(caster)).toEqual([]);
        expect(LineOfSight.findBlockedTargets(caster, [])).toEqual([]);
    });
});
