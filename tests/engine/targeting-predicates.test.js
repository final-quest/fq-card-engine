import {afterEach, beforeEach, describe, expect, test, vi} from "vitest";
import TargetingPredicates from "../../src/domain/engine/shared/targeting-predicates.js";
import LineOfSight from "../../src/domain/engine/shared/line-of-sight.js";
import Constants from "../../src/domain/constants.js";

// Prédicats purs : aucun DOM, aucun ChatMessage. Les cas de comptage sont
// totalement purs ; `findCasterToken`/`findOutOfReachTargets` lisent seulement
// `game.canvas.scene` (tokens + taille de case), monté minimalement ci-dessous.

describe("TargetingPredicates.evaluateTargetCount", () => {
    const {NONE, MULTIPLE_NOT_ALLOWED, TOO_MANY, OK} = TargetingPredicates.TARGET_COUNT;

    test("0 cible -> none", () => {
        expect(TargetingPredicates.evaluateTargetCount(0, 5)).toBe(NONE);
        expect(TargetingPredicates.evaluateTargetCount(0, undefined)).toBe(NONE);
    });

    test("plusieurs cibles sans nbTargets -> multipleNotAllowed", () => {
        expect(TargetingPredicates.evaluateTargetCount(2, undefined)).toBe(MULTIPLE_NOT_ALLOWED);
        expect(TargetingPredicates.evaluateTargetCount(3, 0)).toBe(MULTIPLE_NOT_ALLOWED);
    });

    test("plus de cibles que nbTargets -> tooMany", () => {
        expect(TargetingPredicates.evaluateTargetCount(3, 2)).toBe(TOO_MANY);
    });

    test("compte valide -> ok", () => {
        expect(TargetingPredicates.evaluateTargetCount(1, undefined)).toBe(OK);
        expect(TargetingPredicates.evaluateTargetCount(2, 3)).toBe(OK);
        expect(TargetingPredicates.evaluateTargetCount(2, 2)).toBe(OK);
    });

    test("nombre de cibles sans limite (`infini`) -> jamais trop de cibles", () => {
        expect(TargetingPredicates.evaluateTargetCount(1, "infini")).toBe(OK);
        expect(TargetingPredicates.evaluateTargetCount(250, "infini")).toBe(OK);
        // Sans limite ne veut pas dire sans cible.
        expect(TargetingPredicates.evaluateTargetCount(0, "infini")).toBe(NONE);
    });

    test("l'ancienne écriture par un grand nombre reste sans limite", () => {
        expect(TargetingPredicates.evaluateTargetCount(12000, "9999")).toBe(OK);
        expect(TargetingPredicates.evaluateTargetCount(12000, 999999999)).toBe(OK);
    });

    test("les verdicts sont des valeurs de chaîne figées et stables", () => {
        expect(NONE).toBe("none");
        expect(MULTIPLE_NOT_ALLOWED).toBe("multipleNotAllowed");
        expect(TOO_MANY).toBe("tooMany");
        expect(OK).toBe("ok");
        expect(Object.isFrozen(TargetingPredicates.TARGET_COUNT)).toBe(true);
    });
});

describe("TargetingPredicates.findCasterToken", () => {
    beforeEach(() => {
        globalThis.game = {
            canvas: {
                scene: {
                    tokens: [
                        {actorId: "hero", x: 5, y: 5, width: 1, height: 1},
                        {actorId: "villain", x: 0, y: 0, width: 1, height: 1},
                    ],
                },
            },
        };
    });

    test("trouve le token dont actorId correspond à l'acteur", () => {
        expect(TargetingPredicates.findCasterToken({id: "hero"})).toEqual(
            expect.objectContaining({actorId: "hero"})
        );
    });

    test("retourne null quand aucun token ne correspond (ou acteur absent)", () => {
        expect(TargetingPredicates.findCasterToken({id: "ghost"})).toBeNull();
        expect(TargetingPredicates.findCasterToken(undefined)).toBeNull();
    });

    test("un PNJ non lié est retrouvé par son propre jeton, pas par l'id qu'il partage avec ses jumeaux", () => {
        // Second « villain » posé depuis le même acteur : la recherche par id
        // rendrait le premier de la scène.
        const twin = {id: "tok-twin", actorId: "villain", x: 10, y: 0, width: 1, height: 1};
        game.canvas.scene.tokens.push(twin);

        expect(TargetingPredicates.findCasterToken({id: "villain", token: twin})).toBe(twin);
    });
});

describe("TargetingPredicates.findOutOfReachTargets", () => {
    // Géométrie de world-fixture : lanceur (5,5), cible (0,5), taille de case = 5
    // → distance de Manhattan = (|5-0| + |5-5|) / 5 = 1 case.
    const caster = {x: 5, y: 5, width: 1, height: 1};
    const target = {document: {x: 0, y: 5, width: 1, height: 1}, name: "Cible"};

    beforeEach(() => {
        globalThis.game = {canvas: {scene: {dimensions: {size: 5}}}};
    });

    test("cible à portée (0..6, dist=1) -> aucune hors-portée", () => {
        expect(TargetingPredicates.findOutOfReachTargets(caster, [target], 0, 6)).toEqual([]);
    });

    test("cible hors portée (2..3, dist=1) -> une entrée avec distance numérique", () => {
        const out = TargetingPredicates.findOutOfReachTargets(caster, [target], 2, 3);
        expect(out).toHaveLength(1);
        expect(out[0].target).toBe(target);
        expect(typeof out[0].dist).toBe("number");
        expect(out[0].dist).toBe(1);
    });

    test("portée maximale sans limite (`infini`) -> aucune cible n'est trop loin", () => {
        const remote = {document: {x: 5000, y: 5, width: 1, height: 1}, name: "Très loin"};
        expect(TargetingPredicates.findOutOfReachTargets(caster, [target, remote], 0, "infini")).toEqual([]);
    });

    test("portée maximale sans limite : la portée minimale s'applique toujours", () => {
        const out = TargetingPredicates.findOutOfReachTargets(caster, [target], 2, "infini");
        expect(out).toHaveLength(1);
        expect(out[0].dist).toBe(1);
    });

    test("token 0.5×0.5 adjacent -> à portée d'un corps à corps (1..1)", () => {
        // Petit token centré dans la case adjacente (0,5) : posé en (1.25, 6.25).
        // Sans arrondi à la case, la distance vaudrait 1.5 et le corps à corps échouerait.
        const small = {document: {x: 1.25, y: 6.25, width: 0.5, height: 0.5}, name: "Petit"};
        expect(TargetingPredicates.findOutOfReachTargets(caster, [small], 1, 1)).toEqual([]);
    });

    test("token 0.5×0.5 dans la case du lanceur -> bloqué par la portée minimale de 1", () => {
        const small = {document: {x: 6.25, y: 6.25, width: 0.5, height: 0.5}, name: "Petit"};
        const out = TargetingPredicates.findOutOfReachTargets(caster, [small], 1, 1);
        expect(out).toHaveLength(1);
        expect(out[0].dist).toBe(0);
    });
});

describe("TargetingPredicates.tokensWithinRange", () => {
    const caster = {document: {x: 0, y: 0, width: 1, height: 1}, name: "Lanceur"};
    const near = {document: {x: 100, y: 0, width: 1, height: 1}, name: "Proche"};
    const far = {document: {x: 300, y: 0, width: 1, height: 1}, name: "Lointain"};
    const spies = [];

    beforeEach(() => {
        globalThis.game = {canvas: {scene: {dimensions: {size: 100}}}};
        // Le bonus de portée de l'acteur suppose un acteur courant complet : il est
        // neutralisé ici, c'est l'anneau et la ligne de vue qui sont sous test.
        spies.push(vi.spyOn(Constants, "rangeBonus", "get").mockReturnValue(0));
    });

    afterEach(() => {
        spies.splice(0).forEach(spy => spy.mockRestore());
    });

    test("ne retient que l'anneau [min, max]", () => {
        expect(TargetingPredicates.tokensWithinRange(caster, [near, far], 0, 1)).toEqual([near]);
        expect(TargetingPredicates.tokensWithinRange(caster, [near, far], 2, 3)).toEqual([far]);
    });

    test("tokensInRing : des bornes définitives — le bonus de portée n'y est pas rajouté", () => {
        spies.push(vi.spyOn(Constants, "rangeBonus", "get").mockReturnValue(5));

        expect(TargetingPredicates.tokensInRing(caster, [near, far], 0, 1)).toEqual([near]);
        expect(TargetingPredicates.tokensInRing(caster, [near, far], 2, Infinity)).toEqual([far]);
        // Le même anneau, bonus compris, par le chemin de l'acquisition.
        expect(TargetingPredicates.tokensWithinRange(caster, [near, far], 0, 1)).toEqual([near, far]);
    });

    test("portée maximale sans limite (`infini`) : tout l'au-delà de la portée minimale", () => {
        expect(TargetingPredicates.tokensWithinRange(caster, [near, far], 0, "infini")).toEqual([near, far]);
        expect(TargetingPredicates.tokensWithinRange(caster, [near, far], 2, "infini")).toEqual([far]);
    });

    test("portée sans limite : le bonus de portée de l'acteur n'y change rien", () => {
        spies.push(vi.spyOn(Constants, "rangeBonus", "get").mockReturnValue(-2));
        expect(TargetingPredicates.tokensWithinRange(caster, [near, far], 0, "infini")).toEqual([near, far]);
    });

    test("une cible qu'un mur dérobe n'est pas acquise, même à portée", () => {
        spies.push(vi.spyOn(LineOfSight, "isBlocked").mockImplementation((_caster, token) => token === near));
        expect(TargetingPredicates.tokensWithinRange(caster, [near, far], 0, 3)).toEqual([far]);
    });

    test("réglage éteint : la ligne de vue ne retire rien", () => {
        spies.push(vi.spyOn(LineOfSight, "isEnabled").mockReturnValue(false));
        expect(TargetingPredicates.tokensWithinRange(caster, [near, far], 0, 3)).toEqual([near, far]);
    });
});

describe("TargetingPredicates.resolveTargets — un effet sur soi vise le lanceur lui-même", () => {
    test("deux PNJ non liés du même acteur : chacun se cible lui-même, jamais son jumeau", () => {
        const firstPlaceable = {id: "tok-1"};
        const secondPlaceable = {id: "tok-2"};
        const first = {id: "tok-1", actorId: "spider", object: firstPlaceable};
        const second = {id: "tok-2", actorId: "spider", object: secondPlaceable};
        globalThis.game = {user: {targets: new Set()}, canvas: {scene: {tokens: [first, second]}}};

        // Contenu sans portée : le soin sur soi d'un PNJ soignait son jumeau.
        expect(TargetingPredicates.resolveTargets({}, {id: "spider", token: second})).toEqual([secondPlaceable]);
        expect(TargetingPredicates.resolveTargets({}, {id: "spider", token: first})).toEqual([firstPlaceable]);
    });
});
