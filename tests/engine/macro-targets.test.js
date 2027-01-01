import {afterEach, beforeEach, describe, expect, it} from "vitest";
import MacroTargets from "../../src/domain/engine/shared/macro-targets.js";

/**
 * Cibles d'une macro d'effet (`src/domain/engine/shared/macro-targets.js`) :
 * celui qui pose un effet à macro y inscrit ses cibles, et la macro les y lit,
 * au lieu de deviner l'utilisateur qui joue d'après son personnage attitré.
 */

const SCOPE = "fq-card-engine";
const MACRO_CHANGE = {key: "macro.execute", value: "Charge", type: "custom"};

/**
 * Un jeton posé sur la scène, tel que le ciblage le rend.
 *
 * @param {string} id - L'id du jeton.
 *
 * @returns {object} Le jeton (placeable) et son document.
 */
function placeable(id) {
    const token = {id, document: {id, uuid: `Scene.s.Token.${id}`}};
    token.document.object = token;
    return token;
}

/**
 * Publie des jetons comme Foundry le fait : retrouvables par leur uuid.
 *
 * @param {object[]} tokens - Les jetons de la scène.
 *
 * @returns {void}
 */
function mountScene(tokens) {
    const byUuid = new Map(tokens.map(token => [token.document.uuid, token.document]));
    globalThis.fromUuidSync = uuid => byUuid.get(uuid) ?? null;
}

let savedFromUuidSync;
let savedUsers;
let savedUser;

beforeEach(() => {
    savedFromUuidSync = globalThis.fromUuidSync;
    savedUsers = game.users;
    savedUser = game.user;
});

afterEach(() => {
    globalThis.fromUuidSync = savedFromUuidSync;
    game.users = savedUsers;
    game.user = savedUser;
});

describe("MacroTargets.stamp", () => {
    it("inscrit la référence complète des cibles sur un effet qui lance une macro", () => {
        const effect = {name: "Charge Bonus", changes: [MACRO_CHANGE]};

        MacroTargets.stamp(effect, [placeable("t1"), placeable("t2")]);

        expect(effect.flags[SCOPE].targets).toEqual(["Scene.s.Token.t1", "Scene.s.Token.t2"]);
    });

    it("lit aussi les changements rangés sous `system`, comme ceux des objets", () => {
        const effect = {name: "Rush", system: {changes: [MACRO_CHANGE]}};

        MacroTargets.stamp(effect, [placeable("t1")]);

        expect(effect.flags[SCOPE].targets).toEqual(["Scene.s.Token.t1"]);
    });

    it("garde les flags que l'effet porte déjà", () => {
        const effect = {
            changes: [MACRO_CHANGE],
            flags: {dae: {macroRepeat: "none"}, [SCOPE]: {casterId: "monk"}}
        };

        MacroTargets.stamp(effect, [placeable("t1")]);

        expect(effect.flags.dae).toEqual({macroRepeat: "none"});
        expect(effect.flags[SCOPE]).toEqual({casterId: "monk", targets: ["Scene.s.Token.t1"]});
    });

    it("inscrit une liste vide quand rien n'est visé : la macro n'a pas à le supposer", () => {
        const effect = {changes: [MACRO_CHANGE]};

        MacroTargets.stamp(effect, []);

        expect(effect.flags[SCOPE].targets).toEqual([]);
    });

    it("laisse tel quel un effet sans macro", () => {
        const effect = {changes: [{key: "system.fq.bonus.damage", value: "+2", type: "add"}]};

        MacroTargets.stamp(effect, [placeable("t1")]);

        expect(effect.flags).toBeUndefined();
    });
});

describe("MacroTargets.zoneOf", () => {
    const ZONE = {type: "line", x: 150, y: 50, endX: 850, endY: 50};

    it("rend la zone inscrite avec les cibles sur un effet qui lance une macro", () => {
        const effect = {changes: [MACRO_CHANGE]};

        MacroTargets.stamp(effect, [], ZONE);

        expect(MacroTargets.zoneOf({efData: effect})).toEqual(ZONE);
        expect(effect.flags[SCOPE].targets).toEqual([]);
    });

    it("ne rend rien pour une carte qui ne pose pas de zone", () => {
        const effect = {changes: [MACRO_CHANGE]};

        MacroTargets.stamp(effect, [placeable("t1")]);

        expect(MacroTargets.zoneOf({efData: effect})).toBeNull();
        expect(effect.flags[SCOPE]).not.toHaveProperty("zone");
    });
});

describe("MacroTargets.of", () => {
    it("rend les jetons inscrits sur l'effet, sans regarder qui joue", () => {
        const target = placeable("t1");
        mountScene([target]);
        // Personne n'a le lanceur pour personnage attitré : un MJ le joue.
        game.users = [{character: null, targets: new Set()}];
        const effect = {changes: [MACRO_CHANGE]};
        MacroTargets.stamp(effect, [target]);

        expect(MacroTargets.of({actorId: "monk", efData: effect})).toEqual([target]);
    });

    it("écarte un jeton qui n'existe plus ou que ce client n'affiche pas", () => {
        const shown = placeable("t1");
        const elsewhere = placeable("t2");
        elsewhere.document.object = null;
        mountScene([shown, elsewhere]);
        const efData = {flags: {[SCOPE]: {targets: ["Scene.s.Token.t1", "Scene.s.Token.t2", "Scene.s.Token.gone"]}}};

        expect(MacroTargets.of({efData})).toEqual([shown]);
    });

    it("ne suppose aucune cible quand l'effet dit n'en viser aucune", () => {
        const stray = placeable("t9");
        game.users = [{character: {id: "monk"}, targets: new Set([stray])}];
        const efData = {flags: {[SCOPE]: {targets: []}}};

        expect(MacroTargets.of({actorId: "monk", efData})).toEqual([]);
    });

    it("effet posé hors du moteur : les cibles de l'utilisateur dont le porteur est le personnage", () => {
        const target = placeable("t1");
        game.users = [
            {character: {id: "other"}, targets: new Set([placeable("t7")])},
            {character: {id: "monk"}, targets: new Set([target])}
        ];

        expect(MacroTargets.of({actorId: "monk", efData: {flags: {}}})).toEqual([target]);
    });

    it("effet posé hors du moteur, porteur sans utilisateur attitré : celles de l'utilisateur courant", () => {
        const target = placeable("t1");
        game.users = [{character: null, targets: new Set()}];
        game.user = {targets: new Set([target])};

        expect(MacroTargets.of({actorId: "monk"})).toEqual([target]);
    });
});
