import {beforeEach, describe, expect, test, vi} from "vitest";
import {makeCard, makeChoice} from "../factories.js";

// ─── Mocks des feuilles Foundry (couplées à dnd5e / DOM, hors périmètre ici) ──
vi.mock("../../src/domain/interface/sheet/actor/fq-character-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/actor/fq-npc-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/items/fq-item-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/cards/fq-cards-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/cards/fq-card-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/window/hand-board.js", () => ({default: class {}}));

vi.mock("../../src/hook/integration/socketlib.hook.js", () => ({
    socket: {
        executeAsGM: vi.fn()
    }
}));

vi.mock("../../src/domain/engine/play-card.js", () => ({
    default: {
        callBackplayCard: vi.fn().mockResolvedValue(null),
        discardCard: vi.fn()
    }
}));

// Le recalcul du contenu vit désormais dans playValidatedCard : on espionne les
// étapes (bloc remonté depuis callBackplayCard) sans exécuter la vraie résolution.
// evaluateXYBounds renvoie null (aucun dépassement) par défaut ; la logique de
// bornes elle-même est couverte unitairement dans fq-utils.test.js.
vi.mock("../../src/domain/engine/shared/card-effect.js", () => ({
    default: {
        replaceCardContentAbilitiesBonus: vi.fn(),
        evaluateXYBounds: vi.fn().mockReturnValue(null),
        substituteXAndYValue: vi.fn(),
        prepareDataFromCard: vi.fn()
    }
}));

globalThis.socketlib = {
    registerModule: vi.fn(() => ({register: vi.fn()}))
};

// Import dynamique APRÈS les mocks : peuple window.FqCardEngineModule sans
// dépendre du rendu DOM/Handlebars/Dialog (hors périmètre de ce test).
await import("../../src/init-engine.js");
const PlayCard = (await import("../../src/domain/engine/play-card.js")).default;
const CardEffect = (await import("../../src/domain/engine/shared/card-effect.js")).default;
const Minion = (await import("../../src/domain/engine/shared/minion.js")).default;
const Constants = (await import("../../src/domain/constants.js")).default;
const ActorContext = (await import("../../src/domain/actor-context.js")).default;

/**
 * Construit un contexte `ctx` minimal pour `playValidatedCard`, sans variables
 * ni sbires, avec un seul choix (donc pas de message de chat multi-choix).
 *
 * @param {object} [overrides] Surcharge de premier niveau (merge superficiel).
 * @returns {object} Le contexte `ctx` attendu par `playValidatedCard`.
 */
function makeCtx(overrides = {}) {
    const card = makeCard();
    const firstChoice = makeChoice();
    const defaults = {
        firstChoice,
        cardContents: [firstChoice],
        hasVariables: false,
        initCardContents: card.system.fq.choices,
        currentCards: {pass: vi.fn()},
        card
    };
    return {...defaults, ...overrides};
}

describe("playValidatedCard", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        globalThis.ChatMessage = {
            create: vi.fn().mockResolvedValue({id: "1234", content: "Mocked message"}),
            getSpeaker: vi.fn().mockReturnValue({alias: "Test Character"})
        };
    });

    describe("quand un autre acteur est en train de jouer", () => {
        const hero = {id: "heros", name: "Héros"};
        const ally = {id: "allie", name: "Alliée"};
        let finishAllyPlay;
        let allyPlay;

        /** La main du héros : c'est elle qui désigne l'acteur qui joue. */
        const heroHand = () => ({system: {fq: {owner: hero.id}}, pass: vi.fn()});

        beforeEach(() => {
            // Une main désigne son porteur par son id, résolu par uuid.
            globalThis.fromUuidSync = uuid => ({[`Actor.${hero.id}`]: hero, [`Actor.${ally.id}`]: ally})[uuid];
            // La résolution de l'alliée attend ses dés.
            allyPlay = ActorContext.runAs(ally, () => new Promise(resolve => {
                finishAllyPlay = resolve;
            }));
        });

        test("le jeu attend son tour, puis s'exécute pour SON acteur", async () => {
            let actingWhenPlayed;
            PlayCard.callBackplayCard.mockImplementationOnce(async () => {
                actingWhenPlayed = ActorContext.current;
            });
            const ctx = makeCtx({currentCards: heroHand()});

            const played = window.FqCardEngineModule.playValidatedCard({id: "discard-pile"}, {}, ctx.firstChoice, ctx);
            await Promise.resolve();
            expect(PlayCard.callBackplayCard).not.toHaveBeenCalled();

            finishAllyPlay();
            await allyPlay;
            await played;

            expect(actingWhenPlayed).toBe(hero);
        });

        // Ouvrir un autre dialogue de jeu vide la sélection du joueur : sans
        // cibles figées, la carte en attente se jouerait sans cible.
        test("il joue les cibles validées au clic, pas ce que la sélection est devenue pendant l'attente", async () => {
            const validated = {id: "cible-validee"};
            game.user.targets = new Set([validated]);
            let targetsWhenPlayed;
            PlayCard.callBackplayCard.mockImplementationOnce(async () => {
                targetsWhenPlayed = Constants.currentTargets;
            });
            const ctx = makeCtx({currentCards: heroHand()});

            const played = window.FqCardEngineModule.playValidatedCard({id: "discard-pile"}, {}, ctx.firstChoice, ctx);
            game.user.targets = new Set();
            finishAllyPlay();
            await allyPlay;
            await played;

            expect(targetsWhenPlayed).toEqual([validated]);
            // Le jeu fini, la sélection du joueur fait foi à nouveau.
            expect(Constants.currentTargets).toEqual([]);
        });
    });

    test("personne ne joue : le jeu démarre sur-le-champ et lit la sélection du joueur, sans la figer", async () => {
        const first = {id: "cible-1"};
        const second = {id: "cible-2"};
        game.user.targets = new Set([first]);
        let targetsLater;
        PlayCard.callBackplayCard.mockImplementationOnce(async () => {
            await Promise.resolve();
            targetsLater = Constants.currentTargets;
        });
        const ctx = makeCtx();

        const played = window.FqCardEngineModule.playValidatedCard({id: "discard-pile"}, {}, ctx.firstChoice, ctx);
        expect(PlayCard.callBackplayCard).toHaveBeenCalled();
        game.user.targets = new Set([second]);
        await played;

        expect(targetsLater).toEqual([second]);
    });

    test("est une fonction exposée sur window.FqCardEngineModule", () => {
        expect(typeof window.FqCardEngineModule.playValidatedCard).toBe("function");
    });

    test("cas nominal : délègue à PlayCard.callBackplayCard avec les 7 arguments exacts", () => {
        const ctx = makeCtx();
        const to = {id: "discard-pile"};
        const fd = {XXX: undefined, YYY: undefined};
        const cardContent = ctx.firstChoice;

        window.FqCardEngineModule.playValidatedCard(to, fd, cardContent, ctx);

        expect(PlayCard.callBackplayCard).toHaveBeenCalledWith(
            to, fd, cardContent, ctx.hasVariables, ctx.initCardContents, ctx.currentCards, ctx.card
        );
    });

    test("cas nominal : recalcule le contenu (abilities → bornes → substitution → prepareDataFromCard) avant de déléguer", () => {
        const ctx = makeCtx();
        const to = {id: "discard-pile"};
        const fd = {XXX: undefined, YYY: undefined};
        const cardContent = ctx.firstChoice;

        window.FqCardEngineModule.playValidatedCard(to, fd, cardContent, ctx);

        expect(CardEffect.replaceCardContentAbilitiesBonus).toHaveBeenCalledWith(cardContent);
        expect(CardEffect.evaluateXYBounds).toHaveBeenCalledWith(cardContent, fd.XXX, fd.YYY);
        expect(CardEffect.substituteXAndYValue).toHaveBeenCalledWith(cardContent, ctx.hasVariables, fd.XXX, fd.YYY);
        expect(CardEffect.prepareDataFromCard).toHaveBeenCalledWith(cardContent);
        // Ordre : abilities → prepareDataFromCard → délégation au moteur.
        const orderAbilities = CardEffect.replaceCardContentAbilitiesBonus.mock.invocationCallOrder[0];
        const orderPrepare = CardEffect.prepareDataFromCard.mock.invocationCallOrder[0];
        const orderDelegate = PlayCard.callBackplayCard.mock.invocationCallOrder[0];
        expect(orderAbilities).toBeLessThan(orderPrepare);
        expect(orderPrepare).toBeLessThan(orderDelegate);
    });

    test("garde de bornes : un verdict de dépassement lève FormError et n'appelle ni substituteXAndYValue ni callBackplayCard", () => {
        const ctx = makeCtx();
        const to = {id: "discard-pile"};
        const fd = {XXX: 99, YYY: undefined};
        const cardContent = ctx.firstChoice;
        // evaluateXYBounds est couvert unitairement ailleurs ; ici on prouve le
        // câblage verdict → throw FormError (la substitution/délégation n'a pas lieu).
        CardEffect.evaluateXYBounds.mockReturnValueOnce({
            messageKey: "FQCARDENGINE.WarningMsgXValueSuperiorXMax", format: {xmax: 10}
        });

        expect(() => window.FqCardEngineModule.playValidatedCard(to, fd, cardContent, ctx)).toThrow();
        expect(CardEffect.substituteXAndYValue).not.toHaveBeenCalled();
        expect(CardEffect.prepareDataFromCard).not.toHaveBeenCalled();
        expect(PlayCard.callBackplayCard).not.toHaveBeenCalled();
    });

    test("garde XXX : fd.XXX === null lève FormError et n'appelle pas callBackplayCard", () => {
        const ctx = makeCtx();
        const to = {id: "discard-pile"};
        const fd = {XXX: null, YYY: undefined};
        const cardContent = ctx.firstChoice;

        expect(() => window.FqCardEngineModule.playValidatedCard(to, fd, cardContent, ctx)).toThrow();
        expect(PlayCard.callBackplayCard).not.toHaveBeenCalled();
    });

    test("garde YYY : fd.YYY === null lève FormError et n'appelle pas callBackplayCard", () => {
        const ctx = makeCtx();
        const to = {id: "discard-pile"};
        const fd = {XXX: undefined, YYY: null};
        const cardContent = ctx.firstChoice;

        expect(() => window.FqCardEngineModule.playValidatedCard(to, fd, cardContent, ctx)).toThrow();
        expect(PlayCard.callBackplayCard).not.toHaveBeenCalled();
    });

    test("garde sbires : sélection incomplète des emplacements lève FormError", () => {
        const firstChoiceWithMinions = makeChoice({minions: ["up", "down"]});
        const card = makeCard({system: {fq: {maxSameCard: 1, class: "neutral", level: 1, isInnate: false, choices: [firstChoiceWithMinions]}}});
        const ctx = makeCtx({firstChoice: firstChoiceWithMinions, cardContents: [firstChoiceWithMinions], initCardContents: card.system.fq.choices, card});
        const to = {id: "discard-pile"};
        // Aucun emplacement sélectionné (minionUp/minionDown/minionLeft/minionRight absents) : garde levée.
        const fd = {XXX: undefined, YYY: undefined};
        const cardContent = firstChoiceWithMinions;

        expect(() => window.FqCardEngineModule.playValidatedCard(to, fd, cardContent, ctx)).toThrow();
        expect(PlayCard.callBackplayCard).not.toHaveBeenCalled();
    });

    test("garde plafond de sbires : un dépassement lève FormError et n'appelle pas callBackplayCard", () => {
        const choiceWithMinions = makeChoice({minions: [{type: "beast"}]});
        const card = makeCard({system: {fq: {maxSameCard: 1, class: "trapper", level: 13, isInnate: false, choices: [choiceWithMinions]}}});
        const ctx = makeCtx({firstChoice: choiceWithMinions, cardContents: [choiceWithMinions], initCardContents: card.system.fq.choices, card});
        const to = {id: "discard-pile"};
        const fd = {XXX: undefined, YYY: undefined};

        // Les emplacements sont valides : c'est bien le plafond, et lui seul, qui bloque.
        vi.spyOn(Minion, "getNbMinionLocationSelected").mockReturnValue(1);
        vi.spyOn(Minion, "getNbValideMinionLocationSelected").mockReturnValue(1);
        vi.spyOn(Minion, "capVerdict").mockReturnValue({type: "beast", current: 1, max: 1, requested: 1});

        try {
            expect(() => window.FqCardEngineModule.playValidatedCard(to, fd, choiceWithMinions, ctx)).toThrow();
            expect(PlayCard.callBackplayCard).not.toHaveBeenCalled();
        } finally {
            Minion.getNbMinionLocationSelected.mockRestore();
            Minion.getNbValideMinionLocationSelected.mockRestore();
            Minion.capVerdict.mockRestore();
        }
    });

    test("garde plafond de sbires : sous le plafond, la carte est déléguée au moteur", () => {
        const choiceWithMinions = makeChoice({minions: [{type: "beast"}]});
        const card = makeCard({system: {fq: {maxSameCard: 1, class: "trapper", level: 13, isInnate: false, choices: [choiceWithMinions]}}});
        const ctx = makeCtx({firstChoice: choiceWithMinions, cardContents: [choiceWithMinions], initCardContents: card.system.fq.choices, card});
        const to = {id: "discard-pile"};
        const fd = {XXX: undefined, YYY: undefined};

        vi.spyOn(Minion, "getNbMinionLocationSelected").mockReturnValue(1);
        vi.spyOn(Minion, "getNbValideMinionLocationSelected").mockReturnValue(1);
        vi.spyOn(Minion, "capVerdict").mockReturnValue(null);

        try {
            window.FqCardEngineModule.playValidatedCard(to, fd, choiceWithMinions, ctx);
            expect(PlayCard.callBackplayCard).toHaveBeenCalled();
        } finally {
            Minion.getNbMinionLocationSelected.mockRestore();
            Minion.getNbValideMinionLocationSelected.mockRestore();
            Minion.capVerdict.mockRestore();
        }
    });

    test("choix multiples + betterChatMessages OFF : émet le message de choix hérité avant de déléguer", () => {
        const previous = CONFIG.FqCardEngine.options.betterChatMessages;
        CONFIG.FqCardEngine.options.betterChatMessages = false;
        try {
            const choiceA = makeChoice({name: "ChoixA"});
            const choiceB = makeChoice({name: "ChoixB"});
            const ctx = makeCtx({firstChoice: choiceA, cardContents: [choiceA, choiceB]});
            const to = {id: "discard-pile"};
            const fd = {XXX: undefined, YYY: undefined, nameContent: "ChoixA"};
            const cardContent = choiceA;

            window.FqCardEngineModule.playValidatedCard(to, fd, cardContent, ctx);

            expect(ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({
                content: expect.stringContaining("FQCARDENGINE.ChatMessageCardEffectChoice")
            }));
            expect(PlayCard.callBackplayCard).toHaveBeenCalledWith(
                to, fd, cardContent, ctx.hasVariables, ctx.initCardContents, ctx.currentCards, ctx.card
            );
        } finally {
            CONFIG.FqCardEngine.options.betterChatMessages = previous;
        }
    });

    test("choix multiples + betterChatMessages ON : n'émet plus de message de choix séparé (consolidé dans le message de carte)", () => {
        // Le choix d'effet est désormais reporté dans le message de carte enrichi
        // (PlayCard.renderChatMessage, ici mocké) : plus de ChatMessage distinct.
        const previous = CONFIG.FqCardEngine?.options?.betterChatMessages;
        CONFIG.FqCardEngine = CONFIG.FqCardEngine ?? {options: {}};
        CONFIG.FqCardEngine.options = CONFIG.FqCardEngine.options ?? {};
        CONFIG.FqCardEngine.options.betterChatMessages = true;
        try {
            const choiceA = makeChoice({name: "ChoixA"});
            const choiceB = makeChoice({name: "ChoixB"});
            const ctx = makeCtx({firstChoice: choiceA, cardContents: [choiceA, choiceB]});
            const to = {id: "discard-pile"};
            const fd = {XXX: undefined, YYY: undefined, nameContent: "ChoixA"};
            const cardContent = choiceA;

            window.FqCardEngineModule.playValidatedCard(to, fd, cardContent, ctx);

            expect(ChatMessage.create).not.toHaveBeenCalled();
            expect(PlayCard.callBackplayCard).toHaveBeenCalledWith(
                to, fd, cardContent, ctx.hasVariables, ctx.initCardContents, ctx.currentCards, ctx.card
            );
        } finally {
            CONFIG.FqCardEngine.options.betterChatMessages = previous;
        }
    });

    test("choix unique : n'émet pas de ChatMessage de choix", () => {
        const ctx = makeCtx();
        const to = {id: "discard-pile"};
        const fd = {XXX: undefined, YYY: undefined};
        const cardContent = ctx.firstChoice;

        window.FqCardEngineModule.playValidatedCard(to, fd, cardContent, ctx);

        expect(ChatMessage.create).not.toHaveBeenCalled();
    });
});
