import {afterEach, beforeEach, describe, expect, test, vi} from "vitest";
import Geometry from "../../src/domain/engine/shared/geometry.js";

describe("Geometry", () => {
    const token = {actorId: "charId", x: 5, y: 5};
    const squareSize = 5;

    beforeEach(() => {
        vi.clearAllMocks();
    });

    test("getAllSquaresOccupiedByToken", () => {
        const result = Geometry.getAllSquaresOccupiedByToken(0, 0, 2, 2);
        expect(result).toEqual([
            {x: 0, y: 0},
            {x: 0, y: 5},
            {x: 5, y: 0},
            {x: 5, y: 5},
        ]);
    });

    test("getDistanceBetweenTwoSquares", () => {
        const result = Geometry.getDistanceBetweenTwoSquares(0, 0, 5, 5);
        expect(result).toEqual(2);
    });

    test("getXAdjacentLocation", () => {
        const result = Geometry.getXAdjacentLocation({actorId: "charId", x: 5, y: 5}, "left");
        expect(result).toEqual(token.x - squareSize);
    });

    test("getYAdjacentLocation", () => {
        const result = Geometry.getYAdjacentLocation({actorId: "charId", x: 5, y: 5}, "up");
        expect(result).toEqual(token.y - squareSize);
    });

    test("locationIsOccupied", () => {
        const result = Geometry.locationIsOccupied("left");
        expect(result).toEqual(true);
    });

    test("getXAdjacentLocation - right et direction neutre", () => {
        expect(Geometry.getXAdjacentLocation({x: 5}, "right")).toEqual(10);
        // Une direction verticale ne décale pas en X
        expect(Geometry.getXAdjacentLocation({x: 5}, "up")).toEqual(5);
    });

    test("getYAdjacentLocation - down et direction neutre", () => {
        expect(Geometry.getYAdjacentLocation({y: 5}, "down")).toEqual(10);
        // Une direction horizontale ne décale pas en Y
        expect(Geometry.getYAdjacentLocation({y: 5}, "left")).toEqual(5);
    });

    test("getMinDistanceBetweenTwoToken - retient la plus petite distance entre cases occupées", () => {
        // Token A de 2×1 cases en (0,0) → cases {0,0} et {5,0}
        // Token B de 1×1 case en (10,0)  → case  {10,0}
        // distances (en cases) : {0,0}->{10,0}=2 ; {5,0}->{10,0}=1  → min = 1
        const result = Geometry.getMinDistanceBetweenTwoToken(0, 0, 10, 0, 2, 1, 1, 1);
        expect(result).toEqual(1);
    });

    test("getAllSquaresOccupiedByToken - un token 0.5×0.5 est ramené sur la case qui contient son centre", () => {
        // Token 0.5×0.5 centré dans la case (5,5) : Foundry le pose en (6.25, 6.25)
        expect(Geometry.getAllSquaresOccupiedByToken(6.25, 6.25, 0.5, 0.5)).toEqual([{x: 5, y: 5}]);
        // Même case quand le petit token occupe le demi-carreau droit/bas (7.5, 7.5)
        expect(Geometry.getAllSquaresOccupiedByToken(7.5, 7.5, 0.5, 0.5)).toEqual([{x: 5, y: 5}]);
    });

    test("getMinDistanceBetweenTwoToken - un token 0.5×0.5 adjacent est à exactement 1 case", () => {
        // Lanceur 1×1 en (0,5) ; petit token 0.5×0.5 en (6.25,6.25), soit la case
        // adjacente (5,5). Sans arrondi à la case, la mesure donnerait 1.5.
        expect(Geometry.getMinDistanceBetweenTwoToken(0, 5, 6.25, 6.25, 1, 0.5, 1, 0.5)).toEqual(1);
    });

    test("getMinDistanceBetweenTwoToken - un token 0.5×0.5 dans la même case est à 0", () => {
        // Lanceur 1×1 en (5,5) ; petit token dans la même case → distance nulle,
        // donc toujours bloqué par une portée minimale de 1 (comportement voulu).
        expect(Geometry.getMinDistanceBetweenTwoToken(5, 5, 6.25, 6.25, 1, 0.5, 1, 0.5)).toEqual(0);
    });

    test("locationIsOccupied - false quand la case adjacente est libre", () => {
        // myToken en (5,5) ; 'up' → case cible (5,0) : aucun token présent → false
        expect(Geometry.locationIsOccupied("up")).toEqual(false);
    });

    test("squareIsOccupied - vrai sur la case d'un token, faux sur une case vide", () => {
        // La scène de test porte un token en (0,5) (cf. setup.js).
        expect(Geometry.squareIsOccupied({x: 0, y: 5})).toEqual(true);
        expect(Geometry.squareIsOccupied({x: 500, y: 500})).toEqual(false);
        expect(Geometry.squareIsOccupied(undefined)).toEqual(false);
    });

    test("squareIsOccupied - un token de plus d'une case occupe TOUTES les cases qu'il déborde", () => {
        const scene = game.scenes.find(s => s.active);
        const previous = scene.tokens;
        scene.tokens = [{x: 100, y: 100, width: 2, height: 2}];

        // Le coin du token, mais aussi les trois cases débordées.
        expect(Geometry.squareIsOccupied({x: 100, y: 100})).toEqual(true);
        expect(Geometry.squareIsOccupied({x: 105, y: 105})).toEqual(true);
        expect(Geometry.squareIsOccupied({x: 110, y: 100})).toEqual(false);

        scene.tokens = previous;
    });
});

describe("Geometry.squaresInRing — les cases d'un anneau de portée", () => {
    let previousGame;

    /** Les cases rendues, en coordonnées de case (colonne, ligne) triées — plus lisibles que des pixels. */
    const cells = squares => squares.map(square => `${square.x / 100},${square.y / 100}`).sort();

    /**
     * Pose une scène de grille 100 px.
     *
     * @param {object} [dimensions] - Les mesures de la scène à ajouter (ses bords).
     *
     * @returns {void}
     */
    function givenScene(dimensions = {}) {
        globalThis.game = {canvas: {scene: {dimensions: {size: 100, ...dimensions}}}};
    }

    beforeEach(() => {
        previousGame = globalThis.game;
        givenScene();
    });

    afterEach(() => {
        globalThis.game = previousGame;
    });

    test("de 0 à 1 case : la case du token et ses quatre voisines — la distance se compte sans diagonale", () => {
        expect(cells(Geometry.squaresInRing({x: 500, y: 500, width: 1, height: 1}, 0, 1)))
            .toEqual(["4,5", "5,4", "5,5", "5,6", "6,5"]);
    });

    test("portée minimale de 1 : la case du token n'en est pas", () => {
        expect(cells(Geometry.squaresInRing({x: 500, y: 500, width: 1, height: 1}, 1, 1)))
            .toEqual(["4,5", "5,4", "5,6", "6,5"]);
    });

    test("un anneau de 2 à 2 : les huit cases à deux pas, pas celles d'avant", () => {
        expect(cells(Geometry.squaresInRing({x: 500, y: 500, width: 1, height: 1}, 2, 2)))
            .toEqual(["3,5", "4,4", "4,6", "5,3", "5,7", "6,4", "6,6", "7,5"]);
    });

    test.each([[1, 5], [2, 13], [3, 25], [8, 145]])("de 0 à %i cases : %i cases", (max, count) => {
        expect(Geometry.squaresInRing({x: 500, y: 500, width: 1, height: 1}, 0, max)).toHaveLength(count);
    });

    test("token de 2×2 cases : l'anneau part de son bord, pas de son coin", () => {
        const ring = cells(Geometry.squaresInRing({x: 500, y: 500, width: 2, height: 2}, 1, 1));

        expect(ring).toEqual(["4,5", "4,6", "5,4", "5,7", "6,4", "6,7", "7,5", "7,6"]);
    });

    test("chaque case rendue est à la distance que mesure le moteur entre deux tokens", () => {
        const token = {x: 500, y: 500, width: 2, height: 1};

        const ring = Geometry.squaresInRing(token, 2, 4);

        expect(ring.length).toBeGreaterThan(0);
        for (const square of ring) {
            const distance = Geometry.distanceBetweenTokens(token, {x: square.x, y: square.y, width: 1, height: 1});
            expect(distance, `${square.x},${square.y}`).toBeGreaterThanOrEqual(2);
            expect(distance, `${square.x},${square.y}`).toBeLessThanOrEqual(4);
        }
        // Et aucune case de l'anneau n'est oubliée : autour d'un token de 2×1,
        // 10 cases sont à 2 pas, 14 à 3 pas, 18 à 4 pas.
        expect(ring).toHaveLength(10 + 14 + 18);
    });

    test("un placeable est lu par son document", () => {
        expect(cells(Geometry.squaresInRing({document: {x: 500, y: 500, width: 1, height: 1}}, 0, 0))).toEqual(["5,5"]);
    });

    test("token plus petit qu'une case : l'anneau part de la case qui le contient", () => {
        expect(cells(Geometry.squaresInRing({x: 525, y: 525, width: 0.5, height: 0.5}, 0, 0))).toEqual(["5,5"]);
    });

    test("les marges de la scène ne sont pas teintées : l'anneau est rogné à ses bords", () => {
        // La scène va des cases 4 à 6 en largeur, 5 à 7 en hauteur.
        givenScene({sceneX: 400, sceneY: 500, sceneWidth: 300, sceneHeight: 300});

        expect(cells(Geometry.squaresInRing({x: 500, y: 500, width: 1, height: 1}, 0, 2)))
            .toEqual(["4,5", "4,6", "5,5", "5,6", "5,7", "6,5", "6,6"]);
    });

    test.each([
        ["portée sans limite", 0, Infinity],
        ["portée maximale sous la minimale", 3, 2],
        ["portée illisible", 0, NaN]
    ])("%s : aucune case", (_label, min, max) => {
        expect(Geometry.squaresInRing({x: 500, y: 500, width: 1, height: 1}, min, max)).toEqual([]);
    });

    test("sans token, ou sans grille mesurée : aucune case", () => {
        expect(Geometry.squaresInRing(undefined, 0, 1)).toEqual([]);

        globalThis.game = {canvas: {scene: {dimensions: {}}}};
        expect(Geometry.squaresInRing({x: 500, y: 500, width: 1, height: 1}, 0, 1)).toEqual([]);
    });
});
