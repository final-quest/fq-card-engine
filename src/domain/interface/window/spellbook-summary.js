import {summarizeDeck, VARIABLE_COST} from "../../engine/shared/deck-summary.js";
import {escapeHtml} from "../../../core/utils/html.utils.js";

/**
 * L'icône et le libellé de chaque rôle (`DECK_ROLES`).
 * @type {Object<string, {icon: string, label: string}>}
 */
const ROLE_VIEWS = Object.freeze({
    damage: {icon: "fa-solid fa-burst", label: "FQCARDENGINE.SpellBookSummaryRoleDamage"},
    heal: {icon: "fa-solid fa-heart", label: "FQCARDENGINE.SpellBookSummaryRoleHeal"},
    effect: {icon: "fa-solid fa-wand-sparkles", label: "FQCARDENGINE.SpellBookSummaryRoleEffect"},
    draw: {icon: "fa-solid fa-clone", label: "FQCARDENGINE.SpellBookSummaryRoleDraw"},
    summon: {icon: "fa-solid fa-paw", label: "FQCARDENGINE.SpellBookSummaryRoleSummon"},
    reactive: {icon: "fa-solid fa-reply", label: "FQCARDENGINE.SpellBookSummaryRoleReactive"}
});

/**
 * Le résumé du deck dans le grimoire : une bande entre les filtres et la
 * grille, qui dit ce que le deck coûte et ce qu'il fait — la courbe des coûts
 * en points d'action, le mana et le zèle, les rôles des cartes. Elle se
 * repeint à chaque exemplaire ajouté ou retiré, et se replie par un bouton de
 * la barre d'outils.
 *
 * Le compte lui-même est celui de `summarizeDeck` ; cette classe ne fait que
 * le peindre. Tout texte entre par `textContent`, et les infobulles, qui sont
 * du HTML, échappent chaque nom de carte.
 */
export default class SpellbookSummary {

    /** Le réglage client qui garde la bande dépliée ou repliée. */
    static SETTING = "ShowSpellbookSummary";

    /**
     * Indique si la bande est dépliée (réglage client, dépliée par défaut).
     *
     * @returns {boolean} True si la bande est affichée.
     */
    static shown() {
        return game.settings.get(FqCardEngineModule.moduleName, SpellbookSummary.SETTING) ?? true;
    }

    /**
     * Les cartes d'un deck, une par exemplaire, telles que le résumé les lit
     * (nom et `system.fq`). Le deck réel les porte lui-même ; le brouillon de
     * la montée de niveau (`DraftDeck`) ne garde que des entrées légères et
     * rend les cartes d'origine par `documents()`.
     *
     * @param {Cards|DraftDeck} [deck] - Le deck à lire.
     *
     * @returns {object[]} Ses cartes.
     */
    static documentsOf(deck) {
        if (typeof deck?.documents === "function") {
            return deck.documents();
        }
        const cards = deck?.cards;
        // Une collection de Foundry donne ses documents par `contents` ; un deck
        // de test porte un simple tableau.
        return Array.isArray(cards) ? cards : cards?.contents ?? Array.from(cards ?? []);
    }

    /**
     * Installe le résumé sur un grimoire tout juste rendu : l'état replié ou
     * déplié, le bouton de repli, puis le résumé du deck. Sans bande dans le
     * gabarit (grimoire vide), ne fait rien.
     *
     * @param {Element}         rootElement - La racine du grimoire rendu.
     * @param {Cards|DraftDeck} deck        - Le deck à résumer.
     *
     * @returns {void}
     */
    static mount(rootElement, deck) {
        SpellbookSummary.applyVisibility(rootElement);
        rootElement?.querySelector?.(".fq-spellbook-summary-toggle")
            ?.addEventListener("click", () => SpellbookSummary.toggle());
        SpellbookSummary.paint(rootElement, deck);
    }

    /**
     * Peint le résumé du deck dans la bande. IDEMPOTENTE et silencieuse : sort
     * sans erreur si la racine est absente ou si la bande n'y est pas.
     *
     * La bande est peinte même repliée : la replier ou la déplier n'est alors
     * qu'un attribut, sans deck à relire.
     *
     * @param {Element}         rootElement - La racine du grimoire (`.fq-spellbook-body` ou un ancêtre).
     * @param {Cards|DraftDeck} deck        - Le deck à résumer.
     *
     * @returns {void}
     */
    static paint(rootElement, deck) {
        const host = rootElement?.querySelector?.(".fq-spellbook-summary");
        if (!host) {
            return;
        }
        const summary = summarizeDeck(SpellbookSummary.documentsOf(deck));
        host.replaceChildren(
            SpellbookSummary.#curve(summary.action),
            SpellbookSummary.#reserves(summary),
            SpellbookSummary.#roles(summary.roles)
        );
    }

    /**
     * Repeint le résumé après une mutation du deck, au même point que
     * l'indicateur de taille (`SpellbookView.patchDeckSize`) : remonte de la
     * carte mutée jusqu'à la racine du grimoire.
     *
     * @param {Element}         cardElement - L'élément racine de la carte mutée.
     * @param {Cards|DraftDeck} deck        - Le deck du joueur.
     *
     * @returns {void}
     */
    static patch(cardElement, deck) {
        SpellbookSummary.paint(cardElement?.closest?.(".fq-spellbook-body"), deck);
    }

    /**
     * Replie ou déplie la bande, et le garde pour ce joueur : le choix vaut
     * pour tous ses grimoires, ceux qui sont ouverts comme les prochains.
     *
     * @returns {Promise<void>}
     */
    static async toggle() {
        await game.settings.set(FqCardEngineModule.moduleName, SpellbookSummary.SETTING, !SpellbookSummary.shown());
        SpellbookSummary.applyVisibility(document);
    }

    /**
     * Met les bandes et leurs boutons de repli dans l'état que dit le réglage.
     *
     * @param {ParentNode} [scope=document] - Là où chercher : une racine de grimoire, ou toute la page.
     *
     * @returns {void}
     */
    static applyVisibility(scope = document) {
        const hosts = scope?.querySelectorAll?.(".fq-spellbook-summary") ?? [];
        const buttons = scope?.querySelectorAll?.(".fq-spellbook-summary-toggle") ?? [];
        // Rien à replier (grimoire vide, autre fenêtre) : le réglage n'est pas lu.
        if (!hosts.length && !buttons.length) {
            return;
        }
        const shown = SpellbookSummary.shown();
        for (const host of hosts) {
            host.hidden = !shown;
        }
        for (const button of buttons) {
            button.setAttribute("aria-expanded", String(shown));
            const chevron = button.querySelector(".fq-spellbook-summary-chevron");
            chevron?.classList.toggle("fa-chevron-up", shown);
            chevron?.classList.toggle("fa-chevron-down", !shown);
        }
    }

    /**
     * Fabrique un élément, sa classe et son texte posés.
     *
     * @param {string} tag         - La balise.
     * @param {string} [className] - Sa classe.
     * @param {*}      [text]      - Son texte, posé par `textContent`.
     *
     * @returns {HTMLElement} L'élément.
     */
    static #element(tag, className, text) {
        const node = document.createElement(tag);
        if (className) {
            node.className = className;
        }
        if (text !== undefined) {
            node.textContent = String(text);
        }
        return node;
    }

    /**
     * Le libellé d'un compte, au singulier ou au pluriel selon la langue du
     * client (0 se dit au singulier en français, au pluriel en anglais).
     *
     * @param {number} count - Le compte.
     * @param {string} key   - Le début de la clé de traduction, que complète `One` ou `Many`.
     *
     * @returns {string} Le libellé.
     */
    static #unit(count, key) {
        const one = new Intl.PluralRules(game.i18n.lang).select(count) === "one";
        return game.i18n.localize(key + (one ? "One" : "Many"));
    }

    /**
     * L'infobulle d'une rubrique : son titre, puis ses cartes, une par ligne.
     * C'est du HTML (`data-tooltip-html`) : chaque texte y entre échappé.
     *
     * @param {string}                               title - Le titre.
     * @param {Array<{name: string, count: number}>} cards - Les cartes comptées sous la rubrique.
     *
     * @returns {string} Le HTML de l'infobulle.
     */
    static #tooltip(title, cards) {
        const lines = cards.length
            ? cards.map(({name, count}) => escapeHtml(count > 1 ? `${name} ×${count}` : name))
            : [escapeHtml(game.i18n.localize("FQCARDENGINE.SpellBookSummaryNoCard"))];
        return [`<strong>${escapeHtml(title)}</strong>`, ...lines].join("<br>");
    }

    /**
     * L'en-tête d'une rubrique : son signe, à la couleur de la réserve, et son titre.
     *
     * @param {string} reserve - La réserve (`action`, `mana`, `zeal`).
     * @param {string} glyph   - Son signe, celui des jauges de la main.
     * @param {string} title   - La clé du titre.
     *
     * @returns {HTMLElement[]} Le signe et le titre.
     */
    static #heading(reserve, glyph, title) {
        return [
            SpellbookSummary.#element("span", `fq-spellbook-summary-glyph fq-spellbook-summary-glyph--${reserve}`, glyph),
            SpellbookSummary.#element("span", "fq-spellbook-summary-title", game.i18n.localize(title))
        ];
    }

    /**
     * La courbe des coûts en points d'action : une barre par tranche, haute à
     * proportion de la tranche la plus fournie, et le coût moyen. La barre ne
     * reçoit que sa part (`--fq-summary-share`, de 0 à 1) : sa hauteur en
     * pixels appartient à la feuille de style.
     *
     * @param {object} action - La courbe (`summarizeDeck().action`).
     *
     * @returns {HTMLElement} Le bloc.
     */
    static #curve(action) {
        const block = SpellbookSummary.#element("div", "fq-spellbook-summary-block fq-spellbook-summary-curve");
        const side = SpellbookSummary.#element("div", "fq-spellbook-summary-side");
        const head = SpellbookSummary.#element("div", "fq-spellbook-summary-head");
        head.dataset.tooltip = "FQCARDENGINE.SpellBookSummaryActionTooltip";
        head.append(...SpellbookSummary.#heading("action", "⚡", "FQCARDENGINE.SpellBookSummaryActionCost"));
        const average = action.average === null ? "—" : game.i18n.format("FQCARDENGINE.SpellBookSummaryAverage", {
            value: new Intl.NumberFormat(game.i18n.lang, {maximumFractionDigits: 1}).format(action.average)
        });
        side.append(head, SpellbookSummary.#element("span", "fq-spellbook-summary-note", average));

        const bars = SpellbookSummary.#element("div", "fq-spellbook-summary-bars");
        const top = Math.max(1, ...action.buckets.map(bucket => bucket.count));
        for (const bucket of action.buckets) {
            const variable = bucket.key === VARIABLE_COST;
            const bar = SpellbookSummary.#element("div", "fq-spellbook-summary-bar");
            bar.classList.toggle("fq-spellbook-summary-bar--empty", bucket.count === 0);
            bar.classList.toggle("fq-spellbook-summary-bar--variable", variable);
            bar.dataset.bucket = bucket.key;
            bar.dataset.tooltipHtml = SpellbookSummary.#tooltip(variable
                ? game.i18n.localize("FQCARDENGINE.SpellBookSummaryVariableCost")
                : game.i18n.format("FQCARDENGINE.SpellBookSummaryBucketTitle", {range: bucket.label}), bucket.cards);
            bar.dataset.tooltipDirection = "DOWN";
            const fill = SpellbookSummary.#element("span", "fq-spellbook-summary-fill");
            fill.style.setProperty("--fq-summary-share", String(Math.round((bucket.count / top) * 1000) / 1000));
            bar.append(
                SpellbookSummary.#element("span", "fq-spellbook-summary-count", bucket.count || "·"),
                fill,
                SpellbookSummary.#element("span", "fq-spellbook-summary-label", bucket.label)
            );
            bars.append(bar);
        }
        block.append(side, bars);
        return block;
    }

    /**
     * Un chiffre du résumé et le libellé qui le suit.
     *
     * @param {*}      value       - Le chiffre.
     * @param {string} unit        - Son libellé.
     * @param {string} [modifier]  - Le modificateur de classe du chiffre (`up`, `down`).
     *
     * @returns {HTMLElement[]} Le chiffre et son libellé.
     */
    static #figure(value, unit, modifier) {
        const className = "fq-spellbook-summary-value" + (modifier ? ` fq-spellbook-summary-value--${modifier}` : "");
        return [
            SpellbookSummary.#element("strong", className, value),
            SpellbookSummary.#element("span", "fq-spellbook-summary-unit", unit)
        ];
    }

    /**
     * Le mana et le zèle, une ligne chacun : les cartes qui coûtent du mana et
     * ce qu'il faudrait pour les jouer toutes une fois ; les cartes qui donnent
     * du zèle et celles qui en coûtent.
     *
     * @param {object} summary - Le résumé (`summarizeDeck()`).
     *
     * @returns {HTMLElement} Le bloc.
     */
    static #reserves({mana, zeal}) {
        const block = SpellbookSummary.#element("div", "fq-spellbook-summary-block fq-spellbook-summary-reserves");
        const separator = () => SpellbookSummary.#element("span", "fq-spellbook-summary-separator", "·");

        const manaLine = SpellbookSummary.#element("div", "fq-spellbook-summary-line");
        manaLine.dataset.reserve = "mana";
        manaLine.dataset.tooltip = "FQCARDENGINE.SpellBookSummaryManaTooltip";
        manaLine.append(
            ...SpellbookSummary.#heading("mana", "✦", "FQCARDENGINE.ManaPoints"),
            ...SpellbookSummary.#figure(mana.cards, SpellbookSummary.#unit(mana.cards, "FQCARDENGINE.SpellBookSummaryCard")),
            separator(),
            ...SpellbookSummary.#figure(mana.variable ? `${mana.total}+X` : mana.total,
                game.i18n.localize("FQCARDENGINE.SpellBookSummaryInTotal"))
        );

        const zealLine = SpellbookSummary.#element("div", "fq-spellbook-summary-line");
        zealLine.dataset.reserve = "zeal";
        zealLine.dataset.tooltip = "FQCARDENGINE.SpellBookSummaryZealTooltip";
        zealLine.append(
            ...SpellbookSummary.#heading("zeal", "☀", "FQCARDENGINE.ZealPoints"),
            ...SpellbookSummary.#figure(`▲ ${zeal.gives}`,
                SpellbookSummary.#unit(zeal.gives, "FQCARDENGINE.SpellBookSummaryGives"), "up"),
            separator(),
            ...SpellbookSummary.#figure(`▼ ${zeal.costs}`,
                SpellbookSummary.#unit(zeal.costs, "FQCARDENGINE.SpellBookSummaryCosts"), "down")
        );

        block.append(manaLine, zealLine);
        return block;
    }

    /**
     * Les rôles des cartes : une pastille par rôle que le deck tient.
     *
     * @param {Array<{key: string, count: number, cards: object[]}>} roles - Les rôles (`summarizeDeck().roles`).
     *
     * @returns {HTMLElement} Le bloc.
     */
    static #roles(roles) {
        const block = SpellbookSummary.#element("div", "fq-spellbook-summary-block fq-spellbook-summary-roles");
        for (const role of roles.filter(({count}) => count > 0)) {
            const view = ROLE_VIEWS[role.key];
            const label = game.i18n.localize(view.label);
            const chip = SpellbookSummary.#element("span", "fq-spellbook-summary-chip");
            chip.dataset.role = role.key;
            chip.dataset.tooltipHtml = SpellbookSummary.#tooltip(label, role.cards);
            chip.dataset.tooltipDirection = "DOWN";
            chip.append(
                SpellbookSummary.#element("i", view.icon),
                SpellbookSummary.#element("span", "fq-spellbook-summary-chip-label", label),
                SpellbookSummary.#element("strong", "fq-spellbook-summary-chip-count", role.count)
            );
            block.append(chip);
        }
        return block;
    }
}
