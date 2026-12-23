import {afterEach, describe, expect, test, vi} from "vitest";

// Couture identique à roll-combat-weapon-damage.test.js : vi.mock est hissé PAR
// FICHIER (limitation Vitest), donc redéclaré ici.
vi.mock("../../src/domain/interface/window/hand-board.js", () => ({default: class {}}));

vi.mock("../../src/hook/integration/socketlib.hook.js", () => ({
    socket: {
        executeAsGM: vi.fn()
    }
}));

// Import dynamique APRÈS les mocks : peuple window.FqCardEngineModule sans
// dépendre du rendu DOM réel.
await import("../../src/init-engine.js");
const SpellbookWindow = (await import("../../src/domain/interface/window/spellbook-window.js")).default;
const TradingCards = (await import("../../src/domain/trading/trading-cards.js")).default;

/**
 * Entrée `FqCardEngineModule.openSpellbookForActor` : le grimoire d'un
 * personnage DONNÉ, pour les modules qui en présentent plusieurs à la fois et
 * n'ont pas à importer la fenêtre du moteur. Elle ne passe pas par
 * `macroActor` — ni le combat en cours ni la barre sélectionnée ne décident.
 */
describe("FqCardEngineModule.openSpellbookForActor", () => {
    afterEach(() => {
        vi.restoreAllMocks();
        game.combat = undefined;
    });

    test("ouvre le grimoire de l'acteur demandé, et le dit", () => {
        const openSpy = vi.spyOn(SpellbookWindow, "openForActor").mockReturnValue({});

        expect(window.FqCardEngineModule.openSpellbookForActor("hero2")).toBe(true);

        expect(openSpy).toHaveBeenCalledWith("hero2");
    });

    test("ne dépend ni du tour de combat ni du personnage courant", () => {
        game.combat = {started: true, combatant: {actor: {id: "autre", isOwner: false}}};
        const openSpy = vi.spyOn(SpellbookWindow, "openForActor").mockReturnValue({});

        window.FqCardEngineModule.openSpellbookForActor("hero2");

        expect(openSpy).toHaveBeenCalledWith("hero2");
        expect(ui.notifications.warn).not.toHaveBeenCalled();
    });

    test("rend false quand le grimoire ou le deck manque : la fenêtre a déjà averti", () => {
        vi.spyOn(SpellbookWindow, "openForActor").mockReturnValue(undefined);

        expect(window.FqCardEngineModule.openSpellbookForActor("hero2")).toBe(false);
    });
});

/**
 * Entrée `FqCardEngineModule.deckCardsForActor` : la composition du deck d'un
 * personnage donné, pour les modules qui mesurent ce que devient une carte
 * sans lire les jeux de cartes du moteur.
 */
describe("FqCardEngineModule.deckCardsForActor", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    test("rend la composition du deck de l'acteur demandé", () => {
        const composition = [{name: "FQCARDTITLE.strike", count: 2, choices: [null]}];
        const spy = vi.spyOn(TradingCards, "deckComposition").mockReturnValue(composition);

        expect(window.FqCardEngineModule.deckCardsForActor("hero2")).toBe(composition);

        expect(spy).toHaveBeenCalledWith("hero2");
    });
});
