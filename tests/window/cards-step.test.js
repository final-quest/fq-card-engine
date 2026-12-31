import {afterEach, beforeAll, beforeEach, describe, expect, it, vi} from "vitest";
import PackUtils from "../../src/core/utils/pack.utils.js";
import CardGenerated from "../../src/domain/engine/shared/card-generated.js";
import TradingCards, {DECK_TYPE, NEUTRAL_PATTERN_DECK_NAME} from "../../src/domain/trading/trading-cards.js";
import DraftDeck from "../../src/domain/trading/draft-deck.js";
import SpellbookView from "../../src/domain/interface/window/spellbook-view.js";
import CardsStep, {CardsAdvancement, cardsFlowClass} from "../../src/domain/interface/advancement/cards-step.js";
import {levelUpDraft} from "../../src/domain/interface/advancement/level-up-draft.js";

/**
 * Étape « Cartes » de la montée de niveau
 * (`src/domain/interface/advancement/cards-step.js`).
 *
 * Ce que ces tests verrouillent : l'étape ne s'insère qu'une fois, en tête,
 * quand une classe FQ monte chez un personnage qui a déjà un deck ; elle
 * présente les cartes des niveaux VISÉS et marque celles que la montée apporte ;
 * elle compose un brouillon, jamais le deck réel ; l'assistant s'élargit pour
 * elle et reprend sa largeur ailleurs. Le flux de dnd5e est simulé au plus
 * juste : options, avancement, niveau.
 */

/** La classe de flux V2 de dnd5e, réduite à ce que l'étape en hérite. */
class FakeAdvancementFlowV2 {
    static PARTS = {header: {template: "dnd5e-header.hbs"}, content: {template: "dnd5e-summary.hbs"}};

    constructor(options) {
        this.options = options;
        this.element = document.createElement("form");
    }

    get advancement() {
        return this.options.document;
    }

    get level() {
        return this.options.level;
    }

    async _onRender() {}

    _onClose() {}
}

/** Une classe FQ, ou d'une autre source. */
function classItem(name, levels, source = "FQ") {
    return {name, type: "class", system: {levels, source: {custom: source}}};
}

/** Une carte de deck patron. */
function card(name, level) {
    return {id: `id-${name}`, name, face: 0, back: {img: ""}, faces: [{img: "", text: ""}],
        system: {fq: {level, maxSameCard: 1}}};
}

const PATTERNS = [
    {name: "Monk Base", cards: [card("Paume", 1), card("Rafale", 2), card("Vent", 3)]},
    {name: "Witch Base", cards: [card("Malédiction", 1)]},
    {name: NEUTRAL_PATTERN_DECK_NAME, cards: [card("Potion", 1), card("Second souffle", 3)]}
];

/** Un deck réel, dont l'étape ne doit jamais toucher les cartes. */
function realDeck() {
    return {
        cards: [{id: "c1", name: "Paume"}],
        system: {fq: {type: "DECK", minSize: 1}},
        createEmbeddedDocuments: vi.fn(),
        deleteEmbeddedDocuments: vi.fn()
    };
}

/**
 * Un assistant de montée de niveau : la classe monte d'un niveau, puis une
 * étape automatique de fin, comme `createLevelChangeSteps`.
 */
function levelUpManager({monk = classItem("Monk", 2), steps} = {}) {
    const workingMonk = classItem("Monk", monk.system.levels + 1);
    const manager = {
        actor: {id: "actor-1", classes: {monk}},
        steps: steps ?? [
            {type: "forward", flow: {}, class: {item: workingMonk, level: monk.system.levels + 1}},
            {type: "forward", automatic: true, class: {item: workingMonk, level: monk.system.levels + 1}}
        ],
        stepIndex: 0,
        options: {position: {width: 460}},
        position: {width: 460},
        setPosition: vi.fn(),
        get step() {
            return this.steps[this.stepIndex];
        }
    };
    return manager;
}

let deck;

beforeAll(() => {
    globalThis.dnd5e = {applications: {advancement: {AdvancementFlowV2: FakeAdvancementFlowV2}}};
});

beforeEach(() => {
    game.combat = null;
    deck = realDeck();
    vi.spyOn(TradingCards, "getFirstDeck").mockImplementation((_actorId, type) => (type === DECK_TYPE ? deck : undefined));
    vi.spyOn(PackUtils, "documentsFrom").mockResolvedValue(PATTERNS);
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe("CardsStep.levels", () => {
    it("lit les niveaux avant la montée sur le personnage, et ceux visés dans les étapes", () => {
        expect(CardsStep.levels(levelUpManager())).toEqual({current: {Monk: 2}, target: {Monk: 3}});
    });

    it("compte une classe ajoutée par le multiclassage à son premier niveau", () => {
        const witch = classItem("Witch", 1);
        const manager = levelUpManager({steps: [{type: "forward", flow: {}, class: {item: witch, level: 1}}]});

        expect(CardsStep.levels(manager)).toEqual({current: {Monk: 2}, target: {Monk: 2, Witch: 1}});
    });
});

describe("CardsStep.plan", () => {
    it("n'en veut pas sans deck : la première classe d'un personnage fait naître le sien", () => {
        deck = undefined;

        expect(CardsStep.plan(levelUpManager())).toBeNull();
    });

    it("n'en veut pas pour une descente de niveau", () => {
        const manager = levelUpManager();
        manager.steps.push({type: "reverse", flow: {}});

        expect(CardsStep.plan(manager)).toBeNull();
    });

    it("n'en veut pas pour une classe qui n'est pas FQ", () => {
        const fighter = classItem("Fighter", 3, "SRD");
        const manager = levelUpManager({steps: [{type: "forward", flow: {}, class: {item: fighter, level: 3}}]});

        expect(CardsStep.plan(manager)).toBeNull();
    });

    it("n'en veut pas quand aucun niveau ne monte", () => {
        const manager = levelUpManager();
        manager.steps = manager.steps.map(step => ({...step, class: {...step.class, level: 2}}));

        expect(CardsStep.plan(manager)).toBeNull();
    });
});

describe("CardsStep.insert", () => {
    it("pose l'étape en tête, sur la classe et le niveau de la première étape de classe", () => {
        const manager = levelUpManager();
        const firstClass = manager.steps[0].class;

        CardsStep.insert(manager);

        expect(manager.steps).toHaveLength(3);
        const [step] = manager.steps;
        expect(step.type).toBe("forward");
        expect(step.automatic).toBeUndefined();
        expect(step.class).toEqual({item: firstClass.item, level: 3});
        expect(step.flow).toBeInstanceOf(cardsFlowClass());
        expect(step.flow.level).toBe(3);
        expect(step.flow.advancement).toBeInstanceOf(CardsAdvancement);
        expect(step.flow.advancement.item).toBe(firstClass.item);
        expect(step.flow.advancement.plan.target).toEqual({Monk: 3});
    });

    it("dépose un brouillon du deck réel, que l'étape et les tuiles partagent", () => {
        const manager = levelUpManager();

        CardsStep.insert(manager);

        const draft = levelUpDraft(manager);
        expect(draft).toBeInstanceOf(DraftDeck);
        expect(draft.cards.map(entry => entry.id)).toEqual(["c1"]);
        expect(manager.steps[0].flow.advancement.plan.draft).toBe(draft);
    });

    it("ne s'insère qu'une fois, et seulement au premier rendu", () => {
        const manager = levelUpManager();
        CardsStep.insert(manager);
        CardsStep.insert(manager);
        expect(manager.steps).toHaveLength(3);

        const later = levelUpManager();
        later.stepIndex = 1;
        CardsStep.insert(later);
        later.stepIndex = 0;
        CardsStep.insert(later);
        expect(later.steps).toHaveLength(2);
        expect(levelUpDraft(later)).toBeNull();
    });

    it("ne touche à rien quand l'assistant n'en veut pas", () => {
        deck = undefined;
        const manager = levelUpManager();

        CardsStep.insert(manager);

        expect(manager.steps).toHaveLength(2);
        expect(levelUpDraft(manager)).toBeNull();
    });
});

describe("CardsStep.readLibrary", () => {
    it("présente les cartes des niveaux visés et nomme celles que la montée apporte", async () => {
        const {library, newNames} = await CardsStep.readLibrary({current: {Monk: 2}, target: {Monk: 3}});

        expect(library.cards.contents.map(entry => entry.name))
            .toEqual(["Paume", "Rafale", "Vent", "Potion", "Second souffle"]);
        expect(library.cards.get("id-Vent").name).toBe("Vent");
        expect([...newNames]).toEqual(["Vent", "Second souffle"]);
    });

    it("ajoute les cartes acquises, et ne marque nouvelles que celles du niveau actuel", async () => {
        const acquired = [
            {reference: "ref-ancienne", at: 1},
            {reference: "ref-booster", at: 2},
            {reference: "ref-paume", at: 2}
        ];
        const cards = {"ref-ancienne": card("Ancienne", 1), "ref-booster": card("Booster", 3), "ref-paume": card("Paume", 1)};
        vi.spyOn(CardGenerated, "resolveCompendiumCards")
            .mockImplementation(async references => references.map(reference => cards[reference]));
        const actor = {flags: {"fq-card-engine": {acquiredCards: acquired}}};

        const {library, newNames} = await CardsStep.readLibrary({current: {Monk: 2}, target: {Monk: 3}, actor});

        expect(library.cards.contents.map(entry => entry.name))
            .toEqual(["Paume", "Rafale", "Vent", "Potion", "Second souffle", "Ancienne", "Booster"]);
        expect([...newNames]).toEqual(["Vent", "Second souffle", "Booster"]);
    });
});

describe("CardsStep.intro", () => {
    it("annonce les nouvelles cartes, ou leur absence", () => {
        expect(CardsStep.intro(2)).toBe("FQCARDENGINE.LevelUpCardsIntro{\"count\":2}");
        expect(CardsStep.intro(0)).toBe("FQCARDENGINE.LevelUpCardsIntroNone");
    });
});

describe("CardsStep.fitManager", () => {
    it("élargit l'assistant sur l'étape « Cartes », centré", () => {
        const manager = levelUpManager();
        CardsStep.insert(manager);
        const width = Math.min(1280, Math.round(window.innerWidth * 0.9));

        CardsStep.fitManager(manager);

        expect(manager.setPosition).toHaveBeenCalledWith({
            width,
            left: Math.max(0, Math.round((window.innerWidth - width) / 2))
        });
    });

    it("lui rend sa largeur sur les autres étapes, et ne bouge rien qui soit déjà en place", () => {
        const manager = levelUpManager();
        CardsStep.insert(manager);
        manager.stepIndex = 1;

        CardsStep.fitManager(manager);
        expect(manager.setPosition).not.toHaveBeenCalled();

        manager.position.width = 1200;
        CardsStep.fitManager(manager);
        expect(manager.setPosition).toHaveBeenCalledWith(expect.objectContaining({width: 460}));
    });
});

describe("Le flux de l'étape", () => {
    /** Le flux inséré dans un assistant de montée de niveau. */
    function insertedFlow() {
        const manager = levelUpManager();
        CardsStep.insert(manager);
        return manager.steps[0].flow;
    }

    it("ne soumet rien à chaque changement : les filtres de la vue sont des champs du formulaire", () => {
        expect(cardsFlowClass().DEFAULT_OPTIONS.form).toEqual({submitOnChange: false});
        expect(cardsFlowClass().PARTS.header).toEqual(FakeAdvancementFlowV2.PARTS.header);
    });

    it("rend la vue du grimoire sur la bibliothèque et le brouillon, et la garde d'un rendu à l'autre", async () => {
        const flow = insertedFlow();

        const context = await flow._prepareContentContext({}, {});
        const view = flow.view;
        await flow._prepareContentContext({}, {});

        expect(view).toBeInstanceOf(SpellbookView);
        expect(flow.view).toBe(view);
        expect(view.deck).toBe(flow.advancement.plan.draft);
        expect(context.intro).toBe("FQCARDENGINE.LevelUpCardsIntro{\"count\":2}");
        expect(context.deckSize).toBe(1);
        expect(context.groups.length).toBeGreaterThan(0);
    });

    it("chiffre les cartes pour la copie de travail de l'assistant : c'est elle que la montée fait évoluer", async () => {
        const manager = levelUpManager();
        manager.clone = {id: "actor-1", system: {abilities: {str: {mod: 4}}}};
        CardsStep.insert(manager);
        const flow = manager.steps[0].flow;

        await flow._prepareContentContext({}, {});

        expect(flow.view.actor).toBe(manager.clone);
    });

    it("à défaut de copie de travail, chiffre les cartes pour la fiche du personnage", async () => {
        const manager = levelUpManager();
        CardsStep.insert(manager);
        const flow = manager.steps[0].flow;

        await flow._prepareContentContext({}, {});

        expect(flow.view.actor).toBe(manager.actor);
    });

    it("compose le brouillon au clic, jamais le deck réel", async () => {
        const flow = insertedFlow();
        await flow._prepareContentContext({}, {});
        const target = document.createElement("div");
        target.dataset.cardId = "id-Vent";
        target.appendChild(Object.assign(document.createElement("div"), {className: "fq-card-inner"}));

        await cardsFlowClass().DEFAULT_OPTIONS.actions.fqAddCopy.call(flow, new Event("click"), target);

        expect(flow.advancement.plan.draft.cards.map(entry => entry.name)).toEqual(["Paume", "Vent"]);
        expect(deck.createEmbeddedDocuments).not.toHaveBeenCalled();
    });

    it("n'a rien à écrire sur le personnage, et attend toujours le joueur", async () => {
        const flow = insertedFlow();

        await expect(flow._handleForm()).resolves.toBeUndefined();
        await expect(flow.advancement.automaticApplicationValue()).resolves.toBe(false);
        await expect(flow.advancement.reverse()).resolves.toEqual({});
    });
});
