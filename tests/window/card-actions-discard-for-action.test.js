import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import CardActions from "../../src/domain/interface/window/card-actions.js";
import UiSound from "../../src/domain/interface/ui-sound.js";

// CONST.DOCUMENT_OWNERSHIP_LEVELS n'est pas fourni par tests/setup.js (zone 1,
// chargée une seule fois) : le verdict de sacrifice lit les droits sur la main.
globalThis.CONST.DOCUMENT_OWNERSHIP_LEVELS = {NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3};

const MODULE = "fq-card-engine";
const ACTOR_ID = "userCharacterId";
const CARD_ID = "c1";
const DESTROYING_CLASS = "fq-card--destroying";

/**
 * Enchaînement du sacrifice d'une carte, de bout en bout : verdict, animation
 * d'anéantissement, puis défausse et point d'action. L'animation précède
 * l'écriture : une carte refusée n'est jamais anéantie, et une carte restée en
 * main réapparaît.
 */

/**
 * Monte le monde et la carte affichée dans la barre 0.
 *
 * @param {object}  [options]               - Les variations du monde.
 * @param {boolean} [options.withPile=true] - False pour un monde sans pile de défausse.
 * @param {boolean} [options.ownTurn=true]  - True si c'est le tour de l'acteur.
 *
 * @returns {object} Les pièces du monde (acteur, main, carte, élément affiché).
 */
function mountWorld({withPile = true, ownTurn = true} = {}) {
    const actor = {
        id: ACTOR_ID, _id: ACTOR_ID, name: "Héros", isOwner: true,
        system: {fq: {action: {value: 0, max: 3}}},
        update: vi.fn()
    };
    const card = {id: CARD_ID, name: "FQCARDTITLE.c1", system: {fq: {choices: [{}]}}};
    const held = new Map([[CARD_ID, card]]);
    const hand = {
        id: "hand1", _id: "hand1", permission: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER,
        system: {fq: {type: "HAND", owner: ACTOR_ID}},
        cards: {get: id => held.get(id)},
        pass: vi.fn(async () => {
            held.delete(CARD_ID);
            return [card];
        })
    };
    const pile = {id: "pile1", _id: "pile1", system: {fq: {type: "PILE", owner: ACTOR_ID}}};

    globalThis.game.user.character = actor;
    globalThis.game.cards = withPile ? [hand, pile] : [hand];
    globalThis.game.combat = {combatant: ownTurn ? {actor} : {actor: {id: "someoneElse"}}};
    globalThis.game.settings.get = vi.fn(() => true);
    globalThis.FqCardEngineModule = {...globalThis.FqCardEngineModule, moduleName: MODULE};

    const container = document.createElement("div");
    container.id = "fq-card-engine-card-container-0";
    const element = document.createElement("div");
    element.className = "fq-card-engine-card";
    element.dataset.cardId = CARD_ID;
    container.appendChild(element);
    document.body.appendChild(container);

    return {actor, card, hand, pile, element};
}

/**
 * Déroule le sacrifice en poussant les minuteurs de l'animation.
 *
 * @param {Cards} hand - La main dont la carte sort.
 * @param {Card}  card - La carte sacrifiée.
 *
 * @returns {Promise<void>}
 */
async function sacrifice(hand, card) {
    const running = CardActions.discardForAction(hand, card, 0);
    await vi.advanceTimersByTimeAsync(1200);
    await running;
}

beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = "";
});

afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
});

describe("discardForAction", () => {
    it("anéantit la carte, la défausse et rend le point d'action", async () => {
        const {actor, hand, card, pile} = mountWorld();

        await sacrifice(hand, card);

        expect(hand.pass).toHaveBeenCalledWith(pile, [CARD_ID], expect.anything());
        expect(actor.update).toHaveBeenCalledWith({"system.fq.action.value": 1});
    });

    it("n'anéantit rien quand le geste est refusé", async () => {
        const {hand, card, element} = mountWorld({ownTurn: false});

        await sacrifice(hand, card);

        expect(element.classList.contains(DESTROYING_CLASS)).toBe(false);
        expect(hand.pass).not.toHaveBeenCalled();
    });

    it("fait réapparaître une carte finalement restée en main", async () => {
        const {actor, hand, card, element} = mountWorld({withPile: false});

        await sacrifice(hand, card);

        expect(element.classList.contains(DESTROYING_CLASS)).toBe(false);
        expect(actor.update).not.toHaveBeenCalled();
    });

    describe("son du sacrifice", () => {
        let sound;

        beforeEach(() => {
            sound = vi.spyOn(UiSound, "play").mockImplementation(() => {});
        });

        afterEach(() => {
            sound.mockRestore();
        });

        it("la carte sacrifiée se fait entendre dès que son anéantissement commence", async () => {
            const {hand, card, element} = mountWorld();

            const running = CardActions.discardForAction(hand, card, 0);

            // L'animation est en cours, rien n'est encore défaussé : le son est déjà parti.
            expect(element.classList.contains(DESTROYING_CLASS)).toBe(true);
            expect(hand.pass).not.toHaveBeenCalled();
            expect(sound).toHaveBeenCalledExactlyOnceWith(UiSound.EVENT.SACRIFICE);

            await vi.advanceTimersByTimeAsync(1200);
            await running;
            expect(sound).toHaveBeenCalledTimes(1);
        });

        it("un sacrifice refusé reste muet", async () => {
            const {hand, card} = mountWorld({ownTurn: false});

            await sacrifice(hand, card);

            expect(sound).not.toHaveBeenCalled();
        });
    });
});
