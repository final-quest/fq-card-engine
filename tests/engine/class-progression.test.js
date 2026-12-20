import {describe, expect, it} from "vitest";
import {
    isFqClass,
    isMulticlassOpen,
    listNewClasses,
    readClassLevelUp,
    splitClassesAtCap
} from "../../src/domain/engine/shared/class-progression.js";

/**
 * Règles de progression des classes à la montée de niveau
 * (`src/domain/engine/shared/class-progression.js`), partagées par la macro
 * « Level Up » et l'offre de multiclassage de l'assistant.
 *
 * Ce que ces tests verrouillent : une classe au plafond ne monte plus ; le
 * multiclassage ne s'ouvre qu'au plancher, sauf pour une première classe ;
 * l'offre de l'assistant ne paraît que pour la montée d'UN niveau d'une classe
 * FQ que le personnage a déjà, et ne propose que des classes FQ qu'il n'a pas,
 * une fois chacune.
 */

/** Une entrée d'index de compendium. */
function entry(identifier, {source = {custom: "FQ"}, type = "class", uuid = `Compendium.x.Item.${identifier}`} = {}) {
    return {uuid, name: identifier.toUpperCase(), img: `${identifier}.webp`, type, system: {identifier, source}};
}

/** Un personnage dont les objets se lisent par id, comme une collection Foundry. */
function actorWith(items) {
    const byId = new Map(items.map(item => [item.id, item]));
    return {items: {get: id => byId.get(id)}};
}

const monk = {id: "monk-1", name: "Moine", type: "class", system: {identifier: "monk", levels: 4, source: {custom: "FQ"}}};

/** Les étapes d'une montée de `delta` niveaux, comme `createLevelChangeSteps` les construit. */
function levelUpSteps(classItem, delta = 1) {
    const steps = [];
    for (let offset = 1; offset <= delta; offset++) {
        steps.push({type: "forward", flow: {}, class: {item: classItem, level: classItem.system.levels + offset}});
    }
    steps.push({type: "forward", automatic: true, class: {item: classItem, level: classItem.system.levels + delta}});
    return steps;
}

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

describe("readClassLevelUp", () => {
    it("lit la classe montée d'un niveau et le niveau qu'elle atteint", () => {
        const clone = {...monk, system: {...monk.system}};
        expect(readClassLevelUp(levelUpSteps(clone), actorWith([monk]))).toEqual({classItem: monk, level: 5});
    });

    it("ne lit rien pour une classe ajoutée : son objet n'existe que dans la copie de l'assistant", () => {
        const added = {...monk, id: "random-id", system: {...monk.system, levels: 0}};
        expect(readClassLevelUp(levelUpSteps(added), actorWith([monk]))).toBeNull();
    });

    it("ne lit rien pour une montée de plusieurs niveaux, ni pour une descente", () => {
        const down = [{type: "reverse", automatic: true, class: {item: monk, level: 4}}];

        expect(readClassLevelUp(levelUpSteps(monk, 2), actorWith([monk]))).toBeNull();
        expect(readClassLevelUp(down, actorWith([monk]))).toBeNull();
    });

    it("ne lit rien pour une classe qui n'est pas une classe FQ", () => {
        const wizard = {...monk, system: {...monk.system, source: {custom: "SRD"}}};
        expect(readClassLevelUp(levelUpSteps(wizard), actorWith([wizard]))).toBeNull();
    });

    it("ne lit rien sans étape", () => {
        expect(readClassLevelUp([], actorWith([monk]))).toBeNull();
        expect(readClassLevelUp(undefined, actorWith([monk]))).toBeNull();
    });
});
