import {MIN_MULTICLASS_LEVEL} from "../../classes.js";
import {isMulticlassOpen, readClassLevelUp} from "../../engine/shared/class-progression.js";
import LevelUp from "./level-up.js";

/**
 * Propose le multiclassage dans l'assistant de montée de niveau de dnd5e.
 *
 * L'assistant ne connaît qu'une classe : celle dont on a demandé le niveau
 * suivant, depuis la fiche ou par glisser-déposer. À partir du plancher de
 * multiclassage (`MIN_MULTICLASS_LEVEL`), son premier écran offre à la place de
 * commencer une classe que le personnage n'a pas encore. Les classes offertes et
 * leur ajout sont ceux de la macro « Level Up » (`LevelUp`) ; le choix ferme
 * l'assistant — rien n'a encore été appliqué au personnage — et en ouvre un pour
 * la nouvelle classe, au niveau 1.
 */
export default class MulticlassOffer {

    /** Gabarit de l'offre. */
    static TEMPLATE = "modules/fq-card-engine/src/templates/advancement/multiclass-offer.hbs";

    /** Classe de l'offre posée dans l'assistant. */
    static SECTION_CLASS = "fq-multiclass";

    /** Le cadre de l'étape courante, dans `advancement-manager.hbs`. */
    static STEP_SELECTOR = ".step";

    /**
     * Pose l'offre en tête du premier écran de l'assistant.
     *
     * Branché sur `renderAdvancementManager` : l'assistant reconstruit son
     * contenu à chaque étape, et l'offre ne revient qu'avec le premier écran.
     *
     * @param {object}      manager L'assistant de dnd5e.
     * @param {HTMLElement} element La racine du rendu.
     * @param {object}      context Le contexte du rendu.
     * @returns {Promise<void>}
     */
    static async enhance(manager, element, context) {
        // Après le premier écran, des choix ont été faits : changer de classe
        // les jetterait. Le joueur revient au premier écran pour le faire.
        if (context?.steps?.hasPrevious || !element?.querySelector?.(MulticlassOffer.STEP_SELECTOR)) {
            return;
        }
        const actor = manager?.actor;
        const levelUp = readClassLevelUp(manager?.steps, actor);
        if (!levelUp || !isMulticlassOpen(actor.system?.details?.level, MIN_MULTICLASS_LEVEL)) {
            return;
        }

        try {
            const step = manager.step;
            const classes = await LevelUp.readNewClasses(actor);
            if (!classes.length) {
                return;
            }
            const html = await foundry.applications.handlebars.renderTemplate(
                MulticlassOffer.TEMPLATE, MulticlassOffer.viewData(levelUp, classes));

            // L'assistant a pu changer d'étape, ou se rendre une seconde fois,
            // pendant l'attente : l'offre n'a plus sa place, ou l'a déjà.
            const frame = element.querySelector(MulticlassOffer.STEP_SELECTOR);
            if (manager.step !== step || !frame || element.querySelector(`.${MulticlassOffer.SECTION_CLASS}`)) {
                return;
            }
            const holder = document.createElement("div");
            holder.innerHTML = html;
            const section = holder.firstElementChild;
            frame.before(section);
            MulticlassOffer.#listen(manager, section, levelUp);
            manager.setPosition?.();
        } catch (err) {
            console.error("FQ Card Engine | offre de multiclassage indisponible.", err);
        }
    }

    /**
     * Les données du gabarit.
     *
     * @param {{classItem: object, level: number}} levelUp La montée en cours.
     * @param {object[]} classes Les classes offertes (`LevelUp.readNewClasses`).
     * @returns {object}
     */
    static viewData(levelUp, classes) {
        return {
            intro: game.i18n.format("FQCARDENGINE.MulticlassOfferIntro", {
                class: MulticlassOffer.#currentLabel(levelUp),
                level: levelUp.level,
                min: MIN_MULTICLASS_LEVEL
            }),
            classes: classes
                .map(entry => {
                    const label = LevelUp.classLabel(entry.name, entry.identifier);
                    return {
                        uuid: entry.uuid,
                        img: entry.img,
                        label,
                        ariaLabel: game.i18n.format("FQCARDENGINE.MulticlassOfferStart", {class: label})
                    };
                })
                .sort((a, b) => a.label.localeCompare(b.label))
        };
    }

    /**
     * Le nom de la classe que l'assistant fait monter.
     *
     * @param {{classItem: object}} levelUp La montée en cours.
     * @returns {string}
     */
    static #currentLabel(levelUp) {
        return LevelUp.classLabel(levelUp.classItem.name, levelUp.classItem.system?.identifier);
    }

    /**
     * Les boutons de l'offre : une confirmation, puis la nouvelle classe à la
     * place de la montée en cours.
     *
     * @param {object}      manager L'assistant.
     * @param {HTMLElement} section L'offre posée.
     * @param {{classItem: object, level: number}} levelUp La montée en cours.
     * @returns {void}
     */
    static #listen(manager, section, levelUp) {
        // La fenêtre se cale sur la hauteur de son contenu, qui change quand
        // l'offre se déplie.
        section.addEventListener("toggle", () => manager.setPosition?.());
        section.addEventListener("click", async event => {
            const button = event.target?.closest?.("button[data-fq-class-uuid]");
            if (!button) {
                return;
            }
            const confirmed = await foundry.applications.api.DialogV2.confirm({
                window: {title: game.i18n.localize("FQCARDENGINE.MulticlassConfirmTitle")},
                content: `<p>${foundry.utils.escapeHTML(game.i18n.format("FQCARDENGINE.MulticlassConfirmContent", {
                    class: button.dataset.fqClassLabel,
                    current: MulticlassOffer.#currentLabel(levelUp),
                    level: levelUp.level
                }))}</p>`,
                rejectClose: false
            });
            if (confirmed) {
                await LevelUp.addClass(manager.actor, button.dataset.fqClassUuid, {replacing: manager});
            }
        });
    }
}
