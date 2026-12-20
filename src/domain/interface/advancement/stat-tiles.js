import {buildStatTiles, LEVEL_UP_STATS, statOfItem} from "../../engine/shared/level-up-advice.js";
import {FocusMemory, formatNumber, readFlowDeck, readNumber, sourceNote, whenInPage} from "./level-up-deck.js";

/**
 * Écran en tuiles du choix de statistiques FQ à la montée de niveau.
 *
 * dnd5e présente l'étape `ItemChoice` comme une liste d'objets : une ligne et
 * une case par objet du pool, soit vingt à soixante-dix lignes « +1 point
 * d'action (4) », « (5) », « (6) »… sans valeur courante ni explication. Cet
 * écran les regroupe en UNE tuile par statistique, avec sa valeur avant et
 * après, ce qu'elle fait, ce que le deck du personnage en dit et ce qu'il en
 * reste à prendre.
 *
 * Rien de dnd5e n'est remplacé. La liste d'origine reste dans la page, masquée,
 * et un bouton de tuile ne fait que cocher ou décocher la case d'un de ses
 * objets : la validation, l'application et l'annulation restent celles du
 * système. Un objet du pool qui ne monte pas une statistique FQ garde sa ligne
 * d'origine, et toute erreur rend l'affichage d'origine au joueur.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class StatTiles {

    /** Gabarit des tuiles. */
    static TEMPLATE = "modules/fq-card-engine/src/templates/advancement/stat-tiles.hbs";

    /** Liste des objets proposés au niveau courant, dans `item-choice-flow.hbs`. */
    static CURRENT_LIST_SELECTOR = "ul.item-list.current-level";

    /** Une section du même gabarit : un niveau, son en-tête et sa liste. */
    static SECTION_SELECTOR = ".items-section";

    /** Une ligne d'objet du même gabarit. */
    static ROW_SELECTOR = "li.item[data-uuid]";

    /** La case d'une ligne d'objet. */
    static CHECKBOX_SELECTOR = "dnd5e-checkbox";

    /** Classe posée sur le flux quand les tuiles sont en place. */
    static ACTIVE_CLASS = "fq-level-up";

    /** Classe posée sur le flux pendant la préparation des tuiles. */
    static PENDING_CLASS = "fq-level-up-pending";

    /** Classe des lignes et sections d'origine que les tuiles remplacent. */
    static TILED_CLASS = "fq-tiled";

    /** Dernier bouton actionné par flux, pour lui rendre le focus. */
    static #focus = new FocusMemory();

    /**
     * Pose les tuiles sur une étape de choix d'objets.
     *
     * Branché sur `renderItemChoiceFlow` : dnd5e reconstruit le contenu du flux
     * après chaque point posé, et les tuiles se reposent avec lui.
     *
     * @param {object}      flow    Le flux d'avancement rendu.
     * @param {HTMLElement} element La racine du rendu.
     * @returns {Promise<void>}
     */
    static async enhance(flow, element) {
        const list = element?.querySelector?.(StatTiles.CURRENT_LIST_SELECTOR);
        const pool = StatTiles.statPool(flow?.pool);
        const rows = list ? StatTiles.statRows(list, pool) : [];
        if (!rows.length) {
            // Le formulaire du flux survit à ses rendus : la marque des tuiles
            // d'un rendu précédent ne doit pas rester sur une étape qui n'en a
            // plus.
            element?.classList?.remove(StatTiles.ACTIVE_CLASS);
            return;
        }

        // La liste d'origine est masquée dès maintenant, pour qu'elle ne
        // clignote pas le temps de lire le deck ; elle reparaît à la moindre
        // erreur.
        element.classList.add(StatTiles.PENDING_CLASS);
        try {
            const actor = flow.advancement.actor;
            const {source, summary} = await readFlowDeck(flow);
            const slots = flow.counts;
            const tiles = buildStatTiles({
                pool,
                eligible: rows,
                level: flow.level,
                slots,
                values: StatTiles.readValues(actor),
                deck: summary
            });
            const html = await foundry.applications.handlebars.renderTemplate(
                StatTiles.TEMPLATE, StatTiles.viewData(tiles, slots, sourceNote(source, summary)));

            // Un nouveau rendu du flux a pu remplacer la liste pendant l'attente :
            // ses propres tuiles arrivent, celles-ci n'ont plus où se poser. La
            // liste se cherche dans le flux et non dans la page, où dnd5e
            // n'insère le flux qu'après l'avoir rendu (cf. `whenInPage`).
            if (!element.contains(list)) {
                return;
            }
            StatTiles.install(flow, element, list, rows, pool, html);
        } catch (err) {
            console.error("FQ Card Engine | tuiles de statistiques indisponibles, affichage dnd5e conservé.", err);
            StatTiles.restore(element);
        } finally {
            element.classList.remove(StatTiles.PENDING_CLASS);
        }
    }

    /**
     * Les objets de statistique d'un pool, réduits à ce que les tuiles en lisent.
     *
     * L'identifiant est celui que dnd5e pose sur la ligne de l'objet : sa source
     * de compendium quand il en a une, son uuid sinon.
     *
     * @param {object[]} [pool] Les objets du pool, tels que le flux les a chargés.
     * @returns {Array<{uuid: string, stat: string, amount: number, level: number, img: string}>}
     * Les objets de statistique.
     */
    static statPool(pool) {
        return (pool ?? []).flatMap(item => {
            const found = statOfItem(item);
            if (!found) {
                return [];
            }
            return [{
                uuid: item.flags?.dnd5e?.sourceId ?? item.uuid,
                stat: found.stat,
                amount: found.amount,
                level: Number(item.system?.prerequisites?.level) || 0,
                img: item.img
            }];
        });
    }

    /**
     * Les lignes de la liste courante qui portent un objet de statistique, avec
     * l'état de leur case.
     *
     * @param {HTMLElement} list La liste du niveau courant.
     * @param {object[]}    pool Les objets de statistique du pool.
     * @returns {Array<{uuid: string, checked: boolean, disabled: boolean, row: HTMLElement, checkbox: HTMLElement}>}
     * Les lignes, dans l'ordre de la liste.
     */
    static statRows(list, pool) {
        const uuids = new Set(pool.map(item => item.uuid));
        return [...list.querySelectorAll(StatTiles.ROW_SELECTOR)].flatMap(row => {
            const checkbox = row.querySelector(StatTiles.CHECKBOX_SELECTOR);
            if (!checkbox || !uuids.has(row.dataset.uuid)) {
                return [];
            }
            return [{
                uuid: row.dataset.uuid,
                checked: checkbox.hasAttribute("checked"),
                disabled: checkbox.hasAttribute("disabled"),
                row,
                checkbox
            }];
        });
    }

    /**
     * La valeur brute courante de chaque statistique sur l'acteur.
     *
     * L'acteur est la copie de travail de l'avancement, que dnd5e re-prépare à
     * chaque objet ajouté ou retiré : les points déjà posés à ce niveau y sont.
     *
     * @param {object} actor L'acteur de l'avancement.
     * @returns {Object<string, number>} Les valeurs, par statistique.
     */
    static readValues(actor) {
        return Object.fromEntries(Object.entries(LEVEL_UP_STATS)
            .map(([stat, definition]) => [stat, readNumber(actor, definition.valuePaths)]));
    }

    /**
     * Les données du gabarit : tout ce qui s'affiche y est déjà localisé.
     *
     * @param {object[]} tiles  Les tuiles (`buildStatTiles`).
     * @param {{current: number, max: number}} slots Les points pris et à prendre.
     * @param {string}   source La phrase d'origine du conseil.
     * @returns {object} Les données du gabarit.
     */
    static viewData(tiles, slots, source) {
        const left = Math.max(0, slots.max - slots.current);
        return {
            source,
            spotlights: tiles.filter(tile => tile.spotlight)
                .map(tile => game.i18n.localize(tile.spotlightKey)),
            done: left === 0,
            points: left === 0
                ? game.i18n.localize("FQCARDENGINE.LevelUpPointsDone")
                : game.i18n.format("FQCARDENGINE.LevelUpPointsLeft", {left, max: slots.max}),
            tiles: tiles.map(tile => {
                const label = game.i18n.localize(tile.labelKey);
                return {
                    stat: tile.stat,
                    label,
                    img: tile.img,
                    help: game.i18n.localize(tile.helpKey),
                    value: formatNumber(tile.before),
                    next: tile.selected ? formatNumber(tile.after) : null,
                    selected: tile.selected > 0,
                    advised: tile.advised,
                    rare: tile.rare,
                    spotlight: tile.spotlight,
                    closed: tile.closed,
                    reason: StatTiles.reasonText(tile.reason),
                    availability: StatTiles.availabilityText(tile),
                    addUuid: tile.addUuid,
                    removeUuid: tile.removeUuid,
                    addLabel: game.i18n.format("FQCARDENGINE.LevelUpAddPoint", {name: label}),
                    removeLabel: game.i18n.format("FQCARDENGINE.LevelUpRemovePoint", {name: label})
                };
            })
        };
    }

    /**
     * La raison tirée du deck, en clair.
     *
     * @param {?{key: string, data: object}} reason La raison (`buildStatTiles`).
     * @returns {?string} La phrase localisée, ou null sans raison.
     */
    static reasonText(reason) {
        if (!reason) {
            return null;
        }
        const data = Object.fromEntries(Object.entries(reason.data)
            .map(([key, value]) => [key, typeof value === "number" ? formatNumber(value) : value]));
        return game.i18n.format(reason.key, data);
    }

    /**
     * Ce qu'il reste à prendre d'une statistique, en clair.
     *
     * @param {object} tile La tuile.
     * @returns {string} La phrase localisée.
     */
    static availabilityText(tile) {
        if (tile.closed) {
            return game.i18n.localize("FQCARDENGINE.LevelUpStatClosed");
        }
        if (tile.free > 0) {
            return game.i18n.format("FQCARDENGINE.LevelUpStatAvailability", {free: tile.free, left: tile.left});
        }
        if (tile.nextLevel !== null) {
            return game.i18n.format("FQCARDENGINE.LevelUpStatNextLevel", {level: tile.nextLevel});
        }
        return game.i18n.localize("FQCARDENGINE.LevelUpStatExhausted");
    }

    /**
     * Met les tuiles en page : masque ce qu'elles remplacent, les insère devant
     * la section du niveau courant et branche leurs boutons.
     *
     * @param {object}      flow    Le flux d'avancement.
     * @param {HTMLElement} element La racine du rendu.
     * @param {HTMLElement} list    La liste du niveau courant.
     * @param {object[]}    rows    Les lignes de statistique (`statRows`).
     * @param {object[]}    pool    Les objets de statistique du pool (`statPool`).
     * @param {string}      html    Le rendu du gabarit.
     * @returns {void}
     */
    static install(flow, element, list, rows, pool, html) {
        const panel = document.createElement("div");
        panel.classList.add("fq-level-up-panel");
        panel.innerHTML = html;

        const checkboxes = new Map(rows.map(row => [row.uuid, row.checkbox]));
        panel.addEventListener("click", event => {
            const button = event.target?.closest?.("button[data-fq-step]");
            const checkbox = checkboxes.get(button?.dataset.fqUuid);
            if (!button || button.disabled || !checkbox) {
                return;
            }
            const step = button.dataset.fqStep;
            StatTiles.#focus.remember(flow, button.closest("[data-fq-tile]")?.dataset.fqTile, step);
            StatTiles.toggle(checkbox, step === "add");
        });

        // Les sections des niveaux passés listent des objets DÉJÀ pris, que la
        // liste courante ne propose plus : c'est le pool entier, et non les
        // seules lignes du jour, qui dit s'ils sont des objets de statistique.
        const statUuids = new Set(pool.map(item => item.uuid));
        rows.forEach(({row}) => StatTiles.#hide(row));
        for (const section of element.querySelectorAll(StatTiles.SECTION_SELECTOR)) {
            if (StatTiles.#isFullyTiled(section, statUuids)) {
                StatTiles.#hide(section);
            }
        }

        (list.closest(StatTiles.SECTION_SELECTOR) ?? list).before(panel);
        element.classList.add(StatTiles.ACTIVE_CLASS);

        whenInPage(element, () => {
            StatTiles.#focus.restore(flow, (tile, step) =>
                panel.querySelector(`[data-fq-tile="${tile}"] button[data-fq-step="${step}"]`));
            // La fenêtre se cale sur la hauteur de son contenu, qui vient de changer.
            flow.manager?.setPosition?.();
        });
    }

    /**
     * Coche ou décoche la case d'un objet comme le ferait un clic du joueur :
     * c'est l'événement `change` qui déclenche la soumission du flux, et donc
     * l'application ou l'annulation par dnd5e.
     *
     * @param {HTMLElement} checkbox La case de l'objet.
     * @param {boolean}     checked  L'état à poser.
     * @returns {void}
     */
    static toggle(checkbox, checked) {
        checkbox.toggleAttribute("checked", checked);
        checkbox.dispatchEvent(new Event("change", {bubbles: true}));
    }

    /**
     * Rend au joueur l'affichage d'origine : plus rien de masqué, plus de tuile.
     *
     * @param {HTMLElement} element La racine du rendu.
     * @returns {void}
     */
    static restore(element) {
        element.classList.remove(StatTiles.ACTIVE_CLASS);
        element.querySelectorAll(".fq-level-up-panel").forEach(panel => panel.remove());
        element.querySelectorAll(`.${StatTiles.TILED_CLASS}`).forEach(node => {
            node.classList.remove(StatTiles.TILED_CLASS);
            node.hidden = false;
        });
    }

    /**
     * Masque un élément d'origine que les tuiles remplacent.
     *
     * @param {HTMLElement} node L'élément.
     * @returns {void}
     */
    static #hide(node) {
        node.classList.add(StatTiles.TILED_CLASS);
        node.hidden = true;
    }

    /**
     * Une section d'origine n'a-t-elle plus rien à montrer ? Toutes ses lignes
     * portent un objet de statistique — les tuiles en donnent déjà le total — et
     * aucune n'offre de remplacement, seul geste qu'une tuile ne sait pas faire.
     *
     * @param {HTMLElement} section   La section.
     * @param {Set<string>} statUuids Les objets de statistique du pool.
     * @returns {boolean} True si la section peut être masquée.
     */
    static #isFullyTiled(section, statUuids) {
        const rows = [...section.querySelectorAll(StatTiles.ROW_SELECTOR)];
        return rows.length > 0
            && rows.every(row => statUuids.has(row.dataset.uuid))
            && !section.querySelector("input[type=radio]");
    }
}
