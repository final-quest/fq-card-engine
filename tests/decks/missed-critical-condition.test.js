import {beforeEach, describe, expect, test, vi} from "vitest";
import {basicCard} from "./card-fixtures.js";

// ─── Mocks requis par tests/decks/play-harness.js (vi.mock est hissé PAR FICHIER,
// voir le commentaire JSDoc en tête de play-harness.js pour la liste canonique) ──
vi.mock("../../src/domain/interface/sheet/actor/fq-character-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/actor/fq-npc-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/items/fq-item-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/cards/fq-cards-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/cards/fq-card-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/window/hand-board.js", () => ({default: class {}}));
vi.mock("../../src/hook/integration/socketlib.hook.js", () => ({socket: {executeAsGM: vi.fn()}}));

globalThis.socketlib = {registerModule: vi.fn(() => ({register: vi.fn()}))};

const {playChoice, getSocketSpy} = await import("./play-harness.js");
const {worldFixture} = await import("./corpus-helpers.js");
const {default: PlayCard} = await import("../../src/domain/engine/play-card.js");

/**
 * CONDITION « JET DE CRITIQUE RATÉ » — de bout en bout. La condition ne lit que
 * le journal de combat : ce fichier vérifie que ce qu'un vrai tir y laisse est
 * bien ce qu'elle attend, et qu'un round sans dé de critique la laisse fausse.
 * Les cartes sont FABRIQUÉES : c'est le mécanisme qui est en jeu, pas la carte
 * du dépôt qui le porte.
 */

const WARNING = "FQCARDENGINE.CardWarningMsgNoMissedCritical";

beforeEach(() => {
    vi.clearAllMocks();
});

/** Un tir à dégâts fixes : seul son dé de critique importe. */
function shot() {
    return basicCard({damage: "3[piercing]"}, {id: "FIXTUREshot", name: "FIXTURE.Shot"});
}

/** Une carte sans dégâts, jouable seulement après un jet de critique raté. */
function afterMissedCritical() {
    return basicCard({
        customEvals: [{
            script: "FqCardEngineModule.cond.missedCriticalThisRound()",
            errorMessages: [{key: WARNING, arg: ""}]
        }]
    }, {id: "FIXTUREafter", name: "FIXTURE.AfterMissedCritical"});
}

// Le combat du monde monté porte un id : celui qui joue dit au MJ dans quel
// combat il joue, et le MJ n'écrit que dans un combat qu'il retrouve par cet id.
const COMBAT_ID = "FIXTUREcombat";

/**
 * Monde du tour du joueur, avec le journal demandé.
 *
 * @param {object[]} logs - Les entrées de journal du combat.
 *
 * @returns {object} Les surcharges `world`.
 */
function myTurnWithLogs(logs) {
    return {
        combat: {
            id: COMBAT_ID,
            round: 2, turn: 0,
            combatant: {actor: {id: worldFixture.character.id}},
            combatants: [{actorId: worldFixture.character.id}],
            flags: {fq: {logs}}
        }
    };
}

/**
 * Joue le tir, puis rend le journal tel que le VRAI `logCardPlayed` l'écrit
 * chez le MJ à partir de ce que le jeu lui a envoyé — sans en recopier la forme.
 * Le MJ retrouve le combat par l'id que le jeu lui transmet : le combat monté
 * est donc publié dans `game.combats`, comme Foundry le fait.
 *
 * @param {object} [opts]           - Les options de `playChoice`.
 * @param {number[]} [opts.dice]    - Les dés pilotés ; le premier est le dé de critique.
 * @param {object} [opts.character] - Les surcharges du personnage qui tire.
 *
 * @returns {Promise<object[]>} Les entrées de journal du combat après le tir.
 */
async function logsAfterShot({dice, character} = {}) {
    await playChoice(shot(), 0, {
        world: {...myTurnWithLogs([]), ...(character ? {character} : {})},
        dice
    });
    const socket = await getSocketSpy();
    const logArgs = socket.executeAsGM.mock.calls.find(call => call[0] === "logCardPlayed").slice(1);
    game.combat.update = vi.fn();
    game.combats = new Map([[game.combat.id, game.combat]]);
    await PlayCard.logCardPlayed(...logArgs);
    socket.executeAsGM.mockClear();
    return game.combat.update.mock.calls[0][0]["flags.fq"].logs;
}

/**
 * Indique si le jeu a été refusé avec l'avertissement de la condition.
 *
 * @param {object} result - Le résultat de `playChoice`.
 *
 * @returns {boolean} True si rien n'a été journalisé et que l'avertissement est paru.
 */
function refused(result) {
    return result.logCalls.length === 0
        && result.chatMessages.some(m => String(m?.content ?? "").includes(WARNING));
}

describe("Condition « jet de critique raté » — de bout en bout", () => {

    test("injouable tant qu'aucun dé de critique n'a été jeté dans le round", async () => {
        const result = await playChoice(afterMissedCritical(), 0, {world: myTurnWithLogs([])});

        expect(refused(result)).toBe(true);
    });

    test("jouable après un tir dont le dé de critique est resté sous le seuil", async () => {
        const logs = await logsAfterShot();

        const result = await playChoice(afterMissedCritical(), 0, {world: myTurnWithLogs(logs)});

        expect(result.threw).toBe(false);
        expect(result.logCalls).toHaveLength(1);
    });

    test("injouable après un tir critique", async () => {
        const logs = await logsAfterShot({dice: [20]});

        const result = await playChoice(afterMissedCritical(), 0, {world: myTurnWithLogs(logs)});

        expect(refused(result)).toBe(true);
    });

    test("injouable après le tir d'un lanceur sans critique : aucun dé n'a été jeté", async () => {
        const logs = await logsAfterShot({character: {system: {fq: {attributes: {critical: 0}}}}});

        const result = await playChoice(afterMissedCritical(), 0, {world: myTurnWithLogs(logs)});

        expect(refused(result)).toBe(true);
    });
});
