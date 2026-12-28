/**
 * @vitest-environment jsdom
 */
import {afterEach, beforeEach, describe, expect, test} from "vitest";
import PlayFrame from "../../src/domain/interface/window/play-frame.js";
import DialogV2Double from "../doubles/dialog-v2.js";

/**
 * Le cadre du dialogue « Jouer la carte » : ce que le module pose sur ce que
 * Foundry a rendu, quelle que soit la façon dont Foundry l'a rendu.
 */
describe("PlayFrame", () => {

    /**
     * Monte une fenêtre nue, comme un cadre qui n'aurait rien posé de lui-même :
     * ni classe sur la fenêtre, ni classe sur les boutons, et un contenu de
     * bouton quelconque.
     *
     * @param {string[]} actions Les actions des boutons rendus.
     * @returns {HTMLElement} La racine de la fenêtre.
     */
    function bareFrame(actions) {
        const root = document.createElement("section");
        root.innerHTML = "<header>Titre</header><div><div class=\"wrap\"><nav>"
            + actions.map(action => `<button data-action="${action}"><em>?</em></button>`).join("")
            + "</nav></div></div>";
        document.body.append(root);
        return root;
    }

    afterEach(() => {
        DialogV2Double.reset();
        document.body.replaceChildren();
    });

    describe("dress", () => {
        test("pose les classes du module sur la fenêtre, sur chaque bouton et sur leur bloc", () => {
            const root = bareFrame(["ok", "discard"]);

            PlayFrame.dress(root, [
                {action: "ok", icon: "fas fa-bolt", label: "Jouer"},
                {action: "discard", icon: "fas fa-trash", label: "Défausser"}
            ]);

            expect(root.classList.contains(PlayFrame.WINDOW_CLASS)).toBe(true);
            expect([...root.querySelectorAll("button")].map(button => button.className))
                .toEqual([PlayFrame.BUTTON_CLASS, PlayFrame.BUTTON_CLASS]);
            // Le bloc est le parent des boutons, où que Foundry l'ait imbriqué — et lui seul.
            expect([...root.querySelectorAll(`.${PlayFrame.BUTTONS_CLASS}`)]).toEqual([root.querySelector("nav")]);
        });

        test("dessine chaque bouton : son icône, puis son libellé", () => {
            const root = bareFrame(["ok"]);

            PlayFrame.dress(root, [{action: "ok", icon: "fas fa-bolt", label: "Jouer"}]);

            expect(PlayFrame.button(root, "ok").innerHTML).toBe("<i class=\"fas fa-bolt\"></i> Jouer");
        });

        test("le libellé peint est le texte en clair, pas le libellé échappé remis à Foundry", () => {
            const root = bareFrame(["ok"]);

            PlayFrame.dress(root, [{action: "ok", icon: "fas fa-bolt", label: "Feu &amp; Glace", text: "Feu & Glace"}]);

            expect(PlayFrame.button(root, "ok").textContent).toBe(" Feu & Glace");
        });

        test("un bouton que Foundry n'a pas rendu est ignoré", () => {
            const root = bareFrame(["discard"]);

            PlayFrame.dress(root, [
                {action: "ok", icon: "fas fa-bolt", label: "Jouer"},
                {action: "discard", icon: "fas fa-trash", label: "Défausser"}
            ]);

            expect(PlayFrame.button(root, "ok")).toBeNull();
            expect(PlayFrame.button(root, "discard").innerHTML).toBe("<i class=\"fas fa-trash\"></i> Défausser");
            expect(root.querySelector("nav").classList.contains(PlayFrame.BUTTONS_CLASS)).toBe(true);
        });

        test("sans aucun bouton rendu, seule la fenêtre est marquée", () => {
            const root = bareFrame([]);

            PlayFrame.dress(root, [{action: "ok", icon: "fas fa-bolt", label: "Jouer"}]);

            expect(root.classList.contains(PlayFrame.WINDOW_CLASS)).toBe(true);
            expect(root.querySelector(`.${PlayFrame.BUTTONS_CLASS}`)).toBeNull();
        });
    });

    describe("paintButton", () => {
        test("le libellé est posé comme du texte : un nom n'est jamais lu comme du HTML", () => {
            const button = document.createElement("button");

            PlayFrame.paintButton(button, {icon: "fas fa-bolt", text: "<b>Feu</b>"});

            expect(button.querySelector("b")).toBeNull();
            expect(button.textContent).toBe(" <b>Feu</b>");
            expect(button.firstElementChild.className).toBe("fas fa-bolt");
        });

        test("repeindre un bouton remplace son contenu", () => {
            const button = document.createElement("button");
            PlayFrame.paintButton(button, {icon: "fas fa-bolt", text: "Jouer"});

            PlayFrame.paintButton(button, {icon: "fas fa-hourglass-start", text: "Préparer"});

            expect(button.innerHTML).toBe("<i class=\"fas fa-hourglass-start\"></i> Préparer");
        });
    });

    describe("dialogClass", () => {
        let saved;

        beforeEach(() => {
            saved = foundry.applications.api.DialogV2;
        });

        afterEach(() => {
            foundry.applications.api.DialogV2 = saved;
        });

        test("dérive du DialogV2 de Foundry, une seule fois", () => {
            foundry.applications.api.DialogV2 = DialogV2Double;

            const DialogClass = PlayFrame.dialogClass();

            expect(Object.getPrototypeOf(DialogClass)).toBe(DialogV2Double);
            expect(PlayFrame.dialogClass()).toBe(DialogClass);
        });

        test("suit le DialogV2 en place : une autre classe de base donne une autre classe", () => {
            foundry.applications.api.DialogV2 = DialogV2Double;
            const first = PlayFrame.dialogClass();
            class OtherDialog extends DialogV2Double {}
            foundry.applications.api.DialogV2 = OtherDialog;

            const second = PlayFrame.dialogClass();

            expect(second).not.toBe(first);
            expect(Object.getPrototypeOf(second)).toBe(OtherDialog);
        });

        test("sans DialogV2, l'échec est net — et le dialogue fonctionne dès que Foundry en fournit un", () => {
            foundry.applications.api.DialogV2 = undefined;
            expect(() => PlayFrame.dialogClass()).toThrow(TypeError);

            foundry.applications.api.DialogV2 = DialogV2Double;

            expect(Object.getPrototypeOf(PlayFrame.dialogClass())).toBe(DialogV2Double);
        });

        test("ferme sans animation, quelles que soient les options reçues", async () => {
            foundry.applications.api.DialogV2 = DialogV2Double;
            const DialogClass = PlayFrame.dialogClass();
            const dialog = new DialogClass({buttons: [{action: "ok", label: "Jouer"}]});
            await dialog.render({force: true});

            await dialog.close({animate: true, submitted: true});

            expect(dialog.closeCalls).toEqual([{animate: false, submitted: true}]);
            expect(dialog.closed).toBe(true);
        });
    });

    describe("open", () => {
        beforeEach(() => {
            foundry.applications.api.DialogV2 = DialogV2Double;
        });

        test("rend le dialogue et le rend habillé", async () => {
            const content = document.createElement("div");
            content.innerHTML = "<div class=\"fq-play-dialog\"></div>";

            const dialog = await PlayFrame.open({
                title: "Jouer la carte", content, onClose: () => {},
                buttons: [{action: "ok", icon: "fas fa-bolt", label: "Jouer", default: true, callback: () => {}}]
            });

            expect(dialog.options.window).toEqual({title: "Jouer la carte"});
            expect(dialog.element.isConnected).toBe(true);
            expect(dialog.element.querySelector(".fq-play-dialog")).not.toBeNull();
            expect(PlayFrame.button(dialog.element, "ok").innerHTML).toBe("<i class=\"fas fa-bolt\"></i> Jouer");
            expect(dialog.options.buttons[0]).toMatchObject({action: "ok", default: true, class: PlayFrame.BUTTON_CLASS});
        });

        test("prévient une fois, à la fermeture — et aucun bouton ne ferme de lui-même", async () => {
            let closes = 0;
            const dialog = await PlayFrame.open({
                title: "Jouer la carte", content: document.createElement("div"), onClose: () => { closes += 1; },
                buttons: [{action: "ok", icon: "fas fa-bolt", label: "Jouer", callback: () => {}}]
            });

            PlayFrame.button(dialog.element, "ok").click();
            await new Promise(resolve => setTimeout(resolve, 0));
            expect([dialog.closed, closes]).toEqual([false, 0]);

            await dialog.close();
            // Un second signal de fermeture, d'où qu'il vienne, n'est pas relayé.
            dialog.dispatchEvent(new Event("close"));

            expect([dialog.closed, closes]).toEqual([true, 1]);
        });
    });
});
