// @vitest-environment jsdom
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";

vi.mock("../../src/domain/interface/window/hand-board.js", () => ({
    default: class {
        static ACTOR_CHANGED_HOOK = "fq-card-engine.handBarActorChanged";

        static buildTemplateData(id) {
            return {id, manualActions: true};
        }
    }
}));

const ActionBar = (await import("../../src/domain/interface/window/action-bar.js")).default;
const HandLayout = (await import("../../src/domain/interface/window/hand-layout.js")).default;
const PlayerActions = (await import("../../src/domain/interface/player-actions.js")).default;
const LevelUp = (await import("../../src/domain/interface/advancement/level-up.js")).default;

/**
 * Barre d'actions (`src/domain/interface/window/action-bar.js`), posée à la
 * place de la barre de macros.
 *
 * Ce que ces tests verrouillent, et pourquoi :
 *
 * — Elle ne tient la place des macros que si le joueur l'a installée ET n'a pas
 *   rappelé les macros : c'est une marque du corps de page qui le dit au CSS.
 * — En disposition « main principale », elle se tient dans le conteneur des
 *   mains, à la suite de la pile ; barres empilées, à la place des macros.
 * — Là, elle se tient à la suite des plaques de la main principale et ne suit
 *   jamais la largeur des cartes ; pour un même personnage elle ne recule pas.
 * — Quand la place manque, les plaques cèdent avant elle : les réserves passent
 *   sous le nom, puis les tuiles se resserrent ; elle ne se range sous la main
 *   qu'en dernier recours.
 * — Elle ne refait aucun geste : un bouton de main appelle la main principale,
 *   une tuile appelle le geste partagé avec la macro.
 * — Une tuile grisée dit pourquoi, et une tuile d'arme dit ce qu'elle coûte.
 */

let settings;

/**
 * Le gabarit de la barre, réduit à ce que le module y cherche.
 *
 * @returns {string} Le HTML de la barre.
 */
function template() {
    const tiles = ActionBar.ACTIONS.map(({id}) => `
        <button class="fq-action-tile" data-fq-action="${id}">
            <img class="fq-action-icon" src=""/><span class="fq-action-costs"></span>
        </button>`).join("");
    return `<aside id="fq-action-bar">
        <button data-hand-tool="choose"></button>
        <button data-hand-tool="tools"></button>
        ${tiles}
        <button data-fq-action="macros"></button>
    </aside>`;
}

/**
 * La tuile d'un geste.
 *
 * @param {string} id - L'identifiant du geste.
 *
 * @returns {?HTMLElement} La tuile.
 */
function tile(id) {
    return document.querySelector(`#fq-action-bar [data-fq-action="${id}"]`);
}

beforeEach(() => {
    settings = {};
    game.settings.get = vi.fn((module, key) => settings[`${module}.${key}`]);
    game.settings.set = vi.fn(async (module, key, value) => {
        settings[`${module}.${key}`] = value;
    });
    game.i18n.localize = vi.fn(key => key);
    game.i18n.format = vi.fn(key => key);
    game.combat = undefined;
    game.combats = [];
    game.user = {isGM: false, character: undefined};
    globalThis.FqCardEngineModule = {
        ...globalThis.FqCardEngineModule, moduleName: "fq-card-engine", handBarList: [], updateViewport: vi.fn()
    };
    foundry.applications.handlebars.renderTemplate = vi.fn(async () => template());
    document.body.className = "";
    document.body.innerHTML = `<footer id="ui-bottom"><aside id="hotbar">
        <div id="hotbar-controls-right"></div></aside></footer>`;
});

afterEach(() => {
    ActionBar.reset();
    HandLayout.reset();
    vi.restoreAllMocks();
});

describe("mount — la barre prend la place des macros", () => {
    it("se pose juste avant la barre de macros et marque le corps de page", async () => {
        await ActionBar.mount();

        expect(document.getElementById("fq-action-bar").nextElementSibling.id).toBe("hotbar");
        expect(document.body.classList.contains(ActionBar.BODY_CLASS)).toBe(true);
    });

    it("ne se pose qu'une fois", async () => {
        await ActionBar.mount();
        await ActionBar.mount();

        expect(document.querySelectorAll("#fq-action-bar")).toHaveLength(1);
    });

    it("éteinte par le joueur, laisse la barre de macros seule", async () => {
        settings[`fq-card-engine.${ActionBar.SETTING}`] = false;

        await ActionBar.mount();

        expect(document.body.classList.contains(ActionBar.BODY_CLASS)).toBe(false);
        expect(document.querySelector(".fq-action-bar-switch").classList.contains("fq-action-bar-switch--off"))
            .toBe(true);
    });

    it("rend sa place aux macros d'un clic, et la reprend par le bouton de la barre de macros", async () => {
        await ActionBar.mount();

        tile("macros").click();
        ActionBar.apply();
        expect(settings[`fq-card-engine.${ActionBar.MACROS_SETTING}`]).toBe(true);
        expect(document.body.classList.contains(ActionBar.BODY_CLASS)).toBe(false);

        document.querySelector("#hotbar .fq-action-bar-switch").click();
        ActionBar.apply();
        expect(settings[`fq-card-engine.${ActionBar.MACROS_SETTING}`]).toBe(false);
        expect(document.body.classList.contains(ActionBar.BODY_CLASS)).toBe(true);
    });

    it("en disposition « main principale », se tient dans le conteneur des mains, après la pile", async () => {
        document.body.insertAdjacentHTML("afterbegin",
            `<div id="fq-card-engine-container"><div id="fq-card-engine-hands-container"></div>
                <div class="fq-toolbar"></div></div>`);
        vi.spyOn(HandLayout, "focused").mockReturnValue(true);

        await ActionBar.mount();

        const bar = document.getElementById("fq-action-bar");
        expect(bar.previousElementSibling.id).toBe("fq-card-engine-hands-container");
        expect(bar.classList.contains(ActionBar.DOCKED_CLASS)).toBe(true);
    });

    it("retourne à la place des macros quand les barres sont empilées", async () => {
        document.body.insertAdjacentHTML("afterbegin",
            `<div id="fq-card-engine-container"><div id="fq-card-engine-hands-container"></div></div>`);
        const focused = vi.spyOn(HandLayout, "focused").mockReturnValue(true);
        await ActionBar.mount();

        focused.mockReturnValue(false);
        ActionBar.refresh();

        const bar = document.getElementById("fq-action-bar");
        expect(bar.nextElementSibling.id).toBe("hotbar");
        expect(bar.classList.contains(ActionBar.DOCKED_CLASS)).toBe(false);
    });

    describe("à la suite des plaques de la main principale", () => {
        let sizes;
        let column;
        let main;
        let bar;
        let container;

        /** Ce que la barre a retenu comme place. */
        const anchored = () => bar.style.getPropertyValue("--fq-action-bar-x");

        // Une main principale dont les plaques commencent à 16px du conteneur :
        // un nom de 200px, des réserves de 180px. La barre fait 600px, 500
        // resserrée, et la barre latérale de Foundry commence à `column.left`.
        beforeEach(async () => {
            document.body.insertAdjacentHTML("afterbegin",
                `<aside id="sidebar"></aside><div id="fq-card-engine-container"><div id="fq-card-engine-hands-container">
                    <div class="fq-hand"><div class="fq-hand-plates">
                        <div class="fq-hand-plate"></div><div class="fq-hand-stats"></div>
                    </div></div>
                </div></div>`);
            sizes = {name: 200, stats: 180};
            column = {left: 2000, width: 300};
            container = document.getElementById("fq-card-engine-container");
            const hand = container.querySelector(".fq-hand");
            container.getBoundingClientRect = () => ({left: 20});
            hand.querySelector(".fq-hand-plates").getBoundingClientRect = () => ({left: 36});
            hand.querySelector(".fq-hand-plate").getBoundingClientRect = () => ({width: sizes.name});
            hand.querySelector(".fq-hand-stats").getBoundingClientRect = () => ({width: sizes.stats});
            document.getElementById("sidebar").getBoundingClientRect = () => column;
            vi.spyOn(HandLayout, "focused").mockReturnValue(true);
            main = {id: 0, currentActor: {id: "hero"}, html: [hand]};
            vi.spyOn(HandLayout, "mainBar").mockReturnValue(main);
            await ActionBar.mount();
            bar = document.getElementById("fq-action-bar");
            Object.defineProperty(bar, "offsetWidth",
                {get: () => (bar.classList.contains(ActionBar.COMPACT_CLASS) ? 500 : 600)});
            ActionBar.anchor();
        });

        it("s'ancre après le nom et les réserves, avec l'air qui les sépare d'elle", () => {
            expect(anchored()).toBe(`${16 + 200 + 180 + ActionBar.PLATES_GAP}px`);
            expect(container.classList.contains(ActionBar.STACKED_CLASS)).toBe(false);
        });

        it("ne recule pas quand une réserve perd un chiffre", () => {
            sizes.stats = 172;
            ActionBar.anchor();

            expect(anchored()).toBe(`${16 + 200 + 180 + ActionBar.PLATES_GAP}px`);
        });

        it("n'avance pas quand une carte survolée élargit les réserves de son aperçu de coût", () => {
            sizes.stats = 240;
            container.querySelector(".fq-hand-stats")
                .insertAdjacentHTML("beforeend", "<span class='fq-cost-delta'>−3</span>");
            ActionBar.anchor();

            expect(anchored()).toBe(`${16 + 200 + 180 + ActionBar.PLATES_GAP}px`);
        });

        it("repart de la mesure quand un autre personnage prend la main", () => {
            sizes.stats = 172;
            main.currentActor = {id: "other"};
            ActionBar.anchor();

            expect(anchored()).toBe(`${16 + 200 + 172 + ActionBar.PLATES_GAP}px`);
        });

        it("fait passer les réserves sous le nom quand la rangée ne tient plus", () => {
            column.left = 920;
            ActionBar.anchor();

            expect(container.classList.contains(ActionBar.STACKED_CLASS)).toBe(true);
            expect(anchored()).toBe(`${16 + 200 + ActionBar.STACKED_GAP}px`);
            expect(bar.classList.contains(ActionBar.COMPACT_CLASS)).toBe(false);
            expect(bar.classList.contains(ActionBar.BELOW_CLASS)).toBe(false);
        });

        it("resserre ensuite ses tuiles", () => {
            column.left = 820;
            ActionBar.anchor();

            expect(container.classList.contains(ActionBar.STACKED_CLASS)).toBe(true);
            expect(bar.classList.contains(ActionBar.COMPACT_CLASS)).toBe(true);
            expect(bar.classList.contains(ActionBar.BELOW_CLASS)).toBe(false);
        });

        it("ne se range sous la main que faute de toute autre place", () => {
            column.left = 700;
            ActionBar.anchor();

            expect(bar.classList.contains(ActionBar.BELOW_CLASS)).toBe(true);
            expect(container.classList.contains(ActionBar.STACKED_CLASS)).toBe(false);
            expect(bar.classList.contains(ActionBar.COMPACT_CLASS)).toBe(false);
        });

        it("rend leur rangée aux plaques quand les macros reprennent la place", () => {
            column.left = 920;
            ActionBar.anchor();
            settings[`fq-card-engine.${ActionBar.MACROS_SETTING}`] = true;

            ActionBar.apply();

            expect(container.classList.contains(ActionBar.STACKED_CLASS)).toBe(false);
        });
    });

    it("ne repose pas deux fois son bouton sur une barre de macros redessinée", async () => {
        await ActionBar.mount();

        ActionBar.addHotbarSwitch(document.getElementById("hotbar"));

        expect(document.querySelectorAll(".fq-action-bar-switch")).toHaveLength(1);
    });
});

describe("boutons de la main — rapatriés pour la main principale", () => {
    it("ouvre le choix du personnage de la main principale", async () => {
        const bar = {id: 0, chooseActorDialog: vi.fn()};
        vi.spyOn(HandLayout, "mainBar").mockReturnValue(bar);
        await ActionBar.mount();

        document.querySelector("[data-hand-tool='choose']").click();

        expect(bar.chooseActorDialog).toHaveBeenCalledTimes(1);
    });

    it("avertit quand aucune main n'est posée devant", async () => {
        vi.spyOn(HandLayout, "mainBar").mockReturnValue(null);
        await ActionBar.mount();

        document.querySelector("[data-hand-tool='choose']").click();

        expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.NoHandSelected");
    });

    it("ouvre les outils des mains sans passer par une main", async () => {
        const toggle = vi.spyOn(HandLayout, "toggleTools").mockImplementation(() => {});
        await ActionBar.mount();

        document.querySelector("[data-hand-tool='tools']").click();

        expect(toggle).toHaveBeenCalledTimes(1);
    });
});

describe("tuiles — les gestes des macros de joueur", () => {
    it("décrit le personnage de la main principale, en disposition « main principale »", () => {
        const actor = {id: "hero", isOwner: true};
        vi.spyOn(HandLayout, "focused").mockReturnValue(true);
        vi.spyOn(HandLayout, "mainBar").mockReturnValue({currentActor: actor});

        expect(ActionBar.actor()).toBe(actor);
    });

    it("à défaut de main posée devant, décrit le personnage que viserait une macro, sans avertir", () => {
        const actor = {id: "hero", isOwner: true};
        vi.spyOn(HandLayout, "focused").mockReturnValue(false);
        game.user.character = actor;

        expect(ActionBar.actor()).toBe(actor);
        expect(ui.notifications.warn).not.toHaveBeenCalled();
    });

    it("lance l'attaque de mêlée pour le personnage de la barre", async () => {
        const actor = {id: "hero", isOwner: true};
        vi.spyOn(ActionBar, "actor").mockReturnValue(actor);
        const attack = vi.spyOn(PlayerActions, "attack").mockImplementation(() => {});
        await ActionBar.mount();

        tile("melee").click();

        expect(attack).toHaveBeenCalledWith("@wpnM", actor);
    });

    it("ouvre la bibliothèque du personnage de la barre", async () => {
        const actor = {id: "hero", isOwner: true};
        vi.spyOn(ActionBar, "actor").mockReturnValue(actor);
        const open = vi.spyOn(PlayerActions, "openLibrary").mockImplementation(() => {});
        await ActionBar.mount();

        tile("library").click();

        expect(open).toHaveBeenCalledWith(actor);
    });

    it("montre l'arme équipée, son coût, et grise la tuile avec son motif", async () => {
        vi.spyOn(ActionBar, "actor").mockReturnValue({id: "hero", isOwner: true});
        vi.spyOn(PlayerActions, "weaponAttack").mockReturnValue({
            weapon: {name: "Rapière", img: "rapier.webp"},
            costs: [{value: "10", short: "PA", label: "Points d'action", cssClass: "action-cost"}],
            refusal: "Points d'action insuffisants"
        });
        await ActionBar.mount();

        const melee = tile("melee");
        expect(melee.querySelector(".fq-action-icon").getAttribute("src")).toBe("rapier.webp");
        expect(melee.querySelector(".fq-action-cost.action-cost").textContent).toBe("10 PA");
        expect(melee.classList.contains("fq-action-tile--off")).toBe(true);
        expect(melee.dataset.tooltipText)
            .toBe("FQCARDENGINE.ActionBarMelee — Rapière (10 PA) — Points d'action insuffisants");
    });

    it("allume une tuile dont le geste est permis", async () => {
        vi.spyOn(ActionBar, "actor").mockReturnValue({id: "hero", isOwner: true});
        vi.spyOn(PlayerActions, "weaponAttack").mockReturnValue({weapon: null, costs: [], refusal: null});
        vi.spyOn(LevelUp, "refusal").mockReturnValue(null);
        await ActionBar.mount();

        expect(tile("levelUp").classList.contains("fq-action-tile--off")).toBe(false);
        expect(tile("levelUp").getAttribute("aria-disabled")).toBe("false");
    });

    it("grise la montée de niveau avec le motif du moteur", async () => {
        vi.spyOn(ActionBar, "actor").mockReturnValue({id: "hero", isOwner: true});
        vi.spyOn(LevelUp, "refusal").mockReturnValue("Expérience insuffisante");
        await ActionBar.mount();

        expect(tile("levelUp").classList.contains("fq-action-tile--off")).toBe(true);
        expect(tile("levelUp").dataset.tooltipText).toBe("FQCARDENGINE.ActionBarLevelUp — Expérience insuffisante");
    });

    it("grise ce qui demande un personnage quand la barre n'en décrit aucun", async () => {
        vi.spyOn(ActionBar, "actor").mockReturnValue(null);
        await ActionBar.mount();

        expect(tile("sheet").classList.contains("fq-action-tile--off")).toBe(true);
        expect(tile("encyclopedia").classList.contains("fq-action-tile--off")).toBe(false);
    });
});
