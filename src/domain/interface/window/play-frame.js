/**
 * Cadre du dialogue « Jouer la carte » : tout ce que ce dialogue demande à
 * Foundry tient dans ce fichier.
 *
 * Le dialogue est un `DialogV2` de Foundry, mais il n'en montre rien : c'est un
 * calque plein écran (voir dialog-play.css). Foundry fournit la fenêtre, son
 * formulaire, ses boutons et sa fermeture ; ce fichier ouvre la fenêtre, puis
 * pose sur ce que Foundry a rendu les classes du module. La feuille de style et
 * le reste du dialogue ne connaissent que ces classes et l'attribut
 * `data-action` des boutons — jamais les classes propres au cadre de Foundry.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class PlayFrame {

    /** Classe de la fenêtre du dialogue (posée par Foundry à sa création). */
    static WINDOW_CLASS = "fq-play-window";

    /** Classe du bloc qui porte les boutons du dialogue. */
    static BUTTONS_CLASS = "fq-play-buttons";

    /** Classe de chaque bouton du dialogue. */
    static BUTTON_CLASS = "fq-play-button";

    /** La classe de dialogue de Foundry dont dérive celle du module. */
    static #base = null;

    /** La classe du dialogue de jeu, dérivée de `#base`. */
    static #dialogClass = null;

    /**
     * La classe du dialogue de jeu : un `DialogV2` qui se ferme sans animation.
     *
     * La fenêtre de Foundry n'a pas de boîte à l'écran (`display: contents`) :
     * une animation de fermeture n'y jouerait pas, et Foundry attendrait sa fin
     * avant de retirer le calque. La fermeture est donc toujours immédiate, d'où
     * qu'elle vienne — un bouton, la croix, la touche Échap.
     *
     * @returns {Function} La classe à instancier.
     */
    static dialogClass() {
        const base = foundry.applications.api.DialogV2;
        if (PlayFrame.#base !== base) {
            PlayFrame.#dialogClass = class FqPlayDialog extends base {

                /** @inheritDoc */
                async close(options = {}) {
                    return super.close({...options, animate: false});
                }
            };
            PlayFrame.#base = base;
        }
        return PlayFrame.#dialogClass;
    }

    /**
     * Ouvre le dialogue et attend qu'il soit rendu.
     *
     * Aucun bouton ne ferme le dialogue de lui-même (`closeOnSubmit: false`) :
     * chacun décide, dans son callback, de fermer ou de laisser ouvert.
     *
     * @param {object}      config
     * @param {string}      config.title   - Le titre de la fenêtre (masqué, lu par les lecteurs d'écran).
     * @param {HTMLElement} config.content - Le contenu. Un ÉLÉMENT, jamais une chaîne :
     *        Foundry nettoierait une chaîne (`foundry.utils.cleanHTML`).
     * @param {Array<{action: string, label: string, text: string, icon: string, default: boolean, callback: Function}>} config.buttons
     *        Les boutons, dans l'ordre : `label` est remis à Foundry (HTML échappé),
     *        `text` — à défaut `label` — est le libellé en clair que le module
     *        peint lui-même. Callback : `(event, button, dialog)`.
     * @param {Function}    config.onClose - Appelé une fois, à la fermeture du dialogue.
     *
     * @returns {Promise<object>} Le dialogue rendu ; `element` est sa racine dans la page.
     */
    static async open({title, content, buttons, onClose}) {
        const DialogClass = PlayFrame.dialogClass();
        const dialog = new DialogClass({
            window: {title},
            classes: [PlayFrame.WINDOW_CLASS],
            content,
            buttons: buttons.map(({action, label, icon, default: isDefault, callback}) => ({
                action, label, icon, default: !!isDefault, callback, class: PlayFrame.BUTTON_CLASS
            })),
            form: {closeOnSubmit: false}
        });
        dialog.addEventListener("close", () => onClose(), {once: true});
        await dialog.render({force: true});
        PlayFrame.dress(dialog.element, buttons);
        return dialog;
    }

    /**
     * Habille le dialogue rendu : pose les classes du module sur la fenêtre, sur
     * chaque bouton et sur le bloc qui les porte, et dessine le contenu de chaque
     * bouton. Les boutons sont retrouvés par leur action, le bloc est leur parent
     * — quelle que soit la façon dont Foundry nomme, imbrique et remplit ses
     * propres éléments.
     *
     * @param {HTMLElement} root - La racine du dialogue.
     * @param {Array<{action: string, label: string, text: string, icon: string}>} buttons
     *        Les boutons demandés à Foundry.
     *
     * @returns {void}
     */
    static dress(root, buttons) {
        root.classList.add(PlayFrame.WINDOW_CLASS);
        const rendered = buttons
            .map(config => ({config, button: PlayFrame.button(root, config.action)}))
            .filter(entry => entry.button);
        rendered.forEach(({config, button}) => {
            button.classList.add(PlayFrame.BUTTON_CLASS);
            PlayFrame.paintButton(button, {icon: config.icon, text: config.text ?? config.label});
        });
        rendered[0]?.button.parentElement?.classList.add(PlayFrame.BUTTONS_CLASS);
    }

    /**
     * @param {HTMLElement} root   - La racine du dialogue.
     * @param {string}      action - L'action d'un bouton du dialogue.
     *
     * @returns {HTMLElement|null} Le bouton de cette action, s'il est rendu.
     */
    static button(root, action) {
        return root.querySelector(`button[data-action="${action}"]`);
    }

    /**
     * Dessine le contenu d'un bouton : son icône, puis son libellé. Le libellé
     * est posé comme du TEXTE : un nom de choix n'est jamais lu comme du HTML.
     *
     * @param {HTMLElement} button - Le bouton.
     * @param {{icon: string, text: string}} face - Les classes FontAwesome de
     *        l'icône, et le libellé en clair.
     *
     * @returns {void}
     */
    static paintButton(button, {icon, text}) {
        const glyph = button.ownerDocument.createElement("i");
        glyph.className = icon;
        button.replaceChildren(glyph, ` ${text}`);
    }
}
