import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import PackUtils from "../../src/core/utils/pack.utils.js";
import {
    DECK_SOURCE,
    FocusMemory,
    formatNumber,
    formatSigned,
    groupCopies,
    readFlowDeck,
    readLevelUpDeck,
    readNumber,
    sourceNote,
    whenInPage
} from "../../src/domain/interface/advancement/level-up-deck.js";
import {setLevelUpDraft} from "../../src/domain/interface/advancement/level-up-draft.js";
import DraftDeck from "../../src/domain/trading/draft-deck.js";

/**
 * Collecte des cartes qui fondent le conseil de montée de niveau
 * (`src/domain/interface/advancement/level-up-deck.js`).
 *
 * Ce que ces tests verrouillent : QUEL deck est lu. Le conseil doit suivre les
 * cartes que le joueur a choisi de jouer — celles du brouillon de l'étape
 * « Cartes » pendant la montée de niveau —, et ne se rabattre sur celles de la
 * classe que pour un personnage qui n'a pas encore de deck. Les cartes sont
 * fabriquées ; aucune donnée de carte réelle n'est lue.
 */

const ACTOR = {id: "actor-1"};
const CLASS_ITEM = {name: "Monk"};

/** Une carte de deck patron. */
function patternCard(name, level, maxSameCard = 1, choice = {}) {
    return {name, system: {fq: {level, maxSameCard, choices: [choice]}}};
}

let documentsFrom;

beforeEach(() => {
    game.cards = [];
    documentsFrom = vi.spyOn(PackUtils, "documentsFrom").mockResolvedValue([
        {name: "Witch Base", cards: [patternCard("Sort", 1, 2, {mana: "-1"})]},
        {
            name: "Monk Base",
            cards: [
                patternCard("Coup", 1, 6, {damage: "@str"}),
                patternCard("Parade", 2, 2),
                patternCard("Technique avancée", 5, 1, {mana: "-1"})
            ]
        }
    ]);
});

afterEach(() => {
    documentsFrom.mockRestore();
});

describe("groupCopies", () => {
    it("regroupe les exemplaires d'un deck par carte", () => {
        const groups = groupCopies([{name: "A"}, {name: "B"}, {name: "A"}, {name: "A"}]);
        expect(groups.map(({card, copies}) => [card.name, copies])).toEqual([["A", 3], ["B", 1]]);
    });

    it("tient un deck absent pour un deck vide", () => {
        expect(groupCopies(undefined)).toEqual([]);
    });
});

describe("readLevelUpDeck", () => {
    it("lit le deck de combat du personnage quand il en a un", async () => {
        game.cards = [
            {system: {fq: {type: "SPELLBOOK", owner: ACTOR.id}}, cards: [{name: "Grimoire", system: {fq: {choices: []}}}]},
            {system: {fq: {type: "DECK", owner: "autre"}}, cards: [{name: "Autre", system: {fq: {choices: []}}}]},
            {
                system: {fq: {type: "DECK", owner: ACTOR.id}},
                cards: [
                    {name: "A", system: {fq: {choices: [{mana: "-1"}]}}},
                    {name: "A", system: {fq: {choices: [{mana: "-1"}]}}},
                    {name: "B", system: {fq: {choices: [{}]}}}
                ]
            }
        ];

        const {source, summary} = await readLevelUpDeck(ACTOR, CLASS_ITEM, 3);

        expect(source).toBe(DECK_SOURCE.deck);
        expect(summary).toMatchObject({distinct: 2, copies: 3, mana: {cards: 1, copies: 2}});
        expect(documentsFrom).not.toHaveBeenCalled();
    });

    it("se rabat sur les cartes débloquées de la classe quand il n'y a pas de deck", async () => {
        const {source, summary} = await readLevelUpDeck(ACTOR, CLASS_ITEM, 2);

        expect(source).toBe(DECK_SOURCE.classCards);
        // Deux cartes débloquées au niveau 2, en autant d'exemplaires que le deck en recevra.
        expect(summary).toMatchObject({distinct: 2, copies: 8, mana: {cards: 0}});
        expect(summary.abilities.str).toMatchObject({cards: 1, copies: 6});
    });

    it("se rabat aussi sur la classe quand le deck existe mais ne porte aucune carte", async () => {
        game.cards = [{system: {fq: {type: "DECK", owner: ACTOR.id}}, cards: []}];

        expect((await readLevelUpDeck(ACTOR, CLASS_ITEM, 1)).source).toBe(DECK_SOURCE.classCards);
    });

    it("ne rend rien quand la classe n'a ni deck patron ni carte débloquée", async () => {
        expect(await readLevelUpDeck(ACTOR, {name: "Inconnue"}, 3)).toEqual({source: null, summary: null});
        expect(await readLevelUpDeck(ACTOR, CLASS_ITEM, 0)).toEqual({source: null, summary: null});
    });
});

describe("readFlowDeck", () => {
    const makeFlow = () => ({level: 2, advancement: {actor: ACTOR, item: CLASS_ITEM}});

    it("ne lit le compendium qu'une fois par flux", async () => {
        const flow = makeFlow();

        const first = await readFlowDeck(flow);
        const second = await readFlowDeck(flow);
        await readFlowDeck(makeFlow());

        expect(second).toBe(first);
        expect(documentsFrom).toHaveBeenCalledTimes(2);
    });

    it("suit le brouillon de l'étape « Cartes », relu à chaque rendu", async () => {
        const manager = {};
        const flow = {...makeFlow(), manager};
        const draft = new DraftDeck({cards: [patternCard("Coup", 1, 6, {damage: "@str"})]});
        setLevelUpDraft(manager, draft);

        const before = await readFlowDeck(flow);
        await draft.createEmbeddedDocuments("Card", [patternCard("Sort", 1, 2, {mana: "-1"})]);
        const after = await readFlowDeck(flow);

        expect(before.source).toBe(DECK_SOURCE.deck);
        expect(before.summary.copies).toBe(1);
        expect(after.summary.copies).toBe(2);
        expect(after.summary.mana.copies).toBe(1);
        expect(documentsFrom).not.toHaveBeenCalled();
    });

    it("se rabat sur la lecture habituelle quand le brouillon est vide", async () => {
        const manager = {};
        setLevelUpDraft(manager, new DraftDeck({cards: []}));

        expect((await readFlowDeck({...makeFlow(), manager})).source).toBe(DECK_SOURCE.classCards);
    });

    it("oublie une lecture qui a échoué, pour la retenter", async () => {
        const flow = makeFlow();
        documentsFrom.mockRejectedValueOnce(new Error("compendium indisponible"));

        await expect(readFlowDeck(flow)).rejects.toThrow("compendium indisponible");
        expect((await readFlowDeck(flow)).source).toBe(DECK_SOURCE.classCards);
    });
});

describe("sourceNote", () => {
    it("dit d'où vient le conseil, en exemplaires comme les raisons qu'il affiche", () => {
        const summary = {copies: 20, distinct: 9};
        expect(sourceNote(DECK_SOURCE.deck, summary))
            .toBe("FQCARDENGINE.LevelUpSourceDeck" + JSON.stringify({count: 20}));
        expect(sourceNote(DECK_SOURCE.classCards, summary))
            .toBe("FQCARDENGINE.LevelUpSourceClass" + JSON.stringify({count: 20}));
        expect(sourceNote(null, null)).toBe("");
    });
});

describe("readNumber", () => {
    it("rend la première valeur numérique trouvée, du chemin préféré au repli", () => {
        const actor = {system: {movement: {walk: "30", speeds: {walk: 35}}}};
        expect(readNumber(actor, ["system.movement.speeds.walk", "system.movement.walk"])).toBe(35);
        expect(readNumber(actor, ["system.movement.fly", "system.movement.walk"])).toBe(30);
    });

    it("garde un zéro, et saute le vide et le non numérique", () => {
        const actor = {a: 0, b: "", c: null, d: "abc", e: 4};
        expect(readNumber(actor, ["a", "e"])).toBe(0);
        expect(readNumber(actor, ["b", "c", "d", "e"])).toBe(4);
        expect(readNumber(actor, ["b", "missing.path"])).toBe(0);
    });
});

describe("formatNumber et formatSigned", () => {
    it("arrondit à une décimale et signe les modificateurs", () => {
        expect(formatNumber(12)).toBe("12");
        expect(formatNumber(5.6667)).toBe(new Intl.NumberFormat(undefined, {maximumFractionDigits: 1}).format(5.7));
        expect(formatSigned(2)).toMatch(/^\+2$/);
        expect(formatSigned(0)).toMatch(/^\+0$/);
        expect(formatSigned(-1)).toMatch(/1$/);
        expect(formatSigned(-1)).not.toMatch(/^\+/);
    });
});

describe("whenInPage", () => {
    afterEach(() => {
        document.body.innerHTML = "";
    });

    it("agit tout de suite sur un élément déjà dans la page", () => {
        const element = document.createElement("form");
        document.body.append(element);
        const callback = vi.fn();

        whenInPage(element, callback);

        expect(callback).toHaveBeenCalledTimes(1);
    });

    it("attend que l'élément soit inséré à la fin des tâches en cours", async () => {
        const element = document.createElement("form");
        const callback = vi.fn();

        whenInPage(element, callback);
        expect(callback).not.toHaveBeenCalled();

        document.body.append(element);
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(callback).toHaveBeenCalledTimes(1);
    });

    it("renonce pour un élément qui n'est jamais inséré", async () => {
        const callback = vi.fn();

        whenInPage(document.createElement("form"), callback);
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(callback).not.toHaveBeenCalled();
    });
});

describe("FocusMemory", () => {
    const button = disabled => ({disabled, focus: vi.fn()});

    it("rend le focus au bouton retenu, une seule fois", () => {
        const memory = new FocusMemory();
        const flow = {};
        const add = button(false);
        const find = vi.fn((_tile, step) => (step === "add" ? add : button(false)));

        memory.remember(flow, "mana", "add");
        memory.restore(flow, find);
        memory.restore(flow, find);

        expect(find).toHaveBeenCalledWith("mana", "add");
        expect(add.focus).toHaveBeenCalledTimes(1);
    });

    it("passe au bouton voisin quand le bouton retenu vient de se désactiver", () => {
        const memory = new FocusMemory();
        const flow = {};
        const add = button(true);
        const remove = button(false);

        memory.remember(flow, "mana", "add");
        memory.restore(flow, (_tile, step) => (step === "add" ? add : remove));

        expect(add.focus).not.toHaveBeenCalled();
        expect(remove.focus).toHaveBeenCalledTimes(1);
    });

    it("ne fait rien pour un flux où rien n'a été actionné, ni quand la tuile a disparu", () => {
        const memory = new FocusMemory();
        const find = vi.fn(() => null);

        memory.restore({}, find);
        expect(find).not.toHaveBeenCalled();

        const flow = {};
        memory.remember(flow, "mana", "add");
        expect(() => memory.restore(flow, find)).not.toThrow();
    });
});
