import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import ReactiveAnnounce, {
    registerReactiveRevealBroadcaster
} from "../../src/domain/engine/reaction/reactive-announce.js";
import Constants from "../../src/domain/constants.js";

/**
 * L'annonce d'une carte réactive qui se déclenche : ce qui part vers la table
 * (des références, jamais un visuel), ce qui ne part pas, et le fait qu'une
 * annonce ratée ne casse jamais le jeu de la carte.
 */

const TOKEN_UUID = "Scene.fight.Token.tAmseht";
const CARD_UUID = "Cards.handAmseht.Card.riposte";

/** Une carte face visible dans la main du porteur. */
const cardInHand = (overrides = {}) => ({uuid: CARD_UUID, face: 0, ...overrides});

let broadcast;

beforeEach(() => {
    broadcast = vi.fn();
    registerReactiveRevealBroadcaster(broadcast);
    vi.spyOn(Constants, "myToken", "get").mockReturnValue({uuid: TOKEN_UUID});
});

afterEach(() => {
    registerReactiveRevealBroadcaster(null);
    vi.restoreAllMocks();
});

describe("ReactiveAnnounce — ce qui part vers la table", () => {
    it("désigne le jeton du porteur, la carte, le choix joué et les variables de la préparation", () => {
        ReactiveAnnounce.announce(cardInHand(), {name: "contre"}, {XXX: 3, YYY: 2});

        expect(broadcast).toHaveBeenCalledExactlyOnceWith({
            token: TOKEN_UUID, card: CARD_UUID, choice: "contre", xValue: 3, yValue: 2, hidden: false
        });
    });

    it("n'envoie que des références : rien du contenu de la carte ne voyage", () => {
        ReactiveAnnounce.announce(
            cardInHand({name: "Riposte", faces: [{text: "<b>secret</b>"}]}), {name: "contre", damage: "2d6"}, {});

        const [announcement] = broadcast.mock.calls[0];
        expect(Object.keys(announcement).sort()).toEqual(["card", "choice", "hidden", "token", "xValue", "yValue"]);
        expect(JSON.stringify(announcement)).not.toContain("secret");
        expect(JSON.stringify(announcement)).not.toContain("2d6");
    });

    it("laisse à null ce que la préparation n'a pas fixé", () => {
        ReactiveAnnounce.announce(cardInHand(), null, undefined);

        expect(broadcast).toHaveBeenCalledExactlyOnceWith({
            token: TOKEN_UUID, card: CARD_UUID, choice: null, xValue: null, yValue: null, hidden: false
        });
    });

    it.each([
        ["jouée face cachée", cardInHand(), {down: true}],
        ["déjà face cachée dans la main", cardInHand({face: null}), {}]
    ])("annonce une carte %s sans la montrer", (_label, card, fd) => {
        ReactiveAnnounce.announce(card, {name: "contre"}, fd);

        expect(broadcast.mock.calls[0][0].hidden).toBe(true);
    });
});

describe("ReactiveAnnounce — ce qui ne part pas", () => {
    it("ne fait rien tant que personne ne s'est chargé de la diffusion : ni envoi, ni erreur consignée", () => {
        registerReactiveRevealBroadcaster(null);
        vi.spyOn(console, "error").mockImplementation(() => {});

        expect(() => ReactiveAnnounce.announce(cardInHand(), {name: "contre"}, {})).not.toThrow();
        expect(broadcast).not.toHaveBeenCalled();
        expect(console.error).not.toHaveBeenCalled();
    });

    it("n'annonce rien sans jeton du porteur sur la scène affichée", () => {
        vi.spyOn(Constants, "myToken", "get").mockReturnValue(undefined);

        ReactiveAnnounce.announce(cardInHand(), {name: "contre"}, {});

        expect(broadcast).not.toHaveBeenCalled();
    });

    it.each([
        ["sans carte", undefined],
        ["avec une carte sans uuid", {face: 0}]
    ])("n'annonce rien %s", (_label, card) => {
        ReactiveAnnounce.announce(card, {name: "contre"}, {});

        expect(broadcast).not.toHaveBeenCalled();
    });
});

describe("ReactiveAnnounce — une annonce ratée ne casse rien", () => {
    it("consigne une diffusion qui lève, sans la laisser remonter au jeu de la carte", () => {
        const error = new Error("socket fermé");
        vi.spyOn(console, "error").mockImplementation(() => {});
        broadcast.mockImplementation(() => {
            throw error;
        });

        expect(() => ReactiveAnnounce.announce(cardInHand(), {name: "contre"}, {})).not.toThrow();
        expect(console.error).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("Annonce"), error);
    });

    it("consigne une diffusion qui échoue plus tard, sans promesse laissée en l'air", async () => {
        const error = new Error("délai dépassé");
        vi.spyOn(console, "error").mockImplementation(() => {});
        broadcast.mockRejectedValue(error);

        ReactiveAnnounce.announce(cardInHand(), {name: "contre"}, {});
        await Promise.resolve();
        await Promise.resolve();

        expect(console.error).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("Annonce"), error);
    });

    it("n'attend pas la diffusion : elle rend la main aussitôt", () => {
        broadcast.mockReturnValue(new Promise(() => {}));

        expect(ReactiveAnnounce.announce(cardInHand(), {name: "contre"}, {})).toBeUndefined();
    });
});
