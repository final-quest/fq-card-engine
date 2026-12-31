import {afterEach, beforeEach, describe, expect, test, vi} from "vitest";

// Couture identique à open-spellbook-for-actor.test.js : vi.mock est hissé PAR
// FICHIER (limitation Vitest), donc redéclaré ici.
vi.mock("../../src/domain/interface/window/hand-board.js", () => ({default: class {}}));

vi.mock("../../src/hook/integration/socketlib.hook.js", () => ({
    socket: {
        executeAsGM: vi.fn()
    }
}));

await import("../../src/init-engine.js");
const CardSelection = (await import("../../src/domain/interface/window/card-selection.js")).default;
const TradingCards = (await import("../../src/domain/trading/trading-cards.js")).default;

/**
 * L'offre de cartes pour la bibliothèque (`CardSelection.offerForLibrary`) et
 * les entrées de façade qui servent un « deck builder » : le vivier, l'offre,
 * le don et la relecture des acquisitions.
 *
 * Ce que ces tests verrouillent : le voile ne s'ouvre que pour un personnage
 * que l'utilisateur possède et pour une offre qui tient ; ce qui est retenu est
 * DONNÉ pour de bon, par référence canonique ; une offre annulée ne donne rien.
 * Le voile lui-même se vérifie dans `selection-veil.test.js`.
 */

const PACK = "fq-card-engine.decks-pattern-fq8";

/** Une carte de compendium, dans son deck. */
function card(name) {
    return {name, parent: {name: "Monk Base", pack: PACK}};
}

const PAUME = card("Paume");
const RAFALE = card("Rafale");

let originalFromUuidSync;
let owner;

beforeEach(() => {
    owner = true;
    originalFromUuidSync = globalThis.fromUuidSync;
    globalThis.fromUuidSync = uuid => (uuid === "Actor.hero" ? {id: "hero", isOwner: owner} : undefined);
    vi.spyOn(CardSelection, "resolveCardPool").mockResolvedValue({cards: [PAUME, RAFALE], missing: []});
    vi.spyOn(CardSelection, "openSelectionVeil").mockResolvedValue([RAFALE]);
    vi.spyOn(TradingCards, "grantCards").mockImplementation(async (_actorId, references) => references);
});

afterEach(() => {
    vi.restoreAllMocks();
    globalThis.fromUuidSync = originalFromUuidSync;
});

describe("CardSelection.offerForLibrary", () => {
    test("passe au voile le nombre de cartes par rangée qu'on lui demande", async () => {
        await CardSelection.offerForLibrary("hero", {cards: ["ref-paume", "ref-rafale"], count: 1, columns: 8});

        expect(CardSelection.openSelectionVeil)
            .toHaveBeenCalledWith([PAUME, RAFALE], 1, {cancellable: true, title: undefined, columns: 8});
    });

    test("montre les cartes proposées et donne celle qui est retenue", async () => {
        const granted = await CardSelection.offerForLibrary("hero",
            {cards: ["ref-paume", "ref-rafale"], count: 1, title: "Booster"});

        expect(CardSelection.resolveCardPool).toHaveBeenCalledWith(["ref-paume", "ref-rafale"]);
        expect(CardSelection.openSelectionVeil)
            .toHaveBeenCalledWith([PAUME, RAFALE], 1, {cancellable: true, title: "Booster"});
        expect(TradingCards.grantCards).toHaveBeenCalledWith("hero", [`${PACK}.Monk Base.Rafale`]);
        expect(granted).toEqual([`${PACK}.Monk Base.Rafale`]);
    });

    test("ramène le nombre à choisir à ce qui est réellement proposé", async () => {
        CardSelection.resolveCardPool.mockResolvedValue({cards: [PAUME], missing: ["ref-perdue"]});

        await CardSelection.offerForLibrary("hero", {cards: ["ref-paume", "ref-perdue"], count: 2});

        expect(CardSelection.openSelectionVeil).toHaveBeenCalledWith([PAUME], 1, {cancellable: true, title: undefined});
    });

    test("ne donne rien quand le joueur annule", async () => {
        CardSelection.openSelectionVeil.mockResolvedValue(null);

        expect(await CardSelection.offerForLibrary("hero", {cards: ["ref-paume"]})).toBeNull();
        expect(TradingCards.grantCards).not.toHaveBeenCalled();
    });

    test("n'ouvre rien pour un personnage que l'utilisateur ne possède pas", async () => {
        owner = false;

        expect(await CardSelection.offerForLibrary("hero", {cards: ["ref-paume"]})).toBeNull();
        expect(CardSelection.openSelectionVeil).not.toHaveBeenCalled();
        expect(ui.notifications.warn).toHaveBeenCalled();
    });

    test("n'ouvre rien sans carte à proposer, ni pour un nombre invalide", async () => {
        CardSelection.resolveCardPool.mockResolvedValue({cards: [], missing: ["ref-perdue"]});

        expect(await CardSelection.offerForLibrary("hero", {cards: ["ref-perdue"]})).toBeNull();
        expect(await CardSelection.offerForLibrary("hero", {cards: ["ref-paume"], count: 0})).toBeNull();
        expect(CardSelection.openSelectionVeil).not.toHaveBeenCalled();
    });
});

describe("FqCardEngineModule — entrées du deck builder", () => {
    test("offerLibraryCards délègue à l'offre pour la bibliothèque", async () => {
        const offer = vi.spyOn(CardSelection, "offerForLibrary").mockResolvedValue(["ref"]);
        const options = {cards: ["ref"], count: 1};

        expect(await window.FqCardEngineModule.offerLibraryCards("hero", options)).toEqual(["ref"]);
        expect(offer).toHaveBeenCalledWith("hero", options);
    });

    test("classCardPool, grantCardsToActor et acquiredCardsForActor délèguent au grimoire", async () => {
        const pool = vi.spyOn(TradingCards, "classCardPool").mockResolvedValue([{reference: "ref"}]);
        const acquired = vi.spyOn(TradingCards, "acquiredReferences").mockReturnValue(["ref"]);

        expect(await window.FqCardEngineModule.classCardPool("hero")).toEqual([{reference: "ref"}]);
        expect(await window.FqCardEngineModule.grantCardsToActor("hero", ["ref"])).toEqual(["ref"]);
        expect(window.FqCardEngineModule.acquiredCardsForActor("hero")).toEqual(["ref"]);

        expect(pool).toHaveBeenCalledWith("hero");
        expect(TradingCards.grantCards).toHaveBeenCalledWith("hero", ["ref"]);
        expect(acquired).toHaveBeenCalledWith("hero");
    });
});
