import {describe, expect, it} from "vitest";
import {
    isFqClass,
    isMulticlassOpen,
    listNewClasses,
    splitClassesAtCap
} from "../../src/domain/engine/shared/class-progression.js";

/**
 * Règles de progression des classes à la montée de niveau
 * (`src/domain/engine/shared/class-progression.js`), celles de la macro
 * « Level Up ».
 *
 * Ce que ces tests verrouillent : une classe au plafond ne monte plus ; le
 * multiclassage ne s'ouvre qu'au plancher, sauf pour une première classe, et ne
 * propose que des classes FQ que le personnage n'a pas, une fois chacune.
 */

/** Une entrée d'index de compendium. */
function entry(identifier, {source = {custom: "FQ"}, type = "class", uuid = `Compendium.x.Item.${identifier}`} = {}) {
    return {uuid, name: identifier.toUpperCase(), img: `${identifier}.webp`, type, system: {identifier, source}};
}

const monk = {id: "monk-1", name: "Moine", type: "class", system: {identifier: "monk", levels: 4, source: {custom: "FQ"}}};

describe("isFqClass", () => {
    it("reconnaît une classe FQ par sa source saisie ou par son libellé", () => {
        expect(isFqClass(entry("monk"))).toBe(true);
        expect(isFqClass(entry("monk", {source: {custom: "", label: "FQ"}}))).toBe(true);
    });

    it("écarte une classe d'une autre source et un objet qui n'est pas une classe", () => {
        expect(isFqClass(entry("wizard", {source: {custom: "SRD"}}))).toBe(false);
        expect(isFqClass(entry("monk", {type: "subclass"}))).toBe(false);
        expect(isFqClass(null)).toBe(false);
    });
});

describe("isMulticlassOpen", () => {
    it("s'ouvre au plancher, lu sur le niveau d'avant la montée", () => {
        expect(isMulticlassOpen(3, 4)).toBe(false);
        expect(isMulticlassOpen(4, 4)).toBe(true);
        expect(isMulticlassOpen(9, 4)).toBe(true);
    });

    it("ne bloque jamais le choix d'une première classe", () => {
        expect(isMulticlassOpen(0, 4, 0)).toBe(true);
        expect(isMulticlassOpen(0, 4, 1)).toBe(false);
    });
});

describe("splitClassesAtCap", () => {
    it("sépare les classes qui peuvent monter de celles au plafond", () => {
        const low = {...monk, id: "low", system: {...monk.system, levels: 11}};
        const top = {...monk, id: "top", system: {...monk.system, levels: 12}};

        const {raisable, maxed} = splitClassesAtCap([low, top], 12);

        expect(raisable.map(item => item.id)).toEqual(["low"]);
        expect(maxed.map(item => item.id)).toEqual(["top"]);
    });
});

describe("listNewClasses", () => {
    it("ne garde que les classes FQ que le personnage n'a pas", () => {
        const classes = listNewClasses([
            entry("monk"),
            entry("trapper"),
            entry("wizard", {source: {custom: "SRD"}}),
            entry("sword", {type: "weapon"})
        ], new Set(["monk"]));

        expect(classes).toEqual([{uuid: "Compendium.x.Item.trapper", name: "TRAPPER", img: "trapper.webp", identifier: "trapper"}]);
    });

    it("ne propose qu'une fois une classe livrée par deux compendiums : la première l'emporte", () => {
        const classes = listNewClasses([
            entry("trapper", {uuid: "Compendium.a.Item.trapper"}),
            entry("trapper", {uuid: "Compendium.b.Item.trapper"})
        ], new Set());

        expect(classes.map(item => item.uuid)).toEqual(["Compendium.a.Item.trapper"]);
    });
});
