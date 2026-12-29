import {afterEach, describe, expect, it, vi} from "vitest";
import Damage from "../../src/domain/engine/roll/damage.js";
import RollReport from "../../src/domain/engine/roll/roll-report.js";
import {makeTarget, stubRolls, targeting} from "./roll-fixtures.js";

/**
 * Les règles de toucher d'une carte qui ne sont pas des bonus : SANS CRITIQUE
 * (`noCrit`), CRITIQUE ASSURÉ (`sureCrit`) et INESQUIVABLE (`unavoidable`).
 * Elles s'écrivaient par un bonus démesuré (`bonusCrit: -9999`,
 * `bonusCrit: 9999`, `bonusEva: -9999`) ; ce sont des cases à cocher, lues
 * avant tout calcul de seuil.
 */

const originalRoll = globalThis.Roll;

/** Lanceur au critique possible : score 4 → seuil 17. */
const CASTER = {
    _id: "caster",
    system: {fq: {attributes: {critical: 4}, bonus: {damage: "", heal: ""}}}
};

/** Carte sans jet pour toucher : seuls le critique et l'esquive se jouent. */
const CHOICE = {bonusCrit: 0, bonusEva: 0, minReach: 1, maxReach: 1};

afterEach(() => {
    globalThis.Roll = originalRoll;
    vi.restoreAllMocks();
});

describe("Damage — carte sans critique (noCrit)", () => {

    it("ne jette aucun dé de critique, même avec un score de critique", async () => {
        targeting(makeTarget("t1", "Gobelin", 0));
        stubRolls([{total: 20}]);
        const report = new RollReport();

        const result = await Damage.addCriticalEvasionToDamage(CASTER, 10, {...CHOICE, noCrit: true}, report);

        expect(globalThis.Roll).not.toHaveBeenCalled();
        expect(result[0].critical).toBe(false);
        expect(result[0].value).toBe(10);
        // Un rapport sans critique se lit « aucun critique n'était possible ».
        expect(report.critical ?? null).toBeNull();
    });

    it("sans la case, le même lanceur jette bien son critique", async () => {
        targeting(makeTarget("t1", "Gobelin", 0));
        stubRolls([{total: 20}]);

        const result = await Damage.addCriticalEvasionToDamage(CASTER, 10, CHOICE);

        expect(globalThis.Roll).toHaveBeenCalledTimes(1);
        expect(result[0].critical).toBe(true);
    });
});

describe("Damage — carte au critique assuré (sureCrit)", () => {

    it("réussit sur n'importe quel dé : le seuil est 1", async () => {
        targeting(makeTarget("t1", "Gobelin", 0));
        stubRolls([{total: 1}]);
        const report = new RollReport();

        const result = await Damage.addCriticalEvasionToDamage(CASTER, 10, {...CHOICE, sureCrit: true}, report);

        expect(result[0].critical).toBe(true);
        expect(result[0].value).toBe(20);
        expect(report.critical).toEqual({roll: 1, threshold: 1, hit: true});
    });

    it("vaut aussi pour un lanceur sans aucun score de critique", async () => {
        const dull = {_id: "dull", system: {fq: {attributes: {critical: 0}, bonus: {damage: "", heal: ""}}}};
        targeting(makeTarget("t1", "Gobelin", 0));
        stubRolls([{total: 3}]);

        const result = await Damage.addCriticalEvasionToDamage(dull, 10, {...CHOICE, sureCrit: true});

        expect(result[0].critical).toBe(true);
    });

    it("sans critique l'emporte si les deux cases sont cochées", async () => {
        targeting(makeTarget("t1", "Gobelin", 0));
        stubRolls([{total: 20}]);

        const result = await Damage.addCriticalEvasionToDamage(
            CASTER, 10, {...CHOICE, noCrit: true, sureCrit: true});

        expect(globalThis.Roll).not.toHaveBeenCalled();
        expect(result[0].critical).toBe(false);
    });
});

describe("Damage — carte inesquivable (unavoidable)", () => {

    /** Lanceur sans critique : seul le dé d'esquive pourrait être jeté. */
    const DULL = {_id: "dull", system: {fq: {attributes: {critical: 0}, bonus: {damage: "", heal: ""}}}};

    it("ne jette aucun dé d'esquive, même contre une cible très agile", async () => {
        targeting(makeTarget("t1", "Gobelin", 19));
        stubRolls([{total: 20}]);
        const report = new RollReport();

        const result = await Damage.addCriticalEvasionToDamage(DULL, 10, {...CHOICE, unavoidable: true}, report);

        expect(globalThis.Roll).not.toHaveBeenCalled();
        expect(result[0].evasion).toBe(false);
        expect(result[0].value).toBe(10);
        // La cible figure au rapport, sans jet : l'absence d'esquive se lit.
        expect(report.evasions).toEqual([
            {targetTokenId: "t1", targetName: "Gobelin", roll: null, threshold: null, evaded: false}
        ]);
    });

    it("sans la case, la même cible jette bien son esquive", async () => {
        targeting(makeTarget("t1", "Gobelin", 19));
        stubRolls([{total: 20}]);

        const result = await Damage.addCriticalEvasionToDamage(DULL, 10, CHOICE);

        expect(globalThis.Roll).toHaveBeenCalledTimes(1);
        expect(result[0].evasion).toBe(true);
    });
});

describe("Damage — une cible imposée plusieurs fois", () => {

    /** Lanceur sans critique : seuls les dés d'esquive sont jetés. */
    const DULL = {_id: "dull", system: {fq: {attributes: {critical: 0}, bonus: {damage: "", heal: ""}}}};

    it("est touchée autant de fois, chaque fois avec son propre jet d'esquive", async () => {
        // Un rayon renvoyé qui recroise la même créature : un autre module la
        // nomme deux fois dans les cibles qu'il impose (`AIM_ACTIVITY_HOOK`).
        const goblin = makeTarget("t1", "Gobelin", 4);
        const troll = makeTarget("t2", "Troll", 0);
        stubRolls([{total: 20}, {total: 2}]);
        const report = new RollReport();

        const result = await Damage.addCriticalEvasionToDamage(
            DULL, 10, {...CHOICE, forcedTargets: [goblin, troll, goblin]}, report);

        expect(result.map(entry => entry.targetTokenId)).toEqual(["t1", "t2", "t1"]);
        // Premier coup esquivé (dégâts réduits), second encaissé plein.
        expect(result.map(entry => entry.evasion)).toEqual([true, false, false]);
        expect(result[0].value).toBeLessThan(10);
        expect(result[2].value).toBe(10);
        expect(report.results).toHaveLength(3);
    });
});

describe("Damage — une case n'est cochée que par un vrai booléen", () => {

    it("la chaîne « false » d'un contenu sérialisé ne ferme pas le critique", async () => {
        targeting(makeTarget("t1", "Gobelin", 0));
        stubRolls([{total: 20}]);

        const result = await Damage.addCriticalEvasionToDamage(CASTER, 10, {...CHOICE, noCrit: "false"});

        expect(result[0].critical).toBe(true);
    });
});
