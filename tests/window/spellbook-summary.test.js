import {afterEach, beforeEach, describe, expect, test, vi} from "vitest";
import fs from "fs";
import path from "path";
import DraftDeck from "../../src/domain/trading/draft-deck.js";

const {default: SpellbookSummary} = await import("../../src/domain/interface/window/spellbook-summary.js");
const {default: SpellbookView} = await import("../../src/domain/interface/window/spellbook-view.js");

/**
 * Le résumé du deck dans le grimoire (`SpellbookSummary`) : la bande peinte
 * entre les filtres et la grille, ses infobulles, son repli gardé par joueur,
 * et son rafraîchissement à chaque exemplaire ajouté ou retiré.
 *
 * Le compte lui-même est verrouillé par `tests/engine/deck-summary.test.js` ;
 * ici, c'est ce qui en est montré.
 */

const MODULE = "fq-card-engine";
const read = file => fs.readFileSync(path.join(process.cwd(), file), "utf8");
const LANG = {fr: JSON.parse(read("lang/fr.json")), en: JSON.parse(read("lang/en.json"))};

/** Une carte de deck, réduite à son nom et à son premier choix. */
function card(name, choice = {}) {
    return {id: `src-${name}`, name, system: {fq: {choices: [choice]}}};
}

/** Un deck réel factice, dont les cartes intégrées se créent et se suppriment comme dans Foundry. */
function deckOf(cards = [], minSize = 0) {
    let next = 0;
    const deck = {
        cards: [...cards],
        system: {fq: {type: "DECK", minSize}},
        createEmbeddedDocuments: vi.fn(async (_type, data) => {
            const created = data.map(source => ({...source, id: `made-${next++}`}));
            deck.cards.push(...created);
            return created;
        }),
        deleteEmbeddedDocuments: vi.fn(async (_type, ids) => {
            deck.cards = deck.cards.filter(entry => !ids.includes(entry.id));
            return ids;
        })
    };
    return deck;
}

/**
 * Une racine de grimoire telle que le gabarit la rend : la barre d'outils et
 * son bouton de repli, la bande, puis une carte de la grille.
 */
function mountRoot() {
    const root = document.createElement("div");
    root.className = "fq-spellbook-body";
    root.innerHTML = `
        <div class="fq-spellbook-toolbar">
            <span class="fq-spellbook-deck-size"></span>
            <button type="button" class="fq-spellbook-summary-toggle" aria-expanded="true">
                <i class="fa-solid fa-chevron-up fq-spellbook-summary-chevron"></i>
            </button>
        </div>
        <div class="fq-spellbook-summary"></div>
        <div class="fq-spellbook-grid"><div class="fq-card fq-spellbook-card"><div class="fq-card-inner"></div></div></div>`;
    document.body.appendChild(root);
    return root;
}

const strip = root => root.querySelector(".fq-spellbook-summary");
const bar = (root, key) => root.querySelector(`.fq-spellbook-summary-bar[data-bucket="${key}"]`);
const chip = (root, key) => root.querySelector(`.fq-spellbook-summary-chip[data-role="${key}"]`);
/** Ce qui se lit d'une ligne : ses éléments, que la mise en page espace d'un `gap`, séparés ici d'une espace. */
const textOf = element => [...element.children].map(child => child.textContent.trim()).filter(Boolean).join(" ");

let settings;

/** Passe la langue du client, ses traductions réelles comprises. */
function useLanguage(lang) {
    game.i18n.lang = lang;
    game.i18n.localize = vi.fn(key => LANG[lang][key] ?? key);
    game.i18n.format = vi.fn((key, data) => (LANG[lang][key] ?? key).replace(/\{(\w+)\}/g, (_, name) => data[name]));
}

beforeEach(() => {
    globalThis.FqCardEngineModule = {moduleName: MODULE};
    settings = {};
    game.settings.get = vi.fn((scope, key) => settings[`${scope}.${key}`]);
    game.settings.set = vi.fn(async (scope, key, value) => {
        settings[`${scope}.${key}`] = value;
    });
    useLanguage("fr");
});

afterEach(() => {
    document.body.replaceChildren();
    delete globalThis.FqCardEngineModule;
    delete game.i18n.lang;
});

describe("SpellbookSummary.paint — la courbe des coûts en points d'action", () => {
    test("une barre par tranche, dans l'ordre, chacune avec son compte et son libellé", () => {
        const root = mountRoot();

        SpellbookSummary.paint(root, deckOf([card("A", {action: "-2"}), card("B", {action: "-5"}), card("C", {action: "-5"})]));

        const bars = [...root.querySelectorAll(".fq-spellbook-summary-bar")];
        expect(bars.map(el => el.dataset.bucket)).toEqual(["0", "1-3", "4-6", "7-9", "10-12", "13+", "X"]);
        expect(bars.map(el => el.querySelector(".fq-spellbook-summary-label").textContent))
            .toEqual(["0", "1–3", "4–6", "7–9", "10–12", "13+", "X"]);
        expect(bars.map(el => el.querySelector(".fq-spellbook-summary-count").textContent))
            .toEqual(["·", "1", "2", "·", "·", "·", "·"]);
    });

    test("la tranche la plus fournie donne la hauteur, les autres en proportion", () => {
        const root = mountRoot();
        const deck = deckOf([
            card("A", {action: "-5"}), card("B", {action: "-5"}), card("C", {action: "-5"}), card("D", {action: "-5"}),
            card("E", {action: "-2"})
        ]);

        SpellbookSummary.paint(root, deck);

        const share = key => bar(root, key).querySelector(".fq-spellbook-summary-fill").style.getPropertyValue("--fq-summary-share");
        expect(share("4-6")).toBe("1");
        expect(share("1-3")).toBe("0.25");
        expect(share("7-9")).toBe("0");
    });

    test("la part d'une barre est arrondie au millième", () => {
        const root = mountRoot();
        const deck = deckOf([card("A", {action: "-5"}), card("B", {action: "-5"}), card("C", {action: "-5"}), card("D", {action: "-2"})]);

        SpellbookSummary.paint(root, deck);

        expect(bar(root, "1-3").querySelector(".fq-spellbook-summary-fill").style.getPropertyValue("--fq-summary-share")).toBe("0.333");
    });

    test("sur un deck vide, aucune barre n'a de part", () => {
        const root = mountRoot();

        SpellbookSummary.paint(root, deckOf([]));

        const shares = [...root.querySelectorAll(".fq-spellbook-summary-fill")].map(fill => fill.style.getPropertyValue("--fq-summary-share"));
        expect(shares).toEqual(["0", "0", "0", "0", "0", "0", "0"]);
    });

    test("une tranche vide est marquée comme telle, celle des coûts variables aussi", () => {
        const root = mountRoot();

        SpellbookSummary.paint(root, deckOf([card("A", {action: "-XXX"})]));

        expect(bar(root, "X").classList.contains("fq-spellbook-summary-bar--variable")).toBe(true);
        expect(bar(root, "X").classList.contains("fq-spellbook-summary-bar--empty")).toBe(false);
        expect(bar(root, "4-6").classList.contains("fq-spellbook-summary-bar--empty")).toBe(true);
        expect(bar(root, "4-6").classList.contains("fq-spellbook-summary-bar--variable")).toBe(false);
    });

    test("le coût moyen est dit à une décimale, dans la langue du client", () => {
        const root = mountRoot();
        const deck = deckOf([card("A", {action: "-9"}), card("B", {action: "-9"}), card("C", {action: "-8"})]);

        SpellbookSummary.paint(root, deck);
        expect(root.querySelector(".fq-spellbook-summary-note").textContent).toBe("moy. 8,7");

        useLanguage("en");
        SpellbookSummary.paint(root, deck);
        expect(root.querySelector(".fq-spellbook-summary-note").textContent).toBe("avg. 8.7");
    });

    test("sans coût connu, la moyenne laisse place à un tiret", () => {
        const root = mountRoot();

        SpellbookSummary.paint(root, deckOf([]));

        expect(root.querySelector(".fq-spellbook-summary-note").textContent).toBe("—");
    });

    test("le titre de la courbe porte son explication en infobulle", () => {
        const root = mountRoot();

        SpellbookSummary.paint(root, deckOf([]));

        const head = root.querySelector(".fq-spellbook-summary-head");
        expect(textOf(head)).toBe("⚡ Coût en PA");
        expect(head.dataset.tooltip).toBe("FQCARDENGINE.SpellBookSummaryActionTooltip");
    });
});

describe("SpellbookSummary.paint — les infobulles des barres et des rôles", () => {
    test("l'infobulle d'une barre nomme la tranche et liste ses cartes, exemplaires comptés", () => {
        const root = mountRoot();
        const bolt = card("Trait de feu", {action: "-6"});

        SpellbookSummary.paint(root, deckOf([bolt, bolt, bolt, card("Tornade", {action: "-6"})]));

        expect(bar(root, "4-6").dataset.tooltipHtml).toBe("<strong>4–6 PA</strong><br>Trait de feu ×3<br>Tornade");
        expect(bar(root, "4-6").dataset.tooltipDirection).toBe("DOWN");
    });

    test("la tranche des coûts variables se nomme en toutes lettres", () => {
        const root = mountRoot();

        SpellbookSummary.paint(root, deckOf([card("Fracture", {action: "-(2*XXX)"})]));

        expect(bar(root, "X").dataset.tooltipHtml).toBe("<strong>Coût variable</strong><br>Fracture");
    });

    test("une tranche vide le dit", () => {
        const root = mountRoot();

        SpellbookSummary.paint(root, deckOf([]));

        expect(bar(root, "13+").dataset.tooltipHtml).toBe("<strong>13+ PA</strong><br>Aucune carte");
    });

    test("un nom de carte ne peut pas ouvrir de balise dans une infobulle", () => {
        const root = mountRoot();
        const hostile = "<img src=x onerror=\"alert(1)\">";

        SpellbookSummary.paint(root, deckOf([card(hostile, {action: "-2", damage: "1d6"})]));

        for (const html of [bar(root, "1-3").dataset.tooltipHtml, chip(root, "damage").dataset.tooltipHtml]) {
            expect(html).not.toContain("<img");
            expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
        }
    });

    test("aucun texte n'entre dans la bande autrement qu'en texte, une traduction pas plus qu'un nom", () => {
        const root = mountRoot();
        const localize = game.i18n.localize;
        game.i18n.localize = vi.fn(key => (key === "FQCARDENGINE.SpellBookSummaryRoleDamage" ? "<b>Gras</b>" : localize(key)));

        SpellbookSummary.paint(root, deckOf([card("<b>Gras</b>", {action: "-2", damage: "1d6"})]));

        expect(strip(root).querySelector("b")).toBeNull();
        expect(chip(root, "damage").querySelector(".fq-spellbook-summary-chip-label").textContent).toBe("<b>Gras</b>");
    });
});

describe("SpellbookSummary.paint — le mana et le zèle", () => {
    test("le mana : les cartes qui en coûtent, et le total pour les jouer toutes une fois", () => {
        const root = mountRoot();

        SpellbookSummary.paint(root, deckOf([card("A", {mana: "-2"}), card("B", {mana: "-1"}), card("C", {})]));

        const line = root.querySelector(".fq-spellbook-summary-line[data-reserve=\"mana\"]");
        expect(textOf(line)).toBe("✦ Mana 2 cartes · 3 au total");
        expect(line.dataset.tooltip).toBe("FQCARDENGINE.SpellBookSummaryManaTooltip");
    });

    test("un coût de mana variable s'ajoute au total sous la forme « +X »", () => {
        const root = mountRoot();

        SpellbookSummary.paint(root, deckOf([card("A", {mana: "-2"}), card("B", {mana: "-XXX"})]));

        expect(textOf(root.querySelector("[data-reserve=\"mana\"]"))).toBe("✦ Mana 2 cartes · 2+X au total");
    });

    test("le zèle : les cartes qui en donnent, celles qui en coûtent", () => {
        const root = mountRoot();

        SpellbookSummary.paint(root, deckOf([card("A", {zeal: "1"}), card("B", {zeal: "1"}), card("C", {zeal: "-2"})]));

        const line = root.querySelector(".fq-spellbook-summary-line[data-reserve=\"zeal\"]");
        expect(textOf(line)).toBe("☀ Zèle ▲ 2 en donnent · ▼ 1 en coûte");
        expect(line.querySelector(".fq-spellbook-summary-value--up").textContent).toBe("▲ 2");
        expect(line.querySelector(".fq-spellbook-summary-value--down").textContent).toBe("▼ 1");
        expect(line.dataset.tooltip).toBe("FQCARDENGINE.SpellBookSummaryZealTooltip");
    });

    test("en français, zéro se dit au singulier", () => {
        const root = mountRoot();

        SpellbookSummary.paint(root, deckOf([]));

        expect(textOf(root.querySelector("[data-reserve=\"mana\"]"))).toBe("✦ Mana 0 carte · 0 au total");
        expect(textOf(root.querySelector("[data-reserve=\"zeal\"]"))).toBe("☀ Zèle ▲ 0 en donne · ▼ 0 en coûte");
    });

    test("en anglais, seul un se dit au singulier", () => {
        const root = mountRoot();
        useLanguage("en");

        SpellbookSummary.paint(root, deckOf([card("A", {mana: "-1", zeal: "1"})]));
        expect(textOf(root.querySelector("[data-reserve=\"mana\"]"))).toBe("✦ Mana 1 card · 1 in total");
        expect(textOf(root.querySelector("[data-reserve=\"zeal\"]"))).toBe("☀ Zeal ▲ 1 gives some · ▼ 0 cost some");

        SpellbookSummary.paint(root, deckOf([]));
        expect(textOf(root.querySelector("[data-reserve=\"mana\"]"))).toBe("✦ Mana 0 cards · 0 in total");
    });
});

describe("SpellbookSummary.paint — les rôles", () => {
    test("une pastille par rôle que le deck tient, dans l'ordre, avec son compte", () => {
        const root = mountRoot();
        const deck = deckOf([
            card("A", {damage: "1d6"}), card("B", {damage: "1d6", draw: "1"}), card("C", {reactive: true}), card("D", {heal: "2"})
        ]);

        SpellbookSummary.paint(root, deck);

        const chips = [...root.querySelectorAll(".fq-spellbook-summary-chip")];
        expect(chips.map(el => el.dataset.role)).toEqual(["damage", "heal", "effect", "draw", "reactive"]);
        expect(chips.map(textOf)).toEqual(["Dégâts 2", "Soins 1", "Effets 1", "Pioche 1", "Réactives 1"]);
        expect(chip(root, "summon")).toBeNull();
    });

    test("chaque pastille porte son icône et la liste de ses cartes", () => {
        const root = mountRoot();

        SpellbookSummary.paint(root, deckOf([card("Loup", {minions: [{name: "Loup"}]})]));

        expect(chip(root, "summon").querySelector("i").className).toBe("fa-solid fa-paw");
        expect(chip(root, "summon").dataset.tooltipHtml).toBe("<strong>Invocations</strong><br>Loup");
    });

    test("un deck vide ne porte aucune pastille, mais garde la bande et sa courbe", () => {
        const root = mountRoot();

        SpellbookSummary.paint(root, deckOf([]));

        expect(root.querySelectorAll(".fq-spellbook-summary-chip")).toHaveLength(0);
        expect(root.querySelectorAll(".fq-spellbook-summary-bar")).toHaveLength(7);
        expect(root.querySelectorAll(".fq-spellbook-summary-block")).toHaveLength(3);
    });
});

describe("SpellbookSummary.paint — repeindre", () => {
    test("repeindre remplace le résumé au lieu de l'empiler", () => {
        const root = mountRoot();
        const deck = deckOf([card("A", {action: "-2"})]);

        SpellbookSummary.paint(root, deck);
        deck.cards.push(card("B", {action: "-2"}));
        SpellbookSummary.paint(root, deck);

        expect(root.querySelectorAll(".fq-spellbook-summary-block")).toHaveLength(3);
        expect(bar(root, "1-3").querySelector(".fq-spellbook-summary-count").textContent).toBe("2");
    });

    test("sans racine, ou sans bande dans la racine, ne fait rien et n'échoue pas", () => {
        const bare = document.createElement("div");

        expect(() => SpellbookSummary.paint(undefined, deckOf([]))).not.toThrow();
        expect(() => SpellbookSummary.paint(null, deckOf([]))).not.toThrow();
        expect(() => SpellbookSummary.paint(bare, deckOf([]))).not.toThrow();
        expect(bare.childElementCount).toBe(0);
    });

    test("sans deck, peint un résumé vide", () => {
        const root = mountRoot();

        expect(() => SpellbookSummary.paint(root, undefined)).not.toThrow();
        expect(root.querySelectorAll(".fq-spellbook-summary-bar")).toHaveLength(7);
    });
});

describe("SpellbookSummary.documentsOf — les cartes que le résumé lit", () => {
    test("un deck réel donne ses cartes", () => {
        const cards = [card("A"), card("B")];

        expect(SpellbookSummary.documentsOf({cards})).toBe(cards);
    });

    test("une collection de Foundry donne ses documents par `contents`", () => {
        const contents = [card("A")];

        expect(SpellbookSummary.documentsOf({cards: {contents, size: 1}})).toBe(contents);
    });

    test("le brouillon de la montée de niveau rend les cartes d'origine de ses exemplaires", async () => {
        const kept = card("Déjà là", {action: "-2"});
        const draft = new DraftDeck(deckOf([kept]));
        const added = card("Ajoutée", {action: "-9"});
        await draft.createEmbeddedDocuments("Card", [added]);

        expect(SpellbookSummary.documentsOf(draft)).toEqual([kept, added]);
    });

    test("le résumé d'un brouillon compte ce qu'il porte, ajouts compris", async () => {
        const root = mountRoot();
        const draft = new DraftDeck(deckOf([card("Déjà là", {action: "-2"})]));
        await draft.createEmbeddedDocuments("Card", [card("Ajoutée", {action: "-9"})]);

        SpellbookSummary.paint(root, draft);

        expect(bar(root, "1-3").querySelector(".fq-spellbook-summary-count").textContent).toBe("1");
        expect(bar(root, "7-9").querySelector(".fq-spellbook-summary-count").textContent).toBe("1");
    });

    test("sans deck, il n'y a pas de cartes", () => {
        expect(SpellbookSummary.documentsOf(undefined)).toEqual([]);
        expect(SpellbookSummary.documentsOf({})).toEqual([]);
    });
});

describe("SpellbookSummary — le repli, gardé par joueur", () => {
    test("la bande est dépliée tant que le joueur n'a rien choisi", () => {
        expect(SpellbookSummary.shown()).toBe(true);
        expect(game.settings.get).toHaveBeenCalledWith(MODULE, "ShowSpellbookSummary");
    });

    test("au montage, une bande dépliée est visible et son bouton le dit", () => {
        const root = mountRoot();

        SpellbookSummary.mount(root, deckOf([card("A", {action: "-2"})]));

        expect(strip(root).hidden).toBe(false);
        expect(root.querySelector(".fq-spellbook-summary-toggle").getAttribute("aria-expanded")).toBe("true");
        expect(root.querySelector(".fq-spellbook-summary-chevron").classList.contains("fa-chevron-up")).toBe(true);
        expect(root.querySelector(".fq-spellbook-summary-chevron").classList.contains("fa-chevron-down")).toBe(false);
        expect(bar(root, "1-3").querySelector(".fq-spellbook-summary-count").textContent).toBe("1");
    });

    test("au montage, une bande que le joueur a repliée reste repliée — mais peinte", () => {
        settings[`${MODULE}.ShowSpellbookSummary`] = false;
        const root = mountRoot();

        SpellbookSummary.mount(root, deckOf([card("A", {action: "-2"})]));

        expect(strip(root).hidden).toBe(true);
        expect(root.querySelector(".fq-spellbook-summary-toggle").getAttribute("aria-expanded")).toBe("false");
        expect(root.querySelector(".fq-spellbook-summary-chevron").classList.contains("fa-chevron-down")).toBe(true);
        expect(root.querySelector(".fq-spellbook-summary-chevron").classList.contains("fa-chevron-up")).toBe(false);
        expect(root.querySelectorAll(".fq-spellbook-summary-bar")).toHaveLength(7);
    });

    test("un clic sur le bouton replie la bande et garde le choix", async () => {
        const root = mountRoot();
        SpellbookSummary.mount(root, deckOf([]));

        root.querySelector(".fq-spellbook-summary-toggle").click();
        await vi.waitFor(() => expect(strip(root).hidden).toBe(true));

        expect(game.settings.set).toHaveBeenCalledWith(MODULE, "ShowSpellbookSummary", false);
        expect(root.querySelector(".fq-spellbook-summary-toggle").getAttribute("aria-expanded")).toBe("false");
    });

    test("un second clic la déplie", async () => {
        const root = mountRoot();
        SpellbookSummary.mount(root, deckOf([]));

        await SpellbookSummary.toggle();
        await SpellbookSummary.toggle();

        expect(game.settings.set).toHaveBeenLastCalledWith(MODULE, "ShowSpellbookSummary", true);
        expect(strip(root).hidden).toBe(false);
        expect(root.querySelector(".fq-spellbook-summary-toggle").getAttribute("aria-expanded")).toBe("true");
    });

    test("le choix vaut pour tous les grimoires ouverts", async () => {
        const first = mountRoot();
        const second = mountRoot();
        SpellbookSummary.mount(first, deckOf([]));
        SpellbookSummary.mount(second, deckOf([]));

        await SpellbookSummary.toggle();

        expect(strip(first).hidden).toBe(true);
        expect(strip(second).hidden).toBe(true);
        expect(second.querySelector(".fq-spellbook-summary-toggle").getAttribute("aria-expanded")).toBe("false");
    });

    test("un grimoire rendu après le choix le reprend", async () => {
        SpellbookSummary.mount(mountRoot(), deckOf([]));
        await SpellbookSummary.toggle();

        const later = mountRoot();
        SpellbookSummary.mount(later, deckOf([]));

        expect(strip(later).hidden).toBe(true);
    });

    test("sans bande ni bouton (grimoire vide), le montage ne lit aucun réglage", () => {
        const bare = document.createElement("div");

        expect(() => SpellbookSummary.mount(bare, deckOf([]))).not.toThrow();
        expect(() => SpellbookSummary.mount(undefined, deckOf([]))).not.toThrow();

        expect(game.settings.get).not.toHaveBeenCalled();
    });
});

describe("SpellbookSummary — le résumé suit chaque geste du grimoire", () => {
    test("`patch` repeint depuis la carte mutée", () => {
        const root = mountRoot();
        const deck = deckOf([card("A", {action: "-2"})]);
        SpellbookSummary.paint(root, deck);
        deck.cards.push(card("B", {action: "-12"}));

        SpellbookSummary.patch(root.querySelector(".fq-spellbook-card"), deck);

        expect(bar(root, "10-12").querySelector(".fq-spellbook-summary-count").textContent).toBe("1");
    });

    test("`patch` sur une carte détachée de toute racine ne fait rien et n'échoue pas", () => {
        const loose = document.createElement("div");

        expect(() => SpellbookSummary.patch(loose, deckOf([]))).not.toThrow();
        expect(() => SpellbookSummary.patch(undefined, deckOf([]))).not.toThrow();
    });

    test("un exemplaire ajouté d'un clic entre dans le résumé", async () => {
        game.combat = null;
        const root = mountRoot();
        const cardElement = root.querySelector(".fq-spellbook-card");
        const bolt = {...card("Trait de feu", {action: "-6", damage: "1d6"}), system: {fq: {maxSameCard: 3, choices: [{action: "-6", damage: "1d6"}]}}};
        const deck = deckOf([]);
        SpellbookSummary.paint(root, deck);

        await SpellbookView.addCopies(cardElement, bolt, deck);

        expect(bar(root, "4-6").querySelector(".fq-spellbook-summary-count").textContent).toBe("1");
        expect(textOf(chip(root, "damage"))).toBe("Dégâts 1");
    });

    test("Maj + clic complète la carte : tous les exemplaires ajoutés entrent dans le résumé", async () => {
        game.combat = null;
        const root = mountRoot();
        const cardElement = root.querySelector(".fq-spellbook-card");
        const bolt = {id: "src", name: "Trait de feu", system: {fq: {maxSameCard: 3, choices: [{action: "-6", mana: "-2"}]}}};
        const deck = deckOf([]);

        await SpellbookView.addCopies(cardElement, bolt, deck, undefined, true);

        expect(bar(root, "4-6").querySelector(".fq-spellbook-summary-count").textContent).toBe("3");
        expect(textOf(root.querySelector("[data-reserve=\"mana\"]"))).toBe("✦ Mana 3 cartes · 6 au total");
    });

    test("un exemplaire retiré d'un clic droit sort du résumé", async () => {
        game.combat = null;
        const root = mountRoot();
        const cardElement = root.querySelector(".fq-spellbook-card");
        const bolt = {id: "src", name: "Trait de feu", system: {fq: {maxSameCard: 3, choices: [{action: "-6"}]}}};
        const deck = deckOf([{...bolt, id: "c1"}, {...bolt, id: "c2"}]);
        SpellbookSummary.paint(root, deck);

        await SpellbookView.removeCopies(cardElement, bolt, deck);

        expect(bar(root, "4-6").querySelector(".fq-spellbook-summary-count").textContent).toBe("1");
    });

    test("le montage de la vue installe le résumé du deck qu'elle tient", async () => {
        const root = mountRoot();
        const deck = deckOf([card("A", {action: "-2"})]);
        const view = new SpellbookView({cards: {contents: []}}, deck);
        view.prepareContext();

        await view.mount(root);

        expect(bar(root, "1-3").querySelector(".fq-spellbook-summary-count").textContent).toBe("1");
        expect(root.querySelector(".fq-spellbook-summary-toggle").getAttribute("aria-expanded")).toBe("true");
    });
});

describe("Gabarit du grimoire — le résumé et son bouton de repli", () => {
    const template = read("src/templates/spellbook/spellbook-view.hbs");

    test("la bande est rendue entre la barre d'outils et la grille", () => {
        const toolbar = template.indexOf("class=\"fq-spellbook-toolbar\"");
        const summary = template.indexOf("class=\"fq-spellbook-summary\"");
        const content = template.indexOf("class=\"fq-spellbook-content\"");

        expect(toolbar).toBeGreaterThan(-1);
        expect(summary).toBeGreaterThan(toolbar);
        expect(content).toBeGreaterThan(summary);
    });

    test("la bande et son bouton ne sont rendus que si le grimoire a des cartes", () => {
        const guarded = template.slice(template.indexOf("{{#unless isEmpty}}"), template.indexOf("{{/unless}}"));

        expect(guarded).toContain("class=\"fq-spellbook-summary\"");
        expect(guarded).toContain("class=\"fq-spellbook-summary-toggle\"");
    });

    test("le bouton de repli est un vrai bouton de la barre d'outils, après l'indicateur de taille", () => {
        const toolbar = template.slice(template.indexOf("class=\"fq-spellbook-toolbar\""), template.indexOf("class=\"fq-spellbook-summary\""));

        expect(toolbar).toMatch(/<button type="button" class="fq-spellbook-summary-toggle" aria-expanded="true"/);
        expect(toolbar.indexOf("fq-spellbook-summary-toggle")).toBeGreaterThan(toolbar.indexOf("fq-spellbook-deck-size"));
        expect(toolbar).toContain("fq-spellbook-summary-chevron");
        expect(toolbar).toContain("{{localize \"FQCARDENGINE.SpellBookSummary\"}}");
        expect(toolbar).toContain("data-tooltip=\"{{localize \"FQCARDENGINE.SpellBookSummaryToggleTooltip\"}}\"");
    });
});

describe("Traductions du résumé — chaque texte existe dans les deux langues", () => {
    const sources = read("src/domain/interface/window/spellbook-summary.js") + read("src/templates/spellbook/spellbook-view.hbs");
    const literal = [...sources.matchAll(/"(FQCARDENGINE\.[A-Za-z]+)"/g)].map(match => match[1]);
    const plural = ["Card", "Gives", "Costs"].flatMap(stem => ["One", "Many"].map(form => `FQCARDENGINE.SpellBookSummary${stem}${form}`));
    // Les débuts de clé que `#unit` complète par « One » ou « Many » ne sont pas des clés.
    const keys = [...new Set([...literal, ...plural])].filter(key => !/SpellBookSummary(Card|Gives|Costs)$/.test(key));

    test("le résumé nomme ses textes par des clés", () => {
        expect(keys.filter(key => key.includes("SpellBookSummary")).length).toBeGreaterThanOrEqual(20);
    });

    test.each(["fr", "en"])("toutes les clés sont traduites en « %s »", lang => {
        expect(keys.filter(key => !(key in LANG[lang]))).toEqual([]);
    });

    test("aucune clé du résumé n'est restée sans emploi", () => {
        const unused = Object.keys(LANG.fr).filter(key => key.startsWith("FQCARDENGINE.SpellBookSummary") && !keys.includes(key));

        expect(unused).toEqual([]);
    });
});

describe("Feuille de style du grimoire — la bande de résumé", () => {
    const css = read("styles/card-engine/spellbook-window.css").replace(/\/\*[\s\S]*?\*\//g, "");
    const ruleOf = selector => {
        const start = css.indexOf(`\n${selector} {`);
        return start < 0 ? null : css.slice(start, css.indexOf("}", start) + 1);
    };

    test("repliée, la bande ne prend aucune place : l'attribut l'emporte sur sa mise en page", () => {
        expect(ruleOf(".fq-spellbook-summary")).toMatch(/display:\s*flex/);
        expect(ruleOf(".fq-spellbook-summary[hidden]")).toMatch(/display:\s*none/);
    });

    test("la bande reste hors de la zone qui défile et se replie sur plusieurs lignes au besoin", () => {
        expect(ruleOf(".fq-spellbook-summary")).toMatch(/flex:\s*0 0 auto/);
        expect(ruleOf(".fq-spellbook-summary")).toMatch(/flex-wrap:\s*wrap/);
    });

    test("le filet du premier bloc de chaque ligne est rogné par la bande", () => {
        expect(ruleOf(".fq-spellbook-summary")).toMatch(/overflow:\s*hidden/);
        expect(ruleOf(".fq-spellbook-summary")).toMatch(/padding:\s*6px 0\b/);
        expect(ruleOf(".fq-spellbook-summary-block")).toMatch(/margin-left:\s*-1px/);
        expect(ruleOf(".fq-spellbook-summary-block")).toMatch(/border-left:\s*1px solid/);
    });

    test("la hauteur des barres appartient à la feuille : chaque colonne la réserve, la bande ne change pas de taille", () => {
        expect(ruleOf(".fq-spellbook-summary-bars")).toMatch(/--fq-summary-bar-height:\s*28px/);
        expect(ruleOf(".fq-spellbook-summary-bar")).toMatch(/min-height:\s*calc\(var\(--fq-summary-bar-height\) \+ 34px\)/);
        expect(ruleOf(".fq-spellbook-summary-fill")).toMatch(/height:\s*calc\(var\(--fq-summary-bar-height\) \* var\(--fq-summary-share, 0\)\)/);
    });

    test("rien ne bouge dans la bande : ni transition ni animation", () => {
        const rules = css.split("}").filter(rule => /\.fq-spellbook-summary/.test(rule.split("{")[0] ?? ""));

        expect(rules.length).toBeGreaterThan(20);
        expect(rules.filter(rule => /\b(transition|animation)\s*:/.test(rule))).toEqual([]);
    });

    test("chaque réserve garde la couleur qu'elle a sur les jauges", () => {
        expect(ruleOf(".fq-spellbook-summary-glyph--action")).toContain("var(--fq8-color-action-2)");
        expect(ruleOf(".fq-spellbook-summary-glyph--mana")).toContain("var(--fq8-color-mana-2)");
        expect(ruleOf(".fq-spellbook-summary-glyph--zeal")).toContain("var(--fq8-color-zeal-2)");
    });
});

describe("Réglage du repli — par joueur, hors du menu", () => {
    const source = read("src/config/register-settings.js");

    test("le réglage est enregistré côté client, caché du menu, déplié par défaut", () => {
        const start = source.indexOf("game.settings.register(FqCardEngineModule.moduleName, SpellbookSummary.SETTING, {");
        const block = source.slice(start, source.indexOf("});", start));

        expect(start).toBeGreaterThan(-1);
        expect(block).toMatch(/scope:\s*"client"/);
        expect(block).toMatch(/config:\s*false/);
        expect(block).toMatch(/type:\s*Boolean/);
        expect(block).toMatch(/default:\s*true/);
        expect(SpellbookSummary.SETTING).toBe("ShowSpellbookSummary");
    });
});
