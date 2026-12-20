import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import MulticlassOffer from "../../src/domain/interface/advancement/multiclass-offer.js";
import {MIN_MULTICLASS_LEVEL} from "../../src/domain/classes.js";

/**
 * Offre de multiclassage dans l'assistant de montée de niveau
 * (`src/domain/interface/advancement/multiclass-offer.js`).
 *
 * Ce que ces tests verrouillent, et pourquoi :
 *
 * — L'offre ne paraît qu'au premier écran d'une montée d'un niveau, à partir du
 *   plancher de multiclassage : après, le joueur a fait des choix que changer de
 *   classe jetterait.
 * — Changer de classe ne touche pas au personnage avant l'assistant de la
 *   nouvelle classe : l'assistant en cours est fermé sans rien appliquer, et
 *   seulement après confirmation. L'ajout est celui de la macro « Level Up »
 *   (`LevelUp.addClass`, couvert par `level-up.test.js`).
 *
 * Le rendu Handlebars reste hors Vitest : le gabarit est remplacé par un rendu
 * minimal des mêmes boutons, à partir des mêmes données.
 */

/** Une classe FQ du personnage. */
const monk = {id: "monk-1", name: "Moine", type: "class", system: {identifier: "monk", levels: 4, source: {custom: "FQ"}}};

/** L'index d'un compendium d'objets. */
function pack(id, entries) {
    return {
        documentName: "Item",
        metadata: {id},
        getIndex: vi.fn(async () => entries.map(([identifier, name]) => ({
            _id: identifier, name, img: `${identifier}.webp`, type: "class",
            system: {identifier, source: {custom: "FQ"}}
        })))
    };
}

/** Un assistant de dnd5e qui monte le Moine d'un niveau. */
function makeManager({level = MIN_MULTICLASS_LEVEL, classItem = monk} = {}) {
    const step = {type: "forward", flow: {}, class: {item: classItem, level: classItem.system.levels + 1}};
    const manager = {
        actor: {
            name: "Ayla",
            system: {details: {level}},
            items: {get: id => (id === monk.id ? monk : undefined)},
            classes: {monk},
            createEmbeddedDocuments: vi.fn(async () => [])
        },
        steps: [step, {type: "forward", automatic: true, class: {item: classItem, level: classItem.system.levels + 1}}],
        step,
        setPosition: vi.fn(),
        close: vi.fn(async () => undefined)
    };
    return manager;
}

/** Le contenu de l'assistant, tel que `advancement-manager.hbs` le pose. */
function mountManager() {
    const element = document.createElement("div");
    element.className = "application advancement manager";
    element.innerHTML = `<div class="flexcol"><div class="step"></div><nav class="flexrow"></nav></div>`;
    document.body.append(element);
    return element;
}

/** Rendu minimal du gabarit, à partir de ses données. */
function renderOffer(_template, data) {
    return `<details class="fq-multiclass"><p>${data.intro}</p>${data.classes.map(entry =>
        `<button type="button" data-fq-class-uuid="${entry.uuid}" data-fq-class-label="${entry.label}">${entry.label}</button>`
    ).join("")}</details>`;
}

const FIRST_SCREEN = {steps: {hasPrevious: false}};

let renderTemplate;
let consoleError;
let next;
let confirm;
let saved;
let forNewItem;

beforeEach(() => {
    renderTemplate = vi.spyOn(foundry.applications.handlebars, "renderTemplate").mockImplementation(
        async (template, data) => renderOffer(template, data));
    consoleError = vi.spyOn(console, "error").mockImplementation(() => {
    });
    next = {steps: [{}], render: vi.fn()};
    confirm = vi.fn(async () => true);
    forNewItem = vi.fn(() => next);
    saved = {
        packs: game.packs, items: game.items, fromUuid: globalThis.fromUuid,
        escapeHTML: foundry.utils.escapeHTML, isEmpty: foundry.utils.isEmpty
    };
    foundry.applications.api.DialogV2 = {confirm};
    foundry.utils.escapeHTML = value => String(value);
    foundry.utils.isEmpty = value => !value || Object.keys(value).length === 0;
    globalThis.dnd5e = {applications: {advancement: {AdvancementManager: {forNewItem}}}};
    game.packs = [
        pack("fq.classes", [["trapper", "Trappeur"], ["monk", "Moine"], ["elementalist", "Élémentaliste"]]),
        {documentName: "Actor", metadata: {id: "fq.monsters"}, getIndex: vi.fn()}
    ];
    game.items = {fromCompendium: vi.fn(source => ({
        name: source.name, system: {identifier: source.id, levels: 3, advancement: {hp: {}}}
    }))};
    globalThis.fromUuid = vi.fn(async uuid => ({id: uuid.split(".").pop(), name: "Trappeur"}));
});

afterEach(() => {
    renderTemplate.mockRestore();
    consoleError.mockRestore();
    delete foundry.applications.api.DialogV2;
    foundry.utils.escapeHTML = saved.escapeHTML;
    foundry.utils.isEmpty = saved.isEmpty;
    delete globalThis.dnd5e;
    game.packs = saved.packs;
    game.items = saved.items;
    globalThis.fromUuid = saved.fromUuid;
    document.body.innerHTML = "";
});

describe("MulticlassOffer.enhance", () => {
    it("propose, au premier écran, les classes FQ que le personnage n'a pas, en tête de l'étape", async () => {
        const element = mountManager();
        const manager = makeManager();

        await MulticlassOffer.enhance(manager, element, FIRST_SCREEN);

        const offer = element.querySelector(".fq-multiclass");
        expect(offer?.nextElementSibling?.classList.contains("step")).toBe(true);
        expect([...offer.querySelectorAll("button")].map(button => button.dataset.fqClassUuid))
            .toEqual(["Compendium.fq.classes.Item.elementalist", "Compendium.fq.classes.Item.trapper"]);
        expect(manager.setPosition).toHaveBeenCalled();
        // Seuls les compendiums d'objets sont lus.
        expect(game.packs[1].getIndex).not.toHaveBeenCalled();
    });

    it("dit quelle classe monte, à quel niveau, et le plancher", async () => {
        await MulticlassOffer.enhance(makeManager(), mountManager(), FIRST_SCREEN);

        const [, data] = renderTemplate.mock.calls[0];
        expect(data.intro).toBe("FQCARDENGINE.MulticlassOfferIntro"
            + JSON.stringify({class: "Moine", level: 5, min: MIN_MULTICLASS_LEVEL}));
    });

    it("ne propose rien sous le plancher de multiclassage", async () => {
        const element = mountManager();

        await MulticlassOffer.enhance(makeManager({level: MIN_MULTICLASS_LEVEL - 1}), element, FIRST_SCREEN);

        expect(element.querySelector(".fq-multiclass")).toBeNull();
        expect(game.packs[0].getIndex).not.toHaveBeenCalled();
    });

    it("ne propose rien après le premier écran", async () => {
        const element = mountManager();

        await MulticlassOffer.enhance(makeManager(), element, {steps: {hasPrevious: true}});

        expect(element.querySelector(".fq-multiclass")).toBeNull();
    });

    it("ne propose rien quand l'assistant ajoute une classe", async () => {
        const element = mountManager();
        const added = {...monk, id: "random-id", system: {...monk.system, levels: 0}};

        await MulticlassOffer.enhance(makeManager({classItem: added}), element, FIRST_SCREEN);

        expect(element.querySelector(".fq-multiclass")).toBeNull();
    });

    it("ne propose rien quand le personnage a déjà toutes les classes", async () => {
        game.packs = [pack("fq.classes", [["monk", "Moine"]])];
        const element = mountManager();

        await MulticlassOffer.enhance(makeManager(), element, FIRST_SCREEN);

        expect(element.querySelector(".fq-multiclass")).toBeNull();
    });

    it("ne pose rien si l'assistant a changé d'étape pendant la lecture des compendiums", async () => {
        const element = mountManager();
        const manager = makeManager();
        game.packs[0].getIndex.mockImplementationOnce(async () => {
            manager.step = manager.steps[1];
            return [];
        });

        await MulticlassOffer.enhance(manager, element, FIRST_SCREEN);

        expect(element.querySelector(".fq-multiclass")).toBeNull();
    });

    it("ne pose l'offre qu'une fois quand l'assistant se rend deux fois", async () => {
        const element = mountManager();
        const manager = makeManager();

        await Promise.all([
            MulticlassOffer.enhance(manager, element, FIRST_SCREEN),
            MulticlassOffer.enhance(manager, element, FIRST_SCREEN)
        ]);

        expect(element.querySelectorAll(".fq-multiclass")).toHaveLength(1);
    });
});

describe("MulticlassOffer — changement de classe", () => {
    /** Pose l'offre puis clique la classe donnée. */
    async function choose(identifier, manager = makeManager()) {
        const element = mountManager();
        await MulticlassOffer.enhance(manager, element, FIRST_SCREEN);
        element.querySelector(`button[data-fq-class-uuid$=".${identifier}"]`).click();
        // Le clic attend la confirmation, puis la classe, puis la fermeture.
        await vi.waitFor(() => expect(confirm).toHaveBeenCalled());
        await new Promise(resolve => setTimeout(resolve, 0));
        return manager;
    }

    it("demande confirmation, ferme l'assistant sans rien appliquer et ouvre celui de la nouvelle classe au niveau 1", async () => {
        const manager = await choose("trapper");

        expect(confirm.mock.calls[0][0].content).toContain("FQCARDENGINE.MulticlassConfirmContent"
            + JSON.stringify({class: "Trappeur", current: "Moine", level: 5}));
        expect(globalThis.fromUuid).toHaveBeenCalledWith("Compendium.fq.classes.Item.trapper");
        expect(manager.close).toHaveBeenCalledWith({skipConfirmation: true});
        expect(forNewItem).toHaveBeenCalledWith(manager.actor,
            expect.objectContaining({system: expect.objectContaining({levels: 1})}));
        expect(next.render).toHaveBeenCalledWith({force: true});
        expect(manager.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    });

    it("ne change rien quand le joueur renonce", async () => {
        confirm.mockResolvedValueOnce(false);

        const manager = await choose("trapper");

        expect(manager.close).not.toHaveBeenCalled();
        expect(forNewItem).not.toHaveBeenCalled();
    });
});
