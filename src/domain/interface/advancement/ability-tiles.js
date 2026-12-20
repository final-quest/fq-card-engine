import {ABILITIES, ABILITY_CHOICE} from "../../abilities.js";
import {buildAbilityTiles} from "../../engine/shared/level-up-advice.js";
import {FocusMemory, formatSigned, readFlowDeck, sourceNote, whenInPage} from "./level-up-deck.js";

/**
 * Écran en tuiles de l'amélioration de caractéristiques à la montée de niveau.
 *
 * dnd5e aligne six compteurs égaux, sur la valeur de BASE de la caractéristique
 * — celle que les effets de classe corrigent ensuite, et que le joueur ne voit
 * nulle part ailleurs. Chaque compteur devient une tuile qui montre la valeur
 * EFFECTIVE et son modificateur, ce que la caractéristique fait dans le jeu, ce
 * que le deck du personnage en tire, et combien de points il manque avant que le
 * modificateur ne monte.
 *
 * L'habillage se fait SUR les lignes de dnd5e, sans les remplacer : ses boutons,
 * son champ et ses règles (plafond, points restants) restent les siens. Le champ
 * de saisie est seulement retiré de la vue, la tuile affichant la valeur à sa
 * place.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class AbilityTiles {

    /** Gabarit des compléments de tuile. */
    static TEMPLATE = "modules/fq-card-engine/src/templates/advancement/ability-tiles.hbs";

    /** Liste des caractéristiques, dans `ability-score-improvement-flow.hbs`. */
    static LIST_SELECTOR = "ul.ability-scores";

    /** Une ligne de caractéristique (`advancement-ability-score-control.hbs`). */
    static ROW_SELECTOR = "li[data-score]";

    /** Les boutons d'une ligne : seul celui qui peut agir porte `data-action`. */
    static STEP_SELECTORS = Object.freeze({add: "button.plus", remove: "button.minus"});

    /** Classe posée sur le flux quand les tuiles sont en place. */
    static ACTIVE_CLASS = "fq-level-up";

    /** Classe posée sur le flux pendant la préparation des tuiles. */
    static PENDING_CLASS = "fq-level-up-pending";

    /** L'en-tête qui réunit le libellé de dnd5e et les pastilles. */
    static HEAD_CLASS = "fq-tile-head";

    /** Ce que le module ajoute à la page, pour pouvoir tout retirer. */
    static ADDED_SELECTOR = ".fq-level-up-intro, .fq-tile-badges, .fq-tile-score, .fq-tile-notes";

    /**
     * Le rôle de chaque caractéristique dans le jeu, en clé de localisation.
     * Table écrite EN TOUTES LETTRES, comme `ABILITY_CHOICE`.
     * @type {Object<string, string>}
     */
    static HELP_KEYS = Object.freeze({
        str: "FQCARDENGINE.LevelUpAbilityStrHelp",
        dex: "FQCARDENGINE.LevelUpAbilityDexHelp",
        con: "FQCARDENGINE.LevelUpAbilityConHelp",
        int: "FQCARDENGINE.LevelUpAbilityIntHelp",
        wis: "FQCARDENGINE.LevelUpAbilityWisHelp",
        cha: "FQCARDENGINE.LevelUpAbilityChaHelp"
    });

    /**
     * Les usages qu'une carte fait d'une caractéristique (`ABILITY_USES`), en
     * clé de localisation.
     * @type {Object<string, string>}
     */
    static USE_KEYS = Object.freeze({
        damage: "FQCARDENGINE.LevelUpUseDamage",
        heal: "FQCARDENGINE.LevelUpUseHeal",
        effects: "FQCARDENGINE.LevelUpUseEffects",
        reach: "FQCARDENGINE.LevelUpUseReach",
        cost: "FQCARDENGINE.LevelUpUseCost",
        minions: "FQCARDENGINE.LevelUpUseMinions",
        replay: "FQCARDENGINE.LevelUpUseReplay",
        hit: "FQCARDENGINE.LevelUpUseHit",
        other: "FQCARDENGINE.LevelUpUseOther"
    });

    /** Dernier bouton actionné par flux, pour lui rendre le focus. */
    static #focus = new FocusMemory();

    /**
     * Habille en tuiles une étape d'amélioration de caractéristiques.
     *
     * Branché sur `renderAbilityScoreImprovementFlow` : dnd5e reconstruit le
     * contenu du flux après chaque point posé, et l'habillage se repose avec lui.
     *
     * @param {object}      flow    Le flux d'avancement rendu.
     * @param {HTMLElement} element La racine du rendu.
     * @returns {Promise<void>}
     */
    static async enhance(flow, element) {
        const list = element?.querySelector?.(AbilityTiles.LIST_SELECTOR);
        const rows = [...(list?.querySelectorAll(AbilityTiles.ROW_SELECTOR) ?? [])]
            .filter(row => ABILITIES.includes(row.dataset.score));
        if (!rows.length) {
            // Le formulaire du flux survit à ses rendus : la marque des tuiles
            // d'un rendu précédent ne doit pas rester sur une étape qui n'en a
            // plus.
            element?.classList?.remove(AbilityTiles.ACTIVE_CLASS);
            return;
        }

        element.classList.add(AbilityTiles.PENDING_CLASS);
        try {
            const advancement = flow.advancement;
            const actor = advancement.actor;
            const classItem = advancement.item;
            const {source, summary} = await readFlowDeck(flow);
            const tiles = buildAbilityTiles({
                abilities: rows.map(row => AbilityTiles.readAbility(row.dataset.score, actor, advancement)),
                primary: classItem?.system?.primaryAbility?.value ?? [],
                deck: summary
            });
            const html = await foundry.applications.handlebars.renderTemplate(
                AbilityTiles.TEMPLATE, AbilityTiles.viewData(tiles, sourceNote(source, summary)));

            // Un nouveau rendu du flux a pu remplacer la liste pendant l'attente.
            // La liste se cherche dans le flux et non dans la page, où dnd5e
            // n'insère le flux qu'après l'avoir rendu (cf. `whenInPage`).
            if (!element.contains(list)) {
                return;
            }
            AbilityTiles.install(flow, element, list, rows, html);
        } catch (err) {
            console.error("FQ Card Engine | tuiles de caractéristiques indisponibles, affichage dnd5e conservé.", err);
            AbilityTiles.restore(element);
        } finally {
            element.classList.remove(AbilityTiles.PENDING_CLASS);
        }
    }

    /**
     * La valeur effective d'une caractéristique et les points posés à ce niveau.
     *
     * La valeur se lit sur l'acteur PRÉPARÉ : c'est elle que lisent les formules
     * de carte, effets de classe compris. L'acteur est la copie de travail de
     * l'avancement, re-préparée par dnd5e à chaque point posé.
     *
     * @param {string} key         L'abréviation de la caractéristique.
     * @param {object} actor       L'acteur de l'avancement.
     * @param {object} advancement L'avancement d'amélioration.
     * @returns {{key: string, score: number, assigned: number}} La caractéristique.
     */
    static readAbility(key, actor, advancement) {
        return {
            key,
            score: Number(actor?.system?.abilities?.[key]?.value) || 0,
            assigned: Number(advancement?.value?.assignments?.[key]) || 0
        };
    }

    /**
     * Les données du gabarit : tout ce qui s'affiche y est déjà localisé.
     *
     * @param {object[]} tiles  Les tuiles (`buildAbilityTiles`).
     * @param {string}   source La phrase d'origine du conseil.
     * @returns {object} Les données du gabarit.
     */
    static viewData(tiles, source) {
        return {
            source,
            tiles: tiles.map(tile => {
                const label = game.i18n.localize(ABILITY_CHOICE[tile.key]);
                const moved = tile.assigned > 0;
                return {
                    key: tile.key,
                    label,
                    score: String(tile.score),
                    before: moved ? String(tile.before) : null,
                    modifier: moved && tile.modifierBefore !== tile.modifier
                        ? game.i18n.format("FQCARDENGINE.LevelUpAbilityModifierChange", {
                            before: formatSigned(tile.modifierBefore), after: formatSigned(tile.modifier)
                        })
                        : game.i18n.format("FQCARDENGINE.LevelUpAbilityModifier", {
                            modifier: formatSigned(tile.modifier)
                        }),
                    help: game.i18n.localize(AbilityTiles.HELP_KEYS[tile.key]),
                    primary: tile.primary,
                    advised: tile.advised,
                    reason: AbilityTiles.reasonText(tile),
                    examples: tile.names.length
                        ? game.i18n.format("FQCARDENGINE.LevelUpAbilityExamples", {
                            names: tile.names.map(name => game.i18n.localize(name)).join(", ")
                        })
                        : null,
                    next: game.i18n.format(
                        tile.pointsToNext === 1
                            ? "FQCARDENGINE.LevelUpAbilityNextOne"
                            : "FQCARDENGINE.LevelUpAbilityNextTwo",
                        {modifier: formatSigned(tile.nextModifier)}),
                    addLabel: game.i18n.format("FQCARDENGINE.LevelUpAddPoint", {name: label}),
                    removeLabel: game.i18n.format("FQCARDENGINE.LevelUpRemovePoint", {name: label})
                };
            })
        };
    }

    /**
     * Ce que le deck tire d'une caractéristique, en clair.
     *
     * @param {object} tile La tuile.
     * @returns {?string} La phrase localisée, ou null sans deck à lire.
     */
    static reasonText(tile) {
        if (!tile.hasDeck) {
            return null;
        }
        if (!tile.cards) {
            return game.i18n.localize("FQCARDENGINE.LevelUpAbilityNoCards");
        }
        return game.i18n.format("FQCARDENGINE.LevelUpAbilityCards", {
            count: tile.copies,
            total: tile.total,
            uses: tile.uses.map(use => game.i18n.localize(AbilityTiles.USE_KEYS[use])).join(", ")
        });
    }

    /**
     * Met l'habillage en page : chaque ligne de dnd5e reçoit ses compléments et
     * devient une tuile.
     *
     * @param {object}        flow    Le flux d'avancement.
     * @param {HTMLElement}   element La racine du rendu.
     * @param {HTMLElement}   list    La liste des caractéristiques.
     * @param {HTMLElement[]} rows    Les lignes de caractéristique.
     * @param {string}        html    Le rendu du gabarit.
     * @returns {void}
     */
    static install(flow, element, list, rows, html) {
        const holder = document.createElement("div");
        holder.innerHTML = html;

        const intro = holder.querySelector(".fq-level-up-intro");
        if (intro) {
            list.before(intro);
        }

        for (const row of rows) {
            const extra = holder.querySelector(`[data-fq-ability="${row.dataset.score}"]`);
            if (!extra) {
                continue;
            }
            row.classList.add("fq-tile");
            row.classList.toggle("advised", extra.hasAttribute("data-fq-advised"));
            AbilityTiles.#relabel(row, "add", extra.dataset.fqAddLabel);
            AbilityTiles.#relabel(row, "remove", extra.dataset.fqRemoveLabel);
            // La tuile affiche la valeur effective : le champ de dnd5e reste dans
            // le formulaire, hors de la vue et hors du parcours au clavier.
            const input = row.querySelector("input[type=number]");
            if (input) {
                input.tabIndex = -1;
                input.setAttribute("aria-hidden", "true");
            }
            row.prepend(AbilityTiles.#head(row, extra));
            row.append(...extra.children);
        }

        list.classList.add("fq-tiles");
        // En phase de capture : dnd5e reconstruit la liste dès le clic traité.
        list.addEventListener("click", event => {
            const button = event.target?.closest?.("button");
            const row = button?.closest(AbilityTiles.ROW_SELECTOR);
            if (!row) {
                return;
            }
            const step = Object.entries(AbilityTiles.STEP_SELECTORS)
                .find(([, selector]) => button.matches(selector))?.[0];
            if (step) {
                AbilityTiles.#focus.remember(flow, row.dataset.score, step);
            }
        }, true);
        element.classList.add(AbilityTiles.ACTIVE_CLASS);

        whenInPage(element, () => {
            AbilityTiles.#focus.restore(flow, (score, step) =>
                list.querySelector(`li[data-score="${score}"] ${AbilityTiles.STEP_SELECTORS[step]}`));
            // La fenêtre se cale sur la hauteur de son contenu, qui vient de changer.
            flow.manager?.setPosition?.();
        });
    }

    /**
     * Rend au joueur l'affichage d'origine : plus de tuile, plus de complément.
     *
     * @param {HTMLElement} element La racine du rendu.
     * @returns {void}
     */
    static restore(element) {
        element.classList.remove(AbilityTiles.ACTIVE_CLASS);
        // Le libellé de dnd5e retrouve sa place de premier enfant de la ligne,
        // celle de l'en-tête qui l'accueillait.
        element.querySelectorAll(`${AbilityTiles.ROW_SELECTOR} > .${AbilityTiles.HEAD_CLASS}`).forEach(head => {
            const label = head.querySelector(":scope > label");
            if (label) {
                head.replaceWith(label);
            } else {
                head.remove();
            }
        });
        element.querySelectorAll(AbilityTiles.ADDED_SELECTOR).forEach(node => node.remove());
        element.querySelectorAll(".fq-tiles").forEach(node => node.classList.remove("fq-tiles"));
        element.querySelectorAll(".fq-tile").forEach(node => node.classList.remove("fq-tile", "advised"));
        element.querySelectorAll(`${AbilityTiles.ROW_SELECTOR} input[type=number]`).forEach(input => {
            input.removeAttribute("tabindex");
            input.removeAttribute("aria-hidden");
        });
    }

    /**
     * L'en-tête d'une tuile : le libellé de dnd5e et les pastilles, réunis sur
     * toute la largeur. Laissées côte à côte dans la grille de la ligne, les
     * pastilles partageraient leur colonne avec le bouton « + » et le
     * décaleraient dès qu'elles sont plus larges que lui.
     *
     * @param {HTMLElement} row   La ligne de dnd5e.
     * @param {HTMLElement} extra Les compléments de la ligne (gabarit).
     * @returns {HTMLElement} L'en-tête, à placer en tête de ligne.
     */
    static #head(row, extra) {
        const head = document.createElement("div");
        head.classList.add(AbilityTiles.HEAD_CLASS);
        const label = row.querySelector(":scope > label:first-child");
        const badges = extra.querySelector(":scope > .fq-tile-badges");
        head.append(...[label, badges].filter(Boolean));
        return head;
    }

    /**
     * Nomme le bouton d'une ligne d'après sa caractéristique : dnd5e les
     * étiquette tous « augmenter » et « diminuer », sans dire quoi.
     *
     * @param {HTMLElement} row   La ligne.
     * @param {string}      step  Le sens du bouton (`"add"` ou `"remove"`).
     * @param {string}      label L'étiquette.
     * @returns {void}
     */
    static #relabel(row, step, label) {
        const button = row.querySelector(AbilityTiles.STEP_SELECTORS[step]);
        if (button && label) {
            button.setAttribute("aria-label", label);
        }
    }
}
