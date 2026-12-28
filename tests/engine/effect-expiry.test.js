import {describe, expect, it} from "vitest";
import EffectExpiry from "../../src/domain/engine/shared/effect-expiry.js";

/**
 * Échéance des effets à tic de début de tour (`src/domain/engine/shared/effect-expiry.js`) :
 * posé sur le combattant dont c'est le tour, un tel effet expire à la fin de ce
 * tour, pour que son dernier tic ait lieu.
 */

const CASTER = {uuid: "Actor.caster"};
const ALLY = {uuid: "Actor.ally"};

/**
 * Un combat lancé, au tour de `actor`.
 *
 * @param {object} actor - L'acteur dont c'est le tour.
 *
 * @returns {object} Le combat.
 */
function combatOf(actor) {
    return {started: true, combatant: {actor}};
}

/**
 * Un soin différé d'un round (Soins expansifs).
 *
 * @param {object} [duration] - La durée de l'effet.
 *
 * @returns {object} Les données de l'effet.
 */
function delayedHeal(duration = {value: 1, units: "rounds"}) {
    return {
        name: "Expansive Healing",
        changes: [{key: "system.fq.bonus.dot", value: "-(6+2*(3))", type: "add", priority: null}],
        duration
    };
}

describe("EffectExpiry.forCarrier", () => {
    it("reconnaît le tic d'un effet recopié d'un objet, dont les changements sont sous system.changes", () => {
        const effect = {
            name: "Regrowth",
            system: {changes: [{key: "system.fq.bonus.dot", value: "-3", type: "add"}]},
            duration: {value: 2, units: "rounds", expiry: null}
        };

        expect(EffectExpiry.forCarrier(effect, CASTER, combatOf(CASTER)).duration)
            .toEqual({value: 2, units: "rounds", expiry: "turnEnd"});
        expect(EffectExpiry.forCarrier(effect, ALLY, combatOf(CASTER))).toBe(effect);
    });

    it("posé sur le combattant dont c'est le tour : expire à la fin de ce tour", () => {
        const effect = delayedHeal();

        const created = EffectExpiry.forCarrier(effect, CASTER, combatOf(CASTER));

        expect(created.duration).toEqual({value: 1, units: "rounds", expiry: "turnEnd"});
        // Les données de la carte ne sont pas touchées : elles servent à chaque cible.
        expect(effect.duration).not.toHaveProperty("expiry");
    });

    it("reconnaît le porteur par son uuid (acteur synthétique d'un jeton non lié)", () => {
        const created = EffectExpiry.forCarrier(delayedHeal(), {uuid: "Actor.caster"}, combatOf(CASTER));

        expect(created.duration.expiry).toBe("turnEnd");
    });

    it("posé sur un autre combattant : l'échéance de Foundry reste", () => {
        const effect = delayedHeal();

        expect(EffectExpiry.forCarrier(effect, ALLY, combatOf(CASTER))).toBe(effect);
    });

    it("hors combat lancé : rien ne change", () => {
        const effect = delayedHeal();

        expect(EffectExpiry.forCarrier(effect, CASTER, null)).toBe(effect);
        expect(EffectExpiry.forCarrier(effect, CASTER, {started: false, combatant: {actor: CASTER}})).toBe(effect);
    });

    it("un effet sans tic de début de tour garde son échéance", () => {
        const effect = {...delayedHeal(), changes: [{key: "system.attributes.ac.bonus", value: 2}]};

        expect(EffectExpiry.forCarrier(effect, CASTER, combatOf(CASTER))).toBe(effect);
    });

    it("sans durée en rounds, ou avec une échéance déjà fixée : rien ne change", () => {
        for (const duration of [null, {value: 2, units: "turns"}, {value: 0, units: "rounds"},
            {value: 1, units: "rounds", expiry: "turnStart"}]) {
            const effect = delayedHeal(duration);

            expect(EffectExpiry.forCarrier(effect, CASTER, combatOf(CASTER))).toBe(effect);
        }
    });
});
