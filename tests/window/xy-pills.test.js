import {beforeEach, describe, expect, test, vi} from "vitest";
import XyPills from "../../src/domain/interface/window/xy-pills.js";
import {makeXyRowsHtml} from "../factories.js";

/**
 * Construit la racine jsdom d'un dialogue, comme Foundry la monte : UN
 * formulaire, qui enveloppe les rangées de pastilles demandées et le pied des
 * boutons — « Jouer » et un bouton étranger au jeu de la carte.
 *
 * @param {string[]} [variables] Les variables demandées (`XXX`, `YYY`).
 * @returns {HTMLElement} La racine du dialogue.
 */
function makeRoot(variables = ["XXX"]) {
    const root = document.createElement("dialog");
    root.innerHTML = `<form><div class="cards-dialog">${makeXyRowsHtml(variables)}</div>
        <footer><button data-action="ok"><i></i> Jouer</button><button data-action="discard"></button></footer></form>`;
    return root;
}

/**
 * @param {HTMLElement} root     La racine du dialogue.
 * @param {string}      [variable] La variable de la rangée.
 * @returns {HTMLElement[]} Les pastilles de la rangée.
 */
function pills(root, variable = "XXX") {
    return [...root.querySelectorAll(`.fq-play-xy-row[data-variable="${variable}"] .fq-play-xy-pill`)];
}

/**
 * @param {HTMLElement} root     La racine du dialogue.
 * @param {number}      value    La valeur de la pastille.
 * @param {string}      [variable] La variable de la rangée.
 * @returns {HTMLElement} La pastille de cette valeur.
 */
function pill(root, value, variable = "XXX") {
    return pills(root, variable).find(candidate => candidate.dataset.value === String(value));
}

const isPlayButton = button => button.dataset.action === "ok";

describe("XyPills", () => {
    let root;

    beforeEach(() => {
        root = makeRoot();
    });

    describe("render", () => {
        test("dessine une pastille par valeur, de la borne basse à la borne haute", () => {
            XyPills.render(root, "XXX", {min: 1, max: 4});

            expect(pills(root).map(p => p.textContent)).toEqual(["1", "2", "3", "4"]);
            expect(pills(root).every(p => p.type === "button")).toBe(true);
        });

        test("aucune pastille n'est entourée tant que rien n'est choisi", () => {
            XyPills.render(root, "XXX", {min: 0, max: 3});

            expect(pills(root).some(p => p.classList.contains(XyPills.SELECTED_CLASS))).toBe(false);
            expect(root.querySelector(".fq-play-xy-current").textContent).toBe("?");
            expect(XyPills.read(root)).toEqual({XXX: null});
        });

        test("grise les valeurs que le personnage ne peut pas payer, avec leur infobulle", () => {
            XyPills.render(root, "XXX", {min: 1, max: 4}, {isUnaffordable: value => value > 2, unaffordableTitle: "Trop cher"});

            expect(pills(root).map(p => p.classList.contains(XyPills.UNAFFORDABLE_CLASS))).toEqual([false, false, true, true]);
            expect(pill(root, 3).title).toBe("Trop cher");
            expect(pill(root, 2).title).toBe("");
        });

        test("des bornes qui ne laissent aucune valeur affichent le texte prévu à la place des pastilles", () => {
            XyPills.render(root, "XXX", {min: 1, max: 0}, {emptyText: "Aucune valeur possible"});

            expect(pills(root)).toHaveLength(0);
            expect(root.querySelector(".fq-play-xy-none").textContent).toBe("Aucune valeur possible");
            expect(root.querySelector(".fq-play-xy-row").classList.contains(XyPills.EMPTY_CLASS)).toBe(true);
        });

        test("retrouver des valeurs retire le texte « aucune valeur »", () => {
            XyPills.render(root, "XXX", {min: 1, max: 0}, {emptyText: "Aucune valeur possible"});

            XyPills.render(root, "XXX", {min: 1, max: 2});

            expect(root.querySelector(".fq-play-xy-none")).toBeNull();
            expect(root.querySelector(".fq-play-xy-row").classList.contains(XyPills.EMPTY_CLASS)).toBe(false);
        });

        test("garde la valeur choisie si elle tient encore dans les nouvelles bornes", () => {
            XyPills.bind(root, vi.fn());
            XyPills.render(root, "XXX", {min: 1, max: 5});
            pill(root, 3).click();

            XyPills.render(root, "XXX", {min: 2, max: 4});

            expect(XyPills.read(root)).toEqual({XXX: 3});
            expect(pill(root, 3).classList.contains(XyPills.SELECTED_CLASS)).toBe(true);
        });

        test("abandonne la valeur choisie si elle sort des nouvelles bornes", () => {
            XyPills.bind(root, vi.fn());
            XyPills.render(root, "XXX", {min: 1, max: 5});
            pill(root, 5).click();

            XyPills.render(root, "XXX", {min: 1, max: 3});

            expect(XyPills.read(root)).toEqual({XXX: null});
            expect(root.querySelector(".fq-play-xy-current").textContent).toBe("?");
        });

        test("répartit sur deux lignes égales au-delà de onze pastilles", () => {
            const columns = () => root.querySelector(".fq-play-xy-pills").style.getPropertyValue("--fq-xy-columns");

            XyPills.render(root, "XXX", {min: 0, max: 10});
            expect(columns()).toBe("11");

            XyPills.render(root, "XXX", {min: 1, max: 12});
            expect(columns()).toBe("6");

            XyPills.render(root, "XXX", {min: 0, max: 20});
            expect(columns()).toBe("11");
        });

        test("des bornes non entières ne proposent que les valeurs entières qu'elles contiennent", () => {
            XyPills.render(root, "XXX", {min: 0.5, max: 3.7});

            expect(pills(root).map(p => p.textContent)).toEqual(["1", "2", "3"]);
        });

        test("une variable sans rangée dans le dialogue est ignorée", () => {
            expect(() => XyPills.render(root, "YYY", {min: 0, max: 3})).not.toThrow();
            expect(pills(root, "YYY")).toHaveLength(0);
        });
    });

    describe("bind", () => {
        test("un clic entoure la pastille, reporte sa valeur et prévient l'appelant", () => {
            const onChange = vi.fn();
            XyPills.bind(root, onChange);
            XyPills.render(root, "XXX", {min: 1, max: 4});

            pill(root, 3).click();

            expect(pill(root, 3).classList.contains(XyPills.SELECTED_CLASS)).toBe(true);
            expect(pill(root, 3).getAttribute("aria-checked")).toBe("true");
            expect(pill(root, 2).getAttribute("aria-checked")).toBe("false");
            expect(root.querySelector(".fq-play-xy-current").textContent).toBe("3");
            expect(XyPills.read(root)).toEqual({XXX: 3});
            expect(onChange).toHaveBeenCalledExactlyOnceWith("XXX", 3);
        });

        test("une seule pastille est entourée à la fois", () => {
            XyPills.bind(root, vi.fn());
            XyPills.render(root, "XXX", {min: 1, max: 4});

            pill(root, 2).click();
            pill(root, 4).click();

            expect(pills(root).filter(p => p.classList.contains(XyPills.SELECTED_CLASS)).map(p => p.textContent)).toEqual(["4"]);
        });

        test("recliquer la pastille entourée ne prévient pas l'appelant", () => {
            const onChange = vi.fn();
            XyPills.bind(root, onChange);
            XyPills.render(root, "XXX", {min: 1, max: 4});

            pill(root, 2).click();
            pill(root, 2).click();

            expect(onChange).toHaveBeenCalledTimes(1);
            expect(XyPills.read(root)).toEqual({XXX: 2});
        });

        test("une pastille grisée reste cliquable", () => {
            XyPills.bind(root, vi.fn());
            XyPills.render(root, "XXX", {min: 1, max: 4}, {isUnaffordable: () => true});

            pill(root, 4).click();

            expect(XyPills.read(root)).toEqual({XXX: 4});
        });

        test("X et Y se choisissent indépendamment", () => {
            root = makeRoot(["XXX", "YYY"]);
            XyPills.bind(root, vi.fn());
            XyPills.render(root, "XXX", {min: 0, max: 6});
            XyPills.render(root, "YYY", {min: 0, max: 4});

            pill(root, 5, "XXX").click();
            expect(XyPills.read(root)).toEqual({XXX: 5, YYY: null});
            expect(XyPills.missing(root)).toEqual(["YYY"]);

            pill(root, 0, "YYY").click();
            expect(XyPills.read(root)).toEqual({XXX: 5, YYY: 0});
            expect(XyPills.missing(root)).toEqual([]);
        });
    });

    describe("fix", () => {
        test("affiche la valeur arrêtée sans proposer de pastilles", () => {
            XyPills.render(root, "XXX", {min: 1, max: 5});

            XyPills.fix(root, "XXX", 3);

            expect(pills(root)).toHaveLength(0);
            expect(root.querySelector(".fq-play-xy-current").textContent).toBe("3");
            expect(XyPills.read(root)).toEqual({XXX: 3});
            expect(XyPills.missing(root)).toEqual([]);
        });

        test("une valeur arrêtée à 0 est bien une valeur", () => {
            XyPills.fix(root, "XXX", 0);

            expect(XyPills.read(root)).toEqual({XXX: 0});
        });

        test("un rendu ultérieur ramène les pastilles, la valeur figée restant choisie", () => {
            XyPills.fix(root, "XXX", 3);

            XyPills.render(root, "XXX", {min: 1, max: 5});

            expect(pills(root)).toHaveLength(5);
            expect(root.querySelector(".fq-play-xy-pill--selected").textContent).toBe("3");
            expect(XyPills.read(root)).toEqual({XXX: 3});
        });

        test("un rendu ultérieur lâche la valeur figée qui sort des bornes", () => {
            XyPills.fix(root, "XXX", 9);

            XyPills.render(root, "XXX", {min: 1, max: 5});

            expect(XyPills.read(root)).toEqual({XXX: null});
        });

        test("figer une rangée sans valeur possible retire son message", () => {
            XyPills.render(root, "XXX", {min: 1, max: 0}, {emptyText: "Aucune valeur possible"});

            XyPills.fix(root, "XXX", 3);

            expect(root.querySelector(".fq-play-xy-none")).toBeNull();
            expect(root.querySelector(".fq-play-xy-row").classList.contains("fq-play-xy-row--empty")).toBe(false);
        });

        test("sans valeur connue, la variable reste en attente", () => {
            XyPills.fix(root, "XXX", undefined);

            expect(XyPills.read(root)).toEqual({XXX: null});
        });

        test("une variable sans rangée est ignorée", () => {
            expect(() => XyPills.fix(root, "YYY", 2)).not.toThrow();
        });
    });

    describe("read et missing", () => {
        test("une carte sans variable n'a ni valeur ni variable en attente", () => {
            root = makeRoot([]);

            expect(XyPills.read(root)).toEqual({});
            expect(XyPills.missing(root)).toEqual([]);
        });
    });

    describe("guardPlay", () => {
        let foundryClick;

        beforeEach(() => {
            XyPills.bind(root, vi.fn());
            XyPills.render(root, "XXX", {min: 1, max: 4});
            XyPills.guardPlay(root, isPlayButton);
            // L'écouteur de Foundry, posé sur la fenêtre : il soumettrait le dialogue
            // au clic d'un de ses boutons.
            foundryClick = vi.fn();
            root.addEventListener("click", (event) => {
                if (event.target.closest("footer button")) foundryClick();
            });
        });

        test("tant que X attend sa valeur, le clic sur « Jouer » n'atteint pas le bouton et fait clignoter la rangée", () => {
            root.querySelector("button[data-action=\"ok\"]").click();

            expect(foundryClick).not.toHaveBeenCalled();
            expect(root.querySelector(".fq-play-xy-row").classList.contains(XyPills.NUDGE_CLASS)).toBe(true);
        });

        test("le clic sur l'icône du bouton est arrêté lui aussi", () => {
            root.querySelector("button[data-action=\"ok\"] i").click();

            expect(foundryClick).not.toHaveBeenCalled();
        });

        test("une fois X choisi, le clic sur « Jouer » poursuit sa route", () => {
            pill(root, 2).click();

            root.querySelector("button[data-action=\"ok\"]").click();

            expect(foundryClick).toHaveBeenCalledTimes(1);
        });

        test("les autres boutons du dialogue ne sont jamais arrêtés", () => {
            root.querySelector("button[data-action=\"discard\"]").click();

            expect(foundryClick).toHaveBeenCalledTimes(1);
            expect(root.querySelector(".fq-play-xy-row").classList.contains(XyPills.NUDGE_CLASS)).toBe(false);
        });

        test("seules les rangées en attente clignotent", () => {
            root = makeRoot(["XXX", "YYY"]);
            XyPills.bind(root, vi.fn());
            XyPills.render(root, "XXX", {min: 0, max: 3});
            XyPills.render(root, "YYY", {min: 0, max: 3});
            XyPills.guardPlay(root, isPlayButton);
            pill(root, 1, "XXX").click();

            root.querySelector("button[data-action=\"ok\"]").click();

            const [xRow, yRow] = root.querySelectorAll(".fq-play-xy-row");
            expect(xRow.classList.contains(XyPills.NUDGE_CLASS)).toBe(false);
            expect(yRow.classList.contains(XyPills.NUDGE_CLASS)).toBe(true);
        });
    });
});
