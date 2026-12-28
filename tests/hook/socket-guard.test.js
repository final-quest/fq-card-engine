import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import SocketGuard from "../../src/hook/integration/socket-guard.js";

/**
 * Le contrôle de qui demande une action exécutée chez un autre client.
 *
 * La table mise en scène : Alice mène Amseht sur la scène du combat, et son
 * sbire le Squelette ; Bob mène Pakhur sur une AUTRE scène ; le Gobelin est au
 * MJ. Le demandeur est celui que socketlib atteste (`this.socketdata.userId`).
 */

const MODULE = "fq-card-engine";

const USERS = {
    gm: {id: "gm", name: "MJ", isGM: true},
    alice: {id: "alice", name: "Alice", isGM: false},
    bob: {id: "bob", name: "Bob", isGM: false}
};

/**
 * Un acteur possédé par certains utilisateurs.
 *
 * @param {string}   id     - Son id.
 * @param {string[]} owners - Les ids de ses propriétaires.
 * @param {object}   [flags] - Ses estampilles de module.
 *
 * @returns {object} L'acteur.
 */
function actor(id, owners, flags = {}) {
    return {
        id,
        flags: {[MODULE]: flags},
        testUserPermission: (user, level) => level === "OWNER" && owners.includes(user?.id)
    };
}

let documents;
let scenes;
let stacks;
// L'horloge des avertissements : chaque test commence une heure après le
// précédent, hors du délai qui retient un avertissement répété.
let clock = 0;

/**
 * Appelle une action sous contrôle comme le fait socketlib : le demandeur est
 * lié au `this` de l'action.
 *
 * @param {string}   name    - Le nom de l'action.
 * @param {?string}  userId  - L'id attesté du demandeur.
 * @param {Array}    args    - Les paramètres de la demande.
 * @param {Function} [handler] - L'action.
 *
 * @returns {{result: *, handler: Function}} Ce que reçoit le demandeur, et l'action.
 */
function request(name, userId, args, handler = vi.fn(() => "fait")) {
    const guarded = SocketGuard.guard(name, handler);
    const result = guarded.call(userId === undefined ? {} : {socketdata: {userId}}, ...args);
    return {result, handler};
}

beforeEach(() => {
    const amseht = actor("amseht", ["alice"]);
    const pakhur = actor("pakhur", ["bob"]);
    const goblin = actor("goblin", []);
    const skeleton = actor("skeleton", ["alice"], {summonerId: "amseht"});
    const familiar = actor("familiar", ["bob"], {summonerId: "pakhur"});

    const fight = {id: "fight", tokens: []};
    const elsewhere = {id: "elsewhere", tokens: []};
    const place = (scene, id, tokenActor) => {
        const token = {id, uuid: `Scene.${scene.id}.Token.${id}`, actor: tokenActor, parent: scene};
        scene.tokens.push(token);
        return token;
    };
    documents = {
        "Actor.amseht": amseht,
        "Actor.pakhur": pakhur,
        "Actor.goblin": goblin,
        "Actor.skeleton": skeleton,
        "Actor.familiar": familiar
    };
    for (const token of [
        place(fight, "tAmseht", amseht),
        place(fight, "tGoblin", goblin),
        place(fight, "tSkeleton", skeleton),
        place(elsewhere, "tPakhur", pakhur),
        place(elsewhere, "tFamiliar", familiar),
        place(elsewhere, "tGoblin2", goblin)
    ]) {
        documents[token.uuid] = token;
    }
    scenes = {fight, elsewhere};
    stacks = {
        handAmseht: {system: {fq: {type: "HAND", owner: "amseht"}}},
        deckAmseht: {system: {fq: {type: "DECK", owner: "amseht"}}},
        handPakhur: {system: {fq: {type: "HAND", owner: "pakhur"}}},
        deckPakhur: {system: {fq: {type: "DECK", owner: "pakhur"}}},
        orphan: {system: {fq: {type: "DECK"}}}
    };

    // Une carte dans chaque main : c'est sa main qui dit à qui elle est.
    documents[RIPOSTE] = {uuid: RIPOSTE, parent: stacks.handAmseht};
    documents[PARADE] = {uuid: PARADE, parent: stacks.handPakhur};
    documents[STRAY] = {uuid: STRAY, parent: stacks.orphan};

    globalThis.FqCardEngineModule = {moduleName: MODULE};
    globalThis.fromUuidSync = uuid => documents[uuid];
    game.users.get = id => USERS[id];
    game.scenes = {get: id => scenes[id]};
    game.cards = {get: id => stacks[id]};
    // Ce client est celui du MJ : c'est lui qui reçoit les demandes.
    game.user = USERS.gm;
    game.userId = "gm";
    clock += 3600000;
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
    globalThis.FqCardEngineModule = undefined;
    game.userId = undefined;
    vi.restoreAllMocks();
});

const GOBLIN = "Scene.fight.Token.tGoblin";
const AMSEHT = "Scene.fight.Token.tAmseht";
const SKELETON = "Scene.fight.Token.tSkeleton";
const PAKHUR = "Scene.elsewhere.Token.tPakhur";
const FAMILIAR = "Scene.elsewhere.Token.tFamiliar";
const GONE = "Scene.fight.Token.gone";
const RIPOSTE = "Cards.handAmseht.Card.riposte";
const PARADE = "Cards.handPakhur.Card.parade";
const STRAY = "Cards.orphan.Card.stray";
const DISCARDED = "Cards.handAmseht.Card.gone";

describe("SocketGuard — l'enveloppe", () => {
    it("refuse d'envelopper une action qui n'a pas de règle", () => {
        expect(() => SocketGuard.guard("actionInconnue", () => {})).toThrow(/actionInconnue/);
    });

    it("exécute l'action d'un demandeur qui y a droit, avec ses paramètres et son contexte", () => {
        const seen = [];
        const handler = vi.fn(function (...args) {
            seen.push(this, args);
            return "fait";
        });
        const context = {socketdata: {userId: "alice"}};

        const result = SocketGuard.guard("applyActorHpModification", handler).call(context, GOBLIN, 4, "damageFQ");

        expect(result).toBe("fait");
        expect(seen).toEqual([context, [GOBLIN, 4, "damageFQ"]]);
    });

    it("rend la promesse d'une action asynchrone", async () => {
        const {result} = request("updateDeckForActor", "alice", ["amseht"], vi.fn(async () => "reconstruit"));

        await expect(result).resolves.toBe("reconstruit");
    });

    it("laisse tout faire au MJ, même ce qu'une règle refuserait à un joueur", () => {
        const {result, handler} = request("deleteDeckForActor", "gm", ["pakhur"]);

        expect(result).toBe("fait");
        expect(handler).toHaveBeenCalledWith("pakhur");
    });

    it.each([
        ["un demandeur que socketlib n'atteste pas", undefined],
        ["un utilisateur inconnu", "nobody"]
    ])("refuse %s, même pour une action ouverte à tous", (_label, userId) => {
        const {result, handler} = request("showResultWindow", userId, [{}]);

        expect(result).toBeUndefined();
        expect(handler).not.toHaveBeenCalled();
    });

    it("refuse quand la règle ne sait pas lire les paramètres", () => {
        const {result, handler} = request("consumeAttackEffects", "alice", [AMSEHT, 5]);

        expect(result).toBeUndefined();
        expect(handler).not.toHaveBeenCalled();
        expect(console.error).toHaveBeenCalledWith(expect.stringContaining("consumeAttackEffects"), expect.any(Error));
    });

    it("ne contrôle pas ce qu'un joueur lance chez lui : il n'y emprunte les droits de personne", () => {
        // Le client d'Alice : sa propre demande passe, celle de Bob reste sous règle.
        game.user = USERS.alice;
        game.userId = "alice";

        expect(request("drawCard", "alice", ["handAmseht", "deckPakhur", 1]).handler).toHaveBeenCalled();
        expect(request("drawCard", "bob", ["handAmseht", "deckPakhur", 1]).handler).not.toHaveBeenCalled();
    });

    it("lit le demandeur sur l'attestation de socketlib, jamais dans les paramètres", () => {
        // Bob se fait passer pour Alice dans ce qu'il envoie : seul compte l'id attesté.
        const {handler} = request("updateDeckForActor", "bob", ["amseht", {userId: "alice"}]);

        expect(handler).not.toHaveBeenCalled();
    });
});

describe("SocketGuard — les règles", () => {
    /**
     * Chaque ligne : l'action, le demandeur, les paramètres, et si elle passe.
     */
    it.each([
        // Toucher un jeton : il faut mener un jeton sur sa scène.
        ["applyActorHpModification", "alice", [GOBLIN, 4, "damageFQ"], true],
        ["applyActorHpModification", "bob", [GOBLIN, 4, "damageFQ"], false],
        ["applyActorHpModification", "alice", [PAKHUR, 4, "damageFQ"], false],
        ["applyActorHpModification", "alice", [GONE, 4, "damageFQ"], true],
        ["applyActorHpModification", "alice", [null, 4, "damageFQ"], true],
        ["addEffectForTarget", "alice", [{name: "Brûlure"}, GOBLIN], true],
        ["addEffectForTarget", "bob", [{name: "Brûlure"}, GOBLIN], false],
        ["removeEffectForTarget", "alice", [GOBLIN, "effectId"], true],
        ["removeEffectForTarget", "bob", [AMSEHT, "effectId"], false],
        ["consumeAttackEffects", "alice", [AMSEHT, [GOBLIN], [SKELETON]], true],
        ["consumeAttackEffects", "alice", [AMSEHT], true],
        ["consumeAttackEffects", "alice", [AMSEHT, [GOBLIN], [PAKHUR]], false],
        ["consumeAttackEffects", "bob", [AMSEHT, [GOBLIN], []], false],
        ["blinkToken", "alice", [GOBLIN, 200, 2], true],
        ["blinkToken", "bob", [GOBLIN, 200, 2], false],
        ["vanishToken", "bob", [FAMILIAR], true],
        ["vanishToken", "bob", [GOBLIN], false],
        ["createZoneWalls", "alice", [{sceneId: "fight", walls: [[0, 0, 1, 1]]}], true],
        ["createZoneWalls", "alice", [{sceneId: "elsewhere", walls: [[0, 0, 1, 1]]}], false],
        ["createZoneWalls", "alice", [{sceneId: "nowhere", walls: [[0, 0, 1, 1]]}], false],
        ["createZoneWalls", "alice", [], false],
        // Une carte réactive qui se déclenche : la sienne, au-dessus de son propre jeton.
        ["revealReactiveCard", "alice", [{token: AMSEHT, card: RIPOSTE}], true],
        ["revealReactiveCard", "bob", [{token: PAKHUR, card: PARADE}], true],
        ["revealReactiveCard", "bob", [{token: AMSEHT, card: RIPOSTE}], false],
        ["revealReactiveCard", "bob", [{token: PAKHUR, card: RIPOSTE}], false],
        ["revealReactiveCard", "alice", [{token: AMSEHT, card: PARADE}], false],
        ["revealReactiveCard", "alice", [{token: AMSEHT, card: STRAY}], false],
        ["revealReactiveCard", "alice", [{token: GOBLIN, card: RIPOSTE}], false],
        // Un jeton ou une carte déjà partis : plus rien à montrer, rien à refuser.
        ["revealReactiveCard", "bob", [{token: GONE, card: RIPOSTE}], true],
        ["revealReactiveCard", "bob", [{token: AMSEHT, card: DISCARDED}], true],
        ["revealReactiveCard", "bob", [{token: AMSEHT, card: {uuid: RIPOSTE}}], true],
        ["revealReactiveCard", "bob", [], true],
        // Les jeux et le journal d'un personnage : il faut le posséder.
        ["drawCard", "alice", ["handAmseht", "deckAmseht", 2], true],
        ["drawCard", "bob", ["handAmseht", "deckAmseht", 2], false],
        ["drawCard", "bob", ["handPakhur", "deckAmseht", 2], false],
        ["drawCard", "alice", ["orphan", "orphan", 2], false],
        ["drawCard", "alice", ["missing", "deckAmseht", 2], false],
        ["passCards", "bob", ["handPakhur", "deckPakhur", ["c1"]], true],
        ["passCards", "bob", ["handPakhur", "deckAmseht", ["c1"]], false],
        ["updateDeckForActor", "alice", ["amseht"], true],
        ["updateDeckForActor", "bob", ["amseht"], false],
        ["updateDeckForActor", "alice", ["missing"], false],
        ["deleteDeckForActor", "alice", ["amseht"], true],
        ["deleteDeckForActor", "bob", ["amseht"], false],
        ["deckRebuilt", "bob", ["pakhur"], true],
        ["deckRebuilt", "bob", ["amseht"], false],
        ["logCardPlayed", "alice", [[], {}, "amseht", ["goblin"]], true],
        ["logCardPlayed", "bob", [[], {}, "amseht", ["goblin"]], false],
        ["logCardsDiscarded", "alice", ["amseht", ["Frappe"], "manual"], true],
        ["logCardsDiscarded", "bob", ["amseht", ["Frappe"], "manual"], false],
        ["logCardsDiscarded", "alice", [null, ["Frappe"], "manual"], false],
        // Les sbires : on n'invoque que pour son personnage, on ne retire que les siens.
        ["createActorFromData", "alice", [{flags: {[MODULE]: {summonerId: "amseht"}}}, "amseht"], true],
        ["createActorFromData", "bob", [{flags: {[MODULE]: {summonerId: "amseht"}}}, "amseht"], false],
        ["createActorFromData", "alice", [{flags: {[MODULE]: {summonerId: "pakhur"}}}, "amseht"], false],
        ["createActorFromData", "alice", [{name: "Dragon"}, "amseht"], false],
        ["createActorFromData", "alice", [{flags: {[MODULE]: {}}}, undefined], false],
        ["deleteToken", "alice", [SKELETON], true],
        ["deleteToken", "bob", [SKELETON], false],
        ["deleteToken", "alice", [GOBLIN], false],
        ["deleteToken", "alice", [AMSEHT], false],
        ["deleteToken", "alice", [GONE], true],
        // Un dossier du serveur ne se lit que s'il est celui des sons du module.
        ["getRandomFileFromFolder", "bob", ["modules/fq-card-engine/sounds/heal"], true],
        ["getRandomFileFromFolder", "bob", ["worlds/ma-campagne/secrets"], false],
        ["getRandomFileFromFolder", "bob", ["modules/fq-card-engine/sounds/../../../worlds"], false],
        ["getRandomFileFromFolder", "bob", [{path: "modules/fq-card-engine/sounds/heal"}], false],
        // Ouvert à tout joueur connu.
        ["createTempFold", "bob", [], true],
        ["createMacroFromCompendium", "bob", ["FqFireball"], true],
        ["deckShuffledAlert", "bob", ["bob", "Pakhur", 1], true],
        ["showResultWindow", "bob", [{title: "Frappe"}], true]
    ])("%s demandée par %s avec %j : %s", (name, userId, args, allowed) => {
        const {handler} = request(name, userId, args);

        expect(handler).toHaveBeenCalledTimes(allowed ? 1 : 0);
    });

    it("donne une règle à chaque action, et rien qu'une fonction pour la lire", () => {
        for (const rule of Object.values(SocketGuard.RULES)) {
            expect(rule.allows).toBeTypeOf("function");
        }
    });

    it("rend à une demande refusée la valeur neutre que l'appelant sait lire", () => {
        expect(request("getRandomFileFromFolder", "bob", ["worlds"]).result).toBeNull();
        expect(request("createZoneWalls", "bob", [{sceneId: "fight", walls: [[0, 0, 1, 1]]}]).result).toBe(0);
        expect(request("deleteToken", "bob", [SKELETON]).result).toBeUndefined();
    });

    it("cherche un jeton désigné par son seul id dans la scène que le MJ affiche", () => {
        game.canvas.tokens = {get: id => (id === "tGoblin" ? {document: documents[GOBLIN]} : undefined)};

        expect(request("applyActorHpModification", "alice", ["tGoblin", 4, "damageFQ"]).handler).toHaveBeenCalled();
        expect(request("applyActorHpModification", "bob", ["tGoblin", 4, "damageFQ"]).handler).not.toHaveBeenCalled();

        delete game.canvas.tokens;
    });
});

describe("SocketGuard — le refus", () => {
    it("consigne la demande refusée et en avertit le MJ, en nommant le joueur et l'action", () => {
        request("deleteToken", "bob", [SKELETON]);

        expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/Bob.*deleteToken/));
        expect(ui.notifications.warn).toHaveBeenCalledTimes(1);
        expect(game.i18n.format).toHaveBeenCalledWith("FQCARDENGINE.RequestRefused",
            {user: "Bob", action: "deleteToken"});
    });

    it("n'avertit pas le MJ deux fois de suite pour le même joueur et la même action", () => {
        request("updateDeckForActor", "bob", ["amseht"]);
        clock += SocketGuard.NOTICE_GAP_MS - 1;
        request("updateDeckForActor", "bob", ["amseht"]);
        expect(ui.notifications.warn).toHaveBeenCalledTimes(1);
        // La console, elle, les consigne toutes.
        expect(console.warn).toHaveBeenCalledTimes(2);

        // Une autre action du même joueur prévient à nouveau.
        request("deleteDeckForActor", "bob", ["amseht"]);
        expect(ui.notifications.warn).toHaveBeenCalledTimes(2);

        // Passé le délai, la même action prévient à nouveau.
        clock += 1;
        request("updateDeckForActor", "bob", ["amseht"]);
        expect(ui.notifications.warn).toHaveBeenCalledTimes(3);
    });

    it("ne notifie rien chez un joueur qui reçoit la demande : seule sa console la consigne", () => {
        game.user = USERS.alice;
        game.userId = "alice";

        const {handler} = request("drawCard", "bob", ["handAmseht", "deckAmseht", 2]);

        expect(handler).not.toHaveBeenCalled();
        expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/Bob.*drawCard/));
        expect(ui.notifications.warn).not.toHaveBeenCalled();
    });

    it("nomme par son id un demandeur inconnu", () => {
        request("logCardPlayed", "nobody", [[], {}, "amseht"]);

        expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/nobody.*logCardPlayed/));
    });
});
