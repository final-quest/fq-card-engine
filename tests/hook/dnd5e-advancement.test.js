import {afterEach, describe, expect, it, vi} from "vitest";
import TradingCards, {DECK_TYPE, SPELLBOOK_TYPE} from "../../src/domain/trading/trading-cards.js";
import SpellbookWindow from "../../src/domain/interface/window/spellbook-window.js";
import HitPointsGuard from "../../src/domain/system/actors/hit-points-guard.js";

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

// Le Set privé pendingSpellbookOpens (src/hook/integration/dnd5e.hook.js) vit
// au niveau du module, jamais réinitialisé entre les tests de ce fichier :
// chaque test DOIT consommer (déclencher fq-card-engine.deckRebuilt pour) toute
// attente qu'il arme, sous peine de fuiter vers le test suivant.
describe("hook/integration/dnd5e — ouverture automatique du grimoire (LEVEL-04)", () => {

    it("arme l'attente d'ouverture chez le propriétaire de l'acteur, ouvre seulement une fois le rebuild signalé", () => {
        const getFirstDeckSpy = vi.spyOn(TradingCards, "getFirstDeck")
            .mockImplementation((actorId, typeFq) => (typeFq === SPELLBOOK_TYPE ? {id: "book-a"} : {id: "deck-a"}));
        const openSpy = vi.spyOn(SpellbookWindow, "open").mockImplementation(() => {});

        getHook("dnd5e.advancementManagerComplete")({actor: {id: "char-a"}});

        // Piège d'ordonnancement (Pitfall 1) : rien ne s'ouvre avant le signal de fin de rebuild.
        expect(openSpy).not.toHaveBeenCalled();

        getHook("fq-card-engine.deckRebuilt")("char-a");

        // Le troisième argument coupe l'avertissement : une reconstruction
        // interrompue en a déjà émis un pour la même cause.
        expect(getFirstDeckSpy).toHaveBeenCalledWith("char-a", SPELLBOOK_TYPE, false);
        expect(getFirstDeckSpy).toHaveBeenCalledWith("char-a", DECK_TYPE, false);
        expect(openSpy).toHaveBeenCalledTimes(1);
        expect(openSpy).toHaveBeenCalledWith({id: "book-a"}, {id: "deck-a"});
    });

    it("un rebuild d'un AUTRE personnage n'ouvre rien ; le bon rebuild ouvre quand même correctement ensuite", () => {
        vi.spyOn(TradingCards, "getFirstDeck")
            .mockImplementation((actorId, typeFq) => (typeFq === SPELLBOOK_TYPE ? {id: `book-${actorId}`} : {id: `deck-${actorId}`}));
        const openSpy = vi.spyOn(SpellbookWindow, "open").mockImplementation(() => {});

        getHook("dnd5e.advancementManagerComplete")({actor: {id: "char-b"}});

        getHook("fq-card-engine.deckRebuilt")("char-other"); // rebuild d'un autre personnage, jamais armé
        expect(openSpy).not.toHaveBeenCalled();

        getHook("fq-card-engine.deckRebuilt")("char-b"); // le bon rebuild
        expect(openSpy).toHaveBeenCalledTimes(1);
        expect(openSpy).toHaveBeenCalledWith({id: "book-char-b"}, {id: "deck-char-b"});
    });

    it("un second signal de rebuild pour le même personnage, sans nouvel armement, n'ouvre pas une seconde fois", () => {
        vi.spyOn(TradingCards, "getFirstDeck")
            .mockImplementation((actorId, typeFq) => (typeFq === SPELLBOOK_TYPE ? {id: "book-c"} : {id: "deck-c"}));
        const openSpy = vi.spyOn(SpellbookWindow, "open").mockImplementation(() => {});

        getHook("dnd5e.advancementManagerComplete")({actor: {id: "char-c"}});
        getHook("fq-card-engine.deckRebuilt")("char-c");
        getHook("fq-card-engine.deckRebuilt")("char-c"); // second signal, sans nouvel armement entre les deux

        expect(openSpy).toHaveBeenCalledTimes(1);
    });

    it("un advancement sans acteur n'arme rien et ne plante pas", () => {
        const openSpy = vi.spyOn(SpellbookWindow, "open").mockImplementation(() => {});

        expect(() => getHook("dnd5e.advancementManagerComplete")({actor: {}})).not.toThrow();
        expect(() => getHook("dnd5e.advancementManagerComplete")({})).not.toThrow();

        getHook("fq-card-engine.deckRebuilt")(undefined);
        expect(openSpy).not.toHaveBeenCalled();
    });

    it("deux personnages armés en parallèle ouvrent chacun leur propre fenêtre, une fois chacun", () => {
        vi.spyOn(TradingCards, "getFirstDeck")
            .mockImplementation((actorId, typeFq) => (typeFq === SPELLBOOK_TYPE ? {id: `book-${actorId}`} : {id: `deck-${actorId}`}));
        const openSpy = vi.spyOn(SpellbookWindow, "open").mockImplementation(() => {});

        getHook("dnd5e.advancementManagerComplete")({actor: {id: "char-d"}});
        getHook("dnd5e.advancementManagerComplete")({actor: {id: "char-e"}});

        getHook("fq-card-engine.deckRebuilt")("char-d");
        getHook("fq-card-engine.deckRebuilt")("char-e");

        expect(openSpy).toHaveBeenCalledTimes(2);
        expect(openSpy).toHaveBeenCalledWith({id: "book-char-d"}, {id: "deck-char-d"});
        expect(openSpy).toHaveBeenCalledWith({id: "book-char-e"}, {id: "deck-char-e"});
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
