import {afterEach, beforeEach, describe, expect, test, vi} from "vitest";
import WeaponProfile from "../../src/domain/engine/roll/weapon-profile.js";
import WeaponDamage from "../../src/domain/engine/roll/weapon-damage.js";
import HitProfile from "../../src/domain/engine/roll/hit-profile.js";

/**
 * `WeaponProfile` : ce qu'une arme donne aux cartes d'arme, pour un module qui
 * veut le montrer avant de la donner. Il ne recalcule rien : la formule vient
 * de `WeaponDamage`, le toucher de `HitProfile`, et seul leur assemblage est
 * vérifié ici — le jeton, le repli d'affichage, et ce qui manque sans porteur.
 */

const realRoll = globalThis.Roll;

/** Roll minimal qui substitue les données `@` puis évalue l'arithmétique. */
class DataRoll {
    constructor(formula, data = {}) {
        this.formula = String(formula).replace(/@([\w.]+)/g, (match, path) => {
            const value = path.split(".").reduce((acc, key) => acc?.[key], data);
            return value === undefined || value === null || value === "" ? "0" : String(value);
        });
    }

    evaluateSync() {
        this.total = Function(`"use strict"; return (${this.formula});`)();
        return this;
    }
}

/**
 * Une arme exposant une activité d'attaque qui sait dire dégâts et toucher.
 *
 * @param {string}   category - La catégorie dnd5e (`system.type.value`).
 * @param {string[]} parts    - Les termes de dégâts rendus par dnd5e.
 * @param {object}   [more]   - Le reste de l'item (nom, porteur, équipement).
 *
 * @returns {object} L'item arme.
 */
function weapon(category, parts, more = {}) {
    const activity = {
        type: "attack",
        getDamageConfig: vi.fn(() => ({rolls: [{parts, data: {}}]})),
        getAttackData: vi.fn(() => ({parts: ["@mod", "@prof", "1"], data: {mod: 3, prof: 2}}))
    };
    return {
        name: "Arme",
        type: "weapon",
        ...more,
        system: {
            equipped: more.equipped ?? true,
            type: {value: category},
            activities: {getByType: t => (t === "attack" ? [activity] : [])}
        }
    };
}

beforeEach(() => {
    globalThis.Roll = DataRoll;
});

afterEach(() => {
    globalThis.Roll = realRoll;
    vi.restoreAllMocks();
});

describe("WeaponDamage.tokenOf", () => {
    test("nomme le jeton que la catégorie de l'arme alimente", () => {
        expect(WeaponDamage.tokenOf(weapon("martialM", []))).toBe("@wpnM");
        expect(WeaponDamage.tokenOf(weapon("natural", []))).toBe("@wpnM");
        expect(WeaponDamage.tokenOf(weapon("simpleR", []))).toBe("@wpnR");
    });

    test("ne nomme rien pour ce qu'aucun jeton ne lit", () => {
        expect(WeaponDamage.tokenOf(weapon("improv", []))).toBeNull();
        expect(WeaponDamage.tokenOf({type: "equipment", system: {type: {value: "martialM"}}})).toBeNull();
        expect(WeaponDamage.tokenOf(undefined)).toBeNull();
    });
});

describe("WeaponDamage.getWeaponDamageFormula", () => {
    test("rend la formule d'une arme qui n'est ni équipée ni portée", () => {
        const item = weapon("martialM", ["1d8", "@mod", "1"], {equipped: false});

        expect(WeaponDamage.getWeaponDamageFormula(item)).toBe("1d8 + 1");
    });

    test("rend '0' sans arme", () => {
        expect(WeaponDamage.getWeaponDamageFormula(undefined)).toBe("0");
    });
});

describe("HitProfile.ofWeapon", () => {
    test("rend le modificateur d'attaque que dnd5e construit pour le porteur", () => {
        expect(HitProfile.ofWeapon(weapon("martialM", []))).toMatchObject({modifier: 6, weapon: "Arme"});
    });

    test("rend null sans activité d'attaque, et ne journalise rien", () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const bare = {name: "Bâton", type: "weapon", system: {type: {value: "simpleM"}, activities: {getByType: () => []}}};

        expect(HitProfile.ofWeapon(bare)).toBeNull();
        expect(HitProfile.ofWeapon(undefined)).toBeNull();
        expect(warn).not.toHaveBeenCalled();
    });
});

describe("WeaponProfile.of", () => {
    test("une arme portée : jeton, dégâts repliés et toucher", () => {
        const item = weapon("martialM", ["1d8", "@mod", "1"], {actor: {id: "hero"}});

        expect(WeaponProfile.of(item)).toEqual({token: "@wpnM", damage: "1d8+1", hit: 6});
    });

    test("une arme sans porteur : pas de toucher, les dégâts de l'arme seule", () => {
        const item = weapon("simpleR", ["1 + 0 + 1d4"]);

        expect(WeaponProfile.of(item)).toEqual({token: "@wpnR", damage: "1d4+1", hit: null});
    });

    test("une formule que le repli ne lit pas est rendue telle quelle", () => {
        const item = weapon("martialM", ["1d8", "@magicalBonus"]);

        expect(WeaponProfile.of(item).damage).toBe("1d8 + @magicalBonus");
    });

    test("rend null pour ce qu'aucun jeton d'arme ne lit", () => {
        expect(WeaponProfile.of(weapon("improv", ["1d4"]))).toBeNull();
        expect(WeaponProfile.of(null)).toBeNull();
    });
});

describe("WeaponProfile.equipped", () => {
    test("lit la première arme équipée du jeton, et la nomme", () => {
        const sword = weapon("martialM", ["1d8", "@mod"], {name: "Épée"});
        const bow = weapon("martialR", ["1d6", "@mod"], {name: "Arc"});
        const stowed = weapon("martialM", ["2d6"], {name: "Hache", equipped: false});
        const actor = {items: [stowed, sword, bow]};

        expect(WeaponProfile.equipped(actor, "@wpnM")).toEqual({token: "@wpnM", name: "Épée", damage: "1d8", hit: 6});
        expect(WeaponProfile.equipped(actor, "@wpnR")).toEqual({token: "@wpnR", name: "Arc", damage: "1d6", hit: 6});
    });

    test("ajoute le bonus de dégâts d'arme de l'acteur passé", () => {
        const sword = weapon("martialM", ["1d8"], {name: "Épée"});
        sword.system.activities.getByType = t => (t === "damage"
            ? [{type: "damage", getDamageConfig: () => ({rolls: [{parts: ["1d8"], data: {}}]})}] : []);
        const actor = {items: [sword], system: {rolls: {damage: {mwak: {bonus: "2"}}}}};

        expect(WeaponProfile.equipped(actor, "@wpnM")).toMatchObject({damage: "1d8+2", hit: null});
    });

    test("rend null sans arme équipée du jeton, ou pour un jeton inconnu", () => {
        const actor = {items: [weapon("martialM", ["1d8"])]};

        expect(WeaponProfile.equipped(actor, "@wpnR")).toBeNull();
        expect(WeaponProfile.equipped(actor, "@autre")).toBeNull();
        expect(WeaponProfile.equipped(null, "@wpnM")).toBeNull();
    });
});
