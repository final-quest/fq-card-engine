import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";

// Couture identique à library-offer.test.js : vi.mock est hissé PAR FICHIER
// (limitation Vitest), donc redéclaré ici.
vi.mock("../../src/domain/interface/window/hand-board.js", () => ({default: class {}}));

vi.mock("../../src/hook/integration/socketlib.hook.js", () => ({
    socket: {
        executeAsGM: vi.fn()
    }
}));

await import("../../src/init-engine.js");
const ClassLevelGates = (await import("../../src/domain/interface/advancement/class-level-gates.js")).default;

/**
 * Préalables d'un niveau de classe
 * (`src/domain/interface/advancement/class-level-gates.js`) : le point
 * d'extension par lequel un module de contenu mène la règle propre à l'une de
 * ses classes AVANT l'assistant d'avancement.
 *
 * Ce que ces tests verrouillent : sans préalable inscrit, tout niveau passe ;
 * les préalables sont menés l'un après l'autre et ATTENDUS ; seul un `false`
 * retient le niveau, et il arrête les suivants ; un préalable désinscrit ne
 * compte plus ; la façade y mène le personnage donné par son id.
 */

const HERO = {id: "lyr", name: "Lyr"};
const MONK = {type: "class", name: "Monk", system: {identifier: "monk"}};

/** De quoi désinscrire les préalables d'un test. */
let unregister;

beforeEach(() => {
    unregister = [];
});

afterEach(() => {
    unregister.forEach(off => off());
});

/**
 * Inscrit un préalable le temps d'un test.
 *
 * @param {Function} gate - Le préalable.
 * @returns {Function} Le préalable, espionné.
 */
function given(gate) {
    const spy = vi.fn(gate);
    unregister.push(ClassLevelGates.register(spy));
    return spy;
}

describe("ClassLevelGates.pass", () => {
    it("laisse passer tout niveau quand aucun préalable n'est inscrit", async () => {
        expect(await ClassLevelGates.pass(HERO, MONK, 2)).toBe(true);
    });

    it("mène chaque préalable avec le personnage, la classe et le niveau visé, dans l'ordre", async () => {
        const order = [];
        const first = given(async () => {
            await Promise.resolve();
            order.push("premier");
        });
        const second = given(() => {
            order.push("second");
        });

        expect(await ClassLevelGates.pass(HERO, MONK, 3)).toBe(true);

        expect(first).toHaveBeenCalledWith(HERO, MONK, 3);
        expect(second).toHaveBeenCalledWith(HERO, MONK, 3);
        // Le second attend que le premier ait fini : une fenêtre à la fois.
        expect(order).toEqual(["premier", "second"]);
    });

    it("retient le niveau au premier préalable qui rend false, sans mener les suivants", async () => {
        given(async () => false);
        const next = given(() => true);

        expect(await ClassLevelGates.pass(HERO, MONK, 2)).toBe(false);
        expect(next).not.toHaveBeenCalled();
    });

    it("ne retient le niveau que sur un false : une classe qu'un préalable ne regarde pas passe", async () => {
        given(() => undefined);
        given(() => null);
        given(() => 0);

        expect(await ClassLevelGates.pass(HERO, MONK, 2)).toBe(true);
    });

    it("laisse remonter l'erreur d'un préalable qui casse : le niveau ne se prend pas à moitié", async () => {
        given(async () => {
            throw new Error("vivier illisible");
        });

        await expect(ClassLevelGates.pass(HERO, MONK, 2)).rejects.toThrow("vivier illisible");
    });
});

describe("ClassLevelGates.register", () => {
    it("rend de quoi désinscrire le préalable", async () => {
        const gate = vi.fn(() => false);
        const off = ClassLevelGates.register(gate);

        expect(await ClassLevelGates.pass(HERO, MONK, 2)).toBe(false);
        off();

        expect(await ClassLevelGates.pass(HERO, MONK, 2)).toBe(true);
        expect(gate).toHaveBeenCalledTimes(1);
    });

    it("n'inscrit un même préalable qu'une fois", async () => {
        const gate = given(() => true);
        unregister.push(ClassLevelGates.register(gate));

        await ClassLevelGates.pass(HERO, MONK, 2);

        expect(gate).toHaveBeenCalledTimes(1);
    });

    it("refuse ce qui n'est pas une fonction", () => {
        expect(() => ClassLevelGates.register(undefined)).toThrow(TypeError);
        expect(() => ClassLevelGates.register({})).toThrow(TypeError);
    });
});

describe("FqCardEngineModule — préalables de niveau", () => {
    let originalFromUuidSync;

    beforeEach(() => {
        originalFromUuidSync = globalThis.fromUuidSync;
        globalThis.fromUuidSync = uuid => (uuid === "Actor.lyr" ? HERO : undefined);
    });

    afterEach(() => {
        globalThis.fromUuidSync = originalFromUuidSync;
    });

    it("passClassLevelGates mène le personnage donné par son id", async () => {
        const gate = given(async () => false);

        expect(await window.FqCardEngineModule.passClassLevelGates("lyr", MONK, 1)).toBe(false);
        expect(gate).toHaveBeenCalledWith(HERO, MONK, 1);
    });

    it("registerClassLevelGate inscrit un préalable et rend de quoi le désinscrire", async () => {
        const gate = vi.fn(() => false);
        const off = window.FqCardEngineModule.registerClassLevelGate(gate);
        unregister.push(off);

        expect(await ClassLevelGates.pass(HERO, MONK, 4)).toBe(false);
        off();

        expect(await ClassLevelGates.pass(HERO, MONK, 4)).toBe(true);
    });
});
