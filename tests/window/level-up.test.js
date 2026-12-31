import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import LevelUp from "../../src/domain/interface/advancement/level-up.js";
import ClassLevelGates from "../../src/domain/interface/advancement/class-level-gates.js";

// Les préalables ont leurs propres tests (`class-level-gates.test.js`) : ici,
// seul compte QUAND la montée de niveau y passe, et ce qu'elle fait de leur
// réponse. Un préalable est inscrit, comme le ferait un module de contenu.
const gate = vi.fn(async () => true);
ClassLevelGates.register(gate);
import {MAX_CLASS_LEVEL, MIN_MULTICLASS_LEVEL} from "../../src/domain/classes.js";

/**
 * Montée de niveau de la macro « Level Up »
 * (`src/domain/interface/advancement/level-up.js`), que les autres modules
 * appellent par `FqCardEngineModule.levelUp`.
 *
 * Ce que ces tests verrouillent, et pourquoi :
 *
 * — La montée reste fermée tant que la barre d'expérience n'est pas pleine, sauf
 *   à une table sans expérience : c'est le MJ qui l'ouvre.
 * — Sous le plancher de multiclassage, aucune autre classe n'est proposée, et
 *   les compendiums ne sont même pas lus ; une première classe, elle, l'est
 *   toujours.
 * — Le personnage ne change que par l'assistant de dnd5e quand il a des étapes
 *   à jouer ; sans étape, la classe monte ou s'ajoute directement.
 * — L'appelant apprend ce qui s'est passé : l'assistant ouvert (les gains ne
 *   sont écrits qu'à sa validation), un niveau déjà écrit, ou rien — FQ Arcades
 *   en dépend pour faire souffler le héros après sa montée.
 */

/** Une classe FQ du personnage. */
function fqClass(id, identifier, levels) {
    return {
        id, name: identifier.toUpperCase(), type: "class",
        system: {identifier, levels, source: {custom: "FQ"}},
        update: vi.fn(async function (changes) {
            this.system.levels = changes["system.levels"];
        })
    };
}

/** Un personnage prêt à monter : barre d'expérience pleine. */
function makeActor({level = 2, classes = [], xp = {value: 900, max: 900}, ...rest} = {}) {
    const byId = new Map(classes.map(item => [item.id, item]));
    return {
        name: "Ayla",
        type: "character",
        isOwner: true,
        system: {details: {level, xp}},
        items: {get: id => byId.get(id)},
        // Les classes du personnage par identifiant, comme `Actor5e#classes`.
        classes: Object.fromEntries(classes.map(item => [item.system.identifier, item])),
        createEmbeddedDocuments: vi.fn(async () => []),
        ...rest
    };
}

/** L'index d'un compendium d'objets. */
function pack(id, identifiers) {
    return {
        documentName: "Item",
        metadata: {id},
        getIndex: vi.fn(async () => identifiers.map(identifier => ({
            _id: identifier, name: identifier.toUpperCase(), img: `${identifier}.webp`, type: "class",
            system: {identifier, source: {custom: "FQ"}}
        })))
    };
}

let settings;
let manager;
let prompt;
let saved;

beforeEach(() => {
    settings = {"levelingMode": "xp", "disableAdvancements": false};
    saved = {
        packs: game.packs, items: game.items, fromUuid: globalThis.fromUuid,
        isEmpty: foundry.utils.isEmpty, dnd5eConfig: CONFIG.DND5E, settingsGet: game.settings.get
    };
    game.settings.get = vi.fn((_scope, key) => settings[key]);
    CONFIG.DND5E = {...CONFIG.DND5E, maxLevel: 20};
    manager = {steps: [{}], render: vi.fn()};
    globalThis.dnd5e = {
        applications: {
            advancement: {
                AdvancementManager: {forLevelChange: vi.fn(() => manager), forNewItem: vi.fn(() => manager)}
            }
        }
    };
    gate.mockClear().mockResolvedValue(true);
    prompt = vi.fn(async () => null);
    foundry.applications.api.DialogV2 = {prompt};
    foundry.utils.isEmpty = value => !value || Object.keys(value).length === 0;
    game.packs = [pack("fq.classes", ["monk", "trapper", "elementalist"])];
    game.items = {fromCompendium: vi.fn(source => ({
        name: source.name, system: {identifier: source.identifier, levels: 3, advancement: {hp: {}}}
    }))};
    globalThis.fromUuid = vi.fn(async uuid => ({name: "TRAPPER", identifier: uuid.split(".").pop()}));
});

afterEach(() => {
    game.packs = saved.packs;
    game.items = saved.items;
    globalThis.fromUuid = saved.fromUuid;
    foundry.utils.isEmpty = saved.isEmpty;
    CONFIG.DND5E = saved.dnd5eConfig;
    game.settings.get = saved.settingsGet;
    delete foundry.applications.api.DialogV2;
    delete globalThis.dnd5e;
});

describe("LevelUp.refusal", () => {
    it("laisse monter un personnage dont la barre d'expérience est pleine", () => {
        expect(LevelUp.refusal(makeActor())).toBeNull();
    });

    it("dit pourquoi un personnage ne peut pas monter", () => {
        expect(LevelUp.refusal(undefined)).toBe("FQCARDENGINE.LevelUpNoActor");
        expect(LevelUp.refusal(makeActor({type: "npc"})))
            .toBe("FQCARDENGINE.LevelUpNotACharacter" + JSON.stringify({actor: "Ayla"}));
        expect(LevelUp.refusal(makeActor({isOwner: false})))
            .toBe("FQCARDENGINE.LevelUpNotOwner" + JSON.stringify({actor: "Ayla"}));
        expect(LevelUp.refusal(makeActor({level: 20})))
            .toBe("FQCARDENGINE.LevelUpMaxCharacterLevel" + JSON.stringify({actor: "Ayla", max: 20}));
    });

    it("garde la montée fermée tant que l'expérience n'est pas pleine, sauf à une table sans expérience", () => {
        const actor = makeActor({xp: {value: 300, max: 900}});

        expect(LevelUp.refusal(actor)).toBe("FQCARDENGINE.LevelUpNotEnoughXp" + JSON.stringify({value: 300, max: 900}));
        settings.levelingMode = "noxp";
        expect(LevelUp.refusal(actor)).toBeNull();
    });
});

describe("LevelUp.readChoices", () => {
    it("sous le plancher, ne propose que les classes prises, sans lire les compendiums", async () => {
        const actor = makeActor({level: MIN_MULTICLASS_LEVEL - 1, classes: [fqClass("m", "monk", 3)]});

        const choices = await LevelUp.readChoices(actor);

        expect(choices.raise.map(entry => entry.value)).toEqual(["level:m"]);
        expect(choices.add).toEqual([]);
        expect(choices.locked).toBe(true);
        expect(game.packs[0].getIndex).not.toHaveBeenCalled();
    });

    it("au plancher, propose aussi les classes FQ que le personnage n'a pas", async () => {
        const actor = makeActor({level: MIN_MULTICLASS_LEVEL, classes: [fqClass("m", "monk", 4)]});

        const choices = await LevelUp.readChoices(actor);

        expect(choices.locked).toBe(false);
        expect(choices.add.map(entry => entry.value))
            .toEqual(["new:Compendium.fq.classes.Item.elementalist", "new:Compendium.fq.classes.Item.trapper"]);
    });

    it("propose toujours une première classe", async () => {
        const choices = await LevelUp.readChoices(makeActor({level: 0}));

        expect(choices.locked).toBe(false);
        expect(choices.add).toHaveLength(3);
    });

    it("ne propose plus de monter une classe au plafond, et la nomme", async () => {
        const actor = makeActor({level: 14, classes: [fqClass("m", "monk", MAX_CLASS_LEVEL), fqClass("t", "trapper", 2)]});

        const choices = await LevelUp.readChoices(actor);

        expect(choices.raise.map(entry => entry.value)).toEqual(["level:t"]);
        expect(choices.maxed).toEqual(["MONK"]);
    });
});

describe("LevelUp.open", () => {
    it("n'ouvre rien et prévient quand la montée est refusée", async () => {
        expect(await LevelUp.open(makeActor({xp: {value: 0, max: 900}}))).toBe(false);

        expect(ui.notifications.warn).toHaveBeenCalledWith(expect.stringContaining("FQCARDENGINE.LevelUpNotEnoughXp"));
        expect(prompt).not.toHaveBeenCalled();
    });

    it("monte directement la seule classe possible, sans fenêtre de choix", async () => {
        const monk = fqClass("m", "monk", 2);

        expect(await LevelUp.open(makeActor({level: 2, classes: [monk]}))).toBe(manager);

        expect(prompt).not.toHaveBeenCalled();
        expect(dnd5e.applications.advancement.AdvancementManager.forLevelChange).toHaveBeenCalledWith(expect.anything(), "m", 1);
        expect(manager.render).toHaveBeenCalledWith({force: true});
    });

    it("demande quoi faire quand plusieurs chemins s'offrent, et suit le choix", async () => {
        prompt.mockResolvedValueOnce("new:Compendium.fq.classes.Item.trapper");
        const actor = makeActor({level: MIN_MULTICLASS_LEVEL, classes: [fqClass("m", "monk", 4)]});

        await LevelUp.open(actor);

        expect(prompt).toHaveBeenCalledTimes(1);
        expect(globalThis.fromUuid).toHaveBeenCalledWith("Compendium.fq.classes.Item.trapper");
        expect(dnd5e.applications.advancement.AdvancementManager.forNewItem).toHaveBeenCalledWith(actor,
            expect.objectContaining({system: expect.objectContaining({levels: 1})}));
    });

    it("ne fait rien quand le joueur ferme la fenêtre", async () => {
        const monk = fqClass("m", "monk", 4);

        expect(await LevelUp.open(makeActor({level: MIN_MULTICLASS_LEVEL, classes: [monk]}))).toBe(false);

        expect(dnd5e.applications.advancement.AdvancementManager.forLevelChange).not.toHaveBeenCalled();
        expect(monk.update).not.toHaveBeenCalled();
    });

    it("prévient quand il n'y a rien à proposer", async () => {
        game.packs = [];

        await LevelUp.open(makeActor({level: 14, classes: [fqClass("m", "monk", MAX_CLASS_LEVEL)]}));

        expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.LevelUpNoChoice" + JSON.stringify({actor: "Ayla"}));
    });

    it("vise le jeton sélectionné à défaut de personnage donné", () => {
        const actor = makeActor();
        const saveTokens = globalThis.canvas.tokens.controlled;
        globalThis.canvas.tokens.controlled = [{actor}];

        expect(LevelUp.targetActor()).toBe(actor);
        globalThis.canvas.tokens.controlled = saveTokens;
    });
});

describe("LevelUp.raiseClass", () => {
    it("monte la classe directement quand l'assistant n'a aucune étape", async () => {
        manager.steps = [];
        const monk = fqClass("m", "monk", 2);

        expect(await LevelUp.raiseClass(makeActor({classes: [monk]}), monk)).toBe(true);

        expect(monk.update).toHaveBeenCalledWith({"system.levels": 3});
        expect(ui.notifications.info).toHaveBeenCalledWith("FQCARDENGINE.LevelUpApplied" + JSON.stringify({class: "MONK", level: 3}));
    });

    it("revérifie le plafond au moment d'appliquer", async () => {
        const monk = fqClass("m", "monk", MAX_CLASS_LEVEL);

        await LevelUp.raiseClass(makeActor({classes: [monk]}), monk);

        expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.MaxClassLevelReached" + JSON.stringify({max: MAX_CLASS_LEVEL}));
        expect(monk.update).not.toHaveBeenCalled();
    });

    it("signale une classe introuvable", async () => {
        await LevelUp.raiseClass(makeActor(), undefined);

        expect(ui.notifications.error).toHaveBeenCalledWith("FQCARDENGINE.LevelUpClassNotFound");
    });

    it("passe par les préalables du niveau que la classe atteint AVANT l'assistant", async () => {
        const monk = fqClass("m", "monk", 2);
        const actor = makeActor({classes: [monk]});

        expect(await LevelUp.raiseClass(actor, monk)).toBe(manager);

        expect(gate).toHaveBeenCalledWith(actor, monk, 3);
        expect(gate.mock.invocationCallOrder[0])
            .toBeLessThan(dnd5e.applications.advancement.AdvancementManager.forLevelChange.mock.invocationCallOrder[0]);
    });

    it("n'engage rien quand un préalable retient le niveau", async () => {
        gate.mockResolvedValue(false);
        const monk = fqClass("m", "monk", 2);

        expect(await LevelUp.raiseClass(makeActor({classes: [monk]}), monk)).toBe(false);

        expect(dnd5e.applications.advancement.AdvancementManager.forLevelChange).not.toHaveBeenCalled();
        expect(monk.update).not.toHaveBeenCalled();
    });

    it("ne passe par aucun préalable pour une classe au plafond", async () => {
        const monk = fqClass("m", "monk", MAX_CLASS_LEVEL);

        await LevelUp.raiseClass(makeActor({classes: [monk]}), monk);

        expect(gate).not.toHaveBeenCalled();
    });
});

describe("LevelUp.addClass", () => {
    it("ouvre l'assistant de la nouvelle classe au niveau 1 et le rend", async () => {
        const actor = makeActor();

        expect(await LevelUp.addClass(actor, "Compendium.fq.classes.Item.trapper")).toBe(manager);

        expect(dnd5e.applications.advancement.AdvancementManager.forNewItem).toHaveBeenCalledWith(actor,
            expect.objectContaining({system: expect.objectContaining({levels: 1})}));
        expect(manager.render).toHaveBeenCalledWith({force: true});
    });

    it("ajoute la classe directement quand elle n'a aucune étape à jouer", async () => {
        manager.steps = [];
        const actor = makeActor();

        expect(await LevelUp.addClass(actor, "Compendium.fq.classes.Item.trapper")).toBe(true);

        expect(actor.createEmbeddedDocuments).toHaveBeenCalledWith("Item",
            [expect.objectContaining({system: expect.objectContaining({levels: 1})})]);
        expect(ui.notifications.info).toHaveBeenCalledWith(expect.stringContaining("FQCARDENGINE.LevelUpClassAdded"));
    });

    it("passe par les préalables du niveau 1 sur l'entrée de compendium, AVANT l'assistant", async () => {
        const actor = makeActor();

        await LevelUp.addClass(actor, "Compendium.fq.classes.Item.trapper");

        expect(gate).toHaveBeenCalledWith(actor, {name: "TRAPPER", identifier: "trapper"}, 1);
        expect(gate.mock.invocationCallOrder[0])
            .toBeLessThan(dnd5e.applications.advancement.AdvancementManager.forNewItem.mock.invocationCallOrder[0]);
    });

    it("ne prend pas la classe quand un préalable retient le niveau", async () => {
        gate.mockResolvedValue(false);
        const actor = makeActor();

        expect(await LevelUp.addClass(actor, "Compendium.fq.classes.Item.trapper")).toBe(false);

        expect(dnd5e.applications.advancement.AdvancementManager.forNewItem).not.toHaveBeenCalled();
        expect(actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    });

    it("signale une classe disparue du compendium", async () => {
        globalThis.fromUuid = vi.fn(async () => null);
        const actor = makeActor();

        expect(await LevelUp.addClass(actor, "Compendium.fq.classes.Item.gone")).toBe(false);

        expect(ui.notifications.error).toHaveBeenCalledWith("FQCARDENGINE.LevelUpClassNotFound");
        expect(actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    });
});
