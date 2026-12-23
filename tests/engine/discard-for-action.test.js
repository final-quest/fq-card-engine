import {beforeEach, describe, expect, it, vi} from "vitest";
import DiscardForAction, {DISCARD_FOR_ACTION_SETTING} from "../../src/domain/engine/discard-for-action.js";
import CardFqSystem from "../../src/domain/system/cards/card-fq-system.mjs";
import DiscardJournal from "../../src/domain/engine/shared/discard-journal.js";

// CONST.DOCUMENT_OWNERSHIP_LEVELS n'est pas fourni par tests/setup.js (zone 1,
// chargée une seule fois) : le verdict de sacrifice lit les droits sur la main.
globalThis.CONST.DOCUMENT_OWNERSHIP_LEVELS = {NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3};

const MODULE = "fq-card-engine";
const ACTOR_ID = "userCharacterId";

/**
 * Sacrifice d'une carte de la main contre un point d'action : à qui et quand le
 * geste est ouvert, et ce qu'il écrit réellement (défausse, point d'action,
 * annonce au fil).
 */

/**
 * Monte le monde du test : un acteur, sa main (avec une carte), sa pile de
 * défausse, et le combat à son tour. `pass` retire réellement la carte de la
 * main, comme le transfert Foundry.
 *
 * @param {object}   [options]              - Les variations du monde.
 * @param {number}   [options.action=1]     - Les points d'action courants de l'acteur.
 * @param {object[]} [options.choices]      - Les choix de la carte de la main.
 * @param {number}   [options.permission]   - Les droits de l'utilisateur sur la main.
 * @param {boolean}  [options.ownTurn=true] - True si c'est le tour de l'acteur.
 * @param {boolean}  [options.withPile=true] - False pour un monde sans pile de défausse.
 *
 * @returns {object} Les pièces du monde (acteur, main, pile, carte).
 */
function mountWorld({
    action = 1, choices = [{}], permission = CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER,
    ownTurn = true, withPile = true
} = {}) {
    const actor = {
        id: ACTOR_ID, _id: ACTOR_ID, name: "Héros", isOwner: true,
        system: {fq: {action: {value: action, max: 3}}},
        update: vi.fn()
    };
    const card = {id: "c1", name: "FQCARDTITLE.c1", system: {fq: {choices}}};
    const held = new Map([[card.id, card]]);
    const hand = {
        id: "hand1", _id: "hand1", permission,
        system: {fq: {type: "HAND", owner: ACTOR_ID}},
        cards: {get: id => held.get(id)},
        pass: vi.fn(async () => {
            held.delete(card.id);
            return [card];
        })
    };
    const pile = {id: "pile1", _id: "pile1", system: {fq: {type: "PILE", owner: ACTOR_ID}}};

    globalThis.game.user.character = actor;
    globalThis.game.cards = withPile ? [hand, pile] : [hand];
    globalThis.game.combat = {combatant: ownTurn ? {actor} : {actor: {id: "someoneElse"}}};
    globalThis.game.settings.get = vi.fn((mod, key) =>
        mod === MODULE && key === DISCARD_FOR_ACTION_SETTING ? true : undefined);

    return {actor, card, hand, pile, held};
}

describe("DiscardForAction", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        globalThis.FqCardEngineModule = {...globalThis.FqCardEngineModule, moduleName: MODULE};
        // Le journal des défausses passe par le MJ : son envoi est observé, pas joué.
        vi.spyOn(DiscardJournal, "report").mockResolvedValue();
    });

    describe("isEnabled", () => {
        it("suit le réglage de monde", () => {
            globalThis.game.settings.get = vi.fn(() => true);
            expect(DiscardForAction.isEnabled).toBe(true);
            globalThis.game.settings.get = vi.fn(() => false);
            expect(DiscardForAction.isEnabled).toBe(false);
        });

        it("est éteint tant que le réglage n'existe pas", () => {
            globalThis.game.settings.get = vi.fn(() => undefined);
            expect(DiscardForAction.isEnabled).toBe(false);
        });
    });

    describe("verify", () => {
        it("accepte le sacrifice d'une carte ordinaire, à son tour", () => {
            const {hand, card} = mountWorld();
            expect(DiscardForAction.verify(hand, card)).toBe(true);
        });

        it("refuse à qui n'a pas les droits sur la main", () => {
            const {hand, card} = mountWorld({permission: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER});
            expect(DiscardForAction.verify(hand, card)).toBe(false);
            expect(ui.notifications.warn).toHaveBeenCalled();
        });

        it("refuse hors du tour de l'acteur", () => {
            const {hand, card} = mountWorld({ownTurn: false});
            expect(DiscardForAction.verify(hand, card)).toBe(false);
        });

        it("refuse hors combat", () => {
            const {hand, card} = mountWorld();
            globalThis.game.combat = null;
            expect(DiscardForAction.verify(hand, card)).toBe(false);
        });

        it("refuse une carte éphémère", () => {
            const {hand, card} = mountWorld({choices: [{replayable: CardFqSystem.REPLAYABLE_EPHEMERAL}]});
            expect(DiscardForAction.verify(hand, card)).toBe(false);
        });

        it("refuse une carte déjà jouée pour le round", () => {
            const {hand, card} = mountWorld({choices: [{hasBeenPlayed: true}]});
            expect(DiscardForAction.verify(hand, card)).toBe(false);
        });

        it("refuse sans main ni carte", () => {
            const {hand, card} = mountWorld();
            expect(DiscardForAction.verify(undefined, card)).toBe(false);
            expect(DiscardForAction.verify(hand, undefined)).toBe(false);
        });
    });

    describe("discard", () => {
        it("défausse la carte, rend un point d'action et l'annonce au fil", async () => {
            const {actor, hand, card, pile} = mountWorld({action: 0});

            await expect(DiscardForAction.discard(hand, card)).resolves.toBe(true);

            expect(hand.pass).toHaveBeenCalledWith(pile, [card.id], expect.anything());
            expect(actor.update).toHaveBeenCalledWith({"system.fq.action.value": 1});
            expect(ChatMessage.create).toHaveBeenCalled();
        });

        it("consigne la carte sacrifiée au journal des défausses", async () => {
            const {hand, card} = mountWorld();

            await DiscardForAction.discard(hand, card);

            expect(DiscardJournal.report).toHaveBeenCalledWith(ACTOR_ID, [card], "action");
        });

        it("ne consigne rien quand la carte est restée en main", async () => {
            const {hand, card} = mountWorld();
            hand.pass = vi.fn(async () => []);

            await DiscardForAction.discard(hand, card);

            expect(DiscardJournal.report).not.toHaveBeenCalled();
        });

        it("ajoute le point d'action aux points déjà en réserve", async () => {
            const {actor, hand, card} = mountWorld({action: 2});

            await DiscardForAction.discard(hand, card);

            expect(actor.update).toHaveBeenCalledWith({"system.fq.action.value": 3});
        });

        it("ne rend rien quand la carte est restée en main", async () => {
            const {actor, hand, card} = mountWorld();
            // Transfert refusé par Foundry (droits, document disparu) : la carte
            // ne quitte pas la main, le sacrifice n'a pas eu lieu.
            hand.pass = vi.fn(async () => []);

            await expect(DiscardForAction.discard(hand, card)).resolves.toBe(false);

            expect(actor.update).not.toHaveBeenCalled();
        });

        it("ne rend rien sans pile de défausse", async () => {
            const {actor, hand, card} = mountWorld({withPile: false});

            await expect(DiscardForAction.discard(hand, card)).resolves.toBe(false);

            expect(hand.pass).not.toHaveBeenCalled();
            expect(actor.update).not.toHaveBeenCalled();
        });

        it("refuse un second sacrifice de la même carte tant que le premier court", async () => {
            const {hand, card} = mountWorld();
            let release;
            hand.pass = vi.fn(() => new Promise(resolve => {
                release = resolve;
            }));

            const running = DiscardForAction.discard(hand, card);
            await Promise.resolve();

            expect(DiscardForAction.verify(hand, card)).toBe(false);

            release([]);
            await running;
            // Le verrou est rendu avec le geste : la carte redevient sacrifiable.
            expect(DiscardForAction.verify(hand, card)).toBe(true);
        });
    });
});
