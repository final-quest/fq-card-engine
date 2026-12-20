import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import StatTiles from "../../src/domain/interface/advancement/stat-tiles.js";
import {LEVEL_UP_STATS} from "../../src/domain/engine/shared/level-up-advice.js";

/**
 * Écran en tuiles du choix de statistiques
 * (`src/domain/interface/advancement/stat-tiles.js`).
 *
 * Ce que ces tests verrouillent, et pourquoi :
 *
 * — Le joueur n'est jamais laissé sans commande. Les tuiles masquent la liste
 *   de dnd5e ; si elles échouent, ou si un objet du pool n'est pas un objet de
 *   statistique, la ligne d'origine doit rester sous ses yeux.
 * — Un bouton de tuile agit PAR la case de dnd5e. C'est l'événement `change`
 *   de cette case qui fait appliquer ou annuler l'objet par le système : une
 *   tuile qui écrirait elle-même sortirait de sa validation.
 *
 * Le rendu Handlebars reste hors Vitest (aucun Handlebars côté npm) : le gabarit
 * est remplacé par un rendu minimal des mêmes boutons, à partir des mêmes
 * données.
 */

const ACTOR_ID = "actor-1";

/** Un objet de statistique du pool, tel que le flux de dnd5e le charge. */
function poolItem(uuid, stat, level = 1) {
    const definition = LEVEL_UP_STATS[stat];
    return {
        uuid,
        img: `${stat}.webp`,
        flags: {},
        system: {prerequisites: {level}},
        effects: [{system: {changes: [{key: definition.effectKey, value: definition.unit}]}}]
    };
}

/** Une ligne d'objet du gabarit `item-choice-flow.hbs`. */
function rowHtml({uuid, checked = false, disabled = false, radio = false}) {
    const control = radio
        ? `<input type="radio" name="replace" value="${uuid}">`
        : `<dnd5e-checkbox name="${uuid}"${checked ? " checked" : ""}${disabled ? " disabled" : ""}></dnd5e-checkbox>`;
    return `<li class="item flexrow" data-uuid="${uuid}">
        <div class="item-name flexrow"><div class="title">${uuid}</div></div>
        <div class="item-controls flexrow">${control}</div>
    </li>`;
}

/** Une section du même gabarit. */
function sectionHtml(rows, {current = false} = {}) {
    return `<div class="items-section card">
        <div class="items-header header"><h4 class="item-name">En-tête</h4></div>
        <ul class="item-list unlist${current ? " current-level" : ""}">${rows.map(rowHtml).join("")}</ul>
    </div>`;
}

/** Le formulaire d'un flux de choix, posé dans le document. */
function mountFlow({current, previous = []}) {
    const form = document.createElement("form");
    form.className = "advancement flow";
    form.innerHTML = `<div class="standard-form">
        ${previous.map(rows => sectionHtml(rows)).join("")}
        ${sectionHtml(current, {current: true})}
    </div>`;
    document.body.append(form);
    return form;
}

/** Un flux d'avancement minimal. */
function makeFlow({pool, current = 0, max = 2, fq = {}} = {}) {
    return {
        pool,
        level: 2,
        counts: {current, max, full: current >= max},
        manager: {setPosition: vi.fn()},
        advancement: {
            item: {name: "Monk"},
            actor: {
                id: ACTOR_ID,
                system: {
                    fq: {action: {max: 12}, mana: {max: 4}, zeal: {init: 0}, cards: {hand: 2, pick: 1}, ...fq},
                    attributes: {movement: {walk: 30}}
                }
            }
        }
    };
}

/** Rendu minimal des boutons du gabarit, à partir de ses données. */
function renderButtons(_template, data) {
    const step = (name, uuid) =>
        `<button type="button" data-fq-step="${name}"${uuid ? ` data-fq-uuid="${uuid}"` : " disabled"}></button>`;
    return `<section class="fq-level-up-stats"><p class="fq-level-up-points">${data.points}</p><ul class="fq-tiles">
        ${data.tiles.map(tile => `<li class="fq-tile" data-fq-tile="${tile.stat}">
            ${step("remove", tile.removeUuid)}${step("add", tile.addUuid)}</li>`).join("")}
    </ul></section>`;
}

const tileButton = (form, stat, step) =>
    form.querySelector(`[data-fq-tile="${stat}"] button[data-fq-step="${step}"]`);

const checkboxOf = (form, uuid) => form.querySelector(`dnd5e-checkbox[name="${uuid}"]`);

let renderTemplate;
let consoleError;

beforeEach(() => {
    renderTemplate = vi.spyOn(foundry.applications.handlebars, "renderTemplate").mockImplementation(
        async (template, data) => renderButtons(template, data));
    consoleError = vi.spyOn(console, "error").mockImplementation(() => {
    });
    // Un deck de combat pour le personnage : le conseil s'y lit sans compendium.
    game.cards = [{
        system: {fq: {type: "DECK", owner: ACTOR_ID}},
        cards: [{name: "A", system: {fq: {choices: [{mana: "-1", action: "-4"}]}}}]
    }];
});

afterEach(() => {
    renderTemplate.mockRestore();
    consoleError.mockRestore();
    document.body.innerHTML = "";
});

describe("StatTiles.enhance", () => {
    const pool = [
        poolItem("action-1", "action"),
        poolItem("action-2", "action"),
        poolItem("mana-1", "mana"),
        poolItem("pick-1", "pick", 3)
    ];

    it("remplace la liste des objets de statistique par les tuiles", async () => {
        const form = mountFlow({current: [{uuid: "action-1"}, {uuid: "action-2"}, {uuid: "mana-1"}]});
        const flow = makeFlow({pool});

        await StatTiles.enhance(flow, form);

        const rows = [...form.querySelectorAll("li.item")];
        expect(rows.every(row => row.hidden && row.classList.contains(StatTiles.TILED_CLASS))).toBe(true);
        expect(form.querySelector(".items-section").hidden).toBe(true);

        const panel = form.querySelector(".fq-level-up-panel");
        expect(panel).not.toBeNull();
        expect(panel.nextElementSibling).toBe(form.querySelector(".items-section"));
        expect(form.classList.contains(StatTiles.ACTIVE_CLASS)).toBe(true);
        expect(form.classList.contains(StatTiles.PENDING_CLASS)).toBe(false);
        expect(flow.manager.setPosition).toHaveBeenCalled();
    });

    it("rend au gabarit une tuile par statistique, avec l'objet à cocher", async () => {
        const form = mountFlow({current: [{uuid: "action-1", checked: true}, {uuid: "action-2"}, {uuid: "mana-1"}]});

        await StatTiles.enhance(makeFlow({pool, current: 1}), form);

        const [template, data] = renderTemplate.mock.calls[0];
        expect(template).toBe(StatTiles.TEMPLATE);
        const tiles = Object.fromEntries(data.tiles.map(tile => [tile.stat, tile]));
        expect(Object.keys(tiles).sort()).toEqual(Object.keys(LEVEL_UP_STATS).sort());
        expect(tiles.action).toMatchObject({addUuid: "action-2", removeUuid: "action-1", selected: true, closed: false});
        expect(tiles.mana).toMatchObject({addUuid: "mana-1", removeUuid: null, selected: false});
        expect(tiles.critical.closed).toBe(true);
    });

    it("coche la case de dnd5e et émet son changement quand on ajoute un point", async () => {
        const form = mountFlow({current: [{uuid: "action-1"}, {uuid: "mana-1"}]});
        const changes = [];
        form.addEventListener("change", event => changes.push(event.target));

        await StatTiles.enhance(makeFlow({pool}), form);
        tileButton(form, "mana", "add").click();

        expect(checkboxOf(form, "mana-1").hasAttribute("checked")).toBe(true);
        expect(checkboxOf(form, "action-1").hasAttribute("checked")).toBe(false);
        expect(changes).toEqual([checkboxOf(form, "mana-1")]);
    });

    it("décoche la case de dnd5e quand on retire un point", async () => {
        const form = mountFlow({current: [{uuid: "action-1", checked: true}, {uuid: "mana-1"}]});
        const changes = [];
        form.addEventListener("change", event => changes.push(event.target));

        await StatTiles.enhance(makeFlow({pool, current: 1}), form);
        tileButton(form, "action", "remove").click();

        expect(checkboxOf(form, "action-1").hasAttribute("checked")).toBe(false);
        expect(changes).toEqual([checkboxOf(form, "action-1")]);
    });

    it("désactive l'ajout quand tous les points du niveau sont pris", async () => {
        const form = mountFlow({
            current: [{uuid: "action-1", checked: true}, {uuid: "action-2", checked: true},
                {uuid: "mana-1", disabled: true}]
        });
        const changes = [];
        form.addEventListener("change", event => changes.push(event.target));

        await StatTiles.enhance(makeFlow({pool, current: 2, max: 2}), form);
        const add = tileButton(form, "mana", "add");
        add.click();

        expect(add.disabled).toBe(true);
        expect(changes).toEqual([]);
    });

    it("laisse sa ligne à un objet qui n'est pas un objet de statistique", async () => {
        const feat = {uuid: "feat-1", img: "feat.webp", flags: {}, system: {}, effects: []};
        const form = mountFlow({current: [{uuid: "action-1"}, {uuid: "feat-1"}]});

        await StatTiles.enhance(makeFlow({pool: [...pool, feat]}), form);

        expect(form.querySelector("li[data-uuid='feat-1']").hidden).toBe(false);
        expect(form.querySelector("li[data-uuid='action-1']").hidden).toBe(true);
        expect(form.querySelector(".items-section").hidden).toBe(false);
    });

    it("masque les sections des niveaux passés, sauf celles qui offrent un remplacement", async () => {
        const form = mountFlow({
            previous: [[{uuid: "action-1"}], [{uuid: "action-2", radio: true}]],
            current: [{uuid: "mana-1"}]
        });

        await StatTiles.enhance(makeFlow({pool}), form);

        const [past, replaceable, current] = form.querySelectorAll(".items-section");
        expect(past.hidden).toBe(true);
        expect(replaceable.hidden).toBe(false);
        expect(current.hidden).toBe(true);
    });

    it("lit l'identifiant de source d'un objet venu d'un compendium", async () => {
        const sourced = {...poolItem("Actor.x.Item.y", "mana"), flags: {dnd5e: {sourceId: "Compendium.mana-1"}}};
        const form = mountFlow({current: [{uuid: "Compendium.mana-1"}]});

        await StatTiles.enhance(makeFlow({pool: [sourced]}), form);

        expect(form.querySelector("li.item").hidden).toBe(true);
    });

    it("ne touche à rien quand le pool ne porte aucun objet de statistique", async () => {
        const feat = {uuid: "feat-1", img: "feat.webp", flags: {}, system: {}, effects: []};
        const form = mountFlow({current: [{uuid: "feat-1"}]});
        const before = form.innerHTML;

        await StatTiles.enhance(makeFlow({pool: [feat]}), form);

        expect(form.innerHTML).toBe(before);
        expect(form.classList.contains(StatTiles.ACTIVE_CLASS)).toBe(false);
        expect(renderTemplate).not.toHaveBeenCalled();
    });

    it("ne touche à rien sur une étape sans liste de niveau courant", async () => {
        const form = document.createElement("form");
        form.innerHTML = "<div class='standard-form'></div>";

        await StatTiles.enhance(makeFlow({pool}), form);

        expect(renderTemplate).not.toHaveBeenCalled();
    });

    it("rend l'affichage de dnd5e quand les tuiles échouent", async () => {
        renderTemplate.mockRejectedValueOnce(new Error("gabarit introuvable"));
        const form = mountFlow({current: [{uuid: "action-1"}, {uuid: "mana-1"}]});

        await StatTiles.enhance(makeFlow({pool}), form);

        expect([...form.querySelectorAll("li.item")].some(row => row.hidden)).toBe(false);
        expect(form.querySelector(".items-section").hidden).toBe(false);
        expect(form.querySelector(".fq-level-up-panel")).toBeNull();
        expect(form.classList.contains(StatTiles.ACTIVE_CLASS)).toBe(false);
        expect(form.classList.contains(StatTiles.PENDING_CLASS)).toBe(false);
        expect(consoleError).toHaveBeenCalled();
    });

    it("n'installe rien si un nouveau rendu a remplacé la liste entre-temps", async () => {
        const form = mountFlow({current: [{uuid: "action-1"}]});
        renderTemplate.mockImplementationOnce(async (template, data) => {
            form.querySelector(".standard-form").remove();
            return renderButtons(template, data);
        });

        await StatTiles.enhance(makeFlow({pool}), form);

        expect(form.querySelector(".fq-level-up-panel")).toBeNull();
        expect(form.classList.contains(StatTiles.PENDING_CLASS)).toBe(false);
    });

    it("rend le focus au bouton actionné après le nouveau rendu de dnd5e", async () => {
        const flow = makeFlow({pool});
        const first = mountFlow({current: [{uuid: "action-1"}, {uuid: "mana-1"}]});
        await StatTiles.enhance(flow, first);
        tileButton(first, "mana", "add").click();
        first.remove();

        const second = mountFlow({current: [{uuid: "action-1"}, {uuid: "mana-1", checked: true}]});
        flow.counts = {current: 1, max: 2, full: false};
        await StatTiles.enhance(flow, second);

        // Le mana n'a plus d'objet libre : le focus va au bouton voisin de la tuile.
        expect(tileButton(second, "mana", "add").disabled).toBe(true);
        expect(document.activeElement).toBe(tileButton(second, "mana", "remove"));
    });

    it("pose les tuiles même quand dnd5e n'a pas encore inséré le flux dans la page", async () => {
        const flow = makeFlow({pool});
        const first = mountFlow({current: [{uuid: "action-1"}, {uuid: "mana-1"}]});
        await StatTiles.enhance(flow, first);
        tileButton(first, "mana", "add").click();
        first.remove();
        flow.manager.setPosition.mockClear();

        // Précédent ou Suivant : dnd5e rend le flux hors de la page, le deck est
        // déjà lu, et les tuiles sont prêtes avant que le flux ne soit inséré.
        const second = mountFlow({current: [{uuid: "action-1"}, {uuid: "mana-1", checked: true}]});
        second.remove();
        flow.counts = {current: 1, max: 2, full: false};
        await StatTiles.enhance(flow, second);

        expect(second.querySelector(".fq-level-up-panel")).not.toBeNull();
        expect(second.querySelector("li[data-uuid='mana-1']").hidden).toBe(true);
        expect(second.classList.contains(StatTiles.ACTIVE_CLASS)).toBe(true);
        expect(flow.manager.setPosition).not.toHaveBeenCalled();

        document.body.append(second);
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(flow.manager.setPosition).toHaveBeenCalled();
        expect(document.activeElement).toBe(tileButton(second, "mana", "remove"));
    });
});

describe("StatTiles.enhance — mise en avant de la pioche", () => {
    const pool = [poolItem("action-1", "action"), poolItem("pick-1", "pick", 2)];

    it("annonce la pioche disponible et place sa tuile en tête", async () => {
        const form = mountFlow({current: [{uuid: "action-1"}, {uuid: "pick-1"}]});

        await StatTiles.enhance(makeFlow({pool}), form);

        const [, data] = renderTemplate.mock.calls[0];
        expect(data.spotlights).toEqual(["FQCARDENGINE.LevelUpSpotlightPick"]);
        expect(data.tiles[0]).toMatchObject({stat: "pick", spotlight: true, addUuid: "pick-1"});
        expect(data.tiles.filter(tile => tile.spotlight)).toHaveLength(1);
    });

    it("n'annonce rien quand aucun point de pioche n'est offert à ce niveau", async () => {
        const form = mountFlow({current: [{uuid: "action-1"}]});

        await StatTiles.enhance(makeFlow({pool}), form);

        const [, data] = renderTemplate.mock.calls[0];
        expect(data.spotlights).toEqual([]);
        expect(data.tiles.some(tile => tile.spotlight)).toBe(false);
    });
});

describe("StatTiles.readValues", () => {
    it("lit chaque statistique sur l'acteur, le déplacement sur son chemin de repli", () => {
        const values = StatTiles.readValues(makeFlow({pool: []}).advancement.actor);
        expect(values).toMatchObject({action: 12, mana: 4, zeal: 0, hand: 2, pick: 1, moving: 30, critical: 0});
    });

    it("préfère le chemin de vitesse de dnd5e 6 quand il existe", () => {
        const actor = {system: {attributes: {movement: {walk: 30, speeds: {walk: 35}}}}};
        expect(StatTiles.readValues(actor).moving).toBe(35);
    });
});

describe("StatTiles.availabilityText", () => {
    const base = {closed: false, free: 0, left: 0, nextLevel: null};

    it("choisit la phrase selon ce qu'il reste à prendre", () => {
        expect(StatTiles.availabilityText({...base, closed: true})).toBe("FQCARDENGINE.LevelUpStatClosed");
        expect(StatTiles.availabilityText({...base, free: 2, left: 5}))
            .toBe("FQCARDENGINE.LevelUpStatAvailability" + JSON.stringify({free: 2, left: 5}));
        expect(StatTiles.availabilityText({...base, left: 1, nextLevel: 4}))
            .toBe("FQCARDENGINE.LevelUpStatNextLevel" + JSON.stringify({level: 4}));
        expect(StatTiles.availabilityText(base)).toBe("FQCARDENGINE.LevelUpStatExhausted");
    });
});

describe("StatTiles.viewData", () => {
    const tile = {
        stat: "mana", labelKey: "FQCARDENGINE.ManaPoints", helpKey: "FQCARDENGINE.LevelUpStatManaHelp",
        img: "mana.webp", before: 4, after: 5, selected: 1, addUuid: "mana-2", removeUuid: "mana-1",
        total: 24, free: 1, left: 20, nextLevel: null, closed: false, rare: false, advised: true,
        reason: {key: "FQCARDENGINE.LevelUpReasonAction", data: {average: 5.6667, value: 12}}
    };

    it("n'affiche la valeur d'arrivée que si un point est posé", () => {
        const [moved] = StatTiles.viewData([tile], {current: 1, max: 3}, "").tiles;
        const [still] = StatTiles.viewData([{...tile, selected: 0, after: 4}], {current: 0, max: 3}, "").tiles;

        expect(moved).toMatchObject({value: "4", next: "5", selected: true});
        expect(still).toMatchObject({value: "4", next: null, selected: false});
    });

    it("arrondit les nombres d'une raison avant de la localiser", () => {
        const [view] = StatTiles.viewData([tile], {current: 1, max: 3}, "").tiles;
        const average = new Intl.NumberFormat(undefined, {maximumFractionDigits: 1}).format(5.6667);
        expect(view.reason).toBe("FQCARDENGINE.LevelUpReasonAction" + JSON.stringify({average, value: "12"}));
    });

    it("annonce les points restants, puis la fin de la répartition", () => {
        expect(StatTiles.viewData([], {current: 1, max: 3}, "").points)
            .toBe("FQCARDENGINE.LevelUpPointsLeft" + JSON.stringify({left: 2, max: 3}));
        expect(StatTiles.viewData([], {current: 3, max: 3}, "")).toMatchObject({
            done: true, points: "FQCARDENGINE.LevelUpPointsDone"
        });
    });
});
