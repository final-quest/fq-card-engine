import {afterEach, beforeEach, describe, expect, it} from "vitest";
import CombatView from "../../src/domain/combat-view.js";

let previousCombat;

beforeEach(() => {
    previousCombat = game.combat;
});

afterEach(() => {
    game.combat = previousCombat;
});

describe("turnActorId — à qui le tour", () => {
    it("l'acteur du combattant courant d'un combat démarré", () => {
        game.combat = {started: true, combatant: {actor: {id: "fox"}}};

        expect(CombatView.turnActorId()).toBe("fox");
    });

    it.each([
        ["pas de combat", undefined],
        ["combat pas encore démarré", {started: false, combatant: {actor: {id: "fox"}}}],
        ["combat sans combattant courant", {started: true, combatant: null}],
        ["combattant sans acteur", {started: true, combatant: {actor: null}}]
    ])("%s : personne", (_label, combat) => {
        game.combat = combat;

        expect(CombatView.turnActorId()).toBeNull();
    });

    it("lit le combat donné plutôt que celui que l'utilisateur regarde", () => {
        game.combat = {started: true, combatant: {actor: {id: "fox"}}};

        expect(CombatView.turnActorId({started: true, combatant: {actor: {id: "cat"}}})).toBe("cat");
    });
});

describe("fighters — qui est engagé dans le combat", () => {
    const fox = {id: "fox"}, cat = {id: "cat"};

    it("les acteurs des combattants d'un combat démarré, par identifiant", () => {
        game.combat = {started: true, combatants: [{actor: fox}, {actor: cat}]};

        expect([...CombatView.fighters()]).toEqual([["fox", fox], ["cat", cat]]);
    });

    it("un acteur qui tient plusieurs jetons n'y figure qu'une fois, un combattant sans acteur pas du tout", () => {
        const combat = {started: true, combatants: [{actor: fox}, {actor: fox}, {actor: null}, {}, null]};

        expect([...CombatView.fighters(combat).keys()]).toEqual(["fox"]);
    });

    it("combat démarré sans combattant : personne, mais c'est un combat", () => {
        expect(CombatView.fighters({started: true}).size).toBe(0);
    });

    it.each([
        ["pas de combat", undefined],
        ["combat pas encore démarré", {started: false, combatants: [{actor: fox}]}]
    ])("%s : rien", (_label, combat) => {
        game.combat = combat;

        expect(CombatView.fighters()).toBeNull();
    });
});
