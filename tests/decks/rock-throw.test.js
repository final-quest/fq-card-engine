import {beforeEach, describe, expect, it, vi} from "vitest";
import fs from "fs";
import path from "path";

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

const {playChoice} = await import("./play-harness.js");
const {installMacroStub} = await import("./corpus-helpers.js");
installMacroStub();

/**
 * Jet De Roche (élémentaliste) : son effet de terre RÉDUIT le critique de la
 * cible, comme son texte l'annonce.
 *
 * POURQUOI ce test existe : le texte dit « un effet de terre réduisant le
 * critique de la cible de 1, plus l'Intelligence ». La carte écrivait
 * `1+@int` sur le score de critique de la cible, en ajout : elle l'AUGMENTAIT.
 * Avec +3 en Intelligence, l'ennemi touché gagnait 4 points de critique — 20
 * points de chance de critique en plus — au lieu de les perdre.
 *
 * La valeur est maintenant `-max(1, 1+@int)` : la cible perd 1 + Intelligence,
 * et au moins 1 — sans ce plancher, une Intelligence de -2 retournerait le
 * signe une seconde fois.
 *
 * La carte est jouée telle que le paquet l'écrit, par le vrai circuit de jeu :
 * l'effet ne se pose que sur un 3 au d3, que le test pilote.
 */

const DECK = path.join(process.cwd(), "packs", "_source", "decks-pattern-fq8", "elementalist-base.json");
const rockThrow = JSON.parse(fs.readFileSync(DECK, "utf8")).cards.find(card => card.name === "FQCARDTITLE.RockThrow");

/**
 * Joue Jet De Roche et rend l'effet de terre posé sur la cible, s'il y en a un.
 *
 * @param {number} int - Le modificateur d'Intelligence de l'élémentaliste.
 * @param {number} die - Le résultat du d3 qui décide de l'effet.
 *
 * @returns {Promise<object|undefined>} L'effet posé.
 */
async function earthEffect(int, die) {
    const result = await playChoice(rockThrow, 0, {
        dice: [{faces: 3, value: die}],
        world: {character: {system: {abilities: {int: {mod: int}}}}}
    });
    expect(result.threw).toBe(false);
    return result.effectsCreated[0]?.effect;
}

describe("Jet De Roche", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it.each([
        [1, -2],
        [3, -4],
        [5, -6]
    ])("avec une Intelligence de %i, la cible PERD des points de critique : %i", async (int, critical) => {
        const effect = await earthEffect(int, 3);

        expect(effect.name).toBe("Earth Effect");
        expect(effect.changes.find(change => change.key === "system.fq.attributes.critical"))
            .toMatchObject({value: critical, type: "add"});
    });

    it.each([-3, -1, 0])("avec une Intelligence de %i, la cible perd encore 1 point de critique, jamais elle n'en gagne", async int => {
        const effect = await earthEffect(int, 3);

        expect(effect.changes.find(change => change.key === "system.fq.attributes.critical").value).toBe(-1);
    });

    it.each([1, 2])("ne pose aucun effet sur un %i au d3", async die => {
        expect(await earthEffect(3, die)).toBeUndefined();
    });
});
