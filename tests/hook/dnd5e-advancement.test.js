import {afterEach, describe, expect, it, vi} from "vitest";
import TradingCards, {DECK_TYPE} from "../../src/domain/trading/trading-cards.js";
import SpellbookWindow from "../../src/domain/interface/window/spellbook-window.js";
import HitPointsGuard from "../../src/domain/system/actors/hit-points-guard.js";
import CardsStep from "../../src/domain/interface/advancement/cards-step.js";
import {setLevelUpDraft} from "../../src/domain/interface/advancement/level-up-draft.js";
import DraftDeck from "../../src/domain/trading/draft-deck.js";

vi.mock("../../src/hook/integration/socketlib.hook.js", () => ({
    socket: {
        executeAsGM: vi.fn()
    }
}));

import "../../src/hook/integration/dnd5e.hook.js";

function getHook(name) {
    const call = Hooks.on.mock.calls.find(c => c[0] === name);
    return call ? call[1] : undefined;
}

function getHooks(name) {
    return Hooks.on.mock.calls.filter(c => c[0] === name).map(c => c[1]);
}

afterEach(() => {
    vi.restoreAllMocks();
});

// La Map privée pendingDrafts (src/hook/integration/dnd5e.hook.js) vit au
// niveau du module, jamais réinitialisée entre les tests de ce fichier : chaque
// test DOIT consommer (déclencher fq-card-engine.deckRebuilt pour) toute attente
// qu'il arme, sous peine de fuiter vers le test suivant.

/**
 * Une montée de niveau validée, avec le brouillon de son étape « Cartes ».
 *
 * @param {string} actorId - Le personnage qui monte.
 *
 * @returns {{manager: object, draft: DraftDeck, applySpy: Function}}
 */
function levelUpWithDraft(actorId) {
    const manager = {actor: {id: actorId}};
    const draft = new DraftDeck({cards: []});
    const applySpy = vi.spyOn(draft, "applyTo").mockResolvedValue(true);
    setLevelUpDraft(manager, draft);
    return {manager, draft, applySpy};
}

describe("hook/integration/dnd5e — étape « Cartes » de la montée de niveau", () => {

    it("insère l'étape au rendu de l'assistant et l'élargit pour elle", () => {
        expect(getHook("dnd5e.preAdvancementManagerRender")).toBe(CardsStep.insert);
        expect(getHook("renderAdvancementManager")).toBe(CardsStep.fitManager);
    });

    it("n'ouvre jamais le grimoire après une montée de niveau, étape « Cartes » ou non", async () => {
        vi.spyOn(TradingCards, "getFirstDeck").mockImplementation(() => ({id: "deck-a", cards: []}));
        const openSpy = vi.spyOn(SpellbookWindow, "open").mockImplementation(() => {});
        const {manager} = levelUpWithDraft("char-a");

        getHook("dnd5e.advancementManagerComplete")({actor: {id: "char-z"}});
        getHook("dnd5e.advancementManagerComplete")(manager);
        await getHook("fq-card-engine.deckRebuilt")("char-z");
        await getHook("fq-card-engine.deckRebuilt")("char-a");

        expect(openSpy).not.toHaveBeenCalled();
    });

    it("applique le brouillon au deck une fois le grimoire reconstruit, pas avant", async () => {
        const deck = {id: "deck-f", cards: []};
        const getFirstDeckSpy = vi.spyOn(TradingCards, "getFirstDeck").mockReturnValue(deck);
        const {manager, applySpy} = levelUpWithDraft("char-f");

        getHook("dnd5e.advancementManagerComplete")(manager);
        expect(applySpy).not.toHaveBeenCalled();

        await getHook("fq-card-engine.deckRebuilt")("char-f");

        // Le troisième argument coupe l'avertissement : une reconstruction
        // interrompue en a déjà émis un pour la même cause.
        expect(getFirstDeckSpy).toHaveBeenCalledWith("char-f", DECK_TYPE, false);
        expect(applySpy).toHaveBeenCalledWith(deck);
    });

    it("n'applique le brouillon qu'au signal de SON personnage, et une seule fois", async () => {
        vi.spyOn(TradingCards, "getFirstDeck").mockImplementation(actorId => ({id: `deck-${actorId}`, cards: []}));
        const {manager, applySpy} = levelUpWithDraft("char-b");

        getHook("dnd5e.advancementManagerComplete")(manager);
        await getHook("fq-card-engine.deckRebuilt")("char-other");
        expect(applySpy).not.toHaveBeenCalled();

        await getHook("fq-card-engine.deckRebuilt")("char-b");
        await getHook("fq-card-engine.deckRebuilt")("char-b");
        expect(applySpy).toHaveBeenCalledTimes(1);
        expect(applySpy).toHaveBeenCalledWith({id: "deck-char-b", cards: []});
    });

    it("deux personnages en parallèle reçoivent chacun leur brouillon", async () => {
        vi.spyOn(TradingCards, "getFirstDeck").mockImplementation(actorId => ({id: `deck-${actorId}`, cards: []}));
        const first = levelUpWithDraft("char-d");
        const second = levelUpWithDraft("char-e");

        getHook("dnd5e.advancementManagerComplete")(first.manager);
        getHook("dnd5e.advancementManagerComplete")(second.manager);
        await getHook("fq-card-engine.deckRebuilt")("char-d");
        await getHook("fq-card-engine.deckRebuilt")("char-e");

        expect(first.applySpy).toHaveBeenCalledWith({id: "deck-char-d", cards: []});
        expect(second.applySpy).toHaveBeenCalledWith({id: "deck-char-e", cards: []});
    });

    it("un advancement sans acteur n'arme rien et ne plante pas", async () => {
        const {draft, applySpy} = levelUpWithDraft(undefined);
        const managerWithoutActor = {};
        setLevelUpDraft(managerWithoutActor, draft);

        expect(() => getHook("dnd5e.advancementManagerComplete")(managerWithoutActor)).not.toThrow();
        expect(() => getHook("dnd5e.advancementManagerComplete")({actor: {}})).not.toThrow();
        await getHook("fq-card-engine.deckRebuilt")(undefined);

        expect(applySpy).not.toHaveBeenCalled();
    });

    it("signale un brouillon qui ne s'applique pas", async () => {
        vi.spyOn(TradingCards, "getFirstDeck").mockImplementation(() => ({id: "deck-g", cards: []}));
        const {manager, applySpy} = levelUpWithDraft("char-g");
        applySpy.mockRejectedValue(new Error("deck verrouillé"));

        getHook("dnd5e.advancementManagerComplete")(manager);
        await getHook("fq-card-engine.deckRebuilt")("char-g");

        expect(ui.notifications.error).toHaveBeenCalledWith("deck verrouillé");
    });
});

describe("hook/integration/dnd5e — verrous sur les PV de montée de niveau", () => {

    it("retire le choix de la moyenne et verrouille la saisie au rendu du flux", () => {
        expect(getHooks("renderHitPointsFlow"))
            .toEqual([HitPointsGuard.hideAverageOption, HitPointsGuard.lockRollInput]);
    });

    // `preAdvancementManagerComplete` passe par `Hooks.call` : seul un handler
    // qui rend `false` annule l'avancement, d'où le branchement sur la méthode
    // de contrôle elle-même plutôt que sur une enveloppe qui en perdrait le retour.
    it("contrôle les valeurs de PV avant l'écriture sur l'acteur", () => {
        expect(getHook("dnd5e.preAdvancementManagerComplete")).toBe(HitPointsGuard.validateRolledHitPoints);
    });
});
