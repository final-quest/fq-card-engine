import {describe, expect, it} from "vitest";
import CardBound from "../../src/domain/system/cards/card-bound.js";

/**
 * Une borne de carte (portée maximale, nombre de cibles, rejouabilité) est sans
 * limite quand elle porte le mot-clé `infini`. Ce module est le seul endroit du
 * moteur qui sait le reconnaître — et le seul qui tolère encore l'ancienne
 * écriture par un très grand nombre.
 */
describe("CardBound.isUnlimited", () => {

    it("reconnaît le mot-clé", () => {
        expect(CardBound.UNLIMITED).toBe("infini");
        expect(CardBound.isUnlimited("infini")).toBe(true);
    });

    it("reconnaît un Infinity déjà résolu", () => {
        expect(CardBound.isUnlimited(Infinity)).toBe(true);
    });

    it.each(["9999", "99999", "999999", "99999999", "999999999", 9999, 999999999])(
        "tolère l'ancienne écriture %s", (legacy) => {
            expect(CardBound.isUnlimited(legacy)).toBe(true);
        });

    it("tolère une ancienne rejouabilité déjà décomptée par le moteur", () => {
        expect(CardBound.isUnlimited("99999998")).toBe(true);
        expect(CardBound.isUnlimited(99999997)).toBe(true);
    });

    it.each(["1", "20", "99", "100", "150", "9998", 3, 0])(
        "laisse une vraie borne (%s) être un nombre", (value) => {
            expect(CardBound.isUnlimited(value)).toBe(false);
        });

    it.each(["", null, undefined, "passif", "auto", "ephemere", "@cha", "2 + XXX", true, {}, -9999, "-9999"])(
        "ne prend pas %s pour une borne sans limite", (value) => {
            expect(CardBound.isUnlimited(value)).toBe(false);
        });
});

describe("CardBound.valueOf", () => {

    it("vaut Infinity pour une borne sans limite", () => {
        expect(CardBound.valueOf("infini")).toBe(Infinity);
        expect(CardBound.valueOf("999999999")).toBe(Infinity);
    });

    it("rend une borne ordinaire telle quelle, sans la convertir", () => {
        expect(CardBound.valueOf(5)).toBe(5);
        expect(CardBound.valueOf("5")).toBe("5");
        expect(CardBound.valueOf(undefined)).toBeUndefined();
        expect(CardBound.valueOf("")).toBe("");
    });

    it("ne se laisse dépasser par aucune distance ni aucun compte", () => {
        expect(1e12 > CardBound.valueOf("infini")).toBe(false);
        expect(CardBound.valueOf("infini") + 3).toBe(Infinity);
    });
});

describe("CardBound.label", () => {

    it("affiche « ∞ » pour une borne sans limite", () => {
        expect(CardBound.label("infini")).toBe("∞");
        expect(CardBound.label(Infinity)).toBe("∞");
        expect(CardBound.label("9999")).toBe("∞");
    });

    it("affiche une borne ordinaire telle quelle", () => {
        expect(CardBound.label(4)).toBe(4);
    });
});

describe("CardBound — le mot-clé voyage, pas Infinity", () => {

    it("le mot-clé survit à JSON, là où Infinity deviendrait null", () => {
        const logged = JSON.parse(JSON.stringify({maxReach: CardBound.UNLIMITED, raw: Infinity}));

        expect(CardBound.isUnlimited(logged.maxReach)).toBe(true);
        expect(logged.raw).toBeNull();
    });
});
