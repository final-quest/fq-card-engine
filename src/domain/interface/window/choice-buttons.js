/**
 * Boutons de choix du dialogue « Jouer la carte » : une carte à plusieurs choix
 * ne montre plus un sélecteur suivi d'un bouton « Jouer », mais UN BOUTON PAR
 * CHOIX, posés à la place du bouton principal.
 *
 * Le geste tient en deux clics, pour qu'aucun choix ne parte par mégarde :
 *  - cliquer un bouton qui n'est pas entouré le SÉLECTIONNE — il s'entoure, et
 *    le dialogue se redessine pour ce choix (carte, ciblage) ;
 *  - cliquer le bouton entouré JOUE la carte avec ce choix.
 *
 * Le choix sélectionné vit dans le champ caché `nameContent` du formulaire : le
 * reste du dialogue le lit comme il lisait l'ancien sélecteur, et tous les
 * boutons partagent le même callback — « jouer ce qui est sélectionné ». La
 * touche Entrée, qui soumet le bouton par défaut, joue donc elle aussi le choix
 * entouré, jamais un autre.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class ChoiceButtons {

    /** Préfixe de l'action Foundry d'un bouton de choix (`choice0`, `choice1`…). */
    static #PREFIX = "choice";

    /** Classe posée sur le bouton du choix sélectionné. */
    static SELECTED_CLASS = "fq-play-choice--selected";

    /** Classe de la pile qui regroupe les boutons de choix. */
    static STACK_CLASS = "fq-play-choices";

    /**
     * @param {number} index - Le rang du choix dans la carte.
     *
     * @returns {string} L'action du bouton de ce choix dans le dialogue.
     */
    static buttonId(index) {
        return `${ChoiceButtons.#PREFIX}${index}`;
    }

    /**
     * Construit les boutons du dialogue, un par choix et dans l'ordre de la carte.
     * Le premier est le bouton par défaut du dialogue.
     *
     * @param {object[]} cardContents - Les choix de la carte.
     * @param {function(object): {icon: string, label: string, text: string}} describe - Les
     *        classes de l'icône et le libellé du bouton d'un choix (échappé, et en clair).
     * @param {Function} callback - Le callback commun : jouer le choix sélectionné.
     *
     * @returns {Array<{action: string, icon: string, label: string, text: string, default: boolean, callback: Function}>}
     *          Les boutons.
     */
    static build(cardContents, describe, callback) {
        return cardContents.map((cardContent, index) => ({
            action: ChoiceButtons.buttonId(index),
            ...describe(cardContent),
            default: index === 0,
            callback
        }));
    }

    /**
     * Retrouve, dans le dialogue rendu, le bouton de chaque choix.
     *
     * @param {HTMLElement} root         - La racine du dialogue.
     * @param {object[]}    cardContents - Les choix de la carte.
     *
     * @returns {Array<{cardContent: object, button: HTMLElement}>} Les choix dont le bouton existe.
     */
    static entries(root, cardContents) {
        return cardContents
            .map((cardContent, index) => ({
                cardContent,
                button: root.querySelector(`button[data-action="${ChoiceButtons.buttonId(index)}"]`)
            }))
            .filter(entry => entry.button);
    }

    /**
     * Branche la sélection en deux clics sur les boutons de choix d'un dialogue
     * rendu, et entoure d'emblée le choix que porte le champ caché.
     *
     * Les boutons sont d'abord regroupés dans une pile : Foundry les rend à plat
     * parmi les autres boutons du dialogue, et c'est la pile — un seul bloc — que
     * la feuille de style place là où se tenait le bouton « Jouer ». Déplacer un
     * bouton ne lui retire pas l'écouteur que Foundry y a posé.
     *
     * L'écoute se fait en phase de CAPTURE, sur la racine : le clic qui ne fait
     * que sélectionner est arrêté avant d'atteindre le bouton, dont Foundry
     * soumettrait sinon le callback avant de fermer le dialogue.
     *
     * @param {HTMLElement} root         - La racine du dialogue.
     * @param {object[]}    cardContents - Les choix de la carte.
     * @param {function(object): void} onSelect - Appelé avec le choix nouvellement sélectionné.
     *
     * @returns {void}
     */
    static bind(root, cardContents, onSelect) {
        const input = root.querySelector("input[name=\"nameContent\"]");
        const entries = ChoiceButtons.entries(root, cardContents);
        if (!input || !entries.length) {
            return;
        }
        const stack = root.ownerDocument.createElement("div");
        stack.className = ChoiceButtons.STACK_CLASS;
        entries[0].button.before(stack);
        stack.append(...entries.map(entry => entry.button));
        const mark = () => entries.forEach(({cardContent, button}) => {
            const selected = cardContent.name === input.value;
            button.classList.toggle(ChoiceButtons.SELECTED_CLASS, selected);
            button.setAttribute("aria-pressed", String(selected));
        });
        mark();
        root.addEventListener("click", (event) => {
            const entry = entries.find(({button}) => button.contains(event.target));
            // Bouton déjà entouré : le clic poursuit sa route, Foundry joue la carte.
            if (!entry || entry.cardContent.name === input.value) {
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            input.value = entry.cardContent.name;
            mark();
            onSelect(entry.cardContent);
        }, true);
    }
}
