import {describe, expect, test, vi} from "vitest";
import ChoiceButtons from "../../src/domain/interface/window/choice-buttons.js";

/**
 * Construit la racine d'un dialogue rendu, comme Foundry la monte : UN
 * formulaire, qui enveloppe le champ caché du choix sélectionné et le pied des
 * boutons — un bouton par choix, dans l'ordre de la carte, puis « Défausser ».
 *
 * @param {object[]} cardContents - Les choix de la carte.
 * @param {string}   [selected]   - Le nom du choix sélectionné à l'ouverture (le premier par défaut).
 *
 * @returns {HTMLElement} La racine du dialogue.
 */
function makeRoot(cardContents, selected = cardContents[0]?.name) {
    const root = document.createElement("dialog");
    const buttons = cardContents
        .map((_cardContent, index) => `<button data-action="${ChoiceButtons.buttonId(index)}"><i></i> x</button>`)
        .join("");
    root.innerHTML = `<form><div class="cards-dialog"><input type="hidden" name="nameContent"/></div>
        <footer>${buttons}<button data-action="discard"></button></footer></form>`;
    root.querySelector("input").value = selected;
    return root;
}

/**
 * Pose sur la fenêtre l'écouteur de Foundry : il soumet le dialogue au clic
 * d'un de ses boutons. Il écoute la FENÊTRE, en phase de remontée — un écouteur
 * du module posé en capture passe donc avant lui.
 *
 * @param {HTMLElement} root - La racine du dialogue.
 *
 * @returns {Function} L'espion, appelé avec l'action du bouton soumis.
 */
function listenLikeFoundry(root) {
    const submitted = vi.fn();
    root.addEventListener("click", (event) => {
        const button = event.target.closest("button[data-action]");
        if (button) submitted(button.dataset.action);
    });
    return submitted;
}

/**
 * @param {HTMLElement} root  - La racine du dialogue.
 * @param {number}      index - Le rang du choix.
 *
 * @returns {HTMLElement} Le bouton de ce choix.
 */
function choiceButton(root, index) {
    return root.querySelector(`button[data-action="${ChoiceButtons.buttonId(index)}"]`);
}

describe("ChoiceButtons", () => {
    const cardContents = [{name: "feu"}, {name: "givre"}, {name: "air"}];

    describe("build", () => {
        test("un bouton par choix, dans l'ordre de la carte, tous sur le même callback", () => {
            const callback = vi.fn();
            const describeChoice = (cardContent) => ({
                icon: "fas fa-bolt", label: cardContent.name.toUpperCase(), text: cardContent.name
            });

            const buttons = ChoiceButtons.build(cardContents, describeChoice, callback);

            expect(buttons.map(button => button.action)).toEqual(["choice0", "choice1", "choice2"]);
            expect(buttons[1]).toEqual({
                action: "choice1", icon: "fas fa-bolt", label: "GIVRE", text: "givre", default: false, callback
            });
            expect(buttons[0].callback).toBe(buttons[2].callback);
        });

        test("le premier choix est le bouton par défaut du dialogue, et lui seul", () => {
            const buttons = ChoiceButtons.build(cardContents, () => ({icon: "", label: "", text: ""}), vi.fn());

            expect(buttons.map(button => button.default)).toEqual([true, false, false]);
        });
    });

    describe("entries", () => {
        test("associe chaque choix à son bouton et ignore un choix sans bouton rendu", () => {
            const root = makeRoot(cardContents);
            choiceButton(root, 1).remove();

            const entries = ChoiceButtons.entries(root, cardContents);

            expect(entries.map(entry => entry.cardContent.name)).toEqual(["feu", "air"]);
            expect(entries[1].button).toBe(choiceButton(root, 2));
        });
    });

    describe("bind", () => {
        test("entoure d'emblée le choix que porte le champ caché", () => {
            const root = makeRoot(cardContents, "givre");

            ChoiceButtons.bind(root, cardContents, vi.fn());

            expect(choiceButton(root, 0).classList.contains(ChoiceButtons.SELECTED_CLASS)).toBe(false);
            expect(choiceButton(root, 1).classList.contains(ChoiceButtons.SELECTED_CLASS)).toBe(true);
            expect(choiceButton(root, 1).getAttribute("aria-pressed")).toBe("true");
            expect(choiceButton(root, 2).getAttribute("aria-pressed")).toBe("false");
        });

        test("regroupe les boutons de choix dans une pile, à leur place et dans l'ordre", () => {
            const root = makeRoot(cardContents);

            ChoiceButtons.bind(root, cardContents, vi.fn());

            const stack = root.querySelector(`.${ChoiceButtons.STACK_CLASS}`);
            expect([...stack.children].map(button => button.dataset.action)).toEqual(["choice0", "choice1", "choice2"]);
            // La pile prend la place des boutons, les autres restent où ils étaient.
            expect([...root.querySelector("footer").children].map(child => child.className || child.dataset.action))
                .toEqual([ChoiceButtons.STACK_CLASS, "discard"]);
        });

        test("un premier clic sélectionne le choix sans atteindre le bouton", () => {
            const root = makeRoot(cardContents);
            const onSelect = vi.fn();
            // L'écouteur de Foundry : il jouerait la carte.
            const foundryClick = listenLikeFoundry(root);
            ChoiceButtons.bind(root, cardContents, onSelect);

            choiceButton(root, 2).click();

            expect(foundryClick).not.toHaveBeenCalled();
            expect(root.querySelector("input").value).toBe("air");
            expect(choiceButton(root, 2).classList.contains(ChoiceButtons.SELECTED_CLASS)).toBe(true);
            expect(choiceButton(root, 0).classList.contains(ChoiceButtons.SELECTED_CLASS)).toBe(false);
            expect(onSelect).toHaveBeenCalledExactlyOnceWith(cardContents[2]);
        });

        test("un clic sur le choix déjà entouré atteint le bouton : Foundry joue la carte", () => {
            const root = makeRoot(cardContents);
            const onSelect = vi.fn();
            const foundryClick = listenLikeFoundry(root);
            ChoiceButtons.bind(root, cardContents, onSelect);

            choiceButton(root, 0).click();

            expect(foundryClick).toHaveBeenCalledExactlyOnceWith("choice0");
            expect(onSelect).not.toHaveBeenCalled();
        });

        test("le second clic sur un choix fraîchement sélectionné le joue", () => {
            const root = makeRoot(cardContents);
            const foundryClick = listenLikeFoundry(root);
            ChoiceButtons.bind(root, cardContents, vi.fn());

            choiceButton(root, 1).click();
            choiceButton(root, 1).click();

            expect(foundryClick).toHaveBeenCalledExactlyOnceWith("choice1");
            expect(root.querySelector("input").value).toBe("givre");
        });

        test("un clic sur l'icône d'un bouton vaut un clic sur le bouton", () => {
            const root = makeRoot(cardContents);
            const onSelect = vi.fn();
            const foundryClick = listenLikeFoundry(root);
            ChoiceButtons.bind(root, cardContents, onSelect);

            choiceButton(root, 1).querySelector("i").click();

            expect(foundryClick).not.toHaveBeenCalled();
            expect(root.querySelector("input").value).toBe("givre");
            expect(onSelect).toHaveBeenCalledExactlyOnceWith(cardContents[1]);
        });

        test("les autres boutons du dialogue ne sont pas interceptés", () => {
            const root = makeRoot(cardContents);
            const onSelect = vi.fn();
            const foundryClick = listenLikeFoundry(root);
            ChoiceButtons.bind(root, cardContents, onSelect);

            root.querySelector("button[data-action=\"discard\"]").click();

            expect(foundryClick).toHaveBeenCalledExactlyOnceWith("discard");
            expect(onSelect).not.toHaveBeenCalled();
            expect(root.querySelector("input").value).toBe("feu");
        });

        test("carte à un seul choix (ni champ caché ni bouton de choix) : rien n'est branché", () => {
            const root = document.createElement("dialog");
            root.innerHTML = "<form><div class=\"cards-dialog\"></div><footer><button data-action=\"ok\"></button></footer></form>";
            const foundryClick = listenLikeFoundry(root);

            ChoiceButtons.bind(root, [{name: ""}], vi.fn());
            root.querySelector("button").click();

            expect(foundryClick).toHaveBeenCalledExactlyOnceWith("ok");
        });
    });
});
