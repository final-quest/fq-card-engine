import {beforeEach, describe, expect, it, vi} from "vitest";
import SummonedCreature from "../../src/domain/engine/shared/summoned-creature.js";
import Minion from "../../src/domain/engine/shared/minion.js";

vi.mock("../../src/hook/integration/socketlib.hook.js", () => ({
    default: {},
    socket: {executeAsGM: vi.fn()}
}));

/**
 * Créatures invoquées par une activité d'invocation de dnd5e : elles entrent
 * dans le combat de leur invocateur, juste après lui, et quittent la scène à la
 * fin de ce combat. Hors combat, rien n'est marqué et rien ne change.
 */

const MODULE = "fq-card-engine";

/**
 * Un combat et ses combattants, avec la création de combattants espionnée.
 *
 * @param {string}   id          - L'id du combat.
 * @param {object[]} combatants  - Les combattants (`tokenId`, `initiative`).
 *
 * @returns {object} Le combat.
 */
function makeCombat(id, combatants) {
    return {id, combatants, scene: {id: "sceneId"}, createEmbeddedDocuments: vi.fn().mockResolvedValue([])};
}

/**
 * Un jeton invoqué, tel que `createToken` le remet.
 *
 * @param {object} [stamp] - La marque d'invocation (aucune : un jeton ordinaire).
 * @param {object} [extra] - Les champs supplémentaires du jeton.
 *
 * @returns {object} Le jeton.
 */
function summonedToken(stamp, extra = {}) {
    return {
        id: "ghoulTokenId",
        actorId: "ghoulActorId",
        parent: {id: "sceneId"},
        flags: stamp ? {[MODULE]: {summoned: stamp}} : {},
        ...extra
    };
}

/**
 * L'activité d'invocation d'un PNJ non lié : son acteur porte son jeton.
 *
 * @param {string} tokenId - L'id du jeton de l'invocateur.
 *
 * @returns {object} L'activité.
 */
function activityOf(tokenId) {
    return {actor: {token: {id: tokenId}}};
}

beforeEach(() => {
    globalThis.FqCardEngineModule = {moduleName: MODULE};
    game.combat = null;
    game.combats = new Map();
});

describe("SummonedCreature.stamp", () => {
    it("marque le jeton avec le combat de l'invocateur et le jeton qui invoque", () => {
        const combat = makeCombat("fightId", [{tokenId: "necroTokenId", initiative: 14}]);
        game.combat = combat;
        const tokenData = {name: "Goule", flags: {dnd5e: {kept: true}}};

        expect(SummonedCreature.stamp(tokenData, activityOf("necroTokenId"))).toBe(true);

        expect(tokenData.flags[MODULE]).toEqual({summoned: {combatId: "fightId", summonerTokenId: "necroTokenId"}});
        expect(tokenData.flags.dnd5e).toEqual({kept: true});
    });

    it("garde les autres flags du module déjà portés par le jeton", () => {
        game.combat = makeCombat("fightId", [{tokenId: "necroTokenId", initiative: 14}]);
        const tokenData = {flags: {[MODULE]: {other: 1}}};

        SummonedCreature.stamp(tokenData, activityOf("necroTokenId"));

        expect(tokenData.flags[MODULE].other).toBe(1);
        expect(tokenData.flags[MODULE].summoned.combatId).toBe("fightId");
    });

    it("ne marque rien hors combat : l'invocation reste celle de dnd5e", () => {
        const tokenData = {name: "Goule"};

        expect(SummonedCreature.stamp(tokenData, activityOf("necroTokenId"))).toBe(false);
        expect(tokenData.flags).toBeUndefined();
    });

    it("ne marque rien quand l'invocateur ne figure pas dans le combat affiché", () => {
        game.combat = makeCombat("fightId", [{tokenId: "someoneElse", initiative: 9}]);
        const tokenData = {};

        expect(SummonedCreature.stamp(tokenData, activityOf("necroTokenId"))).toBe(false);
        expect(tokenData.flags).toBeUndefined();
    });

    it("trouve le combat de l'invocateur même quand le MJ en affiche un autre", () => {
        game.combat = makeCombat("shownId", [{tokenId: "someoneElse", initiative: 9}]);
        const elsewhere = makeCombat("elsewhereId", [{tokenId: "necroTokenId", initiative: 11}]);
        game.combats = new Map([["shownId", game.combat], ["elsewhereId", elsewhere]]);
        // `game.combats` s'itère sur ses documents, comme une collection de Foundry.
        game.combats[Symbol.iterator] = function* iterate() {
            yield* this.values();
        };
        const tokenData = {};

        SummonedCreature.stamp(tokenData, activityOf("necroTokenId"));

        expect(tokenData.flags[MODULE].summoned.combatId).toBe("elsewhereId");
    });

    it("lit le jeton actif d'un personnage lié, qui n'en porte pas sur son acteur", () => {
        game.combat = makeCombat("fightId", [{tokenId: "heroTokenId", initiative: 18}]);
        const activity = {actor: {token: null, getActiveTokens: () => [{document: {id: "heroTokenId"}}]}};
        const tokenData = {};

        SummonedCreature.stamp(tokenData, activity);

        expect(tokenData.flags[MODULE].summoned.summonerTokenId).toBe("heroTokenId");
    });
});

describe("SummonedCreature.stampFrom", () => {
    it("marque un jeton créé sans activité : c'est le jeton donné qui le fait venir", () => {
        game.combat = makeCombat("fightId", [{tokenId: "oozeTokenId"}]);
        const tokenData = {name: "Double"};

        expect(SummonedCreature.stampFrom(tokenData, {id: "oozeTokenId"})).toBe(true);

        expect(tokenData.flags[MODULE].summoned).toEqual({combatId: "fightId", summonerTokenId: "oozeTokenId"});
    });

    it("note la demande d'entrer avant celui qui la fait venir", () => {
        game.combat = makeCombat("fightId", [{tokenId: "oozeTokenId"}]);
        const tokenData = {};

        SummonedCreature.stampFrom(tokenData, {id: "oozeTokenId"}, {before: true});

        expect(tokenData.flags[MODULE].summoned)
            .toEqual({combatId: "fightId", summonerTokenId: "oozeTokenId", before: true});
    });

    it("remplace la marque d'une copie de créature invoquée, sans toucher aux autres flags", () => {
        game.combat = makeCombat("fightId", [{tokenId: "copyTokenId"}]);
        const tokenData = {flags: {[MODULE]: {
            other: 1, summoned: {combatId: "fightId", summonerTokenId: "oozeTokenId", before: true}
        }}};

        SummonedCreature.stampFrom(tokenData, {id: "copyTokenId"});

        expect(tokenData.flags[MODULE]).toEqual({other: 1, summoned: {combatId: "fightId", summonerTokenId: "copyTokenId"}});
    });

    it("ne marque rien hors combat, ni sans jeton", () => {
        const tokenData = {};

        expect(SummonedCreature.stampFrom(tokenData, {id: "oozeTokenId"})).toBe(false);
        expect(SummonedCreature.stampFrom(tokenData, undefined)).toBe(false);
        expect(tokenData.flags).toBeUndefined();
    });
});

describe("SummonedCreature.enrol", () => {
    it("inscrit juste AVANT celui qui la fait venir une créature dont la marque le demande", async () => {
        const combat = makeCombat("fightId", [
            {tokenId: "heroTokenId", initiative: 19},
            {tokenId: "oozeTokenId", initiative: 14}
        ]);
        game.combats = new Map([["fightId", combat]]);
        const token = summonedToken({combatId: "fightId", summonerTokenId: "oozeTokenId", before: true});

        expect(await SummonedCreature.enrol(token)).toBe(true);

        expect(combat.createEmbeddedDocuments).toHaveBeenCalledWith("Combatant", [
            expect.objectContaining({tokenId: "ghoulTokenId", initiative: 14 + Minion.SUMMON_INITIATIVE_STEP})
        ]);
    });

    it("inscrit la créature au combat, juste après son invocateur", async () => {
        const combat = makeCombat("fightId", [
            {tokenId: "heroTokenId", initiative: 19},
            {tokenId: "necroTokenId", initiative: 14}
        ]);
        game.combats = new Map([["fightId", combat]]);
        const token = summonedToken({combatId: "fightId", summonerTokenId: "necroTokenId"});

        expect(await SummonedCreature.enrol(token)).toBe(true);

        expect(combat.createEmbeddedDocuments).toHaveBeenCalledWith("Combatant", [{
            tokenId: "ghoulTokenId",
            sceneId: "sceneId",
            actorId: "ghoulActorId",
            hidden: false,
            initiative: 14 - Minion.SUMMON_INITIATIVE_STEP
        }]);
    });

    it("distingue deux PNJ nés de la même fiche : c'est le jeton qui dit lequel invoque", async () => {
        const combat = makeCombat("fightId", [
            {tokenId: "necroOne", actorId: "sameActor", initiative: 20},
            {tokenId: "necroTwo", actorId: "sameActor", initiative: 6}
        ]);
        game.combats = new Map([["fightId", combat]]);

        await SummonedCreature.enrol(summonedToken({combatId: "fightId", summonerTokenId: "necroTwo"}));

        expect(combat.createEmbeddedDocuments.mock.calls[0][1][0].initiative).toBe(6 - Minion.SUMMON_INITIATIVE_STEP);
    });

    it("laisse l'initiative à jeter quand l'invocateur n'a pas encore la sienne", async () => {
        const combat = makeCombat("fightId", [{tokenId: "necroTokenId", initiative: null}]);
        game.combats = new Map([["fightId", combat]]);

        await SummonedCreature.enrol(summonedToken({combatId: "fightId", summonerTokenId: "necroTokenId"}));

        expect(combat.createEmbeddedDocuments.mock.calls[0][1][0].initiative).toBeNull();
    });

    it("garde caché le combattant d'un jeton caché", async () => {
        const combat = makeCombat("fightId", [{tokenId: "necroTokenId", initiative: 14}]);
        game.combats = new Map([["fightId", combat]]);
        const token = summonedToken({combatId: "fightId", summonerTokenId: "necroTokenId"}, {hidden: true});

        await SummonedCreature.enrol(token);

        expect(combat.createEmbeddedDocuments.mock.calls[0][1][0].hidden).toBe(true);
    });

    it("n'inscrit rien pour un jeton sans marque", async () => {
        const combat = makeCombat("fightId", [{tokenId: "necroTokenId", initiative: 14}]);
        game.combats = new Map([["fightId", combat]]);

        expect(await SummonedCreature.enrol(summonedToken(null))).toBe(false);
        expect(combat.createEmbeddedDocuments).not.toHaveBeenCalled();
    });

    it("n'inscrit rien quand le combat a disparu", async () => {
        expect(await SummonedCreature.enrol(summonedToken({combatId: "gone", summonerTokenId: "necroTokenId"}))).toBe(false);
    });

    it("refuse une marque dont l'invocateur ne figure pas dans le combat", async () => {
        const combat = makeCombat("fightId", [{tokenId: "heroTokenId", initiative: 19}]);
        game.combats = new Map([["fightId", combat]]);

        expect(await SummonedCreature.enrol(summonedToken({combatId: "fightId", summonerTokenId: "stranger"}))).toBe(false);
        expect(combat.createEmbeddedDocuments).not.toHaveBeenCalled();
    });

    it("n'inscrit pas deux fois le même jeton", async () => {
        const combat = makeCombat("fightId", [
            {tokenId: "necroTokenId", initiative: 14},
            {tokenId: "ghoulTokenId", initiative: 13.99}
        ]);
        game.combats = new Map([["fightId", combat]]);

        expect(await SummonedCreature.enrol(summonedToken({combatId: "fightId", summonerTokenId: "necroTokenId"}))).toBe(false);
        expect(combat.createEmbeddedDocuments).not.toHaveBeenCalled();
    });
});

describe("SummonedCreature.dismissAll", () => {
    /**
     * Une scène et ses jetons, avec la suppression espionnée.
     *
     * @param {object[]} tokens - Les jetons de la scène.
     *
     * @returns {object} La scène.
     */
    function makeScene(tokens) {
        return {tokens, deleteEmbeddedDocuments: vi.fn().mockResolvedValue([])};
    }

    it("retire les créatures invoquées pendant ce combat, et elles seules", async () => {
        const scene = makeScene([
            summonedToken({combatId: "fightId", summonerTokenId: "necroTokenId"}, {id: "ghoulOne"}),
            summonedToken({combatId: "fightId", summonerTokenId: "necroTokenId"}, {id: "ghoulTwo"}),
            summonedToken({combatId: "otherFight", summonerTokenId: "necroTokenId"}, {id: "elsewhere"}),
            summonedToken(null, {id: "necroTokenId"})
        ]);
        game.scenes = [scene];

        expect(await SummonedCreature.dismissAll({id: "fightId"})).toBe(2);

        expect(scene.deleteEmbeddedDocuments).toHaveBeenCalledWith("Token", ["ghoulOne", "ghoulTwo"]);
    });

    it("parcourt toutes les scènes, pas seulement celle que le MJ affiche", async () => {
        const shown = makeScene([summonedToken(null, {id: "plain"})]);
        const other = makeScene([summonedToken({combatId: "fightId", summonerTokenId: "necroTokenId"}, {id: "ghoul"})]);
        game.scenes = [shown, other];

        expect(await SummonedCreature.dismissAll({id: "fightId"})).toBe(1);

        expect(shown.deleteEmbeddedDocuments).not.toHaveBeenCalled();
        expect(other.deleteEmbeddedDocuments).toHaveBeenCalledWith("Token", ["ghoul"]);
    });

    it("ne touche à rien sans combat", async () => {
        const scene = makeScene([summonedToken({combatId: "fightId", summonerTokenId: "necroTokenId"})]);
        game.scenes = [scene];

        expect(await SummonedCreature.dismissAll(undefined)).toBe(0);
        expect(scene.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    });
});

describe("Minion.initiativeBefore", () => {
    it("place la créature juste au-dessus du combattant donné", () => {
        expect(Minion.initiativeBefore({initiative: 12})).toBe(12 + Minion.SUMMON_INITIATIVE_STEP);
    });

    it("ne déduit rien sans combattant ou sans initiative jetée", () => {
        expect(Minion.initiativeBefore(undefined)).toBeNull();
        expect(Minion.initiativeBefore({initiative: null})).toBeNull();
    });
});

describe("Minion.initiativeAfter", () => {
    it("place la créature juste sous le combattant donné", () => {
        expect(Minion.initiativeAfter({initiative: 12})).toBe(12 - Minion.SUMMON_INITIATIVE_STEP);
    });

    it("ne déduit rien sans combattant ou sans initiative jetée", () => {
        expect(Minion.initiativeAfter(undefined)).toBeNull();
        expect(Minion.initiativeAfter({initiative: null})).toBeNull();
    });
});
