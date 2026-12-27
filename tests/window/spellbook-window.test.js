import {afterEach, beforeEach, describe, expect, test, vi} from "vitest";
import fs from "fs";
import path from "path";
import ActorContext from "../../src/domain/actor-context.js";
import DisplayCard from "../../src/domain/interface/card-svg/display-card.js";

const {default: SpellbookWindow} = await import("../../src/domain/interface/window/spellbook-window.js");
const {default: SpellbookView} = await import("../../src/domain/interface/window/spellbook-view.js");
const {default: GridGlide} = await import("../../src/domain/interface/window/grid-glide.js");

// `$(html)[0]` (jQuery) n'est fourni par aucune dépendance npm de ce projet :
// en Foundry réel, jQuery est un global du client. Mock minimal suffisant
// pour extraire le premier élément racine d'un fragment HTML rendu — les
// méthodes testées ici (`renderPreviewCard`, `#renderCardsInto` via `_onRender`)
// s'en servent exactement de cette façon.
if (!globalThis.$) {
    globalThis.$ = html => {
        const wrapper = document.createElement("div");
        wrapper.innerHTML = typeof html === "string" ? html.trim() : "";
        return [...wrapper.children];
    };
}

/**
 * Fabrique une carte factice du grimoire, suffisante pour
 * `computeCopyState`/`computeAddAction` : un nom et un `maxSameCard`
 * arbitraires, jamais une carte réelle de compendium (aucun test ne
 * verrouille une valeur d'équilibrage). Porte aussi `back`/`faces`/`face` —
 * squelette minimal exigé par `DisplayCard.getImgFromCard`/`getDescriptionFromCard`,
 * traversés par `buildCardRenderData` (tâche 4, `renderPreviewCard`/`_onRender`).
 *
 * @param {object} [options]              - Options de fabrication.
 * @param {string} [options.name]         - Le nom de la carte.
 * @param {number} [options.maxSameCard]  - Le nombre d'exemplaires prévu.
 * @param {string} [options.id]           - L'identifiant source de la carte.
 *
 * @returns {object} La carte factice.
 */
function makeFakeCard({name = "Boule de feu", maxSameCard = 3, id = "sourceCardId"} = {}) {
    return {
        id, _id: id, name, face: 0,
        back: {img: ""},
        faces: [{img: "", text: ""}],
        system: {fq: {maxSameCard}}
    };
}

/**
 * Fabrique un deck factice dont `createEmbeddedDocuments`/
 * `deleteEmbeddedDocuments` mutent réellement `cards` — c'est ce que fait
 * Foundry avant de résoudre la promesse (RESEARCH Pitfall 3) : la vraie
 * chaîne `TradingCards` est exercée, jamais réimplémentée dans le test.
 *
 * @param {object[]} [initialCards] - Les cartes déjà présentes dans le deck.
 *
 * @returns {object} Le deck factice.
 */
function makeFakeDeck(initialCards = [], minSize = 0) {
    let nextId = 0;
    const deck = {
        cards: [...initialCards],
        system: {fq: {type: "DECK", minSize}},
        createEmbeddedDocuments: vi.fn(async (type, data) => {
            const created = data.map(cardData => {
                const newCard = {id: `generated-${nextId++}`, name: cardData.name};
                deck.cards.push(newCard);
                return newCard;
            });
            return created;
        }),
        deleteEmbeddedDocuments: vi.fn(async (type, ids) => {
            deck.cards = deck.cards.filter(c => !ids.includes(c.id));
            return ids;
        })
    };
    return deck;
}

/**
 * Bascule du libellé de nom de carte du grimoire vers le calque de tooltip
 * natif de Foundry (`applyNameTooltip`) : la grille `.fq-spellbook-grid`
 * rogne (`overflow-y: auto`) la tooltip inline positionnée en absolu au-dessus
 * de la carte, pour toute carte de la première rangée ou proche d'un bord.
 * Le rendu visuel du calque natif lui-même n'est pas observable en Vitest
 * (`tests/setup.js` ne monte aucun gestionnaire de tooltip Foundry) : il est
 * couvert par le bloc `<human-check>` du plan, en UAT Foundry.
 */

/**
 * Fabrique un élément racine de carte, réplique de la structure produite par
 * `board/card.hbs` : un `div.fq-card` portant l'attribut `title`, un enfant
 * `div.fq-card-inner`, et, quand `withInline` est vrai, un `span.fq-card-tooltip`
 * frère portant le libellé.
 *
 * @param {object}  [options]              - Options de fabrication.
 * @param {string}  [options.name]         - Le libellé de nom porté par la carte.
 * @param {boolean} [options.withInline]   - Si vrai, ajoute le `span.fq-card-tooltip` frère.
 * @param {boolean} [options.withBadge]    - Si vrai, ajoute dans `.fq-card-inner` un badge portant déjà son propre `data-tooltip`.
 *
 * @returns {Element} L'élément racine de carte fabriqué.
 */
function makeCardElement({name = "Boule de feu", withInline = true, withBadge = false} = {}) {
    const el = document.createElement("div");
    el.className = "fq-card";
    el.setAttribute("title", name);

    const inner = document.createElement("div");
    inner.className = "fq-card-inner";
    el.appendChild(inner);

    if (withBadge) {
        const badge = document.createElement("span");
        badge.className = "fq-card-badge fq-spellbook-card-badge";
        badge.dataset.tooltip = "1/3 distribuées";
        inner.appendChild(badge);
    }

    if (withInline) {
        const tooltip = document.createElement("span");
        tooltip.className = "fq-card-tooltip";
        tooltip.textContent = name;
        el.appendChild(tooltip);
    }

    return el;
}

describe("SpellbookView.applyNameTooltip — bascule du libellé de nom vers le calque natif", () => {
    test("pose data-tooltip avec le libellé du span.fq-card-tooltip", () => {
        const el = makeCardElement({name: "Boule de feu"});

        SpellbookView.applyNameTooltip(el);

        expect(el.dataset.tooltip).toBe("Boule de feu");
    });

    test("retire le span.fq-card-tooltip du DOM", () => {
        const el = makeCardElement({name: "Boule de feu"});

        SpellbookView.applyNameTooltip(el);

        expect(el.querySelector(".fq-card-tooltip")).toBeNull();
    });

    test("retire l'attribut title de l'élément racine", () => {
        const el = makeCardElement({name: "Boule de feu"});

        SpellbookView.applyNameTooltip(el);

        expect(el.hasAttribute("title")).toBe(false);
    });

    test("un enfant portant déjà son propre data-tooltip (badge n/N) conserve sa valeur intacte", () => {
        const el = makeCardElement({name: "Boule de feu", withBadge: true});
        const badge = el.querySelector(".fq-card-badge");

        SpellbookView.applyNameTooltip(el);

        expect(badge.dataset.tooltip).toBe("1/3 distribuées");
    });

    test("repli sur l'attribut title, localisé, quand le span.fq-card-tooltip est absent", () => {
        const el = makeCardElement({name: "FQCARDTITLE.BouleDeFeu", withInline: false});

        SpellbookView.applyNameTooltip(el);

        expect(game.i18n.localize).toHaveBeenCalledWith("FQCARDTITLE.BouleDeFeu");
        expect(el.dataset.tooltip).toBe("FQCARDTITLE.BouleDeFeu");
        expect(el.hasAttribute("title")).toBe(false);
    });

    test("libellé vide ou uniquement composé d'espaces : aucun data-tooltip n'est posé", () => {
        const el = makeCardElement({name: "   "});

        SpellbookView.applyNameTooltip(el);

        expect(el.hasAttribute("data-tooltip")).toBe(false);
    });

    test("ne lève pas sur un élément sans libellé inline ni attribut title", () => {
        const el = makeCardElement({withInline: false});
        el.removeAttribute("title");

        expect(() => SpellbookView.applyNameTooltip(el)).not.toThrow();
        expect(el.hasAttribute("data-tooltip")).toBe(false);
    });
});

describe("SpellbookView.applyLevelBadge — pastille de niveau à gauche du badge n/N", () => {
    test("crée une pastille portant le niveau en texte", () => {
        const el = makeCardElement({name: "Boule de feu"});

        SpellbookView.applyLevelBadge(el, 3);

        const badge = el.querySelector(".fq-spellbook-card-level");
        expect(badge).not.toBeNull();
        expect(badge.textContent).toBe("3");
    });

    test("affiche le niveau 0 comme les autres valeurs", () => {
        const el = makeCardElement({name: "Boule de feu"});

        SpellbookView.applyLevelBadge(el, 0);

        expect(el.querySelector(".fq-spellbook-card-level").textContent).toBe("0");
    });

    test("pose le tooltip localisé via dataset.tooltip", () => {
        const el = makeCardElement({name: "Boule de feu"});

        SpellbookView.applyLevelBadge(el, 5);

        expect(game.i18n.format).toHaveBeenCalledWith("FQCARDENGINE.SpellBookLevelTooltip", {level: 5});
        const badge = el.querySelector(".fq-spellbook-card-level");
        expect(badge.dataset.tooltip).toContain("FQCARDENGINE.SpellBookLevelTooltip");
    });

    test("retour silencieux quand .fq-card-inner est absent", () => {
        const el = document.createElement("div");
        el.className = "fq-card";

        expect(() => SpellbookView.applyLevelBadge(el, 2)).not.toThrow();
        expect(el.querySelector(".fq-spellbook-card-level")).toBeNull();
    });

    test("le texte est posé via textContent, jamais de HTML brut", () => {
        const el = makeCardElement({name: "Boule de feu"});

        SpellbookView.applyLevelBadge(el, 3);

        const badge = el.querySelector(".fq-spellbook-card-level");
        expect(badge.children.length).toBe(0);
    });
});

describe("SpellbookView.isCombatLocked — prédicat unique de combat actif (D2-06)", () => {
    test("renvoie true quand game.combat est renseigné (défaut de tests/setup.js)", () => {
        expect(SpellbookView.isCombatLocked()).toBe(true);
    });

    test("renvoie false quand game.combat vaut null", () => {
        game.combat = null;

        expect(SpellbookView.isCombatLocked()).toBe(false);
    });
});

describe("SpellbookView.patchCopyState — nettoyage avant re-application (RESEARCH Pitfall 2)", () => {
    test("appelé deux fois de suite laisse exactement un badge et une classe d'état", () => {
        const el = makeCardElement({name: "Boule de feu"});

        SpellbookView.patchCopyState(el, {count: 1, max: 3, state: "partial"});
        SpellbookView.patchCopyState(el, {count: 3, max: 3, state: "full"});

        expect(el.querySelectorAll(".fq-spellbook-card-badge").length).toBe(1);
        const stateClasses = ["fq-spellbook-card--none", "fq-spellbook-card--partial", "fq-spellbook-card--full"]
            .filter(c => el.classList.contains(c));
        expect(stateClasses).toEqual(["fq-spellbook-card--full"]);
    });

    test("le badge reflète le nouvel état", () => {
        const el = makeCardElement({name: "Boule de feu"});

        SpellbookView.patchCopyState(el, {count: 0, max: 3, state: "none"});
        SpellbookView.patchCopyState(el, {count: 3, max: 3, state: "full"});

        expect(el.querySelector(".fq-spellbook-card-badge").textContent).toContain("3/3");
    });
});

describe("SpellbookWindow — plancher du deck", () => {

    test("clic droit sur un deck au plancher : aucun retrait, avertissement dédié", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Frappe de base"});
        const card = makeFakeCard({name: "Frappe de base", maxSameCard: 2});
        const deck = makeFakeDeck(
            [{id: "c1", name: "Frappe de base"}, {id: "c2", name: "Frappe de base"}], 2
        );

        await SpellbookView.removeCopies(el, card, deck);

        expect(deck.deleteEmbeddedDocuments).not.toHaveBeenCalled();
        expect(deck.cards).toHaveLength(2);
        expect(ui.notifications.warn)
            .toHaveBeenCalledWith(expect.stringContaining("FQCARDENGINE.WarningDeckMinSize"));
    });

    test("clic sur une carte partielle : le plancher n'empêche jamais d'ajouter", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Frappe de base"});
        const card = makeFakeCard({name: "Frappe de base", maxSameCard: 3});
        const deck = makeFakeDeck([{id: "c1", name: "Frappe de base"}, {id: "c2", name: "Autre"}], 2);

        await SpellbookView.addCopies(el, card, deck);

        expect(deck.createEmbeddedDocuments.mock.calls[0][1]).toHaveLength(1);
        expect(el.classList.contains("fq-spellbook-card--locked")).toBe(false);
    });

    test("Maj + clic droit au-dessus du plancher : tout le lot part", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Frappe de base"});
        const card = makeFakeCard({name: "Frappe de base", maxSameCard: 2});
        const deck = makeFakeDeck([
            {id: "c1", name: "Frappe de base"}, {id: "c2", name: "Frappe de base"},
            {id: "c3", name: "Autre"}, {id: "c4", name: "Autre"}
        ], 2);

        await SpellbookView.removeCopies(el, card, deck, undefined, true);

        expect(deck.deleteEmbeddedDocuments).toHaveBeenCalledTimes(1);
        expect(deck.cards.map(c => c.id)).toEqual(["c3", "c4"]);
    });

    test("une seule carte de marge : le clic droit en retire un, Maj + clic droit refuse le lot entier", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Frappe de base"});
        const card = makeFakeCard({name: "Frappe de base", maxSameCard: 2});
        const deck = makeFakeDeck([
            {id: "c1", name: "Frappe de base"}, {id: "c2", name: "Frappe de base"}, {id: "c3", name: "Autre"}
        ], 2);

        await SpellbookView.removeCopies(el, card, deck, undefined, true);

        // Rien n'est retiré en partie : le lot dépasse la marge, le geste ne fait rien.
        expect(deck.deleteEmbeddedDocuments).not.toHaveBeenCalled();
        expect(ui.notifications.warn)
            .toHaveBeenCalledWith(expect.stringContaining("FQCARDENGINE.WarningDeckMinSize"));

        await SpellbookView.removeCopies(el, card, deck);

        expect(deck.cards.map(c => c.id)).toEqual(["c1", "c3"]);
        // Le deck est maintenant au plancher : l'exemplaire restant porte le cadenas.
        expect(el.classList.contains("fq-spellbook-card--locked")).toBe(true);
    });

    test("applyCopyState : cadenas et classe verrouillée, tooltip dédié", () => {
        const el = makeCardElement({name: "Frappe de base"});

        SpellbookView.applyCopyState(el, {count: 2, max: 2, state: "full", locked: true, min: 14});

        const badge = el.querySelector(".fq-spellbook-card-badge");
        expect(el.classList.contains("fq-spellbook-card--locked")).toBe(true);
        expect(badge.classList.contains("fq-spellbook-card-badge--locked")).toBe(true);
        expect(badge.querySelector("i").className).toContain("fa-lock");
        expect(badge.dataset.tooltip).toContain("FQCARDENGINE.SpellBookLockedTooltip");
    });

    test("applyCopyState : une carte retirable ne porte ni cadenas ni classe verrouillée", () => {
        const el = makeCardElement({name: "Boule de feu"});

        SpellbookView.applyCopyState(el, {count: 3, max: 3, state: "full", locked: false, min: 0});

        expect(el.classList.contains("fq-spellbook-card--locked")).toBe(false);
        expect(el.querySelector(".fq-spellbook-card-badge i").className).toContain("fa-circle-check");
    });

    test("patchCopyState : un verrou posé puis levé ne laisse pas la classe derrière lui", () => {
        const el = makeCardElement({name: "Boule de feu"});

        SpellbookView.patchCopyState(el, {count: 2, max: 2, state: "full", locked: true, min: 2});
        SpellbookView.patchCopyState(el, {count: 2, max: 2, state: "full", locked: false, min: 2});

        expect(el.classList.contains("fq-spellbook-card--locked")).toBe(false);
    });
});

describe("SpellbookView.addCopies — le clic : un exemplaire de plus, Maj pour compléter", () => {
    test("hors combat, carte à 0/3 : création d'UN seul exemplaire, badge 1/3, classe partielle", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu"});
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([]);

        await SpellbookView.addCopies(el, card, deck);

        expect(deck.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
        expect(deck.createEmbeddedDocuments.mock.calls[0][1]).toHaveLength(1);
        expect(el.querySelector(".fq-spellbook-card-badge").textContent).toContain("1/3");
        expect(el.classList.contains("fq-spellbook-card--partial")).toBe(true);
    });

    test("hors combat, carte à 2/3 : badge passe à 3/3, classe complète", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu"});
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([{id: "c1", name: "Boule de feu"}, {id: "c2", name: "Boule de feu"}]);

        await SpellbookView.addCopies(el, card, deck);

        expect(deck.createEmbeddedDocuments.mock.calls[0][1]).toHaveLength(1);
        expect(el.querySelector(".fq-spellbook-card-badge").textContent).toContain("3/3");
        expect(el.classList.contains("fq-spellbook-card--full")).toBe(true);
    });

    test("Maj enfoncée, carte à 0/3 : création groupée des 3 exemplaires en un seul appel, badge 3/3", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu"});
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([]);

        await SpellbookView.addCopies(el, card, deck, undefined, true);

        expect(deck.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
        expect(deck.createEmbeddedDocuments.mock.calls[0][1]).toHaveLength(3);
        expect(el.querySelector(".fq-spellbook-card-badge").textContent).toContain("3/3");
        expect(el.classList.contains("fq-spellbook-card--full")).toBe(true);
    });

    test("Maj enfoncée, carte à 1/3 : création groupée des 2 exemplaires manquants seulement", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu"});
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([{id: "c1", name: "Boule de feu"}]);

        await SpellbookView.addCopies(el, card, deck, undefined, true);

        expect(deck.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
        expect(deck.createEmbeddedDocuments.mock.calls[0][1]).toHaveLength(2);
        expect(el.querySelector(".fq-spellbook-card-badge").textContent).toContain("3/3");
    });

    test("combat actif : aucune mutation du deck, notification d'avertissement portant la clé de bannière", async () => {
        const el = makeCardElement({name: "Boule de feu"});
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([]);

        await SpellbookView.addCopies(el, card, deck);

        expect(deck.createEmbeddedDocuments).not.toHaveBeenCalled();
        expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.SpellBookCombatLockedBanner");
    });

    test("élément déjà verrouillé (dataset.busy) : aucune mutation, aucune notification", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu"});
        el.dataset.busy = "true";
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([]);

        await SpellbookView.addCopies(el, card, deck);

        expect(deck.createEmbeddedDocuments).not.toHaveBeenCalled();
        expect(ui.notifications.warn).not.toHaveBeenCalled();
        expect(ui.notifications.error).not.toHaveBeenCalled();
    });

    test("pendant l'opération, l'élément porte le verrou et la classe --busy ; les deux sont retirés en fin d'opération", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu"});
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([]);
        let sawBusyDuringCall = false;
        deck.createEmbeddedDocuments.mockImplementationOnce(async (type, data) => {
            sawBusyDuringCall = el.dataset.busy === "true" && el.classList.contains("fq-spellbook-card--busy");
            return data.map(cardData => {
                const newCard = {id: `g-${Math.random()}`, name: cardData.name};
                deck.cards.push(newCard);
                return newCard;
            });
        });

        await SpellbookView.addCopies(el, card, deck);

        expect(sawBusyDuringCall).toBe(true);
        expect(el.dataset.busy).toBe("false");
        expect(el.classList.contains("fq-spellbook-card--busy")).toBe(false);
    });

    test("promesse de mutation rejetée : notification d'erreur, badge et état inchangés, verrou libéré", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu"});
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([{id: "c1", name: "Boule de feu"}]);
        SpellbookView.patchCopyState(el, {count: 1, max: 3, state: "partial"});
        const badgeBefore = el.querySelector(".fq-spellbook-card-badge").textContent;
        deck.createEmbeddedDocuments.mockRejectedValueOnce(new Error("échec réseau"));

        await SpellbookView.addCopies(el, card, deck);

        expect(ui.notifications.error).toHaveBeenCalledWith("échec réseau");
        expect(el.querySelector(".fq-spellbook-card-badge").textContent).toBe(badgeBefore);
        expect(el.classList.contains("fq-spellbook-card--partial")).toBe(true);
        expect(el.dataset.busy).toBe("false");
        expect(el.classList.contains("fq-spellbook-card--busy")).toBe(false);
    });

    test("carte à 3/3 : un clic de trop ne retire RIEN — aucune mutation, signal maximum atteint", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu", withBadge: true});
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([
            {id: "c1", name: "Boule de feu"}, {id: "c2", name: "Boule de feu"}, {id: "c3", name: "Boule de feu"}
        ]);
        const badge = el.querySelector(".fq-spellbook-card-badge");

        await SpellbookView.addCopies(el, card, deck);

        expect(deck.createEmbeddedDocuments).not.toHaveBeenCalled();
        expect(deck.deleteEmbeddedDocuments).not.toHaveBeenCalled();
        expect(deck.cards).toHaveLength(3);
        expect(ui.notifications.error).not.toHaveBeenCalled();
        expect(badge.classList.contains("fq-spellbook-card-badge--shake")).toBe(true);
    });

    test("Maj enfoncée sur une carte à 3/3 : rien non plus, même signal", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu", withBadge: true});
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([
            {id: "c1", name: "Boule de feu"}, {id: "c2", name: "Boule de feu"}, {id: "c3", name: "Boule de feu"}
        ]);

        await SpellbookView.addCopies(el, card, deck, undefined, true);

        expect(deck.createEmbeddedDocuments).not.toHaveBeenCalled();
        expect(deck.deleteEmbeddedDocuments).not.toHaveBeenCalled();
        expect(el.querySelector(".fq-spellbook-card-badge").classList.contains("fq-spellbook-card-badge--shake")).toBe(true);
    });

    test("hors combat, carte à 3/3 : le badge et l'état affichés ne sont pas altérés par le signal", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu"});
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([
            {id: "c1", name: "Boule de feu"}, {id: "c2", name: "Boule de feu"}, {id: "c3", name: "Boule de feu"}
        ]);
        SpellbookView.patchCopyState(el, {count: 3, max: 3, state: "full"});

        await SpellbookView.addCopies(el, card, deck);

        expect(el.querySelector(".fq-spellbook-card-badge").textContent).toContain("3/3");
        expect(el.classList.contains("fq-spellbook-card--full")).toBe(true);
    });

    test("carte à 3/3 avec un combat actif : la garde de combat l'emporte, avertissement de combat, pas de signal de plafond", async () => {
        const el = makeCardElement({name: "Boule de feu", withBadge: true});
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([
            {id: "c1", name: "Boule de feu"}, {id: "c2", name: "Boule de feu"}, {id: "c3", name: "Boule de feu"}
        ]);
        const badge = el.querySelector(".fq-spellbook-card-badge");

        await SpellbookView.addCopies(el, card, deck);

        expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.SpellBookCombatLockedBanner");
        expect(badge.classList.contains("fq-spellbook-card-badge--shake")).toBe(false);
        expect(ui.notifications.info).not.toHaveBeenCalled();
    });

    test("trois appels concurrents sur une carte à 0/3 : une seule mutation au total, compte final de 1", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu"});
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([]);
        let resolveCreate;
        const controlled = new Promise(resolve => {
            resolveCreate = resolve;
        });
        deck.createEmbeddedDocuments.mockImplementationOnce(async (type, data) => {
            await controlled;
            return data.map(cardData => {
                const newCard = {id: `g-${Math.random()}`, name: cardData.name};
                deck.cards.push(newCard);
                return newCard;
            });
        });

        const firstCall = SpellbookView.addCopies(el, card, deck);
        const secondCall = SpellbookView.addCopies(el, card, deck);
        const thirdCall = SpellbookView.addCopies(el, card, deck);
        resolveCreate();
        await Promise.all([firstCall, secondCall, thirdCall]);

        expect(deck.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
        expect(deck.cards.filter(c => c.name === "Boule de feu").length).toBe(1);
    });
});

/**
 * Fabrique une grille minimale du grimoire, réplique de la structure produite
 * par `spellbook-window.hbs` + `#renderCardsInto` : un `.fq-spellbook-grid`
 * contenant un `.fq-spellbook-group` avec un en-tête de groupe frère (hors de
 * la zone des cartes) et un `.fq-spellbook-cards` contenant une seule carte
 * portant `data-card-id`.
 *
 * @param {object}  [options]        - Options de fabrication.
 * @param {string}  [options.cardId] - L'identifiant de carte porté par l'élément fabriqué.
 *
 * @returns {{grid: Element, header: Element, cardsContainer: Element, card: Element}} Les éléments fabriqués.
 */
function makeSpellbookGrid({cardId = "card1"} = {}) {
    const grid = document.createElement("div");
    grid.className = "fq-spellbook-grid";

    const group = document.createElement("div");
    group.className = "fq-spellbook-group";
    grid.appendChild(group);

    const header = document.createElement("div");
    header.className = "fq-spellbook-group-header";
    group.appendChild(header);

    const cardsContainer = document.createElement("div");
    cardsContainer.className = "fq-spellbook-cards";
    group.appendChild(cardsContainer);

    const card = makeCardElement({name: "Boule de feu"});
    card.classList.add("fq-spellbook-card");
    card.dataset.cardId = cardId;
    cardsContainer.appendChild(card);

    return {grid, header, cardsContainer, card};
}

/**
 * Fabrique une grille réaliste et filtrable, réplique de la structure posée
 * par `#renderCardsInto` à partir de la tâche 1 : plusieurs `.fq-spellbook-group`
 * portant chacun un en-tête avec son compte, un conteneur de cartes et des
 * cartes portant les trois attributs de données lus par `applyFilters`, plus
 * le bloc « aucun résultat » masqué.
 *
 * @param {{classKey: string, cards: {name: string, level: number}[]}[]} [groups] - Les groupes à fabriquer.
 *
 * @returns {Element} L'élément `.fq-spellbook-grid` fabriqué.
 */
function makeFilterableGrid(groups = [
    {classKey: "monk", cards: [{name: "Boule de feu", level: 1}, {name: "Eclair", level: 2}]},
    {classKey: "trapper", cards: [{name: "Piege a loup", level: 1}]}
]) {
    const grid = document.createElement("div");
    grid.className = "fq-spellbook-grid";
    for (const group of groups) {
        const groupElement = document.createElement("div");
        groupElement.className = "fq-spellbook-group";
        const header = document.createElement("div");
        header.className = "fq-spellbook-group-header";
        const count = document.createElement("span");
        count.className = "fq-spellbook-group-count";
        count.textContent = `(${group.cards.length})`;
        header.appendChild(count);
        groupElement.appendChild(header);
        const cardsContainer = document.createElement("div");
        cardsContainer.className = "fq-spellbook-cards";
        cardsContainer.dataset.spellbookCards = group.classKey;
        for (const card of group.cards) {
            const cardElement = document.createElement("div");
            cardElement.className = "fq-spellbook-card";
            cardElement.dataset.cardClass = group.classKey;
            cardElement.dataset.cardLevel = String(card.level);
            cardElement.dataset.cardName = card.name;
            cardsContainer.appendChild(cardElement);
        }
        groupElement.appendChild(cardsContainer);
        grid.appendChild(groupElement);
    }
    const noResults = document.createElement("div");
    noResults.className = "fq-spellbook-no-results";
    noResults.hidden = true;
    grid.appendChild(noResults);
    return grid;
}

/**
 * Fabrique une barre d'outils portant tout ou partie des trois contrôles de
 * filtre nommés, avec quelques options arbitraires pour les deux menus
 * déroulants — jamais de donnée d'équilibrage réelle.
 *
 * @param {{withClassSelect?: boolean, withLevelSelect?: boolean, withSearch?: boolean}} [options] - Quels contrôles fabriquer.
 *
 * @returns {Element} L'élément `.fq-spellbook-toolbar` fabriqué.
 */
function makeFilterToolbar({withClassSelect = true, withLevelSelect = true, withSearch = true} = {}) {
    const toolbar = document.createElement("div");
    toolbar.className = "fq-spellbook-toolbar";
    if (withClassSelect) {
        const select = document.createElement("select");
        select.name = "classKey";
        for (const value of ["", "monk", "trapper"]) {
            const option = document.createElement("option");
            option.value = value;
            select.appendChild(option);
        }
        toolbar.appendChild(select);
    }
    if (withLevelSelect) {
        const select = document.createElement("select");
        select.name = "level";
        for (const value of ["", "1", "2"]) {
            const option = document.createElement("option");
            option.value = value;
            select.appendChild(option);
        }
        toolbar.appendChild(select);
    }
    if (withSearch) {
        const input = document.createElement("input");
        input.type = "search";
        input.name = "search";
        toolbar.appendChild(input);
    }
    return toolbar;
}

describe("SpellbookView.readFilters — lecture de l'état de filtre courant (D3-06)", () => {
    test("barre d'outils ne portant que le champ de recherche : renvoie les trois clés, les deux absentes valant la chaîne vide", () => {
        const toolbar = makeFilterToolbar({withClassSelect: false, withLevelSelect: false});
        toolbar.querySelector("[name=\"search\"]").value = "boule";

        expect(SpellbookView.readFilters(toolbar)).toEqual({classKey: "", level: "", search: "boule"});
    });

    test("barre d'outils portant les trois contrôles : renvoie les trois valeurs sélectionnées", () => {
        const toolbar = makeFilterToolbar();
        toolbar.querySelector("[name=\"classKey\"]").value = "monk";
        toolbar.querySelector("[name=\"level\"]").value = "2";
        toolbar.querySelector("[name=\"search\"]").value = "boule";

        expect(SpellbookView.readFilters(toolbar)).toEqual({classKey: "monk", level: "2", search: "boule"});
    });
});

describe("SpellbookView.applyFilters — masquage DOM pur (D3-05, D3-07, D3-08)", () => {
    test("critères vides : ne masque aucune carte, rétablit les comptes d'en-tête à leur forme non filtrée", () => {
        const grid = makeFilterableGrid();

        SpellbookView.applyFilters(grid, {classKey: "", level: "", search: ""});

        expect(grid.querySelectorAll(".fq-spellbook-card--filtered-out").length).toBe(0);
        const counts = [...grid.querySelectorAll(".fq-spellbook-group-count")].map(el => el.textContent);
        expect(counts).toEqual(["(2)", "(1)"]);
    });

    test("critère de recherche : masque les cartes non retenues, laisse les autres visibles", () => {
        const grid = makeFilterableGrid();

        SpellbookView.applyFilters(grid, {classKey: "", level: "", search: "boule"});

        const cards = [...grid.querySelectorAll(".fq-spellbook-card")];
        const visible = cards.filter(c => !c.classList.contains("fq-spellbook-card--filtered-out"));
        expect(visible).toHaveLength(1);
        expect(visible[0].dataset.cardName).toBe("Boule de feu");
    });

    test("réécrit le compte d'en-tête en « visibles/total » dès qu'un critère est actif", () => {
        const grid = makeFilterableGrid();

        SpellbookView.applyFilters(grid, {classKey: "", level: "", search: "boule"});

        const counts = [...grid.querySelectorAll(".fq-spellbook-group-count")].map(el => el.textContent);
        expect(counts).toEqual(["(1/2)", "(0/1)"]);
    });

    test("marque comme vide un groupe dont plus aucune carte n'est visible, en-tête compris", () => {
        const grid = makeFilterableGrid();

        SpellbookView.applyFilters(grid, {classKey: "", level: "", search: "boule"});

        const groups = [...grid.querySelectorAll(".fq-spellbook-group")];
        expect(groups[0].classList.contains("fq-spellbook-group--empty")).toBe(false);
        expect(groups[1].classList.contains("fq-spellbook-group--empty")).toBe(true);
    });

    test("révèle le bloc « aucun résultat » quand plus rien n'est visible, le remasque dès qu'une carte l'est de nouveau", () => {
        const grid = makeFilterableGrid();

        SpellbookView.applyFilters(grid, {classKey: "", level: "", search: "introuvable"});
        expect(grid.querySelector(".fq-spellbook-no-results").hidden).toBe(false);

        SpellbookView.applyFilters(grid, {classKey: "", level: "", search: ""});
        expect(grid.querySelector(".fq-spellbook-no-results").hidden).toBe(true);
    });

    test("ne touche jamais aux classes d'état de distribution ni aux badges déjà posés", () => {
        const grid = makeFilterableGrid();
        const card = grid.querySelector(".fq-spellbook-card");
        card.classList.add("fq-spellbook-card--partial");
        const badge = document.createElement("span");
        badge.className = "fq-spellbook-card-badge";
        card.appendChild(badge);

        SpellbookView.applyFilters(grid, {classKey: "", level: "", search: "introuvable"});

        expect(card.classList.contains("fq-spellbook-card--partial")).toBe(true);
        expect(card.querySelector(".fq-spellbook-card-badge")).not.toBeNull();
    });

    test("critère de classe seul : ne laisse visibles que les cartes de cette classe, marque les autres groupes vides", () => {
        const grid = makeFilterableGrid();

        SpellbookView.applyFilters(grid, {classKey: "trapper", level: "", search: ""});

        const groups = [...grid.querySelectorAll(".fq-spellbook-group")];
        expect(groups[0].classList.contains("fq-spellbook-group--empty")).toBe(true);
        expect(groups[1].classList.contains("fq-spellbook-group--empty")).toBe(false);
    });

    test("critère de niveau seul : ne laisse visibles que les cartes de ce niveau, à travers plusieurs groupes", () => {
        const grid = makeFilterableGrid();

        SpellbookView.applyFilters(grid, {classKey: "", level: "1", search: ""});

        const visibleNames = [...grid.querySelectorAll(".fq-spellbook-card")]
            .filter(c => !c.classList.contains("fq-spellbook-card--filtered-out"))
            .map(c => c.dataset.cardName);
        expect(visibleNames.sort()).toEqual(["Boule de feu", "Piege a loup"]);
    });

    test("classe et niveau combinés : ne laisse visible que l'intersection des deux", () => {
        const grid = makeFilterableGrid();

        SpellbookView.applyFilters(grid, {classKey: "monk", level: "1", search: ""});

        const visibleNames = [...grid.querySelectorAll(".fq-spellbook-card")]
            .filter(c => !c.classList.contains("fq-spellbook-card--filtered-out"))
            .map(c => c.dataset.cardName);
        expect(visibleNames).toEqual(["Boule de feu"]);
    });

    test("les trois critères combinés : ne laisse visible que la carte satisfaisant les trois, révèle l'état aucun résultat si aucune", () => {
        const grid = makeFilterableGrid();

        SpellbookView.applyFilters(grid, {classKey: "monk", level: "1", search: "boule"});
        expect(grid.querySelector(".fq-spellbook-no-results").hidden).toBe(true);

        SpellbookView.applyFilters(grid, {classKey: "monk", level: "1", search: "eclair"});
        expect(grid.querySelector(".fq-spellbook-no-results").hidden).toBe(false);
    });
});

describe("SpellbookView.refreshFilters — point unique de mise à jour du filtrage", () => {
    test("pose la classe d'état filtré quand au moins un critère est actif, la retire quand aucun ne l'est", () => {
        const toolbar = makeFilterToolbar();
        const grid = makeFilterableGrid();
        toolbar.querySelector("[name=\"search\"]").value = "boule";

        SpellbookView.refreshFilters(toolbar, grid);
        expect(toolbar.classList.contains("fq-spellbook-toolbar--filtered")).toBe(true);

        toolbar.querySelector("[name=\"search\"]").value = "";
        SpellbookView.refreshFilters(toolbar, grid);
        expect(toolbar.classList.contains("fq-spellbook-toolbar--filtered")).toBe(false);
    });
});

describe("SpellbookView.refreshFilters — la grille se reclasse en douceur", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    test("les places sont relevées AVANT le filtre, et le reclassement joué APRÈS, avec ce relevé", () => {
        const toolbar = makeFilterToolbar();
        const grid = makeFilterableGrid();
        const places = new Map();
        const hiddenAt = [];
        const hidden = () => grid.querySelectorAll(".fq-spellbook-card--filtered-out").length;
        const snapshot = vi.spyOn(GridGlide, "snapshot").mockImplementation(() => {
            hiddenAt.push(["relevé", hidden()]);
            return places;
        });
        const play = vi.spyOn(GridGlide, "play").mockImplementation(() => {
            hiddenAt.push(["joué", hidden()]);
            return 0;
        });
        toolbar.querySelector("[name=\"search\"]").value = "boule";

        SpellbookView.refreshFilters(toolbar, grid);

        expect(snapshot).toHaveBeenCalledExactlyOnceWith(grid);
        expect(play).toHaveBeenCalledExactlyOnceWith(grid, places);
        expect(hiddenAt).toEqual([["relevé", 0], ["joué", 2]]);
    });

    test("animations réduites : aucun relevé, la grille se recompose d'un coup — et le filtre s'applique quand même", () => {
        const originalMatchMedia = window.matchMedia;
        window.matchMedia = vi.fn(() => ({matches: true}));
        const toolbar = makeFilterToolbar();
        const grid = makeFilterableGrid();
        const play = vi.spyOn(GridGlide, "play");
        toolbar.querySelector("[name=\"search\"]").value = "boule";

        SpellbookView.refreshFilters(toolbar, grid);
        window.matchMedia = originalMatchMedia;

        expect(play).toHaveBeenCalledExactlyOnceWith(grid, null);
        expect(grid.querySelectorAll(".fq-spellbook-card--filtered-out")).toHaveLength(2);
    });

    test("les mêmes filtres reposés sans geste du joueur (applyFilters) ne jouent rien", () => {
        const grid = makeFilterableGrid();
        const snapshot = vi.spyOn(GridGlide, "snapshot");
        const play = vi.spyOn(GridGlide, "play");

        SpellbookView.applyFilters(grid, {classKey: "", level: "", search: "boule"});

        expect(snapshot).not.toHaveBeenCalled();
        expect(play).not.toHaveBeenCalled();
    });
});

describe("SpellbookView.resetFilterControls — remise à zéro des contrôles nommés", () => {
    test("barre d'outils ne portant que le champ de recherche : remet le champ à la chaîne vide", () => {
        const toolbar = makeFilterToolbar({withClassSelect: false, withLevelSelect: false});
        toolbar.querySelector("[name=\"search\"]").value = "boule";

        SpellbookView.resetFilterControls(toolbar);

        expect(toolbar.querySelector("[name=\"search\"]").value).toBe("");
    });

    test("barre d'outils complète : remet les deux menus déroulants ET le champ de recherche en un seul appel", () => {
        const toolbar = makeFilterToolbar();
        toolbar.querySelector("[name=\"classKey\"]").value = "monk";
        toolbar.querySelector("[name=\"level\"]").value = "2";
        toolbar.querySelector("[name=\"search\"]").value = "boule";

        SpellbookView.resetFilterControls(toolbar);

        expect(SpellbookView.readFilters(toolbar)).toEqual({classKey: "", level: "", search: ""});
    });
});

describe("SpellbookView.bindFilterControls — écouteurs manuels change/input (RESEARCH, actions ne gère que click)", () => {
    test("saisie dans le champ de recherche : déclenche le rappel avec les critères courants, masque les cartes non retenues", () => {
        const toolbar = makeFilterToolbar();
        const grid = makeFilterableGrid();
        const onFiltersChanged = vi.fn();
        SpellbookView.bindFilterControls(toolbar, grid, onFiltersChanged);

        const input = toolbar.querySelector("[name=\"search\"]");
        input.value = "boule";
        input.dispatchEvent(new Event("input", {bubbles: true}));

        expect(onFiltersChanged).toHaveBeenCalledWith({classKey: "", level: "", search: "boule"});
        expect(grid.querySelectorAll(".fq-spellbook-card--filtered-out").length).toBeGreaterThan(0);
    });

    test("le rappel n'est jamais invoqué au moment de la liaison elle-même", () => {
        const toolbar = makeFilterToolbar();
        const grid = makeFilterableGrid();
        const onFiltersChanged = vi.fn();

        SpellbookView.bindFilterControls(toolbar, grid, onFiltersChanged);

        expect(onFiltersChanged).not.toHaveBeenCalled();
    });

    test("changement du menu déroulant de classe : déclenche le rappel, masque les cartes des autres classes", () => {
        const toolbar = makeFilterToolbar();
        const grid = makeFilterableGrid();
        const onFiltersChanged = vi.fn();
        SpellbookView.bindFilterControls(toolbar, grid, onFiltersChanged);

        const select = toolbar.querySelector("[name=\"classKey\"]");
        select.value = "monk";
        select.dispatchEvent(new Event("change", {bubbles: true}));

        expect(onFiltersChanged).toHaveBeenCalledWith({classKey: "monk", level: "", search: ""});
        const trapperCard = grid.querySelector("[data-card-class=\"trapper\"]");
        expect(trapperCard.classList.contains("fq-spellbook-card--filtered-out")).toBe(true);
    });

    test("changement du menu déroulant de niveau : déclenche le rappel, masque les cartes des autres niveaux", () => {
        const toolbar = makeFilterToolbar();
        const grid = makeFilterableGrid();
        const onFiltersChanged = vi.fn();
        SpellbookView.bindFilterControls(toolbar, grid, onFiltersChanged);

        const select = toolbar.querySelector("[name=\"level\"]");
        select.value = "2";
        select.dispatchEvent(new Event("change", {bubbles: true}));

        expect(onFiltersChanged).toHaveBeenCalledWith({classKey: "", level: "2", search: ""});
        const level1Card = grid.querySelector("[data-card-level=\"1\"]");
        expect(level1Card.classList.contains("fq-spellbook-card--filtered-out")).toBe(true);
    });
});

/**
 * Fabrique une racine minimale portant `.fq-spellbook-deck-size`, réplique de
 * l'extrémité droite de la barre d'outils.
 *
 * @returns {{root: Element, counter: Element}} La racine et l'indicateur fabriqués.
 */
function makeDeckSizeRoot() {
    const root = document.createElement("div");
    const toolbar = document.createElement("div");
    toolbar.className = "fq-spellbook-toolbar";
    const counter = document.createElement("span");
    counter.className = "fq-spellbook-deck-size";
    toolbar.appendChild(counter);
    root.appendChild(toolbar);
    return {root, counter};
}

describe("SpellbookView.applyDeckSize — indicateur de taille de deck (D3-09, D3-10)", () => {
    test("écrit le total et le plancher dans leurs nœuds, et le reste du libellé autour d'eux", () => {
        vi.spyOn(game.i18n, "localize").mockImplementation(key =>
            (key === "FQCARDENGINE.SpellBookDeckSize" ? "Deck : {count}/{min} carte(s)" : key));
        const {root, counter} = makeDeckSizeRoot();

        SpellbookView.applyDeckSize(root, 17, 14);

        expect(counter.querySelector(".fq-spellbook-deck-size-count").textContent).toBe("17");
        expect(counter.querySelector(".fq-spellbook-deck-size-min").textContent).toBe("14");
        expect(counter.textContent).toBe("Deck : 17/14 carte(s)");
    });

    test("deck au plancher : le libellé porte le modificateur qui l'annonce", () => {
        const {root, counter} = makeDeckSizeRoot();

        SpellbookView.applyDeckSize(root, 14, 14);
        const atMin = counter.querySelector(".fq-spellbook-deck-size-label")
            .classList.contains("fq-spellbook-deck-size-label--at-min");

        SpellbookView.applyDeckSize(root, 15, 14);
        const aboveMin = counter.querySelector(".fq-spellbook-deck-size-label")
            .classList.contains("fq-spellbook-deck-size-label--at-min");

        expect([atMin, aboveMin]).toEqual([true, false]);
    });

    test("deck sans plancher : jamais de modificateur, même à zéro carte", () => {
        const {root, counter} = makeDeckSizeRoot();

        SpellbookView.applyDeckSize(root, 0, 0);

        expect(counter.querySelector(".fq-spellbook-deck-size-label")
            .classList.contains("fq-spellbook-deck-size-label--at-min")).toBe(false);
    });

    test("appelée deux fois de suite ne laisse qu'un seul libellé dans l'indicateur", () => {
        const {root, counter} = makeDeckSizeRoot();

        SpellbookView.applyDeckSize(root, 3);
        SpellbookView.applyDeckSize(root, 5);

        expect(counter.querySelectorAll(".fq-spellbook-deck-size-label").length).toBe(1);
        expect(counter.querySelector(".fq-spellbook-deck-size-count").textContent).toBe("5");
    });

    test("racine sans indicateur : aucune erreur", () => {
        const root = document.createElement("div");

        expect(() => SpellbookView.applyDeckSize(root, 3)).not.toThrow();
    });

    test("racine nulle : aucune erreur", () => {
        expect(() => SpellbookView.applyDeckSize(null, 3)).not.toThrow();
        expect(() => SpellbookView.applyDeckSize(undefined, 3)).not.toThrow();
    });

    test("chaîne localisée sans marqueur {count} (localisation simulée des tests) : le compte reste présent dans son propre nœud", () => {
        const {root, counter} = makeDeckSizeRoot();

        SpellbookView.applyDeckSize(root, 4);

        expect(counter.querySelector(".fq-spellbook-deck-size-count").textContent).toBe("4");
    });
});

describe("SpellbookView.removeCopies — le clic droit : un exemplaire de moins, Maj pour tout retirer", () => {
    test("hors combat, carte à 3/3 : suppression d'UN seul exemplaire, le dernier entré, badge 2/3, classe partielle", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu"});
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([
            {id: "c1", name: "Boule de feu"}, {id: "c2", name: "Boule de feu"}, {id: "c3", name: "Boule de feu"}
        ]);

        await SpellbookView.removeCopies(el, card, deck);

        expect(deck.deleteEmbeddedDocuments).toHaveBeenCalledTimes(1);
        expect(deck.deleteEmbeddedDocuments.mock.calls[0][1]).toEqual(["c3"]);
        expect(el.querySelector(".fq-spellbook-card-badge").textContent).toContain("2/3");
        expect(el.classList.contains("fq-spellbook-card--partial")).toBe(true);
    });

    test("hors combat, carte à 1/3 : badge passe à 0/3, classe non distribuée", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu"});
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([{id: "c1", name: "Boule de feu"}]);

        await SpellbookView.removeCopies(el, card, deck);

        expect(el.querySelector(".fq-spellbook-card-badge").textContent).toContain("0/3");
        expect(el.classList.contains("fq-spellbook-card--none")).toBe(true);
    });

    test("Maj enfoncée, carte à 3/3 : suppression groupée des 3 exemplaires en un seul appel, badge 0/3", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu"});
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([
            {id: "c1", name: "Boule de feu"}, {id: "c2", name: "Boule de feu"}, {id: "c3", name: "Boule de feu"}
        ]);

        await SpellbookView.removeCopies(el, card, deck, undefined, true);

        expect(deck.deleteEmbeddedDocuments).toHaveBeenCalledTimes(1);
        expect(deck.deleteEmbeddedDocuments.mock.calls[0][1].sort()).toEqual(["c1", "c2", "c3"]);
        expect(el.querySelector(".fq-spellbook-card-badge").textContent).toContain("0/3");
        expect(el.classList.contains("fq-spellbook-card--none")).toBe(true);
    });

    test("Maj enfoncée, carte partielle (2/3) : les deux exemplaires partent, sans passer par le maximum", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu"});
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([{id: "c1", name: "Boule de feu"}, {id: "c2", name: "Boule de feu"}]);

        await SpellbookView.removeCopies(el, card, deck, undefined, true);

        expect(deck.createEmbeddedDocuments).not.toHaveBeenCalled();
        expect(deck.deleteEmbeddedDocuments.mock.calls[0][1].sort()).toEqual(["c1", "c2"]);
    });

    test("carte à 0/3 : rien à retirer, aucune mutation, aucune notification", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu"});
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([{id: "other", name: "Éclair"}]);

        await SpellbookView.removeCopies(el, card, deck);
        await SpellbookView.removeCopies(el, card, deck, undefined, true);

        expect(deck.deleteEmbeddedDocuments).not.toHaveBeenCalled();
        expect(ui.notifications.warn).not.toHaveBeenCalled();
        expect(ui.notifications.info).not.toHaveBeenCalled();
    });

    test("le deck contient aussi des cartes d'un autre nom : aucune n'est incluse dans les identifiants supprimés", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu"});
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 2});
        const deck = makeFakeDeck([
            {id: "c1", name: "Boule de feu"}, {id: "c2", name: "Boule de feu"}, {id: "other", name: "Éclair"}
        ]);

        await SpellbookView.removeCopies(el, card, deck, undefined, true);

        expect(deck.deleteEmbeddedDocuments.mock.calls[0][1]).not.toContain("other");
        expect(deck.cards.find(c => c.id === "other")).toBeDefined();
    });

    test("une carte du deck de même nom portant un marqueur de génération est incluse dans la suppression (RESEARCH Pitfall 5)", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu"});
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 2});
        const deck = makeFakeDeck([
            {id: "c1", name: "Boule de feu"},
            {id: "c2", name: "Boule de feu", flags: {"fq-card-engine": {generated: true}}}
        ]);

        await SpellbookView.removeCopies(el, card, deck, undefined, true);

        expect(deck.deleteEmbeddedDocuments.mock.calls[0][1].sort()).toEqual(["c1", "c2"]);
    });

    test("combat actif : aucune suppression, notification d'avertissement portant la clé de bannière", async () => {
        const el = makeCardElement({name: "Boule de feu"});
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([
            {id: "c1", name: "Boule de feu"}, {id: "c2", name: "Boule de feu"}, {id: "c3", name: "Boule de feu"}
        ]);

        await SpellbookView.removeCopies(el, card, deck);

        expect(deck.deleteEmbeddedDocuments).not.toHaveBeenCalled();
        expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.SpellBookCombatLockedBanner");
    });

    test("élément déjà verrouillé (dataset.busy) : aucune mutation, aucune notification", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu"});
        el.dataset.busy = "true";
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([
            {id: "c1", name: "Boule de feu"}, {id: "c2", name: "Boule de feu"}, {id: "c3", name: "Boule de feu"}
        ]);

        await SpellbookView.removeCopies(el, card, deck);

        expect(deck.deleteEmbeddedDocuments).not.toHaveBeenCalled();
        expect(ui.notifications.warn).not.toHaveBeenCalled();
        expect(ui.notifications.error).not.toHaveBeenCalled();
    });

    test("pendant l'opération, l'élément porte le verrou et la classe --busy ; les deux sont retirés en fin d'opération", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu"});
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([
            {id: "c1", name: "Boule de feu"}, {id: "c2", name: "Boule de feu"}, {id: "c3", name: "Boule de feu"}
        ]);
        let sawBusyDuringCall = false;
        deck.deleteEmbeddedDocuments.mockImplementationOnce(async (type, ids) => {
            sawBusyDuringCall = el.dataset.busy === "true" && el.classList.contains("fq-spellbook-card--busy");
            deck.cards = deck.cards.filter(c => !ids.includes(c.id));
            return ids;
        });

        await SpellbookView.removeCopies(el, card, deck);

        expect(sawBusyDuringCall).toBe(true);
        expect(el.dataset.busy).toBe("false");
        expect(el.classList.contains("fq-spellbook-card--busy")).toBe(false);
    });

    test("promesse de mutation rejetée : notification d'erreur, badge et état inchangés, verrou libéré", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu"});
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([
            {id: "c1", name: "Boule de feu"}, {id: "c2", name: "Boule de feu"}, {id: "c3", name: "Boule de feu"}
        ]);
        SpellbookView.patchCopyState(el, {count: 3, max: 3, state: "full"});
        const badgeBefore = el.querySelector(".fq-spellbook-card-badge").textContent;
        deck.deleteEmbeddedDocuments.mockRejectedValueOnce(new Error("échec réseau"));

        await SpellbookView.removeCopies(el, card, deck);

        expect(ui.notifications.error).toHaveBeenCalledWith("échec réseau");
        expect(el.querySelector(".fq-spellbook-card-badge").textContent).toBe(badgeBefore);
        expect(el.classList.contains("fq-spellbook-card--full")).toBe(true);
        expect(el.dataset.busy).toBe("false");
        expect(el.classList.contains("fq-spellbook-card--busy")).toBe(false);
    });

    test("trois appels concurrents sur une carte à 3/3 : une seule mutation au total, compte final de 2", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu"});
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([
            {id: "c1", name: "Boule de feu"}, {id: "c2", name: "Boule de feu"}, {id: "c3", name: "Boule de feu"}
        ]);
        let resolveDelete;
        const controlled = new Promise(resolve => {
            resolveDelete = resolve;
        });
        deck.deleteEmbeddedDocuments.mockImplementationOnce(async (type, ids) => {
            await controlled;
            deck.cards = deck.cards.filter(c => !ids.includes(c.id));
            return ids;
        });

        const firstCall = SpellbookView.removeCopies(el, card, deck);
        const secondCall = SpellbookView.removeCopies(el, card, deck);
        const thirdCall = SpellbookView.removeCopies(el, card, deck);
        resolveDelete();
        await Promise.all([firstCall, secondCall, thirdCall]);

        expect(deck.deleteEmbeddedDocuments).toHaveBeenCalledTimes(1);
        expect(deck.cards.filter(c => c.name === "Boule de feu").length).toBe(2);
    });

    test("un clic puis un clic droit (0 -> 1 -> 0) laissent exactement un badge et une classe d'état", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu"});
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 2});
        const deck = makeFakeDeck([]);

        await SpellbookView.addCopies(el, card, deck);
        await SpellbookView.removeCopies(el, card, deck);

        expect(el.querySelectorAll(".fq-spellbook-card-badge").length).toBe(1);
        const stateClasses = ["fq-spellbook-card--none", "fq-spellbook-card--partial", "fq-spellbook-card--full"]
            .filter(c => el.classList.contains(c));
        expect(stateClasses).toEqual(["fq-spellbook-card--none"]);
    });

    test("le clic ajoute, le clic droit retire : 3 clics puis 1 clic droit donnent 2/3, jamais un retour à zéro", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu"});
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([]);

        await SpellbookView.addCopies(el, card, deck);
        await SpellbookView.addCopies(el, card, deck);
        await SpellbookView.addCopies(el, card, deck);
        await SpellbookView.addCopies(el, card, deck);
        await SpellbookView.removeCopies(el, card, deck);

        expect(el.querySelector(".fq-spellbook-card-badge").textContent).toContain("2/3");
    });
});

describe("SpellbookView.signalMaxReached — signal ponctuel « maximum atteint » (D21-02)", () => {
    test("carte portant un badge, hors mouvement réduit : le badge porte la classe de secousse, aucune notification", () => {
        const el = makeCardElement({name: "Boule de feu", withBadge: true});
        const badge = el.querySelector(".fq-spellbook-card-badge");

        SpellbookView.signalMaxReached(el, 3);

        expect(badge.classList.contains("fq-spellbook-card-badge--shake")).toBe(true);
        expect(ui.notifications.info).not.toHaveBeenCalled();
    });

    test("appelée deux fois de suite sur le même badge : la classe de secousse n'est portée qu'une fois", () => {
        const el = makeCardElement({name: "Boule de feu", withBadge: true});
        const badge = el.querySelector(".fq-spellbook-card-badge");

        SpellbookView.signalMaxReached(el, 3);
        SpellbookView.signalMaxReached(el, 3);

        const occurrences = badge.className.split(" ").filter(c => c === "fq-spellbook-card-badge--shake");
        expect(occurrences).toHaveLength(1);
    });

    test("sous mouvement réduit : aucune classe de secousse, notification d'information avec le nombre maximal", () => {
        const originalMatchMedia = window.matchMedia;
        window.matchMedia = vi.fn(() => ({matches: true}));
        const el = makeCardElement({name: "Boule de feu", withBadge: true});
        const badge = el.querySelector(".fq-spellbook-card-badge");

        SpellbookView.signalMaxReached(el, 4);

        expect(badge.classList.contains("fq-spellbook-card-badge--shake")).toBe(false);
        expect(ui.notifications.info).toHaveBeenCalledWith(
            game.i18n.format("FQCARDENGINE.SpellBookMaxReached", {max: 4})
        );
        window.matchMedia = originalMatchMedia;
    });

    test("carte sans badge : notification d'information émise (un signal au moins toujours produit)", () => {
        const el = makeCardElement({name: "Boule de feu", withBadge: false});

        expect(() => SpellbookView.signalMaxReached(el, 2)).not.toThrow();

        expect(ui.notifications.info).toHaveBeenCalledWith(
            game.i18n.format("FQCARDENGINE.SpellBookMaxReached", {max: 2})
        );
    });

    test("la classe de secousse est retirée du badge à la fin de l'animation (animationend)", () => {
        const el = makeCardElement({name: "Boule de feu", withBadge: true});
        const badge = el.querySelector(".fq-spellbook-card-badge");

        SpellbookView.signalMaxReached(el, 3);
        badge.dispatchEvent(new Event("animationend"));

        expect(badge.classList.contains("fq-spellbook-card-badge--shake")).toBe(false);
    });
});

describe("SpellbookView.press — la carte s'enfonce un instant sous le geste", () => {
    /**
     * Une carte dont le visuel sait jouer une animation.
     *
     * @returns {{el: Element, animate: Function}} La carte et l'espion posé sur son visuel.
     */
    function makePressableCard() {
        const el = makeCardElement({name: "Boule de feu"});
        const animate = vi.fn();
        el.querySelector(".fq-card-inner").animate = animate;
        return {el, animate};
    }

    test("le visuel de la carte se creuse puis revient, en 200 ms, sur son échelle propre", () => {
        const {el, animate} = makePressableCard();

        expect(SpellbookView.press(el)).toBe(true);

        expect(animate).toHaveBeenCalledExactlyOnceWith(
            [{scale: "1"}, {scale: "0.94", offset: 0.35}, {scale: "1"}],
            {duration: 200, easing: "ease-out"}
        );
    });

    test("animations réduites : la carte ne bouge pas", () => {
        const originalMatchMedia = window.matchMedia;
        window.matchMedia = vi.fn(() => ({matches: true}));
        const {el, animate} = makePressableCard();

        expect(SpellbookView.press(el)).toBe(false);
        window.matchMedia = originalMatchMedia;

        expect(animate).not.toHaveBeenCalled();
    });

    test("carte sans visuel, ou navigateur sans animations pilotées par le code : rien, sans erreur", () => {
        const bare = document.createElement("div");
        const plain = makeCardElement({name: "Boule de feu"});

        expect(SpellbookView.press(bare)).toBe(false);
        expect(SpellbookView.press(plain)).toBe(false);
        expect(SpellbookView.press({})).toBe(false);
    });

    test("un clic qui ajoute un exemplaire enfonce la carte, AVANT que le deck ait répondu", async () => {
        game.combat = null;
        const {el, animate} = makePressableCard();
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([]);
        deck.createEmbeddedDocuments.mockImplementationOnce(async (type, data) => {
            expect(animate).toHaveBeenCalledOnce();
            return data.map(source => {
                const created = {id: "generated", name: source.name};
                deck.cards.push(created);
                return created;
            });
        });

        await SpellbookView.addCopies(el, card, deck);

        expect(animate).toHaveBeenCalledOnce();
        expect(deck.cards).toHaveLength(1);
    });

    test("un clic droit qui retire un exemplaire enfonce la carte de la même façon", async () => {
        game.combat = null;
        const {el, animate} = makePressableCard();
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([{id: "c1", name: "Boule de feu"}]);

        await SpellbookView.removeCopies(el, card, deck);

        expect(animate).toHaveBeenCalledOnce();
        expect(deck.cards).toHaveLength(0);
    });

    test("geste refusé — maximum atteint, rien à retirer, plancher du deck, combat : la carte ne s'enfonce pas", async () => {
        const {el, animate} = makePressableCard();
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 1});
        game.combat = null;

        // Maximum atteint.
        await SpellbookView.addCopies(el, card, makeFakeDeck([{id: "c1", name: "Boule de feu"}]));
        // Rien à retirer.
        await SpellbookView.removeCopies(el, card, makeFakeDeck([]));
        // Le retrait ferait passer le deck sous son plancher.
        await SpellbookView.removeCopies(el, card, makeFakeDeck([{id: "c1", name: "Boule de feu"}], 1));
        // En combat.
        game.combat = {started: true};
        await SpellbookView.addCopies(el, card, makeFakeDeck([]));
        game.combat = null;

        expect(animate).not.toHaveBeenCalled();
    });
});

describe("SpellbookView.signalChange — les chiffres qu'un geste vient de changer s'enflent un instant", () => {
    /**
     * Rend tout élément de la page capable de jouer une animation, et relève
     * qui en joue une.
     *
     * @returns {Function} L'espion : appelé avec l'élément, ses images et son rythme.
     */
    function spyOnAnimations() {
        const animate = vi.fn();
        HTMLElement.prototype.animate = function (...args) {
            animate(this, ...args);
        };
        return animate;
    }

    afterEach(() => {
        delete HTMLElement.prototype.animate;
    });

    test("le compteur de la carte et la taille du deck s'enflent puis retombent, en 420 ms, sur leur échelle propre", () => {
        const el = makeCardElement({name: "Boule de feu", withBadge: true});
        const {counter} = mountCardInDeckSizeRoot(el);
        const count = document.createElement("span");
        count.className = "fq-spellbook-deck-size-count";
        counter.append(count);
        const animate = spyOnAnimations();

        expect(SpellbookView.signalChange(el)).toBe(2);

        const swell = [[{scale: "1.45"}, {scale: "1"}], {duration: 420, easing: "ease-out"}];
        expect(animate.mock.calls).toEqual([
            [el.querySelector(".fq-spellbook-card-badge"), ...swell],
            [count, ...swell]
        ]);
    });

    test("rien n'est laissé sur le compteur : la secousse « maximum atteint » garde sa classe et sa place", () => {
        const el = makeCardElement({name: "Boule de feu", withBadge: true});
        mountCardInDeckSizeRoot(el);
        const badge = el.querySelector(".fq-spellbook-card-badge");
        const before = badge.className;
        spyOnAnimations();

        SpellbookView.signalChange(el);

        expect(badge.className).toBe(before);
        expect(badge.getAttribute("style")).toBeNull();
    });

    test("carte hors d'une fenêtre à compteur de deck — encyclopédie : seul son compteur s'enfle", () => {
        const el = makeCardElement({name: "Boule de feu", withBadge: true});
        const animate = spyOnAnimations();

        expect(SpellbookView.signalChange(el)).toBe(1);
        expect(animate.mock.calls[0][0]).toBe(el.querySelector(".fq-spellbook-card-badge"));
    });

    test("animations réduites : les chiffres changent sans s'enfler", () => {
        const originalMatchMedia = window.matchMedia;
        window.matchMedia = vi.fn(() => ({matches: true}));
        const el = makeCardElement({name: "Boule de feu", withBadge: true});
        mountCardInDeckSizeRoot(el);
        const animate = spyOnAnimations();

        expect(SpellbookView.signalChange(el)).toBe(0);
        window.matchMedia = originalMatchMedia;

        expect(animate).not.toHaveBeenCalled();
    });

    test("navigateur sans animations pilotées par le code, carte sans compteur : rien, sans erreur", () => {
        const el = makeCardElement({name: "Boule de feu", withBadge: true});
        mountCardInDeckSizeRoot(el);

        expect(SpellbookView.signalChange(el)).toBe(0);
        expect(SpellbookView.signalChange(document.createElement("div"))).toBe(0);
        expect(SpellbookView.signalChange({})).toBe(0);
    });

    test("après un geste réussi, ce sont les chiffres À JOUR qui s'enflent, une fois chacun", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu"});
        const {body, counter} = mountCardInDeckSizeRoot(el);
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([{id: "other", name: "Autre carte"}]);
        const animate = spyOnAnimations();

        await SpellbookView.addCopies(el, card, deck);

        const swollen = animate.mock.calls.filter(([, frames]) => frames[0].scale === "1.45").map(([element]) => element);
        expect(swollen).toEqual([el.querySelector(".fq-spellbook-card-badge"), counter.querySelector(".fq-spellbook-deck-size-count")]);
        // Les éléments qui s'enflent sont ceux qui restent dans la fenêtre, pas d'anciens badges remplacés.
        expect(swollen.every(element => body.contains(element))).toBe(true);
        expect(swollen.map(element => element.textContent.trim())).toEqual(["1/3", "2"]);
    });

    test("un geste refusé n'enfle aucun chiffre", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu", withBadge: true});
        mountCardInDeckSizeRoot(el);
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 1});
        const animate = spyOnAnimations();

        await SpellbookView.addCopies(el, card, makeFakeDeck([{id: "c1", name: "Boule de feu"}]));

        expect(animate).not.toHaveBeenCalled();
    });
});

describe("SpellbookView.bindRemoveCopies — liaison déléguée du menu contextuel sur la grille (D21-04, D21-05)", () => {
    const FULL = [
        {id: "c1", name: "Boule de feu"}, {id: "c2", name: "Boule de feu"}, {id: "c3", name: "Boule de feu"}
    ];

    test("événement de menu contextuel depuis un descendant d'une carte : annulé et retire UN exemplaire", async () => {
        game.combat = null;
        const {grid, card} = makeSpellbookGrid({cardId: "card1"});
        const fakeCard = makeFakeCard({name: "Boule de feu", maxSameCard: 3, id: "card1"});
        const spellBook = {cards: {get: vi.fn(id => (id === "card1" ? fakeCard : undefined))}};
        const deck = makeFakeDeck(FULL);
        SpellbookView.bindRemoveCopies(grid, spellBook, deck);
        const inner = card.querySelector(".fq-card-inner");
        const event = new MouseEvent("contextmenu", {bubbles: true, cancelable: true});

        inner.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(true);
        await vi.waitFor(() => expect(deck.deleteEmbeddedDocuments).toHaveBeenCalledTimes(1));
        expect(deck.deleteEmbeddedDocuments.mock.calls[0][1]).toHaveLength(1);
    });

    test("Maj enfoncée : le même événement retire tous les exemplaires", async () => {
        game.combat = null;
        const {grid, card} = makeSpellbookGrid({cardId: "card1"});
        const fakeCard = makeFakeCard({name: "Boule de feu", maxSameCard: 3, id: "card1"});
        const spellBook = {cards: {get: vi.fn(id => (id === "card1" ? fakeCard : undefined))}};
        const deck = makeFakeDeck(FULL);
        SpellbookView.bindRemoveCopies(grid, spellBook, deck);
        const event = new MouseEvent("contextmenu", {bubbles: true, cancelable: true, shiftKey: true});

        card.querySelector(".fq-card-inner").dispatchEvent(event);

        expect(event.defaultPrevented).toBe(true);
        await vi.waitFor(() => expect(deck.deleteEmbeddedDocuments).toHaveBeenCalledTimes(1));
        expect(deck.deleteEmbeddedDocuments.mock.calls[0][1]).toHaveLength(3);
    });

    test("carte sans exemplaire : annulé (pas de menu du navigateur), aucune mutation", () => {
        game.combat = null;
        const {grid, card} = makeSpellbookGrid({cardId: "card1"});
        const fakeCard = makeFakeCard({name: "Boule de feu", maxSameCard: 3, id: "card1"});
        const spellBook = {cards: {get: vi.fn(() => fakeCard)}};
        const deck = makeFakeDeck([]);
        SpellbookView.bindRemoveCopies(grid, spellBook, deck);
        const event = new MouseEvent("contextmenu", {bubbles: true, cancelable: true});

        card.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(true);
        expect(deck.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    });

    test("événement émis depuis le conteneur de cartes sans passer par une carte : annulé, aucune mutation", () => {
        game.combat = null;
        const {grid, cardsContainer} = makeSpellbookGrid({cardId: "card1"});
        const fakeCard = makeFakeCard({name: "Boule de feu", maxSameCard: 3, id: "card1"});
        const spellBook = {cards: {get: vi.fn(() => fakeCard)}};
        const deck = makeFakeDeck(FULL);
        SpellbookView.bindRemoveCopies(grid, spellBook, deck);
        const event = new MouseEvent("contextmenu", {bubbles: true, cancelable: true});

        cardsContainer.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(true);
        expect(deck.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    });

    test("événement émis depuis un en-tête de groupe, hors de la zone des cartes : PAS annulé", () => {
        const {grid, header} = makeSpellbookGrid({cardId: "card1"});
        const spellBook = {cards: {get: vi.fn()}};
        const deck = makeFakeDeck(FULL);
        SpellbookView.bindRemoveCopies(grid, spellBook, deck);
        const event = new MouseEvent("contextmenu", {bubbles: true, cancelable: true});

        header.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(false);
        expect(deck.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    });

    test("identifiant de carte inconnu du grimoire : annulé, aucune mutation", () => {
        game.combat = null;
        const {grid, card} = makeSpellbookGrid({cardId: "unknown-id"});
        const spellBook = {cards: {get: vi.fn(() => undefined)}};
        const deck = makeFakeDeck(FULL);
        SpellbookView.bindRemoveCopies(grid, spellBook, deck);
        const event = new MouseEvent("contextmenu", {bubbles: true, cancelable: true});

        card.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(true);
        expect(deck.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    });
});

describe("SpellbookView.applyCombatLock — modificateur de fenêtre pendant un combat (D2-06)", () => {
    test("pose la classe fq-spellbook-window--combat-locked quand le verrou est actif", () => {
        const root = document.createElement("div");

        SpellbookView.applyCombatLock(root, true);

        expect(root.classList.contains("fq-spellbook-window--combat-locked")).toBe(true);
    });

    test("retire la classe quand le verrou n'est pas actif", () => {
        const root = document.createElement("div");
        root.classList.add("fq-spellbook-window--combat-locked");

        SpellbookView.applyCombatLock(root, false);

        expect(root.classList.contains("fq-spellbook-window--combat-locked")).toBe(false);
    });

    test("un double appel avec le même état ne laisse pas la classe en double", () => {
        const root = document.createElement("div");

        SpellbookView.applyCombatLock(root, true);
        SpellbookView.applyCombatLock(root, true);

        expect(root.className.split(" ").filter(c => c === "fq-spellbook-window--combat-locked")).toHaveLength(1);
    });
});

/**
 * Monte l'élément de carte fabriqué dans une racine réaliste
 * `.fq-spellbook-body > .fq-spellbook-toolbar > .fq-spellbook-deck-size`,
 * pour tester `patchDeckSize` sans toucher aux tests existants qui laissent
 * la carte détachée (RESEARCH, Pitfall 4).
 *
 * @param {Element} cardElement - L'élément de carte déjà fabriqué.
 *
 * @returns {{body: Element, counter: Element}} La racine et l'indicateur montés.
 */
function mountCardInDeckSizeRoot(cardElement) {
    const body = document.createElement("div");
    body.className = "fq-spellbook-body";
    const toolbar = document.createElement("div");
    toolbar.className = "fq-spellbook-toolbar";
    const counter = document.createElement("span");
    counter.className = "fq-spellbook-deck-size";
    toolbar.appendChild(counter);
    const content = document.createElement("div");
    content.className = "fq-spellbook-content";
    const grid = document.createElement("div");
    grid.className = "fq-spellbook-grid";
    grid.appendChild(cardElement);
    content.appendChild(grid);
    body.append(toolbar, content);
    return {body, counter};
}

describe("SpellbookView.addCopies / removeCopies — patch de l'indicateur de taille de deck (D3-10, D3-11)", () => {
    test("après Maj + clic, le total affiché correspond au nombre de cartes du deck, sans rouvrir la fenêtre", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu"});
        const {counter} = mountCardInDeckSizeRoot(el);
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([]);

        await SpellbookView.addCopies(el, card, deck, undefined, true);

        expect(counter.querySelector(".fq-spellbook-deck-size-count").textContent).toBe("3");
    });

    test("après un clic réussi, le total affiché a augmenté d'exactement un", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu"});
        const {counter} = mountCardInDeckSizeRoot(el);
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([{id: "other", name: "Autre carte"}]);

        await SpellbookView.addCopies(el, card, deck);

        expect(counter.querySelector(".fq-spellbook-deck-size-count").textContent).toBe("2");
    });

    test("après un clic droit réussi, le total affiché a diminué d'exactement un", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu"});
        const {counter} = mountCardInDeckSizeRoot(el);
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([
            {id: "c1", name: "Boule de feu"}, {id: "c2", name: "Boule de feu"}, {id: "c3", name: "Boule de feu"}
        ]);

        await SpellbookView.removeCopies(el, card, deck);

        expect(counter.querySelector(".fq-spellbook-deck-size-count").textContent).toBe("2");
    });

    test("après Maj + clic droit sur une carte complète, le total affiché a diminué du nombre d'exemplaires retirés", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu"});
        const {counter} = mountCardInDeckSizeRoot(el);
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([
            {id: "c1", name: "Boule de feu"}, {id: "c2", name: "Boule de feu"}, {id: "c3", name: "Boule de feu"}
        ]);

        await SpellbookView.removeCopies(el, card, deck, undefined, true);

        expect(counter.querySelector(".fq-spellbook-deck-size-count").textContent).toBe("0");
    });

    test("un clic sur un élément de carte détaché de toute racine de fenêtre n'échoue pas et ne modifie rien d'autre que le badge de la carte", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu"});
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([]);

        await expect(SpellbookView.addCopies(el, card, deck)).resolves.toBeUndefined();
        expect(el.querySelector(".fq-spellbook-card-badge").textContent).toContain("1/3");
    });

    test("le total ne dépend pas des filtres actifs : avec des cartes masquées par un filtre, le total reste celui du deck entier", async () => {
        game.combat = null;
        const el = makeCardElement({name: "Boule de feu"});
        const {counter} = mountCardInDeckSizeRoot(el);
        el.classList.add("fq-spellbook-card--filtered-out");
        const card = makeFakeCard({name: "Boule de feu", maxSameCard: 3});
        const deck = makeFakeDeck([]);

        await SpellbookView.addCopies(el, card, deck, undefined, true);

        expect(counter.querySelector(".fq-spellbook-deck-size-count").textContent).toBe("3");
        expect(el.classList.contains("fq-spellbook-card--filtered-out")).toBe(true);
    });
});

/**
 * Construit une chaîne HTML minimale mais complète, réplique du gabarit
 * partagé `board/card.hbs` : un `.fq-card` portant `data-card-id`/`title`, un
 * `.fq-card-inner` (nécessaire à `applyCopyState`/`applyLevelBadge`) et un
 * `.fq-card-tooltip` frère.
 *
 * @param {{name?: string, id?: string, innate?: boolean}} [options] - Le nom, l'identifiant, et la présence de la pastille « Innée ».
 *
 * @returns {string} Le fragment HTML fabriqué.
 */
function makeRenderedCardHtml({name = "Boule de feu", id = "card1", innate = false} = {}) {
    const innateBadge = innate ? "<span class=\"fq-card-badge fq-card-badge--innate\">Innée</span>" : "";
    return `<div class="fq-card fq-card-engine-card" data-card-id="${id}" title="${name}" draggable="true">`
        + `<div class="fq-card-inner">${innateBadge}</div>`
        + `<span class="fq-card-tooltip">${name}</span>`
        + "</div>";
}

describe("SpellbookView.renderPreviewCard — fragment du panneau, même chemin de rendu que la grille (D3-04)", () => {
    let renderTemplateSpy;

    beforeEach(() => {
        renderTemplateSpy = vi.spyOn(foundry.applications.handlebars, "renderTemplate")
            .mockResolvedValue(makeRenderedCardHtml());
        vi.spyOn(SpellbookView, "buildCardRenderData");
        vi.spyOn(DisplayCard, "fitDescriptionSize");
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    function makePreviewElement() {
        const previewElement = document.createElement("div");
        previewElement.className = "fq-spellbook-preview-content";
        const invite = document.createElement("div");
        invite.className = "fq-spellbook-preview-empty";
        previewElement.appendChild(invite);
        return previewElement;
    }

    test("insère un fragment construit par le chemin de rendu de la grille, remplace intégralement le contenu précédent (invite comprise)", async () => {
        const previewElement = makePreviewElement();
        const card = makeFakeCard({name: "Boule de feu"});

        await SpellbookView.renderPreviewCard(previewElement, card);

        expect(SpellbookView.buildCardRenderData).toHaveBeenCalledWith(card, undefined);
        expect(renderTemplateSpy).toHaveBeenCalled();
        expect(previewElement.querySelector(".fq-spellbook-preview-empty")).toBeNull();
        expect(previewElement.querySelector(".fq-spellbook-preview-card")).not.toBeNull();
    });

    test("le fragment ne porte ni la classe de carte de grille, ni l'attribut d'action, ni le glisser-déposer", async () => {
        const previewElement = makePreviewElement();
        const card = makeFakeCard({name: "Boule de feu"});

        await SpellbookView.renderPreviewCard(previewElement, card);

        const el = previewElement.querySelector(".fq-spellbook-preview-card");
        expect(el.classList.contains("fq-spellbook-card")).toBe(false);
        expect(el.hasAttribute("data-action")).toBe(false);
        expect(el.hasAttribute("draggable")).toBe(false);
    });

    test("le fragment ne porte aucune marque du grimoire : ni badge d'exemplaires, ni pastille de niveau", async () => {
        const previewElement = makePreviewElement();
        const card = makeFakeCard({name: "Boule de feu"});

        await SpellbookView.renderPreviewCard(previewElement, card);

        const el = previewElement.querySelector(".fq-spellbook-preview-card");
        expect(el.querySelector(".fq-spellbook-card-badge")).toBeNull();
        expect(el.querySelector(".fq-spellbook-card-level")).toBeNull();
    });

    test("la pastille « Innée » de la carte est conservée dans le panneau", async () => {
        renderTemplateSpy.mockResolvedValue(makeRenderedCardHtml({innate: true}));
        const previewElement = makePreviewElement();
        const card = makeFakeCard({name: "Boule de feu"});

        await SpellbookView.renderPreviewCard(previewElement, card);

        const el = previewElement.querySelector(".fq-spellbook-preview-card");
        expect(el.querySelector(".fq-card-badge--innate")).not.toBeNull();
    });

    test("une carte non innée ne reçoit aucune pastille « Innée » dans le panneau", async () => {
        const previewElement = makePreviewElement();
        const card = makeFakeCard({name: "Boule de feu"});

        await SpellbookView.renderPreviewCard(previewElement, card);

        const el = previewElement.querySelector(".fq-spellbook-preview-card");
        expect(el.querySelector(".fq-card-badge--innate")).toBeNull();
    });

    test("le fragment ne porte aucune classe d'état de distribution : aucun halo dans le panneau", async () => {
        const previewElement = makePreviewElement();
        const card = makeFakeCard({name: "Boule de feu"});

        await SpellbookView.renderPreviewCard(previewElement, card);

        const el = previewElement.querySelector(".fq-spellbook-preview-card");
        expect(el.classList.contains("fq-spellbook-card--none")).toBe(false);
        expect(el.classList.contains("fq-spellbook-card--partial")).toBe(false);
        expect(el.classList.contains("fq-spellbook-card--full")).toBe(false);
    });

    test("l'ajustement de taille de description est appelé sur le fragment APRÈS son insertion dans le panneau", async () => {
        const previewElement = makePreviewElement();
        const card = makeFakeCard({name: "Boule de feu"});

        await SpellbookView.renderPreviewCard(previewElement, card);

        expect(DisplayCard.fitDescriptionSize).toHaveBeenCalled();
        const insertedElement = DisplayCard.fitDescriptionSize.mock.calls[0][0];
        expect(previewElement.contains(insertedElement)).toBe(true);
    });
});

describe("SpellbookWindow — panneau d'aperçu au survol prolongé (D3-01, D3-02, RESEARCH Pitfall 1)", () => {
    let win;
    let grid;
    let previewContent;
    let cardElement;
    let card;
    let card2;

    beforeEach(async () => {
        game.combat = null;
        vi.useFakeTimers();
        vi.spyOn(foundry.applications.handlebars, "renderTemplate")
            .mockImplementation(async () => makeRenderedCardHtml());

        card = makeFakeCard({name: "Boule de feu", maxSameCard: 3, id: "card1"});
        card2 = makeFakeCard({name: "Eclair", maxSameCard: 2, id: "card2"});
        const deck = makeFakeDeck([]);
        const spellBook = {
            id: "sb1",
            cards: {
                contents: [card, card2],
                get: vi.fn(id => [card, card2].find(c => c.id === id))
            }
        };
        win = new SpellbookWindow(spellBook, deck);

        const root = document.createElement("div");
        const toolbar = document.createElement("div");
        toolbar.className = "fq-spellbook-toolbar";
        grid = document.createElement("div");
        grid.className = "fq-spellbook-grid";
        const preview = document.createElement("div");
        preview.className = "fq-spellbook-preview";
        previewContent = document.createElement("div");
        previewContent.className = "fq-spellbook-preview-content";
        const invite = document.createElement("div");
        invite.className = "fq-spellbook-preview-empty";
        previewContent.appendChild(invite);
        preview.appendChild(previewContent);
        root.append(toolbar, grid, preview);
        win.element = root;

        const context = await win._prepareContext({});
        const classKey = context.groups[0].classKey;
        const groupElement = document.createElement("div");
        groupElement.className = "fq-spellbook-group";
        const cardsContainer = document.createElement("div");
        cardsContainer.className = "fq-spellbook-cards";
        cardsContainer.dataset.spellbookCards = classKey;
        groupElement.appendChild(cardsContainer);
        grid.appendChild(groupElement);

        await win._onRender({}, {});

        [cardElement] = grid.querySelectorAll(".fq-spellbook-card");
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    test("juste avant l'expiration du délai de survol : ne remplit pas le panneau", async () => {
        cardElement.dispatchEvent(new MouseEvent("mouseenter"));

        await vi.advanceTimersByTimeAsync(249);

        expect(previewContent.querySelector(".fq-spellbook-preview-empty")).not.toBeNull();
        expect(previewContent.querySelector(".fq-spellbook-preview-card")).toBeNull();
    });

    test("à l'expiration du délai de survol : remplit le panneau avec la carte survolée", async () => {
        cardElement.dispatchEvent(new MouseEvent("mouseenter"));

        await vi.advanceTimersByTimeAsync(250);

        expect(previewContent.querySelector(".fq-spellbook-preview-empty")).toBeNull();
        expect(previewContent.querySelector(".fq-spellbook-preview-card")).not.toBeNull();
    });

    test("une sortie avant l'expiration du délai annule le remplissage : le panneau garde exactement le contenu qu'il avait", async () => {
        cardElement.dispatchEvent(new MouseEvent("mouseenter"));
        cardElement.dispatchEvent(new MouseEvent("mouseleave"));

        await vi.advanceTimersByTimeAsync(500);

        expect(previewContent.querySelector(".fq-spellbook-preview-empty")).not.toBeNull();
        expect(previewContent.querySelector(".fq-spellbook-preview-card")).toBeNull();
    });

    test("survoler une seconde carte avant l'expiration de la première annule celui de la première : la seconde s'affiche, une seule fois", async () => {
        const renderSpy = vi.spyOn(SpellbookView, "renderPreviewCard").mockResolvedValue(undefined);
        const [, secondCardElement] = grid.querySelectorAll(".fq-spellbook-card");

        cardElement.dispatchEvent(new MouseEvent("mouseenter"));
        await vi.advanceTimersByTimeAsync(150);
        secondCardElement.dispatchEvent(new MouseEvent("mouseenter"));
        await vi.advanceTimersByTimeAsync(500);

        expect(renderSpy).toHaveBeenCalledTimes(1);
        expect(renderSpy.mock.calls[0][1]).toBe(card2);
    });

    test("sortir de la carte APRÈS l'expiration ne vide pas le panneau : le contenu reste affiché", async () => {
        cardElement.dispatchEvent(new MouseEvent("mouseenter"));
        await vi.advanceTimersByTimeAsync(500);
        expect(previewContent.querySelector(".fq-spellbook-preview-card")).not.toBeNull();

        cardElement.dispatchEvent(new MouseEvent("mouseleave"));

        expect(previewContent.querySelector(".fq-spellbook-preview-card")).not.toBeNull();
    });

    test("une prise de focus remplit le panneau immédiatement, sans attendre le délai", async () => {
        cardElement.dispatchEvent(new FocusEvent("focusin", {bubbles: true}));

        await vi.advanceTimersByTimeAsync(0);

        expect(previewContent.querySelector(".fq-spellbook-preview-card")).not.toBeNull();
    });

    test("la fermeture de la fenêtre annule un minuteur de survol en cours : aucun remplissage ne survient après", async () => {
        cardElement.dispatchEvent(new MouseEvent("mouseenter"));

        win._onClose({});
        await vi.advanceTimersByTimeAsync(500);

        expect(previewContent.querySelector(".fq-spellbook-preview-card")).toBeNull();
    });

    test("la fermeture de la fenêtre ne lit jamais l'élément de fenêtre pour nettoyer le minuteur", () => {
        cardElement.dispatchEvent(new MouseEvent("mouseenter"));
        win.element = null;

        expect(() => win._onClose({})).not.toThrow();
    });
});

describe("SpellbookView — marque « Nouveau » des cartes que la montée de niveau débloque", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    test("applyNewBadge pose la marque dans la carte, en texte brut", () => {
        const el = makeCardElement();

        SpellbookView.applyNewBadge(el);

        const badge = el.querySelector(".fq-card-inner .fq-spellbook-card-new");
        expect(badge.textContent).toBe("FQCARDENGINE.SpellBookNewCard");
        expect(badge.dataset.tooltip).toBe("FQCARDENGINE.SpellBookNewCardTooltip");
        expect(el.classList.contains("fq-spellbook-card--new")).toBe(true);
    });

    test("la vue ne marque que les cartes nommées", async () => {
        game.combat = null;
        vi.spyOn(foundry.applications.handlebars, "renderTemplate").mockImplementation(async () => makeRenderedCardHtml());
        const fresh = makeFakeCard({name: "Eclair", id: "card2"});
        const old = makeFakeCard({name: "Boule de feu", id: "card1"});
        const spellBook = {cards: {contents: [old, fresh], get: id => [old, fresh].find(c => c.id === id)}};
        const view = new SpellbookView(spellBook, makeFakeDeck([]), {newNames: new Set(["Eclair"])});
        const root = document.createElement("div");
        const context = view.prepareContext();
        const container = document.createElement("div");
        container.className = "fq-spellbook-cards";
        container.dataset.spellbookCards = context.groups[0].classKey;
        root.appendChild(container);

        await view.mount(root);

        const marked = [...root.querySelectorAll(".fq-spellbook-card--new")].map(el => el.dataset.cardName);
        expect(marked).toEqual(["Eclair"]);
    });
});

describe("SpellbookView — les cartes se chiffrent pour le personnage désigné", () => {

    /**
     * Une carte dont la prose cite la Force : le texte rendu porte le
     * modificateur du personnage pour lequel il est calculé.
     *
     * @returns {object} La carte factice.
     */
    function strengthCard() {
        return {...makeFakeCard({name: "Coup de taille", id: "card-str"}), faces: [{img: "", text: "Inflige @str"}]};
    }

    /**
     * Un personnage réduit à son modificateur de Force.
     *
     * @param {number} mod - Le modificateur de Force.
     *
     * @returns {object} Le personnage factice.
     */
    function hero(mod) {
        return {id: `hero-${mod}`, isOwner: true, system: {abilities: {str: {mod}}}};
    }

    afterEach(() => {
        vi.restoreAllMocks();
    });

    test("le texte porte le modificateur du personnage désigné, quel que soit l'acteur courant", () => {
        const card = strengthCard();

        expect(SpellbookView.buildCardRenderData(card, hero(4)).description).toMatch(/^Inflige 4 /);
        expect(SpellbookView.buildCardRenderData(card, hero(-1)).description).toMatch(/^Inflige -1 /);
    });

    test("sans personnage désigné, la carte se chiffre pour l'acteur courant du moteur", () => {
        const description = ActorContext.runAsSync(hero(2),
            () => SpellbookView.buildCardRenderData(strengthCard()).description);

        expect(description).toMatch(/^Inflige 2 /);
    });

    test("le personnage n'est installé que le temps du calcul", () => {
        const before = ActorContext.current;
        const actor = hero(4);

        SpellbookView.buildCardRenderData(strengthCard(), actor);

        expect(ActorContext.current).toBe(before);
        expect(ActorContext.current).not.toBe(actor);
    });

    test("la vue chiffre sa grille ET son aperçu pour le personnage que son hôte désigne", async () => {
        game.combat = null;
        vi.spyOn(foundry.applications.handlebars, "renderTemplate").mockImplementation(async () => makeRenderedCardHtml());
        vi.spyOn(SpellbookView, "buildCardRenderData");
        const card = strengthCard();
        const actor = hero(4);
        const spellBook = {cards: {contents: [card], get: id => (id === card.id ? card : undefined)}};
        const view = new SpellbookView(spellBook, makeFakeDeck([]), {actor});
        const root = document.createElement("div");
        const context = view.prepareContext();
        const container = document.createElement("div");
        container.className = "fq-spellbook-cards";
        container.dataset.spellbookCards = context.groups[0].classKey;
        const preview = document.createElement("div");
        preview.className = "fq-spellbook-preview-content";
        root.append(container, preview);

        await view.mount(root);
        root.querySelector(".fq-spellbook-card").dispatchEvent(new Event("focusin"));
        await vi.waitFor(() => expect(preview.querySelector(".fq-spellbook-preview-card")).not.toBeNull());

        expect(SpellbookView.buildCardRenderData.mock.calls).toEqual([[card, actor], [card, actor]]);
    });

    test("la fenêtre du grimoire désigne le porteur du grimoire, pas celui de la barre de main active", () => {
        const owner = hero(3);
        globalThis.fromUuidSync = uuid => (uuid === `Actor.${owner.id}` ? owner : undefined);
        const spellBook = {
            id: "sb-owner", name: "Grimoire", system: {fq: {owner: owner.id}},
            cards: {contents: [], get: () => undefined}
        };

        const win = new SpellbookWindow(spellBook, makeFakeDeck([]));

        expect(win.view.actor).toBe(owner);
        expect(ActorContext.current).not.toBe(owner);
    });
});

describe("SpellbookWindow.openForActor — point d'entrée unique du bouton de barre et de la macro", () => {

    /**
     * Installe `game.cards` avec les jeux de cartes donnés, tels que
     * `TradingCards.getFirstDeck` les résout : propriété du joueur
     * (`ownership[userId] === 3`), type FQ et propriétaire déclaré.
     *
     * @param {string}   userId - L'id de l'utilisateur propriétaire.
     * @param {string[]} types  - Les types FQ présents (`"DECK"`, `"SPELLBOOK"`).
     *
     * @returns {object[]} Les jeux de cartes installés.
     */
    function givenCardStacks(userId, types) {
        const stacks = types.map(type => ({
            id: `${type}-id`,
            ownership: {[userId]: 3},
            system: {fq: {type, owner: userId}},
            cards: {contents: []}
        }));
        game.cards = stacks;
        return stacks;
    }

    beforeEach(() => {
        vi.spyOn(SpellbookWindow, "open").mockImplementation(() => "opened");
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    test("ouvre le grimoire avec le deck du même utilisateur", () => {
        const [deck, spellBook] = givenCardStacks("user1", ["DECK", "SPELLBOOK"]);

        const result = SpellbookWindow.openForActor("user1");

        expect(SpellbookWindow.open).toHaveBeenCalledWith(spellBook, deck);
        expect(result).toBe("opened");
    });

    test("grimoire absent : n'ouvre rien et laisse l'avertissement être publié", () => {
        givenCardStacks("user1", ["DECK"]);

        expect(SpellbookWindow.openForActor("user1")).toBeUndefined();
        expect(SpellbookWindow.open).not.toHaveBeenCalled();
        expect(ui.notifications.warn).toHaveBeenCalled();
    });

    test("deck absent : n'ouvre rien", () => {
        givenCardStacks("user1", ["SPELLBOOK"]);

        expect(SpellbookWindow.openForActor("user1")).toBeUndefined();
        expect(SpellbookWindow.open).not.toHaveBeenCalled();
    });

    test("ne résout jamais les jeux de cartes d'un autre utilisateur", () => {
        givenCardStacks("otherUser", ["DECK", "SPELLBOOK"]);

        expect(SpellbookWindow.openForActor("user1")).toBeUndefined();
        expect(SpellbookWindow.open).not.toHaveBeenCalled();
    });
});

describe("Gabarit du grimoire — l'aide des raccourcis en bas de fenêtre", () => {
    const read = file => fs.readFileSync(path.join(process.cwd(), file), "utf-8");
    const template = read("src/templates/spellbook/spellbook-view.hbs");
    const help = template.slice(template.indexOf("fq-spellbook-shortcuts"));
    const shortcuts = help.split("<span class=\"fq-spellbook-shortcut\">").slice(1)
        .map(block => [...block.matchAll(/localize "FQCARDENGINE\.(\w+)"/g)].map(match => match[1]));

    test("les quatre gestes y sont, chacun avec ses touches puis ce qu'il fait", () => {
        expect(shortcuts).toEqual([
            ["SpellBookKeyClick", "SpellBookHelpAddOne"],
            ["SpellBookKeyRightClick", "SpellBookHelpRemoveOne"],
            ["SpellBookKeyShift", "SpellBookKeyClick", "SpellBookHelpAddAll"],
            ["SpellBookKeyShift", "SpellBookKeyRightClick", "SpellBookHelpRemoveAll"]
        ]);
    });

    test.each(["fr", "en"])("chaque libellé de l'aide existe dans lang/%s.json", lang => {
        const labels = JSON.parse(read(`lang/${lang}.json`));

        for (const key of new Set(shortcuts.flat())) {
            expect(labels[`FQCARDENGINE.${key}`], key).toEqual(expect.stringMatching(/\S/));
        }
    });
});

describe("Feuille de style du grimoire — le halo d'une carte passe d'un état à l'autre en fondu", () => {
    const css = fs.readFileSync(path.join(process.cwd(), "styles/card-engine/spellbook-window.css"), "utf-8")
        .replace(/\/\*[\s\S]*?\*\//g, "");

    /**
     * Les déclarations de la règle qui porte exactement ce sélecteur, seul ou
     * dans une liste.
     *
     * @param {string} selector - Le sélecteur recherché.
     *
     * @returns {Object<string, string>} Ses propriétés et leurs valeurs.
     */
    function ruleOf(selector) {
        for (const [, prelude, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
            if (prelude.split(",").map(part => part.trim()).includes(selector)) {
                return Object.fromEntries(body.split(";").map(line => line.trim()).filter(Boolean)
                    .map(line => [line.slice(0, line.indexOf(":")).trim(), line.slice(line.indexOf(":") + 1).replace(/\s+/g, " ").trim()]));
            }
        }
        return {};
    }

    /**
     * Découpe une valeur sur un séparateur, sans entrer dans les parenthèses.
     *
     * @param {string} value     - La valeur d'une propriété.
     * @param {string} separator - Le séparateur : une espace ou une virgule.
     *
     * @returns {string[]} Ses morceaux de premier niveau.
     */
    function partsOf(value, separator) {
        const parts = [""];
        let depth = 0;
        for (const char of value) {
            depth += (char === "(") - (char === ")");
            if (char === separator && depth === 0) {
                parts.push("");
            } else {
                parts[parts.length - 1] += char;
            }
        }
        return parts.map(part => part.trim()).filter(Boolean);
    }

    /**
     * La suite des fonctions d'un filtre, sans leurs valeurs.
     *
     * @param {string} filter - La valeur de la propriété `filter`.
     *
     * @returns {string[]} Le nom de chaque fonction, dans l'ordre.
     */
    const functionsOf = filter => partsOf(filter.replace(" !important", ""), " ").map(part => part.slice(0, part.indexOf("(")));

    const SUITE = ["saturate", "brightness", "drop-shadow", "drop-shadow"];
    const STATES = ["none", "partial", "full"];

    test.each(STATES)("état « %s » : la même suite de filtres que les deux autres — sans quoi le halo sauterait", state => {
        const {filter} = ruleOf(`.fq-spellbook-card--${state} .fq-card-inner`);

        expect(functionsOf(filter)).toEqual(SUITE);
    });

    test.each(STATES)("état « %s » sous la souris : la lueur de survol porte la même suite, et reste celle des cartes de la main", state => {
        const {filter} = ruleOf(`.fq-spellbook-window .fq-spellbook-card--${state}:hover .fq-card-inner`);
        const hand = fs.readFileSync(path.join(process.cwd(), "styles/card-engine/card.css"), "utf-8");
        const glow = /\.fq-card:hover \.fq-card-inner,[^{]*\{[^}]*filter:\s*([^;]+);/.exec(hand)[1];

        expect(functionsOf(filter)).toEqual(SUITE);
        // Saturation et luminosité neutres mises à part, c'est la lueur de la main, à l'identique.
        expect(filter).toBe("saturate(1) brightness(1) " + glow.replace(/\s+/g, " ").trim());
        expect(filter).toMatch(/ !important$/);
    });

    test("les valeurs neutres ne changent rien au rendu : pleine couleur, seconde ombre transparente", () => {
        expect(ruleOf(".fq-spellbook-card--partial .fq-card-inner").filter)
            .toMatch(/^saturate\(1\) brightness\(1\) drop-shadow\(0 0 8px rgba\(var\(--fq-gold-rgb\), 0\.75\)\) drop-shadow\(0 0 0 rgba\([^)]+\), 0\)\)$/);
        expect(ruleOf(".fq-spellbook-card--none .fq-card-inner").filter)
            .toMatch(/^saturate\(0\.5\) brightness\(0\.75\) drop-shadow\(0 3px 8px rgba\(var\(--fq-black-rgb\), 0\.85\)\) drop-shadow\(0 0 0 rgba\([^)]+\), 0\)\)$/);
        expect(ruleOf(".fq-spellbook-card--full .fq-card-inner").filter).toMatch(/^saturate\(1\) brightness\(1\) drop-shadow/);
    });

    test("le visuel d'une carte fond son halo et son opacité, et garde ses transitions de survol", () => {
        const {transition} = ruleOf(".fq-spellbook-card .fq-card-inner");

        expect(partsOf(transition, ",").map(part => part.split(" ").slice(0, 2).join(" ")))
            .toEqual(["transform 0.25s", "filter 0.28s", "opacity 0.28s", "outline-color 0.15s"]);
    });

    test("le survol ne remplace plus la liste des transitions : la carte qu'on change est celle que la souris pointe", () => {
        expect(ruleOf(".fq-spellbook-window .fq-spellbook-card:hover .fq-card-inner").transition).toBeUndefined();
    });

    test("la taille du deck peut s'enfler : un texte en ligne ne se redimensionne pas", () => {
        expect(ruleOf(".fq-spellbook-deck-size-count").display).toBe("inline-block");
    });
});
