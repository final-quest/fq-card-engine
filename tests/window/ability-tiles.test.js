import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import AbilityTiles from "../../src/domain/interface/advancement/ability-tiles.js";

/**
 * Écran en tuiles de l'amélioration de caractéristiques
 * (`src/domain/interface/advancement/ability-tiles.js`).
 *
 * Ce que ces tests verrouillent, et pourquoi :
 *
 * — Les commandes de dnd5e restent les siennes. L'habillage ajoute à chaque
 *   ligne ses compléments sans en retirer les boutons ni le champ : ce sont eux
 *   que le système écoute pour poser un point.
 * — La valeur affichée est la valeur EFFECTIVE, celle que lisent les formules de
 *   carte, et non la valeur de base que porte le champ de dnd5e.
 * — À la moindre erreur, la ligne d'origine revient telle quelle.
 *
 * Le rendu Handlebars reste hors Vitest (aucun Handlebars côté npm) : le gabarit
 * est remplacé par un rendu minimal des mêmes blocs, à partir des mêmes données.
 */

const ACTOR_ID = "actor-1";

/** Une ligne de `advancement-ability-score-control.hbs`. */
function rowHtml({key, value, canIncrease = true, canDecrease = false}) {
    return `<li data-score="${key}">
        <label>${key}</label>
        <button class="unbutton control-button minus" type="button"${canDecrease ? " data-action=\"decrease\"" : " disabled"}
                aria-label="Diminuer"></button>
        <input name="abilities.${key}" type="number" value="${value}">
        <button class="unbutton control-button plus" type="button"${canIncrease ? " data-action=\"increase\"" : " disabled"}
                aria-label="Augmenter"></button>
        <div class="delta"></div>
    </li>`;
}

/** Le formulaire d'un flux d'amélioration, posé dans le document. */
function mountFlow(rows) {
    const form = document.createElement("form");
    form.className = "advancement flow";
    form.dataset.type = "AbilityScoreImprovement";
    form.innerHTML = `<div class="standard-form"><ul class="ability-scores unlist">
        <label>Points restants : 2</label>${rows.map(rowHtml).join("")}
    </ul></div>`;
    document.body.append(form);
    return form;
}

/** Un flux d'avancement minimal. */
function makeFlow({scores = {}, assignments = {}, primary = []} = {}) {
    return {
        level: 2,
        manager: {setPosition: vi.fn()},
        advancement: {
            value: {assignments},
            item: {name: "Monk", system: {primaryAbility: {value: new Set(primary)}}},
            actor: {
                id: ACTOR_ID,
                system: {
                    abilities: Object.fromEntries(Object.entries(scores).map(([key, value]) => [key, {value}]))
                }
            }
        }
    };
}

/** Échappe une valeur d'attribut, comme le fait Handlebars. */
const attribute = value => String(value).replaceAll("&", "&amp;").replaceAll("\"", "&quot;");

/** Rendu minimal des blocs du gabarit, à partir de ses données. */
function renderBlocks(_template, data) {
    return `<div class="fq-level-up-intro"><p class="fq-level-up-source">${data.source}</p></div>
        ${data.tiles.map(tile => `<div data-fq-ability="${tile.key}" data-fq-add-label="${attribute(tile.addLabel)}"
            data-fq-remove-label="${attribute(tile.removeLabel)}"${tile.advised ? " data-fq-advised" : ""}>
            <span class="fq-tile-badges"></span>
            <p class="fq-tile-score">${tile.score}</p>
            <div class="fq-tile-notes"><p class="fq-tile-reason">${tile.reason ?? ""}</p></div>
        </div>`).join("")}`;
}

const rowOf = (form, key) => form.querySelector(`li[data-score="${key}"]`);

const ROWS = [{key: "str", value: 13}, {key: "dex", value: 14}, {key: "wis", value: 10}];

let renderTemplate;
let consoleError;

beforeEach(() => {
    renderTemplate = vi.spyOn(foundry.applications.handlebars, "renderTemplate").mockImplementation(
        async (template, data) => renderBlocks(template, data));
    consoleError = vi.spyOn(console, "error").mockImplementation(() => {
    });
    // Un deck de combat pour le personnage : six frappes en force, une en dextérité.
    game.cards = [{
        system: {fq: {type: "DECK", owner: ACTOR_ID}},
        cards: [
            ...Array.from({length: 6}, () => ({name: "Frappe", system: {fq: {choices: [{damage: "2+@str"}]}}})),
            {name: "Tir", system: {fq: {choices: [{damage: "@dex", maxReach: "6+@dex"}]}}}
        ]
    }];
});

afterEach(() => {
    renderTemplate.mockRestore();
    consoleError.mockRestore();
    document.body.innerHTML = "";
});

describe("AbilityTiles.enhance", () => {
    it("habille chaque ligne de dnd5e sans lui retirer ses commandes", async () => {
        const form = mountFlow(ROWS);
        const flow = makeFlow({scores: {str: 15, dex: 14, wis: 10}});

        await AbilityTiles.enhance(flow, form);

        for (const {key} of ROWS) {
            const row = rowOf(form, key);
            expect(row.classList.contains("fq-tile")).toBe(true);
            expect(row.querySelector("button.plus[data-action='increase']")).not.toBeNull();
            expect(row.querySelector(`input[name="abilities.${key}"]`)).not.toBeNull();
            expect(row.querySelector(".fq-tile-score")).not.toBeNull();
            expect(row.querySelector(".fq-tile-notes")).not.toBeNull();
        }
        const list = form.querySelector("ul.ability-scores");
        expect(list.classList.contains("fq-tiles")).toBe(true);
        expect(list.previousElementSibling?.classList.contains("fq-level-up-intro")).toBe(true);
        expect(form.classList.contains(AbilityTiles.ACTIVE_CLASS)).toBe(true);
        expect(form.classList.contains(AbilityTiles.PENDING_CLASS)).toBe(false);
        expect(flow.manager.setPosition).toHaveBeenCalled();
    });

    it("affiche la valeur effective de l'acteur, et non la valeur de base du champ", async () => {
        const form = mountFlow(ROWS);

        await AbilityTiles.enhance(makeFlow({scores: {str: 15, dex: 14, wis: 10}}), form);

        const row = rowOf(form, "str");
        expect(row.querySelector("input").value).toBe("13");
        expect(row.querySelector(".fq-tile-score").textContent).toBe("15");
    });

    it("retire le champ de dnd5e du parcours au clavier sans le sortir du formulaire", async () => {
        const form = mountFlow(ROWS);

        await AbilityTiles.enhance(makeFlow({scores: {str: 15}}), form);

        const input = rowOf(form, "str").querySelector("input");
        expect(input.tabIndex).toBe(-1);
        expect(input.getAttribute("aria-hidden")).toBe("true");
        expect(input.closest("form")).toBe(form);
    });

    it("nomme les boutons d'après leur caractéristique", async () => {
        const form = mountFlow(ROWS);

        await AbilityTiles.enhance(makeFlow({scores: {str: 15}}), form);

        const row = rowOf(form, "dex");
        expect(row.querySelector("button.plus").getAttribute("aria-label"))
            .toBe("FQCARDENGINE.LevelUpAddPoint" + JSON.stringify({name: "FQCARDENGINE.AbilityDex"}));
        expect(row.querySelector("button.minus").getAttribute("aria-label"))
            .toBe("FQCARDENGINE.LevelUpRemovePoint" + JSON.stringify({name: "FQCARDENGINE.AbilityDex"}));
    });

    it("conseille la caractéristique que le deck utilise le plus", async () => {
        const form = mountFlow(ROWS);

        await AbilityTiles.enhance(makeFlow({scores: {str: 15, dex: 14, wis: 10}}), form);

        expect(rowOf(form, "str").classList.contains("advised")).toBe(true);
        expect(rowOf(form, "dex").classList.contains("advised")).toBe(false);
        expect(rowOf(form, "wis").classList.contains("advised")).toBe(false);
    });

    it("rend au gabarit le modificateur, la raison et le palier suivant", async () => {
        const form = mountFlow(ROWS);
        const flow = makeFlow({scores: {str: 16, dex: 14, wis: 10}, assignments: {str: 1}, primary: ["dex"]});

        await AbilityTiles.enhance(flow, form);

        const [template, data] = renderTemplate.mock.calls[0];
        expect(template).toBe(AbilityTiles.TEMPLATE);
        const tiles = Object.fromEntries(data.tiles.map(tile => [tile.key, tile]));
        const signed = value => new Intl.NumberFormat(undefined, {signDisplay: "always"}).format(value);

        expect(tiles.str).toMatchObject({
            score: "16",
            before: "15",
            primary: false,
            advised: true,
            modifier: "FQCARDENGINE.LevelUpAbilityModifierChange"
                + JSON.stringify({before: signed(2), after: signed(3)}),
            next: "FQCARDENGINE.LevelUpAbilityNextTwo" + JSON.stringify({modifier: signed(4)}),
            reason: "FQCARDENGINE.LevelUpAbilityCards"
                + JSON.stringify({count: 6, total: 7, uses: "FQCARDENGINE.LevelUpUseDamage"}),
            examples: "FQCARDENGINE.LevelUpAbilityExamples" + JSON.stringify({names: "Frappe"})
        });
        expect(tiles.dex).toMatchObject({
            before: null,
            primary: true,
            modifier: "FQCARDENGINE.LevelUpAbilityModifier" + JSON.stringify({modifier: signed(2)}),
            reason: "FQCARDENGINE.LevelUpAbilityCards" + JSON.stringify({
                count: 1, total: 7, uses: "FQCARDENGINE.LevelUpUseDamage, FQCARDENGINE.LevelUpUseReach"
            })
        });
        expect(tiles.wis).toMatchObject({reason: "FQCARDENGINE.LevelUpAbilityNoCards", examples: null});
    });

    it("garde le modificateur simple quand le point posé ne le fait pas monter", async () => {
        const form = mountFlow(ROWS);
        const flow = makeFlow({scores: {str: 15, dex: 14, wis: 10}, assignments: {str: 1}});

        await AbilityTiles.enhance(flow, form);

        const str = renderTemplate.mock.calls[0][1].tiles.find(tile => tile.key === "str");
        expect(str.before).toBe("14");
        expect(str.modifier).toContain("FQCARDENGINE.LevelUpAbilityModifier{");
        expect(str.next).toContain("FQCARDENGINE.LevelUpAbilityNextOne");
    });

    it("ignore une ligne qui n'est pas une des six caractéristiques", async () => {
        const form = mountFlow([...ROWS, {key: "hon", value: 10}]);

        await AbilityTiles.enhance(makeFlow({scores: {str: 15}}), form);

        expect(rowOf(form, "hon").classList.contains("fq-tile")).toBe(false);
        expect(renderTemplate.mock.calls[0][1].tiles.map(tile => tile.key)).toEqual(["str", "dex", "wis"]);
    });

    it("ne touche à rien sur une étape sans liste de caractéristiques", async () => {
        const form = document.createElement("form");
        form.innerHTML = "<div class='standard-form'><div class='feat-section'></div></div>";
        form.classList.add(AbilityTiles.ACTIVE_CLASS);

        await AbilityTiles.enhance(makeFlow(), form);

        expect(renderTemplate).not.toHaveBeenCalled();
        expect(form.classList.contains(AbilityTiles.ACTIVE_CLASS)).toBe(false);
    });

    it("rend l'affichage de dnd5e quand les tuiles échouent", async () => {
        const form = mountFlow(ROWS);
        const before = form.innerHTML;
        renderTemplate.mockRejectedValueOnce(new Error("gabarit introuvable"));

        await AbilityTiles.enhance(makeFlow({scores: {str: 15}}), form);

        expect(form.innerHTML).toBe(before);
        expect(form.classList.contains(AbilityTiles.ACTIVE_CLASS)).toBe(false);
        expect(form.classList.contains(AbilityTiles.PENDING_CLASS)).toBe(false);
        expect(consoleError).toHaveBeenCalled();
    });

    it("rend le focus au bouton actionné après le nouveau rendu de dnd5e", async () => {
        const flow = makeFlow({scores: {str: 15, dex: 14, wis: 10}});
        const first = mountFlow(ROWS);
        await AbilityTiles.enhance(flow, first);
        rowOf(first, "dex").querySelector("button.plus").click();
        first.remove();

        // dnd5e a posé le point : le plafond est atteint, seul le retrait reste.
        const second = mountFlow([ROWS[0], {key: "dex", value: 15, canIncrease: false, canDecrease: true}, ROWS[2]]);
        await AbilityTiles.enhance(flow, second);

        expect(document.activeElement).toBe(rowOf(second, "dex").querySelector("button.minus"));
    });

    it("habille les lignes même quand dnd5e n'a pas encore inséré le flux dans la page", async () => {
        const flow = makeFlow({scores: {str: 15, dex: 14, wis: 10}});
        const first = mountFlow(ROWS);
        await AbilityTiles.enhance(flow, first);
        rowOf(first, "str").querySelector("button.plus").click();
        first.remove();
        flow.manager.setPosition.mockClear();

        // Précédent ou Suivant : dnd5e rend le flux hors de la page, le deck est
        // déjà lu, et l'habillage est prêt avant que le flux ne soit inséré.
        const second = mountFlow(ROWS);
        second.remove();
        await AbilityTiles.enhance(flow, second);

        expect(rowOf(second, "str").classList.contains("fq-tile")).toBe(true);
        expect(rowOf(second, "str").querySelector(".fq-tile-notes")).not.toBeNull();
        expect(second.classList.contains(AbilityTiles.ACTIVE_CLASS)).toBe(true);
        expect(flow.manager.setPosition).not.toHaveBeenCalled();

        document.body.append(second);
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(flow.manager.setPosition).toHaveBeenCalled();
        expect(document.activeElement).toBe(rowOf(second, "str").querySelector("button.plus"));
    });
});

describe("AbilityTiles.enhance — en-tête", () => {
    it("réunit le libellé de dnd5e et les pastilles dans un en-tête en tête de ligne", async () => {
        const form = mountFlow(ROWS);

        await AbilityTiles.enhance(makeFlow({scores: {str: 15, dex: 14, wis: 10}}), form);

        const row = rowOf(form, "str");
        const head = row.firstElementChild;
        expect(head.classList.contains(AbilityTiles.HEAD_CLASS)).toBe(true);
        expect([...head.children].map(child => child.tagName.toLowerCase() + (child.className ? `.${child.className}` : "")))
            .toEqual(["label", "span.fq-tile-badges"]);
        // Plus aucune pastille ni libellé à côté des boutons, dans la grille de la ligne.
        expect(row.querySelector(":scope > .fq-tile-badges, :scope > label")).toBeNull();
        expect(row.querySelector(":scope > button.minus")).not.toBeNull();
        expect(row.querySelector(":scope > button.plus")).not.toBeNull();
    });
});

describe("AbilityTiles.restore", () => {
    it("retire tout ce que l'habillage a posé", async () => {
        const form = mountFlow(ROWS);
        const before = form.innerHTML;
        await AbilityTiles.enhance(makeFlow({scores: {str: 15, dex: 14, wis: 10}}), form);
        expect(form.innerHTML).not.toBe(before);

        AbilityTiles.restore(form);

        // Un attribut `class` vidé reste sur l'élément : seule la structure compte.
        expect(form.querySelector(AbilityTiles.ADDED_SELECTOR)).toBeNull();
        expect(form.querySelector(`.${AbilityTiles.HEAD_CLASS}`)).toBeNull();
        expect(rowOf(form, "str").firstElementChild.tagName).toBe("LABEL");
        expect(form.querySelector(".fq-tile, .fq-tiles, .advised")).toBeNull();
        expect(form.querySelector("input[aria-hidden], input[tabindex]")).toBeNull();
        expect(form.classList.contains(AbilityTiles.ACTIVE_CLASS)).toBe(false);
    });
});

describe("AbilityTiles.readAbility", () => {
    it("lit la valeur préparée et les points posés, zéro à défaut", () => {
        const flow = makeFlow({scores: {str: 15}, assignments: {str: 2}});
        expect(AbilityTiles.readAbility("str", flow.advancement.actor, flow.advancement))
            .toEqual({key: "str", score: 15, assigned: 2});
        expect(AbilityTiles.readAbility("cha", flow.advancement.actor, flow.advancement))
            .toEqual({key: "cha", score: 0, assigned: 0});
    });
});
