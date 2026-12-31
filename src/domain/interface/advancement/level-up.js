import {MAX_CLASS_LEVEL, MIN_MULTICLASS_LEVEL} from "../../classes.js";
import Constants from "../../constants.js";
import {isMulticlassOpen, listNewClasses, splitClassesAtCap} from "../../engine/shared/class-progression.js";
import {localizeClassKey} from "../../engine/shared/spellbook-grid.js";
import ClassLevelGates from "./class-level-gates.js";

/**
 * Montée de niveau en un geste : une seule liste réunit les classes FQ déjà
 * prises (montée d'un niveau) et celles encore disponibles dans les compendiums
 * (ajout au niveau 1). La suite est laissée à l'assistant de dnd5e, seul maître
 * de l'application des gains ; le moteur reconstruit le deck et ouvre le
 * grimoire de son côté.
 *
 * C'est le code de la macro « Level Up » (`FqCardEngineModule.levelUp`), que
 * les autres modules appellent pour une montée de niveau : le bouton du
 * checkpoint de FQ Arcades passe par là, et propose donc le multiclassage aux
 * mêmes conditions.
 *
 * La classe choisie, le personnage passe d'abord par les PRÉALABLES de ce
 * niveau (cf. `class-level-gates.js`), AVANT l'assistant : c'est là qu'un
 * module de contenu mène la règle propre à l'une de ses classes — les boosters
 * de l'Aventurier et de l'Arpenteur, dans FQ Card Engine Extended. Les cartes
 * qu'il y acquiert sont dans son grimoire quand l'assistant s'ouvre, et l'étape
 * « Cartes » les lui présente comme nouvelles. Un préalable auquel le joueur
 * renonce n'engage rien : le niveau attend.
 */
export default class LevelUp {

    /** Gabarit de la fenêtre de choix. */
    static TEMPLATE = "modules/fq-card-engine/src/templates/advancement/level-up-choice.hbs";

    /** Préfixes des valeurs de la liste : monter une classe prise, en ajouter une. */
    static RAISE = "level:";
    static ADD = "new:";

    /** L'assistant de montée de niveau de dnd5e. */
    static get AdvancementManager() {
        return dnd5e.applications.advancement.AdvancementManager;
    }

    /**
     * Ouvre la montée de niveau d'un personnage : vérifie qu'elle est permise,
     * propose les classes à monter ou à ajouter, puis lance l'assistant.
     *
     * @param {object} [actor] Le personnage ; à défaut, celui que vise la macro
     *                         (`targetActor`).
     * @returns {Promise<object|boolean>} L'assistant de dnd5e s'il s'est ouvert —
     *   les gains ne sont écrits qu'à sa validation —, true si le niveau est
     *   déjà écrit, false si rien n'a changé.
     */
    static async open(actor = LevelUp.targetActor()) {
        const refusal = LevelUp.refusal(actor);
        if (refusal) {
            ui.notifications.warn(refusal);
            return false;
        }

        const choices = await LevelUp.readChoices(actor);
        const entries = [...choices.raise, ...choices.add];
        if (!entries.length) {
            ui.notifications.warn(game.i18n.format("FQCARDENGINE.LevelUpNoChoice", {actor: actor.name}));
            return false;
        }

        // Un seul chemin possible — une classe unique sous le plancher de
        // multiclassage : il n'y a rien à choisir, la fenêtre est inutile.
        const choice = entries.length === 1 ? entries[0].value : await LevelUp.#prompt(actor, choices);
        if (!choice) {
            return false;
        }
        if (choice.startsWith(LevelUp.RAISE)) {
            return LevelUp.raiseClass(actor, actor.items.get(choice.slice(LevelUp.RAISE.length)));
        }
        return LevelUp.addClass(actor, choice.slice(LevelUp.ADD.length));
    }

    /**
     * Le personnage que vise la macro : le jeton sélectionné prime — c'est
     * ainsi que le MJ vise un personnage ; à défaut, le personnage courant : la
     * barre de main choisie, ou le personnage attitré de l'utilisateur.
     *
     * @returns {object|undefined}
     */
    static targetActor() {
        return globalThis.canvas?.tokens?.controlled?.[0]?.actor
            ?? Constants.actorCurrent
            ?? game.user?.character;
    }

    /**
     * Ce qui empêche ce personnage de monter de niveau, en clair.
     *
     * La montée reste verrouillée tant que la barre d'expérience du niveau n'est
     * pas pleine : c'est le MJ qui l'ouvre, en portant l'expérience au maximum
     * (macro « Set XP to next level »). Le verrou est levé si la table ne joue
     * pas avec l'expérience (mode de progression « noxp »).
     *
     * @param {object} [actor] Le personnage.
     * @returns {string|null} Le message à afficher, ou rien s'il peut monter.
     */
    static refusal(actor) {
        if (!actor) {
            return game.i18n.localize("FQCARDENGINE.LevelUpNoActor");
        }
        if (actor.type !== "character") {
            return game.i18n.format("FQCARDENGINE.LevelUpNotACharacter", {actor: actor.name});
        }
        if (!actor.isOwner) {
            return game.i18n.format("FQCARDENGINE.LevelUpNotOwner", {actor: actor.name});
        }
        const maxLevel = CONFIG.DND5E.maxLevel;
        if (actor.system.details.level >= maxLevel) {
            return game.i18n.format("FQCARDENGINE.LevelUpMaxCharacterLevel", {actor: actor.name, max: maxLevel});
        }
        const xp = actor.system.details.xp;
        if (game.settings.get("dnd5e", "levelingMode") !== "noxp" && xp.value < xp.max) {
            return game.i18n.format("FQCARDENGINE.LevelUpNotEnoughXp", {value: xp.value, max: xp.max});
        }
        return null;
    }

    /**
     * Ce que la fenêtre de choix propose. Tant que le multiclassage est
     * verrouillé, aucun compendium n'est parcouru.
     *
     * @param {object} actor Le personnage.
     * @returns {Promise<{raise: {value: string, label: string}[], add: {value: string, label: string}[],
     *   maxed: string[], locked: boolean}>} Chaque liste triée par libellé.
     */
    static async readChoices(actor) {
        const owned = Constants.actorFQClasses(actor);
        const {raisable, maxed} = splitClassesAtCap(owned, MAX_CLASS_LEVEL);
        const locked = !isMulticlassOpen(actor.system.details.level, MIN_MULTICLASS_LEVEL, owned.length);
        const byLabel = (a, b) => a.label.localeCompare(b.label);

        const raise = raisable
            .map(item => ({
                value: LevelUp.RAISE + item.id,
                label: game.i18n.format("FQCARDENGINE.LevelUpOptionExisting", {
                    class: LevelUp.classLabel(item.name, item.system.identifier),
                    from: item.system.levels,
                    to: item.system.levels + 1
                })
            }))
            .sort(byLabel);
        const add = (locked ? [] : await LevelUp.readNewClasses(actor))
            .map(entry => ({
                value: LevelUp.ADD + entry.uuid,
                label: game.i18n.format("FQCARDENGINE.LevelUpOptionNew", {
                    class: LevelUp.classLabel(entry.name, entry.identifier)
                })
            }))
            .sort(byLabel);

        return {
            raise,
            add,
            maxed: maxed.map(item => LevelUp.classLabel(item.name, item.system.identifier)).sort((a, b) => a.localeCompare(b)),
            locked
        };
    }

    /**
     * Les classes FQ des compendiums d'objets que le personnage n'a pas : la
     * liste suit les compendiums installés, sans identifiant de paquet en dur.
     *
     * @param {object} actor Le personnage.
     * @returns {Promise<{uuid: string, name: string, img: string, identifier: string}[]>}
     */
    static async readNewClasses(actor) {
        // `actor.classes` : les classes du personnage, par identifiant.
        const owned = new Set(Object.keys(actor.classes ?? {}));
        const entries = [];
        for (const pack of game.packs.filter(pack => pack.documentName === "Item")) {
            const index = await pack.getIndex({fields: ["type", "system.identifier", "system.source"]});
            for (const entry of index) {
                entries.push({...entry, uuid: entry.uuid ?? `Compendium.${pack.metadata.id}.Item.${entry._id}`});
            }
        }
        return listNewClasses(entries, owned);
    }

    /**
     * Monte d'un niveau une classe que le personnage a déjà : même chemin que le
     * sélecteur de niveau de la fiche dnd5e — l'assistant s'il a des étapes, la
     * mise à jour directe sinon.
     *
     * @param {object} actor     Le personnage.
     * @param {object} classItem Sa classe.
     * @returns {Promise<object|boolean>} Comme `open`.
     */
    static async raiseClass(actor, classItem) {
        if (!classItem) {
            ui.notifications.error(game.i18n.localize("FQCARDENGINE.LevelUpClassNotFound"));
            return false;
        }
        // Le plafond est revérifié au moment d'appliquer : la liste a pu être
        // construite avant une montée venue d'ailleurs (autre client, MJ).
        if (classItem.system.levels >= MAX_CLASS_LEVEL) {
            ui.notifications.warn(game.i18n.format("FQCARDENGINE.MaxClassLevelReached", {max: MAX_CLASS_LEVEL}));
            return false;
        }
        if (!await ClassLevelGates.pass(actor, classItem, classItem.system.levels + 1)) {
            return false;
        }
        if (!game.settings.get("dnd5e", "disableAdvancements")) {
            const manager = LevelUp.AdvancementManager.forLevelChange(actor, classItem.id, 1);
            if (manager.steps.length) {
                manager.render({force: true});
                return manager;
            }
        }
        await classItem.update({"system.levels": classItem.system.levels + 1});
        ui.notifications.info(game.i18n.format("FQCARDENGINE.LevelUpApplied", {
            class: LevelUp.classLabel(classItem.name, classItem.system.identifier),
            level: classItem.system.levels
        }));
        return true;
    }

    /**
     * Ajoute au personnage une classe d'un compendium, au niveau 1.
     *
     * @param {object} actor Le personnage.
     * @param {string} uuid  La classe, dans son compendium.
     * @returns {Promise<object|boolean>} Comme `open`.
     */
    static async addClass(actor, uuid) {
        const source = await fromUuid(uuid);
        if (!source) {
            ui.notifications.error(game.i18n.localize("FQCARDENGINE.LevelUpClassNotFound"));
            return false;
        }
        // Les préalables AVANT la classe : le deck du personnage naît quand
        // elle arrive sur sa fiche, avec les cartes qu'il vient d'acquérir.
        if (!await ClassLevelGates.pass(actor, source, 1)) {
            return false;
        }
        // `fromCompendium` nettoie l'id et la propriété comme un glisser-déposer
        // sur la fiche ; le niveau 1 est imposé quoi qu'annonce le compendium.
        const itemData = game.items.fromCompendium(source);
        itemData.system.levels = 1;

        if (!game.settings.get("dnd5e", "disableAdvancements") && !foundry.utils.isEmpty(itemData.system.advancement)) {
            const manager = LevelUp.AdvancementManager.forNewItem(actor, itemData);
            if (manager.steps.length) {
                manager.render({force: true});
                return manager;
            }
        }
        await actor.createEmbeddedDocuments("Item", [itemData]);
        ui.notifications.info(game.i18n.format("FQCARDENGINE.LevelUpClassAdded", {
            class: LevelUp.classLabel(itemData.name, itemData.system?.identifier),
            actor: actor.name
        }));
        return true;
    }

    /**
     * Le nom d'une classe dans la langue du joueur, celui de l'objet à défaut.
     *
     * @param {string} name       Le nom de l'objet de classe.
     * @param {string} identifier Son identifiant dnd5e.
     * @returns {string}
     */
    static classLabel(name, identifier) {
        return identifier ? localizeClassKey(identifier, name) : name;
    }

    /**
     * La fenêtre de choix.
     *
     * @param {object} actor   Le personnage.
     * @param {object} choices Ce qu'elle propose (`readChoices`).
     * @returns {Promise<string|null>} La valeur choisie, ou rien si le joueur ferme.
     */
    static async #prompt(actor, choices) {
        const content = await foundry.applications.handlebars.renderTemplate(LevelUp.TEMPLATE, {
            header: game.i18n.format("FQCARDENGINE.LevelUpActorHeader", {
                actor: actor.name,
                level: actor.system.details.level
            }),
            maxed: choices.maxed.length
                ? game.i18n.format("FQCARDENGINE.LevelUpMaxedClasses", {max: MAX_CLASS_LEVEL, classes: choices.maxed.join(", ")})
                : "",
            locked: choices.locked
                ? game.i18n.format("FQCARDENGINE.LevelUpMulticlassLocked", {min: MIN_MULTICLASS_LEVEL})
                : "",
            raise: choices.raise,
            add: choices.add
        });
        return foundry.applications.api.DialogV2.prompt({
            window: {title: game.i18n.localize("FQCARDENGINE.LevelUpTitle")},
            content,
            ok: {
                label: game.i18n.localize("FQCARDENGINE.LevelUpValidate"),
                callback: (_event, button) => button.form.elements.choice.value
            },
            rejectClose: false
        });
    }
}
